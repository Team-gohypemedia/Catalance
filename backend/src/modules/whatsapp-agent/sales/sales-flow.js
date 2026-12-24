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
import { buildProposal, installmentRows, serviceDef } from "./proposal-doc.js";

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
    "Your proposal is ready: {total} + GST in total. Pay in 3 parts: 20% to start, 40% when you approve the design, 40% when the work is done. If you don't like the design, you get the 20% back. Right after paying, you choose your expert from profiles with ratings and past work.",
  pay_button: "Start for {amount}",
  paid: "Payment received, thank you {name}! Now choose the experts you'd like to send your project to.",
  invoice_note: "Your GST invoice will come by email.",
  experts_intro: "Tap Send request on the experts you like, or send it to the top 3.",
  experts_sent: "Sent to {count} experts. You'll hear back here within 24 hours, usually much sooner.",
  still_finding: "Still finding the best fit, I'll update you by tomorrow.",
  pay_failed: "Looks like the payment didn't go through. Want to try again?",
  later: "Sure, message me any time.",
  think: "Sure, take your time. Your plan is saved, just message me whenever you're ready.",
  busy_q: "No problem! When should I remind you?",
  talk_reply: "Sure! Tap below and our expert will chat or call you.",
  after_hours: "Our team replies after 9am.",
  talk_prefill: "Hi, my Catalance proposal {id}: {business} {service}, {amount}. I'd like to talk to an expert.",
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
  "fixed.refund": "If you don't like the design, you get the 20% back.",
  "fixed.gst": "Yes, a GST invoice is sent to your email for every payment.",
  "fixed.who": "Catalance is a registered company with its office in Okhla, New Delhi.",
  "fixed.login": "No signup needed. This WhatsApp number is your Catalance account.",
  "fixed.hours": "Our team is available Mon to Sat, 9am to 9pm.",
  "fixed.no_expert": "If no expert accepts within 48 hours, your 20% is refunded in full.",
  "trust.scam": "Fair question. You pay a registered company, not a stranger, only 20% to start, and if you don't like the design you get it back. You get a GST invoice for every payment.",
  "trust.pay_before": "Only 20%, so the expert can start. The next 40% comes only after you approve the design, and the last 40% when the work is done.",
  "trust.pay_after": "We split it so neither side takes a risk: 20% to start, the rest as you see the work.",
  "trust.cash_emi": "Payments are by UPI, card or net banking. The 3 part payment works like an easy plan, so you never pay a big amount at once.",
  "trust.expert_disappears": "That's exactly why you have a project manager. Making sure the work is delivered on time is their job, not yours.",
  "trust.direct_deal": "All work stays on Catalance so your payment and the work are both protected. You can chat with your expert and project manager any time.",
  "trust.cheaper_elsewhere": "They can be. Here you get an agreed price, a project manager, payment in parts and your 20% back if the design isn't right, so your money is safe.",
  "trust.cheaper": "Sure, we can keep the must haves and drop the extras. For {amount} you'd get {scope}.",
  "trust.past_work": "Every expert's profile shows their past work and ratings, and you choose who you like.",
  "trust.ownership": "You do. After the final payment, the website, files and logins are handed over to you.",
  "trust.domain_hosting": "They are usually separate. Your proposal shows the exact cost, with no hidden charges.",
  "trust.changes": "3 rounds of changes on the design, and 7 days of free bug fixes after launch.",
  "trust.deadline": "Your project manager tracks every date and updates you here on WhatsApp.",
  "trust.fast": "For good quality a {service} needs about {time}. A simpler version can be faster.",
  "trust.privacy": "No. Your proposal and details are private and only seen by the experts you choose.",
  "trust.location": "Catalance is a registered company with its office in Okhla, New Delhi. Most work is done online, and you can talk to our team any time.",
  "trust.bot": "I'm Catalance's assistant. If you'd like to talk to a person, it's one tap away.",
  "trust.improve_site": "Yes. A redesign usually costs {low} to {high} depending on how much changes. Share the link and I'll suggest the best option.",
  "trust.multi_service": "We can do all of it together. I'll make one plan with a price for each part and the total.",
  "trust.freelancer": "Welcome! You can join as an expert here: {link}.",
  "trust.think": "Sure, take your time. Your plan is saved, just message me whenever you're ready.",
  "trust.experts_before_pay": "You'll see full profiles with ratings and past work right after the 20%, and you choose.",
  "trust.quality": "You see the design before paying anything more. If you don't like it after 3 rounds of changes, your 20% comes back.",
  "trust.gst": "Yes, prices are + 18% GST, and you get a GST invoice by email for every payment.",
  "trust.call_first": "Sure! Tap below and our expert will chat or call you.",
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
  talk: "Talk to an expert",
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
  style: "Style {n}",
  menu: "Menu",
  choose_service: "Choose service",
  choose_business: "Choose business",
  hire: "Hire {name}",
  add_it: "Add it",
  no_thanks: "No thanks",
  go_ahead: "Go with {price}",
});

