// Admin settings of the WhatsApp sales bot (table whatsapp_bot_settings, one JSON row per key).
// Contract: CONTRACTS.md section "A". Shapes and defaults: DEFAULT_SETTINGS below.
//
//   validateSetting(key, value)        → { ok, value, errors }   (value merged over the default, then zod)
//   createSettingsStore({ prisma })    → { get, getAll, set, reset }  (30 s cache, cleared on set/reset)
//   createMemorySettingsStore(over)    → same interface, no database (tests)
//   getSettingsStore()                 → lazy singleton with the real Prisma client
//
// get(key) never returns null: the stored value is deep-merged over the default and checked again;
// a stored field that no longer validates falls back to its default (logged), so a bad row can
// never break the bot.

import { z } from "zod";
import {
  ALL_SERVICES,
  DEFAULT_PRICE_ROWS,
  DEFAULT_TALK_TO_EXPERT_NUMBER,
  EXPERT_SIGNUP_PATH,
  FOLLOW_UP,
  GST_RATE,
  HIGH_VALUE_THRESHOLD,
  MAX_QUESTIONS,
  MIN_QUESTIONS,
  NO_ACCEPT_REFUND_HOURS,
  NO_ACCEPT_UPDATE_HOURS,
  INTERNAL_ROUND_HOURS,
  PM_ALERT_HOURS,
  ROUND2_EXPERTS,
  SERVICE_KEYS,
  SETTING_KEYS,
} from "./constants.js";
import { TEMPLATE_KINDS } from "./wa-templates.js";
import { toStoredPhone } from "../stored-phone.js";
// round 8 (B4): clients outside India (sales/international.js holds the rules that use this setting).
import { DEFAULT_INTERNATIONAL, INDIA_CALLING_CODE, MAX_COUNTRIES, MAX_CURRENCIES, ROUNDING_STEPS } from "./international.js";

/** Who gets which team alert (talk_to_expert.routes): each route falls back to alertWhatsapp / alertEmails when empty. */
export const ALERT_TYPES = Object.freeze(["talk", "high_value", "payment_failed", "new_lead"]);
export const DEFAULT_PAYMENT_REMINDER_HOURS = 24;
// Round 4 (B2): one sequence of exactly 3 follow-ups per lead, each this many hours after the chat went
// quiet (senior's doc 1.12: 6 h, 36 to 48 h, 3 to 4 days). Each step has its own text in Bot Control →
// Messages (sales.followup_1/2/3) and its own template (followups.templates.followup_1/2/3).
export const FOLLOWUP_STEPS = 3;
export const DEFAULT_FOLLOWUP_SEQUENCE_HOURS = Object.freeze([6, 42, 84]);
export const MAX_FOLLOWUP_HOURS = 336; // 14 days

// ------------------------------------------------------------------ helpers
const isPlainObject = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date);

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

/** Deep-merges plain objects; arrays and other values in `patch` replace those in `base`. */
export const mergeSettingValue = (base, patch) => {
  if (patch === undefined) return clone(base);
  if (!isPlainObject(base) || !isPlainObject(patch)) return clone(patch);
  const out = clone(base);
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    out[key] = isPlainObject(value) && isPlainObject(out[key]) ? mergeSettingValue(out[key], value) : clone(value);
  }
  return out;
};

