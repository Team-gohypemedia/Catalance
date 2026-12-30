/**
 * Frontend helpers for client price vs freelancer pay.
 *
 * The backend already rewrites amounts per viewer (clients only ever receive
 * client prices; see backend/src/modules/projects/project-pricing.js). These
 * helpers read the fields it adds and fall back sensibly for older payloads.
 */

export const GST_RATE = 0.18;
export const FREELANCER_SHARE_OF_CLIENT_PRICE = 0.5;

const toAmount = (value) => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(0, Math.round(numeric)) : 0;
};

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

/** Freelancer pay for an admin project payload: half the client price. */
export const resolveAdminFreelancerPay = (project = {}) => {
  if (Number.isFinite(Number(project?.freelancerPay)) && project?.freelancerPay !== null) {
    return toAmount(project.freelancerPay);
  }
  return Math.round(resolveAdminClientPrice(project) * FREELANCER_SHARE_OF_CLIENT_PRICE);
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
  const amount = toAmount(proposal?.amount);
  const version = String(proposal?.project?.paymentPlanVersion || "").toLowerCase();
  return version === QUOTE_PRICING_PLAN_VERSION ? amount * CLIENT_PRICE_MULTIPLIER : amount;
};
