// Shared, dependency-free helpers for the client-facing CATA chat
// (guest chat in guest.controller.js and the public chat in ai.service.js).
//
// Everything here is pure so it can be unit tested without the DB or the AI provider.

// ---------------------------------------------------------------------------
// Budget chips
// ---------------------------------------------------------------------------

// The four budget bands shown as chips. `amount` is the TOP of the band and is what
// gets saved as the budget. For "₹1L+" we save 100000 unless the user typed a higher figure.
export const CLIENT_BUDGET_CHIPS = Object.freeze([
  Object.freeze({ label: "Under ₹25k", amount: 25000, isOpenEnded: false }),
  Object.freeze({ label: "₹25k–50k", amount: 50000, isOpenEnded: false }),
  Object.freeze({ label: "₹50k–1L", amount: 100000, isOpenEnded: false }),
  Object.freeze({ label: "₹1L+", amount: 100000, isOpenEnded: true }),
]);

export const CLIENT_BUDGET_CHIP_LABELS = Object.freeze(
  CLIENT_BUDGET_CHIPS.map((chip) => chip.label)
);

// Anything below this (in INR) is treated as a "low budget" and gets the smaller-offer reply.
export const LOW_BUDGET_THRESHOLD_INR = 25000;

const normalizeChipComparable = (value = "") =>
  String(value || "")
    .toLowerCase()
    // Common mojibake for ₹ / en dash when text round-trips through latin1.
    .replace(/â‚¹/g, "₹")
    .replace(/â€“|â€”/g, "-")
    .replace(/[‒–—―−]/g, "-")
    .replace(/\b(?:rs\.?|inr)\s*/g, "₹")
    .replace(/\blakhs?\b|\blacs?\b/g, "l")
    .replace(/\bto\b/g, "-")
    .replace(/\s+/g, "")
    .replace(/[.,!?]+$/g, "")
    .trim();

const CHIP_COMPARABLE_ALIASES = new Map([
  ["under₹25k", 0],
  ["below₹25k", 0],
  ["<₹25k", 0],
  ["upto₹25k", 0],
  ["under25k", 0],
  ["₹25k-50k", 1],
  ["₹25k-₹50k", 1],
  ["25k-50k", 1],
  ["₹50k-1l", 2],
  ["₹50k-₹1l", 2],
  ["50k-1l", 2],
  ["₹1l+", 3],
  ["1l+", 3],
  ["above₹1l", 3],
  ["over₹1l", 3],
]);

/**
 * Returns the chip a reply refers to, or null.
 * Only exact chip answers (ignoring spacing, dash style, "Rs"/"INR" and case) are matched.
 * For "₹1L+" the reply may carry extra text such as "₹1L+ — around 3 lakh".
 */
export const matchClientBudgetChip = (text = "") => {
  const comparable = normalizeChipComparable(text);
  if (!comparable) return null;

  if (CHIP_COMPARABLE_ALIASES.has(comparable)) {
    return CLIENT_BUDGET_CHIPS[CHIP_COMPARABLE_ALIASES.get(comparable)];
  }

  if (/^(?:₹)?1l\+/.test(comparable)) {
    return CLIENT_BUDGET_CHIPS[3];
  }

  return null;
};

// ---------------------------------------------------------------------------
// Budget number scanning (ignores ages and counts)
// ---------------------------------------------------------------------------

const CURRENCY_TOKEN_SOURCE = String.raw`₹|â‚¹|rs\.?|inr|rupees?|\$|usd|dollars?|€|â‚¬|eur|euros?|£|Â£|gbp|pounds?`;
const SCALE_TOKEN_SOURCE = String.raw`crores?|cr|lakhs?|lacs?|lac|l|k|thousand|million|mn|billion|bn`;