const deepFreeze = (value) => {
  if (value && typeof value === "object") {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
};

const PRICE_SERVICES = Object.freeze([...new Set(ALL_SERVICES.map((s) => s.priceService).filter(Boolean))]);
const SETTING_KEY_LIST = Object.freeze(Object.values(SETTING_KEYS));
const MAX_RUPEES = 10_000_000; // ₹1 crore: anything above is a typo

// ------------------------------------------------------------------ defaults
export const DEFAULT_SETTINGS = deepFreeze({
  [SETTING_KEYS.PRICE_TABLE]: { gstRate: GST_RATE, rows: clone(DEFAULT_PRICE_ROWS) },
  [SETTING_KEYS.TALK_TO_EXPERT]: {
    number: DEFAULT_TALK_TO_EXPERT_NUMBER,
    alertWhatsapp: [DEFAULT_TALK_TO_EXPERT_NUMBER],
    alertEmails: [],
    highValueThreshold: HIGH_VALUE_THRESHOLD,
    // Per alert: { whatsapp: [numbers], emails: [] }; a route with neither uses alertWhatsapp / alertEmails above.
    routes: Object.fromEntries(ALERT_TYPES.map((type) => [type, { whatsapp: [], emails: [] }])),
  },
  // samples: { [price service]: [{ title, url }] } (up to 3 each), sent before the pay link with the reviews link.
  // round 4 (B1): onlyWhenAsked = the reviews and samples go out only when the client asks for them (never
  // before the pay link); afterPayQuestion = "Any questions? I'm here." after the pay link (off: nothing follows it).
  [SETTING_KEYS.LINKS]: { reviewsUrl: "", expertSignupPath: EXPERT_SIGNUP_PATH, samples: {}, onlyWhenAsked: true, afterPayQuestion: false },
  [SETTING_KEYS.FOLLOWUPS]: {
    enabled: true,
    // The 3 follow-ups of a lead's life, each `afterHours` after the chat went quiet (a reply cancels the
    // pending one; later silence goes on with the ones left, the count never restarts).
    sequence: DEFAULT_FOLLOWUP_SEQUENCE_HOURS.map((afterHours) => ({ afterHours })),
    // The older rule (2 per stage), kept only for follow-ups planned before the sequence existed.
    firstAfterHours: [...FOLLOW_UP.firstAfterHours],
    secondAfterDays: [...FOLLOW_UP.secondAfterDays],
    maxPerStage: FOLLOW_UP.maxPerStage,
    templateName: "",
    // The approved template per follow-up (Admin → Templates): { name, language } plus what it needs (from Meta's list).
    // Empty name = templateName above, then the server default (catalance_notification_v2).
    templates: Object.fromEntries(TEMPLATE_KINDS.map((kind) => [kind, { name: "", language: "" }])),
    // No longer used (round 4: the payment reminder is folded into the 3 follow-ups); kept so saved values stay valid.
    paymentReminderHours: DEFAULT_PAYMENT_REMINDER_HOURS,
  },
  [SETTING_KEYS.REFUNDS]: {
    autoRefundNoAccept: false,
    noAcceptUpdateHours: NO_ACCEPT_UPDATE_HOURS,
    noAcceptRefundHours: NO_ACCEPT_REFUND_HOURS,
    // round 4 (C2): expert rounds (sales/followups.js). Hours count from when round 1 was sent; 0 = that step is off.
    round2Experts: ROUND2_EXPERTS,
    expireUnansweredAtRound2: true,
    internalAfterHours: INTERNAL_ROUND_HOURS,
    pmAfterHours: PM_ALERT_HOURS,
  },
  // The only source of the company details (receipt, website invoice, trust answers, Razorpay). Empty = left out.
  [SETTING_KEYS.COMPANY]: { legalName: "", gstin: "", address: "", invoiceFromEmail: "" },
  [SETTING_KEYS.ADD_ONS]: {
    enabled: true,
    offers: {
      website: { service: "seo", fromPrice: 5000 },
      store: { service: "social", fromPrice: 10000 },
      app: { service: "seo", fromPrice: 5000 },
      logo: { service: "social", fromPrice: 10000 },
      social: { service: "ads", fromPrice: 2000 },
      seo: { service: "social", fromPrice: 10000 },
      ads: { service: "social", fromPrice: 10000 },
      fix: { service: "seo", fromPrice: 5000 },
    },
  },
  [SETTING_KEYS.INSPIRATION]: { enabled: true, searchModel: "", fallback: {}, blockedDomains: [] },
  [SETTING_KEYS.FLOW]: {
    marketplacePublic: false,
    minQuestions: MIN_QUESTIONS,
    maxQuestions: MAX_QUESTIONS,
    autoHireFirstAcceptance: true,
    aiJudge: true,
    judgeModel: "",
    plannerModel: "",
  },
  // round 8 (B4): a client outside India sees prices in their currency at the admin's rate (a currency with
  // no rate is not shown) and still pays in rupees. No GST on exports only when the accountant confirmed the
  // LUT (default off). International cards: only what the bot says (default off).
  [SETTING_KEYS.INTERNATIONAL]: clone(DEFAULT_INTERNATIONAL),
});

// ------------------------------------------------------------------ zod schemas
const rupees = (label = "Price") =>
  z
    .number({ invalid_type_error: `${label} must be a number`, required_error: `${label} is required` })
    .int(`${label} must be a whole number of rupees`)
    .min(0, `${label} cannot be negative`)
    .max(MAX_RUPEES, `${label} looks too high (max ₹1 crore)`);

const optionalRupees = (label) => z.union([rupees(label), z.null()]).optional();

const stripPhone = (value) => (typeof value === "string" ? value.replace(/[\s\-().+]/g, "") : value);
const phone = z.preprocess(
  stripPhone,
  z.string({ invalid_type_error: "Phone number must be text" }).regex(/^\d{10,15}$/, "Phone number must be 10 to 15 digits (with country code, e.g. 9184...)"),
);

const email = z.string().trim().toLowerCase().email("Enter a valid email address").max(200);
const optionalEmail = z.union([z.literal(""), email]);

const httpsUrl = z
  .string()
  .trim()
  .max(500, "URL is too long")
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && Boolean(url.hostname) && url.hostname.includes(".");
    } catch {
      return false;
    }
  }, "Must be a full https:// link");
