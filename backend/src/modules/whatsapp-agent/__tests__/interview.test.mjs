// AI-led project questions (Admin → WhatsApp Bot Control → Questions → AI conversation): the
// checklist, the model's answers, the agent flow, hand-over to the fixed questions, the admin's
// question training and its API. Fakes only: no database, network or .env.
// Run from backend/: node --test src/modules/whatsapp-agent/__tests__/interview.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import {
  BUDGET_ID,
  DETAILS_ID,
  EXTRA_ID,
  TIMELINE_ID,
  buildChecklist,
  buildInterviewMessages,
  describeChecklist,
  missingItems,
  questionsOnPath,
  readDecision,
} from "../interview.js";
import { normalizeQuestions } from "../question-flow.js";
import { DEFAULT_BOT_SETTINGS, validateBotSettings } from "../brain/settings.js";
import { applyTeachOperations, isEmptyContent, validateContent } from "../brain/content.js";
import { teachBrain } from "../brain/teach.js";
import { runPreviewTurn } from "../brain/preview.js";
import { createBrainAdminRouter } from "../brain/admin-router.js";
import { createAgent } from "../agent.js";
import { createSessionStore } from "../session-store.js";
import { createWhatsappSender } from "../whatsapp-sender.js";

const quiet = { info() {}, warn() {}, error() {} };
const PHONE = "919876543210";

const bodyOf = (entry) => entry.message.interactive?.body?.text ?? entry.message.text?.body ?? "";
const buttonIds = (entry) => (entry.message.interactive?.action?.buttons || []).map((b) => b.reply.id);
const buttonTitles = (entry) => (entry.message.interactive?.action?.buttons || []).map((b) => b.reply.title);
const allText = (out) => out.map(bodyOf).join("\n---\n");

const SERVICES = [
  { id: "website_uiux", name: "Web Development" },
  { id: "seo", name: "SEO" },
  { id: "branding", name: "Branding" },
];

const SEO_FLOW = {
  name: "SEO",
  questions: [
    { slug: "business", text: "What does your business do?", type: "input", required: true },
    { slug: "goal", text: "What is your main goal?", type: "single_option", options: ["More calls", "More sales", "Brand awareness"], required: true },
    { slug: "website_url", text: "Your website link", type: "input", required: false },
  ],
};

const CLIENT = { id: "c1", fullName: "Priya Shah", role: "CLIENT", roles: ["CLIENT"], phone: PHONE };

const makePlatform = ({ flows = { seo: SEO_FLOW } } = {}) => {
  const box = { user: { ...CLIENT }, projects: new Map() };
  return {
    box,
    listServices: async () => SERVICES.map((service) => ({ ...service })),
    getServiceFlow: async (key) => flows[key] || null,
    findUserByPhone: async () => box.user,
    getUser: async () => box.user,
    hasRecentAdminReply: async () => false,
    notifyAdminsOfHandoff: async () => 1,
    getProject: async (id) => box.projects.get(id) || null,
    generateProposalMarkdown: async ({ draft }) => ({ markdown: `# ${draft.title}\n\n${draft.description}` }),
    createProjectFromDraft: async ({ user: owner, draft }) => {
      const project = { id: `proj_${box.projects.size + 1}`, ownerId: owner.id, title: draft.title, budget: draft.budget, timeline: draft.timeline, description: draft.description, status: "OPEN" };
      box.projects.set(project.id, project);
      return project;
    },
  };
};

/** A model that answers each call with the next scripted step (an object → JSON, an Error → throws). */
// Round 4: the first message is also read by the prefill call (Settings → Fill answers from the first
// message, now in the AI conversation too). It is answered here (nothing found) and kept apart, so the
// script and the call counts stay the interview's own.
const isPrefillCall = (args) => /fill in a questionnaire/.test(args?.messages?.[0]?.content || "");
const scriptedLlm = (steps) => {
  const calls = [];
  const prefillCalls = [];
  return {
    calls,
    prefillCalls,
    complete: async (args) => {
      if (isPrefillCall(args)) {
        prefillCalls.push(args);
        return { content: JSON.stringify({ answers: {} }) };
      }
      // Round 4 (B1): the one price fits its "what's included" list with one call (sales/options-api.js);
      // not an interview turn, so it takes no scripted answer (the table's lists are used).
      if (/Write the two short/.test(args.messages?.[0]?.content || "")) return { content: "{}" };
      calls.push(args);
      const step = typeof steps === "function" ? steps(args, calls.length) : steps[calls.length - 1];
      if (step instanceof Error) throw step;
      if (step === undefined) throw new Error(`No scripted answer for call ${calls.length}`);
      return { content: typeof step === "string" ? step : JSON.stringify(step) };
    },
  };
};

