// How the WhatsApp question bot behaves, set by admins in Admin → WhatsApp Bot Control → Settings.
// Stored in the training content (content.settings) with the messages, instructions and FAQs, so it
// is drafted, tested, published and rolled back together with them. Only sections that differ from
// the defaults below are stored.
//
//   validateBotSettings(input) → { value (complete), stored (changed sections only), errors }
//   rolloutDecision(phone, settings, env) → does this number get the new bot (not the old one)?
//
// engine: who runs "Start a project" when the WhatsApp Sales Bot is on (agent.js). "bot_control"
// (default): this flow, the same one the admin preview runs, so every change made here is live; the
// Sales Bot keeps only the money parts (the 20% payment link, the receipt, follow-ups, the 48-hour
// refund, the experts after payment). "sales_bot": the Sales Bot's own fixed conversation (old flow).

import { lastTenDigits, shouldRouteToWhatsappAgent } from "../config.js";

// Most-asked first. Services not listed follow in catalog order, so new ones still show.
export const DEFAULT_SERVICE_ORDER = Object.freeze([
  "website_uiux", "app_dev", "app_development", "ai_automation", "seo", "paid_advertising_performance",
  "social_media_marketing_organic", "branding", "creative_design", "video_services", "software_development", "whatsapp_chatbot",
]);

const deepFreeze = (value) => {
  if (value && typeof value === "object") {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
};

export const ROLLOUT_MODES = Object.freeze(["server", "off", "numbers", "everyone"]);
export const QUESTION_MODES = Object.freeze(["fixed", "ai"]);
export const ENGINES = Object.freeze(["bot_control", "sales_bot"]);
export const ENGINE_LABELS = Object.freeze({ bot_control: "Bot Control flow (same as the preview)", sales_bot: "Sales Bot (old flow)" });

export const DEFAULT_BOT_SETTINGS = deepFreeze({
  // server: as the server is set up (WHATSAPP_AI_AGENT_ENABLED / _ALLOWLIST); off: everyone gets the
  // old bot; numbers: only the listed numbers get the new bot; everyone: every number does.
  rollout: { mode: "server", numbers: [] },
  // Who runs "Start a project" when the Sales Bot is on (see the top of this file).
  engine: "bot_control",
  ai: { enabled: true, model: "" },
  signup: { askEmail: true },
  // mode fixed: the service questions one by one, as written. ai: the AI asks them in a
  // conversation, trained in content.interview (interview.js); maxQuestions and quickReplies apply
  // to it, prefillFromMessage and answerSideQuestions to the fixed questions (the AI does both).
  questions: { mode: "fixed", maxQuestions: 8, quickReplies: true, prefillFromMessage: true, answerSideQuestions: true, autoFillName: true },
  budgetOptions: [
    { label: "Under ₹25k", amount: 25000 },
    { label: "₹25k – ₹1L", amount: 75000 },
    { label: "Above ₹1L", amount: 150000 },
  ],
  timelineOptions: ["2 weeks", "1 month", "2-3 months"],
  services: { order: [...DEFAULT_SERVICE_ORDER], hidden: [] },
  experts: { maxShown: 10, showMatchScore: true },
  teamPauseMinutes: 10,
});

export const SETTING_SECTIONS = Object.freeze({
  rollout: "Who gets the new bot",
  engine: "Start a project runs on",
  ai: "AI",
  signup: "Sign-up",
  questions: "Project questions",
  budgetOptions: "Budget buttons",
  timelineOptions: "Timeline buttons",
  services: "Services",
  experts: "Experts",
  teamPauseMinutes: "Pause after a team reply",
});

const LIMITS = Object.freeze({ numbers: 200, services: 100, buttonTitle: 20, modelId: 100, minAmount: 500, maxAmount: 100_000_000, pauseMax: 1440, minQuestions: 3, maxQuestions: 20 });
const MODEL_RE = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:-]*$/i;
const SERVICE_ID_RE = /^[a-z0-9_-]{1,80}$/i;

const clone = (value) => JSON.parse(JSON.stringify(value));
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const oneLine = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

/**
 * Never throws and always returns complete settings: a missing or wrong field keeps its default
 * (and is listed in errors, which only matter when saving).
 */
