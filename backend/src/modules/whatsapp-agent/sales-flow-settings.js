// Admin → WhatsApp Bot Control → Sales flow (round 4, B1): the order of the steps after the client's
// first message (questions, price, accept, proposal, payment link), which ones are on, and each step's
// text and button in English and Hinglish. One row of whatsapp_bot_settings (key "sales_flow"); every
// save keeps a copy first (setting-versions.js scope "sales_flow"), so History and Restore work.
//
//   DEFAULT_SALES_FLOW                       the built-in flow: all five steps on, in that order, no own texts
//   validateSalesFlow(input)                 → { ok, value, errors: [plain sentences] }
//   readSalesFlow({ prisma, fresh })         → the saved flow (30 s cache per client), the default when unset or
//                                              unreadable; never throws
//   saveSalesFlow({ prisma, value, userId, versions, note }) → the saved value (throws SalesFlowError on bad input)
//   activeSalesSteps(flow)                   → the steps that run after the questions, in order ("price", ...)
//   flowStepText(flow, step, field, lang)    → the admin's own text for that step in that language, or ""
//   STEP_FIELDS                              → per step: the Messages key each field falls back to, and its {placeholders}
//
// A step text the admin left empty is the bot's own text (Bot Control → Messages, in the chat's language).

export const SALES_FLOW_KEY = "sales_flow";
export const SALES_FLOW_SCOPE = "sales_flow";
export const SALES_FLOW_STEPS = Object.freeze(["questions", "price", "accept", "proposal", "payment"]);
export const FLOW_LANGUAGES = Object.freeze(["en", "hinglish"]);

export const STEP_LABELS = Object.freeze({
  questions: "Questions",
  price: "Price",
  accept: "Accept",
  proposal: "Proposal",
  payment: "Payment link",
});

// Each field: the Messages key used when the admin wrote nothing, its placeholders and its WhatsApp limit.
export const STEP_FIELDS = Object.freeze({
  questions: Object.freeze({}),
  price: Object.freeze({
    text: Object.freeze({ key: "quote.price", vars: ["price", "gst", "scenario", "time"], max: 300, label: "Price line" }),
    button: Object.freeze({ key: "quote.btn_change", vars: [], max: 20, label: "Button: change answers" }),
  }),
  accept: Object.freeze({
    text: Object.freeze({ key: "quote.accept_note", vars: ["price"], max: 300, label: "Accept line" }),
    button: Object.freeze({ key: "quote.btn_accept", vars: ["price"], max: 20, label: "Button: accept" }),
  }),
  proposal: Object.freeze({
    text: Object.freeze({ key: "proposal.ready_line", vars: ["project"], max: 300, label: "Proposal ready line" }),
    button: Object.freeze({ key: "proposal.btn_view", vars: [], max: 20, label: "Button: view proposal" }),
  }),
  payment: Object.freeze({
    text: Object.freeze({ key: "pay.accepted", vars: ["price", "gst", "advance", "percent"], max: 900, label: "Payment message" }),
    button: Object.freeze({ key: "sales.pay_button", vars: ["amount"], max: 20, label: "Button: pay" }),
  }),
});

const emptyTexts = () => ({ en: "", hinglish: "" });

export const DEFAULT_SALES_FLOW = Object.freeze({
  steps: Object.freeze(SALES_FLOW_STEPS.map((key) => Object.freeze({ key, enabled: true, text: Object.freeze(emptyTexts()), button: Object.freeze(emptyTexts()) }))),
});

const clone = (value) => JSON.parse(JSON.stringify(value));
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const PLACEHOLDER_RE = /\{([^{}\s]{1,40})\}/g;
const LANGUAGE_NAMES = { en: "English", hinglish: "Hinglish" };

const cleanText = (value) =>
  String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** Checks and fills the whole flow. Unknown steps are dropped, missing ones are added at the end (on). */
export const validateSalesFlow = (input) => {
  const errors = [];
  const source = isObject(input) ? input : {};
  const given = Array.isArray(source.steps) ? source.steps : [];
  const seen = new Set();
  const steps = [];
  for (const raw of given) {
    const key = String(raw?.key ?? "").trim();
    if (!SALES_FLOW_STEPS.includes(key) || seen.has(key)) continue;
    seen.add(key);
    const fields = STEP_FIELDS[key];
    const step = { key, enabled: raw?.enabled !== false, text: emptyTexts(), button: emptyTexts() };
    for (const field of ["text", "button"]) {
      const spec = fields[field];
      if (!spec) continue;
      for (const lang of FLOW_LANGUAGES) {
        let text = cleanText(isObject(raw?.[field]) ? raw[field][lang] : "");
        if (!text) continue;
        const name = `${STEP_LABELS[key]}: ${spec.label} (${LANGUAGE_NAMES[lang]})`;
        if (field === "button" && text.includes("\n")) {
          errors.push(`${name} must be one line.`);
          text = text.replace(/\s*\n\s*/g, " ");
        }
        if (text.length > spec.max) errors.push(`${name} is ${text.length} characters; WhatsApp allows ${spec.max} here.`);
        const unknown = [...new Set([...text.matchAll(PLACEHOLDER_RE)].map((match) => match[1]).filter((name2) => !spec.vars.includes(name2)))];
        if (unknown.length) {
          const allowed = spec.vars.length ? `You can use ${spec.vars.map((v) => `{${v}}`).join(", ")}.` : "This text has no placeholders.";
          errors.push(`${name}: ${unknown.map((v) => `{${v}}`).join(", ")} ${unknown.length === 1 ? "is" : "are"} not filled in here. ${allowed}`);
        }
        step[field][lang] = text.slice(0, spec.max);
      }
    }
    steps.push(step);
  }
  for (const key of SALES_FLOW_STEPS) if (!seen.has(key)) steps.push({ key, enabled: true, text: emptyTexts(), button: emptyTexts() });

  // Sensible orders only.
  const on = (key) => steps.find((step) => step.key === key)?.enabled;
  const at = (key) => steps.findIndex((step) => step.key === key);
  if (!on("questions") && !on("payment")) errors.push("Questions and Payment link can't both be off.");
  if (on("questions") && steps.filter((step) => step.enabled)[0]?.key !== "questions") errors.push("Questions must be the first step.");
  if (on("accept") && !on("price")) errors.push("Accept needs the Price step: switch Price on, or Accept off.");
  if (on("accept") && on("price") && at("accept") < at("price")) errors.push("Accept must come after Price.");
  if (on("payment")) {
    const enabled = steps.filter((step) => step.enabled).map((step) => step.key);
    if (enabled.at(-1) !== "payment") errors.push("Payment link must be the last step that is on (after Price, Accept and Proposal).");
  }
  return { ok: errors.length === 0, value: { steps }, errors };
};

