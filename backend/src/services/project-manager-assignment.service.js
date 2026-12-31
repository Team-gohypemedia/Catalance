import { prisma } from "../lib/prisma.js";
import { canonicalServiceKey } from "../lib/service-aliases.js";
import {
  ACTIVE_PROJECT_EXCLUDED_STATUSES as EXCLUDED_STATUSES,
  DEFAULT_MAX_ACTIVE_PROJECTS,
  capacityTake,
  getMaxActiveProjects,
  isCountAtCapacity,
} from "../modules/projects/pm-capacity.js";
import { findMappedManagerId } from "../modules/projects/pm-per-service.js";

const PROJECT_MANAGER_ROLE = "PROJECT_MANAGER";
const ACTIVE_STATUS = "ACTIVE";
// A PM's running projects (the capacity count) leave these statuses out; also used by pm-handover.js.
export const ACTIVE_PROJECT_EXCLUDED_STATUSES = [...EXCLUDED_STATUSES];
// The old fixed limit. The live limit is the admin setting "Max active projects per manager"
// (modules/projects/pm-capacity.js getMaxActiveProjects: default 10, blank = no limit).
export const MAX_ACTIVE_PROJECTS = DEFAULT_MAX_ACTIVE_PROJECTS;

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

// Every name the project's service goes by, through the shared alias groups (lib/service-aliases.js):
// a WhatsApp / AI PM project that carries "seo" matches a PM who ticked "SEO / GMB" (slug "seo-gmb").
// project.serviceSlug (the Admin → Services slug, added by withProjectServiceSlug when the project's
// serviceKey is a Service id) is matched too.
const projectServiceKeys = (project = {}) =>
  Array.from(
    new Set(
      [project?.serviceKey, project?.serviceType, project?.serviceSlug]
        .map((value) => canonicalServiceKey(value))
        .filter(Boolean)
    )
  );

export const isProjectManagerEligibleForProject = (manager = {}, project = {}) => {
  const projectKeys = projectServiceKeys(project);
  if (projectKeys.length === 0) return true;

  const profileDetails = asProfileDetailsObject(
    manager?.managerProfile?.profileDetails || manager?.profileDetails
  );
  const allowedServiceKeys = getManagerAllowedServiceKeys(profileDetails);

  if (allowedServiceKeys.length === 0) {
    return true;
  }

  const allowed = new Set(allowedServiceKeys.map((key) => canonicalServiceKey(key)).filter(Boolean));
  return projectKeys.some((key) => allowed.has(key));
};

/** Adds serviceSlug when the project's serviceKey or serviceType is an Admin → Services id. Never throws. */
export const withProjectServiceSlug = async (dbClient, project = {}) => {
  if (!project || project.serviceSlug || typeof dbClient?.service?.findFirst !== "function") return project;
  const ids = [project.serviceKey, project.serviceType].map((value) => String(value || "").trim()).filter((value) => /^[a-z0-9]{20,40}$/i.test(value));
  if (!ids.length) return project;
  try {
    const service = await dbClient.service.findFirst({ where: { id: { in: ids } }, select: { slug: true } });
    return service?.slug ? { ...project, serviceSlug: service.slug } : project;
  } catch {
    return project;
  }
};

const sanitizeManagerForReturn = (manager) => {
  if (!manager) return null;
  const { managedProjects, managerProfile, ...safeManager } = manager;
  return safeManager;
};

const managerCandidateSelect = (limit) => ({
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
    ...(capacityTake(limit) ? { take: capacityTake(limit) } : {}),
  },
});

const fetchActiveProjectManagerCandidates = async ({ dbClient = prisma, excludeManagerId = null, limit = DEFAULT_MAX_ACTIVE_PROJECTS } = {}) => {
  const managers = await dbClient.user.findMany({
    where: {
      role: PROJECT_MANAGER_ROLE,
      status: ACTIVE_STATUS,
      ...(excludeManagerId ? { id: { not: excludeManagerId } } : {}),
    },
    select: managerCandidateSelect(limit),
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

// limit: the max active projects per manager (null = no limit).
const filterAvailableEligibleManagers = (managers = [], project = {}, limit = DEFAULT_MAX_ACTIVE_PROJECTS) =>
  managers
    .filter((manager) => !isCountAtCapacity(manager.activeProjectCount, limit))
    .filter((manager) => isProjectManagerEligibleForProject(manager, project));

export const findLeastLoadedActiveProjectManager = async ({
  dbClient = prisma,
  project: rawProject = {},
  excludeManagerId = null,
} = {}) => {
  const limit = await getMaxActiveProjects(dbClient);
  const project = await withProjectServiceSlug(dbClient, rawProject);
  const managers = await fetchActiveProjectManagerCandidates({ dbClient, excludeManagerId, limit });
  const eligibleManagers = filterAvailableEligibleManagers(managers, project, limit).sort(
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
 * Service-key eligibility and the max active projects (maxActiveProjects; null = no limit) always apply.
 */
export const selectProjectManagerByBudgetBand = ({ managers = [], project = {}, maxActiveProjects = DEFAULT_MAX_ACTIVE_PROJECTS } = {}) => {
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
    project,
    maxActiveProjects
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

/**
 * "Project manager per service" (modules/projects/pm-per-service.js): the PM an admin mapped to the
 * project's service wins when they are active, not excluded and under the max active projects. Their
 * profile's service ticks are not checked: the mapping is the admin's own choice for that service.
 * Pure: mappedManagerId comes from findMappedManagerId. → the manager row or null.
 */
export const pickMappedProjectManager = ({ managers = [], mappedManagerId = null, maxActiveProjects = DEFAULT_MAX_ACTIVE_PROJECTS } = {}) => {
  if (!mappedManagerId) return null;
  const manager = (Array.isArray(managers) ? managers : []).find((entry) => String(entry?.id) === String(mappedManagerId));
  if (!manager || String(manager.status || ACTIVE_STATUS).toUpperCase() !== ACTIVE_STATUS) return null;
  const count = Number.isFinite(manager.activeProjectCount)
    ? manager.activeProjectCount
    : Array.isArray(manager.managedProjects)
      ? manager.managedProjects.length
      : 0;
  return isCountAtCapacity(count, maxActiveProjects) ? null : manager;
};

export const findBudgetBandProjectManager = async ({
  dbClient = prisma,
  project: rawProject = {},
  excludeManagerId = null,
  usePerService = true,
} = {}) => {
  const limit = await getMaxActiveProjects(dbClient);
  const project = await withProjectServiceSlug(dbClient, rawProject);
  const managers = await fetchActiveProjectManagerCandidates({ dbClient, excludeManagerId, limit });
  if (usePerService) {
    const mapped = await findMappedManagerId(dbClient, project);
    const manager = pickMappedProjectManager({ managers, mappedManagerId: mapped?.managerId, maxActiveProjects: limit });
    if (manager) {
      return {
        manager: sanitizeManagerForReturn(manager),
        projectBand: resolveBudgetBandForAmount(project?.budget),
        matchedBand: getManagerBudgetBand(manager),
        strategy: "service_mapping",
        serviceId: mapped.serviceId,
      };
    }
  }
  const selection = selectProjectManagerByBudgetBand({ managers, project, maxActiveProjects: limit });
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