const optionalHttpsUrl = z.union([z.literal(""), httpsUrl]);

const sitePathOrUrl = z
  .string()
  .trim()
  .min(1, "Required")
  .max(500, "Too long")
  .refine((value) => (value.startsWith("/") && !value.startsWith("//") && !/\s/.test(value)) || httpsUrl.safeParse(value).success, {
    message: "Must be a site path starting with / or a full https:// link",
  });

const shortText = (max, label = "Text") => z.string({ invalid_type_error: `${label} must be text` }).trim().max(max, `${label} is too long (max ${max})`);

const rangePair = (min, max, label) =>
  z
    .tuple([z.number().int().min(min).max(max), z.number().int().min(min).max(max)])
    .refine(([a, b]) => a <= b, { message: `${label}: the first number must be ≤ the second` });

// Client-facing words the admin writes: plain text, no dashes and no emojis (the bot never sends them).
const DASH_RE = /[-‐‑‒–—―−]/;
const EMOJI_RE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u{FE0F}\u{20E3}]/u;
const plainItem = (label) =>
  shortText(48, label)
    .min(1, `${label}: an item is empty`)
    .refine((value) => !DASH_RE.test(value), `${label}: no dashes, please`)
    .refine((value) => !EMOJI_RE.test(value), `${label}: no emojis, please`);
// One item per line in the admin; empty lines dropped.
const includesList = (label) =>
  z.preprocess(
    (value) => {
      const list = typeof value === "string" ? value.split(/\r?\n/) : value;
      return Array.isArray(list) ? list.map((item) => (typeof item === "string" ? item.trim() : item)).filter((item) => item !== "") : list;
    },
    z.array(plainItem(label)).max(5, `${label}: at most 5 items`)
  );

const priceRow = z
  .object({
    id: z
      .string({ required_error: "Row id is required" })
      .trim()
      .min(1, "Row id is required")
      .max(60, "Row id is too long")
      .regex(/^[A-Za-z0-9_-]+$/, "Row id: letters, digits, _ and - only"),
    // The row's price group: the code the Sales Bot's matching rules use ("website", "app", ...), or a
    // new service's own (its slug). Filled from the service when the admin picks one (price-links.js).
    service: z
      .string({ required_error: "Pick the row's service" })
      .trim()
      .regex(/^[a-z0-9_]{1,60}$/, "Service code: lowercase letters, digits and _ only"),
    // The service in Admin → Services this row prices (Service.id). Unset on older rows: linked by `service`.
    serviceId: z
      .string()
      .trim()
      .max(60, "Service id is too long")
      .regex(/^[A-Za-z0-9_-]*$/, "Service id: letters, digits, _ and - only")
      .optional()
      .transform((value) => value || undefined),
    scenario: shortText(160, "Scenario").pipe(z.string().min(1, "Scenario is required")),
    low: rupees("Low"),
    high: rupees("High"),
    openEnded: z.boolean().optional().default(false),
    unit: z.enum(["one_time", "month"], { errorMap: () => ({ message: "Unit must be one_time or month" }) }),
    time: shortText(80, "Time").optional().default(""),
    basic: optionalRupees("Basic"),
    recommended: optionalRupees("Recommended"),
    // Round 5 (P5): the premium version (optional). The AI project manager offers it when a client wants a bigger
    // version of extra work; without it, that request goes to a person. The Sales Bot's own quote does not use it.
    premium: optionalRupees("Premium"),
    // What each option includes (shown to the client); empty = the bot's own lists for the service.
    includes: z
      .object({
        basic: includesList("What Basic includes").optional().default([]),
        recommended: includesList("What Recommended includes").optional().default([]),
        premium: includesList("What Premium includes").optional().default([]), // round 5 (P5)
      })
      .optional(),
    // "Ad spend is paid by you directly to Meta or Google." with the plan; unset = on for ads rows.
    adSpendNote: z.boolean().optional(),
    // round 4 (B1): words that mean a small version of this row's work ("8 posts", "logo only"): the one
    // price is then the row's Basic price. Empty = the bot's own words for the row's group (quote.js).
    smallWords: z
      .preprocess(
        (value) => {
          const list = typeof value === "string" ? value.split(/\r?\n|,/) : value;
          return Array.isArray(list) ? list.map((item) => (typeof item === "string" ? item.trim().toLowerCase() : item)).filter((item) => item !== "") : list;
        },
        z.array(shortText(40, "Small scope word").pipe(z.string().min(2, "Small scope word: at least 2 letters"))).max(20, "At most 20 small scope words")
      )
      .optional(),
  })
  .superRefine((row, ctx) => {
    if (row.low > row.high) ctx.addIssue({ code: "custom", path: ["high"], message: "High must be ≥ low" });
    const PRICE_NAMES = { basic: "Basic", recommended: "Recommended", premium: "Premium" };
    for (const field of ["basic", "recommended", "premium"]) {
      const value = row[field];
      if (value === null || value === undefined) continue;
      if (value < row.low || value > row.high) {
        ctx.addIssue({ code: "custom", path: [field], message: `${PRICE_NAMES[field]} must be between low and high` });
      }
    }
    if (row.basic != null && row.recommended != null && row.basic >= row.recommended) {
      ctx.addIssue({ code: "custom", path: ["recommended"], message: "Recommended must be higher than Basic" });
    }
    // Round 5 (P5): Premium is the biggest version.
    if (row.premium != null && row.recommended != null && row.premium <= row.recommended) {
      ctx.addIssue({ code: "custom", path: ["premium"], message: "Premium must be higher than Recommended" });
    }
    if (row.premium != null && row.recommended == null && row.basic != null && row.premium <= row.basic) {
      ctx.addIssue({ code: "custom", path: ["premium"], message: "Premium must be higher than Basic" });
    }
  })
  .transform((row) => {
    const out = { ...row };
    if (out.basic == null) delete out.basic;
    if (out.recommended == null) delete out.recommended;
    if (out.premium == null) delete out.premium; // round 5 (P5)
    // An empty "What Premium includes" is not stored, so rows saved before keep their exact shape.
    if (out.includes && !out.includes.premium?.length) out.includes = { basic: out.includes.basic, recommended: out.includes.recommended };
    if (!out.includes || (!out.includes.basic.length && !out.includes.recommended.length && !out.includes.premium?.length)) delete out.includes;
    if (typeof out.adSpendNote !== "boolean") delete out.adSpendNote;
    if (!Array.isArray(out.smallWords) || !out.smallWords.length) delete out.smallWords;
    if (!out.serviceId) delete out.serviceId;
    return out;
  });

