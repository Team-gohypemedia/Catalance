// Round 4 (B2, senior's doc 4.7): leads and test numbers from the WhatsApp Inbox.
//
//   Archive a chat: hidden from the Inbox list, the Sales Bot leads list and the funnel numbers; the Inbox's
//     "Archived" filter shows them and Restore brings one back. Where the flag lives (no migration): one row of
//     the key-value table whatsapp_bot_settings (key "whatsapp_archived_chats", value { phones: { [phone]: { at,
//     byUserId, note } } }), like ai-pm/test-projects.js. A flag on the lead's brief or the session's state would
//     be lost: the bot rewrites both on every turn and a new project clears the brief, and many chats have no
//     lead at all. The list is cached for 30 seconds per Prisma client and cleared on every change made here.
//   Reset this number: deletes the chat session, the lead(s) of the number with their events and any takeover,
//     so a test number starts fresh. The user account, projects, payments and the message log stay. Admin only,
//     confirmed twice (the UI asks, then the last 4 digits are typed), logged with who and when
//     (EngagementAdminAuditLog when the table exists, and the server log with a masked number).
//   Void a 20% prepayment: only CREATED, EXPIRED, FAILED or CANCELLED (never PAID, APPLIED, a refund or a
//     mismatch). An open link (CREATED / FAILED) is cancelled at Razorpay first; if that fails nothing changes.
//     Status "VOID" with the reason, who and when in notes.voided, and the audit log.
//
//   archivedPhoneList(prisma)            → Promise<[phone]>   every archived number (stored and 10-digit forms)
//   createLeadAdmin({ prisma, cancelLink?, now?, logger? })
//     .listArchived()                    → [{ phone, at, byUserId, note }]
//     .setArchived({ phone, archived, userId, note }) → { phone, archived, at, byUserId }
//     .resetNumber({ phone, confirm, userId, reason }) → { phone, deleted: { sessions, leads, leadEvents, takeovers }, leadIds }
//     .voidPrepayment({ phone, prepaymentId, userIds, userId, reason }) → { id, status: "VOID", previousStatus, cancelledAtRazorpay }
//   LeadAdminError { code, status, message } (plain sentences for the admin).

import { toStoredPhone } from "./stored-phone.js";

export const ARCHIVE_KEY = "whatsapp_archived_chats";
export const VOIDABLE_STATUSES = Object.freeze(["CREATED", "EXPIRED", "FAILED", "CANCELLED"]);
export const VOID_STATUS = "VOID";
const OPEN_AT_RAZORPAY = new Set(["CREATED", "FAILED"]);
const CLOSED_STATUSES = Object.freeze(["EXPIRED", "CANCELLED"]);
const CACHE_MS = 30000;
const MAX_ARCHIVED = 5000;
const caches = new WeakMap();

export class LeadAdminError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = "LeadAdminError";
    this.code = code;
    this.status = status;
  }
}

const digits = (value) => String(value ?? "").replace(/\D/g, "");
const last10 = (value) => digits(value).slice(-10);
/** "…3210": never a full number in the server log. */
export const maskPhone = (value) => {
  const clean = digits(value);
  return clean ? `…${clean.slice(-4)}` : "unknown";
};
/** The forms a number may be stored in (country code + number, the 10 digits, as typed). */
export const phoneVariants = (value) => {
  const stored = toStoredPhone(value);
  return [...new Set([stored, last10(stored || value), digits(value)].filter((entry) => entry && entry.length >= 8))];
};

const hasSettingsTable = (prisma) => typeof prisma?.whatsAppBotSetting?.findUnique === "function";
const cleanEntries = (value) => {
  const phones = value?.phones && typeof value.phones === "object" && !Array.isArray(value.phones) ? value.phones : {};
  const out = {};
  for (const [phone, entry] of Object.entries(phones)) {
    const key = toStoredPhone(phone);
    if (!key) continue;
    out[key] = {
      at: entry?.at || null,
      byUserId: entry?.byUserId ? String(entry.byUserId) : null,
      note: entry?.note ? String(entry.note).slice(0, 200) : null,
    };
  }
  return out;
};

