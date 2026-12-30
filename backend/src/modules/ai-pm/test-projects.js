// Test projects (WS-A, shared contract: isTestProject / listTestProjectIds).
//
// A test project keeps the AI off: it is never started by auto-start, "Start the AI on all" or a bulk
// resume, an ACTIVE AI on it is paused by the 15-minute sweep, and the messenger never sends anything
// to its client or expert (logged as skipped "test_project"). Alerts to the Catalance team still work.
//
// Where the flag lives (no migration): the list of test project ids is one row of the existing
// key-value table whatsapp_bot_settings (key "ai_pm_test_projects", value { projectIds: [...] }), so a
// project can be a test before the AI ever ran on it. AiPmProject.settings.isTest mirrors it for AI
// projects (both are written together; the list is the source of truth, the mirror is also honoured).
// The list is cached for 30 seconds per Prisma client and cleared on every change made here.

export const TEST_PROJECTS_KEY = "ai_pm_test_projects";
const CACHE_MS = 30000;
const MAX_IDS = 2000;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const caches = new WeakMap();

const cleanIds = (list) => [...new Set((Array.isArray(list) ? list : []).map((id) => String(id ?? "").trim()).filter((id) => ID_RE.test(id)))].slice(0, MAX_IDS);

const hasStore = (prisma) => typeof prisma?.whatsAppBotSetting?.findUnique === "function";

/** The stored list (never throws: a missing table means "no test projects in the list"). */
const readStored = async (prisma, { fresh = false } = {}) => {
  if (!prisma || typeof prisma !== "object") return [];
  const cached = caches.get(prisma);
  if (!fresh && cached && Date.now() - cached.at < CACHE_MS) return cached.ids;
  let ids = [];
  if (hasStore(prisma)) {
    try {
      const row = await prisma.whatsAppBotSetting.findUnique({ where: { key: TEST_PROJECTS_KEY } });
      ids = cleanIds(row?.value?.projectIds);
    } catch {
      ids = cached?.ids || [];
    }
  }
  caches.set(prisma, { at: Date.now(), ids });
  return ids;
};

export const clearTestProjectCache = (prisma = null) => {
  if (prisma && typeof prisma === "object") caches.delete(prisma);
};

const isTestSettings = (settings) => Boolean(settings && typeof settings === "object" && !Array.isArray(settings) && settings.isTest === true);

/** True when the project (Project.id) is marked as a test project. Never throws. */
export async function isTestProject({ prisma, projectId } = {}) {
  const id = String(projectId ?? "").trim();
  if (!id) return false;
  if ((await readStored(prisma)).includes(id)) return true;
  if (typeof prisma?.aiPmProject?.findUnique !== "function") return false;
  try {
    const row = await prisma.aiPmProject.findUnique({ where: { projectId: id }, select: { settings: true } });
    return isTestSettings(row?.settings);
  } catch {
    return false;
  }
}

/** Every test project's Project.id (the stored list plus AI projects marked in their settings). */
export async function listTestProjectIds({ prisma } = {}) {
  const ids = new Set(await readStored(prisma));
  if (typeof prisma?.aiPmProject?.findMany === "function") {
    try {
      const rows = await prisma.aiPmProject.findMany({ select: { projectId: true, settings: true } });
      for (const row of rows || []) if (row?.projectId && isTestSettings(row.settings)) ids.add(row.projectId);
    } catch {
      // the stored list alone
    }
  }
  return [...ids];
}

/**
 * Marks (isTest true) or unmarks projects. Writes the stored list and the AiPmProject.settings mirror.
 * → { changed: [projectId], ids: [all test ids now] }. Throws only when the list cannot be saved.
 */
export async function setTestProjects({ prisma, projectIds = [], isTest = true, userId = null, now = () => new Date() } = {}) {
  const wanted = cleanIds(projectIds);
  const current = await readStored(prisma, { fresh: true });
  const next = isTest ? cleanIds([...current, ...wanted]) : current.filter((id) => !wanted.includes(id));
  const changed = isTest ? wanted.filter((id) => !current.includes(id)) : wanted.filter((id) => current.includes(id));
  if (hasStore(prisma) && (changed.length || next.length !== current.length)) {
    const value = { projectIds: next, updatedAt: new Date(now()).toISOString(), updatedById: userId || null };
    await prisma.whatsAppBotSetting.upsert({
      where: { key: TEST_PROJECTS_KEY },
      create: { key: TEST_PROJECTS_KEY, value, updatedById: userId || null },
      update: { value, updatedById: userId || null },
    });
  }
  clearTestProjectCache(prisma);
  // The mirror on AI projects (also fixes rows changed elsewhere).
  const mirrored = [];
  if (typeof prisma?.aiPmProject?.findUnique === "function" && typeof prisma?.aiPmProject?.update === "function") {
    for (const projectId of wanted) {
      try {
        const row = await prisma.aiPmProject.findUnique({ where: { projectId }, select: { id: true, settings: true } });
        if (!row) continue;
        const settings = row.settings && typeof row.settings === "object" && !Array.isArray(row.settings) ? row.settings : {};
        if (isTestSettings(settings) === Boolean(isTest)) continue;
        await prisma.aiPmProject.update({ where: { id: row.id }, data: { settings: { ...settings, isTest: Boolean(isTest) } } });
        mirrored.push(projectId);
      } catch {
        // the stored list stays the source of truth
      }
    }
  }
  return { changed: [...new Set([...changed, ...mirrored])], ids: next };
}