const priceServiceKey = z.enum(PRICE_SERVICES, { errorMap: () => ({ message: `Service must be one of: ${PRICE_SERVICES.join(", ")}` }) });
const sampleLink = z.object({
  title: shortText(60, "Sample title").pipe(z.string().min(1, "Sample title is required")),
  url: httpsUrl,
});

const salesServiceKey = z.enum(SERVICE_KEYS, { errorMap: () => ({ message: `Service must be one of: ${SERVICE_KEYS.join(", ")}` }) });

const inspirationLink = z.object({
  url: httpsUrl,
  title: shortText(120, "Title").optional().default(""),
  line: shortText(160, "Line").optional().default(""),
});

// A number in the stored format (country code + number): a 10-digit Indian mobile gets 91 in front.
const storedPhone = phone.transform((value) => toStoredPhone(value) || value);
const alertRoute = z.object({
  whatsapp: z.array(storedPhone).max(10, "At most 10 WhatsApp numbers per alert").transform((list) => [...new Set(list)]),
  emails: z.array(email).max(10, "At most 10 emails per alert").transform((list) => [...new Set(list)]),
});

const templateNameText = z
  .string()
  .trim()
  .max(512, "Template name is too long")
  .regex(/^[a-z0-9_]*$/, "Template name: lowercase letters, digits and _ only (as approved in WhatsApp)");
// One admin pick per follow-up kind: the name and language from Meta's list, plus what the template needs
// (wa-templates.js templateShape) so the send fills it without asking Meta again.
const templatePick = z
  .object({
    name: templateNameText,
    language: z
      .string()
      .trim()
      .max(15, "Template language is too long")
      .regex(/^([a-z]{2,3}(_[A-Za-z]{2,4})?)?$/, "Template language: a code like en, en_US or hi"),
    bodyParams: z.number().int().min(0).max(20).optional(),
    paramNames: z.array(z.string().trim().regex(/^[A-Za-z0-9_]{1,60}$/, "Template value names: letters, digits and _")).max(20).optional(),
    header: z.enum(["", "text", "media"]).optional(),
    button: z.enum(["", "url", "other"]).optional(),
    buttonIndex: z.number().int().min(0).max(9).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.name && !value.language) ctx.addIssue({ code: "custom", path: ["language"], message: "Pick the template's language" });
  })
  .transform((value) => (value.name ? value : { name: "", language: "" }));

