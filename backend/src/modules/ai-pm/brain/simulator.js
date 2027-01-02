// The Test lab (Admin → AI PM Control → Test lab): runs the REAL AI project manager on a sample
// project in memory, with the admin's training (saved or not), and shows what it would send, whom it
// would call, how it read each chat message and what it changed in the plan.
//
//   runAiPmSimulation({ content, steps, serviceKey, projectTitle, useAi, llm, prisma, logger })
//     → SimulationResult (see README.md "Test lab")
//   SIMULATION_SCENARIOS   ready-made scripts [{ id, title, description, steps }]
//   scenarioStepsFor(scenarioId, sop) → the same script worded and counted from that service's own steps
//     ("Run all": runAiPmSimulation({ scenarioId, serviceKey }); the result carries `script`, `plan`
//     { startDate, endDate } of the first plan and per step `awaiting` (parts waiting for approval))
//   listSimulationServices({ prisma }) → [{ key, name }] the services a test can use
//
// Real: createAiPmEngine, the composer (with `llm` only when useAi), the chat reader, the messenger, the
// plan builder and plan store, the SOP library and SOP matching, the safety guard. Sandboxed: the
// database (sandbox-world.js, fresh for every run), the clock (a fixed week, Monday 09:55 India time),
// WhatsApp, email, in-app notifications and chat broadcasts (captured, never sent) and web pages (links
// are not opened: a made-up page with the task's words is served instead). Payments (WS-D): the sample
// project costs ₹50,000 with its service's default plan, the first payment made; Razorpay is a made-up
// one behind the real payment link service and webhook check (sandbox-payments.js); no money moves.
// The real `prisma`, when given, is only read: the SOP list, so DB SOPs win like in production.
//
// The script is replayed from the beginning on every run, so a run never depends on an earlier one.
//
// Beyond the README contract the result also carries (all optional for the page): project.phases[].statusText
// and tasks[].statusText / isChangeRequest / dueDate / dueText (WS-B2: "Thu 7 Jan") / waitingForClient; people; aiCalls; captured (counts of WhatsApp messages,
// templates, emails, notifications and chat broadcasts that were captured); durationMs; per step: input
// (index in the script given, null for an automatic start), auto, problem; per message: blockedReason
// (BLOCKED), sendsAt ("Tue 09:00", QUEUED); per escalation: triedSoFar; per read: typeText.
// `timeLimitMs` (optional) lowers the time limit (tests).
//
// Round 6 (R2):
//   - sold time: every run sells the sample project at its service's own price row time (the price table:
//     `getPriceTable`, else the built-in table; picked like the plan fit does, plan-fit.js priceRowTime), kept with
//     the proposal like a WhatsApp sale (proposalJson.contextSnapshot.soldTime). Monthly services: one month. No
//     row: the 6-week default. `soldTimeline` (a text) still overrides it. The result carries
//     `soldTime` { text, days, unit, from } and the plan_fits check (lab-checks.js) uses the same days.
//   - "pay" as the first step is the WhatsApp 20%: the Sales Bot's "Payment received", the expert cards and "Let us
//     choose for you" are in the step (lab-sales-bot.js, `botTexts` = the Bot Control texts, else built-in), and the
//     AI PM's welcome tells the client how to choose (`getBotTexts`: async () → the Bot Control t, read at that step
//     only). "hire" is the first expert who accepts, joining the same chat.
//   - the payment scripts pay where the sample project's payment plan has a payment point, and a part with more
//     tasks than one morning list holds is reported in two lists.

import { createAiPmEngine } from "../engine.js";
import { createComposer } from "../composer.js";
import { createChatReader } from "../chat-reader.js";
import { createVerifier } from "../verifier.js";
import { createMessenger } from "../messenger.js";
import { buildPlan, createPlanStore, parseSoldTimeline, MONTHLY_SERVICE_KEYS } from "../plan-builder.js";
import { priceRowTime } from "../plan-fit.js"; // round 6 (R2): the sample project's sold time
import { salesBotAfterPayment } from "./lab-sales-bot.js"; // round 6 (R2): the expert cards after the payment
import { createSopLibrary, getDefaultSops, SERVICE_KEY_PATTERN } from "../sop-library.js";
import { atIst, isWorkingDay, istParts } from "../clock.js";
import { checkOutgoing } from "../guard.js";
import { clamp, validateContent, isEmptyContent } from "./content.js";
import { resolveAiPmSettings } from "./settings.js";
import { createSandboxPrisma, seedSandboxProject, SANDBOX_PEOPLE } from "./sandbox-world.js";
import { createSandboxPayments, preparePaymentPlan, SANDBOX_REVIEWS_URL } from "./sandbox-payments.js"; // WS-D
import { HANDLED_BY_AI, decideHandling } from "../event-handling.js"; // round 8 (P1): each decision shows who handles it

// Round 8 (P1, senior's 4.2): a made-up matched expert, so with "The AI offers the client a new expert" on the Test
// lab shows the offer (before, no expert finder was wired here, so the offer never went out and the takeover did).
export const SANDBOX_OFFER_EXPERTS = Object.freeze([
  Object.freeze({ freelancerId: "sandbox_offer_expert", name: "Neha Verma (sample)", headline: "Websites and online stores for small brands", rating: 4.8, reviewCount: 14, projectsDone: 11, links: [], deliveryTime: "3 weeks", photoUrl: null }),
]);

export const SIMULATION_LIMITS = Object.freeze({
  maxSteps: 30,
  maxTextChars: 1000,
  timeLimitMs: 60_000, // with the AI
  timeLimitNoAiMs: 20_000, // without it (normally a few hundred milliseconds)
  maxTitleChars: 120,
  maxBodyChars: 4000,
});

// A fixed week, so a script gives the same days every time. Monday 4 January 2027, India time.
const WEEK_MONDAY = "2027-01-04";
const START_HOUR = 10;
const MESSAGE_GAP_MS = 10 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const quiet = { info() {}, warn() {}, error() {}, log() {}, debug() {} };

// ------------------------------------------------------------------ ready-made scripts

// The first task of the morning list, by its number, so the script works for every service (not only Website).
const EXPERT_DONE_TEXT = "1 done, here is the link https://example.com/bloom/task1";
// The client sends what the first part needs, in words that fit every service.
const CLIENT_SENT_TEXT = "I have sent everything you asked for: the files and the access.";
// WS-D: the expert reports the whole list of a part done (items 1 to 4 of the latest task list), one link each.
const PART_DONE_TEXT = (part) => [1, 2, 3, 4].map((n) => `${n} done https://example.com/bloom/part${part}-task${n}`).join("\n");

/**
 * Written for the default service (Website). Its first part has these tasks: "Collect credentials,
 * hosting access, and brand guidelines", "Review client proposal and define website sitemap", "Gather
 * required content, images, and media assets", "Finalize technical requirements and project timeline".
 * The texts name them so tasks really move. With another service they still run; tasks may not match.
 */
