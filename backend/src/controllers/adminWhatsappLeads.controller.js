// Round 4 (B2, senior's doc 4.7): leads and test numbers from the WhatsApp Inbox (admin only: admin.routes.js).
//
//   GET  /admin/whatsapp/archived                                   → { success, archived: [{ phone, at, byName, note }] }
//   POST /admin/whatsapp/conversations/:phone/archive { archived, note? }
//        → { success, data: { phone, archived, at, byUserId } }    archived false = restore
//   POST /admin/whatsapp/conversations/:phone/reset { confirm, reason? }
//        → { success, data: { phone, at, deleted: { sessions, leads, leadEvents, takeovers } } }
//        confirm = the last 4 digits of the number. The user account, projects, payments and messages stay.
//   POST /admin/whatsapp/conversations/:phone/payments/:prepaymentId/void { reason }
//        → { success, data: { id, status: "VOID", previousStatus, cancelledAtRazorpay } }
//        Only CREATED / EXPIRED / FAILED / CANCELLED; an open link is cancelled at Razorpay first.
// Errors: { success: false, code, message } with the status of LeadAdminError (modules/whatsapp-agent/lead-admin.js).

import { prisma } from "../lib/prisma.js";
import { toStoredPhone } from "../modules/whatsapp-agent/stored-phone.js";
import { createLeadAdmin } from "../modules/whatsapp-agent/lead-admin.js";

/** The running sales runtime's cancelLink (Razorpay), or null when payment links are off on this server. */
const loadCancelLink = async () => {
  try {
    const sales = await import("../modules/whatsapp-agent/sales/index.js");
    const runtime = sales.getSalesRuntime?.() || (await sales.loadSalesRuntime?.());
    return typeof runtime?.payments?.cancelLink === "function" ? (input) => runtime.payments.cancelLink(input) : null;
  } catch {
    return null;
  }
};

/** The client's account ids for a number (the session's and the lead's). Never throws. */
const accountIdsOf = async (phone) => {
  const quiet = (promise) => Promise.resolve(promise).catch(() => null);
  const [session, lead] = await Promise.all([
    quiet(prisma.whatsAppAgentSession.findUnique({ where: { phone }, select: { userId: true } })),
    quiet(prisma.whatsAppLead.findUnique({ where: { phone }, select: { userId: true } })),
  ]);
  return [...new Set([session?.userId, lead?.userId].filter(Boolean).map(String))];
};

const handle = (work) => async (req, res, next) => {
  try {
    return await work(req, res);
  } catch (error) {
    if (error?.name === "LeadAdminError") return res.status(error.status || 400).json({ success: false, code: error.code, message: error.message });
    return next(error);
  }
};

const phoneOf = (req) => {
  const phone = toStoredPhone(req.params?.phone);
  if (!phone) {
    const error = new Error("That phone number doesn't look right.");
    error.name = "LeadAdminError";
    error.status = 400;
    error.code = "BAD_PHONE";
    throw error;
  }
  return phone;
};

export const listArchivedWhatsappChats = handle(async (_req, res) => {
  const rows = await createLeadAdmin({ prisma }).listArchived();
  const ids = [...new Set(rows.map((row) => row.byUserId).filter(Boolean))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } }).catch(() => []) : [];
  const names = Object.fromEntries(users.map((user) => [user.id, user.fullName || "Admin"]));
  return res.json({ success: true, archived: rows.map((row) => ({ ...row, byName: (row.byUserId && names[row.byUserId]) || "Admin" })) });
});

export const archiveWhatsappChat = handle(async (req, res) => {
  const phone = phoneOf(req);
  const archived = req.body?.archived !== false && req.body?.archived !== "false";
  const data = await createLeadAdmin({ prisma }).setArchived({ phone, archived, userId: req.user?.id || null, note: req.body?.note || null });
  return res.json({ success: true, data });
});

export const resetWhatsappNumber = handle(async (req, res) => {
  const phone = phoneOf(req);
  const data = await createLeadAdmin({ prisma }).resetNumber({ phone, confirm: req.body?.confirm, userId: req.user?.id || null, reason: req.body?.reason || null });
  return res.json({ success: true, data });
});

export const voidWhatsappPrepayment = handle(async (req, res) => {
  const phone = phoneOf(req);
  const admin = createLeadAdmin({ prisma, cancelLink: await loadCancelLink() });
  const data = await admin.voidPrepayment({
    phone,
    prepaymentId: req.params?.prepaymentId,
    userIds: await accountIdsOf(phone),
    userId: req.user?.id || null,
    reason: req.body?.reason,
  });
  return res.json({ success: true, data });
});