// Round 4 (B2): exactly 3 follow-ups, each a whole number of hours after the chat went quiet, each later
// than the one before (they count from the same moment).
const followUpStep = z.object({
  afterHours: z
    .number({ invalid_type_error: "Hours must be a number", required_error: "Hours are required" })
    .int("Hours must be a whole number")
    .min(1, "At least 1 hour")
    .max(MAX_FOLLOWUP_HOURS, `At most ${MAX_FOLLOWUP_HOURS} hours (14 days)`),
});
const followUpSequence = z
  .array(followUpStep)
  .length(FOLLOWUP_STEPS, `Exactly ${FOLLOWUP_STEPS} follow-ups per lead`)
  .superRefine((steps, ctx) => {
    steps.forEach((step, index) => {
      if (index > 0 && step.afterHours <= steps[index - 1].afterHours) {
        ctx.addIssue({ code: "custom", path: [index, "afterHours"], message: `Follow-up ${index + 1} must come later than follow-up ${index} (both count from when the chat went quiet)` });
      }
    });
  });

// round 8 (B4): International clients.
const currencyCode = (label = "Currency") =>
  z.preprocess(
    (value) => (typeof value === "string" ? value.trim().toUpperCase() : value),
    z.string({ invalid_type_error: `${label} must be text`, required_error: `${label} is required` }).regex(/^[A-Z]{3}$/, `${label}: 3 letters, like AED`)
  );
const currencyRow = z.object({
  code: currencyCode("Currency code"),
  symbol: shortText(6, "Symbol")
    .pipe(z.string().min(1, "Symbol is required"))
    .refine((value) => !DASH_RE.test(value) && !EMOJI_RE.test(value), "Symbol: no dashes or emojis"),
  // Rupees for 1 unit ("1 AED = ₹22.70"). Empty = this currency is not shown.
  rate: z.preprocess(
    (value) => (value === "" || value === undefined ? null : typeof value === "string" ? Number(value.replace(/[₹,\s]/g, "")) : value),
    z
      .union([
        z
          .number({ invalid_type_error: "Rate must be a number" })
          .positive("Rate must be more than 0")
          .max(100000, "Rate looks too high")
          .transform((value) => Math.round(value * 10000) / 10000),
        z.null(),
      ])
  ),
  roundTo: z.preprocess(
    (value) => (typeof value === "string" && value.trim() ? Number(value) : value),
    z.number().refine((value) => ROUNDING_STEPS.includes(value), `Rounding must be one of ${ROUNDING_STEPS.join(", ")}`)
  ),
});
const countryRow = z.object({
  callingCode: z.preprocess(
    (value) => (typeof value === "number" ? String(value) : typeof value === "string" ? value.replace(/[\s+]/g, "").replace(/^00/, "") : value),
    z
      .string({ required_error: "Calling code is required" })
      .regex(/^\d{1,4}$/, "Calling code: 1 to 4 digits, like 971")
      .refine((value) => value !== INDIA_CALLING_CODE, "+91 is India: a +91 number is never outside India")
  ),
  currency: currencyCode("Currency"),
  name: shortText(60, "Country name").optional().default(""),
  // Place names that mean this country when the client writes them ("Dubai", "UAE"). One per line or comma.
  words: z
    .preprocess(
      (value) => {
        const list = typeof value === "string" ? value.split(/\r?\n|,/) : value;
        return Array.isArray(list) ? list.map((item) => (typeof item === "string" ? item.trim().toLowerCase() : item)).filter((item) => item !== "") : list;
      },
      z.array(shortText(40, "Place name").pipe(z.string().min(2, "Place name: at least 2 letters"))).max(20, "At most 20 place names per country")
    )
    .optional()
    .default([]),
});

