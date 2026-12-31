// Contact Inquiries (round 4, E2): status NEW / REPLIED / CLOSED, reply by email or WhatsApp, the alert
// recipients as an admin setting and a team alert for each new inquiry.
//
//   Admin → Contact Inquiries:
//     list with filters (status) and counts; Reply (email: sendEmail with replyTo, logged, sets REPLIED;
//     WhatsApp: the admin WhatsApp send, only when the person wrote to us on WhatsApp in the last 24 hours,
//     else "a template is needed"); Close / Reopen; Settings (alert emails, team alert on/off, reply-to)
//     with Save / History / Restore (whatsapp_bot_settings key "contact_inquiry_settings").
//
// Every reply is also written to the admin activity log (EngagementAdminAuditLog, entityType
// CONTACT_INQUIRY) so the full history is kept; the inquiry row keeps the last one (replyNote).
// Before the migration 20261231123000_contact_inquiry_status is applied the list still works (no status).

import { createVersionedSetting, realPrisma } from "../admin-ops/versioned-setting.js";
import { stripEmojis, textToHtml } from "../admin-ops/emails/email-text.js";

/** Today's inbox for contact alerts (the code constant; the setting starts from it). */
export const DEFAULT_CONTACT_ALERT_EMAIL = "catalanceofficial@gmail.com";
export const CONTACT_SETTINGS_KEY = "contact_inquiry_settings";
export const INQUIRY_STATUS = Object.freeze({ NEW: "NEW", REPLIED: "REPLIED", CLOSED: "CLOSED" });
export const INQUIRY_STATUSES = Object.freeze(Object.values(INQUIRY_STATUS));
export const WHATSAPP_WINDOW_HOURS = 24;
const MAX_REPLY = 4000;
const EMAIL_RE = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

