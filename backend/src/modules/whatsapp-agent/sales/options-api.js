// The Sales Bot's priced plan for one price-table row, for the other engine (the admin-trainable
// "Bot Control" flow in ../agent.js and its admin preview). Pure: no Prisma, LLM, env or network, so
// the preview can use it. The amounts are the same Basic / Recommended the Sales Bot offers for that
// row (pricing.rowPrices, admin overrides included) and the "what's included" lists are the row's own
// lists (price table: includes.basic / includes.recommended), else the Sales Bot's per-service lists
// (plan-includes.js, the same lists responder.js uses).
//
//   buildPlanOptions({ row, language = "en", business = null, text = "", table = null, rowOnly = false })
//     rowOnly (round 6): the lists are the row's own only (plan-includes defaultIncludes rowOnly)
//     → null | { rowId, priceService, scenario, unit: "one_time" | "month", time, gstRate, openEnded, adSpendNote,
//                basic: { amount, includes: string[] }, recommended: { amount, includes: string[] } }
//   tailorPlanOptions({ options, row, answers, text, language, ask, timeoutMs = 6000 })
//     → Promise<options of the same shape> (lists fitted to the client by one `ask` call; never throws)
//   planText({ t, language, serviceKey, project?, plan? }) → the payment line (Bot Control "proposal.plan"
//                                                    with {plan} = the plan in words, else built in)
//   planFor({ serviceKey, project?, plan? })       → the plan ({ parts }): the project's, the given one, the default
//   advanceFor(same)                               → its first part, e.g. 20
//   paymentPlanText(language, { short = false })   → the default plan's line (20% / 40% after phase 2 / 40% after phase 3)
//   REFUND_48H_TEXT(language)                       → the 48 h "full refund" line (business doc words)
//   refundAnswerText(language, frontendUrl)         → the answer to a refund question (+ Refund Policy link)
//   changeRoundsText(language, rounds, { free })    → "3 rounds of changes in each phase"
//
// Both engines use these, so the client is told the same thing whichever engine answers.

import { GST_RATE } from "./constants.js";
import { getAnswer, paymentPlanLine } from "./answers.js";
import { normalizeLanguage } from "./language.js";
import { projectPlanForWords } from "../../projects/project-payment-plan.js";
import { rowPrices, toSalesService } from "./pricing.js";
import { adSpendNoteOf, answerTexts, defaultIncludes, includesKeyFor, itemProblems, namedFeatures, stripAdSpendNote, tailorIncludes } from "./plan-includes.js";
import {
  advancePercentage,
  defaultPaymentPlanFor,
  describePaymentPlan,
  planOrDefault,
  validatePaymentPlan,
} from "../../projects/service-payment-plan.js";

export const REFUND_POLICY_PATH = "/refund-policy";
const DEFAULT_SITE = "https://catalance.in";
const DEFAULT_ROUNDS = 0; // round 4: 0 = "No limit" on change rounds (the AI PM default)
const MIN_ITEMS = 3;

/** The agreed payment-plan words by language (long form; see paymentPlanText for the short one). */
export const PAYMENT_PLAN_TEXT = Object.freeze({
  en: getAnswer("payment_plan", "en"),
  hi: getAnswer("payment_plan", "hi"),
  hinglish: getAnswer("payment_plan", "hinglish"),
});

/** The default plan's line: "Pay in 3 parts, each + 18% GST: 20% to start, 40% after phase 2 ... and 40% after phase 3, ..." ({ short } where space is tight). */
export const paymentPlanText = (language = "en", { short = false } = {}) =>
  getAnswer(short ? "payment_plan_short" : "payment_plan", normalizeLanguage(language));

/** "Once you pay the 20% advance, ... If we can't assign an expert within 48 hours, you get a full refund." */
export const REFUND_48H_TEXT = (language = "en") => getAnswer("refund_48h", normalizeLanguage(language));

/** Absolute link of the website's Refund Policy page. */
export const refundPolicyUrl = (frontendUrl = DEFAULT_SITE) => `${String(frontendUrl || DEFAULT_SITE).replace(/\/+$/, "")}${REFUND_POLICY_PATH}`;

