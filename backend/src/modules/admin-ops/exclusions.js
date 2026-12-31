// What new admin lists leave out (round 4 shared rule): deleted projects (Project.deletedAt), projects
// of test accounts (User.isTest), internal projects (Project.isInternal) where asked, and the AI PM's
// test projects (ai-pm/test-projects.js). Agent D adds deletedAt / isInternal / isTest in the same round:
// until the Prisma client knows them, the query without them is used (nothing is left out for them).
// Never throws.

import { listTestProjectIds } from "../ai-pm/test-projects.js";

const ids = (list) => [...new Set((Array.isArray(list) ? list : []).map((id) => String(id ?? "").trim()).filter(Boolean))];

/**
 * Set of the given project ids to leave out.
 * @param {object} db Prisma client
 * @param {string[]} projectIds
 * @param {{ internal?: boolean }} options internal: also leave out internal projects
 */
export const excludedProjectIds = async (db, projectIds = [], { internal = false } = {}) => {
  const wanted = ids(projectIds);
  const out = new Set();
  if (!wanted.length || typeof db?.project?.findMany !== "function") return out;
  let rows = null;
  try {
    rows = await db.project.findMany({
      where: { id: { in: wanted } },
      select: { id: true, deletedAt: true, isInternal: true, owner: { select: { isTest: true } } },
    });
  } catch {
    rows = null; // the round 4 columns are not in this Prisma client yet
  }
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row?.deletedAt) out.add(row.id);
    else if (row?.owner?.isTest === true) out.add(row.id);
    else if (internal && row?.isInternal === true) out.add(row.id);
  }
  try {
    const testIds = new Set(await listTestProjectIds({ prisma: db }));
    for (const id of wanted) if (testIds.has(id)) out.add(id);
  } catch {
    // no test list
  }
  return out;
};

/** Set of the given user ids that are test accounts (User.isTest). */
export const testUserIds = async (db, userIds = []) => {
  const wanted = ids(userIds);
  const out = new Set();
  if (!wanted.length || typeof db?.user?.findMany !== "function") return out;
  try {
    const rows = await db.user.findMany({ where: { id: { in: wanted }, isTest: true }, select: { id: true } });
    for (const row of rows || []) out.add(row.id);
  } catch {
    // isTest not in this Prisma client yet
  }
  return out;
};

/** True when the project is internal (agent D's helper when present, else Project.isInternal). Never throws. */
export const isInternalProjectSafe = async (db, project) => {
  if (!project) return false;
  if (project.isInternal === true) return true;
  try {
    const flags = await import("../projects/project-flags.js");
    if (typeof flags?.isInternalProject === "function") {
      return Boolean(await flags.isInternalProject(project.id ? project : { id: project }, db));
    }
  } catch {
    // agent D's helper is not there
  }
  return false;
};