/** A stored value read leniently: the default when it no longer checks out (logged by the caller). */
const resolveStored = (stored) => {
  if (!isObject(stored)) return clone(DEFAULT_SALES_FLOW);
  const result = validateSalesFlow(stored);
  return result.ok ? result.value : clone(DEFAULT_SALES_FLOW);
};

export class SalesFlowError extends Error {
  constructor(errors) {
    super("The sales flow was not saved");
    this.name = "SalesFlowError";
    this.statusCode = 400;
    this.errors = errors;
  }
}

const CACHE_MS = 30000;
const caches = new WeakMap();
const hasStore = (prisma) => typeof prisma?.whatsAppBotSetting?.findUnique === "function";

/** The saved flow (or the default). Never throws: a broken read gives the last good value, else the default. */
export const readSalesFlow = async ({ prisma = null, fresh = false } = {}) => {
  if (!prisma || typeof prisma !== "object") return clone(DEFAULT_SALES_FLOW);
  const cached = caches.get(prisma);
  if (!fresh && cached && Date.now() - cached.at < CACHE_MS) return clone(cached.value);
  let value = cached?.value || clone(DEFAULT_SALES_FLOW);
  if (hasStore(prisma)) {
    try {
      const row = await prisma.whatsAppBotSetting.findUnique({ where: { key: SALES_FLOW_KEY } });
      value = resolveStored(row?.value);
    } catch {
      // the last good value
    }
  }
  caches.set(prisma, { at: Date.now(), value });
  return clone(value);
};

export const clearSalesFlowCache = (prisma = null) => {
  if (prisma && typeof prisma === "object") caches.delete(prisma);
};

/** Validates and saves; a copy of the current flow is kept first (never fails the save). */
export const saveSalesFlow = async ({ prisma, value, userId = null, versions = null, note = "Before a change" } = {}) => {
  const result = validateSalesFlow(value);
  if (!result.ok) throw new SalesFlowError(result.errors);
  if (!hasStore(prisma)) throw new Error("The settings table is not available on this server.");
  if (typeof versions?.save === "function") {
    try {
      const current = await readSalesFlow({ prisma, fresh: true });
      await versions.save({ scope: SALES_FLOW_SCOPE, value: current, note, userId });
    } catch {
      // the change still goes through (setting-versions.js logs its own failures)
    }
  }
  await prisma.whatsAppBotSetting.upsert({
    where: { key: SALES_FLOW_KEY },
    create: { key: SALES_FLOW_KEY, value: result.value, updatedById: userId || null },
    update: { value: result.value, updatedById: userId || null },
  });
  clearSalesFlowCache(prisma);
  caches.set(prisma, { at: Date.now(), value: clone(result.value) });
  return clone(result.value);
};

/** The steps that run after the questions, in the admin's order (only the ones that are on). */
export const activeSalesSteps = (flow) => {
  const steps = Array.isArray(flow?.steps) ? flow.steps : DEFAULT_SALES_FLOW.steps;
  return steps.filter((step) => step && step.enabled !== false && step.key !== "questions" && SALES_FLOW_STEPS.includes(step.key)).map((step) => step.key);
};

/** True when the admin switched the questions off. */
export const questionsOff = (flow) => (Array.isArray(flow?.steps) ? flow.steps : []).some((step) => step?.key === "questions" && step.enabled === false);

/** The admin's own text for a step field in the chat's language ("" = use the bot's own text). Hindi chats: "". */
export const flowStepText = (flow, step, field, lang = "en") => {
  if (!FLOW_LANGUAGES.includes(lang)) return "";
  const entry = (Array.isArray(flow?.steps) ? flow.steps : []).find((item) => item?.key === step);
  const text = entry?.[field]?.[lang];
  return typeof text === "string" ? text.trim() : "";
};

/** For the admin page: the steps with their labels, fields, placeholders and the Messages keys they fall back to. */
export const describeSalesFlowSteps = () =>
  SALES_FLOW_STEPS.map((key) => ({
    key,
    label: STEP_LABELS[key],
    fields: Object.fromEntries(Object.entries(STEP_FIELDS[key]).map(([field, spec]) => [field, { key: spec.key, vars: [...spec.vars], max: spec.max, label: spec.label }])),
  }));
