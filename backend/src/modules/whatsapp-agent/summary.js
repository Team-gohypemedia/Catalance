// The short project summary the client sees before the proposal (senior's 31 Dec list, 1.9): at most
// 4 lines in the chat's language. The service with every feature the client named, the price range,
// the timeline, and the budget only when the client named one. Never a copy of their first message,
// never "Other details", never a name (a WhatsApp profile name is not a client name).
//
//   shortSummaryLines({ state, service, row, language, t?, onlyRowTime?, title? }) → ["*Website*: online orders, menu", "Price: …", …]
//     round 8 (B3, 3.5): with `title` (the price card) the first line is the project's clean name
//     ("*Website Development for Smile Studio Dental*", Messages → summary.title), never the raw answers.
//   summaryFeatures(state)                                    → ["Online orders", "8 posts", "3D Walkthrough", …]
//   localTimeline("2 to 3 weeks", "hinglish")                 → "2 se 3 hafte" ("Starts in 3 days" → "3 din mein shuru")
//   splitItems("Meta (Facebook, Instagram), 8 posts")         → ["Meta (Facebook, Instagram)", "8 posts"] (round 6)
//   stripListMarker("2. 3D Walkthrough")                      → "3D Walkthrough" (round 6)
//
// state: the project draft (turn.session.draft) or the session itself (its draft is used).
// row: a price-table row (Admin → Sales Bot → Prices) or a pricing-answers.js priceFor() result.
// t: Bot Control texts (turn.t) so the team's words are used (Messages → Review and proposal →
// "Summary: …"); without it the built-in texts of `language`.
// Pure helpers, no I/O. Used by the one-price card (agent.js, the review / proposal step).

import { createTexts } from "./brain/messages.js";
import { GST_RATE } from "./sales/constants.js";
import { formatRange, formatRupees } from "./sales/pricing.js";
import { BUSINESS_NAME_HINT_RE, isAdSpendQuestion, isPersonNameQuestion, isTimelineQuestion } from "./question-flow.js";
import { cleanFeatureText, tidyFeatures } from "./included-items.js"; // round 8 (B3)

export const MAX_SUMMARY_LINES = 4;
const MAX_FEATURES = 20;
const FEATURES_CHARS = 260;

const LANGS = new Set(["en", "hinglish", "hi"]);
const langOf = (language) => (LANGS.has(language) ? language : "en");
const oneLine = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const clampLine = (text, max) => (text.length > max ? `${text.slice(0, max - 1).replace(/[\s,]+$/, "")}…` : text);

// Items of the checklist that are not features: the description, notes for the expert, budget, timeline.
const NOT_FEATURE_IDS = new Set(["__details", "__extra", "__budget", "__timeline"]);
// A question about what the work includes: features, pages, platforms, content types, deliverables.
const FEATURE_QUESTION_RE =
  /feature|function|page|section|module|integration|deliverable|platform|channel|include|add[- ]?on|type of (content|video|post|design|app|website)|content type|post type|which (services?|tools?|apps?|items?)|what (do|would) you (need|want)|what should (it|the \w+) (have|do)/i;
// Answers that name nothing ("Other", "Not sure", "Skip").
const EMPTY_PART_RE = /^(none|no|yes|other|others|n\/?a|na|not sure|dont know|don't know|skip|skipped|nothing|koi nahi|pata nahi|-+)$/i;
const BUDGET_SLUG_RE = /budget|price|cost|investment/i;
// Round 6 (R5): a question about a count ("How many posts a month?") or a language: its answer is a
// detail the client named ("8 posts", "Hindi"), so it goes in the summary and "What's included".
const COUNT_QUESTION_RE = /\bhow many\b|\bhow much (?:content|work)\b|\bnumber of\b|\bkit(?:ne|ni)\b|कितने|कितनी|\bquantity\b/i;
const COUNT_SLUG_RE = /(?:^|_)(?:count|number|qty|quantity|per_month|posts|pages|products|videos|reels|designs|articles)(?:_|$)/i;
const LANGUAGE_QUESTION_RE = /\blanguages?\b|\bbhasha\b|भाषा/i;
const BARE_COUNT_RE = /^\d+(?:\s*(?:to|se|-|–)\s*\d+)?\+?$/i;
// round 8 (B3): "Less than 20", "More than 50", "20 se kam" get the question's noun too ("Less than 20 products").
const RANGE_COUNT_RE = /^(?:less than|fewer than|under|below|up ?to|upto|more than|over|above|at least|around|about)\s+\d+\+?$|^\d+\s*se\s+(?:kam|zyada|jyada|adhik)$/i;
const COUNT_NOUN_RE = /\b(?:how many|number of|kit(?:ne|ni))\s+([a-z][a-z-]{2,20})\b/i;
// Counts the client wrote in their own message ("8 posts a month", "5 pages", "20 products").
const COUNT_PHRASE_RE = /(?<![\p{L}\p{N}])(\d{1,4})\s*(posts?|reels?|stories|pages?|products?|videos?|designs?|articles?|blogs?|screens?|keywords?|banners?|languages?)(?![\p{L}\p{N}])/giu;
/** "8 posts a month" → "8 post": two items with the same count of the same thing are one detail. */
const countKey = (text) => {
  const match = String(text || "").match(/(\d{1,4})\s*([a-z]+)/i);
  return match ? `${match[1]} ${match[2].toLowerCase().replace(/(?:es|s)$/, "")}` : null;
};

/**
 * Round 6 (R5): a list marker ("1. ", "2) ", "- ", "• ") goes; digits that belong to the item stay
 * ("3D Walkthrough", "8 posts", "5 pages"). The old /^[-*•\d.)\s]+/ ate them ("D Walkthrough").
 */
export const stripListMarker = (value) =>
  oneLine(value)
    .replace(/^(?:[-*•]+\s*|\d{1,2}[.)]\s+)+/, "")
    .trim();

