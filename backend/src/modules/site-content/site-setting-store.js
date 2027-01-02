// The website settings of round 8 (W1), each with Save, History and Restore in Admin → Website content:
//
//   name              key (whatsapp_bot_settings)    what
//   business          site_business                  contact and business details (site-info.js)
//   switches          site_switches                  Marketplace page public (off), Campus page public (on)
//   legal-terms       site_legal_terms               Terms of Service
//   legal-privacy     site_legal_privacy             Privacy Policy
//   legal-refund      site_legal_refund              Refund Policy
//   legal-fees        site_legal_fees                Fees and Pricing
//   legal-security    site_legal_security            Security
//
// Same table and history as the homepage content (site-content.js): the value lives in the key-value table
// whatsapp_bot_settings, and every save or restore first keeps a copy of the value it replaces in
// whatsapp_setting_versions (scope = the key), also the defaults before the first change, so Restore can
// always go back to them. No new table, no migration.
//
//   createSiteSettingStore({ key, validate, normalize, prisma | getPrisma, versions?, cacheMs?, now?, logger? })
//     .read({ fresh? })                → value (never throws: the defaults when nothing is saved or the read fails)
//     .get()                           → { value, defaults, isDefault, updatedAt, updatedById }
//     .readState()                     → { value, isDefault } (cached like read, never throws; round 8 lead)
//     .set(input, { userId, note })    → the new state (throws SiteSettingError 400 { errors } on bad input)
//     .history({ limit })              → [{ id, note, createdById, createdByName, createdAt }]
//     .restore(versionId, { userId })  → the new state
//   SITE_SETTINGS / isSiteSettingName(name) / getSiteSettingStore(name)   (lazy singletons, real Prisma)

import {
  LEGAL_PAGE_SLUGS,
  SITE_INFO_LIMITS,
  normalizeBusiness,
  normalizeLegalPage,
  normalizeSwitches,
  validateBusiness,
  validateLegalPage,
  validateSwitches,
} from "./site-info.js";

export class SiteSettingError extends Error {
  constructor(message, statusCode = 400, errors = []) {
    super(message);
    this.name = "SiteSettingError";
    this.statusCode = statusCode;
    this.errors = errors;
  }
}

const cleanNote = (note) => {
  const text = String(note ?? "").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, 160) : "";
};

const defaultVersions = {
  save: async (entry) => (await import("../whatsapp-agent/setting-versions.js")).saveSettingVersion(entry),
  list: async (scope, options) => (await import("../whatsapp-agent/setting-versions.js")).listSettingVersions(scope, options),
  get: async (id) => (await import("../whatsapp-agent/setting-versions.js")).getSettingVersion(id),
};