const SCHEMAS = {
  [SETTING_KEYS.PRICE_TABLE]: z
    .object({
      gstRate: z.number().refine((value) => value === GST_RATE, "GST is fixed at 18% (same as the website payment plan)"),
      rows: z.array(priceRow).min(1, "Keep at least one price row").max(200, "Too many rows"),
    })
    .superRefine((table, ctx) => {
      const seen = new Set();
      table.rows.forEach((row, index) => {
        if (seen.has(row.id)) ctx.addIssue({ code: "custom", path: ["rows", index, "id"], message: `Duplicate row id "${row.id}"` });
        seen.add(row.id);
      });
    }),
  [SETTING_KEYS.TALK_TO_EXPERT]: z.object({
    number: phone,
    alertWhatsapp: z.array(phone).max(10, "At most 10 alert numbers"),
    alertEmails: z.array(email).max(10, "At most 10 alert emails"),
    highValueThreshold: rupees("High-value threshold"),
    routes: z.object(Object.fromEntries(ALERT_TYPES.map((type) => [type, alertRoute]))),
  }),
  [SETTING_KEYS.LINKS]: z.object({
    reviewsUrl: optionalHttpsUrl,
    onlyWhenAsked: z.boolean(),
    afterPayQuestion: z.boolean(),
    expertSignupPath: sitePathOrUrl,
    samples: z
      .record(priceServiceKey, z.array(sampleLink).max(3, "At most 3 sample links per service"))
      .optional()
      .default({})
      .transform((value) => Object.fromEntries(Object.entries(value).filter(([, list]) => list.length))),
  }),
  [SETTING_KEYS.FOLLOWUPS]: z.object({
    enabled: z.boolean(),
    sequence: followUpSequence,
    firstAfterHours: rangePair(1, 72, "First follow-up hours"),
    secondAfterDays: rangePair(1, 30, "Second follow-up days"),
    maxPerStage: z.number().int().min(0).max(2, "The spec allows at most 2 follow-ups per stage"),
    templateName: z
      .string()
      .trim()
      .max(100, "Template name is too long")
      .regex(/^[a-z0-9_]*$/, "Template name: lowercase letters, digits and _ only (as approved in WhatsApp)"),
    templates: z.object(Object.fromEntries(TEMPLATE_KINDS.map((kind) => [kind, templatePick]))),
    paymentReminderHours: z.number().int().min(0, "Use 0 for no payment reminder").max(168, "At most 168 hours (7 days)"),
  }),
  [SETTING_KEYS.REFUNDS]: z
    .object({
      autoRefundNoAccept: z.boolean(),
      noAcceptUpdateHours: z.number().int().min(1).max(168),
      noAcceptRefundHours: z.number().int().min(1).max(336),
      // round 4 (C2): expert rounds
      round2Experts: z.number().int().min(0, "Use 0 for no second round").max(5, "At most 5 (a project has at most 5 open invites)"),
      expireUnansweredAtRound2: z.boolean(),
      internalAfterHours: z.number().int().min(0, "Use 0 to skip the internal team step").max(336),
      pmAfterHours: z.number().int().min(0, "Use 0 to skip telling the project manager").max(336),
    })
    .refine((value) => value.noAcceptUpdateHours <= value.noAcceptRefundHours, {
      path: ["noAcceptRefundHours"],
      message: "The refund time must be after the update time",
    }),
  // round 4 (C2): the internal team and project manager steps run between round 2 and the refund (the
  // scheduler keeps them inside that window), so an hours value saved before never resets the section.
  [SETTING_KEYS.COMPANY]: z.object({
    legalName: shortText(200, "Legal name"),
    gstin: z
      .string()
      .trim()
      .toUpperCase()
      .refine((value) => value === "" || /^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(value), "GSTIN must be 15 characters like 07ABCDE1234F1Z5"),
    address: shortText(500, "Address"),
    invoiceFromEmail: optionalEmail,
  }),
  [SETTING_KEYS.ADD_ONS]: z.object({
    enabled: z.boolean(),
    offers: z.record(
      salesServiceKey,
      z.union([z.object({ service: salesServiceKey, fromPrice: rupees("From price") }), z.null()]),
    ),
  }),
  [SETTING_KEYS.INSPIRATION]: z.object({
    enabled: z.boolean(),
    searchModel: shortText(120, "Search model"),
    fallback: z.record(
      z.string().trim().min(1).max(80).regex(/^[a-z_]+(:[a-z_]+)?$/, 'Fallback key must be "<service>" or "<service>:<business>"'),
      z.array(inspirationLink).max(6, "At most 6 fallback links per key"),
    ),
    blockedDomains: z
      .array(
        z.preprocess(
          (value) => (typeof value === "string" ? value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "") : value),
          z.string().min(3).max(120).regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, "Blocked domain must look like example.com"),
        ),
      )
      .max(200),
  }),
  [SETTING_KEYS.FLOW]: z
    .object({
      marketplacePublic: z.boolean(),
      minQuestions: z.number().int().min(0).max(10),
      maxQuestions: z.number().int().min(1).max(10),
      autoHireFirstAcceptance: z.boolean(),
      aiJudge: z.boolean(),
      judgeModel: shortText(120, "Judge model"),
      plannerModel: shortText(120, "Planner model"),
    })
    .refine((value) => value.minQuestions <= value.maxQuestions, { path: ["maxQuestions"], message: "Max questions must be ≥ min questions" }),
  // round 8 (B4): International clients.
  [SETTING_KEYS.INTERNATIONAL]: z
    .object({
      currencies: z.array(currencyRow).max(MAX_CURRENCIES, `At most ${MAX_CURRENCIES} currencies`),
      countries: z.array(countryRow).max(MAX_COUNTRIES, `At most ${MAX_COUNTRIES} countries`),
      noGstExport: z.boolean(),
      internationalCards: z.boolean(),
    })
    .superRefine((value, ctx) => {
      const codes = new Set();
      value.currencies.forEach((row, index) => {
        if (codes.has(row.code)) ctx.addIssue({ code: "custom", path: ["currencies", index, "code"], message: `${row.code} is listed twice` });
        codes.add(row.code);
      });
      const calling = new Set();
      value.countries.forEach((row, index) => {
        if (calling.has(row.callingCode)) ctx.addIssue({ code: "custom", path: ["countries", index, "callingCode"], message: `+${row.callingCode} is listed twice` });
        calling.add(row.callingCode);
        if (!codes.has(row.currency)) ctx.addIssue({ code: "custom", path: ["countries", index, "currency"], message: `+${row.callingCode}: add ${row.currency} to the currencies first` });
      });
    }),
};

