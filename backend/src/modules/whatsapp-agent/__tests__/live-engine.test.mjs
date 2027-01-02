// "Start a project runs on" (Settings → engine): the Bot Control flow live on WhatsApp, the same as
// the admin preview, with the Sales Bot taking only the 20% payment and what follows it.
// Fakes only: no database, no network, no AI.

import test from "node:test";
import assert from "node:assert/strict";

import { createAgent } from "../agent.js";
import { createSessionStore } from "../session-store.js";
import { createWhatsappSender } from "../whatsapp-sender.js";
import { buildText } from "../whatsapp-payloads.js";
import { validateContent, applyTeachOperations } from "../brain/content.js";
import { DEFAULT_BOT_SETTINGS, ENGINES, validateBotSettings } from "../brain/settings.js";
import { defaultText } from "../brain/messages.js";
import { TRANSLATIONS } from "../brain/messages-i18n.js";
import { runPreviewTurn } from "../brain/preview.js";
import * as salesOptions from "../sales/options-api.js";

const quiet = { info() {}, warn() {}, error() {}, log() {} };
const PHONE = "919876543210";
const T0 = Date.UTC(2026, 11, 28, 6, 0);
const STORE_TEXT = "An online store for my bakery with cake ordering, payments, delivery slots";
const REFUND_48H = "Once you pay the 20% advance, we'll show you the top experts for your budget and requirement. If we can't assign an expert within 48 hours, you get a full refund.";
// A website project: the website's words for the 20 / 40 / 40 plan ({plan} in "proposal.plan").
const PLAN = "Pay in parts, each + 18% GST: 20% to start, 40% after the design is approved and 40% before going live.";
const PLAN_HINGLISH = "Payment hisson mein, har ek + 18% GST: 20% shuru karne ke liye, 40% design approve hone par aur 40% live jaane se pehle.";

const bodyOf = (entry) => entry.message.interactive?.body?.text ?? entry.message.text?.body ?? "";
const buttonsOf = (entry) => (entry.message.interactive?.action?.buttons || []).map((b) => b.reply);
const buttonIds = (entry) => buttonsOf(entry).map((b) => b.id);
const rowIds = (entry) => (entry.message.interactive?.action?.sections || []).flatMap((s) => s.rows.map((r) => r.id));
const allText = (out) => out.map(bodyOf).join("\n---\n");
const cardOf = (out) => out.find((entry) => buttonIds(entry).length);

/** WhatsApp's limits: button titles 20, bodies 1024, at most 3 buttons. */
const assertLimits = (out) => {
  for (const entry of out) {
    if (entry.message.type === "interactive") assert.ok(bodyOf(entry).length <= 1024, `body ${bodyOf(entry).length} > 1024`);
    else assert.ok(bodyOf(entry).length <= 4096);
    const buttons = buttonsOf(entry);
    assert.ok(buttons.length <= 3);
    for (const button of buttons) assert.ok(button.title.length <= 20, `"${button.title}" > 20`);
  }
};

const SERVICES = [
  { id: "website_uiux", name: "Web Development" },
  { id: "seo", name: "SEO" },
  { id: "branding", name: "Branding" },
];

