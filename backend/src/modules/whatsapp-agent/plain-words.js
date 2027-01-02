// Last-step wording filter for everything the WhatsApp chat (and the /try demo) shows a user.
// Catalance's chat says "expert" instead of "freelancer" and uses everyday words. This runs on the
// final message object, so model replies, questionnaire text and error messages are covered too.
// Only display text changes: ids, URLs, paths and other machine fields are left exactly as they are.

const SWAPS = [
  // Article first, so "a freelancer" doesn't become "a expert".
  [/\b(a)\s+freelancer\b/g, "an expert"],
  [/\b(A)\s+freelancer\b/g, "An expert"],
  [/\b(a)\s+Freelancer\b/g, "an Expert"],
  [/\b(A)\s+Freelancer\b/g, "An Expert"],
  [/\bFREELANCERS\b/g, "EXPERTS"],
  [/\bFREELANCER\b/g, "EXPERT"],
  [/\bfreelancers\b/g, "experts"],
  [/\bFreelancers\b/g, "Experts"],
  [/\bfreelancer\b/g, "expert"],
  [/\bFreelancer\b/g, "Expert"],
  [/\bfreelancing\b/g, "expert work"],
  [/\bFreelancing\b/g, "Expert work"],
  [/\bfreelance\b/g, "expert"],
  [/\bFreelance\b/g, "Expert"],
  // Website jargon -> plain words.
  [/\bvetted\b/g, "trusted"],
  [/\bVetted\b/g, "Trusted"],
  [/\bonboarding\b/g, "sign-up"],
  [/\bOnboarding\b/g, "Sign-up"],
];

const swapWords = (text) => {
  let out = text;
  for (const [pattern, replacement] of SWAPS) out = out.replace(pattern, replacement);
  return out;
};

// Links inside a sentence ("Join here: https://catalance.in/freelancer/onboarding") are machine
// values too: only the words around them are rewritten.
const LINK_IN_TEXT_RE = /(https?:\/\/\S+|www\.\S+)/i;
const LINK_SPLIT_RE = /(https?:\/\/\S+|www\.\S+)/gi;

/** Rewrites one piece of display text. */
export const toPlainText = (text) => {
  if (typeof text !== "string" || !text) return text;
  // A bare link or path is a machine value even when it sits in a text field.
  if (/^(https?:\/\/|\/)\S*$/i.test(text.trim())) return text;
  if (!LINK_IN_TEXT_RE.test(text)) return swapWords(text);
  // split() with a capturing group puts the links at the odd indexes.
  return text
    .split(LINK_SPLIT_RE)
    .map((part, index) => (index % 2 === 1 ? part : swapWords(part)))
    .join("");
};

// Keys whose values are never shown as words: ids, links and routing data.
const MACHINE_KEY_RE = /(^id$|Id$|_id$|^ids?$|url|href|link|path|^to$|^type$|^name$|^action$|^role$|^status$|^mode$|^step$|^image|^avatar|^photo|^wamid$|^phone)/i;

/** Deep-copies a message and rewrites its display strings with `rewrite` (machine fields are left alone). */
const mapDisplayText = (value, rewrite, key = "") => {
  if (typeof value === "string") return key && MACHINE_KEY_RE.test(key) ? value : rewrite(value);
  if (Array.isArray(value)) return value.map((item) => mapDisplayText(item, rewrite, key));
  if (value && typeof value === "object") {
    const out = {};
    for (const [childKey, child] of Object.entries(value)) out[childKey] = mapDisplayText(child, rewrite, childKey);
    return out;
  }
  return value;
};

/**
 * Deep-copies a message (WhatsApp payload or demo reply) and rewrites its display strings.
 * `name` is skipped because it holds people's names and the WhatsApp "cta_url" action name.
 */
export const toPlainWords = (value) => mapDisplayText(value, toPlainText);

// ---------------------------------------------------------------- no dashes, no emojis
// The last step before a message leaves (whatsapp-sender.js): client texts never have dashes or
// emojis, whoever wrote them (the team's messages, the AI, the price table). Ranges read "2 to 3",
// a dash between two parts becomes ": " or ", ", a "- " bullet becomes "• ". Hyphens inside words
// ("e-commerce"), links, emails, phone numbers and dates are kept exactly. ₹, •, *bold* and _italic_ stay.

