// Fast template proposal for the WhatsApp sales flow (Part F). No AI writer: the proposal is built
// in milliseconds from the lead's brief and the option they picked, so step 5 answers at once.
//
// buildProposal(input) → { title, markdown, draft }
//   draft is what platform.createProjectFromDraft expects (title, description, serviceKey, ...).
// Prices only come from the options built from the admin price table (plus GST / 20-40-40 parts).
// The payment plan, change rounds and 48 h refund lines are the same words the bot says (answers.js).

import { ALL_SERVICES, BUSINESSES, GST_RATE, INSTALLMENTS } from "./constants.js";
import { getAnswer } from "./answers.js";

const DEFAULT_ROUNDS = 3;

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

/** "Brew Point – Website", or "Cafe – Website" when there is no business name. */
export const buildProposalTitle = ({ brief = {}, serviceTitle = "Project" }) => {
  const name = clean(brief.businessName, 80) || titleCase(brief.businessText) || null;
  return clean(name ? `${name} – ${serviceTitle}` : `${serviceTitle} for your ${businessWords(brief)}`, 120);
};

/**
 * The 2b answers that belong to this project's services: an answer saved for another service (the
 * service changed, e.g. from the ad's service to the one they typed) is left out. Answers saved before
 * answers were tagged (no svc) are kept.
 */
export const currentTopics = (brief = {}) => {
  const services = Array.isArray(brief.services) ? brief.services : [];
  return Object.entries(brief.topics || {}).filter(([, entry]) => !entry?.svc || !services.length || services.includes(entry.svc));
};

/** What's included: the chosen option's list, the accepted recommendation, the 2b answers, notes. */
export const includedLines = ({ brief = {}, includes = null, chosenOption = null, options = null }) => {
  const lines = [];
  let chosen = chosenOption === "basic" ? includes?.basic : chosenOption === "recommended" ? includes?.recommended : null;
  // "all that + table booking" (Recommended, relative to Basic) → the full list.
  if (chosen && chosenOption === "recommended" && includes?.basic) chosen = String(chosen).replace(/^\s*all that\s*\+\s*/i, `${includes.basic}, `);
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
 *   rounds: change rounds in each phase (the AI PM's setting, change-rounds.js; default 3)
 * }
 */
export const buildProposal = ({ brief = {}, options = null, chosenOption = null, amount = 0, clientName = null, includes = null, installments = null, rounds = DEFAULT_ROUNDS } = {}) => {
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
  const included = includedLines({ brief, includes, chosenOption, options });
  const parts = installmentRows(price, { gstRate, installments });
  // Every service runs in 4 phases: project-payment-plan.js V1 (20% / 40% after phase 2 / 40% after phase 4).
  const partWhen = ["To start", "When you approve phase 2 (the first half of the work)", "When phase 4 is done and everything is handed over"];
  const changeRounds = Number.isInteger(Number(rounds)) && Number(rounds) > 0 ? Number(rounds) : DEFAULT_ROUNDS;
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
    "",
    "## Payment in 3 Parts",
    getAnswer("payment_plan", "en"),
    "",
    "| Part | When | Amount | GST | Total |",
    "| --- | --- | --- | --- | --- |",
    ...parts.map((row, index) => `| ${row.part} (${row.pct}%) | ${partWhen[index]} | ${rupees(row.base)} | ${rupees(row.gst)} | ${rupees(row.total)} |`),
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
    businessName: clean(brief.businessName, 120) || undefined,
    features: included.slice(0, 20),
  };
  return { title, markdown, draft };
};
