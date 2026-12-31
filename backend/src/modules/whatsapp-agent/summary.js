// The short project summary the client sees before the proposal (senior's 31 Dec list, 1.9): at most
// 4 lines in the chat's language. The service with every feature the client named, the price range,
// the timeline, and the budget only when the client named one. Never a copy of their first message,
// never "Other details", never a name (a WhatsApp profile name is not a client name).
//
//   shortSummaryLines({ state, service, row, language, t? }) → ["*Website*: online orders, menu", "Price: …", …]
//   summaryFeatures(state)                                    → ["Online orders", "Menu", …]
//   localTimeline("2 to 3 weeks", "hinglish")                 → "2 se 3 hafte"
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

/** The project draft inside whatever was passed (a draft, or a session holding one). */
const draftOf = (state) => {
  if (!state || typeof state !== "object") return {};
  if (state.draft && typeof state.draft === "object" && !state.serviceKey && !state.flow) return state.draft;
  return state;
};

/**
 * Every feature the client named, in their order, without repeats: the features they listed in their
 * description, and the answers to multi-select questions (all of them) and to questions about what the
 * work includes. Names, business names, the budget, the timeline and notes are never features.
 */
export const summaryFeatures = (state) => {
  const draft = draftOf(state);
  const out = [];
  const seen = new Set();
  const add = (raw) => {
    const text = oneLine(raw).replace(/^[-*•\d.)\s]+/, "").replace(/[.;:]+$/, "");
    const key = text.toLowerCase();
    if (!text || text.length < 2 || text.length > 80 || EMPTY_PART_RE.test(key) || seen.has(key)) return;
    seen.add(key);
    out.push(text);
  };
  for (const feature of Array.isArray(draft.features) ? draft.features : []) add(feature);
  for (const [slug, entry] of Object.entries(draft.flow?.answers || {})) {
    if (!entry || entry.a === null || entry.a === undefined || entry.budgetSkip || entry.hidden || NOT_FEATURE_IDS.has(slug)) continue;
    const question = { slug, text: String(entry.q || ""), type: "input" };
    if (isPersonNameQuestion(question) || BUSINESS_NAME_HINT_RE.test(question.text) || isTimelineQuestion(question)) continue;
    if (BUDGET_SLUG_RE.test(slug) || /\bbudget\b/i.test(question.text) || isAdSpendQuestion(question)) continue;
    if (!entry.multi && !FEATURE_QUESTION_RE.test(`${slug.replace(/_/g, " ")} ${question.text}`)) continue;
    String(entry.a)
      .split(/\s*[,;\n]\s*|\s+(?:and|aur|और)\s+/i)
      .forEach(add);
  }
  return out.slice(0, MAX_FEATURES);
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

/** A timeline in the chat's language: only the bot's own English words are changed; the client's words stay. */
export const localTimeline = (text, language = "en") => {
  const value = oneLine(text);
  const lang = langOf(language);
  if (!value || lang === "en") return value;
  const fixed = FIXED_TIMELINES[value.toLowerCase()];
  if (fixed) return fixed[lang];
  // Only plain "2 to 3 weeks" / "1 month" / "about 6 weeks" style text.
  if (!/^(about |around |usually )?\d+( to \d+)? (days?|weeks?|months?|years?)$/i.test(value)) return value;
  const words = UNIT_WORDS[lang];
  return value
    .replace(/^(about|around|usually) /i, "")
    .replace(/ to /i, ` ${words.to} `)
    .replace(/\b(days?|weeks?|months?|years?)\b/i, (unit) => words[unit.toLowerCase()] || unit);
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
export const shortSummaryLines = ({ state = null, service = null, row = null, language = "en", t = null, gstRate = null } = {}) => {
  const draft = draftOf(state);
  const lang = langOf(language);
  const text = typeof t === "function" ? t : createTexts({}, lang);
  const lines = [];

  const name = serviceNameOf(service, draft) || text("labels.your_project");
  const features = clampLine(summaryFeatures(draft).join(", "), FEATURES_CHARS);
  lines.push(features ? text("summary.service", { service: name, features }) : text("summary.service_only", { service: name }));

  const range = rangeOf(row);
  if (range) lines.push(text("summary.price", { range: formatRange(range, lang), gst: gstOf(row, gstRate) }));

  const timeline = oneLine(draft.timeline) || usualTimeOf(row);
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
