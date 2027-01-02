// Round 4 (F): monthly billing, the money side (no AI, no messages): the next month is made, and a paid
// month is recorded exactly once.
//
//   monthlyFeeOf(project)                         the full monthly fee (the project price, before GST) or 0
//   ensureFirstRenewal({ prisma, projectId, startedAt })
//       month 1 started (the first payment): month 2 is made, starting 30 days later. Only for a project
//       billed monthly (its plan copy says so), never for a one-time or old project. Idempotent.
//   recordProjectPeriodPayment({ prisma, linkRow, razorpayPaymentId, amountPaise, deps })
//       a month's payment link was paid (installment-links.js calls it instead of the installment record):
//       the month becomes PAID once, Project.spent grows by the monthly fee (so revenue counts it, like an
//       installment), the expert is told their share of the month (never the client price), the next month
//       is made, then deps.onPeriodPaid lets the AI project manager thank the client / start the month.
//       Errors carry InstallmentPaymentError codes, so the link service treats a second payment for the
//       same month exactly like a second payment for the same installment (the team is told).

import { readProjectGstRate, resolveProjectPaymentPlan, rowGstRate } from "../project-payment-plan.js"; // round 8 (B4): per-project GST
import { resolveFreelancerPayFromClientPrice } from "../project-pricing.js";
import { INSTALLMENT_PAYMENT_ERROR, InstallmentPaymentError } from "../../../services/project-installment-payment.service.js";
import {
  PERIOD_DAYS,
  PERIOD_STATUS,
  addDays,
  billingStopOf,
  monthStartOf,
  periodAmounts,
  periodDraft,
  periodNumberOfLink,
  readProjectBilling,
} from "./billing-periods.js";
import { createBillingPeriodStore } from "./period-store.js";

const notesOf = (row) => (row?.notes && typeof row.notes === "object" && !Array.isArray(row.notes) ? row.notes : {});
const money = (value) => `₹${Math.round(Number(value) || 0).toLocaleString("en-IN")}`;

/** The project with its accepted proposals (what the payment plan needs), or null. */
export const loadBillingProject = async (prisma, projectId) => {
  const project = await prisma.project.findUnique({ where: { id: String(projectId || "") } });
  if (!project) return null;
  if (Array.isArray(project.proposals)) return project;
  const proposals = await prisma.proposal.findMany({ where: { projectId: project.id, status: "ACCEPTED" } });
  return { ...project, proposals: Array.isArray(proposals) ? proposals : [] };
};

/** The full monthly fee (rupees, before GST): the project's price. 0 when it can't be billed (no price, set up by a subadmin). */
export const monthlyFeeOf = (project) => {
  try {
    const plan = resolveProjectPaymentPlan(project);
    if (!plan || plan.isSubadminBypassed) return 0;
    return Math.max(0, Math.round(Number(plan.totalAmount) || 0));
  } catch {
    return 0;
  }
};

/** Month 1 started: make month 2 (30 days after the start). → { period, created, skipped? } */
export const ensureFirstRenewal = async ({ prisma, projectId, startedAt = new Date(), store = null, logger = console } = {}) => {
  const periods = store || createBillingPeriodStore({ prisma, logger });
  if (!periods.isAvailable()) return { skipped: "no_table" };
  const project = await loadBillingProject(prisma, projectId);
  if (!project) return { skipped: "missing" };
  if (!readProjectBilling(project)) return { skipped: "one_time" };
  const stop = billingStopOf(project);
  if (stop && stop.reason !== "paused") return { skipped: stop.reason };
  const existing = await periods.listForProject(project.id);
  if (existing.length) return { period: existing[0], created: false };
  const base = monthlyFeeOf(project);
  if (base <= 0) return { skipped: "no_price" };
  return periods.ensure(periodDraft({ projectId: project.id, periodNumber: 2, startsOn: addDays(startedAt, PERIOD_DAYS), base, gstRate: readProjectGstRate(project) }));
};

const defaultDeps = async (deps = {}) => {
  const resolved = { ...deps };
  if (typeof resolved.notifyUser !== "function") {
    resolved.notifyUser = (await import("../../../lib/notification-util.js")).sendNotificationToUser;
  }
  return resolved;
};

