/**
 * Client / freelancer pricing rules.
 *
 * A freelancer's quote (Proposal.amount) is what the freelancer is paid.
 * The client never sees that number: the client price is always
 * CLIENT_PRICE_MULTIPLIER x the quote, and the freelancer is paid half of the
 * client price (the platform keeps the other half, see payment.controller.js
 * and project-payout-plan.js, which both split client money 50/50).
 *
 * Projects created before this rule existed stored the client price directly
 * in Proposal.amount. They keep `paymentPlanVersion = "v1"` (DB default) and
 * are priced exactly as before. New projects are created with
 * QUOTE_PRICING_PLAN_VERSION so the multiplier only applies to them.
 */

export const CLIENT_PRICE_MULTIPLIER = 2;
export const FREELANCER_SHARE_OF_CLIENT_PRICE = 0.5;
export const QUOTE_PRICING_PLAN_VERSION = "v3";
export const AUTO_SEND_TOP_MATCH_LIMIT = 5;

const toSafeAmount = (value) => {
  if (value === undefined || value === null || value === "") return 0;
  const numeric = typeof value === "number" ? value : Number(String(value).replace(/,/g, ""));
  if (!Number.isFinite(numeric)) return 0;
  return Math.max(0, Math.round(numeric));
};

export const usesQuotePricing = (project = {}) =>
  String(project?.paymentPlanVersion || "").trim().toLowerCase() ===
  QUOTE_PRICING_PLAN_VERSION;

/** Freelancer quote -> price the client pays (before GST). */
export const toClientPrice = (freelancerQuote) =>
  toSafeAmount(freelancerQuote) * CLIENT_PRICE_MULTIPLIER;

/** Client price -> the quote offered to / paid to the freelancer. */
export const toFreelancerQuote = (clientPrice) =>
  Math.round(toSafeAmount(clientPrice) / CLIENT_PRICE_MULTIPLIER);

/** Price the client sees/pays for a given proposal on a given project. */
export const resolveClientPriceForProposal = (project = {}, proposal = {}) => {
  const amount = toSafeAmount(proposal?.amount);
  return usesQuotePricing(project) ? toClientPrice(amount) : amount;
};

/** What the freelancer is paid in total for a given proposal. */
export const resolveFreelancerPayForProposal = (project = {}, proposal = {}) => {
  const amount = toSafeAmount(proposal?.amount);
  return usesQuotePricing(project)
    ? amount
    : Math.round(amount * FREELANCER_SHARE_OF_CLIENT_PRICE);
};

/** Freelancer pay is always half of the client price. */
export const resolveFreelancerPayFromClientPrice = (clientPrice) =>
  Math.round(toSafeAmount(clientPrice) * FREELANCER_SHARE_OF_CLIENT_PRICE);

/**
 * Amount to store on a Proposal when the client price (budget) is the input,
 * e.g. when the platform sends a proposal to freelancers or the client edits
 * the budget of pending invites.
 */
export const resolveProposalAmountFromClientPrice = (project = {}, clientPrice) =>
  usesQuotePricing(project) ? toFreelancerQuote(clientPrice) : toSafeAmount(clientPrice);

/**
 * Rewrites a proposal so the project owner (client) only ever sees the client
 * price. The raw freelancer quote is removed from the payload.
 */
export const maskProposalForClient = (project = {}, proposal = null) => {
  if (!proposal || typeof proposal !== "object") return proposal;
  const clientPrice = resolveClientPriceForProposal(project, proposal);
  const masked = { ...proposal, amount: clientPrice, clientPrice };
  delete masked.freelancerPay;
  delete masked.freelancerQuote;
  return masked;
};

/** Adds the freelancer's own pay to a proposal shown to that freelancer. */
export const annotateProposalForFreelancer = (project = {}, proposal = null) => {
  if (!proposal || typeof proposal !== "object") return proposal;
  return {
    ...proposal,
    freelancerPay: resolveFreelancerPayForProposal(project, proposal),
  };
};