// Short connecting lines of the flow itself (not in the spec's script), in the three languages.
const LOCAL = Object.freeze({
  summary_title: { en: "Here's what you told me:", hi: "आपने जो बताया:", hinglish: "Aapne jo bataya:" },
  more_q: { en: "Any questions? I'm here.", hi: "कोई सवाल हो तो पूछिए, मैं यहीं हूँ।", hinglish: "Koi sawaal ho to poochiye, main yahin hoon." },
  your_x: { en: "your {x}", hi: "आपके {x}", hinglish: "aapke {x}" },
  choose: { en: "Choose", hi: "चुनिए", hinglish: "Chuniye" },
  pick_option: { en: "Which option would you like?", hi: "आप कौन सा विकल्प चाहेंगे?", hinglish: "Aap kaunsa option chahenge?" },
  choose_experts: {
    en: "Choose the experts you'd like to send your project to.",
    hi: "वे एक्सपर्ट चुनिए जिन्हें आप अपना प्रोजेक्ट भेजना चाहते हैं।",
    hinglish: "Woh experts chuniye jinhe aap apna project bhejna chahte hain.",
  },
  remind_set: { en: "Done, I'll remind you {when}.", hi: "ठीक है, मैं आपको {when} याद दिला दूँगा।", hinglish: "Theek hai, main aapko {when} yaad dila dunga." },
  when_evening: { en: "this evening", hi: "आज शाम", hinglish: "aaj shaam" },
  when_tomorrow: { en: "tomorrow", hi: "कल", hinglish: "kal" },
  ok: { en: "No problem.", hi: "कोई बात नहीं।", hinglish: "Koi baat nahi." },
  addon_yes: {
    en: "Noted! Our team will message you about it here.",
    hi: "नोट कर लिया! हमारी टीम आपको यहीं इसके बारे में मैसेज करेगी।",
    hinglish: "Note kar liya! Hamari team aapko yahin iske baare mein message karegi.",
  },
  discount_early: {
    en: "Sure. Once I know what you need, I'll show you a smaller option too.",
    hi: "ज़रूर। आपकी ज़रूरत समझकर मैं एक छोटा विकल्प भी दिखाऊँगा।",
    hinglish: "Zaroor. Aapki zaroorat samajhkar main ek chhota option bhi dikhaunga.",
  },
  proposal_not_ready: {
    en: "I'll share the proposal link as soon as it's ready.",
    hi: "प्रपोज़ल तैयार होते ही मैं लिंक भेज दूँगा।",
    hinglish: "Proposal ready hote hi main link bhej dunga.",
  },
  open_proposal: {
    en: "Tap below to open your proposal. You'll be signed in automatically (link valid for 15 minutes).",
    hi: "अपना प्रपोज़ल खोलने के लिए नीचे टैप करें। आप अपने आप साइन इन हो जाएँगे (लिंक 15 मिनट तक चलेगा)।",
    hinglish: "Apna proposal kholne ke liye neeche tap karein. Aap apne aap sign in ho jayenge (link 15 minute tak chalega).",
  },
  open_project: {
    en: "Tap below to open your project. You'll be signed in automatically (link valid for 15 minutes).",
    hi: "अपना प्रोजेक्ट खोलने के लिए नीचे टैप करें। आप अपने आप साइन इन हो जाएँगे (लिंक 15 मिनट तक चलेगा)।",
    hinglish: "Apna project kholne ke liye neeche tap karein. Aap apne aap sign in ho jayenge (link 15 minute tak chalega).",
  },
  pay_link_later: {
    en: "Our team will send you the payment link here shortly.",
    hi: "हमारी टीम जल्द ही यहीं पेमेंट लिंक भेजेगी।",
    hinglish: "Hamari team jaldi hi yahin payment link bhejegi.",
  },
  cant_answer: { en: "Good question. Our expert can answer that best.", hi: "अच्छा सवाल है। इसका सही जवाब हमारे एक्सपर्ट देंगे।", hinglish: "Achha sawaal hai. Iska sahi jawab hamare expert denge." },
  error: {
    en: "Sorry, something went wrong on our side. Please try again in a moment, or talk to our expert.",
    hi: "माफ़ कीजिए, हमारी तरफ़ कुछ गड़बड़ हो गई। थोड़ी देर में फिर कोशिश करें, या हमारे एक्सपर्ट से बात करें।",
    hinglish: "Sorry, hamari taraf kuch gadbad ho gayi. Thodi der mein phir try karein, ya hamare expert se baat karein.",
  },
  request_failed: {
    en: "I couldn't send it right now. Our team will help you choose.",
    hi: "अभी भेज नहीं पाया। हमारी टीम चुनने में आपकी मदद करेगी।",
    hinglish: "Abhi bhej nahi paaya. Hamari team chunne mein aapki madad karegi.",
  },
  hire_failed: { en: "I couldn't complete that right now. Our team will help you.", hi: "अभी यह पूरा नहीं हो पाया। हमारी टीम आपकी मदद करेगी।", hinglish: "Abhi yeh poora nahi ho paaya. Hamari team aapki madad karegi." },
  no_price: {
    en: "For this kind of work our expert will give you the exact price. Tap below to talk to them.",
    hi: "इस तरह के काम की सही कीमत हमारे एक्सपर्ट बताएँगे। बात करने के लिए नीचे टैप करें।",
    hinglish: "Is tarah ke kaam ki sahi price hamare expert batayenge. Baat karne ke liye neeche tap karein.",
  },
  new: { en: "New", hi: "नया", hinglish: "New" },
  reviews: { en: "reviews", hi: "रिव्यू", hinglish: "reviews" },
  review: { en: "review", hi: "रिव्यू", hinglish: "review" },
  projects_done: { en: "{n} projects done", hi: "{n} प्रोजेक्ट पूरे", hinglish: "{n} projects done" },
  project_done: { en: "1 project done", hi: "1 प्रोजेक्ट पूरा", hinglish: "1 project done" },
  delivery: { en: "Delivery: {time}", hi: "डिलीवरी: {time}", hinglish: "Delivery: {time}" },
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
  ["social", /social media|instagram|reels/],
  ["ads", /\bads\b|advertis|meta ads|google ads/],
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
} = {}) => {
  if (!leadStore) throw new Error("createSalesFlow needs a leadStore");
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

  // ---------------------------------------------------------------- texts
  const t = (key, language = "en", vars = {}) => {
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
    let value = null;
    try {
      value = answers?.label?.(key, language, vars);
    } catch {
      value = null;
    }
    if (typeof value === "string" && value.trim() && value.trim() !== key) return value;
    return fill(FALLBACK_LABELS[key] || key, vars);
  };
  const local = (key, language = "en", vars = {}) => fill(LOCAL[key]?.[language] || LOCAL[key]?.en || "", vars);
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
    return !/[aeiouy\u0900-\u097F]/i.test(value) || /^(.)\1{3,}$/.test(value) || /^(asdf|qwer|zxcv|hjkl)/.test(value);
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
    session.state.salesHistory = list.slice(-10);
  };
  const history = (ctx) => (Array.isArray(ctx.turn?.session?.state?.salesHistory) ? ctx.turn.session.state.salesHistory.slice(-8) : []);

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
    if (typeof handoff?.alertTeam !== "function") return;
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

  // ---------------------------------------------------------------- brief updates
  const setServices = (ctx, keys) => {
    const list = uniq(keys.filter((key) => SERVICE_KEYS.includes(key))).slice(0, 2);
    if (!list.length) return;
    const current = ctx.brief.services || [];
    if (list.join(",") === current.join(",")) return;
    const changes = { services: list };
    if (current[0] && current[0] !== list[0]) {
      // Another main service: plan again (answers given so far stay, nothing is asked twice).
      Object.assign(changes, { understandDone: false, pending: null, inspiration: null, questionCount: 0, optionTexts: null, scenarioId: null, prefetched: false });
      setLead(ctx, { options: null, chosenOption: null, amount: null });
    } else if (current.length && ctx.lead.options) {
      setLead(ctx, { options: null, chosenOption: null, amount: null });
    }
    setBrief(ctx, changes);
  };

  /** B's extracted fields → brief, every turn (so steps the lead already answered are skipped). */
  const mergeFields = (ctx, fields = {}, pending = null, answer = null) => {
    if (!fields || typeof fields !== "object") return;
    const brief = ctx.brief;
    const beforeOptions = stageIndex(ctx.lead.stage) < stageIndex(STAGES.OPTIONS);
    if (Array.isArray(fields.services) && fields.services.length && beforeOptions) setServices(ctx, fields.services);
    const changes = {};
    if (typeof fields.serviceText === "string" && fields.serviceText.trim()) changes.serviceText = clamp(fields.serviceText, 200);
    if (fields.business && BUSINESS_KEYS.includes(fields.business) && beforeOptions) {
      changes.business = fields.business;
      if (fields.business !== "other") changes.awaitingBusinessOther = false;
    }
    for (const key of ["businessText", "businessName", "city"]) {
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
      if (!/^[a-z_]{2,40}$/.test(topic) || FORBIDDEN_TOPICS.includes(topic) || value === null || value === undefined) continue;
      const text = clamp(Array.isArray(value) ? value.join(", ") : String(value), 300);
      if (!text) continue;
      // A typed reply that is not really an answer ("asdfgh", "not sure") is never saved.
      if (pending?.topic === topic && answer && answer.valid === false) continue;
      topics[topic] = { q: pending?.topic === topic ? pending.text : null, a: text, at: new Date(now()).toISOString() };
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
      setServices(ctx, [key]);
      setBrief(ctx, { fromAd: true });
    }
  };

  const resetForNewProject = (ctx) => {
    for (const key of Object.keys(ctx.brief)) delete ctx.brief[key];
    ctx.briefDirty = true;
    setLead(ctx, {
      stage: STAGES.HELLO, projectId: null, options: null, chosenOption: null, amount: null, followUpStage: null, followUpCount: 0,
      nextFollowUpAt: null, followUpsStopped: false, remindAt: null, remindSentAt: null, highValueAlertAt: null,
      leadEventSentAt: null, addOnOfferedAt: null, requestsSentAt: null, noAcceptNotifiedAt: null,
    });
    ctx.isNew = false;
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
      list = [option("smaller", o.smaller.price, "go_ahead")];
      if (Number(o.basic?.price) > Number(o.smaller.price)) list.push(option("basic", o.basic.price, "basic"));
      list.push(talk);
    } else if (Number(o.basic?.price) > 0 && Number(o.basic.price) === Number(o.recommended?.price)) {
      // A budget at the row's low gives one price: one option button.
      list = [option("recommended", o.recommended.price, "go_ahead"), talk];
    } else list = [option("basic", o.basic?.price, "basic"), option("recommended", o.recommended?.price, "recommended"), talk];
    list = list.filter((entry) => entry.id === talk.id || Number(entry.price) > 0);
    const top = Math.max(0, ...list.map((entry) => Number(entry.price) || 0));
    const { highValueThreshold = HIGH_VALUE_THRESHOLD } = await talkSettings();
    // ₹30,000 or more: Talk to an expert comes first (spec "Talk to an expert").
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
      lines.push(
        t(o.unit === "month" ? "options_monthly" : "options", language, {
          name,
          basic: rupees(o.basic?.price, language),
          basicIncludes: texts.basic || clamp(o.scenario, 120),
          recommended: rupees(o.recommended?.price, language),
          recommendedIncludes: texts.recommended || local("more_features", language, { scope: clamp(o.scenario, 100) }),
          time: o.unit === "month" ? o.time : String(o.time || "").replace(/^./, (c) => c.toLowerCase()),
        })
      );
    }
    const minDays = minDaysOf(o.time);
    if (Number(b.wantsByDays) > 0 && minDays && Number(b.wantsByDays) < minDays && o.unit !== "month") {
      lines.push(t("fast_delivery", language, { service: svcName(primaryKey(ctx), language), time: o.time }));
    }
    const buttons = await optionChoices(ctx);
    return say(ctx, buildButtons({ body: join(...lines), buttons }), { kind: "options" });
  };

  const sendProposalButtons = async (ctx, prefix = null) => {
    const language = L(ctx);
    return say(ctx, buildButtons({ body: join(prefix, local("more_q", language)), buttons: [talkButton(language), { id: buttonId(BTN.VIEW_PROPOSAL), title: lbl("view_proposal", language) }] }));
  };

  const sendSeeExperts = async (ctx, prefix = null) => {
    const language = L(ctx);
    return say(ctx, buildButtons({ body: join(prefix, local("choose_experts", language)), buttons: [{ id: buttonId(BTN.SEE_EXPERTS), title: lbl("see_experts", language) }, talkButton(language)] }));
  };

  const sendExpertsFooter = async (ctx, prefix = null) => {
    const language = L(ctx);
    return say(ctx, buildButtons({ body: join(prefix, t("experts_intro", language)), buttons: [{ id: buttonId(BTN.SEND_TOP3), title: lbl("send_top3", language) }, talkButton(language)] }));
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
      topics: { ...(ctx.brief.topics || {}), [pending.topic]: { q: pending.text, a: answerText, at: new Date(now()).toISOString() } },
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
    [b.serviceText, b.businessText, ...(b.notes || []), ...Object.values(b.topics || {}).map((entry) => entry?.a), b.recommendation?.accepted ? (b.recommendation.items || []).join(", ") : null]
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
    setLead(ctx, { options });
    setBrief(ctx, { scenarioId: row.id });
    let includes = null;
    if (!(Array.isArray(options.parts) && options.parts.length) && typeof responder?.describeOptions === "function") {
      typing(ctx);
      try {
        includes = await responder.describeOptions({ brief: b, options, language: L(ctx) });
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
    return advance(ctx);
  };

  const summaryText = (ctx) => {
    const b = ctx.brief;
    const language = L(ctx);
    const o = ctx.lead.options || {};
    const amount = Number(ctx.lead.amount) || 0;
    const service = (b.services || []).map((key) => (key === "other" && b.serviceText ? clamp(b.serviceText, 60) : svcName(key, language))).join(" + ");
    const who = uniq([clamp(b.businessName, 60), businessWord(ctx), clamp(b.city, 40)]).join(", ");
    const answered = Object.values(b.topics || {}).map((entry) => clamp(entry?.a, 60)).filter(Boolean).slice(0, 5);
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
    return [local("summary_title", language), `• ${upper(service)}${who ? ` – ${upper(who)}` : ""}`, answered.length ? `• ${answered.join(", ")}` : null, style ? `• ${style}` : null, `• ${choice} + GST`]
      .filter(Boolean)
      .join("\n");
  };

  /** Step 5: summary, silent account, DRAFT project with the template proposal, 20% pay link. */
  const proposalStep = async (ctx) => {
    const lead = ctx.lead;
    const b = ctx.brief;
    const language = L(ctx);
    if (lead.projectId && stageIndex(lead.stage) >= stageIndex(STAGES.PROPOSAL)) return askStep(ctx);
    const amount = Math.round(Number(lead.amount) || 0);
    if (!amount || !lead.chosenOption) return optionsStep(ctx);
    await say(ctx, buildText(summaryText(ctx)), { kind: "free" });
    typing(ctx);
    let project = null;
    let user = null;
    try {
      const clientName = proposalName(ctx);
      user = await resolveUser(ctx);
      if (!user) {
        const created = await platform.createWhatsappUser({ phone: lead.phone, fullName: clientName || clamp(b.businessName, 120) || undefined, role: "CLIENT" });
        user = created?.user || null;
      }
      if (!user?.id) throw new Error("account not created");
      attachUser(ctx, user);
      const flow = await flowSettings();
      const { markdown, draft } = buildProposal({
        brief: b,
        options: lead.options,
        chosenOption: lead.chosenOption,
        amount,
        clientName: clientName || (looksReal(user.fullName) ? user.fullName : null),
        includes: b.optionTexts,
        installments: pricing?.installments,
      });
      project = await platform.createProjectFromDraft({ user, draft, markdown, status: flow.marketplacePublic ? "OPEN" : "DRAFT" });
      if (!project?.id) throw new Error("project not created");
      setLead(ctx, { projectId: project.id, userId: user.id, ...(clientName ? { displayName: clamp(clientName, 120) } : {}) });
      setStage(ctx, STAGES.PROPOSAL);
      if (ctx.turn?.session) ctx.turn.session.lastProjectId = project.id;
      await persist(ctx);
    } catch (error) {
      logger.error?.("[WhatsApp Sales] proposal not saved:", error?.message || error);
      await say(ctx, buildButtons({ body: local("error", language), buttons: [talkButton(language)] }));
      await alertTeam(ctx, "WhatsApp proposal could not be saved", String(error?.message || error));
      return;
    }

    let link = null;
    let linkError = null;
    if (typeof payments?.createLink === "function") {
      try {
        link = await payments.createLink({ lead: leadView(ctx), user, project, clientPrice: amount });
      } catch (error) {
        // RAZORPAY_NOT_CONFIGURED / RAZORPAY_ERROR / ...: no pay link this time.
        linkError = String(error?.code || "ERROR");
        logger.warn?.(`[WhatsApp Sales] pay link failed (${linkError}):`, error?.message || error);
      }
    } else {
      linkError = "NO_PAYMENTS";
    }
    const rate = Number(lead.options?.gstRate) || GST_RATE;
    const rows = installmentRows(amount, { gstRate: rate, installments: pricing?.installments });
    const payTotal = Number(link?.amounts?.total) || rows[0].total;
    const allowedPrices = [amount, payTotal, ...rows.flatMap((row) => [row.base, row.gst, row.total])];
    const proposalText = t("proposal", language, { total: rupees(amount, language) });
    if (link?.shortUrl) {
      await say(ctx, buildCtaUrl({ body: proposalText, displayText: t("pay_button", language, { amount: rupees(payTotal, language) }), url: link.shortUrl }), {
        kind: "free",
        allowedPrices,
      });
    } else {
      // No pay link: tell the lead kindly, offer Talk to an expert (buttons below), alert the team.
      await say(ctx, buildText(join(proposalText, local("pay_link_later", language))), { kind: "free", allowedPrices });
      await alertTeam(ctx, "WhatsApp pay link could not be created", `Project ${project.id}, amount ${amount}, reason ${linkError || "no_link"}`);
    }
    await sendProposalButtons(ctx);
    // After the replies: Meta LeadSubmitted and the ₹30,000+ alert (both never throw by contract).
    await Promise.allSettled([
      Promise.resolve().then(() => metaEvents?.sendLeadSubmitted?.({ lead: leadView(ctx), project })),
      Promise.resolve().then(() => handoff?.alertHighValue?.({ lead: leadView(ctx), project, amount })),
    ]);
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

  const expertCard = (card, language) => {
    const reviews = Number(card.reviewCount) || 0;
    const rating = Number(card.rating) > 0 ? `★${Number(card.rating).toFixed(1)} (${reviews} ${local(reviews === 1 ? "review" : "reviews", language)})` : local("new", language);
    const links = (Array.isArray(card.links) ? card.links : []).filter((link) => link?.url).slice(0, 2);
    const body = [
      `*${clamp(card.name, 60)}*`,
      card.headline ? clamp(card.headline, 60) : null,
      rating,
      Number(card.projectsDone) > 1 ? local("projects_done", language, { n: Number(card.projectsDone) }) : Number(card.projectsDone) === 1 ? local("project_done", language) : null,
      ...links.map((link) => `${link.title ? `${clamp(link.title, 40)}: ` : ""}${link.url}`),
      card.deliveryTime ? local("delivery", language, { time: clamp(card.deliveryTime, 40) }) : null,
    ]
      .filter(Boolean)
      .join("\n");
    return buildButtons({ body, buttons: [{ id: buttonId(BTN.SEND_REQUEST, card.freelancerId), title: lbl("send_request", language) }], image: card.photoUrl || null });
  };

  /** Step 7: up to 5 expert cards (photo, rating, projects, past work, time) + Send to top 3. */
  const showExperts = async (ctx) => {
    const language = L(ctx);
    if (!ctx.lead.projectId) return askStep(ctx);
    if (stageIndex(ctx.lead.stage) < stageIndex(STAGES.PAID)) {
      await say(ctx, buildText(t("trust.experts_before_pay", language)), { kind: "answer" });
      return askStep(ctx);
    }
    typing(ctx);
    let cards = [];
    if (typeof experts?.top === "function") {
      try {
        cards = await experts.top({
          projectId: ctx.lead.projectId,
          service: primaryKey(ctx),
          business: ctx.brief.business,
          businessText: ctx.brief.businessText || null,
          amount: Number(ctx.lead.amount) || null,
          limit: 5,
          excludeIds: ctx.brief.sentIds || [],
        });
      } catch (error) {
        logger.warn?.("[WhatsApp Sales] experts.top failed:", error?.message || error);
      }
    }
    cards = (Array.isArray(cards) ? cards : []).filter((card) => card?.freelancerId).slice(0, 5);
    if (!cards.length) {
      await say(ctx, buildButtons({ body: t("still_finding", language), buttons: [talkButton(language)] }), { kind: "free" });
      if (await onceEvent(ctx.lead.id, "no_experts_alert")) await alertTeam(ctx, "No experts found for a paid WhatsApp lead", briefText(ctx.brief));
      return;
    }
    setBrief(ctx, { expertIds: cards.map((card) => String(card.freelancerId)) });
    if (stageIndex(ctx.lead.stage) < stageIndex(STAGES.EXPERTS)) setStage(ctx, STAGES.EXPERTS);
    for (const card of cards) await say(ctx, expertCard(card, language), { kind: "free" });
    return sendExpertsFooter(ctx);
  };

  const sendRequests = async (ctx, ids) => {
    const language = L(ctx);
    const already = new Set(ctx.brief.sentIds || []);
    const fresh = uniq(ids.map((id) => String(id || "").trim())).filter((id) => id && !already.has(id));
    if (!ctx.lead.projectId) return askStep(ctx);
    if (!fresh.length) {
      if (already.size) return say(ctx, buildText(t("experts_sent", language, { count: already.size })));
      return showExperts(ctx);
    }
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
    if (!sent.length) {
      await say(ctx, buildButtons({ body: local("request_failed", language), buttons: [talkButton(language)] }));
      await alertTeam(ctx, "WhatsApp expert request failed", JSON.stringify(result?.skipped || []).slice(0, 500));
      return;
    }
    const all = uniq([...already, ...sent]);
    setBrief(ctx, { sentIds: all });
    if (!ctx.lead.requestsSentAt) setLead(ctx, { requestsSentAt: new Date(now()) });
    if (stageIndex(ctx.lead.stage) < stageIndex(STAGES.SENT)) setStage(ctx, STAGES.SENT);
    await say(ctx, buildText(t("experts_sent", language, { count: all.length })), { kind: "free" });
    return maybeOfferAddOn(ctx);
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

  const retryPayment = async (ctx) => {
    const language = L(ctx);
    if (!ctx.lead.projectId || typeof payments?.createLink !== "function") return askStep(ctx);
    if (stageIndex(ctx.lead.stage) >= stageIndex(STAGES.PAID)) return askStep(ctx);
    try {
      const latest = typeof payments.latestForProject === "function" ? await payments.latestForProject(ctx.lead.projectId) : null;
      if (latest && PAID_STATUSES.has(String(latest.status))) return askStep(ctx);
      const retryOf = latest && RETRYABLE_STATUSES.has(String(latest.status)) ? latest.id : null;
      const user = await resolveUser(ctx);
      const project = await getProject(ctx.lead.projectId);
      const link = await payments.createLink({ lead: leadView(ctx), user, project, clientPrice: ctx.lead.amount, retryOf });
      if (!link?.shortUrl) throw new Error("no link");
      return say(ctx, buildCtaUrl({ body: t("pay_failed", language), displayText: lbl("try_again", language), url: link.shortUrl }), { allowedPrices: [Number(link.amounts?.total) || 0] });
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] retry link failed:", error?.code || error?.message || error);
      await say(ctx, buildButtons({ body: local("hire_failed", language), buttons: [talkButton(language)] }));
      if (error?.code !== "RETRY_LIMIT") await alertTeam(ctx, "WhatsApp pay link could not be created", `Project ${ctx.lead.projectId}: ${error?.code || error?.message || error}`);
    }
  };

  // ---------------------------------------------------------------- "any time" intents
  const talkToExpert = async (ctx, reason) => {
    const language = L(ctx);
    const project = await getProject(ctx.lead.projectId);
    let url = null;
    let outsideHours = null;
    if (typeof handoff?.talkToExpert === "function") {
      try {
        const result = await handoff.talkToExpert({ lead: leadView(ctx), project, user: ctx.turn?.user || null, reason });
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
      setLead(ctx, { talkToExpertAt: new Date(now()) });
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

  const stopFollowUps = async (ctx) => {
    setLead(ctx, { followUpsStopped: true, nextFollowUpAt: null, remindAt: null });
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
        reply = await responder.answerQuestion({ question: result?.question || text, lead: leadView(ctx), language, settings });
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
    if (ctx.lead.followUpsStopped && ctx.lead.stage !== STAGES.STOPPED) setLead(ctx, { followUpsStopped: false });
    return say(ctx, buildButtons({ body: t("welcome_back", language, { service: svcName(primaryKey(ctx), language) }), buttons: [continueButton(language), talkButton(language)] }), {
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
      if (!b.services?.length && index !== null && SERVICES[index]) setServices(ctx, [SERVICES[index].key]);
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
        if (beforeOptions && SERVICE_KEYS.includes(arg0)) setServices(ctx, [arg0]);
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
      case BTN.HIRE:
        return hire(ctx, arg0);
      case BTN.CONTINUE:
        if (ctx.lead.followUpsStopped && stage !== STAGES.STOPPED) setLead(ctx, { followUpsStopped: false });
        return askStep(ctx);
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
    setLanguage(ctx, detectLanguage(text, ctx.language));
    const pending = await stepPending(ctx);
    typing(ctx);
    const result = await understandText(ctx, text, pending);
    if (LANGS.has(result.language)) setLanguage(ctx, result.language);
    let intent = KNOWN_INTENTS.has(result.intent) ? result.intent : "answer";
    if (intent === "answer" && PRICE_ASK_RE.test(text)) intent = "price"; // the fields (e.g. the service) are still kept
    if (intent !== "freelancer") mergeFields(ctx, result.fields, pending, result.answer);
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
    setLead(ctx, { lastInboundAt: new Date(now()) });
    if (ref && !lead.referral) setLead(ctx, { referral: ref });
    if (ref?.ctwa_clid && !lead.ctwaClid) setLead(ctx, { ctwaClid: ref.ctwa_clid });
    if (turn.user?.id && !lead.userId) setLead(ctx, { userId: turn.user.id });
    if (start) resetForNewProject(ctx);
    if (turn.session) turn.session.step = null; // an old questionnaire step never catches the next message
    let handled = true;
    try {
      handled = (await route(ctx)) !== false;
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
  /**
   * Sends messages to a lead outside a turn: in the 24 h window as normal messages, otherwise the
   * approved template { title, message, link, name? } (link = plain website path or null, never a
   * magic link). Updates lastOutboundAt only (the scheduler's "replied since" check uses lastInboundAt).
   */
  const sendToLead = async (lead, messages = [], { template = null } = {}) => {
    if (!lead?.phone) return { sent: false, via: "none" };
    const list = (Array.isArray(messages) ? messages : [messages]).filter(Boolean);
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
      try {
        const result = await notifyTemplate({
          to: lead.phone,
          userName: lead.displayName || "there",
          title: clamp(template.title || "Catalance", 60),
          message: clamp(template.message || "", 500),
          link: template.link ? absolute(String(template.link)) : null,
          overrideTemplateName: template.name || followups.templateName || null,
        });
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

  /** Step 6: the 20% is paid → "Payment received…" + invoice note + [See experts], within seconds. */
  const onPaid = async ({ prepayment = null, lead = null } = {}) => {
    const current = await findLead(lead, prepayment);
    if (!current) return { sent: false, via: "none" };
    const eventKey = `paid_msg:${prepayment?.id || current.projectId || "x"}`;
    if (!(await onceEvent(current.id, eventKey, { prepaymentId: prepayment?.id || null }))) return { sent: false, via: "none", duplicate: true };
    const language = LANGS.has(current.language) ? current.language : "en";
    const paidText = t("paid", language, { name: paidName(current) });
    const patch = stageIndex(current.stage) < stageIndex(STAGES.PAID) || current.stage === STAGES.STOPPED ? { stage: STAGES.PAID } : {};
    if (Object.keys(patch).length) await leadStore.update(current.id, patch);
    const message = buildButtons({ body: join(paidText, t("invoice_note", language)), buttons: [{ id: buttonId(BTN.SEE_EXPERTS), title: lbl("see_experts", language) }] });
    return sendToLead({ ...current, ...patch }, [message], {
      template: { title: "Payment received", message: paidText, link: current.projectId ? proposalPagePath(current.projectId) : null },
    });
  };

  /** Payment failed or cancelled: one friendly retry with a fresh link + [Talk to an expert]. Never twice. */
  const onFailed = async ({ prepayment = null, lead = null } = {}) => {
    const current = await findLead(lead, prepayment);
    if (!current) return { sent: false, via: "none" };
    if (prepayment?.retryOfId) return { sent: false, via: "none", reason: "retry_used" };
    if (stageIndex(current.stage) >= stageIndex(STAGES.PAID)) return { sent: false, via: "none", reason: "already_paid" };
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
    return sendToLead(current, messages, { template: { title: "Payment not completed", message: text, link: current.projectId ? proposalPagePath(current.projectId) : null } });
  };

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

  return { handle, onPaid, onFailed, sendToLead, getLead, hasLeadForProject, noteInbound };
};
