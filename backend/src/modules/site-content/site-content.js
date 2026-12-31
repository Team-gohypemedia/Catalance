// Website content the team edits in Admin → Website content (round 4, E1): the homepage hero title and
// sub line, the "projects delivered" badge switch, the client testimonials, and the website chat style
// (how many questions Cata asks before the proposal, how many short lines per reply).
//
// Stored in the existing key-value table whatsapp_bot_settings (key "site_content"); no new table.
// Every save and restore first keeps a copy of the value it replaces in whatsapp_setting_versions
// (scope "site_content", ../whatsapp-agent/setting-versions.js) for History and Restore.
//
//   validateSiteContent(input)            → { value, errors: [{ field, message }] }   (strict: admin saves)
//   normalizeSiteContent(raw)             → value (lenient, never throws: what the website and chat read)
//   toPublicSiteContent(value, { deliveredCount }) → the homepage payload (no ids of admins, no hidden reviews)
//   createSiteContentStore({ prisma | getPrisma, versions?, cacheMs?, now?, logger? })
//     .read({ fresh? })          → value (never throws: the defaults when nothing is saved or the read fails)
//     .get()                     → { value, defaults, limits, isDefault, updatedAt, updatedById }
//     .set(input, { userId, note }) → the new state (throws SiteContentError 400 { errors } on bad input)
//     .history({ limit })        → [{ id, note, createdById, createdByName, createdAt }]
//     .restore(versionId, { userId }) → the new state
//   getSiteContentStore() / readSiteContent()   (lazy singleton with the real Prisma client)
//   currentChatStyle() / refreshChatStyle()     (the website chat's { maxQuestions, replyLines }, sync + async)

export const SITE_CONTENT_KEY = "site_content";
export const SITE_CONTENT_SCOPE = "site_content";

export const DEFAULT_HERO_TITLE = "We don't just find you experts. We get your work done. Or your money back.";
export const DEFAULT_HERO_SUBTITLE = "A dedicated project manager runs your project from start to finish.";
export const DEFAULT_CHAT_MAX_QUESTIONS = 3;
export const DEFAULT_CHAT_REPLY_LINES = 2;

export const SITE_CONTENT_LIMITS = Object.freeze({
  heroTitle: 160,
  heroSubtitle: 240,
  testimonials: 30,
  name: 80,
  role: 120,
  text: 600,
  photoUrl: 500,
  rating: { min: 1, max: 5 },
  maxQuestions: { min: 1, max: 10 },
  replyLines: { min: 1, max: 6 },
});

export const DEFAULT_SITE_CONTENT = Object.freeze({
  heroTitle: DEFAULT_HERO_TITLE,
  heroSubtitle: DEFAULT_HERO_SUBTITLE,
  // Off by default: the badge shows the real count of completed projects only when the team turns it on.
  showProjectsDelivered: false,
  // Empty on purpose: the team adds real client reviews; the homepage hides the section until then.
  testimonials: Object.freeze([]),
  chat: Object.freeze({ maxQuestions: DEFAULT_CHAT_MAX_QUESTIONS, replyLines: DEFAULT_CHAT_REPLY_LINES }),
});

export class SiteContentError extends Error {
  constructor(message, statusCode = 400, errors = []) {
    super(message);
    this.name = "SiteContentError";
    this.statusCode = statusCode;
    this.errors = errors;
  }
}

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const oneLine = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const multiLine = (value) =>
  String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const cloneDefaults = () => ({
  heroTitle: DEFAULT_SITE_CONTENT.heroTitle,
  heroSubtitle: DEFAULT_SITE_CONTENT.heroSubtitle,
  showProjectsDelivered: DEFAULT_SITE_CONTENT.showProjectsDelivered,
  testimonials: [],
  chat: { ...DEFAULT_SITE_CONTENT.chat },
});