export const SIMULATION_SCENARIOS = Object.freeze(
  [
    {
      id: "first-day",
      title: "First day",
      description: "The AI starts on a new project: a welcome to the expert and one to the client, and the client is asked for the logo, photos, page text and access the first part needs, with a date. The next working morning the expert gets the day's tasks with their due dates and the client the daily update.",
      steps: [{ action: "start" }, { action: "daily" }],
    },
    {
      id: "expert-finishes-task",
      title: "Expert finishes a task",
      // Round 5 (P1): with Rules → Client approves "Once for each part" (the default) a single task is never put to the client.
      description: "The expert says the first task of the day is done and shares a link. The AI checks it. With Rules → Client approves on \"Each task\" the client is asked to look at it and presses Approve; with \"Once for each part\" the task is finished and the client approves the whole part when it is ready. The next morning's list moves on.",
      steps: [{ action: "start" }, { action: "daily" }, { actor: "expert", text: EXPERT_DONE_TEXT }, { action: "approve" }, { action: "daily" }],
    },
    {
      id: "expert-stuck",
      title: "Expert is stuck",
      description: "The expert is waiting for the menu from the client. The AI asks the client for it directly, with a date, and tells the expert. The daily update says what is needed and never that the work is on track. A Catalance project manager is asked only if the menu does not come by that date.",
      steps: [{ action: "start" }, { action: "daily" }, { actor: "expert", text: "I'm stuck on the menu page, still waiting for the menu from Priya." }, { action: "daily" }],
    },
    {
      id: "client-question",
      title: "Client asks a question",
      description: "The client asks what is included. The AI answers only from the project details and your FAQs and notes; when the answer is not there (or the AI is off), the question goes to a person.",
      steps: [{ action: "start" }, { action: "daily" }, { actor: "client", text: "Which pages are included in my website?" }],
    },
    {
      id: "client-money",
      title: "Client asks about money",
      // WS-B1: the client always gets the fixed holding reply (Messages: hold.money). Round 5 (P5): the payment part
      // is answered from the plan (Rules: The AI answers payment questions, on by default).
      description: "The client asks when the next payment is due and for a discount. With Rules, The AI answers payment questions, on (the default), the AI answers the payment part from the project's payment plan with the fixed texts in Messages, Payment answers. It never answers the discount: the client gets a short holding reply and a Catalance project manager gets a Money decision. With the rule off, the whole message goes to a person.",
      steps: [{ action: "start" }, { action: "daily" }, { actor: "client", text: "When do I need to pay the next installment? And can I get a discount if I refer a friend?" }],
    },
    {
      id: "client-new-feature",
      title: "Client wants something new",
      description: "The client asks for an online ordering page that may not be in the agreed work. The AI makes no task and promises nothing: the client gets a short holding reply at once and a person decides.",
      steps: [{ action: "start" }, { action: "daily" }, { actor: "client", text: "Can you also add an online ordering page with home delivery slots?" }],
    },
    {
      id: "client-changes",
      title: "Client asks for changes",
      description: "The expert shares the first task, the client asks for a change to it. The AI adds a change task in the client's own words (change round 1), sends it to the expert at once, tells the client it is noted, and puts it first in the next morning's list. The old sitemap is not put to the client for approval again.",
      steps: [
        { action: "start" },
        { action: "daily" },
        { actor: "expert", text: EXPERT_DONE_TEXT },
        { actor: "client", text: "Please change the sitemap: put the Gallery before the Menu page and rename About to Our Story." },
        { action: "daily" },
      ],
    },
    {
      id: "silent-expert",
      title: "Silent expert",
      // WS-C: same evening alert, firm reminder after 48 hours, takeover after 72 (Rules).
      // Round 8 (P1): who hears about each step follows Rules, Who handles each event; the offer replaces the takeover.
      description: "The expert does not reply to the tasks. The AI sends the afternoon reminder, and the same evening the silence is logged or goes to a project manager as Rules, Who handles each event, say. Two days later the expert gets a firm reminder. A day after that comes the takeover (AI only: it is only logged) and the client is told the project is being looked after. With The AI offers the client a new expert on, the client gets a sample expert's card instead of the takeover.",
      steps: [{ action: "start" }, { action: "daily" }, { action: "followup" }, { action: "evening" }, { action: "daily" }, { action: "daily" }, { action: "daily" }],
    },
    // Round 8 (P1, senior's 4.3)
    {
      id: "off-platform",
      title: "Expert asks to be paid outside",
      description: "The expert writes to the client: pay me directly on UPI for a discount, no need to go through Catalance. The AI does not treat it as a money question: it marks it as a policy breach, warns the expert in the project chat (Messages, Pay or talk outside Catalance) and the project manager gets a Policy breach decision. Rules: Catch attempts to pay or talk outside Catalance.",
      steps: [{ action: "start" }, { action: "daily" }, { actor: "expert", text: "Priya ji, pay me directly on UPI and I will give you a 20% discount. No need to go through Catalance." }],
    },
    {
      id: "hinglish-client",
      title: "Hinglish client",
      description: "The client writes in Hinglish and asks two things (which pages, and seeing the design first). The AI answers both in one reply. With \"Each person's language\" turned on (Rules), it writes back to her in Hinglish; otherwise in English.",
      steps: [{ action: "start" }, { action: "daily" }, { actor: "client", text: "Hi, website mein kaun kaun se pages honge? Mujhe pehle design dekhna hai." }, { action: "daily" }],
    },
    // WS-E
    {
      id: "kickoff-at-payment",
      title: "Kickoff at payment",
      // Round 6 (R2): the WhatsApp payment as the client gets it: the Sales Bot's expert cards and "Let us choose for you".
      description: "The client pays the first 20% on WhatsApp before an expert is hired. The Sales Bot shows the top 3 expert cards and \"Let us choose for you\", and the AI welcomes the client at once and tells them how to choose. The AI waits: no tasks and no expert checks. The next day the first expert to accept joins the same chat with the brief, and gets the first tasks the morning after.",
      steps: [{ action: "pay" }, { action: "daily" }, { action: "hire" }, { action: "daily" }],
    },
    // WS-D: payment points. The sample project costs ₹50,000 with its service's default plan (website:
    // 20% to start, already paid; 40% after part 2; 40% after part 3).
    {
      id: "payment-point",
      title: "Payment point",
      description: "The expert finishes parts 1 and 2 and the client approves them. Part 2 is a payment point: the client gets the payment link with the amount from the plan, the next part waits, and a reminder goes the next morning. The client pays (a made-up Razorpay payment), is thanked, and part 3 starts with its tasks.",
      steps: [
        { action: "start" },
        { actor: "client", text: CLIENT_SENT_TEXT }, // WS-B2: the files the first part needs
        { action: "daily" },
        { actor: "expert", text: PART_DONE_TEXT(1) },
        { action: "approve" },
        { actor: "expert", text: PART_DONE_TEXT(2) },
        { action: "approve" },
        { action: "daily" },
        { action: "pay" },
      ],
    },
    {
      id: "final-handover",
      title: "Final handover",
      description: "The whole project: four parts done and approved, with the client paying at each payment point. After the last approval, with everything paid, the client gets the handover message (the work links, a short guide, the review link and one offer) and the project is marked delivered.",
      steps: [
        { action: "start" },
        { actor: "client", text: CLIENT_SENT_TEXT }, // WS-B2: the files the first part needs
        { action: "daily" },
        { actor: "expert", text: PART_DONE_TEXT(1) },
        { action: "approve" },
        { actor: "expert", text: PART_DONE_TEXT(2) },
        { action: "approve" },
        { action: "pay" },
        { actor: "expert", text: PART_DONE_TEXT(3) },
        { action: "approve" },
        { action: "pay" },
        { actor: "expert", text: PART_DONE_TEXT(4) },
        { action: "approve" },
      ],
    },
  ].map((scenario) => Object.freeze({ ...scenario, steps: Object.freeze(scenario.steps.map((step) => Object.freeze({ ...step }))) }))
);

// The wording of the scripts for a service other than Website, built from its own steps.
const genericTexts = (task) => ({
  "expert-stuck": ["I'm stuck on the menu page, still waiting for the menu from Priya.", `I'm stuck on "${task}", still waiting for the files from Priya.`],
  "client-question": ["Which pages are included in my website?", "What is included in my project?"],
  "client-new-feature": ["Can you also add an online ordering page with home delivery slots?", "Can you also add something new that was not in our plan: a second version for our new shop?"],
  "client-changes": ["Please change the sitemap: put the Gallery before the Menu page and rename About to Our Story.", `Please change "${task}": make it simpler and use our brand colours.`],
  "hinglish-client": ["Hi, website mein kaun kaun se pages honge? Mujhe pehle design dekhna hai.", "Hi, mere project mein kya kya included hai? Mujhe pehle ek sample dekhna hai."],
});

const orderedPhases = (sop) => [...(sop?.phases || [])].sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
// A step that only collects something from the client is not the expert's work.
const firstWorkTask = (sop) => {
  const steps = orderedPhases(sop)[0]?.steps || [];
  const step = steps.find((item) => !/^(collect|gather|get|request)\b/i.test(String(item.title || ""))) || steps[0];
  return clamp(String(step?.title || "the first task"), 120);
};
const doneList = (part, count) =>
  Array.from({ length: Math.min(Math.max(count, 1), 12) }, (_, i) => `${i + 1} done https://example.com/bloom/part${part}-task${i + 1}`).join("\n");

/** Round 6 (R2): a step the client provides (no expert work), as the engine reads it (sop-library clientProvides). */
const clientStep = (step) => step?.clientProvides === true;