/** Admin view: client price and freelancer pay side by side. */
export const annotateProposalForAdmin = (project = {}, proposal = null) => {
  if (!proposal || typeof proposal !== "object") return proposal;
  return {
    ...proposal,
    clientPrice: resolveClientPriceForProposal(project, proposal),
    freelancerPay: resolveFreelancerPayForProposal(project, proposal),
  };
};

/**
 * Applies viewer-specific pricing to a project payload that includes
 * `proposals`. The owner sees client prices only; each freelancer sees their
 * own pay; admins see both.
 */
export const presentProjectPricingForViewer = (
  project = null,
  { viewerId = null, viewerRole = "" } = {},
) => {
  if (!project || typeof project !== "object") return project;

  const normalizedRole = String(viewerRole || "").toUpperCase();
  const isAdminViewer = ["ADMIN", "SUBADMIN"].includes(normalizedRole);
  const isOwnerViewer =
    Boolean(viewerId) && String(project.ownerId || project.owner?.id || "") === String(viewerId);
  const proposals = Array.isArray(project.proposals) ? project.proposals : null;

  const presentedProposals = proposals
    ? proposals.map((proposal) => {
      const isOwnProposal =
        Boolean(viewerId) && String(proposal?.freelancerId || "") === String(viewerId);
      if (isAdminViewer) return annotateProposalForAdmin(project, proposal);
      if (isOwnProposal) return annotateProposalForFreelancer(project, proposal);
      if (isOwnerViewer) return maskProposalForClient(project, proposal);
      return proposal;
    })
    : project.proposals;

  const next = { ...project };
  if (proposals) next.proposals = presentedProposals;

  const acceptedProposal = proposals
    ? proposals.find((proposal) => String(proposal?.status || "").toUpperCase() === "ACCEPTED")
    : null;

  if (acceptedProposal && usesQuotePricing(project) && (isOwnerViewer || isAdminViewer)) {
    const clientPrice = resolveClientPriceForProposal(project, acceptedProposal);
    if (clientPrice > 0) {
      next.clientPrice = clientPrice;
      next.budget = clientPrice;
    }
  }

  if (isAdminViewer && acceptedProposal) {
    const clientPrice = resolveClientPriceForProposal(project, acceptedProposal);
    next.clientPrice = clientPrice;
    next.freelancerPay = resolveFreelancerPayForProposal(project, acceptedProposal);
    next.platformShare = Math.max(0, clientPrice - next.freelancerPay);
  }

  return next;
};

/**
 * Picks the top ranked freelancers to auto-send a proposal to.
 * `rankedFreelancers` must already be sorted best-first.
 */
export const selectTopMatchedFreelancerIds = (
  rankedFreelancers = [],
  { excludeIds = [], ownerId = null, limit = AUTO_SEND_TOP_MATCH_LIMIT } = {},
) => {
  const excluded = new Set((excludeIds || []).map((id) => String(id)));
  if (ownerId) excluded.add(String(ownerId));
  const safeLimit = Math.max(0, Math.min(AUTO_SEND_TOP_MATCH_LIMIT, Number(limit) || 0));
  const selected = [];

  for (const freelancer of Array.isArray(rankedFreelancers) ? rankedFreelancers : []) {
    if (selected.length >= safeLimit) break;
    const id = String(freelancer?.id || freelancer?.freelancerId || "").trim();
    if (!id || excluded.has(id)) continue;
    excluded.add(id);
    selected.push(id);
  }

  return selected;
};

/**
 * True when the client has actually paid (or staff bypassed payment) so the
 * project counts as an active project rather than a proposal.
 */
export const isProjectPaidOrActivated = (project = {}) => {
  const status = String(project?.status || "").toUpperCase();
  if (toSafeAmount(project?.spent) > 0) return true;
  if (["COMPLETED"].includes(status)) return true;
  const paymentStatus = String(project?.paymentStatus || "").toUpperCase();
  if (["BYPASSED_SUBADMIN", "BYPASSED"].includes(paymentStatus)) return true;
  if (project?.isSubAdminAssignment) return true;
  const proposals = Array.isArray(project?.proposals) ? project.proposals : [];
  return proposals.some(
    (proposal) =>
      String(proposal?.status || "").toUpperCase() === "ACCEPTED" &&
      String(proposal?.coverLetter || "").includes("Subadmin"),
  );
};
