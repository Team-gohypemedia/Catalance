// The admin-managed service questionnaire (Admin → Service Questions) on WhatsApp.
//
// Pure helpers, no I/O: normalise the questions as stored in ServiceQuestion, render one as a
// WhatsApp message (buttons / list / numbered text), read the answer (tap, number or free text) and
// pick the next question with the same branching rules as the website's guest chat
// (guest.controller.js resolveNextQuestionIndex: equals / not_equals / contains → nextQuestionSlug).

import { buildButtons, buildList, buildText, clamp, LIMITS } from "./whatsapp-payloads.js";
import { createTexts } from "./brain/messages.js";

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
    out.push({ label, value: value || label });
  }
  return out.slice(0, 40);
};

// Admins number their questions in the text ("Q1. What's your name?", "Q6A. Which tools…"); the
// WhatsApp flow shows its own counter (branches make the admin numbers skip), so drop theirs.
const ADMIN_NUMBER_PREFIX_RE = /^\s*Q\s*\d+[a-z]?\s*[.):-]\s*/i;

export const normalizeQuestion = (question = {}) => {
  const slug = String(question.slug || question.id || "").trim();
  const text = String(question.text || question.question || "").replace(ADMIN_NUMBER_PREFIX_RE, "").trim();
  if (!slug || !text) return null;
  const options = normalizeOptions(question.options);
  let type = TYPE_ALIASES[String(question.type || "input").trim().toLowerCase()] || "input";
  if (type !== "input" && !options.length) type = "input";
  return {
    slug,
    text,
    type,
    options: type === "input" ? [] : options,
    required: question.required !== false,
    logic: Array.isArray(question.logic) ? question.logic.filter((rule) => rule && typeof rule === "object") : [],
    nextQuestionSlug: question.nextQuestionSlug ? String(question.nextQuestionSlug).trim() : null,
    subtitle: question.subtitle ? String(question.subtitle).trim() : "",
  };
};

export const normalizeQuestions = (questions = []) => {
  const seen = new Set();
  return (Array.isArray(questions) ? questions : [])
    .map(normalizeQuestion)
    .filter((question) => question && !seen.has(question.slug) && seen.add(question.slug));
};

export const hasBranching = (questions = []) =>
  questions.some((question) => question.logic.length > 0 || Boolean(question.nextQuestionSlug));

export const findQuestionIndex = (questions = [], slug = "") => {
  const needle = String(slug || "").trim().toLowerCase();
  if (!needle) return -1;
  return questions.findIndex((question) => question.slug.toLowerCase() === needle);
};

// ---------------------------------------------------------------- answers

const SKIP_RE = /^(skip|pass|later|skip it|skip this)[\s.!]*$/i;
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
  return options
    .map((option, index) => ({ index, key: normToken(option.label) }))
    .filter(({ key }) => key.length >= 3 && padded.includes(` ${key} `))
    .sort((a, b) => b.key.length - a.key.length)
    .map(({ index }) => index);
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

