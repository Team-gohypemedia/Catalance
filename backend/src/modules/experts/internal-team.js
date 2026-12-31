// Internal team experts (round 4, shared contract: listInternalExpertIds / isInternalExpert / setInternalExpert).
//
// An "internal team" expert is a Catalance team member who also takes projects as an expert. Matching
// can put them first (Admin → Expert matching rules → "Internal team first") and other screens may tag
// them. No migration: the list of User ids is one row of the key-value table whatsapp_bot_settings
// (key "internal_team_experts", value { expertIds: [...], updatedAt, updatedById }).
//
// Reads are cached for 30 seconds per Prisma client, cleared on every change made here, and never throw
// (a missing table or a failed read means "no internal experts", or the last list read).
// Every change keeps a copy of the list as it was before (setting-versions.js, scope "internal_team_experts")
// so the admin has History and Restore.
//
//   listInternalExpertIds(db)                         → Promise<string[]>
//   isInternalExpert(db, id)                          → Promise<boolean>
//   setInternalExpert(db, id, on, byUserId)           → Promise<{ changed: boolean, ids: string[] }>
//   setInternalExpertIds(db, ids, byUserId, { note }) → Promise<{ ids: string[] }>   (Save of a whole list / Restore)
//   listInternalTeamVersions({ limit })               → Promise<[{ id, note, createdById, createdAt }]>
//   restoreInternalTeamVersion(db, versionId, byUserId) → Promise<{ ids: string[] }>

export const INTERNAL_TEAM_KEY = "internal_team_experts";
export const INTERNAL_TEAM_SCOPE = INTERNAL_TEAM_KEY;
const CACHE_MS = 30000;
const MAX_IDS = 1000;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const caches = new WeakMap();

export const cleanExpertIds = (list) =>
  [...new Set((Array.isArray(list) ? list : []).map((id) => String(id ?? "").trim()).filter((id) => ID_RE.test(id)))].slice(0, MAX_IDS);

const hasStore = (db) => typeof db?.whatsAppBotSetting?.findUnique === "function";

/** setting-versions.js, loaded lazily (tests pass their own { save, list, get }). */
const defaultVersions = {
  save: async (entry) => (await import("../whatsapp-agent/setting-versions.js")).saveSettingVersion(entry),
  list: async (scope, options) => (await import("../whatsapp-agent/setting-versions.js")).listSettingVersions(scope, options),
  get: async (id) => (await import("../whatsapp-agent/setting-versions.js")).getSettingVersion(id),
};

const readStored = async (db, { fresh = false } = {}) => {
  if (!db || typeof db !== "object") return [];
  const cached = caches.get(db);
  if (!fresh && cached && Date.now() - cached.at < CACHE_MS) return cached.ids;
  let ids = [];
  if (hasStore(db)) {
    try {
      const row = await db.whatsAppBotSetting.findUnique({ where: { key: INTERNAL_TEAM_KEY } });
      ids = cleanExpertIds(row?.value?.expertIds);
    } catch {
      ids = cached?.ids || [];
    }
  }
  caches.set(db, { at: Date.now(), ids });
  return ids;
};

export const clearInternalTeamCache = (db = null) => {
  if (db && typeof db === "object") caches.delete(db);
};

/** Every internal team expert's User.id. Never throws. */
export async function listInternalExpertIds(db) {
  try {
    return [...(await readStored(db))];
  } catch {
    return [];
  }
}

/** True when the expert (User.id) is on the internal team list. Never throws. */
export async function isInternalExpert(db, id) {
  const key = String(id ?? "").trim();
  if (!key) return false;
  return (await listInternalExpertIds(db)).includes(key);
}

const writeList = async (db, ids, byUserId, { note = "Before a change", versions = defaultVersions, now = () => new Date() } = {}) => {
  if (!hasStore(db) || typeof db.whatsAppBotSetting.upsert !== "function") {
    const error = new Error("Settings table is not available");
    error.statusCode = 503;
    throw error;
  }
  const current = await readStored(db, { fresh: true });
  try {
    await versions?.save?.({ scope: INTERNAL_TEAM_SCOPE, value: { expertIds: current }, note, userId: byUserId || null });
  } catch {
    // a failed copy never blocks the change (setting-versions.js logs its own failures)
  }
  const value = { expertIds: ids, updatedAt: new Date(now()).toISOString(), updatedById: byUserId || null };
  await db.whatsAppBotSetting.upsert({
    where: { key: INTERNAL_TEAM_KEY },
    create: { key: INTERNAL_TEAM_KEY, value, updatedById: byUserId || null },
    update: { value, updatedById: byUserId || null },
  });
  clearInternalTeamCache(db);
  return ids;
};

/**
 * Adds (on = true) or removes (on = false) one expert. Keeps a copy of the list before the change.
 * → { changed, ids }. Throws only when the list cannot be saved (or the id is not valid).
 */
export async function setInternalExpert(db, id, on, byUserId = null, options = {}) {
  const key = String(id ?? "").trim();
  if (!ID_RE.test(key)) {
    const error = new Error("A valid expert id is required");
    error.statusCode = 400;
    throw error;
  }
  const current = await readStored(db, { fresh: true });
  const has = current.includes(key);
  if (Boolean(on) === has) return { changed: false, ids: [...current] };
  const next = on ? cleanExpertIds([...current, key]) : current.filter((entry) => entry !== key);
  const note = on ? "Before adding an expert" : "Before removing an expert";
  await writeList(db, next, byUserId, { note, ...options });
  return { changed: true, ids: next };
}

/** Saves a whole list (admin Save, or Restore). Keeps a copy of the list before the change. */
export async function setInternalExpertIds(db, ids, byUserId = null, options = {}) {
  const next = cleanExpertIds(ids);
  await writeList(db, next, byUserId, { note: options.note || "Before a change", ...options });
  return { ids: next };
}

/** History of the list (newest first). Throws a plain error when version history is not set up. */
export async function listInternalTeamVersions({ limit = 20, versions = defaultVersions } = {}) {
  return versions.list(INTERNAL_TEAM_SCOPE, { limit });
}

/** Puts a saved copy back (the list as it is now is kept as a copy first). */
export async function restoreInternalTeamVersion(db, versionId, byUserId = null, { versions = defaultVersions } = {}) {
  const row = await versions.get(versionId);
  if (!row || row.scope !== INTERNAL_TEAM_SCOPE) {
    const error = new Error("That saved copy was not found");
    error.statusCode = 404;
    throw error;
  }
  return setInternalExpertIds(db, row.value?.expertIds, byUserId, { note: "Before a restore", versions });
}
