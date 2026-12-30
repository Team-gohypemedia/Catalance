// Refunds (WS-F1): every place a project's client money is recorded, as a list of small adapters.
//
// Each adapter's `list({ prisma, razorpay, project, logger })` returns the project's paid payments in ONE shape
// (ProjectPayment below). listProjectPayments() runs them in order and keeps the first entry per Razorpay payment id
// (the same Razorpay payment can be seen by two adapters: a WhatsApp 20% applied at the hire also sends the expert's
// "Client Payment Completed" notice that the website adapter reads).
//
// Where the money is recorded today:
//   - Website Razorpay Checkout (project.controller.js createUpfrontPaymentOrder / verifyUpfrontPayment): no payment
//     table. verifyUpfrontPayment adds the installment's base to Project.spent and sends the expert the notice
//     { type: "payment", data: { projectId, paymentId: "pay_...", installmentSequence } }. That server-written notice
//     is the record; Razorpay (payments.fetch + the order's notes) gives the amounts and what is already refunded.
//   - WhatsApp 20% before the hire (whatsapp-agent/sales/payments.js, table whatsapp_prepayments): PAID / MISMATCH /
//     REFUND_PENDING are not in Project.spent yet and are refunded through that flow's own approveRefund (full only),
//     so its statuses stay right. APPLIED is in Project.spent and is refunded like a website payment.
//   - "Paid without Razorpay" (subadmin) has no Razorpay payment: nothing to refund here.
//
// Adding a source (e.g. the AI PM payment links, table ProjectPaymentLink from WS-D) is one more adapter in
// PAYMENT_SOURCES, for example:
//   { source: "AI_PM_LINK", label: "AI PM payment link", list: async ({ prisma, razorpay, project }) =>
//       Promise.all((await prisma.projectPaymentLink.findMany({ where: { projectId: project.id, status: "PAID" } }))
//         .map((row) => describeRazorpayPayment({ razorpay, project, source: "AI_PM_LINK", paymentRef: row.razorpayPaymentId,
//           razorpayPaymentId: row.razorpayPaymentId, installment: row.installment, paidAt: row.paidAt, countedInSpent: true }))) }
// (and a label in refund-math.js SOURCE_LABELS). If those payments also send the expert notice above, the website
// adapter already finds them; put the new adapter before it so its label wins.
//
// /** @typedef {object} ProjectPayment
//  * @property {string} key              "<source>:<paymentRef>"
//  * @property {string} source           REFUND_SOURCE value
//  * @property {string} paymentRef       our id of the paid record
//  * @property {string|null} razorpayPaymentId
//  * @property {number|null} amountPaise  what the client paid (GST included); null when Razorpay could not be asked
//  * @property {number} baseAmount        rupees it added to Project.spent (0 when not counted)
//  * @property {number} razorpayRefundedPaise  refunded at Razorpay already (any tool)
//  * @property {boolean} countedInSpent  the payment is part of Project.spent
//  * @property {string} refundMode       REFUND_MODE value
//  * @property {boolean} fullOnly
//  * @property {string|null} problem     why it cannot be refunded now (not_captured, razorpay_not_configured, ...)
//  */

import { REFUND_MODE, REFUND_SOURCE, SOURCE_LABELS, baseShareOfPayment, deriveBaseFromTotal, notesOf, paymentKeyOf, rupeesToPaise } from "./refund-math.js";

const RAZORPAY_PAYMENT_ID = /^pay_[A-Za-z0-9]{2,40}$/;
const WHATSAPP_HELD_STATUSES = Object.freeze(["PAID", "MISMATCH", "REFUND_PENDING"]);
const WHATSAPP_LISTED_STATUSES = Object.freeze([...WHATSAPP_HELD_STATUSES, "APPLIED", "REFUNDED"]);

