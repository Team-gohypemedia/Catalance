// The Sales Bot's priced plan for one price-table row, for the other engine (the admin-trainable
// "Bot Control" flow in ../agent.js and its admin preview). Pure: no Prisma, LLM, env or network, so
// the preview can use it. The amounts are the same Basic / Recommended the Sales Bot offers for that
// row (pricing.rowPrices, admin overrides included) and the "what's included" lists are the Sales
// Bot's own per-service lists (answers.js MUST_HAVES / OPTION_INCLUDES, picked like responder.js).
//
//   buildPlanOptions({ row, language = "en", business = null, text = "", table = null })
//     → null | { rowId, priceService, scenario, unit: "one_time" | "month", time, gstRate, openEnded,
//                basic: { amount, includes: string[] }, recommended: { amount, includes: string[] } }
//   paymentPlanText(language, { short = false })   → the agreed 20 / 40 / 40 payment plan line
//   REFUND_48H_TEXT(language)                       → the 48 h "full refund" line (business doc words)
//   refundAnswerText(language, frontendUrl)         → the answer to a refund question (+ Refund Policy link)
//   changeRoundsText(language, rounds, { free })    → "3 rounds of changes in each phase"
//
// Both engines use these, so the client is told the same thing whichever engine answers.

import { BUSINESS_KEYS, GST_RATE } from "./constants.js";
import { MUST_HAVES, OPTION_INCLUDES, getAnswer } from "./answers.js";
import { normalizeLanguage } from "./language.js";
import { rowPrices, toSalesService } from "./pricing.js";
import { includesKeyFor } from "./responder.js";
import { extractFields } from "./understand.js";

export const REFUND_POLICY_PATH = "/refund-policy";
const DEFAULT_SITE = "https://catalance.in";
const DEFAULT_ROUNDS = 3;
const MIN_ITEMS = 3;
const MAX_ITEMS = 5;

/** The agreed payment-plan words by language (long form; see paymentPlanText for the short one). */
export const PAYMENT_PLAN_TEXT = Object.freeze({
  en: getAnswer("payment_plan", "en"),
  hi: getAnswer("payment_plan", "hi"),
  hinglish: getAnswer("payment_plan", "hinglish"),
});

/** "Pay in 3 parts, each + 18% GST: 20% to start, 40% ... phase 2 ..., 40% ... phase 4 ..." ({ short } where space is tight). */
export const paymentPlanText = (language = "en", { short = false } = {}) =>
  getAnswer(short ? "payment_plan_short" : "payment_plan", normalizeLanguage(language));

/** "Once you pay the 20% advance, ... If we can't assign an expert within 48 hours, you get a full refund." */
export const REFUND_48H_TEXT = (language = "en") => getAnswer("refund_48h", normalizeLanguage(language));

/** Absolute link of the website's Refund Policy page. */
export const refundPolicyUrl = (frontendUrl = DEFAULT_SITE) => `${String(frontendUrl || DEFAULT_SITE).replace(/\/+$/, "")}${REFUND_POLICY_PATH}`;

/** A refund question's answer: the 48 h rule, then "our Refund Policy applies: <link>". */
export const refundAnswerText = (language = "en", frontendUrl = DEFAULT_SITE) =>
  getAnswer("fixed.refund", normalizeLanguage(language), { link: refundPolicyUrl(frontendUrl) });

const roundsOf = (rounds) => (Number.isInteger(Number(rounds)) && Number(rounds) > 0 ? Number(rounds) : DEFAULT_ROUNDS);

/** "{rounds} rounds of changes in each phase" ({ free }: "Up to {rounds} rounds of changes in each phase, free."). */
export const changeRoundsText = (language = "en", rounds = DEFAULT_ROUNDS, { free = false } = {}) =>
  getAnswer(free ? "change_rounds_free" : "change_rounds", normalizeLanguage(language), { rounds: String(roundsOf(rounds)) });

/** "You get a payment receipt for every payment." */
export const receiptNoteText = (language = "en") => getAnswer("receipt_note", normalizeLanguage(language));

