// Fixes from the senior's review of the WhatsApp bot (agent side): the proposal always comes after
// the AI questions, new numbers see the Catalance welcome, a typed new request restarts the sales
// plan, the ad referral is kept, errors offer Retry, "Talk to a human", no skipped answers in the
// summary, STOP / START, and the guard against another business's auto-reply bot.
// Fakes only: no database, network or real model.
// Run from backend/: node --test src/modules/whatsapp-agent/__tests__/doc-fixes-agent.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { createAgent, looksAutomated, requestedNewService } from "../agent.js";
import { isClosingReply, isNothingMoreReply, readDecision } from "../interview.js";
import { createSessionStore } from "../session-store.js";
import { createWhatsappSender } from "../whatsapp-sender.js";
import { buildText } from "../whatsapp-payloads.js";
import { validateContent } from "../brain/content.js";
import { messageCatalog } from "../brain/messages.js";
import { TRANSLATIONS } from "../brain/messages-i18n.js";

const quiet = { info() {}, warn() {}, error() {}, log() {} };
const PHONE = "919876543210";
const bodyOf = (entry) => entry.message.interactive?.body?.text ?? entry.message.text?.body ?? "";
const buttonIds = (entry) => (entry.message.interactive?.action?.buttons || []).map((b) => b.reply.id);
const buttonTitles = (entry) => (entry.message.interactive?.action?.buttons || []).map((b) => b.reply.title);
const allText = (out) => out.map(bodyOf).join("\n---\n");
const MIN = 60 * 1000;
const T0 = Date.UTC(2026, 11, 28, 6, 0);

const SERVICES = [
  { id: "website_uiux", name: "Web Development" },
  { id: "seo", name: "SEO" },
  { id: "branding", name: "Branding" },
  { id: "social_media_marketing_organic", name: "Social Media Marketing" },
];
const CLIENT = { id: "c1", fullName: "Priya Shah", role: "CLIENT", roles: ["CLIENT"], phone: PHONE };

const makePlatform = ({ user = CLIENT, flows = {}, ...overrides } = {}) => {
  const box = { user: user ? { ...user } : null, projects: new Map(), created: [], handoffs: 0 };
  return {
    box,
    listServices: async () => SERVICES.map((service) => ({ ...service })),
    getServiceFlow: async (key) => flows[key] || null,
    findUserByPhone: async () => box.user,
    getUser: async () => box.user,
    createWhatsappUser: async ({ phone, fullName, role }) => {
      box.created.push(role);
      box.user = { id: "u_new", fullName, role, roles: [role], phone };
      return { user: box.user, usedEmail: null };
    },
    hasRecentAdminReply: async () => false,
    notifyAdminsOfHandoff: async () => {
      box.handoffs += 1;
      return 1;
    },
    listClientProjects: async () => [],
    getProject: async (id) => box.projects.get(id) || null,
    generateProposalMarkdown: async ({ draft }) => ({ markdown: `# ${draft.title}\n\n${draft.description}` }),
    createProjectFromDraft: async ({ user: owner, draft }) => {
      const project = { id: `proj_${box.projects.size + 1}`, ownerId: owner.id, title: draft.title, status: "OPEN" };
      box.projects.set(project.id, project);
      return project;
    },
    ...overrides,
  };
};

/** A sales flow that records what it is asked and answers "[SALES]". */
const makeSales = ({ lead = null, hooks = true } = {}) => {
  const calls = [];
  const hookCalls = [];
  const box = { lead };
  const flow = {
    calls,
    hookCalls,
    box,
    handle: async (turn, options = {}) => {
      calls.push({ text: turn.text, buttonId: turn.buttonId, start: Boolean(options.start), referral: options.referral || null });
      await turn.reply(buildText("[SALES]"));
      return true;
    },
    getLead: async () => box.lead,
    noteInbound: async () => {},
  };
  if (hooks) {
    flow.setOptOut = async (phone, on) => hookCalls.push(["setOptOut", phone, on]);
    flow.markBot = async (phone) => hookCalls.push(["markBot", phone]);
  }
  return flow;
};

/** A model that answers each call with the next scripted step. */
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
      calls.push(args);
      const step = typeof steps === "function" ? steps(args, calls.length) : steps[calls.length - 1];
      if (step === undefined) throw new Error(`No scripted answer for call ${calls.length}`);
      return { content: JSON.stringify(step) };
    },
  };
};

/** Starts the chat in a language (detection itself is sales/language.js's, tested there). */
const inLanguage = async (store, lang) => {
  const session = await store.load(PHONE);
  session.state = { ...(session.state || {}), lang };
  await store.save(session);
};

const setup = ({ platform = makePlatform(), llm = null, content = null, salesFlow = null, logger = quiet } = {}) => {
  const clock = { now: T0 };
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
    logger,
    now: () => clock.now,
    brain: { getLive: async () => live },
    // These tests are about the Sales Bot engine ("Start a project runs on: Sales Bot"); the Bot
    // Control engine with the sales flow is tested in live-engine.test.mjs.
    ...(salesFlow ? { salesFlow, isSalesFlowEnabled: () => true, engine: "sales_bot" } : {}),
  });
  const say = async (text, buttonId = null, { referral = null, senderName = "Priya" } = {}) => {
    const before = sender.outbox.length;
    const result = await agent.handleMessage({ phone: PHONE, text, buttonId, senderName, referral });
    return Object.assign(sender.outbox.slice(before), { result });
  };
  const session = () => store.load(PHONE);
  return { say, store, sender, platform, session, clock };
};