/**
 * The two payment scripts follow the service's own number of parts and of steps in each.
 * Round 6 (R2), options (the run knows them; without them the scripts are as before):
 *   payAfterParts: [2, 3]  the parts after which the sample project's payment plan asks for a payment (the client
 *                          pays there, also after the last part when the plan wants the money before the handover);
 *   maxDailyTasks: 5       a part with more expert tasks than one morning list holds is reported in two lists, with
 *                          the next morning between them (an SOP edited in Admin → SOPs may have 6 steps in a part);
 *   a later part with a step the client provides: the client sends it first.
 */
const paymentSteps = (sop, whole, { payAfterParts = null, maxDailyTasks = null } = {}) => {
  const phases = orderedPhases(sop).slice(0, 7); // keeps the script inside the step limit
  const perList = Number.isInteger(maxDailyTasks) && maxDailyTasks > 0 ? maxDailyTasks : Infinity;
  const part = (index) => {
    const steps = phases[index].steps || [];
    const expertCount = steps.filter((step) => !clientStep(step)).length;
    const out = index > 0 && steps.some(clientStep) ? [{ actor: "client", text: CLIENT_SENT_TEXT }] : [];
    if (expertCount <= perList) out.push({ actor: "expert", text: doneList(index + 1, steps.length || 1) });
    else {
      for (let left = expertCount, list = 0; left > 0; left -= perList, list += 1) {
        if (list > 0) out.push({ action: "daily" });
        out.push({ actor: "expert", text: doneList(index + 1, Math.min(perList, left)) });
      }
    }
    return [...out, { action: "approve" }];
  };
  // How many payments fall due after this part (round 6 (R2): an SOP with 2 parts has both 40% payments after part 2).
  const paysAfter = Array.isArray(payAfterParts)
    ? (index) => payAfterParts.filter((after) => Math.min(Number(after), phases.length) === index + 1).length
    : (index) => (index >= 1 && index < phases.length - 1 ? 1 : 0);
  const out = [{ action: "start" }, { actor: "client", text: CLIENT_SENT_TEXT }, { action: "daily" }];
  if (!whole) return [...out, ...phases.slice(0, 2).flatMap((_, index) => part(index)), { action: "daily" }, { action: "pay" }];
  phases.forEach((_, index) => {
    out.push(...part(index));
    for (let due = paysAfter(index); due > 0; due -= 1) out.push({ action: "pay" });
  });
  return out;
};

/** A ready-made script's steps for one service, or null when there is no such script. options: see paymentSteps. */
export const scenarioStepsFor = (scenarioId, sop = null, options = {}) => {
  const scenario = SIMULATION_SCENARIOS.find((item) => item.id === scenarioId);
  if (!scenario) return null;
  if (sop && orderedPhases(sop).length && (scenarioId === "payment-point" || scenarioId === "final-handover")) return paymentSteps(sop, scenarioId === "final-handover", options || {});
  const swap = sop && sop.serviceKey !== "website" ? genericTexts(firstWorkTask(sop))[scenarioId] : null;
  return scenario.steps.map((step) => (swap && step.text === swap[0] ? { ...step, text: swap[1] } : { ...step }));
};

// ------------------------------------------------------------------ services (SOPs)

const isMap = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

const usableSop = (row) =>
  isMap(row) &&
  SERVICE_KEY_PATTERN.test(String(row.serviceKey || "")) &&
  Array.isArray(row.phases) &&
  row.phases.length > 0 &&
  row.phases.every((phase) => isMap(phase) && Array.isArray(phase.steps));

/**
 * The SOPs a test can use: the built-in ones, with the database's active SOPs on top (a DB SOP with the
 * same service key wins, like in production). The real prisma is only read (one findMany).
 * → { sops: [{ serviceKey, name, keywords, phases }], dbError }
 */
const loadSops = async (prisma, logger) => {
  const merged = new Map(getDefaultSops().map((sop) => [sop.serviceKey, sop]));
  let dbError = null;
  if (typeof prisma?.aiPmSop?.findMany === "function") {
    try {
      // Only this one read method is handed over, so nothing can ever be written through it.
      const readOnly = { aiPmSop: { findMany: (args) => prisma.aiPmSop.findMany(args) } };
      const rows = (await createSopLibrary({ prisma: readOnly, logger }).list()) || [];
      for (const row of rows) {
        if (row?.active === false || !usableSop(row)) continue;
        merged.set(row.serviceKey, { serviceKey: row.serviceKey, name: String(row.name || row.serviceKey), keywords: Array.isArray(row.keywords) ? row.keywords : [], active: true, phases: row.phases });
      }
    } catch (error) {
      dbError = error;
      logger?.warn?.("[AI PM test lab] could not read the SOPs:", error?.message || error);
    }
  }
  return { sops: [...merged.values()], dbError };
};

const isWebsiteLike = (sop) => /\b(web|website|site)\b/i.test([sop.serviceKey.replace(/_/g, " "), sop.name, ...(sop.keywords || [])].join(" "));

const pickService = (sops, requested) => {
  const key = String(requested || "").trim();
  const found = key ? sops.find((sop) => sop.serviceKey === key) : null;
  const fallback = sops.find((sop) => sop.serviceKey === "website") || sops.find(isWebsiteLike) || sops[0] || null;
  return { service: found || fallback, missing: Boolean(key && !found) };
};

/** [{ key, name }] for the Test lab's service picker; the first one is the default. Never throws. */
export const listSimulationServices = async ({ prisma = null, logger = quiet } = {}) => {
  const { sops } = await loadSops(prisma, logger);
  const { service } = pickService(sops, null);
  const ordered = service ? [service, ...sops.filter((sop) => sop !== service)] : sops;
  return ordered.map((sop) => ({ key: sop.serviceKey, name: sop.name }));
};

/** The service's steps as the project's agreed step list (Project.customSop shape). */
const customSopFrom = (sop) => {
  const phases = [...sop.phases].sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
  const phaseId = (phase, index) => String(phase.id ?? index + 1);
  return {
    phases: phases.map((phase, index) => ({ id: phaseId(phase, index), name: String(phase.name || `Part ${index + 1}`) })),
    tasks: phases.flatMap((phase, index) =>
      (phase.steps || []).map((step, stepIndex) => ({ id: String(step.id ?? `${index + 1}_${stepIndex + 1}`), title: String(step.title || "Task"), phase: phaseId(phase, index) }))
    ),
  };
};

const SAMPLE_TITLES = {
  website: "Bloom Bakery website",
  social_media: "Bloom Bakery social media",
  seo: "Bloom Bakery SEO",
  paid_ads: "Bloom Bakery Google ads",
  app_development: "Bloom Bakery ordering app",
};

const SAMPLE_DELIVERABLES = {
  website: ["Home page", "About page", "Menu page", "Gallery", "Contact form"],
  social_media: ["Monthly content calendar", "Instagram and Facebook posts", "Captions and hashtags", "Monthly report"],
  seo: ["Keyword research", "On-page fixes", "Google Business profile", "Monthly report"],
  paid_ads: ["Google ads campaign setup", "Ad texts and images", "Weekly tuning", "Monthly report"],
  app_development: ["Ordering screens", "Menu and cart", "Order tracking", "Play Store release"],
};

const plainName = (name) =>
  String(name || "project")
    .split(/\s+/)
    .map((word) => (/^[A-Z0-9]{2,}$/.test(word) ? word : word.toLowerCase()))
    .join(" ");

const sampleTitle = (sop) => SAMPLE_TITLES[sop.serviceKey] || `Bloom Bakery ${plainName(sop.name)}`;

const sampleDeliverables = (sop) =>
  SAMPLE_DELIVERABLES[sop.serviceKey] || [...sop.phases].map((phase) => String(phase.name || "").trim()).filter(Boolean).slice(0, 6);

const DEFAULT_SOLD = Object.freeze({ text: "6 weeks", days: 42 }); // the plan builder's default length
const MONTH_DAYS = 30;

/**
 * Round 6 (R2): the time the sample project is sold at, as a WhatsApp sale keeps it with the proposal.
 * service = { serviceKey, name }; project = { title, description } (the row is picked from these words, like
 * plan-fit.js does for a project without a sold time); table = the admin's price table (null: built in);
 * soldTimeline = a text that overrides it (tests, older callers).
 * → { text, days, unit: "one_time" | "month", from: "price_table" | "given" | "monthly" | "default", rowId?, snapshot }
 *   snapshot = what goes to proposalJson.contextSnapshot.soldTime (null when no row gave the time).
 */
