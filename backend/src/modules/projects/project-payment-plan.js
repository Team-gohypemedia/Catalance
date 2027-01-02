import { AppError } from "../../utils/app-error.js";
import { getSopFromTitle } from "../../../../src/shared/data/sopTemplates.js";
import {
  resolveFreelancerPayFromClientPrice,
  toClientPrice,
  usesQuotePricing,
} from "./project-pricing.js";
import { describePaymentPlan, validatePaymentPlan } from "./service-payment-plan.js";
import { readProjectCommissionPercent } from "./commission.js";
// round 8 (B4): a project made for a client outside India with "No GST for clients outside India" on
// carries gst: { rate: 0 } on its plan copy (src/shared/lib/project-gst.js); every other project is 18%.
import { gstAmountFor, readProjectGstRate, readProjectGstSnapshot } from "../../../../src/shared/lib/project-gst.js";

export { isProjectGstExempt, readProjectGstRate, readProjectGstSnapshot, withGstSnapshot, rowGstRate } from "../../../../src/shared/lib/project-gst.js";

export const GST_RATE = 0.18;

/**
 * GST on a base amount, rounded the way every payment step rounds it. round 8 (B4): the optional second
 * argument is a rate (an installment's gstRate) or a project (its own rate); left out = 18%, as before.
 */
export const gstFor = (baseAmount, rateOrProject = undefined) => gstAmountFor(baseAmount, rateOrProject);

const INSTALLMENT_DEFINITIONS_V1 = Object.freeze([
  {
    sequence: 1,
    key: "initial_deposit",
    label: "Initial 20% payment",
    percentage: 20,
    dueAfterCompletedPhases: 0,
    dueLabel: "Required before the project can start.",
  },
  {
    sequence: 2,
    key: "phase_2_payment",
    label: "Phase 2 completion payment",
    percentage: 40,
    dueAfterCompletedPhases: 2,
    dueLabel: "Due after phases 1 and 2 are fully verified.",
  },
  {
    sequence: 3,
    key: "final_payment",
    label: "Final project payment",
    percentage: 40,
    dueAfterCompletedPhases: 4,
    dueLabel: "Due after phase 4 is fully verified.",
  },
]);

const INSTALLMENT_DEFINITIONS_V2 = Object.freeze([
  {
    sequence: 1,
    key: "phase_2_payment",
    label: "Phase 2 completion payment",
    percentage: 25,
    dueAfterCompletedPhases: 2,
    dueLabel: "Due after phases 1 and 2 are fully verified.",
  },
  {
    sequence: 2,
    key: "phase_3_payment",
    label: "Phase 3 completion payment",
    percentage: 25,
    dueAfterCompletedPhases: 3,
    dueLabel: "Due after phase 3 is fully verified.",
  },
  {
    sequence: 3,
    key: "final_payment",
    label: "Final project payment",
    percentage: 50,
    dueAfterCompletedPhases: 4,
    dueLabel: "Due after phase 4 is fully verified.",
  },
]);

export const normalizeProjectAmount = (value) => {
  if (value === undefined || value === null) {
    return 0;
  }

  if (typeof value === "number") {
    return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  }

  const raw = String(value)
    .trim()
    .replace(/,/g, "")
    .match(/-?\d+(?:\.\d+)?/);

  if (!raw) {
    return 0;
  }

  const parsed = Number(raw[0]);
  if (!Number.isFinite(parsed)) {
    return 0;
  }

  return Math.max(0, Math.round(parsed));
};

const resolveLegacyProjectAmount = (project = {}, acceptedProposal = null) =>
  [
    acceptedProposal?.amount,
    acceptedProposal?.budget,
    acceptedProposal?.proposalBudget,
    acceptedProposal?.projectBudget,
    acceptedProposal?.totalAmount,
    acceptedProposal?.proposalContext?.budget,
    acceptedProposal?.proposalContext?.proposalBudget,
    acceptedProposal?.proposalContext?.projectBudget,
    project?.budget,
    project?.budgetTotal,
    project?.totalAmount,
    project?.amount,
    project?.budgetSummary,
    project?.proposalJson?.amount,
    project?.proposalJson?.budget,
    project?.proposalJson?.proposalBudget,
    project?.proposalJson?.projectBudget,
    project?.proposalJson?.totalAmount,
    project?.proposalJson?.budgetSummary,
  ].reduce((resolvedAmount, candidate) => {
    if (resolvedAmount > 0) {
      return resolvedAmount;
    }

    const normalizedAmount = normalizeProjectAmount(candidate);
    return normalizedAmount > 0 ? normalizedAmount : 0;
  }, 0);

