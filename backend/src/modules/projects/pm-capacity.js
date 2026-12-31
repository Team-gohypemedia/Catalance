// How many active projects one project manager may run (round 4, C2: shared contract).
//
// One admin setting: Admin → Project Managers → "Per service & capacity" card → "Max active projects per
// manager". Stored in the key-value table whatsapp_bot_settings (key "pm_max_active_projects",
// value { limit: number | null }); every save keeps a copy in whatsapp_setting_versions (same scope) for
// History and Restore. Nothing saved = 10 (the old hard-coded value). A saved blank (null) = no limit.
// An admin can still force an assignment past the limit (assign-pm force, applyManagerChange force).
//
//   getMaxActiveProjects(db)            → Promise<number | null>   (null = no limit; never throws, 30 s cache)
//   isAtCapacity(db, pmId, { limit? })  → Promise<boolean>         (false when there is no limit; never throws)
//   isCountAtCapacity(count, limit)     → boolean                  (pure: limit !== null && count >= limit)
//   capacityTake(limit)                 → number | undefined       (a findMany `take` that is enough to decide)
//   describeLimit(limit)                → "10" | "no limit"
//   createPmCapacityStore({ prisma | getPrisma, versions?, now? }) → { get, set, history, restore }  (admin)
//
// A PM's running projects are every project they manage whose status is not COMPLETED, PAUSED or DRAFT
// (ACTIVE_PROJECT_EXCLUDED_STATUSES, re-exported by services/project-manager-assignment.service.js).

import { createSettingVersionStore } from "../whatsapp-agent/setting-versions.js";

export const PM_MAX_ACTIVE_KEY = "pm_max_active_projects";
export const DEFAULT_MAX_ACTIVE_PROJECTS = 10;
export const MAX_ACTIVE_PROJECTS_CEILING = 500;
export const ACTIVE_PROJECT_EXCLUDED_STATUSES = Object.freeze(["COMPLETED", "PAUSED", "DRAFT"]);
const CACHE_MS = 30_000;

export class PmSettingError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = "PmSettingError";
    this.statusCode = statusCode;
  }
}

/**
 * A stored or typed limit → a whole number 1..500, null (no limit) or undefined (not valid).
 * Blank, null, "none", "no limit", 0 all mean no limit.
 */
export const normalizeMaxActive = (value) => {
  if (value === null) return null;
  if (value === undefined) return undefined;
  const raw = typeof value === "string" ? value.trim().toLowerCase() : value;
  if (raw === "" || raw === "none" || raw === "no limit" || raw === "unlimited") return null;
  const number = Number(raw);
  if (!Number.isFinite(number) || !Number.isInteger(number) || number < 0) return undefined;
  if (number === 0) return null;
  return number <= MAX_ACTIVE_PROJECTS_CEILING ? number : undefined;
};

/** The limit inside a stored row value; a missing row or a broken value means the default (10). */
const limitFromValue = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value) || !("limit" in value)) return DEFAULT_MAX_ACTIVE_PROJECTS;
  const limit = normalizeMaxActive(value.limit);
  return limit === undefined ? DEFAULT_MAX_ACTIVE_PROJECTS : limit;
};

export const isCountAtCapacity = (count, limit) => limit !== null && limit !== undefined && Number(count || 0) >= limit;
export const capacityTake = (limit) => (limit === null || limit === undefined ? undefined : limit + 1);
export const describeLimit = (limit) => (limit === null || limit === undefined ? "no limit" : String(limit));

const caches = new WeakMap();
const hasStore = (db) => typeof db?.whatsAppBotSetting?.findUnique === "function";

/** The max active projects per manager: a number, or null for no limit. Never throws. */
export async function getMaxActiveProjects(db, { fresh = false } = {}) {
  if (!db || typeof db !== "object") return DEFAULT_MAX_ACTIVE_PROJECTS;
  const cached = caches.get(db);
  if (!fresh && cached && Date.now() - cached.at < CACHE_MS) return cached.limit;
  let limit = cached ? cached.limit : DEFAULT_MAX_ACTIVE_PROJECTS;
  if (hasStore(db)) {
    try {
      const row = await db.whatsAppBotSetting.findUnique({ where: { key: PM_MAX_ACTIVE_KEY } });
      limit = row ? limitFromValue(row.value) : DEFAULT_MAX_ACTIVE_PROJECTS;
    } catch {
      // keep the last known value (or 10)
    }
  }
  caches.set(db, { at: Date.now(), limit });
  return limit;
}

export const clearPmCapacityCache = (db = null) => {
  if (db && typeof db === "object") caches.delete(db);
};

/** The number of projects this PM runs now (status not COMPLETED / PAUSED / DRAFT). Never throws (0). */
export async function countActiveProjects(db, pmId) {
  const id = String(pmId ?? "").trim();
  if (!id || typeof db?.project?.count !== "function") return 0;
  try {
    return await db.project.count({ where: { managerId: id, status: { notIn: [...ACTIVE_PROJECT_EXCLUDED_STATUSES] } } });
  } catch {
    return 0;
  }
}

/** True when this PM already runs the max number of active projects. False when there is no limit. */
export async function isAtCapacity(db, pmId, { limit } = {}) {
  const max = limit === undefined ? await getMaxActiveProjects(db) : limit;
  if (max === null) return false;
  return isCountAtCapacity(await countActiveProjects(db, pmId), max);
}

// ------------------------------------------------------------------ admin store (Save, History, Restore)

const cleanNote = (note) => String(note ?? "").replace(/\s+/g, " ").trim().slice(0, 160);

