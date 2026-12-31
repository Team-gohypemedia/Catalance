// Round 6 (R4): the senior's live review of 31 Dec 2026, WhatsApp bot conversation.
//   1. "I need an app for my gym" from a new number → Mobile App and a price; Admin → Services → "Words clients use".
//   2. Android or iPhone is no longer assumed: "Android, iPhone or both?" first, then that choice's price.
//   3. The budget is never asked, also without a question mark ("I just need to know your budget").
//   5. The first price still fits the client's budget (no change, checked).
//   + a chat at "Prepare my proposal" with no price row and no timeline no longer goes round and round.
// Fakes only: no database, network, AI or .env. Phone numbers and names are made up.
// Run from backend/: node --test src/modules/whatsapp-agent/__tests__/round6-sales-conversation.test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { createAgent } from "../agent.js";
import { createSessionStore } from "../session-store.js";
import { createWhatsappSender } from "../whatsapp-sender.js";
import { buildText } from "../whatsapp-payloads.js";
import { DEFAULT_PRICE_TABLE, priceFor } from "../pricing-answers.js";
import { builtInServiceWords, guessServiceFromText } from "../question-flow.js";
import { budgetAskIn, isBudgetAsk, withoutBudgetAsk } from "../question-guard.js";
import { isBudgetQuestion } from "../interview.js";
import { ruleProblems } from "../sales/checker.js";
import { createTexts } from "../brain/messages.js";
import { cleanServiceWords, createServiceWordsStore, serviceWordsKey } from "../service-words.js";
import { isAppWork, platformFromText, platformOfDraft, platformQuestion, platformRow } from "../app-platform.js";
import { createAdminServiceWordsRouter } from "../../../routes/admin-service-words.routes.js";

const quiet = { info() {}, warn() {}, error() {}, log() {} };
const PHONE = "919000000061";
const T0 = Date.UTC(2026, 11, 31, 6, 0);

// The live catalog: "Mobile App Development" has the slug app_dev (App Development app_development is off).
const SERVICES = [
  { id: "website_uiux", name: "Website Development" },
  { id: "app_dev", name: "Mobile App Development" },
  { id: "ai_automation", name: "AI Automation" },
  { id: "social_media_marketing_organic", name: "Social Media Marketing" },
];
// The price table linked to Admin → Services (price-links.js), as on the live site.
const SLUG = { website: "website_uiux", store: "website_uiux", fix: "website_uiux", app: "app_dev", social: "social_media_marketing_organic", automation: "ai_automation" };
const LINKED = { ...DEFAULT_PRICE_TABLE, linked: true, rows: DEFAULT_PRICE_TABLE.rows.map((row) => ({ ...row, serviceSlug: SLUG[row.service] || null })) };

const bodyOf = (entry) => entry.message.interactive?.body?.text ?? entry.message.text?.body ?? "";
const buttonsOf = (entry) => (entry.message.interactive?.action?.buttons || []).map((button) => button.reply);
const idsOf = (entry) => buttonsOf(entry).map((button) => button.id);
const allText = (out) => out.map(bodyOf).join("\n---\n");
const cardOf = (out) => out.find((entry) => idsOf(entry).some((id) => id.startsWith("wa_accept:")));

const makePlatform = ({ user = "client", flows = {} } = {}) => {
  const box = { user: user === "client" ? { id: "c1", fullName: "Test Client", role: "CLIENT", roles: ["CLIENT"], phone: PHONE, email: "client@example.com" } : null, projects: new Map() };
  return {
    box,
    listServices: async () => SERVICES.map((service) => ({ ...service })),
    getServiceFlow: async (key) => flows[key] || null,
    findUserByPhone: async () => box.user,
    getUser: async () => box.user,
    createWhatsappUser: async ({ fullName }) => {
      box.user = { id: "c1", fullName, role: "CLIENT", roles: ["CLIENT"], phone: PHONE, email: null };
      return { user: box.user };
    },
    hasRecentAdminReply: async () => false,
    notifyAdminsOfHandoff: async () => 1,
    listClientProjects: async () => [],
    listProjectProposals: async () => [],
    getProject: async (id) => box.projects.get(id) || null,
    generateProposalMarkdown: async ({ draft }) => ({ markdown: `# ${draft.serviceName}\n\n${draft.description}` }),
    createProjectFromDraft: async ({ user: owner, draft, status }) => {
      const project = { id: `proj_${box.projects.size + 1}`, ownerId: owner.id, title: draft.title, budget: draft.budget, status: status || "OPEN" };
      box.projects.set(project.id, project);
      return project;
    },
    updateProjectFromDraft: async ({ projectId }) => ({ id: projectId }),
    setProjectBudget: async ({ projectId, amount }) => ({ id: projectId, budget: amount }),
    matchFreelancers: async () => [],
  };
};

