// One admin setting kept as a row of the key-value table whatsapp_bot_settings, with Save, History and
// Restore (copies in whatsapp_setting_versions through setting-versions.js). Round 4 (C1): used by
// "Expert matching rules" and "Profile needed before approval".
//
//   const setting = createVersionedSetting({ key, defaults, normalize })
//   setting.read(db)                         → { value, saved, updatedAt, updatedById }   (cached 30 s, never throws)
//   setting.get(db)                          → value (defaults when nothing is saved or the read fails)
//   setting.save(db, input, userId, { note }) → value   (400 error with .errors when the input is not valid)
//   setting.history({ limit })               → [{ id, note, createdById, createdAt }]
//   setting.restore(db, versionId, userId)   → value
//
// normalize(input) → { ok: true, value } | { ok: false, errors: [{ path, message }] }
// Tests pass `versions` ({ save, list, get }) to save/history/restore.

const CACHE_MS = 30000;

const defaultVersions = {
  save: async (entry) => (await import("../whatsapp-agent/setting-versions.js")).saveSettingVersion(entry),
  list: async (scope, options) => (await import("../whatsapp-agent/setting-versions.js")).listSettingVersions(scope, options),
  get: async (id) => (await import("../whatsapp-agent/setting-versions.js")).getSettingVersion(id),
};

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

export const createVersionedSetting = ({ key, scope = key, defaults, normalize, cacheMs = CACHE_MS } = {}) => {
  if (!key || typeof normalize !== "function") throw new Error("createVersionedSetting needs a key and normalize()");
  const caches = new WeakMap();
  const hasStore = (db) => typeof db?.whatsAppBotSetting?.findUnique === "function";
  const fallback = () => ({ value: clone(defaults), saved: false, updatedAt: null, updatedById: null });

  const read = async (db, { fresh = false } = {}) => {
    if (!db || typeof db !== "object") return fallback();
    const cached = caches.get(db);
    if (!fresh && cached && Date.now() - cached.at < cacheMs) return clone(cached.entry);
    let entry = fallback();
    if (hasStore(db)) {
      try {
        const row = await db.whatsAppBotSetting.findUnique({ where: { key } });
        if (row && row.value && typeof row.value === "object") {
          const check = normalize(row.value);
          entry = {
            value: check.ok ? check.value : clone(defaults),
            saved: true,
            updatedAt: row.updatedAt || null,
            updatedById: row.updatedById || null,
          };
        }
      } catch {
        entry = cached?.entry || fallback();
      }
    }
    caches.set(db, { at: Date.now(), entry });
    return clone(entry);
  };

  const get = async (db) => (await read(db)).value;

  const clear = (db = null) => {
    if (db && typeof db === "object") caches.delete(db);
  };

  const invalid = (errors) => {
    const error = new Error("Validation failed");
    error.statusCode = 400;
    error.errors = errors;
    return error;
  };

  const save = async (db, input, userId = null, { note = "Before a change", versions = defaultVersions } = {}) => {
    const check = normalize(input);
    if (!check.ok) throw invalid(check.errors || []);
    if (!hasStore(db) || typeof db.whatsAppBotSetting.upsert !== "function") {
      const error = new Error("Settings table is not available");
      error.statusCode = 503;
      throw error;
    }
    const current = await read(db, { fresh: true });
    try {
      await versions?.save?.({ scope, value: current.value, note, userId: userId || null });
    } catch {
      // a failed copy never blocks the change (setting-versions.js logs its own failures)
    }
    await db.whatsAppBotSetting.upsert({
      where: { key },
      create: { key, value: check.value, updatedById: userId || null },
      update: { value: check.value, updatedById: userId || null },
    });
    clear(db);
    return clone(check.value);
  };

  const history = async ({ limit = 20, versions = defaultVersions } = {}) => versions.list(scope, { limit });

  const restore = async (db, versionId, userId = null, { versions = defaultVersions } = {}) => {
    const row = await versions.get(versionId);
    if (!row || row.scope !== scope) {
      const error = new Error("That saved copy was not found");
      error.statusCode = 404;
      throw error;
    }
    return save(db, row.value, userId, { note: "Before a restore", versions });
  };

  return { key, scope, defaults: clone(defaults), read, get, save, history, restore, clear, normalize };
};
