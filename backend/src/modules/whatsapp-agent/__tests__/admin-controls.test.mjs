// The senior's "Admin Controls Needed" list (28 Dec): the engine per test number, the review loop,
// no dashes or emojis in any client message, questions filled from what the client said, the
// question limit, "show only when", the payment line from Bot Control and the options fitted to
// the client. Fakes only: no database, no network, no real AI.

import test from "node:test";
import assert from "node:assert/strict";

import { createAgent, isGoAheadText } from "../agent.js";
import { createSessionStore } from "../session-store.js";
import { createWhatsappSender } from "../whatsapp-sender.js";
import { buildButtons, buildText } from "../whatsapp-payloads.js";
import { toClientText, toPlainWords } from "../plain-words.js";
import { validateContent } from "../brain/content.js";
import { createTexts } from "../brain/messages.js";
import { moneyRules } from "../brain/prompt.js";
import { DEFAULT_BOT_SETTINGS, engineForPhone, normalizeTestNumber, timelineNeeded, validateBotSettings } from "../brain/settings.js";
import { serverRollout } from "../brain/admin-router.js";
import { describeChecklist } from "../interview.js";
import {
  answerSaidIn,
  findBudgetEntry,
  findTimeline,
  isAdSpendQuestion,
  isQuestionShown,
  matchOptionIndexes,
  nextOpenIndex,
  normalizeQuestions,
} from "../question-flow.js";

const quiet = { info() {}, warn() {}, error() {}, log() {} };
const PHONE = "919876543210";
const OTHER = "919812345678";

const bodyOf = (entry) => entry.message.interactive?.body?.text ?? entry.message.text?.body ?? "";
const buttonIds = (entry) => (entry.message.interactive?.action?.buttons || []).map((b) => b.reply.id);
const rowIds = (entry) => (entry.message.interactive?.action?.sections || []).flatMap((s) => s.rows.map((r) => r.id));
const allText = (out) => out.map(bodyOf).join("\n---\n");

const SERVICES = [
  { id: "website_uiux", name: "Web Development" },
  { id: "seo", name: "SEO" },
];
const CLIENT = { id: "c1", fullName: "Priya Shah", role: "CLIENT", roles: ["CLIENT"], phone: PHONE, email: "p@x.in" };

const makePlatform = ({ flows = {} } = {}) => {
  const box = { user: { ...CLIENT }, projects: new Map(), created: [] };
  return {
    box,
    listServices: async () => SERVICES.map((service) => ({ ...service })),
    getServiceFlow: async (key) => flows[key] || null,
    findUserByPhone: async () => box.user,
    getUser: async () => box.user,
    hasRecentAdminReply: async () => false,
    notifyAdminsOfHandoff: async () => 1,
    listClientProjects: async () => [],
    getProject: async (id) => box.projects.get(id) || null,
    generateProposalMarkdown: async ({ draft }) => ({ markdown: `# ${draft.title}\n\n${draft.description}` }),
    createProjectFromDraft: async ({ user: owner, draft }) => {
      box.created.push({ ...draft });
      const project = { id: `proj_${box.projects.size + 1}`, ownerId: owner.id, title: draft.title, budget: draft.budget, status: "OPEN", description: draft.description };
      box.projects.set(project.id, project);
      return project;
    },
    matchFreelancers: async () => [],
  };
};

const makeSales = ({ lead = null } = {}) => {
  const calls = { handle: [] };
  return {
    calls,
    box: { lead },
    handle: async (turn, options = {}) => {
      calls.handle.push({ buttonId: turn.buttonId, text: turn.text, start: Boolean(options.start) });
      await turn.reply(buildText("[SALES]"));
      return true;
    },
    getLead: async function getLead() {
      return this.box.lead;
    },
    noteInbound: async () => {},
  };
};

const setup = ({ platform = makePlatform(), salesFlow = null, content = null, llm = null } = {}) => {
  const store = createSessionStore({ forceMemory: true, logger: quiet });
  const sender = createWhatsappSender({ dryRun: true, logger: quiet });
  const live = content ? validateContent(content).value : null;
  const agent = createAgent({
    platform,
    store,
    sender,
    llm,
    frontendUrl: "https://catalance.test",
    jwtSecret: "s".repeat(40),
    logger: quiet,
    brain: { getLive: async () => live },
    ...(salesFlow ? { salesFlow, isSalesFlowEnabled: () => true } : {}),
  });
  const say = async (text, buttonId = null, phone = PHONE) => {
    const before = sender.outbox.length;
    await agent.handleMessage({ phone, text, buttonId, senderName: "Priya Shah" });
    return sender.outbox.slice(before);
  };
  return { say, platform, salesFlow, sender, session: (phone = PHONE) => store.load(phone) };
};

