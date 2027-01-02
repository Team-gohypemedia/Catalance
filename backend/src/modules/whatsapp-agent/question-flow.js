// The admin-managed service questionnaire (Admin → Service Questions) on WhatsApp.
//
// Pure helpers, no I/O: normalise the questions as stored in ServiceQuestion, render one as a
// WhatsApp message (buttons / list / numbered text), read the answer (tap, number or free text) and
// pick the next question with the same branching rules as the website's guest chat
// (guest.controller.js resolveNextQuestionIndex: equals / not_equals / contains → nextQuestionSlug).

import { buildButtons, buildList, buildText, clamp, LIMITS } from "./whatsapp-payloads.js";
import { createTexts } from "./brain/messages.js";
// round 6 (R4): built-in words found by the service's group too ("app_dev" = "app_development").
import { SELLS_ONLINE_RE, canonicalServiceKey } from "../../lib/service-aliases.js"; // round 9: SELLS_ONLINE_RE

const BUILT_IN_TEXT = createTexts();

// ---------------------------------------------------------------- normalising

export const normToken = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ") // \p{M} keeps Hindi vowel signs: "वेबसाइट" stays one word
    .trim();

const TYPE_ALIASES = {
  input: "input",
  text: "input",
  textarea: "input",
  single_option: "single_option",
  single_select: "single_option",
  single: "single_option",
  radio: "single_option",
  select: "single_option",
  multi_option: "multi_option",
  multi_select: "multi_option",
  multiple: "multi_option",
  checkbox: "multi_option",
};

export const OPTION_EXAMPLE_LIMITS = Object.freeze({ count: 10, length: 80 });

/**
 * An option's examples: what clients say that means this option ("more online orders" for
 * "Increase Sales"). Admin → Service Questions → an option → Examples. Trimmed, without repeats.
 */
export const normalizeExamples = (raw) => {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,;\n]+/) : [];
  const out = [];
  for (const entry of list) {
    const text = String(typeof entry === "string" || typeof entry === "number" ? entry : "").replace(/\s+/g, " ").trim().slice(0, OPTION_EXAMPLE_LIMITS.length);
    if (!normToken(text) || out.some((example) => normToken(example) === normToken(text))) continue;
    out.push(text);
    if (out.length === OPTION_EXAMPLE_LIMITS.count) break;
  }
  return out;
};

export const normalizeOptions = (raw) => {
  let list = raw;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      list = list.split(/\n|,/);
    }
  }
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const isObject = item && typeof item === "object";
    const label = String(isObject ? item.label ?? item.value ?? "" : item ?? "").trim();
    const value = String(isObject ? item.value ?? item.label ?? "" : item ?? "").trim();
    const key = normToken(label);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const examples = isObject ? normalizeExamples(item.examples) : [];
    out.push({ label, value: value || label, ...(examples.length ? { examples } : {}) });
  }
  return out.slice(0, 40);
};

// Admins number their questions in the text ("Q1. What's your name?", "Q6A. Which tools…"): drop
// them. The bot shows no number or counter either ("Q12.", "2/5" read like a form, not a chat).
const ADMIN_NUMBER_PREFIX_RE = /^\s*Q\s*\d+[a-z]?\s*[.):-]\s*/i;

// Rules in a question's logic list that jump nowhere (no nextQuestionSlug), told apart by `type`:
//   { type: "show_when", field, condition, value }: the question is asked only when that earlier
//     question's answer matches (hidden while it is unanswered or skipped);
//   { type: "prefill", enabled }: the answer may (or may not) be filled from what the client said,
//     whatever Settings → "Fill answers from the first message" says.
// The website's guest chat passes over them (it only follows rules with a nextQuestionSlug).
export const RULE_TYPES = Object.freeze({ SHOW_WHEN: "show_when", PREFILL: "prefill" });
const LOGIC_CONDITIONS = new Set(["equals", "not_equals", "contains"]);
const ruleType = (rule) => String(rule?.type || "").trim().toLowerCase();

export const normalizeQuestion = (question = {}) => {
  const slug = String(question.slug || question.id || "").trim();
  const text = String(question.text || question.question || "").replace(ADMIN_NUMBER_PREFIX_RE, "").trim();
  if (!slug || !text) return null;
  const options = normalizeOptions(question.options);
  let type = TYPE_ALIASES[String(question.type || "input").trim().toLowerCase()] || "input";
  if (type !== "input" && !options.length) type = "input";
  const rules = Array.isArray(question.logic) ? question.logic.filter((rule) => rule && typeof rule === "object") : [];
  const show = rules.find((rule) => ruleType(rule) === RULE_TYPES.SHOW_WHEN && String(rule.field || "").trim() && String(rule.value ?? "").trim());
  const prefill = rules.find((rule) => ruleType(rule) === RULE_TYPES.PREFILL);
  const condition = String(show?.condition || "equals").trim().toLowerCase();
  return {
    slug,
    text,
    type,
    options: type === "input" ? [] : options,
    required: question.required !== false,
    logic: rules.filter((rule) => !ruleType(rule)),
    nextQuestionSlug: question.nextQuestionSlug ? String(question.nextQuestionSlug).trim() : null,
    subtitle: question.subtitle ? String(question.subtitle).trim() : "",
    ...(show
      ? { showWhen: { field: String(show.field).trim(), condition: LOGIC_CONDITIONS.has(condition) ? condition : "equals", value: String(show.value).trim() } }
      : {}),
    ...(prefill ? { prefill: prefill.enabled !== false } : {}),
  };
};

