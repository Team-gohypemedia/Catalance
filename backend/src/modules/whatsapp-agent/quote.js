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
//                                      (round 8: also "for 30000", "30000 rupees", "under 30k")
// round 8 (B2):
//   withoutBudgetAgree(text)        → the text without a sentence that says a budget works ("we can work with that")
//   discountAsk(text, amount)       → { amount } when the client asks for a lower price ("can you do it for 10000?"), else null
//   isRefundQuestion(text)          → true for "do I get my money back?", "refund milega?"
//   wantsBigger(text) / wantsSmaller(text) → the client asks for a bigger (Premium) or a smaller (Basic) version
//   premiumOf(row) / biggerOffer({ quote }) → the row's Premium price (Admin → Sales Bot → Prices), or null
//   servicesAskedFor(text, services) → [{ service, seed }] every service one message asks for, in its order
//   splitBudget(total, weights)     → a total budget shared by the services' usual prices
//   serviceBudgets(entries, weights) → each service's own budget, or its share of the total
//   isNextServiceText(text)         → "next", "agla", "continue": price the next service asked for
//   smallWordsOf(row)              → the row's "small scope" words (admin), else the built-in ones for its group
//   singleIncludes({ base, features, max }) → one "what's included" list: every feature the client named
//                                      first (round 6: never dropped, only exact repeats), then the plan's
//                                      items that share no key word with a kept item, at most `max` (8) unless
//                                      the client named more. Round 8 (B3, 3.4): no near-duplicates ("Contact /
//                                      Lead Forms" and "enquiry form" are said once) and no contradictions (one
//                                      count of a thing; the client's number replaces a range).

import { rowPrices, substitutesFor } from "./sales/pricing.js";
import { asciiDigits } from "./sales/validate.js"; // round 8 (B2)
import { extractFields, requestedServiceKeys } from "./sales/understand.js"; // round 8 (B2)
import { ALL_SERVICES } from "./sales/constants.js"; // round 8 (B2)
import { sameService } from "../../lib/service-aliases.js"; // round 8 (B2)
import { cleanFeatureText, countKind, countOf, sameCountKind, sameMeaning } from "./included-items.js"; // round 8 (B3); round 9: countKind, sameCountKind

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
  if (!value) return null;
  if (!BUDGET_CUE_RE.test(value)) return budgetInAnyWords(value); // round 8 (B2)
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
  return budgetInAnyWords(value);
};

// round 8 (B2): a budget in any wording ("3D website for 30000", "30000 rupees", "website 30000 mein"): a
// bare number counts right after a limit word (for, under, within, upto, only, budget) or right before a
// money word (rupees, /-, tak, mein). Never a count ("1000 business cards", "50 products"), a year ("for
// 2027") or a phone number. "20000 to 30000" → the higher figure.
const LIMIT_BEFORE_RE = /(?:^|[^\p{L}])(?:for|under|within|upto|up to|around|about|approx|approximately|max|maximum|only|just|sirf|bas|between|budget(?: is| of| hai| ka| ki)?|price|cost|pay|spend|afford|in)\s*(?:of\s+)?(?:₹|rs\.?|inr)?\s*$/u;
const MONEY_AFTER_RE = /^\s*(?:\/-|rs\b|inr\b|rupe\w*|rupa\w*|tak\b|mein\b|me\b|main\b|ka budget|ki budget|budget\b|रुपये|रुपए|तक|में)/i;
const COUNT_AFTER_RE =
  /^\s*(?:\+\s*)?(?:[a-z-]+\s+)?(?:pages?|products?|items?|days?|din|weeks?|hafte|months?|mahine|years?|saal|posts?|reels?|videos?|photos?|people|log|staff|employees|hours?|ghante|minutes?|km|%|percent|followers|visitors|customers|orders|users|members|students|words|cards|copies|pieces|pcs|units|screens|languages|logos|designs|keywords|branches|outlets|locations|sq|ft)\b/i;