export const sampleSoldTime = (service, { project = {}, table = null, soldTimeline = null } = {}) => {
  const monthlyService = MONTHLY_SERVICE_KEYS.has(String(service?.serviceKey || ""));
  const given = typeof soldTimeline === "string" ? soldTimeline.trim() : "";
  if (given) {
    const parsed = parseSoldTimeline(given);
    return monthlyService
      ? { text: given, days: MONTH_DAYS, unit: "month", from: "given", snapshot: null }
      : { text: given, days: parsed?.days || DEFAULT_SOLD.days, unit: "one_time", from: "given", snapshot: null };
  }
  const row = priceRowTime(table, { serviceKey: service?.serviceKey || null, title: project.title || "", serviceType: service?.name || "", description: project.description || "" });
  if (monthlyService || row?.unit === "month") {
    return row
      ? { text: row.text, days: MONTH_DAYS, unit: "month", from: "price_table", rowId: row.rowId || null, snapshot: { ...row, unit: "month" } }
      : { text: "1 month", days: MONTH_DAYS, unit: "month", from: "monthly", snapshot: null };
  }
  const parsed = row ? parseSoldTimeline(row.text) : null;
  if (parsed) return { text: row.text, days: parsed.days, unit: "one_time", from: "price_table", rowId: row.rowId || null, snapshot: row };
  return { ...DEFAULT_SOLD, unit: "one_time", from: "default", snapshot: null };
};

// ------------------------------------------------------------------ steps

const cleanText = (value) => String(value ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").trim();

const ACTION_ALIASES = {
  start: "start",
  daily: "daily",
  followup: "followup",
  "follow-up": "followup",
  follow_up: "followup",
  reminder: "followup",
  approve: "approve",
  // "pay" as the first step (WS-E): the client pays the first 20% before any expert is hired.
  // "pay" later in a script (WS-D): the client pays the open payment link (made-up Razorpay).
  pay: "pay",
  paid: "pay",
  payment: "pay",
  hire: "hire", // WS-E: the expert is hired and joins
  // WS-C: the evening check (Rules silentEscalationHour): the same evening alert about a silent expert.
  evening: "evening",
  "evening-check": "evening",
  evening_check: "evening",
};
// Steps that can begin a script (the AI starts there).
const FIRST_ACTIONS = new Set(["start", "pay"]);
const ACTOR_ALIASES = { client: "client", expert: "expert", freelancer: "expert" };

/** One script step → { action, actor?, text? } or { error } when it cannot be used. */
const normalizeStep = (raw) => {
  if (!isMap(raw)) return { error: "is not a step" };
  const actor = ACTOR_ALIASES[String(raw.actor || "").trim().toLowerCase()] || null;
  const action = ACTION_ALIASES[String(raw.action || "").trim().toLowerCase()] || null;
  if (actor && (!raw.action || String(raw.action).toLowerCase() === "message")) {
    const text = cleanText(raw.text);
    if (!text) return { error: "has no text" };
    const cut = text.length > SIMULATION_LIMITS.maxTextChars;
    return { action: "message", actor, text: text.slice(0, SIMULATION_LIMITS.maxTextChars), cut };
  }
  if (action) return { action };
  return { error: "was not understood" };
};

const normalizeSteps = (rawSteps, warn) => {
  const list = Array.isArray(rawSteps) ? rawSteps : [];
  const { maxSteps } = SIMULATION_LIMITS;
  if (list.length > maxSteps) warn(`Only the first ${maxSteps} steps were run (the script has ${list.length}).`);
  const out = [];
  list.slice(0, maxSteps).forEach((raw, index) => {
    const step = normalizeStep(raw);
    if (step.error) {
      warn(`Step ${index + 1} ${step.error}, so it was skipped.`);
      return;
    }
    if (step.cut) warn(`Step ${index + 1}: the text was cut to ${SIMULATION_LIMITS.maxTextChars} characters.`);
    out.push({ action: step.action, actor: step.actor || null, text: step.text || null, input: index });
  });
  if (!out.length || !FIRST_ACTIONS.has(out[0].action)) {
    if (out.length) warn("The script did not begin with \"Start the AI\", so the AI was started first.");
    out.unshift({ action: "start", actor: null, text: null, input: null, auto: true });
    if (out.length > maxSteps) out.length = maxSteps;
  }
  return out;
};

// ------------------------------------------------------------------ time

const pad = (n) => String(n).padStart(2, "0");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** WS-B2: "Thu 7 Jan" (India time) for a task's due date. */
const dueText = (date) => {
  const { weekday, day, month } = istParts(date);
  return `${WEEKDAYS[weekday]} ${day} ${MONTHS[month - 1]}`;
};
const timeLabel = (date) => {
  const { weekday, hour, minute } = istParts(date);
  return `${WEEKDAYS[weekday]} ${pad(hour)}:${pad(minute)}`;
};

/** The first `hour`:00 on a working day strictly after `current`. */
const nextRunAt = (current, hour) => {
  let at = atIst(current, hour);
  if (at > current && isWorkingDay(at)) return at;
  let day = atIst(current, 12);
  do day = new Date(day.getTime() + DAY_MS);
  while (!isWorkingDay(day));
  at = atIst(day, hour);
  return at;
};

const timeUp = (ms) => {
  let timer = null;
  const promise = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ timedOut: true }), Math.max(0, ms));
    timer.unref?.();
  });
  return { promise, cancel: () => clearTimeout(timer) };
};

// ------------------------------------------------------------------ the made-up web page

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

/** A page that clearly shows the task's work (long enough, no sign-in words, no placeholder text). */
const samplePage = (task = {}) => {
  const title = escapeHtml(task.title || "Project work");
  return (
    `<!doctype html><html><head><title>${title} - Bloom Bakery (Test lab sample page)</title></head><body>` +
    `<h1>${title}</h1><p>${escapeHtml(task.description || "")}</p><p>${escapeHtml(task.doneDefinition || "")}</p>` +
    "<p>This page was made up by the Catalance Test lab to stand for the expert's work. No real website was opened.</p>" +
    "<p>Bloom Bakery bakes fresh bread, cakes, cookies and pastries every morning in a small kitchen in Pune. Customers order " +
    "birthday cakes, pick up breakfast on the way to work and come back for the weekend specials. The shop wants its customers " +
    "to see the menu, the opening hours, photos of the cakes and a simple way to get in touch, on phones as well as on computers.</p>" +
    "<p>The work shown here follows the agreed plan for the project, with the bakery's colours, fonts and photos, and it is " +
    "ready for the client to look at and tell the team what to change.</p></body></html>"
  );
};

// ------------------------------------------------------------------ plain words for the result

const TASK_STATUS_TEXT = {
  TODO: "Not started",
  IN_PROGRESS: "In progress",
  CLAIMED_DONE: "Reported done, not checked",
  VERIFIED: "Checked, waiting for the client",
  APPROVED: "Approved by the client",
  COMPLETED: "Done",
  BLOCKED: "On hold",
  CANCELLED: "Cancelled",
};
const PHASE_STATUS_TEXT = {
  PENDING: "Not started",
  IN_PROGRESS: "In progress",
  AWAITING_APPROVAL: "Waiting for the client's approval",
  APPROVED: "Approved by the client",
  AWAITING_PAYMENT: "Waiting for the client's payment", // WS-D
};
const TAG_TYPE_TEXT = {
  APPROVAL: "The client approves something",
  CHANGE_REQUEST: "The client asks for a change",
  QUESTION: "A question",
  BLOCKER: "The work is blocked",
  STATUS_REPLY: "The expert reports on the tasks",
  MONEY: "About money (the AI answers only from the payment plan; a person answers the rest)", // round 5 (P5)
  SCOPE_CHANGE: "Something new, outside the agreed work (a person decides)",
  QUALITY: "A complaint about the quality",
  OTHER: "Nothing to act on",
};
const ACTOR_OF_ROLE = { CLIENT: "client", FREELANCER: "expert" };

const quoted = (value) => `“${clamp(cleanText(value), 160)}”`;

const sortPhases = (phases) => [...phases].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
const sortTasks = (tasks, phases) => {
  const phaseOrder = new Map(phases.map((phase) => [phase.id, phase.order ?? 0]));
  return [...tasks].sort(
    (a, b) =>
      (phaseOrder.get(a.phaseId) ?? 0) - (phaseOrder.get(b.phaseId) ?? 0) ||
      (a.order ?? 0) - (b.order ?? 0) ||
      new Date(a.createdAt || 0) - new Date(b.createdAt || 0)
  );
};
const time = (value) => (value ? new Date(value).getTime() : null);