export const normalizeQuestions = (questions = []) => {
  const seen = new Set();
  return (Array.isArray(questions) ? questions : [])
    .map(normalizeQuestion)
    .filter((question) => question && !seen.has(question.slug) && seen.add(question.slug));
};

export const hasBranching = (questions = []) =>
  questions.some((question) => question.logic.length > 0 || Boolean(question.nextQuestionSlug) || Boolean(question.showWhen));

export const findQuestionIndex = (questions = [], slug = "") => {
  const needle = String(slug || "").trim().toLowerCase();
  if (!needle) return -1;
  return questions.findIndex((question) => question.slug.toLowerCase() === needle);
};

// ---------------------------------------------------------------- answers

// "skip" in English, Hinglish and Hindi (the typed hint under an optional question says *skip*).
const SKIP_RE =
  /^(skip|pass|later|skip it|skip this|skip karo|skip kar do|skip kijiye|chhodo|chodo|chhod do|chod do|rehne do|rahne do|छोड़ो|छोड़ दो|छोड़िए|रहने दो|स्किप)[\s.!]*$/i;
export const isSkipText = (text) => SKIP_RE.test(String(text || "").trim());

const NUMBERS_ONLY_RE = /^[\d\s,.;&/+-]*(?:\band\b[\d\s,.;&/+-]*)*$/i;

/** Indexes of the options a typed reply refers to: "2", "1, 3", "1 and 4", or the option text. */
export const matchOptionIndexes = (question, text) => {
  const options = question?.options || [];
  const raw = String(text || "").trim();
  if (!options.length || !raw) return [];

  if (/\d/.test(raw) && NUMBERS_ONLY_RE.test(raw)) {
    const picked = [];
    for (const match of raw.matchAll(/\d+/g)) {
      const index = Number(match[0]) - 1;
      if (index >= 0 && index < options.length && !picked.includes(index)) picked.push(index);
    }
    if (picked.length) return picked;
  }

  const whole = normToken(raw);
  const exact = options.findIndex((option) => normToken(option.label) === whole || normToken(option.value) === whole);
  if (exact !== -1) return [exact];

  const parts = raw.split(/,|;|\n|\s\/\s|\band\b|&/i).map(normToken).filter(Boolean);
  const byPart = [];
  for (const part of parts) {
    const index = options.findIndex((option) => normToken(option.label) === part || normToken(option.value) === part);
    if (index !== -1 && !byPart.includes(index)) byPart.push(index);
  }
  if (byPart.length) return byPart;

  // The reply mentions an option ("we want the premium plan" → "Premium plan").
  const padded = ` ${whole} `;
  const mentioned = options
    .map((option, index) => ({ index, key: normToken(option.label) }))
    .filter(({ key }) => key.length >= 3 && padded.includes(` ${key} `))
    .sort((a, b) => b.key.length - a.key.length)
    .map(({ index }) => index);
  // …or says it the way the option's examples do ("to get more online orders" → "Increase Sales").
  const byExample = exampleMatches(options, whole).filter((index) => !mentioned.includes(index));
  if (mentioned.length || byExample.length) return [...mentioned, ...byExample];
  // A timeline question: "need it in 2 weeks" → the first option that leaves that much time.
  if (isTimelineQuestion(question)) {
    const timeline = findTimeline(raw, { loose: true });
    const index = timeline ? matchTimelineOption(options, timeline) : -1;
    if (index !== -1) return [index];
  }
  return [];
};

// Words that say little on their own: an example matches by its other words.
const EXAMPLE_STOPWORDS = new Set(
  "a an the to of for and or in on at my our we i is are be it this that with get more want need some ke ki ka ko se hai hain mein me aur bhi".split(" ")
);

/** Indexes of the options whose examples the text says: the whole example, or all its words. */
const exampleMatches = (options = [], normalizedText = "") => {
  const padded = ` ${normalizedText} `;
  const words = new Set(normalizedText.split(" ").filter(Boolean));
  const scored = [];
  options.forEach((option, index) => {
    let best = 0;
    for (const example of option.examples || []) {
      const key = normToken(example);
      if (!key) continue;
      if (key.length >= 3 && padded.includes(` ${key} `)) best = Math.max(best, key.length + 100);
      const significant = key.split(" ").filter((word) => word.length >= 3 && !EXAMPLE_STOPWORDS.has(word));
      if (significant.length >= 2 && significant.every((word) => words.has(word))) best = Math.max(best, significant.join(" ").length);
    }
    if (best) scored.push({ index, best });
  });
  return scored.sort((a, b) => b.best - a.best).map(({ index }) => index);
};