export class InquiryError extends Error {
  constructor(message, statusCode = 400, code = null) {
    super(message);
    this.name = "InquiryError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

const cleanEmails = (list) =>
  [...new Set((Array.isArray(list) ? list : String(list || "").split(/[\s,;]+/)).map((value) => String(value || "").trim().toLowerCase()).filter((value) => EMAIL_RE.test(value)))].slice(0, 10);

export const normalizeContactSettings = (raw) => {
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const alertEmails = Array.isArray(value.alertEmails) ? cleanEmails(value.alertEmails) : [DEFAULT_CONTACT_ALERT_EMAIL];
  const replyTo = cleanEmails([value.replyTo])[0] || "";
  return {
    alertEmails,
    teamAlert: value.teamAlert !== false,
    replyTo,
    newsletterAlerts: value.newsletterAlerts !== false,
  };
};

let sharedSettings = null;
export const getContactSettingsStore = () => {
  if (!sharedSettings) sharedSettings = createVersionedSetting({ key: CONTACT_SETTINGS_KEY, normalize: normalizeContactSettings, getPrisma: realPrisma });
  return sharedSettings;
};
export const setContactSettingsStoreForTesting = (store) => {
  sharedSettings = store;
};

const phoneDigits = (value) => {
  const digits = String(value ?? "").replace(/\D/g, "");
  return /^[6-9]\d{9}$/.test(digits) ? `91${digits}` : digits;
};

const isMissingColumn = (error) =>
  ["P2022", "P2009"].includes(error?.code) ||
  error?.name === "PrismaClientValidationError" ||
  /Unknown (argument|field)|column .* does not exist/i.test(String(error?.message || ""));

/**
 * @param deps.db           Prisma client
 * @param deps.settings     the versioned setting store (current())
 * @param deps.sendEmail    ({ to, subject, title, html, text, replyTo, emailKey }) → boolean
 * @param deps.sendWhatsapp ({ toPhone, message }) → saved message (throws on a Meta error)
 * @param deps.teamAlert    ({ title, message, link }) → any
 * @param deps.now          () → Date
 */
export const createContactInquiryService = ({ db, settings, sendEmail, sendWhatsapp = null, teamAlert = null, now = () => new Date(), logger = console } = {}) => {
  const currentSettings = async () => {
    try {
      return await settings.current();
    } catch {
      return normalizeContactSettings(null);
    }
  };

  const list = async ({ status = null, limit = 20, search = "" } = {}) => {
    const take = Math.min(Math.max(Number(limit) || 20, 1), 200);
    const wanted = INQUIRY_STATUSES.includes(String(status || "").toUpperCase()) ? String(status).toUpperCase() : null;
    const term = String(search || "").trim().slice(0, 100);
    const searchWhere = term
      ? { OR: [{ name: { contains: term, mode: "insensitive" } }, { email: { contains: term, mode: "insensitive" } }, { subject: { contains: term, mode: "insensitive" } }] }
      : {};
    try {
      const [inquiries, groups] = await Promise.all([
        db.contactInquiry.findMany({ where: { ...searchWhere, ...(wanted ? { status: wanted } : {}) }, orderBy: { createdAt: "desc" }, take }),
        db.contactInquiry.groupBy({ by: ["status"], _count: { _all: true } }),
      ]);
      const counts = { ALL: 0, NEW: 0, REPLIED: 0, CLOSED: 0 };
      for (const group of groups || []) {
        const count = Number(group?._count?._all || 0);
        counts.ALL += count;
        if (counts[group.status] !== undefined) counts[group.status] += count;
      }
      return { inquiries, counts, statusAvailable: true };
    } catch (error) {
      if (!isMissingColumn(error)) throw error;
      // The migration is not applied yet: the old read-only list.
      const inquiries = await db.contactInquiry.findMany({ where: searchWhere, orderBy: { createdAt: "desc" }, take });
      return { inquiries: inquiries.map((row) => ({ ...row, status: INQUIRY_STATUS.NEW })), counts: null, statusAvailable: false };
    }
  };

  const load = async (id) => {
    const row = await db.contactInquiry.findUnique({ where: { id: String(id || "") } });
    if (!row) throw new InquiryError("This inquiry was not found.", 404);
    return row;
  };

  const logActivity = async ({ inquiry, actorId, action, channel = null, text = null, extra = {} }) => {
    if (typeof db.engagementAdminAuditLog?.create !== "function") return;
    try {
      await db.engagementAdminAuditLog.create({
        data: {
          adminId: actorId || null,
          action,
          entityType: "CONTACT_INQUIRY",
          entityId: inquiry.id,
          oldValue: { status: inquiry.status || INQUIRY_STATUS.NEW },
          newValue: { channel, ...extra },
          reason: text ? String(text).slice(0, 2000) : null,
        },
      });
    } catch (error) {
      logger?.warn?.("[contact] activity not logged:", error?.message || error);
    }
  };

  const setStatus = async (id, status, { actorId = null } = {}) => {
    const next = String(status || "").toUpperCase();
    if (!INQUIRY_STATUSES.includes(next)) throw new InquiryError("Status must be NEW, REPLIED or CLOSED.");
    const inquiry = await load(id);
    const updated = await db.contactInquiry.update({ where: { id: inquiry.id }, data: { status: next } });
    await logActivity({ inquiry, actorId, action: "CONTACT_INQUIRY_STATUS", extra: { status: next } });
    return updated;
  };

  /** When the person last wrote to us on WhatsApp (null = never). */
  const lastInboundAt = async (phone) => {
    const digits = phoneDigits(phone);
    if (!digits || typeof db.whatsAppMessage?.findFirst !== "function") return null;
    const last10 = digits.slice(-10);
    const row = await db.whatsAppMessage.findFirst({
      where: { direction: "INBOUND", OR: [{ fromPhone: digits }, { fromPhone: { endsWith: last10 } }] },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    return row?.createdAt ? new Date(row.createdAt) : null;
  };

  const reply = async (id, { channel = "email", message = "", subject = "", close = false, actorId = null, actorName = null } = {}) => {
    const inquiry = await load(id);
    const text = stripEmojis(String(message || "")).replace(/\r\n/g, "\n").trim().slice(0, MAX_REPLY);
    if (text.length < 2) throw new InquiryError("Please write the reply.");
    const at = now();
    let via = null;

    if (channel === "whatsapp") {
      if (!inquiry.phone) throw new InquiryError("This inquiry has no phone number. Reply by email.", 400, "no_phone");
      if (typeof sendWhatsapp !== "function") throw new InquiryError("WhatsApp sending is not set up on this server.", 503);
      const last = await lastInboundAt(inquiry.phone);
      if (!last) {
        throw new InquiryError("This person has never messaged us on WhatsApp, so a free text cannot be sent. An approved WhatsApp template is needed (or reply by email).", 409, "template_needed");
      }
      if (at.getTime() - last.getTime() > WHATSAPP_WINDOW_HOURS * 3600 * 1000) {
        throw new InquiryError("This person last wrote on WhatsApp more than 24 hours ago, so a free text cannot be sent. An approved WhatsApp template is needed (or reply by email).", 409, "template_needed");
      }
      await sendWhatsapp({ toPhone: phoneDigits(inquiry.phone), message: text });
      via = "whatsapp";
    } else {
      const conf = await currentSettings();
      const replyTo = conf.replyTo || conf.alertEmails[0] || null;
      const cleanSubject = stripEmojis(String(subject || "").trim()) || `Re: ${inquiry.subject}`;
      const greeting = inquiry.name ? `Hi ${inquiry.name},\n\n` : "";
      const body = `${greeting}${text}\n\nTeam Catalance`;
      const sent = await sendEmail({
        to: inquiry.email,
        subject: cleanSubject.slice(0, 200),
        title: cleanSubject.slice(0, 200),
        text: body,
        html: textToHtml(body),
        replyTo,
      });
      if (!sent) throw new InquiryError("The email could not be sent. Please try again.", 502, "email_failed");
      via = "email";
    }

    const status = close ? INQUIRY_STATUS.CLOSED : INQUIRY_STATUS.REPLIED;
    const note = `${via === "whatsapp" ? "WhatsApp" : "Email"} reply${actorName ? ` by ${actorName}` : ""}: ${text}`.slice(0, 4000);
    const updated = await db.contactInquiry.update({
      where: { id: inquiry.id },
      data: { status, repliedAt: at, repliedById: actorId || null, replyNote: note },
    });
    await logActivity({ inquiry, actorId, action: "CONTACT_INQUIRY_REPLY", channel: via, text, extra: { status } });
    return { inquiry: updated, channel: via };
  };

  /** A new inquiry from the website: the alert email(s) and the team alert. Never throws. */
  const announce = async (inquiry, { emailPayload }) => {
    const conf = await currentSettings();
    let emailed = false;
    if (conf.alertEmails.length) {
      try {
        emailed = Boolean(await sendEmail({ ...emailPayload, to: conf.alertEmails, emailKey: "team.contact_inquiry", replyTo: inquiry.email }));
      } catch (error) {
        logger?.warn?.("[contact] alert email failed:", error?.message || error);
      }
    }
    let alerted = false;
    if (conf.teamAlert && typeof teamAlert === "function") {
      try {
        await teamAlert({
          title: "New contact inquiry",
          message: `${inquiry.name || "Someone"} wrote from the website: ${String(inquiry.subject || "").slice(0, 120)}`,
          link: "/admin/contact-inquiries",
          data: { contactInquiryId: inquiry.id },
        });
        alerted = true;
      } catch (error) {
        logger?.warn?.("[contact] team alert failed:", error?.message || error);
      }
    }
    return { emailed, alerted };
  };

  return { list, setStatus, reply, announce, lastInboundAt, currentSettings };
};

/** The service with the real database, email, WhatsApp send and team alert. */
export const getContactInquiryService = async () => {
  const [{ prisma }, { sendEmail }, { sendTeamAlert }] = await Promise.all([
    import("../../lib/prisma.js"),
    import("../../lib/email-service.js"),
    import("../admin-ops/team-alert.js"),
  ]);
  const sendWhatsapp = async ({ toPhone, message }) => {
    const { sendWhatsappReply } = await import("../../controllers/adminWhatsapp.controller.js");
    // The existing admin WhatsApp send (it also saves the message in the inbox).
    return new Promise((resolve, reject) => {
      sendWhatsappReply({ body: { toPhone, message } }, { json: resolve, status: () => ({ json: resolve }) }, (error) => (error ? reject(error) : resolve(null)));
    });
  };
  return createContactInquiryService({ db: prisma, settings: getContactSettingsStore(), sendEmail, sendWhatsapp, teamAlert: sendTeamAlert });
};
