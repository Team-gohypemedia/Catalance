// Round 5 (P5): payment links for extra work the client added (AI PM Control → Rules → "The AI prices extra work").
//
// An extra is quoted from the price table (ai-pm/extras.js): the matched row's Recommended price + 18% GST (or its
// Basic or Premium price when the client asked for a smaller or bigger version). When the client says yes, the AI PM
// sends a Razorpay link from the same table as the plan's installments (project_payment_links), with
// installment = 2000 + n (n = 1, 2, ... per project), installmentKey "extra_<n>" and label "Extra: <row>". The same
// webhook, signature check and "record exactly once" claim as every other link (installment-links.js handlePaidLink)
// then calls recordProjectExtraPayment below:
//
//   - the amounts are checked again (base + GST = total = what was paid);
//   - Project.spent grows by the base amount (revenue, like a paid month), but only when the project's own payment
//     plan is already fully paid. While a part of the plan is still open, adding it would make the plan think that
//     part was paid (the plan reads Project.spent), so the base waits and is added by settleExtraSpent as soon as the
//     plan is fully paid. notes.countedInSpent says which (refunds read it, payment-sources.js);
//   - the expert gets an in-app notice with their share (the project's commission rule, never the client price):
//     the notice is also how a person finds the payment for a refund, like a paid month;
//   - deps.onExtraPaid lets the AI project manager add the extra tasks and tell the client and the expert.
//
// Importing this file loads no env, DB or Razorpay client.

import { gstFor, resolveProjectPaymentPlan, rowGstRate } from "../../projects/project-payment-plan.js"; // round 8 (B4): rowGstRate
import { resolveFreelancerPayFromClientPrice } from "../../projects/project-pricing.js";
import { EXTRA_LINK_BASE } from "../../projects/monthly-billing/billing-periods.js";
import { INSTALLMENT_PAYMENT_ERROR, InstallmentPaymentError } from "../../../services/project-installment-payment.service.js";

export { EXTRA_LINK_BASE };
export const EXTRA_LINK_TOP = EXTRA_LINK_BASE + 1000; // 2001 to 2999

const notesOf = (row) => (row?.notes && typeof row.notes === "object" && !Array.isArray(row.notes) ? row.notes : {});
const money = (value) => `₹${Math.round(Number(value) || 0).toLocaleString("en-IN")}`;

/** The link installment of the n-th extra of a project (n from 1). */
export const extraLinkInstallment = (number) => EXTRA_LINK_BASE + Math.max(1, Math.trunc(Number(number) || 1));
/** n of an extra link row (2003 → 3), or null for any other link. */
export const extraNumberOfLink = (row) => {
  const installment = Number(row?.installment);
  return Number.isFinite(installment) && installment > EXTRA_LINK_BASE && installment < EXTRA_LINK_TOP ? installment - EXTRA_LINK_BASE : null;
};
/** True for a payment link of extra work (never an installment of the plan or a month). */
export const isExtraLink = (row) => extraNumberOfLink(row) !== null || Boolean(notesOf(row).extraQuoteId);

/** The AI PM phase of paid extra work: AiPmPhase.sopPhaseId = "extra:<quote id>" (never an SOP phase id). */
export const EXTRA_PHASE_PREFIX = "extra:";
export const isExtraPhase = (phase) => String(phase?.sopPhaseId || "").startsWith(EXTRA_PHASE_PREFIX);

/** Base, 18% GST (same rounding as every payment) and total of an extra, in rupees. */
export const extraAmounts = (base, rateOrProject = undefined) => {
  const amount = Math.max(0, Math.round(Number(base) || 0));
  const gst = gstFor(amount, rateOrProject); // round 8 (B4): a rate or a project (0 for an export project); left out = 18%
  return { base: amount, gst, total: amount + gst };
};

/** The row's work name without the "Extra: " prefix of its label. */
export const extraNameOf = (row) => String(row?.label || "").replace(/^\s*extra:\s*/i, "").trim() || `extra work ${extraNumberOfLink(row) || ""}`.trim();

