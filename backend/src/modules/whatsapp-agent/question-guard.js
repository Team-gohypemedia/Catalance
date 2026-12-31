// Checks on every question the bot is about to send (senior's 31 Dec list, 1.2 and 1.3). Rules in code,
// so neither a prompt nor the team's training can break them:
//   - never ask the budget ("What's your budget?", "kitna invest karna chahenge?"); a monthly ad spend
//     (money paid to Google or Meta for the ads themselves) may be asked;
//   - never "Anything else?" / "kuch aur?";
//   - never the same question twice.
// Bot Control → Questions → Locked rules shows the first two to the team (LOCKED_QUESTION_RULES).
// The saved tests (brain/test-chats.js) use the same patterns. Pure helpers, no I/O.

import { isAdSpendQuestion } from "./question-flow.js";

export const LOCKED_QUESTION_RULES = Object.freeze([
  {
    id: "no_budget",
    title: "Never asks the budget",
    text: "The bot never asks how much the client wants to spend or invest. It notes an amount the client names and recommends a price from the price table. Asking for a monthly ad spend (money for Google or Meta ads) is fine.",
  },
  {
    id: "no_anything_else",
    title: "Never asks \"anything else?\"",
    text: "The bot never closes with \"anything else?\" or asks for other details: the summary lets the client add more.",
  },
  {
    id: "no_repeat",
    title: "Never asks what is already answered",
    text: "A question the client already answered (in their first message or later), or one already asked, is never sent again.",
  },
]);