export const validateBotSettings = (input) => {
  const source = isObject(input) ? input : {};
  const defaults = DEFAULT_BOT_SETTINGS;
  const errors = [];
  const value = clone(defaults);

  const bool = (section, field, raw, label) => {
    if (raw === undefined) return;
    if (typeof raw === "boolean") value[section][field] = raw;
    else errors.push(`${label}: choose on or off.`);
  };

  // who gets the new bot
  if (isObject(source.rollout)) {
    const mode = String(source.rollout.mode ?? defaults.rollout.mode);
    if (ROLLOUT_MODES.includes(mode)) value.rollout.mode = mode;
    else errors.push("Who gets the new bot: choose one of the options.");
    const rawNumbers = Array.isArray(source.rollout.numbers)
      ? source.rollout.numbers
      : typeof source.rollout.numbers === "string"
        ? source.rollout.numbers.split(/[,;\n]+/)
        : [];
    const numbers = [];
    const seen = new Set();
    for (const raw of rawNumbers) {
      const text = String(raw ?? "").trim();
      if (!text) continue;
      const digits = text.replace(/\D/g, "");
      if (digits.length < 10 || digits.length > 15) {
        errors.push(`Test number "${oneLine(text).slice(0, 30)}" is not a phone number (10 to 15 digits, with country code).`);
        continue;
      }
      const key = lastTenDigits(digits);
      if (seen.has(key)) continue;
      seen.add(key);
      numbers.push(digits);
    }
    if (numbers.length > LIMITS.numbers) errors.push(`Add at most ${LIMITS.numbers} test numbers.`);
    value.rollout.numbers = numbers.slice(0, LIMITS.numbers);
    if (value.rollout.mode === "numbers" && !value.rollout.numbers.length) errors.push("Who gets the new bot: add at least one test number.");
  }

  // which flow runs "Start a project"
  if (source.engine !== undefined) {
    const engine = String(isObject(source.engine) ? source.engine.mode : source.engine).trim();
    if (ENGINES.includes(engine)) value.engine = engine;
    else errors.push(`Start a project runs on: choose "${ENGINE_LABELS.bot_control}" or "${ENGINE_LABELS.sales_bot}".`);
  }

  // AI
  if (isObject(source.ai)) {
    bool("ai", "enabled", source.ai.enabled, "AI replies");
    if (source.ai.model !== undefined) {
      const model = oneLine(source.ai.model);
      if (!model) value.ai.model = "";
      else if (model.length <= LIMITS.modelId && MODEL_RE.test(model)) value.ai.model = model;
      else errors.push('AI model: write an OpenRouter model id like "openai/gpt-4o-mini", or leave it empty.');
    }
  }

  if (isObject(source.signup)) bool("signup", "askEmail", source.signup.askEmail, "Ask for email");

  if (isObject(source.questions)) {
    if (source.questions.mode !== undefined) {
      const mode = String(source.questions.mode);
      if (QUESTION_MODES.includes(mode)) value.questions.mode = mode;
      else errors.push("How the questions are asked: choose AI conversation or fixed questions.");
    }
    if (source.questions.maxQuestions !== undefined) {
      const count = Number(source.questions.maxQuestions);
      if (Number.isInteger(count) && count >= LIMITS.minQuestions && count <= LIMITS.maxQuestions) value.questions.maxQuestions = count;
      else errors.push(`Most questions the AI asks: a number from ${LIMITS.minQuestions} to ${LIMITS.maxQuestions}.`);
    }
    bool("questions", "quickReplies", source.questions.quickReplies, "Tap options in AI questions");
    bool("questions", "prefillFromMessage", source.questions.prefillFromMessage, "Fill answers from the first message");
    bool("questions", "answerSideQuestions", source.questions.answerSideQuestions, "Answer questions asked during the questions");
    bool("questions", "autoFillName", source.questions.autoFillName, "Fill in the name question");
  }

  // budget buttons
  if (source.budgetOptions !== undefined) {
    const list = Array.isArray(source.budgetOptions) ? source.budgetOptions : [];
    const options = [];
    const labels = new Set();
    list.slice(0, 3).forEach((entry, index) => {
      const label = oneLine(entry?.label);
      const amount = Number(String(entry?.amount ?? "").replace(/[,\s₹]/g, ""));
      const name = `Budget button ${index + 1}`;
      if (!label && !entry?.amount) return;
      if (!label) return errors.push(`${name}: write the button text.`);
      if (label.length > LIMITS.buttonTitle) errors.push(`${name}: "${label}" is ${label.length} characters; buttons allow ${LIMITS.buttonTitle}.`);
      if (labels.has(label.toLowerCase())) errors.push(`${name}: two buttons have the same text.`);
      if (!Number.isInteger(amount) || amount < LIMITS.minAmount || amount > LIMITS.maxAmount) {
        errors.push(`${name}: the amount must be a whole number of rupees between ${LIMITS.minAmount} and 10 crore.`);
        return;
      }
      labels.add(label.toLowerCase());
      options.push({ label: label.slice(0, LIMITS.buttonTitle), amount });
    });
    if (list.length > 3) errors.push("WhatsApp shows at most 3 budget buttons.");
    if (!options.length) errors.push("Add at least one budget button.");
    else value.budgetOptions = options;
  }

  // timeline buttons
  if (source.timelineOptions !== undefined) {
    const list = Array.isArray(source.timelineOptions) ? source.timelineOptions : [];
    const options = [];
    list.slice(0, 3).forEach((entry, index) => {
      const label = oneLine(typeof entry === "object" && entry ? entry.label : entry);
      if (!label) return;
      if (label.length > LIMITS.buttonTitle) errors.push(`Timeline button ${index + 1}: "${label}" is ${label.length} characters; buttons allow ${LIMITS.buttonTitle}.`);
      if (options.some((option) => option.toLowerCase() === label.toLowerCase())) return errors.push(`Timeline button ${index + 1}: two buttons have the same text.`);
      options.push(label.slice(0, LIMITS.buttonTitle));
    });
    if (list.length > 3) errors.push("WhatsApp shows at most 3 timeline buttons.");
    if (!options.length) errors.push("Add at least one timeline button.");
    else value.timelineOptions = options;
  }

  // services
  if (isObject(source.services)) {
    const ids = (raw, label) => {
      const list = Array.isArray(raw) ? raw : [];
      const out = [];
      for (const entry of list) {
        const id = String(entry ?? "").trim();
        if (!id || out.includes(id)) continue;
        if (!SERVICE_ID_RE.test(id)) {
          errors.push(`${label}: "${oneLine(id).slice(0, 40)}" is not a service id.`);
          continue;
        }
        out.push(id);
      }
      return out.slice(0, LIMITS.services);
    };
    if (source.services.order !== undefined) value.services.order = ids(source.services.order, "Service order");
    if (source.services.hidden !== undefined) value.services.hidden = ids(source.services.hidden, "Hidden services");
  }

  // experts
  if (isObject(source.experts)) {
    if (source.experts.maxShown !== undefined) {
      const count = Number(source.experts.maxShown);
      if (Number.isInteger(count) && count >= 1 && count <= 10) value.experts.maxShown = count;
      else errors.push("Experts to show: a number from 1 to 10 (a WhatsApp list holds 10).");
    }
    bool("experts", "showMatchScore", source.experts.showMatchScore, "Show the match score");
  }

  if (source.teamPauseMinutes !== undefined) {
    const minutes = Number(source.teamPauseMinutes);
    if (Number.isInteger(minutes) && minutes >= 1 && minutes <= LIMITS.pauseMax) value.teamPauseMinutes = minutes;
    else errors.push(`Pause after a team reply: a number of minutes from 1 to ${LIMITS.pauseMax}.`);
  }

  const stored = {};
  for (const key of Object.keys(defaults)) {
    if (JSON.stringify(value[key]) !== JSON.stringify(defaults[key])) stored[key] = value[key];
  }
  return { value, stored, errors };
};

