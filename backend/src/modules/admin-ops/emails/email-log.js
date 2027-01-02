// round 8 (P3): the email health log (Admin → Emails → Sent and failed). One row per email the server sends:
// who it went to, the subject, its Admin → Emails key, the status (sent / queued / retrying / failed), how many
// tries, a short reason when it failed (the SMTP code and text, never a password or key), and what is needed
// to send it again. Table email_logs (migration 20270102120000_email_log).
//
// Safety:
//   - codes, password links, magic links and login emails keep NO body: only who, when and the subject (with
//     any long number hidden). They can't be sent again from the admin (the code or link expired anyway);
//   - writing a row never blocks or fails an email: every write is best effort, runs after the send and never
//     throws. When the table does not exist yet (the migration is not applied, or the Prisma client is older),
//     logging switches itself off for a while and emails go out as before;
//   - nothing is written until the server turns the log on at boot (enableEmailLog, called by startCronJobs),
//     so tests and scripts that import the email sender never touch a database.
//
//   createEmailLogStore({ getPrisma, now?, logger? })  → { create, update, get, list, counts, findWaiting, expireWaiting, prune }
//   createEmailLogHandle({ store, base?, id?, attempts? }) → { sent, waiting, failed, settled, attempts }
//   enableEmailLog(store?) / getEmailLog() / setEmailLogForTesting(store)
//   isSensitiveEmail({ emailKey, subject }), shortMailError(error), plainMailReason({ status, lastError })

export const EMAIL_LOG_STATUS = Object.freeze({ SENT: "sent", QUEUED: "queued", RETRYING: "retrying", FAILED: "failed" });
export const WAITING_STATUSES = Object.freeze([EMAIL_LOG_STATUS.QUEUED, EMAIL_LOG_STATUS.RETRYING]);
export const RESUME_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const KEEP_DAYS = 90;

const DAY = 24 * 60 * 60 * 1000;
const OFF_FOR_MS = 10 * 60 * 1000;
const MAX_ERROR = 240;
const MAX_SUBJECT = 300;
const MAX_RECIPIENTS = 1000;

// ------------------------------------------------------------------ pure helpers

/** Keys whose body is never kept (codes and links). */
export const SENSITIVE_EMAIL_KEYS = Object.freeze(new Set(["account.otp", "account.password_reset", "account.magic_link", "account.login_code"]));
const SENSITIVE_SUBJECT_RE =
  /\b(verification|verify|sign[\s-]?in|log[\s-]?in|one[\s-]?time|otp|pass)\s*(code|link|passcode|otp)\b|\bverify your email\b|\bpassword\b|\bmagic link\b|\botp\b/i;

/** A code, password link, magic link or login email: only metadata is kept. */
export const isSensitiveEmail = ({ emailKey = null, subject = "" } = {}) =>
  SENSITIVE_EMAIL_KEYS.has(String(emailKey || "").trim()) || SENSITIVE_SUBJECT_RE.test(String(subject || ""));

/** Any long number in a sensitive subject hidden (a subject should never carry a code, but just in case). */
export const safeSubject = (subject, sensitive = false) => {
  const text = String(subject ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_SUBJECT);
  return sensitive ? text.replace(/\d{4,}/g, "******") : text;
};

/** The recipients as one line ("a@x.com, b@y.com"). */
export const recipientsText = (to) => {
  const list = (Array.isArray(to) ? to : String(to ?? "").split(","))
    .map((entry) => String(entry ?? "").trim())
    .filter(Boolean);
  return list.join(", ").slice(0, MAX_RECIPIENTS);
};

const SECRET_PATTERNS = [
  /\bre_[A-Za-z0-9_]{8,}\b/g, // Resend keys
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\b(pass(word)?|pwd|api[_-]?key|token|secret)\s*[:=]\s*\S+/gi,
];

/**
 * An error (SMTP, Resend, a plain string) as one short line for the admin: the SMTP code and text, with
 * addresses masked and anything that looks like a password or key removed. `secrets` = exact values to hide
 * (the server's SMTP password and API keys).
 */
