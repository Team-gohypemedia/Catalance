import {
  gstFor,
  resolveProjectPaymentPlan,
} from "../modules/projects/project-payment-plan.js";
import { resolveFreelancerPayFromClientPrice } from "../modules/projects/project-pricing.js";
import { isMonthlyBillingProject } from "../modules/projects/monthly-billing/billing-periods.js"; // round 4 (F)

/**
 * CONTRACT (owner WS-D): records one paid project installment.
 *
 * The one place that turns "the client paid installment N" into Catalance
 * state: Project.spent (cumulative, without GST) and the project status, then
 * the same side effects for every payment route:
 *   1. the freelancer's open-to-work status is refreshed,
 *   2. the freelancer is told (their own share only, never the client price),
 *   3. handleProjectPaymentSucceeded (PM assignment, welcome messages and the
 *      registered payment-success hooks, such as Meta tracking and the AI PM).
 *
 * Two callers:
 *   - the website verify (project.controller.js verifyUpfrontPayment) passes
 *     the project, plan and installment it already loaded and validated, so
 *     its behaviour is exactly what it was before this file existed;
 *   - AI PM payment links (ai-pm/payments/installment-links.js) pass only the
 *     project id, the installment they were created for and the paid amount:
 *     this file loads the project, checks the installment is still the one due
 *     and the amount is exact, and writes spent only if nobody else did first.
 *
 * Errors for the link path carry a code (InstallmentPaymentError):
 *   NOT_FOUND, NOT_DUE, WRONG_INSTALLMENT, AMOUNT_MISMATCH, ALREADY_RECORDED.
 */

export class InstallmentPaymentError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "InstallmentPaymentError";
    this.code = code;
    this.details = details;
  }
}

export const INSTALLMENT_PAYMENT_ERROR = Object.freeze({
  NOT_FOUND: "NOT_FOUND",
  NOT_DUE: "NOT_DUE",
  WRONG_INSTALLMENT: "WRONG_INSTALLMENT",
  AMOUNT_MISMATCH: "AMOUNT_MISMATCH",
  ALREADY_RECORDED: "ALREADY_RECORDED",
});

// Same formula as the website verify and manual-payment.js: never above the
// project total; the first installment starts the project; the last one after
// the fourth phase completes it; otherwise the status stays.
// Round 4 (F): a project billed monthly is never completed by month 1's last payment (its next months
// follow); someone completes it by hand when the client stops.
export const resolveNextProjectPaymentState = ({ project, paymentPlan, installment }) => {
  const nextSpentAmount = Math.min(
    paymentPlan.totalAmount,
    paymentPlan.paidAmount + installment.amount
  );
  const nextStatus =
    installment.sequence === 1
      ? "IN_PROGRESS"
      : nextSpentAmount >= paymentPlan.totalAmount && paymentPlan.completedPhaseCount >= 4 && !isMonthlyBillingProject(project)
        ? "COMPLETED"
        : project.status;
  return { nextSpentAmount, nextStatus };
};

export const buildFreelancerPaymentMessage = ({ project, installment, freelancerShareAmount }) =>
  installment.sequence === 1
    ? `The client has paid for "${project.title}". The project is now active. Your share for this phase: ₹${freelancerShareAmount.toLocaleString()}.`
    : `The client has paid the next installment for "${project.title}". Your share for this phase: ₹${freelancerShareAmount.toLocaleString()}.`;

const loadDefaultDeps = async (deps = {}) => {
  const resolved = { ...deps };
  if (typeof resolved.notifyUser !== "function") {
    resolved.notifyUser = (await import("../lib/notification-util.js")).sendNotificationToUser;
  }
  if (typeof resolved.syncOpenToWork !== "function") {
    resolved.syncOpenToWork = (await import("../lib/freelancer-open-to-work.js")).syncFreelancerOpenToWorkStatus;
  }
  if (typeof resolved.onPaymentSucceeded !== "function") {
    resolved.onPaymentSucceeded = (await import("./project-payment-success.service.js")).handleProjectPaymentSucceeded;
  }
  return resolved;
};

// The link path loads the project the way the website does (accepted proposals
// only), with two plain queries so it also works on the test fakes.
const loadProjectForPayment = async (prisma, projectId) => {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) return null;
  if (Array.isArray(project.proposals)) return project;
  const proposals = await prisma.proposal.findMany({
    where: { projectId, status: "ACCEPTED" },
  });
  return { ...project, proposals: Array.isArray(proposals) ? proposals : [] };
};

const toPaise = (value) => Math.round(Number(value) || 0);

