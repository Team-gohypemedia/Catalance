import nodemailer from "nodemailer";
import { resend } from "./resend.js";
import { env } from "../config/env.js";
import { describeMailError, maskEmailAddress, maskEmailsInText } from "./mask-email.js";
import { stripEmojis } from "../modules/admin-ops/emails/email-text.js";
// round 8 (P3): every email is written to the email health log (Admin → Emails → Sent and failed) once the
// server turns the log on at boot; codes and links keep no body. Logging never blocks or fails a send.
import {
  EMAIL_LOG_STATUS,
  RESUME_MAX_AGE_MS,
  createEmailLogHandle,
  getEmailLog,
  isSensitiveEmail,
  retryPayloadOf,
} from "../modules/admin-ops/emails/email-log.js";

// round 6 (R3): the SMTP password is read only from the server environment (SMTP_PASS). Without it, SMTP
// is off (one warning, key name only) and emails fall back to Resend when configured; nothing crashes.
//
// Round 6 (lead): the live logs show Hostinger refusing bursts with "451 4.7.1 Ratelimit hostinger_out_ratelimit
// exceeded" (26 and 31 Dec: an alert to the whole team at once). Emails now go out one at a time over one
// connection at a steady pace (SMTP_MAX_PER_MINUTE, default 10), and an email Hostinger refuses for a short while
// (a 4xx answer) waits and is sent again automatically (createMailRetryQueue below).
export const smtpPerMinute = (config = env) => Math.min(120, Math.max(1, Math.trunc(Number(config?.SMTP_MAX_PER_MINUTE) || 10)));

export const createSmtpTransporter = ({ config = env, createTransport = (options) => nodemailer.createTransport(options), logger = console } = {}) => {
  const host = config.SMTP_HOST || "smtp.hostinger.com";
  const user = config.SMTP_USER || "info@catalance.in";
  const pass = String(config.SMTP_PASS || "").trim();
  const port = Number(config.SMTP_PORT) || 465;

  if (!pass) {
    logger?.warn?.("[EmailService] SMTP_PASS is not set in the server environment: SMTP sending is off (Resend is used if configured).");
    return null;
  }

  if (host && user && pass) {
    return createTransport({
      host,
      port,
      secure: port === 465,
      auth: {
        user,
        pass
      },
      tls: {
        rejectUnauthorized: false
      },
      // one connection, a steady pace: no burst for Hostinger's rate limit
      pool: true,
      maxConnections: 1,
      maxMessages: 100,
      rateDelta: 60 * 1000,
      rateLimit: smtpPerMinute(config)
    });
  }
  return null;
};

export const smtpTransporter = createSmtpTransporter();

const TEMPORARY_CODES = new Set(["ECONNECTION", "ETIMEDOUT", "ESOCKET", "ECONNRESET", "EDNS"]);
/** A refusal that passes (Hostinger's rate limit 451, a busy server, a dropped connection): worth sending again later. */
export const isTemporaryMailError = (error) => {
  const code = Number(error?.responseCode);
  if (code >= 400 && code < 500) return true;
  if (TEMPORARY_CODES.has(String(error?.code || ""))) return true;
  return /\b4\d\d\s+4\.\d+\.\d+|rate ?limit/i.test(String(error?.message || ""));
};

const MINUTE = 60 * 1000;
/**
 * Emails Hostinger refused for a short while, sent again later: after 1, 3, 10, 30 and 60 minutes. While Hostinger
 * says "too fast", new emails wait too (cooldown) instead of being refused one by one. In memory; round 8 (P3):
 * every waiting email is also in the email log, and the ones younger than 24 hours are put back in this queue
 * after a restart (resumeLoggedEmails). onEvent({ type: "sent" | "retrying" | "gave_up", item, attempt, error })
 * tells the log what happened.
 */
