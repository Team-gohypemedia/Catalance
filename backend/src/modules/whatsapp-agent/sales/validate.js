// Part B (AI brain): fast, rule-based checks on what a lead typed, plus small helpers shared by the
// brain files (timeouts around LLM calls, reading settings). Pure functions, no I/O, never throw.
//
//   isGibberish("asdfgh") → true          isNotSure("nahi bas itna hi") → true
//   extractBudget("can you do it for 8k") → 8000      extractDays("kal tak chahiye") → 1
//   extractUrl("site is brewpoint.in") → "https://brewpoint.in"
//   matchOption("haan", [{ title: "Yes, add these" }, { title: "Something else" }]) → 0

import { askJson } from "./llm-json.js";

// ---------------------------------------------------------------- text helpers

/** Lowercase, letters/marks/numbers only, single spaces (keeps Devanagari intact). */
export const normText = (value) =>
  String(value ?? "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();

const DEVA_DIGITS = "०१२३४५६७८९";
/** "₹१२,०००" → "₹12,000" */
export const asciiDigits = (value) => String(value ?? "").replace(/[०-९]/g, (d) => String(DEVA_DIGITS.indexOf(d)));

export const wordCount = (text) => (normText(text).match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) || []).length;

const letterCount = (text) => (String(text ?? "").match(/\p{L}/gu) || []).length;

export const clampText = (value, max) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
};

// ---------------------------------------------------------------- gibberish

const KEYBOARD_ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm", "abcdefghijklmnopqrstuvwxyz"];
const KEYBOARD_ROWS_REVERSED = KEYBOARD_ROWS.map((row) => [...row].reverse().join(""));
const isKeyboardRun = (token) =>
  token.length >= 4 && [...KEYBOARD_ROWS, ...KEYBOARD_ROWS_REVERSED].some((row) => row.includes(token));

// Short words without vowels that are real (acronyms, chat shorthand).
const NO_VOWEL_OK = new Set(["seo", "crm", "gst", "upi", "emi", "pvt", "ltd", "b2b", "b2c", "www", "pdf", "sms", "html", "css", "php", "nhi", "hn", "plz", "pls", "thx", "msg", "hmm", "hmmm", "mrs", "dr", "mr", "kmph", "bhk", "cctv", "mbbs", "bds", "ntt", "kyc", "rwa", "dm", "dms"]);

const tokenIsGibberish = (token) => {
  if (token.length <= 2 || NO_VOWEL_OK.has(token)) return false;
  if (/^\d+$/.test(token)) return false;
  if (isKeyboardRun(token)) return true;
  if (/^(.{1,3})\1{2,}$/.test(token)) return true; // jkjkjk, sdfsdfsdf, hahaha
  if (/(.)\1{3,}/.test(token)) return true; // aaaaa
  if (/[a-z]/.test(token) && !/[aeiouy]/.test(token) && token.length >= 4) return true; // hjkgf
  if (/[bcdfghjklmnpqrstvwxz]{5,}/.test(token)) return true; // kjhgfd
  return false;
};

/** True for keyboard mashing, emoji-only or symbol-only text. A bare number is not gibberish (it may pick an option). */
export const isGibberish = (text) => {
  const raw = String(text ?? "").trim();
  if (!raw) return true;
  if (!/[\p{L}\p{N}]/u.test(raw)) return true;
  if (/[\u0900-\u097F]/.test(raw)) return /(.)\1{3,}/u.test(raw.replace(/\s+/g, ""));
  const tokens = raw.toLowerCase().match(/[a-z]+/g) || [];
  if (!tokens.length) return false; // digits only
  if (tokens.length === 1 && tokens[0].length === 1 && !/\d/.test(raw)) return !["k", "y", "n"].includes(tokens[0]);
  const bad = tokens.filter(tokenIsGibberish).length;
  if (!bad) return false;
  if (tokens.length === 1) return true;
  return bad / tokens.length >= 0.5;
};

// ---------------------------------------------------------------- "not sure"

