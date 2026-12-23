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

/**
 * Deep-copies a message (WhatsApp payload or demo reply) and rewrites its display strings.
 * `name` is skipped because it holds people's names and the WhatsApp "cta_url" action name.
 */
export const toPlainWords = (value, key = "") => {
  if (typeof value === "string") return key && MACHINE_KEY_RE.test(key) ? value : toPlainText(value);
  if (Array.isArray(value)) return value.map((item) => toPlainWords(item, key));
  if (value && typeof value === "object") {
    const out = {};
    for (const [childKey, child] of Object.entries(value)) out[childKey] = toPlainWords(child, childKey);
    return out;
  }
  return value;
};
