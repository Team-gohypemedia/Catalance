// How many projects each expert is running, against their limit: the same rule that switches "open to work"
// off (freelancer-open-to-work.js): active = projects not COMPLETED / PAUSED / DRAFT where the expert's
// proposal is ACCEPTED; limit = the expert's customProjectLimit, else OPEN_TO_WORK_MIN_ACTIVE_PROJECT_COUNT.
// `over` is true when the expert runs more projects than the limit (at the limit they are full, not over).

import { NON_ACTIVE_PROJECT_STATUSES, OPEN_TO_WORK_MIN_ACTIVE_PROJECT_COUNT } from "./freelancer-open-to-work.js";

const idOf = (value) => String(value ?? "").trim();

/** { active, limit, over } from a count and a profile's customProjectLimit (null = the default). */
export const describeLoad = (active, customLimit = null) => {
  const count = Math.max(0, Math.floor(Number(active) || 0));
  const custom = Number(customLimit);
  const limit = customLimit !== null && customLimit !== undefined && Number.isFinite(custom) ? custom : OPEN_TO_WORK_MIN_ACTIVE_PROJECT_COUNT;
  return { active: count, limit, over: count > limit };
};

/**
 * Map(expertId → { active, limit, over }) for the given experts, in two queries. Every id asked for is in
 * the map (an expert with no running project: active 0).
 */
export const getExpertLoad = async (db, expertIds = []) => {
  const ids = [...new Set([...(expertIds || [])].map(idOf).filter(Boolean))];
  const result = new Map();
  if (!ids.length) return result;
  const [projects, profiles] = await Promise.all([
    db.project.findMany({
      where: {
        status: { notIn: NON_ACTIVE_PROJECT_STATUSES },
        deletedAt: null, // round 4 (D): deleted projects are no work
        proposals: { some: { status: "ACCEPTED", freelancerId: { in: ids } } },
      },
      select: {
        id: true,
        proposals: { where: { status: "ACCEPTED", freelancerId: { in: ids } }, select: { freelancerId: true } },
      },
    }),
    db.freelancerProfile.findMany({
      where: { userId: { in: ids } },
      select: { userId: true, customProjectLimit: true },
    }),
  ]);
  const counts = new Map();
  for (const project of projects || []) {
    const experts = new Set((project.proposals || []).map((proposal) => idOf(proposal.freelancerId)).filter(Boolean));
    for (const expertId of experts) counts.set(expertId, (counts.get(expertId) || 0) + 1);
  }
  const limits = new Map((profiles || []).map((profile) => [idOf(profile.userId), profile.customProjectLimit ?? null]));
  for (const id of ids) result.set(id, describeLoad(counts.get(id) || 0, limits.get(id) ?? null));
  return result;
};