/**
 * Reads the answer to `question`. A tap carries optionIndex; typed text may be a number, an option's
 * text or a free answer (the website accepts free answers to option questions too).
 * Returns { ok: true, value } or { ok: false }.
 */
export const parseAnswer = (question, { text = "", optionIndex = null } = {}) => {
  if (!question) return { ok: false };
  if (optionIndex !== null && optionIndex !== undefined && optionIndex !== "") {
    const option = question.options[Number(optionIndex)];
    return option ? { ok: true, value: option.label } : { ok: false };
  }
  const raw = String(text || "").trim();
  // "👍", "?", "..." carry no answer: ask again instead of saving them.
  if (!raw || !/[\p{L}\p{N}]/u.test(raw)) return { ok: false };
  if (question.type === "input") return { ok: true, value: clamp(raw, 1500) };
  const indexes = matchOptionIndexes(question, raw);
  if (!indexes.length) return { ok: true, value: clamp(raw, 300) };
  const picked = question.type === "single_option" ? indexes.slice(0, 1) : indexes;
  return { ok: true, value: picked.map((index) => question.options[index].label).join(", ") };
};

// ---------------------------------------------------------------- branching

const answerVariants = (question, answer) => {
  if (answer === null || answer === undefined || answer === "") return [];
  const text = String(answer);
  const variants = new Set([normToken(text), ...text.split(/,\s*/).map(normToken)]);
  for (const option of question?.options || []) {
    const label = normToken(option.label);
    if (variants.has(label)) variants.add(normToken(option.value));
  }
  variants.delete("");
  return [...variants];
};

export const matchesLogicRule = (question, answer, rule = {}) => {
  const condition = normToken(rule.condition || "equals").replace(/\s+/g, "_");
  const whole = normToken(rule.value);
  const ruleValues = [...new Set([whole, ...String(rule.value ?? "").split(/[|,]/).map(normToken)])].filter(Boolean);
  if (!ruleValues.length) return false;
  const variants = answerVariants(question, answer);
  const equals = ruleValues.some((value) => variants.includes(value));
  if (condition === "equals") return equals;
  if (condition === "not_equals") return !equals;
  if (condition === "contains") return ruleValues.some((value) => variants.some((variant) => variant.includes(value)));
  return false;
};

const isAnswered = (answers, question) => Object.prototype.hasOwnProperty.call(answers || {}, question.slug);

/**
 * "Show only when [question] [answer]": false while that question is unanswered or skipped, or its
 * answer does not match. A rule about a question that no longer exists is ignored.
 */
export const isQuestionShown = (questions = [], question = null, answers = {}) => {
  const rule = question?.showWhen;
  if (!rule) return true;
  const sourceIndex = findQuestionIndex(questions, rule.field);
  if (sourceIndex === -1 || questions[sourceIndex] === question) return true;
  const source = questions[sourceIndex];
  const answer = answers?.[source.slug];
  if (!isAnswered(answers, source) || answer === null || answer === undefined || answer === "") return false;
  return matchesLogicRule(source, answer, rule);
};

/** Index of the question after `currentIndex`, following the admin's logic rules. */
export const resolveNextIndex = (questions = [], currentIndex = 0, answers = {}) => {
  const current = questions[currentIndex];
  if (!current) return currentIndex + 1;
  // A question that was not shown has no answer of its own: its default next question only.
  if (!isQuestionShown(questions, current, answers)) {
    const target = current.nextQuestionSlug ? findQuestionIndex(questions, current.nextQuestionSlug) : -1;
    return target !== -1 ? target : currentIndex + 1;
  }
  for (const rule of current.logic) {
    if (!rule?.nextQuestionSlug) continue;
    const sourceIndex = rule.field ? findQuestionIndex(questions, rule.field) : currentIndex;
    const source = sourceIndex >= 0 ? questions[sourceIndex] : current;
    if (!matchesLogicRule(source, answers[source.slug], rule)) continue;
    const target = findQuestionIndex(questions, rule.nextQuestionSlug);
    if (target !== -1) return target;
  }
  if (current.nextQuestionSlug) {
    const target = findQuestionIndex(questions, current.nextQuestionSlug);
    if (target !== -1) return target;
  }
  return currentIndex + 1;
};

/**
 * Next question still to ask after `fromIndex` (answered and hidden ones are passed through).
 * questions.length = done. `pass(question)`: more questions to pass through (e.g. optional ones once
 * the question limit is reached).
 */
