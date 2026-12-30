/**
 * Frontend helpers for client price vs freelancer pay.
 *
 * The backend already rewrites amounts per viewer (clients only ever receive
 * client prices; see backend/src/modules/projects/project-pricing.js). These
 * helpers read the fields it adds and fall back sensibly for older payloads.
 */

export const GST_RATE = 0.18;
export const FREELANCER_SHARE_OF_CLIENT_PRICE = 0.5;
/** Catalance's commission when a payload carries none (backend modules/projects/commission.js). */
export const DEFAULT_COMMISSION_PERCENT = 50;

const toAmount = (value) => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(0, Math.round(numeric)) : 0;
};

/**
 * The commission a project payload carries (admins get `commissionPercent`; clients and experts never
 * do), else 50.
 */
export const resolveCommissionPercent = (project = {}) => {
  const value = Number(project?.commissionPercent);
  return Number.isInteger(value) && value >= 1 && value <= 90 ? value : DEFAULT_COMMISSION_PERCENT;
};

/** The expert's part of the client price for a payload (0.5 at the default 50%). */
export const resolveExpertShareRatio = (project = {}) => (100 - resolveCommissionPercent(project)) / 100;

/**
 * True when the backend already sent the expert's own pay (freelancer-view.js): `budget` is their pay
 * and plan amounts are their share, so nothing may be halved again.
 */
export const isFreelancerViewPayload = (project = {}) => Boolean(project?.freelancerView);

/**
 * The expert's own pay for a project they see: the backend's `freelancerPay` (their proposal or the
 * project), else, for an older payload that still carried the client's budget, half of it.
 */
export const resolveFreelancerVisiblePay = ({ project = null, proposal = null, legacyBudget = null } = {}) => {
  for (const candidate of [proposal?.freelancerPay, project?.freelancerPay]) {
    if (candidate !== undefined && candidate !== null && Number.isFinite(Number(candidate))) {
      return toAmount(candidate);
    }
  }
  if (isFreelancerViewPayload(project)) return toAmount(project?.budget);
  const legacy = legacyBudget ?? project?.budget;
  return Math.round(toAmount(legacy) * FREELANCER_SHARE_OF_CLIENT_PRICE);
};

/** An installment amount as the expert's share: as is when the plan is already their share, else half. */
export const resolveInstallmentShareForFreelancer = (paymentPlan = null, amount = 0) =>
  paymentPlan?.amountsAreFreelancerShare
    ? toAmount(amount)
    : Math.round(toAmount(amount) * FREELANCER_SHARE_OF_CLIENT_PRICE);

const findAcceptedProposal = (project = {}) =>
  Array.isArray(project?.proposals)
    ? project.proposals.find(
      (proposal) => String(proposal?.status || "").toUpperCase() === "ACCEPTED",
    ) || null
    : null;

/** Client price (before GST) for an admin project payload. */
export const resolveAdminClientPrice = (project = {}) => {
  if (toAmount(project?.clientPrice) > 0) return toAmount(project.clientPrice);
  const accepted = findAcceptedProposal(project);
  if (toAmount(accepted?.clientPrice) > 0) return toAmount(accepted.clientPrice);
  if (toAmount(project?.paymentPlan?.totalAmount) > 0) return toAmount(project.paymentPlan.totalAmount);
  return toAmount(project?.budget);
};

/** Freelancer pay for an admin project payload: the project's share of the client price (half at 50%). */
export const resolveAdminFreelancerPay = (project = {}) => {
  if (Number.isFinite(Number(project?.freelancerPay)) && project?.freelancerPay !== null) {
    return toAmount(project.freelancerPay);
  }
  return Math.round(resolveAdminClientPrice(project) * resolveExpertShareRatio(project));
};

/**
 * Freelancer's own pay for a proposal they received. Uses the backend's
 * `freelancerPay` when present, otherwise the legacy share of the amount.
 */
export const resolveFreelancerPayForProposal = (proposal = {}, legacyShareRatio = 0.5) => {
  if (proposal?.freelancerPay !== undefined && proposal?.freelancerPay !== null) {
    const pay = Number(proposal.freelancerPay);
    if (Number.isFinite(pay)) return Math.max(0, Math.round(pay));
  }
  return Math.round(toAmount(proposal?.amount) * legacyShareRatio);
};

export const resolveGstAmount = (baseAmount) => Math.round(toAmount(baseAmount) * GST_RATE);