const NOT_SURE_WHOLE_RE = new RegExp(
  "^(?:i ?m |i am |abhi )?(?:" +
    [
      "not sure", "unsure", "no idea", "dont know", "do not know", "dunno", "idk", "not decided(?: yet)?", "havent decided",
      "no clue", "confused", "maybe", "may be", "anything", "anything is fine", "anything works", "whatever", "any", "any one", "anyone",
      "up to you", "upto you", "you decide", "you choose", "you suggest", "your choice", "your call", "as you (?:wish|like|think)",
      "you tell(?: me)?", "suggest (?:me|something)", "what do you suggest", "what would you suggest", "what do you recommend",
      "kuch bhi", "koi bhi", "jo (?:aap|aapko|tum|apko) (?:theek|thik|sahi|best|achha|accha) (?:lage|samjho|samjhe|samjhein)",
      "aap (?:batao|bataiye|bataye|bata do|decide karo|decide kijiye|decide kar lo|suggest karo|suggest kijiye|dekh lo|dekh lijiye|jaano)",
      "pata nahi", "pata nhi", "pta nahi", "pta nhi", "nahi pata", "nhi pata", "malum nahi", "maloom nahi", "malum nhi", "nahi malum",
      "kya pata", "sochna padega", "abhi decide nahi(?: kiya)?", "kuch nahi", "kuch nhi", "nahi bas itna hi", "nahi bas", "bas itna hi",
      "itna hi", "bas itna", "bas", "nothing", "nothing else", "none", "nope nothing", "no nothing", "thats all", "thats it", "skip",
      "pass", "hmm+", "umm+", "hm+", "uh+", "पता नहीं", "मालूम नहीं", "नहीं पता", "कुछ नहीं", "बस इतना ही", "बस", "कोई भी", "कुछ भी",
      "आप बताइए", "आप बताओ", "आप बताइये", "आप तय करें", "पक्का नहीं",
    ].join("|") +
    ")(?: (?:ji|bhai|yaar|sir|please))?$",
  "u"
);
const NOT_SURE_PART_RE =
  /\b(?:not sure|no idea|dont know|do not know|not decided|pata nahi|pata nhi|pta nahi|nahi pata|malum nahi|maloom nahi|you decide|up to you|upto you|aap batao|aap bataiye|aap decide|you suggest|kuch bhi|koi bhi|bas itna hi)\b|पता नहीं|मालूम नहीं|कुछ नहीं|बस इतना ही|आप बताइए/u;

/** "not sure", "pata nahi", "nahi bas itna hi", "you decide", "anything" → true (never an answer; the bot recommends instead). */
export const isNotSure = (text) => {
  const norm = normText(text);
  if (!norm) return false;
  if (NOT_SURE_WHOLE_RE.test(norm)) return true;
  return wordCount(norm) <= 8 && NOT_SURE_PART_RE.test(norm);
};

// ---------------------------------------------------------------- questions

const QUESTION_START_RE =
  /^(?:what|whats|why|how|hows|which|who|whom|whose|when|where|can|could|do|does|did|is|are|am|should|will|would|shall|may|kya|kaise|kaisa|kaisi|kyu|kyun|kyon|kab|kahan|kaha|kaun|kitna|kitne|kitni)\b|^(?:क्या|कैसे|कैसा|क्यों|कब|कहाँ|कहां|कौन|कितना|कितने|कितनी)/u;
const HINGLISH_QUESTION_END_RE = /\b(?:kya|kaise|kyu|kyun|kab|kahan|kaun|kitna|kitne|kitni|hai kya|hoga kya|milega kya|sakte ho|sakte hain|na)\s*\??$/;

/** The text asks something ("what do you mean?", "kya ye safe hai", "how much?"). */
export const isQuestionLike = (text) => {
  const raw = String(text ?? "").trim();
  if (!raw) return false;
  if (/[?？]/.test(raw.replace(/https?:\/\/\S+/g, ""))) return true;
  const norm = normText(raw);
  return QUESTION_START_RE.test(norm) || HINGLISH_QUESTION_END_RE.test(norm);
};

// ---------------------------------------------------------------- money, days, links