// ================================================================== 1. the engine per test number
test("engine: old string values still read; test numbers are checked and kept as 91 + 10 digits", () => {
  assert.equal(normalizeTestNumber("98765 43210"), "919876543210");
  assert.equal(normalizeTestNumber("098765 43210"), "919876543210");
  assert.equal(normalizeTestNumber("0091 98765 43210"), "919876543210");
  assert.equal(normalizeTestNumber("+44 7700 900123"), "447700900123");
  assert.equal(normalizeTestNumber("12345"), null);
  assert.equal(normalizeTestNumber("5876543210"), null, "an Indian mobile number starts with 6 to 9");

  const r = validateBotSettings({ engine: { mode: "test_numbers", numbers: ["98765 43210", "+91 98765-43210", "abc"] } });
  assert.deepEqual(r.value.engine, { mode: "test_numbers", numbers: ["919876543210"] }, "one entry per number");
  assert.match(r.errors.join("\n"), /"abc" is not a phone number/);
  assert.match(validateBotSettings({ engine: { mode: "test_numbers", numbers: [] } }).errors.join("\n"), /add at least one test number/);
  assert.deepEqual(validateBotSettings({ engine: "sales_bot" }).value.engine, { mode: "sales_bot", numbers: [] });

  const settings = validateBotSettings({ engine: { mode: "test_numbers", numbers: ["9876543210"] } }).value;
  assert.equal(engineForPhone(PHONE, settings), "bot_control");
  assert.equal(engineForPhone(OTHER, settings), "sales_bot");
  assert.equal(engineForPhone(OTHER, { engine: "sales_bot" }), "sales_bot", "an old stored string");
  assert.equal(engineForPhone(OTHER, DEFAULT_BOT_SETTINGS), "bot_control");
});

test("engine: the server tells the page when the Sales Bot has its own allowlist", () => {
  assert.equal(serverRollout({ WHATSAPP_SALES_FLOW_ALLOWLIST: "919876543210" }).salesAllowlistOn, true);
  assert.equal(serverRollout({}).salesAllowlistOn, false);
});

test("engine 'test numbers only': a test number gets the Bot Control flow, every other number the Sales Bot", async () => {
  const content = { settings: { engine: { mode: "test_numbers", numbers: ["98765 43210"] } } };
  const run = setup({ salesFlow: makeSales(), content });
  let out = await run.say("", "wa_svc:website_uiux");
  assert.match(allText(out), /Describe what you need/);
  assert.equal(run.salesFlow.calls.handle.length, 0);
  out = await run.say("", "wa_svc:website_uiux", OTHER);
  assert.match(allText(out), /\[SALES\]/);
  assert.equal(run.salesFlow.calls.handle.length, 1);
});

test("engine Bot Control: the Sales Bot's own start buttons start this flow's project, never its old greeting", async () => {
  const run = setup({ salesFlow: makeSales({ lead: { stage: "options", brief: { services: ["website"] } } }) });
  let out = await run.say("Website", "ws_svc:website");
  assert.match(allText(out), /Got it: \*Web Development\*\. Describe what you need/);
  assert.equal(run.salesFlow.calls.handle.length, 0);
  out = await run.say("New project", "ws_new");
  assert.ok(rowIds(out[0]).includes("wa_svc:website_uiux"), "the service list of this flow");
  assert.equal(run.salesFlow.calls.handle.length, 0);
});

test("engine Bot Control: a Sales Bot lead that never picked a service gets this flow; a paid lead keeps the Sales Bot", async () => {
  let run = setup({ salesFlow: makeSales({ lead: { stage: "hello", brief: {} } }) });
  let out = await run.say("hi");
  assert.doesNotMatch(allText(out), /\[SALES\]/);
  assert.ok(out.some((entry) => buttonIds(entry).includes("wa_new")));
  run = setup({ salesFlow: makeSales({ lead: { stage: "paid", brief: { services: ["website"] } } }) });
  out = await run.say("hi");
  assert.match(allText(out), /\[SALES\]/, "money and experts stay with the Sales Bot");
});

