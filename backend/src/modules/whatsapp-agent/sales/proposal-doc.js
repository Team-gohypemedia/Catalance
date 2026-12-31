// Fast template proposal for the WhatsApp sales flow (Part F). No AI writer: the proposal is built
// in milliseconds from the lead's brief and the option they picked, so step 5 answers at once.
//
// buildProposal(input) → { title, markdown, draft }
//   draft is what platform.createProjectFromDraft expects (title, description, serviceKey, ...).
// Prices only come from the options built from the admin price table (plus GST / 20-40-40 parts).
// The payment plan, change rounds and 48 h refund lines are the same words the bot says (answers.js).

import { ALL_SERVICES, BUSINESSES, GST_RATE, INSTALLMENTS } from "./constants.js";
import { getAnswer, paymentPlanLine } from "./answers.js";
import { salesBuiltIn } from "./bot-texts.js";
import { defaultPaymentPlanFor, paymentPartLabel, validatePaymentPlan } from "../../projects/service-payment-plan.js";
import { soldTimeFromRow } from "../../projects/sold-time.js"; // round 5 (P4)
import { rowIncludesOf } from "./plan-includes.js"; // round 6 (R5)
import { businessTypeOf, proposalTitle } from "../proposal-title.js"; // round 6 (R5)

const DEFAULT_ROUNDS = 0; // round 4: 0 = "No limit" on change rounds (the AI PM default)

const clean = (value, max = 300) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
};

const rupees = (amount) => `₹${Math.round(Number(amount) || 0).toLocaleString("en-IN")}`;

const priceWithUnit = (amount, unit) => `${rupees(amount)}${unit === "month" ? " a month" : ""}`;

export const serviceDef = (key) => ALL_SERVICES.find((service) => service.key === key) || null;
export const businessDef = (key) => BUSINESSES.find((business) => business.key === key) || null;

// Plain labels for the 2b topics (proposal lines are in English, like every website proposal).
export const TOPIC_LABELS = Object.freeze({
  goal: "Main goal",
  customers: "Customers",
  look: "Look",
  existing: "Existing website or logo",
  must_haves: "Must haves",
  products: "Products",
  product_count: "Number of products",
  payment_delivery: "Payment and delivery",
  app_purpose: "What the app should do",
  app_users: "Who will use it",
  platforms: "Android / iPhone",
  social_platforms: "Platforms",
  tone: "Look and tone",
  posts_per_month: "Posts a month",
  website_url: "Website",
  area: "City or area",
  main_services: "Main services",
  promote: "What to promote",
  ads_goal: "Goal",
  business_name: "Business name",
  feel: "Feel",
  colours: "Colours",
  problem: "What needs fixing",
  bot_purpose: "What the chatbot should do",
  bot_channel: "Where it works",
  need: "What is needed",
});

const topicLabel = (topic) => TOPIC_LABELS[topic] || clean(String(topic || "").replace(/_/g, " "), 40).replace(/^./, (c) => c.toUpperCase());

const sentenceCase = (text) => clean(text, 120).replace(/^./, (c) => c.toUpperCase());

/** The parts of a payment plan ({ parts }) with GST; the last part takes the rounding. */
export const planRows = (price, plan, gstRate = GST_RATE) => {
  let left = price;
  return plan.parts.map((entry, index) => {
    const base = index === plan.parts.length - 1 ? left : Math.round((price * entry.percentage) / 100);
    left -= base;
    const gst = Math.round(base * gstRate);
    return { part: index + 1, pct: entry.percentage, base, gst, total: base + gst };
  });
};

/** 20 / 40 / 40 parts with GST; uses pricing.installments when given (same numbers as the payment plan). */
export const installmentRows = (price, { gstRate = GST_RATE, installments = null } = {}) => {
  if (typeof installments === "function") {
    try {
      const rows = installments(price, gstRate);
      if (Array.isArray(rows) && rows.length === 3) return rows;
    } catch {
      // fall through to the local computation
    }
  }
  return INSTALLMENTS.map((share, index) => {
    const base = Math.round(price * share);
    const gst = Math.round(base * gstRate);
    return { part: index + 1, pct: Math.round(share * 100), base, gst, total: base + gst };
  });
};

const businessWords = (brief = {}) => {
  const text = clean(brief.businessText, 60);
  if (text) return text.toLowerCase();
  const def = businessDef(brief.business);
  return def && def.key !== "other" ? def.title.toLowerCase() : "business";
};

const titleCase = (text) => clean(text, 80).replace(/\b\p{L}/gu, (c) => c.toUpperCase());

/**
 * "Website for Brew Point"; round 6 (R5): "Cafe: Website" when there is no business name (the business
 * type and the service, proposal-title.js), never the client's first message or budget words.
 */
export const buildProposalTitle = ({ brief = {}, serviceTitle = "Project" }) =>
  proposalTitle({
    businessName: clean(brief.businessName, 80) || null,
    businessType: businessTypeOf({ businessText: brief.businessText, business: brief.business }),
    service: serviceTitle,
  });