const loadProject = async (prisma, projectId) => {
  const project = await prisma.project.findUnique({ where: { id: String(projectId || "") } });
  if (!project) return null;
  if (Array.isArray(project.proposals)) return project;
  const proposals = typeof prisma.proposal?.findMany === "function" ? await prisma.proposal.findMany({ where: { projectId: project.id, status: "ACCEPTED" } }) : [];
  return { ...project, proposals: Array.isArray(proposals) ? proposals : [] };
};

/** Is it safe to add an extra's base to Project.spent now? Only when the plan cannot misread it. */
export const planAllowsSpent = (project) => {
  let plan = null;
  try {
    plan = resolveProjectPaymentPlan(project);
  } catch {
    plan = null;
  }
  return !plan || Boolean(plan.isFullyPaid) || Boolean(plan.isSubadminBypassed);
};

const acceptedFreelancerId = (project) =>
  (project?.proposals || []).find((proposal) => String(proposal?.status || "").toUpperCase() === "ACCEPTED")?.freelancerId || null;

const defaultNotify = async () => (await import("../../../lib/notification-util.js")).sendNotificationToUser;

/**
 * A paid extra link (installment-links.js calls it instead of the installment record). Throws InstallmentPaymentError
 * codes, so the link service treats a mismatch exactly like an installment's. Returns { notesPatch } that the link
 * service merges into the row's notes when it marks the row recorded.
 */
export const recordProjectExtraPayment = async ({ prisma, linkRow, amountPaise = null, razorpayPaymentId = null, now = () => new Date(), logger = console, deps = {} } = {}) => {
  if (!prisma) throw new Error("recordProjectExtraPayment needs prisma");
  if (!isExtraLink(linkRow)) throw new InstallmentPaymentError(INSTALLMENT_PAYMENT_ERROR.NOT_FOUND, "This is not a link for extra work");
  if (notesOf(linkRow).extraRecordedAt) throw new InstallmentPaymentError(INSTALLMENT_PAYMENT_ERROR.ALREADY_RECORDED, "This extra work is already recorded");
  const { base, gst, total } = extraAmounts(linkRow.baseAmount, rowGstRate(linkRow)); // round 8 (B4): a link made without GST
  if (base <= 0 || Number(linkRow.gstAmount) !== gst || Number(linkRow.totalAmount) !== total) {
    throw new InstallmentPaymentError(INSTALLMENT_PAYMENT_ERROR.AMOUNT_MISMATCH, "The extra link's GST or total does not match its price");
  }
  if (amountPaise !== null && amountPaise !== undefined && Math.round(Number(amountPaise)) !== total * 100) {
    throw new InstallmentPaymentError(INSTALLMENT_PAYMENT_ERROR.AMOUNT_MISMATCH, "The paid amount does not match the extra work's price", {
      paidPaise: Math.round(Number(amountPaise)),
      expectedPaise: total * 100,
    });
  }
  const project = await loadProject(prisma, linkRow.projectId);
  if (!project) throw new InstallmentPaymentError(INSTALLMENT_PAYMENT_ERROR.NOT_FOUND, "Project not found");

  const at = new Date(now()).toISOString();
  const expertShare = resolveFreelancerPayFromClientPrice(base, project);
  const name = extraNameOf(linkRow);
  // Revenue: the base goes into Project.spent now only when the plan is fully paid (see the top of this file).
  // Everything that can fail runs before this, so a failed record never counts the money twice.
  let countedInSpent = false;
  if (planAllowsSpent(project)) {
    await prisma.project.update({ where: { id: project.id }, data: { spent: { increment: base } } });
    countedInSpent = true;
  }
  const notesPatch = {
    extraRecordedAt: at,
    countedInSpent,
    ...(countedInSpent ? { spentAppliedAt: at } : { spentWaitsForPlan: true }),
    expertShare,
  };

  // The expert's share (their own pay only). The notice is also how a person finds this payment for a refund.
  const freelancerId = acceptedFreelancerId(project);
  if (freelancerId) {
    try {
      const notify = typeof deps.notifyUser === "function" ? deps.notifyUser : await defaultNotify();
      await notify(freelancerId, {
        audience: "freelancer",
        type: "payment",
        title: "Client Payment Completed",
        message: `The client has paid for extra work on "${project.title}": ${name}. Your share for it: ${money(expertShare)}.`,
        data: { projectId: project.id, paymentId: razorpayPaymentId || null, extraWork: name, extraNumber: extraNumberOfLink(linkRow), freelancerAmount: expertShare },
      });
    } catch (error) {
      logger.warn?.("[AI PM] could not tell the expert about the extra work payment:", error?.message || error);
    }
  }
  if (typeof deps.onExtraPaid === "function") {
    try {
      await deps.onExtraPaid({ projectId: project.id, linkId: linkRow.id || null });
    } catch (error) {
      logger.warn?.("[AI PM] the AI project manager was not told about the extra work payment:", error?.message || error);
    }
  }
  return { notesPatch, project: { id: project.id }, baseAmount: base, gstAmount: gst, totalAmount: total, expertShare, countedInSpent, source: "extra_work" };
};