const makeSales = () => ({
  handle: async (turn) => {
    await turn.reply(buildText("[SALES]"));
    return true;
  },
  getLead: async () => null,
  noteInbound: async () => {},
  startFromProposal: async (input) => {
    await input.turn.reply(buildText("[PAY LINK]"));
    return { ok: true, linkSent: true };
  },
  resendPayLink: async () => true,
  talkToHuman: async () => true,
});

const setup = ({ user = "client", table = LINKED, lang = null, llm = null, content = null, flows = {}, now = () => T0 } = {}) => {
  const store = createSessionStore({ forceMemory: true, logger: quiet });
  const sender = createWhatsappSender({ dryRun: true, logger: quiet });
  const platform = makePlatform({ user, flows });
  const agent = createAgent({
    platform,
    store,
    sender,
    llm,
    frontendUrl: "https://catalance.test",
    jwtSecret: "s".repeat(40),
    logger: quiet,
    now,
    brain: { getLive: async () => content },
    getPriceTable: async () => table,
    salesFlow: makeSales(),
    isSalesFlowEnabled: () => true,
    recordFunnelStep: async () => {},
  });
  let first = true;
  const say = async (text, buttonId = null) => {
    if (lang && first) {
      const session = await store.load(PHONE);
      session.state = { ...(session.state || {}), lang, langLocked: true };
      await store.save(session);
    }
    first = false;
    const before = sender.outbox.length;
    await agent.handleMessage({ phone: PHONE, text, buttonId, senderName: "Test Client" });
    return sender.outbox.slice(before);
  };
  return { say, store, platform, session: () => store.load(PHONE) };
};

// ------------------------------------------------------------------ 1. service detection + "Words clients use"
test("1: 'I need an app for my gym' finds Mobile App (slug app_dev) from the built-in words, in English, Hinglish and Hindi", () => {
  const guess = (text, list = SERVICES) => guessServiceFromText(text, list)?.id || null;
  // Before round 6 the words were kept only for the slug app_development, so app_dev matched nothing.
  for (const text of ["I need an app for my gym", "need a mobile app", "android app for my salon", "iPhone app for my cafe", "ios app", "mujhe gym ke liye app chahiye", "मुझे जिम के लिए ऐप चाहिए"]) {
    assert.equal(guess(text), "app_dev", text);
  }
  assert.equal(guess("I need a website for my gym"), "website_uiux");
  assert.equal(guess("download whatsapp"), null, "'app' inside 'whatsapp' is still not a match");
  // Every service gets words to start with (the admin box is never empty).
  assert.ok(builtInServiceWords({ id: "app_dev", name: "Mobile App Development" }).includes("android app"));
  assert.deepEqual(builtInServiceWords({ id: "app_development", name: "App Development" }).slice(0, 5), ["app", "mobile app", "android app", "ios app", "iphone app"]);
  assert.ok(builtInServiceWords({ id: "mobile-app-development", name: "Anything" }).includes("app"), "by the service group");
  assert.deepEqual(builtInServiceWords({ id: "customer_support", name: "Customer Support" }), ["customer support"], "a service without built-in words: its name");
  // The team's words (Admin → Services) replace the built-in ones; the service's name still counts.
  const own = [{ id: "app_dev", name: "Mobile App Development", words: ["fitness tracker"] }, { id: "website_uiux", name: "Website Development" }];
  assert.equal(guess("we want a fitness tracker for members", own), "app_dev");
  assert.equal(guess("I need an app", own), null, "the team removed 'app' from its list");
  assert.equal(guess("mobile app development please", own), "app_dev", "the name always counts");
});