export const recordProjectPeriodPayment = async ({
  prisma,
  linkRow,
  razorpayPaymentId,
  amountPaise = null,
  now = () => new Date(),
  store = null,
  logger = console,
  deps = {},
} = {}) => {
  if (!prisma) throw new Error("recordProjectPeriodPayment needs prisma");
  const periods = store || createBillingPeriodStore({ prisma, logger });
  const notes = notesOf(linkRow);
  let period = notes.billingPeriodId ? await periods.find(notes.billingPeriodId) : null;
  if (!period) {
    const number = periodNumberOfLink(linkRow);
    if (number) period = await periods.findByNumber(linkRow.projectId, number);
  }
  if (!period || String(period.projectId) !== String(linkRow?.projectId || "")) {
    throw new InstallmentPaymentError(INSTALLMENT_PAYMENT_ERROR.NOT_FOUND, "The month of this payment link was not found");
  }
  if (period.status === PERIOD_STATUS.PAID) {
    throw new InstallmentPaymentError(INSTALLMENT_PAYMENT_ERROR.ALREADY_RECORDED, "This month is already paid");
  }
  if (period.status === PERIOD_STATUS.CANCELLED) {
    throw new InstallmentPaymentError(INSTALLMENT_PAYMENT_ERROR.NOT_DUE, "This month was cancelled (the project was stopped)");
  }
  const { amount, gstAmount, totalAmount } = periodAmounts(period.amount, rowGstRate(period)); // round 8 (B4)
  if (Number(period.gstAmount) !== gstAmount) {
    throw new InstallmentPaymentError(INSTALLMENT_PAYMENT_ERROR.AMOUNT_MISMATCH, "The month's GST does not match its fee");
  }
  if (amountPaise !== null && amountPaise !== undefined && Math.round(Number(amountPaise)) !== totalAmount * 100) {
    throw new InstallmentPaymentError(INSTALLMENT_PAYMENT_ERROR.AMOUNT_MISMATCH, "The paid amount does not match the month's fee", {
      paidPaise: Math.round(Number(amountPaise)),
      expectedPaise: totalAmount * 100,
    });
  }
  const project = await loadBillingProject(prisma, period.projectId);
  if (!project) throw new InstallmentPaymentError(INSTALLMENT_PAYMENT_ERROR.NOT_FOUND, "Project not found");

  // Exactly once: only the call that moves the month to PAID goes on.
  const paidAt = new Date(now());
  const expertShare = resolveFreelancerPayFromClientPrice(amount, project);
  const claimed = await periods.claim(
    period.id,
    { status: { not: PERIOD_STATUS.PAID } },
    { status: PERIOD_STATUS.PAID, paidAt, razorpayPaymentId: razorpayPaymentId || null, paymentLinkId: linkRow?.id || period.paymentLinkId || null, expertShare }
  );
  if (!claimed) throw new InstallmentPaymentError(INSTALLMENT_PAYMENT_ERROR.ALREADY_RECORDED, "This month was recorded at the same time");

  // Revenue: the monthly fee is added to Project.spent like an installment (GST is not part of spent).
  try {
    await prisma.project.update({ where: { id: project.id }, data: { spent: { increment: amount } } });
  } catch (error) {
    await periods
      .claim(period.id, { status: PERIOD_STATUS.PAID, paidAt }, { status: period.status, paidAt: null, razorpayPaymentId: null, expertShare: null })
      .catch(() => null);
    throw error;
  }
  const paid = { ...period, status: PERIOD_STATUS.PAID, paidAt, razorpayPaymentId: razorpayPaymentId || null, expertShare };

  // The next month (unless the project was deleted or completed meanwhile).
  let next = null;
  const stop = billingStopOf(project);
  if (!stop || !stop.cancel) {
    const base = monthlyFeeOf(project) || amount;
    try {
      next = (await periods.ensure(periodDraft({ projectId: project.id, periodNumber: Number(period.periodNumber) + 1, startsOn: addDays(monthStartOf(paid), PERIOD_DAYS), base, gstRate: readProjectGstRate(project) }))).period;
    } catch (error) {
      logger.warn?.("[billing] the next month was not made (the scheduler tries again):", error?.message || error);
    }
  }

  // The expert's share of this month (their own pay only, never the client price or GST). The notice is
  // also how Refunds finds this payment (type "payment" with the Razorpay payment id).
  const resolved = await defaultDeps(deps);
  const freelancerId = (project.proposals || []).find((proposal) => String(proposal?.status || "").toUpperCase() === "ACCEPTED")?.freelancerId || null;
  if (freelancerId) {
    try {
      await resolved.notifyUser(freelancerId, {
        audience: "freelancer",
        type: "payment",
        title: "Client Payment Completed",
        message: `The client has paid for the next month of "${project.title}". Your share for this month: ${money(expertShare)}.`,
        data: { projectId: project.id, paymentId: razorpayPaymentId || null, billingPeriod: Number(period.periodNumber), freelancerAmount: expertShare },
      });
    } catch (error) {
      logger.warn?.("[billing] could not tell the expert about the month's payment:", error?.message || error);
    }
  }
  if (typeof resolved.onPeriodPaid === "function") {
    try {
      await resolved.onPeriodPaid({ projectId: project.id, periodNumber: Number(period.periodNumber), periodId: period.id });
    } catch (error) {
      logger.warn?.("[billing] the AI project manager was not told about the month's payment:", error?.message || error);
    }
  }
  return { period: paid, next, project, baseAmount: amount, gstAmount, totalAmount, expertShare, source: "billing_period" };
};