// ================================================================== A1: the proposal always comes
const AI = (guide = "- Ask short questions. At the end ask: Anything else? If not, reply No and I'll prepare your proposal.") => ({
  settings: { questions: { mode: "ai", maxQuestions: 8 } },
  interview: { guide },
});
const BAKERY_FLOW = {
  name: "Web Development",
  questions: [
    { slug: "business_name", text: "What is your bakery called?", type: "input", required: true },
    { slug: "pages", text: "Which pages do you need?", type: "input", required: true },
    { slug: "launch_timeline", text: "When do you need it delivered?", type: "input", required: true },
  ],
};
// No timeline question of its own: the bot adds the required (hidden) timeline item.
const NO_TIMELINE_FLOW = {
  name: "Web Development",
  questions: [
    { slug: "business_name", text: "What is your business called?", type: "input", required: true },
    { slug: "website_type", text: "What kind of website do you need?", type: "single_option", options: ["Business site", "Online store"], required: true },
    { slug: "pages", text: "Which pages do you need?", type: "input", required: true },
  ],
};
const CLOSING = "Anything else? If not, reply No and I'll prepare your proposal.";
// The interview's own model calls (not the plan writer's "what you get" lists).
const interviewCalls = (llm) => llm.calls.filter((args) => args.messages?.[0]?.role === "system" && /Catalance assistant on WhatsApp/.test(args.messages[0].content || ""));

test("A1: website for a bakery, 3 answers, the model's closing line is never sent (round 4: one step) → the one price", async () => {
  const llm = scriptedLlm([
    { answers: {}, reply: "What is your bakery called?", done: false },
    { answers: { business_name: "Sweet Crumbs" }, reply: "Which pages do you need?", done: false },
    { answers: { pages: "Home, Menu, Contact" }, reply: "When do you need it delivered?", done: false },
    { answers: { launch_timeline: "In 1 month" }, reply: CLOSING, done: false },
  ]);
  const { say, session } = setup({ llm, content: AI(), platform: makePlatform({ flows: { website_uiux: BAKERY_FLOW } }) });
  await say("I need a website for my bakery");
  await say("Sweet Crumbs");
  await say("Home, Menu, Contact");
  const out = await say("In 1 month");
  const text = allText(out);
  assert.doesNotMatch(text, /Anything else|prepare your proposal/i, "round 4 (B1): no closing line, no second proposal step");
  // round 8 (B3, 3.5): the card's first line is the project's name; the pages are in "What's included".
  assert.match(text, /\*Web Development for Sweet Crumbs\*/);
  assert.match(text, /• Home\n• Menu\n• Contact/);
  assert.match(text, /Your price: \*₹[\d,]+\* \+ 18% GST/);
  assert.ok(out.some((entry) => buttonIds(entry).some((id) => id.startsWith("wa_accept:"))), "the Accept button");
  const s = await session();
  assert.equal(s.step, "draft_review");
  assert.equal(s.draft.flow.done, true);
});

test("A1 (round 4): 'Anything else?' is never sent, whatever the training says; a 'No' to a real question is an answer", async () => {
  for (const reply of ["Anything else you'd like to add?", "Kuch aur batana chahenge?", "Any other details you'd like to share?"]) {
    const llm = scriptedLlm(() => ({ answers: { business_name: "Sweet Crumbs", pages: "Home, Menu", launch_timeline: "1 month" }, reply, done: false }));
    const { say, session } = setup({ llm, content: AI(), platform: makePlatform({ flows: { website_uiux: BAKERY_FLOW } }) });
    const out = await say("I need a website for my bakery Sweet Crumbs, Home and Menu pages, in 1 month");
    assert.ok(!out.some((entry) => bodyOf(entry).includes(reply)), reply);
    // Refused once with the locked rule, asked again, refused again: everything is known, so the summary.
    assert.equal(interviewCalls(llm).length, 2, reply);
    assert.match(JSON.stringify(interviewCalls(llm)[1].messages), /Locked rule: never ask \\"anything else\?\\"/, reply);
    assert.equal((await session()).step, "draft_review", reply);
  }
  // "Do you have a logo?" → "No" is an answer: the model reads it.
  const llm = scriptedLlm([
    { answers: { business_name: "Sweet Crumbs" }, reply: "Do you have a logo?", done: false },
    { answers: {}, reply: "Which pages do you need?", done: false },
  ]);
  const { say } = setup({ llm, content: AI(), platform: makePlatform({ flows: { website_uiux: BAKERY_FLOW } }) });
  await say("I need a website for my bakery Sweet Crumbs");
  const out = await say("No");
  assert.equal(llm.calls.length, 2);
  assert.equal(bodyOf(out[0]), "Which pages do you need?");
});