/** "Your own project manager keeps the work on track and sends you daily updates." */
export const pmUpdatesText = (language = "en") => getAnswer("pm_updates", normalizeLanguage(language));

// Parts of every Catalance project, used only to fill a short list up to 3 items.
const EVERY_PLAN = Object.freeze({
  en: ["your own project manager", "daily updates on your work"],
  hi: ["आपका अपना प्रोजेक्ट मैनेजर", "काम की रोज़ अपडेट"],
  hinglish: ["aapka apna project manager", "kaam ki daily updates"],
});

const stripArticle = (item) => String(item ?? "").trim().replace(/^(?:a|an)\s+/i, "");

/** Business key from a key, the client's words ("cafe", "dental clinic") or their message; null when unknown. */
const businessKeyOf = (business, text) => {
  const raw = String(business ?? "").trim();
  if (BUSINESS_KEYS.includes(raw)) return raw;
  for (const source of [raw, String(text ?? "")]) {
    if (!source.trim()) continue;
    const key = extractFields(source, {})?.business;
    if (key && BUSINESS_KEYS.includes(key)) return key;
  }
  return null;
};

const uniq = (items) => {
  const seen = new Set();
  return items.filter((item) => {
    const k = item.toLowerCase();
    if (!item || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

/** Basic = the service's core parts, Recommended = core + the extras (the Sales Bot's "all that + ..."). */
const includesFor = ({ row, language, businessKey }) => {
  const lang = normalizeLanguage(language);
  const salesService = toSalesService(row.service);
  const options = { service: row.service, salesService };
  const key = includesKeyFor(options, { services: salesService ? [salesService] : [], business: businessKey });
  const set = key === "website" ? MUST_HAVES[businessKey] || MUST_HAVES.other : OPTION_INCLUDES[key] || OPTION_INCLUDES.other;
  const lists = set[lang] || set.en;
  const core = uniq(lists.core.map(stripArticle));
  const extra = uniq(lists.extra.map(stripArticle)).filter((item) => !core.some((c) => c.toLowerCase() === item.toLowerCase()));
  const fill = EVERY_PLAN[lang] || EVERY_PLAN.en;
  const padding = fill.slice(0, Math.max(0, MIN_ITEMS - core.length));
  const basic = uniq([...core, ...padding]).slice(0, MAX_ITEMS);
  // Recommended has everything Basic has (padding last, so it is never cut before an extra).
  const recommended = uniq([...core, ...extra, ...padding]);
  while (recommended.length < MIN_ITEMS) {
    const next = fill.find((item) => !recommended.includes(item));
    if (!next) break;
    recommended.push(next);
  }
  return { basic, recommended: recommended.slice(0, MAX_ITEMS) };
};

const gstRateOf = (row, table) => {
  if (table && !Array.isArray(table) && Number.isFinite(table.gstRate)) return table.gstRate;
  if (Number.isFinite(row?.gstRate)) return row.gstRate;
  return GST_RATE;
};

/**
 * The two priced options of one price-table row, as the Sales Bot offers them. `business` = a business
 * key or the client's words; `text` = what the client said (used to tell the business when `business`
 * does not). `table` (optional) = the price_table setting, for its gstRate. null when the row has no price.
 */
export const buildPlanOptions = ({ row, language = "en", business = null, text = "", table = null } = {}) => {
  if (!row || typeof row !== "object") return null;
  const { basic, recommended } = rowPrices(row);
  if (!(basic > 0) || !(recommended > 0)) return null;
  const lang = normalizeLanguage(language);
  const includes = includesFor({ row, language: lang, businessKey: businessKeyOf(business, text) });
  return {
    rowId: row.id ?? null,
    priceService: row.service ?? null,
    scenario: String(row.scenario || ""),
    unit: row.unit === "month" ? "month" : "one_time",
    time: String(row.time || ""),
    gstRate: gstRateOf(row, table),
    openEnded: Boolean(row.openEnded),
    basic: { amount: basic, includes: includes.basic },
    recommended: { amount: recommended, includes: includes.recommended },
  };
};
