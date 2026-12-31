// "Words clients use" (round 6, R4): for each service in Admin → Services, the words and phrases clients
// type for it ("app", "android app", "gym app", "ऐप"), so the WhatsApp bot knows which service a message
// is about (question-flow.js guessServiceFromText; platform.listServices adds them to each service).
//
// One row per service in whatsapp_bot_settings (key "service_words:<slug>", value { words: [...] }), with
// Save, History and Restore (admin-ops/versioned-setting.js keeps a copy of the replaced value in
// whatsapp_setting_versions). No migration. A service the team never saved uses its built-in words
// (question-flow.js builtInServiceWords), so the box is never empty and nothing is written until the team
// saves; code never overwrites a saved list. Saving an empty box goes back to the built-in words.
//
//   cleanServiceWords(input)                  → ["app", "android app", ...] (text or list; lower case, no repeats)
//   createServiceWordsStore({ prisma | getPrisma, cacheMs?, now?, logger? })
//     .savedMap()                             → { [slug]: words } (only non-empty saved lists; never throws)
//     .attach(services)                       → the services, each with `words` when the team saved some
//     .forService({ id: slug, name })         → { words, builtIn, isDefault, updatedAt, history }
//     .save(service, words, { userId, note }) → the same shape
//     .restore(service, versionId, { userId })→ the same shape
//   getServiceWordsStore()                    → the shared store (real Prisma)

import { builtInServiceWords } from "./question-flow.js";
import { SettingError, createVersionedSetting, realPrisma } from "../admin-ops/versioned-setting.js";

export const SERVICE_WORDS_PREFIX = "service_words:";
export const MAX_SERVICE_WORDS = 80;
export const MAX_SERVICE_WORD_CHARS = 60;
const HISTORY_LIMIT = 20;

const SLUG_RE = /^[a-z0-9_-]{1,80}$/i;

/** "App, Android app\ngym app" or a list → ["app", "android app", "gym app"]: trimmed, lower case, 2 to 60 characters, no repeats, at most 80. */
export const cleanServiceWords = (input) => {
  const raw = Array.isArray(input) ? input : typeof input === "string" ? input.split(/[\n,;]+/) : [];
  const out = [];
  const seen = new Set();
  for (const entry of raw) {
    const word = String(entry ?? "")
      .replace(/[*_~"`]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
    if (word.length < 2 || word.length > MAX_SERVICE_WORD_CHARS || seen.has(word)) continue;
    seen.add(word);
    out.push(word);
    if (out.length >= MAX_SERVICE_WORDS) break;
  }
  return out;
};

const normalizeValue = (value) => ({ words: cleanServiceWords(value?.words ?? value) });

export const serviceWordsKey = (slug) => `${SERVICE_WORDS_PREFIX}${String(slug ?? "").trim()}`;

const summaryOf = (words) => {
  if (!words.length) return "Built-in words";
  const head = words.slice(0, 4).join(", ");
  return `${words.length} word${words.length === 1 ? "" : "s"}: ${head}${words.length > 4 ? ", …" : ""}`;
};

export const createServiceWordsStore = ({ prisma = null, getPrisma = null, cacheMs = 30_000, now = () => Date.now(), logger = console } = {}) => {
  const client = async () => (getPrisma ? getPrisma() : prisma);
  const settings = new Map(); // slug → versioned setting
  let cache = null; // { map, at }

  const checkSlug = (slug) => {
    const value = String(slug ?? "").trim();
    if (!SLUG_RE.test(value)) throw new SettingError("Unknown service.", 404);
    return value;
  };

  const settingFor = (slug) => {
    const key = serviceWordsKey(slug);
    if (!settings.has(key)) settings.set(key, createVersionedSetting({ key, normalize: normalizeValue, getPrisma: client, cacheMs, now, logger }));
    return settings.get(key);
  };

  /** Every saved, non-empty list by service slug. Never throws: the last good read, else {}. */
  const savedMap = async () => {
    if (cache && now() - cache.at < cacheMs) return cache.map;
    try {
      const db = await client();
      if (!db?.whatsAppBotSetting?.findMany) return cache?.map || {};
      const rows = await db.whatsAppBotSetting.findMany({ where: { key: { startsWith: SERVICE_WORDS_PREFIX } }, select: { key: true, value: true } });
      const map = {};
      for (const row of rows || []) {
        const slug = String(row?.key || "").slice(SERVICE_WORDS_PREFIX.length);
        const words = normalizeValue(row?.value).words;
        if (slug && words.length) map[slug] = words;
      }
      cache = { map, at: now() };
      return map;
    } catch (error) {
      logger?.warn?.(`[service-words] saved words not read, using the built-in words: ${error?.message || error}`);
      return cache?.map || {};
    }
  };

  /** The services with the team's words on each (`words`); the others keep their built-in words. */
  const attach = async (services = []) => {
    const list = Array.isArray(services) ? services : [];
    if (!list.length) return list;
    const map = await savedMap();
    return list.map((service) => (service && map[service.id] ? { ...service, words: [...map[service.id]] } : service));
  };

  const historyOf = async (slug) => {
    try {
      const db = await client();
      if (!db?.whatsAppSettingVersion?.findMany) return [];
      const rows = await db.whatsAppSettingVersion.findMany({
        where: { scope: serviceWordsKey(slug) },
        orderBy: { createdAt: "desc" },
        take: HISTORY_LIMIT,
        select: { id: true, note: true, createdById: true, createdAt: true, value: true },
      });
      return (rows || []).map((row) => ({ id: row.id, note: row.note || null, createdById: row.createdById || null, createdAt: row.createdAt, summary: summaryOf(normalizeValue(row.value).words) }));
    } catch {
      return [];
    }
  };

  const forService = async (service = {}) => {
    const slug = checkSlug(service.id || service.slug);
    const builtIn = builtInServiceWords({ id: slug, name: service.name });
    const state = await settingFor(slug).get();
    const saved = state.isDefault ? [] : state.value.words;
    return {
      slug,
      words: saved.length ? saved : builtIn,
      builtIn,
      isDefault: !saved.length,
      updatedAt: state.updatedAt || null,
      history: await historyOf(slug),
    };
  };

  const save = async (service = {}, words, { userId = null, note = null } = {}) => {
    const slug = checkSlug(service.id || service.slug);
    const clean = cleanServiceWords(words);
    await settingFor(slug).save({ words: clean }, { userId, note: note || `Before a change to ${service.name || slug}` });
    cache = null;
    return forService({ ...service, id: slug });
  };

  const restore = async (service = {}, versionId, { userId = null } = {}) => {
    const slug = checkSlug(service.id || service.slug);
    if (!versionId) throw new SettingError("Choose a saved copy to restore.");
    await settingFor(slug).restore(String(versionId), { userId });
    cache = null;
    return forService({ ...service, id: slug });
  };

  const clearCache = () => {
    cache = null;
    for (const setting of settings.values()) setting.clearCache();
  };

  return { savedMap, attach, forService, save, restore, clearCache };
};

let shared = null;
/** The shared store on the real database (read lazily, so importing this file never connects). */
export const getServiceWordsStore = () => {
  if (!shared) shared = createServiceWordsStore({ getPrisma: realPrisma });
  return shared;
};