const makePlatform = ({ user = null } = {}) => {
  const box = { user: user ? { ...user } : null, projects: new Map(), calls: [], handoffs: 0 };
  return {
    box,
    listServices: async () => SERVICES.map((service) => ({ ...service })),
    getServiceFlow: async () => null,
    findUserByPhone: async () => box.user,
    getUser: async () => box.user,
    createWhatsappUser: async ({ phone, fullName, role }) => {
      box.user = { id: "u_1", fullName, role, roles: [role], phone, email: null };
      return { user: box.user, usedEmail: null };
    },
    hasRecentAdminReply: async () => false,
    notifyAdminsOfHandoff: async () => {
      box.handoffs += 1;
      return 1;
    },
    listClientProjects: async () => [...box.projects.values()].map((p) => ({ ...p, _count: { proposals: 0 } })),
    listProjectProposals: async () => [],
    getProject: async (id) => box.projects.get(id) || null,
    generateProposalMarkdown: async ({ draft }) => ({ markdown: `# ${draft.title}\n\n## Overview\n${draft.description}` }),
    createProjectFromDraft: async ({ user: owner, draft, markdown, status }) => {
      box.calls.push(["create", { draft: { ...draft }, markdown, status }]);
      const project = { id: `proj_${box.projects.size + 1}`, ownerId: owner.id, title: draft.title, budget: draft.budget, status: status || "OPEN", description: draft.description };
      box.projects.set(project.id, project);
      return project;
    },
    updateProjectFromDraft: async ({ projectId, draft, markdown }) => {
      box.calls.push(["update", { projectId, draft: { ...draft }, markdown }]);
      Object.assign(box.projects.get(projectId), { budget: draft.budget, description: draft.description });
      return { id: projectId };
    },
    setProjectBudget: async ({ projectId, amount }) => {
      box.calls.push(["budget", { projectId, amount }]);
      box.projects.get(projectId).budget = amount;
      return { id: projectId, budget: amount };
    },
    matchFreelancers: async () => {
      box.calls.push(["match"]);
      return [];
    },
  };
};

/** A sales flow that records every call. startFromProposal answers with payBody + "[PAY LINK]". */
const makeSales = ({ lead = null, start = { ok: true, linkSent: true } } = {}) => {
  const calls = { handle: [], start: [], resend: [], human: [] };
  const box = { lead };
  return {
    calls,
    box,
    handle: async (turn, options = {}) => {
      calls.handle.push({ text: turn.text, buttonId: turn.buttonId, start: Boolean(options.start), referral: options.referral || null });
      await turn.reply(buildText("[SALES]"));
      return true;
    },
    getLead: async () => box.lead,
    noteInbound: async () => {},
    startFromProposal: async (input) => {
      calls.start.push(input);
      if (!start.ok) return start;
      await input.turn.reply(buildText(`${input.payBody}\n\n[PAY LINK]`));
      box.lead = { stage: "proposal", brief: { origin: "bot_control" } };
      return start;
    },
    resendPayLink: async (turn) => {
      calls.resend.push(turn.text);
      await turn.reply(buildText("[PAY LINK AGAIN]"));
      return true;
    },
    talkToHuman: async (turn, input) => {
      calls.human.push(input);
      await turn.reply(buildText("[TEAM ASKED]"));
      return true;
    },
  };
};

const setup = ({ platform = makePlatform(), salesFlow = makeSales(), content = null, engine = undefined, rounds = null } = {}) => {
  const clock = { now: T0 };
  const store = createSessionStore({ forceMemory: true, logger: quiet });
  const sender = createWhatsappSender({ dryRun: true, logger: quiet });
  const live = content ? validateContent(content).value : null;
  const agent = createAgent({
    platform,
    store,
    sender,
    llm: null,
    frontendUrl: "https://catalance.test",
    jwtSecret: "s".repeat(40),
    logger: quiet,
    now: () => clock.now,
    brain: { getLive: async () => live },
    ...(engine ? { engine } : {}),
    ...(rounds ? { getChangeRounds: async () => rounds } : {}),
    ...(salesFlow ? { salesFlow, isSalesFlowEnabled: () => true } : {}),
  });
  const say = async (text, buttonId = null, { referral = null, senderName = "Priya Shah" } = {}) => {
    const before = sender.outbox.length;
    await agent.handleMessage({ phone: PHONE, text, buttonId, senderName, referral });
    return sender.outbox.slice(before);
  };
  const session = () => store.load(PHONE);
  return { say, session, store, platform, salesFlow, clock };
};

/**
 * A client with an account up to the proposal (Start a project → service → questions → the one price
 * with [Accept ₹X] → Accept → the proposal and the pay step). Round 4: no two-option card any more.
 */
const toProposal = async (run) => {
  await run.say("", "wa_new");
  await run.say("", "wa_svc:website_uiux");
  await run.say(STORE_TEXT);
  const price = await run.say("", "wa_tl:t2");
  const accept = buttonIds(cardOf(price))[0];
  return { price, summary: price, accept, card: await run.say("", accept) };
};