const YEAR_RE = /^(19[89]\d|20\d\d)$/;
const budgetInAnyWords = (value) => {
  const source = asciiDigits(String(value ?? "")).toLowerCase().replace(/(\d),(?=\d)/g, "$1");
  // round 8 (lead): "for 30000." at the end of a sentence counts (only a decimal point stops it).
  for (const match of source.matchAll(/(?<![\d.])(\d+)(?!\d|\.\d)/g)) {
    const digits = match[1];
    if (digits.length >= 9 || YEAR_RE.test(digits)) continue;
    const after = source.slice(match.index + digits.length);
    if (COUNT_AFTER_RE.test(after)) continue;
    const before = source.slice(Math.max(0, match.index - 24), match.index);
    if (!LIMIT_BEFORE_RE.test(before) && !MONEY_AFTER_RE.test(after)) continue;
    const high = after.match(/^\s*(?:-|–|to|se|and)\s*(\d+)(?!\d|\.\d)/);
    const amount = Math.max(Number(digits), high ? Number(high[1]) : 0);
    if (amount >= 500 && amount <= 100_000_000) return amount;
  }
  return null;
};

// ------------------------------------------------------------------ round 8 (B2): what the AI may say about a budget
// The AI never agrees to a budget ("we can work with that"): only the price shows whether it fits.
const BUDGET_AGREE_RE = new RegExp(
  [
    "\\b(?:we|i)\\s+(?:can|could|will)\\s+(?:definitely\\s+|surely\\s+|easily\\s+|totally\\s+)?(?:work|manage|do it|do that|do this|make it work|fit it|deliver)\\s+(?:with(?:in)?|in|for|on)\\s+(?:that|this|your|the|a|₹|rs|\\d)",
    "\\b(?:we|i)\\s+can\\s+work\\s+with\\s+(?:that|this|it)\\b",
    "\\b(?:that|this|your|the)\\s+budget\\s+(?:works|will work|should work|would work|is fine|is good|is great|is enough|is perfect|is okay|is ok|fits|is doable|sounds good|sounds great|is reasonable)\\b",
    "\\b(?:that|this|it)\\s+(?:works|fits|is doable)\\s+(?:for|with(?:in)?)\\s+(?:us|your budget|the budget)\\b",
    "\\b(?:fits|within|fit in|fit into|in)\\s+(?:your|the|that|this)\\s+budget\\b",
    "\\bno\\s+problem\\s+(?:with|about|for)\\s+(?:the|your|that|this)\\s+budget\\b",
    "\\bbudget\\s+(?:mein|me|main)\\s+(?:ho jayega|ho jaega|ho jaayega|ban jayega|kar denge|kar sakte)\\b",
    "\\b(?:is|itne|itna|iss|us)\\s+budget\\s+(?:mein|me|main)\\s+(?:ho|ban|kar)\\b",
  ].join("|"),
  "i"
);
const BUDGET_AGREE_HI_RE = /बजट में (?:हो जाएगा|बन जाएगा|कर देंगे|कर सकते)/;

/** True when a sentence says the client's budget works (the AI may not say it: the price does). */
export const budgetAgreeIn = (text) => BUDGET_AGREE_RE.test(String(text ?? "")) || BUDGET_AGREE_HI_RE.test(String(text ?? ""));

/** The text without the sentences that agree to a budget ("Great, we can work with that!"). "" when nothing else is left. */
export const withoutBudgetAgree = (text) => {
  const source = String(text ?? "").trim();
  if (!source || !budgetAgreeIn(source)) return source;
  const sentences = source.match(/[^.!?।\n]+[.!?।]*[\s\n]*/g) || [source];
  return sentences
    .filter((sentence) => !budgetAgreeIn(sentence))
    .join("")
    .replace(/^[\s,;:!.-]+/, "")
    .trim();
};

/** The locked rule for the AI's prompts (English: the prompts are English). */
export const BUDGET_TALK_RULE =
  "Budget words (locked): never say that a budget works, fits or is enough (never \"we can work with that\"), and never agree to a price or a smaller scope for a price. Record the budget the client named and carry on: the app checks it against the price table and shows the price that fits, or says honestly that nothing fits and offers the closest option or a person.";

// ------------------------------------------------------------------ round 8 (B2): after the price
const ASK_RE = /\?|\b(?:can|could|will|would)\s+(?:you|u|we)\b|\b(?:possible|ho jayega|ho jaega|ho sakta|kar doge|karoge|kar sakte|chalega|milega|denge)\b|होगा|हो जाएगा|चलेगा/i;

