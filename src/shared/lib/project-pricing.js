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
export const resolveKickoffAmount = (clientPrice) =>
  Math.round(toAmount(clientPrice) * KICKOFF_INSTALLMENT_RATIO);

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