export const resolveBotSettings = (settings) => validateBotSettings(settings).value;

/** Plain names of the sections that differ between two settings objects. */
export const changedSections = (before, after) => {
  const a = resolveBotSettings(before);
  const b = resolveBotSettings(after);
  return Object.keys(SETTING_SECTIONS).filter((key) => JSON.stringify(a[key]) !== JSON.stringify(b[key]));
};

/** True when `phone` must get the new bot instead of the old one. `settings` = complete settings. */
export const rolloutDecision = (phone, settings, env = process.env) => {
  const rollout = settings?.rollout || DEFAULT_BOT_SETTINGS.rollout;
  if (rollout.mode === "off") return false;
  if (rollout.mode === "everyone") return true;
  if (rollout.mode === "numbers") {
    const sender = lastTenDigits(phone);
    return sender.length === 10 && (rollout.numbers || []).some((number) => lastTenDigits(number) === sender);
  }
  return shouldRouteToWhatsappAgent(phone, env);
};

/** The catalog without the services admins hid from WhatsApp (all of them if every one is hidden). */
export const withoutHiddenServices = (list = [], settings = DEFAULT_BOT_SETTINGS) => {
  const services = Array.isArray(list) ? list : [];
  const hidden = new Set(settings?.services?.hidden || []);
  const visible = services.filter((service) => !hidden.has(service.id));
  return visible.length ? visible : services;
};

/** Services in the admin's order, hidden ones left out: the order of the WhatsApp service list. */
export const arrangeServices = (list = [], settings = DEFAULT_BOT_SETTINGS) => {
  const pool = withoutHiddenServices(list, settings);
  const order = settings?.services?.order || DEFAULT_SERVICE_ORDER;
  return [...order.map((id) => pool.find((service) => service.id === id)).filter(Boolean), ...pool.filter((service) => !order.includes(service.id))];
};
