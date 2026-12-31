// One price for the client (round 4, B1: "one price, Accept, then the proposal"). Pure: no I/O, so the
// live bot, the admin preview and the tests share it. Every amount comes from a price-table row
// (Admin → Sales Bot → Prices) and is never above that row's Recommended price.
//
//   chooseQuote({ table, row, budget, texts, cheapestPicked })
//     → { row, rowId, amount, scope: "basic" | "recommended", reason, budget, budgetLow, rowChanged, smallWord }
//       reason: "small" (a small-scope word, or the cheapest options picked), "budget" (their budget inside
//       the row), "budget_row" (a cheaper row of the same service fits their budget), "budget_low" (below
//       the lowest row: that row's lowest price), "default" (the row's Recommended price)
//   smallerOffer({ table, quote }) → { row, rowId, amount, scope: "basic", rowChanged } | null   ("price is high")
//   isPriceHighText(text)          → true for "too expensive", "price is high", "mehenga hai", "thoda kam karo"...
//   budgetFromText(text)           → a budget the client wrote ("budget 5000", "₹15k", "2 lakh"), or null
//   smallWordsOf(row)              → the row's "small scope" words (admin), else the built-in ones for its group
//   singleIncludes({ base, features, max }) → one "what's included" list: every feature the client named
//                                      first (round 6: never dropped, only exact repeats), then the plan's
//                                      items that share no key word with a kept item, at most `max` (8) unless
//                                      the client named more

import { rowPrices, substitutesFor } from "./sales/pricing.js";

const toAmount = (value) => {
  const n = typeof value === "number" ? value : Number(String(value ?? "").replace(/[,₹\s]/g, ""));
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
};

const niceStep = (n) => (n < 20000 ? 500 : 1000);

/** The largest clean figure (₹500 steps below ₹20,000, ₹1,000 from there) ≤ max and ≥ min; else ₹100 steps; else max. */
export const cleanAtMost = (max, min = 0) => {
  const top = Math.max(0, Math.floor(Number(max) || 0));
  for (const step of [niceStep(top), 100]) {
    const value = Math.floor(top / step) * step;
    if (value >= min && value <= top) return value;
  }
  return top;
};

// ------------------------------------------------------------------ small scope words
// Words that mean "a small version of this work", by price group. A row's own list (Admin → Sales Bot →
// Prices → "Small scope words") replaces these for that row.
export const DEFAULT_SMALL_WORDS = Object.freeze({
  website: ["simple website", "basic website", "small website", "one page", "1 page", "single page", "few pages", "2 pages", "3 pages", "chhoti website", "simple si website"],
  store: ["few products", "10 products", "20 products", "basic store", "simple store", "small store"],
  app: ["simple app", "basic app", "mvp", "small app"],
  seo: ["basic seo", "few keywords", "5 keywords", "only google business profile"],
  social: ["8 posts", "10 posts", "12 posts", "posts only", "only posts", "no reels", "one platform", "only instagram", "sirf instagram", "sirf posts"],
  ads: ["one platform", "only meta", "only facebook", "only instagram", "only google", "small ad budget", "low ad budget", "sirf instagram"],
  branding: ["logo only", "only logo", "only a logo", "just a logo", "just logo", "sirf logo", "simple logo"],
  automation: ["simple bot", "basic bot", "faq bot", "auto reply only", "simple chatbot"],
  fix: ["small fix", "one fix", "minor fix", "minor change", "chhota kaam"],
});