// Separators inside brackets are hidden while splitting, so "Meta (Facebook, Instagram)" stays one item.
const HIDDEN = { ",": "\uE000", ";": "\uE001", "\n": "\uE002", " ": "\uE003" };
const SHOWN = Object.fromEntries(Object.entries(HIDDEN).map(([plain, hidden]) => [hidden, plain]));
const hideInBrackets = (text) => {
  let depth = 0;
  let out = "";
  for (const ch of String(text ?? "")) {
    if ("([{".includes(ch)) depth += 1;
    else if (")]}".includes(ch)) depth = Math.max(0, depth - 1);
    out += depth > 0 && HIDDEN[ch] ? HIDDEN[ch] : ch;
  }
  return out;
};
const showHidden = (text) => text.replace(/[\uE000-\uE003]/g, (ch) => SHOWN[ch]);

/**
 * Round 6 (R5): the items of a list answer, split on commas, semicolons, new lines and "and" / "aur" /
 * "और", never inside brackets: "Meta (Facebook, Instagram), 8 posts" → ["Meta (Facebook, Instagram)", "8 posts"].
 * { words: false } splits on the punctuation only.
 */
export const splitItems = (value, { words = true } = {}) => {
  // A comma between digits ("₹5,000") is not a separator.
  const separator = words ? /\s*(?:(?<!\d),|,(?!\d)|[;\n])\s*|\s+(?:and|aur|और)\s+/i : /\s*(?:(?<!\d),|,(?!\d)|[;\n])\s*/;
  return hideInBrackets(value)
    .split(separator)
    .map((part) => showHidden(part).trim())
    .filter(Boolean);
};

/** "8" to "How many posts do you need?" → "8 posts"; any other answer stays as the client gave it. */
const withCountNoun = (answer, questionText) => {
  const value = oneLine(answer);
  if (!BARE_COUNT_RE.test(value) && !RANGE_COUNT_RE.test(value)) return value;
  const noun = String(questionText || "").match(COUNT_NOUN_RE)?.[1];
  return noun ? `${value} ${noun.toLowerCase()}` : value;
};

/** The project draft inside whatever was passed (a draft, or a session holding one). */
const draftOf = (state) => {
  if (!state || typeof state !== "object") return {};
  if (state.draft && typeof state.draft === "object" && !state.serviceKey && !state.flow) return state.draft;
  return state;
};

/**
 * Every feature the client named, in their order, without repeats: the features they listed in their
 * description, and the answers to multi-select questions (all of them), to questions about what the
 * work includes, and (round 6) to count and language questions ("8 posts", "Hindi"). Names, business
 * names, the budget, the timeline and notes are never features. Digits in an item and commas inside
 * brackets are kept ("3D Walkthrough", "Meta (Facebook, Instagram)").
 */