/** A photo link the homepage may show: https/http, or a path on this site. Anything else is refused. */
export const isSafePhotoUrl = (value) => {
  const url = String(value ?? "").trim();
  if (!url) return false;
  if (url.length > SITE_CONTENT_LIMITS.photoUrl) return false;
  if (/^\/(?!\/)[^\s]*$/.test(url)) return true;
  try {
    const parsed = new URL(url);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && Boolean(parsed.hostname);
  } catch {
    return false;
  }
};

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const makeId = (index) => `t${Date.now().toString(36)}${index.toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const intOrNull = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isInteger(number) ? number : Number.NaN;
};

/**
 * Checks what the admin sent. Every field is optional (a missing one keeps its default), so a partial
 * body is fine. → { value, errors }; value is only meant to be saved when errors is empty.
 */
export const validateSiteContent = (input) => {
  const errors = [];
  const value = cloneDefaults();
  if (!isPlainObject(input)) {
    return { value, errors: [{ field: "value", message: "Send the website content as an object." }] };
  }

  if (input.heroTitle !== undefined) {
    const title = oneLine(input.heroTitle);
    if (!title) errors.push({ field: "heroTitle", message: "The hero title can't be empty." });
    else if (title.length > SITE_CONTENT_LIMITS.heroTitle) errors.push({ field: "heroTitle", message: `Keep the hero title under ${SITE_CONTENT_LIMITS.heroTitle} characters.` });
    else value.heroTitle = title;
  }

  if (input.heroSubtitle !== undefined) {
    const subtitle = oneLine(input.heroSubtitle);
    if (subtitle.length > SITE_CONTENT_LIMITS.heroSubtitle) errors.push({ field: "heroSubtitle", message: `Keep the sub line under ${SITE_CONTENT_LIMITS.heroSubtitle} characters.` });
    else value.heroSubtitle = subtitle;
  }

  if (input.showProjectsDelivered !== undefined) {
    if (typeof input.showProjectsDelivered !== "boolean") errors.push({ field: "showProjectsDelivered", message: "The projects-delivered switch must be on or off." });
    else value.showProjectsDelivered = input.showProjectsDelivered;
  }

  if (input.testimonials !== undefined) {
    if (!Array.isArray(input.testimonials)) {
      errors.push({ field: "testimonials", message: "Testimonials must be a list." });
    } else if (input.testimonials.length > SITE_CONTENT_LIMITS.testimonials) {
      errors.push({ field: "testimonials", message: `Keep at most ${SITE_CONTENT_LIMITS.testimonials} testimonials.` });
    } else {
      const seen = new Set();
      input.testimonials.forEach((raw, index) => {
        const where = `Testimonial ${index + 1}`;
        if (!isPlainObject(raw)) {
          errors.push({ field: `testimonials.${index}`, message: `${where}: not a testimonial.` });
          return;
        }
        const name = oneLine(raw.name);
        const role = oneLine(raw.role);
        const text = multiLine(raw.text);
        const photoUrl = String(raw.photoUrl ?? "").trim();
        const rating = intOrNull(raw.rating);
        if (!name) errors.push({ field: `testimonials.${index}.name`, message: `${where}: add the client's name.` });
        else if (name.length > SITE_CONTENT_LIMITS.name) errors.push({ field: `testimonials.${index}.name`, message: `${where}: keep the name under ${SITE_CONTENT_LIMITS.name} characters.` });
        if (role.length > SITE_CONTENT_LIMITS.role) errors.push({ field: `testimonials.${index}.role`, message: `${where}: keep the role / company under ${SITE_CONTENT_LIMITS.role} characters.` });
        if (!text) errors.push({ field: `testimonials.${index}.text`, message: `${where}: add what the client said.` });
        else if (text.length > SITE_CONTENT_LIMITS.text) errors.push({ field: `testimonials.${index}.text`, message: `${where}: keep the review under ${SITE_CONTENT_LIMITS.text} characters.` });
        if (photoUrl && !isSafePhotoUrl(photoUrl)) errors.push({ field: `testimonials.${index}.photoUrl`, message: `${where}: the photo must be a full https:// link (or leave it empty).` });
        if (rating !== null && (Number.isNaN(rating) || rating < SITE_CONTENT_LIMITS.rating.min || rating > SITE_CONTENT_LIMITS.rating.max)) {
          errors.push({ field: `testimonials.${index}.rating`, message: `${where}: the rating must be a whole number from 1 to 5 (or empty).` });
        }
        let id = String(raw.id ?? "").trim();
        if (!ID_RE.test(id) || seen.has(id)) id = makeId(index);
        seen.add(id);
        value.testimonials.push({
          id,
          name,
          role,
          text,
          photoUrl: photoUrl || "",
          rating: Number.isInteger(rating) ? rating : null,
          visible: raw.visible !== false,
        });
      });
    }
  }

  if (input.chat !== undefined) {
    if (!isPlainObject(input.chat)) {
      errors.push({ field: "chat", message: "The website chat settings must be an object." });
    } else {
      if (input.chat.maxQuestions !== undefined) {
        const max = intOrNull(input.chat.maxQuestions);
        const { min: lo, max: hi } = SITE_CONTENT_LIMITS.maxQuestions;
        if (max === null) value.chat.maxQuestions = null; // no limit
        else if (Number.isNaN(max) || max < lo || max > hi) errors.push({ field: "chat.maxQuestions", message: `Max questions must be a whole number from ${lo} to ${hi} (or empty for no limit).` });
        else value.chat.maxQuestions = max;
      }
      if (input.chat.replyLines !== undefined) {
        const lines = intOrNull(input.chat.replyLines);
        const { min: lo, max: hi } = SITE_CONTENT_LIMITS.replyLines;
        if (lines === null || Number.isNaN(lines) || lines < lo || lines > hi) errors.push({ field: "chat.replyLines", message: `Reply length must be a whole number of lines from ${lo} to ${hi}.` });
        else value.chat.replyLines = lines;
      }
    }
  }

  return { value, errors };
};

