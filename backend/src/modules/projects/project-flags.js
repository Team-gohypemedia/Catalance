// Project flags (round 4, D; shared contract for other agents).
//
//   deleted   Project.deletedAt is set: deleted or cancelled from admin (or a client's draft delete). Soft
//             only: the row and everything on it stay. Hidden from every list and number; an admin can open
//             it by id and restore it within PROJECT_RESTORE_DAYS days. After that it stays hidden forever
//             (never purged, never hard-deleted).
//   internal  Project.isInternal: made from admin for the team. No payment steps (the AI project manager
//             asks for no money), no 7-day proposal expiry, left out of revenue and dashboard numbers.
//   test      the owner's User.isTest: a test account's projects, payments and leads are left out of
//             every number.
//
// Lists for people (clients, experts, managers, marketplace, AI PM) add NOT_DELETED to their `where`.
// Dashboard numbers and revenue use countableProjectWhere().

export const PROJECT_RESTORE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export const PROJECT_DELETE_KIND = Object.freeze({ DELETED: "DELETED", CANCELLED: "CANCELLED" });

/** Prisma `where` part: the project is not deleted. */
export const NOT_DELETED = Object.freeze({ deletedAt: null });

/** `where` with the not-deleted rule ANDed in (keeps the caller's own keys). */
export const withNotDeleted = (where = null) => {
  const base = where && typeof where === "object" ? where : {};
  if (!Object.prototype.hasOwnProperty.call(base, "deletedAt")) return { ...base, deletedAt: null };
  return { AND: [base, { deletedAt: null }] };
};

export const isInternalProject = (project) => Boolean(project && project.isInternal === true);

export const isDeletedProject = (project) => Boolean(project && project.deletedAt);

const toTime = (value) => {
  if (!value) return NaN;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(time) ? time : NaN;
};

/** The last moment a deleted project can be restored (Date), or null when it is not deleted. */
export const restoreDeadlineOf = (project) => {
  const at = toTime(project?.deletedAt);
  return Number.isFinite(at) ? new Date(at + PROJECT_RESTORE_DAYS * DAY_MS) : null;
};

export const canRestoreProject = (project, now = new Date()) => {
  const deadline = restoreDeadlineOf(project);
  return Boolean(deadline) && toTime(now) <= deadline.getTime();
};

/** What the admin screens show about a deleted project. */
export const describeRemoval = (project, now = new Date()) => {
  if (!isDeletedProject(project)) return null;
  const deadline = restoreDeadlineOf(project);
  return {
    kind: project.deleteKind || PROJECT_DELETE_KIND.DELETED,
    deletedAt: new Date(toTime(project.deletedAt)).toISOString(),
    deletedById: project.deletedById || null,
    reason: project.deleteReason || null,
    statusBefore: project.statusBeforeDelete || null,
    restoreUntil: deadline ? deadline.toISOString() : null,
    canRestore: canRestoreProject(project, now),
  };
};

/**
 * Prisma `where` for projects that count in dashboard numbers and revenue: not deleted, not internal, not
 * owned by a test account, and not an AI PM test project (ids from ai-pm/test-projects.js, optional).
 */
export const countableProjectWhere = ({ testProjectIds = [] } = {}) => {
  const ids = [...new Set((Array.isArray(testProjectIds) ? testProjectIds : []).map((id) => String(id || "")).filter(Boolean))];
  return {
    deletedAt: null,
    isInternal: false,
    owner: { is: { isTest: false } },
    ...(ids.length ? { id: { notIn: ids } } : {}),
  };
};

/** True when a loaded project (with owner.isTest when known) counts in numbers. */
export const isCountableProject = (project, { testProjectIds = [] } = {}) =>
  Boolean(project) &&
  !isDeletedProject(project) &&
  !isInternalProject(project) &&
  project?.owner?.isTest !== true &&
  !(Array.isArray(testProjectIds) && testProjectIds.includes(String(project.id)));