const AI_CONTENT = {
  instructions: "- Be warm and use simple words.",
  settings: { questions: { mode: "ai" } },
  interview: { guide: "- Always ask what the business does first.\n- Ask budget only near the end.", services: { seo: "- Ask which city they want customers from." } },
};

const setup = ({ content = AI_CONTENT, platform = makePlatform(), llm = null } = {}) => {
  const store = createSessionStore({ forceMemory: true, logger: quiet });
  const sender = createWhatsappSender({ dryRun: true, logger: quiet });
  const live = content ? validateContent(content).value : null;
  const agent = createAgent({ platform, store, sender, llm, frontendUrl: "https://catalance.test", jwtSecret: "s".repeat(40), logger: quiet, brain: { getLive: async () => live } });
  const say = async (text, buttonId = null) => {
    const before = sender.outbox.length;
    await agent.handleMessage({ phone: PHONE, text, buttonId, senderName: "Priya" });
    return sender.outbox.slice(before);
  };
  const session = () => store.load(PHONE);
  return { say, store, sender, platform, session };
};

const systemOf = (call) => call.messages[0].content;
const lastUserOf = (call) => [...call.messages].reverse().find((m) => m.role === "user")?.content;

// ------------------------------------------------------------------ settings and content
test("settings: question mode, question limit and tap options are validated; the default stays fixed", () => {
  assert.equal(DEFAULT_BOT_SETTINGS.questions.mode, "fixed");
  let r = validateBotSettings({ questions: { mode: "ai", maxQuestions: 6, quickReplies: false } });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.stored.questions, { ...DEFAULT_BOT_SETTINGS.questions, mode: "ai", maxQuestions: 6, quickReplies: false });
  r = validateBotSettings({ questions: { mode: "chat", maxQuestions: 50 } });
  assert.equal(r.errors.length, 2);
  assert.equal(r.value.questions.mode, "fixed");
  assert.equal(r.value.questions.maxQuestions, 4, "the default limit is 4 questions");
});

test("content: the question training is validated, kept with the rest and counted as content", () => {
  const r = validateContent({ interview: { guide: "  - Ask about the business first.  ", services: { seo: "Ask the city.", "bad id!": "x", branding: "   " } } });
  assert.deepEqual(r.value.interview, { guide: "- Ask about the business first.", services: { seo: "Ask the city." } });
  assert.ok(r.errors.some((e) => /not a service id/.test(e)));
  assert.equal(isEmptyContent(r.value), false);
  assert.deepEqual(validateContent({}).value.interview, { guide: "", services: {} });
  assert.ok(validateContent({ interview: { guide: "x".repeat(6001) } }).errors.some((e) => /6000/.test(e)));
});

test("AI helper operations: the guide is replaced whole (never wiped), service notes are added, changed and removed", () => {
  const start = validateContent({ interview: { guide: "- Old rule", services: { seo: "Old notes" } } }).value;
  let r = applyTeachOperations(start, { interview_guide: "- Old rule\n- New rule", interview_services: { branding: "Ask for their colours.", seo: "" } });
  assert.equal(r.content.interview.guide, "- Old rule\n- New rule");
  assert.deepEqual(r.content.interview.services, { branding: "Ask for their colours." });
  assert.deepEqual(r.changes, ["Updated how the AI asks the project questions", "Added question notes for branding", "Removed question notes for seo"]);
  r = applyTeachOperations(start, { interview_guide: "   " });
  assert.equal(r.content.interview.guide, "- Old rule");
  assert.deepEqual(r.changes, []);
});