// ================================================================== 2. the review loop
test("review: yes in English, Hinglish and Hindi, the button texts typed, and 'no changes' however long", () => {
  for (const text of ["yes", "Yes please", "ok", "haan bana do", "theek hai", "proposal banao", "हाँ", "ठीक है", "Prepare my proposal", "prepare it", "nothing to change", "koi change nahi", "कोई बदलाव नहीं है"]) {
    assert.equal(isGoAheadText(text), true, text);
  }
  assert.equal(isGoAheadText("No changes, everything looks good, please go ahead and prepare the proposal for my bakery website in Pune"), true);
  const hi = createTexts({}, "hi");
  assert.equal(isGoAheadText(hi("review.btn_create")), true, "the Hindi button text");
  for (const text of ["no", "no, change the budget", "yes but make the budget 80k", "No changes but make it 3 pages", "haan lekin timeline 2 weeks", "good morning"]) {
    assert.equal(isGoAheadText(text), false, text);
  }
});

// Round 4 (B1): after the questions, the one price with [Accept ₹X] (the old summary's "Prepare my
// proposal" only for work without a price).
const atPrice = (entry) => buttonIds(entry).some((id) => id === "wa_gen" || id.startsWith("wa_accept:"));

/** A client at the summary of a website project (no service questions: description, then timeline). */
const toSummary = async (run) => {
  await run.say("", "wa_svc:website_uiux");
  await run.say("An online store for my bakery with cake ordering and payments");
  return run.say("", "wa_tl:t1");
};

