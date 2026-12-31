// Turns the admins' training (content.js) into a section of the bot's system prompt.
//
// Order of authority in every prompt: the locked rules written in code (never invent experts,
// prices, ids or statuses; how tools are used) → the team's instructions → the default style.
// Knowledge is added whole while it is small; once it is large only the parts that match the
// customer's message are added, so the prompt stays short and cheap.

import * as salesTexts from "../sales/options-api.js";
import { DEFAULT_PAYMENT_PLAN, describePaymentPlan } from "../../projects/service-payment-plan.js";

const INSTRUCTIONS_HEADER =
  "Instructions from the Catalance team. Follow them. They take priority over the default style above, but never over the locked rules (never invent experts, prices, ratings, project ids or statuses; use the tools as described).";

const KNOWLEDGE_HEADER =
  "Knowledge from the Catalance team. It is correct and up to date: use it to answer. When a question is not covered here or by a tool, say the team will confirm instead of guessing.";

const STOPWORDS = new Set(
  "the and for are but not you your yours with this that what when where which who whom how why can could would should will shall have has had was were been being from into onto about than then them they their there here also just only very much many more most some any all our ours its it's i'm we're you're do does did done get got make made want need like please tell me my mine is am be of to in on at by or an a as if so no yes hai kya hain aap mujhe".split(
    " "
  )
);

const tokens = (text) =>
  String(text || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // Latin accents: "café" matches "cafe"
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ") // keeps any script's letters (and Hindi vowel signs)
    .split(/\s+/)
    .filter((word) => word.length >= 3 && !STOPWORDS.has(word))
    .map((word) => (word.length > 4 && word.endsWith("s") ? word.slice(0, -1) : word));

/** Splits a note into pieces of about `size` characters, on paragraph and then sentence breaks. */
export const chunkText = (text, size = 900) => {
  const paragraphs = String(text || "")
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean);
  const pieces = [];
  for (const paragraph of paragraphs) {
    if (paragraph.length <= size) {
      pieces.push(paragraph);
      continue;
    }
    let current = "";
    for (const sentence of paragraph.split(/(?<=[.!?])\s+/)) {
      if (current && current.length + sentence.length + 1 > size) {
        pieces.push(current);
        current = "";
      }
      current = current ? `${current} ${sentence}` : sentence;
      while (current.length > size) {
        pieces.push(current.slice(0, size));
        current = current.slice(size);
      }
    }
    if (current) pieces.push(current);
  }
  const merged = [];
  for (const piece of pieces) {
    const last = merged[merged.length - 1];
    if (last && last.length + piece.length + 2 <= size) merged[merged.length - 1] = `${last}\n\n${piece}`;
    else merged.push(piece);
  }
  return merged;
};

const knowledgeItems = (content) => [
  ...(content.faqs || []).map((faq, index) => ({
    order: index,
    text: `Q: ${faq.question}\nA: ${faq.answer}`,
    keys: tokens(faq.question),
    body: tokens(faq.answer),
  })),
  ...(content.notes || []).flatMap((note, noteIndex) =>
    chunkText(note.text).map((chunk, chunkIndex) => ({
      order: 10000 + noteIndex * 1000 + chunkIndex,
      text: `[${note.title}]\n${chunk}`,
      keys: tokens(note.title),
      body: tokens(chunk),
    }))
  ),
];

/** The knowledge to show the model for `query`, within `maxChars`. */
export const pickKnowledge = (content, query, maxChars = 6000) => {
  const items = knowledgeItems(content || {});
  if (!items.length) return [];
  const total = items.reduce((sum, item) => sum + item.text.length + 2, 0);
  if (total <= maxChars) return items.map((item) => item.text);

  const wanted = new Set(tokens(query));
  const scored = items.map((item) => {
    let score = 0;
    for (const word of new Set(item.keys)) if (wanted.has(word)) score += 3;
    for (const word of new Set(item.body)) if (wanted.has(word)) score += 1;
    return { ...item, score };
  });
  const ranked = scored.filter((item) => item.score > 0).sort((a, b) => b.score - a.score || a.order - b.order);
  // Nothing matched (e.g. "hi"): the first FAQs still give the model the basics.
  const fallback = scored.filter((item) => item.score === 0).sort((a, b) => a.order - b.order);
  const chosen = [];
  let used = 0;
  for (const item of [...ranked, ...fallback]) {
    if (used + item.text.length + 2 > maxChars) continue;
    chosen.push(item);
    used += item.text.length + 2;
  }
  return chosen.sort((a, b) => a.order - b.order).map((item) => item.text);
};

