// Round 4 (B1): one price, Accept, then the proposal and the pay link; Bot Control → Sales flow.
// Fakes only: no database, no network, no AI. Phone numbers and names are made up.

import test from "node:test";
import assert from "node:assert/strict";

import { brandFromText, createAgent, isPlaceholderText, titleFromMarkdown, withoutPlaceholders, namedWorkTitle } from "../agent.js";
import { createSessionStore } from "../session-store.js";
import { createWhatsappSender } from "../whatsapp-sender.js";
import { buildText } from "../whatsapp-payloads.js";
import { DEFAULT_PRICE_TABLE } from "../pricing-answers.js";
import { budgetFromText, chooseQuote, isPriceHighText, sameKeyWord, singleIncludes, smallerOffer, smallWordsOf } from "../quote.js";
import { DEFAULT_SALES_FLOW, activeSalesSteps, flowStepText, validateSalesFlow, saveSalesFlow, readSalesFlow, clearSalesFlowCache, SALES_FLOW_KEY } from "../sales-flow-settings.js";

const quiet = { info() {}, warn() {}, error() {}, log() {} };
const PHONE = "919000000001";
const T0 = Date.UTC(2026, 11, 31, 6, 0);
const CLIENT = { id: "c1", fullName: "Test Client", role: "CLIENT", roles: ["CLIENT"], phone: PHONE, email: "client@example.com" };
const SERVICES = [
  { id: "website_uiux", name: "Web Development" },
  { id: "paid_advertising_performance", name: "Paid Ads" },
];

const bodyOf = (entry) => entry.message.interactive?.body?.text ?? entry.message.text?.body ?? "";
const buttonsOf = (entry) => (entry.message.interactive?.action?.buttons || []).map((b) => b.reply);
const buttonIds = (entry) => buttonsOf(entry).map((b) => b.id);
const allText = (out) => out.map(bodyOf).join("\n---\n");
const cardOf = (out) => out.find((entry) => buttonIds(entry).length);

const makePlatform = () => {
  const box = { user: { ...CLIENT }, projects: new Map(), calls: [] };
  return {
    box,
    listServices: async () => SERVICES.map((service) => ({ ...service })),
    getServiceFlow: async () => null,
    findUserByPhone: async () => box.user,
    getUser: async () => box.user,
    hasRecentAdminReply: async () => false,
    notifyAdminsOfHandoff: async () => 1,
    listClientProjects: async () => [],
    listProjectProposals: async () => [],
    getProject: async (id) => box.projects.get(id) || null,
    // A writer that forgets the name: the bot must never keep a "(Brand Name)".
    generateProposalMarkdown: async ({ draft }) => ({ markdown: `# (Brand Name) ${draft.serviceName}\n\nBusiness Name: (Brand Name)\n\n## Overview\n${draft.description}` }),
    createProjectFromDraft: async ({ user: owner, draft, markdown, status }) => {
      box.calls.push(["create", { draft: { ...draft }, markdown, status }]);
      const project = { id: `proj_${box.projects.size + 1}`, ownerId: owner.id, title: draft.title, budget: draft.budget, status: status || "OPEN" };
      box.projects.set(project.id, project);
      return project;
    },
    updateProjectFromDraft: async ({ projectId, draft, markdown }) => {
      box.calls.push(["update", { projectId, draft: { ...draft }, markdown }]);
      return { id: projectId };
    },
    setProjectBudget: async ({ projectId, amount }) => {
      box.calls.push(["budget", { projectId, amount }]);
      box.projects.get(projectId).budget = amount;
      return { id: projectId, budget: amount };
    },
    matchFreelancers: async () => [],
  };
};

const makeSales = () => {
  const calls = { start: [] };
  return {
    calls,
    handle: async (turn) => {
      await turn.reply(buildText("[SALES]"));
      return true;
    },
    getLead: async () => null,
    noteInbound: async () => {},
    startFromProposal: async (input) => {
      calls.start.push(input);
      await input.turn.reply(buildText(`${input.payBody}\n\n[PAY LINK: ${input.payButton || "default button"}]`));
      return { ok: true, linkSent: true };
    },
    resendPayLink: async () => true,
    talkToHuman: async () => true,
  };
};