export const summaryFeatures = (state) => {
  const draft = draftOf(state);
  const out = [];
  const seen = new Set();
  const addOne = (raw) => {
    const text = stripListMarker(raw).replace(/[.;:]+$/, ""); // round 6 (R5): never "D Walkthrough"
    const key = text.toLowerCase();
    if (!text || text.length < 2 || text.length > 80 || EMPTY_PART_RE.test(key) || seen.has(key)) return;
    seen.add(key);
    out.push(text);
  };
  // round 8 (B3, 3.4): a raw answer ("it is a clinic. I want online appointment booking") gives only the
  // features in it ("Online appointment booking"); a plain item stays as the client gave it.
  const add = (raw) => cleanFeatureText(stripListMarker(raw)).forEach(addOne);
  for (const feature of Array.isArray(draft.features) ? draft.features : []) add(feature);
  for (const [slug, entry] of Object.entries(draft.flow?.answers || {})) {
    if (!entry || entry.a === null || entry.a === undefined || entry.budgetSkip || entry.hidden || NOT_FEATURE_IDS.has(slug)) continue;
    const question = { slug, text: String(entry.q || ""), type: "input" };
    if (isPersonNameQuestion(question) || BUSINESS_NAME_HINT_RE.test(question.text) || isTimelineQuestion(question)) continue;
    if (BUDGET_SLUG_RE.test(slug) || /\bbudget\b/i.test(question.text) || isAdSpendQuestion(question)) continue;
    const about = `${slug.replace(/_/g, " ")} ${question.text}`;
    const count = COUNT_QUESTION_RE.test(question.text) || COUNT_SLUG_RE.test(slug);
    if (!entry.multi && !count && !FEATURE_QUESTION_RE.test(about) && !LANGUAGE_QUESTION_RE.test(about)) continue;
    // Round 6 (R5): never split inside brackets; a bare count gets the question's noun ("8" → "8 posts").
    splitItems(String(entry.a)).forEach((part) => add(count ? withCountNoun(part, question.text) : part));
  }
  // Round 6 (R5): a count the client wrote in their first message or description ("8 posts") is a detail
  // too, unless an answer already has the same count of the same thing.
  const counted = new Set(out.map(countKey).filter(Boolean));
  for (const source of [draft.seed, draft.description]) {
    for (const match of String(source || "").matchAll(COUNT_PHRASE_RE)) {
      const phrase = `${match[1]} ${match[2]}`;
      const key = countKey(phrase);
      if (counted.has(key)) continue;
      counted.add(key);
      add(phrase);
    }
  }
  // round 8 (B3, 3.4): said once, never contradicting itself ("20 to 50 products" next to "200 products").
  return tidyFeatures(out).slice(0, MAX_FEATURES);
};

// "2 to 3 weeks" → "2 se 3 hafte" / "2 से 3 हफ्ते"; the bot's own timeline words in the chat's language.
const UNIT_WORDS = {
  hinglish: { day: "din", days: "din", week: "hafta", weeks: "hafte", month: "mahina", months: "mahine", year: "saal", years: "saal", to: "se" },
  hi: { day: "दिन", days: "दिन", week: "हफ्ता", weeks: "हफ्ते", month: "महीना", months: "महीने", year: "साल", years: "साल", to: "से" },
};
const FIXED_TIMELINES = {
  flexible: { hinglish: "Koi jaldi nahi", hi: "कोई जल्दी नहीं" },
  "as soon as possible": { hinglish: "Jitna jaldi ho sake", hi: "जितनी जल्दी हो सके" },
  "by next week": { hinglish: "Agle hafte tak", hi: "अगले हफ्ते तक" },
  "by next month": { hinglish: "Agle mahine tak", hi: "अगले महीने तक" },
  "this week": { hinglish: "Isi hafte", hi: "इसी हफ्ते" },
  "this month": { hinglish: "Isi mahine", hi: "इसी महीने" },
};

// Round 6 (R5): the price table's other usual times ("Starts in 3 days", "Live in 2 days", "Results in
// 2 to 3 months", "Same or next day", "Ongoing") in Hinglish and Hindi too.
Object.assign(FIXED_TIMELINES, {
  "same or next day": { hinglish: "Usi din ya agle din", hi: "उसी दिन या अगले दिन" },
  "same day": { hinglish: "Usi din", hi: "उसी दिन" },
  "next day": { hinglish: "Agle din", hi: "अगले दिन" },
  ongoing: { hinglish: "Lagaataar", hi: "लगातार" },
});
const DURATION_RE = /^(?:about |around |usually )?(\d+)(?:\s*(?:to|-|–)\s*(\d+))? (days?|weeks?|months?|years?)$/i;
const TIME_PHRASES = [
  [/^starts? in (.+)$/i, { hinglish: (d) => `${d} mein shuru`, hi: (d) => `${d} में शुरू` }],
  [/^(?:goes )?live in (.+)$/i, { hinglish: (d) => `${d} mein live`, hi: (d) => `${d} में लाइव` }],
  [/^results?(?: in)? (\d.+)$/i, { hinglish: (d) => `${d} mein results`, hi: (d) => `${d} में नतीजे` }],
  [/^(?:ready|delivered|done) in (.+)$/i, { hinglish: (d) => `${d} mein ready`, hi: (d) => `${d} में तैयार` }],
  [/^within (.+)$/i, { hinglish: (d) => `${d} ke andar`, hi: (d) => `${d} के अंदर` }],
];