const formatIssues = (error) =>
  (error?.issues || []).map((issue) => ({ path: issue.path.join("."), message: issue.message }));

export const isSettingKey = (key) => SETTING_KEY_LIST.includes(key);

/**
 * Validates one setting. `value` may be partial: it is merged over the default first, so the
 * returned `value` is always the full shape. Unknown keys are rejected.
 */
export const validateSetting = (key, value) => {
  if (!isSettingKey(key)) {
    return { ok: false, value: null, errors: [{ path: "key", message: `Unknown setting key "${key}"` }] };
  }
  if (value !== undefined && value !== null && !isPlainObject(value)) {
    return { ok: false, value: null, errors: [{ path: "", message: "Value must be an object" }] };
  }
  const merged = mergeSettingValue(DEFAULT_SETTINGS[key], value ?? {});
  const parsed = SCHEMAS[key].safeParse(merged);
  if (!parsed.success) return { ok: false, value: null, errors: formatIssues(parsed.error) };
  return { ok: true, value: parsed.data, errors: [] };
};

export class SettingsValidationError extends Error {
  constructor(key, errors) {
    super(`Invalid value for setting "${key}"`);
    this.name = "SettingsValidationError";
    this.statusCode = 400;
    this.key = key;
    this.errors = errors;
  }
}

/** Stored value → effective value. Fields that fail validation fall back to their default. */
const resolveValue = (key, stored, logger) => {
  const fallback = clone(DEFAULT_SETTINGS[key]);
  if (!isPlainObject(stored)) return validateSetting(key, {}).value || fallback;
  let candidate = mergeSettingValue(fallback, stored);
  let droppedItems = false;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const result = SCHEMAS[key].safeParse(candidate);
    if (result.success) return result.data;
    candidate = { ...candidate };
    // First try: drop only the bad items of list fields (one bad price row must not reset the table).
    if (!droppedItems) {
      droppedItems = true;
      const badItems = new Map(); // field → Set(index)
      for (const issue of result.error.issues) {
        const [field, index] = issue.path;
        if (Array.isArray(candidate[field]) && Number.isInteger(index) && candidate[field].length > 1) {
          if (!badItems.has(field)) badItems.set(field, new Set());
          badItems.get(field).add(index);
        }
      }
      if (badItems.size) {
        for (const [field, indexes] of badItems) {
          const kept = candidate[field].filter((_item, index) => !indexes.has(index));
          if (kept.length) candidate[field] = kept;
        }
        logger?.warn?.(`[sales-settings] stored "${key}" has invalid items in ${[...badItems.keys()].join(", ")}; skipping them`);
        continue;
      }
    }
    const badFields = [...new Set(result.error.issues.map((issue) => issue.path[0]).filter((field) => field !== undefined))];
    logger?.warn?.(`[sales-settings] stored "${key}" has invalid fields (${badFields.join(", ") || "root"}); using defaults for them`);
    if (!badFields.length) break;
    for (const field of badFields) candidate[field] = clone(fallback[field]);
  }
  return validateSetting(key, {}).value || fallback;
};

const assertKey = (key) => {
  if (!isSettingKey(key)) throw new SettingsValidationError(key, [{ path: "key", message: `Unknown setting key "${key}"` }]);
};

// ------------------------------------------------------------------ stores
/**
 * Prisma-backed store. `prisma` is a Prisma client; alternatively pass `getPrisma` (sync or async
 * function returning the client) so the client is only loaded on first use.
 */