/** An old two-option card (sent before round 4) in the session: its buttons must keep working. */
const seedOldCard = async (run, { projectId = "proj_1" } = {}) => {
  run.platform.box.projects.set(projectId, { id: projectId, ownerId: CLIENT.id, title: "Bakery store", budget: 36000, status: "DRAFT" });
  await run.say("hi");
  const session = await run.store.load(PHONE);
  session.step = "proposal_ready";
  session.lastProjectId = projectId;
  session.draft = { serviceKey: "website_uiux", serviceName: "Web Development", description: STORE_TEXT, title: "Bakery store", timeline: "1 month", budget: 36000 };
  session.state = {
    ...(session.state || {}),
    offer: {
      projectId,
      payStep: true,
      salesKey: "website",
      serviceKey: "website_uiux",
      serviceName: "Web Development",
      answers: [{ question: "What do you need?", answer: STORE_TEXT }],
      plan: { rowId: "store_basic", unit: "one_time", gstRate: 0.18, scenario: "Shopify or WooCommerce", time: "2 to 3 weeks", basic: { amount: 18500, includes: ["Product pages"] }, recommended: { amount: 36000, includes: ["Product pages", "Online payment"] } },
      at: T0,
    },
  };
  await run.store.save(session);
};

const CLIENT = { id: "c1", fullName: "Priya Shah", role: "CLIENT", roles: ["CLIENT"], phone: PHONE, email: "p@x.in" };

// ================================================================== G1: the setting
test("G1: 'Start a project runs on' defaults to the Bot Control flow; old string values still read; the AI helper never changes it", () => {
  assert.deepEqual([...ENGINES], ["bot_control", "sales_bot"]);
  assert.deepEqual(DEFAULT_BOT_SETTINGS.engine, { mode: "bot_control", numbers: [] });
  assert.deepEqual(validateBotSettings(undefined).value.engine, { mode: "bot_control", numbers: [] });
  const sales = validateBotSettings({ engine: "sales_bot" });
  assert.deepEqual(sales.errors, []);
  assert.deepEqual(sales.stored, { engine: { mode: "sales_bot", numbers: [] } }, "an old string value is read as the mode");
  assert.deepEqual(validateBotSettings({ engine: "bot_control" }).stored, {}, "the default is not stored");
  const bad = validateBotSettings({ engine: "something" });
  assert.match(bad.errors.join("\n"), /Start a project runs on: choose "Bot Control flow \(same as the preview\)", "Bot Control flow for test numbers only" or "Sales Bot \(old flow\)"/);
  assert.deepEqual(bad.value.engine, { mode: "bot_control", numbers: [] });
  const taught = applyTeachOperations({}, { settings: { engine: "sales_bot", teamPauseMinutes: 30 } });
  assert.equal(taught.content.settings.engine, undefined);
  assert.equal(taught.content.settings.teamPauseMinutes, 30);
});

