// A service's payment plan, as an admin sets it in Admin → Services (Service.paymentPlan), and the
// words the WhatsApp bot, the proposal and the receipt use for it ({plan}). Pure, no imports: the
// backend (backend/src/modules/projects/service-payment-plan.js re-exports this file) and the admin
// page's live preview use the same code. The database lookup for a service lives next to the project
// code that needs it (backend/src/modules/projects/service-plan-lookup.js).
//
// Shape (stored as JSON):
//   { parts: [{ percentage, dueAfterCompletedPhases, label }] }
//     percentage               whole number, all parts add up to 100
//     dueAfterCompletedPhases  0 = before the work starts (the first part, always), then 1 to 4: due
//                              once that many SOP phases are verified; never goes down
//     label                    when it is due, in plain words: "to start", "after the design is
//                              approved". A string (English) or { en, hi?, hinglish? }
//
//   billing                  optional (round 4, 31 Dec 2026): { mode: "monthly", linkDaysBefore,
//                            reminderAfterDays }. Left out = one-time (paid once, as before). Monthly: the
//                            parts above are month 1; before each next month the client pays the full
//                            monthly fee + GST (see BILLING below).

export const PLAN_LANGUAGES = Object.freeze(["en", "hinglish", "hi"]);
export const MAX_PLAN_PARTS = 5;
export const MAX_PHASES = 4;
export const MAX_LABEL_LENGTH = 60;

const part = (percentage, dueAfterCompletedPhases, en, hinglish, hi) => Object.freeze({ percentage, dueAfterCompletedPhases, label: Object.freeze({ en, hinglish, hi }) });

/** Every service unless an admin sets its own: 20% to start, 40% after phase 2, 40% after phase 3. */
export const DEFAULT_PAYMENT_PLAN = Object.freeze({
  parts: Object.freeze([
    part(20, 0, "to start", "shuru karne ke liye", "शुरू करने के लिए"),
    part(40, 2, "after phase 2 (the first half of the work) is approved", "phase 2 (pehla aadha kaam) approve hone par", "phase 2 (पहला आधा काम) मंज़ूर होने पर"),
    part(40, 3, "after phase 3, before the final handover", "phase 3 ke baad, final handover se pehle", "phase 3 के बाद, फ़ाइनल हैंडओवर से पहले"),
  ]),
});

/** The website's words for the same split (senior's doc: 20% / 40% after design / 40% before going live). */
export const WEBSITE_PAYMENT_PLAN = Object.freeze({
  parts: Object.freeze([
    part(20, 0, "to start", "shuru karne ke liye", "शुरू करने के लिए"),
    part(40, 2, "after the design is approved", "design approve hone par", "डिज़ाइन मंज़ूर होने पर"),
    part(40, 3, "before going live", "live jaane se pehle", "लाइव जाने से पहले"),
  ]),
});

const cleanLabelText = (value) =>
  String(value ?? "")
    .replace(/[\u2012-\u2015]/g, ",")
    .replace(/\s+/g, " ")
    .trim();

const cleanLabel = (label) => {
  if (typeof label === "string") return cleanLabelText(label) ? { en: cleanLabelText(label) } : null;
  if (!label || typeof label !== "object") return null;
  const out = {};
  for (const lang of PLAN_LANGUAGES) {
    const text = cleanLabelText(label[lang]);
    if (text) out[lang] = text;
  }
  return out.en ? out : null;
};

/**
 * Checks an admin's plan. → { value, errors } where value is the cleaned plan (or null when
 * there are errors) and errors are plain sentences for the admin page.
 */