const setup = ({ flow = null, lang = null, salesFlow = makeSales() } = {}) => {
  const store = createSessionStore({ forceMemory: true, logger: quiet });
  const sender = createWhatsappSender({ dryRun: true, logger: quiet });
  const platform = makePlatform();
  const funnel = [];
  const agent = createAgent({
    platform,
    store,
    sender,
    llm: null,
    frontendUrl: "https://catalance.test",
    jwtSecret: "s".repeat(40),
    logger: quiet,
    now: () => T0,
    brain: { getLive: async () => null },
    getPriceTable: async () => DEFAULT_PRICE_TABLE,
    ...(flow ? { getSalesFlow: async () => flow } : {}),
    ...(salesFlow ? { salesFlow, isSalesFlowEnabled: () => true } : {}),
    recordFunnelStep: async (event) => funnel.push(event),
  });
  const transcript = [];
  const say = async (text, buttonId = null) => {
    if (lang && !transcript.length) {
      const session = await store.load(PHONE);
      session.state = { ...(session.state || {}), lang };
      await store.save(session);
    }
    transcript.push(`CLIENT: ${buttonId ? `[taps ${buttonId}] ` : ""}${text}`);
    const before = sender.outbox.length;
    await agent.handleMessage({ phone: PHONE, text, buttonId, senderName: "Test Client" });
    const out = sender.outbox.slice(before);
    for (const entry of out) {
      const titles = buttonsOf(entry).map((b) => `[${b.title}]`).join(" ");
      transcript.push(`BOT: ${bodyOf(entry)}${titles ? `\n     ${titles}` : ""}`);
    }
    return out;
  };
  return { say, store, platform, salesFlow, funnel, transcript, session: () => store.load(PHONE) };
};

// ------------------------------------------------------------------ quote.js (pure)
test("quote: one price from the row (Recommended), small words → Basic, a budget keeps it lower, below the lowest row → budget_low", () => {
  const table = DEFAULT_PRICE_TABLE;
  const row = (id) => table.rows.find((entry) => entry.id === id);
  const plain = chooseQuote({ table, row: row("web_business"), budget: null, texts: ["a website for my cafe"] });
  assert.equal(plain.reason, "default");
  assert.equal(plain.scope, "recommended");
  assert.ok(plain.amount > row("web_business").low && plain.amount <= row("web_business").high);

  const fits = chooseQuote({ table, row: row("web_business"), budget: 15000, texts: [""] });
  assert.equal(fits.amount, 15000, "never above the client's budget");
  assert.equal(fits.reason, "budget");

  const low = chooseQuote({ table, row: row("web_business"), budget: 3000, texts: [""] });
  assert.equal(low.budgetLow, true);
  assert.ok(low.amount >= 3000);

  const own = { ...row("social_monthly"), smallWords: ["just reels"] };
  assert.deepEqual(smallWordsOf(own), ["just reels"], "the admin's words win");
  assert.ok(smallWordsOf(row("social_monthly")).length > 0, "built-in words when the admin set none");
  const small = chooseQuote({ table, row: own, budget: null, texts: ["just reels for my gym"] });
  assert.equal(small.scope, "basic", "the admin's small words → the row's Basic price");
  assert.equal(small.reason, "small");
});

test("quote: 'the price is high' in English, Hinglish and Hindi; a budget needs a money word; key words dedupe the list", () => {
  for (const text of ["too expensive", "price is high", "bahut mehenga hai", "price zyada hai", "कीमत ज्यादा है"]) assert.equal(isPriceHighText(text), true, text);
  for (const text of ["ok", "accept", "5 pages", "high quality please"]) assert.equal(isPriceHighText(text), false, text);
  assert.equal(budgetFromText("bakery website, budget 5000"), 5000);
  assert.equal(budgetFromText("15k tak"), 15000);
  assert.equal(budgetFromText("5 pages and a contact form"), null, "a count is not a budget");
  assert.equal(sameKeyWord("Online payments", "Payment gateway"), true);
  const list = singleIncludes({ base: ["Payment gateway", "Product pages", "Order updates"], features: ["online payments", "delivery slots"], max: 8 });
  assert.deepEqual(list, ["online payments", "delivery slots", "Product pages", "Order updates"], "every named feature first, no duplicates");
});

