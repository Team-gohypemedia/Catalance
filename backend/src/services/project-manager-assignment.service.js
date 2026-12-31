import { prisma } from "../lib/prisma.js";

const PROJECT_MANAGER_ROLE = "PROJECT_MANAGER";
const ACTIVE_STATUS = "ACTIVE";
// A PM's running projects (the capacity count) leave these statuses out; also used by pm-handover.js.
export const ACTIVE_PROJECT_EXCLUDED_STATUSES = ["COMPLETED", "PAUSED", "DRAFT"];
export const MAX_ACTIVE_PROJECTS = 10;

const normalizeText = (value) => String(value || "").trim();

const normalizeServiceKey = (value) =>
  normalizeText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const asProfileDetailsObject = (value) =>
  value && typeof value === "object" && !Array.isArray(value) ? value : {};

const uniqueNormalizedKeys = (values = []) =>
  Array.from(
    new Set(
      values
        .map((value) => normalizeServiceKey(value))
        .filter(Boolean)
    )
  );

export const getManagerAllowedServiceKeys = (profileDetails = {}) => {
  const source = asProfileDetailsObject(profileDetails);
  const rawKeys = Array.isArray(source.allowedServiceKeys)
    ? source.allowedServiceKeys
    : Array.isArray(source.eligibleServiceKeys)
      ? source.eligibleServiceKeys
      : [];

  return uniqueNormalizedKeys(rawKeys);
};

export const resolveProjectAssignmentServiceKey = (project = {}) =>
  normalizeServiceKey(project?.serviceKey) || normalizeServiceKey(project?.serviceType);

export const isProjectManagerEligibleForProject = (manager = {}, project = {}) => {
  const projectServiceKey = resolveProjectAssignmentServiceKey(project);
  if (!projectServiceKey) return true;

  const profileDetails = asProfileDetailsObject(
    manager?.managerProfile?.profileDetails || manager?.profileDetails
  );
  const allowedServiceKeys = getManagerAllowedServiceKeys(profileDetails);

  if (allowedServiceKeys.length === 0) {
    return true;
  }

  return allowedServiceKeys.includes(projectServiceKey);
};

const sanitizeManagerForReturn = (manager) => {
  if (!manager) return null;
  const { managedProjects, managerProfile, ...safeManager } = manager;
  return safeManager;
};

const MANAGER_CANDIDATE_SELECT = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
  phoneNumber: true,
  avatar: true,
  status: true,
  role: true,
  createdAt: true,
  managerProfile: {
    select: {
      profileDetails: true,
    },
  },
  managedProjects: {
    where: {
      status: { notIn: ACTIVE_PROJECT_EXCLUDED_STATUSES },
    },
    select: { id: true },
    take: MAX_ACTIVE_PROJECTS + 1,
  },
};

const fetchActiveProjectManagerCandidates = async ({ dbClient = prisma, excludeManagerId = null } = {}) => {
  const managers = await dbClient.user.findMany({
    where: {
      role: PROJECT_MANAGER_ROLE,
      status: ACTIVE_STATUS,
      ...(excludeManagerId ? { id: { not: excludeManagerId } } : {}),
    },
    select: MANAGER_CANDIDATE_SELECT,
  });

  return (Array.isArray(managers) ? managers : []).map((manager) => ({
    ...manager,
    activeProjectCount: Array.isArray(manager.managedProjects)
      ? manager.managedProjects.length
      : 0,
  }));
};

const compareByLoadThenSeniority = (left, right) => {
  if (left.activeProjectCount !== right.activeProjectCount) {
    return left.activeProjectCount - right.activeProjectCount;
  }
  return new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime();
};

const filterAvailableEligibleManagers = (managers = [], project = {}) =>
  managers
    .filter((manager) => manager.activeProjectCount < MAX_ACTIVE_PROJECTS)
    .filter((manager) => isProjectManagerEligibleForProject(manager, project));

export const findLeastLoadedActiveProjectManager = async ({
  dbClient = prisma,
  project = {},
  excludeManagerId = null,
} = {}) => {
  const managers = await fetchActiveProjectManagerCandidates({ dbClient, excludeManagerId });
  const eligibleManagers = filterAvailableEligibleManagers(managers, project).sort(
    compareByLoadThenSeniority
  );

  return sanitizeManagerForReturn(eligibleManagers[0] || null);
};

// ---------------------------------------------------------------------------
// Budget bands
// A PM's band lives in ManagerProfile.profileDetails.budgetBand.
// Bands are upper-inclusive: <= 25,000 -> "0-25k", <= 50,000 -> "25k-50k",
// <= 1,00,000 -> "50k-1L", anything above -> "1L+".
// ---------------------------------------------------------------------------
export const BUDGET_BANDS = Object.freeze([
  { key: "0-25k", label: "₹0 – ₹25k", max: 25000 },
  { key: "25k-50k", label: "₹25k – ₹50k", max: 50000 },
  { key: "50k-1L", label: "₹50k – ₹1L", max: 100000 },
  { key: "1L+", label: "₹1L+", max: Number.POSITIVE_INFINITY },
]);

export const BUDGET_BAND_KEYS = Object.freeze(BUDGET_BANDS.map((band) => band.key));

const BUDGET_BAND_ALIASES = {
  "0-25k": "0-25k",
  "0-25000": "0-25k",
  "25k-50k": "25k-50k",
  "25000-50000": "25k-50k",
  "50k-1l": "50k-1L",
  "50k-100k": "50k-1L",
  "50000-100000": "50k-1L",
  "1l+": "1L+",
  "1l": "1L+",
  "100k+": "1L+",
  "100000+": "1L+",
};

