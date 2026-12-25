/**
 * Client project lifecycle on the frontend. Mirrors
 * backend/src/modules/projects/project-lifecycle.js.
 *
 *   DRAFT / OPEN       -> still a proposal (Proposals screen)
 *   AWAITING_PAYMENT   -> an expert accepted: it is a project now, waiting for the
 *                         client's first 20% payment (Projects screen, "Pay 20%")
 *   IN_PROGRESS / ...  -> paid project (Projects screen)
 */
const ACTIVE_PROJECT_STATUSES = new Set(["IN_PROGRESS", "COMPLETED", "PAUSED"]);
const UNPAID_PROJECT_STATUSES = new Set(["DRAFT", "OPEN", "AWAITING_PAYMENT", "PENDING_PAYMENT"]);
const HIRED_UNPAID_PROJECT_STATUSES = new Set(["AWAITING_PAYMENT", "PENDING_PAYMENT"]);

export const isClientPaidProject = (project = {}) => {
  if (!project || typeof project !== "object") return false;

  const status = String(project.status || project.rawStatus || "").toUpperCase();
  const spent = Number(project.spent);
  const paymentStatus = String(project.paymentStatus || "").toUpperCase();
  const isBypassed =
    Boolean(project.isSubAdminAssignment) ||
    Boolean(project.paymentPlan?.isSubadminBypassed) ||
    paymentStatus === "BYPASSED_SUBADMIN" ||
    paymentStatus === "BYPASSED";

  if (isBypassed) return true;
  if (Number.isFinite(spent) && spent > 0) return true;
  if (Number(project.paymentPlan?.paidAmount) > 0) return true;
  if (UNPAID_PROJECT_STATUSES.has(status)) return false;
  return ACTIVE_PROJECT_STATUSES.has(status);
};

/**
 * An expert accepted (hired) but the first payment is not made yet.
 * The backend only allows AWAITING_PAYMENT once a proposal is ACCEPTED; when the
 * proposals are loaded we still check for one.
 */
export const isClientHiredUnpaidProject = (project = {}) => {
  if (!project || typeof project !== "object") return false;
  if (isClientPaidProject(project)) return false;

  const status = String(project.status || project.rawStatus || "").toUpperCase();
  if (!HIRED_UNPAID_PROJECT_STATUSES.has(status)) return false;

  if (!Array.isArray(project.proposals) || project.proposals.length === 0) return true;
  return project.proposals.some(
    (proposal) => String(proposal?.status || "").toUpperCase() === "ACCEPTED",
  );
};

/** Projects shown on the client's Projects screen: paid, or hired and awaiting the first payment. */
export const isClientListedProject = (project = {}) =>
  isClientPaidProject(project) || isClientHiredUnpaidProject(project);