/** Price shown to the client on a quote card (client price, never the quote). */
export const resolveQuoteClientPrice = (quote = {}) =>
  toAmount(quote?.clientPrice ?? quote?.amount ?? quote?.budget);

/** First installment of a client price (20% kickoff, matches backend plan v1/v3). */
export const KICKOFF_INSTALLMENT_RATIO = 0.2;

const findPlanParts = (source) => {
  const candidates = [source?.paymentPlanSnapshot, source?.servicePlan, source?.paymentPlan, source?.paymentPlan?.servicePlan];
  return candidates.find((candidate) => Array.isArray(candidate?.parts) && candidate.parts.length)?.parts || null;
};

/**
 * Percentage of the first payment for a project, its API payment plan, or a proposal's project:
 * the computed installments, else the service plan copied onto the project (Project.paymentPlan,
 * backend modules/projects/service-plan-lookup.js), else 20 (plan v1/v3).
 */
export const resolveKickoffPercentage = (source = null) => {
  if (Number.isFinite(Number(source)) && Number(source) > 0) return Number(source);
  const plan = source?.paymentPlan && Array.isArray(source.paymentPlan.installments) ? source.paymentPlan : source;
  const first = Array.isArray(plan?.installments) ? plan.installments.find((entry) => Number(entry?.sequence) === 1) || plan.installments[0] : null;
  if (Number(first?.percentage) > 0) return Number(first.percentage);
  const parts = findPlanParts(source) || findPlanParts(source?.project);
  if (Number(parts?.[0]?.percentage) > 0) return Number(parts[0].percentage);
  return Math.round(KICKOFF_INSTALLMENT_RATIO * 100);
};

/** First payment of a client price; `planSource` as resolveKickoffPercentage (default 20%). */
export const resolveKickoffAmount = (clientPrice, planSource = null) =>
  planSource === null || planSource === undefined
    ? Math.round(toAmount(clientPrice) * KICKOFF_INSTALLMENT_RATIO)
    : Math.round((toAmount(clientPrice) * resolveKickoffPercentage(planSource)) / 100);

const englishWords = (value) => (typeof value === "string" ? value : value?.en || "");

/**
 * The schedule in one line from the API installments: "20% Advance, 40% after Phase 2, 40% after
 * Phase 4" for a project on the old plan; a project on its service's plan uses the plan's words
 * ("20% to start, 40% after the design is approved, 40% before going live").
 */
export const describeInstallmentSchedule = (installments = []) =>
  (Array.isArray(installments) ? installments : [])
    .map((installment) => {
      const percentage = `${Number(installment?.percentage) || 0}%`;
      const words = englishWords(installment?.whenDue);
      if (words) return `${percentage} ${words}`;
      const phase = Number(installment?.dueAfterCompletedPhases) || 0;
      return phase > 0 ? `${percentage} after Phase ${phase}` : `${percentage} Advance`;
    })
    .join(", ");

/**
 * True when every payment is made AND the work is done. On the old plans the last payment was
 * due after the last phase, so "fully paid" meant done; on a service plan the last part can be
 * due earlier (e.g. after phase 3, before going live), so the phases must be complete too.
 */
export const isPaymentPlanSettledAndDone = (paymentPlan = null) => {
  if (!paymentPlan || paymentPlan.isFullyPaid !== true) return false;
  if (paymentPlan.planSource !== "service") return true;
  const phases = Array.isArray(paymentPlan.phases) ? paymentPlan.phases : [];
  return phases.length > 0 && phases.every((phase) => Boolean(phase?.isComplete));
};

export const QUOTE_PRICING_PLAN_VERSION = "v3";
export const CLIENT_PRICE_MULTIPLIER = 2;

/**
 * Total the client pays for a proposal's project, comparable with
 * `project.spent`. On quote-priced projects the stored amount is the
 * freelancer quote, so the client total is 2x that amount.
 */
export const resolveProposalProjectTotal = (proposal = {}) => {
  // An expert's payload (freelancer-view.js) carries no client total: there is nothing to compare.
  if (isFreelancerViewPayload(proposal?.project)) return 0;
  const amount = toAmount(proposal?.amount);
  const version = String(proposal?.project?.paymentPlanVersion || "").toLowerCase();
  if (version !== QUOTE_PRICING_PLAN_VERSION) return amount;
  const commission = resolveCommissionPercent(proposal?.project);
  return commission === DEFAULT_COMMISSION_PERCENT
    ? amount * CLIENT_PRICE_MULTIPLIER
    : Math.round((amount * 100) / (100 - commission));
};