const NUMBER_WORDS = {
  a: 1, an: 1, one: 1, ek: 1, two: 2, do: 2, three: 3, teen: 3, four: 4, char: 4, chaar: 4, five: 5, paanch: 5, panch: 5,
  six: 6, chhe: 6, che: 6, seven: 7, saat: 7, eight: 8, aath: 8, nine: 9, nau: 9, ten: 10, das: 10, fifteen: 15, pandrah: 15,
};
const UNIT_MULTIPLIER = (unit = "") => {
  const u = unit.toLowerCase();
  if (!u) return 1;
  if (/^(?:k|thousand|hazaar|hazar|hajar|हज़ार|हजार)$/.test(u)) return 1000;
  if (/^(?:l|lac|lacs|lakh|lakhs|लाख)$/.test(u)) return 100000;
  if (/^(?:cr|crore|crores|करोड़)$/.test(u)) return 10000000;
  return 1;
};
const MONEY_UNIT = "k|thousand|hazaar|hazar|hajar|lakhs|lakh|lacs|lac|l|crores|crore|cr|हज़ार|हजार|लाख|करोड़";
const NOT_MONEY_AFTER_RE =
  /^\s*(?:pages?|products?|items?|days?|din|weeks?|hafte|hafta|months?|mahine|mahina|years?|saal|posts?|reels?|people|log|staff|employees|hours?|ghante|mins?|minutes?|km|%|percent|followers|customers|orders|sq|ft|feet|branches|outlets|stores|shops|locations|seats|tables|rooms|beds|students|members|clients|photos|videos|designs|logos|screens|languages|cities|kg|gm|grams|pcs|pieces|year)\b/i;
const BUDGET_CONTEXT_RE =
  /\b(?:budget|afford|spend|pay|under|within|upto|up to|max|maximum|around|approx|approximately|only|sirf|bas|tak|mein|me|for|kam|less|price|cost|rate|kharcha|kharch|rupees?|rupaye|rs|inr|can do|de sakte|de sakta|de sakti|denge|dunga|dungi)\b|बजट|रुपये|रुपए|तक|में/i;

/**
 * Rupee amount the lead volunteered ("my budget is 15k", "₹8,000", "1.5 lakh", "5000 tak", "10-15k" → 15000).
 * Bare numbers need money context, and "50 products" / "3 weeks" / phone numbers never count. null when none.
 */
