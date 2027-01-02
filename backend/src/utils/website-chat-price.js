// round 8 (W3): the website chat (Cata on the site) follows the WhatsApp rule: after the questions the
// client sees ONE price with an Accept button, then the proposal (with that price). Used by
// controllers/guest.controller.js. Pure: the price table and the texts (t) are passed in.
//
// The price is the WhatsApp bot's own: the Sales Bot price table (Admin → Sales Bot → Prices, rows linked
// to Admin → Services by price-links.js), the row the work matches (pricing-answers.js priceFor), its
// Recommended price (Basic for small work), fitted to the client's budget (quote.js chooseQuote), plus GST.
// Never a range, never an AI price. The texts are the Bot Control Messages of the WhatsApp price card
// (quote.*), without WhatsApp's *bold* marks, plus three website lines (quote.web_*).
//
// Only chats started by the new website chat are marked (uiState.priceFirst); older chats keep their flow.
//
//   isPriceFirstSession(answers) / websiteQuoteOf(answers)       → the flag / the saved card state or null
//   clientLanguageOf(texts)                                      → "en" | "hinglish" | "hi" (Bot Control texts)
//   websiteQuoteFor({ table, serviceSlug, serviceName, texts, budget, platform, lang })
//                                                                → { quote } | { askPlatform: true } | null (no row)
//   buildPriceCard({ quote, t, lang, intro, body, accepts })     → the card message (text + numbered options)
//   classifyPriceReply(text, { quote, humanLabel })              → { kind: accept | stale | human | refund | price_high | budget | question }
//   isDiscountAsk(text, price)                                   → a discount ask at the price (B2's discountAsk when there)
//   priceHighReply({ quote, table, t, lang })                    → { content, quote } (smaller start with its own Accept, once)
//   acceptQuote(quote, { amount, picked, now })                  → the accepted card state
//   proposalPriceLock(quote)                                     → { budgetText, answerText, instruction } | null
//   withoutPriceWords(text)                                      → an AI answer without any sentence that names an amount

import { priceFor, shortScenario } from "../modules/whatsapp-agent/pricing-answers.js";
import * as quoteHelpers from "../modules/whatsapp-agent/quote.js";
import { budgetFromText, chooseQuote, isPriceHighText, singleIncludes, smallerOffer } from "../modules/whatsapp-agent/quote.js";
import { PLATFORMS, isAppWork, platformFromText, platformRow } from "../modules/whatsapp-agent/app-platform.js";
import { findRow, formatRupees } from "../modules/whatsapp-agent/sales/pricing.js";
import { buildPlanOptions } from "../modules/whatsapp-agent/sales/options-api.js";
import { itemProblems, namedFeatures } from "../modules/whatsapp-agent/sales/plan-includes.js";
import { formatInr } from "../modules/whatsapp-agent/whatsapp-payloads.js";
import { detectClientLanguage } from "./client-chat-launch.js";

export const PRICE_FIRST_STATE_KEY = "priceFirst"; // uiState flag: this chat shows the price card before the proposal
export const WEBSITE_QUOTE_STATE_KEY = "websiteQuote"; // uiState: the card state (see acceptQuote / websiteQuoteFor)

const uiStateOf = (answers) => (answers?.uiState && typeof answers.uiState === "object" && !Array.isArray(answers.uiState) ? answers.uiState : {});

export const isPriceFirstSession = (answers) => uiStateOf(answers)[PRICE_FIRST_STATE_KEY] === true;

export const websiteQuoteOf = (answers) => {
  const value = uiStateOf(answers)[WEBSITE_QUOTE_STATE_KEY];
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
};

const LANGS = { english: "en", hinglish: "hinglish", hindi: "hi" };
/** The Bot Control language of what the client wrote: "en", "hinglish" or "hi". */
export const clientLanguageOf = (texts = []) => LANGS[detectClientLanguage((Array.isArray(texts) ? texts : [texts]).filter(Boolean).join("\n"))] || "en";