const cleanWord = (value) => String(value ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/** The row's own small-scope words, else the built-in words of its price group. */
export const smallWordsOf = (row) => {
  const own = (Array.isArray(row?.smallWords) ? row.smallWords : []).map(cleanWord).filter(Boolean);
  if (own.length) return [...new Set(own)];
  return [...(DEFAULT_SMALL_WORDS[String(row?.service || "").toLowerCase()] || [])];
};

const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The first small-scope word the client used (whole words), or null. */
export const smallWordIn = (row, texts = []) => {
  const haystack = ` ${(Array.isArray(texts) ? texts : [texts]).map((text) => String(text ?? "")).join(" \n ").toLowerCase().replace(/\s+/g, " ")} `;
  for (const word of smallWordsOf(row)) {
    if (new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(word)}(?=$|[^\\p{L}\\p{N}])`, "u").test(haystack)) return word;
  }
  return null;
};

// ------------------------------------------------------------------ the one price
const sameGroup = (a, b) => a && b && a.service === b.service && (a.unit || "one_time") === (b.unit || "one_time");

/**
 * The one price for the row the client's work matched. Small scope → the row's Basic price, else its
 * Recommended price. A budget inside the row → min(that price, their budget) as a clean figure (never
 * below the row's low). A budget under the row's low → a cheaper row of the same service that fits; under
 * every such row → the lowest row's lowest price, with budgetLow (the polite line).
 */
export const chooseQuote = ({ table = null, row = null, budget = null, texts = [], cheapestPicked = false } = {}) => {
  if (!row) return null;
  const limit = toAmount(budget);
  const smallWord = smallWordIn(row, texts);
  const small = Boolean(smallWord || cheapestPicked);
  const priceIn = (target) => {
    const { basic, recommended } = rowPrices(target);
    return small ? basic : recommended;
  };
  const scope = small ? "basic" : "recommended";
  const base = { scope, budget: limit || null, budgetLow: false, rowChanged: false, smallWord: smallWord || null };
  let chosen = row;
  let amount = priceIn(row);
  let reason = small ? "small" : "default";
  if (limit > 0) {
    const low = toAmount(row.low);
    if (limit >= low) {
      if (limit < amount) {
        amount = Math.max(low, cleanAtMost(limit, low));
        reason = "budget";
      }
    } else {
      const fit = substitutesFor(table, row).find((candidate) => toAmount(candidate.low) <= limit);
      if (fit) {
        chosen = fit;
        const fitLow = toAmount(fit.low);
        amount = Math.min(priceIn(fit), Math.max(fitLow, cleanAtMost(limit, fitLow)));
        reason = "budget_row";
      } else {
        // Below every row of this work: the lowest row (this one or a cheaper one of the same group) at its lowest price.
        const rows = [row, ...substitutesFor(table, row).filter((candidate) => sameGroup(candidate, row))];
        chosen = rows.reduce((best, candidate) => (toAmount(candidate.low) < toAmount(best.low) ? candidate : best), row);
        amount = toAmount(chosen.low) || priceIn(chosen);
        reason = "budget_low";
        return { ...base, row: chosen, rowId: chosen.id ?? null, amount, scope: "basic", reason, budgetLow: true, rowChanged: chosen !== row };
      }
    }
  }
  return { ...base, row: chosen, rowId: chosen.id ?? null, amount, reason, rowChanged: chosen !== row };
};

/**
 * "Price is high": the row's Basic scope at its Basic price when that is lower than the quote; else the
 * nearest cheaper row of the same service at its Basic price; null when nothing is cheaper.
 */
export const smallerOffer = ({ table = null, quote = null } = {}) => {
  const row = quote?.row;
  const amount = toAmount(quote?.amount);
  if (!row || !(amount > 0)) return null;
  const { basic } = rowPrices(row);
  if (basic > 0 && basic < amount) return { row, rowId: row.id ?? null, amount: basic, scope: "basic", rowChanged: false };
  for (const candidate of substitutesFor(table, row)) {
    const price = rowPrices(candidate).basic;
    if (price > 0 && price < amount) return { row: candidate, rowId: candidate.id ?? null, amount: price, scope: "basic", rowChanged: true };
  }
  return null;
};

// ------------------------------------------------------------------ "the price is high"
const PRICE_HIGH_RE = new RegExp(
  [
    "\\b(too|very|so|bit|little|quite|really)\\s+(expensive|costly|high|much)\\b",
    "\\b(expensive|costly|overpriced|out of (my|our) budget|over (my|our) budget|above (my|our) budget|beyond (my|our) budget)\\b",
    "\\b(price|prices|cost|rate|quote|amount|budget)\\s+(is|are|seems?|looks?|feels?)\\s+(too\\s+|very\\s+|a bit\\s+|bit\\s+|quite\\s+)?(high|much|more|steep|a lot)\\b",
    "\\b(can|could)\\s+(you|u)\\s+(do|make|give|reduce|lower)\\b.*\\b(less|lower|cheaper|discount|reduce|kam)\\b",
    "\\b(any|some|a)\\s+discount\\b|\\bdiscount\\s*(milega|mil sakta|do|dijiye|please|pls)?\\b",
    "\\b(lower|reduce|less|cheaper)\\s+(the\\s+)?(price|cost|rate|amount)\\b|\\bcheaper\\b",
    "\\b(mehenga|mehnga|mahanga|mahenga|mehanga|mehengi|mahangi)\\b",
    "\\b(bahut|bohot|bahot|kaafi|thoda|zara)\\s+(zyada|jyada|jada|zada)\\b",
    "\\b(zyada|jyada|jada)\\s+(hai|h|lag raha|lagta|ho gaya)\\b",
    "\\b(thoda|kuch|zara)?\\s*(kam|km)\\s+(karo|kar do|kardo|kijiye|kar dijiye|ho sakta|hoga|karein)\\b",
    "\\bbudget\\s+(nahi|nahin|kam)\\b|\\bitna\\s+(nahi|nahin|budget)\\b",
  ].join("|"),
  "i"
);
const PRICE_HIGH_HI_RE = /महंगा|महँगा|बहुत ज़्यादा|बहुत ज्यादा|ज़्यादा है|ज्यादा है|कम करो|कम कर दो|कम कीजिए|डिस्काउंट|छूट/;

/** True when the client says the price is too high (English, Hinglish, Hindi). Short messages only. */
export const isPriceHighText = (text) => {
  const value = String(text ?? "").trim();
  if (!value || value.length > 200) return false;
  return PRICE_HIGH_RE.test(value) || PRICE_HIGH_HI_RE.test(value);
};

// ------------------------------------------------------------------ a budget in the client's words
const BUDGET_CUE_RE = /\b(budget|bajat|rs\.?|inr|rupees?|rupaye|rupay|rupaiye|thousand|hazaar|hazar|hajar|lakh|lakhs|lac|lacs|k)\b|\d\s*(k|l)\b|₹|बजट|रुपये|हज़ार|हजार|लाख/i;
const AMOUNT_RE = /(₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|hazaar|hazar|hajar|l|lac|lacs|lakh|lakhs|हज़ार|हजार|लाख)?(?![\d])/gi;

/** "bakery website, budget 5000" → 5000; "₹15k", "2 lakh", "budget 1.5L" → amounts; "5 pages" → null. */
export const budgetFromText = (text) => {
  const value = String(text ?? "").toLowerCase();
  if (!value || !BUDGET_CUE_RE.test(value)) return null;
  for (const match of value.matchAll(AMOUNT_RE)) {
    const [, currency, digits, unit = ""] = match;
    const number = Number(String(digits).replace(/,/g, ""));
    if (!Number.isFinite(number) || number <= 0) continue;
    const multiplier = /^(k|thousand|hazaar|hazar|hajar|हज़ार|हजार)$/.test(unit) ? 1000 : /^(l|lac|lacs|lakh|lakhs|लाख)$/.test(unit) ? 100000 : 1;
    const amount = Math.round(number * multiplier);
    // A bare number counts only next to the word budget or a currency (not "5 pages" or "2026").
    const near = value.slice(Math.max(0, match.index - 20), match.index + match[0].length + 12);
    if (!currency && !unit && !/budget|bajat|rs|inr|rupe|rupa|बजट|रुपये/.test(near)) continue;
    if (amount >= 500 && amount <= 100_000_000) return amount;
  }
  return null;
};

// ------------------------------------------------------------------ one "what's included" list
// Words too common to say two items are the same feature ("contact page" and "about page" are two items).
const GENERIC = new Set([
  "page", "pages", "section", "sections", "form", "forms", "list", "design", "designs", "setup", "set", "management", "manage", "plan",
  "support", "basic", "simple", "custom", "website", "site", "online", "service", "services", "system", "full", "complete", "your", "with",
  "and", "the", "for", "from", "free", "more", "every", "each", "month", "monthly", "weekly", "daily", "report", "reports", "work", "option",
  "aur", "ke", "ki", "ka", "liye", "wala", "wali", "और", "के", "की", "का", "लिए", "पेज",
]);
const keyWords = (item) =>
  String(item ?? "")
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .map((word) => (/^[a-z]+$/.test(word) && word.length > 4 ? word.replace(/ies$/, "y").replace(/(?<!s)s$/, "") : word))
    .filter((word) => word.length >= 3 && !GENERIC.has(word));

/** Two items share a key word ("WhatsApp button" and "WhatsApp chat"): one feature. */
export const sameKeyWord = (a, b) => {
  const left = new Set(keyWords(a));
  return keyWords(b).some((word) => left.has(word));
};

const cleanItem = (value) => String(value ?? "").replace(/\s+/g, " ").replace(/^[\s•*-]+/, "").trim();

const MAX_NAMED = 12;
// "6 pages" and "up to 10 pages": a count of the same thing ("page" is too common a word for sameKeyWord).
const countNoun = (item) => {
  const noun = String(item ?? "").toLowerCase().match(/\d+\s*\+?\s*([a-z]{3,})/)?.[1];
  return noun ? noun.replace(/(?:es|s)$/, "") : null;
};
const sameCount = (a, b) => {
  const left = countNoun(a);
  return Boolean(left) && left === countNoun(b);
};

/**
 * The client's features first, then the plan's items; at most `max`. Round 6 (R5): every detail the
 * client named stays ("Instagram" and "Meta (Facebook, Instagram)" are two things they said; only an exact
 * repeat goes), up to 12; a plan item that shares a key word with a kept item goes ("12 posts a month"
 * when they asked for "8 posts").
 */
export const singleIncludes = ({ base = [], features = [], max = 8 } = {}) => {
  const out = [];
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  for (const raw of Array.isArray(features) ? features : []) {
    const item = cleanItem(raw);
    if (!item || item.length > 80 || out.some((kept) => same(kept, item))) continue;
    out.push(item);
    if (out.length >= MAX_NAMED) break;
  }
  const limit = Math.max(max, out.length);
  for (const raw of Array.isArray(base) ? base : []) {
    if (out.length >= limit) break;
    const item = cleanItem(raw);
    if (!item || item.length > 60) continue;
    if (out.some((kept) => same(kept, item) || sameKeyWord(kept, item) || sameCount(kept, item))) continue;
    out.push(item);
  }
  return out;
};