export const extractBudget = (text) => {
  const source = asciiDigits(String(text ?? "")).toLowerCase().replace(/(\d),(?=\d)/g, "$1");
  if (!/\d/.test(source)) return null;
  const hasContext = BUDGET_CONTEXT_RE.test(source);
  const found = [];

  const rangeRe = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(?:(${MONEY_UNIT})(?![a-z]))?\\s*(?:-|–|to|se)\\s*(\\d+(?:\\.\\d+)?)\\s*(${MONEY_UNIT})(?![a-z])`, "gi");
  for (const m of source.matchAll(rangeRe)) {
    const high = Number(m[3]) * UNIT_MULTIPLIER(m[4]);
    if (!NOT_MONEY_AFTER_RE.test(source.slice(m.index + m[0].length))) found.push(high);
  }

  const amountRe = new RegExp(
    `(₹|(?<![a-z])(?:rs\\.?|inr|rupees?))?\\s*(\\d+(?:\\.\\d+)?)\\s*(?:(${MONEY_UNIT})(?![a-z]))?\\s*((?:rupees?|rupaye|rupay|rs\\.?|inr)(?![a-z])|\\/-|रुपये|रुपए)?`,
    "gi"
  );
  for (const m of source.matchAll(amountRe)) {
    const digits = m[2].replace(/\D/g, "");
    const after = source.slice(m.index + m[0].length);
    if (NOT_MONEY_AFTER_RE.test(after) && !m[1] && !m[4]) continue;
    if (digits.length >= 9 && !m[3]) continue; // phone number
    const currency = Boolean(m[1] || m[4]);
    const unit = Boolean(m[3]);
    const value = Number(m[2]) * UNIT_MULTIPLIER(m[3]);
    if (!currency && !unit && !(hasContext && value >= 1000)) continue;
    found.push(value);
  }
  const valid = found.map((n) => Math.round(n)).filter((n) => Number.isFinite(n) && n >= 500 && n <= 100000000);
  return valid.length ? Math.max(...valid) : null;
};

const DAY_UNIT = (unit) => {
  const u = unit.toLowerCase();
  if (/^(?:weeks?|hafte|hafton|hafta)$/.test(u)) return 7;
  if (/^(?:months?|mahine|mahina|mahino)$/.test(u)) return 30;
  return 1;
};

/** Deadline the lead volunteered, in days ("by tomorrow" → 1, "2 din mein" → 2, "within 3 weeks" → 21). null when none. */
export const extractDays = (text) => {
  const source = asciiDigits(String(text ?? "")).toLowerCase();
  if (!source.trim()) return null;
  if (/\b(?:day after tomorrow|parso|parson)\b|परसों/.test(source)) return 2;
  if (/\b(?:by|till|until|before|for|need it|chahiye|ready)\s+(?:tomorrow|tmrw|tmr)\b|\b(?:tomorrow|tmrw|kal)\s+(?:tak|tk|by|chahiye|ready)\b|\bkal tak\b|कल तक/.test(source)) return 1;
  if (/\b(?:by|before|till|until)\s+(?:today|tonight|evening)\b|\btoday itself\b|\baaj (?:hi|tak)\b|आज ही|आज तक/.test(source)) return 1;
  if (/\b(?:by|in|within)\s+(?:next|this)\s+week\b|\b(?:next|this) week (?:tak|by|chahiye)\b|agle hafte/.test(source)) return 7;
  const num = "(\\d+(?:\\.\\d+)?|a|an|one|ek|two|do|three|teen|four|char|chaar|five|paanch|panch|six|seven|saat|ten|das|fifteen)";
  const unit = "(days?|din|weeks?|hafte|hafton|hafta|months?|mahine|mahina)";
  const toNumber = (v) => (/^\d/.test(v) ? Number(v) : NUMBER_WORDS[v] ?? null);
  const results = [];
  const before = new RegExp(`\\b(?:in|within|by|under|next|in the next|in just|in only)\\s+(?:${num}\\s*(?:or|ya|-|to|se)\\s*)?${num}\\s*${unit}\\b`, "g");
  for (const m of source.matchAll(before)) {
    const values = [m[1], m[2]].filter(Boolean).map(toNumber).filter((n) => n);
    if (values.length) results.push(Math.max(...values) * DAY_UNIT(m[3]));
  }
  const after = new RegExp(`\\b(?:${num}\\s*(?:or|ya|-|to|se)\\s*)?${num}\\s*${unit}\\s*(?:mein|me|main|mai|tak|ke andar|andar|ready|mei|में|तक)`, "g");
  for (const m of source.matchAll(after)) {
    const values = [m[1], m[2]].filter(Boolean).map(toNumber).filter((n) => n);
    if (values.length) results.push(Math.max(...values) * DAY_UNIT(m[3]));
  }
  const deva = source.match(/(\d+)\s*(दिन|हफ़्ते|हफ्ते|महीने)\s*(?:में|तक)/);
  if (deva) results.push(Number(deva[1]) * (deva[2] === "दिन" ? 1 : deva[2] === "महीने" ? 30 : 7));
  const valid = results.filter((n) => Number.isFinite(n) && n > 0 && n <= 730).map((n) => Math.round(n));
  return valid.length ? Math.min(...valid) : null;
};

const TLDS = "com|co\\.in|in|net|org|org\\.in|net\\.in|io|co|shop|store|biz|info|app|site|online|xyz|me|ai|dev|tech|live|website|life|studio|agency|design|cafe|restaurant|clinic|health|uk|us";
const DOMAIN_RE = new RegExp(`(?<![@\\w.-])((?:www\\.)?[a-z0-9][a-z0-9-]{0,62}(?:\\.[a-z0-9-]{1,63})*\\.(?:${TLDS})(?:\\/[^\\s<>"']*)?)(?![\\w-])`, "i");

/** First link in the text; a bare domain gets https:// ("brewpoint.in" → "https://brewpoint.in"). Emails are ignored. */
export const extractUrl = (text) => {
  const source = String(text ?? "");
  const tidy = (url) => url.replace(/[.,;:!?)\]}'"]+$/, "");
  const full = source.match(/\bhttps?:\/\/[^\s<>"']+/i);
  if (full) return tidy(full[0]);
  const bare = source.match(DOMAIN_RE);
  return bare ? `https://${tidy(bare[1])}` : null;
};

// ---------------------------------------------------------------- options

const YES_RE =
  /^(?:yes|yeah|yea|yep|yup|ya|yaa|yes please|sure|ok|okay|okk|k|haan|han|haa|haanji|hanji|ha|ji|ji haan|ji han|bilkul|theek hai|thik hai|done|add|add karo|add kar do|add kardo|add kar dijiye|kar do|kardo|kar dijiye|go ahead|please do|sounds good|perfect|great|correct|right|👍|हाँ|हां|जी|जी हाँ|ठीक है|बिल्कुल|हाँ जी|जोड़ दो|जोड़ दीजिए)(?: please| ji| bhai| sir)?$/u;
const NO_RE = /^(?:no|nope|nah|na|nahi|nahin|nhi|nai|no thanks|not really|mat karo|nahi chahiye|nhi chahiye|नहीं|ना|नही|नहीं चाहिए)(?: please| ji| bhai| sir| thanks)?$/u;
const YES_LABEL_RE = /^(?:yes|haan|han|हाँ|हां|ok|sure|add|जोड़)/u;
const NO_LABEL_RE = /^(?:no|nahi|nahin|नहीं)(?:\b|$)/u;
const ELSE_LABEL_RE = /^(?:something else|kuch aur|कुछ और|other|none of these)/u;
const ORDINALS = [
  [/^(?:first|1st|pehla|pehli|pahla|pahli|पहला|पहली)(?: one| wala| wali| option)?$/u, 0],
  [/^(?:second|2nd|doosra|dusra|dusri|doosri|दूसरा|दूसरी)(?: one| wala| wali| option)?$/u, 1],
  [/^(?:third|3rd|teesra|tisra|teesri|tisri|तीसरा|तीसरी)(?: one| wala| wali| option)?$/u, 2],
];
const OVERLAP_STOP = new Set(["want", "need", "have", "with", "your", "this", "that", "mera", "meri", "mere", "chahiye", "karna", "website", "please", "should", "would", "like", "more", "some", "also", "just", "only", "want", "them", "they", "will"]);

/**
 * A count range in its own words → one key: "up to 20", "under 20", "less than 20", "20 tak", "20 se
 * kam", "20 से कम" → "lt:20"; "more than 50", "50+", "50 se zyada" → "gt:50"; "20 to 50" → "20-50".
 * So a typed reply still picks "Less than 20" (or an older "Up to 20" button).
 */
export const countKey = (value) => {
  const s = asciiDigits(String(value ?? "")).toLowerCase().replace(/[’']/g, "").replace(/\s+/g, " ").trim();
  let m =
    s.match(/^(?:up ?to|upto|under|below|less than|fewer than|within|max(?:imum)?|at most)\s*(\d+)(?:\s+\w+)?$/) ||
    s.match(/^(\d+)\s*(?:tak|se kam|or less|or fewer|तक|से कम)(?:\s+\S+)?$/u);
  if (m) return `lt:${m[1]}`;
  m = s.match(/^(?:more than|over|above|greater than|at least)\s*(\d+)(?:\s+\w+)?$/) || s.match(/^(\d+)\s*(?:\+|plus|se zyada|se jyada|se adhik|or more|से ज़्यादा|से ज्यादा)(?:\s+\S+)?$/u);
  if (m) return `gt:${m[1]}`;
  m = s.match(/^(\d+)\s*(?:to|se|-|–|से)\s*(\d+)(?:\s+\S+)?$/u);
  if (m) return `${m[1]}-${m[2]}`;
  return null;
};

/** Index of the option the typed text picks ("2", "second", "haan", "modern", "take orders please"), or null. */
export const matchOption = (text, options = []) => {
  const titles = (Array.isArray(options) ? options : []).map((o) => (typeof o === "string" ? o : o?.title ?? o?.label ?? ""));
  const raw = asciiDigits(String(text ?? "").trim());
  if (!raw || !titles.length) return null;
  const norm = normText(raw);

  const number = raw.match(/^\s*(?:option\s*|no\.?\s*|#)?(\d{1,2})\s*[.)]?\s*$/i);
  if (number) {
    const index = Number(number[1]) - 1;
    return index >= 0 && index < titles.length ? index : null;
  }
  for (const [re, index] of ORDINALS) if (re.test(norm) && index < titles.length) return index;
  if (/^(?:last|last one|aakhri|akhri)$/.test(norm)) return titles.length - 1;

  const keys = titles.map((t) => normText(t));
  const exact = keys.findIndex((k) => k && k === norm);
  if (exact !== -1) return exact;
  const count = countKey(raw);
  if (count) {
    const index = titles.findIndex((t) => countKey(t) === count);
    if (index !== -1) return index;
  }

  const yesNo = raw.replace(/[!.\s]+$/g, "").toLowerCase();
  if (YES_RE.test(yesNo) || YES_RE.test(norm)) {
    const index = keys.findIndex((k) => YES_LABEL_RE.test(k));
    if (index !== -1) return index;
  }
  // "haan add kar do", "yes please go ahead", "ok sure": a yes word first, a few words, no "but".
  const startsYes = /^(?:yes|yeah|yep|haan|han|haa|ji|ok|okay|sure|bilkul|हाँ|हां|जी)(?:\s|$)/u.test(norm) && wordCount(norm) <= 6 && !/\b(?:but|lekin|par|nahi|no|not|mat)\b|लेकिन|नहीं/u.test(norm);
  if (startsYes) {
    const index = keys.findIndex((k) => YES_LABEL_RE.test(k));
    if (index !== -1) return index;
  }
  if (NO_RE.test(yesNo) || NO_RE.test(norm)) {
    const index = keys.findIndex((k) => NO_LABEL_RE.test(k));
    if (index !== -1) return index;
    const other = keys.findIndex((k) => ELSE_LABEL_RE.test(k));
    if (other !== -1) return other;
  }

  const padded = ` ${norm} `;
  const contained = keys
    .map((k, index) => ({ index, k }))
    .filter(({ k }) => k.length >= 3 && padded.includes(` ${k} `))
    .sort((a, b) => b.k.length - a.k.length);
  if (contained.length === 1 || (contained.length > 1 && contained[0].k.length > contained[1].k.length)) return contained[0].index;

  // Shared meaningful words ("I want orders" → "Take orders"). Only when exactly one option shares a word.
  const words = new Set(norm.split(" ").filter((w) => w.length >= 4 && !OVERLAP_STOP.has(w)));
  if (!words.size) return null;
  const scored = keys
    .map((k, index) => ({ index, score: k.split(" ").filter((w) => w.length >= 4 && (words.has(w) || words.has(w.replace(/s$/, "")) || words.has(`${w}s`))).length }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
  if (scored.length === 1 || (scored.length > 1 && scored[0].score > scored[1].score)) return scored[0].index;
  return null;
};

// ---------------------------------------------------------------- shared helpers for the brain files

/** Resolves `promiseOrFn` or gives `fallbackValue` after `ms`; never rejects. */
export const withTimeout = (promiseOrFn, ms, fallbackValue = null) => {
  let timer;
  const work = Promise.resolve()
    .then(() => (typeof promiseOrFn === "function" ? promiseOrFn() : promiseOrFn))
    .catch(() => fallbackValue);
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(fallbackValue), Math.max(1, Number(ms) || 1));
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
};

/** askJson with a hard deadline (the client's own timeout plus a race, so a hung fake or socket can't stall a turn). */
export const askJsonWithin = (llm, options, ms, logger = console) => {
  if (!llm || typeof llm.complete !== "function") return Promise.resolve(null);
  return withTimeout(() => askJson(llm, { ...options, timeoutMs: ms, logger }), ms + 250, null).then((value) => {
    if (value === null) logger?.debug?.("[WhatsApp Sales] LLM JSON: no usable reply");
    return value;
  });
};

/** Reads one admin setting from a settings store ({ get(key) }) or a plain object ({ [key]: value }). */
export const readSetting = async (settings, key, fallback = undefined) => {
  try {
    if (!settings) return fallback;
    if (typeof settings.get === "function") {
      const value = await settings.get(key);
      return value ?? fallback;
    }
    if (typeof settings === "object" && Object.prototype.hasOwnProperty.call(settings, key)) return settings[key] ?? fallback;
  } catch {
    // fall through
  }
  return fallback;
};

export const hasLetters = (text, min = 1) => letterCount(text) >= min;