test("1: a new number's 'I need an app for my gym' gets the Mobile App price and its questions (not the welcome)", async () => {
  const { say, session } = setup({ user: null });
  const out = await say("I need an app for my gym");
  const text = allText(out);
  assert.doesNotMatch(text, /Welcome to \*Catalance\*/, "before round 6: the welcome with Hire an expert / Get hired");
  assert.match(text, /One platform \(Android or iPhone\)\* projects cost ₹50,000 to ₹1 lakh \+ 18% GST/, "the price from the Mobile App rows");
  const s = await session();
  assert.equal(s.draft.serviceKey, "app_dev");
  assert.equal(s.mode, "client");
});

const fakeSettingsDb = () => {
  const settings = new Map();
  const versions = [];
  let id = 0;
  const pick = (row, select) => (select ? Object.fromEntries(Object.keys(select).map((key) => [key, row[key]])) : row);
  return {
    settings,
    versions,
    whatsAppBotSetting: {
      findUnique: async ({ where }) => (settings.has(where.key) ? { key: where.key, ...settings.get(where.key) } : null),
      findMany: async ({ where }) => [...settings.entries()].filter(([key]) => key.startsWith(where.key.startsWith)).map(([key, row]) => ({ key, value: row.value })),
      upsert: async ({ where, create, update }) => {
        const row = { ...(settings.get(where.key) || {}), ...(settings.has(where.key) ? update : create), updatedAt: new Date(T0 + (id += 1) * 1000) };
        settings.set(where.key, row);
        return { key: where.key, ...row };
      },
    },
    whatsAppSettingVersion: {
      create: async ({ data, select }) => {
        const row = { id: `v${(id += 1)}`, createdAt: new Date(T0 + id * 1000), ...data };
        versions.push(row);
        return pick(row, select);
      },
      findMany: async ({ where, skip = 0, take = 100, select }) =>
        versions
          .filter((row) => row.scope === where.scope)
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(skip, skip + take)
          .map((row) => pick(row, select)),
      deleteMany: async () => ({ count: 0 }),
      findUnique: async ({ where }) => versions.find((row) => row.id === where.id) || null,
    },
  };
};

test("1: 'Words clients use' store: built-in until the team saves, a copy kept before every save (History), Restore, empty box = built-in", async () => {
  assert.deepEqual(cleanServiceWords("App, Mobile App\n gym  app \n\nx\napp"), ["app", "mobile app", "gym app"], "lower case, no repeats, too short dropped");
  const db = fakeSettingsDb();
  const store = createServiceWordsStore({ prisma: db, cacheMs: 0, logger: quiet });
  const service = { id: "app_dev", name: "Mobile App Development" };

  let state = await store.forService(service);
  assert.equal(state.isDefault, true);
  assert.deepEqual(state.words, builtInServiceWords(service), "the box starts with the built-in words");
  assert.equal(db.settings.size, 0, "nothing is written until the team saves");
  assert.deepEqual(await store.attach(SERVICES), SERVICES, "no saved words: the services as they are");

  state = await store.save(service, ["app", "gym app", "fitness app"], { userId: "admin-1" });
  assert.equal(state.isDefault, false);
  assert.deepEqual(state.words, ["app", "gym app", "fitness app"]);
  assert.deepEqual(db.settings.get(serviceWordsKey("app_dev")).value, { words: ["app", "gym app", "fitness app"] });
  const attached = await store.attach(SERVICES);
  assert.deepEqual(attached.find((entry) => entry.id === "app_dev").words, ["app", "gym app", "fitness app"]);
  assert.equal(attached.find((entry) => entry.id === "website_uiux").words, undefined);

  state = await store.save(service, "app\nwellness app", { userId: "admin-1" });
  assert.deepEqual(state.words, ["app", "wellness app"]);
  assert.equal(state.history.length, 1, "the words it replaced are in History");
  assert.match(state.history[0].summary, /^3 words: app, gym app, fitness app/);

  state = await store.restore(service, state.history[0].id, { userId: "admin-1" });
  assert.deepEqual(state.words, ["app", "gym app", "fitness app"], "Restore puts the copy back");
  assert.equal(state.history.length, 2, "and keeps the words it replaced");

  state = await store.save(service, "", { userId: "admin-1" });
  assert.equal(state.isDefault, true, "an empty box goes back to the built-in words");
  assert.deepEqual(state.words, builtInServiceWords(service));
  assert.equal((await store.attach(SERVICES)).find((entry) => entry.id === "app_dev").words, undefined);

  const broken = createServiceWordsStore({ prisma: { whatsAppBotSetting: { findMany: async () => { throw new Error("db down"); } } }, cacheMs: 0, logger: quiet });
  assert.deepEqual(await broken.savedMap(), {}, "a failed read never breaks a chat: the built-in words");
});

