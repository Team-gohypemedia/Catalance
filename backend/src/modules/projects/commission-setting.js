// The commission admin setting: the percent of each NEW project's price Catalance keeps (default 50).
// Admin → Payout Requests → "Commission" card (Save, History, Restore). API: routes/admin-commission.routes.js.
//
// Stored in the existing platform settings table (whatsapp_bot_settings, key "platform_commission",
// value { percent }); every save also keeps a copy in whatsapp_setting_versions (scope
// "platform_commission") for History and Restore. No new table or column.
// A project copies the percent when it is made (commission.js withCommissionSnapshot), so a change
// here never changes a running or old project.
//
//   createCommissionSettingStore({ prisma | getPrisma, cacheMs?, now?, logger? })
//     .get()                         → { percent, defaultPercent, min, max, isDefault, updatedAt, updatedById }
//     .currentPercent()              → number (never throws: 50 when nothing is saved or the read fails)
//     .set(percent, { userId, note }) → the new state (throws CommissionSettingError on a bad percent)
//     .history({ limit })            → [{ id, percent, note, createdById, createdByName, createdAt }]
//     .restore(versionId, { userId }) → the new state
//   getCommissionSettingStore() / currentCommissionPercent()  (lazy singleton with the real Prisma client)

import {
  DEFAULT_COMMISSION_PERCENT,
  MAX_COMMISSION_PERCENT,
  MIN_COMMISSION_PERCENT,
  normalizeCommissionPercent,
} from "./commission.js";

export const COMMISSION_SETTING_KEY = "platform_commission";
export const COMMISSION_HISTORY_SCOPE = "platform_commission";
export const COMMISSION_HISTORY_KEEP = 30;

export class CommissionSettingError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = "CommissionSettingError";
    this.statusCode = statusCode;
  }
}

const cleanNote = (note) => {
  const text = String(note ?? "").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, 160) : "";
};

const percentFromValue = (value) => normalizeCommissionPercent(value?.percent);

