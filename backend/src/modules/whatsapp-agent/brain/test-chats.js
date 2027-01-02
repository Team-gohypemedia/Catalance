// Saved test chats (Admin → WhatsApp Bot Control → preview → Saved tests): scripted client chats
// played through the REAL agent in the preview sandbox (preview.js runPreviewTurn), then checked.
//
// A test (content.tests, validated in content.js): { id, name, serviceId, persona, steps, reply?,
// businessName? }. Steps are played first, one per turn: { type: "text", text } is typed by the
// client, { type: "tap", button } taps "first" (the first button or list row of the bot's last
// message) or a button id (an exact id, or the start of one, such as "wa_tl:t2"). After the steps
// the runner answers on its own like a cooperative client: it picks the test's service, taps the
// first answer button (never Skip, Menu or Talk to a human), answers "1" to numbered options, types
// a short answer to typed questions, taps "Prepare my proposal" and [Accept ₹X] (round 4: the one price).
// It stops at the proposal (the old two-option card, or the proposal with the pay message).
//
// Checks (TEST_CHECKS): the test's service, no question asked twice, a price before the proposal,
// one price with an Accept button (old chats: the two options), the service's payment plan words,
// no experts before payment, Talk to a human on the card, no dashes or emojis, the proposal
// within Settings → Questions → "Most questions the bot asks", and (round 4) never asking what the
// client already said, the budget or "anything else?", the timeline only when needed, never above
// the test's budget, one language in the whole chat. Optional test fields: budget (rupees, said in
// the first message) and language (en, hinglish, hi). The runner never answers a budget question
// with a number ("Please suggest what fits."), and its other answers take turns.
//
//   runTestChat({ test, content, basePlatform, llm, getPriceTable, getChangeRounds, resume?, budgetMs? })
//     → { done: true, result } | { done: false, resume }   (resume: send it back to carry on, so
//        one request stays well under the proxy's time limit)
//   result → { id, name, serviceId, serviceName, passed, checks: [{ id, label, passed, detail }],
//              transcript: [{ from: "client" | "bot", text, buttonId?, message? }], turns, stopped }
//
// round 8 (B1): persona "client_live" (a client with a project in progress) or "expert_live" (an expert
// hired on one), senior's 2 Jan list 2.2: only the steps are played (no autopilot), then LIVE_TEST_CHECKS:
// the message reaches the project, no price at all, Talk to a human, clean text, the client's language. A
// step that starts a New project carries on to the price like any test, with the usual checks.
// The language check follows round 8's rule (chat-language.js): a whole message in another language
// switches the chat, short words never do.

import { PLAN_LANGUAGES, defaultPaymentPlanFor, describePaymentPlan, planOrDefault } from "../../projects/service-payment-plan.js";
import { DEFAULT_PRICE_TABLE, priceFor, salesKeyFor } from "../pricing-answers.js";
import { toClientText, toPlainText } from "../plain-words.js";
import { anythingElseIn, budgetAskIn, isAdSpendText, isBudgetAsk, sameQuestion, withoutBudgetAsk } from "../question-guard.js"; // round 8 (lead): withoutBudgetAsk
import { applyChatLanguage, chatLanguage, confidentLanguage } from "../chat-language.js"; // round 8 (B1): applyChatLanguage
import { DEFAULT_SERVICE_ORDER, resolveBotSettings } from "./settings.js";
import { TEST_EXPECT_IDS } from "./content.js"; // round 8 (lead)
import { runPreviewTurn } from "./preview.js";

export const TEST_CHAT_MAX_TURNS = 16;
export const TEST_CHAT_BUDGET_MS = 40000;

export const TEST_CHECKS = Object.freeze([
  { id: "right_service", label: "Works on the test's service" },
  { id: "no_repeat", label: "No question asked twice" },
  { id: "range_first", label: "Price shown before the proposal" },
  // round 4 (B1): one price and [Accept ₹X] (no "Recommended" / "Smaller start" any more).
  { id: "one_price", label: "One price with an Accept button" },
  { id: "right_plan", label: "Says this service's payment plan" },
  { id: "no_experts", label: "No experts shown before payment" },
  { id: "talk_to_human", label: "Talk to a human offered with the price" },
  { id: "clean_text", label: "No dashes or emojis" },
  { id: "max_questions", label: "Proposal within the question limit" },
  // Round 4: the senior's conversation rules.
  { id: "asks_known", label: "Never asks what the client already said" },
  { id: "asks_budget", label: "Never asks the budget" },
  { id: "anything_else", label: "Never asks \"anything else?\"" },
  { id: "asks_timeline", label: "Timeline asked only when needed" },
  { id: "above_budget", label: "Never recommends above the client's budget" },
  { id: "language_switch", label: "Replies in the client's language" }, // round 8 (B1): was "One language in the whole chat"
]);

// round 8 (B1): the checks of a chat from a number with a live project (personas below).
export const LIVE_TEST_PERSONAS = Object.freeze(["client_live", "expert_live"]);
export const LIVE_TEST_CHECKS = Object.freeze([
  { id: "live_to_project", label: "The message goes to the live project" },
  { id: "live_no_price", label: "No price or price range" },
  { id: "live_human", label: "Talk to a human offered" },
  { id: "clean_text", label: "No dashes or emojis" },
  { id: "language_switch", label: "Replies in the client's language" },
]);
// round 8 (lead): extra checks a test asks for in its "expect" list (senior's 2 Jan list 3.10, the launch tests).
// "afterPrice" is what the client types once the price card shows, instead of tapping Accept.
export const EXPECT_CHECKS = Object.freeze([
  { id: "price_kept", label: "After the client's message, the same price card with Accept comes back" },
  { id: "smaller_or_human", label: "A discount ask gets a smaller start or Talk to a human" },
  { id: "budget_split", label: "Several services: one service never takes the whole budget" },
  { id: "within_budget", label: "The price respects the budget the client wrote" },
  { id: "abroad_answer", label: "A client abroad gets an answer about currency or cards" },
].filter((check) => TEST_EXPECT_IDS.includes(check.id)));
const LIVE_REPLY_ID = /^wa_lp:open:/;
const LIVE_ASK_ID = /^wa_lp:(about|new|pick)\b/;
const HUMAN_ID = /^wa_(human$|lp:human\b)/;