/**
 * Extras paid while the plan was still open: their base goes into Project.spent once the plan is fully paid. Each row
 * is claimed first (its notes change only if nobody touched the row since it was read), so it is counted once.
 * → { counted: number }
 */
export const settleExtraSpent = async ({ prisma, projectId, now = () => new Date(), logger = console } = {}) => {
  const table = prisma?.projectPaymentLink;
  if (!table || typeof table.findMany !== "function") return { counted: 0 };
  let rows = [];
  try {
    rows = await table.findMany({ where: { projectId: String(projectId), status: "PAID", installment: { gt: EXTRA_LINK_BASE, lt: EXTRA_LINK_TOP } } });
  } catch (error) {
    logger.warn?.("[AI PM] extra work payments not read:", error?.message || error);
    return { counted: 0 };
  }
  let waiting = (rows || []).filter((row) => isExtraLink(row) && notesOf(row).recordState === "recorded" && notesOf(row).countedInSpent !== true);
  if (!waiting.length) return { counted: 0 };
  // A refund made while the base waited (Refunds, source AI_PM_EXTRA) means it is never counted.
  if (typeof prisma.projectRefund?.findMany === "function") {
    try {
      const refunds = await prisma.projectRefund.findMany({ where: { projectId: String(projectId), source: "AI_PM_EXTRA", status: { not: "FAILED" } }, select: { paymentRef: true } });
      const refunded = new Set((refunds || []).map((row) => String(row.paymentRef || "")));
      waiting = waiting.filter((row) => !refunded.has(String(row.razorpayPaymentId || "")));
    } catch (error) {
      logger.warn?.("[AI PM] refunds of extra work not read; nothing is counted now:", error?.message || error);
      return { counted: 0 };
    }
  }
  if (!waiting.length) return { counted: 0 };
  const project = await loadProject(prisma, projectId);
  if (!project || !planAllowsSpent(project)) return { counted: 0 };
  let counted = 0;
  for (const row of waiting) {
    const base = extraAmounts(row.baseAmount).base;
    if (base <= 0) continue;
    const at = new Date(now()).toISOString();
    const notes = { ...notesOf(row), countedInSpent: true, spentAppliedAt: at, spentWaitsForPlan: false };
    const claim = await table.updateMany({ where: { id: row.id, updatedAt: row.updatedAt }, data: { notes } });
    if (Number(claim?.count) !== 1) continue;
    try {
      await prisma.project.update({ where: { id: project.id }, data: { spent: { increment: base } } });
      counted += 1;
    } catch (error) {
      logger.warn?.("[AI PM] extra work not added to the project's revenue yet (tried again later):", error?.message || error);
      await table.update({ where: { id: row.id }, data: { notes: { ...notesOf(row) } } }).catch(() => null);
    }
  }
  return { counted };
};
