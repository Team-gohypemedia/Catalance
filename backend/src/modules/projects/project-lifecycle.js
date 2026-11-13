/**
 * Project lifecycle rules for client-facing flows.
 *
 *   DRAFT / OPEN       -> proposal; quotes are collected (never an active project)
 *   AWAITING_PAYMENT   -> client hired an expert, first installment not paid yet
 *   IN_PROGRESS        -> set only by verifyUpfrontPayment / payUpfront
 *   PAUSED / COMPLETED -> later states of a paid project
 */

export const CLIENT_CREATABLE_PROJECT_STATUSES = new Set(["DRAFT", "OPEN"]);
export const UNPAID_PROPOSAL_PROJECT_STATUSES = new Set(["DRAFT", "OPEN", "AWAITING_PAYMENT"]);

const normalizeText = (value) => String(value ?? "").trim();

const toSafeAmount = (value) => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(0, numeric) : 0;
};

/**
 * Prisma `where` used to find an unpaid draft that is the same proposal as a
 * new create request (same owner, same title and same proposal text).
 * Returns null when there is not enough information to match safely.
 */
export const buildDraftProjectDedupWhere = ({ ownerId, title, description } = {}) => {
  const normalizedTitle = normalizeText(title);
  const normalizedDescription = normalizeText(description);

  if (!ownerId || !normalizedTitle || !normalizedDescription) {
    return null;
  }

  // Exact match on what createProject stores (it saves title/description as sent).
  return {
    ownerId,
    title,
    description,
    status: { in: ["DRAFT", "OPEN"] },
    spent: 0,
    proposals: { none: { status: "ACCEPTED" } },
  };
};

const isBypassedProject = (project = {}) => {
  const paymentStatus = String(project?.paymentStatus || "").toUpperCase();
  return (
    ["BYPASSED_SUBADMIN", "BYPASSED"].includes(paymentStatus) ||
    Boolean(project?.isSubAdminAssignment) ||
    (Array.isArray(project?.proposals) &&
      project.proposals.some(
        (proposal) =>
          String(proposal?.status || "").toUpperCase() === "ACCEPTED" &&
          String(proposal?.coverLetter || "").includes("Subadmin"),
      ))
  );
};

/**
 * Validates a status change requested through PATCH /projects/:id by a
 * non-admin. Returns an error message, or null when the change is allowed.
 */
export const resolveClientProjectStatusUpdateError = ({
  existing = {},
  nextStatus = "",
  isAdmin = false,
} = {}) => {
  if (isAdmin) return null;

  const target = String(nextStatus || "").trim().toUpperCase();
  const current = String(existing?.status || "").trim().toUpperCase();
  if (!target || target === current) return null;

  const isPaid = toSafeAmount(existing?.spent) > 0 || isBypassedProject(existing);
  const hasAcceptedProposal =
    Array.isArray(existing?.proposals) &&
    existing.proposals.some(
      (proposal) => String(proposal?.status || "").toUpperCase() === "ACCEPTED",
    );

  if (target === "IN_PROGRESS" && !isPaid) {
    return "This project starts once the first payment is completed.";
  }

  if (target === "AWAITING_PAYMENT") {
    if (isPaid) return "This project has already been paid for.";
    if (!hasAcceptedProposal) return "Hire an expert before paying for this project.";
  }

  if (["DRAFT", "OPEN"].includes(target) && (isPaid || hasAcceptedProposal)) {
    return "This project can no longer be moved back to a proposal.";
  }

  return null;
};
