// Round 8 (B3, senior's "Catalance launch: final fix list", 2 Jan 2027, 3.7 and section 7): "Bot texts: flag
// Hinglish and Hindi texts that are older than their English text; edit them side by side."
// Pure helpers shared by the server (backend/src/modules/whatsapp-agent/brain/message-dates.js: the dates are
// stamped when the training is saved) and Admin → WhatsApp Bot Control → Messages (the "Translations to update"
// filter). No imports, no I/O.
//
// The bot's texts live in the training content: content.messages[key] (English), content.messages["hinglish:<key>"]
// and content.messages["hi:<key>"] (the team's own Hinglish and Hindi). content.messageDates[<same keys>] holds
// when each one was last changed (ISO time), kept in the saved content itself (no new table). Dates start with
// round 8: a text changed before then has no date.
//
//   stampMessageDates({ before, after, dates, claimed, now }) → the new dates: every text that changed gets
//       `now`; a "Still right" the editor sends (claimed, Hinglish / Hindi keys only) is kept when it is newer
//       than the stored date, never later than now.
//   cleanMessageDates(value, isKnownKey?) → { key: ISO time } with only valid keys and dates
//   translationState(entry, lang, messages, dates) → null (up to date) | "older" | "no_date" | "old_builtin"
//   translationsToUpdate({ catalog, messages, dates }) → [{ key, label, group, langs: { hinglish, hi } }]
//   TRANSLATION_STATE_TEXT[state] → the plain words the admin page shows
//
// The rule, in plain words:
//   - "older": the team changed the English text after this Hinglish / Hindi text was last changed.
//   - "old_builtin": the team changed the English text, but Hinglish / Hindi chats still get the built-in
//     translation of the old English text.
//   - "no_date": both the English text and this translation were changed before dates were kept, so which one
//     is newer is not known: check it once ("Still right" or edit it) and the date starts from then.

export const TRANSLATION_LANGS = Object.freeze(["hinglish", "hi"]);
const LANG_KEY_RE = /^(hinglish|hi):(.+)$/;

const has = (source, key) => Boolean(source) && Object.prototype.hasOwnProperty.call(source, key);
const timeOf = (value) => {
  const ms = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : value instanceof Date ? value.getTime() : NaN;
  return Number.isFinite(ms) ? ms : 0;
};
const isoOf = (ms) => new Date(ms).toISOString();

/** "hinglish:menu.btn_new" → { lang: "hinglish", key: "menu.btn_new" }; a plain key → { lang: "en", key }. */
export const splitTextKey = (raw) => {
  const match = LANG_KEY_RE.exec(String(raw ?? ""));
  return match ? { lang: match[1], key: match[2] } : { lang: "en", key: String(raw ?? "") };
};

/** The dates kept: known keys only (isKnownKey(baseKey) when given), valid times, as ISO strings. */
export const cleanMessageDates = (value, isKnownKey = null) => {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [key, raw] of Object.entries(value)) {
    const { key: baseKey } = splitTextKey(key);
    if (!baseKey || key.length > 120) continue;
    if (typeof isKnownKey === "function" && !isKnownKey(baseKey)) continue;
    const ms = timeOf(raw);
    if (ms > 0) out[key] = isoOf(ms);
  }
  return out;
};

/**
 * The dates after a save. before / after: the stored texts before and after (content.messages, as the server
 * keeps them); dates: the stored dates; claimed: the dates the editor sent (only a newer Hinglish / Hindi date
 * counts: the team checked that translation, "Still right"); now: the save time (ISO or ms).
 */
export const stampMessageDates = ({ before = {}, after = {}, dates = {}, claimed = {}, now = Date.now() } = {}) => {
  const nowMs = timeOf(now) || Date.now();
  const out = cleanMessageDates(dates);
  for (const [key, raw] of Object.entries(claimed && typeof claimed === "object" ? claimed : {})) {
    if (!LANG_KEY_RE.test(key)) continue;
    const at = Math.min(timeOf(raw), nowMs);
    if (at > 0 && at > timeOf(out[key])) out[key] = isoOf(at);
  }
  const oldTexts = before && typeof before === "object" ? before : {};
  const newTexts = after && typeof after === "object" ? after : {};
  for (const key of new Set([...Object.keys(oldTexts), ...Object.keys(newTexts)])) {
    const was = has(oldTexts, key) ? String(oldTexts[key]) : null;
    const is = has(newTexts, key) ? String(newTexts[key]) : null;
    if (was !== is) out[key] = isoOf(nowMs);
  }
  return out;
};

/**
 * One translation of one text. entry: a catalog entry { key, optional?, hinglish?, hi? } (hinglish / hi: the
 * built-in translation, "" when there is none). messages / dates: the content's. → null when it is up to date.
 */
export const translationState = (entry, lang, messages = {}, dates = {}) => {
  if (!entry?.key || !TRANSLATION_LANGS.includes(lang)) return null;
  const key = entry.key;
  const localKey = `${lang}:${key}`;
  const text = (k) => (has(messages, k) && typeof messages[k] === "string" ? messages[k] : null);
  const english = text(key);
  // An emptied translation means "the built-in one" (only an optional text can be emptied to hide it).
  const localText = text(localKey);
  const local = localText !== null && (localText.trim() || entry.optional) ? localText : null;
  // An optional text the team emptied is left out in every language; an emptied optional translation too.
  if ((english !== null && !english.trim() && entry.optional) || (local !== null && !local.trim())) return null;
  const englishOwn = english !== null && english.trim() !== "";
  const englishAt = timeOf(dates?.[key]);
  const localAt = timeOf(dates?.[localKey]);
  // The English text is the built-in one and the team never changed it since dates began: nothing is older.
  if (!englishOwn && !englishAt) return null;
  if (local !== null) {
    if (englishAt) return localAt >= englishAt ? null : "older";
    // The English text was changed before dates were kept.
    return localAt || !englishOwn ? null : "no_date";
  }
  // No team translation: the chat gets the built-in translation, else the team's English text.
  if (!String(entry[lang] || "").trim() || !englishOwn) return null;
  if (localAt && (!englishAt || localAt >= englishAt)) return null; // checked ("Still right") after the English change
  return "old_builtin";
};

/** The texts with a Hinglish or Hindi text to update, in catalog order. */
export const translationsToUpdate = ({ catalog = [], messages = {}, dates = {} } = {}) => {
  const out = [];
  for (const entry of Array.isArray(catalog) ? catalog : []) {
    const langs = {};
    for (const lang of TRANSLATION_LANGS) langs[lang] = translationState(entry, lang, messages, dates);
    if (TRANSLATION_LANGS.some((lang) => langs[lang])) out.push({ key: entry.key, label: entry.label || entry.key, group: entry.group || null, langs });
  }
  return out;
};

/** The plain words for each state (Admin → Messages → Translations to update). */
export const TRANSLATION_STATE_TEXT = Object.freeze({
  older: "Older than the English text",
  old_builtin: "Old built-in text",
  no_date: "Changed before dates were kept: please check",
});