export const createMailRetryQueue = ({
  send,
  delaysMs = [1, 3, 10, 30, 60].map((minutes) => minutes * MINUTE),
  cooldownMs = 3 * MINUTE,
  maxWaiting = 500,
  now = () => Date.now(),
  setTimer = (fn, ms) => {
    const timer = setTimeout(fn, ms);
    timer?.unref?.();
    return timer;
  },
  logger = console,
  onEvent = null,
} = {}) => {
  let pausedUntil = 0;
  let waiting = 0;
  const tell = (type, item, attempt, error = null) => {
    try {
      onEvent?.({ type, item, attempt, error });
    } catch {
      // the log never stops a retry
    }
  };
  const pause = () => {
    pausedUntil = Math.max(pausedUntil, now() + cooldownMs);
  };
  const isPaused = () => now() < pausedUntil;
  const later = (item, attempt) => {
    const wait = Math.max(delaysMs[attempt] ?? delaysMs[delaysMs.length - 1], isPaused() ? pausedUntil - now() : 0);
    setTimer(() => tryAgain(item, attempt), wait);
  };
  const tryAgain = async (item, attempt) => {
    if (isPaused()) return later(item, attempt);
    try {
      await send(item.mail);
      waiting -= 1;
      logger?.log?.(`[EmailService] Sent on try ${attempt + 2}: ${item.label}`);
      tell("sent", item, attempt);
    } catch (error) {
      const temporary = isTemporaryMailError(error);
      if (temporary) pause();
      if (temporary && attempt + 1 < delaysMs.length) {
        tell("retrying", item, attempt, error);
        return later(item, attempt + 1);
      }
      waiting -= 1;
      logger?.error?.(`[EmailService] Gave up after ${attempt + 2} tries: ${item.label}:`, describeMailError(error));
      tell("gave_up", item, attempt, error);
    }
  };
  return {
    pause,
    isPaused,
    waitingCount: () => waiting,
    /** true when the email will be tried again later; false when too many already wait. extra: { log } (round 8). */
    enqueue: (mail, label = "email", extra = {}) => {
      if (waiting >= maxWaiting) return false;
      waiting += 1;
      later({ ...(extra || {}), mail, label }, 0);
      return true;
    },
  };
};

// round 8 (P3): values that must never reach the log (an SMTP answer should not carry them, but just in case).
const secretValues = () => [env.SMTP_PASS, env.RESEND_API_KEY, process.env.SMTP_PASS, process.env.RESEND_API_KEY].filter(Boolean);
const fromAddress = () => env.SMTP_FROM_EMAIL || env.RESEND_FROM_EMAIL || `"Catalance" <${env.SMTP_USER || "info@catalance.in"}>`;

/** round 8 (P3): what the retry queue did, written to the email's log row. */
const logRetryEvent = ({ type, item, error }) => {
  const log = item?.log;
  if (!log) return;
  if (type === "sent") void log.sent({ provider: "smtp" });
  else if (type === "retrying") void log.waiting({ status: EMAIL_LOG_STATUS.RETRYING, error, secrets: secretValues() });
  else if (type === "gave_up") void log.failed({ error, secrets: secretValues() });
};

// The transporter is read at send time (a test may replace its sendMail).
let mailRetry = createMailRetryQueue({ send: (mail) => smtpTransporter.sendMail(mail), onEvent: logRetryEvent });
/** Tests only: a queue with short delays or fake timers. */
export const setMailRetryQueueForTesting = (options = null) => {
  mailRetry = createMailRetryQueue({ send: (mail) => smtpTransporter.sendMail(mail), onEvent: logRetryEvent, ...(options || {}) });
  return mailRetry;
};

// Helper to wrap content in a basic responsive HTML template
const wrapHtml = (title, content) => `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; line-height: 1.6; color: #333; margin: 0; padding: 0; background-color: #f9fafb; }
    .container { max-width: 600px; margin: 0 auto; padding: 20px; background-color: #ffffff; }
    .header { background-color: #000; color: #fff; padding: 20px; text-align: center; border-radius: 8px 8px 0 0; }
    .content { padding: 30px 20px; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 8px 8px; background: #fff; }
    .button { display: inline-block; padding: 10px 20px; background-color: #000; color: #fff; text-decoration: none; border-radius: 6px; font-weight: 600; margin-top: 15px; }
    .footer { text-align: center; padding: 20px; color: #6b7280; font-size: 12px; }
    h1 { margin: 0; font-size: 24px; }
    p { margin-bottom: 15px; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>Catalance</h1>
    </div>
    <div class="content">
      <h2>${title}</h2>
      ${content}
    </div>
    <div class="footer">
      <p>&copy; ${new Date().getFullYear()} Catalance. All rights reserved.</p>
    </div>
  </div>
</body>
</html>
`;

// replyTo (optional): where the client's reply goes (e.g. the WhatsApp receipt's invoice email). Only a plain address is used.
const cleanReplyTo = (value) => {
  const address = String(value || "").trim();
  return /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(address) ? address : null;
};

// Round 4 (E2): every automatic email names its kind (emailKey, see modules/admin-ops/emails/catalog.js) so
// Admin → Emails can switch it off, change its words and merge repeats; no email carries emojis.
// sendEmail = through that gate when an emailKey is given; sendEmailNow = straight to the provider
// (the gate itself, tests from the admin screen). The gate never blocks an email: if it fails, the
// email goes as the code wrote it.
export const sendEmail = async (payload = {}) => {
  if (payload?.emailKey) {
    try {
      const { getEmailGate } = await import("../modules/admin-ops/emails/email-gate.js");
      return await getEmailGate().deliver(payload);
    } catch (error) {
      console.warn("[EmailService] email settings not applied:", error?.message || error);
    }
  }
  return sendEmailNow(payload);
};