export const recordProjectInstallmentPayment = async ({
  prisma,
  projectId,
  // Website path: everything below is already loaded and validated.
  project: loadedProject = null,
  paymentPlan: loadedPlan = null,
  installment: loadedInstallment = null,
  acceptedProposal: loadedProposal,
  // Link path checks.
  expectedSequence = null,
  amountPaise = null,
  guardConcurrent = false,
  razorpayPaymentId,
  source = "website",
  userId = null,
  req = null,
  deps = {},
} = {}) => {
  if (!prisma) throw new Error("recordProjectInstallmentPayment needs prisma");
  const id = String(projectId || loadedProject?.id || "");

  let project = loadedProject;
  let paymentPlan = loadedPlan;
  let installment = loadedInstallment;
  let acceptedProposal = loadedProposal;

  if (!project) {
    project = await loadProjectForPayment(prisma, id);
    if (!project) {
      throw new InstallmentPaymentError(INSTALLMENT_PAYMENT_ERROR.NOT_FOUND, "Project not found");
    }
  }
  if (!paymentPlan || !installment) {
    paymentPlan = resolveProjectPaymentPlan(project, { requireAcceptedProposal: true });
    installment = paymentPlan?.nextDueInstallment || null;
    if (!installment) {
      throw new InstallmentPaymentError(
        INSTALLMENT_PAYMENT_ERROR.NOT_DUE,
        "No client payment is due for this project right now",
        { isFullyPaid: Boolean(paymentPlan?.isFullyPaid) }
      );
    }
  }
  if (acceptedProposal === undefined) {
    acceptedProposal = project.proposals?.[0];
  }

  if (expectedSequence !== null && expectedSequence !== undefined
    && Number(expectedSequence) !== Number(installment.sequence)) {
    throw new InstallmentPaymentError(
      INSTALLMENT_PAYMENT_ERROR.WRONG_INSTALLMENT,
      "This payment is for a different installment than the one due",
      { expectedSequence: Number(expectedSequence), dueSequence: installment.sequence }
    );
  }

  const baseAmount = installment.amount;
  const gstAmount = gstFor(baseAmount, installment?.gstRate); // round 8 (B4): the project's rate (0 for an export project)
  const totalAmount = baseAmount + gstAmount;

  if (amountPaise !== null && amountPaise !== undefined && toPaise(amountPaise) !== totalAmount * 100) {
    throw new InstallmentPaymentError(
      INSTALLMENT_PAYMENT_ERROR.AMOUNT_MISMATCH,
      "The paid amount does not match the installment due",
      { paidPaise: toPaise(amountPaise), expectedPaise: totalAmount * 100 }
    );
  }

  const resolvedDeps = await loadDefaultDeps(deps);
  const { nextSpentAmount, nextStatus } = resolveNextProjectPaymentState({ project, paymentPlan, installment });

  let updatedProjectRecord;
  if (guardConcurrent) {
    // Only if spent is still what this payment was checked against: a second
    // webhook or a website payment at the same moment cannot count twice.
    const result = await prisma.project.updateMany({
      where: { id, spent: project.spent ?? 0 },
      data: { spent: nextSpentAmount, status: nextStatus },
    });
    if (!result || Number(result.count) !== 1) {
      throw new InstallmentPaymentError(
        INSTALLMENT_PAYMENT_ERROR.ALREADY_RECORDED,
        "Another payment was recorded for this project at the same time"
      );
    }
    updatedProjectRecord = { ...project, spent: nextSpentAmount, status: nextStatus };
  } else {
    updatedProjectRecord = await prisma.project.update({
      where: { id },
      data: {
        spent: nextSpentAmount,
        status: nextStatus,
      },
    });
  }

  if (acceptedProposal?.freelancerId) {
    await resolvedDeps.syncOpenToWork(acceptedProposal.freelancerId).catch(() => null);
  }

  // Freelancers see only their own share (never the client price or GST), at the project's commission
  // (WS-F4: experts only ever see their own pay, on every project).
  const freelancerShareAmount = resolveFreelancerPayFromClientPrice(baseAmount, project);
  const freelancerPaymentMessage = buildFreelancerPaymentMessage({ project, installment, freelancerShareAmount });

  try {
    await resolvedDeps.notifyUser(acceptedProposal.freelancerId, {
      audience: "freelancer",
      type: "payment",
      title: "Client Payment Completed",
      message: freelancerPaymentMessage,
      data: {
        projectId: id,
        paymentId: razorpayPaymentId,
        installmentSequence: installment.sequence,
        freelancerAmount: freelancerShareAmount,
      },
    });
  } catch (notificationError) {
    console.error("Failed to notify freelancer after payment:", notificationError);
  }

  // Payment-success side effects: PM assignment + welcome messages + tracking
  // hooks (registerProjectPaymentSuccessHook). Never throws; idempotent.
  const projectManagerAssignment = await resolvedDeps.onPaymentSucceeded({
    projectId: id,
    installmentSequence: installment.sequence,
    paymentId: razorpayPaymentId,
    amount: baseAmount + gstAmount,
    userId,
    req,
  });

  return {
    project,
    paymentPlan,
    installment,
    acceptedProposal,
    updatedProjectRecord,
    nextSpentAmount,
    nextStatus,
    baseAmount,
    gstAmount,
    totalAmount,
    freelancerShareAmount,
    projectManagerAssignment,
    source,
  };
};