test("A1: the looping case: a closing line with the timeline still open is never sent; the timeline is asked with buttons", async () => {
  const llm = scriptedLlm((args, n) => {
    if (n === 1) return { answers: { business_name: "Sweet Crumbs" }, reply: "What kind of website do you need?", options: ["Business site", "Online store"], done: false };
    if (n === 2) return { answers: { website_type: "Business site" }, reply: "Which pages do you need?", done: false };
    if (n === 3) return { answers: { pages: "Home, Menu, Contact" }, reply: CLOSING, done: false };
    return { answers: {}, reply: "Great, thank you! I'll prepare your proposal now.", done: false };
  });
  const { say, session } = setup({ llm, content: AI(), platform: makePlatform({ flows: { website_uiux: NO_TIMELINE_FLOW } }) });
  const log = [];
  log.push(...(await say("I need a website for my bakery Sweet Crumbs")));
  log.push(...(await say("Business site", "wa_qai:0")));
  log.push(...(await say("Home, Menu, Contact")));
  // Round 4: the closing "Anything else?" is refused (one retry), the promise that follows is never
  // sent, and the open timeline goes to its buttons, all in this turn.
  const out = log.slice(-3);
  assert.ok(!log.some((entry) => /prepare your proposal now|Anything else/.test(bodyOf(entry))), "neither the closing line nor the promise is sent");
  const calls = interviewCalls(llm).length;
  assert.ok(calls >= 4 && calls <= 5, `${calls} model calls`);
  assert.ok(buttonIds(out.at(-1)).every((id) => id.startsWith("wa_tl:")), "the timeline buttons");
  let s = await session();
  assert.equal(s.step, "wiz_timeline");
  // The timeline tap → the one price with Accept.
  const done = await say("1 month", "wa_tl:t2");
  assert.ok(done.some((entry) => buttonIds(entry).some((id) => id.startsWith("wa_accept:"))));
  s = await session();
  assert.equal(s.step, "draft_review");
  assert.equal(interviewCalls(llm).length, calls);
});

test("A1: the same chat with the client answering 'ok' again and again never loops on the promise", async () => {
  const llm = scriptedLlm((args, n) => (n === 1 ? { answers: { business_name: "Sweet Crumbs", website_type: "Business site", pages: "Home" }, reply: "Anything to add?", done: false } : { answers: {}, reply: "Perfect, I'll prepare your proposal.", done: false }));
  const { say, session } = setup({ llm, content: AI(), platform: makePlatform({ flows: { website_uiux: NO_TIMELINE_FLOW } }) });
  const first = await say("Website for my bakery Sweet Crumbs, a business site with a home page");
  assert.ok(!/prepare your proposal|Anything to add/.test(allText(first)));
  assert.equal((await session()).step, "wiz_timeline");
  // Round 4: "ok" at the timeline question is not asked again: the price table's usual time is used.
  const out = await say("ok");
  assert.ok(!/prepare your proposal/.test(allText(out)));
  const s = await session();
  assert.equal(s.step, "draft_review");
  assert.ok(s.draft.timeline && !/to be discussed/i.test(s.draft.timeline), String(s.draft.timeline));
});

test("A1: a closing line (no question) with everything known → never sent (round 4), straight to the price; done as the string 'true' counts", async () => {
  for (const decision of [
    { answers: { business_name: "Sweet Crumbs", pages: "Home", launch_timeline: "2 weeks" }, reply: "Great, I have everything. Preparing your summary.", done: false },
    { answers: { business_name: "Sweet Crumbs", pages: "Home", launch_timeline: "2 weeks" }, reply: "Thanks!", done: "true" },
  ]) {
    const llm = scriptedLlm([decision]);
    const { say, session } = setup({ llm, content: AI(), platform: makePlatform({ flows: { website_uiux: BAKERY_FLOW } }) });
    const out = await say("I need a website for my bakery Sweet Crumbs, just a home page, in 2 weeks");
    assert.ok(!out.some((entry) => bodyOf(entry).includes(decision.reply)), "the model's closing line is not sent");
    assert.match(allText(out), /Your price: \*₹[\d,]+\* \+ 18% GST/);
    assert.equal((await session()).step, "draft_review");
  }
});

test("A1: helpers: done 'true', closing lines, the 'nothing more' reply", () => {
  const items = [{ id: "a", required: true }];
  assert.equal(readDecision({ reply: "x", done: "true" }, { items }).done, true);
  assert.equal(readDecision({ reply: "x", done: "TRUE " }, { items }).done, true);
  assert.equal(readDecision({ reply: "x", done: "false" }, { items }).done, false);
  assert.equal(readDecision({ reply: "x", done: 1 }, { items }).done, false);

  assert.equal(isClosingReply("Great, thank you! I'll prepare your proposal now."), true);
  assert.equal(isClosingReply("Shukriya! Main ab aapka proposal taiyaar karta hoon."), true);
  assert.equal(isClosingReply("What is your bakery called?"), false);
  assert.equal(isClosingReply("Tell me the name of your bakery."), false);
  assert.equal(isClosingReply("Great. Please share your timeline."), false);
  assert.equal(isClosingReply("Apni bakery ka naam bataiye."), false);
  assert.equal(isClosingReply("अपनी बेकरी का नाम बताइए।"), false);
  assert.equal(isClosingReply(""), false);

  assert.equal(isNothingMoreReply(CLOSING, "No"), true);
  assert.equal(isNothingMoreReply("Kuch aur batana chahenge?", "nahi"), true);
  assert.equal(isNothingMoreReply("कुछ और?", "नहीं"), true);
  assert.equal(isNothingMoreReply(CLOSING, "No, but add a blog page"), false);
  assert.equal(isNothingMoreReply("Do you need online ordering?", "No"), false);
});