const toDate = (value) => {
  if (!value) return null;
  const date = typeof value === "number" ? new Date(value < 1e12 ? value * 1000 : value) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const projectIdInNotes = (notes) => {
  const value = notesOf({ notes }).projectId ?? notesOf({ notes }).project_id;
  return value ? String(value) : null;
};

/**
 * One Razorpay payment, asked from Razorpay: amount, refunded so far, captured or not, and whether it belongs to
 * this project (payment or order notes). A payment whose notes name ANOTHER project is dropped (problem
 * "other_project"). requireProjectMatch: the notes must name this project (website orders always do), else it is
 * shown but not refundable (problem "unverified"); a row of our own keyed by the project (WhatsApp) does not need it.
 */
export const describeRazorpayPayment = async ({
  razorpay,
  project,
  source,
  paymentRef,
  razorpayPaymentId,
  installment = null,
  paidAt = null,
  countedInSpent = true,
  amountPaise = null,
  baseAmount = null,
  requireProjectMatch = false,
  logger = console,
}) => {
  const entry = {
    key: paymentKeyOf({ source, paymentRef }),
    source,
    sourceLabel: SOURCE_LABELS[source] || source,
    paymentRef,
    razorpayPaymentId,
    installment: Number(installment) || null,
    paidAt: toDate(paidAt),
    amountPaise: amountPaise === null ? null : Math.round(Number(amountPaise)),
    baseAmount: Number(baseAmount) || 0,
    razorpayRefundedPaise: 0,
    countedInSpent: Boolean(countedInSpent),
    refundMode: REFUND_MODE.RAZORPAY,
    fullOnly: false,
    razorpayStatus: null,
    problem: null,
  };
  if (!razorpay?.payments?.fetch) return { ...entry, problem: "razorpay_not_configured" };
  let payment;
  try {
    payment = await razorpay.payments.fetch(razorpayPaymentId);
  } catch (error) {
    logger?.warn?.("[refunds] Razorpay payment lookup failed:", error?.error?.description || error?.message || error);
    return { ...entry, problem: "razorpay_unavailable" };
  }
  if (!payment || String(payment.id || "") !== String(razorpayPaymentId)) return { ...entry, problem: "razorpay_unavailable" };

  let notesProjectId = projectIdInNotes(payment.notes);
  let orderNotes = {};
  if (payment.order_id && razorpay?.orders?.fetch && (!notesProjectId || entry.baseAmount <= 0)) {
    try {
      const order = await razorpay.orders.fetch(payment.order_id);
      orderNotes = notesOf(order);
      notesProjectId = notesProjectId || projectIdInNotes(orderNotes);
    } catch (error) {
      logger?.warn?.("[refunds] Razorpay order lookup failed:", error?.error?.description || error?.message || error);
    }
  }
  if (notesProjectId && notesProjectId !== String(project.id)) return { ...entry, problem: "other_project" };

  const paid = Math.round(Number(payment.amount || 0));
  const orderBase = Math.round(Number(orderNotes.baseAmount));
  const base =
    entry.baseAmount > 0
      ? entry.baseAmount
      : Number.isFinite(orderBase) && orderBase > 0 && rupeesToPaise(orderBase) <= paid
        ? orderBase
        : deriveBaseFromTotal(paid / 100);
  const status = String(payment.status || "").toLowerCase();
  const refundedAtRazorpay = Math.max(0, Math.round(Number(payment.amount_refunded || 0)));
  return {
    ...entry,
    amountPaise: paid,
    baseAmount: entry.countedInSpent ? base : 0,
    installment: entry.installment || Number(orderNotes.paymentSequence) || null,
    paidAt: entry.paidAt || toDate(payment.created_at),
    razorpayRefundedPaise: refundedAtRazorpay,
    razorpayStatus: status,
    // "refunded" = fully refunded at Razorpay; only captured money can be refunded.
    problem:
      requireProjectMatch && !notesProjectId
        ? "unverified"
        : status === "captured" || status === "refunded"
          ? null
          : status === "authorized"
            ? "not_captured"
            : `payment_${status || "unknown"}`,
  };
};

// ------------------------------------------------------------------ adapters
export const whatsappPrepaymentSource = Object.freeze({
  source: REFUND_SOURCE.WHATSAPP_PREPAYMENT,
  async list({ prisma, razorpay, project, logger }) {
    if (typeof prisma?.whatsAppPrepayment?.findMany !== "function") return [];
    const rows = await prisma.whatsAppPrepayment.findMany({
      where: { projectId: String(project.id), status: { in: [...WHATSAPP_LISTED_STATUSES] } },
      orderBy: { createdAt: "asc" },
    });
    return Promise.all(
      rows.map(async (row) => {
        const amountPaise = rupeesToPaise(row.totalAmount);
        const common = {
          source: REFUND_SOURCE.WHATSAPP_PREPAYMENT,
          paymentRef: String(row.id),
          razorpayPaymentId: row.razorpayPaymentId || null,
          installment: Number(row.installment) || 1,
          paidAt: row.paidAt || row.createdAt,
        };
        if (row.status === "APPLIED" && row.razorpayPaymentId) {
          // In Project.spent since the hire: refunded straight at Razorpay, full or partial.
          const described = await describeRazorpayPayment({
            razorpay,
            project,
            ...common,
            countedInSpent: true,
            amountPaise,
            baseAmount: row.baseAmount,
            logger,
          });
          return { ...described, prepaymentStatus: row.status };
        }
        const notes = notesOf(row);
        return {
          key: paymentKeyOf(common),
          sourceLabel: SOURCE_LABELS[REFUND_SOURCE.WHATSAPP_PREPAYMENT],
          ...common,
          paidAt: toDate(common.paidAt),
          amountPaise,
          baseAmount: 0, // not in Project.spent until the hire
          razorpayRefundedPaise: row.status === "REFUNDED" ? amountPaise : 0,
          countedInSpent: false,
          refundMode: REFUND_MODE.PREPAYMENT,
          fullOnly: true,
          razorpayStatus: null,
          prepaymentStatus: row.status,
          refundRequested: row.status === "REFUND_PENDING",
          problem: row.razorpayPaymentId ? null : "no_payment_id",
          // A refund the WhatsApp flow made itself (admin in WhatsApp Inbox, or automatic): shown in the history.
          outsideRefund:
            row.status === "REFUNDED"
              ? {
                  razorpayRefundId: row.refundId && !String(row.refundId).startsWith("pending:") ? String(row.refundId) : null,
                  at: toDate(row.refundedAt),
                  reason: String(notes.refundReason || "").slice(0, 300),
                  by: notes.refundedBy || null,
                }
              : null,
        };
      })
    );
  },
});

export const websiteCheckoutSource = Object.freeze({
  source: REFUND_SOURCE.WEBSITE,
  async list({ prisma, razorpay, project, logger }) {
    if (typeof prisma?.notification?.findMany !== "function") return [];
    // Not filtered by today's expert: after an expert change the earlier payments' notices went to the old expert
    // (whose rejected proposal may be gone). Only our server writes "payment" notices (users cannot).
    const rows = await prisma.notification.findMany({
      where: { type: "payment", data: { path: ["projectId"], equals: String(project.id) } },
      orderBy: { createdAt: "asc" },
      take: 100,
    });
    const found = new Map();
    for (const row of rows) {
      const data = notesOf({ notes: row.data });
      const paymentId = String(data.paymentId || "");
      if (String(data.projectId || "") !== String(project.id) || !RAZORPAY_PAYMENT_ID.test(paymentId) || found.has(paymentId)) continue;
      found.set(paymentId, { paymentId, installment: data.installmentSequence, paidAt: row.createdAt });
    }
    return Promise.all(
      [...found.values()].map((entry) =>
        describeRazorpayPayment({
          razorpay,
          project,
          source: REFUND_SOURCE.WEBSITE,
          paymentRef: entry.paymentId,
          razorpayPaymentId: entry.paymentId,
          installment: entry.installment,
          paidAt: entry.paidAt,
          countedInSpent: true,
          requireProjectMatch: true,
          logger,
        })
      )
    );
  },
});

/** In priority order (first wins for one Razorpay payment). */
export const PAYMENT_SOURCES = Object.freeze([whatsappPrepaymentSource, websiteCheckoutSource]);

/** All paid payments of a project, oldest first; a failing adapter is logged and skipped (never blocks the others). */
export const listProjectPayments = async ({ prisma, razorpay, project, sources = PAYMENT_SOURCES, logger = console }) => {
  const seenRazorpayIds = new Set();
  const seenKeys = new Set();
  const out = [];
  for (const adapter of sources) {
    let entries = [];
    try {
      entries = (await adapter.list({ prisma, razorpay, project, logger })) || [];
    } catch (error) {
      logger?.warn?.(`[refunds] payment source ${adapter?.source} failed:`, error?.message || error);
      continue;
    }
    for (const entry of entries) {
      if (!entry || entry.problem === "other_project" || seenKeys.has(entry.key)) continue;
      if (entry.razorpayPaymentId && seenRazorpayIds.has(entry.razorpayPaymentId)) continue;
      seenKeys.add(entry.key);
      if (entry.razorpayPaymentId) seenRazorpayIds.add(entry.razorpayPaymentId);
      out.push({ ...entry, baseAmount: entry.countedInSpent ? baseShareOfPayment(entry) : 0 });
    }
  }
  return out.sort((a, b) => (a.paidAt?.getTime?.() || 0) - (b.paidAt?.getTime?.() || 0));
};
