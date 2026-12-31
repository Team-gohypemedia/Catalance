// Website chat (Cata) style rules, round 4 (E1). Used by controllers/guest.controller.js.
// Admin controls: Admin → Website content → "Website chat (Cata)": max questions before the proposal
// (default 3, empty = no limit) and reply length in short lines (default 2); see
// modules/site-content/site-content.js (currentChatStyle / refreshChatStyle).
//
// New chats (marked in session.answers.uiState) read the requirement first: the requirement question is
// asked (or answered by the brief) before the brand name, the brand name is asked only when missing, and
// after `maxQuestions` client answers the proposal is written. Chats started before this change keep
// their old question order (their saved step points into it).

export const CATA_BRIEF_OPENING_MESSAGE = "Hi! I'm Cata. Reading your requirement now.";

export const CHAT_STYLE_STATE_KEY = "cataStyle"; // uiState flag: started with these rules
export const REQUIREMENT_FIRST_STATE_KEY = "requirementFirst"; // uiState flag: questions in requirement-first order
export const BRIEF_START_STATE_KEY = "briefStart"; // uiState flag: the first user message is the website brief

const uiStateOf = (answers) => (answers?.uiState && typeof answers.uiState === "object" && !Array.isArray(answers.uiState) ? answers.uiState : {});

export const isCataStyleSession = (answers) => uiStateOf(answers)[CHAT_STYLE_STATE_KEY] === true;
export const isRequirementFirstSession = (answers) => uiStateOf(answers)[REQUIREMENT_FIRST_STATE_KEY] === true;
export const isBriefStartSession = (answers) => uiStateOf(answers)[BRIEF_START_STATE_KEY] === true;

/** The uiState flags a new chat starts with. */
export const newSessionStyleState = ({ requirementFirst = false, briefStart = false } = {}) => ({
  [CHAT_STYLE_STATE_KEY]: true,
  ...(requirementFirst ? { [REQUIREMENT_FIRST_STATE_KEY]: true } : {}),
  ...(briefStart ? { [BRIEF_START_STATE_KEY]: true } : {}),
});

const NAME_TYPES = new Set(["business_name", "person_name"]);
const FREE_TEXT_TYPES = new Set(["", "input", "text", "textarea", "long text", "long_text", "paragraph", "long answer"]);
const normType = (value) => String(value || "").trim().toLowerCase().replace(/[_-]+/g, " ");
const hasOptions = (question) => Array.isArray(question?.options) && question.options.length > 0;

/**
 * Requirement-first order: the first free-text question that is not a name or the budget (the
 * "requirement"), then the name questions (business name first), then the rest in the admin's order.
 * Left as it is when any question has jump rules (their order matters) or there is no such question.
 * → { questions, applied }
 */
export const orderRequirementFirst = (questions = [], { identityTypeOf = () => "other", hasRouting = () => false, isBudget = () => false } = {}) => {
  const list = Array.isArray(questions) ? questions : [];
  if (list.length < 2 || list.some((question) => hasRouting(question))) return { questions: list, applied: false };
  const isName = (question) => NAME_TYPES.has(identityTypeOf(question));
  const candidates = list.filter((question) => !isName(question) && !isBudget(question));
  if (!candidates.length) return { questions: list, applied: false };
  const requirement =
    candidates.find((question) => FREE_TEXT_TYPES.has(normType(question?.type)) && !hasOptions(question)) || candidates[0];
  const names = list.filter(isName);
  const ordered = [
    requirement,
    ...names.filter((question) => identityTypeOf(question) === "business_name"),
    ...names.filter((question) => identityTypeOf(question) !== "business_name"),
    ...list.filter((question) => question !== requirement && !isName(question)),
  ];
  return { questions: ordered, applied: true };
};

/** How many of Cata's questions the client has answered, counting the message being handled now. */
export const countClientAnswers = ({ priorMessages = [], briefStart = false } = {}) => {
  const priorUserTurns = (Array.isArray(priorMessages) ? priorMessages : []).filter((message) => message?.role === "user").length;
  return Math.max(0, priorUserTurns + 1 - (briefStart ? 1 : 0));
};

/** True when the proposal should be written now instead of another question (null/0 = no limit). */
export const reachedQuestionLimit = ({ answeredCount = 0, maxQuestions = null } = {}) =>
  Number.isInteger(maxQuestions) && maxQuestions > 0 && answeredCount >= maxQuestions;

/** The prompt line for the reply length (lines = Admin → Website content → Reply length). */
export const buildReplyLinesRule = (lines = 2) => {
  const count = Number.isInteger(lines) && lines > 0 ? lines : 2;
  return `- Keep the full reply to at most ${count} short line${count === 1 ? "" : "s"} (about ${count * 15} words in all): a short acknowledgement, then the question. No advice, no lists of reasons.`;
};

export const replyWordLimit = (lines = 2) => (Number.isInteger(lines) && lines > 0 ? lines : 2) * 15;

const OPTION_LINE_RE = /^\s*(?:\d+[.)]|[-*\u2022])\s+/;

/**
 * Keeps a question reply within `maxLines` prose lines: the first lines and the line with the question.
 * Numbered or bulleted option lines are kept as they are (the chat shows them as chips). A reply that
 * already fits is returned unchanged.
 */
export const compactReplyLines = (text, maxLines = 2) => {
  const value = String(text ?? "");
  const limit = Number.isInteger(maxLines) && maxLines > 0 ? maxLines : 2;
  const lines = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const prose = lines.filter((line) => !OPTION_LINE_RE.test(line));
  if (prose.length <= limit) return value;
  const options = lines.filter((line) => OPTION_LINE_RE.test(line));
  const questionIndex = (() => {
    for (let index = prose.length - 1; index >= 0; index -= 1) if (prose[index].includes("?")) return index;
    return prose.length - 1;
  })();
  const kept = [...prose.filter((_, index) => index !== questionIndex).slice(0, limit - 1), prose[questionIndex]];
  return [...kept, ...options].join("\n");
};