// ================================================================== A2: new numbers see the welcome
test("A2: a new number's 'Hi' gets the Catalance welcome even with the sales flow on", async () => {
  const sales = makeSales();
  const { say, session } = setup({ platform: makePlatform({ user: null }), salesFlow: sales });
  const out = await say("Hi");
  assert.equal(sales.calls.length, 0);
  assert.deepEqual(buttonIds(out[0]), ["wa_role:client", "wa_role:freelancer"]);
  assert.match(bodyOf(out[0]), /Welcome to \*Catalance\*/);
  assert.equal((await session()).mode, "onboarding");
});

test("A2: 'Hire an expert' on the welcome opens the sales flow (no account made yet); 'Get hired' signs up an expert", async () => {
  const sales = makeSales();
  const platform = makePlatform({ user: null });
  const { say, session } = setup({ platform, salesFlow: sales });
  await say("Hi");
  let out = await say("Hire an expert", "wa_role:client");
  assert.deepEqual(sales.calls, [{ text: "", buttonId: "wa_new", start: true, referral: null }]);
  assert.equal(bodyOf(out[0]), "[SALES]");
  assert.equal(platform.box.created.length, 0, "the sales flow makes the account with the proposal");
  let s = await session();
  assert.notEqual(s.mode, "onboarding");
  assert.equal(s.state.onboarding, undefined);
  // The next message (a lead now) goes to the sales flow.
  sales.box.lead = { stage: "hello", brief: {} };
  out = await say("Restaurant");
  assert.equal(sales.calls.at(-1).text, "Restaurant");
  assert.equal(sales.calls.at(-1).start, false);

  const sales2 = makeSales();
  const expert = setup({ platform: makePlatform({ user: null }), salesFlow: sales2 });
  await expert.say("Hi");
  out = await expert.say("Get hired", "wa_role:freelancer");
  assert.equal(sales2.calls.length, 0);
  assert.match(bodyOf(out[0]), /full name/);
  s = await expert.session();
  assert.equal(s.state.onboarding.role, "FREELANCER");
});

test("A2: a new number that says what it needs, comes from an ad, or taps a ws_ button goes to the sales flow", async () => {
  for (const text of ["I need a website for my bakery", "Logo for my cafe", "How much does a website cost?", "I want to post a project"]) {
    const sales = makeSales();
    const { say } = setup({ platform: makePlatform({ user: null }), salesFlow: sales });
    const out = await say(text);
    assert.equal(sales.calls.length, 1, text);
    assert.equal(sales.calls[0].text, text);
    assert.equal(bodyOf(out[0]), "[SALES]");
  }
  const referral = { source_type: "ad", source_id: "123", ctwa_clid: "clid" };
  let sales = makeSales();
  let agent = setup({ platform: makePlatform({ user: null }), salesFlow: sales });
  await agent.say("Hi", null, { referral });
  assert.deepEqual(sales.calls[0].referral, referral);
  assert.equal((await agent.session()).state.pendingReferral, undefined, "handed over, not kept");

  sales = makeSales();
  agent = setup({ platform: makePlatform({ user: null }), salesFlow: sales });
  await agent.say("Website", "ws_svc:website");
  assert.equal(sales.calls.length, 1);

  // An expert's first message, or a greeting, is not the sales flow's.
  for (const text of ["I am a developer looking for work", "hello", "[AUDIO message]"]) {
    sales = makeSales();
    agent = setup({ platform: makePlatform({ user: null }), salesFlow: sales });
    const out = await agent.say(text);
    assert.equal(sales.calls.length, 0, text);
    assert.deepEqual(buttonIds(out[0]), ["wa_role:client", "wa_role:freelancer"], text);
  }
});

test("A2: after the welcome, a typed need opens the sales flow; a sign-up past the welcome finishes in the agent", async () => {
  const sales = makeSales();
  const { say, session } = setup({ platform: makePlatform({ user: null }), salesFlow: sales });
  await say("Hi");
  await say("I need a logo for my cafe");
  assert.equal(sales.calls.length, 1);
  assert.equal(sales.calls[0].text, "I need a logo for my cafe");
  const s = await session();
  assert.notEqual(s.mode, "onboarding");
  assert.equal(s.state.onboarding, undefined);

  const sales2 = makeSales();
  const expert = setup({ platform: makePlatform({ user: null }), salesFlow: sales2 });
  await expert.say("Hi", null, { senderName: "" });
  await expert.say("Get hired", "wa_role:freelancer");
  await expert.say("I need a website for my portfolio"); // the name step: not the sales flow's
  assert.equal(sales2.calls.length, 0);
});

test("A2: a new number already in the sales flow (a lead, no account yet) keeps talking to it", async () => {
  const sales = makeSales({ lead: { stage: "understand", brief: { services: ["website"] } } });
  const { say } = setup({ platform: makePlatform({ user: null }), salesFlow: sales });
  await say("hi");
  await say("Take orders");
  assert.deepEqual(sales.calls.map((call) => call.text), ["hi", "Take orders"]);
  // A lead that ended (stopped) gets the welcome again.
  sales.box.lead = { stage: "stopped", brief: {} };
  const out = await say("hi");
  assert.equal(sales.calls.length, 2);
  assert.deepEqual(buttonIds(out[0]), ["wa_role:client", "wa_role:freelancer"]);
});