export const normalizeBudgetBand = (value) => {
  const compact = normalizeText(value)
    .toLowerCase()
    .replace(/[₹,\s]/g, "")
    .replace(/[–—]/g, "-")
    .replace(/(\d|k)to(\d)/g, "$1-$2");
  if (!compact) return null;
  return BUDGET_BAND_ALIASES[compact] || null;
};

export const resolveBudgetBandForAmount = (amount) => {
  const numeric = Number(amount);
  if (!Number.isFinite(numeric) || numeric < 0) return BUDGET_BANDS[0].key;
  const band = BUDGET_BANDS.find((entry) => numeric <= entry.max);
  return (band || BUDGET_BANDS[BUDGET_BANDS.length - 1]).key;
};

export const getManagerBudgetBand = (manager = {}) => {
  const profileDetails = asProfileDetailsObject(
    manager?.managerProfile?.profileDetails || manager?.profileDetails
  );
  return normalizeBudgetBand(profileDetails.budgetBand);
};

/**
 * Pure selection logic (no DB access) so it can be unit tested.
 * Order: project's band -> each higher band in turn -> PMs with no band set
 * (last resort) -> null (caller alerts admin).
 * Within a tier: fewest active projects first, then oldest PM account.
 * Service-key eligibility and MAX_ACTIVE_PROJECTS capacity always apply.
 */
export const selectProjectManagerByBudgetBand = ({ managers = [], project = {} } = {}) => {
  const projectBand = resolveBudgetBandForAmount(project?.budget);
  const startIndex = Math.max(0, BUDGET_BAND_KEYS.indexOf(projectBand));
  const available = filterAvailableEligibleManagers(
    (Array.isArray(managers) ? managers : []).map((manager) => ({
      ...manager,
      activeProjectCount: Number.isFinite(manager?.activeProjectCount)
        ? manager.activeProjectCount
        : Array.isArray(manager?.managedProjects)
          ? manager.managedProjects.length
          : 0,
    })),
    project
  );

  for (let index = startIndex; index < BUDGET_BAND_KEYS.length; index += 1) {
    const bandKey = BUDGET_BAND_KEYS[index];
    const candidates = available
      .filter((manager) => getManagerBudgetBand(manager) === bandKey)
      .sort(compareByLoadThenSeniority);
    if (candidates.length > 0) {
      return {
        manager: candidates[0],
        projectBand,
        matchedBand: bandKey,
        strategy: index === startIndex ? "exact_band" : "higher_band",
      };
    }
  }

  const unbanded = available
    .filter((manager) => !getManagerBudgetBand(manager))
    .sort(compareByLoadThenSeniority);
  if (unbanded.length > 0) {
    return {
      manager: unbanded[0],
      projectBand,
      matchedBand: null,
      strategy: "unbanded_fallback",
    };
  }

  return { manager: null, projectBand, matchedBand: null, strategy: "none" };
};

export const findBudgetBandProjectManager = async ({
  dbClient = prisma,
  project = {},
  excludeManagerId = null,
} = {}) => {
  const managers = await fetchActiveProjectManagerCandidates({ dbClient, excludeManagerId });
  const selection = selectProjectManagerByBudgetBand({ managers, project });
  return {
    ...selection,
    manager: sanitizeManagerForReturn(selection.manager),
  };
};

const AUTO_REASSIGN_REASON = "The previous project manager's account was suspended.";
const AUTO_UNASSIGN_REASON = "The previous project manager's account was suspended and no other project manager was free.";

/**
 * Every change of project manager goes through modules/projects/pm-handover.js applyManagerChange: a
 * manager-history entry, the AI's alerts follow the new PM, and the client, the expert and the new PM are
 * told (in the background). A failure there never stops the reassignment.
 */
const recordAutomaticManagerChange = async (recordChange, { dbClient, projectId, fromManagerId, toManagerId }) => {
  try {
    const apply =
      typeof recordChange === "function"
        ? recordChange
        : (await import("../modules/projects/pm-handover.js")).applyManagerChange;
    await apply({
      db: dbClient,
      projectId,
      fromManagerId,
      toManagerId: toManagerId || null,
      actorId: null,
      reason: toManagerId ? AUTO_REASSIGN_REASON : AUTO_UNASSIGN_REASON,
      source: "auto_reassign",
      waitForNotices: false,
    });
  } catch (error) {
    console.error("[PM assignment] could not record the automatic change of project manager:", error?.message || error);
  }
};

export const reassignProjectsFromProjectManager = async ({
  dbClient = prisma,
  managerId,
  // Tests pass a fake; by default pm-handover.js applyManagerChange.
  recordChange = null,
} = {}) => {
  if (!managerId) {
    return { reassignedCount: 0, unassignedCount: 0 };
  }

  const projects = await dbClient.project.findMany({
    where: {
      managerId,
      status: { notIn: ACTIVE_PROJECT_EXCLUDED_STATUSES },
    },
    select: {
      id: true,
      serviceKey: true,
      serviceType: true,
      budget: true,
    },
    orderBy: { createdAt: "asc" },
  });

  let reassignedCount = 0;
  let unassignedCount = 0;

  for (const project of projects) {
    const { manager: fallbackManager } = await findBudgetBandProjectManager({
      dbClient,
      project,
      excludeManagerId: managerId,
    });

    await dbClient.project.update({
      where: { id: project.id },
      data: {
        managerId: fallbackManager?.id || null,
      },
    });

    await recordAutomaticManagerChange(recordChange, {
      dbClient,
      projectId: project.id,
      fromManagerId: managerId,
      toManagerId: fallbackManager?.id || null,
    });

    if (fallbackManager?.id) {
      reassignedCount += 1;
    } else {
      unassignedCount += 1;
    }
  }

  return { reassignedCount, unassignedCount };
};