export const nextOpenIndex = (questions = [], fromIndex = 0, answers = {}, { pass = null } = {}) => {
  const passed = (question) => isAnswered(answers, question) || !isQuestionShown(questions, question, answers) || Boolean(pass?.(question));
  const visited = new Set([fromIndex]);
  let index = resolveNextIndex(questions, fromIndex, answers);
  while (index < questions.length && passed(questions[index])) {
    if (visited.has(index)) {
      // A loop through answered questions: fall back to the first open question further down.
      const open = questions.findIndex((question, i) => i > fromIndex && !passed(question));
      return open === -1 ? questions.length : open;
    }
    visited.add(index);
    index = resolveNextIndex(questions, index, answers);
  }
  return Math.min(index, questions.length);
};

export const firstOpenIndex = (questions = [], answers = {}, options = {}) => {
  if (!questions.length) return 0;
  const question = questions[0];
  const open = !isAnswered(answers, question) && isQuestionShown(questions, question, answers) && !options.pass?.(question);
  return open ? 0 : nextOpenIndex(questions, 0, answers, options);
};

// ---------------------------------------------------------------- rendering

const numbered = (options) => options.map((option, index) => `${index + 1}. ${option.label}`).join("\n");

/**
 * One question as a WhatsApp message: no number or counter, up to 3 tap options. Button ids:
 * wa_qa:<questionIndex>:<optionIndex> (a list keeps its wa_qskip:<questionIndex> row; a Skip button
 * sent before still works). An optional question says "type *skip*" instead of using a button, so
 * all 3 buttons are left for its options. Callers may still pass `number`/`total`: not shown.
 * `t` gives the admin's wording of the hints and buttons (Admin → WhatsApp Bot Control → Messages).
 */
export const renderQuestion = (question, { index, intro = "", t = BUILT_IN_TEXT } = {}) => {
  const body = [intro, question.text].filter(Boolean).join("\n\n");
  const skip = { id: `wa_qskip:${index}`, title: t("questions.btn_skip") };
  const skipHint = t("questions.skip_hint");
  const withSkipHint = (text) => (question.required || !skipHint ? text : `${text}\n\n${skipHint}`);
  const fits = (text) => text.length <= LIMITS.INTERACTIVE_BODY;

  if (question.type === "input") return buildText(withSkipHint(body));

  const options = question.options;
  const optionId = (optionIndex) => `wa_qa:${index}:${optionIndex}`;

  if (question.type === "single_option") {
    const shortLabels = options.every((option) => option.label.length <= LIMITS.REPLY_BUTTON_TITLE);
    const buttonBody = withSkipHint(body);
    if (options.length <= LIMITS.REPLY_BUTTONS && shortLabels && fits(buttonBody)) {
      return buildButtons({ body: buttonBody, buttons: options.map((option, k) => ({ id: optionId(k), title: option.label })) });
    }
    const rowSlots = question.required ? LIMITS.LIST_ROWS : LIMITS.LIST_ROWS - 1;
    const listButton = t("questions.list_button");
    const listBody = `${body}\n\n${t("questions.list_hint", { button: listButton })}`;
    if (options.length <= rowSlots && fits(listBody)) {
      return buildList({
        body: listBody,
        buttonText: listButton,
        sectionTitle: t("questions.list_section"),
        rows: [
          ...options.map((option, k) => ({
            id: optionId(k),
            title: option.label,
            description: option.label.length > LIMITS.LIST_ROW_TITLE ? option.label : "",
          })),
          ...(question.required ? [] : [{ id: skip.id, title: t("questions.row_skip") }]),
        ],
      });
    }
  }

  const hint = question.type === "multi_option" ? t("questions.multi_hint") : t("questions.single_hint");
  const text = `${body}\n\n${numbered(options)}\n\n${hint}`;
  return buildText(question.required || !skipHint ? text : `${text}\n${skipHint}`);
};

// ---------------------------------------------------------------- answers → project fields

// Same idea as the website's isBudgetQuestion. Not "spend": a monthly ad spend is not the project budget.
export const BUDGET_HINT_RE = /\b(budget|investment|price|pricing|cost)\b/i;
export const TIMELINE_HINT_RE = /\b(timeline|deadline|delivery|delivered|time ?frame|launch|go[ -]?live|how soon|start date|turnaround|when would you like)\b/i;
export const BUSINESS_NAME_HINT_RE = /\b(business|company|brand|organi[sz]ation|store|shop)\s+name\b/i;

// "What is your monthly ad spend?", "Ad budget per month": money for the ads themselves (paid to
// Google or Meta), never the project's budget.
const AD_SPEND_RE = /\bad(?:s|vert\w*)?[\s_-]*(?:spend|budget)\b|\bspend\w*\b.*\b(?:ads?|advert\w*|campaigns?|google|meta|facebook|instagram)\b|\b(?:ads?|advert\w*|campaigns?)\b.*\b(?:spend\w*|per month|monthly)\b|adspend/i;
export const isAdSpendQuestion = (question = {}) => AD_SPEND_RE.test(`${String(question.slug || "").replace(/_/g, " ")} ${question.text || question.question || ""}`);

