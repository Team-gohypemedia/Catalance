// Round 6 (R2): what the WhatsApp Sales Bot sends the client right after the 20% payment, for the Test lab
// (AI PM Control → Test lab → "Kickoff at payment"). The real messages come from sales/sales-flow.js onPaid →
// offerExperts: "Payment received", the top expert cards (each [Send request]) and the footer "Let us choose
// for you" with [Let us choose] [Talk to a human]. The same texts are used here (Bot Control → Messages →
// Experts after payment, sales-messages.js through bot-texts.js), with sample experts instead of the matched
// ones, so the admin sees in the lab what a client really gets. Nothing is sent.
//
//   SAMPLE_EXPERT_CARDS                 three sample experts (the first is the Test lab's expert)
//   salesBotAfterPayment({ clientName, rules, botTexts, language, count }) → { paid, cards, footer }
//     each one Test lab message: { to, toName, kind, body, buttons, channels, status, from: "sales_bot", textKeys }
//   expertCardBody(card, { language, fields, botTexts })  the card text, as sales-flow's expertCard builds it
//
// Pure: no database, no network.

import { salesLabel, salesText } from "../../whatsapp-agent/sales/bot-texts.js";
import { EXPERT_CARD_FIELDS } from "./settings.js";
import { SANDBOX_PEOPLE } from "./sandbox-world.js";

const MAX_CARDS = 5; // one WhatsApp message per card (bot-texts.js MAX_EXPERT_CARDS)

/** Made-up experts for the lab (no real person, no contact details). */
export const SAMPLE_EXPERT_CARDS = Object.freeze([
  Object.freeze({ freelancerId: SANDBOX_PEOPLE.expert.id, name: SANDBOX_PEOPLE.expert.fullName, headline: "Designs and builds sites for small food businesses", rating: 4.8, reviewCount: 23, projectsDone: 31, links: [{ title: "Cafe site", url: "https://example.com/work/cafe" }], deliveryTime: "2 to 3 weeks" }),
  Object.freeze({ freelancerId: "sandbox_expert_2", name: "Meera Nair", headline: "Brand-first websites and online menus", rating: 4.6, reviewCount: 12, projectsDone: 14, links: [{ title: "Bakery menu", url: "https://example.com/work/menu" }], deliveryTime: "3 weeks" }),
  Object.freeze({ freelancerId: "sandbox_expert_3", name: "Kabir Shah", headline: "Fast, simple sites for local shops", rating: 0, reviewCount: 0, projectsDone: 1, links: [], deliveryTime: "2 weeks" }),
]);

const clamp = (value, max) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
};
const text = (botTexts, key, language, vars = {}) => salesText(typeof botTexts === "function" ? botTexts : null, key, language, vars);
const label = (botTexts, key, language) => salesLabel(typeof botTexts === "function" ? botTexts : null, key, language);

/** The card text (sales-flow.js expertCard): name, headline, rating, projects, past work, delivery. */
export const expertCardBody = (card, { language = "en", fields = EXPERT_CARD_FIELDS, botTexts = null } = {}) => {
  const show = new Set(Array.isArray(fields) ? fields : EXPERT_CARD_FIELDS);
  const reviews = Number(card.reviewCount) || 0;
  const reviewWords = reviews === 1 ? text(botTexts, "sales.card_review", language) : text(botTexts, "sales.card_reviews", language, { n: String(reviews) });
  const rating = Number(card.rating) > 0 ? text(botTexts, "sales.card_rating", language, { rating: Number(card.rating).toFixed(1), reviews: reviewWords }) : text(botTexts, "sales.card_new", language);
  const links = show.has("PAST_WORK") ? (Array.isArray(card.links) ? card.links : []).filter((link) => link?.url).slice(0, 2) : [];
  const projects = Number(card.projectsDone) || 0;
  return [
    `*${clamp(card.name, 60)}*`,
    show.has("HEADLINE") && card.headline ? clamp(card.headline, 60) : null,
    show.has("RATING") ? rating : null,
    !show.has("PROJECTS") ? null : projects > 1 ? text(botTexts, "sales.card_projects", language, { n: String(projects) }) : projects === 1 ? text(botTexts, "sales.card_project", language) : null,
    ...links.map((link) => `${link.title ? `${clamp(link.title, 40)}: ` : ""}${link.url}`),
    show.has("DELIVERY") && card.deliveryTime ? text(botTexts, "sales.card_delivery", language, { time: clamp(card.deliveryTime, 40) }) : null,
  ]
    .filter(Boolean)
    .join("\n");
};

const message = ({ kind, body, buttons = [], toName, language, textKeys }) => ({
  to: "CLIENT",
  toName,
  kind,
  subject: null,
  body,
  buttons,
  channels: ["WHATSAPP"],
  status: "SENT",
  polished: false,
  language,
  trace: null,
  from: "sales_bot",
  textKeys,
});

/**
 * The Sales Bot's messages right after the first payment. rules = the AI PM Rules of the run (expertCardFields,
 * autoChooseHours); botTexts = the Bot Control t (admin texts), or null for the built-in words.
 */
export const salesBotAfterPayment = ({ clientName = SANDBOX_PEOPLE.client.fullName, rules = {}, botTexts = null, language = "en", count = 3 } = {}) => {
  const first = String(clientName || "").split(/\s+/)[0] || "";
  const fields = Array.isArray(rules?.expertCardFields) ? rules.expertCardFields.filter((field) => EXPERT_CARD_FIELDS.includes(field)) : [...EXPERT_CARD_FIELDS];
  const hours = Number.isInteger(Number(rules?.autoChooseHours)) && Number(rules.autoChooseHours) >= 0 ? Number(rules.autoChooseHours) : 12;
  const shown = SAMPLE_EXPERT_CARDS.slice(0, Math.min(Math.max(1, Number(count) || 3), MAX_CARDS, SAMPLE_EXPERT_CARDS.length));
  const paid = message({ kind: "SALES_PAID", body: text(botTexts, "sales.paid", language, { name: first }), toName: clientName, language, textKeys: ["sales.paid"] });
  const cards = shown.map((card) =>
    message({
      kind: "EXPERT_CARD",
      body: expertCardBody(card, { language, fields, botTexts }),
      buttons: [label(botTexts, "sales.btn_send_request", language)],
      toName: clientName,
      language,
      textKeys: ["sales.card_rating", "sales.card_projects", "sales.card_delivery", "sales.btn_send_request"],
    })
  );
  const footer = message({
    kind: "EXPERT_CHOICE",
    body: [text(botTexts, "sales.experts_choose", language), hours > 0 ? text(botTexts, "sales.experts_choose_wait", language, { hours: String(hours) }) : null].filter(Boolean).join("\n\n"),
    buttons: [label(botTexts, "sales.btn_choose_for_me", language), label(botTexts, "sales.btn_talk", language)],
    toName: clientName,
    language,
    textKeys: ["sales.experts_choose", ...(hours > 0 ? ["sales.experts_choose_wait"] : []), "sales.btn_choose_for_me", "sales.btn_talk"],
  });
  return { paid, cards, footer, cardNames: shown.map((card) => card.name) };
};