export const validatePaymentPlan = (input) => {
  const errors = [];
  const parts = Array.isArray(input?.parts) ? input.parts : null;
  if (!parts || parts.length === 0) return { value: null, errors: ["Add at least one part to the payment plan."] };
  if (parts.length > MAX_PLAN_PARTS) errors.push(`A payment plan can have at most ${MAX_PLAN_PARTS} parts.`);

  const value = { parts: [] };
  let total = 0;
  let lastPhase = 0;
  parts.slice(0, MAX_PLAN_PARTS).forEach((entry, index) => {
    const n = index + 1;
    const percentage = Number(entry?.percentage);
    const phase = Number(entry?.dueAfterCompletedPhases);
    const label = cleanLabel(entry?.label);
    if (!Number.isInteger(percentage) || percentage < 1 || percentage > 100) errors.push(`Part ${n}: the percentage must be a whole number from 1 to 100.`);
    if (!Number.isInteger(phase) || phase < 0 || phase > MAX_PHASES) errors.push(`Part ${n}: "due after" must be a phase from 0 (before the start) to ${MAX_PHASES}.`);
    else if (index === 0 && phase !== 0) errors.push("Part 1 is always paid before the work starts (phase 0).");
    else if (index > 0 && phase < lastPhase) errors.push(`Part ${n} can't be due before part ${n - 1}.`);
    else if (index > 0 && phase === 0) errors.push(`Only part 1 can be due before the work starts.`);
    if (!label) errors.push(`Part ${n}: write when it is due, for example "after the design is approved".`);
    else if (Object.values(label).some((text) => text.length > MAX_LABEL_LENGTH)) errors.push(`Part ${n}: keep "when it is due" under ${MAX_LABEL_LENGTH} characters.`);
    if (Number.isInteger(percentage)) total += percentage;
    if (Number.isInteger(phase)) lastPhase = Math.max(lastPhase, phase);
    value.parts.push({ percentage, dueAfterCompletedPhases: phase, label });
  });
  if (total !== 100) errors.push(`The parts add up to ${total}%. They must add up to 100%.`);
  // Round 4 (F): monthly billing rides along on the plan (left out for a one-time plan).
  const billing = validateBilling(input?.billing);
  errors.push(...billing.errors);
  if (billing.value) value.billing = billing.value;
  return errors.length ? { value: null, errors } : { value, errors: [] };
};

// ------------------------------------------------------------------ billing (round 4, F)
// Monthly services (social media, SEO, ads): the plan's parts are month 1. Before each next month the
// client gets a payment link for the full monthly fee + GST `linkDaysBefore` days before that month
// starts, ONE reminder `reminderAfterDays` days after the link while it is unpaid, and the AI project
// manager starts the month's plan after the payment. A project copies this when it is made, so a change
// in Admin → Services never changes a running project.

export const BILLING_MODES = Object.freeze(["one_time", "monthly"]);
export const BILLING_LIMITS = Object.freeze({
  linkDaysBefore: Object.freeze({ min: 1, max: 10 }),
  reminderAfterDays: Object.freeze({ min: 1, max: 10 }),
});
export const DEFAULT_MONTHLY_BILLING = Object.freeze({ mode: "monthly", linkDaysBefore: 3, reminderAfterDays: 2 });

/**
 * Checks a plan's billing. → { value, errors }: value null = one-time (nothing stored), else
 * { mode: "monthly", linkDaysBefore, reminderAfterDays } with the defaults filled in.
 */
export const validateBilling = (input) => {
  if (input === undefined || input === null || input === "") return { value: null, errors: [] };
  const mode = String(typeof input === "string" ? input : input?.mode || "").trim().toLowerCase();
  if (!mode || mode === "one_time" || mode === "onetime" || mode === "once") return { value: null, errors: [] };
  if (mode !== "monthly") return { value: null, errors: ['Billing must be "one-time" or "monthly".'] };
  const source = typeof input === "object" ? input : {};
  const errors = [];
  const read = (key, label) => {
    const raw = source[key];
    if (raw === undefined || raw === null || raw === "") return DEFAULT_MONTHLY_BILLING[key];
    const number = Number(raw);
    const { min, max } = BILLING_LIMITS[key];
    if (!Number.isInteger(number) || number < min || number > max) {
      errors.push(`${label} must be a whole number of days from ${min} to ${max}.`);
      return DEFAULT_MONTHLY_BILLING[key];
    }
    return number;
  };
  const value = {
    mode: "monthly",
    linkDaysBefore: read("linkDaysBefore", "Days before the month to send the link"),
    reminderAfterDays: read("reminderAfterDays", "Days after the link for the reminder"),
  };
  return errors.length ? { value: null, errors } : { value, errors: [] };
};