/**
 * Client price for the project (before GST). For quote-priced projects this is
 * 2x the hired freelancer's quote; legacy projects keep their stored amount.
 */
export const resolveProjectAmount = (project = {}, acceptedProposal = null) => {
  if (usesQuotePricing(project)) {
    const quote = normalizeProjectAmount(acceptedProposal?.amount);
    if (quote > 0) {
      return toClientPrice(quote, project);
    }
  }

  return resolveLegacyProjectAmount(project, acceptedProposal);
};

const toTaskIdArray = (value) => {
  if (Array.isArray(value)) {
    return value.map((item) => String(item || "").trim()).filter(Boolean);
  }

  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item || "").trim()).filter(Boolean);
      }
    } catch {
      return [];
    }
  }

  return [];
};

// ------------------------------------------------------------------ service plan snapshot
// A project made after 29 Dec 2026 carries the plan copied from its service when it was made
// (Project.paymentPlan, see service-plan-lookup.js paymentPlanSnapshotFor). Its installments come
// from that plan; a project without one keeps its paymentPlanVersion plan exactly as before.
// attachProjectPaymentPlan() puts the computed plan in project.paymentPlan (the API field the
// frontend reads), so the snapshot is also found under paymentPlan.servicePlan and paymentPlanSnapshot.

