// Round 8 (B3, senior's "Catalance launch: final fix list", 2 Jan 2027, 3.4): the "What's included" list
// repeated the client's raw answers and contradicted itself ("20 to 50 products" next to "200 products",
// "Contact / Lead Forms" next to "enquiry form"). Pure helpers, no I/O, shared by quote.js singleIncludes
// (the list) and summary.js summaryFeatures (the client's features):
//
//   cleanFeatureText("it is a clinic. I want online appointment booking") → ["Online appointment booking"]
//       a raw answer → the features in it: one per sentence, "I want" / "please add" / "mujhe ... chahiye"
//       taken off, a sentence about the business itself ("it is a clinic", "we are a salon") left out.
//       A plain item ("3D Walkthrough", "Meta (Facebook, Instagram)", "8 posts") comes back as it is.
//   conceptsOf("Contact / Lead Forms") → ["contact_form"]   the feature an item is about (same meaning)
//   sameMeaning(a, b)                  → true when two items name the same feature in other words
//   countOf("20 to 50 products")       → { noun: "product", exact: false }; "200 products" → exact: true
//   sameCountNoun(a, b)                → both are a count of the same thing (products, pages, posts...)
//   tidyFeatures(items)                → the client's features said once: no repeat, one count of a thing (their
//                                        own number beats a range), the same feature in other words once
//
// Round 6 rules still hold: nothing is invented here (items are only kept, cleaned or left out) and named
// details ("8 posts", "6 pages", "Hindi") stay.

const oneLine = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const upperFirst = (text) => text.replace(/^\p{Ll}/u, (c) => c.toUpperCase());

// ------------------------------------------------------------------ same meaning
// Words clients and price rows use for the same feature. An item may name two ("online booking with payment").
const CONCEPTS = Object.freeze([
  [
    "contact_form",
    /\b(?:contact|lead|leads|enquiry|enquiries|inquiry|inquiries|query|queries|callback|call ?back|quote request)(?:\s*(?:\/|&|and|or)\s*(?:contact|lead|leads|enquiry|inquiry|query))*\s*(?:us\s+)?forms?\b|\blead capture\b|\bpoochtaach form\b|संपर्क फ़ॉर्म|संपर्क फॉर्म|पूछताछ फ़ॉर्म|पूछताछ फॉर्म/i,
  ],
  [
    "booking",
    /\b(?:appointments?|bookings?|reservations?|book(?:ing)? (?:a |an )?(?:slots?|tables?|appointments?|visits?|sessions?)|slot booking|schedul(?:e|ing) (?:appointments?|visits?))\b|अपॉइंटमेंट|बुकिंग/i,
  ],
  [
    "payments",
    /\b(?:online payments?|payments? online|payment gateway|pay online|upi(?: payments?)?|razorpay|card payments?|accept(?:ing)? payments?|payment (?:options?|integration))\b|ऑनलाइन पेमेंट|पेमेंट गेटवे/i,
  ],
  ["whatsapp", /\bwhats ?app\b(?!\s*(?:bot|chat ?bot|automation|api|marketing|business api|campaigns?))/i],
  ["gallery", /\b(?:photo|image|picture|product|portfolio|work)?\s*galler(?:y|ies)\b|गैलरी/i],
  ["map", /\b(?:google maps?|location maps?|maps? (?:location|integration)|location on (?:a )?map)\b|मैप/i],
  ["reviews", /\b(?:testimonials?|customer reviews?|google reviews?|reviews? section)\b|रिव्यू/i],
  ["blog", /\bblogs?(?: section| page)?\b|ब्लॉग/i],
  ["login", /\b(?:log ?ins?|sign ?ins?|user accounts?|customer accounts?|member(?:ship)? (?:area|login))\b|लॉगिन/i],
  ["cart", /\b(?:shopping )?cart\b|\bcheckout\b/i],
  ["tracking", /\b(?:order|delivery|shipment|parcel) tracking\b|\btrack(?:ing)? (?:orders?|deliver(?:y|ies))\b/i],
  ["menu", /\b(?:online |digital )?menu\b|मेन्यू/i],
]);

/** The features an item is about ("Contact / Lead Forms" → ["contact_form"]); [] for anything else. */
export const conceptsOf = (item) => {
  const text = oneLine(item);
  if (!text) return [];
  return CONCEPTS.filter(([, pattern]) => pattern.test(text)).map(([id]) => id);
};

/** Two items name the same feature in other words ("Contact / Lead Forms" and "enquiry form"). */
export const sameMeaning = (a, b) => {
  const left = new Set(conceptsOf(a));
  return left.size > 0 && conceptsOf(b).some((id) => left.has(id));
};