/**
 * One built email out: Hostinger SMTP first, then Resend, else it waits and is sent again later.
 * → { ok, status: "sent" | "queued" | "failed", provider?, error? } (ok = sent, or waiting to be sent again).
 * round 8 (P3): `log` (the email's log entry, or null) is told the outcome; it never blocks the send.
 */
const deliverMail = async (mail, { label, log = null } = {}) => {
  const secrets = secretValues();
  // Round 6 (lead): Hostinger refused for a short while (rate limit): Resend if set up, else it is sent again later.
  let retryLater = false;
  let lastError = null;
  let tried = 0;
  const waitOrFail = () => {
    if (retryLater && smtpTransporter && mailRetry.enqueue(mail, label, { log })) {
      console.warn(`[EmailService] Hostinger asked us to slow down: will send again in a few minutes: ${label}`);
      void log?.waiting({ status: EMAIL_LOG_STATUS.QUEUED, error: lastError || "Hostinger sending limit (waiting before the next try)", more: tried, secrets });
      return { ok: true, status: EMAIL_LOG_STATUS.QUEUED, error: lastError };
    }
    const reason = retryLater && smtpTransporter ? "Too many emails waiting: not tried again" : lastError || "No email sender is set up on the server (SMTP or Resend)";
    void log?.failed({ error: reason, more: tried, secrets });
    return { ok: false, status: EMAIL_LOG_STATUS.FAILED, error: reason };
  };

  // Try SMTP (Hostinger) first
  if (smtpTransporter && mailRetry.isPaused()) {
    retryLater = true; // Hostinger said "too fast" a moment ago: do not add another refusal
    lastError = "Hostinger sending limit (paused for a few minutes)";
  } else if (smtpTransporter) {
    tried = 1;
    try {
      const info = await smtpTransporter.sendMail(mail);
      console.log(`[EmailService] 📧 Hostinger SMTP Email sent to ${label} (ID: ${info?.messageId})`);
      void log?.sent({ provider: "smtp" });
      return { ok: true, status: EMAIL_LOG_STATUS.SENT, provider: "smtp" };
    } catch (smtpError) {
      console.error("[EmailService] Hostinger SMTP error:", describeMailError(smtpError));
      lastError = smtpError;
      if (isTemporaryMailError(smtpError)) {
        mailRetry.pause();
        retryLater = true;
      }
    }
  }

  // Fallback to Resend if configured
  if (resend) {
    tried = 1;
    try {
      const from = env.RESEND_FROM_EMAIL || "Catalance <info@catalance.in>";
      const data = await resend.emails.send({
        from,
        to: mail.to,
        subject: mail.subject,
        html: mail.html,
        ...(mail.replyTo ? { replyTo: mail.replyTo } : {}),
      });

      if (data.error) {
        console.error("[EmailService] Resend API Error:", describeMailError(data.error));
        lastError = lastError || `Resend: ${describeMailError(data.error)}`;
        return waitOrFail();
      }

      console.log(`[EmailService] 📧 Resend Email sent to ${maskEmailAddress(mail.to)}: ${maskEmailsInText(mail.subject)} (ID: ${data.data?.id})`);
      void log?.sent({ provider: "resend" });
      return { ok: true, status: EMAIL_LOG_STATUS.SENT, provider: "resend" };
    } catch (error) {
      console.error("[EmailService] Failed to send email via Resend:", describeMailError(error));
      lastError = lastError || `Resend: ${describeMailError(error)}`;
      return waitOrFail();
    }
  }

  const outcome = waitOrFail();
  if (!outcome.ok && !smtpTransporter) console.warn("[EmailService] No active email provider (SMTP or Resend). Skipping email:", maskEmailsInText(mail.subject));
  return outcome;
};

/** round 8 (P3): the email's log entry (null while the log is off: tests, scripts, before boot). */
const openEmailLog = ({ mail, emailKey, sensitive }) => {
  const store = getEmailLog();
  if (!store) return null;
  return createEmailLogHandle({ store, base: { to: mail.to, subject: mail.subject, emailKey, sensitive, payload: retryPayloadOf(mail, sensitive) } });
};

