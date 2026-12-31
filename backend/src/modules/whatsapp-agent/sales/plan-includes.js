// The two "what you get" lists of a plan (Basic and Recommended), shared by both engines: the Sales Bot
// (responder.describeOptions) and the Bot Control engine (options-api buildPlanOptions / tailorPlanOptions).
// Pure: no Prisma, env or network; the one model call goes through the caller's `ask`.
//
//   includesKeyFor(options, brief)                       → OPTION_INCLUDES key ("website" uses MUST_HAVES)
//   defaultIncludes({ row, key, business, text, answers, language, accepted, minItems, rowOnly })
//                                                        → { basic: string[], recommended: string[] } (≤ 5 each)
//                                                          rowOnly (round 6): the row's own lists only, never code lists
//   namedFeatures(texts)                                 → up to 3 features the client named ("photo gallery")
//   tailorIncludes({ base, key, ..., ask, timeoutMs })   → Promise<{ basic, recommended, by: "ai" | "fallback" }>, never throws
//   formatIncludes(lists, language)                      → { basic: "a, b", recommended: "all that + c" | "a, d, c" }
//   adSpendNoteOf(row) / stripAdSpendNote(scenario)      → the row's "ad spend is paid by you" flag / scenario without it
//
// Order of the lists: the admin's row lists (price table "What Basic includes" / "What Recommended includes")
// first, else the code lists below. Recommended is its own complete list (it may upgrade a Basic item:
// "ads on one platform" becomes "ads on both Google and Meta", never both in one plan).

import { ALL_THAT, MUST_HAVES, OPTION_INCLUDES } from "./answers.js";
import { BUSINESS_KEYS } from "./constants.js";
import { ruleProblems } from "./checker.js";
import { parseJsonObject } from "./llm-json.js";
import { normalizeLanguage } from "./language.js";
import { toSalesService } from "./pricing.js";
import { extractFields } from "./understand.js";
import { withTimeout } from "./validate.js";

export const MAX_INCLUDES = 5;
const MAX_ITEM_CHARS = 48;
const MAX_NAMED = 3;

// Price-table services → the "what you get" list they use (OPTION_INCLUDES keys).
export const INCLUDES_ALIAS = Object.freeze({ branding: "logo", automation: "chatbot" });
// What each list must name, so a "logo" plan always says logo in both options.
export const MUST_NAME = Object.freeze({ logo: /logo|लोगो/i });
// Website parts that must never show up in another service's lists.
export const WEBSITE_PARTS_RE = /\bmenu\b|google maps|table booking|मेन्यू|टेबल बुकिंग/i;

/** The OPTION_INCLUDES key for the options ("website" uses the business's MUST_HAVES). */
export const includesKeyFor = (options, brief) => {
  const raw = options?.salesService || options?.service || brief?.services?.[0] || "other";
  const key = INCLUDES_ALIAS[raw] || raw;
  if (key === "website") return "website";
  return OPTION_INCLUDES[key] ? key : INCLUDES_ALIAS[options?.service] || (OPTION_INCLUDES[options?.service] ? options.service : "other");
};

const t = (en, hi, hinglish) => ({ en, hi, hinglish });
const lists = (basic, recommended) => ({ basic, recommended });

// A bakery, cake shop or sweet shop is not a restaurant: it shows its products and takes orders.
export const BAKERY_RE =
  /\b(?:bakery|bakeries|baker|bakers|bake shop|cakes?|cake shop|pastry|pastries|patisserie|confectioner(?:y|s)?|desserts?|cookies?|brownies?|cupcakes?|chocolates?|mithai|sweet shop|sweets shop|halwai)\b|बेकरी|केक|मिठाई|हलवाई/i;
const BAKERY = t(
  lists(["a product gallery", "a WhatsApp order button", "a contact page"], ["online orders", "Google Maps"]),
  lists(["प्रोडक्ट गैलरी", "WhatsApp ऑर्डर बटन", "कॉन्टैक्ट पेज"], ["ऑनलाइन ऑर्डर", "Google Maps"]),
  lists(["product gallery", "WhatsApp order button", "contact page"], ["online order", "Google Maps"])
);