/**
 * A discount ask at the price: "the price is high" in any words, or an amount below the price asked for as
 * a question ("can you do it for 10000?", "10k mein ho jayega?"). → { amount } (their figure, or null) | null.
 * A budget said as a fact ("my budget is 15000") is not one: the price is worked out again for it (round 4).
 */
export const discountAsk = (text, price = 0) => {
  const value = String(text ?? "").trim();
  if (!value || value.length > 300) return null;
  const amount = budgetFromText(value);
  const below = amount && toAmount(price) > 0 && amount < toAmount(price);
  if (below && ASK_RE.test(value)) return { amount };
  if (isPriceHighText(value.replace(/[,?]\s*(?:and|aur|also)\b.*$/i, "")) || isPriceHighText(value)) return { amount: below ? amount : null };
  return null;
};

const REFUND_RE = /\brefund\w*|\bmoney back\b|\b(?:get|give|send)\s+(?:it|my money|the money|my payment|the payment|my advance|the advance)\s+back\b|\b(?:paisa|paise|paisay|payment|advance)\s+(?:wapas|vapas|wapis|vapis|return)\b|\b(?:wapas|vapas)\s+(?:milega|milenge|mil jayega|karoge|kar doge|hoga)\b|रिफ़ंड|रिफंड|पैसे वापस|पैसा वापस/iu;

/** True for a refund question ("do I get my money back?", "refund milega?", "पैसे वापस मिलेंगे?"). */
export const isRefundQuestion = (text) => REFUND_RE.test(String(text ?? ""));

const BIGGER_RE =
  /\b(?:premium|bigger|biggest|larger|advanced|upgrade|upgraded|high[- ]end|top[- ](?:version|plan|package|option)|best (?:version|one|option|plan|package|quality)|full (?:version|package|option)|more features|extra features|all (?:the )?features|everything included|more work|more pages|more posts|more reels|bada version|badi website|bada plan|zyada features|jyada features|aur features|sabse (?:best|acha|accha|achha|badhiya|bada)|best wala|premium wala)\b|प्रीमियम|बड़ा वर्ज़न|ज़्यादा फीचर|सबसे अच्छा/i;
const SMALLER_RE =
  /\b(?:basic(?: version| plan| one| option| wala)?|smaller|smallest|simpler|lite|cheaper (?:one|option|version|plan)|less features|fewer features|simple version|chhota version|chhoti website|kam features|sasta|sasti|saste wala)\b|छोटा वर्ज़न|बेसिक|सस्ता/i;

/** The client asks for a bigger or the best version at the price ("premium please", "more features"). */
export const wantsBigger = (text) => {
  const value = String(text ?? "").trim();
  return Boolean(value) && value.length <= 300 && BIGGER_RE.test(value);
};

/** The client asks for a smaller or the basic version at the price ("basic one", "chhota version"). */
export const wantsSmaller = (text) => {
  const value = String(text ?? "").trim();
  return Boolean(value) && value.length <= 300 && SMALLER_RE.test(value) && !BIGGER_RE.test(value);
};

/** The row's Premium price (Admin → Sales Bot → Prices → Premium), inside the row and above its Basic; else null. */
export const premiumOf = (row) => {
  const premium = toAmount(row?.premium);
  if (!(premium > 0)) return null;
  const low = toAmount(row?.low);
  const high = Math.max(low, toAmount(row?.high));
  if (premium < low || (premium > high && !row?.openEnded)) return null;
  return premium > rowPrices(row).basic ? premium : null;
};

/** The admin's "What Premium includes" for the row ([] when unset). */
export const premiumIncludesOf = (row) => (Array.isArray(row?.includes?.premium) ? row.includes.premium.map((item) => String(item ?? "").trim()).filter(Boolean) : []);

/** "I want more" at the price: the quote row's Premium when it costs more than the quote; else null (a person plans it). */
export const biggerOffer = ({ quote = null } = {}) => {
  const row = quote?.row;
  const amount = premiumOf(row);
  if (!row || !amount || amount <= toAmount(quote?.amount)) return null;
  return { row, rowId: row.id ?? null, amount, scope: "premium", includes: premiumIncludesOf(row) };
};