// ---------------------------------------------------------------- timelines
// One detector for the whole flow: a service question about the timeline, and a timeline said in any
// message ("need it in 2 weeks", "do hafte mein", "agle mahine tak", "दो हफ्ते में").

const TIMELINE_SLUG_RE = /timeline|deadline|launch|go_?live|start_?date|when_?(?:to_)?start|by_?when/i;
const TIMELINE_TEXT_RE =
  /\b(timeline|deadline|delivery date|delivered|time ?frame|how soon|go[ -]?live|start date|by when|how quickly|turnaround|when do you (?:want|need|plan|wish|like)|when would you like|when should (?:we|it|this))\b|\bkab\s+(?:tak|se|chahiye|start|shuru)\b|कब तक|कब से|कब चाहिए|कब शुरू/i;

/** A service question that asks for the timeline (or when to start): it then replaces the bot's own timeline item. */
export const isTimelineQuestion = (question = {}) => TIMELINE_SLUG_RE.test(question.slug || "") || TIMELINE_TEXT_RE.test(question.text || question.question || "");

const NUMBER_WORDS = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, couple: 2, few: 3,
  ek: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, chhah: 6, saat: 7, aath: 8, nau: 9, das: 10,
  एक: 1, दो: 2, तीन: 3, चार: 4, पांच: 5, पाँच: 5, छह: 6, सात: 7, आठ: 8, नौ: 9, दस: 10,
};
const UNIT_WORDS = {
  day: "day", days: "day", din: "day", dino: "day", dinon: "day", दिन: "day", दिनों: "day",
  week: "week", weeks: "week", wk: "week", wks: "week", hafta: "week", hafte: "week", hafton: "week", hafto: "week", saptah: "week", हफ्ता: "week", हफ्ते: "week", हफ़्ते: "week", हफ्तों: "week", सप्ताह: "week",
  month: "month", months: "month", mahina: "month", mahine: "month", mahino: "month", mahinon: "month", महीना: "month", महीने: "month", महीनों: "month",
  year: "year", years: "year", saal: "year", साल: "year",
};
const UNIT_DAYS = { day: 1, week: 7, month: 30, year: 365 };
const RANGE_WORDS = new Set(["to", "se", "or", "ya", "से", "या"]);
// A number of weeks is a timeline only with a word like these around it ("in 2 weeks", "2 hafte mein").
const BEFORE_CUES = new Set(["in", "within", "under", "by", "before", "around", "about", "approx", "approximately", "roughly", "max", "maximum", "lagbhag", "next", "agle", "agla", "takriban", "करीब", "लगभग", "अगले"]);
// "within the next 2 weeks", "in about 3 weeks"
const CUE_FILLERS = new Set(["the", "next", "about", "around", "approx", "just", "only", "max", "lagbhag", "agle"]);
const AFTER_CUES = new Set(["mein", "me", "main", "tak", "andar", "max", "में", "तक", "अंदर", "भीतर"]);
const NOT_A_TIMELINE_AFTER = new Set(["ago", "old", "experience", "purana", "purani", "pehle", "se", "since", "from", "पहले", "पुराना", "से"]);
const NOT_A_TIMELINE_BEFORE = new Set(["since", "last", "past", "pichle", "pichhle", "for", "पिछले"]);
const NEED_WORDS_RE = /\b(need|needed|want|wanted|deliver\w*|ready|launch\w*|live|complete\w*|finish\w*|done|chahiye|chaiye|chahie|deadline|timeline)\b|चाहिए|तैयार/i;
const FLEXIBLE_RE = /\b(flexible|no rush|no hurry|no deadline|not urgent|any ?time|koi jaldi nahi|koi jaldi nahin|jaldi nahi|jaldi nahin|kabhi bhi)\b|कोई जल्दी नहीं|जल्दी नहीं|कभी भी/i;
const ASAP_RE = /\b(asap|a\.s\.a\.p|as soon as possible|urgent|urgently|immediately|right away|jaldi se jaldi|turant|fauran)\b|जल्द से जल्द|तुरंत|फ़ौरन|फौरन/i;
// "jaldi" alone is also "quickly" ("jaldi batao"): a timeline only with a need word or as an answer.
const SOON_RE = /\b(jaldi|soon|quickly|quick)\b|जल्दी/i;
const NEXT_RE = /\b(?:next|agle|agla)\s+(week|month|hafte|hafta|mahine|mahina)\b|अगले\s+(हफ्ते|हफ़्ते|सप्ताह|महीने)/i;
const THIS_RE = /\b(?:this|is)\s+(week|month|hafte|mahine)\b|इस\s+(हफ्ते|हफ़्ते|सप्ताह|महीने)/i;

const unitLabel = (unit, count) => `${unit}${count === 1 ? "" : "s"}`;
const unitOf = (word) => UNIT_WORDS[word] || null;
const numberOf = (word) => (/^\d{1,3}$/.test(word) ? Number(word) : NUMBER_WORDS[word] ?? null);