// Words that, when they follow a bare number, mean the number is a count / duration / age.
const COUNT_UNIT_AFTER_REGEX = new RegExp(
  String.raw`^\s*(?:\+\s*)?(?:-\s*)?(?:` +
    [
      "pages?", "page", "products?", "items?", "skus?", "categor(?:y|ies)",
      "years?", "yrs?", "yr", "months?", "mos?", "weeks?", "wks?", "days?", "hours?", "hrs?", "mins?", "minutes?",
      "people", "persons?", "employees?", "staff", "team members?", "members?", "users?", "customers?", "clients?",
      "students?", "patients?", "visitors?", "followers?", "subscribers?", "downloads?", "orders?",
      "screens?", "sections?", "features?", "languages?", "locations?", "branches?", "stores?", "outlets?",
      "shops?", "cities", "city", "countries", "posts?", "videos?", "reels?", "blogs?", "articles?",
      "logos?", "designs?", "images?", "photos?", "apps?", "websites?", "sites?", "kids?", "children",
      "rooms?", "beds?", "tables?", "seats?", "cars?", "vehicles?",
      "sq\\.?\\s?ft", "sqft", "%", "percent", "x\\b", "times",
      "saal", "sal", "baras", "din", "mahine", "mahina", "hafte", "hafta", "log", "ghante",
      "old", "y\\/o", "yo",
    ].join("|") +
    String.raw`)(?![a-z])`,
  "i"
);

// Phrases that, when they come right before a bare number, mean it is a count / index.
const COUNT_CONTEXT_BEFORE_REGEX =
  /\b(?:team of|page|product|item|step|option|no\.?|number)\s*$|#\s*$/i;