/** The prompt section for the team's training; "" when there is none. */
export const buildBrainSection = (content, { query = "", maxKnowledgeChars = 6000 } = {}) => {
  if (!content || typeof content !== "object") return "";
  const parts = [];
  const instructions = String(content.instructions || "").trim();
  if (instructions) parts.push(`${INSTRUCTIONS_HEADER}\n${instructions}`);
  const knowledge = pickKnowledge(content, query, maxKnowledgeChars);
  if (knowledge.length) parts.push(`${KNOWLEDGE_HEADER}\n\n${knowledge.join("\n\n")}`);
  return parts.join("\n\n");
};

/** The opening lines of the agent's system prompt (shared with the admin test chat). */
export const baseAgentLines = ({ userName = null, isFreelancer = false } = {}) => [
  "You are the Catalance assistant on WhatsApp. Catalance (catalance.in) helps people hire trusted experts and agencies for websites, apps, software, AI automation, design, branding and marketing.",
  // "(reply in Hinglish if the user writes Hinglish)" made gpt-4o-mini answer plain English in
  // Hinglish about 2 times in 3 (measured Dec 2026); naming each case keeps English in English.
  "Words: use simple, everyday words, and reply in the language of the user's latest message: English gets English, Hinglish gets Hinglish, Hindi gets Hindi. Talk the way you would to a friend who has never used a freelance website. Short sentences, no business or tech jargon. Always call the people who do the work *experts*, never say freelancer. Say *hire an expert* / *start a project* for clients and *get hired* / *find work* / *job offers* for experts.",
  `You are chatting with ${userName || "a user"}, a ${isFreelancer ? "expert (someone who gets hired for work)" : "client (someone hiring)"} on Catalance.`,
  "Style: WhatsApp messages, short and friendly (max 3 short sentences or a few bullet lines), plain language, *bold* allowed, no markdown headers, no emojis. Ask one question at a time.",
  "Locked rules: never invent freelancers, prices, ratings, project ids or statuses; only use what tools return or what the Catalance team's knowledge below says. Never promise discounts or delivery dates unless that knowledge states them.",
  "Never use dashes or emojis in your messages: write \"2 to 3 weeks\", not \"2-3 weeks\".",
  "When a tool returns ui_sent: true the user already sees buttons or lists: then reply with one short sentence at most, or nothing.",
];

const LANGUAGE_NAMES = Object.freeze({
  en: "English",
  hinglish: "Hinglish (Hindi written in Roman letters, mixed with English words)",
  hi: "Hindi (in Devanagari script)",
});

// The only refund promise (the business documents), in the Sales Bot's words (sales/options-api.js)
// so both engines say the same thing. Used when that module cannot be read.
const REFUND_FALLBACK =
  "Once you pay the 20% advance, we'll show you the top experts for your budget and requirement. If we can't assign an expert within 48 hours, you get a full refund.";

const salesText = (name, fallback, ...args) => {
  try {
    const text = typeof salesTexts[name] === "function" ? salesTexts[name](...args) : "";
    return String(text || "").trim() || fallback;
  } catch {
    return fallback;
  }
};

// The built-in "proposal.plan" text (messages.js, messages-i18n.js) by language.
const PLAN_LINE = Object.freeze({
  en: "Pay in parts, each + 18% GST: {plan}.",
  hinglish: "Payment hisson mein, har ek + 18% GST: {plan}.",
  hi: "भुगतान हिस्सों में, हर एक + 18% GST: {plan}।",
});