/** A refund question's answer: the 48 h rule, then "our Refund Policy applies: <link>". */
export const refundAnswerText = (language = "en", frontendUrl = DEFAULT_SITE) =>
  getAnswer("fixed.refund", normalizeLanguage(language), { link: refundPolicyUrl(frontendUrl) });

// Round 4: 0 = no limit (answers.js then uses the texts without a number).
const roundsOf = (rounds) => (Number.isInteger(Number(rounds)) && Number(rounds) >= 0 ? Number(rounds) : DEFAULT_ROUNDS);

/** "{rounds} rounds of changes in each phase" ({ free }: "Up to {rounds} rounds of changes in each phase, free."). */
export const changeRoundsText = (language = "en", rounds = DEFAULT_ROUNDS, { free = false } = {}) =>
  getAnswer(free ? "change_rounds_free" : "change_rounds", normalizeLanguage(language), { rounds: String(roundsOf(rounds)) });

/** "You get a payment receipt for every payment." */
export const receiptNoteText = (language = "en") => getAnswer("receipt_note", normalizeLanguage(language));

/** "Your own project manager keeps the work on track and sends you daily updates." */
export const pmUpdatesText = (language = "en") => getAnswer("pm_updates", normalizeLanguage(language));

const gstRateOf = (row, table) => {
  if (table && !Array.isArray(table) && Number.isFinite(table.gstRate)) return table.gstRate;
  if (Number.isFinite(row?.gstRate)) return row.gstRate;
  return GST_RATE;
};

/** A stored or resolved plan ({ parts }, checked), or null. */
const knownPlan = (plan) => (plan && Array.isArray(plan.parts) ? validatePaymentPlan(plan).value : null);

/** A real project (it has an id) says the plan it is billed by, the V1 plan when it has no copy; else its plan field. */
const projectPlan = (project) =>
  project && typeof project === "object" && project.id ? projectPlanForWords(project) : knownPlan(project?.paymentPlan);

/** The plan the words are about: the project's own, else the given one (the service's), else the default for the service. */
export const planFor = ({ serviceKey = null, project = null, plan = null } = {}) =>
  projectPlan(project) || knownPlan(plan) || planOrDefault(null, defaultPaymentPlanFor(serviceKey || ""));

/**
 * The payment line of a plan, one function for every place that shows it (proposal, receipt, proposal
 * PDF, "why pay before"):
 *   - Bot Control's "proposal.plan" text when `t` (createTexts / turn.t) has it, its {plan} filled with
 *     the plan in words ("20% to start, 40% after the design is approved and 40% before going live");
 *     an admin text without {plan} is used as it is;
 *   - else "Pay in 3 parts, each + 18% GST: <the plan in words>." (answers.js paymentPlanLine).
 * The plan: project.paymentPlan, else `plan` (the service's plan, Admin → Services), else the default
 * for `serviceKey` (defaultPaymentPlanFor: WEBSITE_PAYMENT_PLAN for website work, else
 * DEFAULT_PAYMENT_PLAN, 20% to start / 40% after phase 2 / 40% after phase 3). The words are always
 * built from that plan, so they can't drift from what the project charges.
 */
export const planText = ({ t = null, language = "en", serviceKey = null, project = null, plan = null } = {}) => {
  const lang = normalizeLanguage(language);
  const chosen = projectPlan(project) || knownPlan(plan) || planFor({ serviceKey });
  const words = describePaymentPlan(chosen, { language: lang });
  if (typeof t === "function") {
    try {
      const text = String(t("proposal.plan", { plan: words, ...(serviceKey ? { service: serviceKey } : {}) }) ?? "").trim();
      if (text && text !== "proposal.plan" && !text.includes("{plan}")) return text;
    } catch {
      // the built-in words below
    }
  }
  return paymentPlanLine(chosen, lang);
};

/** The part paid before the work starts, e.g. 20 (the plan of planFor). */
export const advanceFor = (input = {}) => advancePercentage(planFor(input));

/**
 * The two priced options of one price-table row, as the Sales Bot offers them. `business` = a business
 * key or the client's words; `text` = what the client said (used to tell the business when `business`
 * does not). `table` (optional) = the price_table setting, for its gstRate. null when the row has no price.
 * The lists are the row's own (admin) lists first, else the code lists; `adSpendNote` = show
 * t("sales.ad_spend") with the plan (the admin's checkbox, else true for ads rows). The scenario loses its
 * ad spend note then, so it is said once.
 */