const taskChange = (before, after) => {
  const name = quoted(after.title);
  const out = [];
  if (before.status !== after.status) {
    switch (after.status) {
      case "IN_PROGRESS":
        out.push(before.status === "TODO" && time(after.lastAssignedAt) !== time(before.lastAssignedAt) ? `${name} was sent to the expert in today's tasks` : after.lastStatusReply === "PARTLY_DONE" ? `${name} is partly done, says the expert` : `${name} is now in progress`);
        break;
      case "CLAIMED_DONE":
        out.push(
          after.verification === "COULD_NOT_OPEN"
            ? `${name} is reported done, but the link could not be opened: a person will check it`
            : after.verification === "NOT_VERIFIED"
              ? `${name} is reported done, but the link did not show the work, so it stays open`
              : `${name} is reported done without a link: the AI asked the expert for it`
        );
        break;
      case "VERIFIED":
        out.push(`${name} is now done (link checked) and waits for the client's review`);
        break;
      case "APPROVED":
        out.push(`${name} is approved by the client`);
        break;
      case "COMPLETED":
        // Round 5 (P4): a step the client provides is done when the client sends it (no approval, no expert work).
        out.push(
          before.status === "BLOCKED" && before.waitingOn === "CLIENT"
            ? `${name} is done: the client sent it, nothing for the expert to do`
            : `${name} is approved by the client and complete`
        );
        break;
      case "BLOCKED":
        // WS-B2: waiting for the client (logo, photos, access): the client is asked directly.
        out.push(after.waitingOn === "CLIENT" ? `${name} waits for the client, who was asked for it` : `${name} is on hold: the work is blocked`);
        break;
      case "TODO":
        out.push(before.status === "BLOCKED" && before.waitingOn === "CLIENT" ? `${name} is back with the expert: the client sent what was needed` : `${name} is back to not started`);
        break;
      case "CANCELLED":
        out.push(`${name} was cancelled`);
        break;
      default:
        out.push(`${name} is now ${String(after.status || "").toLowerCase()}`);
    }
  } else if (time(after.lastAssignedAt) !== time(before.lastAssignedAt) && after.lastAssignedAt) {
    out.push((after.carriedOverCount || 0) > (before.carriedOverCount || 0) ? `${name} is carried over to today's tasks` : `${name} is in today's tasks again`);
  } else if (after.lastStatusReply === "NOT_DONE" && (before.lastStatusReply !== "NOT_DONE" || before.lastStatusNote !== after.lastStatusNote)) {
    out.push(`The expert says ${name} is not done yet`);
  } else if (before.dueDate && after.dueDate && time(after.dueDate) !== time(before.dueDate)) {
    out.push(`${name} is now due ${dueText(after.dueDate)}`); // WS-B2: dates moved while the client is late
  }
  if ((after.rejectionCount || 0) > (before.rejectionCount || 0)) out.push(`The client asked for changes to ${name}`);
  return out;
};

const phaseChange = (before, after, maxRounds) => {
  const name = quoted(after.name);
  const out = [];
  if (before.status !== after.status) {
    if (after.status === "IN_PROGRESS") out.push(before.status === "AWAITING_APPROVAL" ? `Phase ${name} is back in progress for the changes` : before.status === "AWAITING_PAYMENT" ? `Phase ${name} has started: the client paid for it` : `Phase ${name} has started`);
    else if (after.status === "AWAITING_APPROVAL") out.push(`Phase ${name} is waiting for the client's approval`);
    else if (after.status === "AWAITING_PAYMENT") out.push(`Phase ${name} waits for the client's payment before it starts`); // WS-D
    // WS-D: Rules "Project manager confirms each approval" off (default): the approval completes the part.
    else if (after.status === "APPROVED") out.push(after.paymentStepStatus === "CONFIRMED" ? `Phase ${name} is approved by the client and complete in Catalance` : `Phase ${name} is approved by the client; a Catalance project manager confirms it next`);
    else out.push(`Phase ${name} is now ${PHASE_STATUS_TEXT[after.status] || after.status}`);
  }
  if ((after.revisionRounds || 0) > (before.revisionRounds || 0)) out.push(maxRounds > 0 ? `Phase ${name}: change round ${after.revisionRounds} of ${maxRounds}` : `Phase ${name}: change ${after.revisionRounds} (no limit)`);
  if (!before.approvalRequestedAt && after.approvalRequestedAt) out.push(`The client was asked to approve phase ${name}`);
  return out;
};

/** Plain sentences for what the step changed in the plan. */
const describePlanChanges = (before, after, { maxRounds, serviceName }) => {
  const changes = [];
  const phases = sortPhases([...after.phases.values()]);
  const tasks = sortTasks([...after.tasks.values()], phases);
  if (!before.tasks.size && tasks.length) {
    const live = tasks.filter((task) => task.status !== "CANCELLED");
    changes.push(`The plan was made from the ${serviceName} steps: ${phases.length} phases, ${live.length} tasks.`);
  } else {
    for (const task of tasks) {
      if (!before.tasks.has(task.id)) changes.push(task.isChangeRequest ? `New task for the expert: ${quoted(task.title)} (a change the client asked for)` : `New task: ${quoted(task.title)}`);
    }
    for (const task of tasks) if (before.tasks.has(task.id)) changes.push(...taskChange(before.tasks.get(task.id), task));
  }
  for (const phase of phases) {
    const previous = before.phases.get(phase.id) || { ...phase, status: before.tasks.size ? phase.status : "PENDING", revisionRounds: 0, approvalRequestedAt: null };
    changes.push(...phaseChange(previous, phase, maxRounds));
  }
  return changes;
};

// ------------------------------------------------------------------ main

/**
 * @returns {Promise<object>} SimulationResult (README.md "Test lab"). Never throws for a step: problems
 * become `warnings`. Throws only for a programming error before the run starts.
 */
