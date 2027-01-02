import nodemailer from "nodemailer";
import { resend } from "./resend.js";
import { env } from "../config/env.js";
import { describeMailError, maskEmailAddress, maskEmailsInText } from "./mask-email.js";
import { stripEmojis } from "../modules/admin-ops/emails/email-text.js";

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
 * says "too fast", new emails wait too (cooldown) instead of being refused one by one. In memory: a restart drops
 * what is still waiting (logged as given up only when every try failed).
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
} = {}) => {
  let pausedUntil = 0;
  let waiting = 0;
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
    } catch (error) {
      const temporary = isTemporaryMailError(error);
      if (temporary) pause();
      if (temporary && attempt + 1 < delaysMs.length) return later(item, attempt + 1);
      waiting -= 1;
      logger?.error?.(`[EmailService] Gave up after ${attempt + 2} tries: ${item.label}:`, describeMailError(error));
    }
  };
  return {
    pause,
    isPaused,
    waitingCount: () => waiting,
    /** true when the email will be tried again later; false when too many already wait. */
    enqueue: (mail, label = "email") => {
      if (waiting >= maxWaiting) return false;
      waiting += 1;
      later({ mail, label }, 0);
      return true;
    },
  };
};

// The transporter is read at send time (a test may replace its sendMail).
let mailRetry = createMailRetryQueue({ send: (mail) => smtpTransporter.sendMail(mail) });
/** Tests only: a queue with short delays or fake timers. */
export const setMailRetryQueueForTesting = (options = null) => {
  mailRetry = createMailRetryQueue({ send: (mail) => smtpTransporter.sendMail(mail), ...(options || {}) });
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

export const sendEmailNow = async ({ to, subject: rawSubject, title: rawTitle, html: rawHtmlBody, text: rawText, rawHtml = false, replyTo = null }) => {
  const subject = stripEmojis(rawSubject);
  const title = stripEmojis(rawTitle);
  const html = stripEmojis(rawHtmlBody);
  const text = stripEmojis(rawText);
  const reply = cleanReplyTo(replyTo);
  const fromEmail = env.SMTP_FROM_EMAIL || env.RESEND_FROM_EMAIL || `"Catalance" <${env.SMTP_USER || "info@catalance.in"}>`;
  const finalHtml = rawHtml ? (html || text) : wrapHtml(title || subject, html || `<p>${text}</p>`);

  const mail = {
    from: fromEmail,
    to,
    subject,
    html: finalHtml,
    text: text || undefined,
    ...(reply ? { replyTo: reply } : {})
  };
  const label = `${maskEmailAddress(to)}: ${maskEmailsInText(subject)}`;
  // Round 6 (lead): Hostinger refused for a short while (rate limit): Resend if set up, else it is sent again later.
  let retryLater = false;
  const queueForLater = () => {
    if (!retryLater || !smtpTransporter || !mailRetry.enqueue(mail, label)) return false;
    console.warn(`[EmailService] Hostinger asked us to slow down: will send again in a few minutes: ${label}`);
    return true;
  };

  // Try SMTP (Hostinger) first
  if (smtpTransporter && mailRetry.isPaused()) {
    retryLater = true; // Hostinger said "too fast" a moment ago: do not add another refusal
  } else if (smtpTransporter) {
    try {
      const info = await smtpTransporter.sendMail(mail);
      console.log(`[EmailService] 📧 Hostinger SMTP Email sent to ${label} (ID: ${info.messageId})`);
      return true;
    } catch (smtpError) {
      console.error("[EmailService] Hostinger SMTP error:", describeMailError(smtpError));
      if (isTemporaryMailError(smtpError)) {
        mailRetry.pause();
        retryLater = true;
      }
    }
  }

  // Fallback to Resend if configured
  if (resend) {
    try {
      const from = env.RESEND_FROM_EMAIL || "Catalance <info@catalance.in>";
      const data = await resend.emails.send({
        from,
        to,
        subject,
        html: finalHtml,
        ...(reply ? { replyTo: reply } : {}),
      });

      if (data.error) {
        console.error("[EmailService] Resend API Error:", describeMailError(data.error));
        return queueForLater();
      }

      console.log(`[EmailService] 📧 Resend Email sent to ${maskEmailAddress(to)}: ${maskEmailsInText(subject)} (ID: ${data.data?.id})`);
      return true;
    } catch (error) {
      console.error("[EmailService] Failed to send email via Resend:", describeMailError(error));
      return queueForLater();
    }
  }

  if (queueForLater()) return true;

  console.warn("[EmailService] No active email provider (SMTP or Resend). Skipping email:", maskEmailsInText(subject));
  return false;
};