// Ads: Recommended is its own list, and the platform the client named is the one in both lists.
const ADS = Object.freeze({
  any: t(
    lists(["ads on one platform", "setup and management"], ["ads on both Google and Meta", "setup and management"]),
    lists(["एक प्लेटफ़ॉर्म पर विज्ञापन", "सेटअप और मैनेजमेंट"], ["Google और Meta दोनों पर विज्ञापन", "सेटअप और मैनेजमेंट"]),
    lists(["ek platform par ads", "setup aur management"], ["Google aur Meta dono par ads", "setup aur management"])
  ),
  meta: t(
    lists(["ads on Meta (Facebook and Instagram)", "setup and management"], ["ads on Meta (Facebook and Instagram)", "setup and management", "more campaigns and ad designs"]),
    lists(["Meta (Facebook और Instagram) पर विज्ञापन", "सेटअप और मैनेजमेंट"], ["Meta (Facebook और Instagram) पर विज्ञापन", "सेटअप और मैनेजमेंट", "ज़्यादा कैंपेन और विज्ञापन डिज़ाइन"]),
    lists(["Meta (Facebook aur Instagram) par ads", "setup aur management"], ["Meta (Facebook aur Instagram) par ads", "setup aur management", "zyada campaigns aur ad designs"])
  ),
  google: t(
    lists(["ads on Google", "setup and management"], ["ads on Google", "setup and management", "more campaigns and ad designs"]),
    lists(["Google पर विज्ञापन", "सेटअप और मैनेजमेंट"], ["Google पर विज्ञापन", "सेटअप और मैनेजमेंट", "ज़्यादा कैंपेन और विज्ञापन डिज़ाइन"]),
    lists(["Google par ads", "setup aur management"], ["Google par ads", "setup aur management", "zyada campaigns aur ad designs"])
  ),
  both: t(
    lists(["ads on Google and Meta", "setup and management"], ["ads on Google and Meta", "setup and management", "more campaigns and ad designs"]),
    lists(["Google और Meta पर विज्ञापन", "सेटअप और मैनेजमेंट"], ["Google और Meta पर विज्ञापन", "सेटअप और मैनेजमेंट", "ज़्यादा कैंपेन और विज्ञापन डिज़ाइन"]),
    lists(["Google aur Meta par ads", "setup aur management"], ["Google aur Meta par ads", "setup aur management", "zyada campaigns aur ad designs"])
  ),
});

// Parts of every Catalance project, used only to fill a short list (Bot Control shows at least 3).
const EVERY_PLAN = Object.freeze({
  en: ["your own project manager", "daily updates on your work"],
  hi: ["आपका अपना प्रोजेक्ट मैनेजर", "काम की रोज़ अपडेट"],
  hinglish: ["aapka apna project manager", "kaam ki daily updates"],
});

const META_RE = /\b(?:meta|facebook|fb|instagram|insta|ig)\b|फ़ेसबुक|फेसबुक|इंस्टाग्राम|मेटा/i;
const GOOGLE_RE = /\b(?:google|youtube|adwords)\b|गूगल|यूट्यूब/i;
// "Google" that is not an ad platform (a map, a business profile, reviews).
const GOOGLE_OTHER_RE = /\bgoogle\s+(?:maps?|business(?:\s+profile)?|my\s+business|reviews?|search\s+console|sheets?|forms?|drive)\b/gi;
const NOT_PLATFORM_RE = /\b(?:not|no|without|except|but\s+not)\s+(?:on\s+)?(meta|facebook|fb|instagram|insta|google|youtube)\b|\b(meta|facebook|fb|instagram|insta|google|youtube)\s+(?:nahi|nahin|mat|nhi)\b/gi;

