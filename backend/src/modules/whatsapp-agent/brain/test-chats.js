// Saved test chats (Admin → WhatsApp Bot Control → preview → Saved tests): scripted client chats
// played through the REAL agent in the preview sandbox (preview.js runPreviewTurn), then checked.
//
// A test (content.tests, validated in content.js): { id, name, serviceId, persona, steps, reply?,
// businessName? }. Steps are played first, one per turn: { type: "text", text } is typed by the
// client, { type: "tap", button } taps "first" (the first button or list row of the bot's last
// message) or a button id (an exact id, or the start of one, such as "wa_tl:t2"). After the steps
// the runner answers on its own like a cooperative client: it picks the test's service, taps the
// first answer button (never Skip, Menu or Talk to a human), answers "1" to numbered options, types
// a short answer to typed questions and taps "Prepare my proposal". It stops at the proposal card.
//
// Checks (TEST_CHECKS): the test's service, no question asked twice, a price range before the
// proposal, the two options (Recommended and Smaller start), the service's payment plan words,
// no experts before payment, Talk to a human on the card, no dashes or emojis, and the proposal
// within Settings → Questions → "Most questions the bot asks".
//
//   runTestChat({ test, content, basePlatform, llm, getPriceTable, getChangeRounds, resume?, budgetMs? })
//     → { done: true, result } | { done: false, resume }   (resume: send it back to carry on, so
//        one request stays well under the proxy's time limit)
//   result → { id, name, serviceId, serviceName, passed, checks: [{ id, label, passed, detail }],
//              transcript: [{ from: "client" | "bot", text, buttonId?, message? }], turns, stopped }

import { PLAN_LANGUAGES, defaultPaymentPlanFor, describePaymentPlan, planOrDefault } from "../../projects/service-payment-plan.js";
import { salesKeyFor } from "../pricing-answers.js";
import { toClientText, toPlainText } from "../plain-words.js";
import { DEFAULT_SERVICE_ORDER, resolveBotSettings } from "./settings.js";
import { runPreviewTurn } from "./preview.js";

export const TEST_CHAT_MAX_TURNS = 16;
export const TEST_CHAT_BUDGET_MS = 40000;

export const TEST_CHECKS = Object.freeze([
  { id: "right_service", label: "Works on the test's service" },
  { id: "no_repeat", label: "No question asked twice" },
  { id: "range_first", label: "Price range shown before the proposal" },
  { id: "two_options", label: "Proposal has Recommended and Smaller start" },
  { id: "right_plan", label: "Says this service's payment plan" },
  { id: "no_experts", label: "No experts shown before payment" },
  { id: "talk_to_human", label: "Talk to a human offered on the proposal" },
  { id: "clean_text", label: "No dashes or emojis" },
  { id: "max_questions", label: "Proposal within the question limit" },
]);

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

/** The 12 starter tests (not saved until the admin saves them). */
export const starterTests = () =>
  DEFAULT_SERVICE_ORDER.filter((id) => STARTER_SCRIPTS[id]).map((serviceId) => {
    const [name, first, businessName] = STARTER_SCRIPTS[serviceId];
    return { id: `starter_${serviceId}`, name, serviceId, persona: "client", steps: [{ type: "text", text: first }], businessName };
  });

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

const typedAnswer = (question, test) => {
  const q = String(question || "").toLowerCase();
  if (/\bname\b/.test(q)) return test.businessName || "Sweet Crumbs";
  if (/website|url|link|instagram|facebook|page|handle/.test(q)) return "We do not have one yet.";
  if (/budget|spend|cost|price/.test(q)) return "Around 20000";
  if (/when|timeline|deadline|how soon|start/.test(q)) return "In about a month";
  if (/where|city|location|area/.test(q)) return "Pune";
  if (/how many|number of|count/.test(q)) return "About 5";
  return test.reply || "Nothing more to add, please go ahead with what works best.";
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
  for (const re of [/^wa_gen$/, /^wa_role:client$/, ANSWER_IDS]) {
    const choice = find(re);
    if (choice) return pick(choice);
  }

  // A typed question (or one with only Skip): answer it.
  const asking = [...lastParts].reverse().find((parts) => /\?/.test(textOf(parts))) || lastParts.at(-1);
  const question = asking ? textOf(asking) : "";
  const offersOnlyHelpers = choices.every((choice) => HELPER_IDS.test(choice.id) || choice.id === "wa_new");
  if (question && offersOnlyHelpers && memory.step && /^(q_|wiz_|edit|draft_review)/.test(memory.step)) {
    if (/^\s*1[.)]\s/m.test(question)) return { text: "1" };
    return { text: typedAnswer(question.split("\n").filter((line) => line.includes("?")).at(-1) || question, test) };
  }
  const start = find(/^wa_new$/);
  if (start && !memory.startedNew) {
    memory.startedNew = true;
    return pick(start);
  }
  const other = choices.find((choice) => !HELPER_IDS.test(choice.id) && choice.id !== "wa_new");
  if (other) return pick(other);
  if (question && memory.step) return { text: typedAnswer(question, test) };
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