test("1: admin API: GET lists every service, PUT saves, POST restore; an unknown service is a 404", async () => {
  const db = fakeSettingsDb();
  const catalog = [
    { slug: "app_dev", name: "Mobile App Development", active: true },
    { slug: "website_uiux", name: "Website Development", active: true },
  ];
  const prisma = {
    ...db,
    service: {
      findMany: async () => catalog,
      findUnique: async ({ where }) => catalog.find((service) => service.slug === where.slug) || null,
    },
  };
  const store = createServiceWordsStore({ prisma, cacheMs: 0, logger: quiet });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: "admin-1", role: "ADMIN" };
    next();
  });
  app.use("/service-words", createAdminServiceWordsRouter({ getStore: () => store, getPrisma: async () => prisma }));
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${server.address().port}/service-words`;
  const json = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  try {
    let body = await (await fetch(base)).json();
    assert.equal(body.data.services.length, 2);
    assert.equal(body.data.services[0].isDefault, true);
    assert.ok(body.data.services[0].words.includes("app"), "seeded with the built-in words");

    body = await (await fetch(`${base}/app_dev`)).json();
    assert.equal(body.data.isDefault, true);
    assert.equal(body.data.name, "Mobile App Development");

    let response = await fetch(`${base}/app_dev`, json("PUT", { words: "app\ngym app" }));
    body = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(body.data.words, ["app", "gym app"]);
    response = await fetch(`${base}/app_dev`, json("PUT", { words: ["app", "fitness app"] }));
    body = await response.json();
    assert.equal(body.data.history.length, 1);

    response = await fetch(`${base}/app_dev/restore`, json("POST", { versionId: body.data.history[0].id }));
    body = await response.json();
    assert.deepEqual(body.data.words, ["app", "gym app"]);

    response = await fetch(`${base}/nope_service`, json("PUT", { words: ["x y"] }));
    assert.equal(response.status, 404);
    response = await fetch(`${base}/app_dev`, json("PUT", { words: { bad: true } }));
    assert.equal(response.status, 400);
  } finally {
    server.close();
  }
});

// ------------------------------------------------------------------ 2. Android, iPhone or both
test("2: what the client said decides the platform; the AI's own guess does not", () => {
  const cases = {
    "I need an app for my gym": null,
    "Android app for my gym": "android",
    "only for iPhone": "iphone",
    "Both Android and iOS": "both",
    "android aur iphone dono": "both",
    "dono": "both",
    "दोनों": "both",
    "Flutter app": "both",
    "android ya iphone, pata nahi": null,
    "website aur app dono chahiye": null,
  };
  for (const [text, platform] of Object.entries(cases)) assert.equal(platformFromText(text), platform, text);
  assert.equal(platformOfDraft({ seed: "app for my gym", flow: { answers: { platforms: { a: "Both Android and iOS", auto: true } } } }), null, "an answer the bot filled in itself is not the client's");
  assert.equal(platformOfDraft({ seed: "app for my gym", flow: { answers: { platforms: { a: "Android only" } } }, platform: "both" }), "android", "their words win over an older tap");
  assert.equal(platformOfDraft({ seed: "app for my gym", platform: "iphone" }), "iphone");
  assert.equal(isAppWork({ serviceKey: "app_dev" }), true);
  assert.equal(isAppWork({ serviceKey: "website_uiux", row: { service: "website" } }), false);

  // The row of the choice, among the service's own rows (also when the team renamed the rows).
  const price = priceFor(LINKED, { serviceId: "app_dev", text: "app for my gym" });
  assert.equal(platformRow(LINKED, price, "both").row.id, "app_both");
  assert.equal(platformRow(LINKED, price, "android").row.id, "app_one");
  const renamed = { linked: true, rows: [
    { id: "r1", service: "app_dev", serviceSlug: "app_dev", scenario: "Android and iOS app", low: 120000, high: 180000 },
    { id: "r2", service: "app_dev", serviceSlug: "app_dev", scenario: "Android app", low: 60000, high: 90000 },
    { id: "r3", service: "app_dev", serviceSlug: "app_dev", scenario: "iPhone app", low: 70000, high: 100000 },
  ] };
  const first = { row: renamed.rows[0], scenario: "Android and iOS app", range: { low: 120000, high: 180000 }, time: "", gstRate: 0.18 };
  assert.equal(platformRow(renamed, first, "android").row.id, "r2");
  assert.equal(platformRow(renamed, first, "iphone").row.id, "r3");
  assert.equal(platformRow(renamed, first, "both").row.id, "r1");

  const t = createTexts({}, "hinglish");
  const message = platformQuestion(t);
  assert.equal(message.interactive.body.text, "Android, iPhone ya dono? Keemat isi par depend karti hai.");
  assert.deepEqual(message.interactive.action.buttons.map((b) => b.reply.title), ["Android", "iPhone", "Dono"]);
  assert.equal(platformQuestion(createTexts({}, "hi")).interactive.action.buttons[2].reply.title, "दोनों");
  assert.equal(platformQuestion(createTexts({ "quote.ask_platform": "Which phones?" }, "en")).interactive.body.text, "Which phones?", "editable in Bot Control → Messages");
});

test("2: an app with no platform said: 'Android, iPhone or both?' first, then the price of that choice", async () => {
  // Android → the one-platform row.
  let chat = setup();
  await chat.say("I need an app for my gym so members can book classes");
  let out = await chat.say("Members book classes and pay");
  const ask = out.at(-1);
  assert.equal(bodyOf(ask), "Android, iPhone or both? The price depends on it.");
  assert.deepEqual(idsOf(ask), ["wa_plat:android", "wa_plat:iphone", "wa_plat:both"]);
  assert.equal(cardOf(out), undefined, "no price before the choice (it used to quote ₹1,42,000)");
  out = await chat.say("Android", "wa_plat:android");
  let card = cardOf(out);
  assert.match(bodyOf(card), /One platform \(Android or iPhone\)\*\nYour price: \*₹92,000\*/);
  let s = await chat.session();
  assert.equal(s.draft.platform, "android");
  assert.match(s.draft.description, /Platform: Android only$/, "the proposal says the platform");
  assert.equal(s.draft.timeline, "4 to 8 weeks");

  // Both → the Android + iPhone row and its own usual time.
  chat = setup();
  await chat.say("I need an app for my gym so members can book classes");
  await chat.say("Members book classes and pay");
  out = await chat.say("Both", "wa_plat:both");
  card = cardOf(out);
  assert.match(bodyOf(card), /Android \+ iPhone\*\nYour price: \*₹1,42,000\*/);
  s = await chat.session();
  assert.equal(s.draft.timeline, "6 to 10 weeks", "the usual time of the chosen row");

  // Typed "dono" in a Hinglish chat.
  chat = setup({ lang: "hinglish" });
  await chat.say("Mujhe gym ke liye app chahiye jisme members class book kar sake");
  out = await chat.say("Members class book karenge aur pay karenge");
  assert.equal(bodyOf(out.at(-1)), "Android, iPhone ya dono? Keemat isi par depend karti hai.");
  out = await chat.say("dono");
  assert.match(bodyOf(cardOf(out)), /₹1,42,000/);

  // Already said: never asked.
  chat = setup();
  await chat.say("I need an iPhone app for my gym so members can book classes");
  out = await chat.say("Members book classes and pay");
  assert.doesNotMatch(allText(out), /Android, iPhone or both/);
  assert.match(bodyOf(cardOf(out)), /₹92,000/);

  // A website is never asked.
  chat = setup();
  await chat.say("I need a website for my bakery so people can see the menu");
  out = await chat.say("Menu, gallery and contact");
  assert.doesNotMatch(allText(out), /Android, iPhone or both/);
});

// ------------------------------------------------------------------ 3. the budget is never asked
test("3: 'I just need to know your budget' (no question mark) is a budget ask everywhere", () => {
  const leaked = "Thanks! I just need to know your budget. Which tools do you use today?";
  assert.equal(budgetAskIn(leaked), "I just need to know your budget.", "before round 6 only the question sentence was read");
  for (const text of ["Please share your budget.", "Apna budget batayein, phir plan banaunga.", "अपना बजट बताइए।", "What range are you comfortable with?", "Let me know the budget and I'll plan it."]) {
    assert.ok(isBudgetAsk(text), text);
  }
  for (const text of ["Which tools do you use today?", "How much do you want to spend on Google ads each month?", "How many posts a month?"]) assert.equal(budgetAskIn(text), "", text);
  // A free answer to a side question keeps everything but the ask.
  assert.equal(withoutBudgetAsk("Automation saves hours every week. I just need to know your budget.\nWe use WhatsApp and email."), "Automation saves hours every week.\nWe use WhatsApp and email.");
  assert.equal(withoutBudgetAsk("The price depends on your needs and your budget."), "The price depends on your needs and your budget.", "a sentence that asks nothing stays");
  // A team question whose options are amounts is a budget question, whatever its words.
  assert.equal(isBudgetQuestion({ slug: "investment", text: "Which range works for you?", options: [{ label: "Under ₹25k" }, { label: "₹25k to ₹1L" }, { label: "Not sure" }] }), true);
  assert.equal(isBudgetQuestion({ slug: "posts", text: "Posts a month?", options: [{ label: "8 posts" }, { label: "12 posts" }] }), false);
  assert.equal(isBudgetQuestion({ slug: "ad_spend", text: "Monthly ad spend?", options: [{ label: "Under ₹10k" }, { label: "₹10k to ₹50k" }] }), false, "an ad spend may be asked");
  // The Sales Bot's checker (old engine) too.
  assert.ok(ruleProblems("Great. I just need to know your budget to plan it.", { language: "en" }).some((problem) => /budget/i.test(problem)));
});

const isPrefillCall = (args) => /fill in a questionnaire/.test(args?.messages?.[0]?.content || "");
const scriptedLlm = (steps) => {
  const calls = [];
  return {
    calls,
    complete: async (args) => {
      if (isPrefillCall(args)) return { content: JSON.stringify({ answers: {} }) };
      if (/Write the two short/.test(args.messages?.[0]?.content || "")) return { content: "{}" };
      calls.push(args);
      const step = steps[calls.length - 1];
      if (step === undefined) throw new Error(`No scripted answer for call ${calls.length}`);
      return { content: typeof step === "string" ? step : JSON.stringify(step) };
    },
  };
};

test("3: AI Automation: the AI's 'I just need to know your budget' is refused and never sent (every service: the same guard)", async () => {
  const AI_FLOW = {
    name: "AI Automation",
    questions: [
      { slug: "purpose", text: "What should the automation do?", type: "input", required: true },
      { slug: "tools", text: "Which tools do you use today?", type: "input", required: true },
      { slug: "user_budget", text: "What is your budget for AI automation?", type: "input", required: false },
    ],
  };
  const llm = scriptedLlm([
    // The leak from the saved test "Enquiry automation": a statement asking the budget next to a question.
    { answers: { purpose: "Reply to customer enquiries" }, reply: "Thanks! I just need to know your budget. Which tools do you use today?", asking: "tools", done: false },
    { answers: {}, reply: "Which tools do you use today?", asking: "tools", done: false },
  ]);
  const chat = setup({ llm, flows: { ai_automation: AI_FLOW }, content: { settings: { questions: { mode: "ai" } } } });
  const out = await chat.say("I want to automate replies to customer enquiries for my travel agency in Kochi to save time. Need it in a month.");
  assert.equal(llm.calls.length, 2, "refused once with the locked rule, then asked again");
  assert.match(llm.calls[1].messages[0].content, /never ask the budget/);
  assert.match(bodyOf(out.at(-1)), /Which tools do you use today\?/);
  assert.doesNotMatch(allText(out), /budget/i, "the budget is never asked");
});

// ------------------------------------------------------------------ 5. the first price fits the client's budget
test("5: the first price to a new client still fits the budget they name (and is the row's price when they name none)", async () => {
  let chat = setup();
  await chat.say("I need a website for my bakery so people can see the menu, budget 15000");
  let out = await chat.say("Menu, gallery and contact");
  assert.match(bodyOf(cardOf(out)), /Your price: \*₹15,000\*/, "never above the budget they named");
  chat = setup();
  await chat.say("I need a website for my bakery so people can see the menu");
  out = await chat.say("Menu, gallery and contact");
  assert.match(bodyOf(cardOf(out)), /Your price: \*₹22,500\*|Your price: \*₹22,000\*|Your price: \*₹23,000\*/, "no budget: the row's Recommended price, never a budget question");
  assert.doesNotMatch(allText(out), /budget/i);
});

// ------------------------------------------------------------------ the no-price loop
test("a chat at 'Prepare my proposal' with no price row and no timeline asks the timeline again instead of looping", async () => {
  let ticks = 0;
  // A loop breaker for the test itself: the old code went round and round inside one message.
  const now = () => {
    ticks += 1;
    if (ticks > 200000) throw new Error("the chat went round and round");
    return T0;
  };
  const chat = setup({ table: DEFAULT_PRICE_TABLE, now }); // not linked: app_dev has no price row
  await chat.say("I need an app for my gym so members can book classes");
  let out = await chat.say("Members book classes and pay"); // typed at the timeline buttons: not a timeline
  assert.ok(idsOf(out.at(-1)).includes("wa_gen"), "the summary with Prepare my proposal");
  out = await chat.say("Prepare my proposal", "wa_gen");
  assert.ok(ticks < 200000);
  assert.deepEqual(idsOf(out.at(-1)), ["wa_tl:t1", "wa_tl:t2", "wa_tl:t3"], "the timeline is asked again");
  out = await chat.say("1 month", "wa_tl:t2");
  assert.match(allText(out), /proposal/i);
});

// ------------------------------------------------------------------ R5's findings in this area
test("R5-1: words typed at the service list (instead of a tap) are kept: service, business, budget", async () => {
  // A service found in the words: the request is the seed and the description, the budget is used.
  let chat = setup();
  await chat.say("", "wa_new");
  let out = await chat.say("I need a website for my bakery so people can see the menu, budget 15000");
  let draft = (await chat.session()).draft;
  assert.equal(draft.serviceKey, "website_uiux");
  assert.match(draft.seed, /bakery/);
  assert.match(draft.description, /bakery/);
  assert.doesNotMatch(allText(out), /Describe what you need/, "not asked again");
  out = await chat.say("", "wa_tl:t2");
  assert.match(bodyOf(cardOf(out)), /Your price: \*₹15,000\*/, "the budget typed at the list");

  // "Gym Instagram, budget 8000 mahina": the gym (business type) and the budget stay in the seed.
  chat = setup();
  await chat.say("", "wa_new");
  await chat.say("Gym Instagram, budget 8000 mahina");
  draft = (await chat.session()).draft;
  assert.equal(draft.serviceKey, "social_media_marketing_organic");
  assert.equal(draft.seed, "Gym Instagram, budget 8000 mahina");

  // No service found: a real request is still kept and used when they tap a service.
  chat = setup();
  await chat.say("", "wa_new");
  out = await chat.say("Need more patients for my dental clinic in Pune, help me grow");
  assert.match(allText(out), /couldn't match/);
  out = await chat.say("", "wa_svc:website_uiux");
  draft = (await chat.session()).draft;
  assert.match(draft.description, /dental clinic/);
  assert.doesNotMatch(allText(out), /Describe what you need/);

  // A vague reply or the service's own name is not a project description.
  chat = setup();
  await chat.say("", "wa_new");
  await chat.say("not sure yet, help");
  assert.equal((await chat.session()).draft.seed, undefined);
  await chat.say("Website Development");
  draft = (await chat.session()).draft;
  assert.equal(draft.serviceKey, "website_uiux");
  assert.equal(draft.seed, undefined);
  assert.equal(draft.description, undefined);
});

test("R5-2: the Sales Bot options give the row's time in the chat's language", async () => {
  const { bodyOf: salesBody, setupSales } = await import("../sales/__tests__/flow-fakes.helper.mjs");
  const expected = { en: /Ready in about 2 to 3 weeks\./, hinglish: /Lagbhag 2 se 3 hafte mein ready\./, hi: /लगभग 2 से 3 हफ्ते में तैयार।/ };
  for (const [language, pattern] of Object.entries(expected)) {
    const s = setupSales();
    await s.say("hi");
    await s.say("Hire an expert", "wa_role:client");
    await s.say("Website", "ws_svc:website");
    await s.say("Restaurant / Cafe", "ws_biz:restaurant");
    await s.say("Take orders", "ws_ans:goal:1");
    await s.say("Yes, add these", "ws_ans:must_haves:0");
    await s.leadStore.update((await s.lead()).id, { language });
    const { out } = await s.say("Style 2", "ws_style:2");
    assert.match(salesBody(out[0]), pattern, language);
    if (language !== "en") assert.doesNotMatch(salesBody(out[0]), /weeks/, language);
  }
});