/**
 * The 2b answers that belong to this project's services: an answer saved for another service (the
 * service changed, e.g. from the ad's service to the one they typed) is left out. Answers saved before
 * answers were tagged (no svc) are kept.
 */
export const currentTopics = (brief = {}) => {
  const services = Array.isArray(brief.services) ? brief.services : [];
  return Object.entries(brief.topics || {}).filter(([, entry]) => !entry?.svc || !services.length || services.includes(entry.svc));
};

/** Round 6 (R5): the chosen option's own list in the price row ("What Basic / Recommended includes"); "" when it has none. */
const rowListOf = (row, chosenOption) => {
  const own = rowIncludesOf(row);
  const list = chosenOption === "basic" ? own.basic : chosenOption === "recommended" ? (own.recommended.length ? own.recommended : own.basic) : [];
  return list.join(", ");
};

/**
 * What's included: the chosen option's list, the accepted recommendation, the 2b answers, notes.
 * Round 6 (R5): with `row` (the chosen price-table row; null when it is not known) the option's list is
 * the row's own list only, never the written option texts (they could add parts nobody asked for); the
 * rest is what the client said.
 */
export const includedLines = ({ brief = {}, includes = null, chosenOption = null, options = null, row = undefined }) => {
  const lines = [];
  let chosen = row !== undefined ? rowListOf(row, chosenOption) : chosenOption === "basic" ? includes?.basic : chosenOption === "recommended" ? includes?.recommended : null;
  // "all that + table booking" (Recommended, relative to Basic) → the full list.
  if (row === undefined && chosen && chosenOption === "recommended" && includes?.basic) chosen = String(chosen).replace(/^\s*all that\s*\+\s*/i, `${includes.basic}, `);
  if (chosen) lines.push(clean(chosen, 300));
  if (chosenOption === "smaller" && options?.smaller?.scenario) lines.push(clean(options.smaller.scenario, 200));
  const rec = brief.recommendation;
  if (rec?.accepted && Array.isArray(rec.items) && rec.items.length) lines.push(`Recommended parts: ${rec.items.map((item) => clean(item, 60)).join(", ")}`);
  const recItems = rec?.accepted && Array.isArray(rec.items) ? rec.items.map((item) => clean(item, 60)).join(", ") : null;
  for (const [topic, entry] of currentTopics(brief)) {
    const answer = clean(entry?.a, 200);
    if (answer && answer !== recItems) lines.push(`${topicLabel(topic)}: ${answer}`);
  }
  const chosenStyle = brief.inspiration?.chosen ? brief.inspiration.links?.[brief.inspiration.chosen - 1] : null;
  if (chosenStyle?.url) lines.push(`Style they liked (inspiration only): ${chosenStyle.url}`);
  if (brief.websiteUrl) lines.push(`Current website: ${clean(brief.websiteUrl, 200)}`);
  for (const note of (brief.notes || []).slice(0, 10)) {
    const text = clean(note, 160);
    if (text) lines.push(text);
  }
  return [...new Set(lines)].slice(0, 20);
};

/**
 * input = {
 *   brief, options (pricing.buildOptions result), chosenOption, amount (rupees, before GST),
 *   clientName, includes: { basic, recommended } (responder.describeOptions), installments (pricing.installments, optional),
 *   rounds: change rounds in each phase (the AI PM's setting, change-rounds.js; default 3),
 *   plan: the payment line (options-api planText: Bot Control "proposal.plan"; default the built-in one),
 *   adSpendText: the ad spend line for an ads plan (options.adSpendNote; default the built-in "sales.ad_spend")
 *   row: round 6 (R5): the chosen price-table row (null when unknown): "What's Included" then has its own
 *     list for the chosen option, never the written option texts (includedLines)
 *   paymentPlan: the project's / service's plan ({ parts }) when known: the table's parts, amounts and
 *     "when" come from it; none = the 20 / 40 / 40 parts with the service's default words
 *     (defaultPaymentPlanFor: 40% after phase 2, 40% after phase 3; website: after the design, before going live)
 * }
 */
