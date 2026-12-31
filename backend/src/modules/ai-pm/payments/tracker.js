// WS-D: the Payments card (AI PM project page and Admin → Projects → project): every installment of the
// project's payment plan with its amounts, status, link, sent / paid times and reminders. Pure: built from
// the project's plan, its payment link rows and the AI PM's own payment state (AiPmProject.settings.payments).

import { gstFor } from "../../projects/project-payment-plan.js";
import { PAYMENT_LINK_STATUS } from "./installment-links.js";
// Round 4 (F): the months of a monthly service (project_billing_periods).
import {
  PERIOD_STATUS,
  displayStatusOf,
  isPeriodLink,
  linkTimeOf,
  periodAmounts,
  periodLinkInstallment,
  reminderTimeOf,
} from "../../projects/monthly-billing/billing-periods.js";

const MONTH_STATUS_TEXT = Object.freeze({
  UPCOMING: "Not due yet",
  DUE: "Due now, no link sent yet",
  LINK_SENT: "Link sent, waiting for the client",
  PAID: "Paid",
  OVERDUE: "Not paid by the start day: the new month waits",
  CANCELLED: "Cancelled (the project stopped)",
});

/** One month of a monthly service for the Payments card. */
export const presentBillingPeriod = ({ period, billing, links = [], available = false, now = new Date() }) => {
  const nowMs = new Date(now).getTime();
  const { amount, gstAmount, totalAmount } = periodAmounts(period.amount);
  const status = displayStatusOf(period, billing, now);
  const rows = links.filter((row) => Number(row.installment) === periodLinkInstallment(period.periodNumber));
  const open = rows.find((row) => row.status === PAYMENT_LINK_STATUS.CREATED && (!row.expiresAt || new Date(row.expiresAt).getTime() > nowMs)) || null;
  const isOpen = [PERIOD_STATUS.UPCOMING, PERIOD_STATUS.DUE, PERIOD_STATUS.LINK_SENT, PERIOD_STATUS.OVERDUE].includes(status);
  return {
    periodNumber: Number(period.periodNumber),
    label: `Month ${Number(period.periodNumber)}`,
    startsOn: iso(period.startsOn),
    endsOn: iso(period.endsOn),
    baseAmount: amount,
    gstAmount,
    totalAmount,
    status,
    statusText: MONTH_STATUS_TEXT[status] || status,
    linkGoesOutOn: billing && !period.linkSentAt && isOpen ? iso(linkTimeOf(period, billing)) : null,
    linkSentAt: iso(period.linkSentAt),
    reminderGoesOutOn: billing && period.linkSentAt && !period.remindedAt && isOpen ? iso(reminderTimeOf(period, billing)) : null,
    remindedAt: iso(period.remindedAt),
    overdueAt: iso(period.overdueAt),
    paidAt: iso(period.paidAt),
    planStartedAt: iso(period.aiPlanStartedAt),
    workCheckedAt: iso(period.workCheckedAt),
    openLink: open ? { id: open.id, shortUrl: open.shortUrl || null, createdAt: iso(open.createdAt), expiresAt: iso(open.expiresAt) } : null,
    links: rows.map(presentLink),
    canSend: Boolean(available && isOpen),
    canCancel: Boolean(available && open),
  };
};

export const TRACKER_STATUS = Object.freeze({ UPCOMING: "UPCOMING", DUE: "DUE", LINK_SENT: "LINK_SENT", PAID: "PAID", OVERDUE: "OVERDUE" });

const STATUS_TEXT = Object.freeze({
  UPCOMING: "Not due yet",
  DUE: "Due now, no link sent yet",
  LINK_SENT: "Link sent, waiting for the client",
  PAID: "Paid",
  OVERDUE: "Not paid after the last reminder",
});

const iso = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};
const notesOf = (row) => (row?.notes && typeof row.notes === "object" && !Array.isArray(row.notes) ? row.notes : {});

const LINK_NOTES = Object.freeze({
  replaced: "Replaced by a newer link",
  cancelled_by_staff: "Cancelled by staff",
  paid_on_website: "Closed: paid on the website",
  duplicate: "Paid, but this part was already paid: check for a refund",
  mismatch: "Paid, but the amount did not match: check it",
  project_missing: "Paid, but the project was not found: check it",
  error: "Paid, waiting to be recorded",
  pending: "Paid, being recorded",
});

const linkNote = (row) => {
  const notes = notesOf(row);
  if (row.status === PAYMENT_LINK_STATUS.PAID) return LINK_NOTES[notes.recordState] || null;
  if (notes.closeReason) return LINK_NOTES[notes.closeReason] || null;
  if (notes.lastCheckFailed?.reason) return `Last check: ${String(notes.lastCheckFailed.reason).replace(/_/g, " ")}`;
  return null;
};

export const presentLink = (row) => ({
  id: row.id,
  status: row.status,
  shortUrl: row.shortUrl || null,
  totalAmount: Number(row.totalAmount) || 0,
  createdAt: iso(row.createdAt),
  expiresAt: iso(row.expiresAt),
  sentAt: iso(row.sentAt),
  paidAt: iso(row.paidAt),
  razorpayPaymentId: row.razorpayPaymentId || null,
  cancelledAt: [PAYMENT_LINK_STATUS.CANCELLED, PAYMENT_LINK_STATUS.EXPIRED].includes(row.status) ? iso(notesOf(row).closedAt || row.updatedAt) : null,
  note: linkNote(row),
});