test("review: a change round that changed nothing gets only the price and Accept again (round 4); a long 'no changes' goes ahead", async () => {
  let run = setup();
  let out = await toSummary(run);
  assert.ok(out.some((entry) => atPrice(entry)));
  assert.equal((await run.session()).draft.timeline, "2 weeks");
  out = await run.say("in 2 weeks");
  assert.equal(run.platform.box.created.length, 0, "nothing goes ahead without Accept");
  assert.equal(out.length, 1);
  assert.doesNotMatch(bodyOf(out[0]), /What's included/, "the same summary is not shown again");
  assert.ok(atPrice(out[0]), "the price with [Accept ₹X]");

  run = setup();
  await toSummary(run);
  await run.say("No changes needed, everything is perfect, please go ahead and make the proposal for my bakery");
  assert.equal(run.platform.box.created.length, 1);

  run = setup();
  await toSummary(run);
  out = await run.say("make it 1 month");
  assert.equal(run.platform.box.created.length, 0, "a real change shows the summary again");
  assert.ok(out.some((entry) => atPrice(entry)));
  assert.equal((await run.session()).draft.timeline, "1 month", "the change is saved");
  // round 6 (R5): the price message shows only the chosen price row's time, never a second one.
  assert.doesNotMatch(allText(out), /1 month/);
});

// ================================================================== 3. no dashes, no emojis
test("sender: ranges read 'to', dash separators go, bullets are •, emojis go; links, emails, phones and hyphenated words stay", async () => {
  assert.equal(toClientText("Budget ₹25k – ₹1L"), "Budget ₹25k to ₹1L");
  assert.equal(toClientText("Website – Sweet Crumbs"), "Website: Sweet Crumbs");
  assert.equal(toClientText("(Mon–Sat, 10am–7pm)"), "(Mon to Sat, 10am to 7pm)");
  assert.equal(toClientText("- Home\n- About"), "• Home\n• About");
  assert.equal(toClientText("Rated ★4.8 🎉 done ✅"), "Rated 4.8 done");
  assert.equal(toClientText("2–3 हफ्ते"), "2 से 3 हफ्ते");
  const kept = "An e-commerce store: https://catalance.test/a-b, a-b@x-y.com, +91 98765-43210, *bold* _italic_ • ₹5,000";
  assert.equal(toClientText(kept), kept);

  const sender = createWhatsappSender({ dryRun: true, logger: quiet });
  await sender.send(PHONE, buildButtons({ body: "Pick one – quick 🙂", buttons: [{ id: "a", title: "Yes 👍" }] }));
  await sender.send(PHONE, buildText("Timeline: 2-3 weeks — fixed"));
  assert.equal(sender.outbox[0].message.interactive.body.text, "Pick one: quick");
  assert.equal(sender.outbox[0].message.interactive.action.buttons[0].reply.title, "Yes");
  assert.equal(sender.outbox[1].message.text.body, "Timeline: 2 to 3 weeks, fixed");
  assert.equal(toPlainWords("e-commerce"), "e-commerce");
});

// ================================================================== 4. questions
const GOAL_Q = {
  slug: "goal",
  text: "What is your main goal?",
  type: "single_option",
  options: [
    { label: "Increase Sales", examples: ["more online orders", "sell more"] },
    { label: "Brand awareness" },
  ],
  required: true,
};
const TIMELINE_Q = { slug: "timeline", text: "When do you need it?", type: "single_option", options: ["Immediately", "Within 2 weeks", "Within a month", "Flexible"], required: true };
const BUSINESS_Q = { slug: "business_name", text: "What is your business called?", type: "input", required: true };

test("questions: option examples and timelines fill answers from the client's words (Hinglish too)", () => {
  const [goal, timeline] = normalizeQuestions([GOAL_Q, TIMELINE_Q]);
  assert.deepEqual(goal.options[0].examples, ["more online orders", "sell more"]);
  assert.deepEqual(matchOptionIndexes(goal, "to get more online orders"), [0]);
  assert.equal(answerSaidIn(timeline, "need it in 2 weeks"), "Within 2 weeks");
  assert.equal(findTimeline("do hafte mein chahiye").label, "2 weeks");
  assert.equal(findTimeline("दो हफ्ते में चाहिए").label, "2 weeks");
  assert.equal(findTimeline("koi jaldi nahi").flexible, true);
  assert.equal(findTimeline("in business for 5 years"), null);
  assert.equal(findTimeline("2 din se pareshan hoon"), null);
});

test("questions: what the client said first is never asked again (goal, timeline)", async () => {
  const run = setup({ platform: makePlatform({ flows: { website_uiux: { name: "Web Development", questions: [GOAL_Q, TIMELINE_Q, BUSINESS_Q] } } }) });
  const out = await run.say("I need a website to get more online orders, need it in 2 weeks");
  assert.match(allText(out), /What is your business called\?/);
  assert.doesNotMatch(allText(out), /main goal|When do you need it/);
  const { draft } = await run.session();
  assert.equal(draft.flow.answers.goal.a, "Increase Sales");
  assert.equal(draft.flow.answers.timeline.a, "Within 2 weeks");
});

test("questions: a Hinglish timeline in the description means no timeline buttons", async () => {
  const run = setup();
  await run.say("", "wa_svc:website_uiux");
  const out = await run.say("Bakery ke liye online store chahiye, cake order aur payment ke saath, do hafte mein chahiye");
  assert.ok(out.some((entry) => atPrice(entry)), "straight to the summary");
  assert.ok(!out.some((entry) => buttonIds(entry).some((id) => id.startsWith("wa_tl:"))));
  assert.equal((await run.session()).draft.timeline, "2 weeks");
});

test("questions: at most 4 questions (timeline buttons included); questions that are not required are passed over", async () => {
  const questions = Array.from({ length: 6 }, (_, i) => ({ slug: `q${i + 1}`, text: `Question number ${i + 1}?`, type: "input", required: false }));
  const run = setup({ platform: makePlatform({ flows: { website_uiux: { name: "Web Development", questions } } }) });
  const asked = [];
  let out = await run.say("", "wa_svc:website_uiux");
  for (let turn = 0; turn < 8 && !out.some((entry) => atPrice(entry)); turn += 1) {
    asked.push(bodyOf(out.at(-1)));
    out = await run.say(turn === 3 ? "" : `answer ${turn + 1}`, turn === 3 ? "wa_tl:t2" : null);
  }
  assert.ok(out.some((entry) => atPrice(entry)), "the summary");
  assert.equal(asked.length, 4, asked.join(" | "));
  assert.match(asked[3], /when|timeline/i, "the last place is kept for the timeline");
  assert.ok(!asked.some((text) => /Question number [4-6]/.test(text)));
});

test("questions: a required question is still asked at the limit; 'Timeline needed' off skips the timeline", async () => {
  const questions = [
    ...Array.from({ length: 4 }, (_, i) => ({ slug: `q${i + 1}`, text: `Question number ${i + 1}?`, type: "input", required: false })),
    { slug: "must", text: "The required one?", type: "input", required: true },
  ];
  const content = { settings: { questions: { noTimeline: ["website_uiux"] } } };
  assert.equal(timelineNeeded(validateContent(content).value.settings, "website_uiux"), false);
  const run = setup({ content, platform: makePlatform({ flows: { website_uiux: { name: "Web Development", questions } } }) });
  let out = await run.say("", "wa_svc:website_uiux");
  const asked = [bodyOf(out.at(-1))];
  for (let i = 0; i < 6 && !out.some((entry) => atPrice(entry)); i += 1) {
    out = await run.say(`answer ${i + 1}`);
    if (!out.some((entry) => atPrice(entry))) asked.push(bodyOf(out.at(-1)));
  }
  assert.ok(out.some((entry) => atPrice(entry)));
  assert.equal(asked.length, 5, asked.join(" | "));
  assert.match(asked.at(-1), /The required one\?/);
  assert.ok(!asked.some((text) => /Question number 5|timeline/i.test(text)));
  const items = describeChecklist(normalizeQuestions(questions), { timelineNeeded: false });
  assert.ok(!items.some((item) => /timeline/i.test(item.ask || item.label || "")));
});

test("questions: 'show only when' hides a question until the earlier answer matches", async () => {
  const flow = [
    { slug: "sell_online", text: "Do you sell online?", type: "single_option", options: ["Yes", "No"], required: true },
    { slug: "products", text: "How many products?", type: "input", required: true, logic: [{ type: "show_when", field: "sell_online", condition: "equals", value: "Yes" }] },
    BUSINESS_Q,
  ];
  const questions = normalizeQuestions(flow);
  assert.deepEqual(questions[1].showWhen, { field: "sell_online", condition: "equals", value: "Yes" });
  assert.equal(questions[1].logic.length, 0, "a typed rule is not a branching rule");
  assert.equal(isQuestionShown(questions, questions[1], {}), false, "hidden while unanswered");
  assert.equal(isQuestionShown(questions, questions[1], { sell_online: "Yes" }), true);
  assert.equal(nextOpenIndex(questions, 0, { sell_online: "No" }), 2);
  assert.equal(nextOpenIndex(questions, 0, { sell_online: "Yes" }), 1);

  const run = setup({ platform: makePlatform({ flows: { website_uiux: { name: "Web Development", questions: flow } } }) });
  await run.say("", "wa_svc:website_uiux");
  const out = await run.say("No", "wa_qa:0:1");
  assert.match(allText(out), /What is your business called\?/);
  assert.doesNotMatch(allText(out), /How many products/);
});

test("questions: ad spend is never the project budget", () => {
  assert.equal(isAdSpendQuestion({ slug: "ad_budget", text: "What is your monthly ad spend?" }), true);
  assert.equal(isAdSpendQuestion({ slug: "budget", text: "What is your budget?" }), false);
  const entries = [
    { slug: "ad_budget", question: "What is your monthly ad spend?", answer: "₹50,000" },
    { slug: "budget", question: "What is your budget?", answer: "₹20,000" },
  ];
  assert.equal(findBudgetEntry(entries)?.slug, "budget");
  assert.ok(!findBudgetEntry(entries.slice(0, 1)), "an ad spend answer alone is no budget");
});

// ================================================================== 5 + 6. Bot Control texts, options fitted to the client
test("money rules: the payment, refund and rounds lines come from Bot Control Messages", () => {
  const t = createTexts({ "proposal.plan": "Custom payment line for testing." }, "en");
  const text = moneyRules({ t, rounds: 4, frontendUrl: "https://catalance.test" });
  assert.match(text, /Custom payment line for testing\./);
  assert.match(text, /https:\/\/catalance\.test\/refund-policy/);
  assert.doesNotMatch(text, /[–—]/);
});

// round 6 (R5): what's included is the price row's own list plus what the client named; no model call rewrites it
// (the senior found it added an enquiry form and location maps nobody asked for).
test("options: what's included is never rewritten by a model call; the client's words are in it; the prices stay the table's", async () => {
  const calls = [];
  const llm = {
    complete: async (args) => {
      const prompt = args.messages?.[0]?.content || "";
      calls.push(prompt);
      return { content: /Write the two short/.test(prompt) ? "not json" : "{}" };
    },
  };
  const run = setup({ llm });
  const out = await toSummary(run);
  const tailor = calls.filter((prompt) => /Write the two short/.test(prompt));
  assert.equal(tailor.length, 0, "no model call for the list of what's included");
  const card = allText(out);
  assert.match(card, /cake ordering/i, "what the client asked for");
  assert.match(card, /₹[\d,]+/, "the table's prices");
  assert.doesNotMatch(card, /[–—]|\p{Extended_Pictographic}/u);
});