/** The stored archive ({ [phone]: entry }); never throws (no table or an error: nothing archived, or the last good list). */
const readArchive = async (prisma, { fresh = false } = {}) => {
  if (!prisma || typeof prisma !== "object") return {};
  const cached = caches.get(prisma);
  if (!fresh && cached && Date.now() - cached.at < CACHE_MS) return cached.entries;
  let entries = {};
  if (hasSettingsTable(prisma)) {
    try {
      const row = await prisma.whatsAppBotSetting.findUnique({ where: { key: ARCHIVE_KEY } });
      entries = cleanEntries(row?.value);
    } catch {
      entries = cached?.entries || {};
    }
  }
  caches.set(prisma, { at: Date.now(), entries });
  return entries;
};

export const clearArchiveCache = (prisma = null) => {
  if (prisma && typeof prisma === "object") caches.delete(prisma);
};

/** Every archived number, in the stored and the 10-digit form (for "phone in / not in" filters). Never throws. */
export const archivedPhoneList = async (prisma) => {
  const entries = await readArchive(prisma);
  return [...new Set(Object.keys(entries).flatMap((phone) => phoneVariants(phone)))];
};

/** A Set of archived numbers in the stored form (toStoredPhone). Never throws. */
export const archivedPhoneSet = async (prisma) => new Set(Object.keys(await readArchive(prisma)));