export const createSettingsStore = ({ prisma = null, getPrisma = null, cacheMs = 30000, now = Date.now, logger = console } = {}) => {
  const resolvePrisma = async () => {
    const client = getPrisma ? await getPrisma() : prisma;
    if (!client?.whatsAppBotSetting) throw new Error("Settings store needs a Prisma client with the whatsAppBotSetting model");
    return client;
  };
  const cache = new Map(); // key → { value, at }
  const stale = new Map(); // key → last good value (used when the database fails)

  const fresh = (key) => {
    const hit = cache.get(key);
    return hit && now() - hit.at < cacheMs ? hit.value : undefined;
  };
  const remember = (key, value) => {
    cache.set(key, { value, at: now() });
    stale.set(key, value);
    return value;
  };
  const onReadError = (key, error) => {
    logger?.warn?.(`[sales-settings] could not read "${key}": ${error?.message || error}`);
    return clone(stale.get(key) ?? resolveValue(key, null, logger));
  };

  const get = async (key) => {
    assertKey(key);
    const hit = fresh(key);
    if (hit !== undefined) return clone(hit);
    try {
      const client = await resolvePrisma();
      const row = await client.whatsAppBotSetting.findUnique({ where: { key } });
      return clone(remember(key, resolveValue(key, row?.value, logger)));
    } catch (error) {
      return onReadError(key, error);
    }
  };

  const getAll = async () => {
    if (SETTING_KEY_LIST.every((key) => fresh(key) !== undefined)) {
      return Object.fromEntries(SETTING_KEY_LIST.map((key) => [key, clone(fresh(key))]));
    }
    try {
      const client = await resolvePrisma();
      const rows = await client.whatsAppBotSetting.findMany({ where: { key: { in: [...SETTING_KEY_LIST] } } });
      const byKey = new Map((rows || []).map((row) => [row.key, row.value]));
      return Object.fromEntries(SETTING_KEY_LIST.map((key) => [key, clone(remember(key, resolveValue(key, byKey.get(key), logger)))]));
    } catch (error) {
      return Object.fromEntries(SETTING_KEY_LIST.map((key) => [key, onReadError(key, error)]));
    }
  };

  /**
   * Validates and stores the full value. Fields not sent keep their current value; fields sent replace
   * the current ones (then everything is merged over the default). Throws SettingsValidationError.
   */
  const set = async (key, value, { userId = null } = {}) => {
    assertKey(key);
    if (!isPlainObject(value)) throw new SettingsValidationError(key, [{ path: "", message: "Value must be an object" }]);
    const current = await get(key);
    // Top-level fields sent replace the current ones (so a removed fallback key really goes away).
    const result = validateSetting(key, { ...current, ...value });
    if (!result.ok) throw new SettingsValidationError(key, result.errors);
    const client = await resolvePrisma();
    await client.whatsAppBotSetting.upsert({
      where: { key },
      create: { key, value: result.value, updatedById: userId || null },
      update: { value: result.value, updatedById: userId || null },
    });
    cache.clear();
    stale.set(key, result.value);
    return clone(result.value);
  };

  /** Deletes the stored row: the key is back to its default. */
  const reset = async (key) => {
    assertKey(key);
    const client = await resolvePrisma();
    await client.whatsAppBotSetting.deleteMany({ where: { key } });
    cache.clear();
    const value = resolveValue(key, null, logger);
    stale.set(key, value);
    return clone(value);
  };

  const clearCache = () => cache.clear();

  return { get, getAll, set, reset, clearCache };
};

/** In-memory store for tests. `overrides` = { [key]: partial value } stored at start. */
export const createMemorySettingsStore = (overrides = {}, { logger = null } = {}) => {
  const stored = new Map();
  for (const [key, value] of Object.entries(overrides || {})) {
    assertKey(key);
    stored.set(key, clone(value));
  }
  const get = async (key) => {
    assertKey(key);
    return clone(resolveValue(key, stored.get(key), logger));
  };
  const getAll = async () => Object.fromEntries(await Promise.all(SETTING_KEY_LIST.map(async (key) => [key, await get(key)])));
  const set = async (key, value, _options = {}) => {
    assertKey(key);
    if (!isPlainObject(value)) throw new SettingsValidationError(key, [{ path: "", message: "Value must be an object" }]);
    const result = validateSetting(key, { ...(await get(key)), ...value });
    if (!result.ok) throw new SettingsValidationError(key, result.errors);
    stored.set(key, clone(result.value));
    return clone(result.value);
  };
  const reset = async (key) => {
    assertKey(key);
    stored.delete(key);
    return get(key);
  };
  return { get, getAll, set, reset, clearCache: () => {} };
};

let singleton = null;
/** Store with the real Prisma client (loaded lazily on first use, so importing this file is free). */
export const getSettingsStore = () => {
  if (!singleton) {
    singleton = createSettingsStore({
      getPrisma: async () => (await import("../../../lib/prisma.js")).prisma,
    });
  }
  return singleton;
};