export const buildPlanOptions = ({ row, language = "en", business = null, text = "", table = null, rowOnly = false } = {}) => {
  if (!row || typeof row !== "object") return null;
  const { basic, recommended } = rowPrices(row);
  if (!(basic > 0) || !(recommended > 0)) return null;
  const lang = normalizeLanguage(language);
  // Round 6 (R5): rowOnly = the row's own lists, nothing invented (the caller adds what the client named).
  const includes = rowOnly
    ? defaultIncludes({ row, text, language: lang, rowOnly: true })
    : defaultIncludes({ row, business, text, language: lang, minItems: MIN_ITEMS });
  const adSpendNote = adSpendNoteOf(row);
  const scenario = String(row.scenario || "");
  return {
    rowId: row.id ?? null,
    priceService: row.service ?? null,
    scenario: adSpendNote ? stripAdSpendNote(scenario) : scenario,
    unit: row.unit === "month" ? "month" : "one_time",
    time: String(row.time || ""),
    gstRate: gstRateOf(row, table),
    openEnded: Boolean(row.openEnded),
    adSpendNote,
    ...(rowOnly ? { rowOnly: true } : {}),
    basic: { amount: basic, includes: includes.basic },
    recommended: { amount: recommended, includes: includes.recommended },
  };
};

/** Round 6 (R5): the features the client named ("property listings", "photo gallery") before the row's own items. */
const withNamed = (options, texts, lang) => {
  let named = [];
  try {
    named = namedFeatures(texts.filter((s) => String(s).trim())).filter((item) => !itemProblems(item, lang).length);
  } catch {
    named = [];
  }
  if (!named.length) return options;
  const key = (item) => String(item ?? "").trim().toLowerCase();
  const merge = (list) => {
    const seen = new Set();
    return [...named, ...(Array.isArray(list) ? list : [])].filter((item) => key(item) && !seen.has(key(item)) && seen.add(key(item)));
  };
  return { ...options, basic: { ...options.basic, includes: merge(options.basic.includes) }, recommended: { ...options.recommended, includes: merge(options.recommended.includes) } };
};

/**
 * The plan's two lists tailored to this client with one model call: `ask(prompt) → Promise<string>` (a raw
 * completion; the prompt is a JSON string with the rules). Keeps the base items that fit, drops what
 * contradicts the answers, adds what the client named; Recommended = Basic plus more; ≤ 5 short items,
 * each from the base lists or the client's words. Any problem (no `ask`, timeout, bad reply) → the base
 * lists with the client's named features first. Same shape as `options`; never throws.
 */
export const tailorPlanOptions = async ({ options, row = null, answers = null, text = "", language = "en", ask = null, timeoutMs = 6000 } = {}) => {
  try {
    if (!options || typeof options !== "object" || !options.basic || !options.recommended) return options;
    const lang = normalizeLanguage(language);
    // Round 6 (R5): the row's own lists are never rewritten by the AI (it added items nobody asked for):
    // the features the client named in their own words go first, nothing else is added.
    if (options.rowOnly) return withNamed(options, [String(text ?? ""), ...answerTexts(answers)], lang);
    const priceService = row?.service ?? options.priceService ?? null;
    const salesService = toSalesService(priceService);
    const key = includesKeyFor({ service: priceService, salesService }, { services: salesService ? [salesService] : [] });
    const base = {
      basic: Array.isArray(options.basic.includes) ? options.basic.includes : [],
      recommended: Array.isArray(options.recommended.includes) ? options.recommended.includes : [],
    };
    const lists = await tailorIncludes({
      base,
      key,
      service: key === "other" ? priceService || key : key,
      scenario: options.scenario || row?.scenario || "",
      language: lang,
      text,
      answers,
      ask,
      timeoutMs,
    });
    if (!lists?.basic?.length || !lists?.recommended?.length) return options;
    return {
      ...options,
      basic: { ...options.basic, includes: lists.basic },
      recommended: { ...options.recommended, includes: lists.recommended },
    };
  } catch {
    return options;
  }
};