/**
 * The timeline a message gives, or null: { label (plain English, for the proposal), days (the most
 * time it leaves; null when flexible) }. loose: the message answers a timeline question, so a bare
 * "2 weeks" counts; otherwise a cue is needed ("in 2 weeks", "need it in…", "2 hafte mein").
 */
export const findTimeline = (text, { loose = false } = {}) => {
  const raw = String(text || "");
  if (!raw.trim()) return null;
  if (FLEXIBLE_RE.test(raw)) return { label: "Flexible", days: null, flexible: true };
  const words = normToken(raw).split(" ").filter(Boolean);
  const needs = loose || NEED_WORDS_RE.test(raw);
  for (let i = 0; i < words.length; i += 1) {
    const first = numberOf(words[i]);
    if (first === null || first <= 0) continue;
    let j = i + 1;
    let last = first;
    if (RANGE_WORDS.has(words[j]) && numberOf(words[j + 1]) !== null) {
      last = numberOf(words[j + 1]);
      j += 2;
    } else if (/^\d{1,3}$/.test(words[i]) && /^\d{1,3}$/.test(words[j] || "") && unitOf(words[j + 1])) {
      last = Number(words[j]); // "2-3 weeks" (the dash is gone after normToken)
      j += 1;
    }
    const unit = unitOf(words[j]);
    if (!unit || last < first) continue;
    // "a" and "do" are words too: only right before the unit ("a month", "do hafte").
    if (!/^\d/.test(words[i]) && j !== i + 1) continue;
    if (NOT_A_TIMELINE_AFTER.has(words[j + 1]) || NOT_A_TIMELINE_BEFORE.has(words[i - 1])) continue;
    const cued =
      BEFORE_CUES.has(words[i - 1]) ||
      (CUE_FILLERS.has(words[i - 1]) && BEFORE_CUES.has(words[i - 2])) ||
      AFTER_CUES.has(words[j + 1]) ||
      (words[j + 1] === "ke" && words[j + 2] === "andar");
    if (!cued && !needs) continue;
    const label = first === last ? `${first} ${unitLabel(unit, first)}` : `${first} to ${last} ${unitLabel(unit, last)}`;
    return { label, days: last * UNIT_DAYS[unit] };
  }
  const next = raw.match(NEXT_RE);
  if (next) {
    const week = /week|hafte|hafta|हफ्ते|हफ़्ते|सप्ताह/i.test(next[1]);
    return { label: week ? "By next week" : "By next month", days: week ? 14 : 30 };
  }
  const current = raw.match(THIS_RE);
  if (current) {
    const week = /week|hafte|हफ्ते|हफ़्ते|सप्ताह/i.test(current[1]);
    return { label: week ? "This week" : "This month", days: week ? 7 : 30 };
  }
  if (ASAP_RE.test(raw) || (needs && SOON_RE.test(raw))) return { label: "As soon as possible", days: 7 };
  return null;
};

// Option texts too general to be found inside a message ("Yes", "Other", "Not sure").
const GENERIC_OPTION_RE = /^(yes|no|ok|okay|other|others|none|both|all|maybe|not sure|dont know|don t know|haan|nahi|ha|na|something else|anything)$/;

/**
 * What a message the client wrote (not a reply to this question) already says for `question`:
 * an option's own text or one of its examples, or for a timeline question the timeline it gives.
 * The answer text, or null. Never a guess: other questions are left to be asked.
 */
export const answerSaidIn = (question, text) => {
  const raw = String(text || "").trim();
  if (!question || !raw) return null;
  const timelineAsked = isTimelineQuestion(question);
  if (question.type === "input") {
    if (!timelineAsked) return null;
    return findTimeline(raw)?.label || null;
  }
  const options = question.options || [];
  const padded = ` ${normToken(raw)} `;
  const mentioned = options
    .map((option, index) => ({ index, key: normToken(option.label) }))
    .filter(({ key }) => key.length >= 4 && !GENERIC_OPTION_RE.test(key) && padded.includes(` ${key} `))
    .sort((a, b) => b.key.length - a.key.length)
    .map(({ index }) => index);
  let indexes = [...mentioned, ...exampleMatches(options, normToken(raw)).filter((index) => !mentioned.includes(index))];
  if (!indexes.length && timelineAsked) {
    const index = matchTimelineOption(options, findTimeline(raw));
    if (index !== -1) indexes = [index];
  }
  if (!indexes.length) return null;
  return (question.type === "single_option" ? indexes.slice(0, 1) : indexes).map((index) => options[index].label).join(", ");
};

/** The most days a timeline text leaves ("2 to 3 months" → 90), null when it gives none. */
export const timelineDays = (text) => findTimeline(text, { loose: true })?.days ?? null;

/**
 * The option of a timeline question that fits a timeline: the first one that leaves at least that
 * much time ("2 weeks" → "Within a month" when there is no 2-week option), else the longest. -1 = none.
 */
