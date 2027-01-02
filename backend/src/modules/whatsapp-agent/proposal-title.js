// The proposal's title (round 6, R5; senior's 31 Dec review: "Wrong proposal title. It used the first
// message, 'Gym Instagram, budget 8000 mahina'"). Pure: no I/O, so both engines and the tests share it.
//
//   proposalTitle({ businessName, businessType, service, t })
//     → "Social Media Marketing for Iron Paradise"   (a business name: Messages → labels.project_title)
//     → "Gym: Social Media Marketing"                (no name: the business type and the service,
//                                                     Messages → labels.project_title_type)
//     → "Social Media Marketing"                     (neither)
//     Never the client's first message, never budget or money words.
//   businessTypeOf({ businessText, business, texts }) → "Gym", "Real estate" (the client's own word), or null
//   cleanBusinessName("Smile Studio Dental, it is a clinic in Pune") → "Smile Studio Dental" (round 8, B3: a name
//                                                       answer with more words in it; null when no name is left)
//   withTitle(markdown, title)                        → the proposal with that title as its "# " heading and
//                                                       in a "Project Name:" / "Project Title:" line
//
// The title is the project's name on the website, so it is in English (the team's words: `t` = turn.tEn).

import { extractFields } from "./sales/understand.js";
import { BUSINESSES } from "./sales/constants.js";

const MAX_TITLE = 80;
const oneLine = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const clamp = (text, max) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const upperFirst = (text) => text.replace(/^\p{Ll}/u, (c) => c.toUpperCase());

// Words that are about money or time, never part of a business type ("budget 8000 mahina").
const NOT_TYPE_RE =
  /\d|₹|\b(?:budget|bajat|rs|inr|rupees?|rupaye|rupay|lakh|lakhs|lac|thousand|hazaar|hazar|k|month|monthly|mahina|mahine|per|price|cost|kitna|kitne|kharcha|urgent|asap|need|want|chahiye)\b|बजट|रुपये|महीने/i;

/** The client's word for a business, tidied: "real estate" → "Real estate"; null when it is long or about money. */
const cleanType = (value) => {
  const text = oneLine(value).replace(/^(?:a|an|the|my|our)\s+/i, "").replace(/[.,;:!?]+$/, "");
  if (!text || text.length > 30 || text.split(" ").length > 3 || NOT_TYPE_RE.test(text)) return null;
  return upperFirst(text);
};

/**
 * The business type for a title: the client's own word (brief.businessText), else the word found in what
 * they wrote (`texts`, in order: first message, description, answers), else the business list's name
 * ("Real estate"); null when nothing is known. Never a business called "Other".
 */
export const businessTypeOf = ({ businessText = null, business = null, texts = [] } = {}) => {
  const own = cleanType(businessText);
  if (own) return own;
  for (const text of Array.isArray(texts) ? texts : [texts]) {
    const value = oneLine(text);
    if (!value) continue;
    let found = null;
    try {
      found = cleanType(extractFields(value)?.businessText);
    } catch {
      found = null;
    }
    if (found) return found;
  }
  const def = BUSINESSES.find((entry) => entry.key === business);
  return def && def.key !== "other" ? def.title.split(" / ")[0] : null;
};

// round 8 (B3, senior's 2 Jan list 3.5): the business name answer may carry more words ("Smile Studio Dental,
// it is a clinic", "My clinic is called Smile Studio Dental", "Name: Brew Point"). The title keeps only the name.
const NAME_LEAD_RE =
  /^(?:(?:hi|hello|namaste)[\s,!]+|(?:the\s+)?(?:business|brand|company|shop|store|clinic|salon|restaurant|cafe|firm)?\s*name\s*(?:is|:|-)\s*|(?:it'?s|it is|its|this is|we are|we're|i am|i'm|mine is)\s+(?:called\s+|named\s+)?|(?:my|our)\s+(?:[\p{L}-]+\s+){0,2}(?:is\s+)?(?:called|named)\s+|(?:my|our)\s+(?:business|brand|company|shop|store|clinic|salon|restaurant|cafe|startup|firm|boutique|studio)\s+(?:is\s+)?|(?:called|named)\s+)/iu;
// Not a name: no name yet, a business type ("a clinic"), money words.
const NOT_NAME_RE =
  /^(?:a|an)\s|^(?:no|none|nothing|na|n\/a|not (?:yet|decided|sure)|abhi nahi|koi nahi|pata nahi|skip|same|-+)$|\b(?:not decided|no name|don'?t have|dont have|budget|price|rupees?|lakh|thousand)\b|₹/i;
// A sentence break: ". " after a word that is not an abbreviation ("Dr. Batra", "Pvt. Ltd."), "!" or "?".
const NAME_BREAK_RE = /(?<![\d]|\b(?:dr|mr|mrs|ms|st|pvt|ltd|co|inc|no))[.!?]+(?:\s+|$)|\s[-–—]\s|[,;(|\n]/i;

/** The business name alone, from a name answer that may say more; null when no name is left. */
export const cleanBusinessName = (value) => {
  let text = oneLine(String(value ?? "").split(/\r?\n/)[0]);
  text = text.split(NAME_BREAK_RE)[0].trim();
  for (let i = 0; i < 2; i += 1) text = text.replace(NAME_LEAD_RE, "").trim();
  text = text.replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").replace(/[.,;:!?]+$/, "").trim();
  if (text.length < 2 || text.split(" ").length > 6 || NOT_NAME_RE.test(text)) return null;
  return clamp(text, 60);
};

const filled = (t, key, vars) => {
  if (typeof t !== "function") return "";
  try {
    const text = oneLine(t(key, vars));
    return text && text !== key && !/[{}]/.test(text) ? text : "";
  } catch {
    return "";
  }
};

/** The title: the business name, else the business type and the service, else the service. */
export const proposalTitle = ({ businessName = null, businessType = null, service = null, t = null } = {}) => {
  const work = oneLine(service).replace(/\s*\([^()]*\)\s*$/, "") || "Project";
  const name = cleanBusinessName(businessName) || ""; // round 8 (B3): the name alone, never the rest of the answer
  if (name) return clamp(filled(t, "labels.project_title", { service: work, business: name }) || `${work} for ${name}`, MAX_TITLE);
  const type = cleanType(businessType);
  if (type) return clamp(filled(t, "labels.project_title_type", { service: work, business: type }) || `${type}: ${work}`, MAX_TITLE);
  return clamp(upperFirst(work), MAX_TITLE);
};

const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The proposal with `title` as its first "# " heading (added when it has none) and its "Project Name:" value. */
export const withTitle = (markdown, title) => {
  const name = oneLine(title);
  const source = String(markdown ?? "");
  if (!name) return source;
  const labelled = source.replace(
    /^(\s*[-*]?\s*\*{0,2}project\s+(?:title|name)\*{0,2}\s*:\s*\*{0,2}\s*)(.+?)(\s*\*{0,2}\s*)$/gim,
    (_match, label, _value, end) => `${label}${name}${end}`
  );
  if (/^#\s+.+$/m.test(labelled)) return labelled.replace(/^#\s+.+$/m, () => `# ${name}`);
  return `# ${name}\n\n${labelled.replace(new RegExp(`^\\s*${escapeRe(name)}\\s*\\n`), "")}`.trimEnd();
};