// Kept exactly: links, emails, phone numbers (+91 98765 43210), dates (2026-12-29, 29-12-2026).
const KEEP_RE =
  /(https?:\/\/\S+|www\.\S+|[^\s@<>()"',;:]+@[^\s@<>()"',;:]+\.[a-z]{2,}|(?:\+\d{1,3}[\s-]?)?(?<!\d)[6-9]\d{4}[\s-]?\d{5}(?!\d)|\+\d[\d\s-]{8,}\d|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\b)/gi;
// Placeholders use private-use characters, which never come in a real message.
const SLOT = (index) => `\uE000${index}\uE001`;
const SLOT_RE = /\uE000(\d+)\uE001/g;

// Emoji and pictographs (★ ✓ and the like too), with their joiners, variation selectors, keycaps,
// skin tones and flags. ©, ® and ™ are not emoji in a sentence: kept.
const EMOJI_RE =
  /(?:(?![©®™])\p{Extended_Pictographic}|[\u2600-\u27BF\u2B00-\u2BFF\u2190-\u21FF\u{1F000}-\u{1FAFF}\u{E0020}-\u{E007F}]|\uFE0E|\uFE0F|\u200D|\u20E3)+/gu;
const DEVANAGARI_RE = /[\u0900-\u097F]/;
// A number (with ₹, Rs, k, L, lakh, crore, am/pm or %) right before a dash and a number after it.
const RANGE_RE = /((?:₹|Rs\.?\s?)?\d(?:[\d,.:]*\d)?\s?(?:k|K|L|lakhs?|Lakhs?|cr|crores?|am|pm|AM|PM|%|x)?)\s*[-–—]\s*(?=(?:₹|Rs\.?\s?)?\d)/g;

const cleanLine = (line) => {
  let out = line;
  // A line of dashes (a divider) goes; a "- " / "– " bullet becomes "• ".
  if (/^\s*[-–—_=]{3,}\s*$/.test(out)) return "";
  out = out.replace(/^(\s*)[-–—](\s+)/, "$1•$2");
  out = out.replace(RANGE_RE, (match, left) => `${left} ${DEVANAGARI_RE.test(line) ? "से" : "to"} `);
  // "Mon–Sat": an en dash between two words is a range too.
  out = out.replace(/(\p{L})\u2013(\p{L})/gu, `$1 ${DEVANAGARI_RE.test(line) ? "से" : "to"} $2`);
  // Any other dash between two parts: "Website – Sweet Crumbs" → "Website: Sweet Crumbs" (a short
  // name before it and no colon yet), else a comma. A dash at the end of a line goes.
  let built = "";
  let last = 0;
  for (const match of out.matchAll(/[ \t]*[–—]+[ \t]*|[ \t]+-+[ \t]+|[ \t]+-+$/g)) {
    const left = (built + out.slice(last, match.index)).replace(/[ \t]+$/, "");
    const right = out.slice(match.index + match[0].length);
    let separator;
    if (!left.trim() || !right.trim()) separator = "";
    else if (/[,.:;!?•(]$/.test(left)) separator = " ";
    else if (/\uE001$/.test(left)) separator = ", "; // after a link: a colon could become part of it
    else {
      const words = left.replace(/^[\s•*_]+/, "").split(/\s+/).filter(Boolean).length;
      separator = !left.includes(":") && words <= 6 ? ": " : ", ";
    }
    built = left + separator;
    last = match.index + match[0].length;
  }
  return built + out.slice(last);
};

const EMOJI_MARK = "\u0001";

// ---------------------------------------------------------------- round 8 (B1): one plus before GST
// An open ended range ends in "+" ("₹60,000 to ₹1 lakh+"); with "+ 18% GST" after it, it read "₹1 lakh+ +
// 18% GST" (senior's 2 Jan list 3.3). The shared fix for every such text (range line, price card, summary,
// proposal card, the AI's words): the top reads "₹1 lakh or more + 18% GST" (Hinglish "ya zyada", Hindi
// "या ज़्यादा"). createTexts (brain/messages.js) applies it in the chat's language; toClientText (the last
// step before a message leaves) catches the rest.
const OR_MORE = Object.freeze({ en: "or more", hinglish: "ya zyada", hi: "या ज़्यादा" });
const DOUBLE_PLUS_RE = /(\d[\d,.]*(?:\s?(?:k|K|L|lakhs?|Lakhs?|lacs?|cr|crores?|लाख|करोड़))?)\+(\*{0,2}|_?)[ \t]*\+[ \t]*(?=\d+(?:\.\d+)?\s*%\s*GST)/g;
const HINGLISH_HINT_RE = /\b(hai|hain|mein|aap|aapka|aapki|hota|hote|hoti|zyadatar|keemat|lagega|kitna)\b/i;

/** "₹1 lakh+ + 18% GST" → "₹1 lakh or more + 18% GST" (lang: en, hinglish, hi; guessed from the text when not given). */
export const singleGstPlus = (text, lang = null) => {
  if (typeof text !== "string" || !text.includes("+")) return text;
  return text.replace(DOUBLE_PLUS_RE, (match, amount, mark, offset, whole) => {
    const language = lang && OR_MORE[lang] ? lang : DEVANAGARI_RE.test(whole) ? "hi" : HINGLISH_HINT_RE.test(whole) ? "hinglish" : "en";
    return `${amount} ${OR_MORE[language]}${mark} + `;
  });
};

/** One display text without dashes or emojis (see above). */
export const toClientText = (text) => {
  if (typeof text !== "string" || !text) return text;
  if (/^(https?:\/\/|\/)\S*$/i.test(text.trim())) return text;
  const kept = [];
  let out = singleGstPlus(text).replace(KEEP_RE, (match) => {
    kept.push(match);
    return SLOT(kept.length - 1);
  });
  // Typographic hyphens and the minus sign are hyphens.
  out = out.replace(/[\u2010\u2011\u2212]/g, "-");
  // An emoji at the start of a line goes with its space; between two words it leaves one space.
  out = out
    .replace(EMOJI_RE, EMOJI_MARK)
    .replace(new RegExp(`(^|\\n)[ \\t]*(?:${EMOJI_MARK}[ \\t]*)+`, "g"), "$1")
    .replace(new RegExp(`[ \\t]*(?:${EMOJI_MARK}[ \\t]*)+`, "g"), " ");
  out = out
    .split("\n")
    .map(cleanLine)
    .join("\n")
    .replace(/(\S)[ \t]{2,}/g, "$1 ") // indents at the start of a line stay
    .replace(/(\S) +([,.!?;:।])/g, "$1$2")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]+$/, "");
  return out.replace(SLOT_RE, (match, index) => kept[Number(index)] ?? match);
};

/** Deep-copies a message and makes every display text dash- and emoji-free (ids, links and names stay). */
export const toClientWords = (value) => mapDisplayText(value, toClientText);