export const matchTimelineOption = (options = [], timeline = null) => {
  if (!timeline) return -1;
  const read = options.map((option, index) => ({ index, found: findTimeline(option.label, { loose: true }) })).filter(({ found }) => found);
  if (timeline.flexible) return read.find(({ found }) => found.flexible)?.index ?? -1;
  const timed = read.filter(({ found }) => Number.isFinite(found.days)).sort((a, b) => a.found.days - b.found.days);
  if (!timed.length || !Number.isFinite(timeline.days)) return -1;
  return (timed.find(({ found }) => found.days >= timeline.days) || timed[timed.length - 1]).index;
};

const NAME_SLUGS = new Set(["name", "full_name", "fullname", "client_name", "your_name", "contact_name", "customer_name"]);

/** "What's your name?": already known on WhatsApp from the account, so it is filled in, not asked. */
export const isPersonNameQuestion = (question = {}) =>
  question.type === "input" &&
  (NAME_SLUGS.has(String(question.slug || "").toLowerCase()) ||
    (/\b(what('|’)?s|what is|your)\s+(your\s+)?(full\s+)?name\b/i.test(question.text || "") && !BUSINESS_NAME_HINT_RE.test(question.text || "")));

/** Answered questions in the order they were answered: [{ slug, question, answer }] (answer null = skipped). */
export const flowEntries = (flow = {}) =>
  Object.entries(flow?.answers || {}).map(([slug, entry]) => ({
    slug,
    question: String(entry?.q || slug),
    answer: entry?.a === null || entry?.a === undefined ? null : String(entry.a),
  }));

export const flowAnswerValues = (flow = {}) =>
  Object.fromEntries(Object.entries(flow?.answers || {}).map(([slug, entry]) => [slug, entry?.a ?? null]));

export const findEntry = (entries, regex) => entries.find((entry) => entry.answer && regex.test(`${entry.slug.replace(/_/g, " ")} ${entry.question}`));

// Slug first (estimated_budget, project_budget, launch_timeline…), then the question text, so
// "How much content do you need?" is not a budget and "video duration" is not a timeline.
// An ad spend answer is never the budget (isAdSpendQuestion).
export const findBudgetEntry = (entries = []) => {
  const candidates = entries.filter((entry) => !isAdSpendQuestion({ slug: entry.slug, text: entry.question }));
  return (
    candidates.find((entry) => entry.answer && /budget/i.test(entry.slug)) ||
    candidates.find((entry) => entry.answer && /\bbudget\b/i.test(entry.question)) ||
    findEntry(candidates, BUDGET_HINT_RE)
  );
};

export const findTimelineEntry = (entries = []) =>
  entries.find((entry) => entry.answer && /timeline|deadline|launch|go_?live/i.test(entry.slug)) ||
  entries.find((entry) => entry.answer && isTimelineQuestion({ slug: entry.slug, text: entry.question })) ||
  findEntry(entries, TIMELINE_HINT_RE);

export const composeDescription = (seed, entries = []) => {
  const lines = entries.filter((entry) => entry.answer).map((entry) => `${clamp(entry.question, 140)}: ${clamp(entry.answer, 500)}`);
  const parts = [String(seed || "").trim(), lines.length ? `${seed ? "Details:\n" : ""}${lines.join("\n")}` : ""].filter(Boolean);
  return clamp(parts.join("\n\n"), 4000);
};

// ---------------------------------------------------------------- service detection from free text

// Words people use for each Catalance service. Matched on whole words; the longest/most matches win.
const SERVICE_ALIASES = {
  website_uiux: ["website", "web site", "webpage", "landing page", "online store", "ecommerce", "e commerce", "shopify", "wordpress", "web design", "portfolio site", "site", "web page", "वेबसाइट", "साइट", "वेब साइट", "ऑनलाइन स्टोर", "ऑनलाइन दुकान"],
  app_development: ["app", "mobile app", "android app", "ios app", "iphone app", "android", "ios", "iphone", "mobile application", "flutter", "react native", "play store", "ऐप", "एप", "मोबाइल ऐप", "एंड्रॉइड"],
  software_development: ["software", "saas", "web app", "web application", "dashboard", "management system", "billing system", "custom system", "portal"],
  ai_automation: ["ai", "automation", "automate", "artificial intelligence", "chatgpt", "gpt", "llm", "ai agent", "chatbot", "chat bot", "चैटबॉट", "ऑटोमेशन"],
  whatsapp_chatbot: ["whatsapp bot", "whatsapp chatbot", "whatsapp chat bot", "whatsapp automation"],
  voice_agent: ["voice agent", "voice bot", "calling agent", "ai calling", "ivr", "voice assistant"],
  branding: ["logo", "branding", "brand identity", "brand kit", "rebrand", "rebranding", "लोगो", "ब्रांडिंग"],
  creative_design: ["graphic design", "poster", "banner", "brochure", "flyer", "packaging", "illustration", "design"],
  seo: ["seo", "search engine", "google ranking", "rank on google", "rank higher", "organic traffic", "एसईओ", "गूगल रैंकिंग"],
  social_media_marketing_organic: ["social media", "instagram", "facebook page", "linkedin page", "content calendar", "सोशल मीडिया", "इंस्टाग्राम"],
  paid_advertising_performance: ["ads", "google ads", "meta ads", "facebook ads", "instagram ads", "ppc", "paid ads", "performance marketing", "ad campaign"],
  lead_generation: ["lead generation", "leads", "lead gen", "cold email", "outreach"],
  video_services: ["video", "videos", "video editing", "reels", "youtube", "explainer video", "shoot", "वीडियो", "रील्स"],
  writing_content: ["content writing", "blog", "blogs", "copywriting", "articles", "content writer"],
  crm_erp_integrated_solutions: ["crm", "erp", "zoho", "salesforce", "odoo", "hubspot"],
};

// round 6 (R4): the built-in words by service group, so a service whose slug is another spelling of a
// known one ("app_dev", "mobile-app-development", "Mobile App Development") gets the same words.
const WORDS_BY_GROUP = Object.freeze(
  Object.fromEntries(Object.entries(SERVICE_ALIASES).map(([id, words]) => [canonicalServiceKey(id), words]))
);
const serviceLabel = (service) => String(service?.name || "").replace(/\s*\(.*\)\s*$/, "").trim();

/**
 * The built-in "Words clients use" of a service (Admin → Services seeds its box with them): the words of
 * its id, else of its group (by id, then by name), else its own name. Never empty for a named service.
 */
export const builtInServiceWords = (service = {}) => {
  const id = String(service?.id || service?.slug || "").trim();
  const words =
    SERVICE_ALIASES[id] || WORDS_BY_GROUP[canonicalServiceKey(id)] || WORDS_BY_GROUP[canonicalServiceKey(service?.name)] || null;
  if (words) return [...words];
  const label = serviceLabel(service).toLowerCase();
  return label ? [label] : [];
};

/**
 * Best service for a free-text message, only among `services` ([{ id, name, words? }]); null when unsure.
 * `words`: the team's "Words clients use" (Admin → Services, service-words.js); when a service has none
 * saved, its built-in words. The service's own name always counts.
 */
export const guessServiceFromText = (text, services = []) => {
  // round 9: "sell sarees online" reads as "online store" (the website service's words).
  const padded = ` ${normToken(text)} ${SELLS_ONLINE_RE.test(String(text || "")) ? "online store " : ""}`;
  if (padded.trim().length < 2) return null;
  const has = (phrase) => {
    const key = normToken(phrase);
    return key.length >= 2 && (padded.includes(` ${key} `) || padded.includes(` ${key}s `));
  };
  let best = null;
  for (const service of services) {
    // round 6 (R4): the team's words when saved (Admin → Services), else the built-in words of the service's group.
    const own = Array.isArray(service.words) && service.words.length ? service.words : builtInServiceWords(service);
    const aliases = [...own, serviceLabel(service)];
    const score = aliases.reduce((sum, alias) => (has(alias) ? sum + normToken(alias).length : sum), 0);
    if (score > 0 && (!best || score > best.score)) best = { service, score };
  }
  return best?.service || null;
};

const PROJECT_INTENT_RE =
  /\b(need|want|build|make|create|develop|design|looking for|hire|require|launch|start|set ?up|redesign|revamp|improve|grow|run|manage|get|chahiye|chahie|bana|banao|banana|banwana|banwao|karwana|karwao)\b/i;
const QUESTION_START_RE = /^(what|why|how|which|who|when|where|can|could|do|does|is|are|should|will|would|kya|kaise|kitna|kitne)\b/i;

// Information questions. "Kya aap website bana sakte ho?" (can you make…) is a request, so no "kya".
const INFO_QUESTION_START_RE =
  /^(what|why|how|which|who|when|where|is|are|does|should|kaise|kitna|kitne)\b|^(can|could|would|will)\s+you\s+(please\s+)?(tell|explain|share|let me know|help me understand)\b/i;

export const isSideQuestion = (text) => {
  const value = String(text || "").trim();
  return /\?\s*$/.test(value) && QUESTION_START_RE.test(value);
};

/** True for "I need a website for my cafe", "SEO", "logo for my startup"; false for "what is SEO?". */
export const looksLikeProjectRequest = (text) => {
  const value = String(text || "").trim();
  if (!value) return false;
  const intent = PROJECT_INTENT_RE.test(value);
  if (isSideQuestion(value) && !intent) return false;
  // "How long does a website take to build?" asks for information; "Can you build me a website?"
  // is a request. Only the second starts a project.
  if (isSideQuestion(value) && INFO_QUESTION_START_RE.test(value)) return false;
  return intent || value.split(/\s+/).length <= 4 || value.length >= 25;
};
