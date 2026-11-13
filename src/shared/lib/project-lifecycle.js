/**
 * A client's "Projects" list shows only paid projects. Anything not paid yet
 * (draft, collecting quotes, hired but awaiting the first payment) stays on the
 * proposals / quotes screen. Mirrors backend/src/modules/projects/project-lifecycle.js.
 */
const ACTIVE_PROJECT_STATUSES = new Set(["IN_PROGRESS", "COMPLETED", "PAUSED"]);
const UNPAID_PROJECT_STATUSES = new Set(["DRAFT", "OPEN", "AWAITING_PAYMENT", "PENDING_PAYMENT"]);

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