// ------------------------------------------------------------------ checklist and decisions
test("checklist: the service questions plus the bot's budget (never required, never asked) and timeline; a budget question replaces the bot's own", () => {
  const questions = normalizeQuestions(SEO_FLOW.questions);
  let items = buildChecklist({ questions, answers: {}, draft: {}, timelineOptions: ["1 month"] });
  assert.deepEqual(items.map((i) => i.id), ["business", "goal", "website_url", BUDGET_ID, TIMELINE_ID, EXTRA_ID]);
  assert.equal(items.find((i) => i.id === EXTRA_ID).required, false); // never blocks the summary
  // The budget is noted only when the client names one: no budget buttons, never required.
  const budget = items.find((i) => i.id === BUDGET_ID);
  assert.equal(budget.required, false);
  assert.equal(budget.suggestions, undefined);
  assert.equal(budget.options, undefined);
  assert.match(budget.ask, /Never ask for it/);
  assert.deepEqual(items.find((i) => i.id === "goal").options, ["More calls", "More sales", "Brand awareness"]);
  assert.deepEqual(missingItems(items).map((i) => i.id), ["business", "goal", TIMELINE_ID]);

  items = buildChecklist({ questions, answers: { business: { q: "x", a: "Bakery" }, website_url: { q: "x", a: null } }, draft: { budget: 40000, timeline: "1 month" } });
  assert.equal(items.find((i) => i.id === "business").status, "answered");
  assert.equal(items.find((i) => i.id === "website_url").status, "skipped");
  assert.equal(items.find((i) => i.id === BUDGET_ID).answer, "₹40,000");
  assert.deepEqual(missingItems(items).map((i) => i.id), ["goal"]);
  // A recommended budget is not the client's answer.
  items = buildChecklist({ questions, answers: {}, draft: { budget: 23000, budgetRecommended: true } });
  assert.equal(items.find((i) => i.id === BUDGET_ID).status, "open");

  // A team's budget question replaces the bot's own and is never required either.
  const withBudget = normalizeQuestions([...SEO_FLOW.questions, { slug: "project_budget", text: "What is your budget?", type: "input", required: true }]);
  const withBudgetItems = buildChecklist({ questions: withBudget });
  assert.ok(!withBudgetItems.some((i) => i.id === BUDGET_ID));
  assert.equal(withBudgetItems.find((i) => i.id === "project_budget").required, false);
  // No service questions: the AI asks what they need.
  assert.deepEqual(buildChecklist({ questions: [] }).map((i) => i.id), [DETAILS_ID, BUDGET_ID, TIMELINE_ID, EXTRA_ID]);
});

test("checklist: branching decides which questions apply; later ones wait for the earlier answer", () => {
  const questions = normalizeQuestions([
    { slug: "platform", text: "Which platform?", type: "single_option", options: ["Shopify", "Custom"], logic: [{ condition: "equals", value: "Shopify", nextQuestionSlug: "theme" }] },
    { slug: "stack", text: "Which tech stack?", type: "input", nextQuestionSlug: "pages" },
    { slug: "theme", text: "Which Shopify theme?", type: "input" },
    { slug: "pages", text: "How many pages?", type: "input" },
  ]);
  let path = questionsOnPath(questions, {});
  assert.deepEqual(path.map((p) => [p.question.slug, p.later]), [["platform", false], ["stack", true], ["pages", true]]);
  path = questionsOnPath(questions, { platform: "Shopify" });
  assert.deepEqual(path.map((p) => p.question.slug), ["platform", "theme", "pages"]);
  const items = buildChecklist({ questions, answers: {} });
  assert.equal(items.find((i) => i.id === "stack").after_earlier_answers, true);
});

test("the model's answer: only checklist ids, options matched, short tap options, optional skips only", () => {
  const questions = normalizeQuestions(SEO_FLOW.questions);
  const items = buildChecklist({ questions });
  const d = readDecision(
    {
      answers: { business: "A bakery in Pune", goal: "more sales please", hacked: "x", website_url: "unknown", [BUDGET_ID]: "around 40k" },
      skipped: ["website_url", "business", EXTRA_ID],
      reply: "**Great!** What's your timeline?",
      options: ["2 weeks", "1 month", "This option text is far too long", "1 month"],
      done: false,
    },
    { items, questions, quickReplies: true }
  );
  assert.deepEqual(d.answers, [
    { id: "business", value: "A bakery in Pune" },
    { id: "goal", value: "More sales" },
    { id: BUDGET_ID, value: "around 40k" },
  ]);
  assert.deepEqual(d.skipped, ["website_url"]);
  assert.equal(d.reply, "*Great!* What's your timeline?");
  assert.deepEqual(d.options, ["2 weeks", "1 month"]);
  assert.deepEqual(readDecision({ reply: "Hi", options: ["A"] }, { items, questions, quickReplies: false }).options, []);
  assert.equal(readDecision(null, { items }), null);
  assert.equal(readDecision([1], { items }), null);
});