// ------------------------------------------------------------------ counts
const NOUN = "([a-z]{3,})";
const RANGE_RES = [
  new RegExp(`\\b\\d[\\d,]*\\s*(?:to|se|-|–)\\s*\\d[\\d,]*\\s*${NOUN}`, "i"), // 20 to 50 products
  new RegExp(`\\b(?:less than|fewer than|under|below|up ?to|upto|more than|over|above|at least|around|about|approx(?:imately)?)\\s+\\d[\\d,]*\\s*\\+?\\s*${NOUN}`, "i"),
  new RegExp(`\\b\\d[\\d,]*\\s*\\+\\s*${NOUN}`, "i"), // 50+ products
  new RegExp(`\\b\\d[\\d,]*\\s*se\\s+(?:kam|zyada|jyada|adhik|upar)\\s+${NOUN}`, "i"), // 20 se kam products
];
const EXACT_RE = new RegExp(`(?<![\\d,])\\d[\\d,]*\\s*${NOUN}`, "i");
const NOT_NOUN = new Set(["to", "se", "and", "aur", "the", "per", "more", "less", "than"]);
const singular = (word) =>
  word
    .toLowerCase()
    .replace(/ies$/, "y")
    .replace(/(ss|x|ch|sh)es$/, "$1")
    .replace(/(?<!s)s$/, "");

/** { noun, exact } of a count item ("200 products" → exact; "20 to 50 products", "up to 50 products" → a range); null otherwise. */
export const countOf = (item) => {
  const text = oneLine(item);
  if (!/\d/.test(text)) return null;
  for (const pattern of RANGE_RES) {
    const noun = text.match(pattern)?.[1];
    if (noun && !NOT_NOUN.has(noun.toLowerCase())) return { noun: singular(noun), exact: false };
  }
  const noun = text.match(EXACT_RE)?.[1];
  return noun && !NOT_NOUN.has(noun.toLowerCase()) ? { noun: singular(noun), exact: true } : null;
};

/** Both items count the same thing ("200 products" and "20 to 50 products"). */
export const sameCountNoun = (a, b) => {
  const left = countOf(a);
  return Boolean(left) && left.noun === countOf(b)?.noun;
};

// round 9 (senior's live check, 2 Jan): "What's included" still said "200 products" with a count of the same
// thing in other words. Products, items, SKUs and listings are one kind; a count whose noun is not next to the
// number ("Product setup (up to 20)", "Products: up to 20") counts as that kind too.
const KIND_GROUPS = Object.freeze([["product", "item", "sku", "listing", "catalog", "catalogue", "variant"]]);
const kindOf = (noun) => KIND_GROUPS.find((group) => group.includes(noun))?.[0] || noun;
const wordsOf = (text) => (oneLine(text).toLowerCase().match(/\p{L}+/gu) || []).map(singular);

/** The kind of thing an item counts ("Up to 20 items" → "product"); null when it gives no count. */
export const countKind = (item) => {
  const count = countOf(item);
  return count ? kindOf(count.noun) : null;
};

/** Both items give a count of the same kind of thing ("200 products", "Upload up to 20 items", "Product setup (up to 20)"). */
export const sameCountKind = (a, b) => {
  const left = countOf(a);
  const right = countOf(b);
  if (left && right) return kindOf(left.noun) === kindOf(right.noun);
  const one = left || right;
  const other = left ? b : a;
  if (!one || !/\d/.test(oneLine(other))) return false;
  const kind = kindOf(one.noun);
  return wordsOf(other).some((word) => kindOf(word) === kind);
};