// ------------------------------------------------------------------ starter tests
// One per service of the bot's default list; the first message gives the goal, the city and the timeline.
const STARTER_SCRIPTS = Object.freeze({
  website_uiux: ["Bakery website", "I need a website for my bakery in Pune so people can see our menu and order cakes. I want it live in 3 weeks.", "Sweet Crumbs"],
  app_dev: ["Gym app", "I need a mobile app for my gym in Bengaluru so members can book classes. Launch in 2 months.", "FitZone"],
  app_development: ["Grocery delivery app", "I want an Android app for my grocery shop in Jaipur for home delivery orders, ready in 2 months.", "Fresh Basket"],
  ai_automation: ["Enquiry automation", "I want to automate replies to customer enquiries for my travel agency in Kochi to save time. Need it in a month.", "Coast Trips"],
  seo: ["Dental clinic SEO", "I need SEO for my dental clinic in Indore to get more calls from Google. Results in 3 months.", "Smile Care"],
  paid_advertising_performance: ["Furniture store ads", "I want Meta and Google ads for my furniture store in Hyderabad to get more leads. Start in 2 weeks.", "Oak House"],
  social_media_marketing_organic: ["Cafe Instagram", "I need someone to run Instagram for my cafe in Mumbai to grow followers. Start next month, for 3 months.", "Bean There"],
  branding: ["Skincare brand logo", "I need a logo and brand kit for my new organic skincare brand in Delhi. Need it in 2 weeks.", "Pure Leaf"],
  creative_design: ["Real estate brochure", "I need a brochure and flyers designed for my real estate firm in Noida, within 2 weeks.", "Skyline Homes"],
  video_services: ["Candle product videos", "I need 4 product videos for my handmade candle brand in Ahmedabad, ready in 3 weeks.", "Glow Craft"],
  software_development: ["Pharmacy billing software", "I need billing and stock software for my pharmacy chain in Lucknow. Need it in 3 months.", "MediPlus"],
  whatsapp_chatbot: ["Coaching WhatsApp chatbot", "I want a WhatsApp chatbot for my coaching institute in Patna to answer admission questions, ready in a month.", "Bright Minds"],
});

// round 8 (lead): the senior's launch tests (2 Jan list 3.10), run with every change: existing client
// complaint, three services with one budget, "for 30000" budget, discount after the price, question after
// the price, international client, expert who writes as a client.
const LAUNCH_TESTS = Object.freeze([
  { id: "launch_existing_client", name: "Launch: existing client complaint", serviceId: "website_uiux", persona: "client_live", steps: [{ type: "text", text: "My project is delayed and I want a refund." }] },
  { id: "launch_three_services", name: "Launch: three services, one budget", serviceId: "website_uiux", persona: "client", steps: [{ type: "text", text: "I need a website, Instagram management and a logo for my cafe in Mumbai. Total budget 20000. Need it in a month." }], businessName: "Bean There", budget: 20000, expect: ["budget_split"] },
  { id: "launch_budget_words", name: "Launch: 3D website for 30000", serviceId: "website_uiux", persona: "client", steps: [{ type: "text", text: "I need a 3D website for my interior design studio in Pune for 30000. Need it in a month." }], businessName: "Nest Interiors", budget: 30000, expect: ["within_budget"] },
  { id: "launch_discount_after_price", name: "Launch: discount after the price", serviceId: "website_uiux", persona: "client", steps: [{ type: "text", text: "I need a website for my bakery in Pune so people can see our menu. I want it live in 3 weeks." }], businessName: "Sweet Crumbs", afterPrice: "Can you do it for 10000?", expect: ["price_kept", "smaller_or_human"] },
  { id: "launch_question_after_price", name: "Launch: question after the price", serviceId: "website_uiux", persona: "client", steps: [{ type: "text", text: "I need a website for my yoga studio in Goa with class timings and a contact form. Live in 3 weeks." }], businessName: "Calm Flow", afterPrice: "Do I get my money back if the work is not good?", expect: ["price_kept"] },
  { id: "launch_international", name: "Launch: client abroad", serviceId: "website_uiux", persona: "client", steps: [{ type: "text", text: "Hi, I am based in Dubai. I need a website for my restaurant there, ready in a month." }], businessName: "Desert Spice", afterPrice: "Can I pay in AED with an international card?", expect: ["price_kept", "abroad_answer"] },
  { id: "launch_expert_as_client", name: "Launch: expert who writes as a client", serviceId: "website_uiux", persona: "expert_live", steps: [{ type: "text", text: "I need a website for my own gym in Pune, ready in a month." }, { type: "tap", button: "wa_lp:new" }], businessName: "FitZone" },
]);

/** round 8 (lead): the 7 launch tests (copies, so a caller may change them). */
export const launchTests = () => LAUNCH_TESTS.map((test) => JSON.parse(JSON.stringify(test)));

/** The starter tests (not saved until the admin saves them): one per service, then the launch tests. */
export const starterTests = () => [
  ...DEFAULT_SERVICE_ORDER.filter((id) => STARTER_SCRIPTS[id]).map((serviceId) => {
    const [name, first, businessName] = STARTER_SCRIPTS[serviceId];
    return { id: `starter_${serviceId}`, name, serviceId, persona: "client", steps: [{ type: "text", text: first }], businessName };
  }),
  ...launchTests(), // round 8 (lead)
];

// ------------------------------------------------------------------ reading bot messages
/** The words and buttons of one WhatsApp payload. */
export const messageParts = (message = {}) => {
  if (!message || typeof message !== "object") return { header: "", body: "", footer: "", buttons: [], rows: [], cta: "" };
  if (message.type === "text") return { header: "", body: message.text?.body || "", footer: "", buttons: [], rows: [], cta: "" };
  if (message.type === "image" || message.type === "document") {
    return { header: "", body: message[message.type]?.caption || "", footer: "", buttons: [], rows: [], cta: "" };
  }
  const interactive = message.interactive || {};
  return {
    header: interactive.header?.text || "",
    body: interactive.body?.text || "",
    footer: interactive.footer?.text || "",
    buttons: (interactive.action?.buttons || []).map((button) => button?.reply).filter((reply) => reply?.id).map(({ id, title }) => ({ id: String(id), title: String(title || "") })),
    rows: (interactive.action?.sections || [])
      .flatMap((section) => section?.rows || [])
      .filter((row) => row?.id)
      .map(({ id, title, description }) => ({ id: String(id), title: String(title || ""), description: String(description || "") })),
    cta: interactive.type === "cta_url" ? String(interactive.action?.parameters?.display_text || "") : "",
  };
};