/** What the website and the chat read: the stored value with every bad or missing part replaced by its default. */
export const normalizeSiteContent = (raw) => {
  if (!isPlainObject(raw)) return cloneDefaults();
  const value = cloneDefaults();
  const field = (name, input) => {
    const { value: checked, errors } = validateSiteContent({ [name]: input });
    return errors.length ? undefined : checked[name];
  };
  for (const name of ["heroTitle", "heroSubtitle", "showProjectsDelivered"]) {
    if (raw[name] === undefined) continue;
    const checked = field(name, raw[name]);
    if (checked !== undefined) value[name] = checked;
  }
  if (Array.isArray(raw.testimonials)) {
    value.testimonials = raw.testimonials
      .slice(0, SITE_CONTENT_LIMITS.testimonials)
      .map((entry) => {
        const { value: checked, errors } = validateSiteContent({ testimonials: [entry] });
        return errors.length ? null : checked.testimonials[0];
      })
      .filter(Boolean);
  }
  if (isPlainObject(raw.chat)) {
    for (const name of ["maxQuestions", "replyLines"]) {
      if (raw.chat[name] === undefined) continue;
      const { value: checked, errors } = validateSiteContent({ chat: { [name]: raw.chat[name] } });
      if (!errors.length) value.chat[name] = checked.chat[name];
    }
  }
  return value;
};

/** The homepage payload: hero texts, the badge (count only when switched on) and the visible reviews. */
export const toPublicSiteContent = (rawValue, { deliveredCount = null } = {}) => {
  const value = normalizeSiteContent(rawValue);
  const count = Number.isInteger(deliveredCount) && deliveredCount > 0 ? deliveredCount : null;
  return {
    heroTitle: value.heroTitle,
    heroSubtitle: value.heroSubtitle,
    projectsDelivered: { show: Boolean(value.showProjectsDelivered && count), count: value.showProjectsDelivered ? count : null },
    testimonials: value.testimonials
      .filter((entry) => entry.visible)
      .map(({ id, name, role, text, photoUrl, rating }) => ({ id, name, role, text, photoUrl: photoUrl || null, rating })),
  };
};

const cleanNote = (note) => {
  const text = oneLine(note);
  return text ? text.slice(0, 160) : "";
};

const defaultVersions = {
  save: async (entry) => (await import("../whatsapp-agent/setting-versions.js")).saveSettingVersion(entry),
  list: async (scope, options) => (await import("../whatsapp-agent/setting-versions.js")).listSettingVersions(scope, options),
  get: async (id) => (await import("../whatsapp-agent/setting-versions.js")).getSettingVersion(id),
};

