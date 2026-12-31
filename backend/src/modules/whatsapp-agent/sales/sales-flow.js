// WhatsApp sales flow (Part F): the spec's conversation for leads (SPEC.txt pages 1–5 and 13).
//
//   hello → business → 2–5 AI questions (planner) → inspiration → 2 priced options → (name) →
//   summary + proposal (DRAFT project) + 20% pay link → paid → experts → requests → accepted.
//
// Everything is injected (createSalesFlow(deps)) so the flow runs on fakes in tests. Parts B–E are
// optional at run time: a missing part degrades gracefully (no inspiration, no pay link, ...);
// sales/index.js only builds the flow when the core parts loaded. Buttons never call the LLM; typed
// text goes through B's understand() first, so "any time" questions (price, discount, later,
// human, ...) are answered before the step goes on.
//
// The lead lives in the lead store (WhatsAppLead); the agent's session only keeps a short chat
// history (session.state.salesHistory) and the magic-link ids.

import { buildButtons, buildCtaUrl, buildList, buildText, clamp, describeMessage } from "../whatsapp-payloads.js";
import { buildMagicLinkUrl, signMagicLinkToken } from "../magic-link.js";
import {
  BTN,
  BUSINESSES,
  BUSINESS_KEYS,
  DEFAULT_PRICE_ROWS,
  DEFAULT_TALK_TO_EXPERT_NUMBER,
  EXPERT_SIGNUP_PATH,
  FORBIDDEN_TOPICS,
  GST_RATE,
  HIGH_VALUE_THRESHOLD,
  MAX_QUESTIONS,
  MIN_QUESTIONS,
  NO_INSPIRATION_SERVICES,
  SERVICES,
  SERVICE_KEYS,
  SERVICE_PAGE_SIZE,
  STAGES,
  STAGE_ORDER,
  buttonId,
  parseSalesButtonId,
  proposalPagePath,
} from "./constants.js";
import { buildProposal, currentTopics, installmentRows, planRows, serviceDef } from "./proposal-doc.js";
import { PAYMENT_PLAN_TEXT, REFUND_POLICY_PATH, advanceFor, planText } from "./options-api.js";
import { pickedTemplate } from "./wa-templates.js";
import { PLAN_LANGUAGES as PLAN_LANGS, describePaymentPlan } from "../../projects/service-payment-plan.js";
import { adSpendNoteOf } from "./plan-includes.js";
import { localTimeline } from "../summary.js"; // round 6 (R4): the row's time in the chat's language
import { adminTemplate, currentBotTexts, inBotTextsScope, isSalesKey, salesLabel, salesText, withBotTextsScope } from "./bot-texts.js";
import { DEFAULT_CHANGE_ROUNDS, liveChangeRounds } from "../change-rounds.js";
// round 5 (P3): AI PM Control → Rules → Starting a project (what a card shows, when the AI chooses).
import { EXPERT_CARD_FIELDS, resolveAiPmSettings } from "../../ai-pm/brain/settings.js";

const HOUR = 3600000;
const DAY = 24 * HOUR;
const IST_OFFSET = 5.5 * HOUR;
const SESSION_WINDOW_MS = DAY - 10 * 60 * 1000; // Meta's 24 h customer-service window, with a margin
const MEDIA_PLACEHOLDER_RE = /^\[(image|interactive reply|[a-z_]+ message)\]$/i;
const LANGS = new Set(["en", "hi", "hinglish"]);
const PRE_PROPOSAL = new Set([STAGES.HELLO, STAGES.BUSINESS, STAGES.UNDERSTAND, STAGES.INSPIRATION, STAGES.OPTIONS, STAGES.NAME]);
const KNOWN_INTENTS = new Set([
  "answer", "price", "discount", "later", "think", "busy", "stop", "not_interested", "talk_to_human",
  "about", "trust", "side_question", "greeting", "menu", "freelancer", "proposal_link", "partner", "unclear",
]);
const PAID_STATUSES = new Set(["PAID", "APPLIED", "REFUND_PENDING", "REFUNDED"]);
const RETRYABLE_STATUSES = new Set(["FAILED", "EXPIRED", "CANCELLED"]);
// A paid project keeps the lead: "New project" is not offered there (the agent's own flow starts one).
const LATE_STAGES = new Set([STAGES.PAID, STAGES.EXPERTS, STAGES.SENT, STAGES.ACCEPTED]);
// brief.origin of a lead whose questions and plan came from the admin-trainable "Bot Control" flow
// (agent.js): this flow only does the money parts for it (pay link, receipt, experts, refunds).
export const BOT_CONTROL_ORIGIN = "bot_control";
const PAY_READY_PROJECT_STATUSES = new Set(["DRAFT", "OPEN"]);
// Pay link errors that a second try may fix (a timeout, Razorpay being down); the others need the team.
const RETRYABLE_LINK_ERRORS = new Set(["TIMEOUT", "RAZORPAY_ERROR", "ERROR"]);
export const STEP_TIMEOUT_MS = 45000; // saving the proposal / creating the pay link: never longer
const HANDOFF_TIMEOUT_MS = 15000;
const HISTORY_KEEP = 20; // chat lines kept in the session (the hand-off alert sends the last 15)
const HANDOFF_CHAT = 15;
const DEFAULT_EXPERT_CARDS = 3; // Bot Control Settings → Experts → max shown (getBotSettings), at most 5
const MAX_CHOSEN_REQUESTS = 5; // round 5 (P3): "Let us choose" / the AI's own choice: at most the website's 5 open invites

/** Rejects with code TIMEOUT after `ms`, so a hung call never holds the phone's queue. */
export const withDeadline = (work, ms, label = "step") =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const error = new Error(`${label} took longer than ${ms} ms`);
      error.code = "TIMEOUT";
      reject(error);
    }, Math.max(1, Number(ms) || STEP_TIMEOUT_MS));
    timer.unref?.();
    Promise.resolve()
      .then(typeof work === "function" ? work : () => work)
      .then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error) => {
          clearTimeout(timer);
          reject(error);
        }
      );
  });

// Proposal saves still running after a timeout, per lead store (the flow is built again for every
// message): a Try again reuses the one that finished late instead of making a second project.
const PROPOSAL_JOBS = new WeakMap();
const proposalJobsFor = (store) => {
  if (!PROPOSAL_JOBS.has(store)) PROPOSAL_JOBS.set(store, new Map());
  return PROPOSAL_JOBS.get(store);
};

export const isActiveLeadStage = (stage) => Boolean(stage) && stage !== STAGES.HIRED && stage !== STAGES.STOPPED;
const stageIndex = (stage) => Math.max(0, STAGE_ORDER.indexOf(stage));

/** Website path of a project: the proposal page before a hire, the project page after. */
export const projectPagePathFor = (project, projectId) => {
  const status = String(project?.status || "DRAFT").toUpperCase();
  return ["DRAFT", "OPEN"].includes(status) ? proposalPagePath(projectId) : `/client/project/${encodeURIComponent(projectId)}`;
};

// ------------------------------------------------------------------ fallback texts
// Used only when answers.js (Part B) has no text for a key. English, word for word from the spec
// where the spec gives the words.
export const FALLBACK_TEXT = Object.freeze({
  hello: "Hi! I'm from Catalance. How can I help you today?",
  hello_service: "Hi! Looking for help with {service}? What's your business?",
  welcome_back: "Welcome back! Shall we continue with your {service}?",
  business_q: "Great! What's your business?",
  business_other_q: "What kind of business is it? Just type it in a few words.",
  inspiration_intro: "Based on what you need, here's some inspiration for your {business}:",
  style_q: "Which style do you like?",
  seo_link_q: "Please share your website link, so I can suggest the best option.",
  budget_reco: "For what you need, I'd recommend a budget of about {low} to {high}.",
  options: "2 options for {name}: Basic {basic} ({basicIncludes}) or Recommended {recommended} ({recommendedIncludes}). Plus GST. Ready in about {time}.",
  options_monthly: "2 options for {name}: Basic {basic} a month ({basicIncludes}) or Recommended {recommended} a month ({recommendedIncludes}). Plus GST. {time}.",
  options_combo: "We can do all of it together. One plan with a price for each part:\n{lines}\nTotal: {total} + GST.",
  budget_too_low: "For {amount}, the best fit is {scope} at {price}. It keeps the must haves and drops the extras.",
  price_range: "{services} start at {low} and go up to {high}, depending on features and requirements.",
  price_from: "{services} start at {low}.",
  name_q: "Whose name should the proposal be in?",
  proposal:
    "Your proposal is ready: {total} + GST in total. {plan} Once you pay the 20% advance, we'll show you the top experts for your budget and requirement. If we can't assign an expert within 48 hours, you get a full refund.",
  pay_button: "Start for {amount}",
  paid: "Payment received, thank you {name}! Now choose the experts you'd like to send your project to.",
  invoice_note: "Your payment receipt will come to your email.",
  experts_intro: "Tap Send request on the experts you like, or send it to the top 3.",
  experts_sent: "Sent to {count} experts. You'll hear back here within 24 hours, usually much sooner.",
  still_finding: "Still finding the best fit, I'll update you by tomorrow.",
  pay_failed: "Looks like the payment didn't go through. Want to try again?",
  later: "Sure, message me any time.",
  think: "Sure, take your time. Your plan is saved, just message me whenever you're ready.",
  busy_q: "No problem! When should I remind you?",
  talk_reply: "Sure! Tap below and our team will chat or call you.",
  after_hours: "Our team replies after 9am.",
  talk_prefill: "Hi, my Catalance proposal {id}: {business} {service}, {amount}. I'd like to talk to a person.",
  addon: "Many businesses also add {service} from {price}. Want me to add it?",
  smaller_scope: "Sure, we can keep the must haves and drop the extras. For {amount} you'd get {scope}.",
  fast_delivery: "For good quality a {service} needs about {time}. A simpler version can be faster.",
  continue_q: "Shall we continue with your {service}?",
  freelancer: "Welcome! You can join as an expert here: {link}",
  proposal_link: "Here's your proposal: {link}. You can also download it as a PDF from there. I'm here if you have any questions.",
  partner: "Of course. Here's the proposal link to share with them: {link}. Happy to answer their questions too.",
  voice_note: "I can't listen to voice notes or open files here yet. Please type your message.",
  not_understood: "Sorry, I didn't get that.",
  about: [
    "Catalance is a platform where businesses get their website, app, marketing and design work done by experts, with a project manager who handles everything.",
    "We started it because many small businesses lose money to people and agencies who don't deliver. So everything here is transparent: you see the price up front, pay in 3 parts, and only move ahead when you're happy.",
    "It's safe for both sides: you pay Catalance, not a stranger, and the work moves ahead one approved stage at a time.",
  ],
  "fixed.refund": "If we can't assign an expert within 48 hours of your 20% advance, you get a full refund. For anything else, our Refund Policy applies: {link}",
  "fixed.gst": "Yes, prices are + 18% GST. You get a payment receipt for every payment.",
  "fixed.who": "Catalance is a registered company{office}.",
  "fixed.login": "No signup needed. This WhatsApp number is your Catalance account.",
  "fixed.hours": "Our team is available Mon to Sat, 9am to 9pm.",
  "fixed.no_expert": "If no expert accepts within 48 hours, your 20% is refunded in full.",
  "trust.scam": "Fair question. You pay a registered company, not a stranger, and only 20% to start. If we can't assign an expert within 48 hours, you get a full refund. You get a payment receipt for every payment.",
  "trust.pay_before": "Only 20%, so the expert can start. {plan}",
  "trust.pay_after": "We split it so neither side takes a risk: 20% to start, the rest as you see the work.",
  "trust.cash_emi": "Payments are by UPI, card or net banking. The 3 part payment works like an easy plan, so you never pay a big amount at once.",
  "trust.expert_disappears": "That's exactly why you have a project manager. Making sure the work is delivered on time is their job, not yours.",
  "trust.direct_deal": "All work stays on Catalance so your payment and the work are both protected. You can chat with your expert and project manager any time.",
  "trust.cheaper_elsewhere": "They can be. Here you get an agreed price, a project manager and payment in parts, and if we can't assign an expert within 48 hours you get a full refund, so your money is safe.",
  "trust.cheaper": "Sure, we can keep the must haves and drop the extras. For {amount} you'd get {scope}.",
  "trust.past_work": "Every expert's profile shows their past work and ratings, and you choose who you like.",
  "trust.ownership": "You do. After the final payment, the website, files and logins are handed over to you.",
  "trust.domain_hosting": "They are usually separate. Your proposal shows the exact cost, with no hidden charges.",
  "trust.changes": "Free changes in each phase until you approve it, and 7 days of free bug fixes after launch.",
  "trust.deadline": "Your project manager tracks every date and updates you here on WhatsApp.",
  "trust.fast": "For good quality a {service} needs about {time}. A simpler version can be faster.",
  "trust.privacy": "No. Your proposal and details are private and only seen by the experts you choose.",
  "trust.location": "Catalance is a registered company{office}. Most work is done online, and you can talk to our team any time.",
  "trust.bot": "I'm Catalance's assistant. If you'd like to talk to a person, it's one tap away.",
  "trust.improve_site": "Yes. A redesign usually costs {low} to {high} depending on how much changes. Share the link and I'll suggest the best option.",
  "trust.multi_service": "We can do all of it together. I'll make one plan with a price for each part and the total.",
  "trust.freelancer": "Welcome! You can join as an expert here: {link}.",
  "trust.think": "Sure, take your time. Your plan is saved, just message me whenever you're ready.",
  "trust.experts_before_pay": "You'll see full profiles with ratings and past work right after the 20%, and you choose.",
  "trust.quality": "You approve the work phase by phase, with free changes until you are happy, and you pay the next 40% only after you approve phase 2.",
  "trust.gst": "Yes, prices are + 18% GST. You get a payment receipt for every payment.",
  "trust.call_first": "Sure! Tap below and our team will chat or call you.",
  "trust.why_cheap": "Simple work starts at {low} so small businesses can begin easily. You see the work and approve it before paying more.",
  "trust.no_expert": "That rarely happens, but if no expert accepts within 48 hours, your 20% is refunded in full.",
  "trust.reviews": "Sure, here's what our clients say: {link}. You'll also see each expert's ratings before you choose.",
  "trust.details_pdf": "Here's your proposal: {link}. You can also download it as a PDF from there. I'm here if you have any questions.",
  "trust.busy": "No problem! When should I remind you?",
  "trust.partner": "Of course. Here's the proposal link to share with them: {link}. Happy to answer their questions too.",
});

export const FALLBACK_LABELS = Object.freeze({
  continue: "Continue",
  more_services: "More services",
  talk: "Talk to a human",
  new_project: "New project",
  view_proposal: "View proposal",
  see_experts: "See experts",
  send_request: "Send request",
  send_top3: "Send to top 3",
  view_project: "View project",
  yes_add: "Yes, add these",
  something_else: "Something else",
  yes: "Yes",
  no: "No",
  this_evening: "This evening",
  tomorrow: "Tomorrow",
  no_need: "No need",
  try_again: "Try again",
  basic: "Basic {price}",
  recommended: "Recommended {price}",
  smaller_start: "Smaller start",
  style: "Style {n}",
  menu: "Menu",
  choose_service: "Choose service",
  choose_business: "Choose business",
  hire: "Hire {name}",
  add_it: "Add it",
  no_thanks: "No thanks",
  go_ahead: "Go with {price}",
});

// Short connecting lines of the flow itself (not in the spec's script), in the three languages. Whole
// messages are in sales-messages.js ("sales.<key>", editable in Bot Control); these are only parts of one.
const LOCAL = Object.freeze({
  your_x: { en: "your {x}", hi: "आपके {x}", hinglish: "aapke {x}" },
  choose: { en: "Choose", hi: "चुनिए", hinglish: "Chuniye" },
  when_evening: { en: "this evening", hi: "आज शाम", hinglish: "aaj shaam" },
  when_tomorrow: { en: "tomorrow", hi: "कल", hinglish: "kal" },
  more_features: { en: "{scope}, with more features", hi: "{scope}, ज़्यादा फ़ीचर के साथ", hinglish: "{scope}, zyada features ke saath" },
});

const PLURAL_SERVICE = Object.freeze({
  website: "Websites", store: "Online stores", app: "Apps", seo: "SEO plans", social: "Social media plans",
  ads: "Ads plans", logo: "Logos", fix: "Website fixes", chatbot: "Chatbots", other: "Projects",
});