const NEXT_RE = /^(?:(?:ok(?:ay)?|yes|haan|han|ji|sure)[\s,]+)?(?:next|next one|next service|continue|go on|aage|aage badho|agla|agla wala|agli service|price (?:it|the next one)|yes,? next one)[\s!.]*$/i;

/** "next", "continue", "agla": price the next service the client asked for. */
export const isNextServiceText = (text) => NEXT_RE.test(String(text ?? "").trim());

// ------------------------------------------------------------------ round 8 (B2): several services in one message
// "Website, Instagram and a logo, total budget 20k": each part of the list ("Website", "Instagram", "a
// logo") names its own service (the Sales Bot's rules, sales/understand.js: "SEO for my website" is SEO;
// "a website with an Instagram feed" is one website). Only what the whole message asks for counts.
const LIST_SPLIT_RE = /\s*(?:,|;|\n|&|\+|\band also\b|\bas well as\b|\balong with\b|\band\b|\baur\b|\bplus\b|\balso\b|और)\s*/i;

const catalogServiceFor = (key, services = []) => {
  const sales = ALL_SERVICES.find((entry) => entry.key === key);
  if (!sales?.platformKey) return null;
  return (
    services.find((service) => sameService(service.id, sales.platformKey)) ||
    services.find((service) => sameService(service.name, sales.platformName) || sameService(service.name, sales.title)) ||
    null
  );
};

/**
 * Every service of the catalog (`services`: [{ id, name }]) the message asks for, in its order:
 * [{ service, seed }] (seed: the client's words for that service, with what the message says about
 * their business, without the budget). [] when it asks for fewer than two.
 */
export const servicesAskedFor = (text, services = []) => {
  const raw = String(text ?? "").trim();
  if (!raw || !Array.isArray(services) || !services.length) return [];
  const whole = new Set(requestedServiceKeys(raw));
  if (whole.size < 2) return [];
  const parts = raw.split(LIST_SPLIT_RE).map((part) => part.trim()).filter(Boolean);
  const found = [];
  const context = [];
  let total = null;
  for (const part of parts) {
    const key = requestedServiceKeys(part)[0];
    const service = key && whole.has(key) ? catalogServiceFor(key, services) : null;
    if (!service) {
      const money = key ? null : budgetFromText(part);
      if (money) total = total || money;
      else if (!key) context.push(part);
      continue;
    }
    const known = found.find((entry) => entry.service.id === service.id);
    if (known) known.parts.push(part);
    else found.push({ service, parts: [part] });
  }
  if (found.length < 2) return [];
  const business = extractFields(raw).businessText || "";
  return found.map(({ service, parts: own }) => {
    let seed = [...own, ...context].join(", ");
    if (business && !seed.toLowerCase().includes(business.toLowerCase())) seed = `${seed} for my ${business}`;
    return { service, seed: seed.charAt(0).toUpperCase() + seed.slice(1), budget: budgetFromText(own.join(", ")), total };
  });
};