export const buildProposal = ({
  brief = {},
  options = null,
  chosenOption = null,
  amount = 0,
  clientName = null,
  includes = null,
  installments = null,
  rounds = DEFAULT_ROUNDS,
  plan = null,
  adSpendText = null,
  paymentPlan = null,
  row = undefined,
} = {}) => {
  const services = (brief.services || []).map(serviceDef).filter(Boolean);
  const primary = services[0] || serviceDef("other");
  const serviceTitle = services.length > 1 ? services.map((s) => s.title).join(" + ") : primary.key === "other" && brief.serviceText ? titleCase(brief.serviceText) : primary.title;
  const title = buildProposalTitle({ brief, serviceTitle });
  const gstRate = Number(options?.gstRate) > 0 ? Number(options.gstRate) : GST_RATE;
  const price = Math.round(Number(amount) || 0);
  const gst = Math.round(price * gstRate);
  const unit = chosenOption === "combo" ? "one_time" : options?.unit || "one_time";
  const scenario = chosenOption === "smaller" ? options?.smaller?.scenario : options?.scenario;
  const time = chosenOption === "smaller" ? options?.smaller?.time || options?.time : options?.time;
  const where = clean(brief.city, 60);
  const overview = clean(
    `${scenario || serviceTitle} for ${brief.businessName ? `${clean(brief.businessName, 80)}, a` : "a"} ${businessWords(brief)}${where ? ` in ${where}` : ""}.`,
    400
  );
  const included = includedLines({ brief, includes, chosenOption, options, row }); // round 6 (R5): row
  const ownPlan = paymentPlan && Array.isArray(paymentPlan.parts) ? validatePaymentPlan(paymentPlan).value : null;
  const parts = ownPlan ? planRows(price, ownPlan, gstRate) : installmentRows(price, { gstRate, installments });
  // No plan of its own: the service's default (service-payment-plan.js defaultPaymentPlanFor: website
  // work 20% / after the design / before going live, else 20% / after phase 2 / after phase 3).
  const shownPlan = ownPlan || defaultPaymentPlanFor(primary.key);
  const builtInPlan = paymentPlanLine(shownPlan, "en");
  const planWords = clean(plan, 600) || builtInPlan;
  // The admin's own plan words say when each part is paid: the table then only has the amounts.
  const withWhen = Boolean(ownPlan) || planWords === builtInPlan;
  const whenOf = (index) => sentenceCase(paymentPartLabel(shownPlan.parts[index], { language: "en" })) || "—";
  const adSpend = options?.adSpendNote ? clean(adSpendText, 300) || salesBuiltIn("sales.ad_spend", "en") : null;
  const changeRounds = Number.isInteger(Number(rounds)) && Number(rounds) >= 0 ? Number(rounds) : DEFAULT_ROUNDS; // 0 = no limit
  const combo = chosenOption === "combo" && Array.isArray(options?.parts) ? options.parts : null;

  const markdown = [
    `# ${title}`,
    "",
    clientName ? `**Client Name:** ${clean(clientName, 120)}` : null,
    brief.businessName ? `**Business Name:** ${clean(brief.businessName, 120)}` : null,
    `**Service Type:** ${serviceTitle}`,
    where ? `**City:** ${where}` : null,
    "",
    "## Project Overview",
    overview,
    "",
    "## What's Included",
    ...(included.length ? included.map((line) => `- ${line}`) : ["- As discussed on WhatsApp"]),
    "",
    "## Price",
    ...(combo
      ? [...combo.map((part) => `- ${serviceDef(part.service)?.title || part.service}: ${priceWithUnit(part.price, part.unit)} (${clean(part.scenario, 120)})`), `- Total: ${rupees(price)}`]
      : [`${priceWithUnit(price, unit)} (${chosenOption === "recommended" ? "Recommended" : chosenOption === "basic" ? "Basic" : "Chosen"} option)`]),
    `Plus 18% GST (${rupees(gst)}), so ${rupees(price + gst)} in total.`,
    ...(adSpend ? [adSpend] : []),
    "",
    `## Payment in ${parts.length} Parts`,
    planWords,
    "",
    ...(withWhen
      ? [
          "| Part | When | Amount | GST | Total |",
          "| --- | --- | --- | --- | --- |",
          ...parts.map((row, index) => `| ${row.part} (${row.pct}%) | ${whenOf(index)} | ${rupees(row.base)} | ${rupees(row.gst)} | ${rupees(row.total)} |`),
        ]
      : ["| Part | Amount | GST | Total |", "| --- | --- | --- | --- |", ...parts.map((row) => `| ${row.part} (${row.pct}%) | ${rupees(row.base)} | ${rupees(row.gst)} | ${rupees(row.total)} |`)]),
    "",
    getAnswer("refund_48h", "en"),
    "",
    "## How We Work",
    `- ${getAnswer("change_rounds_free", "en", { rounds: String(changeRounds) })}`,
    `- ${getAnswer("pm_updates", "en")}`,
    "",
    "## Usual Time",
    clean(time, 80) || "To be confirmed by your expert",
  ]
    .filter((line) => line !== null)
    .join("\n");

  const draft = {
    title,
    description: overview,
    serviceKey: primary.platformKey || undefined,
    // Project.serviceType: the platform's own service name(s), never the sales title (see constants
    // platformName). "Website" next to serviceKey website_uiux made the matcher find no experts.
    serviceName: [...new Set(services.map((s) => s.platformName).filter(Boolean))].join(", ") || serviceTitle,
    budget: price || undefined,
    timeline: clean(time, 60) || undefined,
    // Round 5 (P4): the price row's time of the option sold, kept with the proposal (projects/sold-time.js);
    // the AI project manager fits the plan to it. Two services in one proposal keep only their timeline.
    soldTime: (chosenOption === "combo" ? null : soldTimeFromRow(chosenOption === "smaller" && options?.smaller?.time ? options.smaller : options)) || undefined,
    businessName: clean(brief.businessName, 120) || undefined,
    features: included.slice(0, 20),
  };
  return { title, markdown, draft };
};