// "Anything else?", "anything you'd like to add?", "reply No and I'll prepare…", "kuch aur?", "और कुछ?"
export const ANYTHING_ELSE_RE =
  /\b(anything|something)\s+(else|more)\b|\banything\s+(you('d| would)?\s+like|you\s+want|to)\s+(to\s+)?add\b|\b(any|other)\s+(other\s+|more\s+|additional\s+)?(details?|requirements?|information|info)\s+(you('d| would)?\s+like|to\s+(add|share)|we\s+should)\b|\b(reply|say|type|send)\s+(a\s+|with\s+)?["'*_]?no\b|\b(kuch|koi)\s+aur\b|\baur\s+kuch\b|और कुछ|कुछ और|कोई और/i;

// Asking how much the client will spend: English, Hinglish and Hindi. "How much content do you need?"
// and "kitne din?" are not money questions.
const BUDGET_ASK_RE = new RegExp(
  [
    String.raw`\bbudget\b`,
    String.raw`\bbajat\b`,
    "बजट",
    String.raw`\b(how much|what amount|what kind of money)\b[^?.!\n]{0,40}\b(spend|invest|pay|afford|set aside|allocate|comfortable)\b`,
    String.raw`\bprice range\b[^?.!\n]{0,30}\b(in mind|you have|looking|comfortable|prefer)\b`,
    String.raw`\bwhat('?s| is) your (price )?range\b`,
    // round 6 (R4): "What range are you comfortable with?", "kis range mein?"
    String.raw`\bwhat (price )?range\b[^?.!\n]{0,30}\b(comfortable|works?|fits?|in mind|afford|suits?)\b`,
    String.raw`\bkis (price )?range\b`,
    String.raw`\b(kitna|kitne|kitni)\b[^?.!\n]{0,25}\b(invest|kharch|kharcha|spend|afford|laga sakte|lagana|de sakte|dena chahenge|ka budget)\b`,
    String.raw`\b(kitne|kitna)\s+(tak|rupay|rupaye|paise tak)\b`,
    "कितना (खर्च|इन्वेस्ट|लगा सकते)|कितने (पैसे|रुपये) (लगा|खर्च)",
  ].join("|"),
  "i"
);
// round 6 (R4): the budget asked without a question mark ("I just need to know your budget.", "Please share
// your budget", "apna budget batayein", "अपना बजट बताइए"), found in the saved test "Enquiry automation".
const BUDGET_REQUEST_RE = new RegExp(
  [
    String.raw`\b(need|want|like|have|got|love) to (know|understand|hear)\b[^.!?\n]{0,40}\b(budget|price range|how much you)\b`,
    String.raw`\b(tell|share|send|give|let|mention|confirm|provide|drop|know)\s+(me\s+|us\s+)?(know\s+)?(about\s+)?(your|the|ur|an?)\s+(approx(imate)?\s+|rough\s+|estimated\s+|expected\s+|total\s+|project\s+|overall\s+|ideal\s+)?budget\b`,
    String.raw`\b(your|the|apna|apne|aapka|aapke)\s+budget\b[^.!?\n]{0,25}\b(batao|bataiye|bataye|batayein|bata do|bata dijiye|bataen|share karein|share kijiye|share karo|bhejein|bhejo|please|pls)\b`,
    String.raw`\bbudget\s+(batao|bataiye|bataye|batayein|bata do|bata dijiye|bataen|share karein|share kijiye|share karo|kya hai|kitna hai|kya rahega|kitna rahega)\b`,
    "बजट (बताइए|बताओ|बताएं|बताएँ|बता दीजिए|क्या है|कितना)",
  ].join("|"),
  "i"
);
// A monthly ad spend in Hinglish ("ads pe mahine ka kitna kharch?") is not the project's budget.
const AD_SPEND_HINGLISH_RE = /\b(ads?|advert\w*|campaigns?)\b[^?.!\n]{0,40}\b(kitna|kharch|spend|budget|mahine|monthly)\b|\b(monthly|mahine ka|per month)\b[^?.!\n]{0,25}\b(ads?|ad spend)\b/i;

const oneLine = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

/** The question sentences of a message (the whole text when no sentence ends with "?"). */
export const questionSentences = (text) => {
  const value = String(text ?? "");
  const asked = (value.match(/[^.?!\n]*\?/g) || []).map(oneLine).filter(Boolean);
  return asked.length ? asked : [oneLine(value)].filter(Boolean);
};

/** True when `text` asks for the money for the ads themselves (allowed), not the project's budget. */
export const isAdSpendText = (text) => isAdSpendQuestion({ text: oneLine(text) }) || AD_SPEND_HINGLISH_RE.test(oneLine(text));

/** Every sentence of `text` (split at . ? ! । and line breaks). */
const allSentences = (text) => (String(text ?? "").match(/[^.?!।\n]+[.?!।]*/g) || []).map(oneLine).filter(Boolean);

/**
 * The sentence of `text` that asks the budget, or "" (an ad spend question is fine): a question about it,
 * or (round 6, R4) a sentence that asks for it without a question mark ("I just need to know your budget.").
 */
export const budgetAskIn = (text) =>
  questionSentences(text).find((sentence) => BUDGET_ASK_RE.test(sentence) && !isAdSpendText(sentence)) ||
  allSentences(text).find((sentence) => BUDGET_REQUEST_RE.test(sentence) && !isAdSpendText(sentence)) ||
  "";

/**
 * round 6 (R4): `text` without the sentences that ask the budget (a free AI answer to a side question must
 * not ask it either). The text itself when nothing asks it; "" when every sentence did.
 */
export const withoutBudgetAsk = (text) => {
  const value = String(text ?? "");
  // Only a sentence that asks: a question about the budget, or a request for it ("The price depends on
  // your budget." stays).
  const asks = (sentence) => !isAdSpendText(sentence) && ((/[?？]/.test(sentence) && BUDGET_ASK_RE.test(sentence)) || BUDGET_REQUEST_RE.test(sentence));
  const lines = value.split("\n");
  const kept = lines.map((line) => (line.match(/[^.?!।]+[.?!।]*\s*/g) || [line]).filter((sentence) => !asks(sentence)).join("").trim());
  if (kept.every((line, index) => line === lines[index].trim())) return value;
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
};

/** True when a question (a service question's text, or the bot's question) asks the budget. */
export const isBudgetAsk = (text) => Boolean(budgetAskIn(text));

/** The sentence of `text` that asks "anything else?", or "". */
export const anythingElseIn = (text) => {
  const value = String(text ?? "");
  if (!ANYTHING_ELSE_RE.test(value)) return "";
  return questionSentences(value).find((sentence) => ANYTHING_ELSE_RE.test(sentence)) || oneLine(value);
};

// ---------------------------------------------------------------- the same question twice
const STOPWORDS = new Set(
  "a an the to of for and or in on at by is are be do does did you your yours we our i me my it this that these those what which who when where how would could can will should please kindly just also tell share let know about any some there have has with from as so if aap aapka aapki aapke kya hai hain ka ki ke ko se me mein bhi aur ya batayein bataiye batao".split(" ")
);
const contentWords = (text) =>
  new Set(
    oneLine(text)
      .toLowerCase()
      .replace(/\*\d+\/\d+\*|\*q\d+\.\*/g, " ")
      .replace(/[^\p{L}\p{M}\p{N}\s]+/gu, " ")
      .split(" ")
      .filter((word) => word.length > 1 && !STOPWORDS.has(word))
  );

/** True when two questions ask the same thing in (almost) the same words. */
export const sameQuestion = (a, b) => {
  const left = contentWords(a);
  const right = contentWords(b);
  if (!left.size || !right.size) return false;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  const smaller = Math.min(left.size, right.size);
  const union = left.size + right.size - shared;
  // Near-identical wording, or a short question fully inside the other one.
  return shared / union >= 0.7 || (smaller >= 3 && shared === smaller);
};

/** The earlier question `text` repeats (from `earlier`, a list of question texts), or "". */
export const repeatedQuestion = (text, earlier = []) => {
  for (const sentence of questionSentences(text)) {
    const match = (Array.isArray(earlier) ? earlier : []).find((previous) => sameQuestion(sentence, previous));
    if (match) return match;
  }
  return "";
};