export const createLeadAdmin = ({ prisma, cancelLink = null, now = () => new Date(), logger = console } = {}) => {
  const nowDate = () => {
    const value = typeof now === "function" ? now() : new Date();
    return value instanceof Date ? value : new Date(value);
  };
  const phoneOrFail = (value) => {
    const phone = toStoredPhone(value);
    if (!phone) throw new LeadAdminError("BAD_PHONE", "That phone number doesn't look right.");
    return phone;
  };
  const audit = async (entry) => {
    try {
      if (typeof prisma?.engagementAdminAuditLog?.create === "function") await prisma.engagementAdminAuditLog.create({ data: entry });
    } catch (error) {
      logger?.warn?.(`[lead-admin] audit log not saved (${entry.action}): ${error?.message || error}`);
    }
  };

  // ---------------------------------------------------------------- archive
  const listArchived = async () =>
    Object.entries(await readArchive(prisma, { fresh: true }))
      .map(([phone, entry]) => ({ phone, ...entry }))
      .sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));

  const setArchived = async ({ phone: raw, archived = true, userId = null, note = null } = {}) => {
    const phone = phoneOrFail(raw);
    if (!hasSettingsTable(prisma)) throw new LeadAdminError("UNAVAILABLE", "Archiving chats is not available on this server (no settings table).", 503);
    const entries = { ...(await readArchive(prisma, { fresh: true })) };
    const at = nowDate().toISOString();
    if (archived) {
      if (!entries[phone] && Object.keys(entries).length >= MAX_ARCHIVED) {
        throw new LeadAdminError("TOO_MANY", `At most ${MAX_ARCHIVED} chats can be archived. Restore some first.`, 409);
      }
      entries[phone] = { at, byUserId: userId ? String(userId) : null, note: note ? String(note).trim().slice(0, 200) || null : null };
    } else {
      delete entries[phone];
    }
    const value = { phones: entries };
    await prisma.whatsAppBotSetting.upsert({
      where: { key: ARCHIVE_KEY },
      create: { key: ARCHIVE_KEY, value, updatedById: userId ? String(userId) : null },
      update: { value, updatedById: userId ? String(userId) : null },
    });
    clearArchiveCache(prisma);
    logger?.info?.(`[lead-admin] chat ${maskPhone(phone)} ${archived ? "archived" : "restored"} by ${userId || "an admin"}`);
    return { phone, archived: Boolean(archived), at, byUserId: userId ? String(userId) : null };
  };

  // ---------------------------------------------------------------- reset this number
  const resetNumber = async ({ phone: raw, confirm = "", userId = null, reason = null } = {}) => {
    const phone = phoneOrFail(raw);
    if (digits(confirm) !== phone.slice(-4)) {
      throw new LeadAdminError("CONFIRM", "Type the last 4 digits of the number to confirm the reset.");
    }
    const variants = phoneVariants(phone);
    const run = async (db) => {
      const leads = typeof db.whatsAppLead?.findMany === "function"
        ? await db.whatsAppLead.findMany({ where: { phone: { in: variants } }, select: { id: true, phone: true, stage: true, projectId: true, userId: true } })
        : [];
      const leadIds = leads.map((lead) => lead.id);
      const count = async (promise) => Number((await promise)?.count) || 0;
      const leadEvents = leadIds.length && db.whatsAppLeadEvent?.deleteMany ? await count(db.whatsAppLeadEvent.deleteMany({ where: { leadId: { in: leadIds } } })) : 0;
      const leadRows = leadIds.length && db.whatsAppLead?.deleteMany ? await count(db.whatsAppLead.deleteMany({ where: { id: { in: leadIds } } })) : 0;
      const sessions = db.whatsAppAgentSession?.deleteMany ? await count(db.whatsAppAgentSession.deleteMany({ where: { phone: { in: variants } } })) : 0;
      const takeovers = db.whatsAppTakeover?.deleteMany ? await count(db.whatsAppTakeover.deleteMany({ where: { phone: { in: variants } } })) : 0;
      return { leads, leadIds, deleted: { sessions, leads: leadRows, leadEvents, takeovers } };
    };
    const outcome = typeof prisma?.$transaction === "function" ? await prisma.$transaction((tx) => run(tx)) : await run(prisma);
    const at = nowDate();
    await audit({
      adminId: userId ? String(userId) : null,
      action: "WHATSAPP_NUMBER_RESET",
      entityType: "whatsapp_number",
      entityId: phone,
      oldValue: { leads: outcome.leads.map(({ id, stage, projectId, userId: owner }) => ({ id, stage, projectId: projectId || null, userId: owner || null })), deleted: outcome.deleted },
      newValue: { at: at.toISOString(), kept: ["user account", "projects", "payments", "message log"] },
      reason: reason ? String(reason).slice(0, 500) : "Reset this number (WhatsApp Inbox)",
    });
    logger?.info?.(`[lead-admin] number ${maskPhone(phone)} reset by ${userId || "an admin"}: ${JSON.stringify(outcome.deleted)}`);
    return { phone, at: at.toISOString(), deleted: outcome.deleted, leadIds: outcome.leadIds };
  };

  // ---------------------------------------------------------------- void a 20% prepayment
  const voidPrepayment = async ({ phone: raw = null, prepaymentId, userIds = [], userId = null, reason = "" } = {}) => {
    const why = String(reason || "").trim();
    if (why.length < 3) throw new LeadAdminError("REASON", "Write why this payment record is voided (at least 3 characters).");
    if (typeof prisma?.whatsAppPrepayment?.findUnique !== "function") throw new LeadAdminError("UNAVAILABLE", "WhatsApp payments are not available on this server.", 503);
    const row = prepaymentId ? await prisma.whatsAppPrepayment.findUnique({ where: { id: String(prepaymentId) } }) : null;
    if (!row) throw new LeadAdminError("NOT_FOUND", "That payment record was not found.", 404);
    if (raw) {
      const ownIds = new Set((userIds || []).map(String));
      const mine = last10(row.phone) === last10(raw) || (row.userId && ownIds.has(String(row.userId)));
      if (!mine) throw new LeadAdminError("NOT_FOUND", "That payment record is not one of this chat's.", 404);
    }
    const previousStatus = String(row.status || "").toUpperCase();
    if (previousStatus === VOID_STATUS) return { id: row.id, status: VOID_STATUS, previousStatus: row.notes?.voided?.previousStatus || VOID_STATUS, cancelledAtRazorpay: false, already: true };
    if (!VOIDABLE_STATUSES.includes(previousStatus)) {
      throw new LeadAdminError("NOT_VOIDABLE", `This payment is ${previousStatus.toLowerCase().replace(/_/g, " ")}: only a link that was never paid (created, expired, failed or cancelled) can be voided.`, 409);
    }
    let status = previousStatus;
    let cancelledAtRazorpay = false;
    if (OPEN_AT_RAZORPAY.has(previousStatus)) {
      // The link may still be payable: cancel it at Razorpay first, never void a link a client can still pay.
      if (typeof cancelLink !== "function") throw new LeadAdminError("PAYMENTS_OFF", "This link is still open and payment links are switched off on this server, so it can't be cancelled at Razorpay. Nothing was changed.", 503);
      try {
        const result = await cancelLink({ prepaymentId: row.id, adminId: userId || null });
        status = String(result?.status || "CANCELLED").toUpperCase();
        cancelledAtRazorpay = status === "CANCELLED";
      } catch (error) {
        if (error?.code === "ALREADY_PAID") throw new LeadAdminError("ALREADY_PAID", "This link was already paid, so it can't be voided.", 409);
        if (error?.code === "RAZORPAY_NOT_CONFIGURED") throw new LeadAdminError("PAYMENTS_OFF", "This link is still open and Razorpay is not set up on this server, so it can't be cancelled. Nothing was changed.", 503);
        throw new LeadAdminError("RAZORPAY_ERROR", `Razorpay could not cancel the link, so it was not voided${error?.message ? `: ${error.message}` : "."}`, 502);
      }
      if (!VOIDABLE_STATUSES.includes(status)) throw new LeadAdminError("NOT_VOIDABLE", `This payment is ${status.toLowerCase()} now, so it can't be voided.`, 409);
    }
    const fresh = (await prisma.whatsAppPrepayment.findUnique({ where: { id: row.id } })) || row;
    const at = nowDate().toISOString();
    const notes = { ...(fresh.notes && typeof fresh.notes === "object" && !Array.isArray(fresh.notes) ? fresh.notes : {}), voided: { at, byUserId: userId ? String(userId) : null, reason: why.slice(0, 500), previousStatus } };
    // Only a closed link (expired or cancelled, an open one was cancelled above): a payment landing meanwhile
    // makes this update miss, so nothing is voided.
    const updated = await prisma.whatsAppPrepayment.updateMany({
      where: { id: row.id, status: { in: CLOSED_STATUSES } },
      data: { status: VOID_STATUS, notes },
    });
    if (Number(updated?.count) !== 1) {
      const latest = (await prisma.whatsAppPrepayment.findUnique({ where: { id: row.id } })) || row;
      throw new LeadAdminError("CHANGED", `This payment changed meanwhile (it is ${String(latest.status || "").toLowerCase()} now). Refresh and try again.`, 409);
    }
    await audit({
      adminId: userId ? String(userId) : null,
      action: "WHATSAPP_PREPAYMENT_VOID",
      entityType: "whatsapp_prepayment",
      entityId: row.id,
      oldValue: { status: previousStatus, projectId: row.projectId, totalAmount: row.totalAmount },
      newValue: { status: VOID_STATUS, cancelledAtRazorpay },
      reason: why.slice(0, 500),
    });
    if (typeof prisma?.whatsAppLead?.findFirst === "function" && typeof prisma?.whatsAppLeadEvent?.create === "function") {
      try {
        const lead = await prisma.whatsAppLead.findFirst({ where: { OR: [{ projectId: row.projectId }, { phone: { in: phoneVariants(row.phone) } }] }, select: { id: true } });
        if (lead?.id) await prisma.whatsAppLeadEvent.create({ data: { leadId: lead.id, type: "prepayment_voided", data: { prepaymentId: row.id, projectId: row.projectId, previousStatus, by: userId || null, reason: why.slice(0, 200) } } });
      } catch {
        // the audit log above has it
      }
    }
    logger?.info?.(`[lead-admin] prepayment ${row.id} voided (was ${previousStatus}) by ${userId || "an admin"}`);
    return { id: row.id, status: VOID_STATUS, previousStatus, cancelledAtRazorpay };
  };

  return { listArchived, setArchived, resetNumber, voidPrepayment };
};