export const shortMailError = (error, { secrets = [] } = {}) => {
  if (error === null || error === undefined || error === "") return null;
  let text;
  if (typeof error === "string") text = error;
  else {
    const code = error?.responseCode ? String(error.responseCode) : "";
    const message = String(error?.response || error?.message || error?.name || "");
    const errorCode = String(error?.code || "");
    const kind = /^E(TIMEDOUT|CONNECTION|SOCKET|DNS|CONNRESET|CONNREFUSED|NOTFOUND|AUTH)$/.test(errorCode) && !message.includes(errorCode) ? `${errorCode} ` : "";
    text = `${kind}${code && !message.includes(code) ? `${code} ` : ""}${message}`.trim();
    if (!text) {
      try {
        text = JSON.stringify(error);
      } catch {
        text = "unknown error";
      }
    }
  }
  for (const secret of secrets) {
    const value = String(secret || "").trim();
    if (value.length >= 4) text = text.split(value).join("[hidden]");
  }
  for (const pattern of SECRET_PATTERNS) text = text.replace(pattern, "[hidden]");
  text = text.replace(/([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, (_m, local, domain) => `${String(local).slice(0, 2)}***@${domain}`);
  text = text.replace(/\s+/g, " ").trim();
  return text.length > MAX_ERROR ? `${text.slice(0, MAX_ERROR - 1)}…` : text || null;
};

const REASONS = [
  [/ratelimit|rate limit|sending limit|too many emails (sent|per)|4\.7\.1|throttl|slow down|try again later/i, "Hostinger sending limit"],
  [/\b535\b|5\.7\.8|invalid login|authentication (failed|unsuccessful)|auth(entication)? failed|username and password/i, "The email login was refused: check SMTP_USER and SMTP_PASS on the server"],
  [/\b552\b|mailbox full|quota|over quota|insufficient storage/i, "The mailbox of the person is full"],
  [/\b55[03]\b|5\.1\.1|user unknown|no such user|does not exist|mailbox unavailable|recipient (address )?rejected|invalid recipient/i, "The email address does not exist"],
  [/\b554\b|spam|blocked|blacklist|policy|5\.7\.1/i, "The receiving server refused it (spam filter or block)"],
  [/ENOTFOUND|EDNS|getaddrinfo/i, "The email server name was not found"],
  [/ETIMEDOUT|ECONNECTION|ECONNREFUSED|ESOCKET|ECONNRESET|timeout|timed out|socket/i, "Could not reach the email server"],
  [/no email sender|no active email provider/i, "No email sender is set up on the server"],
  [/too many emails waiting|queue is full/i, "Too many emails were waiting, so this one was not tried again"],
  [/24 hours/i, "Still not sent after 24 hours"],
  [/restart/i, "The server restarted and codes or links are not sent again"],
  [/resend/i, "The backup sender (Resend) refused it"],
];

/** The reason in plain words for the admin ("Hostinger sending limit, will retry"). */
export const plainMailReason = ({ status, lastError } = {}) => {
  if (status === EMAIL_LOG_STATUS.SENT) return "Sent";
  const error = String(lastError || "");
  const match = REASONS.find(([pattern]) => pattern.test(error));
  const base = match ? match[1] : error ? "Not sent" : status === EMAIL_LOG_STATUS.FAILED ? "Not sent" : "Waiting to be sent";
  if (WAITING_STATUSES.includes(status)) return `${base}, will retry`;
  return base;
};

/** The body needed to send the email again (never for sensitive emails). */
export const retryPayloadOf = (mail = {}, sensitive = false) => {
  if (sensitive) return null;
  const payload = {
    to: mail.to,
    subject: mail.subject || "",
    html: mail.html || null,
    text: mail.text || null,
  };
  if (mail.replyTo) payload.replyTo = mail.replyTo;
  return payload;
};

/** One row for the admin screen. */
export const emailLogView = (row, { labelOf = () => null } = {}) => ({
  id: row.id,
  to: row.recipients || "",
  subject: row.subject || "",
  emailKey: row.emailKey || null,
  emailLabel: (row.emailKey && labelOf(row.emailKey)) || null,
  status: row.status,
  attempts: Number(row.attempts) || 0,
  provider: row.provider || null,
  reason: plainMailReason(row),
  lastError: row.lastError || null,
  sensitive: Boolean(row.sensitive),
  canRetry: row.status === EMAIL_LOG_STATUS.FAILED && !row.sensitive && Boolean(row.payload),
  createdAt: row.createdAt || null,
  sentAt: row.sentAt || null,
  updatedAt: row.updatedAt || null,
});

// ------------------------------------------------------------------ the store (best effort)

const isMissingTable = (error) =>
  ["P2021", "P2022"].includes(error?.code) || /does not exist|no such table|relation .* does not exist/i.test(String(error?.message || ""));

export const createEmailLogStore = ({ getPrisma, now = () => Date.now(), logger = console } = {}) => {
  let offUntil = 0;
  let warnedAt = 0;

  const warn = (message) => {
    if (now() - warnedAt < OFF_FOR_MS) return;
    warnedAt = now();
    logger?.warn?.(`[EmailLog] ${message}`);
  };

  /** The emailLog delegate, or null when logging is off (no table yet, no client). */
  const table = async () => {
    if (now() < offUntil) return null;
    try {
      const db = await getPrisma();
      if (!db?.emailLog) {
        offUntil = now() + OFF_FOR_MS;
        warn("the email log table is not in the Prisma client yet (run prisma generate and apply 20270102120000_email_log): emails go out without a log.");
        return null;
      }
      return db.emailLog;
    } catch (error) {
      warn(`the email log is not available: ${error?.message || error}`);
      return null;
    }
  };

  const failed = (error) => {
    if (isMissingTable(error)) {
      offUntil = now() + OFF_FOR_MS;
      warn("the email_logs table does not exist yet (apply 20270102120000_email_log): emails go out without a log.");
    } else warn(`a log row was not written: ${error?.message || error}`);
  };

  /** Writes (best effort). */
  const create = async (data) => {
    const t = await table();
    if (!t) return null;
    try {
      const row = await t.create({ data, select: { id: true } });
      return row?.id || null;
    } catch (error) {
      failed(error);
      return null;
    }
  };

  const update = async (id, data) => {
    if (!id) return false;
    const t = await table();
    if (!t) return false;
    try {
      await t.update({ where: { id: String(id) }, data });
      return true;
    } catch (error) {
      failed(error);
      return false;
    }
  };

  /** Reads for the admin (they throw a plain error when the table is missing, so the page can say so). */
  const reader = async () => {
    const db = await getPrisma();
    if (!db?.emailLog) {
      const error = new Error("The email log is not set up on this server yet. Apply the migration 20270102120000_email_log and restart the server.");
      error.statusCode = 503;
      error.code = "EMAIL_LOG_NOT_READY";
      throw error;
    }
    return db.emailLog;
  };
  const readSafely = async (work) => {
    try {
      return await work(await reader());
    } catch (error) {
      if (error?.code === "EMAIL_LOG_NOT_READY") throw error;
      if (isMissingTable(error)) {
        const plain = new Error("The email log table does not exist yet. Apply the migration 20270102120000_email_log.");
        plain.statusCode = 503;
        plain.code = "EMAIL_LOG_NOT_READY";
        throw plain;
      }
      throw error;
    }
  };

  const get = (id) => readSafely((t) => t.findUnique({ where: { id: String(id || "") } }));

  const list = ({ statuses = null, days = 7, limit = 100, search = "" } = {}) =>
    readSafely((t) => {
      const where = { createdAt: { gte: new Date(now() - Math.max(1, Number(days) || 7) * DAY) } };
      if (Array.isArray(statuses) && statuses.length) where.status = { in: statuses };
      const term = String(search || "").trim().slice(0, 120);
      if (term) where.OR = [{ recipients: { contains: term, mode: "insensitive" } }, { subject: { contains: term, mode: "insensitive" } }, { emailKey: { contains: term, mode: "insensitive" } }];
      return t.findMany({ where, orderBy: { createdAt: "desc" }, take: Math.max(1, Math.min(Number(limit) || 100, 500)) });
    });

  /** { sent, failed, waiting, total } for the last `days` days. */
  const counts = ({ days = 7 } = {}) =>
    readSafely(async (t) => {
      const since = new Date(now() - Math.max(1, Number(days) || 7) * DAY);
      const result = { sent: 0, failed: 0, waiting: 0, total: 0 };
      if (typeof t.groupBy === "function") {
        const groups = await t.groupBy({ by: ["status"], where: { createdAt: { gte: since } }, _count: { _all: true } });
        for (const group of groups) {
          const n = Number(group?._count?._all ?? group?._count ?? 0) || 0;
          result.total += n;
          if (group.status === EMAIL_LOG_STATUS.SENT) result.sent += n;
          else if (group.status === EMAIL_LOG_STATUS.FAILED) result.failed += n;
          else if (WAITING_STATUSES.includes(group.status)) result.waiting += n;
        }
        return result;
      }
      for (const status of Object.values(EMAIL_LOG_STATUS)) {
        const n = await t.count({ where: { status, createdAt: { gte: since } } });
        result.total += n;
        if (status === EMAIL_LOG_STATUS.SENT) result.sent += n;
        else if (status === EMAIL_LOG_STATUS.FAILED) result.failed += n;
        else result.waiting += n;
      }
      return result;
    });

  /**
   * Rows still waiting (queued / retrying) that are younger than maxAgeMs: sent again after a restart.
   * before = only rows written before this time (not the ones this server has just queued itself).
   */
  const findWaiting = async ({ maxAgeMs = RESUME_MAX_AGE_MS, limit = 500, before = null } = {}) => {
    const t = await table();
    if (!t) return [];
    try {
      const createdAt = { gte: new Date(now() - maxAgeMs) };
      if (before) createdAt.lt = new Date(before);
      return await t.findMany({
        where: { status: { in: [...WAITING_STATUSES] }, createdAt },
        orderBy: { createdAt: "asc" },
        take: limit,
      });
    } catch (error) {
      failed(error);
      return [];
    }
  };

  /** Rows still waiting after maxAgeMs: marked failed (the admin can still retry them). */
  const expireWaiting = async ({ maxAgeMs = RESUME_MAX_AGE_MS } = {}) => {
    const t = await table();
    if (!t) return 0;
    try {
      const result = await t.updateMany({
        where: { status: { in: [...WAITING_STATUSES] }, createdAt: { lt: new Date(now() - maxAgeMs) } },
        data: { status: EMAIL_LOG_STATUS.FAILED, lastError: "Still not sent after 24 hours" },
      });
      return Number(result?.count) || 0;
    } catch (error) {
      failed(error);
      return 0;
    }
  };

  /** Rows older than KEEP_DAYS days are deleted (the log never grows without end). */
  const prune = async ({ keepDays = KEEP_DAYS } = {}) => {
    const t = await table();
    if (!t) return 0;
    try {
      const result = await t.deleteMany({ where: { createdAt: { lt: new Date(now() - keepDays * DAY) } } });
      return Number(result?.count) || 0;
    } catch (error) {
      failed(error);
      return 0;
    }
  };

  return { create, update, get, list, counts, findWaiting, expireWaiting, prune, now };
};

// ------------------------------------------------------------------ one email's log entry

/**
 * The log entry of one email. The first outcome creates the row (one insert), later ones update it.
 * Calls never throw and are not awaited by the sender; settled() resolves when every write is done.
 * base = { to, subject, emailKey, sensitive, payload }; id = an existing row (a retry or a restart).
 */
export const createEmailLogHandle = ({ store = null, base = {}, id = null, attempts = 0 } = {}) => {
  let chain = id ? Promise.resolve(String(id)) : null;
  let tries = Math.max(0, Number(attempts) || 0);
  const now = () => new Date(store?.now ? store.now() : Date.now());

  const write = (patch) => {
    if (!store) return Promise.resolve(null);
    if (!chain) {
      const sensitive = Boolean(base.sensitive);
      chain = store
        .create({
          recipients: recipientsText(base.to),
          subject: safeSubject(base.subject, sensitive),
          emailKey: base.emailKey ? String(base.emailKey).slice(0, 80) : null,
          sensitive,
          payload: sensitive ? null : base.payload ?? null,
          ...patch,
        })
        .catch(() => null);
    } else {
      chain = chain.then(async (rowId) => {
        if (rowId) await store.update(rowId, patch).catch(() => false);
        return rowId;
      });
    }
    return chain;
  };

  const tried = (more = 1) => {
    tries += Math.max(0, more);
    return tries;
  };

  return {
    attempts: () => tries,
    /** Sent by a provider. */
    sent: ({ provider = "smtp", more = 1 } = {}) =>
      write({ status: EMAIL_LOG_STATUS.SENT, provider, attempts: tried(more), sentAt: now(), lastError: null }),
    /** Waiting for the next try (queued = not tried again yet; retrying = a retry failed and another waits). */
    waiting: ({ status = EMAIL_LOG_STATUS.QUEUED, error = null, more = 1, secrets = [] } = {}) =>
      write({ status, attempts: tried(more), lastError: shortMailError(error, { secrets }) }),
    /** Given up. */
    failed: ({ error = null, more = 1, secrets = [] } = {}) =>
      write({ status: EMAIL_LOG_STATUS.FAILED, attempts: tried(more), lastError: shortMailError(error, { secrets }) || "Not sent" }),
    settled: () => chain || Promise.resolve(null),
  };
};

// ------------------------------------------------------------------ the shared log

let shared = null;

/** The server's log (null until enableEmailLog at boot: nothing is written before). */
export const getEmailLog = () => shared;

/** Called once at boot (startCronJobs): the real store, with the real Prisma client loaded lazily. */
export const enableEmailLog = (store = null) => {
  if (store) shared = store;
  else if (!shared) shared = createEmailLogStore({ getPrisma: async () => (await import("../../../lib/prisma.js")).prisma });
  return shared;
};

/** Tests only. */
export const setEmailLogForTesting = (store) => {
  shared = store;
};