/** Index of the question after `currentIndex`, following the admin's logic rules. */
export const resolveNextIndex = (questions = [], currentIndex = 0, answers = {}) => {
  const current = questions[currentIndex];
  if (!current) return currentIndex + 1;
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

const isAnswered = (answers, question) => Object.prototype.hasOwnProperty.call(answers, question.slug);

/** Next question still to ask after `fromIndex` (answered ones are passed through). questions.length = done. */
export const nextOpenIndex = (questions = [], fromIndex = 0, answers = {}) => {
  const visited = new Set([fromIndex]);
  let index = resolveNextIndex(questions, fromIndex, answers);
  while (index < questions.length && isAnswered(answers, questions[index])) {
    if (visited.has(index)) {
      // A loop through answered questions: fall back to the first open question further down.
      const open = questions.findIndex((question, i) => i > fromIndex && !isAnswered(answers, question));
      return open === -1 ? questions.length : open;
    }
    visited.add(index);
    index = resolveNextIndex(questions, index, answers);
  }
  return Math.min(index, questions.length);
};

export const firstOpenIndex = (questions = [], answers = {}) => {
  if (!questions.length) return 0;
  return isAnswered(answers, questions[0]) ? nextOpenIndex(questions, 0, answers) : 0;
};

// ---------------------------------------------------------------- rendering

const numbered = (options) => options.map((option, index) => `${index + 1}. ${option.label}`).join("\n");

/**
 * One question as a WhatsApp message. Button ids: wa_qa:<questionIndex>:<optionIndex> and
 * wa_qskip:<questionIndex>. `number`/`total` drive the progress label (total null when branching).
 * `t` gives the admin's wording of the hints and buttons (Admin → WhatsApp Bot Control → Messages).
 */
export const renderQuestion = (question, { index, number = 1, total = null, intro = "", t = BUILT_IN_TEXT } = {}) => {
  const counter = total ? `*${Math.min(number, total)}/${total}*` : `*Q${number}.*`;
  const body = [intro, `${counter} ${question.text}`].filter(Boolean).join("\n\n");
  const skip = { id: `wa_qskip:${index}`, title: t("questions.btn_skip") };
  const fits = (text) => text.length <= LIMITS.INTERACTIVE_BODY;

  if (question.type === "input") {
    if (question.required) return buildText(body);
    return buildButtons({ body: `${body}\n\n${t("questions.optional_hint", { skip: skip.title })}`, buttons: [skip] });
  }

  const options = question.options;
  const optionId = (optionIndex) => `wa_qa:${index}:${optionIndex}`;

  if (question.type === "single_option") {
    const buttonSlots = question.required ? LIMITS.REPLY_BUTTONS : LIMITS.REPLY_BUTTONS - 1;
    const shortLabels = options.every((option) => option.label.length <= LIMITS.REPLY_BUTTON_TITLE);
    if (options.length <= buttonSlots && shortLabels && fits(body)) {
      return buildButtons({
        body,
        buttons: [...options.map((option, k) => ({ id: optionId(k), title: option.label })), ...(question.required ? [] : [skip])],
      });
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
  if (!question.required && fits(text)) return buildButtons({ body: text, buttons: [skip] });
  return buildText(question.required ? text : `${text}\n${t("questions.skip_hint")}`);
};

// ---------------------------------------------------------------- answers → project fields

export const BUDGET_HINT_RE = /\b(budget|investment|price|pricing|cost|spend)\b/i; // same idea as the website's isBudgetQuestion
export const TIMELINE_HINT_RE = /\b(timeline|deadline|delivery|delivered|time ?frame|launch|go[ -]?live|how soon|start date|turnaround|when would you like)\b/i;
export const BUSINESS_NAME_HINT_RE = /\b(business|company|brand|organi[sz]ation|store|shop)\s+name\b/i;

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
export const findBudgetEntry = (entries = []) =>
  entries.find((entry) => entry.answer && /budget/i.test(entry.slug)) ||
  entries.find((entry) => entry.answer && /\bbudget\b/i.test(entry.question)) ||
  findEntry(entries, BUDGET_HINT_RE);

export const findTimelineEntry = (entries = []) =>
  entries.find((entry) => entry.answer && /timeline|deadline|launch|go_?live/i.test(entry.slug)) ||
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
  app_development: ["app", "mobile app", "android", "ios", "iphone app", "flutter", "react native", "play store", "ऐप", "एप", "मोबाइल ऐप", "एंड्रॉइड"],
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

/** Best service for a free-text message, only among `services` ([{ id, name }]); null when unsure. */
export const guessServiceFromText = (text, services = []) => {
  const padded = ` ${normToken(text)} `;
  if (padded.trim().length < 2) return null;
  const has = (phrase) => {
    const key = normToken(phrase);
    return key.length >= 2 && (padded.includes(` ${key} `) || padded.includes(` ${key}s `));
  };
  let best = null;
  for (const service of services) {
    const aliases = [...(SERVICE_ALIASES[service.id] || []), String(service.name || "").replace(/\s*\(.*\)\s*$/, "")];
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