export const createSiteSettingStore = ({
  key,
  validate,
  normalize,
  label = "setting",
  prisma = null,
  getPrisma = null,
  versions = defaultVersions,
  cacheMs = 30_000,
  now = () => Date.now(),
  logger = console,
} = {}) => {
  if (!key || typeof validate !== "function" || typeof normalize !== "function") {
    throw new Error("createSiteSettingStore needs a key, validate() and normalize()");
  }
  let cache = null; // { row, at }

  const client = async () => {
    const resolved = getPrisma ? await getPrisma() : prisma;
    if (!resolved?.whatsAppBotSetting) throw new SiteSettingError("Settings are not available on this server right now.", 503);
    return resolved;
  };

  const loadRow = async ({ fresh = false } = {}) => {
    if (!fresh && cache && now() - cache.at < cacheMs) return cache.row;
    const db = await client();
    const row = (await db.whatsAppBotSetting.findUnique({ where: { key } })) || null;
    cache = { row, at: now() };
    return row;
  };

  const toState = (row) => ({
    value: normalize(row?.value),
    defaults: normalize(null),
    isDefault: !row,
    updatedAt: row?.updatedAt || null,
    updatedById: row?.updatedById || null,
  });

  const read = async ({ fresh = false } = {}) => {
    try {
      return normalize((await loadRow({ fresh }))?.value);
    } catch (error) {
      logger?.warn?.(`[site-settings] "${key}" not read, using ${cache ? "the last read" : "the defaults"}: ${error?.message || error}`);
      return normalize(cache?.row?.value);
    }
  };

  // round 8 (lead): the value and whether the team ever saved it. The public legal route uses it: a page
  // nobody saved is shown on the website exactly as it was before round 8.
  const readState = async () => {
    try {
      const row = await loadRow();
      return { value: normalize(row?.value), isDefault: !row };
    } catch (error) {
      logger?.warn?.(`[site-settings] "${key}" not read, using ${cache ? "the last read" : "the defaults"}: ${error?.message || error}`);
      return { value: normalize(cache?.row?.value), isDefault: !cache?.row };
    }
  };

  const get = async () => toState(await loadRow({ fresh: true }));

  const keepCopy = async (value, note, userId) => {
    try {
      await versions.save({ scope: key, value, note, userId });
    } catch (error) {
      // A copy only: the admin's change still goes through (setting-versions.js logs its own failures).
      logger?.warn?.(`[site-settings] could not keep a history copy of "${key}": ${error?.message || error}`);
    }
  };

  const write = async (value, { userId = null, note = "", copyNote = "" } = {}) => {
    const db = await client();
    const before = toState(await db.whatsAppBotSetting.findUnique({ where: { key } }));
    await keepCopy(before.value, copyNote || (before.isDefault ? "Defaults before the first change" : `Before: ${note || "a change"}`), userId);
    await db.whatsAppBotSetting.upsert({
      where: { key },
      create: { key, value, updatedById: userId || null },
      update: { value, updatedById: userId || null },
    });
    cache = null;
    return get();
  };

  const set = async (input, { userId = null, note = "" } = {}) => {
    const { value, errors } = validate(input);
    if (errors.length) throw new SiteSettingError(errors[0].message, 400, errors);
    return write(value, { userId, note: cleanNote(note) || `Saved the ${label} from Admin → Website content` });
  };

  const history = async ({ limit = 20 } = {}) => {
    const rows = await versions.list(key, { limit });
    const list = Array.isArray(rows) ? rows : [];
    const ids = [...new Set(list.map((row) => row.createdById).filter(Boolean))];
    let names = new Map();
    if (ids.length) {
      try {
        const db = await client();
        if (db.user?.findMany) {
          const users = await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } });
          names = new Map(users.map((user) => [user.id, user.fullName || null]));
        }
      } catch {
        names = new Map();
      }
    }
    return list.map((row) => ({
      id: row.id,
      note: row.note || null,
      createdById: row.createdById || null,
      createdByName: row.createdById ? names.get(row.createdById) || null : null,
      createdAt: row.createdAt,
    }));
  };

  const restore = async (versionId, { userId = null } = {}) => {
    const row = versionId ? await versions.get(String(versionId)) : null;
    if (!row || row.scope !== key) throw new SiteSettingError("That saved copy was not found.", 404);
    const when = row.createdAt ? new Date(row.createdAt).toISOString().slice(0, 10) : "";
    const text = `Restored the copy${when ? ` from ${when}` : ""}`;
    return write(normalize(row.value), { userId, note: text, copyNote: `Before: ${text}` });
  };

  const clearCache = () => {
    cache = null;
  };

  return { key, read, readState, get, set, history, restore, clearCache };
};

const legalSetting = (slug) => ({
  key: `site_legal_${slug}`,
  label: "legal page",
  validate: (input) => validateLegalPage(input, slug),
  normalize: (raw) => normalizeLegalPage(raw, slug),
  slug,
});

/** Every website setting of round 8, by the name the admin API uses. */
export const SITE_SETTINGS = Object.freeze({
  business: Object.freeze({ key: "site_business", label: "contact and business details", validate: validateBusiness, normalize: normalizeBusiness }),
  switches: Object.freeze({ key: "site_switches", label: "page switches", validate: validateSwitches, normalize: normalizeSwitches }),
  ...Object.fromEntries(LEGAL_PAGE_SLUGS.map((slug) => [`legal-${slug}`, Object.freeze(legalSetting(slug))])),
});

export const SITE_SETTING_LIMITS = SITE_INFO_LIMITS;

export const isSiteSettingName = (name) => Object.prototype.hasOwnProperty.call(SITE_SETTINGS, String(name ?? ""));

/** The admin API name of a legal page ("terms" → "legal-terms"). */
export const legalSettingName = (slug) => `legal-${slug}`;

const singletons = new Map();
/** The store of one website setting with the real Prisma client (loaded on first use). */
export const getSiteSettingStore = (name) => {
  if (!isSiteSettingName(name)) throw new SiteSettingError("That website setting does not exist.", 404);
  if (!singletons.has(name)) {
    const setting = SITE_SETTINGS[name];
    singletons.set(
      name,
      createSiteSettingStore({
        key: setting.key,
        label: setting.label,
        validate: setting.validate,
        normalize: setting.normalize,
        getPrisma: async () => (await import("../../lib/prisma.js")).prisma,
      }),
    );
  }
  return singletons.get(name);
};