const whenDueText = (installment, phases) => {
  const after = Number(installment.dueAfterCompletedPhases) || 0;
  if (after <= 0) return "Before the work starts";
  const name = phases?.[after - 1]?.name;
  return name ? `After part ${after} (${name}) is approved` : `After part ${after} is approved`;
};

/**
 * @returns the tracker the frontend shows (src/modules/project-manager/components/AiPmPaymentTracker.jsx)
 */
export const buildPaymentTracker = ({
  project,
  plan,
  links: allLinks = [],
  aiProject = null,
  reminderDays = 5,
  available = false,
  razorpayReady = false,
  now = new Date(),
  billing = null, // round 4 (F): { mode, linkDaysBefore, reminderAfterDays } of a monthly project
  periods = [], // round 4 (F): its ProjectBillingPeriod rows
  billingAvailable = false,
} = {}) => {
  const state = aiProject?.settings?.payments && typeof aiProject.settings.payments === "object" ? aiProject.settings.payments : {};
  const nowMs = new Date(now).getTime();
  const links = allLinks.filter((row) => !isPeriodLink(row)); // round 4 (F): month links are listed under their month
  const installments = (plan?.installments || []).map((installment) => {
    const seq = Number(installment.sequence);
    const key = String(seq);
    const base = Math.round(Number(installment.amount) || 0);
    const gst = gstFor(base);
    const rows = links.filter((row) => Number(row.installment) === seq);
    const open = rows.find((row) => row.status === PAYMENT_LINK_STATUS.CREATED && (!row.expiresAt || new Date(row.expiresAt).getTime() > nowMs)) || null;
    const paidLink = rows.find((row) => row.status === PAYMENT_LINK_STATUS.PAID && ["recorded", "pending", undefined].includes(notesOf(row).recordState)) || null;
    const request = state.requests?.[key] || null;
    const overdue = state.overdue?.[key] || null;
    let status = TRACKER_STATUS.UPCOMING;
    if (installment.isPaid) status = TRACKER_STATUS.PAID;
    else if (installment.isDue) status = overdue ? TRACKER_STATUS.OVERDUE : open || request ? TRACKER_STATUS.LINK_SENT : TRACKER_STATUS.DUE;
    const sentTimes = [request?.sentAt, ...rows.map((row) => row.sentAt)].map(iso).filter(Boolean).sort();
    const reminders = (Array.isArray(state.reminders?.[key]) ? state.reminders[key] : []).map((item) => ({ at: iso(item.at), number: Number(item.number) || 0 }));
    return {
      sequence: seq,
      label: installment.label || `Payment ${seq}`,
      percentage: Number(installment.percentage) || 0,
      dueAfterCompletedPhases: Number(installment.dueAfterCompletedPhases) || 0,
      whenDue: whenDueText(installment, plan?.phases),
      baseAmount: base,
      gstAmount: gst,
      totalAmount: base + gst,
      status,
      statusText: STATUS_TEXT[status],
      // The latest send: after a link was cancelled and a new one sent, the card shows the new one.
      sentAt: sentTimes[sentTimes.length - 1] || null,
      paidAt: installment.isPaid ? iso(paidLink?.paidAt) || iso(state.paidSeen?.[key]) : null,
      paidVia: installment.isPaid ? (paidLink ? "LINK" : "WEBSITE") : null,
      reminders,
      openLink: open ? { id: open.id, shortUrl: open.shortUrl || null, createdAt: iso(open.createdAt), expiresAt: iso(open.expiresAt) } : null,
      links: rows.map(presentLink),
      // The first payment is made on the website / in WhatsApp before the work starts.
      canSend: Boolean(available && installment.isDue && seq > 1),
      canCancel: Boolean(available && open),
    };
  });
  return {
    available: Boolean(available),
    razorpayReady: Boolean(razorpayReady),
    aiPmRunning: aiProject?.status === "ACTIVE" && !aiProject?.takeoverById,
    project: { id: project?.id || null, title: project?.title || "" },
    planSummary: plan?.planSummary || null,
    planSource: plan?.planSource || null,
    isSubadminBypassed: Boolean(plan?.isSubadminBypassed),
    isFullyPaid: Boolean(plan?.isFullyPaid),
    hasPlan: Boolean(plan),
    totals: plan
      ? {
          base: Number(plan.totalAmount) || 0,
          gst: Number(plan.gstTotalAmount) || 0,
          total: Number(plan.totalAmountWithGst) || 0,
          paidBase: Number(plan.paidAmount) || 0,
          paidTotal: Number(plan.paidTotalWithGst) || 0,
          remainingBase: Number(plan.remainingAmount) || 0,
          remainingTotal: Number(plan.remainingTotalWithGst) || 0,
        }
      : null,
    reminderDays: Number(reminderDays) || 5,
    installments,
    // Round 4 (F): monthly billing. null for a one-time project (every project made before it, too).
    billing: billing
      ? {
          mode: billing.mode,
          linkDaysBefore: Number(billing.linkDaysBefore) || 3,
          reminderAfterDays: Number(billing.reminderAfterDays) || 2,
          available: Boolean(billingAvailable),
          months: (periods || [])
            .slice()
            .sort((a, b) => Number(a.periodNumber) - Number(b.periodNumber))
            .map((period) => presentBillingPeriod({ period, billing, links: allLinks, available: available && billingAvailable, now })),
        }
      : null,
  };
};
