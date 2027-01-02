// Round 8 (P2): an admin edits a team member's login email and alert email (senior's final fix list 2.7 and
// section 7: "Let admin change a manager's login email and alert email").
//
//   Login email (User.email): checked (one valid address), lower case, unique (any case), audit note, and a
//     notice to the old and the new address (best effort: a mail that does not go out never undoes the
//     change). Sessions are not touched: the login token is read by user id (middlewares/require-auth.js), so
//     a signed-in manager stays signed in and signs in with the new address next time.
//   Alert email (User.alertEmail, nullable): where team and manager alert emails go instead of the login
//     email (lib/alert-email.js). Empty = the login email. The same address as the login email is kept empty.
// Team accounts only (admin, project manager, sub-admin): clients and experts change their own email.
//
//   createStaffEmails({ prisma, sendEmail, logger }) → { getEmails, updateEmails, recordLoginEmailChange }

import { alertEmailColumnUsable, isMissingAlertEmailColumn, isValidEmail, normalizeEmail } from "../../lib/alert-email.js";
import { maskEmailAddress } from "../../lib/mask-email.js";

export const STAFF_EMAIL_ROLES = Object.freeze(["ADMIN", "PROJECT_MANAGER", "SUBADMIN"]);
export const EMAILS_CHANGED_AUDIT_ACTION = "USER_EMAILS_CHANGED";
export const EMAIL_CHANGED_KEY = "account.email_changed";
export const ALERT_EMAIL_NOT_READY =
  "The alert email needs the latest database update (migration 20270102121000_user_alert_email). The login email works already.";

const text = (value) => String(value ?? "").trim();
const rolesOf = (user) => [user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])].map((role) => String(role || "").toUpperCase());
export const isStaffAccount = (user) => rolesOf(user).some((role) => STAFF_EMAIL_ROLES.includes(role));

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const toHtml = (body) =>
  String(body)
    .split(/\n{2,}/)
    .map((part) => `<p>${escapeHtml(part).replace(/\n/g, "<br>")}</p>`)
    .join("");

/** The notices for a login email change → [{ to, subject, text }]. The other address is masked in each. */
export const loginEmailNotices = ({ fullName, oldEmail, newEmail }) => {
  const hi = `Hi ${text(fullName).split(/\s+/)[0] || "there"},`;
  const subject = "Your Catalance login email was changed";
  const help = "If you did not expect this, reply to this email or tell the Catalance team.";
  return [
    oldEmail
      ? {
          to: oldEmail,
          subject,
          text: `${hi}\n\nA Catalance admin changed the email you use to sign in. From now on you sign in with ${maskEmailAddress(newEmail)}. This address no longer signs you in.\n\n${help}`,
        }
      : null,
    {
      to: newEmail,
      subject,
      text: `${hi}\n\nA Catalance admin changed the email you use to sign in to this address. Your password is the same. If you are signed in now, you stay signed in.\n\n${help}`,
    },
  ].filter(Boolean);
};

/** The notice to a new alert email → { to, subject, text }. */
export const alertEmailNotice = ({ fullName, alertEmail }) => ({
  to: alertEmail,
  subject: "Catalance alerts now come to this address",
  text: `Hi ${text(fullName).split(/\s+/)[0] || "there"},\n\nA Catalance admin set this address for your Catalance alerts (project and team alerts). You still sign in with your login email.\n\nIf you did not expect this, reply to this email or tell the Catalance team.`,
});

/**
 * Checks the admin's input against the account → { email?, alertEmail? } (only the fields that change).
 * email: a valid address, lower case; alertEmail: a valid address, or "" / null to go back to the login email.
 */
export const checkEmailChange = ({ user, email, alertEmail }) => {
  const out = {};
  if (email !== undefined) {
    const next = normalizeEmail(email);
    if (!isValidEmail(next)) throw fail("Write one valid login email address.");
    if (next !== normalizeEmail(user.email)) out.email = next;
  }
  if (alertEmail !== undefined) {
    const raw = alertEmail === null ? "" : normalizeEmail(alertEmail);
    if (raw && !isValidEmail(raw)) throw fail("Write one valid alert email address, or leave it empty to use the login email.");
    const loginAfter = out.email || normalizeEmail(user.email);
    const next = !raw || raw === loginAfter ? null : raw;
    const current = user.alertEmail ? normalizeEmail(user.alertEmail) : null;
    if (next !== current) out.alertEmail = next;
  }
  return out;
};