const fill = (template, vars = {}) =>
  String(template ?? "")
    .replace(/\{(\w+)\}/g, (match, key) => (vars[key] === undefined || vars[key] === null ? "" : String(vars[key])))
    .replace(/[ \t]+([!,.?])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .trim();

const join = (...parts) => parts.filter((part) => typeof part === "string" && part.trim()).join("\n\n");
const digits = (value) => String(value || "").replace(/\D/g, "");
const asTime = (value) => (value ? new Date(value).getTime() || 0 : 0);
// Json? columns can't take a plain null through Prisma: a cleared value is stored as {} and read back as null.
const JSON_FIELDS = ["options", "referral"];
const usableOptions = (options) => (options && typeof options === "object" && Object.keys(options).length ? options : null);
const uniq = (list) => [...new Set(list.filter((item) => item !== null && item !== undefined && item !== ""))];
const words = (text) => String(text || "").replace(/[^\p{L}\p{M}\s.'&-]/gu, " ").replace(/\s+/g, " ").trim();

// ------------------------------------------------------------------ pure helpers (exported for tests)

/** Only the Meta referral fields we keep (Click-to-WhatsApp ads); null when there is nothing. */
export const cleanReferral = (raw) => {
  if (!raw || typeof raw !== "object") return null;
  const keys = ["source_url", "source_id", "source_type", "headline", "body", "ctwa_clid", "media_type", "image_url", "video_url", "thumbnail_url"];
  const out = {};
  for (const key of keys) {
    if (raw[key] !== undefined && raw[key] !== null && String(raw[key]).trim()) out[key] = clamp(String(raw[key]), 500);
  }
  return Object.keys(out).length ? out : null;
};

const REFERRAL_SERVICE_RULES = [
  ["store", /online store|e-?commerce|shopify|woocommerce|sell online|online shop/],
  ["fix", /website fix|fix (your|my) (web)?site|site maintenance|website maintenance/],
  ["chatbot", /chat ?bot|whatsapp bot/],
  ["app", /\bapps?\b|android|\bios\b|iphone/],
  ["seo", /\bseo\b|google ranking|rank on google|top of google/],
  // Ads first: an "Instagram ads" ad is for ads, not page management.
  ["ads", /\bads\b|advertis|meta ads|google ads|performance marketing|paid marketing|boost (your |my )?posts/],
  ["social", /social media|instagram|reels/],
  ["logo", /\blogos?\b|branding|brand kit/],
  ["website", /website|web site|landing page|web design/],
];

/** Which service a Click-to-WhatsApp ad was for (headline, body, url), or null. */
export const serviceFromReferral = (referral) => {
  if (!referral) return null;
  const text = [referral.headline, referral.body, referral.source_url].filter(Boolean).join(" ").toLowerCase();
  if (!text.trim()) return null;
  for (const [key, re] of REFERRAL_SERVICE_RULES) if (re.test(text)) return key;
  return null;
};

const istParts = (ms) => {
  const d = new Date(ms + IST_OFFSET);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), day: d.getUTCDay() };
};
const istTime = (y, mo, d, h) => new Date(Date.UTC(y, mo, d, h, 0) - IST_OFFSET);

/** "This evening" = 7 pm IST (or in an hour if that is close), "Tomorrow" = 10 am IST. */
export const reminderTime = (choice, ms) => {
  const p = istParts(ms);
  if (choice === "evening") {
    const at = istTime(p.y, p.mo, p.d, 19);
    if (at.getTime() - ms >= 30 * 60000) return at;
    if (p.h < 20) return new Date(ms + HOUR);
  }
  return istTime(p.y, p.mo, p.d + 1, 10);
};

const fallbackBusinessHours = (ms) => {
  const p = istParts(ms);
  return p.day >= 1 && p.day <= 6 && p.h >= 9 && p.h < 21;
};

/** Smallest number of days in a price-table time ("5 to 7 days" → 5, "2 to 3 weeks" → 14). */
export const minDaysOf = (time) => {
  const text = String(time || "").toLowerCase();
  if (/same|next day/.test(text)) return 1;
  const number = Number(text.match(/(\d+(?:\.\d+)?)/)?.[1]);
  if (!Number.isFinite(number) || number <= 0) return null;
  if (/month/.test(text)) return Math.round(number * 30);
  if (/week/.test(text)) return Math.round(number * 7);
  if (/day/.test(text)) return Math.round(number);
  return null;
};

const fallbackDetectLanguage = (text, previous = "en") => {
  const value = String(text || "").trim();
  if (/[\u0900-\u097F]/.test(value)) return "hi";
  if (/\b(hai|hain|kya|kaise|kitna|kitne|chahiye|chahie|mujhe|humein|hamein|aap|aapka|nahi|nahin|karna|banana|banwana|bhai|lagega)\b/i.test(value)) return "hinglish";
  if (/[a-z]{3,}/i.test(value) && value.split(/\s+/).length >= 2) return "en";
  return LANGS.has(previous) ? previous : "en";
};

const fallbackLooksLikeRealName = (name) => {
  const value = String(name || "").trim();
  if (!value || value.length > 40 || /[\d@_~*#]/.test(value) || /\p{Extended_Pictographic}/u.test(value)) return false;
  const parts = value.split(/\s+/);
  if (parts.length > 4) return false;
  if (!parts.every((part) => /^\p{Lu}[\p{Ll}\p{M}'.-]*$/u.test(part))) return false;
  return parts.length >= 2 || value.length <= 8;
};

const fallbackExtractUrl = (text) => {
  const match = String(text || "").match(/\b((?:https?:\/\/|www\.)[^\s]+|[a-z0-9-]+\.(?:com|in|co\.in|net|org|shop|store|info|biz)(?:\/[^\s]*)?)/i);
  if (!match) return null;
  const raw = match[1].replace(/[),.]+$/, "");
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
};

const fallbackExtractBudget = (text) => {
  const value = String(text || "").toLowerCase().replace(/,/g, "");
  const match = value.match(/(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*(k|thousand|l|lac|lakh|lakhs)?\b/);
  if (!match) return null;
  const multiplier = /^k|thousand/.test(match[2] || "") ? 1000 : /^l/.test(match[2] || "") ? 100000 : 1;
  const amount = Math.round(Number(match[1]) * multiplier);
  return amount >= 500 ? amount : null;
};

// "website kitne ka banega?" can match a pending option ("Website"): it is still a price question.
const PRICE_ASK_RE = /\b(how much|kitna|kitne|kitni)\b|\b(price|pricing|cost|charges?|rate)\b.*\?\s*$/i;
const NOT_SURE_RE = /^(not sure|no idea|don'?t know|dont know|pata nahi|pata nahin|maloom nahi|nahi pata|koi idea nahi)\b/i;
const NO_RE = /^(no|nope|nah|nahi|nahin|na|don'?t have|dont have|not yet|abhi nahi|koi nahi|none|नहीं)\b/i;
// "I need SEO for my dental clinic" once a plan is priced: a clear request, saying who it is for.
const NEW_REQUEST_RE = /\b(?:i|we)\s+(?:really\s+|now\s+)?(?:need|want|require)\b|\b(?:i'?m|i am|we are|we'?re)\s+looking for\b|^\s*(?:need|want|looking for)\b|\bchahiye\b|\bchahie\b|चाहिए/i;
const FOR_WHOM_RE = /\bfor\s+(?:my|our|a|an|the)\b|\b(?:ke|ki)\s+liye\b|के लिए/i;
const ADDS_RE = /\b(?:also|too|as well|along with|in addition|bhi|saath)\b|भी|साथ/i;
const NEW_REQUEST_STAGES = new Set([STAGES.OPTIONS, STAGES.NAME]); // no project or pay link yet

// Minimal rules used only when understand.js is not available (the runtime normally has it).
const FALLBACK_INTENT_RULES = [
  ["talk_to_human", /\b(talk|speak|chat) (to|with) (a |an )?(person|human|someone|expert|team|agent)\b|\bcall me\b|insaan se baat|expert se baat|^(human|agent)$/i],
  ["freelancer", /\bi('?m| am) (a )?freelancer\b|\bdo you have (any )?work\b/i],
  ["price", /\b(how much|price|cost|charges?|rate|kitna|kitne)\b/i],
  ["discount", /\b(discount|cheaper|less price|kam karo|sasta)\b/i],
  ["stop", /^(stop|unsubscribe)$/i],
  ["later", /^(later|baad mein)$/i],
  ["greeting", /^(hi+|hello+|hey+|namaste|namaskar)[!. ]*$/i],
];
const fallbackIntent = (text) => {
  for (const [intent, re] of FALLBACK_INTENT_RULES) if (re.test(String(text || "").trim())) return intent;
  return "answer";
};

// ------------------------------------------------------------------ the flow
export const createSalesFlow = ({
  leadStore,
  settings = null, // A: settings store ({ get(key) })
  pricing = null, // A: pricing.js module
  answers = null, // B: answers.js module
  language: languageTools = null, // B: language.js module
  validate = null, // B: validate.js module
  understander = null, // B: { understand }
  planner = null, // B: { next }
  checker = null, // B: { checkText, checkMessage, guard }
  responder = null, // B: { answerQuestion, describeOptions }
  inspiration = null, // C: { find, prefetch }
  payments = null, // D: prepayment service
  metaEvents = null, // D: { sendLeadSubmitted }
  experts = null, // E: { top, sendRequests }
  handoff = null, // E: { talkLink, talkToExpert, alertHighValue, alertTeam, isBusinessHours }
  acceptance = null, // E: { hire }
  scheduler = null, // E: { planFollowUp }
  platform = null, // ../platform.js (or a fake)
  sender = null, // { send(to, message), typing?(messageId) } — used out of a turn and for typing
  notifyTemplate = null, // ({ to, userName, title, message, link, overrideTemplateName }) → { delivered }
  frontendUrl = "https://catalance.in",
  jwtSecret = null,
  now = () => Date.now(),
  logger = console,
  stepTimeoutMs = STEP_TIMEOUT_MS, // saving the proposal / creating a pay link
  getAiPmBrain = null, // () → the AI PM's live training (change rounds per phase); none = the default 3
  patchProject = null, // ({ projectId, data: { budget } }) → sets a DRAFT/OPEN unpaid project's budget (startFromProposal)
  getBotTexts = null, // (lang) → Bot Control t(key, vars) for texts outside a turn (bot-texts.js); none = built-in texts
  getBotSettings = null, // () → { expertsMaxShown } (Bot Control Settings → Experts); none = 3 expert cards
  recordFunnelStep = null, // ({ phone, engine, step, service?, data? }) → funnel.js row (never awaited by a reply); none = not recorded
  isTakenOver = null, // (phone) → Promise<boolean> (takeover.js): no message out of turn while the team has the chat
  resolvePaymentPlan = null, // ({ projectId?, salesKey?, serviceName? }) → { parts } | null: the project's / service's plan ({plan})
  // Round 4 (C2, senior's doc: the order after the payment): ({ projectId }) → resolves once the AI PM's
  // intro and document request went out (index.js: the AI PM's start at payment). With it, the payment
  // confirmation goes first, then the AI PM intro, then [See experts]; none = one message as before.
  waitForAiPmIntro = null,
  aiPmIntroWaitMs = 60000,
} = {}) => {
  if (!leadStore) throw new Error("createSalesFlow needs a leadStore");
  const proposalJobs = proposalJobsFor(leadStore);
  const siteUrl = String(frontendUrl || "https://catalance.in").replace(/\/+$/, "");
  const absolute = (path) => (/^https?:\/\//i.test(path) ? path : `${siteUrl}${String(path).startsWith("/") ? "" : "/"}${path}`);

  // ---------------------------------------------------------------- settings
  const getSetting = async (key, fallback) => {
    try {
      const value = await settings?.get?.(key);
      return value && typeof value === "object" ? { ...fallback, ...value } : fallback;
    } catch (error) {
      logger.warn?.(`[WhatsApp Sales] settings ${key} unavailable:`, error?.message || error);
      return fallback;
    }
  };
  const priceTable = () => getSetting("price_table", { gstRate: GST_RATE, rows: DEFAULT_PRICE_ROWS });
  const flowSettings = () => getSetting("flow", { marketplacePublic: false, minQuestions: MIN_QUESTIONS, maxQuestions: MAX_QUESTIONS, aiJudge: true });
  const talkSettings = () => getSetting("talk_to_expert", { number: DEFAULT_TALK_TO_EXPERT_NUMBER, highValueThreshold: HIGH_VALUE_THRESHOLD });
  /** Change rounds in each phase: the AI PM's "Change rounds included in each part" (never throws). */
  const changeRounds = async () => (typeof getAiPmBrain === "function" ? liveChangeRounds({ getBrain: getAiPmBrain }) : DEFAULT_CHANGE_ROUNDS);
  const refundPolicyLink = () => absolute(REFUND_POLICY_PATH);
  const fromBotControl = (ctx) => ctx.brief.origin === BOT_CONTROL_ORIGIN;

  // ---------------------------------------------------------------- texts
  // An admin's Bot Control text for "sales.<key>" wins (bot-texts.js); otherwise the built-in words.
  const botT = () => currentBotTexts();
  const t = (key, language = "en", vars = {}) => {
    const salesKey = `sales.${key}`;
    if (isSalesKey(salesKey) && adminTemplate(botT(), salesKey) !== null) return salesText(botT(), salesKey, language, vars);
    let value = null;
    try {
      value = answers?.getAnswer?.(key, language, vars);
    } catch {
      value = null;
    }
    if (Array.isArray(value) && value.length) return value;
    if (typeof value === "string" && value.trim() && value.trim() !== key) return value;
    const fallback = FALLBACK_TEXT[key];
    if (Array.isArray(fallback)) return fallback.map((entry) => fill(entry, vars));
    return fallback ? fill(fallback, vars) : "";
  };
  const lbl = (key, language = "en", vars = {}) => {
    const salesKey = `sales.btn_${key}`;
    if (isSalesKey(salesKey) && adminTemplate(botT(), salesKey) !== null) return salesLabel(botT(), salesKey, language, vars);
    let value = null;
    try {
      value = answers?.label?.(key, language, vars);
    } catch {
      value = null;
    }
    if (typeof value === "string" && value.trim() && value.trim() !== key) return value;
    return fill(FALLBACK_LABELS[key] || key, vars);
  };
  const local = (key, language = "en", vars = {}) =>
    isSalesKey(`sales.${key}`) ? salesText(botT(), `sales.${key}`, language, vars) : fill(LOCAL[key]?.[language] || LOCAL[key]?.en || "", vars);
  // ---------------------------------------------------------------- the payment plan ({plan})
  /**
   * The plan the lead's project follows (resolvePaymentPlan: the project's own, copied from its service;
   * before the project, the service's plan), or null (none known: the built-in words). Never throws.
   */
  const lookUpPlan = async ({ projectId = null, salesKey = null, serviceName = null } = {}) => {
    if (typeof resolvePaymentPlan !== "function") return null;
    try {
      const plan = await resolvePaymentPlan({ projectId: projectId || null, salesKey: salesKey || null, serviceName: serviceName || null });
      return plan && Array.isArray(plan.parts) ? plan : null;
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] payment plan lookup failed:", error?.message || error);
      return null;
    }
  };
  const leadPlanInput = (lead) => ({ projectId: lead?.projectId || null, salesKey: lead?.brief?.services?.[0] || null, serviceName: lead?.brief?.serviceTitle || null });
  /** The plan of the turn's lead, looked up once per project and service in a turn. */
  const planOf = async (ctx) => {
    const input = leadPlanInput(leadView(ctx));
    const key = `${input.projectId || ""}|${input.salesKey || ""}`;
    if (ctx.plan?.key !== key) ctx.plan = { key, value: lookUpPlan(input) };
    return ctx.plan.value;
  };
  /** The payment line (Bot Control "proposal.plan" with {plan}, else built in): one place for every message that shows it. */
  const planLine = async (ctx, language) => {
    const line = planText({ t: botT(), language, serviceKey: primaryKey(ctx), plan: await planOf(ctx) });
    (ctx.planLines = ctx.planLines || new Set()).add(line);
    return line;
  };
  // "20% advance" and the like say the plan's first part (a no-op for the default plans: 20%). The plan
  // line itself and the built-in payment words are never changed (a later part may be 20% too).
  const ADVANCE_RE = /(?<![\d.])20%/g;
  const hasAdvance = (value) => /(?<![\d.])20%/.test(typeof value === "string" ? value : JSON.stringify(value || ""));
  const KEEP_LINES = Object.values(PAYMENT_PLAN_TEXT).filter((line) => typeof line === "string" && line);
  const swapAdvance = (text, pct, keep = []) => {
    const kept = [...new Set([...keep, ...KEEP_LINES])].filter((line) => typeof line === "string" && line && text.includes(line));
    let out = String(text);
    kept.forEach((line, index) => (out = out.split(line).join(`\u0000${index}\u0000`)));
    out = out.replace(ADVANCE_RE, `${pct}%`);
    kept.forEach((line, index) => (out = out.split(`\u0000${index}\u0000`).join(line)));
    return out;
  };
  const mapTexts = (message, fn) => {
    if (!message || typeof message !== "object") return message;
    const out = structuredClone(message);
    if (typeof out.text?.body === "string") out.text.body = fn(out.text.body);
    const box = out.interactive;
    if (box) {
      if (typeof box.body?.text === "string") box.body.text = fn(box.body.text);
      if (typeof box.footer?.text === "string") box.footer.text = fn(box.footer.text);
      if (box.header?.type === "text" && typeof box.header.text === "string") box.header.text = fn(box.header.text);
    }
    return out;
  };
  /** The message with the plan's advance instead of "20%" (a plan from resolvePaymentPlan only). */
  /** The plan in words in every language: kept as it is wherever it appears (a later part may be 20%). */
  const planWordsOf = (plan) => (plan ? PLAN_LANGS.map((lang) => describePaymentPlan(plan, { language: lang })) : []);
  const withAdvance = async (message, plan, keep = []) => {
    if (!plan || !hasAdvance(message)) return message;
    const pct = advanceFor({ plan });
    return pct === 20 ? message : mapTexts(message, (text) => swapAdvance(text, pct, [...keep, ...planWordsOf(plan)]));
  };
  /** The admin's company details (Admin → Sales Bot → Company): the only source of the address. */
  const companyAddress = async () => String((await getSetting("company", { address: "" })).address || "").trim();
  /** Expert cards to show: Bot Control Settings → Experts → max shown (default 3, at most 5). */
  const expertCardCount = async () => {
    try {
      // round 4 (C1): Admin → Expert rules → "How many experts to show" wins once it is saved there.
      const fromRules = typeof experts?.showCount === "function" ? Number(await experts.showCount()) : NaN;
      if (Number.isInteger(fromRules) && fromRules >= 1) return Math.min(fromRules, 5);
      const value = typeof getBotSettings === "function" ? Number((await getBotSettings())?.expertsMaxShown) : NaN;
      return Number.isInteger(value) && value >= 1 ? Math.min(value, 5) : DEFAULT_EXPERT_CARDS;
    } catch {
      return DEFAULT_EXPERT_CARDS;
    }
  };
  // round 5 (P3): AI PM Control → Rules → Starting a project: what a card shows and the hours before the
  // AI sends the requests itself (0 = only when the client taps "Let us choose"). Never throws.
  const startRules = async () => {
    let rules = null;
    try {
      rules = resolveAiPmSettings((typeof getAiPmBrain === "function" ? await getAiPmBrain() : null)?.settings);
    } catch {
      rules = resolveAiPmSettings(null);
    }
    const fields = Array.isArray(rules?.expertCardFields) ? rules.expertCardFields.filter((field) => EXPERT_CARD_FIELDS.includes(field)) : [...EXPERT_CARD_FIELDS];
    const hours = Number(rules?.autoChooseHours);
    return { cardFields: fields, autoChooseHours: Number.isInteger(hours) && hours >= 0 ? hours : 12 };
  };
  const svcName = (key, language = "en", options = {}) => {
    try {
      const value = key ? answers?.serviceName?.(key, language, options) : null;
      if (typeof value === "string" && value.trim()) return value;
    } catch {
      // fallback below
    }
    const def = serviceDef(key);
    if (options.plural && language === "en") return PLURAL_SERVICE[key] || "Projects";
    if (!def) return language === "hi" ? "प्रोजेक्ट" : "project";
    if (language === "hi") return def.hi;
    if (language === "hinglish") return def.hinglish.toLowerCase();
    return def.key === "seo" ? "SEO" : def.title.toLowerCase();
  };
  const bizName = (key, language = "en") => {
    try {
      const value = key ? answers?.businessName?.(key, language) : null;
      if (typeof value === "string" && value.trim()) return value;
    } catch {
      // fallback below
    }
    const def = BUSINESSES.find((entry) => entry.key === key);
    if (!def || def.key === "other") return language === "hi" ? "बिज़नेस" : "business";
    if (language === "hi") return def.hi;
    return def.title.toLowerCase();
  };
  const serviceTitle = (def, language) => (language === "hi" ? def.hi : language === "hinglish" ? def.hinglish : def.title);
  const businessTitle = (def, language) => (language === "hi" ? def.hi : language === "hinglish" ? def.hinglish : def.title);
  const rupees = (amount, language = "en") => {
    try {
      if (typeof pricing?.formatRupees === "function") return pricing.formatRupees(amount, language);
    } catch {
      // fallback below
    }
    return `₹${Math.round(Number(amount) || 0).toLocaleString("en-IN")}`;
  };
  const priceText = (amount, unit, language) => {
    if (unit !== "month") return rupees(amount, language);
    try {
      if (typeof pricing?.formatPrice === "function") return pricing.formatPrice(amount, unit, language);
    } catch {
      // fallback below
    }
    return `${rupees(amount, language)} a month`;
  };

  // ---------------------------------------------------------------- B helpers with fallbacks
  const detectLanguage = (text, previous) => {
    try {
      if (typeof languageTools?.detectLanguage === "function") {
        const value = languageTools.detectLanguage(text, previous);
        if (LANGS.has(value)) return value;
      }
    } catch {
      // fallback below
    }
    return fallbackDetectLanguage(text, previous);
  };
  const looksReal = (name) => {
    if (!name) return false;
    try {
      if (typeof languageTools?.looksLikeRealName === "function") return Boolean(languageTools.looksLikeRealName(name));
    } catch {
      // fallback below
    }
    return fallbackLooksLikeRealName(name);
  };
  const extractUrl = (text) => {
    try {
      if (typeof validate?.extractUrl === "function") return validate.extractUrl(text) || null;
    } catch {
      // fallback below
    }
    return fallbackExtractUrl(text);
  };
  const extractBudget = (text) => {
    try {
      if (typeof validate?.extractBudget === "function") return validate.extractBudget(text) || null;
    } catch {
      // fallback below
    }
    return fallbackExtractBudget(text);
  };
  const isGibberish = (text) => {
    try {
      if (typeof validate?.isGibberish === "function") return Boolean(validate.isGibberish(text));
    } catch {
      // fallback below
    }
    const value = String(text || "").trim().toLowerCase();
    return !(/[aeiouy]/i.test(value) || /\p{Script=Devanagari}/u.test(value)) || /^(.)\1{3,}$/.test(value) || /^(asdf|qwer|zxcv|hjkl)/.test(value);
  };
  const isNotSure = (text) => {
    try {
      if (typeof validate?.isNotSure === "function") return Boolean(validate.isNotSure(text));
    } catch {
      // fallback below
    }
    return NOT_SURE_RE.test(String(text || "").trim());
  };
  const matchOption = (text, options = []) => {
    try {
      if (typeof validate?.matchOption === "function") {
        const index = validate.matchOption(text, options);
        return Number.isInteger(index) && options[index] ? index : null;
      }
    } catch {
      // fallback below
    }
    const value = String(text || "").trim().toLowerCase();
    if (/^\d+$/.test(value) && options[Number(value) - 1]) return Number(value) - 1;
    const index = options.findIndex((option) => String(option?.title || "").trim().toLowerCase() === value);
    return index === -1 ? null : index;
  };

  // ---------------------------------------------------------------- turn context
  const makeCtx = (turn, lead, { messageId = null } = {}) => {
    const brief = structuredClone(lead.brief && typeof lead.brief === "object" ? lead.brief : {});
    return {
      turn,
      lead: { ...lead, brief, options: usableOptions(lead.options) },
      brief,
      language: LANGS.has(lead.language) ? lead.language : "en",
      messageId,
      isNew: !lead.lastOutboundAt,
      typed: false,
      sent: 0,
      patch: {},
      briefDirty: false,
    };
  };
  const L = (ctx) => ctx.language;
  const setBrief = (ctx, changes) => {
    Object.assign(ctx.brief, changes);
    ctx.briefDirty = true;
  };
  const setLead = (ctx, patch) => {
    Object.assign(ctx.lead, patch);
    Object.assign(ctx.patch, patch);
  };
  const setStage = (ctx, stage) => {
    if (ctx.lead.stage === stage) return;
    setLead(ctx, { stage });
    setBrief(ctx, { invalidCount: 0 });
  };
  // Round 4 (A): a chat keeps its first language (agent.js + chat-language.js lock it); only the
  // client's clear ask ("English please", "Hindi mein") changes it, so this flow follows that lock.
  const lockedLanguage = (ctx) => {
    const turn = ctx.turn;
    return turn?.session?.state?.langLocked && LANGS.has(turn.lang) ? turn.lang : null;
  };
  const setLanguage = (ctx, language) => {
    if (!LANGS.has(language) || language === ctx.language) return;
    ctx.language = language;
    setLead(ctx, { language });
  };
  const leadView = (ctx) => ({ ...ctx.lead, brief: ctx.brief, language: ctx.language });
  const persist = async (ctx) => {
    if (ctx.briefDirty) {
      ctx.briefDirty = false;
      await leadStore.replaceBrief(ctx.lead.id, ctx.brief);
    }
    const patch = ctx.patch;
    ctx.patch = {};
    for (const key of JSON_FIELDS) if (key in patch && patch[key] === null) patch[key] = {};
    if (Object.keys(patch).length) await leadStore.update(ctx.lead.id, patch);
  };
  const primaryKey = (ctx) => ctx.brief.services?.[0] || null;

  const remember = (ctx, role, content) => {
    const session = ctx.turn?.session;
    if (!session || !content) return;
    session.state = session.state || {};
    const list = Array.isArray(session.state.salesHistory) ? session.state.salesHistory : [];
    list.push({ role, content: clamp(content, 400) });
    session.state.salesHistory = list.slice(-HISTORY_KEEP);
  };
  const history = (ctx) => (Array.isArray(ctx.turn?.session?.state?.salesHistory) ? ctx.turn.session.state.salesHistory.slice(-8) : []);
  /** The last 15 chat lines for the person who takes over (Talk to a human). */
  const recentChat = (ctx) => (Array.isArray(ctx.turn?.session?.state?.salesHistory) ? ctx.turn.session.state.salesHistory.slice(-HANDOFF_CHAT) : []);
  // STOP (permanent until the agent's START) and auto-reply bots: no follow-ups, reminders or templates.
  const blockedLead = (ctx) => Boolean(ctx.brief.optOut || ctx.brief.bot);
  /** Follow-ups may run again ("later" then "hi"), never after STOP or for a bot. */
  const resumeFollowUps = (ctx) => {
    if (ctx.lead.followUpsStopped && ctx.lead.stage !== STAGES.STOPPED && !blockedLead(ctx)) setLead(ctx, { followUpsStopped: false });
  };

  /** Typing indicator once per turn, right before an AI call. Never blocks or throws. */
  const typing = (ctx) => {
    if (ctx.typed || !ctx.messageId || typeof sender?.typing !== "function") return;
    ctx.typed = true;
    Promise.resolve()
      .then(() => sender.typing(ctx.messageId))
      .catch(() => null);
  };

  const pricesOf = (ctx) => {
    const o = ctx.lead.options || {};
    const list = [
      o.basic?.price, o.recommended?.price, o.smaller?.price, o.total, o.recommendedBudget?.low, o.recommendedBudget?.high,
      o.range?.low, o.range?.high, ...(Array.isArray(o.parts) ? o.parts.map((part) => part?.price) : []),
      ...Object.values(o.totalByUnit || {}),
    ];
    const amount = Number(ctx.lead.amount) || 0;
    if (amount) {
      const rate = Number(o.gstRate) || GST_RATE;
      list.push(amount, Math.round(amount * rate), amount + Math.round(amount * rate));
      for (const row of installmentRows(amount, { gstRate: rate, installments: pricing?.installments })) list.push(row.base, row.gst, row.total);
    }
    return uniq(list.map(Number).filter((n) => Number.isFinite(n) && n > 0));
  };

  /**
   * Rules check on every outgoing message (problems are logged, the message still goes out). The judge
   * is never run here: AI-written text was already judged by B's guard (planner/responder), and fixed
   * texts are pre-approved, so a button tap never waits for an LLM.
   */
  const checkOut = async (message, { lead, stage, language, kind, allowedPrices, brief, source = "fixed", leadText = null }) => {
    if (typeof checker?.checkMessage !== "function") return;
    try {
      const result = await checker.checkMessage(message, { lead, stage, language, kind, allowedPrices, brief, source, judge: false, leadText });
      if (result && result.ok === false) {
        logger.warn?.(`[WhatsApp Sales] checker (${result.by || "rules"}) flagged a ${kind} message: ${(result.problems || []).join("; ")}`);
      }
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] checker failed:", error?.message || error);
    }
  };

  /** Every outgoing message of a turn goes through here. */
  const say = async (ctx, message, { kind = "free", allowedPrices = null, source = "fixed" } = {}) => {
    if (!message) return;
    if (hasAdvance(message)) message = await withAdvance(message, await planOf(ctx), [...(ctx.planLines || [])]);
    await checkOut(message, {
      lead: leadView(ctx),
      stage: ctx.lead.stage,
      language: L(ctx),
      kind,
      allowedPrices: uniq([...(allowedPrices || []), ...pricesOf(ctx)].map(Number).filter((n) => n > 0)),
      brief: ctx.brief,
      source,
      leadText: ctx.turn?.text || null,
    });
    if (ctx.turn?.reply) await ctx.turn.reply(message);
    else if (sender?.send) await sender.send(ctx.lead.phone, message);
    ctx.sent += 1;
    remember(ctx, "assistant", describeMessage(message));
  };

  const talkButton = (language) => ({ id: buttonId(BTN.TALK), title: lbl("talk", language) });
  const continueButton = (language) => ({ id: buttonId(BTN.CONTINUE), title: lbl("continue", language) });

  // ---------------------------------------------------------------- users, links
  const resolveUser = async (ctx) => {
    if (ctx.turn?.user) return ctx.turn.user;
    if (ctx.lead.userId && typeof platform?.getUser === "function") {
      const user = await Promise.resolve(platform.getUser(ctx.lead.userId)).catch(() => null);
      if (user) return user;
    }
    if (typeof platform?.findUserByPhone === "function") {
      const user = await Promise.resolve(platform.findUserByPhone(ctx.lead.phone)).catch(() => null);
      if (user) return user;
    }
    return null;
  };

  const attachUser = (ctx, user) => {
    if (!user || !ctx.turn) return;
    ctx.turn.user = user;
    if (ctx.turn.session) {
      ctx.turn.session.userId = user.id;
      if (!["client", "freelancer"].includes(ctx.turn.session.mode)) ctx.turn.session.mode = "client";
    }
  };

  const getProject = async (projectId) =>
    projectId && typeof platform?.getProject === "function" ? Promise.resolve(platform.getProject(projectId)).catch(() => null) : null;

  /** Magic sign-in link, only inside a turn (a button tap): the jti is saved in the session like sendWebsiteLink. */
  const magicLink = (ctx, user, path) => {
    if (!user?.id || !jwtSecret || !ctx.turn?.session) return null;
    try {
      const { token, jti } = signMagicLinkToken({ userId: user.id, phone: ctx.lead.phone, redirectTo: path, jwtSecret, role: "CLIENT" });
      const session = ctx.turn.session;
      session.state = session.state || {};
      const issued = Array.isArray(session.state.magic) ? session.state.magic : [];
      issued.push({ jti, exp: now() + 15 * 60 * 1000, used: false });
      session.state.magic = issued.filter((entry) => entry.exp > now()).slice(-10);
      return buildMagicLinkUrl({ frontendUrl: siteUrl, token });
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] magic link failed:", error?.message || error);
      return null;
    }
  };

  const alertTeam = async (ctx, subject, details = "") => {
    if (typeof handoff?.alertTeam !== "function" || ctx.brief.bot) return; // never for an auto-reply bot
    try {
      const project = await getProject(ctx.lead.projectId);
      await handoff.alertTeam({ lead: leadView(ctx), project, subject, details });
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] team alert failed:", error?.message || error);
    }
  };

  const onceEvent = async (leadId, type, data = {}) => {
    try {
      if (await leadStore.hasEvent(leadId, type)) return false;
      await leadStore.addEvent(leadId, type, data);
      return true;
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] lead event failed:", error?.message || error);
      return true;
    }
  };

  // ---------------------------------------------------------------- funnel and new-lead alert (senior's doc 16, 10)
  /** The engine a lead came through: its brief.origin ("bot_control"), else this flow ("sales_bot"). */
  const engineOf = (lead) => (lead?.brief?.origin === BOT_CONTROL_ORIGIN ? "bot_control" : "sales_bot");
  /** One funnel row, in the background: never slows a reply, never throws. No personal details in data. */
  const funnelRow = (phone, engine, step, service = null, data = {}) => {
    if (typeof recordFunnelStep !== "function" || !phone) return;
    Promise.resolve()
      .then(() => recordFunnelStep({ phone, engine, step, service: service || null, data }))
      .catch((error) => logger.warn?.(`[WhatsApp Sales] funnel ${step} not recorded:`, error?.message || error));
  };
  /**
   * This flow's own steps (started, service_picked, price_shown, proposal_made, option_picked), once per
   * project: brief.funnel lists the steps done (a new project starts again). A step after "started"
   * counts only for a project whose start was recorded. Bot Control leads: the agent records its own.
   */
  const funnelOf = (ctx) => (Array.isArray(ctx.brief.funnel) ? ctx.brief.funnel : []);
  const salesStep = (ctx, step, data = {}) => {
    if (fromBotControl(ctx) || !ctx.lead.id || ctx.brief.bot) return;
    // A project started in this turn (a new number, Start a project, a new request) starts here.
    if (step !== "started" && !funnelOf(ctx).includes("started") && ctx.fresh) startedStep(ctx);
    const done = funnelOf(ctx);
    if (done.includes(step) || (step !== "started" && !done.includes("started"))) return;
    setBrief(ctx, { funnel: [...done, step] });
    funnelRow(ctx.lead.phone, "sales_bot", step, primaryKey(ctx), data);
  };
  /** "Started": a new number, a fresh project (ctx.fresh: Start a project, New project) or a lead at hello with nothing recorded. */
  const startedStep = (ctx) => {
    if (fromBotControl(ctx) || funnelOf(ctx).length) return;
    if (ctx.fresh || ctx.lead.stage === STAGES.HELLO) salesStep(ctx, "started", { via: ctx.lead.referral ? "ad" : "chat" });
  };
  const NEW_LEAD_DAYS = 7;
  /**
   * Alert routing → New lead: a first-time number picked a service. Once per number (lead event
   * new_lead_alert), only for a lead made in the last 7 days (an old number's new project is no new lead),
   * never for another business's auto-reply bot. In the background.
   */
  const newLeadAlert = (lead, { engine = engineOf(lead), project = null } = {}) => {
    if (typeof handoff?.alertNewLead !== "function" || !lead?.id || lead.brief?.bot) return null;
    const created = asTime(lead.createdAt);
    if (created && now() - created > NEW_LEAD_DAYS * 24 * 3600 * 1000) return null;
    return Promise.resolve()
      .then(async () => {
        if (!(await onceEvent(lead.id, "new_lead_alert", { engine }))) return;
        await handoff.alertNewLead({ lead, project, engine });
      })
      .catch((error) => logger.warn?.("[WhatsApp Sales] new lead alert failed:", error?.message || error));
  };
  /** The lead's service is now known (tap, typed or the ad's): funnel service_picked and the new-lead alert. */
  const servicePicked = (ctx) => {
    if (fromBotControl(ctx) || !ctx.lead.id || !(ctx.brief.services || []).length) return;
    if ((ctx.brief.funnel || []).includes("service_picked")) return;
    salesStep(ctx, "service_picked");
    if (!ctx.brief.newLeadChecked) {
      setBrief(ctx, { newLeadChecked: true });
      newLeadAlert(leadView(ctx), { engine: "sales_bot" });
    }
  };

  // ---------------------------------------------------------------- brief updates
  /** by: "tap" (a list or button pick), "text" (typed) or "ad" (the ad's service): who chose the main one. */
  const setServices = (ctx, keys, by = null) => {
    const list = uniq(keys.filter((key) => SERVICE_KEYS.includes(key))).slice(0, 2);
    if (!list.length) return;
    const current = ctx.brief.services || [];
    if (list.join(",") === current.join(",")) {
      if (by && by !== ctx.brief.serviceBy && current[0] === list[0]) setBrief(ctx, { serviceBy: by });
      servicePicked(ctx);
      return;
    }
    const changes = { services: list, ...(by ? { serviceBy: by } : {}) };
    if (current[0] && current[0] !== list[0]) {
      // Another main service: plan again (answers given so far stay, nothing is asked twice).
      Object.assign(changes, { understandDone: false, pending: null, inspiration: null, questionCount: 0, optionTexts: null, scenarioId: null, prefetched: false });
      setLead(ctx, { options: null, chosenOption: null, amount: null });
    } else if (current.length && ctx.lead.options) {
      setLead(ctx, { options: null, chosenOption: null, amount: null });
    }
    setBrief(ctx, changes);
    servicePicked(ctx);
  };

  /**
   * Services named in a typed message. The service the lead chose (tapped or typed first) stays the main
   * one: a later mention of another service is context ("ads for my Instagram") and only becomes a second
   * service when the message clearly adds it ("also need a website", "website and logo"). The ad's
   * service is only a guess: what they type replaces it.
   */
  const applyTypedServices = (ctx, keys, adds = false) => {
    const typed = uniq((keys || []).filter((key) => SERVICE_KEYS.includes(key)));
    if (!typed.length) return;
    const current = ctx.brief.services || [];
    if (!current.length || ctx.brief.serviceBy === "ad") return setServices(ctx, typed, "text");
    const extra = typed.find((key) => !current.includes(key));
    const both = typed.length > 1 && typed.includes(current[0]);
    if (extra && current.length < 2 && (adds || both)) setServices(ctx, [current[0], extra], ctx.brief.serviceBy || "text");
  };

  /** B's extracted fields → brief, every turn (so steps the lead already answered are skipped). */
  const mergeFields = (ctx, fields = {}, pending = null, answer = null) => {
    if (!fields || typeof fields !== "object") return;
    const brief = ctx.brief;
    const beforeOptions = stageIndex(ctx.lead.stage) < stageIndex(STAGES.OPTIONS);
    if (Array.isArray(fields.services) && fields.services.length && beforeOptions) applyTypedServices(ctx, fields.services, fields.alsoWants === true);
    const changes = {};
    if (typeof fields.serviceText === "string" && fields.serviceText.trim()) changes.serviceText = clamp(fields.serviceText, 200);
    if (fields.business && BUSINESS_KEYS.includes(fields.business) && beforeOptions) {
      changes.business = fields.business;
      if (fields.business !== "other") changes.awaitingBusinessOther = false;
    }
    for (const key of ["businessText", "businessName", "city"]) {
      // Once the plan is priced, a later message never renames the business of that plan.
      if (!beforeOptions && (brief[key] || (key === "businessText" && brief.business))) continue;
      if (typeof fields[key] === "string" && fields[key].trim()) changes[key] = clamp(fields[key], 120);
    }
    if (changes.businessText && brief.awaitingBusinessOther) changes.awaitingBusinessOther = false;
    const url = typeof fields.websiteUrl === "string" && fields.websiteUrl.trim() ? fields.websiteUrl.trim() : null;
    if (url) changes.websiteUrl = clamp(url, 300);
    if (Number(fields.budget) > 0) changes.budget = Math.round(Number(fields.budget));
    if (Number(fields.wantsByDays) > 0) changes.wantsByDays = Math.round(Number(fields.wantsByDays));
    const topics = { ...(brief.topics || {}) };
    const asked = [...(brief.asked || [])];
    let topicsChanged = false;
    for (const [topic, value] of Object.entries(fields.topics && typeof fields.topics === "object" ? fields.topics : {})) {
      if (!/^[a-z_]{2,40}$/.test(topic) || FORBIDDEN_TOPICS.includes(topic) || STEP_TOPICS.has(topic) || value === null || value === undefined) continue;
      const text = clamp(Array.isArray(value) ? value.join(", ") : String(value), 300);
      if (!text) continue;
      // A typed reply that is not really an answer ("asdfgh", "not sure") is never saved.
      if (pending?.topic === topic && answer && answer.valid === false) continue;
      topics[topic] = { q: pending?.topic === topic ? pending.text : null, a: text, at: new Date(now()).toISOString(), svc: primaryKey(ctx) };
      if (!asked.includes(topic)) asked.push(topic);
      topicsChanged = true;
    }
    if (topicsChanged) Object.assign(changes, { topics, asked });
    if (Array.isArray(fields.notes) && fields.notes.length) {
      changes.notes = uniq([...(brief.notes || []), ...fields.notes.map((note) => clamp(note, 160))]).slice(-10);
    }
    if (Object.keys(changes).length) setBrief(ctx, changes);
    if (typeof fields.name === "string" && looksReal(fields.name.trim())) {
      setLead(ctx, { displayName: clamp(fields.name.trim(), 120) });
      setBrief(ctx, { nameConfirmed: true });
    }
  };

  const applyReferralService = (ctx) => {
    if (ctx.brief.refChecked || !ctx.lead.referral) return;
    setBrief(ctx, { refChecked: true });
    if (ctx.brief.services?.length || ctx.lead.stage !== STAGES.HELLO) return;
    const key = serviceFromReferral(ctx.lead.referral);
    if (key) {
      setServices(ctx, [key], "ad");
      setBrief(ctx, { fromAd: true });
    }
  };

  // The flow's own steps (option pick, style, site link): never saved as a project answer.
  const STEP_TOPICS = new Set(["option", "style", "website_url", "business_other", "service", "business", "name"]);
  // Kept on a new project: who the lead is, not what the last project was.
  const IDENTITY_KEYS = ["nameConfirmed", "optOut", "bot"];

  /**
   * A fresh project for the same person: every per-project detail goes (plan, options, answers,
   * services, business, city, inspiration, proposal); name, number, account and STOP/bot marks stay.
   * The ad that brought them shaped only their first project. text: the new request, whose language
   * the new project uses.
   */
  const resetForNewProject = (ctx, { text = "", language = null } = {}) => {
    const keep = Object.fromEntries(IDENTITY_KEYS.filter((key) => ctx.brief[key] !== undefined).map((key) => [key, ctx.brief[key]]));
    for (const key of Object.keys(ctx.brief)) delete ctx.brief[key];
    Object.assign(ctx.brief, keep, ctx.lead.referral ? { refChecked: true } : {});
    ctx.briefDirty = true;
    // round 4 (B2): a lead on the one-sequence rule keeps its follow-up count (3 per lead for its life).
    const followUpReset = ctx.lead.followUpStage === "sequence" ? {} : { followUpStage: null, followUpCount: 0 };
    setLead(ctx, {
      stage: STAGES.HELLO, projectId: null, options: null, chosenOption: null, amount: null, ...followUpReset,
      nextFollowUpAt: null, followUpsStopped: blockedLead(ctx), remindAt: null, remindSentAt: null, highValueAlertAt: null,
      leadEventSentAt: null, addOnOfferedAt: null, requestsSentAt: null, noAcceptNotifiedAt: null,
    });
    proposalJobs.delete(ctx.lead.id);
    // The old project's chat would only confuse the new one (and the hand-off alert).
    if (ctx.turn?.session?.state) ctx.turn.session.state.salesHistory = [];
    const typed = String(text || "").trim();
    if (lockedLanguage(ctx)) setLanguage(ctx, lockedLanguage(ctx));
    else if (typed && !MEDIA_PLACEHOLDER_RE.test(typed)) setLanguage(ctx, detectLanguage(typed, language || "en"));
    else if (language) setLanguage(ctx, language);
    ctx.isNew = false;
    ctx.fresh = true; // funnel: a new project starts in this turn
  };

  // ---------------------------------------------------------------- what the current step waits for
  const optionChoices = async (ctx) => {
    const o = ctx.lead.options;
    const language = L(ctx);
    if (!o) return [];
    const talk = talkButton(language);
    const option = (action, price, labelKey) => ({ id: buttonId(BTN.OPTION, action), title: lbl(labelKey, language, { price: rupees(price, language) }), price });
    let list;
    if (Array.isArray(o.parts) && o.parts.length && Number(o.total) > 0) list = [option("combo", o.total, "go_ahead"), talk];
    else if ((o.budgetTooLow || o.smallerOffered) && o.smaller?.price) {
      list = [option("smaller", o.smaller.price, "smaller_start")];
      if (Number(o.basic?.price) > Number(o.smaller.price)) list.push(option("basic", o.basic.price, "basic"));
      list.push(talk);
    } else if (Number(o.basic?.price) > 0 && Number(o.basic.price) === Number(o.recommended?.price)) {
      // A budget at the row's low gives one price: one option button.
      list = [option("recommended", o.recommended.price, "go_ahead"), talk];
    } else list = [option("basic", o.basic?.price, "basic"), option("recommended", o.recommended?.price, "recommended"), talk];
    list = list.filter((entry) => entry.id === talk.id || Number(entry.price) > 0);
    const top = Math.max(0, ...list.map((entry) => Number(entry.price) || 0));
    const { highValueThreshold = HIGH_VALUE_THRESHOLD } = await talkSettings();
    // ₹30,000 or more: Talk to a human comes first (spec "Talk to an expert").
    if (top >= Number(highValueThreshold || HIGH_VALUE_THRESHOLD)) list = [talk, ...list.filter((entry) => entry.id !== talk.id)];
    return list.slice(0, 3).map(({ id, title }) => ({ id, title }));
  };

  /** The question waiting for an answer, in the shape understand() wants. */
  const stepPending = async (ctx) => {
    const language = L(ctx);
    const b = ctx.brief;
    switch (ctx.lead.stage) {
      case STAGES.HELLO:
        return b.services?.length ? null : { topic: "service", text: t("hello", language), options: SERVICES.map((s) => ({ title: serviceTitle(s, language) })), kind: "question" };
      case STAGES.BUSINESS:
        if (b.awaitingBusinessOther) return { topic: "business_other", text: t("business_other_q", language), options: [], kind: "question" };
        return { topic: "business", text: t("business_q", language), options: BUSINESSES.map((x) => ({ title: businessTitle(x, language) })), kind: "question" };
      case STAGES.UNDERSTAND:
        return b.pending || null;
      case STAGES.INSPIRATION:
        if (b.inspiration?.awaitingLink) return { topic: "website_url", text: t("seo_link_q", language), options: [{ title: lbl("no", language) }], kind: "question" };
        if (b.inspiration?.links?.length && !b.inspiration.answered) {
          return { topic: "style", text: t("style_q", language), options: b.inspiration.links.map((_, i) => ({ title: lbl("style", language, { n: i + 1 }) })), kind: "question" };
        }
        return null;
      case STAGES.OPTIONS: {
        const choices = await optionChoices(ctx);
        return choices.length ? { topic: "option", text: local("pick_option", language), options: choices.map((c) => ({ title: c.title })), kind: "question" } : null;
      }
      case STAGES.NAME:
        return { topic: "name", text: t("name_q", language), options: [], kind: "question" };
      default:
        return null;
    }
  };

  // ---------------------------------------------------------------- step senders
  /** Step 1: the website's services, a page at a time (WhatsApp lists hold 10 rows; "More services" = next page). */
  const sendHello = async (ctx, prefix = null, { page = 0 } = {}) => {
    setStage(ctx, STAGES.HELLO);
    const language = L(ctx);
    const pages = Math.max(1, Math.ceil(SERVICES.length / SERVICE_PAGE_SIZE));
    const current = Math.min(Math.max(0, Number.parseInt(page, 10) || 0), pages - 1);
    const rows = SERVICES.slice(current * SERVICE_PAGE_SIZE, (current + 1) * SERVICE_PAGE_SIZE).map((s) => ({ id: buttonId(BTN.SERVICE, s.key), title: serviceTitle(s, language) }));
    if (current < pages - 1) rows.push({ id: buttonId(BTN.SERVICE_PAGE, current + 1), title: lbl("more_services", language) });
    const body = join(prefix, current === 0 ? t("hello", language) : t("more_services_q", language) || "Here are more of our services. Pick one, or just type what you need.");
    await say(
      ctx,
      buildList({ body, buttonText: lbl("choose_service", language), sectionTitle: lbl("choose_service", language), rows }),
      { kind: "question" }
    );
  };

  const sendBusiness = async (ctx, prefix = null) => {
    setStage(ctx, STAGES.BUSINESS);
    const language = L(ctx);
    const b = ctx.brief;
    if (b.awaitingBusinessOther) return say(ctx, buildText(join(prefix, t("business_other_q", language))), { kind: "question" });
    const first = !b.businessAsked;
    setBrief(ctx, { businessAsked: true });
    const body = b.fromAd && first && !prefix ? t("hello_service", language, { service: svcName(primaryKey(ctx), language) }) : join(prefix, t("business_q", language));
    const rows = BUSINESSES.map((x) => ({ id: buttonId(BTN.BUSINESS, x.key), title: businessTitle(x, language) }));
    return say(ctx, buildList({ body, buttonText: lbl("choose_business", language), sectionTitle: lbl("choose_business", language), rows }), { kind: "question" });
  };

  const sendPending = async (ctx, prefix = null) => {
    const pending = ctx.brief.pending;
    if (!pending) return advance(ctx, { prefix });
    setStage(ctx, STAGES.UNDERSTAND);
    const language = L(ctx);
    const body = join(prefix, pending.text);
    const options = (pending.options || []).filter((option) => option?.title);
    let message;
    if (options.length && options.length <= 3) {
      message = buildButtons({ body, buttons: options.map((option, i) => ({ id: buttonId(BTN.ANSWER, pending.topic, i), title: option.title })) });
    } else if (options.length) {
      message = buildList({
        body,
        buttonText: local("choose", language),
        sectionTitle: local("choose", language),
        rows: options.slice(0, 10).map((option, i) => ({ id: buttonId(BTN.ANSWER, pending.topic, i), title: option.title })),
      });
    } else {
      message = buildText(body);
    }
    return say(ctx, message, { kind: pending.kind === "recommendation" ? "recommendation" : "question", source: pending.by === "ai" ? "ai" : "fixed" });
  };

  const sendStyle = async (ctx, prefix = null) => {
    setStage(ctx, STAGES.INSPIRATION);
    const language = L(ctx);
    const links = ctx.brief.inspiration?.links || [];
    // find() may return 1–3 links: one button per link.
    return say(
      ctx,
      buildButtons({ body: join(prefix, t("style_q", language)), buttons: links.slice(0, 3).map((_, i) => ({ id: buttonId(BTN.STYLE, i + 1), title: lbl("style", language, { n: i + 1 }) })) }),
      { kind: "question" }
    );
  };

  const sendSeoLink = async (ctx, prefix = null) => {
    setStage(ctx, STAGES.INSPIRATION);
    const language = L(ctx);
    return say(ctx, buildButtons({ body: join(prefix, t("seo_link_q", language)), buttons: [{ id: buttonId(BTN.ANSWER, "website_url", 0), title: lbl("no", language) }] }), {
      kind: "question",
    });
  };

  const sendNameQ = async (ctx, prefix = null) => {
    setStage(ctx, STAGES.NAME);
    setBrief(ctx, { nameAsked: true });
    return say(ctx, buildText(join(prefix, t("name_q", L(ctx)))), { kind: "question" });
  };

  const businessWord = (ctx) => {
    const b = ctx.brief;
    return clamp(b.businessText, 60) || bizName(b.business, L(ctx));
  };

  const comboTotalText = (o, language) => {
    const byUnit = o.totalByUnit && typeof o.totalByUnit === "object" ? Object.entries(o.totalByUnit).filter(([, value]) => Number(value) > 0) : [];
    if (byUnit.length > 1) return byUnit.map(([unit, value]) => priceText(value, unit, language)).join(" + ");
    if (byUnit.length === 1) return priceText(byUnit[0][1], byUnit[0][0], language);
    return rupees(o.total, language);
  };

  const sendOptions = async (ctx, prefix = null) => {
    const o = ctx.lead.options;
    if (!o) return optionsStep(ctx, prefix);
    setStage(ctx, STAGES.OPTIONS);
    const language = L(ctx);
    const b = ctx.brief;
    const lines = [prefix];
    const name = clamp(b.businessName, 60) || local("your_x", language, { x: businessWord(ctx) });
    if (Array.isArray(o.parts) && o.parts.length && Number(o.total) > 0) {
      const partLines = o.parts.map((part) => `• ${svcName(part.service, language)}: ${priceText(part.price, part.unit, language)} (${clamp(part.scenario, 60)})`);
      lines.push(t("options_combo", language, { lines: partLines.join("\n"), total: comboTotalText(o, language) }));
    } else if (o.budgetTooLow && o.smaller?.price) {
      lines.push(t("budget_too_low", language, { amount: rupees(b.budget, language), scope: o.smaller.scenario, price: rupees(o.smaller.price, language) }));
    } else {
      if (!b.budget) {
        lines.push(
          t("budget_reco", language, { low: rupees(o.recommendedBudget?.low ?? o.basic?.price, language), high: rupees(o.recommendedBudget?.high ?? o.recommended?.price, language) })
        );
      }
      const texts = b.optionTexts || {};
      const time = localTimeline(o.time, language); // round 6 (R4): "2 se 3 hafte", not "2 to 3 weeks"
      lines.push(
        t(o.unit === "month" ? "options_monthly" : "options", language, {
          name,
          basic: rupees(o.basic?.price, language),
          basicIncludes: texts.basic || clamp(o.scenario, 120),
          recommended: rupees(o.recommended?.price, language),
          recommendedIncludes: texts.recommended || local("more_features", language, { scope: clamp(o.scenario, 100) }),
          time: o.unit === "month" ? time : String(time || "").replace(/^./, (c) => c.toLowerCase()),
        })
      );
    }
    const minDays = minDaysOf(o.time);
    if (Number(b.wantsByDays) > 0 && minDays && Number(b.wantsByDays) < minDays && o.unit !== "month") {
      lines.push(t("fast_delivery", language, { service: svcName(primaryKey(ctx), language), time: localTimeline(o.time, language) })); // round 6 (R4)
    }
    const buttons = await optionChoices(ctx);
    await say(ctx, buildButtons({ body: join(...lines), buttons }), { kind: "options" });
    // Funnel: the priced options are this flow's proposal card (price shown, proposal made).
    salesStep(ctx, "price_shown");
    salesStep(ctx, "proposal_made");
  };

  const sendProposalButtons = async (ctx, prefix = null) => {
    const language = L(ctx);
    return say(ctx, buildButtons({ body: join(prefix, local("more_q", language)), buttons: [talkButton(language), { id: buttonId(BTN.VIEW_PROPOSAL), title: lbl("view_proposal", language) }] }));
  };

  const sendSeeExperts = async (ctx, prefix = null) => {
    const language = L(ctx);
    return say(ctx, buildButtons({ body: join(prefix, local("choose_experts", language)), buttons: [{ id: buttonId(BTN.SEE_EXPERTS), title: lbl("see_experts", language) }, talkButton(language)] }));
  };

  // round 5 (P3): under the cards: "Tap Send request..." + "Let us choose for you" (+ when the AI chooses
  // itself) with [Let us choose] [Talk to a human]. The old [Send to top 3] still works on old messages.
  const chooseFooter = (language, hours, prefix = null) =>
    buildButtons({
      body: join(prefix, local("experts_choose", language), hours > 0 ? local("experts_choose_wait", language, { hours: String(hours) }) : null),
      buttons: [{ id: buttonId(BTN.CHOOSE_FOR_ME), title: salesLabel(botT(), "sales.btn_choose_for_me", language) }, talkButton(language)],
    });
  /** Hours left before the AI chooses (0 = it will not: switched off, already done or requests sent). */
  const hoursLeft = (lead, brief, hours) => {
    if (!(hours > 0) || brief?.autoChoose?.doneAt || brief?.sentIds?.length || stageIndex(lead?.stage) >= stageIndex(STAGES.SENT)) return 0;
    const start = asTime(brief?.autoChoose?.offeredAt) || now();
    return Math.max(1, Math.ceil((start + hours * HOUR - now()) / HOUR));
  };
  const sendExpertsFooter = async (ctx, prefix = null) => {
    const { autoChooseHours } = await startRules();
    return say(ctx, chooseFooter(L(ctx), hoursLeft(ctx.lead, ctx.brief, autoChooseHours), prefix));
  };

  /** After the requests: before a hire the proposal page, after it the project page. */
  const sendSentStatus = async (ctx, prefix = null) => {
    const language = L(ctx);
    const count = (ctx.brief.sentIds || []).length;
    const body = join(prefix, count && ctx.lead.stage === STAGES.SENT ? t("experts_sent", language, { count }) : local("more_q", language));
    const view =
      ctx.lead.stage === STAGES.HIRED
        ? { id: buttonId(BTN.VIEW_PROJECT), title: lbl("view_project", language) }
        : { id: buttonId(BTN.VIEW_PROPOSAL), title: lbl("view_proposal", language) };
    return say(ctx, buildButtons({ body, buttons: [view, talkButton(language)] }));
  };

  // ---------------------------------------------------------------- steps
  /** Next missing step from the brief (pre-proposal), re-sending the open question when one waits. */
  const advance = async (ctx, { prefix = null } = {}) => {
    const b = ctx.brief;
    if (!PRE_PROPOSAL.has(ctx.lead.stage)) return askStep(ctx, { prefix });
    if (!b.services?.length) return sendHello(ctx, prefix);
    if ((!b.business && !b.businessText) || b.awaitingBusinessOther) return sendBusiness(ctx, prefix);
    if (!b.understandDone) return b.pending ? sendPending(ctx, prefix) : plannerStep(ctx, prefix);
    const insp = b.inspiration;
    if (!insp) return inspirationStep(ctx, prefix);
    if (insp.awaitingLink) return sendSeoLink(ctx, prefix);
    if (insp.links?.length && !insp.answered) return sendStyle(ctx, prefix);
    if (!ctx.lead.chosenOption) return ctx.lead.options ? sendOptions(ctx, prefix) : optionsStep(ctx, prefix);
    if (needsName(ctx)) return sendNameQ(ctx, prefix);
    return proposalStep(ctx);
  };

  /** Ask the current step again (after a side answer or an invalid reply). Never re-sends a pay link. */
  const askStep = async (ctx, { prefix = null } = {}) => {
    const stage = ctx.lead.stage;
    if (PRE_PROPOSAL.has(stage)) {
      if (stage === STAGES.NAME && !ctx.brief.nameConfirmed && !ctx.brief.nameSkipped && !proposalName(ctx)) return sendNameQ(ctx, prefix);
      return advance(ctx, { prefix });
    }
    if (stage === STAGES.PROPOSAL) return sendProposalButtons(ctx, prefix);
    if (stage === STAGES.PAID) return sendSeeExperts(ctx, prefix);
    if (stage === STAGES.EXPERTS) return sendExpertsFooter(ctx, prefix);
    if ([STAGES.SENT, STAGES.ACCEPTED, STAGES.HIRED].includes(stage)) return sendSentStatus(ctx, prefix);
    return sendHello(ctx, prefix);
  };

  // C's cache key includes service, businessText and language: prefetch and find get the same input.
  const inspirationInput = (ctx) => ({ service: primaryKey(ctx), business: ctx.brief.business, businessText: ctx.brief.businessText, brief: ctx.brief, language: L(ctx) });

  const prefetchInspiration = (ctx) => {
    if (ctx.brief.prefetched || typeof inspiration?.prefetch !== "function") return;
    const service = primaryKey(ctx);
    if (!service || service === "seo" || NO_INSPIRATION_SERVICES.includes(service)) return;
    setBrief(ctx, { prefetched: true });
    try {
      Promise.resolve(inspiration.prefetch(inspirationInput(ctx))).catch(() => null);
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] inspiration prefetch failed:", error?.message || error);
    }
  };

  /** Step 2b: the AI decides the next question or recommendation (2 to 5 of them). */
  const plannerStep = async (ctx, prefix = null) => {
    setStage(ctx, STAGES.UNDERSTAND);
    prefetchInspiration(ctx);
    const b = ctx.brief;
    const flow = await flowSettings();
    const minQuestions = Number(flow.minQuestions) || MIN_QUESTIONS;
    const maxQuestions = Math.min(MAX_QUESTIONS, Number(flow.maxQuestions) || MAX_QUESTIONS);
    const done = () => {
      setBrief(ctx, { understandDone: true, pending: null });
      return advance(ctx, { prefix });
    };
    if ((b.questionCount || 0) >= maxQuestions || typeof planner?.next !== "function") return done();
    typing(ctx);
    let next = null;
    let topic = "";
    for (let attempt = 0; attempt < 3; attempt += 1) {
      next = null;
      try {
        next = await planner.next({ lead: leadView(ctx), brief: ctx.brief, language: L(ctx), minQuestions, maxQuestions });
      } catch (error) {
        logger.warn?.("[WhatsApp Sales] planner failed:", error?.message || error);
      }
      topic = String(next?.topic || "").trim();
      if (!next || next.done || !next.text || !topic) return done();
      // Never budget, timeline or tech stack; never a topic already answered: skip it and plan again.
      if (FORBIDDEN_TOPICS.includes(topic) || /budget|timeline|deadline|tech_?stack/i.test(topic) || ctx.brief.topics?.[topic]) {
        logger.warn?.(`[WhatsApp Sales] planner proposed "${topic}"; skipped.`);
        setBrief(ctx, { asked: uniq([...(ctx.brief.asked || []), topic]) });
        next = null;
        continue;
      }
      break;
    }
    if (!next) return done();
    const options = (Array.isArray(next.options) ? next.options : []).filter((option) => option && option.title).slice(0, 10);
    const pending = {
      topic,
      text: clamp(next.text, 900),
      options: options.map((option) => ({ title: clamp(option.title, 24) })),
      kind: next.kind === "recommendation" ? "recommendation" : "question",
      by: next.by === "ai" ? "ai" : "fallback",
      ...(Array.isArray(next.items) ? { items: next.items.slice(0, 10) } : {}),
    };
    setBrief(ctx, { pending, asked: uniq([...(b.asked || []), topic]), questionCount: (b.questionCount || 0) + 1, invalidCount: 0 });
    return sendPending(ctx, prefix);
  };

  const recordAnswer = (ctx, pending, value, optionIndex = null) => {
    const option = Number.isInteger(optionIndex) ? pending.options?.[optionIndex] : null;
    // An accepted recommendation ("Yes, add these") is saved as what it adds.
    const acceptedItems = pending.kind === "recommendation" && optionIndex === 0 && Array.isArray(pending.items) && pending.items.length ? pending.items.join(", ") : null;
    const answerText = clamp(acceptedItems || option?.title || value || "", 300);
    const changes = {
      topics: { ...(ctx.brief.topics || {}), [pending.topic]: { q: pending.text, a: answerText, at: new Date(now()).toISOString(), svc: primaryKey(ctx) } },
      asked: uniq([...(ctx.brief.asked || []), pending.topic]),
      pending: null,
      invalidCount: 0,
    };
    if (pending.kind === "recommendation") {
      changes.recommendation = { text: pending.text, items: pending.items || [], accepted: optionIndex === 0 ? true : Number.isInteger(optionIndex) ? false : null };
    }
    setBrief(ctx, changes);
  };

  /** Step 3: inspiration (skipped quietly when nothing good was found; SEO asks for the site link). */
  const inspirationStep = async (ctx, prefix = null) => {
    setStage(ctx, STAGES.INSPIRATION);
    const b = ctx.brief;
    const language = L(ctx);
    const service = primaryKey(ctx);
    if (NO_INSPIRATION_SERVICES.includes(service)) {
      // Lead generation, support, CRM/ERP, automation, voice agents: the look is not the point.
      setBrief(ctx, { inspiration: { links: [], chosen: null, skipped: true, source: "not_needed" } });
      return advance(ctx, { prefix });
    }
    if (service === "seo") {
      if (b.websiteUrl) {
        setBrief(ctx, { inspiration: { links: [], chosen: null, skipped: true } });
        return advance(ctx, { prefix });
      }
      setBrief(ctx, { inspiration: { links: [], chosen: null, skipped: true, awaitingLink: true } });
      return sendSeoLink(ctx, prefix);
    }
    const config = await getSetting("inspiration", { enabled: true });
    let found = null;
    if (config.enabled !== false && typeof inspiration?.find === "function") {
      typing(ctx);
      try {
        found = await inspiration.find(inspirationInput(ctx));
      } catch (error) {
        logger.warn?.("[WhatsApp Sales] inspiration failed:", error?.message || error);
      }
    }
    const links = (Array.isArray(found?.links) ? found.links : []).filter((link) => /^https:\/\//i.test(String(link?.url || ""))).slice(0, 3);
    if (!links.length) {
      setBrief(ctx, { inspiration: { links: [], chosen: null, skipped: true, source: found?.source || "none" } });
      return advance(ctx, { prefix });
    }
    const clean = links.map((link) => ({ url: String(link.url), title: clamp(link.title, 80), line: clamp(link.line || link.title, 90) }));
    setBrief(ctx, { inspiration: { links: clean, chosen: null, skipped: false, answered: false, source: found?.source || "web" } });
    const intro = found?.intro && typeof found.intro === "string" ? clamp(found.intro, 300) : t("inspiration_intro", language, { business: businessWord(ctx) });
    const body = [prefix, intro, clean.map((link, i) => `${i + 1}. ${link.line} ${link.url}`).join("\n")];
    await say(ctx, buildText(join(...body)), { kind: "inspiration" });
    return sendStyle(ctx);
  };

  const briefText = (b) =>
    [
      b.serviceText, b.businessText, ...(b.notes || []), ...Object.values(b.topics || {}).map((entry) => entry?.a),
      b.recommendation?.accepted ? (b.recommendation.items || []).join(", ") : null,
      ...(Array.isArray(b.answers) ? b.answers.map((entry) => entry?.a) : []), // a Bot Control lead's answers
    ]
      .filter(Boolean)
      .join(". ");

  const noPrice = async (ctx) => {
    const language = L(ctx);
    await say(ctx, buildButtons({ body: local("no_price", language), buttons: [talkButton(language)] }));
    if (await onceEvent(ctx.lead.id, "no_price_alert")) await alertTeam(ctx, "WhatsApp lead needs a custom price", briefText(ctx.brief));
  };

  /** Step 4: price-table row → recommended budget + Basic / Recommended (or one plan for 2 services). */
  const optionsStep = async (ctx, prefix = null) => {
    setStage(ctx, STAGES.OPTIONS);
    const b = ctx.brief;
    const keys = b.services || [];
    const first = serviceDef(keys[0]);
    if (!first?.priceService || typeof pricing?.pickRow !== "function" || typeof pricing?.buildOptions !== "function") return noPrice(ctx);
    const table = await priceTable();
    const text = briefText(b);
    let row = null;
    let options = null;
    try {
      row = pricing.pickRow(table, { service: first.key, brief: b, text });
      const second = serviceDef(keys[1]);
      const row2 = second?.priceService ? pricing.pickRow(table, { service: second.key, brief: b, text }) : null;
      if (row) options = pricing.buildOptions(table, { row, budget: Number(b.budget) > 0 ? Number(b.budget) : null, rows2: row2 ? [{ service: second.key, row: row2 }] : null });
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] pricing failed:", error?.message || error);
    }
    const usable = options && ((options.basic?.price > 0 && options.recommended?.price > 0) || Number(options.total) > 0);
    if (!row || !usable) return noPrice(ctx);
    // Ads rows: "Ad spend is paid by you directly to Meta or Google." with the proposal (row checkbox, default on).
    setLead(ctx, { options: { ...options, adSpendNote: adSpendNoteOf(row) } });
    setBrief(ctx, { scenarioId: row.id });
    let includes = null;
    if (!(Array.isArray(options.parts) && options.parts.length) && typeof responder?.describeOptions === "function") {
      typing(ctx);
      try {
        includes = await responder.describeOptions({ brief: b, options, language: L(ctx), row });
      } catch (error) {
        logger.warn?.("[WhatsApp Sales] describeOptions failed:", error?.message || error);
      }
    }
    setBrief(ctx, { optionTexts: { basic: includes?.basic ? clamp(includes.basic, 200) : null, recommended: includes?.recommended ? clamp(includes.recommended, 200) : null } });
    return sendOptions(ctx, prefix);
  };

  /** The name the proposal is in (name rule): a real-looking WhatsApp/account name or the one typed. */
  const proposalName = (ctx) => {
    const lead = ctx.lead;
    if (ctx.brief.nameConfirmed && lead.displayName) return lead.displayName;
    if (looksReal(lead.displayName)) return lead.displayName;
    const accountName = ctx.turn?.user?.fullName;
    if (looksReal(accountName)) return accountName;
    return null;
  };
  const needsName = (ctx) => !proposalName(ctx) && !ctx.brief.nameAsked;

  const chooseOption = async (ctx, action) => {
    const o = ctx.lead.options;
    if (!o || !PRE_PROPOSAL.has(ctx.lead.stage)) return askStep(ctx);
    const price =
      action === "basic" ? o.basic?.price : action === "recommended" ? o.recommended?.price : action === "smaller" ? o.smaller?.price : action === "combo" ? o.total : null;
    if (!(Number(price) > 0)) return sendOptions(ctx);
    setLead(ctx, { chosenOption: action, amount: Math.round(Number(price)) });
    salesStep(ctx, "option_picked", { option: action });
    return advance(ctx);
  };

  const summaryText = (ctx) => {
    const b = ctx.brief;
    const language = L(ctx);
    const o = ctx.lead.options || {};
    const amount = Number(ctx.lead.amount) || 0;
    const service = (b.services || []).map((key) => (key === "other" && b.serviceText ? clamp(b.serviceText, 60) : svcName(key, language))).join(" + ");
    const who = uniq([clamp(b.businessName, 60), businessWord(ctx), clamp(b.city, 40)]).join(", ");
    const answered = currentTopics(b).map(([, entry]) => clamp(entry?.a, 60)).filter(Boolean).slice(0, 5);
    const style = b.inspiration?.chosen ? lbl("style", language, { n: b.inspiration.chosen }) : null;
    const chosen = ctx.lead.chosenOption;
    const choice =
      chosen === "basic"
        ? lbl("basic", language, { price: rupees(amount, language) })
        : chosen === "recommended"
          ? lbl("recommended", language, { price: rupees(amount, language) })
          : chosen === "smaller" && o.smaller
            ? `${clamp(o.smaller.scenario, 60)}: ${rupees(amount, language)}`
            : chosen === "combo"
              ? comboTotalText(o, language)
              : rupees(amount, language);
    const upper = (text) => String(text || "").replace(/^\p{Ll}/u, (c) => c.toUpperCase());
    // "• Website: Sweet Crumbs, bakery, Delhi" (sales.summary; empty lines are left out).
    return salesText(botT(), "sales.summary", language, { service: upper(service), business: who ? upper(who) : "", details: answered.join(", "), style: style || "", choice });
  };

  /** The account and the DRAFT project with the template proposal (no messages: the caller sends them). */
  const saveProposal = async (ctx, { amount, clientName }) => {
    const lead = ctx.lead;
    const b = ctx.brief;
    let user = await resolveUser(ctx);
    if (!user) {
      const created = await platform.createWhatsappUser({ phone: lead.phone, fullName: clientName || clamp(b.businessName, 120) || undefined, role: "CLIENT" });
      user = created?.user || null;
    }
    if (!user?.id) throw new Error("account not created");
    const flow = await flowSettings();
    // round 6 (R5): the chosen price row: "What's Included" is its own list plus what the client said.
    const table = lead.options?.rowId ? await priceTable() : null;
    const row = table ? (typeof pricing?.findRow === "function" ? pricing.findRow(table, lead.options.rowId) : null) || (table.rows || []).find((entry) => entry?.id === lead.options.rowId) || null : null;
    const { markdown, draft } = buildProposal({
      brief: b,
      options: lead.options,
      chosenOption: lead.chosenOption,
      amount,
      clientName: clientName || (looksReal(user.fullName) ? user.fullName : null),
      includes: b.optionTexts,
      row, // round 6 (R5)
      installments: pricing?.installments,
      rounds: await changeRounds(),
      plan: await planLine(ctx, "en"),
      adSpendText: lead.options?.adSpendNote ? local("ad_spend", "en") : null,
      paymentPlan: await planOf(ctx),
    });
    const project = await platform.createProjectFromDraft({ user, draft, markdown, status: flow.marketplacePublic ? "OPEN" : "DRAFT" });
    if (!project?.id) throw new Error("project not created");
    return { user, project };
  };

  /** The error message with [Try again] (ws_retry: the same step again) [Talk to a human], and a team alert. */
  const failedStep = async (ctx, subject, error) => {
    const language = L(ctx);
    const code = String(error?.code || "");
    logger.error?.(`[WhatsApp Sales] ${subject}${code ? ` (${code})` : ""}:`, error?.message || error);
    await say(ctx, buildButtons({ body: local("error", language), buttons: [{ id: buttonId(BTN.RETRY), title: lbl("try_again", language) }, talkButton(language)] }));
    await alertTeam(ctx, subject, code === "TIMEOUT" ? `Took longer than ${Math.round(stepTimeoutMs / 1000)} s` : String(error?.message || error));
  };

  /** Step 5: summary, silent account, DRAFT project with the template proposal, 20% pay link. */
  const proposalStep = async (ctx) => {
    const lead = ctx.lead;
    if (lead.projectId && stageIndex(lead.stage) >= stageIndex(STAGES.PROPOSAL)) return askStep(ctx);
    const amount = Math.round(Number(lead.amount) || 0);
    if (!amount || !lead.chosenOption) return optionsStep(ctx);
    const jobKey = `${lead.chosenOption}:${amount}`;
    if (ctx.brief.summaryFor !== jobKey) {
      await say(ctx, buildText(summaryText(ctx)), { kind: "free" });
      setBrief(ctx, { summaryFor: jobKey });
    }
    typing(ctx);
    let project = null;
    let user = null;
    try {
      const clientName = proposalName(ctx);
      // A save that timed out but finished later is used again (never a second project).
      let job = proposalJobs.get(lead.id);
      if (!job || job.key !== jobKey || job.failed) {
        job = { key: jobKey, promise: saveProposal(ctx, { amount, clientName }) };
        job.promise.catch(() => {
          job.failed = true;
        });
        proposalJobs.set(lead.id, job);
      }
      ({ user, project } = await withDeadline(job.promise, stepTimeoutMs, "saving the proposal"));
      proposalJobs.delete(lead.id);
      attachUser(ctx, user);
      setLead(ctx, { projectId: project.id, userId: user.id, ...(clientName ? { displayName: clamp(clientName, 120) } : {}) });
      setStage(ctx, STAGES.PROPOSAL);
      if (ctx.turn?.session) ctx.turn.session.lastProjectId = project.id;
      await persist(ctx);
    } catch (error) {
      if (error?.code !== "TIMEOUT") proposalJobs.delete(lead.id);
      await failedStep(ctx, "WhatsApp proposal could not be saved", error);
      return;
    }

    const { link, linkError } = await createPayLink(ctx, { user, project, amount });
    await sendPayStep(ctx, { amount, project, link, linkError });
  };

  /** The 20% pay link for a saved proposal; never throws (a failure gives linkError: TIMEOUT, RAZORPAY_ERROR, ...). */
  const createPayLink = async (ctx, { user, project, amount }) => {
    if (typeof payments?.createLink !== "function") return { link: null, linkError: "NO_PAYMENTS" };
    try {
      const link = await withDeadline(() => payments.createLink({ lead: leadView(ctx), user, project, clientPrice: amount }), stepTimeoutMs, "creating the pay link");
      return { link, linkError: null };
    } catch (error) {
      // RAZORPAY_NOT_CONFIGURED / RAZORPAY_ERROR / TIMEOUT / ...: no pay link this time.
      const linkError = String(error?.code || "ERROR");
      logger.warn?.(`[WhatsApp Sales] pay link failed (${linkError}):`, error?.message || error);
      return { link: null, linkError };
    }
  };

  /**
   * The proposal message with the pay button (body: the other engine's own words, else "proposal"), or
   * Try again / "our team will send it" + a team alert; then the proposal buttons, Meta LeadSubmitted and
   * the ₹30,000+ alert.
   */
  const sendPayStep = async (ctx, { amount, project, link, linkError, body = null, payButton = null }) => {
    const language = L(ctx);
    const rate = Number(ctx.lead.options?.gstRate) || GST_RATE;
    const rows = installmentRows(amount, { gstRate: rate, installments: pricing?.installments });
    // round 4 (B1): the amounts of the project's own plan (its percentages) are allowed too.
    const plan = await planOf(ctx);
    const ownRows = plan ? planRows(amount, plan, rate) : [];
    const payTotal = Number(link?.amounts?.total) || ownRows[0]?.total || rows[0].total;
    const allowedPrices = [amount, payTotal, ...[...rows, ...ownRows].flatMap((row) => [row.base, row.gst, row.total])];
    // round 4 (B1): Admin → Sales Bot → Links: reviews/samples only when asked (default), and nothing after
    // the pay message unless "Send 'Any questions?' after the payment link" is on.
    const links = await getSetting("links", { onlyWhenAsked: true, afterPayQuestion: false });
    const payLabel = typeof payButton === "string" && payButton.trim() ? fill(payButton.trim(), { amount: rupees(payTotal, language) }) : t("pay_button", language, { amount: rupees(payTotal, language) });
    // The other engine's own words already carry its plan; ours get the plan line and, for ads, the ad spend line.
    const ownText = async () =>
      join(t("proposal", language, { total: rupees(amount, language), plan: await planLine(ctx, language) }), ctx.lead.options?.adSpendNote ? local("ad_spend", language) : null);
    const theirs = typeof body === "string" && body.trim() ? body.trim() : null;
    // The other engine's words are its own (its plan and percentages): never changed here.
    if (theirs) (ctx.planLines = ctx.planLines || new Set()).add(theirs);
    const proposalText = theirs || (await ownText());
    if (links.onlyWhenAsked === false) await sendTrustLinks(ctx, project);
    if (link?.shortUrl) {
      await say(ctx, buildCtaUrl({ body: proposalText, displayText: payLabel, url: link.shortUrl }), {
        kind: "free",
        allowedPrices,
      });
    } else if (RETRYABLE_LINK_ERRORS.has(linkError || "ERROR")) {
      // It may work in a moment (a timeout, Razorpay down): Try again makes the link (ws_retrypay).
      await say(ctx, buildText(proposalText), { kind: "free", allowedPrices });
      await say(
        ctx,
        buildButtons({
          body: local("pay_link_retry", language),
          buttons: [
            { id: buttonId(BTN.RETRY_PAY), title: lbl("try_again", language) },
            { id: buttonId(BTN.VIEW_PROPOSAL), title: lbl("view_proposal", language) },
            talkButton(language),
          ],
        })
      );
      await alertTeam(ctx, "WhatsApp pay link could not be created", `Project ${project.id}, amount ${amount}, reason ${linkError || "no_link"}`);
    } else {
      // No pay link (Razorpay not set up, ...): tell the lead kindly, offer Talk to a human, alert the team.
      await say(ctx, buildText(join(proposalText, local("pay_link_later", language))), { kind: "free", allowedPrices });
      await alertTeam(ctx, "WhatsApp pay link could not be created", `Project ${project.id}, amount ${amount}, reason ${linkError || "no_link"}`);
    }
    // No link (not set up): [Talk to a human] [View proposal] always; after a link only when the admin wants it.
    if (link?.shortUrl ? links.afterPayQuestion === true : !RETRYABLE_LINK_ERRORS.has(linkError || "ERROR")) await sendProposalButtons(ctx);
    // After the replies: Meta LeadSubmitted and the ₹30,000+ alert (both never throw by contract).
    await Promise.allSettled([
      Promise.resolve().then(() => metaEvents?.sendLeadSubmitted?.({ lead: leadView(ctx), project })),
      Promise.resolve().then(() => handoff?.alertHighValue?.({ lead: leadView(ctx), project, amount })),
    ]);
  };

  /**
   * Once per project, before the payment link: the reviews link and this service's sample work (Admin →
   * Sales Bot → Links). Nothing when neither is set.
   */
  const sendTrustLinks = async (ctx, project, { asked = false } = {}) => {
    try {
      const projectId = project?.id || ctx.lead.projectId || null;
      if (!asked && (!projectId || ctx.brief.trustLinksFor === projectId)) return false;
      const links = await getSetting("links", { reviewsUrl: "", samples: {} });
      const priceService = ctx.lead.options?.service || serviceDef(primaryKey(ctx))?.priceService || null;
      const samples = (Array.isArray(links.samples?.[priceService]) ? links.samples[priceService] : [])
        .filter((sample) => /^https:\/\//i.test(String(sample?.url || "")))
        .slice(0, 3);
      const reviews = /^https:\/\//i.test(String(links.reviewsUrl || "")) ? String(links.reviewsUrl) : "";
      if (!reviews && !samples.length) return false;
      const language = L(ctx);
      const lines = [
        local("trust_intro", language),
        reviews ? local("trust_reviews", language, { link: reviews }) : null,
        ...samples.map((sample) => local("trust_sample", language, { title: clamp(String(sample.title || ""), 60), link: String(sample.url) })),
      ].filter(Boolean);
      if (projectId) setBrief(ctx, { trustLinksFor: projectId });
      await say(ctx, buildText(lines.join("\n")), { kind: "free" });
      return true;
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] trust links not sent:", error?.message || error);
      return false;
    }
  };

  // ---------------------------------------------------------------- buttons after the proposal
  /** ws_view → the proposal page (project page once hired); ws_project → /client/project/<id>. */
  const viewLink = async (ctx, kind) => {
    const language = L(ctx);
    const projectId = ctx.lead.projectId;
    if (!projectId) return askStep(ctx);
    const user = await resolveUser(ctx);
    const path = kind === "project" ? `/client/project/${encodeURIComponent(projectId)}` : projectPagePathFor(await getProject(projectId), projectId);
    const url = magicLink(ctx, user, path) || absolute(path);
    return say(
      ctx,
      buildCtaUrl({
        body: local(kind === "project" ? "open_project" : "open_proposal", language),
        displayText: lbl(kind === "project" ? "view_project" : "view_proposal", language),
        url,
      })
    );
  };

  // round 5 (P3): `fields` = AI PM Control → Rules → "What an expert card shows" (the name always shows).
  const expertCard = (card, language, fields = EXPERT_CARD_FIELDS) => {
    const show = new Set(Array.isArray(fields) ? fields : EXPERT_CARD_FIELDS);
    const reviews = Number(card.reviewCount) || 0;
    const reviewWords = reviews === 1 ? local("card_review", language) : local("card_reviews", language, { n: String(reviews) });
    const rating = Number(card.rating) > 0 ? local("card_rating", language, { rating: Number(card.rating).toFixed(1), reviews: reviewWords }) : local("card_new", language);
    const links = show.has("PAST_WORK") ? (Array.isArray(card.links) ? card.links : []).filter((link) => link?.url).slice(0, 2) : [];
    const body = [
      `*${clamp(card.name, 60)}*`,
      show.has("HEADLINE") && card.headline ? clamp(card.headline, 60) : null,
      show.has("RATING") ? rating : null,
      !show.has("PROJECTS") ? null : Number(card.projectsDone) > 1 ? local("card_projects", language, { n: String(Number(card.projectsDone)) }) : Number(card.projectsDone) === 1 ? local("card_project", language) : null,
      ...links.map((link) => `${link.title ? `${clamp(link.title, 40)}: ` : ""}${link.url}`),
      show.has("DELIVERY") && card.deliveryTime ? local("card_delivery", language, { time: clamp(card.deliveryTime, 40) }) : null,
    ]
      .filter(Boolean)
      .join("\n");
    return buildButtons({ body, buttons: [{ id: buttonId(BTN.SEND_REQUEST, card.freelancerId), title: lbl("send_request", language) }], image: show.has("PHOTO") ? card.photoUrl || null : null });
  };

  // round 5 (P3): the matched expert cards of a lead, in a turn or out of one (right after the payment).
  const topCards = async (lead, brief) => {
    if (typeof experts?.top !== "function" || !lead?.projectId) return [];
    const limit = await expertCardCount();
    try {
      const cards = await experts.top({
        projectId: lead.projectId,
        service: brief?.services?.[0] || null,
        business: brief?.business,
        businessText: brief?.businessText || null,
        amount: Number(lead.amount) || null,
        limit,
        excludeIds: brief?.sentIds || [],
      });
      return (Array.isArray(cards) ? cards : []).filter((card) => card?.freelancerId).slice(0, limit);
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] experts.top failed:", error?.message || error);
      return [];
    }
  };

  /** Step 7: the top expert cards (Expert rules: 3 by default, at most 5) + [Let us choose] (round 5, P3). */
  const showExperts = async (ctx) => {
    const language = L(ctx);
    if (!ctx.lead.projectId) return askStep(ctx);
    if (stageIndex(ctx.lead.stage) < stageIndex(STAGES.PAID)) {
      await say(ctx, buildText(t("trust.experts_before_pay", language)), { kind: "answer" });
      return askStep(ctx);
    }
    typing(ctx);
    const cards = await topCards(ctx.lead, ctx.brief);
    if (!cards.length) {
      await say(ctx, buildButtons({ body: t("still_finding", language), buttons: [talkButton(language)] }), { kind: "free" });
      if (await onceEvent(ctx.lead.id, "no_experts_alert")) await alertTeam(ctx, "No experts found for a paid WhatsApp lead", briefText(ctx.brief));
      return;
    }
    const { cardFields } = await startRules();
    setBrief(ctx, { expertIds: cards.map((card) => String(card.freelancerId)) });
    // round 5 (P3): the AI's choice timer runs from the first time the client sees the cards.
    if (!ctx.brief.autoChoose?.offeredAt && !(ctx.brief.sentIds || []).length) setBrief(ctx, { autoChoose: { offeredAt: new Date(now()).toISOString() } });
    if (stageIndex(ctx.lead.stage) < stageIndex(STAGES.EXPERTS)) setStage(ctx, STAGES.EXPERTS);
    for (const card of cards) await say(ctx, expertCard(card, language, cardFields), { kind: "free" });
    return sendExpertsFooter(ctx);
  };

  /**
   * round 5 (P3): sends the requests (experts.sendRequests) and updates the brief and the stage; no message.
   * → { sent: [ids], all: [ids], result } (sent empty = nothing went out).
   */
  const requestExperts = async (ctx, fresh) => {
    const already = new Set(ctx.brief.sentIds || []);
    const user = await resolveUser(ctx);
    let result = null;
    if (typeof experts?.sendRequests === "function" && user) {
      try {
        result = await experts.sendRequests({ user, projectId: ctx.lead.projectId, freelancerIds: fresh });
      } catch (error) {
        logger.warn?.("[WhatsApp Sales] sendRequests failed:", error?.message || error);
      }
    }
    // An expert already invited counts as sent (a double tap, or the same expert again).
    const sent = [
      ...(Array.isArray(result?.sent) ? result.sent : []),
      ...(Array.isArray(result?.skipped) ? result.skipped.filter((entry) => entry?.reason === "already_invited") : []),
    ]
      .map((entry) => String(entry?.freelancerId || ""))
      .filter(Boolean);
    if (!sent.length) return { sent: [], all: [...already], result };
    const all = uniq([...already, ...sent]);
    setBrief(ctx, { sentIds: all });
    if (!ctx.lead.requestsSentAt) setLead(ctx, { requestsSentAt: new Date(now()) });
    if (stageIndex(ctx.lead.stage) < stageIndex(STAGES.SENT)) setStage(ctx, STAGES.SENT);
    return { sent, all, result };
  };

  const sendRequests = async (ctx, ids, { text = null } = {}) => {
    const language = L(ctx);
    const already = new Set(ctx.brief.sentIds || []);
    const fresh = uniq(ids.map((id) => String(id || "").trim())).filter((id) => id && !already.has(id));
    if (!ctx.lead.projectId) return askStep(ctx);
    if (!fresh.length) {
      if (already.size) return say(ctx, buildText(t("experts_sent", language, { count: already.size })));
      return showExperts(ctx);
    }
    const { sent, all, result } = await requestExperts(ctx, fresh);
    if (!sent.length) {
      await say(ctx, buildButtons({ body: local("request_failed", language), buttons: [talkButton(language)] }));
      await alertTeam(ctx, "WhatsApp expert request failed", JSON.stringify(result?.skipped || []).slice(0, 500));
      return;
    }
    await say(ctx, buildText(typeof text === "function" ? text(all.length) : t("experts_sent", language, { count: all.length })), { kind: "free" });
    return maybeOfferAddOn(ctx);
  };

  /**
   * round 5 (P3): "Let us choose for you": the requests go to the best matches the client was shown (the
   * cards not sent yet, else fresh matches), at most MAX_CHOSEN_REQUESTS.
   */
  const chooseFor = async (lead, brief) => {
    const sent = new Set(brief?.sentIds || []);
    const shown = (Array.isArray(brief?.expertIds) ? brief.expertIds : []).map(String).filter((id) => id && !sent.has(id));
    if (shown.length) return shown.slice(0, MAX_CHOSEN_REQUESTS);
    return (await topCards(lead, brief)).map((card) => String(card.freelancerId)).slice(0, MAX_CHOSEN_REQUESTS);
  };
  const chooseForMe = async (ctx) => {
    const language = L(ctx);
    if (!ctx.lead.projectId || stageIndex(ctx.lead.stage) < stageIndex(STAGES.PAID)) return askStep(ctx);
    if ((ctx.brief.sentIds || []).length) return sendSentStatus(ctx);
    const ids = await chooseFor(ctx.lead, ctx.brief);
    if (!ids.length) {
      await say(ctx, buildButtons({ body: t("still_finding", language), buttons: [talkButton(language)] }), { kind: "free" });
      if (await onceEvent(ctx.lead.id, "no_experts_alert")) await alertTeam(ctx, "No experts found for a paid WhatsApp lead", briefText(ctx.brief));
      return;
    }
    setBrief(ctx, { autoChoose: { ...(ctx.brief.autoChoose || {}), doneAt: new Date(now()).toISOString(), how: "client_tap" } });
    void onceEvent(ctx.lead.id, "chosen_for_client", { how: "client_tap", count: ids.length });
    return sendRequests(ctx, ids, { text: (count) => local("chosen_for_you", language, { count: String(count) }) });
  };

  /** One gentle add-on, only after the 20% is paid, at a calm moment, never again. */
  const maybeOfferAddOn = async (ctx) => {
    if (ctx.lead.addOnOfferedAt || stageIndex(ctx.lead.stage) < stageIndex(STAGES.PAID)) return;
    const config = await getSetting("add_ons", { enabled: true, offers: {} });
    const offer = config.enabled === false ? null : config.offers?.[primaryKey(ctx)];
    if (!offer?.service || !(Number(offer.fromPrice) > 0) || (ctx.brief.services || []).includes(offer.service)) return;
    const language = L(ctx);
    setLead(ctx, { addOnOfferedAt: new Date(now()) });
    setBrief(ctx, { addOn: { service: offer.service, fromPrice: Number(offer.fromPrice) } });
    await say(
      ctx,
      buildButtons({
        body: t("addon", language, { service: svcName(offer.service, language), price: rupees(offer.fromPrice, language) }),
        buttons: [
          { id: buttonId(BTN.ADD_ON, "yes"), title: lbl("add_it", language) },
          { id: buttonId(BTN.ADD_ON, "no"), title: lbl("no_thanks", language) },
        ],
      }),
      { kind: "free", allowedPrices: [Number(offer.fromPrice)] }
    );
  };

  const addOnAnswer = async (ctx, choice) => {
    const language = L(ctx);
    if (!ctx.brief.addOn || !(await onceEvent(ctx.lead.id, "addon_answer", { choice }))) return askStep(ctx);
    if (choice === "yes") {
      const offer = ctx.brief.addOn || {};
      await say(ctx, buildText(local("addon_yes", language)));
      await alertTeam(ctx, "WhatsApp lead wants an add-on", `${offer.service || "add-on"} from ₹${offer.fromPrice || "?"}`);
      return;
    }
    return say(ctx, buildText(local("ok", language)));
  };

  /** ws_hire: acceptance.hire() sends the confirmation itself; only failures are answered here. */
  const hire = async (ctx, proposalId) => {
    const language = L(ctx);
    if (!proposalId) return askStep(ctx);
    let result = { ok: false, reason: "unavailable" };
    if (typeof acceptance?.hire === "function") {
      try {
        result = (await acceptance.hire({ lead: leadView(ctx), user: await resolveUser(ctx), proposalId, source: "button" })) || result;
      } catch (error) {
        logger.warn?.("[WhatsApp Sales] hire failed:", error?.message || error);
        result = { ok: false, reason: "error" };
      }
    }
    if (result.ok === false) {
      await say(ctx, buildButtons({ body: local("hire_failed", language), buttons: [talkButton(language)] }));
      if (result.reason !== "already_hired") await alertTeam(ctx, "WhatsApp hire did not go through", `Proposal ${proposalId}: ${result.reason || "error"}`);
    }
    // The acceptance handler moves the stage itself (hired); keep our copy in step so we don't overwrite it.
    const fresh = await Promise.resolve(leadStore.getById(ctx.lead.id)).catch(() => null);
    if (fresh?.stage && !ctx.patch.stage) ctx.lead.stage = fresh.stage;
  };

  /**
   * The pay link again: the open one (createLink gives back a fresh open link of the same amount), or a
   * new one after a failed/expired payment (one retry per chain). false when there is nothing to send
   * (no project, no payments, already paid); true when a message went out (the link, or Try again).
   */
  const sendPayLinkAgain = async (ctx) => {
    const language = L(ctx);
    if (!ctx.lead.projectId || typeof payments?.createLink !== "function") return false;
    if (stageIndex(ctx.lead.stage) >= stageIndex(STAGES.PAID)) return false;
    try {
      const latest = typeof payments.latestForProject === "function" ? await payments.latestForProject(ctx.lead.projectId) : null;
      if (latest && PAID_STATUSES.has(String(latest.status))) return false;
      // The team cancelled this link (WhatsApp Inbox → Cancel link): no new one from the bot, the team sends it.
      if (latest && String(latest.status) === "CANCELLED" && latest.notes && typeof latest.notes === "object" && latest.notes.cancelledByAdmin) {
        await say(ctx, buildButtons({ body: local("pay_link_later", language), buttons: [talkButton(language)] }));
        await alertTeam(ctx, "Client asked for a payment link the team cancelled", `Project ${ctx.lead.projectId}: send a new link from the WhatsApp Inbox (Resend link) if it should be paid.`);
        return true;
      }
      const failedBefore = Boolean(latest && RETRYABLE_STATUSES.has(String(latest.status)));
      const retryOf = failedBefore ? latest.id : null;
      const user = await resolveUser(ctx);
      const project = await getProject(ctx.lead.projectId);
      const link = await withDeadline(() => payments.createLink({ lead: leadView(ctx), user, project, clientPrice: ctx.lead.amount, retryOf }), stepTimeoutMs, "creating the pay link");
      if (!link?.shortUrl) throw new Error("no link");
      const total = Number(link.amounts?.total) || 0;
      // "Didn't go through" only after a payment really failed; a link that was never made is just ready now.
      const message = failedBefore
        ? buildCtaUrl({ body: t("pay_failed", language), displayText: lbl("try_again", language), url: link.shortUrl })
        : buildCtaUrl({ body: local("pay_link_ready", language), displayText: t("pay_button", language, { amount: rupees(total || ctx.lead.amount, language) }), url: link.shortUrl });
      await say(ctx, message, { allowedPrices: [total] });
      return true;
    } catch (error) {
      const code = String(error?.code || "ERROR");
      logger.warn?.("[WhatsApp Sales] retry link failed:", code, error?.message || "");
      if (RETRYABLE_LINK_ERRORS.has(code)) {
        await say(ctx, buildButtons({ body: local("pay_link_retry", language), buttons: [{ id: buttonId(BTN.RETRY_PAY), title: lbl("try_again", language) }, talkButton(language)] }));
      } else {
        await say(ctx, buildButtons({ body: local("hire_failed", language), buttons: [talkButton(language)] }));
      }
      if (code !== "RETRY_LIMIT") await alertTeam(ctx, "WhatsApp pay link could not be created", `Project ${ctx.lead.projectId}: ${error?.code || error?.message || error}`);
      return true;
    }
  };

  /** ws_retrypay: the pay link again, else the current step. */
  const retryPayment = async (ctx) => ((await sendPayLinkAgain(ctx)) ? undefined : askStep(ctx));

  // ---------------------------------------------------------------- "any time" intents
  /** chat: the chat to hand over instead of this flow's own (the Bot Control flow's); note: extra words for the team. */
  const talkToExpert = async (ctx, reason, { chat = null, note = null, engine = null } = {}) => {
    const language = L(ctx);
    // Funnel talk_to_human (both engines): once per project of a lead; every time for a number without one.
    const talkMark = `${ctx.lead.projectId || "none"}`;
    if (!ctx.lead.id) funnelRow(ctx.lead.phone, engine || "bot_control", "talk_to_human", null, { reason: String(reason || "") });
    else if (!ctx.brief.bot && ctx.brief.talkFunnelFor !== talkMark) {
      setBrief(ctx, { talkFunnelFor: talkMark });
      funnelRow(ctx.lead.phone, engineOf(leadView(ctx)), "talk_to_human", primaryKey(ctx), { reason: String(reason || "") });
    }
    const project = await getProject(ctx.lead.projectId);
    const handOver = Array.isArray(chat) && chat.length ? chat : recentChat(ctx);
    let url = null;
    let outsideHours = null;
    if (typeof handoff?.talkToExpert === "function") {
      try {
        // The person who takes over gets the recent chat; a slow alert never holds the reply.
        const result = await withDeadline(
          () => handoff.talkToExpert({ lead: leadView(ctx), project, user: ctx.turn?.user || null, reason, chat: handOver, ...(note ? { note } : {}) }),
          Math.min(HANDOFF_TIMEOUT_MS, stepTimeoutMs),
          "talk to a human"
        );
        url = result?.url || null;
        outsideHours = typeof result?.outsideHours === "boolean" ? result.outsideHours : null;
      } catch (error) {
        logger.warn?.("[WhatsApp Sales] talkToExpert failed:", error?.message || error);
      }
    }
    if (!url) {
      const talk = await talkSettings();
      const b = ctx.brief;
      const prefill = t("talk_prefill", language, {
        id: ctx.lead.projectId ? String(ctx.lead.projectId).slice(-6).toUpperCase() : "-",
        business: clamp(b.businessName, 60) || businessWord(ctx),
        service: svcName(primaryKey(ctx), language),
        amount: ctx.lead.amount ? rupees(ctx.lead.amount, language) : "",
      });
      url = `https://wa.me/${digits(talk.number || DEFAULT_TALK_TO_EXPERT_NUMBER)}?text=${encodeURIComponent(prefill)}`;
      if (ctx.lead.id) setLead(ctx, { talkToExpertAt: new Date(now()) });
    }
    if (outsideHours === null) outsideHours = typeof handoff?.isBusinessHours === "function" ? !handoff.isBusinessHours(new Date(now())) : !fallbackBusinessHours(now());
    const body = [t("talk_reply", language), outsideHours ? t("after_hours", language) : null].filter(Boolean).join("\n");
    return say(ctx, buildCtaUrl({ body, displayText: lbl("talk", language), url }), { kind: "free" });
  };

  const rangeText = (key, range, language) => {
    const services = svcName(key, language, { plural: true });
    const low = priceText(range.low, range.unit, language);
    if (Number(range.high) > Number(range.low) || range.openEnded) {
      let high = priceText(range.high, range.unit, language);
      if (range.openEnded) {
        try {
          high = typeof pricing?.formatRangeHigh === "function" ? pricing.formatRangeHigh(range, language) : `${rupees(range.high, language)}+`;
        } catch {
          high = `${rupees(range.high, language)}+`;
        }
      }
      return t("price_range", language, { services, low, high });
    }
    return t("price_from", language, { services, low });
  };

  /** "How much?" at any step: the service's whole range from the price table, then the same step. */
  const priceAnswer = async (ctx, result) => {
    const language = L(ctx);
    const table = await priceTable();
    const asked = (result.fields?.services || []).find((key) => serviceDef(key)?.priceService) || (serviceDef(primaryKey(ctx))?.priceService ? primaryKey(ctx) : null);
    const keys = asked ? [asked] : ["website", "logo"];
    const lines = [];
    const prices = [];
    for (const key of keys) {
      let range = null;
      try {
        range = typeof pricing?.serviceRange === "function" ? pricing.serviceRange(table, key) : null;
      } catch {
        range = null;
      }
      if (!range || !(Number(range.low) > 0)) continue;
      lines.push(rangeText(key, range, language));
      prices.push(range.low, range.high);
    }
    if (!lines.length) {
      await say(ctx, buildButtons({ body: local("no_price", language), buttons: [talkButton(language)] }));
      return;
    }
    await say(ctx, buildText(lines.join(" ")), { kind: "answer", allowedPrices: prices });
    salesStep(ctx, "price_shown", { via: "asked" });
    return askStep(ctx);
  };

  /** "Can you do it for less?": a smaller scope at their number, never a plain discount. */
  const discount = async (ctx, result, text) => {
    const language = L(ctx);
    const o = ctx.lead.options;
    if (!o) {
      await say(ctx, buildText(local("discount_early", language)), { kind: "answer" });
      return askStep(ctx);
    }
    if (typeof pricing?.smallerScope !== "function" || !PRE_PROPOSAL.has(ctx.lead.stage) || (Array.isArray(o.parts) && o.parts.length)) {
      // After the proposal (or for a combined plan) a smaller scope is a change of plan: our expert handles it.
      await say(ctx, buildButtons({ body: t("trust.cheaper_elsewhere", language), buttons: [talkButton(language)] }), { kind: "answer" });
      return;
    }
    const table = await priceTable();
    const row = (typeof pricing.findRow === "function" ? pricing.findRow(table, o.rowId) : null) || (table.rows || []).find((entry) => entry.id === o.rowId) || null;
    const theirs = Number(result.fields?.budget) > 0 ? Number(result.fields.budget) : extractBudget(text);
    let smaller = null;
    try {
      smaller = row ? pricing.smallerScope(table, { row, target: theirs || null }) : null;
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] smallerScope failed:", error?.message || error);
    }
    if (smaller?.price > 0 && smaller.price < Number(o.recommended?.price || Infinity)) {
      setLead(ctx, { options: { ...o, smaller, smallerOffered: true }, chosenOption: null, amount: null });
      const key = theirs ? "trust.cheaper" : "smaller_scope";
      const intro = t(key, language, { amount: rupees(smaller.price, language), scope: smaller.scenario });
      setStage(ctx, STAGES.OPTIONS);
      return say(ctx, buildButtons({ body: intro, buttons: await optionChoices(ctx) }), { kind: "answer", allowedPrices: [theirs, smaller.price] });
    }
    await say(ctx, buildText(t("trust.cheaper_elsewhere", language)), { kind: "answer" });
    return askStep(ctx);
  };

  const laterThink = async (ctx, key) => {
    setLead(ctx, { followUpsStopped: true, nextFollowUpAt: null });
    return say(ctx, buildText(t(key, L(ctx))), { kind: "answer" });
  };

  const busy = async (ctx) => {
    const language = L(ctx);
    return say(
      ctx,
      buildButtons({
        body: t("busy_q", language),
        buttons: [
          { id: buttonId(BTN.REMIND, "evening"), title: lbl("this_evening", language) },
          { id: buttonId(BTN.REMIND, "tomorrow"), title: lbl("tomorrow", language) },
          { id: buttonId(BTN.REMIND, "no"), title: lbl("no_need", language) },
        ],
      }),
      { kind: "question" }
    );
  };

  const remind = async (ctx, choice) => {
    const language = L(ctx);
    if (choice !== "evening" && choice !== "tomorrow") {
      setLead(ctx, { remindAt: null, followUpsStopped: true, nextFollowUpAt: null });
      return say(ctx, buildText(t("later", language)));
    }
    setLead(ctx, { remindAt: reminderTime(choice, now()), remindSentAt: null });
    return say(ctx, buildText(local("remind_set", language, { when: local(`when_${choice}`, language) })));
  };

  /** "not interested": no follow-ups for now. STOP (permanent: true): never again, until the agent's START. */
  const stopFollowUps = async (ctx, { permanent = false } = {}) => {
    setLead(ctx, { followUpsStopped: true, nextFollowUpAt: null, remindAt: null });
    if (permanent && !ctx.brief.optOut) {
      setBrief(ctx, { optOut: { at: new Date(now()).toISOString(), source: "sales" } });
      await Promise.resolve(leadStore.addEvent(ctx.lead.id, "opt_out", { source: "sales" })).catch(() => null);
    }
    return say(ctx, buildText(t("later", L(ctx))), { kind: "answer" });
  };

  const about = async (ctx) => {
    const language = L(ctx);
    const texts = t("about", language);
    for (const text of (Array.isArray(texts) ? texts : [texts]).filter(Boolean).slice(0, 3)) await say(ctx, buildText(text), { kind: "answer" });
    return say(ctx, buildButtons({ body: t("continue_q", language, { service: svcName(primaryKey(ctx), language) }), buttons: [continueButton(language), talkButton(language)] }), {
      kind: "question",
    });
  };

  const freelancer = async (ctx) => {
    const links = await getSetting("links", { expertSignupPath: EXPERT_SIGNUP_PATH });
    const link = absolute(String(links.expertSignupPath || EXPERT_SIGNUP_PATH));
    setLead(ctx, { stage: STAGES.STOPPED, followUpsStopped: true, nextFollowUpAt: null });
    return say(ctx, buildText(t("freelancer", L(ctx), { link })), { kind: "answer" });
  };

  const proposalLink = async (ctx, key = "proposal_link") => {
    const language = L(ctx);
    if (!ctx.lead.projectId) {
      await say(ctx, buildText(local("proposal_not_ready", language)));
      return askStep(ctx);
    }
    // A plain website link (it may be shared with a partner, so never a sign-in link).
    const link = absolute(proposalPagePath(ctx.lead.projectId));
    return say(ctx, buildText(t(key, language, { link })), { kind: "answer" });
  };

  const sideQuestion = async (ctx, result, text) => {
    const language = L(ctx);
    let reply = null;
    if (typeof responder?.answerQuestion === "function") {
      typing(ctx);
      try {
        // Fixed answers with live values: the AI PM's change rounds, the Refund Policy page.
        const vars = { rounds: String(await changeRounds()), refundLink: refundPolicyLink(), address: await companyAddress(), plan: await planLine(ctx, language) };
        reply = await responder.answerQuestion({ question: result?.question || text, lead: leadView(ctx), language, settings, vars });
      } catch (error) {
        logger.warn?.("[WhatsApp Sales] answerQuestion failed:", error?.message || error);
      }
    }
    const messages = (Array.isArray(reply?.messages) ? reply.messages : []).filter((entry) => typeof entry === "string" && entry.trim());
    if (reply && !reply.handoff && messages.length > 1) {
      // e.g. "about": 3 fixed messages, all of them.
      for (const entry of messages.slice(0, 3)) await say(ctx, buildText(entry), { kind: "answer" });
    } else if (reply?.text && !reply.handoff) {
      await say(ctx, buildText(reply.text), { kind: "answer", source: reply.key ? "fixed" : "ai" });
    } else {
      await say(ctx, buildButtons({ body: reply?.text || local("cant_answer", language), buttons: [talkButton(language)] }), { kind: "answer" });
    }
    return askStep(ctx);
  };

  const trust = async (ctx, result, text) => {
    const language = L(ctx);
    const raw = String(result.trustKey || "").trim();
    let key = /^(trust|fixed)\./.test(raw) ? raw : raw ? `trust.${raw}` : "";
    const name = key.split(".")[1] || "";
    if (name === "freelancer") return freelancer(ctx);
    if (name === "cheaper") return discount(ctx, result, text);
    if (name === "think") return laterThink(ctx, "think");
    if (name === "busy") return busy(ctx);
    if (name === "partner") return proposalLink(ctx, "partner");
    if (name === "details_pdf") return proposalLink(ctx, "proposal_link");
    if (name === "call_first") return talkToExpert(ctx, "typed");
    const vars = {};
    const table = await priceTable();
    // round 4 (B1): asked for past work / samples: the reviews link and this service's samples, when set.
    if (name === "past_work" && (await sendTrustLinks(ctx, null, { asked: true }))) return askStep(ctx);
    if (name === "reviews") {
      const links = await getSetting("links", { reviewsUrl: "" });
      if (links.reviewsUrl) vars.link = links.reviewsUrl;
      else key = "trust.past_work"; // never share a reviews link that is not set
    }
    if (name === "fast") {
      vars.service = svcName(primaryKey(ctx), language);
      vars.time = ctx.lead.options?.time || (table.rows || []).find((row) => row.service === serviceDef(primaryKey(ctx))?.priceService)?.time || "";
    }
    if (name === "improve_site") {
      const row = (table.rows || []).find((entry) => entry.id === "web_redesign");
      if (row) Object.assign(vars, { low: rupees(row.low, language), high: rupees(row.high, language) });
    }
    if (name === "why_cheap") {
      const lows = (table.rows || []).map((row) => Number(row.low)).filter((n) => n > 0);
      if (lows.length) vars.low = rupees(Math.min(...lows), language);
    }
    if (name === "changes" || name === "quality") vars.rounds = String(await changeRounds());
    if (key === "fixed.refund") vars.link = refundPolicyLink();
    if (name === "pay_before") vars.plan = await planLine(ctx, language);
    if (name === "who" || name === "location") vars.address = await companyAddress();
    const answer = key ? t(key, language, vars) : "";
    const flat = Array.isArray(answer) ? answer.join("\n") : String(answer || "");
    if (!flat.trim() || /\{\w+\}/.test(flat)) return sideQuestion(ctx, result, text);
    const buttons = [];
    if (key === "trust.bot") buttons.push(talkButton(language));
    if (key === "fixed.login" && ctx.lead.projectId) buttons.push({ id: buttonId(BTN.VIEW_PROPOSAL), title: lbl("view_proposal", language) });
    await say(ctx, buttons.length ? buildButtons({ body: flat, buttons }) : buildText(flat), { kind: "answer" });
    return askStep(ctx);
  };

  const greeting = async (ctx) => {
    const b = ctx.brief;
    const progressed = !ctx.isNew && (Boolean(b.services?.length) || stageIndex(ctx.lead.stage) > 0);
    if (!progressed) return advance(ctx);
    const language = L(ctx);
    resumeFollowUps(ctx);
    // [Continue] [New project] [Talk to a human]; a paid project keeps going, so no New project there.
    // A Bot Control lead starts a new project in the agent's own flow, never in this one.
    const offerNew = !LATE_STAGES.has(ctx.lead.stage) && !fromBotControl(ctx);
    const buttons = [continueButton(language), ...(offerNew ? [{ id: buttonId(BTN.NEW_PROJECT), title: lbl("new_project", language) }] : []), talkButton(language)];
    return say(ctx, buildButtons({ body: t("welcome_back", language, { service: svcName(primaryKey(ctx), language) }), buttons }), {
      kind: "question",
    });
  };

  // ---------------------------------------------------------------- typed answers to the open step
  const invalid = async (ctx) => {
    const b = ctx.brief;
    const count = (b.invalidCount || 0) + 1;
    if (ctx.lead.stage === STAGES.UNDERSTAND && b.pending && count >= 2) {
      // Second miss on the same 2b question: move on (it stays in `asked`, nothing is saved).
      setBrief(ctx, { pending: null, invalidCount: 0 });
      return advance(ctx);
    }
    setBrief(ctx, { invalidCount: count });
    return askStep(ctx, { prefix: t("not_understood", L(ctx)) });
  };

  const cleanName = (text, answer) => {
    if (answer && answer.valid === false) return null;
    const value = words(text).replace(/^(my name is|i am|i'm|mera naam|naam)\s+/i, "").replace(/\s+(hai|he)$/i, "").trim();
    if (value.length < 2 || value.length > 60 || value.split(/\s+/).length > 5 || isGibberish(value)) return null;
    if (/^(yes|no|ok|okay|hi|hello|haan|nahi|thanks|thank you)$/i.test(value)) return null;
    return value.replace(/(^|\s)(\p{Ll})/gu, (match, space, c) => `${space}${c.toUpperCase()}`);
  };

  const answerStep = async (ctx, result, text) => {
    const stage = ctx.lead.stage;
    const b = ctx.brief;
    const answer = result.answer || null;
    const index = Number.isInteger(answer?.optionIndex) ? answer.optionIndex : null;
    if (stage === STAGES.HELLO) {
      if (!b.services?.length && index !== null && SERVICES[index]) setServices(ctx, [SERVICES[index].key], "tap");
      return b.services?.length ? advance(ctx) : invalid(ctx);
    }
    if (stage === STAGES.BUSINESS) {
      if (b.awaitingBusinessOther) {
        const value = words(text);
        if (!b.businessText && answer?.valid !== false && value.length >= 3 && !isGibberish(value)) {
          setBrief(ctx, { businessText: clamp(value, 60), business: b.business || "other", awaitingBusinessOther: false });
        } else if (b.businessText) setBrief(ctx, { awaitingBusinessOther: false });
        return b.awaitingBusinessOther ? invalid(ctx) : advance(ctx);
      }
      if (!b.business && index !== null && BUSINESSES[index]) {
        if (BUSINESSES[index].key === "other") {
          setBrief(ctx, { business: "other", awaitingBusinessOther: true });
          return sendBusiness(ctx);
        }
        setBrief(ctx, { business: BUSINESSES[index].key });
      }
      return b.business || b.businessText ? advance(ctx) : invalid(ctx);
    }
    if (stage === STAGES.UNDERSTAND) {
      const pending = b.pending;
      if (!pending) return advance(ctx);
      if (answer?.valid) {
        recordAnswer(ctx, pending, answer.value || text, index);
        return advance(ctx);
      }
      // A reply that already answered the topic through fields (merged above) also counts.
      if (b.topics?.[pending.topic]) {
        setBrief(ctx, { pending: null, invalidCount: 0 });
        return advance(ctx);
      }
      return invalid(ctx);
    }
    if (stage === STAGES.INSPIRATION) {
      const insp = b.inspiration || {};
      if (insp.awaitingLink) {
        const url = b.websiteUrl || extractUrl(text);
        if (url) setBrief(ctx, { websiteUrl: clamp(url, 300), inspiration: { ...insp, awaitingLink: false } });
        else if (index === 0 || NO_RE.test(text.trim()) || isNotSure(text)) setBrief(ctx, { inspiration: { ...insp, awaitingLink: false, noWebsite: true } });
        else return invalid(ctx);
        return advance(ctx);
      }
      if (insp.links?.length && !insp.answered) {
        const n = index !== null ? index + 1 : Number(String(text).match(/\b([1-3])\b/)?.[1]) || null;
        if (n && n <= insp.links.length) setBrief(ctx, { inspiration: { ...insp, chosen: n, answered: true } });
        else if (answer?.valid) setBrief(ctx, { inspiration: { ...insp, chosen: null, answered: true, comment: clamp(text, 200) } });
        else return invalid(ctx);
      }
      return advance(ctx);
    }
    if (stage === STAGES.OPTIONS) {
      const choices = await optionChoices(ctx);
      const pick = index !== null ? choices[index] : null;
      if (pick) return onButton(ctx, parseSalesButtonId(pick.id));
      return invalid(ctx);
    }
    if (stage === STAGES.NAME) {
      if (b.nameConfirmed && ctx.lead.displayName) return advance(ctx); // the name came in through fields
      const name = cleanName(typeof result.fields?.name === "string" && result.fields.name.trim() ? result.fields.name : text, answer);
      if (name) {
        setLead(ctx, { displayName: clamp(name, 120) });
        setBrief(ctx, { nameConfirmed: true });
        return advance(ctx);
      }
      if ((b.invalidCount || 0) >= 1) {
        // Asked once (and once more after a miss): go on without a name.
        setBrief(ctx, { nameSkipped: true });
        return advance(ctx);
      }
      return invalid(ctx);
    }
    // After the proposal: questions get answers, anything else the current buttons again.
    if (result.question || /\?\s*$/.test(text)) return sideQuestion(ctx, result, text);
    return askStep(ctx);
  };

  // ---------------------------------------------------------------- sales buttons (no LLM)
  const onButton = async (ctx, btn) => {
    const [arg0, arg1] = btn.args || [];
    const stage = ctx.lead.stage;
    const b = ctx.brief;
    const beforeOptions = stageIndex(stage) < stageIndex(STAGES.OPTIONS) && PRE_PROPOSAL.has(stage);
    switch (btn.action) {
      case BTN.SERVICE:
        if (beforeOptions && SERVICE_KEYS.includes(arg0)) setServices(ctx, [arg0], "tap");
        return advance(ctx);
      case BTN.SERVICE_PAGE:
        // "More services": the next page of the list while the service is still open; later, the current step.
        if (beforeOptions && !(ctx.brief.services || []).length) return sendHello(ctx, null, { page: arg0 });
        return advance(ctx);
      case BTN.BUSINESS:
        if (beforeOptions && BUSINESS_KEYS.includes(arg0)) {
          if (arg0 === "other") {
            setBrief(ctx, { business: "other", businessText: null, awaitingBusinessOther: true });
            return sendBusiness(ctx);
          }
          setBrief(ctx, { business: arg0, awaitingBusinessOther: false });
        }
        return advance(ctx);
      case BTN.ANSWER: {
        const index = Number.parseInt(arg1, 10);
        if (arg0 === "website_url" && stage === STAGES.INSPIRATION && b.inspiration?.awaitingLink) {
          setBrief(ctx, { inspiration: { ...b.inspiration, awaitingLink: false, noWebsite: true } });
          return advance(ctx);
        }
        if (stage === STAGES.UNDERSTAND && b.pending?.topic === arg0 && b.pending.options?.[index]) {
          recordAnswer(ctx, b.pending, null, index);
          return advance(ctx);
        }
        return askStep(ctx); // a button from an earlier question: show the current one
      }
      case BTN.STYLE: {
        const n = Number.parseInt(arg0, 10);
        const insp = b.inspiration;
        if (stage === STAGES.INSPIRATION && insp?.links?.[n - 1]) setBrief(ctx, { inspiration: { ...insp, chosen: n, answered: true } });
        return advance(ctx);
      }
      case BTN.OPTION:
        return chooseOption(ctx, arg0);
      case BTN.NAME_OK:
        if (ctx.turn?.senderName) {
          setLead(ctx, { displayName: clamp(ctx.turn.senderName, 120) });
          setBrief(ctx, { nameConfirmed: true });
        }
        return advance(ctx);
      case BTN.TALK:
        return talkToExpert(ctx, "button");
      case BTN.VIEW_PROPOSAL:
        return viewLink(ctx, "proposal");
      case BTN.VIEW_PROJECT:
        return viewLink(ctx, "project");
      case BTN.RETRY_PAY:
        return retryPayment(ctx);
      case BTN.SEE_EXPERTS:
        return showExperts(ctx);
      case BTN.SEND_REQUEST:
        return sendRequests(ctx, [arg0]);
      case BTN.SEND_TOP3: {
        const sent = new Set(b.sentIds || []);
        return sendRequests(ctx, (b.expertIds || []).filter((id) => !sent.has(id)).slice(0, 3));
      }
      case BTN.CHOOSE_FOR_ME: // round 5 (P3): "Let us choose for you"
        return chooseForMe(ctx);
      case BTN.HIRE:
        return hire(ctx, arg0);
      case BTN.CONTINUE:
        resumeFollowUps(ctx);
        return askStep(ctx);
      case BTN.NEW_PROJECT:
        // Welcome back → New project: a full fresh start (a paid project keeps going instead). A Bot
        // Control lead never restarts this flow's questions: the agent's own flow starts its projects.
        if (LATE_STAGES.has(stage) || fromBotControl(ctx)) return askStep(ctx);
        resetForNewProject(ctx);
        return sendHello(ctx);
      case BTN.RETRY:
        // Saving the proposal failed or took too long: the same step again (nothing is lost).
        return PRE_PROPOSAL.has(stage) ? advance(ctx) : askStep(ctx);
      case BTN.REMIND:
        return remind(ctx, arg0);
      case BTN.ADD_ON:
        return addOnAnswer(ctx, arg0);
      case BTN.MENU:
        if (ctx.turn?.user) return false; // the agent shows its menu
        return askStep(ctx);
      default:
        return askStep(ctx);
    }
  };

  // ---------------------------------------------------------------- one turn
  const understandText = async (ctx, text, pending) => {
    const fallbackIndex = pending ? matchOption(text, pending.options || []) : null;
    const fallback = {
      intent: "answer",
      trustKey: null,
      answer: pending ? { valid: fallbackIndex !== null, value: text, optionIndex: fallbackIndex, reason: "no_understander" } : null,
      fields: {},
      language: null,
      question: null,
    };
    if (typeof understander?.understand !== "function") return { ...fallback, intent: fallbackIntent(text) };
    try {
      const result = await understander.understand({ text, lead: leadView(ctx), pending, stage: ctx.lead.stage, history: history(ctx) });
      if (!result || typeof result !== "object") return fallback;
      return { ...fallback, ...result, fields: result.fields && typeof result.fields === "object" ? result.fields : {} };
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] understand failed:", error?.message || error);
      return { ...fallback, intent: fallbackIntent(text) };
    }
  };

  const route = async (ctx) => {
    const turn = ctx.turn;
    // A Bot Control lead before its proposal belongs to the agent's flow: never this flow's questions.
    if (fromBotControl(ctx) && PRE_PROPOSAL.has(ctx.lead.stage)) return false;
    applyReferralService(ctx);
    const btn = parseSalesButtonId(turn.buttonId);
    if (btn) {
      remember(ctx, "user", `[${turn.text || btn.action}]`);
      return onButton(ctx, btn);
    }
    if (turn.buttonId === "wa_human") return talkToExpert(ctx, "button");
    const text = String(turn.text || "").trim();
    if (!text || turn.buttonId === "wa_new") return askStep(ctx);
    remember(ctx, "user", text);
    if (MEDIA_PLACEHOLDER_RE.test(text)) {
      await say(ctx, buildText(t("voice_note", L(ctx))), { kind: "answer" });
      return askStep(ctx);
    }
    setLanguage(ctx, lockedLanguage(ctx) || detectLanguage(text, ctx.language));
    const pending = await stepPending(ctx);
    typing(ctx);
    const result = await understandText(ctx, text, pending);
    if (!lockedLanguage(ctx) && LANGS.has(result.language)) setLanguage(ctx, result.language);
    let intent = KNOWN_INTENTS.has(result.intent) ? result.intent : "answer";
    if (intent === "answer" && PRICE_ASK_RE.test(text)) intent = "price"; // the fields (e.g. the service) are still kept
    const typedMain = Array.isArray(result.fields?.services) ? result.fields.services[0] : null;
    const currentMain = primaryKey(ctx);
    if (
      intent === "answer" && typedMain && currentMain && !(ctx.brief.services || []).includes(typedMain) && NEW_REQUEST_STAGES.has(ctx.lead.stage) &&
      NEW_REQUEST_RE.test(text) && FOR_WHOM_RE.test(text) && !ADDS_RE.test(text) && result.fields?.alsoWants !== true
    ) {
      // A priced plan, then a clear request for another service: a fresh project from this message
      // (the agent does this for leads with an account; this covers the rest).
      const fresh = { ...result.fields, topics: { ...(result.fields.topics || {}) } };
      if (pending?.topic) delete fresh.topics[pending.topic];
      resetForNewProject(ctx, { text, language: ctx.language });
      remember(ctx, "user", text);
      mergeFields(ctx, fresh, null, null);
      return advance(ctx);
    }
    const servicesBefore = [...(ctx.brief.services || [])];
    const topicBefore = pending?.topic ? ctx.brief.topics?.[pending.topic] : undefined;
    if (intent !== "freelancer") mergeFields(ctx, result.fields, pending, result.answer);
    const added = (ctx.brief.services || []).find((key) => !servicesBefore.includes(key));
    if (intent === "answer" && servicesBefore.length && added && PRE_PROPOSAL.has(ctx.lead.stage)) {
      // "also need a logo": a second service, not an answer to the open question (asked again).
      if (pending?.topic && ctx.brief.topics?.[pending.topic] !== topicBefore) {
        const topics = { ...ctx.brief.topics };
        if (topicBefore === undefined) delete topics[pending.topic];
        else topics[pending.topic] = topicBefore;
        setBrief(ctx, { topics });
      }
      return askStep(ctx, { prefix: local("service_added", L(ctx), { service: svcName(added, L(ctx)) }) });
    }
    switch (intent) {
      case "price":
        return priceAnswer(ctx, result);
      case "discount":
        return discount(ctx, result, text);
      case "later":
      case "think":
        return laterThink(ctx, intent);
      case "busy":
        return busy(ctx);
      case "stop":
        return stopFollowUps(ctx, { permanent: true });
      case "not_interested":
        return stopFollowUps(ctx);
      case "talk_to_human":
        return talkToExpert(ctx, "typed");
      case "about":
        return about(ctx);
      case "trust":
        return trust(ctx, result, text);
      case "side_question":
        return sideQuestion(ctx, result, text);
      case "freelancer":
        return freelancer(ctx);
      case "proposal_link":
        return proposalLink(ctx, "proposal_link");
      case "partner":
        return proposalLink(ctx, "partner");
      case "greeting":
      case "menu":
        return greeting(ctx);
      default:
        return answerStep(ctx, result, text);
    }
  };

  const finishTurn = async (ctx) => {
    if (ctx.sent) setLead(ctx, { lastOutboundAt: new Date(now()) });
    if (typeof scheduler?.planFollowUp === "function") {
      try {
        const patch = await scheduler.planFollowUp(leadView(ctx), { now: now() });
        if (patch && typeof patch === "object") setLead(ctx, patch);
      } catch (error) {
        logger.warn?.("[WhatsApp Sales] planFollowUp failed:", error?.message || error);
      }
    }
    await persist(ctx);
  };

  /**
   * One inbound message (the agent's turn). Returns true when the sales flow answered it.
   * options: { referral, messageId, start } — start: a fresh project for this number ("Start a project").
   */
  const handle = async (turn, { referral = null, messageId = null, start = false } = {}) => {
    const phone = digits(turn?.phone);
    if (!phone) return false;
    const salesButton = parseSalesButtonId(turn.buttonId);
    let lead = await leadStore.get(phone);
    // A lead who left the client flow (e.g. a freelancer): the normal agent takes over.
    if (lead && lead.stage === STAGES.STOPPED && !start && !salesButton) return false;
    const ref = cleanReferral(referral);
    const created = !lead;
    if (!lead) {
      const init = {
        displayName: clamp(turn.user?.fullName || turn.senderName || "", 120) || null,
        referral: ref,
        ctwaClid: ref?.ctwa_clid || null,
        userId: turn.user?.id || null,
      };
      lead = await leadStore.ensure(phone, Object.fromEntries(Object.entries(init).filter(([, value]) => value !== null && value !== undefined)));
    }
    const ctx = makeCtx(turn, lead, { messageId });
    if (created) ctx.fresh = true;
    setLead(ctx, { lastInboundAt: new Date(now()) });
    // A new ad click (another ad, or the same ad again later) shapes the next project; an old one never does.
    const freshRef = Boolean(ref) && JSON.stringify(ref) !== JSON.stringify(cleanReferral(lead.referral));
    if (freshRef) setLead(ctx, { referral: ref, ...(ref.ctwa_clid ? { ctwaClid: ref.ctwa_clid } : {}) });
    else if (ref?.ctwa_clid && !lead.ctwaClid) setLead(ctx, { ctwaClid: ref.ctwa_clid });
    if (turn.user?.id && !lead.userId) setLead(ctx, { userId: turn.user.id });
    // The chat's language (the agent's welcome may have been in Hindi) when nothing is typed yet.
    const chatLanguage = [turn.lang, turn.session?.state?.lang].find((value) => LANGS.has(value)) || null;
    const typed = String(turn.text || "").trim();
    if (start) resetForNewProject(ctx, { text: salesButton || turn.buttonId === "wa_new" ? "" : typed, language: chatLanguage || ctx.language });
    else if (chatLanguage && !lead.lastOutboundAt) setLanguage(ctx, chatLanguage);
    if (freshRef && ctx.lead.stage === STAGES.HELLO && !ctx.brief.services?.length) setBrief(ctx, { refChecked: false });
    // A tap is a person, not another business's auto-reply bot.
    if (salesButton && ctx.brief.bot) {
      delete ctx.brief.bot;
      ctx.briefDirty = true;
      resumeFollowUps(ctx);
      await Promise.resolve(leadStore.addEvent(ctx.lead.id, "bot_cleared", { by: "button" })).catch(() => null);
    }
    if (turn.session) turn.session.step = null; // an old questionnaire step never catches the next message
    startedStep(ctx);
    let handled = true;
    try {
      handled = (await route(ctx)) !== false;
      // The sales flow answered: the agent's welcome/sign-up (onboarding) is over for this number, so
      // the next typed message comes here too (a sales button from an older message, e.g.).
      if (handled && turn.session?.mode === "onboarding") {
        turn.session.mode = "unknown";
        if (turn.session.state) delete turn.session.state.onboarding;
      }
    } catch (error) {
      logger.error?.("[WhatsApp Sales] turn failed:", error?.stack || error?.message || error);
      if (!ctx.sent) {
        const language = L(ctx);
        await say(ctx, buildButtons({ body: local("error", language), buttons: [talkButton(language)] })).catch(() => null);
      }
    }
    try {
      if (handled) await finishTurn(ctx);
      else await persist(ctx);
    } catch (error) {
      logger.error?.("[WhatsApp Sales] lead not saved:", error?.message || error);
    }
    return handled;
  };

  // ---------------------------------------------------------------- out of a turn
  /** True while the team has taken the chat over (Inbox): nothing goes out of turn then. Never throws. */
  const takenOver = async (phone) => {
    if (typeof isTakenOver !== "function" || !phone) return false;
    try {
      return Boolean(await isTakenOver(phone));
    } catch {
      return false;
    }
  };

  // round 4 (B2): a picked template that fell back to the default: always logged; the team is alerted once per
  // template every 6 hours (the shared alert lists), so a wrong template never fails silently.
  const fellBackAlertedAt = new Map();
  const templateFellBack = async ({ lead, kind, name, reason, delivered }) => {
    try {
      const why = reason === "cant_fill" ? "it needs values this message can't fill" : `Meta refused it (${reason})`;
      logger.warn?.(`[WhatsApp Sales] template ${name} (${kind}) was not used: ${why}; the default template went out instead${delivered ? "" : " and was not delivered"}.`);
      if (lead?.id) await Promise.resolve(leadStore.addEvent(lead.id, "template_fallback", { kind, name, reason, delivered })).catch(() => null);
      const key = `${kind}:${name}`;
      const last = fellBackAlertedAt.get(key) || 0;
      if (now() - last < 6 * 3600 * 1000 || typeof handoff?.alertTeam !== "function") return;
      fellBackAlertedAt.set(key, now());
      await handoff.alertTeam({
        lead,
        subject: "WhatsApp template not used",
        details: `The template "${name}" picked for ${kind.replace(/_/g, " ")} was not used: ${why}. The default template went out instead. Check Admin → Sales Bot → Follow-ups → Templates.`,
      });
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] template fallback alert failed:", error?.message || error);
    }
  };

  /**
   * Sends messages to a lead outside a turn: in the 24 h window as normal messages, otherwise the
   * approved template { title, message, link, kind?, name? } (link = plain website path or null, never a
   * magic link). kind (quiet_price, quiet_proposal, payment_reminder, expert_accepted): the admin's
   * template for it (Admin → Sales Bot → Follow-ups → Templates), else followups.templateName, else the
   * default. A chat the team has taken over gets nothing ({ sent: false, reason: "taken_over" }) unless
   * `always` (the payment confirmation: the client paid). Updates lastOutboundAt only (the scheduler's
   * "replied since" check uses lastInboundAt).
   */
  const sendToLead = async (lead, messages = [], { template = null, always = false } = {}) => {
    if (!lead?.phone) return { sent: false, via: "none" };
    if (!always && (await takenOver(lead.phone))) return { sent: false, via: "none", reason: "taken_over" };
    const plan = hasAdvance(messages) || hasAdvance(template?.message || "") ? await lookUpPlan(leadPlanInput(lead)) : null;
    const list = await Promise.all((Array.isArray(messages) ? messages : [messages]).filter(Boolean).map((message) => withAdvance(message, plan)));
    const lastIn = asTime(lead.lastInboundAt);
    const markSent = () => Promise.resolve(lead.id ? leadStore.update(lead.id, { lastOutboundAt: new Date(now()) }) : null).catch(() => null);
    if (list.length && lastIn && now() - lastIn < SESSION_WINDOW_MS && typeof sender?.send === "function") {
      let delivered = 0;
      let windowClosed = false;
      for (const message of list) {
        await checkOut(message, { lead, stage: lead.stage, language: lead.language || "en", kind: "free", allowedPrices: [], brief: lead.brief || {} });
        const result = await Promise.resolve()
          .then(() => sender.send(lead.phone, message))
          .catch((error) => ({ ok: false, error: error?.message }));
        if (result?.ok) delivered += 1;
        else if (Number(result?.code) === 131047) {
          windowClosed = true;
          break;
        }
      }
      if (delivered && !windowClosed) {
        await markSent();
        return { sent: true, via: "session" };
      }
      if (delivered) await markSent();
    }
    if (template && typeof notifyTemplate === "function") {
      const followups = await getSetting("followups", { templateName: "" });
      const fallbackName = String(followups.templateName || "").trim() || null;
      // round 4 (B2): a follow-up number with no pick uses the older pick by stage (template.fallbackKind).
      const pickedKind = !template.name ? [template.kind, template.fallbackKind].find((kind) => kind && String(followups?.templates?.[kind]?.name || "").trim()) || null : null;
      const picked = pickedKind ? pickedTemplate(followups, pickedKind) : null;
      const text = plan && hasAdvance(template.message || "") ? swapAdvance(String(template.message), advanceFor({ plan }), planWordsOf(plan)) : template.message;
      try {
        const result = await notifyTemplate({
          to: lead.phone,
          userName: lead.displayName || "there",
          title: clamp(template.title || "Catalance", 60),
          message: clamp(text || "", 500),
          link: template.link ? absolute(String(template.link)) : null,
          overrideTemplateName: template.name || picked?.name || fallbackName,
          // The picked template's own language and fills; if Meta refuses it, the default one is sent.
          ...(picked ? { templateLanguage: picked.language, templateShape: picked.shape, fallbackTemplateName: fallbackName } : {}),
        });
        // round 4 (B2): the admin's pick could not be used (it can't be filled, or Meta refused it) and the
        // default template went out instead: logged and the team is alerted (never silent).
        if (pickedKind && (!picked || result?.fellBack)) {
          void templateFellBack({ lead, kind: pickedKind, name: followups.templates[pickedKind].name, reason: !picked ? "cant_fill" : result?.refusedCode || "refused", delivered: result?.delivered !== false });
        }
        if (result && result.delivered === false) return { sent: false, via: "none", reason: result.reason || "not_delivered" };
        await markSent();
        return { sent: true, via: "template" };
      } catch (error) {
        logger.warn?.("[WhatsApp Sales] template send failed:", error?.message || error);
      }
    }
    return { sent: false, via: "none" };
  };

  const findLead = async (lead, prepayment) => {
    if (lead?.id) {
      const fresh = await Promise.resolve(leadStore.getById(lead.id)).catch(() => null);
      if (fresh) return fresh;
    }
    if (prepayment?.leadId) {
      const byId = await Promise.resolve(leadStore.getById(prepayment.leadId)).catch(() => null);
      if (byId) return byId;
    }
    if (prepayment?.projectId) {
      const byProject = await Promise.resolve(leadStore.getByProjectId(prepayment.projectId)).catch(() => null);
      if (byProject) return byProject;
    }
    if (prepayment?.phone) return Promise.resolve(leadStore.get(digits(prepayment.phone))).catch(() => null);
    return lead || null;
  };

  const paidName = (lead) => {
    if (lead.brief?.nameConfirmed && lead.displayName) return String(lead.displayName).split(/\s+/)[0];
    if (looksReal(lead.displayName)) return String(lead.displayName).split(/\s+/)[0];
    return "";
  };

  /**
   * round 5 (P3): right after the payment, the top expert cards (each [Send request]) and the footer with
   * [Let us choose] [Talk to a human]; the AI's choice timer starts (brief.autoChoose.offeredAt). Nothing
   * when requests already went out. No match: "still finding" + one team alert (as [See experts] did).
   */
  const offerExperts = async (lead, language, template) => {
    const brief = lead?.brief && typeof lead.brief === "object" ? lead.brief : {};
    if (!lead?.projectId || (brief.sentIds || []).length || stageIndex(lead.stage) >= stageIndex(STAGES.SENT)) return { sent: false, via: "none", reason: "already_chosen" };
    if (await takenOver(lead.phone)) {
      // The team has the chat: [See experts] as before (no cards, and the AI never chooses there).
      const body = local("choose_experts", language);
      const seeExperts = buildButtons({ body, buttons: [{ id: buttonId(BTN.SEE_EXPERTS), title: lbl("see_experts", language) }, talkButton(language)] });
      return sendToLead(lead, [seeExperts], { template: { ...template, message: body }, always: true });
    }
    const cards = await topCards(lead, brief);
    if (!cards.length) {
      const body = t("still_finding", language);
      const result = await sendToLead(lead, [buildButtons({ body, buttons: [talkButton(language)] })], { template: { ...template, message: body }, always: true });
      if (await onceEvent(lead.id, "no_experts_alert")) await alertTeam(makeCtx(null, lead), "No experts found for a paid WhatsApp lead", briefText(brief));
      return result;
    }
    const { cardFields, autoChooseHours } = await startRules();
    const briefPatch = { expertIds: cards.map((card) => String(card.freelancerId)), autoChoose: { offeredAt: new Date(now()).toISOString() } };
    const stagePatch = stageIndex(lead.stage) < stageIndex(STAGES.EXPERTS) ? { stage: STAGES.EXPERTS } : {};
    await leadStore.update(lead.id, { ...stagePatch, brief: briefPatch });
    const view = { ...lead, ...stagePatch, brief: { ...brief, ...briefPatch } };
    // After STOP or for a bot: the cards, but no promise that the AI chooses (it never does for them).
    const hours = brief.optOut || brief.bot ? 0 : hoursLeft(view, view.brief, autoChooseHours);
    const messages = [...cards.map((card) => expertCard(card, language, cardFields)), chooseFooter(language, hours)];
    return sendToLead(view, messages, { template: { ...template, message: local("choose_experts", language) }, always: true });
  };

  /** Step 6: the 20% is paid → "Payment received…" + invoice note, then the expert cards + [Let us choose] (round 5). */
  const onPaid = async ({ prepayment = null, lead = null } = {}) => {
    const current = await findLead(lead, prepayment);
    if (!current) return { sent: false, via: "none" };
    const eventKey = `paid_msg:${prepayment?.id || current.projectId || "x"}`;
    if (!(await onceEvent(current.id, eventKey, { prepaymentId: prepayment?.id || null }))) return { sent: false, via: "none", duplicate: true };
    funnelRow(current.phone, engineOf(current), "paid", current.brief?.services?.[0] || null);
    const language = LANGS.has(current.language) ? current.language : "en";
    // {plan} in the admin's "Payment received" text: the project's own plan when known.
    const known = await lookUpPlan({ ...leadPlanInput(current), projectId: prepayment?.projectId || current.projectId || null });
    const planVars = known ? { plan: planText({ t: botT(), language, serviceKey: current.brief?.services?.[0] || null, plan: known }) } : {};
    const paidText = t("paid", language, { name: paidName(current), ...planVars });
    // The client paid: the confirmation goes out even while the team has the chat (always).
    if (prepayment?.projectId && current.projectId !== prepayment.projectId) {
      // The link of a project the lead left for "New project": thanks, but the new project's chat stays as it is.
      return sendToLead(current, [buildText(join(paidText, t("invoice_note", language)))], {
        template: { title: local("tpl_paid_title", language), message: paidText, link: proposalPagePath(prepayment.projectId) },
        always: true,
      });
    }
    const patch = stageIndex(current.stage) < stageIndex(STAGES.PAID) || current.stage === STAGES.STOPPED ? { stage: STAGES.PAID } : {};
    if (Object.keys(patch).length) await leadStore.update(current.id, patch);
    const paidTemplate = { title: local("tpl_paid_title", language), message: paidText, link: current.projectId ? proposalPagePath(current.projectId) : null };
    if (typeof waitForAiPmIntro === "function" && current.projectId) {
      // Round 4 (C2): payment confirmation → the AI PM's intro + document request → the experts.
      const confirmed = await sendToLead({ ...current, ...patch }, [buildText(join(paidText, t("invoice_note", language)))], { template: paidTemplate, always: true });
      let timer = null;
      await Promise.race([
        Promise.resolve()
          .then(() => waitForAiPmIntro({ projectId: current.projectId }))
          .catch((error) => logger.warn?.("[WhatsApp Sales] AI PM intro wait failed:", error?.message || error)),
        new Promise((resolve) => {
          timer = setTimeout(resolve, Math.max(0, Number(aiPmIntroWaitMs) || 0));
          timer?.unref?.();
        }),
      ]);
      if (timer) clearTimeout(timer);
      const fresh = (await leadStore.getById?.(current.id)) || { ...current, ...patch };
      // round 5 (P3): the expert cards + [Let us choose] instead of [See experts].
      await offerExperts(fresh, language, paidTemplate);
      return confirmed;
    }
    if (await takenOver(current.phone)) {
      // round 5 (P3): the team has the chat: one message with [See experts] as before (no cards, no AI choice).
      const message = buildButtons({ body: join(paidText, t("invoice_note", language)), buttons: [{ id: buttonId(BTN.SEE_EXPERTS), title: lbl("see_experts", language) }] });
      return sendToLead({ ...current, ...patch }, [message], { template: paidTemplate, always: true });
    }
    // round 5 (P3): the confirmation, then the expert cards + [Let us choose] (was one message with [See experts]).
    const confirmed = await sendToLead({ ...current, ...patch }, [buildText(join(paidText, t("invoice_note", language)))], {
      template: paidTemplate,
      always: true,
    });
    const fresh = (await leadStore.getById?.(current.id)) || { ...current, ...patch };
    await offerExperts(fresh, language, paidTemplate);
    return confirmed;
  };

  /**
   * round 5 (P3): the AI sends the requests itself (sales/followups.js, AI PM Control → Rules → "The AI sends
   * the requests itself when the client has not chosen after", default 12 hours), or nothing:
   * { done, reason?, count? }. Never for a lead past this step, a chat the team has taken over, STOP or a
   * bot, a project with an expert hired or no longer open. Marks brief.autoChoose.doneAt either way, so it
   * runs once.
   */
  const autoChoose = async (input) => {
    const current = await findLead(input, null);
    if (!current?.id) return { done: false, reason: "no_lead" };
    const brief = current.brief && typeof current.brief === "object" ? current.brief : {};
    const mark = (how, extra = {}) =>
      Promise.resolve(leadStore.update(current.id, { brief: { autoChoose: { ...(brief.autoChoose || {}), doneAt: new Date(now()).toISOString(), how, ...extra } } })).catch(() => null);
    if (brief.autoChoose?.doneAt) return { done: false, reason: "done_before" };
    if (![STAGES.PAID, STAGES.EXPERTS].includes(current.stage) || (brief.sentIds || []).length || current.requestsSentAt) return { done: false, reason: "past_step" };
    if (brief.optOut || brief.bot) return { done: false, reason: "opted_out" };
    if (await takenOver(current.phone)) return { done: false, reason: "taken_over" };
    const project = await getProject(current.projectId);
    if (!project || !PAY_READY_PROJECT_STATUSES.has(String(project.status || "").toUpperCase())) {
      await mark("skipped", { reason: "project_not_open" });
      return { done: false, reason: "project_not_open" };
    }
    const ctx = makeCtx(null, current);
    const ids = await chooseFor(ctx.lead, ctx.brief);
    if (!ids.length) {
      await mark("skipped", { reason: "no_match" });
      if (await onceEvent(current.id, "no_experts_alert")) await alertTeam(ctx, "No experts found for a paid WhatsApp lead", briefText(ctx.brief));
      return { done: false, reason: "no_match" };
    }
    const { sent, all, result } = await requestExperts(ctx, ids);
    setBrief(ctx, { autoChoose: { ...(ctx.brief.autoChoose || {}), doneAt: new Date(now()).toISOString(), how: sent.length ? "after_wait" : "failed" } });
    await persist(ctx);
    if (!sent.length) {
      await alertTeam(ctx, "WhatsApp expert request failed", JSON.stringify(result?.skipped || []).slice(0, 500));
      return { done: false, reason: "request_failed" };
    }
    void onceEvent(current.id, "chosen_for_client", { how: "after_wait", count: all.length });
    const language = LANGS.has(current.language) ? current.language : "en";
    const text = local("chosen_after_wait", language, { count: String(all.length) });
    await sendToLead({ ...current, ...ctx.patch, stage: ctx.lead.stage, brief: ctx.brief }, [buildButtons({ body: text, buttons: [talkButton(language)] })], {
      template: { title: local("tpl_paid_title", language), message: text, link: proposalPagePath(current.projectId) },
    });
    return { done: true, count: all.length };
  };

  /** The team's "Payment failed" alert (Alert routing → Payment failed): once per payment link, never for a paid lead or a bot. */
  const paymentFailedAlert = async (current, prepayment) => {
    if (typeof handoff?.alertPaymentFailed !== "function" || current.brief?.bot) return;
    if (LATE_STAGES.has(current.stage) || current.stage === STAGES.HIRED) return;
    try {
      if (!(await onceEvent(current.id, `payment_failed_alert:${prepayment?.id || current.projectId || "x"}`))) return;
      const project = await getProject(prepayment?.projectId || current.projectId);
      await handoff.alertPaymentFailed({ lead: current, project: project || (prepayment?.projectId ? { id: prepayment.projectId } : null), prepayment });
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] payment failed alert not sent:", error?.message || error);
    }
  };

  /** Payment failed or cancelled: one friendly retry with a fresh link + [Talk to a human]. Never twice. */
  const onFailed = async ({ prepayment = null, lead = null } = {}) => {
    const current = await findLead(lead, prepayment);
    if (!current) return { sent: false, via: "none" };
    await paymentFailedAlert(current, prepayment);
    if (current.brief?.optOut || current.brief?.bot) return { sent: false, via: "none", reason: "opted_out" }; // a nudge: never after STOP
    if (prepayment?.retryOfId) return { sent: false, via: "none", reason: "retry_used" };
    if (stageIndex(current.stage) >= stageIndex(STAGES.PAID)) return { sent: false, via: "none", reason: "already_paid" };
    // The team has the chat: no nudge (and no new link) now; the team can send one from the Inbox.
    if (await takenOver(current.phone)) return { sent: false, via: "none", reason: "taken_over" };
    if (!(await onceEvent(current.id, `pay_retry:${prepayment?.id || current.projectId || "x"}`))) return { sent: false, via: "none", duplicate: true };
    if (typeof payments?.createLink !== "function") return { sent: false, via: "none" };
    const language = LANGS.has(current.language) ? current.language : "en";
    let link = null;
    try {
      const user = current.userId && typeof platform?.getUser === "function" ? await Promise.resolve(platform.getUser(current.userId)).catch(() => null) : null;
      const project = await getProject(current.projectId || prepayment?.projectId);
      link = await payments.createLink({ lead: current, user, project, clientPrice: Number(current.amount) || Number(prepayment?.clientPrice) || 0, retryOf: prepayment?.id || null });
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] retry link not created:", error?.code || error?.message || error);
      return { sent: false, via: "none", reason: error?.code || "no_link" };
    }
    if (!link?.shortUrl) return { sent: false, via: "none", reason: "no_link" };
    const text = t("pay_failed", language);
    const messages = [
      buildCtaUrl({ body: text, displayText: lbl("try_again", language), url: link.shortUrl }),
      buildButtons({ body: local("more_q", language), buttons: [talkButton(language)] }),
    ];
    return sendToLead(current, messages, { template: { title: local("tpl_failed_title", language), message: text, link: current.projectId ? proposalPagePath(current.projectId) : null } });
  };

  /** The lead of a number (with its brief: brief.origin "bot_control" = a Bot Control lead), or null. */
  const getLead = (phone) => leadStore.get(digits(phone));
  /** A message the agent handled itself (menu, My projects...): still counts as "the lead replied" for follow-ups. */
  const noteInbound = async (phone) => {
    try {
      const lead = await leadStore.get(digits(phone));
      if (lead?.id) await leadStore.update(lead.id, { lastInboundAt: new Date(now()) });
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] lastInboundAt not saved:", error?.message || error);
    }
  };
  const hasLeadForProject = async (projectId) => Boolean(projectId && (await leadStore.getByProjectId(projectId)));

  // ---------------------------------------------------------------- the Bot Control engine's steps (CONTRACTS.md I.1)
  const TRACK_STEPS = new Set(["service_picked", "price_shown", "proposal_made"]);
  const TRACK_STAGES = Object.freeze({ service_picked: STAGES.UNDERSTAND, price_shown: STAGES.OPTIONS, proposal_made: STAGES.NAME });

  /** The client wrote (the agent answers every message): the quiet timer restarts as after a turn of this flow. */
  const restartQuietTimer = async (ctx) => {
    const at = new Date(now());
    setLead(ctx, { lastInboundAt: at, lastOutboundAt: at });
    if (typeof scheduler?.planFollowUp === "function") {
      try {
        const patch = await scheduler.planFollowUp(leadView(ctx), { now: now() });
        if (patch && typeof patch === "object") setLead(ctx, patch);
      } catch (error) {
        logger.warn?.("[WhatsApp Sales] planFollowUp failed:", error?.message || error);
      }
    }
  };

  /**
   * A step of the Bot Control chat (service_picked, price_shown, proposal_made): the lead of the number
   * follows it, so its follow-ups ("quiet after the price / the proposal") and the new-lead and
   * high-value alerts run as for this flow's own leads. Sends nothing to the client. Never throws.
   */
  const trackStep = async ({ turn = null, phone = null, user = null, step, service = null, salesKey = null, serviceName = null, projectId = null, amount = null, language = null } = {}) => {
    const settled = Promise.resolve();
    const no = (reason, extra = {}) => ({ ok: false, reason, done: settled, ...extra });
    if (!TRACK_STEPS.has(step)) return no("UNKNOWN_STEP");
    const clean = digits(phone || turn?.phone);
    if (!clean) return no("NO_PHONE");
    try {
      let lead = await leadStore.get(clean);
      // A paid project in progress is never changed by a second chat.
      if (lead && LATE_STAGES.has(lead.stage)) return no("LATE_STAGE", { leadId: lead.id });
      const isNew = !lead;
      if (!lead) {
        const init = { displayName: clamp(user?.fullName || turn?.user?.fullName || turn?.senderName || "", 120) || null, userId: user?.id || turn?.user?.id || null };
        lead = await leadStore.ensure(clean, Object.fromEntries(Object.entries(init).filter(([, value]) => value !== null && value !== undefined)));
      }
      const ctx = makeCtx(turn, lead);
      const key = [salesKey, service].find((value) => SERVICE_KEYS.includes(value)) || null;
      const lang = LANGS.has(language) ? language : null;
      const jobs = [];
      // From the pay link on the stage never goes back (only a new service pick starts a new project).
      let atProposal = ctx.lead.stage === STAGES.PROPOSAL;
      if (step === "service_picked" || (!atProposal && (!fromBotControl(ctx) || [STAGES.HIRED, STAGES.STOPPED].includes(ctx.lead.stage)))) {
        atProposal = false;
        // A fresh Bot Control project on the lead (the name, number, account, STOP and bot marks stay).
        const services = key ? [key] : step === "service_picked" ? [] : (ctx.brief.services || []).slice(0, 1);
        resetForNewProject(ctx, { language: lang || ctx.language });
        setBrief(ctx, {
          origin: BOT_CONTROL_ORIGIN,
          services,
          ...(serviceName ? { serviceTitle: clamp(String(serviceName), 120) } : {}),
          startedAt: new Date(now()).toISOString(),
        });
      } else if (lang) setLanguage(ctx, lang);
      if (key && !(ctx.brief.services || []).includes(key) && !atProposal) setBrief(ctx, { services: [key] });
      if (!atProposal) setStage(ctx, TRACK_STAGES[step]);
      if (step === "proposal_made" && !atProposal) {
        const price = Math.round(Number(amount) || 0);
        setLead(ctx, { ...(projectId ? { projectId: String(projectId) } : {}), ...(price > 0 ? { amount: price } : {}) });
      }
      const account = user?.id ? user : turn?.user?.id ? turn.user : null;
      if (account?.id && !ctx.lead.userId) setLead(ctx, { userId: account.id });
      await restartQuietTimer(ctx);
      await persist(ctx);

      if (step === "service_picked" && isNew) {
        const pending = newLeadAlert(leadView(ctx), { engine: "bot_control" });
        if (pending) jobs.push(pending);
      }
      const forProject = projectId ? String(projectId) : ctx.lead.projectId;
      if (step === "proposal_made" && forProject && Number(amount) > 0 && typeof handoff?.alertHighValue === "function" && !ctx.brief.bot) {
        jobs.push(
          Promise.resolve()
            .then(async () => handoff.alertHighValue({ lead: leadView(ctx), project: (await getProject(forProject)) || { id: forProject }, amount: Math.round(Number(amount)) }))
            .catch((error) => logger.warn?.("[WhatsApp Sales] high value alert failed:", error?.message || error))
        );
      }
      return {
        ok: true,
        leadId: ctx.lead.id,
        stage: ctx.lead.stage,
        newLead: isNew && step === "service_picked",
        done: Promise.allSettled(jobs).then(() => undefined),
      };
    } catch (error) {
      logger.warn?.(`[WhatsApp Sales] trackStep ${step} failed:`, error?.message || error);
      return no(String(error?.code || "ERROR"));
    }
  };

  /** Every message of a Bot Control chat: "the client replied" without dropping the follow-up (it is planned again from now). */
  const noteClientMessage = async ({ phone = null } = {}) => {
    try {
      const lead = await leadStore.get(digits(phone));
      if (!lead?.id) return false;
      const ctx = makeCtx(null, lead);
      await restartQuietTimer(ctx);
      await persist(ctx);
      return true;
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] noteClientMessage failed:", error?.message || error);
      return false;
    }
  };

  /**
   * STOP / START from the agent (it handles the words; this keeps the lead in step). on = true: opted
   * out for good: no follow-ups, reminders or templates, also after a later "hi". on = false: allowed
   * again. A number without a lead has nothing to stop. Never throws; true when a lead changed.
   */
  const setOptOut = async (phone, on = true) => {
    try {
      const lead = await leadStore.get(digits(phone));
      if (!lead?.id) return false;
      const brief = { ...(lead.brief && typeof lead.brief === "object" ? lead.brief : {}) };
      if (on) {
        if (!brief.optOut) brief.optOut = { at: new Date(now()).toISOString(), source: "agent" };
        await leadStore.replaceBrief(lead.id, brief);
        await leadStore.update(lead.id, { followUpsStopped: true, nextFollowUpAt: null, remindAt: null });
      } else {
        delete brief.optOut;
        await leadStore.replaceBrief(lead.id, brief);
        if (!brief.bot && lead.stage !== STAGES.STOPPED) await leadStore.update(lead.id, { followUpsStopped: false });
      }
      await leadStore.addEvent(lead.id, on ? "opt_out" : "opt_in", { source: "agent" });
      return true;
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] opt-out not saved:", error?.message || error);
      return false;
    }
  };

  /** The agent spotted another business's auto-reply bot on this number: no follow-ups, no team alerts. */
  const markBot = async (phone) => {
    try {
      const lead = await leadStore.get(digits(phone));
      if (!lead?.id) return false;
      const brief = { ...(lead.brief && typeof lead.brief === "object" ? lead.brief : {}), bot: { at: new Date(now()).toISOString() } };
      await leadStore.replaceBrief(lead.id, brief);
      await leadStore.update(lead.id, { followUpsStopped: true, nextFollowUpAt: null, remindAt: null });
      await leadStore.addEvent(lead.id, "bot", {});
      return true;
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] bot mark not saved:", error?.message || error);
      return false;
    }
  };

  // ---------------------------------------------------------------- the Bot Control engine's money parts
  // agent.js runs the admin-trainable "Bot Control" conversation up to the chosen plan and its DRAFT
  // project; from there this flow does the money parts it does for its own leads: the 20% pay link,
  // follow-ups at the proposal, the receipt, experts after payment, the 48 h refund, Talk to a human.
  // Such a lead has brief.origin "bot_control" and none of this flow's question fields.

  const PLAN_CHOICES = new Set(["basic", "recommended"]);

  /** buildPlanOptions() (options-api.js) → the lead.options shape this flow reads (pricing.buildOptions). */
  const optionsFromPlan = (plan, { amount, chosenOption, salesKey }) => {
    const p = plan && typeof plan === "object" ? plan : {};
    const price = (entry) => Math.round(Number(entry?.amount ?? entry?.price) || 0);
    const items = (entry) => (Array.isArray(entry?.includes) ? entry.includes.map((item) => clamp(String(item ?? ""), 80)).filter(Boolean).slice(0, 5) : []);
    const basic = price(p.basic) || (chosenOption === "basic" ? amount : 0);
    const recommended = price(p.recommended) || (chosenOption === "recommended" ? amount : 0);
    return {
      origin: BOT_CONTROL_ORIGIN,
      rowId: p.rowId || null,
      service: p.priceService || serviceDef(salesKey)?.priceService || null,
      salesService: salesKey,
      scenario: clamp(String(p.scenario || ""), 200),
      unit: p.unit === "month" ? "month" : "one_time",
      time: clamp(String(p.time || ""), 80),
      range: null,
      recommendedBudget: basic > 0 && recommended > 0 ? { low: Math.min(basic, recommended), high: Math.max(basic, recommended) } : null,
      basic: { price: basic, includes: items(p.basic) },
      recommended: { price: recommended, includes: items(p.recommended) },
      budgetTooLow: false,
      smaller: null,
      parts: null,
      total: null,
      gstRate: Number(p.gstRate) > 0 ? Number(p.gstRate) : GST_RATE,
      openEnded: Boolean(p.openEnded),
      adSpendNote: typeof p.adSpendNote === "boolean" ? p.adSpendNote : salesKey === "ads",
    };
  };

  /** [{ question, answer }] → [{ q, a }] for the brief (max 15, short). */
  const cleanAnswers = (list) =>
    (Array.isArray(list) ? list : [])
      .map((entry) => ({ q: clamp(String(entry?.question ?? entry?.q ?? ""), 200), a: clamp(String(entry?.answer ?? entry?.a ?? ""), 300) }))
      .filter((entry) => entry.a)
      .slice(0, 15);

  /** A business key ("restaurant") or the client's words ("dental clinic") → brief fields. */
  const businessFields = (business) => {
    const value = String(business ?? "").trim();
    if (!value) return {};
    if (BUSINESS_KEYS.includes(value)) return { business: value };
    const text = clamp(words(value), 60);
    return text ? { business: "other", businessText: text } : {};
  };

  const chatLinesFrom = (chat) =>
    (Array.isArray(chat) ? chat : [])
      .map((entry) => ({ role: entry?.role === "bot" || entry?.role === "assistant" ? "assistant" : "user", content: String(entry?.text ?? entry?.content ?? "").trim() }))
      .filter((entry) => entry.content);

  /**
   * The Bot Control flow reached its proposal: the lead (one per phone) gets this project, its plan and
   * the 20% pay link, exactly like this flow's own proposal step. A paid project in progress (stage paid /
   * experts / sent / accepted, or a PAID 20% not processed yet) is never replaced: LATE_STAGE, nothing changes.
   * Returns { ok, linkSent, error? }: ok = the lead is at the proposal and the messages went out (linkSent
   * false + error = the pay link failed: Try again / team alert as usual).
   */
  const startFromProposal = async ({
    turn,
    user = null,
    project = null,
    amount,
    chosenOption = "recommended",
    options = null,
    salesKey = null,
    serviceName = null,
    answers: given = [],
    referral = null,
    payBody = "",
    payButton = null,
    language = null,
    business = null,
  } = {}) => {
    const fail = (error) => ({ ok: false, linkSent: false, error });
    const phone = digits(turn?.phone);
    if (!phone) return fail("NO_PHONE");
    const projectId = String((project && typeof project === "object" ? project.id : project) || "").trim();
    if (!projectId) return fail("NO_PROJECT");
    const choice = PLAN_CHOICES.has(chosenOption) ? chosenOption : "recommended";
    const price = Math.round(Number(amount) || Number(options?.[choice]?.amount) || 0);
    if (!(price > 0)) return fail("NO_AMOUNT");
    let ctx = null;
    try {
      let lead = await leadStore.get(phone);
      if (lead && LATE_STAGES.has(lead.stage)) return fail("LATE_STAGE");
      if (lead?.projectId && typeof payments?.latestForProject === "function") {
        // Paid a moment ago, before onPaid moved the lead on: still a paid project in progress.
        const latest = await Promise.resolve(payments.latestForProject(lead.projectId)).catch(() => null);
        if (String(latest?.status || "").toUpperCase() === "PAID") return fail("LATE_STAGE");
      }
      // Ready for the pay link the way saveProposal makes it: DRAFT (or OPEN), budget = the chosen price.
      const projectRow = { ...((await getProject(projectId)) || (project && typeof project === "object" ? project : null) || { id: projectId }), id: projectId };
      const status = String(projectRow.status || "DRAFT").toUpperCase();
      if (!PAY_READY_PROJECT_STATUSES.has(status)) return fail("PROJECT_NOT_READY");
      if (projectRow.budget !== undefined && Number(projectRow.budget) !== price) {
        if (typeof patchProject === "function") {
          try {
            await patchProject({ projectId, data: { budget: price } });
            projectRow.budget = price;
          } catch (error) {
            logger.warn?.(`[WhatsApp Sales] project ${projectId} budget not set:`, error?.message || error);
          }
        } else logger.warn?.(`[WhatsApp Sales] project ${projectId}: budget differs from the chosen price`);
      }

      const ref = cleanReferral(referral);
      if (!lead) {
        const init = {
          displayName: clamp(user?.fullName || turn.user?.fullName || turn.senderName || "", 120) || null,
          referral: ref,
          ctwaClid: ref?.ctwa_clid || null,
          userId: user?.id || turn.user?.id || null,
        };
        lead = await leadStore.ensure(phone, Object.fromEntries(Object.entries(init).filter(([, value]) => value !== null && value !== undefined)));
      }
      ctx = makeCtx(turn, lead);
      setLead(ctx, { lastInboundAt: new Date(now()) });
      const chatLanguage = [language, turn.lang, turn.session?.state?.lang].find((value) => LANGS.has(value)) || null;
      // The same proposal again (a double tap): no reset, the link is sent again.
      const again = fromBotControl(ctx) && ctx.lead.projectId === projectId && ctx.lead.stage === STAGES.PROPOSAL;
      if (!again) resetForNewProject(ctx, { language: chatLanguage || ctx.language });
      else if (chatLanguage) setLanguage(ctx, chatLanguage);
      // The ad that brought them (ctwa_clid for Meta) is only added when the lead has none.
      if (ref && !cleanReferral(ctx.lead.referral)) setLead(ctx, { referral: ref, ...(ref.ctwa_clid && !ctx.lead.ctwaClid ? { ctwaClid: ref.ctwa_clid } : {}) });

      const key = SERVICE_KEYS.includes(salesKey) ? salesKey : "other";
      const plan = optionsFromPlan(options, { amount: price, chosenOption: choice, salesKey: key });
      const title = serviceName ? clamp(String(serviceName), 120) : null;
      setBrief(ctx, {
        origin: BOT_CONTROL_ORIGIN,
        services: [key],
        ...(title ? { serviceTitle: title } : {}),
        ...(key === "other" && title ? { serviceText: title } : {}),
        ...businessFields(business),
        answers: cleanAnswers(given),
        understandDone: true,
        pending: null,
        inspiration: { links: [], chosen: null, skipped: true, source: BOT_CONTROL_ORIGIN },
        scenarioId: plan.rowId,
        optionTexts: { basic: plan.basic.includes.join(", ") || null, recommended: plan.recommended.includes.join(", ") || null },
        summaryFor: `${choice}:${price}`,
        startedAt: new Date(now()).toISOString(),
      });
      const account = user?.id ? user : await resolveUser(ctx);
      if (account?.id) attachUser(ctx, account);
      const userId = account?.id || projectRow.ownerId || ctx.lead.userId || null;
      const name = !ctx.lead.displayName && looksReal(account?.fullName) ? { displayName: clamp(account.fullName, 120) } : {};
      setLead(ctx, { projectId, amount: price, chosenOption: choice, options: plan, ...(userId ? { userId } : {}), ...name });
      setStage(ctx, STAGES.PROPOSAL);
      if (ctx.turn?.session) ctx.turn.session.lastProjectId = projectId;
      await persist(ctx);

      const { link, linkError } = await createPayLink(ctx, { user: account, project: projectRow, amount: price });
      await sendPayStep(ctx, { amount: price, project: projectRow, link, linkError, body: payBody, payButton });
      await finishTurn(ctx);
      return link?.shortUrl ? { ok: true, linkSent: true } : { ok: true, linkSent: false, error: linkError || "NO_LINK" };
    } catch (error) {
      logger.error?.("[WhatsApp Sales] startFromProposal failed:", error?.stack || error?.message || error);
      if (ctx) await persist(ctx).catch(() => null);
      return fail(String(error?.code || "ERROR"));
    }
  };

  /** "Send the link again" for a lead at the proposal: the open link, or a fresh one after a failed/expired payment. */
  const resendPayLink = async (turn) => {
    const phone = digits(turn?.phone);
    if (!phone) return false;
    try {
      const lead = await leadStore.get(phone);
      if (!lead?.id || lead.stage !== STAGES.PROPOSAL || !lead.projectId || !(Number(lead.amount) > 0)) return false;
      const ctx = makeCtx(turn, lead);
      setLead(ctx, { lastInboundAt: new Date(now()) });
      const sent = await sendPayLinkAgain(ctx);
      if (sent) await finishTurn(ctx);
      else await persist(ctx);
      return sent;
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] resendPayLink failed:", error?.message || error);
      return false;
    }
  };

  /**
   * "Talk to a human" for any number, also one without a lead: the wa.me button to the client, the alert
   * (with the proposal link when there is one and the recent chat) to the Talk number, alert numbers once.
   * chat: [{ role: "client" | "bot", text }] from the other engine (used instead of this flow's own chat).
   */
  const talkToHuman = async (turn, { chat = [], note = "", reason = "button", engine = "bot_control" } = {}) => {
    const phone = digits(turn?.phone);
    if (!phone) return false;
    try {
      const handOver = chatLinesFrom(chat);
      const extra = clamp(String(note || "").trim(), 300) || null;
      const lead = await leadStore.get(phone);
      if (lead?.id) {
        const ctx = makeCtx(turn, lead);
        setLead(ctx, { lastInboundAt: new Date(now()) });
        await talkToExpert(ctx, reason, { chat: handOver, note: extra });
        await finishTurn(ctx);
        return true;
      }
      // No lead yet (no plan reached): the same hand-off, nothing saved.
      const language = [turn.lang, turn.session?.state?.lang].find((value) => LANGS.has(value)) || "en";
      const ctx = makeCtx(turn, { id: null, phone, stage: null, language, displayName: clamp(turn.user?.fullName || turn.senderName || "", 120) || null, brief: {}, options: null });
      await talkToExpert(ctx, reason, { chat: handOver, note: extra, engine: engine === "sales_bot" ? "sales_bot" : "bot_control" });
      return true;
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] talkToHuman failed:", error?.message || error);
      return false;
    }
  };

  /** Runs one operation with the Bot Control texts: the turn's own t, else getBotTexts(); never throws for them. */
  const withBotTexts = async (turn, work) => {
    if (inBotTextsScope()) return work();
    let texts = typeof turn?.t === "function" ? turn.t : null;
    if (!texts && typeof getBotTexts === "function") {
      try {
        texts = (await getBotTexts(LANGS.has(turn?.lang) ? turn.lang : "en")) || null;
      } catch (error) {
        logger.warn?.("[WhatsApp Sales] Bot Control texts unavailable:", error?.message || error);
        texts = null;
      }
    }
    return withBotTextsScope(texts, work);
  };

  return {
    handle: (turn, options) => withBotTexts(turn, () => handle(turn, options)),
    onPaid: (input) => withBotTexts(null, () => onPaid(input)),
    onFailed: (input) => withBotTexts(null, () => onFailed(input)),
    autoChoose: (lead) => withBotTexts(null, () => autoChoose(lead)), // round 5 (P3): the scheduler's "Let us choose"
    sendToLead,
    getLead,
    hasLeadForProject,
    noteInbound,
    noteClientMessage,
    trackStep,
    setOptOut,
    markBot,
    startFromProposal: (input = {}) => withBotTexts(input?.turn, () => startFromProposal(input)),
    resendPayLink: (turn) => withBotTexts(turn, () => resendPayLink(turn)),
    talkToHuman: (turn, options) => withBotTexts(turn, () => talkToHuman(turn, options)),
  };
};