const buildMail = ({ to, subject: rawSubject, title: rawTitle, html: rawHtmlBody, text: rawText, rawHtml = false, replyTo = null }) => {
  const subject = stripEmojis(rawSubject);
  const title = stripEmojis(rawTitle);
  const html = stripEmojis(rawHtmlBody);
  const text = stripEmojis(rawText);
  const reply = cleanReplyTo(replyTo);
  const finalHtml = rawHtml ? (html || text) : wrapHtml(title || subject, html || `<p>${text}</p>`);
  return {
    from: fromAddress(),
    to,
    subject,
    html: finalHtml,
    text: text || undefined,
    ...(reply ? { replyTo: reply } : {})
  };
};

/**
 * round 8 (P3): like sendEmailNow, but says what happened: { ok, status: "sent" | "queued" | "failed", error? }.
 * emailKey / logKey = the Admin → Emails key, written to the log (codes and links keep no body).
 */
export const sendEmailWithResult = async (payload = {}) => {
  const mail = buildMail(payload || {});
  const emailKey = String(payload?.logKey || payload?.emailKey || "").trim() || null;
  const sensitive = isSensitiveEmail({ emailKey, subject: mail.subject });
  const label = `${maskEmailAddress(mail.to)}: ${maskEmailsInText(mail.subject)}`;
  const log = openEmailLog({ mail, emailKey, sensitive });
  return deliverMail(mail, { label, log });
};

/** true = sent, or waiting to be sent again (a queued email counts as on its way); false = not sent. */
export const sendEmailNow = async (payload = {}) => (await sendEmailWithResult(payload)).ok;

// ------------------------------------------------------------------ round 8 (P3): the email log after a restart / from the admin

const rowMail = (row) => {
  const payload = row?.payload && typeof row.payload === "object" ? row.payload : {};
  return {
    from: fromAddress(),
    to: payload.to,
    subject: payload.subject || row?.subject || "",
    html: payload.html || undefined,
    text: payload.text || undefined,
    ...(payload.replyTo ? { replyTo: payload.replyTo } : {}),
  };
};
const canSendAgain = (row) => Boolean(row && !row.sensitive && row.payload && typeof row.payload === "object" && row.payload.to);

/**
 * At boot: emails still waiting (queued / retrying) and younger than 24 hours go back in the retry queue;
 * older ones are marked failed (the admin can send them again). Codes and links are not sent again.
 * Never throws. → { resumed, expired, dropped }
 */
export const resumeLoggedEmails = async ({ store = getEmailLog(), maxAgeMs = RESUME_MAX_AGE_MS, logger = console } = {}) => {
  const result = { resumed: 0, expired: 0, dropped: 0 };
  if (!store) return result;
  const before = new Date(); // rows this server queues from now on are already in its queue
  try {
    result.expired = await store.expireWaiting({ maxAgeMs });
    if (!smtpTransporter) return result; // the retry queue sends through SMTP; they fail after 24 hours and can be retried by hand
    const rows = await store.findWaiting({ maxAgeMs, before });
    for (const row of rows) {
      const log = createEmailLogHandle({ store, id: row.id, attempts: row.attempts });
      if (!canSendAgain(row)) {
        void log.failed({ error: "The server restarted and codes or links are not sent again", more: 0 });
        result.dropped += 1;
        continue;
      }
      const label = `${maskEmailAddress(row.payload.to)}: ${maskEmailsInText(row.subject)}`;
      if (mailRetry.enqueue(rowMail(row), label, { log })) result.resumed += 1;
      else {
        void log.failed({ error: "Too many emails waiting: not tried again", more: 0 });
        result.dropped += 1;
      }
    }
    if (result.resumed) logger?.log?.(`[EmailService] ${result.resumed} email(s) that were waiting before the restart will be sent again.`);
  } catch (error) {
    logger?.warn?.("[EmailService] waiting emails not resumed:", error?.message || error);
  }
  return result;
};

/**
 * Admin → Emails → Sent and failed → Retry: one failed row sent again (same row updated).
 * → { ok, status, error?, code? }; code "not_failed" | "no_body" when it can't be sent again.
 */
export const retryLoggedEmail = async (row, { store = getEmailLog() } = {}) => {
  if (!row) return { ok: false, code: "not_found", error: "This email was not found." };
  if (row.status !== EMAIL_LOG_STATUS.FAILED) return { ok: false, code: "not_failed", error: "Only failed emails can be sent again." };
  if (!canSendAgain(row)) return { ok: false, code: "no_body", error: "This email can't be sent again: codes and links are not kept (they expire anyway)." };
  const log = store ? createEmailLogHandle({ store, id: row.id, attempts: row.attempts }) : null;
  const mail = rowMail(row);
  const result = await deliverMail(mail, { label: `${maskEmailAddress(mail.to)}: ${maskEmailsInText(mail.subject)}`, log });
  await log?.settled();
  return result;
};