// ================================================================== A3: a new request restarts the plan
test("A3: a lead in the sales flow types a request for another service → a fresh project with that message", async () => {
  const sales = makeSales({ lead: { stage: "understand", brief: { services: ["website"] } } });
  const { say } = setup({ salesFlow: sales });
  for (const text of ["I need SEO for my dental clinic", "mujhe apne salon ke liye instagram marketing chahiye", "start over", "new project", "I want to create a new project"]) {
    await say(text);
    const call = sales.calls.at(-1);
    assert.equal(call.start, true, text);
    assert.equal(call.text, text, text);
  }
});

test("A3: answers to the sales flow's questions continue the plan (no restart)", async () => {
  const sales = makeSales({ lead: { stage: "understand", brief: { services: ["website"] } } });
  const { say } = setup({ salesFlow: sales });
  for (const text of [
    "Instagram and Facebook",
    "20 to 50",
    "I need a website for my dental clinic",
    "We need more leads",
    "I also need SEO for my clinic",
    "I want it for my Instagram page",
    "Please start the project soon",
    "Take orders",
  ]) {
    await say(text);
    const call = sales.calls.at(-1);
    assert.equal(call.text, text, text);
    assert.equal(call.start, false, text);
  }
});

test("A3: a lead who already paid keeps that project: a new request goes to the agent's own flow", async () => {
  const sales = makeSales({ lead: { stage: "paid", brief: { services: ["website"] } } });
  const { say, session } = setup({ salesFlow: sales, platform: makePlatform({ flows: { seo: { name: "SEO", questions: [{ slug: "business", text: "What does your business do?", type: "input", required: true }] } } }) });
  const out = await say("I need SEO for my dental clinic");
  assert.equal(sales.calls.length, 0);
  assert.match(allText(out), /What does your business do\?/);
  assert.equal((await session()).draft.serviceKey, "seo");
});

test("A3: requestedNewService only reads clear requests", () => {
  const services = SERVICES;
  assert.equal(requestedNewService("I need SEO for my dental clinic", services)?.id, "seo");
  assert.equal(requestedNewService("Need a logo for my cafe", services)?.id, "branding");
  assert.equal(requestedNewService("We are looking for a website for our gym", services)?.id, "website_uiux");
  assert.equal(requestedNewService("mujhe apne salon ke liye instagram marketing chahiye", services)?.id, "social_media_marketing_organic");
  for (const text of ["Instagram and Facebook", "20 to 50", "SEO", "We need more leads", "I want it for my Instagram page", "I also need SEO for my clinic", "My friend needs a logo for his cafe"]) {
    assert.equal(requestedNewService(text, services), null, text);
  }
});

// ================================================================== A4: the ad referral is kept
const REFERRAL = { source_type: "ad", source_id: "987", ctwa_clid: "clid-1", headline: "Websites from ₹10k" };

test("A4: a client with an account says 'Hi' from an ad: the referral is kept and goes with 'Start a project'", async () => {
  const sales = makeSales();
  const { say, session } = setup({ salesFlow: sales });
  const out = await say("Hi", null, { referral: REFERRAL });
  assert.equal(sales.calls.length, 0);
  assert.deepEqual(buttonIds(out[0]), ["wa_new", "wa_projects", "wa_human"]);
  assert.deepEqual((await session()).state.pendingReferral, { referral: REFERRAL, at: T0 });
  await say("Start a project", "wa_new");
  assert.deepEqual(sales.calls[0].referral, REFERRAL);
  assert.equal(sales.calls[0].start, true);
  assert.equal((await session()).state.pendingReferral, undefined, "cleared once handed over");
});

test("A4: the takeover from an old service button passes the kept referral; after 7 days it is dropped", async () => {
  const sales = makeSales();
  const { say } = setup({ salesFlow: sales });
  await say("Hi", null, { referral: REFERRAL });
  await say("Web Development", "wa_svc:website_uiux");
  assert.deepEqual(sales.calls[0].referral, REFERRAL);

  const sales2 = makeSales();
  const late = setup({ salesFlow: sales2 });
  await late.say("Hi", null, { referral: REFERRAL });
  late.clock.now = T0 + 8 * 24 * 60 * MIN;
  await late.say("Start a project", "wa_new");
  assert.equal(sales2.calls[0].referral, null);
  assert.equal((await late.session()).state.pendingReferral, undefined);
});

test("A4: a referral that arrives while the team is in the chat is kept for later", async () => {
  let paused = true;
  const sales = makeSales();
  const { say, session } = setup({ salesFlow: sales, platform: makePlatform({ user: null, hasRecentAdminReply: async () => paused }) });
  const out = await say("Hi", null, { referral: REFERRAL });
  assert.equal(out.length, 0);
  assert.equal(out.result.status, "paused");
  assert.deepEqual((await session()).state.pendingReferral.referral, REFERRAL);
  paused = false;
  await say("hello again");
  assert.deepEqual(sales.calls[0].referral, REFERRAL, "a new number with a kept referral goes to the sales flow");
});

// ================================================================== A5: Retry
test("A5: an error offers Retry; Retry replays the failed tap once", async () => {
  let fails = 1;
  const platform = makePlatform({
    listClientProjects: async () => {
      if (fails > 0) {
        fails -= 1;
        throw new Error("db down");
      }
      return [{ id: "p1", title: "Bakery website", status: "OPEN", _count: { proposals: 0 } }];
    },
  });
  const { say, session } = setup({ platform });
  let out = await say("My projects", "wa_projects");
  assert.equal(out.result.status, "error");
  assert.equal(bodyOf(out.at(-1)), "Something went wrong. Tap Retry and I'll try again.");
  assert.deepEqual(buttonIds(out.at(-1)), ["wa_retry", "wa_human"]);
  assert.deepEqual(buttonTitles(out.at(-1)), ["Retry", "Talk to a human"]);
  assert.equal((await session()).state.retry.buttonId, "wa_projects");
  out = await say("Retry", "wa_retry");
  assert.equal(out.result.status, "handled");
  assert.match(allText(out), /Your projects/);
  assert.equal((await session()).state.retry, undefined);
});