// ================================================================== G2 + G3: the whole live journey
test("live: hi → welcome → Hire an expert → service → questions → one price [Accept ₹X] → the proposal and the 20% pay step (no extra confirm)", async () => {
  const run = setup({ platform: makePlatform(), rounds: 2 });
  const { platform, salesFlow } = run;

  let out = await run.say("hi");
  assert.deepEqual(buttonIds(out[0]), ["wa_role:client", "wa_role:freelancer"]);
  out = await run.say("Hire an expert", "wa_role:client");
  assert.equal(salesFlow.calls.handle.length, 0, "Hire an expert stays in the Bot Control flow");
  assert.equal(platform.box.user.role, "CLIENT");
  assert.ok(buttonIds(cardOf(out)).includes("wa_new"));

  out = await run.say("", "wa_new");
  assert.ok(rowIds(out[0]).includes("wa_svc:website_uiux"));
  out = await run.say("", "wa_svc:website_uiux");
  assert.match(allText(out), /Describe what you need/);
  await run.say(STORE_TEXT);
  // Round 4 (B1): one message with the short summary, ONE price, what's included and [Accept ₹X].
  out = await run.say("", "wa_tl:t2");
  assert.equal(out.length, 1);
  assertLimits(out);
  assert.deepEqual(buttonIds(out[0]), ["wa_accept:36000", "wa_new", "wa_human"]);
  assert.equal(buttonsOf(out[0])[0].title, "Accept ₹36,000");
  assert.match(bodyOf(out[0]), /Your price: \*₹36,000\* \+ 18% GST/);
  assert.match(bodyOf(out[0]), /What's included:\n• payments\n• delivery slots/, "the features the client named first");
  assert.doesNotMatch(bodyOf(out[0]), /Recommended|Smaller start|₹18,500/);
  assert.equal(platform.box.calls.filter((c) => c[0] === "create").length, 0, "no proposal before Accept");

  out = await run.say("", "wa_accept:36000");
  assert.equal(salesFlow.calls.handle.length, 0);
  assertLimits(out);
  const created = platform.box.calls.find((c) => c[0] === "create")[1];
  assert.equal(created.status, "DRAFT", "unpaid until the 20% is paid");
  assert.equal(created.draft.budget, 36000, "the accepted price");
  // The proposal saved for the website has the one price and the same promises.
  assert.match(created.markdown, /## Price\n\n### ₹36,000 \+ 18% GST\n- payments\n- delivery slots/);
  assert.doesNotMatch(created.markdown, /## Options|Recommended|Smaller start/);
  assert.ok(created.markdown.includes(`**Payment plan:** ${PLAN}`));
  assert.match(created.markdown, /Free changes in each phase until you approve it\.|Up to 2 rounds of changes in each phase, free\./, "the AI PM's change rounds");
  assert.match(created.markdown, /project manager/);
  assert.ok(created.markdown.includes(REFUND_48H));
  assert.ok(!out.some((entry) => buttonIds(entry).some((id) => id.startsWith("wa_find") || id.startsWith("wa_opt"))), "never Find experts before the payment, never two options");

  // Straight to the pay step: no second confirm.
  assert.deepEqual(platform.box.calls.find((c) => c[0] === "budget")[1], { projectId: "proj_1", amount: 36000 });
  assert.equal(salesFlow.calls.start.length, 1);
  const start = salesFlow.calls.start[0];
  assert.equal(start.project.id, "proj_1");
  assert.equal(start.amount, 36000);
  assert.equal(start.chosenOption, "recommended");
  assert.equal(start.options.recommended.amount, 36000);
  assert.equal(start.options.basic.amount, 36000, "one price: the lead reads the same number");
  assert.equal(start.user.id, "u_1");
  assert.equal(start.salesKey, "website");
  assert.equal(start.referral, null);
  assert.ok(Array.isArray(start.answers) && start.answers.length > 0);
  assert.match(start.payBody, /^Your proposal \*.+\* is ready and saved in your Catalance account\./);
  assert.ok(start.payBody.includes("Your price: *₹36,000* + 18% GST."));
  assert.ok(start.payBody.includes("pay the 20% advance: *₹8,496* (with GST)"), "20% of ₹36,000 + 18% GST on it");
  assert.ok(start.payBody.includes(REFUND_48H), "the documents' 48-hour words");
  assert.ok(start.payBody.includes(PLAN), "the project's own payment plan");
  assert.doesNotMatch(start.payBody, /don't like the design|invoice/i);
  assert.match(allText(out), /\[PAY LINK\]/);
  assert.equal(platform.box.calls.filter((c) => c[0] === "match").length, 0);

  // Now a lead the Bot Control flow started: typed messages stay here, "pay" gets the link again.
  out = await run.say("thanks");
  assert.equal(salesFlow.calls.handle.length, 0);
  out = await run.say("payment link bhejo");
  assert.deepEqual(salesFlow.calls.resend, ["payment link bhejo"]);
  assert.equal(bodyOf(out[0]), "[PAY LINK AGAIN]");
  out = await run.say("pay");
  assert.equal(salesFlow.calls.resend.length, 2);
  // Its buttons (the pay link's Try again, View proposal) are the sales flow's.
  await run.say("", "ws_retry");
  assert.equal(salesFlow.calls.handle.at(-1).buttonId, "ws_retry");
});

test("live: 'the price is high' → what's included + one smaller start with its own Accept (once); a typed 'accept' takes a price", async () => {
  const run = setup({ platform: makePlatform({ user: CLIENT }) });
  const { salesFlow, platform } = run;
  await run.say("", "wa_new");
  await run.say("", "wa_svc:website_uiux");
  await run.say(STORE_TEXT);
  await run.say("", "wa_tl:t2");

  let out = await run.say("this is too expensive");
  assert.equal(out.length, 1);
  assertLimits(out);
  assert.match(bodyOf(out[0]), /^I understand\. ₹36,000 includes /);
  assert.match(bodyOf(out[0]), /₹18,500/);
  assert.deepEqual(buttonIds(out[0]), ["wa_accept:18500", "wa_accept:36000", "wa_human"]);
  out = await run.say("price zyada hai");
  assert.doesNotMatch(bodyOf(out[0]), /₹18,500\* \+ 18% GST mein, jismein/, "the smaller offer only once");
  assert.equal(platform.box.calls.filter((c) => c[0] === "create").length, 0);

  out = await run.say("", "wa_accept:18500");
  assert.equal(salesFlow.calls.start.length, 1);
  assert.equal(salesFlow.calls.start[0].amount, 18500);
  assert.equal(salesFlow.calls.start[0].chosenOption, "basic");
  assert.ok(salesFlow.calls.start[0].payBody.includes("Your price: *₹18,500* + 18% GST."));
  assert.ok(salesFlow.calls.start[0].payBody.includes("*₹4,366*"), "20% of ₹18,500 + 18% GST");
  assert.match(platform.box.calls.find((c) => c[0] === "create")[1].markdown, /### ₹18,500 \+ 18% GST/);

  // Typed at the price: "accept" takes it.
  const typed = setup({ platform: makePlatform({ user: CLIENT }) });
  await typed.say("", "wa_new");
  await typed.say("", "wa_svc:website_uiux");
  await typed.say(STORE_TEXT);
  await typed.say("", "wa_tl:t2");
  await typed.say("ok accept");
  assert.equal(typed.salesFlow.calls.start.length, 1);
  assert.equal(typed.salesFlow.calls.start[0].amount, 36000);
});

test("live: old two-option cards keep working: [Go with ₹X] / [Smaller start] / a typed choice; a stale card goes to the website", async () => {
  const run = setup({ platform: makePlatform({ user: CLIENT }) });
  await seedOldCard(run);
  await run.say("smaller start");
  assert.equal(run.salesFlow.calls.start.length, 1);
  assert.equal(run.salesFlow.calls.start[0].amount, 18500);
  assert.equal(run.salesFlow.calls.start[0].chosenOption, "basic");
  assert.ok(run.salesFlow.calls.start[0].payBody.includes("You chose *Smaller start*: ₹18,500 + 18% GST."));
  assert.ok(run.salesFlow.calls.start[0].payBody.includes("*₹4,366*"), "20% of ₹18,500 + 18% GST");

  const tap = setup({ platform: makePlatform({ user: CLIENT }) });
  await seedOldCard(tap);
  await tap.say("", "wa_opt:recommended:proj_1");
  assert.equal(tap.salesFlow.calls.start[0].amount, 36000);
  assert.equal(tap.salesFlow.calls.start[0].chosenOption, "recommended");
  assert.ok(tap.salesFlow.calls.start[0].payBody.includes("You chose *Recommended*: ₹36,000 + 18% GST."));

  // A card of an earlier proposal: its options are not the current ones.
  const other = setup({ platform: makePlatform({ user: CLIENT }) });
  await seedOldCard(other);
  other.platform.box.projects.set("proj_9", { id: "proj_9", ownerId: CLIENT.id, title: "Old project", status: "DRAFT" });
  const out = await other.say("", "wa_opt:recommended:proj_9");
  assert.equal(other.salesFlow.calls.start.length, 0);
  assert.deepEqual(buttonIds(out[0]), ["wa_site:project:proj_9", "wa_human"]);
});

test("live: the sales flow cannot take the payment (a paid project in progress): the website and the team instead", async () => {
  const run = setup({ platform: makePlatform({ user: CLIENT }), salesFlow: makeSales({ start: { ok: false, linkSent: false, error: "LATE_STAGE" } }) });
  const { card: out } = await toProposal(run);
  assert.equal(run.salesFlow.calls.start.length, 1);
  const site = cardOf(out);
  assert.match(bodyOf(site), /Your proposal \*.+\* is saved\. To pay the 20% advance and continue, open it on the website, or talk to our team\./);
  assert.deepEqual(buttonIds(site), ["wa_site:project:proj_1", "wa_human"]);
});

test("live: without the sales flow there is no pay step: the proposal is saved (OPEN) with [Open website] [Edit] [Talk to a human]", async () => {
  const run = setup({ platform: makePlatform({ user: CLIENT }), salesFlow: null });
  const { card } = await toProposal(run);
  const created = run.platform.box.calls.find((c) => c[0] === "create")[1];
  assert.equal(created.status, undefined, "the platform's default (OPEN)");
  assert.match(created.markdown, /## Price\n\n### ₹36,000 \+ 18% GST/);
  assert.deepEqual(buttonIds(cardOf(card)), ["wa_site:project:proj_1", "wa_edit:proj_1", "wa_human"]);
  assert.equal(buttonsOf(cardOf(card))[0].title, "View proposal");
  // round 8 (B3, 3.3): the built-in store row is "Shopify or WooCommerce online store" (no "up to 50 products").
  assert.match(bodyOf(cardOf(card)), /is ready and saved in your Catalance account\.\n\n\*Shopify or WooCommerce online store\*\nYour price: \*₹36,000\* \+ 18% GST/);
  assert.ok(!card.some((entry) => buttonIds(entry).some((id) => id.startsWith("wa_find") || id.startsWith("wa_opt"))));
});

test("preview: the same one price, Accept and the payment message, with '(Preview) The 20% payment link is sent here.'", async () => {
  const base = {
    listServices: async () => SERVICES.map((service) => ({ ...service })),
    getServiceFlow: async () => null,
    parseBudget: async () => null,
  };
  const step = async (state, input) => runPreviewTurn({ basePlatform: base, content: null, persona: "client", state, getChangeRounds: async () => 4, ...input });
  let r = await step(null, { buttonId: "wa_new" });
  r = await step(r.state, { buttonId: "wa_svc:website_uiux" });
  r = await step(r.state, { text: STORE_TEXT });
  r = await step(r.state, { buttonId: "wa_tl:t2" });
  const card = r.messages.find((entry) => buttonIds(entry).length);
  assert.deepEqual(buttonIds(card), ["wa_accept:36000", "wa_new", "wa_human"]);
  assert.equal(r.state.sandbox.projects?.length || 0, 0, "no proposal before Accept");
  r = await step(r.state, { buttonId: "wa_accept:36000" });
  const project = r.state.sandbox.projects[0];
  assert.equal(project.status, "DRAFT");
  const text = allText(r.messages);
  assert.ok(text.includes("Your price: *₹36,000* + 18% GST."));
  assert.ok(text.includes(REFUND_48H));
  assert.ok(text.includes("(Preview) The 20% payment link is sent here."));
  assert.equal(r.state.sandbox.projects[0].budget, 36000);
});

// ================================================================== G2: routing
test("live: an ad lead starts that ad's service questions straight away; the referral goes to the payment step", async () => {
  const run = setup({ platform: makePlatform() });
  const referral = { source_type: "ad", source_id: "ad_1", headline: "Website for your shop", body: "Get your business website in 2 weeks", ctwa_clid: "clid_1" };
  let out = await run.say("Hi", null, { referral });
  assert.equal(run.salesFlow.calls.handle.length, 0);
  assert.equal(run.platform.box.user.role, "CLIENT", "signed up with the WhatsApp name");
  assert.match(allText(out), /Describe what you need/);
  const s = await run.session();
  assert.equal(s.draft.serviceKey, "website_uiux");
  assert.ok(s.state.pendingReferral.started);

  await run.say(STORE_TEXT);
  await run.say("", "wa_tl:t2");
  await run.say("", "wa_accept:36000");
  assert.deepEqual(run.salesFlow.calls.start[0].referral, referral);
  assert.equal((await run.session()).state.pendingReferral, undefined, "handed over with the payment");
});

test("live: what the new number typed picks the service over the ad's text", async () => {
  const run = setup({ platform: makePlatform() });
  const referral = { source_type: "ad", source_id: "ad_2", headline: "Grow your business", body: "Websites, logos and more" };
  await run.say("I need a logo for my cafe", null, { referral });
  assert.equal((await run.session()).draft.serviceKey, "branding");
  assert.equal(run.salesFlow.calls.handle.length, 0);
});

test("live: a Sales Bot lead mid-chat keeps going there; 'Start a project' moves it to this flow for good", async () => {
  const sales = makeSales({ lead: { stage: "questions", brief: { services: ["website"] } } });
  const run = setup({ platform: makePlatform({ user: CLIENT }), salesFlow: sales });
  await run.say("Restaurant");
  assert.equal(sales.calls.handle.at(-1).text, "Restaurant");
  let out = await run.say("", "wa_new");
  assert.equal(sales.calls.handle.length, 1, "a new project is this flow's");
  assert.ok(rowIds(out[0]).includes("wa_svc:website_uiux"));
  await run.say("", "wa_svc:website_uiux");
  out = await run.say(STORE_TEXT);
  assert.equal(sales.calls.handle.length, 1, "and so is what follows");
  assert.equal(buttonIds(out[0])[0], "wa_tl:t1");
});

test("live: a lead that already paid keeps its project with the Sales Bot", async () => {
  const sales = makeSales({ lead: { stage: "paid", brief: { services: ["website"] } } });
  const run = setup({ platform: makePlatform({ user: CLIENT }), salesFlow: sales });
  await run.say("when will my expert start?");
  assert.equal(sales.calls.handle.length, 1);
});

// ================================================================== G4: Talk to a human
test("Talk to a human goes to the sales flow's hand-off with the recent chat", async () => {
  const run = setup({ platform: makePlatform({ user: CLIENT }) });
  await toProposal(run);
  const out = await run.say("", "wa_human");
  assert.equal(run.salesFlow.calls.human.length, 1);
  const { chat, note } = run.salesFlow.calls.human[0];
  assert.equal(typeof note, "string");
  assert.ok(Array.isArray(chat) && chat.length > 0 && chat.length <= 15);
  assert.ok(chat.every((entry) => ["user", "assistant", "client", "bot"].includes(entry.role) && typeof entry.text === "string"));
  assert.ok(chat.some((entry) => entry.text.includes("online store for my bakery")));
  assert.equal(bodyOf(out[0]), "[TEAM ASKED]");
  assert.equal(run.platform.box.handoffs, 0, "the sales flow alerts the team");

  // No sales flow: the team alert as before.
  const plain = setup({ platform: makePlatform({ user: CLIENT }), salesFlow: null });
  const again = await plain.say("", "wa_human");
  assert.equal(plain.platform.box.handoffs, 1);
  assert.match(bodyOf(again[0]), /asked the Catalance team/);
});

// ================================================================== engine "sales_bot": as before
test("engine 'Sales Bot (old flow)': Hire an expert and Start a project open the Sales Bot, as before", async () => {
  const content = { settings: { engine: "sales_bot" } };
  let run = setup({ platform: makePlatform(), content });
  await run.say("hi");
  let out = await run.say("Hire an expert", "wa_role:client");
  assert.deepEqual(run.salesFlow.calls.handle, [{ text: "", buttonId: "wa_new", start: true, referral: null }]);
  assert.equal(bodyOf(out[0]), "[SALES]");
  assert.equal(run.platform.box.user, null, "the Sales Bot makes the account with the proposal");

  run = setup({ platform: makePlatform({ user: CLIENT }), content });
  out = await run.say("", "wa_new");
  assert.equal(run.salesFlow.calls.handle.length, 1);
  assert.equal(run.salesFlow.calls.handle[0].start, true);

  // An ad lead goes to the Sales Bot with its referral, as before.
  run = setup({ platform: makePlatform(), content });
  const referral = { source_type: "ad", source_id: "ad_1", headline: "Website for your shop" };
  await run.say("Hi", null, { referral });
  assert.deepEqual(run.salesFlow.calls.handle[0].referral, referral);

  // The forced option does the same.
  run = setup({ platform: makePlatform({ user: CLIENT }), engine: "sales_bot" });
  await run.say("", "wa_new");
  assert.equal(run.salesFlow.calls.handle[0].start, true);
});

// ================================================================== G5: the words
test("money words: the admin's defaults are the Sales Bot's own texts, in English, Hinglish and Hindi", () => {
  const check = (lang, key, expected) => {
    const text = lang === "en" ? defaultText(key) : TRANSLATIONS[lang][key];
    assert.equal(text, expected, `${lang} ${key}`);
  };
  for (const lang of ["en", "hinglish", "hi"]) {
    assert.ok((lang === "en" ? defaultText("proposal.plan") : TRANSLATIONS[lang]["proposal.plan"]).includes("{plan}"), `${lang} proposal.plan has {plan}`);
    check(lang, "proposal.refund", salesOptions.REFUND_48H_TEXT(lang));
    check(lang, "proposal.pm", salesOptions.pmUpdatesText(lang));
    assert.ok((lang === "en" ? defaultText("pay.intro") : TRANSLATIONS[lang]["pay.intro"]).includes(salesOptions.REFUND_48H_TEXT(lang)), `${lang} pay.intro`);
    // Round 4 (C2): "No limit" (the default) has no number; a limit switched on uses proposal.rounds_limited.
    const rounds = (lang === "en" ? defaultText("proposal.rounds_limited") : TRANSLATIONS[lang]["proposal.rounds_limited"]).replace("{rounds}", "3");
    assert.equal(rounds, salesOptions.changeRoundsText(lang, 3, { free: true }), `${lang} proposal.rounds_limited`);
    assert.doesNotMatch(lang === "en" ? defaultText("proposal.rounds") : TRANSLATIONS[lang]["proposal.rounds"], /\d|\{rounds\}/, `${lang} proposal.rounds has no number`);
  }
  assert.equal(REFUND_48H, salesOptions.REFUND_48H_TEXT("en"));
});

test("Hinglish client: the price card, its buttons and the pay message in Hinglish, within WhatsApp's limits", async () => {
  const run = setup({ platform: makePlatform({ user: CLIENT }) });
  const session = await run.store.load(PHONE);
  session.state = { ...(session.state || {}), lang: "hinglish" };
  await run.store.save(session);
  await run.say("", "wa_new");
  await run.say("", "wa_svc:website_uiux");
  await run.say("Meri bakery ke liye online store chahiye, cake order aur delivery slots ke saath");
  const price = await run.say("", "wa_tl:t2");
  assertLimits(price);
  assert.equal((await run.session()).state.lang, "hinglish");
  assert.deepEqual(buttonsOf(cardOf(price)).map((b) => b.title), ["Accept ₹36,000", "Phir se shuru", "Insaan se baat karo"]);
  assert.match(bodyOf(price[0]), /Aapki keemat: \*₹36,000\* \+ 18% GST/);
  const out = await run.say("", "wa_accept:36000");
  assertLimits(out);
  const payBody = run.salesFlow.calls.start[0].payBody;
  assert.ok(payBody.includes(PLAN_HINGLISH));
  assert.ok(payBody.includes(salesOptions.REFUND_48H_TEXT("hinglish")));
});