const textOf = (parts) => [parts.header, parts.body, parts.footer].filter(Boolean).join("\n");
const choicesOf = (parts) => [...parts.buttons, ...parts.rows];
const allWordsOf = (parts) => [textOf(parts), ...parts.buttons.map((b) => b.title), ...parts.rows.flatMap((r) => [r.title, r.description]), parts.cta].filter(Boolean);

const normalizeWords = (text) =>
  String(text || "")
    .toLowerCase()
    .replace(/[*_~]/g, "")
    .replace(/\s+/g, " ")
    .replace(/[\s.,;:!?।]+$/u, "")
    .trim();

// ------------------------------------------------------------------ the cooperative client
// Buttons the runner never taps on its own (they leave the project, skip it or end the chat).
const HELPER_IDS = /^wa_(human|menu|qskip|qedit|retry|site|edit|skip_email|projects|fprops|hire|back|role:freelancer)\b/;
const ANSWER_IDS = /^wa_(qa|qai|tl|bud|name_ok|qtext|newseed):?/;

// The runner's other answers take turns, so it never sends the same text again and again (the bot
// would take a repeated text for an auto-reply and pause the chat).
const OTHER_REPLIES = Object.freeze([
  "Nothing more to add, please go ahead with what works best.",
  "Whatever you think is best for us.",
  "No preference, you can decide.",
  "That is all from my side.",
  "Keep it simple please.",
]);

const typedAnswer = (question, test, memory = {}) => {
  const q = String(question || "").toLowerCase();
  if (/\bname\b/.test(q)) return test.businessName || "Sweet Crumbs";
  if (/website|url|link|instagram|facebook|page|handle/.test(q)) return "We do not have one yet.";
  // A monthly ad spend may be asked; the budget never is: the runner does not give a number to a
  // budget question (the "Never asks the budget" check reports it).
  if (isAdSpendText(question)) return "About 20000 a month for ads.";
  if (isBudgetAsk(question) || /budget|cost|price/.test(q)) {
    memory.budgetAsked = memory.budgetAsked || String(question || "").trim().slice(0, 200);
    return "Please suggest what fits.";
  }
  if (/when|timeline|deadline|how soon|start/.test(q)) return "In about a month";
  if (/where|city|location|area/.test(q)) return "Pune";
  if (/how many|number of|count/.test(q)) return "About 5";
  const replies = [test.reply, ...OTHER_REPLIES].filter(Boolean);
  const next = Number(memory.replies) || 0;
  memory.replies = next + 1;
  return replies[next % replies.length];
};

/** The runner's next move from the bot's last messages: { buttonId, text } or null (stuck). */
const autopilotMove = (lastParts, test, memory) => {
  const withChoices = [...lastParts].reverse().find((parts) => choicesOf(parts).length);
  const choices = withChoices ? choicesOf(withChoices) : [];
  const pick = (choice) => ({ buttonId: choice.id, text: choice.title });
  const find = (re) => choices.find((choice) => re.test(choice.id));

  const service = choices.find((choice) => choice.id === `wa_svc:${test.serviceId}`);
  if (service) return pick(service);
  if (choices.some((choice) => choice.id.startsWith("wa_svc:"))) {
    const more = find(/^wa_svcp:/);
    if (more && !memory.pages.includes(more.id)) {
      memory.pages.push(more.id);
      return pick(more);
    }
    return { text: test.serviceName || test.serviceId }; // not on the list: typed, as a client would
  }
  for (const re of [/^wa_gen$/, /^wa_accept:/, /^wa_role:client$/, ANSWER_IDS]) {
    const choice = find(re);
    if (choice) return pick(choice);
  }

  // A typed question (or one with only Skip): answer it.
  const asking = [...lastParts].reverse().find((parts) => /\?/.test(textOf(parts))) || lastParts.at(-1);
  const question = asking ? textOf(asking) : "";
  const offersOnlyHelpers = choices.every((choice) => HELPER_IDS.test(choice.id) || choice.id === "wa_new");
  if (question && offersOnlyHelpers && memory.step && /^(q_|wiz_|edit|draft_review)/.test(memory.step)) {
    if (/^\s*1[.)]\s/m.test(question)) return { text: "1" };
    return { text: typedAnswer(question.split("\n").filter((line) => line.includes("?")).at(-1) || question, test, memory) };
  }
  const start = find(/^wa_new$/);
  if (start && !memory.startedNew) {
    memory.startedNew = true;
    return pick(start);
  }
  const other = choices.find((choice) => !HELPER_IDS.test(choice.id) && choice.id !== "wa_new");
  if (other) return pick(other);
  if (question && memory.step) return { text: typedAnswer(question, test, memory) };
  return null;
};

/** A scripted step as a move; a tap on a button that is not there stops the test. */
const stepMove = (step, lastParts) => {
  if (step.type !== "tap") return { text: step.text };
  const choices = lastParts.flatMap(choicesOf);
  const wanted = String(step.button || "first");
  const choice = wanted === "first" ? choices[0] : choices.find((entry) => entry.id === wanted) || choices.find((entry) => entry.id.startsWith(wanted));
  return choice ? { buttonId: choice.id, text: choice.title } : { missing: wanted };
};

// ------------------------------------------------------------------ checks
const RANGE_RE = /₹\s?\d[\d,.]*\s*(?:k|lakhs?|crores?|लाख|करोड़)?\+?\s+(?:to|se|से)\s+₹\s?\d/iu;
// Round 4 checks: what a question is about, and what the client already said.
const BUSINESS_NAME_Q_RE = /\b(business|company|brand|shop|store|firm|clinic|cafe|startup)(\s+ka)?\s+(name|naam)\b|\bname of (your|the) (business|company|brand|shop|store)\b|\bwhat is it called\b/i;
const CITY_Q_RE = /\b(which|what)\s+(city|town|location|area)\b|\bwhere (are you|is your|is the business|do you)\b|\b(kis|kaun\s?se)\s+(city|shehar|sheher)\b|\bkahan\s+(se|par|pe|hai|hain)\b|कहाँ|शहर/i;
const CITY_RE =
  /\b(pune|mumbai|delhi|new delhi|bengaluru|bangalore|hyderabad|chennai|kolkata|jaipur|kochi|indore|ahmedabad|lucknow|patna|noida|gurgaon|gurugram|surat|nagpur|bhopal|chandigarh|goa|kanpur|vadodara|nashik|coimbatore|visakhapatnam|thane)\b/i;