/** "meta" | "google" | "both" | null: the ad platform the client named in their own words. */
export const adsPlatformOf = (...sources) => {
  let text = sources.flat(Infinity).map((s) => String(s ?? "")).join(" \n ");
  const excluded = new Set();
  text = text.replace(NOT_PLATFORM_RE, (_, a, b) => {
    excluded.add(GOOGLE_RE.test(a || b) ? "google" : "meta");
    return " ";
  });
  text = text.replace(GOOGLE_OTHER_RE, " ");
  const meta = META_RE.test(text) && !excluded.has("meta");
  const google = GOOGLE_RE.test(text) && !excluded.has("google");
  if (meta && google) return "both";
  if (meta) return "meta";
  if (google) return "google";
  if (excluded.has("google")) return "meta";
  if (excluded.has("meta")) return "google";
  return null;
};

const clean = (item) =>
  String(item ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.।,;:]+$/, "")
    .trim();
const stripArticle = (item) => clean(item).replace(/^(?:a|an|the)\s+/i, "");
const norm = (item) => stripArticle(item).toLowerCase();

const uniq = (items) => {
  const seen = new Set();
  return items.filter((item) => {
    const k = norm(item);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

/** Flat strings out of any answers shape (object, array of strings or { q, a }, string). */
export const answerTexts = (answers) => {
  const out = [];
  const walk = (value, depth = 0) => {
    if (value == null || depth > 3) return;
    if (typeof value === "string" || typeof value === "number") {
      const s = String(value).trim();
      if (s) out.push(s);
    } else if (Array.isArray(value)) value.forEach((v) => walk(v, depth + 1));
    else if (typeof value === "object") {
      if ("a" in value || "answer" in value) walk(value.a ?? value.answer, depth + 1);
      else Object.values(value).forEach((v) => walk(v, depth + 1));
    }
  };
  walk(answers);
  return out;
};

const businessKeyOf = (business, texts) => {
  const raw = String(business ?? "").trim();
  if (BUSINESS_KEYS.includes(raw)) return raw;
  for (const source of [raw, ...texts]) {
    if (!String(source).trim()) continue;
    const key = extractFields(String(source), {})?.business;
    if (key && BUSINESS_KEYS.includes(key)) return key;
  }
  return null;
};

const rowList = (value) =>
  Array.isArray(value)
    ? uniq(value.map(clean).filter(Boolean)).slice(0, MAX_INCLUDES)
    : [];

/** The row's own lists ({ basic: [], recommended: [] }), as the admin wrote them; empty lists when unset. */
export const rowIncludesOf = (row) => ({ basic: rowList(row?.includes?.basic), recommended: rowList(row?.includes?.recommended) });

const PLATFORM_ITEM = Object.freeze({
  meta: { en: "ads on Meta (Facebook and Instagram)", hi: "Meta (Facebook और Instagram) पर विज्ञापन", hinglish: "Meta (Facebook aur Instagram) par ads" },
  google: { en: "ads on Google", hi: "Google पर विज्ञापन", hinglish: "Google par ads" },
});

/** Items that name the other platform are dropped; "both" items become the client's platform. */
const honourPlatform = (items, platform, lang) => {
  if (platform !== "meta" && platform !== "google") return items;
  const other = platform === "meta" ? GOOGLE_RE : META_RE;
  const mine = platform === "meta" ? META_RE : GOOGLE_RE;
  return uniq(
    items
      .map((item) => {
        const text = String(item).replace(GOOGLE_OTHER_RE, " ");
        if (!other.test(text)) return item;
        return mine.test(text) || /\bboth\b|\bdono\b|दोनों|one platform|ek platform|एक प्लेटफ़ॉर्म/i.test(text) ? PLATFORM_ITEM[platform][lang] : null;
      })
      .filter(Boolean)
  );
};

/**
 * The plan's base lists. `row` = the price-table row (its `includes` win); `key` = OPTION_INCLUDES key
 * (from the row when not given); `business` = a business key or the client's words; `text` / `answers` =
 * what the client said (bakery, ad platform); `accepted` = items the client already accepted (Sales Bot
 * recommendation, they replace the code's Basic). `minItems` pads code lists with every-plan parts.
 */
export const defaultIncludes = ({ row = null, key = null, business = null, text = "", answers = null, language = "en", accepted = null, minItems = 0, rowOnly = false } = {}) => {
  const lang = normalizeLanguage(language);
  const texts = [String(text ?? ""), ...answerTexts(answers)].filter((s) => s.trim());
  const salesService = toSalesService(row?.service);
  const listKey = key || includesKeyFor({ service: row?.service, salesService }, { services: salesService ? [salesService] : [] });
  const platform = listKey === "ads" ? adsPlatformOf(texts) : null;

  // Round 6 (R5, senior's 31 Dec review): "What's included" is the chosen price row's own list (Admin →
  // Sales Bot → Prices → "What Basic includes" / "What Recommended includes") plus what the client named
  // (added by the caller). No business-type lists ("an enquiry form", "location maps" for a real estate
  // site) and no padding. Recommended without its own list = the row's Basic list; empty lists when the
  // row has none. Ads still follow the platform the client named.
  if (rowOnly) {
    const own = rowIncludesOf(row);
    let basic = own.basic;
    let recommended = own.recommended.length ? own.recommended : own.basic;
    if (listKey === "ads") {
      basic = honourPlatform(basic, platform, lang);
      recommended = honourPlatform(recommended, platform, lang);
    }
    return { basic: basic.slice(0, MAX_INCLUDES), recommended: recommended.slice(0, MAX_INCLUDES) };
  }

  let basic;
  let recommended;
  if (listKey === "ads") {
    const set = ADS[platform || "any"];
    ({ basic, recommended } = set[lang] || set.en);
  } else {
    const bakery = listKey === "website" && BAKERY_RE.test([business, ...texts].map((s) => String(s ?? "")).join(" "));
    const businessKey = businessKeyOf(business, texts);
    const set = bakery ? BAKERY : listKey === "website" ? MUST_HAVES[businessKey] || MUST_HAVES.other : OPTION_INCLUDES[listKey] || OPTION_INCLUDES.other;
    const pick = set[lang] || set.en;
    const core = pick.core || pick.basic;
    const extra = pick.extra || pick.recommended || [];
    basic = core;
    recommended = [...core, ...extra];
  }
  basic = uniq(basic.map(stripArticle));
  recommended = uniq(recommended.map(stripArticle));

  const acceptedItems = Array.isArray(accepted) ? uniq(accepted.map(stripArticle).filter(Boolean)) : [];
  if (acceptedItems.length) {
    const extras = recommended.filter((item) => !basic.some((b) => norm(b) === norm(item)));
    let core = acceptedItems;
    // What was asked stays in Basic even when an accepted recommendation replaced the list.
    if (MUST_NAME[listKey] && !core.some((item) => MUST_NAME[listKey].test(item))) core = [basic[0], ...core];
    basic = uniq(core);
    recommended = uniq([...basic, ...extras]);
  }

  // Padding (Bot Control): code lists only; Recommended gets the same padding after its extras.
  const fill = EVERY_PLAN[lang] || EVERY_PLAN.en;
  const padding = fill.slice(0, Math.max(0, minItems - basic.length));
  basic = uniq([...basic, ...padding]);
  recommended = uniq([...recommended, ...padding]);
  for (const item of fill) if (recommended.length < minItems && !recommended.some((o) => norm(o) === norm(item))) recommended.push(item);

  // The admin's row lists come first (each list on its own; an unset Recommended = their Basic + the code extras).
  const own = rowIncludesOf(row);
  if (own.basic.length || own.recommended.length) {
    const codeExtras = recommended.filter((item) => !basic.some((b) => norm(b) === norm(item)));
    const nextBasic = own.basic.length ? own.basic : basic;
    const nextRecommended = own.recommended.length ? own.recommended : uniq([...nextBasic, ...codeExtras]);
    basic = nextBasic;
    recommended = nextRecommended;
  }

  if (listKey === "ads") {
    basic = honourPlatform(basic, platform, lang);
    recommended = honourPlatform(recommended, platform, lang);
  }
  return { basic: basic.slice(0, MAX_INCLUDES), recommended: recommended.slice(0, MAX_INCLUDES) };
};

// ---------------------------------------------------------------- the client's named features

const FEATURE_NOUNS = new Set([
  "gallery", "button", "page", "form", "booking", "menu", "catalogue", "catalog", "payment", "order", "ordering", "map", "review", "chat",
  "login", "signin", "cart", "blog", "listing", "section", "profile", "portfolio", "tracking", "delivery", "appointment", "enquiry",
  "inquiry", "contact", "whatsapp", "checkout", "coupon", "discount", "newsletter", "calendar", "subscription", "membership", "video",
  "photo", "testimonial", "faq", "search", "filter", "dashboard", "notification", "invoice", "reminder", "banner", "slider", "calculator",
  "quiz", "course", "event", "ticket", "reel", "story", "post", "campaign", "logo", "card", "brochure", "chatbot", "app", "store",
  "गैलरी", "बटन", "पेज", "फ़ॉर्म", "फॉर्म", "बुकिंग", "मेन्यू", "पेमेंट", "ऑर्डर", "मैप", "रिव्यू", "चैट", "लॉगिन", "डिलीवरी", "अपॉइंटमेंट", "कॉन्टैक्ट",
]);
const SPLIT_RE = /[,;\n।]+|\s+(?:and|aur|or|ya|with|plus|also|&|\+|और|तथा|या)\s+/i;
const FILLER_START_RE =
  /^(?:(?:i|we)\s+(?:also\s+)?(?:want|need|would like|'d like|wish)(?:\s+to\s+have)?|(?:please|pls|also|maybe|just|only|want|need|mujhe|hume|humein|hamein|chahiye)\b|(?:a|an|the|some|my|our|ek|mera|meri|hamara|hamari)\b)\s*/i;
const FILLER_END_RE = /\s+(?:(?:for|on|in|of)\s+(?:my|our|the)\b.*|chahiye(?:\s+tha)?|bhi|hona chahiye|chahte hain|please|pls|चाहिए|भी)$/i;

const tokenize = (text) =>
  String(text ?? "")
    .toLowerCase()
    .replace(/sign\s+in/g, "signin")
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
const singular = (word) => (/^[a-z]+$/.test(word) && word.length > 3 ? word.replace(/ies$/, "y").replace(/(?<!s)s$/, "") : word);
const nounsOf = (text) => new Set(tokenize(text).map(singular).filter((w) => FEATURE_NOUNS.has(w)));
const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
const headNoun = (text) => {
  const last = singular(tokenize(text).at(-1) || "");
  return FEATURE_NOUNS.has(last) ? last : null;
};
/** Two items name the same feature: same words, same feature nouns, or the same last noun ("photo gallery", "product gallery"). */
const sameFeature = (a, b) => norm(a) === norm(b) || sameSet(nounsOf(a), nounsOf(b)) || (headNoun(a) !== null && headNoun(a) === headNoun(b));

/** Up to 3 short features the client named in their own words ("a photo gallery", "online booking"). */
export const namedFeatures = (...sources) => {
  const out = [];
  const chunks = sources.flat(Infinity).flatMap((s) => String(s ?? "").split(SPLIT_RE));
  for (const raw of chunks) {
    let chunk = clean(raw);
    if (!chunk || /https?:|www\.|[?？]|\d/.test(chunk)) continue;
    for (let i = 0; i < 3; i += 1) chunk = chunk.replace(FILLER_START_RE, "").trim();
    chunk = clean(chunk.replace(FILLER_END_RE, ""));
    if (chunk.length < 3 || chunk.length > 40 || chunk.split(/\s+/).length > 5) continue;
    const nouns = nounsOf(chunk);
    if (!nouns.size) continue;
    if (out.some((item) => sameFeature(item, chunk))) continue;
    out.push(chunk);
    if (out.length >= MAX_NAMED) break;
  }
  return out;
};

// ---------------------------------------------------------------- checks

const DASH_RE = /[-‐‑‒–—―−]/;
const EMOJI_RE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\u{FE0F}|\u{20E3}/u;
const DIGIT_RE = /[\d\u0966-\u096F]/;
const STOP = new Set([
  "a", "an", "the", "and", "or", "for", "of", "in", "on", "to", "with", "your", "you", "our", "my", "all", "that", "more", "extra", "full", "simple",
  "own", "every", "each", "its", "it", "is", "by", "from", "at", "as", "also", "plus", "both", "one", "aur", "ka", "ki", "ke", "ko", "par", "mein",
  "se", "ye", "sab", "aapka", "aapki", "aapke", "apna", "apni", "zyada", "dono", "और", "का", "की", "के", "को", "पर", "में", "से", "यह", "सब", "आपका",
  "आपकी", "आपके", "अपना", "ज़्यादा", "दोनों",
]);
const contentTokens = (text) => tokenize(text).map(singular).filter((w) => !STOP.has(w));

/** True when an item is short and plain: no prices, digits, dashes, emojis, questions or promises. */
export const itemProblems = (item, language = "en") => {
  const s = clean(item);
  if (s.length < 2) return ["empty"];
  if (s.length > MAX_ITEM_CHARS) return ["too long"];
  if (/[₹$%?？!]/.test(s) || DIGIT_RE.test(s)) return ["price or number"];
  if (DASH_RE.test(s)) return ["dash"];
  if (EMOJI_RE.test(s)) return ["emoji"];
  return ruleProblems(s, { language, ai: false, label: true });
};

/** b covers a: the same item, a fuller version of it, or its upgrade ("one platform" → "both"). */
const covers = (b, a) => {
  if (norm(a) === norm(b)) return true;
  const ta = contentTokens(a);
  const tb = new Set(contentTokens(b));
  if (ta.length && ta.every((w) => tb.has(w))) return true;
  return /one platform|ek platform|एक प्लेटफ़ॉर्म/i.test(a) && /\bboth\b|dono|दोनों|google.*meta|meta.*google/i.test(b);
};
const coveredIn = (item, list) => list.some((other) => covers(other, item));

/** Recommended keeps every Basic part (adds what is missing) and has at least one more; ≤ 5 each. */
export const shapeLists = (basicIn, recommendedIn) => {
  let basic = uniq(basicIn).slice(0, MAX_INCLUDES);
  let recommended = uniq(recommendedIn);
  recommended = uniq([...basic.filter((item) => !coveredIn(item, recommended)), ...recommended]);
  const isExtra = (item) => !basic.some((b) => norm(b) === norm(item));
  // No "plus more" in Recommended: the last Basic part stays in Recommended only.
  if (!recommended.some(isExtra) && basic.length > 1) basic = basic.slice(0, -1);
  if (recommended.length > MAX_INCLUDES) {
    if (basic.length >= MAX_INCLUDES) basic = basic.slice(0, MAX_INCLUDES - 1);
    // Recommended = one item for each Basic part (in Basic's order), then the extras, cut at 5.
    const keep = [];
    for (const b of basic) {
      const match = recommended.find((item) => !keep.includes(item) && covers(item, b));
      if (match) keep.push(match);
    }
    recommended = [...keep, ...recommended.filter((item) => !keep.includes(item))].slice(0, MAX_INCLUDES);
  }
  return { basic, recommended };
};

/** The lists checked against the service and the client's answers; null when they don't fit. */
const checkLists = ({ basic, recommended, key, platform, vocabulary, baseItems, language }) => {
  if (!basic.length || !recommended.length) return null;
  const all = [...basic, ...recommended];
  for (const item of all) {
    const isBase = baseItems.has(norm(item));
    if (!isBase && itemProblems(item, language).length) return null;
    if (!isBase && !contentTokens(item).every((w) => vocabulary.has(w))) return null;
  }
  const joined = all.join(", ");
  if (key !== "website" && WEBSITE_PARTS_RE.test(joined)) return null;
  if (MUST_NAME[key] && !(basic.some((i) => MUST_NAME[key].test(i)) && recommended.some((i) => MUST_NAME[key].test(i)))) return null;
  if (key === "ads" && (platform === "meta" || platform === "google")) {
    const other = platform === "meta" ? GOOGLE_RE : META_RE;
    if (all.some((item) => other.test(String(item).replace(GOOGLE_OTHER_RE, " ")))) return null;
  }
  return { basic, recommended };
};

const ALL_THAT_RE = new RegExp(`^\\s*(?:${Object.values(ALL_THAT).map((s) => s.trim().replace(/[+]/g, "\\+").replace(/\s+/g, "\\s*")).join("|")}|all\\s+of\\s+that\\s*\\+|everything\\s+in\\s+basic\\s*\\+?)\\s*`, "i");

const toItems = (value) => {
  if (Array.isArray(value)) return { items: value.map(clean).filter(Boolean), allThat: false };
  const s = String(value ?? "");
  const allThat = ALL_THAT_RE.test(s);
  return { items: s.replace(ALL_THAT_RE, "").split(/[,;\n]+/).map(clean).filter(Boolean), allThat };
};

/** "a, b, c" and "all that + d, e" (or the full list when Recommended changes a Basic part). */
export const formatIncludes = ({ basic = [], recommended = [] } = {}, language = "en") => {
  const lang = normalizeLanguage(language);
  const extras = recommended.filter((item) => !basic.some((b) => norm(b) === norm(item)));
  const keepsAll = basic.every((b) => recommended.some((item) => norm(item) === norm(b)));
  return {
    basic: basic.join(", "),
    recommended: keepsAll && extras.length ? `${ALL_THAT[lang]}${extras.join(", ")}` : recommended.join(", "),
  };
};

/** The deterministic lists: the client's named features first, then the base lists. */
export const fallbackLists = ({ base, named = [] }) => {
  // A named feature replaces the base item for the same feature ("photo gallery" for "product gallery").
  const fresh = named.filter((item) => !base.basic.some((b) => norm(b) === norm(item)));
  const keep = (list) => list.filter((b) => !fresh.some((item) => sameFeature(item, b)));
  return shapeLists([...fresh, ...keep(base.basic)], [...fresh, ...keep(base.recommended)]);
};

const LANGUAGE_NAMES = { en: "simple English", hi: "Hindi in Devanagari script", hinglish: "Hinglish (Hindi in Roman letters; simple English words are fine)" };

/** The one prompt (a JSON string: the caller's `ask` sends it as the user message). */
export const tailorPrompt = ({ base, example, service, scenario, language, business, text, answers, named, platform }) =>
  JSON.stringify({
    TASK: 'Write the two short "what you get" lists of a Catalance plan for this client: basic and recommended.',
    RULES: [
      "Start from BASE_BASIC and BASE_RECOMMENDED. Keep the items that fit this client, drop items that contradict ANSWERS or CLIENT_SAID, and add the features the client named (CLIENT_FEATURES).",
      "recommended has everything in basic plus 1 or 2 more parts of the same service.",
      "At most 5 short items in each list, each under 40 characters, in LANGUAGE, plain lowercase words.",
      "Only parts of SERVICE, never parts of another service (no menu or Google Maps for a logo, no website pages for ads). Use only words from the base lists or the client's own words.",
      "No prices, no numbers, no promises, no dashes, no emojis.",
      ...(platform && platform !== "both" ? [`The client wants ads on ${platform === "meta" ? "Meta (Facebook and Instagram)" : "Google"} only: never name the other platform.`] : []),
    ],
    SERVICE: service,
    SCENARIO: scenario,
    LANGUAGE: LANGUAGE_NAMES[normalizeLanguage(language)],
    BUSINESS: business || null,
    EXAMPLE: example,
    BASE_BASIC: base.basic,
    BASE_RECOMMENDED: base.recommended,
    CLIENT_SAID: String(text ?? "").slice(0, 600),
    ANSWERS: answerTexts(answers).slice(0, 12).map((s) => s.slice(0, 200)),
    CLIENT_FEATURES: named,
    REPLY: 'One JSON object only: {"basic": ["..."], "recommended": ["..."]}',
  });

/**
 * Tailors the base lists to the client with one model call (`ask(prompt) → string`), checked; any
 * problem → the deterministic lists (the client's named features first). Never throws.
 */
export const tailorIncludes = async ({
  base,
  key = "other",
  service = null,
  scenario = "",
  language = "en",
  business = null,
  text = "",
  answers = null,
  extraTexts = [],
  example = null,
  ask = null,
  timeoutMs = 6000,
  logger = null,
} = {}) => {
  const lang = normalizeLanguage(language);
  const safeBase = {
    basic: Array.isArray(base?.basic) ? base.basic.map(clean).filter(Boolean) : [],
    recommended: Array.isArray(base?.recommended) ? base.recommended.map(clean).filter(Boolean) : [],
  };
  const clientTexts = [String(text ?? ""), ...answerTexts(answers), ...answerTexts(extraTexts)].filter((s) => s.trim());
  let named = [];
  try {
    named = namedFeatures(clientTexts).filter((item) => !itemProblems(item, lang).length);
  } catch {
    named = [];
  }
  const fallback = () => ({ ...fallbackLists({ base: safeBase, named }), by: "fallback" });
  try {
    if (typeof ask !== "function" || !safeBase.basic.length) return fallback();
    const platform = key === "ads" ? adsPlatformOf(clientTexts) : null;
    const prompt = tailorPrompt({
      base: safeBase,
      example: example || formatIncludes(safeBase, lang),
      service: service || key,
      scenario,
      language: lang,
      business,
      text,
      answers: [...answerTexts(answers), ...answerTexts(extraTexts)],
      named,
      platform,
    });
    const reply = await withTimeout(() => ask(prompt), Math.max(1, Number(timeoutMs) || 6000), null);
    const out = typeof reply === "string" ? parseJsonObject(reply) : reply && typeof reply === "object" ? reply : null;
    if (!out || out.basic == null || out.recommended == null) return fallback();
    const basicIn = toItems(out.basic);
    const recIn = toItems(out.recommended);
    if (!basicIn.items.length || !recIn.items.length) return fallback();
    if (basicIn.items.length > MAX_INCLUDES + 2 || recIn.items.length > MAX_INCLUDES + 2) return fallback();
    const vocabulary = new Set([...safeBase.basic, ...safeBase.recommended, ...clientTexts, String(scenario ?? ""), String(business ?? "")].flatMap(contentTokens));
    const baseItems = new Set([...safeBase.basic, ...safeBase.recommended].map(norm));
    const shaped = shapeLists(basicIn.items, recIn.allThat ? [...basicIn.items, ...recIn.items] : recIn.items);
    const checked = checkLists({ ...shaped, key, platform, vocabulary, baseItems, language: lang });
    if (!checked) return fallback();
    return { ...checked, by: "ai" };
  } catch (error) {
    logger?.warn?.("[WhatsApp Sales] tailorIncludes failed:", error?.message || error);
    return fallback();
  }
};

// ---------------------------------------------------------------- ad spend

const AD_SPEND_RE = /\bad\s*spends?\b/i;

/** The row's "ad spend is paid by you" flag: the admin's checkbox, else true for ads rows. */
export const adSpendNoteOf = (row) => {
  if (typeof row?.adSpendNote === "boolean") return row.adSpendNote;
  const service = String(row?.service ?? "").trim().toLowerCase();
  return service === "ads" || toSalesService(service) === "ads";
};

/** The scenario without its ad spend note ("Meta or Google ads management (ad spend extra)" → "... management"). */
export const stripAdSpendNote = (scenario) => {
  const source = String(scenario ?? "");
  if (!AD_SPEND_RE.test(source)) return source;
  const out = source
    .replace(/\s*\([^()]*\bad\s*spends?\b[^()]*\)/gi, "")
    .replace(/\s*[,;:+]\s*[^,;:+()]*\bad\s*spends?\b[^,;:+()]*$/i, "")
    .replace(/\s+(?:plus|and|with)\s+ad\s*spends?\b.*$/i, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return out || source;
};