export const runAiPmSimulation = async ({ content = null, steps = [], serviceKey = null, projectTitle = null, useAi = false, llm = null, prisma = null, logger = null, timeLimitMs = null, scenarioId = null, soldTimeline = null, getPriceTable = null, getBotTexts = null, botTexts = null } = {}) => {
  const startedAt = Date.now();
  const log = logger || quiet;
  const warnings = [];
  const warn = (message) => {
    const value = clamp(cleanText(message), 400);
    if (value && !warnings.includes(value) && warnings.length < 40) warnings.push(value);
  };

  // Training: the same checks as saving it (limits applied), so the test sees what the AI PM would see
  // once published. The problems themselves are reported by the caller (admin-router: "Training: …").
  const brain = isMap(content) ? validateContent(content).value : null;
  const rules = resolveAiPmSettings(brain?.settings);

  // The AI: only when asked for and available. After the time limit no new AI call starts.
  const aiReady = Boolean(useAi && llm && typeof llm.complete === "function");
  const limitMs = Math.min(Number(timeLimitMs) > 0 ? Number(timeLimitMs) : Infinity, aiReady ? SIMULATION_LIMITS.timeLimitMs : SIMULATION_LIMITS.timeLimitNoAiMs);
  const deadline = startedAt + limitMs;
  let aiCalls = 0;
  const aiLlm = aiReady
    ? {
        complete: async (args) => {
          if (Date.now() > deadline) throw new Error("The Test lab time limit was reached.");
          aiCalls += 1;
          return llm.complete(args);
        },
      }
    : null;
  if (!useAi) warn("The AI was off for this test: messages show the fixed wording, and chat messages are read by fixed rules.");
  else if (!aiReady) warn("The AI is not set up on this server, so the test ran without it: messages show the fixed wording.");
  warn("Links are not opened in the Test lab; a link to the work counts as checked.");

  // Service and plan.
  const { sops, dbError } = await loadSops(prisma, log);
  if (dbError) warn("The SOPs could not be read from the database, so the built-in steps were used.");
  const { service, missing } = pickService(sops, serviceKey);
  if (!service) throw new Error("No SOP is available for the Test lab.");
  if (missing) warn(`There is no active SOP for "${clamp(String(serviceKey), 60)}", so the test used ${service.name}.`);
  const title = clamp(cleanText(projectTitle).replace(/\s+/g, " "), SIMULATION_LIMITS.maxTitleChars) || sampleTitle(service);
  const deliverables = sampleDeliverables(service);

  // Round 6 (R2): the price table (read only) and the time the sample project is sold at.
  let priceTable = null;
  if (typeof getPriceTable === "function") {
    try {
      priceTable = (await getPriceTable()) || null;
    } catch (error) {
      log.warn?.("[AI PM test lab] could not read the price table:", error?.message || error);
      warn("The price table could not be read, so the built-in price rows gave the sold time.");
    }
  }
  const description = `A sample ${plainName(service.name)} project for Bloom Bakery, a small bakery in Pune: ${deliverables.join(", ")}.`;
  const sold = sampleSoldTime(service, { project: { title, description }, table: priceTable, soldTimeline });

  // The world, the clock and the captured outside world.
  let current = atIst(WEEK_MONDAY, 9, 55);
  const now = () => new Date(current);
  const world = createSandboxPrisma({ now });
  const people = await seedSandboxProject(world, {
    title,
    serviceKey: service.serviceKey,
    serviceName: service.name,
    description,
    deliverables,
    customSop: customSopFrom(service),
    hiredAt: atIst(WEEK_MONDAY, 9, 0),
    timeline: sold.text,
    soldTime: sold.snapshot,
  });
  const userById = new Map([people.client, people.expert, people.pm].map((user) => [user.id, user]));
  const captured = { whatsapp: 0, templates: 0, emails: 0, notifications: 0, chatBroadcasts: 0 };
  // WS-D: a price and the service's default payment plan (first payment made), and a made-up Razorpay.
  const paymentPlan = await preparePaymentPlan(world, { projectId: people.project.id, proposalId: people.proposal.id, serviceKey: service.serviceKey, serviceName: service.name });
  // Round 6 (R2): the parts after which the plan asks for a payment (the payment scripts pay there).
  const payAfterParts = (Array.isArray(paymentPlan?.plan?.parts) ? paymentPlan.plan.parts : []).map((part) => Number(part?.dueAfterCompletedPhases) || 0).filter((after) => after > 0);
  const payments = createSandboxPayments({ world, now, projectId: people.project.id, logger: quiet, onNotify: () => (captured.notifications += 1) });
  const capture = {
    sendWhatsapp: async () => ({ ok: true, id: `sandbox_wa_${++captured.whatsapp}` }),
    sendWhatsappTemplate: async () => ({ delivered: true, messageId: `sandbox_tpl_${++captured.templates}` }),
    sendEmail: async () => {
      captured.emails += 1;
      return true;
    },
    notifyUser: async () => {
      captured.notifications += 1;
      return null;
    },
    emitChat: async () => {
      captured.chatBroadcasts += 1;
    },
  };

  // Problems the engine reports while it keeps going become warnings.
  const engineProblems = [];
  const engineLogger = {
    ...quiet,
    error: (...args) => engineProblems.push(args.map((arg) => (arg instanceof Error ? arg.message : typeof arg === "string" ? arg : "")).join(" ").trim()),
  };

  // The composer, recorded: each message's wording details (trace, polished, language) are matched to
  // the outbox rows afterwards.
  const records = [];
  let stepNumber = -1;
  const realComposer = createComposer({ llm: aiLlm, logger: quiet });
  const composer = {};
  for (const [name, fn] of Object.entries(realComposer)) {
    composer[name] =
      typeof fn === "function"
        ? async (...args) => {
            const result = await fn(...args);
            records.push({ method: name, result, step: stepNumber, used: false });
            return result;
          }
        : fn;
  }

  const lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  const verifier = {
    // The real verifier (address checks, page reading, word match) on a made-up page: no network.
    verify: async ({ url, task } = {}) =>
      createVerifier({
        fetchImpl: async () => new Response(samplePage(task), { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }),
        lookup,
        llm: null,
        logger: quiet,
        now,
      }).verify({ url, task }),
  };

  let brainReads = 0;
  const engine = createAiPmEngine({
    prisma: world,
    llm: aiLlm,
    now,
    logger: engineLogger,
    sopLibrary: createSopLibrary({ prisma: { aiPmSop: { findMany: async () => [service] } }, logger: quiet }),
    buildPlan,
    planStore: createPlanStore({ prisma: world, now }),
    chatReader: createChatReader({ prisma: world, llm: aiLlm, logger: quiet }),
    verifier,
    composer,
    messenger: createMessenger({ prisma: world, now, logger: quiet, ...capture }),
    notifyUser: capture.notifyUser,
    isTestProject: async () => false, // WS-E: the sample project is the test itself; "pay" must start it
    debounceMs: 0,
    payments: payments.service, // WS-D
    getReviewsUrl: async () => SANDBOX_REVIEWS_URL,
    getPriceTable: async () => priceTable, // round 6 (R2): the admin's price table, read once (null: built in)
    getBrain: async () => {
      brainReads += 1;
      return brain;
    },
    // Round 8 (P1): the offer of a new expert (Rules switch) gets a sample card here; nobody is ever changed.
    findExpertCandidates: async ({ excludeIds = [] } = {}) => SANDBOX_OFFER_EXPERTS.filter((card) => !excludeIds.includes(card.freelancerId)),
  });

  // ---------------------------------------------------------------- one step
  let aiProjectId = null;
  const findAiProjectId = () => world.aiPmProject.rows.find((row) => row.projectId === people.project.id)?.id || null;
  const snapshot = () => ({
    outbox: new Set(world.aiPmOutbox.rows.map((row) => row.id)),
    escalations: new Set(world.aiPmEscalation.rows.map((row) => row.id)),
    tags: new Set(world.aiPmMessageTag.rows.map((row) => row.id)),
    phases: new Map(world.aiPmPhase.rows.filter((row) => row.aiProjectId === aiProjectId).map((row) => [row.id, structuredClone(row)])),
    tasks: new Map(world.aiPmTask.rows.filter((row) => row.aiProjectId === aiProjectId).map((row) => [row.id, structuredClone(row)])),
    aiStatus: world.aiPmProject.rows.find((row) => row.id === aiProjectId)?.status || null, // WS-D
  });

  const runStep = async (step) => {
    if (step.action === "start") {
      if (aiProjectId) return { problem: "The AI is already running in this test; \"Start\" works once." };
      if (current < atIst(WEEK_MONDAY, START_HOUR)) current = atIst(WEEK_MONDAY, START_HOUR);
      const result = await engine.startProject(people.project.id, { userId: people.pm.id, clientMessageMode: rules.newProjectClientMode === "AUTO" ? "AUTO" : "DRAFT" });
      aiProjectId = result?.aiProjectId || findAiProjectId();
      return {};
    }
    // WS-E: "pay" before the AI runs: paid before any expert is hired (the WhatsApp 20%), so the AI starts in
    // "waiting for expert" mode. Once the AI runs, "pay" pays the open payment link (WS-D, below).
    if (step.action === "pay" && !aiProjectId) {
      if (current < atIst(WEEK_MONDAY, START_HOUR)) current = atIst(WEEK_MONDAY, START_HOUR);
      await world.proposal.update({ where: { id: people.proposal.id }, data: { status: "PENDING" } });
      // Round 6 (R2): paid on WhatsApp, as a client really pays the 20%: the Sales Bot confirms the payment and shows
      // the expert cards with "Let us choose for you" (sales-flow.js onPaid → offerExperts), so the lead is at the
      // cards and the AI PM's welcome tells the client how to choose (not "we are confirming the right expert").
      let texts = typeof botTexts === "function" ? botTexts : null;
      if (!texts && typeof getBotTexts === "function") {
        try {
          texts = (await getBotTexts()) || null;
        } catch {
          texts = null; // the built-in texts
        }
      }
      const salesBot = salesBotAfterPayment({ clientName: people.client.fullName, rules, botTexts: typeof texts === "function" ? texts : null });
      await world.whatsAppLead.create({
        data: { projectId: people.project.id, userId: people.client.id, stage: "experts", language: "en", displayName: people.client.fullName, brief: { autoChoose: { offeredAt: now().toISOString() } } },
      });
      const result = await engine.startAtPayment(people.project.id, { source: "test_lab", paidAt: now() });
      aiProjectId = result?.aiProjectId || findAiProjectId();
      if (!aiProjectId) return { problem: `The AI did not start (${String(result?.skipped || result?.error || "no reason given").replace(/_/g, " ")}).` };
      const hours = Number(rules.autoChooseHours) || 0;
      return {
        // In this order on WhatsApp: the Sales Bot answers the payment at once; the AI PM's welcome follows within minutes.
        salesBot: { before: [salesBot.paid, ...salesBot.cards, salesBot.footer], after: [] },
        changes: [
          `The WhatsApp Sales Bot showed the top ${salesBot.cards.length} expert cards (sample experts: ${salesBot.cardNames.join(", ")}) and "Let us choose for you"${hours > 0 ? `; if the client has not chosen in ${hours} hours, the requests go out by themselves (Rules)` : ""}.`,
        ],
      };
    }
    if (!aiProjectId) return { problem: "The AI is not running in this test (it did not start), so this step did nothing." };
    if (step.action === "hire") {
      current = nextRunAt(new Date(current.getTime() + DAY_MS / 2), 12);
      await world.proposal.update({ where: { id: people.proposal.id }, data: { status: "ACCEPTED" } });
      const result = await engine.attachExpert(people.project.id, people.expert.id, { mode: "hire", trigger: "test_lab" });
      if (result?.skipped) return { problem: `Nothing changed (${String(result.skipped).replace(/_/g, " ")}).` };
      // Round 6 (R2): the first expert to accept the request is hired and joins the client's chat.
      await world.whatsAppLead.updateMany({ where: { projectId: people.project.id }, data: { stage: "hired" } });
      const first = people.expert.fullName.split(" ")[0];
      return { changes: [`${first} accepted the request first, so ${first} is hired and joins the same project chat as the client, with the brief and everything shared there so far.`] };
    }
    if (step.action === "daily") {
      current = nextRunAt(current, rules.dailyRunHour);
      const result = await engine.runDaily(aiProjectId, { trigger: "test_lab" });
      if (result?.skipped) return { problem: `The morning run was skipped (${result.skipped.replace(/_/g, " ")}).` };
      return {};
    }
    if (step.action === "followup") {
      current = nextRunAt(current, rules.followupHour);
      const result = await engine.runFollowUp(aiProjectId, { trigger: "test_lab" });
      if (result?.skipped) return { problem: `The afternoon run was skipped (${result.skipped.replace(/_/g, " ")}).` };
      return {};
    }
    if (step.action === "evening") {
      // WS-C: the 15-minute check at the evening hour, where the silent expert alert comes from.
      current = nextRunAt(current, rules.silentEscalationHour);
      await engine.sweep();
      return {};
    }
    if (step.action === "message") {
      current = new Date(current.getTime() + MESSAGE_GAP_MS);
      const person = step.actor === "client" ? people.client : people.expert;
      const message = await world.chatMessage.create({
        data: { conversationId: people.conversation.id, senderId: person.id, senderName: person.fullName, senderRole: person.role, role: "user", content: step.text, createdAt: now() },
      });
      await engine.handleEvent(aiProjectId, { type: "chat_message", messageId: message.id });
      return {};
    }
    if (step.action === "approve") {
      current = new Date(current.getTime() + MESSAGE_GAP_MS);
      // What the client sees an Approve button for: a phase waiting for approval, else one checked task.
      const phase = world.aiPmPhase.rows.find((row) => row.aiProjectId === aiProjectId && row.status === "AWAITING_APPROVAL");
      const task = phase ? null : world.aiPmTask.rows.find((row) => row.aiProjectId === aiProjectId && row.status === "VERIFIED" && row.waitingOn === "CLIENT");
      if (!phase && !task) return { problem: "Nothing was waiting for the client's approval at this point." };
      const result = await engine.handleEvent(aiProjectId, { type: "client_approval", phaseId: phase?.id || null, taskId: task?.id || null, userId: people.client.id });
      // Round 5 (P1): one approval for the whole part: a task alone is not approved (no button for it in Catalance).
      if (result && result.reason === "phase_not_ready") return { changes: ["The client approves once for the whole part (Rules → Client approves), so this task was not approved on its own. The Approve button comes when every task of the part is finished."] };
      if (result && result.approved === false) return { problem: `The approval did not go through (${String(result.reason || "not allowed").replace(/_/g, " ")}).` };
      return {};
    }
    if (step.action === "pay") {
      // WS-D: the client pays the open payment link (made-up Razorpay, real webhook check and record).
      current = new Date(current.getTime() + MESSAGE_GAP_MS);
      return payments.pay(engine, aiProjectId);
    }
    return { problem: "This step was not understood." };
  };

  // ---------------------------------------------------------------- results of one step
  const expectedBodies = (record, role) => {
    const raw = String(record?.result?.body ?? (typeof record?.result === "string" ? record.result : "")).trim();
    if (!raw) return [];
    return [raw, checkOutgoing(raw, { role }).text];
  };
  const KIND_OF_METHOD = { kickoff: ["KICKOFF"], dailyTasks: ["DAILY_TASKS"], reminder: ["REMINDER"], progress: ["PROGRESS"], approvalRequest: ["APPROVAL_REQUEST", "REMINDER"], askForLink: ["ASK_LINK"], answer: ["ANSWER"] };

  const traceOf = (record) => {
    const trace = record?.result?.trace;
    if (!isMap(trace)) return null;
    const copy = JSON.parse(JSON.stringify(trace));
    if (typeof copy.template === "string") copy.template = clamp(copy.template, SIMULATION_LIMITS.maxBodyChars);
    return copy;
  };

  /** How each outbox row was written, from the engine's run logs (newer engines record it per message). */
  const wordingFromRunLogs = () => {
    const byOutbox = new Map();
    for (const log of world.aiPmRunLog.rows) {
      for (const item of Array.isArray(log.messages) ? log.messages : []) {
        if (!item?.outboxId || item.duplicate || byOutbox.has(item.outboxId)) continue;
        if (typeof item.polished !== "boolean" && typeof item.language !== "string" && !isMap(item.trace)) continue;
        byOutbox.set(item.outboxId, { result: { polished: item.polished, language: item.language, trace: item.trace } });
      }
    }
    return byOutbox;
  };

  // Round 8 (P1): who handles a decision, as the engine decided it (run log), else the Rules now.
  const handlingOfRow = (row) => {
    if (row.pmDecision === HANDLED_BY_AI) return { handling: "ai", handledByAi: true, status: row.status || "RESOLVED" };
    let handling = null;
    for (const log of world.aiPmRunLog.rows) {
      const item = (Array.isArray(log.escalations) ? log.escalations : []).find((entry) => entry?.id === row.id && entry.handling);
      if (item) handling = item.handling;
    }
    if (!handling) {
      try {
        handling = decideHandling(rules, row).handling;
      } catch {
        handling = "manager";
      }
    }
    return { handling, handledByAi: false, status: row.status || "OPEN" };
  };

  const messageEntry = (row, stepIndex, logged) => {
    const mine = records.filter((record) => record.step === stepIndex && !record.used);
    let record = mine.find((item) => expectedBodies(item, row.toRole).includes(String(row.body || "").trim()));
    // A message the engine reworded after the composer (for example a shortened alert) has no record.
    if (!record && row.kind !== "ESCALATION") record = mine.find((item) => (KIND_OF_METHOD[item.method] || []).includes(row.kind));
    if (record) record.used = true;
    // The engine's own note wins: it knows exactly which composer result became this row.
    if (logged.has(row.id)) record = logged.get(row.id);
    const entry = {
      to: row.toRole,
      toName: userById.get(row.toUserId)?.fullName || null,
      kind: row.kind,
      subject: row.subject ? clamp(row.subject, 300) : null,
      body: clamp(String(row.body || ""), SIMULATION_LIMITS.maxBodyChars),
      channels: Array.isArray(row.channels) ? [...row.channels] : [],
      status: row.status,
      polished: Boolean(record?.result?.polished),
      language: record?.result?.language || null,
      trace: traceOf(record),
    };
    if (row.status === "BLOCKED") entry.blockedReason = row.error ? clamp(row.error, 300) : "Stopped by the safety check.";
    if (row.status === "QUEUED" && row.scheduledFor) entry.sendsAt = timeLabel(row.scheduledFor);
    return entry;
  };

  const chatText = (messageRef) => world.chatMessage.rows.find((row) => row.id === messageRef)?.content || "";

  // ---------------------------------------------------------------- run the script
  const scripted = (scenarioId && scenarioStepsFor(scenarioId, service, { payAfterParts, maxDailyTasks: rules.maxDailyTasks })) || null;
  const script = normalizeSteps(scripted || steps, warn);
  const results = [];
  let firstPlan = null; // the plan as first made: its start and end
  for (let i = 0; i < script.length; i += 1) {
    const step = script[i];
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      warn(`The test stopped at its time limit (${Math.round(limitMs / 1000)} seconds); ${script.length - i} step${script.length - i === 1 ? " was" : "s were"} not run.`);
      break;
    }
    stepNumber = i;
    const before = snapshot();
    const problemsBefore = engineProblems.length;
    const label =
      step.action === "pay" && !aiProjectId
        ? "The client pays the first 20% (no expert hired yet)"
        : step.action === "hire"
          ? `${SANDBOX_PEOPLE.expert.fullName.split(" ")[0]} (expert) accepts first and joins the same chat`
          : step.action === "start"
        ? step.auto
          ? "Start the AI (added automatically)"
          : "Start the AI"
        : step.action === "daily"
          ? `Next working morning (${pad(rules.dailyRunHour)}:00): tasks and daily update`
          : step.action === "followup"
            ? `Afternoon run (${pad(rules.followupHour)}:00): reminders`
            : step.action === "evening"
              ? `Evening check (${pad(rules.silentEscalationHour)}:00): silent experts`
              : step.action === "approve"
              ? `${SANDBOX_PEOPLE.client.fullName.split(" ")[0]} (client) presses Approve`
              : step.action === "pay"
                ? `${SANDBOX_PEOPLE.client.fullName.split(" ")[0]} (client) pays the payment link`
                : `${(step.actor === "client" ? SANDBOX_PEOPLE.client : SANDBOX_PEOPLE.expert).fullName.split(" ")[0]} (${step.actor}) writes`;

    let outcome = {};
    let timedOut = false;
    const limit = timeUp(remaining);
    try {
      const raced = await Promise.race([runStep(step).then((value) => ({ value })), limit.promise]);
      if (raced?.timedOut) timedOut = true;
      else outcome = raced.value || {};
    } catch (error) {
      outcome = { problem: `It failed: ${clamp(String(error?.message || error), 200)}` };
    } finally {
      limit.cancel();
    }

    // A start cut off by the time limit may still have made the AI project.
    if (!aiProjectId) aiProjectId = findAiProjectId();
    const after = snapshot();
    const logged = wordingFromRunLogs();
    if (!firstPlan && after.tasks.size) {
      const dates = [...after.phases.values(), ...after.tasks.values()].map((row) => time(row.dueDate)).filter(Boolean);
      const startDate = world.aiPmProject.rows.find((row) => row.id === aiProjectId)?.startDate || atIst(WEEK_MONDAY, START_HOUR);
      if (dates.length) firstPlan = { startDate: new Date(startDate).toISOString(), endDate: new Date(Math.max(...dates)).toISOString() };
    }
    // The parts waiting for (or just asked for) the client's approval after this step.
    const awaiting = [...after.phases.values()]
      .filter((phase) => phase.status === "AWAITING_APPROVAL" || time(phase.approvalRequestedAt) !== time(before.phases.get(phase.id)?.approvalRequestedAt))
      .map((phase) => phase.name);
    const entry = {
      index: results.length,
      input: step.input,
      label,
      at: timeLabel(current),
      actor: step.action === "message" ? step.actor : step.action === "approve" || step.action === "pay" ? "client" : "system",
      ...(step.text ? { text: step.text } : {}),
      ...(step.auto ? { auto: true } : {}),
      awaiting,
      messages: [
        ...(Array.isArray(outcome.salesBot?.before) ? outcome.salesBot.before : []), // round 6 (R2): the Sales Bot's WhatsApp messages
        ...world.aiPmOutbox.rows.filter((row) => !before.outbox.has(row.id)).map((row) => messageEntry(row, i, logged)),
        ...(Array.isArray(outcome.salesBot?.after) ? outcome.salesBot.after : []),
      ],
      // Round 8 (P1, senior's 4.1): each decision says who handles it. "ai" = handled by the AI alone and only
      // logged (closed at once): the Test lab shows it as "Handled by the AI", never as "Asked a person".
      escalations: world.aiPmEscalation.rows
        .filter((row) => !before.escalations.has(row.id))
        .map((row) => ({ type: row.type, ...(row.dedupeKey ? { dedupeKey: row.dedupeKey } : {}), title: clamp(row.title || "", 300), whatHappened: clamp(row.whatHappened || "", 1000), decisionNeeded: clamp(row.decisionNeeded || "", 600), triedSoFar: row.triedSoFar ? clamp(row.triedSoFar, 600) : null, ...handlingOfRow(row) })),
      reads: world.aiPmMessageTag.rows
        .filter((row) => !before.tags.has(row.id))
        .map((row) => ({
          actor: ACTOR_OF_ROLE[row.senderRole] || "team",
          text: clamp(chatText(row.messageRef), SIMULATION_LIMITS.maxTextChars),
          type: row.type,
          typeText: TAG_TYPE_TEXT[row.type] || row.type,
          confidence: typeof row.confidence === "number" ? Math.round(row.confidence * 100) / 100 : null,
          summary: row.summary ? clamp(row.summary, 500) : null,
        })),
      changes: aiProjectId
        ? [
            ...(Array.isArray(outcome.changes) ? outcome.changes : []),
            ...describePlanChanges(before, after, { maxRounds: rules.maxRevisionRounds, serviceName: service.name }),
            ...(before.aiStatus && before.aiStatus !== "DELIVERED" && after.aiStatus === "DELIVERED" ? ["The project is delivered: the handover went to the client and the AI project manager's work on it is done."] : []),
          ]
        : [],
    };
    const stepName = `Step ${results.length + 1} (${label})`;
    if (outcome.problem) {
      entry.problem = outcome.problem;
      warn(`${stepName}: ${outcome.problem}`);
    }
    for (const problem of engineProblems.slice(problemsBefore)) if (problem) warn(`${stepName}: the AI PM reported a problem: ${clamp(problem, 200)}`);
    results.push(entry);
    if (timedOut) {
      warn(`The test stopped at its time limit (${Math.round(limitMs / 1000)} seconds) during ${stepName}; ${script.length - i - 1} later step${script.length - i - 1 === 1 ? " was" : "s were"} not run.`);
      break;
    }
  }

  if (brain && !isEmptyContent(brain) && aiProjectId && brainReads === 0) {
    warn("The AI project manager on this server does not read the training yet, so this test shows its built-in behaviour.");
  }

  // ---------------------------------------------------------------- the plan at the end
  const phases = sortPhases(world.aiPmPhase.rows.filter((row) => row.aiProjectId === aiProjectId));
  const tasks = sortTasks(world.aiPmTask.rows.filter((row) => row.aiProjectId === aiProjectId), phases);

  return {
    project: {
      title,
      serviceKey: service.serviceKey,
      serviceName: service.name,
      phases: phases.map((phase) => ({
        name: phase.name,
        status: phase.status,
        statusText: PHASE_STATUS_TEXT[phase.status] || phase.status,
        tasks: tasks
          .filter((task) => task.phaseId === phase.id)
          .map((task) => ({
            title: task.title,
            status: task.status,
            statusText: task.status === "BLOCKED" && task.waitingOn === "CLIENT" ? "Waiting for the client" : TASK_STATUS_TEXT[task.status] || task.status,
            ...(task.isChangeRequest ? { isChangeRequest: true } : {}),
            // WS-B2: the task's own due date, as the expert sees it.
            dueDate: task.dueDate ? new Date(task.dueDate).toISOString() : null,
            dueText: task.dueDate ? dueText(task.dueDate) : null,
            ...(task.waitingOn === "CLIENT" && task.status === "BLOCKED" ? { waitingForClient: true } : {}),
          })),
      })),
    },
    people: { client: SANDBOX_PEOPLE.client.fullName, expert: SANDBOX_PEOPLE.expert.fullName, pm: SANDBOX_PEOPLE.pm.fullName },
    usedAi: aiReady,
    aiCalls,
    plan: firstPlan,
    // Round 6 (R2): what the sample project was sold at (the plan_fits check uses these days).
    soldTime: { text: sold.text, days: sold.days, unit: sold.unit, from: sold.from, ...(sold.rowId ? { rowId: sold.rowId } : {}) },
    ...(scripted ? { script: scripted } : {}),
    // What would have gone out for real (all captured here, nothing left the server).
    captured: { ...captured },
    steps: results,
    warnings,
    durationMs: Date.now() - startedAt,
  };
};