/** The plan's monthly billing ({ mode, linkDaysBefore, reminderAfterDays }) or null (one-time). */
export const planBilling = (plan) => {
  if (!plan || typeof plan !== "object") return null;
  return validateBilling(plan.billing).value;
};

/** Billing in plain words for the admin page. */
export const describeBilling = (billing) => {
  const value = validateBilling(billing).value;
  if (!value) return "One-time: the client pays this plan once.";
  const days = (n) => `${n} day${n === 1 ? "" : "s"}`;
  return `Monthly: this plan is month 1. Before each next month the client gets a link for the full monthly fee + GST ${days(value.linkDaysBefore)} before it starts, one reminder ${days(value.reminderAfterDays)} later if unpaid, and the AI project manager starts the new month's plan after the payment.`;
};

/** The plan to use: a valid admin plan, else the default. Never throws. */
export const planOrDefault = (plan, fallback = DEFAULT_PAYMENT_PLAN) => {
  if (!plan) return fallback;
  const { value } = validatePaymentPlan(plan);
  return value || fallback;
};

const AND = Object.freeze({ en: "and", hinglish: "aur", hi: "और" });

const labelIn = (label, language) => {
  if (typeof label === "string") return label;
  return label?.[language] || label?.en || "";
};

/** A part's "when it is due" words in a language (English when that language has none). */
export const paymentPartLabel = (entry, { language = "en" } = {}) =>
  labelIn(entry?.label, PLAN_LANGUAGES.includes(language) ? language : "en");

/**
 * The plan in words for {plan}: "20% to start, 40% after the design is approved and 40% before
 * going live". Hindi and Hinglish use the admin's words in that language when given, else English.
 */
export const describePaymentPlan = (plan, { language = "en" } = {}) => {
  const lang = PLAN_LANGUAGES.includes(language) ? language : "en";
  const pieces = planOrDefault(plan).parts.map((entry) => `${entry.percentage}% ${labelIn(entry.label, lang)}`.trim());
  if (pieces.length <= 1) return pieces.join("");
  return `${pieces.slice(0, -1).join(", ")} ${AND[lang]} ${pieces[pieces.length - 1]}`;
};

/** The part due before the work starts (percentage), e.g. 20. */
export const advancePercentage = (plan) => planOrDefault(plan).parts[0].percentage;

// ------------------------------------------------------------------ which default a service gets

const normalizeServiceWords = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * True for a website-type service: the website service's slug (website_uiux), the Sales Bot's
 * website keys (website, store, fix) or a name such as "Website Development" / "Web Development".
 */
export const isWebsiteService = (...values) =>
  values.flat().some((value) => {
    const words = normalizeServiceWords(value);
    if (!words) return false;
    if (["website", "websites", "web", "store", "fix", "website uiux", "web uiux"].includes(words)) return true;
    return /\bwebsites?\b/.test(words) || /\bweb (dev|development|design|app|ui|uiux)\b/.test(words);
  });

/** The default plan for a service (no admin plan saved): the website words for website services. */
export const defaultPaymentPlanFor = (...serviceValues) =>
  isWebsiteService(...serviceValues) ? WEBSITE_PAYMENT_PLAN : DEFAULT_PAYMENT_PLAN;

/** A plain, editable copy of a plan (frozen defaults included), e.g. to store it as JSON. */
export const clonePaymentPlan = (plan) => {
  const source = planOrDefault(plan);
  return {
    parts: source.parts.map((entry) => ({
      percentage: entry.percentage,
      dueAfterCompletedPhases: entry.dueAfterCompletedPhases,
      label: typeof entry.label === "string" ? { en: entry.label } : { ...entry.label },
    })),
    // Round 4 (F): a monthly plan stays monthly in the copy (a one-time plan has no billing key).
    ...(source.billing ? { billing: { ...source.billing } } : {}),
  };
};