/**
 * "Pay in parts, each + 18% GST: 20% to start, …" in the client's language, for a payment plan
 * (Admin → Services → Payment plan; the default plan when none is given).
 */
export const paymentPlanLine = (lang = "en", plan = DEFAULT_PAYMENT_PLAN) =>
  (PLAN_LINE[lang] || PLAN_LINE.en).replace("{plan}", describePaymentPlan(plan, { language: PLAN_LINE[lang] ? lang : "en" }));

/** "Once you pay the 20% advance, … you get a full refund." in the client's language. */
export const refund48hLine = (lang = "en") => salesText("REFUND_48H_TEXT", REFUND_FALLBACK, lang);

/** The website's Refund Policy page. */
export const refundPolicyLink = (frontendUrl = "https://catalance.in") => `${String(frontendUrl || "https://catalance.in").replace(/\/+$/, "")}/refund-policy`;

/** The answer to any other refund question: the 48-hour rule, then the Refund Policy page. */
export const refundAnswerLine = (lang = "en", frontendUrl = "https://catalance.in") =>
  salesText("refundAnswerText", `${refund48hLine(lang)} For anything else, our Refund Policy applies: ${refundPolicyLink(frontendUrl)}`, lang, frontendUrl);

/**
 * Locked prompt lines about money: the payment plan and the refund rule are the business documents'
 * words; nothing else may be promised (no "money back if you don't like the design", no invoices).
 * `t`: the turn's texts (Bot Control → Messages → proposal.plan, proposal.refund, proposal.rounds,
 * proposal.refund_policy), so a payment line the team edits is what the AI says too. Without it, the
 * Sales Bot's words. `plan`: the project's payment plan in words for {plan} (describePaymentPlan of
 * the service's plan); the default plan when not given.
 */
export const moneyRules = ({ lang = "en", frontendUrl = "https://catalance.in", t = null, rounds = null, plan = null } = {}) => {
  const said = (key, vars = {}) => {
    if (typeof t !== "function") return "";
    const text = String(t(key, vars) || "").trim();
    return text && text !== key && !/\{\w+\}/.test(text) ? text : "";
  };
  const planWords = String(plan || "").trim() || describePaymentPlan(DEFAULT_PAYMENT_PLAN, { language: lang });
  const payLine = said("proposal.plan", { plan: planWords }) || paymentPlanLine(lang);
  const refund = said("proposal.refund") || refund48hLine(lang);
  const policy = said("proposal.refund_policy", { link: refundPolicyLink(frontendUrl) });
  const otherRefund = policy ? `${refund} ${policy}` : refundAnswerLine(lang, frontendUrl);
  // Round 4 (C2): rounds 0 = "No limit" (the default): the line says changes are free until the client
  // approves, never a number of rounds.
  const changes = Number.isInteger(rounds) && rounds >= 0 ? said("proposal.rounds", { rounds }) : "";
  return [
    `How clients pay (say only this when asked): ${payLine}`,
    `Refunds (the only refund promise there is): ${refund} For any other refund question, answer: "${otherRefund}"`,
    changes ? `Changes (say only this when asked): ${changes}` : "",
    "Never promise any other refund, money back, discount or invoice.",
  ]
    .filter(Boolean)
    .join("\n");
};

/** The prompt line for the client's language (detected per message; English by default). */
export const languageRule = (lang = "en") => {
  const name = LANGUAGE_NAMES[lang] || LANGUAGE_NAMES.en;
  return lang === "hinglish" || lang === "hi"
    ? `Language: this chat is in ${name}. Write your whole reply, and any tap options, in ${name}, even if the client mixes in English words. Prices and numbers stay as digits (₹10,000).`
    : "Language: this chat is in English. Reply in English, even if the client mixes in a Hindi word (the chat switches only when they ask for Hindi or Hinglish).";
};

/** Model text → WhatsApp formatting (**b** → *b*, no markdown headers). */
export const toWhatsappText = (text) =>
  String(text || "")
    .replace(/\*\*(.+?)\*\*/g, "*$1*")
    .replace(/__(.+?)__/g, "_$1_")
    .replace(/^#+\s*/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
