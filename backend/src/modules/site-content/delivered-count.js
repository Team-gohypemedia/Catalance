// The real number behind the homepage "projects delivered" badge (round 4, E1).
//
// Counts projects with status COMPLETED, leaving out: deleted projects (Project.deletedAt set), internal
// projects (Project.isInternal), projects of test accounts (owner User.isTest) and the AI PM test
// projects (../ai-pm/test-projects.js). The deleted / internal / test-account columns come with another
// round-4 migration: when this server's Prisma client or database does not have them yet, the count is
// made without those filters. Cached for 5 minutes; never throws (null when the count can't be made).
//
//   createDeliveredCounter({ prisma | getPrisma, listTestIds?, cacheMs?, now?, logger? }) → { count(), clear() }
//   countDeliveredProjects() → Promise<number | null>   (singleton with the real Prisma client)

const CACHE_MS = 5 * 60 * 1000;

const hasModelField = (prisma, model, field) => {
  // Prisma 6 keeps the generated data model here; when it can't be read, try the filter anyway.
  const fields = prisma?._runtimeDataModel?.models?.[model]?.fields;
  if (!Array.isArray(fields)) return true;
  return fields.some((entry) => entry?.name === field);
};

/** The where filters to try, the strictest first. */
export const deliveredWhereCandidates = ({ prisma, testIds = [] } = {}) => {
  const base = { status: "COMPLETED" };
  if (testIds.length) base.id = { notIn: testIds };
  const strict = { ...base };
  if (hasModelField(prisma, "Project", "deletedAt")) strict.deletedAt = null;
  if (hasModelField(prisma, "Project", "isInternal")) strict.isInternal = { not: true };
  if (hasModelField(prisma, "User", "isTest")) strict.owner = { isTest: { not: true } };
  const candidates = [strict];
  if (Object.keys(strict).length !== Object.keys(base).length) candidates.push(base);
  return candidates;
};

const defaultListTestIds = async (prisma) => {
  try {
    const { listTestProjectIds } = await import("../ai-pm/test-projects.js");
    return await listTestProjectIds({ prisma });
  } catch {
    return [];
  }
};

export const createDeliveredCounter = ({
  prisma = null,
  getPrisma = null,
  listTestIds = defaultListTestIds,
  cacheMs = CACHE_MS,
  now = () => Date.now(),
  logger = console,
} = {}) => {
  let cache = null; // { count, at }
  let pending = null;

  const compute = async () => {
    const db = getPrisma ? await getPrisma() : prisma;
    if (typeof db?.project?.count !== "function") return null;
    let testIds = [];
    try {
      testIds = (await listTestIds(db)) || [];
    } catch {
      testIds = [];
    }
    let lastError = null;
    for (const where of deliveredWhereCandidates({ prisma: db, testIds })) {
      try {
        const total = await db.project.count({ where });
        return Number.isInteger(total) && total >= 0 ? total : null;
      } catch (error) {
        lastError = error;
      }
    }
    logger?.warn?.(`[site-content] could not count delivered projects: ${lastError?.message || lastError}`);
    return null;
  };

  const count = async () => {
    if (cache && now() - cache.at < cacheMs) return cache.count;
    if (!pending) {
      pending = compute()
        .catch(() => null)
        .then((value) => {
          // A failed count keeps the last good number for one more period.
          const kept = value === null && cache ? cache.count : value;
          cache = { count: kept, at: now() };
          return kept;
        })
        .finally(() => {
          pending = null;
        });
    }
    return pending;
  };

  const clear = () => {
    cache = null;
  };

  return { count, clear };
};

let singleton = null;
export const countDeliveredProjects = async () => {
  if (!singleton) {
    singleton = createDeliveredCounter({ getPrisma: async () => (await import("../../lib/prisma.js")).prisma });
  }
  return singleton.count();
};