const userNames = async (db, ids) => {
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length || typeof db?.user?.findMany !== "function") return new Map();
  try {
    const users = await db.user.findMany({ where: { id: { in: list } }, select: { id: true, fullName: true } });
    return new Map(users.map((user) => [user.id, user.fullName || null]));
  } catch {
    return new Map();
  }
};

/**
 * A key-value admin setting with History and Restore (used here and by pm-per-service.js).
 *   key: the whatsapp_bot_settings key, also the whatsapp_setting_versions scope.
 *   read(rowValue | undefined) → the state value (undefined = nothing saved → the default).
 *   write(input) → the row value to store (throws PmSettingError when the input is not valid).
 *   label(state) → a short text for History.
 * History copies hold { stored: <row value> }; Restore saves that row value again (a new copy is kept).
 */
export const createKeyedSettingStore = ({ key, prisma = null, getPrisma = null, read, write, label = () => "", onChange = () => {} }) => {
  const client = async () => {
    const resolved = getPrisma ? await getPrisma() : prisma;
    if (!resolved?.whatsAppBotSetting) throw new PmSettingError("Settings are not available on this server right now.", 503);
    return resolved;
  };
  const versionsOf = (db) => createSettingVersionStore({ prisma: db });

  const get = async () => {
    const db = await client();
    const row = await db.whatsAppBotSetting.findUnique({ where: { key } });
    return { value: read(row ? row.value : undefined), isDefault: !row, updatedAt: row?.updatedAt || null, updatedById: row?.updatedById || null };
  };

  const hasHistory = async (db) => {
    if (typeof db?.whatsAppSettingVersion?.count !== "function") return true;
    try {
      return (await db.whatsAppSettingVersion.count({ where: { scope: key } })) > 0;
    } catch {
      return true;
    }
  };

  const set = async (input, { userId = null, note = "" } = {}) => {
    const stored = write(input);
    const db = await client();
    const versions = versionsOf(db);
    // The first change also keeps what it replaces, so History can always go back to it.
    if (!(await hasHistory(db))) {
      const before = await db.whatsAppBotSetting.findUnique({ where: { key } });
      const beforeValue = before ? before.value : write(read(undefined));
      await versions.save({ scope: key, value: { stored: beforeValue }, note: before ? "Before this change" : "Default before the first change" });
    }
    await db.whatsAppBotSetting.upsert({
      where: { key },
      create: { key, value: stored, updatedById: userId || null },
      update: { value: stored, updatedById: userId || null },
    });
    await versions.save({ scope: key, value: { stored }, note: cleanNote(note) || label(read(stored)), userId });
    onChange(db);
    return get();
  };

  const history = async ({ limit = 20 } = {}) => {
    const db = await client();
    if (typeof db?.whatsAppSettingVersion?.findMany !== "function") return [];
    const rows = await db.whatsAppSettingVersion.findMany({
      where: { scope: key },
      orderBy: { createdAt: "desc" },
      take: Math.max(1, Math.min(Number(limit) || 20, 30)),
      select: { id: true, value: true, note: true, createdById: true, createdAt: true },
    });
    const names = await userNames(db, rows.map((row) => row.createdById));
    return rows.map((row) => {
      const value = read(row?.value?.stored);
      return {
        id: row.id,
        value,
        summary: label(value),
        note: row.note || null,
        createdById: row.createdById || null,
        createdByName: row.createdById ? names.get(row.createdById) || null : null,
        createdAt: row.createdAt,
      };
    });
  };

  const restore = async (versionId, { userId = null } = {}) => {
    const db = await client();
    const row = versionId && typeof db?.whatsAppSettingVersion?.findUnique === "function"
      ? await db.whatsAppSettingVersion.findUnique({ where: { id: String(versionId) } })
      : null;
    if (!row || row.scope !== key || !row.value || typeof row.value !== "object" || row.value.stored === undefined) {
      throw new PmSettingError("That saved version was not found.", 404);
    }
    const when = row.createdAt ? new Date(row.createdAt).toISOString().slice(0, 10) : "";
    return set(row.value.stored, { userId, note: `Restored${when ? ` from ${when}` : ""}: ${label(read(row.value.stored))}`.slice(0, 160) });
  };

  return { get, set, history, restore };
};

/** The admin store for "Max active projects per manager" (row value { limit: number | null }). */
export const createPmCapacityStore = ({ prisma = null, getPrisma = null } = {}) =>
  createKeyedSettingStore({
    key: PM_MAX_ACTIVE_KEY,
    prisma,
    getPrisma,
    read: (value) => (value === undefined ? DEFAULT_MAX_ACTIVE_PROJECTS : limitFromValue(value)),
    write: (input) => {
      const raw = input && typeof input === "object" && !Array.isArray(input) && "limit" in input ? input.limit : input;
      const limit = normalizeMaxActive(raw);
      if (limit === undefined) {
        throw new PmSettingError(`Max active projects must be a whole number from 1 to ${MAX_ACTIVE_PROJECTS_CEILING}, or blank for no limit.`);
      }
      return { limit };
    },
    label: (limit) => (limit === null ? "No limit" : `Max ${limit} active projects`),
    onChange: (db) => clearPmCapacityCache(db),
  });

let capacityStore = null;
/** The capacity store with the real Prisma client (loaded on first use). */
export const getPmCapacityStore = () => {
  if (!capacityStore) capacityStore = createPmCapacityStore({ getPrisma: async () => (await import("../../lib/prisma.js")).prisma });
  return capacityStore;
};