test("A5: a failure on Retry has no Retry button; Retry after 15 minutes shows the menu", async () => {
  let fails = 2;
  const platform = makePlatform({
    listClientProjects: async () => {
      if (fails > 0) {
        fails -= 1;
        throw new Error("db down");
      }
      return [];
    },
  });
  const { say, session, clock } = setup({ platform });
  await say("My projects", "wa_projects");
  let out = await say("Retry", "wa_retry");
  assert.equal(out.result.status, "error");
  assert.deepEqual(buttonIds(out.at(-1)), ["wa_human", "wa_menu"]);
  assert.match(bodyOf(out.at(-1)), /didn't work again/);
  assert.equal((await session()).state.retry, undefined);

  // Too late: the Retry tap shows the menu.
  fails = 1;
  await say("My projects", "wa_projects");
  clock.now += 16 * MIN;
  out = await say("Retry", "wa_retry");
  assert.equal(out.result.status, "handled");
  assert.deepEqual(buttonIds(out[0]), ["wa_new", "wa_projects", "wa_human"]);
});

test("A5: a typed message that failed is replayed by Retry", async () => {
  let failNext = false;
  const platform = makePlatform({
    listServices: async () => {
      if (failNext) {
        failNext = false;
        throw new Error("db down");
      }
      return SERVICES.map((service) => ({ ...service }));
    },
  });
  const { say, session } = setup({ platform });
  await say("Start a project", "wa_new");
  let s = await session();
  assert.equal(s.step, "wiz_service");
  failNext = true;
  const out = await say("SEO");
  assert.equal(out.result.status, "error");
  s = await session();
  assert.deepEqual({ text: s.state.retry.text, buttonId: s.state.retry.buttonId }, { text: "SEO", buttonId: null });
  const again = await say("Retry", "wa_retry");
  assert.equal(again.result.status, "handled");
  assert.match(allText(again), /SEO/);
});

test("A5: a message after the error replaces it: an old Retry tap then shows the menu", async () => {
  let fails = 1;
  const platform = makePlatform({
    listClientProjects: async () => {
      if (fails > 0) {
        fails -= 1;
        throw new Error("db down");
      }
      return [];
    },
  });
  const { say, session } = setup({ platform });
  await say("My projects", "wa_projects");
  await say("menu");
  assert.equal((await session()).state.retry, undefined);
  const out = await say("Retry", "wa_retry");
  assert.deepEqual(buttonIds(out[0]), ["wa_new", "wa_projects", "wa_human"]);
});

test("A5: Talk to a human under the error works for a new number too", async () => {
  const platform = makePlatform({ user: null });
  const { say } = setup({ platform });
  const out = await say("Talk to a human", "wa_human");
  assert.match(bodyOf(out[0]), /asked the Catalance team to join/);
  assert.equal(platform.box.handoffs, 1);
});

// ================================================================== A6: Talk to a human
test("A6: the buttons say 'Talk to a human' (Hinglish and Hindi too), within 20 characters", async () => {
  const catalog = new Map(messageCatalog().map((entry) => [entry.key, entry]));
  assert.equal(catalog.get("menu.btn_human").text, "Talk to a human");
  assert.equal(catalog.get("other.btn_talk_team").text, "Talk to a human");
  assert.match(catalog.get("other.no_ai").text, /\*Talk to a human\*/);
  assert.equal(TRANSLATIONS.hinglish["menu.btn_human"], "Insaan se baat karo");
  assert.equal(TRANSLATIONS.hi["menu.btn_human"], "इंसान से बात करें");
  for (const key of ["menu.btn_human", "other.btn_talk_team", "other.btn_retry"]) {
    for (const texts of [Object.fromEntries([...catalog].map(([k, e]) => [k, e.text])), TRANSLATIONS.hinglish, TRANSLATIONS.hi]) {
      assert.ok(texts[key].length <= 20, `${key}: ${texts[key]}`);
    }
  }
  const { say, store } = setup();
  const out = await say("Hi");
  assert.deepEqual(buttonTitles(out[0]), ["Start a project", "My projects", "Talk to a human"]);
  await inLanguage(store, "hinglish");
  let menu = await say("menu");
  assert.deepEqual(buttonTitles(menu[0]), ["Project shuru karein", "Mere projects", "Insaan se baat karo"]);
  await inLanguage(store, "hi");
  menu = await say("menu");
  assert.equal(buttonTitles(menu[0])[2], "इंसान से बात करें");
});

test("A6: typed 'talk to a human', 'human', 'real person', 'insaan' reach the team", async () => {
  for (const text of ["talk to a human", "Human", "real person", "insaan", "Talk to a human!", "Insaan se baat karo"]) {
    const platform = makePlatform();
    const { say } = setup({ platform });
    const out = await say(text);
    assert.match(bodyOf(out[0]), /Catalance team|Catalance team ko/, text);
    assert.equal(platform.box.handoffs, 1, text);
  }
});

// ================================================================== A7: no skipped answers in the summary
test("A7: a skipped question is not in the client's summary", async () => {
  const flow = {
    name: "SEO",
    questions: [
      { slug: "business", text: "What does your business do?", type: "input", required: true },
      { slug: "website_url", text: "Your website link", type: "input", required: false },
      { slug: "timeline", text: "When do you need it delivered?", type: "input", required: true },
    ],
  };
  const { say, session } = setup({ platform: makePlatform({ flows: { seo: flow } }) });
  await say("Start a project", "wa_new");
  await say("SEO", "wa_svc:seo");
  await say("A bakery in Pune");
  await say("skip");
  const out = await say("In 1 month");
  const text = allText(out);
  assert.equal((await session()).step, "draft_review");
  assert.match(text, /Your price: \*₹[\d,]+ a month\* \+ 18% GST/, "round 4 (B1): the short summary with the one price");
  assert.doesNotMatch(text, /Your website link|Skipped/);
});

// ================================================================== A8: STOP / START
const OPTED_OUT = "Done, we won't send you any more messages. You can still message us any time. Send START to get updates again.";

test("A8: 'stop' ends updates (both engines) with one confirmation; later messages are still answered; 'start' turns updates back on", async () => {
  const sales = makeSales({ lead: { stage: "understand", brief: { services: ["website"] } } });
  const { say, session, clock } = setup({ salesFlow: sales });
  let out = await say("STOP");
  assert.equal(out.length, 1);
  assert.equal(bodyOf(out[0]), OPTED_OUT);
  assert.equal(out.result.status, "handled");
  assert.equal(sales.calls.length, 0, "the sales flow never sees it");
  assert.deepEqual(sales.hookCalls, [["setOptOut", PHONE, true]]);
  const stoppedAt = (await session()).state.optedOutAt;
  assert.equal((await session()).state.optedOut, true);

  // They write to us later: the bot answers as usual, and the opt-out stays.
  clock.now += 60 * MIN;
  for (const text of ["hi", "I need a website"]) {
    out = await say(text);
    assert.ok(out.length >= 1, text);
    assert.equal(out.result.status, "handled", text);
    assert.equal(sales.calls.at(-1).text, text);
    assert.equal((await session()).state.optedOut, true, text);
  }
  out = await say("Menu", "wa_menu");
  assert.ok(out.length >= 1, "a tap is answered too");
  assert.equal((await session()).state.optedOut, true);

  // "stop" again: the same confirmation, the first opt-out time is kept.
  out = await say("stop");
  assert.equal(bodyOf(out[0]), OPTED_OUT);
  assert.deepEqual(sales.hookCalls.at(-1), ["setOptOut", PHONE, true]);
  assert.equal((await session()).state.optedOutAt, stoppedAt);

  out = await say("start");
  assert.deepEqual(buttonIds(out[0]), ["wa_new", "wa_projects", "wa_human"]);
  assert.deepEqual(sales.hookCalls.at(-1), ["setOptOut", PHONE, false]);
  assert.equal((await session()).state.optedOut, undefined);
  assert.equal((await session()).state.optedOutAt, undefined);
  await say("Take orders");
  assert.equal(sales.calls.at(-1).text, "Take orders");
});

test("A8: 'start' without an opt-out is a normal message", async () => {
  const sales = makeSales({ lead: { stage: "understand", brief: { services: ["website"] } } });
  const { say } = setup({ salesFlow: sales });
  await say("start");
  assert.equal(sales.calls.at(-1).text, "start");
  assert.deepEqual(sales.hookCalls, []);
});

test("A8: Hinglish and other stop words; a longer sentence is not an opt-out; no setOptOut is fine", async () => {
  for (const text of ["band karo", "Band kar do", "mat bhejo", "messages band karo", "unsubscribe", "stop messages", "Stop."]) {
    const sales = makeSales({ hooks: false });
    const { say, session } = setup({ salesFlow: sales });
    const out = await say(text);
    assert.equal(out.length, 1, text);
    assert.equal(bodyOf(out[0]), OPTED_OUT, text);
    assert.equal((await session()).state.optedOut, true, text);
  }
  const { say, store } = setup();
  await inLanguage(store, "hinglish");
  const hinglish = await say("band karo");
  assert.match(bodyOf(hinglish[0]), /aur message nahi bhejenge.*kabhi bhi humein message kar sakte hain.*START/);
  const hindi = setup();
  await inLanguage(hindi.store, "hi");
  const devanagari = await hindi.say("बंद करो");
  assert.match(bodyOf(devanagari[0]), /और मैसेज नहीं भेजेंगे.*START/);
  const sales = makeSales({ lead: { stage: "understand", brief: { services: ["website"] } } });
  const agent = setup({ salesFlow: sales });
  await agent.say("stop the website work");
  assert.equal(sales.calls.at(-1).text, "stop the website work");
  assert.equal((await agent.session()).state.optedOut, undefined);
  // A throwing hook never breaks the reply.
  const broken = makeSales();
  broken.setOptOut = async () => {
    throw new Error("db down");
  };
  const third = setup({ salesFlow: broken });
  const out = await third.say("stop");
  assert.equal(out.result.status, "handled");
  assert.equal(bodyOf(out[0]), OPTED_OUT);
  assert.equal((await third.session()).state.optedOut, true);
});

test("A8: a new number that opted out still gets the welcome when it writes; 'start' clears the opt-out", async () => {
  const { say, session } = setup({ platform: makePlatform({ user: null }) });
  await say("stop");
  let out = await say("hi");
  assert.deepEqual(buttonIds(out.at(-1)), ["wa_role:client", "wa_role:freelancer"]);
  assert.equal((await session()).state.optedOut, true);
  out = await say("Start");
  assert.deepEqual(buttonIds(out.at(-1)), ["wa_role:client", "wa_role:freelancer"]);
  assert.equal((await session()).state.optedOut, undefined);
});

test("A8: 'stop' while the team is in the chat is recorded, with no bot reply", async () => {
  let paused = true;
  const sales = makeSales({ lead: { stage: "understand", brief: { services: ["website"] } } });
  const { say, session } = setup({ salesFlow: sales, platform: makePlatform({ hasRecentAdminReply: async () => paused }) });
  let out = await say("hello");
  assert.equal(out.length, 0);
  assert.equal((await session()).state?.optedOut, undefined, "a normal message is not an opt-out");
  out = await say("Stop messages");
  assert.equal(out.length, 0);
  assert.deepEqual(out.result, { status: "paused" });
  assert.equal((await session()).state.optedOut, true);
  assert.deepEqual(sales.hookCalls, [["setOptOut", PHONE, true]]);
  assert.equal(sales.calls.length, 0);
  out = await say("stop", "wa_menu");
  assert.equal(sales.hookCalls.length, 1, "a tap is never an opt-out");
  paused = false;
  out = await say("Is the website ready?");
  assert.ok(out.length >= 1, "once the team leaves, the bot answers");
  assert.equal(sales.calls.at(-1).text, "Is the website ready?");
  assert.equal((await session()).state.optedOut, true);
});

// ================================================================== A9: another business's auto-reply bot
const AUTO = "Thank you for contacting Sharma Sweets! We will get back to you shortly.";

test("A9: three auto-replies in a row pause the bot for 24 hours (the lead is marked, the phone is masked)", async () => {
  const warnings = [];
  const logger = { ...quiet, warn: (...args) => warnings.push(args.join(" ")) };
  const sales = makeSales({ lead: { stage: "understand", brief: { services: ["website"] } } });
  const { say, session, clock } = setup({ salesFlow: sales, logger });
  assert.equal((await say(AUTO)).length, 1);
  clock.now += 5 * 1000;
  assert.equal((await say(AUTO)).length, 1);
  clock.now += 5 * 1000;
  let out = await say(AUTO);
  assert.equal(out.length, 0);
  assert.deepEqual(out.result, { status: "paused", reason: "bot" });
  assert.deepEqual(sales.hookCalls, [["markBot", PHONE]]);
  assert.ok((await session()).state.botSuspected);
  const warning = warnings.find((line) => /Auto-reply bot suspected/.test(line));
  assert.ok(warning);
  assert.ok(!warning.includes(PHONE), "the phone is masked in the log");
  clock.now += MIN;
  out = await say("Reply with 1 for Sales, 2 for Support");
  assert.equal(out.length, 0);
  // 24 hours later the number is answered again.
  clock.now += 24 * 60 * MIN;
  out = await say(AUTO);
  assert.equal(out.length, 1);
});

test("A9: a person is never blocked: 'hi' again and again, a chatbot client, a normal message between, a tap", async () => {
  let agent = setup();
  for (let i = 0; i < 5; i += 1) assert.equal((await agent.say("hi")).length, 1);

  const sales = makeSales({ lead: { stage: "understand", brief: { services: ["chatbot"] } } });
  agent = setup({ salesFlow: sales });
  for (const text of ["I need an auto reply bot for my shop", "We want it to reply outside business hours", "I want it to say thank you for contacting us"]) {
    assert.equal((await agent.say(text)).length, 1, text);
  }

  agent = setup();
  await agent.say(AUTO);
  await agent.say(AUTO);
  await agent.say("Sorry, that was our auto-reply. I need a website.");
  assert.equal((await agent.say(AUTO)).length, 1, "the count started again");

  agent = setup();
  await agent.say(AUTO);
  await agent.say(AUTO);
  await agent.say(AUTO);
  const out = await agent.say("My projects", "wa_projects");
  assert.equal(out.result.status, "handled", "a tap is a person");
  assert.equal((await agent.session()).state.botSuspected, undefined);

  // Far apart (over 10 minutes) they do not add up.
  agent = setup();
  for (let i = 0; i < 4; i += 1) {
    agent.clock.now += 11 * MIN;
    assert.equal((await agent.say(AUTO)).length, 1);
  }
});

test("A9: looksAutomated: auto-reply phrases, numbered menus, word-for-word repeats", () => {
  assert.equal(looksAutomated(AUTO), true);
  assert.equal(looksAutomated("This is an automated message."), true);
  assert.equal(looksAutomated("Welcome to ABC! Please choose an option:\n1. Sales\n2. Support\n3. Billing"), true);
  assert.equal(looksAutomated("I need these pages:\n1. Home\n2. Menu\n3. Contact"), false);
  const recent = [{ text: "Hello, how may we help you today?" }];
  assert.equal(looksAutomated("Hello, how may we help you today?", recent), true);
  assert.equal(looksAutomated("hi", [{ text: "hi" }]), false);
  assert.equal(looksAutomated("I need an automated invoice system"), false);
  assert.equal(looksAutomated("Need a website for my bakery"), false);
});