const runChecks = async ({ run, test, service, content, basePlatform }) => {
  const settings = resolveBotSettings(content?.settings);
  const bot = run.transcript.map((entry, index) => ({ ...entry, index })).filter((entry) => entry.from === "bot");
  const withParts = bot.map((entry) => ({ ...entry, parts: messageParts(entry.message) }));
  // The proposal: the card with the options, else the last message of the turn the proposal was made in.
  const optionsCard = withParts.find((entry) => choicesOf(entry.parts).some((choice) => choice.id.startsWith("wa_opt:")));
  const proposalTurn = optionsCard ? optionsCard.turn : run.proposalTurn ?? null;
  const inProposalTurn = withParts.filter((entry) => entry.turn === proposalTurn);
  const cardEntry = optionsCard || [...inProposalTurn].reverse().find((entry) => choicesOf(entry.parts).some((choice) => choice.id === "wa_human")) || inProposalTurn.at(-1) || null;
  const noCard = `The chat did not reach the proposal (${run.stopped || "it stopped"}).`;
  const upToCard = cardEntry ? withParts.filter((entry) => entry.turn <= cardEntry.turn) : withParts;
  const checks = [];
  const add = (id, passed, detail = "") => checks.push({ id, label: TEST_CHECKS.find((check) => check.id === id).label, passed: Boolean(passed), detail });

  // The service the bot worked on.
  if (!service.known) add("right_service", false, `${service.name || test.serviceId} is not in the bot's service list (hidden in Settings, or removed in Admin → Services).`);
  else if (run.serviceUsed && run.serviceUsed !== test.serviceId) {
    const usedName = run.serviceUsedName || run.serviceUsed;
    const same = usedName === service.name;
    add("right_service", false, `The bot planned ${usedName}${same ? ` (${run.serviceUsed})` : ""} instead of ${service.name}${same ? ` (${test.serviceId})` : ""}.`);
  }
  else add("right_service", Boolean(run.serviceUsed), run.serviceUsed ? `${service.name}.` : "No service was picked.");

  // No question asked twice (in two different turns).
  const seen = new Map();
  let repeat = "";
  for (const entry of upToCard) {
    for (const question of questionsIn(entry.parts)) {
      if (seen.has(question) && seen.get(question) !== entry.turn) {
        repeat = repeat || `Asked again: "${question}?"`;
      } else if (!seen.has(question)) seen.set(question, entry.turn);
    }
  }
  add("no_repeat", !repeat, repeat || `${seen.size} question${seen.size === 1 ? "" : "s"}, none asked twice.`);

  // A price range before the proposal card.
  const rangeEntry = withParts.find((entry) => RANGE_RE.test(textOf(entry.parts)));
  if (!cardEntry) add("range_first", false, noCard);
  else if (!rangeEntry || rangeEntry.index > cardEntry.index) add("range_first", false, "No price range (₹… to ₹…) before the proposal. Is the service in Sales Bot → Price table?");
  else add("range_first", true, `"${around(textOf(rangeEntry.parts), textOf(rangeEntry.parts).search(RANGE_RE), 50)}"`);

  // Both options on the card.
  const cardIds = cardEntry ? choicesOf(cardEntry.parts).map((choice) => choice.id) : [];
  const hasOption = (key) => cardIds.some((id) => id === `wa_opt:${key}` || id.startsWith(`wa_opt:${key}:`));
  if (!cardEntry) add("two_options", false, noCard);
  else if (!optionsCard) add("two_options", false, "The proposal came without options to pick (is the service in Sales Bot → Price table?).");
  else add("two_options", hasOption("recommended") && hasOption("basic"), hasOption("recommended") && hasOption("basic") ? "Both options can be tapped." : `The card's buttons: ${choicesOf(cardEntry.parts).map((c) => c.title).join(", ")}.`);

  // The service's payment plan words.
  const expected = await expectedPlanWords(basePlatform, service);
  const said = normalizeWords(upToCard.map((entry) => allWordsOf(entry.parts).join("\n")).join("\n"));
  const planFound = expected.some((words) => said.includes(normalizeWords(words)));
  if (!cardEntry) add("right_plan", false, noCard);
  else if (!planFound && !optionsCard) add("right_plan", false, `The proposal came without options, so the payment plan ("${expected[0]}") was not shown.`);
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
  else add("talk_to_human", cardIds.includes("wa_human"), cardIds.includes("wa_human") ? "On the proposal card." : "The proposal card has no Talk to a human button.");

  // No dashes or emojis in anything the bot sent.
  let dirty = "";
  for (const entry of withParts) {
    for (const words of allWordsOf(entry.parts)) {
      dirty = dirty || dashOrEmoji(words);
    }
  }
  add("clean_text", !dirty, dirty ? `Found ${dirty}.` : "None found.");

  // The proposal within the question limit.
  const limit = settings.questions.maxQuestions;
  if (!cardEntry) add("max_questions", false, noCard);
  else add("max_questions", run.maxAsked <= limit, `${run.maxAsked} question${run.maxAsked === 1 ? "" : "s"} asked; the limit is ${limit}.`);

  return checks;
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
  const persona = test.persona === "new" ? "new" : "client";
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

  if (service.known) {
    while (!run.stopped && !reachedCard()) {
      if (run.turns >= maxTurns) {
        run.stopped = `no proposal after ${maxTurns} client messages`;
        break;
      }
      if (now() - started > budgetMs) return { done: false, resume: run };
      const step = test.steps[run.stepIndex];
      const move = step ? stepMove(step, lastParts()) : autopilotMove(lastParts(), { ...test, serviceName: service.name }, run.memory);
      if (step) run.stepIndex += 1;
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
      if (!(reply.messages || []).length) run.stopped = reply.status === "paused" ? "the bot is paused for this chat" : "the bot did not reply";
    }
  } else {
    run.stopped = "the service is not in the bot's list";
  }

  const checks = await runChecks({ run, test, service, content, basePlatform });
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