test("quote: the smaller offer is the row's Basic price, else a cheaper row's", () => {
  const table = DEFAULT_PRICE_TABLE;
  const row = table.rows.find((entry) => entry.id === "store_basic");
  const quote = chooseQuote({ table, row, budget: null, texts: [""] });
  const smaller = smallerOffer({ table, quote: { ...quote, row } });
  assert.ok(smaller && smaller.amount < quote.amount);
});

// ------------------------------------------------------------------ the Sales flow setting
test("sales flow: defaults, the rules (questions/payment not both off, accept after price, payment last), texts by language", () => {
  assert.deepEqual(activeSalesSteps(DEFAULT_SALES_FLOW), ["price", "accept", "proposal", "payment"], "the steps after the questions");
  const bad = validateSalesFlow({
    steps: [
      { key: "questions", enabled: false },
      { key: "price", enabled: true },
      { key: "accept", enabled: true },
      { key: "proposal", enabled: true },
      { key: "payment", enabled: false },
    ],
  });
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join("\n"), /Questions and Payment link can't both be off/);
  const order = validateSalesFlow({ steps: ["questions", "accept", "price", "proposal", "payment"].map((key) => ({ key, enabled: true })) });
  assert.equal(order.ok, false, "Accept before the price");
  const placeholders = validateSalesFlow({ steps: DEFAULT_SALES_FLOW.steps.map((step) => (step.key === "accept" ? { ...step, button: { en: "Take {nope}", hinglish: "" } } : step)) });
  assert.equal(placeholders.ok, false, "an unknown placeholder");
  const own = validateSalesFlow({ steps: DEFAULT_SALES_FLOW.steps.map((step) => (step.key === "accept" ? { ...step, button: { en: "Yes, {price}", hinglish: "Haan, {price}" } } : step)) });
  assert.equal(own.ok, true, own.errors?.join("\n"));
  assert.equal(flowStepText(own.value, "accept", "button", "hinglish"), "Haan, {price}");
  assert.equal(flowStepText(own.value, "accept", "button", "hi"), "", "Hindi: the Messages text in Hindi, never the English words");
});

test("sales flow: save keeps a copy for History first; read never throws and falls back to the built-in flow", async () => {
  const rows = new Map();
  const prisma = {
    whatsAppBotSetting: {
      findUnique: async ({ where }) => (rows.has(where.key) ? { key: where.key, value: rows.get(where.key) } : null),
      upsert: async ({ where, create, update }) => {
        rows.set(where.key, (rows.has(where.key) ? update : create).value);
        return { key: where.key };
      },
    },
  };
  const saved = [];
  const versions = { save: async (entry) => saved.push(entry) };
  clearSalesFlowCache();
  const value = { steps: DEFAULT_SALES_FLOW.steps.map((step) => (step.key === "payment" ? { ...step, enabled: false } : step)) };
  await saveSalesFlow({ prisma, value, userId: "admin_1", versions });
  assert.equal(saved.length, 1, "the copy before the change");
  assert.deepEqual(activeSalesSteps(rows.get(SALES_FLOW_KEY)), ["price", "accept", "proposal"]);
  clearSalesFlowCache();
  assert.deepEqual(activeSalesSteps(await readSalesFlow({ prisma, fresh: true })), ["price", "accept", "proposal"]);
  const broken = { whatsAppBotSetting: { findUnique: async () => { throw new Error("db down"); } } };
  clearSalesFlowCache();
  assert.deepEqual(activeSalesSteps(await readSalesFlow({ prisma: broken, fresh: true })), activeSalesSteps(DEFAULT_SALES_FLOW));
});

// ------------------------------------------------------------------ no placeholders
test("placeholders: '(Brand Name)' is never a title or left in the proposal; business type + service instead", () => {
  assert.equal(isPlaceholderText("(Brand Name)"), true);
  assert.equal(isPlaceholderText("[Business Name] website"), true);
  assert.equal(isPlaceholderText("Sweet Crumbs"), false);
  assert.equal(titleFromMarkdown("# (Brand Name) Website\n\nBusiness Name: (Brand Name)"), null);
  const fixed = withoutPlaceholders("# (Brand Name) Website\n\nBusiness Name: (Brand Name)\n\nFor [Your Business].", "Bakery website");
  assert.doesNotMatch(fixed, /\(Brand Name\)|\[Your Business\]/);
  assert.match(fixed, /Bakery website/);
  assert.equal(namedWorkTitle({ serviceKey: "website_uiux", serviceName: "Web Development", description: "Bakery ke liye website chahiye" }), "Bakery website");
  assert.equal(brandFromText("Meta ads for my clothing brand Rang Rasiya in Jaipur, all India"), "Rang Rasiya");
  assert.equal(brandFromText("a cafe called Brew Point"), "Brew Point");
  assert.equal(brandFromText("a website for my bakery"), null);
});