test("the prompt carries the team's guide, the service notes, the training and the checklist", () => {
  const messages = buildInterviewMessages({
    serviceName: "SEO",
    clientName: "Priya Shah",
    items: buildChecklist({ questions: normalizeQuestions(SEO_FLOW.questions) }),
    transcript: [],
    guide: "- Ask about the business first.",
    serviceGuide: "- Ask the city.",
    training: "Instructions from the Catalance team.\n- Be warm.",
    asked: 8,
    maxQuestions: 8,
  });
  const system = messages[0].content;
  assert.match(system, /Ask about the business first/);
  assert.match(system, /notes for SEO projects\. When they ask you to find something out that is not on the checklist[^\n]*__extra:\n- Ask the city/);
  assert.match(system, /- Be warm/);
  assert.match(system, /"id":"goal"/);
  assert.match(system, /limit is 8\. If no required item is open, finish now/);
  assert.match(system, /record only what the client actually said/);
  assert.equal(messages.at(-1).role, "user"); // a first turn with no message still ends with the client's side
  assert.match(messages.at(-1).content, /picked SEO/);
});

test("admin page checklist: built-in items are marked, branch targets are conditional", () => {
  const items = describeChecklist(
    normalizeQuestions([
      { slug: "platform", text: "Which platform?", type: "single_option", options: ["Shopify", "Custom"], logic: [{ condition: "equals", value: "Shopify", nextQuestionSlug: "theme" }] },
      { slug: "theme", text: "Which Shopify theme?", type: "input", required: false },
    ]),
    { timelineOptions: ["1 month"] }
  );
  assert.deepEqual(items.map((i) => [i.id, Boolean(i.conditional), Boolean(i.builtIn)]), [["platform", false, false], ["theme", true, false], [BUDGET_ID, false, true], [TIMELINE_ID, false, true], [EXTRA_ID, false, true]]);
  assert.equal(items.find((i) => i.id === "theme").required, false);
  // The editor marks what the AI only notes (never asks): the budget and the other details.
  assert.deepEqual(items.filter((i) => i.notedOnly).map((i) => i.id), [BUDGET_ID, EXTRA_ID]);
});

// ------------------------------------------------------------------ the agent
const FULL_SCRIPT = [
  // 1: the first message already says the business; the AI asks the goal with tap options.
  { answers: { business: "Bakery in Pune" }, reply: "Nice! What's your main goal with SEO?", options: ["More calls", "More sales"], done: false },
  // 2: tapped "More sales"; the website link is optional and skipped. The budget is never asked.
  { answers: { goal: "More sales", [EXTRA_ID]: "Customers are mostly in Pune." }, skipped: ["website_url"], reply: "Got it. Do you want customers from all of Pune or a few areas?", options: ["All of Pune", "A few areas"], done: false },
  // 3: the client names a budget themselves: it is recorded.
  { answers: { [BUDGET_ID]: "around 40k" }, reply: "And when do you need it?", options: [], done: false },
  // 4: timeline; everything required is known.
  { answers: { [TIMELINE_ID]: "1 month" }, reply: "Thanks! Here's your summary.", done: true },
];