/** "2 to 3 weeks" → "2 se 3 hafte" / "2 से 3 हफ्ते"; null when it is not a plain duration. */
const localDuration = (value, lang) => {
  const match = oneLine(value).match(DURATION_RE);
  if (!match) return null;
  const words = UNIT_WORDS[lang];
  const [, from, to, unit] = match;
  return `${from}${to ? ` ${words.to} ${to}` : ""} ${words[unit.toLowerCase()] || unit}`;
};

/** A timeline in the chat's language: only the bot's own English words are changed; the client's words stay. */
export const localTimeline = (text, language = "en") => {
  const value = oneLine(text);
  const lang = langOf(language);
  if (!value || lang === "en") return value;
  const fixed = FIXED_TIMELINES[value.toLowerCase()];
  if (fixed) return fixed[lang];
  // Plain "2 to 3 weeks" / "1 month" / "about 6 weeks" style text.
  const plain = localDuration(value, lang);
  if (plain) return plain;
  // Round 6 (R5): "Starts in 3 days" → "3 din mein shuru" / "3 दिन में शुरू" (only a plain duration inside).
  for (const [pattern, say] of TIME_PHRASES) {
    const duration = value.match(pattern)?.[1];
    const local = duration ? localDuration(duration, lang) : null;
    if (local) return say[lang](local);
  }
  return value;
};

/** { low, high, openEnded, unit } of a price-table row or a priceFor() result; null without a price. */
const rangeOf = (row) => {
  if (!row || typeof row !== "object") return null;
  if (row.range && typeof row.range === "object") return row.range.low > 0 || row.range.high > 0 ? row.range : null;
  const low = Math.max(0, Math.round(Number(row.low) || 0));
  const high = Math.max(low, Math.round(Number(row.high) || 0));
  if (!low && !high) return null;
  return { low, high, openEnded: Boolean(row.openEnded), unit: row.unit || "one_time" };
};
const usualTimeOf = (row) => {
  if (!row || typeof row !== "object") return "";
  const time = oneLine(row.time ?? row.row?.time ?? "");
  return /^[A-Z][a-z]/.test(time) ? time.charAt(0).toLowerCase() + time.slice(1) : time;
};
const gstOf = (row, gstRate) => {
  const rate = Number(gstRate ?? row?.gstRate);
  return Math.round((Number.isFinite(rate) && rate >= 0 ? rate : GST_RATE) * 100);
};
const serviceNameOf = (service, draft) =>
  oneLine(typeof service === "string" ? service : service?.name || draft.serviceName || "").replace(/\s*\(.*\)\s*$/, "");

/**
 * The summary lines (at most 4, in the chat's language): "*Website*: online orders, menu",
 * "Price: ₹10,000 to ₹25,000 + 18% GST", "Timeline: 3 to 4 weeks", "Your budget: ₹20,000" (only an
 * amount the client named). A line with nothing to say is left out; no line is ever "To be discussed".
 */
export const shortSummaryLines = ({ state = null, service = null, row = null, language = "en", t = null, gstRate = null, onlyRowTime = false, title = null } = {}) => {
  const draft = draftOf(state);
  const lang = langOf(language);
  const text = typeof t === "function" ? t : createTexts({}, lang);
  const lines = [];

  const name = serviceNameOf(service, draft) || text("labels.your_project");
  const cleanTitle = oneLine(title);
  if (cleanTitle) {
    // round 8 (B3, 3.5): the price card's first line is the project's name; the features are in "What's included".
    lines.push(text("summary.title", { title: cleanTitle }));
  } else {
    const features = clampLine(summaryFeatures(draft).join(", "), FEATURES_CHARS);
    lines.push(features ? text("summary.service", { service: name, features }) : text("summary.service_only", { service: name }));
  }

  const range = rangeOf(row);
  if (range) lines.push(text("summary.price", { range: formatRange(range, lang), gst: gstOf(row, gstRate) }));

  // Round 6 (R5): onlyRowTime (the price card): the chosen price row's time only, so one message never
  // shows two times ("2 se 3 hafte" from an earlier row next to "5 se 7 din" from the row sold).
  const timeline = onlyRowTime ? usualTimeOf(row) : oneLine(draft.timeline) || usualTimeOf(row);
  if (timeline) lines.push(text("summary.timeline", { timeline: localTimeline(timeline, lang) }));

  const named = Number(draft.budget) > 0 && !draft.budgetRecommended;
  if (named) {
    const amount = `${formatRupees(draft.budget, lang)}${draft.budgetUnit === "month" ? ` ${text("labels.per_month")}` : ""}`;
    lines.push(text("summary.budget", { budget: amount }));
  }

  return lines
    .map((line) => String(line || "").replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .slice(0, MAX_SUMMARY_LINES);
};