// ------------------------------------------------------------------ the two report chats
test("chat: 'bakery website, budget 5000' in Hinglish → one price (never above the budget words), Accept → proposal + pay link", async () => {
  const run = setup({ lang: "hinglish" });
  await run.say("", "wa_new");
  await run.say("", "wa_svc:website_uiux");
  await run.say("Bakery ke liye website chahiye, menu aur WhatsApp order ke saath. Budget 5000 hai");
  const price = await run.say("", "wa_tl:t2");
  const card = cardOf(price);
  assert.equal(price.length, 1, "one message");
  assert.match(bodyOf(card), /Aapki keemat: \*₹5,000\* \+ 18% GST/);
  assert.match(buttonIds(card)[0], /^wa_accept:5000$/);
  assert.doesNotMatch(allText(price), /Recommended|Smaller start|Chhoti shuruaat/);
  const out = await run.say("", buttonIds(card)[0]);
  assert.equal(run.salesFlow.calls.start.length, 1);
  assert.equal(run.salesFlow.calls.start[0].amount, 5000);
  const created = run.platform.box.calls.find((c) => c[0] === "create")[1];
  assert.match(created.markdown, /### ₹5,000 \+ 18% GST/);
  assert.doesNotMatch(created.markdown, /\(Brand Name\)/);
  assert.equal(created.draft.budget, 5000);
  assert.match(allText(out), /PAY LINK/);
  assert.equal(run.funnel.find((event) => event.step === "option_picked").data.option, "accepted");
  console.log(`\n--- Hinglish bakery chat ---\n${run.transcript.join("\n")}\n`);
});

test("chat: 'Meta ads for my clothing brand Rang Rasiya in Jaipur, all India, more online orders' → one price, Accept → pay link", async () => {
  const run = setup();
  await run.say("", "wa_new");
  await run.say("", "wa_svc:paid_advertising_performance");
  const asked = await run.say("Meta ads for my clothing brand Rang Rasiya in Jaipur, all India, more online orders");
  const price = buttonIds(cardOf(asked) || { message: {} }).some((id) => id.startsWith("wa_tl:")) ? await run.say("", "wa_tl:t2") : asked;
  const card = cardOf(price);
  assert.match(bodyOf(card), /Your price: \*₹[\d,]+ a month\* \+ 18% GST/);
  assert.match(buttonIds(card)[0], /^wa_accept:\d+$/);
  await run.say("", buttonIds(card)[0]);
  const start = run.salesFlow.calls.start[0];
  assert.ok(start.amount > 0);
  assert.match(start.payBody, /Your price: \*₹[\d,]+ a month\* \+ 18% GST\./);
  assert.match(start.payBody, /pay the \d+% advance: \*₹[\d,]+\* \(with GST\)/);
  const created = run.platform.box.calls.find((c) => c[0] === "create")[1];
  // round 6 (R5): the title is the business name with the service (Messages → labels.project_title), the heading too.
  assert.match(created.markdown, /^# Paid Ads for Rang Rasiya$/m, "the brand name, never '(Brand Name)'");
  assert.equal(created.draft.title, "Paid Ads for Rang Rasiya");
  console.log(`\n--- English Meta ads chat ---\n${run.transcript.join("\n")}\n`);
});

// ------------------------------------------------------------------ the Sales flow order
test("sales flow order: payment off → the proposal card with View proposal; proposal before Accept → the proposal, then Accept, then the pay link; the admin's own words", async () => {
  const noPay = setup({ flow: { steps: DEFAULT_SALES_FLOW.steps.map((step) => (step.key === "payment" ? { ...step, enabled: false } : step)) } });
  await noPay.say("", "wa_new");
  await noPay.say("", "wa_svc:website_uiux");
  await noPay.say("A website for my cafe with a menu");
  const price = await noPay.say("", "wa_tl:t2");
  const out = await noPay.say("", buttonIds(cardOf(price))[0]);
  assert.equal(noPay.salesFlow.calls.start.length, 0, "no pay link");
  assert.deepEqual(buttonIds(cardOf(out)), ["wa_site:project:proj_1", "wa_edit:proj_1", "wa_human"]);

  const order = ["questions", "price", "proposal", "accept", "payment"];
  const button = { en: "Yes, go {price}", hinglish: "" };
  const custom = setup({ flow: { steps: order.map((key) => ({ ...DEFAULT_SALES_FLOW.steps.find((step) => step.key === key), ...(key === "accept" ? { button } : {}), ...(key === "payment" ? { button: { en: "Pay {amount}", hinglish: "" } } : {}) })) } });
  await custom.say("", "wa_new");
  await custom.say("", "wa_svc:website_uiux");
  await custom.say("A website for my cafe with a menu");
  const first = await custom.say("", "wa_tl:t2");
  assert.equal(custom.platform.box.calls.filter((c) => c[0] === "create").length, 1, "the proposal before Accept");
  const accept = first.find((entry) => buttonIds(entry).some((id) => id.startsWith("wa_accept:")));
  assert.ok(accept, "then Accept");
  assert.match(buttonsOf(accept)[0].title, /^Yes, go ₹[\d,]+$/, "the admin's button words");
  await custom.say("", buttonIds(accept)[0]);
  assert.equal(custom.salesFlow.calls.start.length, 1);
  assert.equal(custom.salesFlow.calls.start[0].payButton, "Pay {amount}", "the pay button words go to the Sales Bot");
});

// ------------------------------------------------------------------ the admin API (Bot Control → Sales flow)
test("sales flow admin API: read with the bot's own texts, save (400 with the reasons), History and Restore, Reset", async () => {
  const { default: express } = await import("express");
  const { createSalesFlowRouter } = await import("../sales-flow-router.js");
  const rows = new Map();
  const prisma = {
    whatsAppBotSetting: {
      findUnique: async ({ where }) => (rows.has(where.key) ? { key: where.key, value: rows.get(where.key) } : null),
      upsert: async ({ where, create, update }) => {
        rows.set(where.key, (rows.has(where.key) ? update : create).value);
        return { key: where.key };
      },
    },
  };
  const saved = [];
  const versions = {
    save: async (entry) => {
      saved.push({ id: `v${saved.length + 1}`, createdAt: new Date(T0).toISOString(), ...entry });
      return `v${saved.length}`;
    },
    list: async () => [...saved].reverse(),
    get: async (id) => saved.find((entry) => entry.id === id) || null,
  };
  const app = express();
  app.use("/flow", createSalesFlowRouter({ getPrisma: async () => prisma, versions, auth: [(req, _res, next) => ((req.user = { id: "admin_1" }), next())] }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/flow`;
  const call = async (method, path, body) => {
    const res = await fetch(`${base}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  try {
    clearSalesFlowCache();
    let r = await call("GET", "/");
    assert.equal(r.status, 200);
    assert.deepEqual(activeSalesSteps(r.json.data.flow), ["price", "accept", "proposal", "payment"]);
    assert.equal(r.json.data.builtIn["quote.btn_accept"].en, "Accept {price}");
    assert.ok(r.json.data.steps.find((step) => step.key === "accept").fields.button);

    r = await call("PUT", "/", { value: { steps: ["questions", "price", "accept", "proposal", "payment"].map((key) => ({ key, enabled: key !== "questions" && key !== "payment" })) } });
    assert.equal(r.status, 400);
    assert.match(r.json.errors.join("\n"), /can't both be off/);

    const value = { steps: DEFAULT_SALES_FLOW.steps.map((step) => (step.key === "accept" ? { ...step, button: { en: "Yes, {price}", hinglish: "Haan, {price}" } } : step)) };
    r = await call("PUT", "/", { value });
    assert.equal(r.status, 200);
    assert.equal(flowStepText(r.json.data.flow, "accept", "button", "en"), "Yes, {price}");
    r = await call("GET", "/versions");
    assert.equal(r.json.data.versions.length, 1, "the copy before the change");
    r = await call("POST", `/versions/${r.json.data.versions[0].id}/restore`);
    assert.equal(r.status, 200);
    assert.equal(flowStepText(r.json.data.flow, "accept", "button", "en"), "", "back to the built-in words");
    r = await call("POST", "/reset");
    assert.equal(r.status, 200);
    assert.equal(saved.length, 3);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
