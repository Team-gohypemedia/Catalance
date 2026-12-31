// "No limit" on client change rounds (round 4, C2; decision 31 Dec: on for every project now).
//
// AI PM Control → Rules → "Change rounds included in each part" (brain/settings.js changeRoundsLimit,
// read by the engine as rules.maxRevisionRounds): 0 = no limit (the default), 1-10 = that many rounds,
// one more goes to a person (FOURTH_REVISION decision). With no limit the client can ask for changes until
// they approve, nothing is escalated for the count, and no message mentions a number of rounds.
//
//   hasChangeLimit(max)        → true for 1..n
//   maxForTexts(max)           → "3" | ""   ("" = no limit: texts drop the round count)
//   withoutRoundCount(text)    → the text with "(change round {round} of {max})"-style parts removed, so a
//                                team-edited text that still uses {round}/{max} reads well with no limit
//   renderRoundText(text, vars, fill) → fill(withoutRoundCount(text)) when vars.max is "" (else fill(text))

export const NO_CHANGE_LIMIT = 0;

export const hasChangeLimit = (max) => {
  const number = Number(max);
  return Number.isInteger(number) && number > 0;
};

export const maxForTexts = (max) => (hasChangeLimit(max) ? String(Number(max)) : "");

const ROUND_VAR = /\{(?:round|max)\}/;

/**
 * Removes the round count from a text template (before the placeholders are filled):
 *   "(change round {round} of {max})", "(बदलाव राउंड {round} / {max})" → removed
 *   "round {round} of {max}" / "{round} of {max}" outside brackets   → removed
 *   any other {max} or {round}                                       → removed
 * then tidies the spaces and punctuation left behind.
 */
export const withoutRoundCount = (template) => {
  let text = String(template ?? "");
  if (!ROUND_VAR.test(text)) return text;
  text = text
    // a bracketed part that carries {round} or {max}
    .replace(/\s*[(（][^()（）]*\{(?:round|max)\}[^()（）]*[)）]/g, "")
    // "change round {round} of {max}" (any language's words between) outside brackets
    .replace(/(?:\b(?:change\s+)?rounds?\s+)?\{round\}\s*(?:of|\/|में से|मे से)\s*\{max\}/gi, "")
    .replace(/(?:\b(?:change\s+)?rounds?\s+)\{round\}/gi, "")
    .replace(/\{(?:round|max)\}/g, "");
  return text
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([.,!?:;।])/g, "$1")
    .replace(/([:,])\s*([.!?।])/g, "$2")
    .replace(/^\s+|\s+$/g, "");
};

/** Fills a round text safely: with no limit (vars.max === "") the round count is removed first. */
export const renderRoundText = (template, vars = {}, fill = (text) => text) =>
  fill(vars && vars.max === "" ? withoutRoundCount(template) : template, vars);
