// Round 4 (F): monthly billing for social media, SEO and ads. Pure rules (no database, no env).
//
// A project is billed monthly when its plan copy (Project.paymentPlan, copied from Admin → Services when the
// project was made) carries billing.mode "monthly". Month 1 is the project's own payment plan, exactly as
// before. Every next month is one ProjectBillingPeriod row (period 2, 3, ...):
//
//   UPCOMING   made when the month before starts (month 1: at the first payment)
//   DUE        the link time came but no link went out (AI not running here, a person took over, month 1
//              not fully paid yet): the Payments card shows Send
//   LINK_SENT  the link for the full monthly fee + GST went out `linkDaysBefore` days before the month
//   OVERDUE    the month's start day came and it is still unpaid: the client is told the month starts after
//              the payment and the project manager gets a decision
//   PAID       paid: Project.spent grows by the fee (revenue), the next month is made, the AI PM starts the
//              month's plan on the start day (or at once when paid late)
//   CANCELLED  the project was deleted or completed before the month was paid
//
// One reminder only: `reminderAfterDays` after the link, while unpaid and before the start day.

import { gstFor, readProjectPlanSnapshot } from "../project-payment-plan.js";
import { planBilling } from "../service-payment-plan.js";

export const PERIOD_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export const PERIOD_STATUS = Object.freeze({
  UPCOMING: "UPCOMING",
  DUE: "DUE",
  LINK_SENT: "LINK_SENT",
  PAID: "PAID",
  OVERDUE: "OVERDUE",
  CANCELLED: "CANCELLED",
});
const S = PERIOD_STATUS;
export const OPEN_PERIOD_STATUSES = Object.freeze([S.UPCOMING, S.DUE, S.LINK_SENT, S.OVERDUE]);

// Payment links for a month are rows of project_payment_links with installment = PERIOD_LINK_BASE + month
// (installments of the plan are 1 to 5), installmentKey "month_<n>" and notes.billingPeriodId.
export const PERIOD_LINK_BASE = 1000;
// Round 5 (P5): links for extra work the client added (ai-pm/payments/extra-links.js) use 2000 + n, so a month
// is 1001 to 1999 only.
export const EXTRA_LINK_BASE = 2000;
export const periodLinkInstallment = (periodNumber) => PERIOD_LINK_BASE + Math.max(0, Math.trunc(Number(periodNumber) || 0));
export const periodNumberOfLink = (row) => {
  const installment = Number(row?.installment);
  return Number.isFinite(installment) && installment > PERIOD_LINK_BASE && installment < EXTRA_LINK_BASE ? installment - PERIOD_LINK_BASE : null;
};
const notesOf = (row) => (row?.notes && typeof row.notes === "object" && !Array.isArray(row.notes) ? row.notes : {});
/** True for a payment link of a month (not an installment of the plan). */
export const isPeriodLink = (row) => periodNumberOfLink(row) !== null || Boolean(notesOf(row).billingPeriodId);

const toDate = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};
export const addDays = (value, days) => new Date(toDate(value).getTime() + Number(days) * DAY_MS);
const later = (a, b) => {
  const x = toDate(a);
  const y = toDate(b);
  if (!x) return y;
  if (!y) return x;
  return x.getTime() >= y.getTime() ? x : y;
};

/** The project's monthly billing ({ mode, linkDaysBefore, reminderAfterDays }) or null (one-time). */
export const readProjectBilling = (project) => {
  if (!project || typeof project !== "object") return null;
  try {
    return planBilling(readProjectPlanSnapshot(project));
  } catch {
    return null;
  }
};
export const isMonthlyBillingProject = (project) => Boolean(readProjectBilling(project));

/** Base, GST (18%, same rounding as every payment) and total of a monthly fee, in rupees. */
export const periodAmounts = (base, rateOrProject = undefined) => {
  const amount = Math.max(0, Math.round(Number(base) || 0));
  const gstAmount = gstFor(amount, rateOrProject); // round 8 (B4): a rate or a project (0 for an export project); left out = 18%
  return { amount, gstAmount, totalAmount: amount + gstAmount };
};

/** The row to create for month `periodNumber` starting `startsOn` (30 days long). */
export const periodDraft = ({ projectId, periodNumber, startsOn, base, gstRate = undefined }) => {
  const start = toDate(startsOn);
  const { amount, gstAmount } = periodAmounts(base, gstRate); // round 8 (B4): the project's rate
  return {
    projectId: String(projectId),
    periodNumber: Math.trunc(Number(periodNumber)),
    startsOn: start,
    endsOn: addDays(start, PERIOD_DAYS),
    amount,
    gstAmount,
    status: S.UPCOMING,
  };
};

/** When the month's link goes out: `linkDaysBefore` days before the start day. */
export const linkTimeOf = (period, billing) => addDays(period.startsOn, -(Number(billing?.linkDaysBefore) || 3));
/** When the one reminder goes out: `reminderAfterDays` after the link was sent (null before the link). */
export const reminderTimeOf = (period, billing) => (period?.linkSentAt ? addDays(period.linkSentAt, Number(billing?.reminderAfterDays) || 2) : null);
/** The day the month's plan really starts: the start day, or the payment day when it was paid late. */
export const monthStartOf = (period) => later(period?.startsOn, period?.paidAt);

/**
 * Why nothing more is billed on this project, or null. `cancel` = open months are cancelled (deleted or
 * completed); a paused project only waits. Project.deletedAt may not exist on this server yet (agent D).
 */
export const billingStopOf = (project, aiProject = null) => {
  if (!project) return { reason: "missing", cancel: false };
  if (project.deletedAt) return { reason: "deleted", cancel: true };
  const status = String(project.status || "").toUpperCase();
  if (status === "COMPLETED") return { reason: "completed", cancel: true };
  if (status === "PAUSED") return { reason: "paused", cancel: false };
  if (status !== "IN_PROGRESS") return { reason: "not_started", cancel: false };
  const aiStatus = String(aiProject?.status || "").toUpperCase();
  if (aiStatus === "PAUSED" || aiStatus === "STOPPED") return { reason: "ai_paused", cancel: false };
  return null;
};

/**
 * What the scheduler does next for one month at `now`:
 *   "send_link" | "remind" | "overdue" | "start_month" | "check_work" | null
 */
export const nextPeriodStep = (period, billing, now = new Date()) => {
  if (!period || !billing) return null;
  const at = toDate(now).getTime();
  const status = String(period.status || "");
  if (status === S.CANCELLED) return null;
  if (status === S.PAID) {
    if (!period.aiPlanStartedAt) return at >= monthStartOf(period).getTime() ? "start_month" : null;
    return period.workCheckedAt ? null : "check_work";
  }
  const startsAt = toDate(period.startsOn).getTime();
  if (at >= startsAt) return period.overdueAt ? null : "overdue";
  if (!period.linkSentAt) return at >= linkTimeOf(period, billing).getTime() ? "send_link" : null;
  if (!period.remindedAt) {
    const remindAt = reminderTimeOf(period, billing);
    if (remindAt && at >= remindAt.getTime()) return "remind";
  }
  return null;
};

/** The status the Payments card shows (the row's own, moved on by the clock when the scheduler is late). */
export const displayStatusOf = (period, billing, now = new Date()) => {
  const status = String(period?.status || S.UPCOMING);
  if (status === S.PAID || status === S.CANCELLED || status === S.OVERDUE) return status;
  const at = toDate(now).getTime();
  if (at >= toDate(period.startsOn).getTime()) return S.OVERDUE;
  if (status === S.UPCOMING && billing && at >= linkTimeOf(period, billing).getTime()) return S.DUE;
  return status;
};