test("AI questions: the AI asks in its own words and order, trained by the team; answers become the summary and the project", async () => {
  const llm = scriptedLlm(FULL_SCRIPT);
  const { say, session, platform } = setup({ llm });

  let out = await say("I need SEO for my bakery in Pune");
  assert.equal(llm.calls.length, 1);
  const system = systemOf(llm.calls[0]);
  assert.match(system, /Always ask what the business does first/);
  assert.match(system, /Ask which city they want customers from/);
  assert.match(system, /- Be warm and use simple words/);
  assert.equal(lastUserOf(llm.calls[0]), "I need SEO for my bakery in Pune");
  assert.deepEqual(llm.calls[0].responseFormat, { type: "json_object" });
  assert.equal(out.length, 1);
  // Round 4 (1.4): the price range on top of the first question, in the same message.
  assert.match(bodyOf(out[0]), /^Most \*[^*]+\* projects cost ₹[\s\S]*\n\nNice! What's your main goal with SEO\?$/);
  assert.deepEqual(buttonIds(out[0]), ["wa_qai:0", "wa_qai:1"]);
  assert.equal((await session()).step, "q_ai");

  out = await say("More sales", "wa_qai:1");
  assert.equal(lastUserOf(llm.calls[1]), "More sales");
  assert.match(systemOf(llm.calls[1]), /"id":"business".*"status":"answered"/);
  assert.deepEqual(buttonTitles(out[0]), ["All of Pune", "A few areas"]);

  out = await say("All of Pune, my budget is around 40k");
  assert.equal((await session()).draft.budget, 40000);
  assert.equal(out[0].message.type, "text");

  out = await say("in 1 month");
  const text = allText(out);
  // Round 4 (B1): the model's closing line is not sent; one message: the short summary, the one price, Accept.
  assert.equal(out.length, 1);
  assert.doesNotMatch(text, /Here's your summary/);
  assert.match(text, /₹40,000/);
  // round 6 (R5): the chosen price row's time only (the client's "1 month" is kept on the draft).
  assert.match(text, /Timeline: results in 2 to 3 months/);
  assert.equal((await session()).draft.timeline, "1 month");
  assert.match(text, /Your price: \*₹[\d,]+ a month\* \+ 18% GST/);
  assert.doesNotMatch(text, /Your website link|_Skipped_/);
  assert.ok(out.some((entry) => buttonIds(entry).some((id) => id.startsWith("wa_accept:"))));
  const s = await session();
  assert.equal(s.step, "draft_review");
  assert.equal(s.draft.flow.done, true);
  assert.equal(s.draft.flow.transcript, undefined); // the conversation is not kept after the summary

  await say("Create", "wa_gen");
  const project = [...platform.box.projects.values()][0];
  assert.equal(project.budget, (await session()).draft.quote.amount, "the accepted one price (within the client's ₹40,000)");
  assert.equal(project.timeline, "1 month");
  assert.match(project.description, /What does your business do\?: Bakery in Pune/);
  assert.match(project.description, /Other details: Customers are mostly in Pune\./);
});

test("AI questions: 'done' with a required answer missing → asked again once, then the fixed questions take over", async () => {
  const llm = scriptedLlm([
    { answers: {}, reply: "All set!", done: true },
    { answers: {}, reply: "All set!", done: true },
  ]);
  const { say, session } = setup({ llm });
  const out = await say("I need SEO for my bakery in Pune");
  assert.equal(llm.calls.length, 2);
  assert.match(systemOf(llm.calls[1]), /Not finished: these required items are still open: business, goal, __timeline\./, "the budget is never a required item");
  assert.match(bodyOf(out.at(-1)), /What does your business do\?/);
  const s = await session();
  assert.equal(s.step, "q_flow");
  assert.equal(s.draft.flow.mode, "fixed");
});

test("AI questions: a model error or unreadable answer never breaks the chat (fixed questions)", async () => {
  for (const step of [new Error("timeout"), "not json at all"]) {
    const llm = scriptedLlm([step]);
    const { say, session } = setup({ llm });
    const out = await say("I need SEO for my bakery in Pune");
    assert.match(bodyOf(out.at(-1)), /What does your business do\?/);
    assert.equal((await session()).step, "q_flow");
  }
});

test("AI questions: the question limit is a hard one: at it the fixed questions ask only what is required", async () => {
  // A new question each time (the same question twice is refused, see the round 4 tests).
  const QUESTIONS = ["What does your shop sell?", "Who are your usual customers?", "Which areas do you deliver to?", "How do people find you today?"];
  const llm = scriptedLlm((args, n) => ({ answers: {}, reply: QUESTIONS[(n - 1) % QUESTIONS.length], done: false }));
  const { say, session } = setup({ llm, content: { ...AI_CONTENT, settings: { questions: { mode: "ai", maxQuestions: 3 } } } });
  await say("I need SEO for my bakery in Pune"); // question 1
  for (let i = 0; i < 2; i += 1) await say(`answer ${i}`); // questions 2 and 3
  assert.equal((await session()).step, "q_ai");
  let out = await say("answer 2");
  assert.equal(llm.calls.length, 4, "never another round of the AI's questions");
  assert.match(bodyOf(out.at(-1)), /What does your business do\?/);
  assert.equal((await session()).step, "q_flow");
  out = await say("Bakery");
  assert.match(bodyOf(out.at(-1)), /What is your main goal\?/);
  out = await say("More calls");
  assert.doesNotMatch(bodyOf(out.at(-1)), /website link/i, "a question that is not required is passed over at the limit");
  assert.equal(llm.calls.length, 4);
});

test("AI questions: at the limit with everything required known, the summary comes instead of more questions", async () => {
  const llm = scriptedLlm([
    { answers: { business: "Bakery", goal: "More calls", [BUDGET_ID]: "50k", [TIMELINE_ID]: "2 weeks" }, reply: "Do you have a website?", done: false },
    // (Not "Anything else?": a "no" to that ends the questions at once, see doc-fixes-agent.test.mjs.)
    { answers: {}, reply: "Is there a competitor you like?", done: false },
    { answers: {}, reply: "One more thing?", done: false },
    { answers: {}, reply: "Last one?", done: false },
  ]);
  const { say, session } = setup({ llm, content: { ...AI_CONTENT, settings: { questions: { mode: "ai", maxQuestions: 3 } } } });
  await say("I need SEO for my bakery in Pune");
  await say("no");
  await say("no");
  const out = await say("no");
  assert.equal(llm.calls.length, 4);
  assert.equal((await session()).step, "draft_review");
  assert.match(allText(out), /₹50,000/);
});

test("AI questions: change an answer after the summary in your own words", async () => {
  const llm = scriptedLlm([
    ...FULL_SCRIPT,
    { answers: { [BUDGET_ID]: "60k" }, reply: "Updated!", done: true },
    { answers: { [TIMELINE_ID]: "2 months" }, reply: "Done.", done: true },
  ]);
  const { say, session } = setup({ llm });
  await say("I need SEO for my bakery in Pune");
  await say("More sales", "wa_qai:1");
  await say("around 40k");
  await say("in 1 month");

  let out = await say("Change an answer", "wa_qedit");
  assert.equal(bodyOf(out[0]), "Sure. What would you like to change? Just tell me in your own words.");
  out = await say("make the budget 60k");
  assert.match(systemOf(llm.calls[4]), /wants to change something/);
  assert.match(allText(out), /₹60,000/);
  assert.equal((await session()).step, "draft_review");

  // Typed straight at the summary.
  out = await say("actually we need it in 2 months");
  assert.match((await session()).draft.timeline, /2 months/, "the change is saved");
  // round 6 (R5): the price message shows only the chosen price row's time.
  assert.doesNotMatch(allText(out), /Timeline: (?:in )?2 months/);
});

test("AI questions: 'hi' or a voice note mid-way repeats the last question without calling the model", async () => {
  const llm = scriptedLlm(FULL_SCRIPT);
  const { say } = setup({ llm });
  await say("I need SEO for my bakery in Pune");
  let out = await say("hi");
  assert.equal(llm.calls.length, 1);
  assert.match(bodyOf(out[0]), /^Welcome back! Let's continue your \*SEO\* project\./);
  assert.match(bodyOf(out[0]), /What's your main goal with SEO\?$/);
  assert.deepEqual(buttonIds(out[0]), ["wa_qai:0", "wa_qai:1"]);
  out = await say("[AUDIO message]");
  assert.equal(llm.calls.length, 1);
  assert.match(bodyOf(out[0]), /What's your main goal with SEO\?$/);
});

test("AI questions: a service without questions — the AI asks what they need; it shows in the summary", async () => {
  const llm = scriptedLlm([
    { answers: {}, reply: "What would you like your brand to feel like?", done: false },
    { answers: { [DETAILS_ID]: "A playful logo and colours for my cafe", [BUDGET_ID]: "30k", [TIMELINE_ID]: "2 weeks" }, reply: "Lovely, thanks!", done: true },
  ]);
  const { say } = setup({ llm });
  await say("Branding", "wa_svc:branding");
  const out = await say("A playful logo and colours for my cafe, 30k, 2 weeks");
  const text = allText(out);
  assert.match(text, /playful logo/);
  assert.match(text, /₹30,000/);
});

test("AI questions: fixed mode, or no model, keeps the fixed questions", async () => {
  let r = setup({ llm: scriptedLlm([]), content: { ...AI_CONTENT, settings: {} } });
  let out = await r.say("I need SEO for my bakery in Pune");
  assert.match(allText(out), /What does your business do\?/);
  r = setup({ llm: null });
  out = await r.say("I need SEO for my bakery in Pune");
  assert.match(allText(out), /What does your business do\?/);
});

test("AI questions in the admin preview: the real flow with the editor's training, nothing real touched", async () => {
  const readOnlyBase = new Proxy(
    { listServices: async () => SERVICES, getServiceFlow: async (key) => (key === "seo" ? SEO_FLOW : null), parseBudget: async () => null },
    {
      get(target, key) {
        if (key in target || typeof key === "symbol" || key === "then") return target[key];
        throw new Error(`The preview tried to use the real platform: ${String(key)}`);
      },
    }
  );
  const llm = scriptedLlm([{ answers: { business: "Bakery" }, reply: "What's your main goal?", options: ["More calls"], done: false }]);
  const content = validateContent(AI_CONTENT).value;
  let r = await runPreviewTurn({ basePlatform: readOnlyBase, llm, content, persona: "client", state: null, text: "hi" });
  r = await runPreviewTurn({ basePlatform: readOnlyBase, llm, content, persona: "client", state: r.state, text: "I need SEO for my bakery in Pune" });
  // The price range on top of the first question (round 4), then the AI's question.
  assert.match(bodyOf(r.messages[0]), /^Most \*[^*]+\* projects cost [\s\S]*\n\nWhat's your main goal\?$/);
  assert.equal(r.session.step, "q_ai");
  assert.match(systemOf(llm.calls[0]), /Ask which city they want customers from/);
});

// ------------------------------------------------------------------ AI helper and admin API
test("AI helper: 'ask about budget last' becomes the question guide; service notes named; unknown services dropped", async () => {
  const llm = scriptedLlm([
    { summary: "Done.", interview_guide: "- Ask about budget last.", interview_services: { seo: "- Ask the city.", ghost: "x" }, settings: { questions: { mode: "ai" } } },
  ]);
  const result = await teachBrain({ llm, content: {}, request: "Ask budget last, and ask SEO clients their city. Use the AI conversation.", services: SERVICES });
  assert.equal(result.content.interview.guide, "- Ask about budget last.");
  assert.deepEqual(result.content.interview.services, { seo: "- Ask the city." });
  assert.equal(result.content.settings.questions.mode, "ai");
  assert.ok(result.changes.includes("Added question notes for SEO"));
  const payload = JSON.parse(llm.calls[0].messages[1].content);
  assert.deepEqual(payload.current_training.services.map((s) => s.id), ["website_uiux", "seo", "branding"]);
  assert.equal(payload.current_training.interview_guide, "");
  assert.match(llm.calls[0].messages[0].content, /interview_guide/);
});

test("admin API: a service's checklist, with the editor's timeline buttons and no budget buttons", async () => {
  const app = express();
  const platform = { listServices: async () => SERVICES, getServiceFlow: async (key) => (key === "seo" ? SEO_FLOW : null) };
  const store = { getState: async () => ({ draft: null, live: null, versions: [] }), getLive: async () => null };
  app.use(
    "/brain",
    createBrainAdminRouter({ getStore: async () => store, getLlm: async () => null, getPlatform: async () => platform, auth: [(req, _res, next) => ((req.user = { id: "a" }), next())] })
  );
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/brain`;
  try {
    const settings = encodeURIComponent(JSON.stringify({ budgetOptions: [{ label: "Under ₹50k", amount: 50000 }], timelineOptions: ["ASAP"] }));
    let res = await fetch(`${base}/checklist/seo?settings=${settings}`);
    let json = await res.json();
    assert.equal(res.status, 200);
    assert.equal(json.data.service.name, "SEO");
    assert.deepEqual(json.data.items.map((i) => i.id), ["business", "goal", "website_url", BUDGET_ID, TIMELINE_ID, EXTRA_ID]);
    const budget = json.data.items.find((i) => i.id === BUDGET_ID);
    assert.deepEqual(budget.options, [], "the budget is never asked, so no buttons");
    assert.equal(budget.required, false);
    assert.equal(budget.notedOnly, true);
    assert.deepEqual(json.data.items.find((i) => i.id === TIMELINE_ID).options, ["ASAP"]);
    res = await fetch(`${base}/checklist/branding`);
    json = await res.json();
    assert.deepEqual(json.data.items.map((i) => i.id), [DETAILS_ID, BUDGET_ID, TIMELINE_ID, EXTRA_ID]);
    res = await fetch(`${base}/checklist/nope`);
    assert.equal(res.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
