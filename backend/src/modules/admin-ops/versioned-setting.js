// One admin setting kept as a row of the key-value table whatsapp_bot_settings, with Save, History and
// Restore (round 4, E2). Every save keeps a copy of the value it replaces in whatsapp_setting_versions
// (setting-versions.js, scope = the key), so History lists them and Restore puts one back (the value
// being replaced is kept too, so a Restore can itself be undone).
//
// Reads are cached (default 30 s) and current() never throws: a missing table, a failed read or a bad
// stored value gives the defaults. normalize(value) must return a full, clean value (it is also used on
// what the admin sends, so a bad field falls back to its default instead of being saved).
//
//   createVersionedSetting({ key, normalize, prisma | getPrisma, versions?, cacheMs?, now?, logger? })
//     .current()                         → value (never throws)
//     .get()                             → { value, updatedAt, updatedById, isDefault }
//     .save(value, { userId, note })     → the new state (throws when the row cannot be written)
//     .history({ limit })                → [{ id, note, createdById, createdAt }]
//     .restore(versionId, { userId })    → the new state
//     .clearCache()

import { createSettingVersionStore } from "../whatsapp-agent/setting-versions.js";

export class SettingError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = "SettingError";
    this.statusCode = statusCode;
  }
}

const cleanNote = (note) => {
  const text = String(note ?? "").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, 160) : null;
};

export const createVersionedSetting = ({
  key,
  normalize,
  prisma = null,
  getPrisma = null,
  versions = null,
  cacheMs = 30_000,
  now = () => Date.now(),
  logger = console,
} = {}) => {
  if (!key || typeof normalize !== "function") throw new Error("createVersionedSetting needs a key and normalize()");
  let cache = null; // { state, at }

  const client = async () => {
    const resolved = getPrisma ? await getPrisma() : prisma;
    if (!resolved?.whatsAppBotSetting) throw new SettingError("Settings are not available on this server right now.", 503);
    return resolved;
  };

  let versionStore = versions;
  const versionsOf = async () => {
    if (versionStore) return versionStore;
    versionStore = createSettingVersionStore({ prisma: await client(), logger });
    return versionStore;
  };

  const toState = (row) => ({
    value: normalize(row?.value ?? null),
    updatedAt: row?.updatedAt || null,
    updatedById: row?.updatedById || null,
    isDefault: !row,
  });

  const get = async () => {
    if (cache && now() - cache.at < cacheMs) return cache.state;
    const db = await client();
    const row = await db.whatsAppBotSetting.findUnique({ where: { key } });
    const state = toState(row);
    cache = { state, at: now() };
    return state;
  };

  const current = async () => {
    try {
      return (await get()).value;
    } catch (error) {
      if (cache?.state) return cache.state.value;
      logger?.warn?.(`[settings] "${key}" not read, using the defaults: ${error?.message || error}`);
      return normalize(null);
    }
  };

  const write = async (value, { userId = null, note = null } = {}) => {
    const db = await client();
    const clean = normalize(value);
    const previous = await db.whatsAppBotSetting.findUnique({ where: { key } });
    if (previous) {
      const store = await versionsOf();
      await store.save({ scope: key, value: previous.value, note: cleanNote(note) || "Before a change", userId });
    }
    const row = await db.whatsAppBotSetting.upsert({
      where: { key },
      create: { key, value: clean, updatedById: userId || null },
      update: { value: clean, updatedById: userId || null },
    });
    cache = null;
    const state = toState(row || { value: clean, updatedById: userId || null, updatedAt: new Date(now()) });
    cache = { state, at: now() };
    return state;
  };

  const save = (value, options = {}) => write(value, options);

  const history = async ({ limit = 20 } = {}) => {
    const store = await versionsOf();
    return store.list(key, { limit });
  };

  const restore = async (versionId, { userId = null } = {}) => {
    const store = await versionsOf();
    const version = await store.get(versionId);
    if (!version || version.scope !== key) throw new SettingError("That saved copy was not found.", 404);
    const when = version.createdAt ? new Date(version.createdAt).toISOString().slice(0, 16).replace("T", " ") : "an earlier copy";
    return write(version.value, { userId, note: `Before restoring the copy of ${when}` });
  };

  const clearCache = () => {
    cache = null;
  };

  return { key, current, get, save, history, restore, clearCache, normalize };
};

/** Lazy Prisma getter for the real singletons (tests pass `prisma`). */
export const realPrisma = async () => (await import("../../lib/prisma.js")).prisma;
