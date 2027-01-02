// Round 7 (S2): a part or task name never carries a status word. One AI message to a client read "the creative
// Brief & Planning In progress for your designs is ready": the part's saved name had the status "In progress"
// stuck on its end. cleanPlanItemName takes such a status off the END of a name and keeps the rest as written.
//
//   "Creative Brief & Planning In progress"  → "Creative Brief & Planning"
//   "Logo design (Pending)", "Homepage - Completed", "Landing page [Done]", "Brand kit: Blocked" → the name only
//   "Creative Brief & Planning In progress ( Phase-1 )" → "Creative Brief & Planning ( Phase-1 )"
//
// Real names stay: a status word inside a name ("Work in progress review"), a lower-case ending ("Mark the task
// done"), a short name ("Patent Pending", "Get It Done") and a name that is only a status word.
// Used where names are saved (the AI work plan writer, the PM's work plan editor, the AI PM's plan) and where
// the AI PM puts a name in a message (backend/src/modules/ai-pm/composer.js). Pure: node:test covers it
// (src/shared/lib/__tests__/plan-item-name.test.mjs).

// The status words of the PM portal, the client and expert pages and the AI PM (badges and enum values).
const STATUS = [
  "in[\\s_-]*progress",
  "awaiting[\\s_-]+(?:client[\\s_-]+)?approval",
  "pending(?:[\\s_-]+approval)?",
  "not[\\s_-]+started",
  "on[\\s_-]+hold",
  "completed",
  "done",
  "blocked",
].join("|");

// "(In progress)", "[Done]", "{Pending}" at the end, any case.
const BRACKETED_RE = new RegExp(`\\s*[(\\[{]\\s*(?:${STATUS})\\s*[)\\]}]\\s*$`, "i");
// " - Completed", " – Done", ": Blocked", " | Pending", " · In progress" at the end, any case.
const SEPARATED_RE = new RegExp(`\\s*[-–—:|·•]\\s*(?:${STATUS})\\s*$`, "i");
// A badge word glued on with a space, as a badge writes it ("In progress", "Awaiting approval") or as an enum
// ("IN_PROGRESS"). Lower-case endings are words of the name ("... is in progress", "... done").
const BARE_PHRASE_RE =
  /\s+(?:In[\s_-]?[Pp]rogress|Awaiting\s+(?:[Cc]lient\s+)?[Aa]pproval|Pending\s+[Aa]pproval|Not\s+[Ss]tarted|On\s+[Hh]old|IN_PROGRESS|AWAITING_(?:CLIENT_)?APPROVAL|PENDING_APPROVAL|NOT_STARTED|ON_HOLD)$/;
const BARE_WORD_RE = /\s+(?:Pending|Completed|Done|Blocked|PENDING|COMPLETED|DONE|BLOCKED)$/;
// A single status word after one of these is part of the name ("Get It Done", "Keep Pending").
const KEEPS_WORD_RE = /\b(?:it|is|are|was|were|be|been|being|get|gets|got|getting|keep|keeps|kept|mark|marked|stay|stays|remain|remains|left)$/i;
const PHASE_SUFFIX_RE = /\s*\(\s*phase[-\s]?\d+\s*\)\s*$/i;

const words = (text) => text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;

const stripOnce = (name) => {
  for (const pattern of [BRACKETED_RE, SEPARATED_RE, BARE_PHRASE_RE]) {
    const rest = name.replace(pattern, "").trim();
    if (rest !== name && words(rest) >= 1) return rest;
  }
  const rest = name.replace(BARE_WORD_RE, "").trim();
  if (rest !== name && words(rest) >= 2 && !KEEPS_WORD_RE.test(rest)) return rest;
  return name;
};

/** The name without a status word stuck on its end (see the top of the file). Not a string → "". */
export const cleanPlanItemName = (value) => {
  if (typeof value !== "string" && typeof value !== "number") return "";
  const text = String(value).replace(/\s+/g, " ").trim();
  const suffix = text.match(PHASE_SUFFIX_RE)?.[0] || "";
  let name = suffix ? text.slice(0, text.length - suffix.length).trim() : text;
  for (let i = 0; i < 3; i += 1) {
    const next = stripOnce(name);
    if (next === name) break;
    name = next;
  }
  return suffix ? `${name} ${suffix.trim()}` : name;
};

export default cleanPlanItemName;
