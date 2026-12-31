// Expert approval gate (round 4): ONE rule for "an approved expert", used by every path that matches,
// invites, hires or pays an expert.
//
// Approved = the account is ACTIVE and onboarding is complete. It is the same rule as Admin → Freelancer
// onboarding "Approved" (adminFreelancerOnboarding.controller.js: the approve action sets exactly these)
// and the PM portal (pm.module.controller.js APPROVED_EXPERT_WHERE). A PENDING_APPROVAL expert is not
// approved yet; a SUSPENDED one (rejected or suspended) is not either.
//
// Decision (31 Dec): a pending expert gets NO NEW work: no new matches, invites, hires or payout requests.
// Projects already running and money already earned stay as they are (callers only gate NEW actions).
// Approved experts keep payout eligibility (KYC is shown and recorded, it does not take payouts away).

export const APPROVED_EXPERT_STATUS = "ACTIVE";

/** Prisma `where` on User for the account part of the rule (combine with a role filter as needed). */
export const APPROVED_EXPERT_WHERE = Object.freeze({ status: APPROVED_EXPERT_STATUS, onboardingComplete: true });

/** Prisma `where` on User: an expert (FREELANCER role or roles) that is approved. */
export const APPROVED_FREELANCER_WHERE = Object.freeze({
  OR: [{ role: "FREELANCER" }, { roles: { has: "FREELANCER" } }],
  status: APPROVED_EXPERT_STATUS,
  onboardingComplete: true,
});

/** ANDs the approval rule into an existing Prisma `where` (keeps the caller's own OR clauses intact). */
export const withApprovedExpert = (where = null) => {
  const base = where && typeof where === "object" && Object.keys(where).length ? where : null;
  return base ? { AND: [base, { ...APPROVED_EXPERT_WHERE }] } : { ...APPROVED_EXPERT_WHERE };
};

/** The User fields the rule needs (spread into a Prisma `select`). */
export const APPROVAL_SELECT = Object.freeze({ status: true, onboardingComplete: true });

const upper = (value) => String(value ?? "").trim().toUpperCase();

/** True for an approved expert account (ACTIVE + onboarding complete). Never throws. */
export const isApprovedExpert = (user) =>
  Boolean(user && typeof user === "object" && upper(user.status) === APPROVED_EXPERT_STATUS && user.onboardingComplete === true);

/**
 * Where the expert account stands, for screens and messages:
 *   "APPROVED" | "PENDING" (pending approval, or onboarding not finished) | "SUSPENDED" | "UNKNOWN".
 */
export const expertApprovalState = (user) => {
  if (!user || typeof user !== "object") return "UNKNOWN";
  if (isApprovedExpert(user)) return "APPROVED";
  if (upper(user.status) === "SUSPENDED") return "SUSPENDED";
  return "PENDING";
};

/** The plain sentence a pending expert (or the person trying to hire one) is told. */
export const PENDING_EXPERT_MESSAGE =
  "This expert's profile is still being reviewed by the Catalance team. New projects open once the profile is approved.";
export const PENDING_SELF_MESSAGE =
  "Your profile is still being reviewed by the Catalance team. You can take new projects and request payouts once it is approved.";

/** Throws a 403 (statusCode + code "EXPERT_NOT_APPROVED") unless the expert is approved. */
export const assertApprovedExpert = (user, { self = false } = {}) => {
  if (isApprovedExpert(user)) return true;
  const error = new Error(self ? PENDING_SELF_MESSAGE : PENDING_EXPERT_MESSAGE);
  error.statusCode = 403;
  error.code = "EXPERT_NOT_APPROVED";
  error.approvalState = expertApprovalState(user);
  throw error;
};

/** Keeps only approved experts from a list of user-like rows (rows without status data are dropped). */
export const filterApprovedExperts = (rows) => (Array.isArray(rows) ? rows.filter((row) => isApprovedExpert(row)) : []);
