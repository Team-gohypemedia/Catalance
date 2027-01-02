// Round 8 (P2): a team member's alert email (User.alertEmail; Admin → Project managers → "Login and alert
// email"). When set, the team and manager alert emails go there instead of the login email. The one helper
// every place uses:
//   - lib/notification-util.js sendNotificationToUser: the email copy of every notification to that person
//     (team alerts, "project assigned", approvals and other alerts to managers and admins)
//   - modules/ai-pm/messenger.js + contacts.js alertTargets: the AI project manager's alerts to the Catalance
//     project manager (decisions, ops alerts, requests for a person, the Rules "Send test alert")
//   - modules/projects/pm-handover.js: the handover email to the new project manager
//   - modules/projects/pm-morning-summary.js: the morning summary email
// Login, codes and password emails keep using the login email (modules/users/user.service.js).
//
// The column may not exist yet on an old database, or the Prisma client may be older than the schema: every
// read here is guarded, falls back to the login email and never throws. After a "missing column" answer the
// lookup is skipped for 10 minutes, so an old database is not asked again on every notification.

const EMAIL_RE = /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[^\s@<>()[\],;:"]{2,}$/;
const RETRY_AFTER_MS = 10 * 60 * 1000;

let unavailableUntil = 0;

/** "  Name@Mail.com " → "name@mail.com". */
export const normalizeEmail = (value) => String(value ?? "").trim().toLowerCase();

/** A usable email address (one address, at most 254 characters). */
export const isValidEmail = (value) => {
  const email = normalizeEmail(value);
  return email.length > 0 && email.length <= 254 && EMAIL_RE.test(email);
};

/** The address a team alert for this user goes to: the alert email when set, else the login email ("" = none). */
export const alertEmailOf = (user) => {
  if (isValidEmail(user?.alertEmail)) return normalizeEmail(user.alertEmail);
  return isValidEmail(user?.email) ? String(user.email).trim() : "";
};

/** True for the error Prisma / Postgres give when User.alertEmail is not there yet. */
export const isMissingAlertEmailColumn = (error) => {
  if (!error) return false;
  if (error.code === "P2022") return true;
  return /alertEmail/.test(String(error.message || ""));
};

/** False for a while after the database said the column is missing. */
export const alertEmailColumnUsable = (at = Date.now()) => at >= unavailableUntil;

/** The saved alert email of a user ("" when none, or when the column is not there yet). Never throws. */
export const readAlertEmail = async (db, userId, { logger = null } = {}) => {
  if (!userId || typeof db?.user?.findUnique !== "function" || !alertEmailColumnUsable()) return "";
  try {
    const row = await db.user.findUnique({ where: { id: String(userId) }, select: { alertEmail: true } });
    return isValidEmail(row?.alertEmail) ? normalizeEmail(row.alertEmail) : "";
  } catch (error) {
    if (isMissingAlertEmailColumn(error)) {
      unavailableUntil = Date.now() + RETRY_AFTER_MS;
      logger?.warn?.("[alert-email] User.alertEmail is not in the database yet: alerts go to the login email.");
    }
    return "";
  }
};

/**
 * The address for a team alert to `user` ({ id, email, alertEmail? }): the alert email when set, else the
 * login email. A user object that already carries alertEmail is not read again. "" when there is none.
 */
export const resolveAlertEmail = async (db, user, options = {}) => {
  if (!user) return "";
  if (user.alertEmail !== undefined) return alertEmailOf(user);
  const saved = await readAlertEmail(db, user.id, options);
  return saved || alertEmailOf(user);
};

/** The same user with alertEmail read (null when none), for code that calls alertEmailOf later. */
export const withAlertEmail = async (db, user, options = {}) => {
  if (!user || user.alertEmail !== undefined || !user.id) return user;
  const saved = await readAlertEmail(db, user.id, options);
  return { ...user, alertEmail: saved || null };
};

/** Tests only. */
export const __resetAlertEmailForTests = () => {
  unavailableUntil = 0;
};