const parseJson = (value) => {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

/** The project's service plan snapshot ({ parts }, cleaned), or null for a legacy project. */
export const readProjectPlanSnapshot = (project = {}) => {
  const candidates = [project?.paymentPlanSnapshot, project?.paymentPlan, project?.paymentPlan?.servicePlan].map(parseJson);
  const raw = candidates.find((candidate) => Array.isArray(candidate?.parts));
  if (!raw) return null;
  const { value } = validatePaymentPlan(raw);
  // round 8 (B4): the export decision (gst) rides along, like the service slug.
  return value ? { ...value, ...(raw.serviceSlug ? { serviceSlug: raw.serviceSlug } : {}), ...(raw.gst && typeof raw.gst === "object" ? { gst: raw.gst } : {}) } : null;
};

/** What a project made before plans were copied is billed (INSTALLMENT_DEFINITIONS_V1), in plan words. */
export const LEGACY_V1_PAYMENT_PLAN = Object.freeze({
  parts: Object.freeze([
    Object.freeze({ percentage: 20, dueAfterCompletedPhases: 0, label: Object.freeze({ en: "to start", hinglish: "shuru karne ke liye", hi: "शुरू करने के लिए" }) }),
    Object.freeze({ percentage: 40, dueAfterCompletedPhases: 2, label: Object.freeze({ en: "after phase 2 (the first half of the work) is approved", hinglish: "phase 2 (pehla aadha kaam) approve hone par", hi: "phase 2 (पहला आधा काम) मंज़ूर होने पर" }) }),
    Object.freeze({ percentage: 40, dueAfterCompletedPhases: 4, label: Object.freeze({ en: "when phase 4 is done and everything is handed over", hinglish: "phase 4 poora hone aur sab handover hone par", hi: "phase 4 पूरा होने और सब कुछ सौंपे जाने पर" }) }),
  ]),
});

/**
 * The plan a project is really billed by, for the words the bot, the proposal and the receipt say:
 * its snapshot; else, for a project made before plans were copied, the V1 plan (20 / 40 after phase 2 /
 * 40 after phase 4). null for a v2 project (no advance: it can't be said as a plan) or no project.
 * Read paymentPlan and paymentPlanVersion for it.
 */
export const projectPlanForWords = (project = null) => {
  if (!project || typeof project !== "object") return null;
  const snapshot = readProjectPlanSnapshot(project);
  if (snapshot) return snapshot;
  return project.paymentPlanVersion === "v2" ? null : LEGACY_V1_PAYMENT_PLAN;
};

const ORDINALS = ["First", "Second", "Third", "Fourth", "Fifth"];
const englishLabel = (label) => (typeof label === "string" ? label : label?.en || "");

const snapshotDueLabel = (words, phase) => {
  if (phase <= 0) return "Required before the project can start.";
  const gate = `phase ${phase} is fully verified`;
  if (!words) return `Due after ${gate}.`;
  const sentence = `Due ${words.replace(/[.\s]+$/, "")}`;
  return new RegExp(`\\bphase\\s*${phase}\\b`, "i").test(words) ? `${sentence}.` : `${sentence}, once ${gate}.`;
};

/** Installment definitions (like INSTALLMENT_DEFINITIONS_V1) for a snapshot plan. */
export const buildSnapshotInstallmentDefinitions = (plan, { phaseCount = 0 } = {}) => {
  const parts = Array.isArray(plan?.parts) ? plan.parts : [];
  const usedKeys = new Set();
  return parts.map((part, index) => {
    const sequence = index + 1;
    const isFirst = index === 0;
    const isLast = index === parts.length - 1 && parts.length > 1;
    // A part can never wait for more phases than the project's SOP has.
    const due = phaseCount > 0 ? Math.min(part.dueAfterCompletedPhases, phaseCount) : part.dueAfterCompletedPhases;
    const words = englishLabel(part.label);
    let key = isFirst ? "initial_deposit" : isLast ? "final_payment" : `phase_${due}_payment`;
    if (usedKeys.has(key)) key = `${key}_${sequence}`;
    usedKeys.add(key);
    const label =
      parts.length === 1
        ? "Full project payment"
        : isFirst
          ? `Initial ${part.percentage}% payment`
          : isLast
            ? `Final ${part.percentage}% payment`
            : `${ORDINALS[index] || "Next"} ${part.percentage}% payment`;
    return {
      sequence,
      key,
      label,
      percentage: part.percentage,
      dueAfterCompletedPhases: due,
      dueLabel: snapshotDueLabel(words, due),
      whenDue: typeof part.label === "string" ? { en: part.label } : { ...part.label },
    };
  });
};

/** Amounts by percentage, each rounded, the remainder on the last part (as plan v1 does). */
export const buildPlanInstallmentAmounts = (totalAmount, percentages = []) => {
  const safeTotal = normalizeProjectAmount(totalAmount);
  const amounts = percentages.map((percentage) => Math.round((safeTotal * Number(percentage || 0)) / 100));
  if (amounts.length) {
    const others = amounts.slice(0, -1).reduce((sum, amount) => sum + amount, 0);
    amounts[amounts.length - 1] = Math.max(0, safeTotal - others);
  }
  return amounts;
};

const buildInstallmentAmounts = (totalAmount, version = "v1") => {
  const safeTotal = normalizeProjectAmount(totalAmount);
  if (version === "v2") {
    const firstAmount = Math.round(safeTotal * 0.25);
    const secondAmount = Math.round(safeTotal * 0.25);
    const finalAmount = Math.max(0, safeTotal - firstAmount - secondAmount);
    return [firstAmount, secondAmount, finalAmount];
  } else {
    const initialAmount = Math.round(safeTotal * 0.2);
    const secondAmount = Math.round(safeTotal * 0.4);
    const finalAmount = Math.max(0, safeTotal - initialAmount - secondAmount);
    return [initialAmount, secondAmount, finalAmount];
  }
};

export const getProjectPhaseCompletionSummary = (project) => {
  const sop = typeof project?.customSop === "object" && project?.customSop
    ? project.customSop
    : (typeof project?.customSop === "string" ? JSON.parse(project.customSop) : getSopFromTitle(project?.title || ""));
  const verifiedTaskIds = new Set(toTaskIdArray(project?.verifiedTasks));

  const phases = sop.phases.map((phase) => {
    const phaseId = String(phase.id);
    const phaseTasks = sop.tasks.filter((task) => String(task.phase) === phaseId);
    const verifiedCount = phaseTasks.filter((task) =>
      verifiedTaskIds.has(`${task.phase}-${task.id}`)
    ).length;
    const totalTasks = phaseTasks.length;
    const isComplete = totalTasks > 0 && verifiedCount === totalTasks;

    return {
      id: phaseId,
      name: String(phase.name || "Phase").replace(/\s*\(\s*Phase-\d+\s*\)/i, "").trim(),
      totalTasks,
      verifiedTasks: verifiedCount,
      isComplete,
    };
  });

  const completedPhaseIds = phases.filter((phase) => phase.isComplete).map((phase) => phase.id);

  return {
    phases,
    completedPhaseIds,
    completedPhaseCount: completedPhaseIds.length,
  };
};

export const getAcceptedProposal = (project) => {
  if (!Array.isArray(project?.proposals)) return null;
  return (
    project.proposals.find((proposal) => String(proposal?.status || "").toUpperCase() === "ACCEPTED") ||
    null
  );
};

export const resolveProjectPaymentPlan = (project, options = {}) => {
  const { requireAcceptedProposal = false } = options || {};
  const acceptedProposal = getAcceptedProposal(project);

  if (!acceptedProposal) {
    if (requireAcceptedProposal) {
      throw new AppError("No accepted proposal found for this project", 400);
    }
    return null;
  }

  const isSubadminBypassed =
    String(project?.paymentStatus || "").toUpperCase() === "BYPASSED_SUBADMIN" ||
    String(project?.paymentStatus || "").toUpperCase() === "BYPASSED" ||
    Boolean(project?.isSubAdminAssignment) ||
    Boolean(acceptedProposal?.coverLetter?.includes("Subadmin")) ||
    // round 4 (D): an internal project (made from admin) has no payment steps: nothing is ever due on it
    project?.isInternal === true;

  const totalAmount = resolveProjectAmount(project, acceptedProposal);
  const phaseSummary = getProjectPhaseCompletionSummary(project);
  const servicePlan = readProjectPlanSnapshot(project);
  // round 8 (B4): 0 for an export project (no GST for a client outside India), else 18% as before.
  const gstRate = readProjectGstRate(project);
  const gstExempt = gstRate === 0;
  const planFields = {
    planSource: servicePlan ? "service" : String(project?.paymentPlanVersion || "v1"),
    servicePlan,
    planSummary: servicePlan ? describePaymentPlan(servicePlan) : null,
    ...(gstExempt ? { gstExempt: true, gstReason: readProjectGstSnapshot(project)?.reason || "export" } : {}),
  };

  if (isSubadminBypassed) {
    return {
      totalAmount,
      baseTotalAmount: totalAmount,
      gstRate,
      gstTotalAmount: Math.round(totalAmount * gstRate),
      totalAmountWithGst: totalAmount + Math.round(totalAmount * gstRate),
      paidAmount: totalAmount,
      paidBaseAmount: totalAmount,
      paidGstAmount: Math.round(totalAmount * gstRate),
      paidTotalWithGst: totalAmount + Math.round(totalAmount * gstRate),
      remainingAmount: 0,
      remainingBaseAmount: 0,
      remainingGstAmount: 0,
      remainingTotalWithGst: 0,
      paidPercentage: 100,
      completedPhaseCount: phaseSummary.completedPhaseCount,
      completedPhaseIds: phaseSummary.completedPhaseIds,
      phases: phaseSummary.phases,
      installments: [],
      nextDueInstallment: null,
      nextUnpaidInstallment: null,
      isInitialPaymentPending: false,
      isFullyPaid: true,
      isSubadminBypassed: true,
      ...planFields,
      acceptedProposalId: acceptedProposal.id,
      acceptedProposalAmount: totalAmount,
      clientPrice: totalAmount,
      freelancerPayAmount: resolveFreelancerPayFromClientPrice(totalAmount, project),
    };
  }

  if (totalAmount <= 0) {
    if (requireAcceptedProposal) {
      throw new AppError("Invalid project amount for payment", 400);
    }
    return null;
  }

  const paidAmount = Math.min(normalizeProjectAmount(project?.spent || 0), totalAmount);
  const remainingAmount = Math.max(0, totalAmount - paidAmount);
  const paymentPlanVersion = project?.paymentPlanVersion || "v1";
  const INSTALLMENT_DEFINITIONS = servicePlan
    ? buildSnapshotInstallmentDefinitions(servicePlan, { phaseCount: phaseSummary.phases.length })
    : paymentPlanVersion === "v2" ? INSTALLMENT_DEFINITIONS_V2 : INSTALLMENT_DEFINITIONS_V1;

  const installmentAmounts = servicePlan
    ? buildPlanInstallmentAmounts(totalAmount, INSTALLMENT_DEFINITIONS.map((definition) => definition.percentage))
    : buildInstallmentAmounts(totalAmount, paymentPlanVersion);

  let cumulativeAmount = 0;
  let allPreviousPaid = true;

  const installments = INSTALLMENT_DEFINITIONS.map((definition, index) => {
    const amount = installmentAmounts[index] || 0;
    const gstAmount = Math.round(amount * gstRate);
    const totalWithGst = amount + gstAmount;
    cumulativeAmount += amount;

    const isPaid = paidAmount >= cumulativeAmount;
    const phaseGateReached =
      phaseSummary.completedPhaseCount >= definition.dueAfterCompletedPhases;
    const isDue = !isPaid && allPreviousPaid && phaseGateReached;

    const status = isPaid ? "PAID" : isDue ? "DUE" : "UPCOMING";

    allPreviousPaid = allPreviousPaid && isPaid;

    return {
      ...definition,
      amount,
      baseAmount: amount,
      gstRate,
      gstAmount,
      totalWithGst,
      totalPayable: totalWithGst,
      cumulativeAmount,
      cumulativeBaseAmount: cumulativeAmount,
      cumulativeTotalWithGst: cumulativeAmount + Math.round(cumulativeAmount * gstRate),
      remainingAfterPayment: Math.max(0, totalAmount - cumulativeAmount),
      phaseGateReached,
      status,
      isPaid,
      isDue,
    };
  });

  const nextDueInstallment = installments.find((installment) => installment.isDue) || null;
  const nextUnpaidInstallment =
    installments.find((installment) => !installment.isPaid) || null;

  const gstTotalAmount = Math.round(totalAmount * gstRate);
  const totalAmountWithGst = totalAmount + gstTotalAmount;
  const paidGstAmount = Math.round(paidAmount * gstRate);
  const paidTotalWithGst = paidAmount + paidGstAmount;
  const remainingGstAmount = Math.round(remainingAmount * gstRate);
  const remainingTotalWithGst = remainingAmount + remainingGstAmount;

  return {
    totalAmount,
    baseTotalAmount: totalAmount,
    gstRate,
    gstTotalAmount,
    totalAmountWithGst,
    paidAmount,
    paidBaseAmount: paidAmount,
    paidGstAmount,
    paidTotalWithGst,
    remainingAmount,
    remainingBaseAmount: remainingAmount,
    remainingGstAmount,
    remainingTotalWithGst,
    paidPercentage: Math.round((paidAmount / totalAmount) * 100),
    completedPhaseCount: phaseSummary.completedPhaseCount,
    completedPhaseIds: phaseSummary.completedPhaseIds,
    phases: phaseSummary.phases,
    installments,
    nextDueInstallment,
    nextUnpaidInstallment,
    isInitialPaymentPending: nextDueInstallment?.sequence === 1,
    isFullyPaid: paidAmount >= totalAmount,
    ...planFields,
    acceptedProposalId: acceptedProposal.id,
    acceptedProposalAmount: totalAmount,
    clientPrice: totalAmount,
    freelancerPayAmount: resolveFreelancerPayFromClientPrice(totalAmount, project),
  };
};

export const hasProjectChatUnlocked = (
  project = {},
  options = {},
) => {
  const { acceptedProposal = null } = options || {};
  const normalizedStatus = String(project?.status || "").trim().toUpperCase();

  if (
    normalizedStatus === "COMPLETED" ||
    normalizedStatus === "IN_PROGRESS" ||
    normalizedStatus === "PAUSED"
  ) {
    return true;
  }

  if (normalizeProjectAmount(project?.spent || 0) > 0) {
    return true;
  }

  const projectWithAcceptedProposal =
    acceptedProposal && !Array.isArray(project?.proposals)
      ? {
          ...project,
          proposals: [acceptedProposal],
        }
      : project;

  const paymentPlan = resolveProjectPaymentPlan(projectWithAcceptedProposal);

  if (!paymentPlan) {
    return false;
  }

  const installments = Array.isArray(paymentPlan.installments)
    ? paymentPlan.installments
    : [];
  const firstInstallment = installments[0] || null;
  const nextDueInstallment = paymentPlan.nextDueInstallment || null;
  const hasPaidInstallment = installments.some(
    (installment) => installment?.isPaid,
  );
  const hasFirstPhaseMovedForward = Number(nextDueInstallment?.sequence) > 1;
  const kickoffPaymentStillDue =
    Number(nextDueInstallment?.sequence) === 1 ||
    normalizedStatus === "AWAITING_PAYMENT" ||
    normalizedStatus === "PENDING_PAYMENT";

  if (kickoffPaymentStillDue) {
    return false;
  }

  return (
    paymentPlan.isFullyPaid ||
    Boolean(firstInstallment?.isPaid) ||
    hasPaidInstallment ||
    hasFirstPhaseMovedForward
  );
};

// project.paymentPlan becomes the computed plan (installments, what is due); the stored snapshot
// stays readable as project.paymentPlanSnapshot (null for a legacy project).
// The project's commission (commission.js) rides along on both objects as a NON-enumerable field:
// pricing code that later reads the API payload (presentProjectPricingForViewer, freelancer-view.js)
// still finds it, but it is never sent in a response (JSON skips it), so no client or expert sees it.
// The expert's pay (freelancerPayAmount) is left out of the payload for the same reason.
const carryCommission = (target, percent) => {
  if (target && typeof target === "object") {
    Object.defineProperty(target, "commissionPercent", { value: percent, enumerable: false, configurable: true, writable: true });
  }
  return target;
};

export const attachProjectPaymentPlan = (project) => {
  const commissionPercent = readProjectCommissionPercent(project);
  const plan = resolveProjectPaymentPlan(project);
  if (plan) delete plan.freelancerPayAmount;
  return {
    ...project,
    paymentPlanSnapshot: carryCommission(readProjectPlanSnapshot(project), commissionPercent),
    paymentPlan: carryCommission(plan, commissionPercent),
  };
};