export const createSiteContentStore = ({
  prisma = null,
  getPrisma = null,
  versions = defaultVersions,
  cacheMs = 30_000,
  now = () => Date.now(),
  logger = console,
} = {}) => {
  let cache = null; // { row, at }

  const client = async () => {
    const resolved = getPrisma ? await getPrisma() : prisma;
    if (!resolved?.whatsAppBotSetting) throw new SiteContentError("Settings are not available on this server right now.", 503);
    return resolved;
  };

  const loadRow = async ({ fresh = false } = {}) => {
    if (!fresh && cache && now() - cache.at < cacheMs) return cache.row;
    const db = await client();
    const row = (await db.whatsAppBotSetting.findUnique({ where: { key: SITE_CONTENT_KEY } })) || null;
    cache = { row, at: now() };
    return row;
  };

  const toState = (row) => ({
    value: normalizeSiteContent(row?.value),
    defaults: cloneDefaults(),
    limits: SITE_CONTENT_LIMITS,
    isDefault: !row,
    updatedAt: row?.updatedAt || null,
    updatedById: row?.updatedById || null,
  });

  const read = async ({ fresh = false } = {}) => {
    try {
      return normalizeSiteContent((await loadRow({ fresh }))?.value);
    } catch (error) {
      logger?.warn?.(`[site-content] could not read the website content, using ${cache ? "the last read" : "the defaults"}: ${error?.message || error}`);
      return normalizeSiteContent(cache?.row?.value);
    }
  };

  const get = async () => toState(await loadRow({ fresh: true }));

  const keepCopy = async (currentValue, note, userId) => {
    try {
      await versions.save({ scope: SITE_CONTENT_SCOPE, value: currentValue, note, userId });
    } catch (error) {
      // A copy only: the admin's change still goes through (setting-versions.js logs its own failures).
      logger?.warn?.(`[site-content] could not keep a history copy: ${error?.message || error}`);
    }
  };

  const write = async (value, { userId = null, note = "", copyNote = "" } = {}) => {
    const db = await client();
    const before = toState(await db.whatsAppBotSetting.findUnique({ where: { key: SITE_CONTENT_KEY } }));
    await keepCopy(before.value, copyNote || (before.isDefault ? "Defaults before the first change" : `Before: ${note || "a change"}`), userId);
    await db.whatsAppBotSetting.upsert({
      where: { key: SITE_CONTENT_KEY },
      create: { key: SITE_CONTENT_KEY, value, updatedById: userId || null },
      update: { value, updatedById: userId || null },
    });
    cache = null;
    chatStyleCache = null;
    return get();
  };

  const set = async (input, { userId = null, note = "" } = {}) => {
    const { value, errors } = validateSiteContent(input);
    if (errors.length) throw new SiteContentError(errors[0].message, 400, errors);
    return write(value, { userId, note: cleanNote(note) || "Saved from Admin → Website content" });
  };

  const history = async ({ limit = 20 } = {}) => {
    const rows = await versions.list(SITE_CONTENT_SCOPE, { limit });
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
    if (!row || row.scope !== SITE_CONTENT_SCOPE) throw new SiteContentError("That saved version was not found.", 404);
    const when = row.createdAt ? new Date(row.createdAt).toISOString().slice(0, 10) : "";
    const label = `Restored the copy${when ? ` from ${when}` : ""}`;
    return write(normalizeSiteContent(row.value), { userId, note: label, copyNote: `Before: ${label}` });
  };

  const clearCache = () => {
    cache = null;
  };

  return { read, get, set, history, restore, clearCache };
};

let singleton = null;
/** Store with the real Prisma client (loaded on first use, so importing this file is free). */
export const getSiteContentStore = () => {
  if (!singleton) {
    singleton = createSiteContentStore({ getPrisma: async () => (await import("../../lib/prisma.js")).prisma });
  }
  return singleton;
};

/** The website content now (the defaults when nothing is saved or the read fails). Never throws. */
export const readSiteContent = async (options) => getSiteContentStore().read(options);

// ---------------------------------------------------------------- website chat style
// The guest chat builds its prompts synchronously, so it reads the last known style here and refreshes
// it (cached 30 s) at the start of each chat request.
const CHAT_STYLE_MS = 30_000;
let chatStyleCache = null; // { style, at }

const toChatStyle = (value) => ({
  maxQuestions: value?.chat?.maxQuestions === null ? null : value?.chat?.maxQuestions ?? DEFAULT_CHAT_MAX_QUESTIONS,
  replyLines: value?.chat?.replyLines ?? DEFAULT_CHAT_REPLY_LINES,
});

/** { maxQuestions (null = no limit), replyLines }: the last style read (the defaults before the first read). */
export const currentChatStyle = () => (chatStyleCache ? { ...chatStyleCache.style } : toChatStyle(DEFAULT_SITE_CONTENT));

/** Reads the style again when the copy is older than 30 seconds. Never throws. */
export const refreshChatStyle = async ({ read = readSiteContent, force = false } = {}) => {
  if (!force && chatStyleCache && Date.now() - chatStyleCache.at < CHAT_STYLE_MS) return currentChatStyle();
  try {
    chatStyleCache = { style: toChatStyle(await read()), at: Date.now() };
  } catch {
    chatStyleCache = { style: currentChatStyle(), at: Date.now() };
  }
  return currentChatStyle();
};

/** Tests only: forget the cached chat style. */
export const resetChatStyleCache = () => {
  chatStyleCache = null;
};