const toInt = (value) => {
  const n = typeof value === "number" ? value : Number(String(value ?? "").replace(/[,₹\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n) : 0;
};
const firstLower = (text) => {
  const value = String(text || "").trim();
  return /^[A-Z][a-z]/.test(value) ? value.charAt(0).toLowerCase() + value.slice(1) : value;
};
const tableOf = (table) => (Array.isArray(table) ? { rows: table } : table);
const gstPercent = (quote) => Math.round((Number(quote?.gstRate) > 0 ? Number(quote.gstRate) : 0.18) * 100);

/** The platform the client named in any of their texts ("both" when they named both phones), else null. */
export const platformOfTexts = (texts = []) => {
  let found = null;
  for (const text of Array.isArray(texts) ? texts : [texts]) {
    const platform = platformFromText(text);
    if (platform === "both") return "both";
    if (platform && found && platform !== found) return "both";
    found = platform || found;
  }
  return found;
};

/** "What's included" of the price: the features the client named first, then the row's own list (≤ 8). */
const includesFor = ({ row, scope, texts, lang, table }) => {
  const text = texts.join("\n");
  const plan = buildPlanOptions({ row, language: lang, text, table: Array.isArray(table) ? null : table, rowOnly: true });
  const base = plan?.[scope === "basic" ? "basic" : "recommended"]?.includes || [];
  let features = [];
  try {
    features = namedFeatures(texts).filter((item) => !itemProblems(item, lang).length);
  } catch {
    features = [];
  }
  return { includes: singleIncludes({ base, features, max: 8 }), adSpendNote: Boolean(plan?.adSpendNote), basicIncludes: plan?.basic?.includes || [] };
};

/**
 * The one price of a website chat, the same way the WhatsApp bot chooses it (agent.js ensureQuote).
 * texts: what the client wrote and answered (never the AI's words). budget: the client's budget in ₹, or null.
 * An app whose phones the client never named → { askPlatform: true } ("Android, iPhone or both?" first).
 * null when the price table has no row for the work (the chat then writes the proposal as before).
 */
export const websiteQuoteFor = ({ table, serviceSlug = null, serviceName = null, texts = [], budget = null, platform = null, lang = "en" } = {}) => {
  const list = (Array.isArray(texts) ? texts : [texts]).map((text) => String(text ?? "").trim()).filter(Boolean);
  const text = list.join("\n");
  const found = priceFor(table, { serviceId: serviceSlug, text });
  if (!found?.row) return null;
  let price = found;
  let chosenPlatform = null;
  if (isAppWork({ serviceKey: serviceSlug, serviceName, row: found.row })) {
    chosenPlatform = PLATFORMS.includes(platform) ? platform : platformOfTexts(list);
    if (!chosenPlatform) return { askPlatform: true };
    price = platformRow(table, found, chosenPlatform);
  }
  const limit = toInt(budget) > 0 ? toInt(budget) : budgetFromText(text);
  const quote = chooseQuote({ table: tableOf(table), row: price.row, budget: limit || null, texts: [text] });
  if (!quote || !(quote.amount > 0)) return null;
  const { includes, adSpendNote } = includesFor({ row: quote.row, scope: quote.scope, texts: list, lang, table });
  return {
    quote: {
      status: "shown",
      amount: quote.amount,
      rowId: quote.rowId,
      scope: quote.scope,
      reason: quote.reason,
      budget: quote.budget,
      budgetLow: quote.budgetLow,
      rowChanged: quote.rowChanged,
      unit: quote.row.unit === "month" ? "month" : "one_time",
      scenario: String(quote.row.scenario || ""),
      time: String(quote.row.time || ""),
      gstRate: Number(price.gstRate) > 0 ? Number(price.gstRate) : 0.18,
      includes,
      adSpendNote,
      platform: chosenPlatform,
      smaller: null,
      highShown: false,
    },
  };
};

// ------------------------------------------------------------------ the card
/** WhatsApp's *bold* marks off (the website shows plain text). */
export const plainText = (text) =>
  String(text ?? "")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/\*/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** "₹25,000" or "₹9,000 a month" (the WhatsApp card's own price words). */
export const priceWords = (amount, unit, t) => `${formatInr(amount)}${unit === "month" ? ` ${t("labels.per_month")}` : ""}`;

/** The Accept button of the website card. Fixed words: GuestAIDemo and classifyPriceReply read them back. */
export const acceptLabel = (amount) => `Accept ${formatInr(amount)}`;

const ACCEPT_LINE_RE = /^\s*(?:\d+\.\s*)?accept\s*(?:₹|rs\.?|inr)?\s*([\d,]+)\b/i;

/** The card body of a price: the scenario and price, the budget line, what's included, the usual time. */
export const priceCardBody = ({ quote, t, lang = "en" }) => {
  const price = priceWords(quote.amount, quote.unit, t);
  const gst = gstPercent(quote);
  const time = firstLower(quote.time);
  const budgetWords = quote.budget ? formatRupees(quote.budget, lang) : "";
  const includes = (Array.isArray(quote.includes) ? quote.includes : []).filter(Boolean);
  return [
    plainText(t("quote.price", { price, gst, scenario: shortScenario(quote.scenario), time })),
    quote.budgetLow && budgetWords
      ? plainText(t("proposal.budget_low", { budget: budgetWords, price }))
      : quote.reason === "budget_row" && budgetWords
        ? plainText(t("quote.budget_fit", { budget: budgetWords }))
        : null,
    includes.length ? `${plainText(t("quote.includes"))}\n${includes.map((item) => `- ${String(item).charAt(0).toUpperCase()}${String(item).slice(1)}`).join("\n")}` : null,
    time ? plainText(t("quote.time", { time })) : null,
    quote.adSpendNote ? plainText(t("sales.ad_spend")) : null,
  ]
    .filter(Boolean)
    .join("\n\n");
};

/**
 * The card message: an optional intro, the body (the full price card unless `body` is given), the Accept
 * note, then the options as numbered lines: [Accept smaller] [Accept ₹X] [Talk to a human]. The numbered
 * lines are what GuestAIDemo turns into buttons (and older screens into chips).
 */
export const buildPriceCard = ({ quote, t, lang = "en", intro = "", body = null, note = true } = {}) => {
  const price = priceWords(quote.amount, quote.unit, t);
  const accepts = [...(quote.smaller?.amount > 0 ? [quote.smaller.amount] : []), quote.amount];
  const options = [...accepts.map(acceptLabel), plainText(t("other.btn_talk_team"))].filter(Boolean);
  const text = [plainText(intro), body === null ? priceCardBody({ quote, t, lang }) : plainText(body), note ? plainText(t("quote.web_accept_note", { price })) : null]
    .filter(Boolean)
    .join("\n\n");
  return `${text}\n\n${options.map((option, index) => `${index + 1}. ${option}`).join("\n")}`;
};

/** "Android, iPhone or both?" with its three options (Bot Control quote.ask_platform and its buttons). */
export const platformQuestionCard = (t) =>
  `${plainText(t("quote.ask_platform"))}\n\n${["quote.btn_android", "quote.btn_iphone", "quote.btn_both"].map((key, index) => `${index + 1}. ${plainText(t(key))}`).join("\n")}`;

// ------------------------------------------------------------------ the client's reply at the card
// A short yes on its own ("yes", "ok go ahead", "haan theek hai", "हाँ ठीक है"): every word a yes word, one of them a strong one.
const YES_WORDS = new Set([
  "yes", "yeah", "yep", "yup", "ok", "okay", "okk", "sure", "accept", "accepted", "done", "deal", "proceed", "confirm", "confirmed",
  "agreed", "agree", "fine", "good", "great", "perfect", "go", "ahead", "let's", "lets", "please", "pls", "i", "it", "sounds", "with", "that",
  "haan", "han", "haa", "haanji", "ji", "theek", "thik", "hai", "chalega", "chalo", "kar", "karo", "kardo", "do", "bilkul",
  "हाँ", "हां", "जी", "ठीक", "है", "चलेगा", "बिल्कुल",
]);
const STRONG_YES = new Set(["yes", "yeah", "yep", "yup", "ok", "okay", "okk", "sure", "accept", "accepted", "done", "deal", "proceed", "confirm", "confirmed", "agreed", "agree", "haan", "han", "haa", "haanji", "theek", "thik", "chalega", "bilkul", "हाँ", "हां", "ठीक", "चलेगा", "बिल्कुल"]);
const isShortYes = (value) => {
  const words = String(value ?? "").toLowerCase().replace(/[.!,।]+/g, " ").split(/\s+/).filter(Boolean);
  return words.length > 0 && words.length <= 6 && words.every((word) => YES_WORDS.has(word)) && words.some((word) => STRONG_YES.has(word));
};
const HUMAN_RE =
  /\b(?:talk|speak|chat|connect)\b[^.?!\n]{0,24}\b(?:human|person|people|team|someone|somebody|agent|executive|manager|real)\b|\b(?:call me|call back|callback|human please|insaan|insan)\b|इंसान|टीम से बात/i;

const sameWords = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

// The WhatsApp bot's own "after the price" helpers (round 8, B2, quote.js) when they are there; else the
// simple rule below. Read by name so this file never breaks while they change.
const b2 = (name) => (typeof quoteHelpers[name] === "function" ? quoteHelpers[name] : null);

const ASK_LOWER_RE = /\?|\b(?:can|could|will|would)\s+(?:you|u|we)\b|\b(?:possible|ho jayega|ho jaega|ho sakta|chalega|kar doge|karoge)\b/i;

/** A discount ask at the price: "too expensive", "any discount?", or a lower amount asked for ("can you do 10k?"). */
export const isDiscountAsk = (text, price = 0) => {
  const value = String(text ?? "").trim();
  if (!value) return false;
  const discountAsk = b2("discountAsk");
  if (discountAsk) return Boolean(discountAsk(value, price));
  const amount = budgetFromText(value);
  return isPriceHighText(value) || Boolean(amount && toInt(price) > 0 && amount < toInt(price) && ASK_LOWER_RE.test(value));
};

/**
 * What the client's message at the price card means. An "Accept ₹X" for another amount (an older card)
 * is "stale"; a discount ask (or "the basic one") is "price_high": the card stays and offers the smaller
 * Basic start; a budget they state ("my budget is 15000") prices the work again for that budget (the same
 * helper); a refund question gets the fixed refund answer; anything else is a question (answered, then
 * the same card again: the price never changes because of a question).
 */
export const classifyPriceReply = (text, { quote = null, humanLabel = "" } = {}) => {
  const value = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!value || !quote) return { kind: "question" };
  const accept = value.match(ACCEPT_LINE_RE);
  if (accept) {
    const amount = toInt(accept[1]);
    if (amount === toInt(quote.amount)) return { kind: "accept", amount, picked: "main" };
    if (quote.smaller && amount === toInt(quote.smaller.amount)) return { kind: "accept", amount, picked: "smaller" };
    // A lower figure typed as "Accept ₹X" is a discount ask; a higher one is an older card's price.
    return amount > 0 && amount < toInt(quote.amount) ? { kind: "price_high" } : { kind: "stale" };
  }
  if (isShortYes(value)) return { kind: "accept", amount: toInt(quote.amount), picked: "main" };
  if ((humanLabel && sameWords(value, humanLabel)) || HUMAN_RE.test(value)) return { kind: "human" };
  if (b2("isRefundQuestion")?.(value)) return { kind: "refund" };
  if (isDiscountAsk(value, quote.amount) || b2("wantsSmaller")?.(value)) return { kind: "price_high" };
  const budget = budgetFromText(value);
  if (budget) return { kind: "budget", budget };
  return { kind: "question" };
};

/**
 * "The price is high": what the price includes and one smaller start (the row's Basic, else a cheaper row
 * of the same service) with its own Accept, the first time; "already our best price" after that
 * (agent.js priceHigh). → { content, quote } with quote.smaller and quote.highShown set.
 */
export const priceHighReply = ({ quote, table, t, lang = "en" }) => {
  const price = priceWords(quote.amount, quote.unit, t);
  if (quote.highShown) {
    const next = { ...quote };
    return { quote: next, content: buildPriceCard({ quote: next, t, lang, body: t("quote.high_again"), note: false }) };
  }
  const includes = (quote.includes || []).slice(0, 4).join(", ") || shortScenario(quote.scenario);
  const row = quote.rowId ? findRow(table, quote.rowId) : null;
  const offer = row ? smallerOffer({ table: tableOf(table), quote: { ...quote, row } }) : null;
  if (!offer) {
    const next = { ...quote, highShown: true, smaller: null };
    return { quote: next, content: buildPriceCard({ quote: next, t, lang, body: t("quote.no_smaller", { price, includes }), note: false }) };
  }
  const plan = buildPlanOptions({ row: offer.row, language: lang, table: Array.isArray(table) ? null : table, rowOnly: true });
  const smallerIncludes = (plan?.basic?.includes || []).slice(0, 4);
  const smaller = {
    amount: offer.amount,
    rowId: offer.rowId,
    scope: "basic",
    rowChanged: offer.rowChanged,
    unit: offer.row.unit === "month" ? "month" : "one_time",
    scenario: String(offer.row.scenario || ""),
    time: String(offer.row.time || ""),
    includes: smallerIncludes,
  };
  const next = { ...quote, highShown: true, smaller };
  const scopeName = offer.rowChanged ? shortScenario(offer.row.scenario) : `${shortScenario(offer.row.scenario)} (basic)`;
  const body = t("quote.high", {
    price,
    includes,
    smaller_scope: scopeName,
    smaller_price: priceWords(offer.amount, smaller.unit, t),
    smaller_includes: smallerIncludes.join(", ") || shortScenario(offer.row.scenario),
    gst: gstPercent(quote),
  });
  return { quote: next, content: buildPriceCard({ quote: next, t, lang, body, note: false }) };
};

/** The card state once the client accepted `amount` (the price, or the smaller start). */
export const acceptQuote = (quote, { picked = "main", now = () => new Date().toISOString() } = {}) => {
  const chosen = picked === "smaller" && quote?.smaller ? { ...quote, ...quote.smaller, reason: "smaller", budgetLow: false, picked: "smaller" } : { ...quote, picked: "main" };
  delete chosen.smaller;
  return { ...chosen, status: "accepted", acceptedAt: now() };
};

/**
 * What the proposal must carry once the price is accepted: the Budget field ("INR 25,000", "INR 9,000 per
 * month"), the budget answer ("₹25,000") and the rule for the proposal writer (no other price anywhere).
 */
export const proposalPriceLock = (quote) => {
  if (!quote || quote.status !== "accepted" || !(toInt(quote.amount) > 0)) return null;
  const amount = toInt(quote.amount);
  const monthly = quote.unit === "month";
  const grouped = amount.toLocaleString("en-IN");
  const budgetText = `INR ${grouped}${monthly ? " per month" : ""}`;
  const includes = (Array.isArray(quote.includes) ? quote.includes : []).filter(Boolean);
  const instruction = [
    `FIXED PRICE (the client accepted it): INR ${grouped}${monthly ? " per month" : ""} + ${gstPercent(quote)}% GST${quote.scenario ? ` for ${shortScenario(quote.scenario)}` : ""}.`,
    "Write exactly this amount as the Budget. Never write another price, a price range, a discount, an estimate or any other amount anywhere in the proposal.",
    includes.length ? `The price includes: ${includes.join("; ")}. Keep the deliverables to this scope.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return { amount, budgetText, answerText: `₹${grouped}${monthly ? " per month" : ""}`, instruction };
};

// A sentence that names money: ₹, Rs, INR, rupees, lakh, "15k", "$", or a price word next to a number.
const MONEY_RE = /[₹$€£]|\b(?:rs\.?|inr|rupees?|rupaye|lakh|lakhs|lac|crore)\b|\b\d[\d,.]*\s*k\b|\b(?:price|cost|discount|offer)\b[^.?!\n]{0,20}\d|\d[^.?!\n]{0,20}\b(?:price|cost|discount|off)\b|रुपये|लाख/i;

/** The AI's answer without any sentence that names an amount or a discount (the card says the price). */
export const withoutPriceWords = (text) => {
  const value = plainText(text);
  if (!value) return "";
  const sentences = value.match(/[^.!?।\n]+[.!?।]*/g) || [value];
  return sentences
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence && !MONEY_RE.test(sentence))
    .join(" ")
    .trim();
};