export const createCommissionSettingStore = ({
  prisma = null,
  getPrisma = null,
  cacheMs = 30_000,
  now = () => Date.now(),
  logger = console,
} = {}) => {
  let cache = null; // { state, at }

  const client = async () => {
    const resolved = getPrisma ? await getPrisma() : prisma;
    if (!resolved?.whatsAppBotSetting) throw new CommissionSettingError("Settings are not available on this server right now.", 503);
    return resolved;
  };

  const toState = (row) => {
    const stored = percentFromValue(row?.value);
    const percent = stored ?? DEFAULT_COMMISSION_PERCENT;
    return {
      percent,
      defaultPercent: DEFAULT_COMMISSION_PERCENT,
      min: MIN_COMMISSION_PERCENT,
      max: MAX_COMMISSION_PERCENT,
      isDefault: stored === null,
      updatedAt: row?.updatedAt || null,
      updatedById: row?.updatedById || null,
    };
  };

  const get = async () => {
    if (cache && now() - cache.at < cacheMs) return { ...cache.state };
    const db = await client();
    const row = await db.whatsAppBotSetting.findUnique({ where: { key: COMMISSION_SETTING_KEY } });
    const state = toState(row);
    cache = { state, at: now() };
    return { ...state };
  };

  const currentPercent = async () => {
    try {
      return (await get()).percent;
    } catch (error) {
      logger?.warn?.(`[commission] could not read the commission setting, using ${cache?.state?.percent ?? DEFAULT_COMMISSION_PERCENT}%: ${error?.message || error}`);
      return cache?.state?.percent ?? DEFAULT_COMMISSION_PERCENT;
    }
  };

  const versionsTable = (db) => db?.whatsAppSettingVersion || null;

  const saveVersion = async (db, { percent, note, userId }) => {
    const table = versionsTable(db);
    if (!table) return null;
    try {
      const row = await table.create({
        data: { scope: COMMISSION_HISTORY_SCOPE, value: { percent }, note: note || null, createdById: userId ? String(userId) : null },
        select: { id: true },
      });
      const old = await table.findMany({
        where: { scope: COMMISSION_HISTORY_SCOPE },
        orderBy: { createdAt: "desc" },
        skip: COMMISSION_HISTORY_KEEP,
        select: { id: true },
      });
      if (old.length) await table.deleteMany({ where: { id: { in: old.map((entry) => entry.id) } } });
      return row.id;
    } catch (error) {
      // History is a copy: the change itself still goes through (e.g. versions table not migrated yet).
      logger?.warn?.(`[commission] could not save a history copy: ${error?.message || error}`);
      return null;
    }
  };

  const hasHistory = async (db) => {
    const table = versionsTable(db);
    if (!table) return true;
    try {
      return (await table.count({ where: { scope: COMMISSION_HISTORY_SCOPE } })) > 0;
    } catch {
      return true;
    }
  };

  const set = async (input, { userId = null, note = "" } = {}) => {
    const percent = normalizeCommissionPercent(input);
    if (percent === null) {
      throw new CommissionSettingError(`Commission must be a whole number from ${MIN_COMMISSION_PERCENT} to ${MAX_COMMISSION_PERCENT}.`);
    }
    const db = await client();
    const before = toState(await db.whatsAppBotSetting.findUnique({ where: { key: COMMISSION_SETTING_KEY } }));
    // The first change also keeps what it replaces, so History can always go back to it.
    if (!(await hasHistory(db))) {
      await saveVersion(db, { percent: before.percent, note: before.isDefault ? "Default before the first change" : "Before this change", userId: null });
    }
    await db.whatsAppBotSetting.upsert({
      where: { key: COMMISSION_SETTING_KEY },
      create: { key: COMMISSION_SETTING_KEY, value: { percent }, updatedById: userId || null },
      update: { value: { percent }, updatedById: userId || null },
    });
    await saveVersion(db, { percent, note: cleanNote(note) || `Set to ${percent}%`, userId });
    cache = null;
    return get();
  };

  const history = async ({ limit = 20 } = {}) => {
    const db = await client();
    const table = versionsTable(db);
    if (!table) return [];
    const rows = await table.findMany({
      where: { scope: COMMISSION_HISTORY_SCOPE },
      orderBy: { createdAt: "desc" },
      take: Math.max(1, Math.min(Number(limit) || 20, COMMISSION_HISTORY_KEEP)),
      select: { id: true, value: true, note: true, createdById: true, createdAt: true },
    });
    const ids = [...new Set(rows.map((row) => row.createdById).filter(Boolean))];
    let names = new Map();
    if (ids.length && db.user?.findMany) {
      try {
        const users = await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } });
        names = new Map(users.map((user) => [user.id, user.fullName || null]));
      } catch {
        names = new Map();
      }
    }
    return rows
      .map((row) => ({
        id: row.id,
        percent: percentFromValue(row.value),
        note: row.note || null,
        createdById: row.createdById || null,
        createdByName: row.createdById ? names.get(row.createdById) || null : null,
        createdAt: row.createdAt,
      }))
      .filter((row) => row.percent !== null);
  };

  const restore = async (versionId, { userId = null } = {}) => {
    const db = await client();
    const table = versionsTable(db);
    if (!table || !versionId) throw new CommissionSettingError("That saved version was not found.", 404);
    const row = await table.findUnique({ where: { id: String(versionId) } });
    const percent = row?.scope === COMMISSION_HISTORY_SCOPE ? percentFromValue(row.value) : null;
    if (percent === null) throw new CommissionSettingError("That saved version was not found.", 404);
    const when = row.createdAt ? new Date(row.createdAt).toISOString().slice(0, 10) : "";
    return set(percent, { userId, note: `Restored ${percent}%${when ? ` from ${when}` : ""}` });
  };

  const clearCache = () => {
    cache = null;
  };

  return { get, currentPercent, set, history, restore, clearCache };
};

let singleton = null;
/** Store with the real Prisma client (loaded on first use, so importing this file is free). */
export const getCommissionSettingStore = () => {
  if (!singleton) {
    singleton = createCommissionSettingStore({
      getPrisma: async () => (await import("../../lib/prisma.js")).prisma,
    });
  }
  return singleton;
};

/** The commission percent for a project made now (50 when nothing is saved). Never throws. */
export const currentCommissionPercent = async () => getCommissionSettingStore().currentPercent();