export const createStaffEmails = ({ prisma, sendEmail = null, logger = console } = {}) => {
  const db = prisma;
  const mailer = async (payload) => {
    if (typeof sendEmail === "function") return sendEmail(payload);
    const { sendEmail: realSend } = await import("../../lib/email-service.js");
    return realSend(payload);
  };
  const sendNotice = async (notice) => {
    try {
      return Boolean(await mailer({ ...notice, title: notice.subject, html: toHtml(notice.text), emailKey: EMAIL_CHANGED_KEY }));
    } catch (error) {
      logger.warn?.(`[staff-emails] notice to ${maskEmailAddress(notice.to)} not sent:`, error?.message || error);
      return false;
    }
  };

  const BASE_SELECT = Object.freeze({ id: true, fullName: true, email: true, role: true, roles: true, status: true, deletedAt: true });

  /** The account with alertEmail when the column is there (else alertEmail null, ready false). */
  const loadUser = async (userId) => {
    const id = text(userId);
    if (!id) throw fail("Choose a team member.");
    let user = null;
    let ready = alertEmailColumnUsable();
    if (ready) {
      try {
        user = await db.user.findUnique({ where: { id }, select: { ...BASE_SELECT, alertEmail: true } });
      } catch (error) {
        if (!isMissingAlertEmailColumn(error)) throw error;
        ready = false;
      }
    }
    if (!ready) user = await db.user.findUnique({ where: { id }, select: BASE_SELECT });
    if (!user || user.deletedAt) throw fail("Team member not found.", 404);
    if (!isStaffAccount(user)) throw fail("Only team accounts (admins and project managers) can be changed here.", 400);
    return { user: { ...user, alertEmail: ready ? user.alertEmail || null : null }, ready };
  };

  const present = (user, ready) => ({
    id: user.id,
    fullName: user.fullName,
    role: user.role,
    email: user.email,
    alertEmail: user.alertEmail || null,
    alertsGoTo: user.alertEmail || user.email,
    alertEmailReady: ready,
  });

  /** GET: the two addresses. */
  const getEmails = async (userId) => {
    const { user, ready } = await loadUser(userId);
    return present(user, ready);
  };

  const writeAudit = async ({ user, actorId, before, after, via }) => {
    if (typeof db.engagementAdminAuditLog?.create !== "function") return;
    try {
      await db.engagementAdminAuditLog.create({
        data: {
          adminId: actorId || null,
          targetUserId: user.id,
          action: EMAILS_CHANGED_AUDIT_ACTION,
          entityType: "USER",
          entityId: user.id,
          oldValue: before,
          newValue: { ...after, via },
          reason: via === "project_manager_edit" ? "Changed in Admin → Project managers → Edit." : "Changed in Admin → Login and alert email.",
        },
      });
    } catch (error) {
      logger.warn?.("[staff-emails] audit note not saved:", error?.message || error);
    }
  };

  /**
   * After a login email change made elsewhere (Admin → Project managers → Edit PM): the audit note and the two
   * notices. Best effort, never throws. → { notices: n }
   */
  const recordLoginEmailChange = async ({ userId, actorId = null, fullName = "", oldEmail, newEmail, via = "project_manager_edit" }) => {
    if (!oldEmail || !newEmail || normalizeEmail(oldEmail) === normalizeEmail(newEmail)) return { notices: 0 };
    await writeAudit({ user: { id: userId }, actorId, before: { email: oldEmail }, after: { email: newEmail }, via });
    let notices = 0;
    for (const notice of loginEmailNotices({ fullName, oldEmail, newEmail })) if (await sendNotice(notice)) notices += 1;
    return { notices };
  };

  /**
   * PATCH: { email?, alertEmail? } for one team member. → { ...present, changed: { email, alertEmail }, notices }
   * 400 bad address, 404 unknown account, 409 the login email belongs to another account, 503 alert email
   * before the migration.
   */
  const updateEmails = async ({ userId, actorId = null, email, alertEmail } = {}) => {
    if (email === undefined && alertEmail === undefined) throw fail("Nothing to change.");
    const { user, ready } = await loadUser(userId);
    const change = checkEmailChange({ user, email, alertEmail });
    if (change.alertEmail !== undefined && !ready) throw fail(ALERT_EMAIL_NOT_READY, 503);
    if (!Object.keys(change).length) return { ...present(user, ready), changed: { email: false, alertEmail: false }, notices: 0 };
    if (change.email) {
      const owner = await db.user.findFirst({ where: { email: { equals: change.email, mode: "insensitive" }, id: { not: user.id } }, select: { id: true } });
      if (owner) throw fail("Another account already uses this login email.", 409);
    }
    let updated;
    try {
      updated = await db.user.update({
        where: { id: user.id },
        data: change,
        select: { ...BASE_SELECT, ...(ready ? { alertEmail: true } : {}) },
      });
    } catch (error) {
      if (error?.code === "P2002") throw fail("Another account already uses this login email.", 409);
      if (isMissingAlertEmailColumn(error)) throw fail(ALERT_EMAIL_NOT_READY, 503);
      throw error;
    }
    const alertAfter = change.alertEmail !== undefined ? change.alertEmail : updated?.alertEmail ?? user.alertEmail;
    const after = { ...user, ...updated, alertEmail: ready ? alertAfter || null : null };
    const before = {};
    const next = {};
    if (change.email) {
      before.email = user.email;
      next.email = change.email;
    }
    if (change.alertEmail !== undefined) {
      before.alertEmail = user.alertEmail || null;
      next.alertEmail = change.alertEmail;
    }
    await writeAudit({ user, actorId, before, after: next, via: "admin_emails" });
    let notices = 0;
    if (change.email) {
      for (const notice of loginEmailNotices({ fullName: user.fullName, oldEmail: user.email, newEmail: change.email })) if (await sendNotice(notice)) notices += 1;
    }
    if (change.alertEmail) {
      if (await sendNotice(alertEmailNotice({ fullName: user.fullName, alertEmail: change.alertEmail }))) notices += 1;
    }
    logger.info?.(`[staff-emails] ${user.id}: ${Object.keys(change).join(" and ")} changed`);
    return { ...present(after, ready), changed: { email: Boolean(change.email), alertEmail: change.alertEmail !== undefined }, notices };
  };

  return { getEmails, updateEmails, recordLoginEmailChange };
};