const TIMELINE_Q_RE = /\b(when|timeline|deadline|how soon|by when|time ?frame|go[ -]?live|launch date|kab tak|kab se|kab chahiye|kitne din|kitna time|kitne time)\b|कब|कितने दिन/i;
const DURATION_RE = /\b\d+\s*(days?|weeks?|months?|din|hafte|hafton|mahine|mahina)\b|\b(next|this|in a|within a)\s+(week|month)\b|\b(asap|urgent(ly)?|as soon as possible|ek mahine|jaldi)\b|\d+\s*(दिन|हफ्ते|महीने)/i;
const LANGUAGE_LABELS = Object.freeze({ en: "English", hinglish: "Hinglish", hi: "Hindi" });
const clampText = (text, size = 140) => {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  return value.length > size ? `${value.slice(0, size - 1)}…` : value;
};
const RUPEES_RE = /₹\s?(\d[\d,]*(?:\.\d+)?)\s*(k|lakhs?|लाख)?/iu;
const RANGE_ANY_RE = /₹\s?\d[\d,.]*\s*(?:k|lakhs?|crores?|लाख|करोड़)?\+?\s+(?:to|se|से)\s+₹\s?\d[\d,.]*\s*(?:k|lakhs?|crores?|लाख|करोड़)?/giu;
/**
 * The price on a proposal card, in rupees, or 0: the bold amount ("Your price: *₹23,000*"), else the
 * first single amount (not a range) on a line that is not the client's budget.
 */