// Phrases that only mark age (stronger than the generic list above): a bare number after these
// is never a budget even if the user later says "budget".
const AGE_CONTEXT_BEFORE_REGEX =
  /\b(?:i am|i'm|im|i’m|age|aged|my age is|age is|meri umar|umar|umr)\s*$/i;

const BUDGET_WORD_BEFORE_REGEX =
  /\b(?:budget|investment|price|pricing|cost|spend|fee|fees|pay|paying|afford|kharcha|bajat|amount|total|upto|up to)\b[^0-9]{0,24}$/i;

const CANDIDATE_REGEX = new RegExp(
  String.raw`(${CURRENCY_TOKEN_SOURCE})?\s*(\d[\d,]*(?:\.\d+)?)\s*(${SCALE_TOKEN_SOURCE})?(?![a-z])\s*(\+)?\s*(${CURRENCY_TOKEN_SOURCE})?`,
  "gi"
);

const currencyFromToken = (token = "") => {
  const value = String(token || "").toLowerCase();
  if (!value) return null;
  if (/\$|usd|dollar/.test(value)) return "USD";
  if (/€|â‚¬|eur/.test(value)) return "EUR";
  if (/£|Â£|gbp|pound/.test(value)) return "GBP";
  return "INR";
};

const multiplierFromScale = (token = "") => {
  const value = String(token || "").toLowerCase();
  if (!value) return 1;
  if (/^(?:crores?|cr)$/.test(value)) return 10000000;
  if (/^(?:lakhs?|lacs?|lac|l)$/.test(value)) return 100000;
  if (/^(?:million|mn)$/.test(value)) return 1000000;
  if (/^(?:billion|bn)$/.test(value)) return 1000000000;
  if (/^(?:k|thousand)$/.test(value)) return 1000;
  return 1;
};

/**
 * Scans text for every number that could be a money amount.
 * Each candidate says whether it looks like a count / age / duration (isCount) instead of money.
 */
export const scanBudgetCandidates = (text = "") => {
  if (typeof text !== "string" || !text.trim()) return [];
  const source = text;
  const candidates = [];
  CANDIDATE_REGEX.lastIndex = 0;
  let match = null;

  while ((match = CANDIDATE_REGEX.exec(source)) !== null) {
    if (!match[2]) {
      if (match[0].length === 0) CANDIDATE_REGEX.lastIndex += 1;
      continue;
    }

    const rawNumber = Number.parseFloat(String(match[2]).replace(/,/g, ""));
    if (!Number.isFinite(rawNumber)) continue;

    const leadingCurrency = match[1] || "";
    const scaleToken = match[3] || "";
    const trailingCurrency = match[5] || "";
    const hasCurrency = Boolean(leadingCurrency || trailingCurrency);
    const hasScale = Boolean(scaleToken);
    const numberStart = match.index + match[0].indexOf(match[2]);
    const before = source.slice(Math.max(0, numberStart - 40), numberStart);
    const afterNumber = source.slice(numberStart + String(match[2]).length);
    const afterScale = scaleToken
      ? afterNumber.replace(/^\s*/, "").slice(scaleToken.length)
      : afterNumber;

    // Reject digits glued to letters (e.g. "web3", "v2") — not money.
    const charBefore = source.charAt(numberStart - 1);
    if (/[a-z]/i.test(charBefore) && !leadingCurrency) continue;

    let isCount = false;
    if (!hasCurrency) {
      if (COUNT_UNIT_AFTER_REGEX.test(afterScale)) {
        isCount = true;
      } else if (!hasScale && COUNT_UNIT_AFTER_REGEX.test(afterNumber)) {
        isCount = true;
      } else if (!hasScale && AGE_CONTEXT_BEFORE_REGEX.test(before)) {
        isCount = true;
      } else if (
        !hasScale
        && COUNT_CONTEXT_BEFORE_REGEX.test(before)
        && !BUDGET_WORD_BEFORE_REGEX.test(before)
      ) {
        isCount = true;
      }
    }

    // Dates / phone numbers / years like 2025 without any money signal are not budgets either.
    if (!hasCurrency && !hasScale) {
      if (/^\s*[/-]\s*\d/.test(afterNumber) || /\d\s*[/-]\s*$/.test(before)) isCount = true;
      if (
        /^(?:19|20)\d{2}$/.test(String(match[2]))
        && /\b(?:in|by|since|from|till|until|year|of|before|after)\s*$/i.test(before)
      ) {
        isCount = true;
      }
    }

    candidates.push({
      amount: rawNumber * multiplierFromScale(scaleToken),
      currency: currencyFromToken(leadingCurrency || trailingCurrency) || "INR",
      hasCurrency,
      hasScale,
      isCount,
      scale: scaleToken.toLowerCase(),
      index: match.index,
      raw: match[0].trim(),
    });
  }

  return candidates;
};

/**
 * Picks the most likely money amount in a reply, never using ages or counts.
 * Budget chips are mapped to the top of their band.
 * Returns { amount, currency } or null.
 */
export const parseClientBudgetAmount = (text = "") => {
  if (typeof text !== "string" || !text.trim()) return null;

  const chip = matchClientBudgetChip(text);
  if (chip) {
    if (chip.isOpenEnded) {
      const higherTyped = scanBudgetCandidates(text.replace(/^[^+]*\+/, " "))
        .filter((candidate) => !candidate.isCount && candidate.currency === "INR")
        .map((candidate) => candidate.amount)
        .filter((amount) => Number.isFinite(amount) && amount > chip.amount);
      if (higherTyped.length > 0) {
        return { amount: Math.max(...higherTyped), currency: "INR" };
      }
    }
    return { amount: chip.amount, currency: "INR" };
  }

  const candidates = scanBudgetCandidates(text).filter((candidate) => !candidate.isCount);
  if (candidates.length === 0) return null;

  const strong = candidates.filter((candidate) => candidate.hasCurrency || candidate.hasScale);
  const pool = strong.length > 0 ? strong : candidates;
  const picked = pool[0];
  return { amount: picked.amount, currency: picked.currency };
};

// ---------------------------------------------------------------------------
// Client language mirroring (English / Hindi / Hinglish)
// ---------------------------------------------------------------------------

const DEVANAGARI_REGEX = /[ऀ-ॿ]/;
const HINGLISH_WORD_REGEX =
  /\b(?:kya|kyu|kyun|kyon|hai|hain|ho|hoga|hogi|nahi|nahin|nhi|mera|meri|mere|hamara|hamari|humara|humko|mujhe|muje|aap|aapka|aapki|apna|apni|karna|karni|karo|kariye|kaise|kitna|kitne|kitni|chahiye|chaiye|bhai|yaar|accha|acha|theek|thik|haan|bilkul|bharosa|bhrosa|paisa|paise|kaam|dukaan|dukan|banwana|banana|bana|wala|wali|liye|lekin|par|aur|toh|bhi|sirf|abhi|jaldi|hum|humein|hume|batao|bataiye|samjho|dijiye|chalega)\b/gi;

/**
 * Very small heuristic: Devanagari script => "hindi"; two or more common Hindi words written
 * in Latin script => "hinglish"; otherwise "english".
 */
export const detectClientLanguage = (text = "") => {
  const value = String(text || "");
  if (!value.trim()) return "english";
  if (DEVANAGARI_REGEX.test(value)) return "hindi";
  const hits = value.match(HINGLISH_WORD_REGEX) || [];
  const distinct = new Set(hits.map((word) => word.toLowerCase()));
  if (distinct.size >= 2) return "hinglish";
  return "english";
};

export const CLIENT_LANGUAGE_MIRROR_RULE =
  "LANGUAGE: Reply in the same language the client uses. If they write in Hindi (Devanagari), reply in Hindi. If they write Hinglish (Hindi in English letters), reply in Hinglish. Otherwise reply in English. Keep option/chip labels exactly as given.";

// ---------------------------------------------------------------------------
// Fixed CATA copy
// ---------------------------------------------------------------------------

export const CATA_OPENING_MESSAGE =
  "Hi! I'm Cata. Answer a few quick questions and get your free proposal. What's your business called?";

const TRUST_REPLIES = {
  english:
    "You get your own project manager, a fixed price, and a money-back guarantee. Shall we build your proposal?",
  hinglish:
    "Aapko apna project manager milega, fixed price, aur money-back guarantee. Chalo, aapka proposal banate hain?",
  hindi:
    "आपको अपना प्रोजेक्ट मैनेजर, फिक्स्ड प्राइस और मनी-बैक गारंटी मिलती है। क्या हम आपका प्रपोज़ल बनाएं?",
};

const LOW_BUDGET_REPLIES = {
  english: "No problem. Let's start with what fits your budget.",
  hinglish: "Koi baat nahi. Jo aapke budget mein fit ho, wahi se shuru karte hain.",
  hindi: "कोई बात नहीं। जो आपके बजट में फिट हो, वहीं से शुरू करते हैं।",
};

export const buildTrustReply = (language = "english") =>
  TRUST_REPLIES[language] || TRUST_REPLIES.english;

export const buildLowBudgetReply = (language = "english") =>
  LOW_BUDGET_REPLIES[language] || LOW_BUDGET_REPLIES.english;

export const CATA_TRUST_REPLY = TRUST_REPLIES.english;
export const CATA_LOW_BUDGET_REPLY = LOW_BUDGET_REPLIES.english;

const TRUST_QUESTION_REGEX =
  /\b(?:why\s+(?:should|would|do|must|can)\s+(?:i|we)\s+(?:trust|believe|choose|pick|go with|hire|use)|can\s+(?:i|we)\s+trust|how\s+(?:can|do|would)\s+(?:i|we)\s+(?:trust|know\s+(?:you|this)\s+(?:is|are)\s+(?:legit|real|genuine))|(?:is|are)\s+(?:this|you|catalance)\s+(?:legit|legitimate|genuine|real|safe|a\s+scam|trustworthy|reliable)|why\s+(?:catalance|you|choose\s+(?:you|catalance))\b|any\s+guarantee|is\s+there\s+(?:a|any)\s+guarantee|trust\s+you|trust\s+catalance)/i;

const HINGLISH_TRUST_REGEX =
  /\b(?:bharosa|bhrosa|bharose|vishwas|yakeen|yakin|bharosemand|fraud\s+to\s+nahi|scam\s+to\s+nahi|kyu\s+(?:chune|choose|lu|le|karu|karein)|kyun\s+(?:chune|choose|lu|le|karu|karein))\b|भरोसा|विश्वास|यकीन/i;

/** True when the user is asking why they should trust / choose Catalance. */
export const isTrustQuestion = (text = "") => {
  const value = String(text || "").trim();
  if (!value) return false;
  return TRUST_QUESTION_REGEX.test(value) || HINGLISH_TRUST_REGEX.test(value);
};

// ---------------------------------------------------------------------------
// Client-facing question filtering
// ---------------------------------------------------------------------------

// Tech-stack questions are never asked of clients; the internal proposal defaults them.
const TECH_STACK_QUESTION_REGEX =
  /\b(?:tech(?:nology|nologies)?[\s_-]*stack|tech[\s_-]*preference|frontend|front[\s_-]end|backend|back[\s_-]end|framework|frameworks|database|databases|db[\s_-]*preference|hosting|host\s+(?:it|the|your)|server[\s_-]*(?:side|setup|preference)?|programming\s+language|coding\s+language|dev[\s_-]*framework|devops|cloud\s+provider|infrastructure)\b/i;

export const isTechStackQuestion = (question = {}) => {
  const haystack = `${question?.slug || ""} ${question?.id || ""} ${question?.text || ""} ${question?.question || ""}`
    .replace(/_/g, " ");
  if (!haystack.trim()) return false;
  // Never drop the budget or name questions even if they mention "server" etc.
  if (/\b(?:budget|name|timeline|deadline)\b/i.test(haystack)) return false;
  return TECH_STACK_QUESTION_REGEX.test(haystack);
};

// Platform / brand-affiliation questions ("Are you part of the Google team?") are never asked.
const AFFILIATION_QUESTION_REGEX =
  /\b(?:are\s+you\s+(?:part\s+of|with|from|on)\s+(?:the\s+)?[\w\s]{0,30}team|which\s+team|your\s+role\s+there|affiliat(?:ed|ion)\s+with)\b/i;

export const isAffiliationQuestion = (question = {}) =>
  AFFILIATION_QUESTION_REGEX.test(
    `${question?.slug || ""} ${question?.text || ""} ${question?.question || ""}`.replace(/_/g, " ")
  );

export const isClientHiddenQuestion = (question = {}) =>
  isTechStackQuestion(question) || isAffiliationQuestion(question);

// ---------------------------------------------------------------------------
// Prompt rules shared by every client-facing CATA prompt
// ---------------------------------------------------------------------------

export const CLIENT_CHAT_LAUNCH_RULES = [
  CLIENT_LANGUAGE_MIRROR_RULE,
  "NEVER ask the same question twice. If the client already answered something (even indirectly or earlier in the chat), use that answer and move on.",
  "NAME: you are Cata (write it exactly so). Read the client's requirement first; ask the business or brand name only after it, and only if the client has not given it.",
  "NEVER ask about tech stack: no frontend framework, backend, database, hosting, server or programming-language questions. The team picks these internally.",
  "NEVER ask whether the client is part of / works at / is affiliated with a famous company or platform team (e.g. Google, Instagram). Accept the business name they give.",
  `BUDGET: offer exactly these choices: ${CLIENT_BUDGET_CHIP_LABELS.join(" | ")}. Never treat ages, counts or durations (e.g. "I'm 25", "5 pages", "10 products", "3 years") as a budget.`,
  `LOW BUDGET: never refuse or push the client to raise their budget. Say "${CATA_LOW_BUDGET_REPLY}" and scope the offer down to fit the budget.`,
  `TRUST: if the client asks why they should trust or choose us, reply: "${CATA_TRUST_REPLY}"`,
].join("\n");

// Rules for the proposal writer when the budget is low.
export const buildLowBudgetProposalRule = (budgetAmountInr = 0) => {
  const amount = Number(budgetAmountInr);
  if (!Number.isFinite(amount) || amount <= 0) return "";
  return [
    `The client's budget is about ₹${Math.round(amount).toLocaleString("en-IN")}.`,
    "Scope the proposal DOWN so the total fits inside this budget: keep only the essential deliverables, move nice-to-haves into an optional 'Later phase' list, and price the core scope within the budget.",
    "Do not tell the client to increase the budget and do not upsell.",
  ].join(" ");
};