// ------------------------------------------------------------------ a raw answer → its features
// "I want", "we need", "please add", "mujhe", "also" at the start; "chahiye", "please" at the end.
// "I have 200 products" / "there are 50 pages": the count is the detail ("200 products").
const FILLER_START_RE =
  /^(?:(?:and|also|plus|aur)\s+)?(?:(?:i|we)\s+(?:also\s+)?(?:want|need|would like|'d like|require|wish)(?:\s+(?:to\s+have|to\s+get))?|(?:please|pls|kindly)(?:\s+(?:add|include|make|give))?|(?:mujhe|hume|humein|hamein|muje)(?:\s+bhi)?|(?:need|want)|(?:(?:i|we)\s+(?:will\s+)?have|it\s+(?:has|will have)|there\s+(?:are|will be))(?=\s+(?:about\s+|around\s+|approx\.?\s+|over\s+|more than\s+|nearly\s+|almost\s+)?\d))\s+/i;
const FILLER_END_RE = /\s+(?:bhi chahiye|chahiye(?:\s+tha)?|hona chahiye|please|pls|bhi)$/i;
const ARTICLE_RE = /^(?:a|an|the|some|ek)\s+/i;
// A sentence about the business itself, not a feature: "it is a clinic", "we are a salon", "I have a bakery"
// (never one with a count in it: "I have 200 products" is a detail).
const ABOUT_BUSINESS_RE =
  /^(?!.*\d)(?:it|this|that|we|i|mine|ours?|my business|our business|my shop|our shop)\s*(?:'s|’s|is|are|am|was|run|runs|own|owns|have|has)\s+(?:a|an|the|my|our|one)?\s*[\p{L}\s-]{2,40}$/iu;
// A sentence break: ". " after a word (not "Dr." / "Pvt." / a decimal) or "!" / "?".
const SENTENCE_RE = /(?<![\d]|\b(?:dr|mr|mrs|ms|st|pvt|ltd|co|inc|no|vs|etc))[.!?]+(?:\s+|$)/i;

/** The comma parts of a sentence, never inside brackets or a number ("Meta (Facebook, Instagram)", "₹5,000"). */
const clausesOf = (sentence) => {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < sentence.length; i += 1) {
    const c = sentence[i];
    if (c === "(" || c === "[") depth += 1;
    else if ((c === ")" || c === "]") && depth > 0) depth -= 1;
    else if (c === "," && depth === 0) {
      const inNumber = /\d/.test(sentence[i - 1] || "") && /^\d{2,3}(?!\d)/.test(sentence.slice(i + 1));
      if (!inNumber) {
        parts.push(sentence.slice(start, i));
        start = i + 1;
      }
    }
  }
  parts.push(sentence.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
};
/** A sentence without its parts about the business itself ("Contact / Lead Forms, it is a clinic" → "Contact / Lead Forms"). */
const withoutBusinessClauses = (sentence) => {
  const clauses = clausesOf(sentence);
  if (clauses.length < 2) return sentence;
  return clauses.filter((clause) => !ABOUT_BUSINESS_RE.test(clause.replace(/[.;:!?]+$/, ""))).join(", ");
};

/**
 * The features in one answer, in order. A plain item comes back unchanged (as a one-item list); a raw
 * sentence is cut into its features: "it is a clinic. I want online appointment booking" → ["Online
 * appointment booking"]. [] when nothing in it is a feature.
 */
export const cleanFeatureText = (value) => {
  const text = oneLine(value);
  if (!text) return [];
  const sentences = text.split(SENTENCE_RE).map((part) => part.trim()).filter(Boolean);
  const aboutClause = sentences.some((sentence) => withoutBusinessClauses(sentence) !== sentence);
  const raw = sentences.length > 1 || aboutClause || FILLER_START_RE.test(text) || FILLER_END_RE.test(text) || ABOUT_BUSINESS_RE.test(text);
  if (!raw) return [text];
  const out = [];
  for (const sentence of sentences) {
    let part = withoutBusinessClauses(sentence).replace(/[.;:!?]+$/, "").trim();
    if (!part || ABOUT_BUSINESS_RE.test(part)) continue;
    for (let i = 0; i < 2; i += 1) part = part.replace(FILLER_START_RE, "").trim();
    part = part.replace(FILLER_END_RE, "").replace(ARTICLE_RE, "").trim();
    if (part.length < 2 || ABOUT_BUSINESS_RE.test(part)) continue;
    out.push(upperFirst(part));
  }
  return out;
};

// ------------------------------------------------------------------ the client's features, said once
/**
 * The client's features without contradictions or repeats, in their order: the same item once; one count of a
 * thing (their own number replaces a range in place: "200 products", never next to "20 to 50 products"; else
 * the first count they gave stays); the same feature in other words once ("Contact / Lead Forms", "enquiry form").
 */
export const tidyFeatures = (items = []) => {
  const out = [];
  for (const raw of Array.isArray(items) ? items : []) {
    const item = oneLine(raw);
    if (!item || out.some((kept) => kept.toLowerCase() === item.toLowerCase())) continue;
    const count = countOf(item);
    const clash = count ? out.findIndex((kept) => countKind(kept) === kindOf(count.noun)) : -1; // round 9: the same kind
    if (clash >= 0) {
      if (count.exact && !countOf(out[clash]).exact) out[clash] = item;
      continue;
    }
    if (out.some((kept) => sameMeaning(kept, item))) continue;
    out.push(item);
  }
  return out;
};