const firstRupees = (text) => {
  const plain = String(text || "").replace(RANGE_ANY_RE, " ");
  const bold = plain.match(/\*\s*₹\s?\d[\d,]*(?:\.\d+)?\s*(?:k|lakhs?|लाख)?\s*\*/iu);
  const source = bold ? bold[0].replace(/\*/g, "") : plain.split("\n").filter((line) => !/budget|bajat|बजट/i.test(line)).join("\n");
  const match = source.match(RUPEES_RE);
  if (!match) return 0;
  const amount = Number(match[1].replace(/,/g, ""));
  const unit = (match[2] || "").toLowerCase();
  return Math.round(amount * (unit === "k" ? 1000 : unit ? 100000 : 1));
};
const EXPERT_IDS = /^wa_(fl|find|prof|send)\b/;
const EXPERT_WORDS = /\bSample (Expert|Studio)\b/;
const KEPT_RE =
  /(https?:\/\/\S+|www\.\S+|[^\s@<>()"',;:]+@[^\s@<>()"',;:]+\.[a-z]{2,}|(?:\+\d{1,3}[\s-]?)?(?<!\d)[6-9]\d{4}[\s-]?\d{5}(?!\d)|\+\d[\d\s-]{8,}\d|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\b)/gi;
const DASH_RES = [/[\u2010-\u2015\u2212]/, /\s-+\s/, /^\s*-+\s/m, /\d\s*-\s*\d/, /\s-+$/m];
const EMOJI_RE = /(?:(?![©®™])\p{Extended_Pictographic}|[\u2600-\u27BF\u2B00-\u2BFF\u2190-\u21FF\u{1F000}-\u{1FAFF}]|\uFE0F|\u20E3)/u;

/** A short piece of text around the problem, for the admin. */
const around = (text, index, size = 40) => {
  const start = Math.max(0, index - size);
  return `${start > 0 ? "…" : ""}${text.slice(start, index + size).replace(/\s+/g, " ").trim()}${index + size < text.length ? "…" : ""}`;
};

const dashOrEmoji = (text) => {
  const plain = String(text || "").replace(KEPT_RE, " ");
  for (const re of DASH_RES) {
    const match = plain.match(re);
    if (match) return `a dash in "${around(plain, match.index)}"`;
  }
  const emoji = plain.match(EMOJI_RE);
  return emoji ? `an emoji in "${around(plain, emoji.index)}"` : "";
};

/** The question sentences at the end of a bot message (the counter "*2/5*" left out). */
const questionsIn = (parts) => {
  const paragraphs = String(parts.body || "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const last = paragraphs.at(-1) || "";
  return (last.match(/[^.?!\n]*\?/g) || [])
    .map((sentence) => normalizeWords(sentence.replace(/\*(?:Q?\d+(?:\/\d+)?\.?)\*/g, "").replace(/^\s*\d+\s*\/\s*\d+\s*/, "")))
    .filter((sentence) => sentence.length >= 8);
};

const expectedPlanWords = async (basePlatform, service) => {
  let plan = null;
  try {
    if (typeof basePlatform?.getServicePaymentPlan === "function") plan = await basePlatform.getServicePaymentPlan({ serviceKey: service.id, serviceName: service.name || null });
  } catch {
    plan = null;
  }
  const resolved = planOrDefault(plan && typeof plan === "object" ? plan : null, defaultPaymentPlanFor(service.id, salesKeyFor(service.id), service.name));
  return PLAN_LANGUAGES.map((language) => toClientText(toPlainText(describePaymentPlan(resolved, { language }))));
};

const planTextHasSlot = (content) => {
  const texts = Object.entries(content?.messages || {}).filter(([key]) => key === "proposal.plan" || key.endsWith(":proposal.plan") || key.startsWith("proposal.plan:"));
  return texts.every(([, text]) => String(text).includes("{plan}"));
};

// round 8 (B1): the language and clean text checks, shared by the usual checks and the live ones.
/** The first bot message in another language than the chat's (round 8 rules), and the chat's last language. */
const languageSwitchIn = (run, test) => {
  const state = test.language ? { lang: test.language, langLocked: true } : { lang: "en", langLocked: false };
  let switched = "";
  for (const entry of run.transcript) {
    if (entry.from === "client") {
      if (!entry.buttonId) applyChatLanguage(state, chatLanguage({ state, text: entry.text || "" }));
      continue;
    }
    if (switched) continue;
    const body = String(messageParts(entry.message).body || "").replace(/[*_~]/g, " ");
    if (body.trim().split(/\s+/).length < 4) continue;
    const lang = confidentLanguage(body);
    if (lang && lang !== state.lang) switched = `Expected ${LANGUAGE_LABELS[state.lang]}, the bot wrote ${LANGUAGE_LABELS[lang]}: "${around(body, 0, 60)}"`;
  }
  return { switched, lang: state.lang };
};

const dirtyTextIn = (withParts) => {
  let dirty = "";
  for (const entry of withParts) {
    for (const words of allWordsOf(entry.parts)) {
      dirty = dirty || dashOrEmoji(words);
    }
  }
  return dirty;
};

/** round 8 (B1): a live project's chat: it reaches the project, no price, Talk to a human, clean, one language. */
const runLiveChecks = ({ run, test, withParts }) => {
  const checks = [];
  const add = (id, passed, detail = "") => checks.push({ id, label: LIVE_TEST_CHECKS.find((check) => check.id === id).label, passed: Boolean(passed), detail });
  const saved = (Array.isArray(run.state?.sandbox?.chat) ? run.state.sandbox.chat : []).at(-1);
  const deskReply = withParts.find((entry) => choicesOf(entry.parts).some((choice) => LIVE_REPLY_ID.test(choice.id)));
  const asked = withParts.find((entry) => choicesOf(entry.parts).some((choice) => LIVE_ASK_ID.test(choice.id)));
  if (saved) add("live_to_project", true, `Saved in the project chat: "${around(String(saved.content || ""), 0, 60)}"`);
  else if (deskReply) add("live_to_project", true, "Answered as the project's message (Settings: not saved in the project chat).");
  else if (asked) add("live_to_project", false, "The bot asked which project or About my project / New project. Add a tap step to answer it.");
  else add("live_to_project", false, run.stopped ? `The message did not reach the project (${run.stopped}).` : "The message did not reach the project.");
  const priced = withParts.find((entry) => RUPEES_RE.test(allWordsOf(entry.parts).join("\n")));
  add("live_no_price", !priced, priced ? `A price was sent: "${around(textOf(priced.parts), Math.max(0, textOf(priced.parts).search(/₹/)), 50)}"` : "No price or range was sent.");
  const human = withParts.some((entry) => choicesOf(entry.parts).some((choice) => HUMAN_ID.test(choice.id)));
  add("live_human", human, human ? "A Talk to a human button was sent." : "No Talk to a human button.");
  const dirty = dirtyTextIn(withParts);
  add("clean_text", !dirty, dirty ? `Found ${dirty}.` : "None found.");
  const { switched, lang } = languageSwitchIn(run, test);
  add("language_switch", !switched, switched || `The bot wrote in ${LANGUAGE_LABELS[lang]}.`);
  return checks;
};

const runChecks = async ({ run, test, service, content, basePlatform, getPriceTable = null }) => {
  const settings = resolveBotSettings(content?.settings);
  const bot = run.transcript.map((entry, index) => ({ ...entry, index })).filter((entry) => entry.from === "bot");
  const withParts = bot.map((entry) => ({ ...entry, parts: messageParts(entry.message) }));
  // The proposal: the card with the options, else the last message of the turn the proposal was made in.
  const optionsCard = withParts.find((entry) => choicesOf(entry.parts).some((choice) => choice.id.startsWith("wa_opt:")));
  // The one price (round 4): the card with [Accept ₹X], before the proposal.
  const priceCard = withParts.find((entry) => choicesOf(entry.parts).some((choice) => choice.id.startsWith("wa_accept:")));
  const proposalTurn = optionsCard ? optionsCard.turn : run.proposalTurn ?? null;
  const inProposalTurn = withParts.filter((entry) => entry.turn === proposalTurn);
  const cardEntry = optionsCard || [...inProposalTurn].reverse().find((entry) => choicesOf(entry.parts).some((choice) => choice.id === "wa_human")) || inProposalTurn.at(-1) || null;
  const noCard = `The chat did not reach the proposal (${run.stopped || "it stopped"}).`;
  const upToCard = cardEntry ? withParts.filter((entry) => entry.turn <= cardEntry.turn) : withParts;
  const checks = [];
  const add = (id, passed, detail = "") => checks.push({ id, label: TEST_CHECKS.find((check) => check.id === id).label, passed: Boolean(passed), detail });
  // round 8 (B1): a live project's chat that did not start a new project: its own checks.
  if (LIVE_TEST_PERSONAS.includes(test.persona) && !run.memory?.newProject) return runLiveChecks({ run, test, withParts });

  // The service the bot worked on.
  if (!service.known) add("right_service", false, `${service.name || test.serviceId} is not in the bot's service list (hidden in Settings, or removed in Admin → Services).`);
  else if (run.serviceUsed && run.serviceUsed !== test.serviceId) {
    const usedName = run.serviceUsedName || run.serviceUsed;
    const same = usedName === service.name;
    add("right_service", false, `The bot planned ${usedName}${same ? ` (${run.serviceUsed})` : ""} instead of ${service.name}${same ? ` (${test.serviceId})` : ""}.`);
  }
  else add("right_service", Boolean(run.serviceUsed), run.serviceUsed ? `${service.name}.` : "No service was picked.");

  // No question asked twice (in two different turns), also in other words (question-guard.js).
  const seen = new Map();
  let repeat = "";
  for (const entry of upToCard) {
    for (const question of questionsIn(entry.parts)) {
      const earlier = [...seen.entries()].find(([asked, turn]) => turn !== entry.turn && (asked === question || sameQuestion(asked, question)));
      if (earlier) repeat = repeat || (earlier[0] === question ? `Asked again: "${question}?"` : `Asked again in other words: "${earlier[0]}?" then "${question}?"`);
      else if (!seen.has(question)) seen.set(question, entry.turn);
    }
  }
  add("no_repeat", !repeat, repeat || `${seen.size} question${seen.size === 1 ? "" : "s"}, none asked twice.`);

  // Never asks what the client already said (their business name or city), never the budget, never
  // "anything else?", the timeline only when it is needed.
  const clientTexts = run.transcript.filter((entry) => entry.from === "client" && !entry.buttonId).map((entry) => ({ turn: entry.turn, text: entry.text || "" }));
  const saidBefore = (turn) => clientTexts.filter((entry) => entry.turn < turn).map((entry) => entry.text).join("\n");
  let known = "";
  let timelineAsk = "";
  let budgetAsk = "";
  let anythingElse = "";
  const noTimeline = (settings.questions.noTimeline || []).includes(test.serviceId);
  // Round 4 (B1): the questions are over at the one price; its card and the pay message ("top experts for
  // your budget") ask nothing.
  const askPhase = priceCard ? upToCard.filter((entry) => entry.index < priceCard.index) : upToCard;
  for (const entry of askPhase) {
    const body = String(entry.parts.body || "");
    // round 8 (lead): only a sentence that really asks it ("Your total budget of ₹20,000 is shared..." does not).
    budgetAsk = budgetAsk || (withoutBudgetAsk(body) !== body ? budgetAskIn(body) : "");
    anythingElse = anythingElse || anythingElseIn(body);
    const before = saidBefore(entry.turn);
    for (const question of questionsIn(entry.parts)) {
      if (!known && BUSINESS_NAME_Q_RE.test(question) && test.businessName && before.toLowerCase().includes(test.businessName.toLowerCase())) known = `Asked the business name after the client said "${test.businessName}": "${question}?"`;
      if (!known && CITY_Q_RE.test(question) && CITY_RE.test(before)) known = `Asked the city after the client said "${before.match(CITY_RE)[0]}": "${question}?"`;
      if (!timelineAsk && TIMELINE_Q_RE.test(question) && !isAdSpendText(question)) {
        if (DURATION_RE.test(before)) timelineAsk = `Asked the timeline after the client said "${before.match(DURATION_RE)[0]}": "${question}?"`;
        else if (noTimeline) timelineAsk = `Asked the timeline, but this service needs none (Settings → Questions): "${question}?"`;
      }
    }
  }
  const undecided = upToCard.find((entry) => /\bto be discussed\b/i.test(allWordsOf(entry.parts).join("\n")));
  if (!timelineAsk && undecided) timelineAsk = `The timeline says "To be discussed": "${around(textOf(undecided.parts), textOf(undecided.parts).search(/to be discussed/i), 40)}"`;
  add("asks_known", !known, known || "Nothing the client already said was asked again.");
  if (!budgetAsk && run.memory?.budgetAsked) budgetAsk = run.memory.budgetAsked;
  add("asks_budget", !budgetAsk, budgetAsk ? `Asked: "${clampText(budgetAsk)}"` : "The budget was never asked (a monthly ad spend may be).");
  add("anything_else", !anythingElse, anythingElse ? `Asked: "${clampText(anythingElse)}"` : "Never asked.");
  add("asks_timeline", !timelineAsk, timelineAsk || (noTimeline ? "Not asked (this service needs no timeline)." : "Asked only when the client had not said it."));

  // Never above the client's budget: the price on the proposal is at most the budget (or the price
  // table's lowest price for the client's need, when the budget is below it), with 5% leeway.
  if (!(test.budget > 0)) add("above_budget", true, "This test has no budget (optional: add one to check it).");
  else if (!cardEntry) add("above_budget", false, noCard);
  else {
    let table = DEFAULT_PRICE_TABLE;
    try {
      if (typeof getPriceTable === "function") table = (await getPriceTable()) || DEFAULT_PRICE_TABLE;
    } catch {
      table = DEFAULT_PRICE_TABLE;
    }
    const low = priceFor(table, { serviceId: test.serviceId, text: clientTexts.map((entry) => entry.text).join("\n") })?.range?.low || 0;
    const cardText = allWordsOf((priceCard || cardEntry).parts).join("\n");
    const price = firstRupees(cardText);
    const allowed = Math.max(test.budget, low);
    if (!price) add("above_budget", true, "No price on the proposal card to compare.");
    else add("above_budget", price <= allowed * 1.05, `Price ₹${price.toLocaleString("en-IN")}; budget ₹${test.budget.toLocaleString("en-IN")}${low > test.budget ? `, lowest price for this need ₹${low.toLocaleString("en-IN")}` : ""}.`);
  }

  // The chat's language: the test's language, else the client's first clear message; round 8 (B1): a
  // whole message in another language switches it, an ask ("English please", "Hindi mein") too.
  const { switched, lang: chatLang } = languageSwitchIn(run, test);
  add("language_switch", !switched, switched || `The bot wrote in ${LANGUAGE_LABELS[chatLang]}.`);

  // A price before the proposal: the one price with Accept (round 4), else a price range (old chats).
  const rangeEntry = withParts.find((entry) => RANGE_RE.test(textOf(entry.parts)));
  if (!cardEntry) add("range_first", false, noCard);
  else if (priceCard && priceCard.index <= cardEntry.index) add("range_first", true, `"${around(textOf(priceCard.parts), Math.max(0, textOf(priceCard.parts).search(/₹/)), 50)}"`);
  else if (!rangeEntry || rangeEntry.index > cardEntry.index) add("range_first", false, "No price before the proposal. Is the service in Sales Bot → Price table?");
  else add("range_first", true, `"${around(textOf(rangeEntry.parts), textOf(rangeEntry.parts).search(RANGE_RE), 50)}"`);

  // One price with [Accept ₹X]; a chat with the old two-option card: both options.
  const cardIds = cardEntry ? choicesOf(cardEntry.parts).map((choice) => choice.id) : [];
  const priceIds = priceCard ? choicesOf(priceCard.parts).map((choice) => choice.id) : [];
  const hasOption = (key) => cardIds.some((id) => id === `wa_opt:${key}` || id.startsWith(`wa_opt:${key}:`));
  if (!cardEntry) add("one_price", false, noCard);
  else if (priceCard) add("one_price", true, `"${choicesOf(priceCard.parts).find((choice) => choice.id.startsWith("wa_accept:")).title}" can be tapped.`);
  else if (optionsCard) add("one_price", hasOption("recommended") && hasOption("basic"), hasOption("recommended") && hasOption("basic") ? "An old card: both options can be tapped." : `The card's buttons: ${choicesOf(cardEntry.parts).map((c) => c.title).join(", ")}.`);
  else add("one_price", false, "The proposal came without a price to accept (is the service in Sales Bot → Price table?).");

  // The service's payment plan words.
  const expected = await expectedPlanWords(basePlatform, service);
  const said = normalizeWords(upToCard.map((entry) => allWordsOf(entry.parts).join("\n")).join("\n"));
  const planFound = expected.some((words) => said.includes(normalizeWords(words)));
  if (!cardEntry) add("right_plan", false, noCard);
  else if (!planFound && !optionsCard && !priceCard) add("right_plan", false, `The proposal came without a price, so the payment plan ("${expected[0]}") was not shown.`);
  else if (planFound) add("right_plan", true, `"${expected[0]}"`);
  else {
    const hint = planTextHasSlot(content) ? "" : ' Your "The payment plan" text (Messages) has no {plan}: add it so each service says its own plan.';
    add("right_plan", false, `Expected "${expected[0]}" on the proposal.${hint}`);
  }

  // No experts before the payment.
  const expertEntry = upToCard.find((entry) => choicesOf(entry.parts).some((choice) => EXPERT_IDS.test(choice.id)) || EXPERT_WORDS.test(allWordsOf(entry.parts).join("\n")));
  add("no_experts", !expertEntry, expertEntry ? `Experts were shown: "${around(textOf(expertEntry.parts), 0, 60)}"` : "No expert list or profile before payment.");

  // Talk to a human on the card.
  if (!cardEntry) add("talk_to_human", false, noCard);
  else if (priceIds.includes("wa_human")) add("talk_to_human", true, "With the price and Accept.");
  else add("talk_to_human", cardIds.includes("wa_human"), cardIds.includes("wa_human") ? "On the proposal card." : "The proposal card has no Talk to a human button.");

  // No dashes or emojis in anything the bot sent.
  const dirty = dirtyTextIn(withParts); // round 8 (B1): shared with the live checks
  add("clean_text", !dirty, dirty ? `Found ${dirty}.` : "None found.");

  // The proposal within the question limit.
  const limit = settings.questions.maxQuestions;
  if (!cardEntry) add("max_questions", false, noCard);
  else add("max_questions", run.maxAsked <= limit, `${run.maxAsked} question${run.maxAsked === 1 ? "" : "s"} asked; the limit is ${limit}.`);

  // In the order of TEST_CHECKS (the admin's list), whatever order they were checked in; round 8 (lead):
  // then the test's own extra checks.
  const ordered = TEST_CHECKS.map((check) => checks.find((entry) => entry.id === check.id)).filter(Boolean);
  return [...ordered, ...expectChecks({ run, test, withParts, priceCard })];
};

// round 8 (lead): the amount on an [Accept ₹X] button of one message, or null.
const acceptAmountOf = (parts) => {
  const accept = choicesOf(parts).find((choice) => choice.id.startsWith("wa_accept:"));
  return accept ? firstRupees(accept.title) || firstRupees(textOf(parts)) : null;
};

/** round 8 (lead): the checks a test lists in "expect" (EXPECT_CHECKS). */
const expectChecks = ({ run, test, withParts, priceCard }) => {
  const wanted = Array.isArray(test.expect) ? test.expect : [];
  if (!wanted.length) return [];
  const out = [];
  const add = (id, passed, detail = "") => out.push({ id, label: EXPECT_CHECKS.find((check) => check.id === id)?.label || id, passed: Boolean(passed), detail });
  const afterTurn = run.memory?.afterPriceTurn;
  const afterReplies = afterTurn == null ? [] : withParts.filter((entry) => entry.turn === afterTurn);
  const firstPrice = priceCard ? acceptAmountOf(priceCard.parts) : null;
  const money = (amount) => `₹${Number(amount).toLocaleString("en-IN")}`;
  const noAfter = test.afterPrice ? "The chat never reached a price card, so the message after the price was not sent." : "Add the client's message after the price to this test.";
  for (const id of wanted) {
    if (id === "price_kept") {
      const again = afterReplies.find((entry) => acceptAmountOf(entry.parts));
      if (afterTurn == null) add(id, false, noAfter);
      else add(id, Boolean(again), again ? `Accept ${money(acceptAmountOf(again.parts))} was shown again.` : "No price card with Accept after the client's message.");
    } else if (id === "smaller_or_human") {
      const amounts = afterReplies.map((entry) => acceptAmountOf(entry.parts)).filter(Boolean);
      const smaller = firstPrice ? amounts.find((amount) => amount < firstPrice) : null;
      const human = afterReplies.some((entry) => choicesOf(entry.parts).some((choice) => HUMAN_ID.test(choice.id)));
      if (afterTurn == null) add(id, false, noAfter);
      else if (smaller) add(id, true, `A smaller start: ${money(smaller)} (was ${money(firstPrice)}).`);
      else add(id, human, human ? "Talk to a human was offered." : "Neither a smaller price nor Talk to a human.");
    } else if (id === "budget_split" || id === "within_budget") {
      if (!(test.budget > 0)) add(id, false, "Give this test a budget.");
      else if (!firstPrice) add(id, false, "No price card with Accept was reached.");
      else if (id === "budget_split") add(id, firstPrice < test.budget, `First price ${money(firstPrice)}; total budget ${money(test.budget)}.`);
      else add(id, firstPrice <= test.budget * 1.05, `Price ${money(firstPrice)}; budget ${money(test.budget)}.`);
    } else if (id === "abroad_answer") {
      const words = afterReplies.map((entry) => String(entry.parts.body || "")).join("\n");
      const answered = /\b(AED|USD|GBP|EUR|dirhams?|dollars?|international|cards?|rupees?)\b/i.test(words);
      if (afterTurn == null) add(id, false, noAfter);
      else add(id, answered, answered ? `"${around(words, Math.max(0, words.search(/\b(AED|USD|GBP|EUR|dirhams?|dollars?|international|cards?|rupees?)\b/i)), 50)}"` : "The reply did not talk about the currency or cards.");
    }
  }
  return out;
};

// ------------------------------------------------------------------ the runner
const findServiceIn = (list, id) => (Array.isArray(list) ? list : []).find((service) => service?.id === id) || null;

/**
 * Plays one test (or carries on from `resume`) for at most budgetMs. Never writes anything: the
 * preview sandbox only (no funnel steps, no payment links, nobody messaged).
 */
export const runTestChat = async ({
  test,
  content = null,
  basePlatform,
  llm = null,
  getPriceTable = null,
  getChangeRounds = null,
  getInternational = null, // round 8 (lead): Admin → Sales Bot → International clients
  frontendUrl = "https://catalance.in",
  resume = null,
  budgetMs = TEST_CHAT_BUDGET_MS,
  maxTurns = TEST_CHAT_MAX_TURNS,
  now = () => Date.now(),
}) => {
  const started = now();
  let services = [];
  try {
    services = await basePlatform.listServices();
  } catch {
    services = [];
  }
  const listed = findServiceIn(services, test.serviceId);
  const service = { id: test.serviceId, name: listed?.name || test.serviceId, known: Boolean(listed) };
  const persona = test.persona === "new" || LIVE_TEST_PERSONAS.includes(test.persona) ? test.persona : "client"; // round 8 (B1): live personas
  const livePersona = LIVE_TEST_PERSONAS.includes(persona);
  const fresh = !resume || resume.testId !== test.id;
  const run = fresh
    ? { v: 1, testId: test.id, state: null, transcript: [], stepIndex: 0, turns: 0, proposalTurn: null, maxAsked: 0, serviceUsed: null, serviceUsedName: null, memory: { pages: [], startedNew: false, step: null }, stopped: "" }
    : { ...resume, memory: { pages: [], startedNew: false, step: null, ...(resume.memory || {}) } };

  const lastParts = () => {
    const lastTurn = run.transcript.filter((entry) => entry.from === "bot").at(-1)?.turn;
    return run.transcript.filter((entry) => entry.from === "bot" && entry.turn === lastTurn).map((entry) => messageParts(entry.message));
  };
  const reachedCard = () =>
    run.proposalTurn != null || run.transcript.some((entry) => entry.from === "bot" && choicesOf(messageParts(entry.message)).some((choice) => choice.id.startsWith("wa_opt:")));
  // round 8 (lead): the test's message after the price is still to be typed at the price card on screen.
  const afterPriceDue = () =>
    Boolean(test.afterPrice) && !run.memory.afterPriceSaid && !test.steps[run.stepIndex] && lastParts().some((parts) => choicesOf(parts).some((choice) => choice.id.startsWith("wa_accept:")));

  if (service.known) {
    while (!run.stopped && (!reachedCard() || afterPriceDue())) {
      if (run.turns >= maxTurns) {
        run.stopped = `no proposal after ${maxTurns} client messages`;
        break;
      }
      if (now() - started > budgetMs) return { done: false, resume: run };
      const step = test.steps[run.stepIndex];
      // round 8 (B1): a live project's chat plays only its steps, unless one of them started a new project.
      if (!step && livePersona && !run.memory.newProject) break;
      const typeAfterPrice = afterPriceDue(); // round 8 (lead)
      const move = typeAfterPrice ? { text: test.afterPrice } : step ? stepMove(step, lastParts()) : autopilotMove(lastParts(), { ...test, serviceName: service.name }, run.memory);
      if (typeAfterPrice) {
        run.memory.afterPriceSaid = true;
        run.memory.afterPriceTurn = run.turns;
      } else if (step) run.stepIndex += 1;
      // The test's budget is said once, in the client's first message (unless the message has it).
      if (step?.type === "text" && move?.text && test.budget > 0 && !run.memory.budgetSaid) {
        run.memory.budgetSaid = true;
        if (!move.text.replace(/[,\s]/g, "").includes(String(test.budget))) move.text = `${move.text} My budget is around ₹${Number(test.budget).toLocaleString("en-IN")}.`;
      }
      if (!move) {
        run.stopped = "the runner did not know what to answer next";
        break;
      }
      if (move.missing) {
        run.stopped = `step ${run.stepIndex}: the bot's last message has no "${move.missing}" button`;
        break;
      }
      const turn = run.turns;
      run.turns += 1;
      run.transcript.push({ turn, from: "client", text: move.text || "", ...(move.buttonId ? { buttonId: move.buttonId } : {}) });
      let reply;
      try {
        reply = await runPreviewTurn({
          basePlatform,
          llm,
          content,
          persona,
          state: run.state,
          text: move.text || "",
          buttonId: move.buttonId || null,
          frontendUrl,
          getPriceTable,
          getChangeRounds,
          getInternational, // round 8 (lead)
        });
      } catch (error) {
        run.stopped = `the bot failed: ${error?.message || error}`;
        break;
      }
      run.state = reply.state;
      const session = reply.state?.session || {};
      run.memory.step = session.step || null;
      const asked = Array.isArray(session.draft?.askedIds) ? session.draft.askedIds.length : 0;
      run.maxAsked = Math.max(run.maxAsked, asked);
      const usedId = session.draft?.serviceKey || session.state?.offer?.serviceKey || null;
      if (usedId) {
        run.serviceUsed = usedId;
        run.serviceUsedName = session.draft?.serviceName || session.state?.offer?.serviceName || findServiceIn(services, usedId)?.name || usedId;
      }
      for (const entry of reply.messages || []) run.transcript.push({ turn, from: "bot", text: textOf(messageParts(entry.message)), message: entry.message });
      if (["proposal_ready", "ask_email"].includes(session.step) && run.proposalTurn == null) run.proposalTurn = turn;
      if (livePersona && (session.draft || session.state?.liveNewAt)) run.memory.newProject = true; // round 8 (B1)
      if (!(reply.messages || []).length) run.stopped = reply.status === "paused" ? "the bot is paused for this chat" : "the bot did not reply";
    }
  } else {
    run.stopped = "the service is not in the bot's list";
  }

  const checks = await runChecks({ run, test, service, content, basePlatform, getPriceTable });
  return {
    done: true,
    result: {
      id: test.id,
      name: test.name,
      serviceId: test.serviceId,
      serviceName: service.name,
      passed: checks.every((check) => check.passed),
      checks,
      transcript: run.transcript.map(({ turn, ...entry }) => ({ ...entry, turn })),
      turns: run.turns,
      stopped: reachedCard() ? "" : run.stopped,
    },
  };
};
