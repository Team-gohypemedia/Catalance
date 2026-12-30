// The Sales Bot's texts and settings from Admin → WhatsApp Bot Control (the "sales.*" Messages in
// sales-messages.js, and Settings → Experts). Pure helpers plus two readers that never throw.
//
//   salesBuiltIn(key, language)                        → the built-in template ("" for an unknown key)
//   adminTemplate(botT, key)                           → the admin's template for a key, or null (built in)
//   salesText(botT, key, language, vars, fallback?)    → the admin's text filled in, else fallback() (else built in)
//   salesLabel(botT, key, language, vars, fallback?)   → the same for a button (≤ 20 characters)
//   createBotTextsReader({ getLive, createTexts })     → async (lang) → Bot Control t, or null
//   createBotSettingsReader({ getLive })               → async () → { expertsMaxShown } (default 3, at most 5)
//   withBotTextsScope(t, work) / currentBotTexts()     → the t of the operation running now (sales-flow sets it)
//
// botT is a Bot Control t(key, vars) (brain/messages.js createTexts: turn.t in a turn, getBotTexts(lang)
// outside one). An admin's text applies to every language (as in Bot Control); a key whose text is still
// a built-in one (in any language) keeps the Sales Bot's own words, so Hindi and Hinglish stay as they are.
// Admin texts are filled like answers.js texts ({plan} = the payment plan, {service} = the service name).

import { AsyncLocalStorage } from "node:async_hooks";
import { MAX_BUTTON_TITLE, fillAnswerTemplate } from "./answers.js";
import { SALES_MESSAGES, SALES_TRANSLATIONS } from "./sales-messages.js";

const BY_KEY = new Map(SALES_MESSAGES.map((entry) => [entry.key, entry]));
const LANGS = Object.freeze(["en", "hi", "hinglish"]);
const langOf = (language) => (language === "hi" || language === "hinglish" ? language : "en");
const DEFAULT_MAX_EXPERTS = 3;
const MAX_EXPERT_CARDS = 5; // one WhatsApp message per card: never more than 5 at once

export const isSalesKey = (key) => BY_KEY.has(key);

// The Bot Control t of the operation running now (a turn, onPaid, ...), so every part (sales-flow, handoff)
// uses the admin's words without passing them around.
const SCOPE = new AsyncLocalStorage();
/** Runs work() with `t` as the current Bot Control texts (a scope already open is kept). */
export const withBotTextsScope = (t, work) => (SCOPE.getStore() ? work() : SCOPE.run({ t: typeof t === "function" ? t : null }, work));
/** The current Bot Control t, or null (no scope, or built-in texts only). */
export const currentBotTexts = () => SCOPE.getStore()?.t || null;
/** True inside withBotTextsScope. */
export const inBotTextsScope = () => Boolean(SCOPE.getStore());

/** The built-in template of a "sales.*" key in the language (English when there is no translation). */
export const salesBuiltIn = (key, language = "en") => {
  const entry = BY_KEY.get(key);
  if (!entry) return "";
  const lang = langOf(language);
  const translated = lang === "en" ? null : SALES_TRANSLATIONS[lang]?.[key];
  return typeof translated === "string" ? translated : entry.text;
};

/** The admin's template for `key` (a changed Bot Control text), or null when the text is a built-in one. */
export const adminTemplate = (botT, key) => {
  if (typeof botT !== "function" || !BY_KEY.has(key)) return null;
  let raw;
  try {
    raw = botT(key, {});
  } catch {
    return null;
  }
  if (typeof raw !== "string" || !raw.trim() || raw === key) return null;
  if (LANGS.some((lang) => raw === salesBuiltIn(key, lang))) return null;
  return raw;
};

/** Empty "• " lines, and a trailing ":" on a "• " line, left by empty placeholders are dropped. */
const tidy = (text) =>
  String(text ?? "")
    .split("\n")
    .map((line) => (/^[ \t]*[•*]/.test(line) ? line.replace(/[ \t]*[:：][ \t]*$/, "") : line).replace(/[ \t]+$/, ""))
    .filter((line) => !/^[ \t]*[•*][ \t]*$/.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** The admin's text for a "sales.*" key filled in; else fallback() (the code's own words); else the built-in one. */
export const salesText = (botT, key, language = "en", vars = {}, fallback = null) => {
  const template = adminTemplate(botT, key);
  if (template !== null) {
    const text = tidy(fillAnswerTemplate(template, langOf(language), vars));
    if (text) return text;
  }
  if (typeof fallback === "function") {
    const value = fallback();
    if (typeof value === "string" && value.trim()) return value;
  }
  return tidy(fillAnswerTemplate(salesBuiltIn(key, language), langOf(language), vars));
};

/** salesText for a button: ≤ 20 characters (cut with …). */
export const salesLabel = (botT, key, language = "en", vars = {}, fallback = null) => {
  const text = salesText(botT, key, language, vars, fallback).replace(/\s+/g, " ").trim();
  return text.length <= MAX_BUTTON_TITLE ? text : `${text.slice(0, MAX_BUTTON_TITLE - 1).trimEnd()}…`;
};

/**
 * async (lang) → the Bot Control t for texts outside a turn (onPaid, follow-ups, receipt, ...).
 * getLive() → the live training content (brain/store.js getLiveBrain); createTexts from brain/messages.js.
 * No training or any error → the built-in texts (createTexts({})), or null without createTexts.
 */
export const createBotTextsReader = ({ getLive = null, createTexts = null, logger = null } = {}) => async (lang = "en") => {
  let content = null;
  try {
    content = typeof getLive === "function" ? await getLive() : null;
  } catch (error) {
    logger?.warn?.("[WhatsApp Sales] Bot Control texts unavailable:", error?.message || error);
    content = null;
  }
  try {
    const make = typeof createTexts === "function" ? createTexts : null;
    if (!make) return null;
    const overrides = content?.messages && typeof content.messages === "object" ? content.messages : {};
    return make(overrides, langOf(lang));
  } catch {
    return null;
  }
};

/** How many expert cards the Sales Bot shows: Bot Control Settings → Experts → max shown (default 3, at most 5). */
export const expertsMaxShownOf = (content) => {
  const raw = content?.settings?.experts?.maxShown;
  const count = Number(raw);
  if (raw === undefined || raw === null || raw === "" || !Number.isInteger(count) || count < 1) return DEFAULT_MAX_EXPERTS;
  return Math.min(count, MAX_EXPERT_CARDS);
};

/** async () → { expertsMaxShown }; never throws (default 3). */
export const createBotSettingsReader = ({ getLive = null } = {}) => async () => {
  try {
    const content = typeof getLive === "function" ? await getLive() : null;
    return { expertsMaxShown: expertsMaxShownOf(content) };
  } catch {
    return { expertsMaxShown: DEFAULT_MAX_EXPERTS };
  }
};

/** The real readers (lazy imports, so tests and the preview never load Prisma). */
export const createLiveBotReaders = ({ logger = null } = {}) => {
  const getLive = async () => (await import("../brain/store.js")).getLiveBrain();
  let createTexts = null;
  const texts = async (lang = "en") => {
    try {
      if (!createTexts) createTexts = (await import("../brain/messages.js")).createTexts;
    } catch {
      return null;
    }
    return createBotTextsReader({ getLive, createTexts, logger })(lang);
  };
  return { getBotTexts: texts, getBotSettings: createBotSettingsReader({ getLive }) };
};