// round 9 (senior's live check, 2 Jan): "I also need Instagram ads" while a price waits adds a DIFFERENT service.
// It needs an add-on word ("also", "too", "bhi") and a request word ("need", "want", "chahiye"): "also add our
// Instagram link" is a feature of this project, never a new one.
const ADD_ON_WORD_RE = /\b(?:also|too|as well|bhi|plus|along with|in addition|additionally|saath)\b|भी|साथ/i;
const REQUEST_WORD_RE = /\b(?:need|needs|want|wants|require|looking for|would like|'d like|interested in|chahiye|chahie|chaiye|karwana|karwani|banwana|banwani)\b|चाहिए|बनवाना|करवाना/i;

/**
 * The catalog services (`services`: [{ id, name }]) a message adds to the current project's, in order. [] when it
 * adds none, asks a question ("Is SEO also included?"), or names the current service too ("I also want an
 * Instagram feed on the website" is a feature of the website). currentId: the current project's service.
 */
export const addedServices = (text, services = [], currentId = null) => {
  const raw = String(text ?? "").trim();
  if (raw.length < 6 || /\?\s*$/.test(raw) || !ADD_ON_WORD_RE.test(raw) || !REQUEST_WORD_RE.test(raw)) return [];
  if (!Array.isArray(services) || !services.length) return [];
  const found = [];
  for (const key of requestedServiceKeys(raw)) {
    const service = catalogServiceFor(key, services);
    if (!service) continue;
    if (currentId && sameService(service.id, currentId)) return [];
    if (!found.some((entry) => entry.id === service.id)) found.push(service);
  }
  return found;
};

/**
 * The budget of each service asked for at once (servicesAskedFor entries; weights: their usual prices):
 * an amount written for that service is its own; a total ("total budget 20k", or one amount at the end of
 * the list) is shared by the weights, never given whole to one service. → [{ budget, shared } | null]
 */
export const serviceBudgets = (entries = [], weights = []) => {
  const list = Array.isArray(entries) ? entries : [];
  const own = list.map((entry) => toAmount(entry?.budget));
  let total = toAmount(list[0]?.total);
  let mine = own;
  // One amount, written with the last service only ("a website and a logo in 20k"): the total of the list.
  if (!total && own.filter(Boolean).length === 1 && own[own.length - 1] > 0) {
    total = own[own.length - 1];
    mine = own.map(() => 0);
  }
  const open = mine.map((amount) => !(amount > 0));
  const left = Math.max(0, total - mine.reduce((sum, amount) => sum + amount, 0));
  const openWeights = list.map((_, index) => (open[index] ? toAmount(weights[index]) : 0));
  const equal = openWeights.every((weight) => !weight);
  const shares = left > 0 ? splitBudget(left, equal ? open.map((isOpen) => (isOpen ? 1 : 0)) : openWeights) : list.map(() => null);
  return list.map((_, index) => (mine[index] > 0 ? { budget: mine[index], shared: false } : shares[index] > 0 ? { budget: shares[index], shared: true, total } : null));
};

/** A total budget shared by weights (the services' usual prices): clean figures, never more than the total in all. */
export const splitBudget = (total, weights = []) => {
  const sum = toAmount(total);
  const list = (Array.isArray(weights) ? weights : []).map(toAmount);
  if (!(sum > 0) || !list.length) return list.map(() => null);
  const all = list.reduce((acc, weight) => acc + weight, 0);
  return list.map((weight) => {
    const raw = all > 0 ? (sum * weight) / all : sum / list.length;
    return raw > 0 ? cleanAtMost(raw) || Math.floor(raw) : null;
  });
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
  // round 8 (B3): a raw answer gives only the features in it ("it is a clinic. I want online booking" → "Online booking").
  const named = (Array.isArray(features) ? features : []).flatMap((raw) => cleanFeatureText(cleanItem(raw)));
  for (const raw of named) {
    const item = cleanItem(raw);
    if (!item || item.length > 80 || out.some((kept) => same(kept, item))) continue;
    // round 8 (B3, 3.4): one count of a thing; the client's own number replaces a range ("200 products", never
    // next to "20 to 50 products"); else the first one they gave stays.
    const count = countOf(item);
    const clash = count ? out.findIndex((kept) => countKind(kept) === countKind(item)) : -1; // round 9: the same kind (products, items, SKUs)
    if (clash >= 0) {
      if (count.exact && !countOf(out[clash]).exact) out[clash] = item;
      continue;
    }
    // round 8 (B3, 3.4): the same feature in other words is said once ("Contact / Lead Forms", "enquiry form").
    if (out.some((kept) => sameMeaning(kept, item))) continue;
    out.push(item);
    if (out.length >= MAX_NAMED) break;
  }
  const limit = Math.max(max, out.length);
  for (const raw of Array.isArray(base) ? base : []) {
    if (out.length >= limit) break;
    const item = cleanItem(raw);
    if (!item || item.length > 60) continue;
    if (out.some((kept) => same(kept, item) || sameKeyWord(kept, item) || sameCount(kept, item) || sameCountKind(kept, item) || sameMeaning(kept, item))) continue; // round 8 (B3): + same count noun, same meaning; round 9: same kind in other words
    out.push(item);
  }
  return out;
};
