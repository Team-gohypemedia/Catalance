// Admin control "Link each service to its price rows" (30 Dec review): a price row names its service in
// Admin → Services by id, so a renamed service or one with a new slug ("Mobile App Development",
// app_dev) gets its prices, and a new service works with prices without any code.
// Fakes only: no database, no network, no AI.

import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { createAgent } from "../agent.js";
import { createSessionStore } from "../session-store.js";
import { createWhatsappSender } from "../whatsapp-sender.js";
import { buildText } from "../whatsapp-payloads.js";
import { DEFAULT_PRICE_TABLE, priceFacts, priceFor, rowFor } from "../pricing-answers.js";
import { codeFromSlug, describePriceLinks, legacyCodeForSlug, legacySlugsForCode, linkPriceTable, prepareRowsForSave } from "../price-links.js";
import { createMemorySettingsStore, validateSetting } from "../sales/settings.js";
import { createSalesAdminRouter } from "../sales/admin-router.js";

const quiet = { info() {}, warn() {}, error() {}, log() {} };
const PHONE = "919876543210";

// Admin → Services as on the team's server: the old App Development is off, a new one is on.
const SERVICES = [
  { id: "svc_web", slug: "website_uiux", name: "Website Development", active: true },
  { id: "svc_app_old", slug: "app_development", name: "App Development (Android / iOS / Cross-Platform)", active: false },
  { id: "svc_app", slug: "app_dev", name: "Mobile App Development", active: true },
  { id: "svc_seo", slug: "seo", name: "SEO / GMB", active: true },
  { id: "svc_interior", slug: "interior-design", name: "Interior Design", active: true },
  { id: "svc_voice", slug: "voice_agent", name: "Voice Agent", active: true },
];
const rowsOf = (table) => table.rows;
const withLinks = (rows, links) => rows.map((row) => (links[row.id] ? { ...row, serviceId: links[row.id] } : row));
/** The built-in table with the app rows linked to Mobile App Development and two rows for a new service. */
const adminTable = () => ({
  ...DEFAULT_PRICE_TABLE,
  rows: [
    ...withLinks(DEFAULT_PRICE_TABLE.rows, { app_one: "svc_app", app_both: "svc_app" }),
    { id: "interior_room", service: "interior_design", serviceId: "svc_interior", scenario: "One room design", low: 20000, high: 40000, unit: "one_time", time: "1 to 2 weeks" },
    { id: "interior_home", service: "interior_design", serviceId: "svc_interior", scenario: "Full home design", low: 60000, high: 120000, unit: "one_time", time: "3 to 5 weeks" },
  ],
});

// ------------------------------------------------------------------ the links
test("links: old codes map to the old slugs; a row with a service id is linked by it, a deleted service is 'missing'", () => {
  assert.deepEqual(legacySlugsForCode("app"), ["app_development"]);
  assert.deepEqual(legacySlugsForCode("store"), ["website_uiux"]);
  assert.equal(legacyCodeForSlug("website_uiux"), "website");
  assert.equal(legacyCodeForSlug("app_dev"), null, "a new slug has no old code");
  assert.equal(codeFromSlug("interior-design"), "interior_design");

  const linked = linkPriceTable(adminTable(), SERVICES);
  assert.equal(linked.linked, true);
  const byId = Object.fromEntries(rowsOf(linked).map((row) => [row.id, row]));
  assert.equal(byId.app_one.serviceSlug, "app_dev");
  assert.equal(byId.app_one.linkedBy, "id");
  assert.equal(byId.web_business.serviceSlug, "website_uiux");
  assert.equal(byId.web_business.linkedBy, "code", "an older row is linked by its old code until it is saved with a service");
  assert.equal(byId.store_basic.serviceSlug, "website_uiux");
  assert.equal(byId.brand_logo.serviceSlug, null, "no Branding service here: linked to nothing");
  assert.equal(byId.interior_room.serviceSlug, "interior-design");

  const gone = linkPriceTable({ ...DEFAULT_PRICE_TABLE, rows: [{ ...DEFAULT_PRICE_TABLE.rows[0], serviceId: "svc_deleted" }] }, SERVICES);
  assert.equal(gone.rows[0].serviceSlug, null);
  assert.equal(gone.rows[0].linkedBy, "missing");

  const table = adminTable();
  assert.equal(linkPriceTable(table, []), table, "services unreadable: the table as it is (the old codes)");
});

test("links: the admin's view lists every service with its rows and warns about active services without one", () => {
  const view = describePriceLinks(adminTable(), SERVICES);
  assert.equal(view.available, true);
  const count = Object.fromEntries(view.services.map((service) => [service.slug, service.rows]));
  assert.equal(count.app_dev, 2);
  assert.equal(count.app_development, 0);
  assert.equal(count["interior-design"], 2);
  assert.ok(count.website_uiux >= 9, "website, store and fix rows");
  assert.deepEqual(view.missing.map((service) => service.slug), ["voice_agent"], "only active services; the old App Development is off");
  assert.equal(view.rows.app_one.linkedBy, "id");
  const unlinked = Object.fromEntries(view.unlinked.map((entry) => [entry.rowId, entry]));
  assert.equal(unlinked.web_business.suggestedServiceId, "svc_web");
  assert.equal(unlinked.brand_logo.suggestedServiceId, null);
  assert.equal(unlinked.app_one, undefined);

  const before = describePriceLinks(DEFAULT_PRICE_TABLE, SERVICES);
  assert.ok(before.missing.some((service) => service.slug === "app_dev"), "before linking: Mobile App Development has no row (the bug)");
  assert.equal(before.rows.app_both.serviceId, "svc_app_old", "the old code alone: the switched-off App Development");
});

test("links: once the team moves one app row to Mobile App Development, the other old app row follows it (its old service is off)", () => {
  const oneMoved = { ...DEFAULT_PRICE_TABLE, rows: withLinks(DEFAULT_PRICE_TABLE.rows, { app_one: "svc_app" }) };
  const view = describePriceLinks(oneMoved, SERVICES);
  assert.equal(view.rows.app_both.linkedBy, "code");
  assert.equal(view.rows.app_both.serviceId, "svc_app", "suggested: where its sibling went");
  assert.ok(!view.missing.some((service) => service.slug === "app_dev"));
  const linked = linkPriceTable(oneMoved, SERVICES);
  assert.deepEqual(
    rowsOf(linked).filter((row) => row.serviceSlug === "app_dev").map((row) => row.id).sort(),
    ["app_both", "app_one"],
    "the bot offers both app rows for app_dev",
  );
  assert.equal(rowFor(linked, { serviceId: "app_dev", text: "android and ios app" }).id, "app_both");

  // An active old service keeps its rows: moving one website row elsewhere never drags the others along.
  const webMoved = { ...DEFAULT_PRICE_TABLE, rows: withLinks(DEFAULT_PRICE_TABLE.rows, { web_business: "svc_interior" }) };
  const webView = describePriceLinks(webMoved, SERVICES);
  assert.equal(webView.rows.web_business.serviceId, "svc_interior");
  assert.equal(webView.rows.web_landing.serviceId, "svc_web");
  assert.equal(webView.rows.store_basic.serviceId, "svc_web");
});

test("links: saving fills each row's price group from its service and refuses a deleted service", () => {
  const value = {
    ...DEFAULT_PRICE_TABLE,
    rows: [
      { ...DEFAULT_PRICE_TABLE.rows.find((row) => row.id === "app_one"), serviceId: "svc_app" },
      { id: "app_mvp", service: "", serviceId: "svc_app", scenario: "MVP app", low: 40000, high: 60000, unit: "one_time" },
      { id: "voice_basic", service: "", serviceId: "svc_voice", scenario: "Voice agent for calls", low: 15000, high: 30000, unit: "one_time" },
      { id: "room", serviceId: "svc_interior", scenario: "One room", low: 20000, high: 40000, unit: "one_time", serviceSlug: "x", linkedBy: "id" },
      { ...DEFAULT_PRICE_TABLE.rows[0] },
    ],
  };
  const { value: prepared, errors } = prepareRowsForSave(value, SERVICES);
  assert.deepEqual(errors, []);
  const byId = Object.fromEntries(prepared.rows.map((row) => [row.id, row]));
  assert.equal(byId.app_one.service, "app", "a row's own group is kept");
  assert.equal(byId.app_mvp.service, "app", "a new row joins the group of its service's other rows");
  assert.equal(byId.voice_basic.service, "voice_agent", "else the old code of the service's slug");
  assert.equal(byId.room.service, "interior_design", "else the slug itself");
  assert.equal("serviceSlug" in byId.room || "linkedBy" in byId.room, false, "the bot's link fields are never stored");
  assert.equal(byId.web_landing.serviceId, undefined, "an older row stays as it is");
  assert.ok(validateSetting("price_table", prepared).ok, "the prepared table passes the setting's checks");

  const bad = prepareRowsForSave({ ...value, rows: [{ ...value.rows[0], serviceId: "svc_deleted" }] }, SERVICES);
  assert.match(bad.errors[0].message, /no longer in Admin → Services/);
  const blind = prepareRowsForSave({ ...value, rows: [value.rows[1]] }, []);
  assert.match(blind.errors[0].message, /could not be read/);
});

test("settings: a row may name any service by id and a new price group; bad ids and codes are refused", () => {
  const row = { id: "interior_room", service: "interior_design", serviceId: "svc_interior", scenario: "One room design", low: 20000, high: 40000, unit: "one_time" };
  const ok = validateSetting("price_table", { rows: [row] });
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  assert.equal(ok.value.rows[0].serviceId, "svc_interior");
  const legacy = validateSetting("price_table", { rows: [{ ...row, serviceId: undefined, service: "website" }] });
  assert.equal(legacy.ok, true);
  assert.equal("serviceId" in legacy.value.rows[0], false);
  assert.equal(validateSetting("price_table", { rows: [{ ...row, service: "Interior Design" }] }).ok, false);
  assert.equal(validateSetting("price_table", { rows: [{ ...row, serviceId: "svc <script>" }] }).ok, false);
});

// ------------------------------------------------------------------ the bot finds a service's rows
test("prices: Mobile App Development (app_dev) gets the app rows linked to it; a new service gets its own rows", () => {
  const table = linkPriceTable(adminTable(), SERVICES);
  assert.equal(rowFor(table, { serviceId: "app_dev", text: "A delivery app" }).id, "app_one", "the default app row");
  assert.equal(rowFor(table, { serviceId: "app_dev", text: "An app for Android and iPhone" }).id, "app_both", "the Sales Bot's rules still choose");
  assert.equal(rowFor(table, { serviceId: "interior-design", text: "My flat" }).id, "interior_room", "a new service: its first row");
  assert.equal(rowFor(table, { serviceId: "website_uiux", text: "An online store with Shopify" }).id, "store_basic", "website words still pick a store");
  assert.equal(rowFor(table, { serviceId: "website_uiux", text: "A site for my cafe" }).id, "web_business");
  assert.equal(rowFor(table, { serviceId: "voice_agent", text: "A voice bot" }), null, "no row: no price");
  assert.equal(rowFor(table, { serviceId: "app_development", text: "An app" }), null, "the old App Development's rows moved to the new one");

  const price = priceFor(table, { serviceId: "app_dev", text: "A delivery app" });
  assert.equal(price.scenario, "One platform (Android or iPhone)");
  assert.match(priceFacts(table, { serviceId: "interior-design" }).split("\n")[1], /One room design/, "its own rows first in the AI's price list");

  // Without the links (services unreadable): the old codes, as before.
  assert.equal(rowFor(DEFAULT_PRICE_TABLE, { serviceId: "app_development", text: "An app" }).id, "app_one");
  assert.equal(rowFor(DEFAULT_PRICE_TABLE, { serviceId: "app_dev", text: "An app" }), null, "the bug the links fix");
});

// ------------------------------------------------------------------ the live chat, end to end
const bodyOf = (entry) => entry.message.interactive?.body?.text ?? entry.message.text?.body ?? "";
const buttonsOf = (entry) => (entry.message.interactive?.action?.buttons || []).map((b) => b.reply);
const buttonIds = (entry) => buttonsOf(entry).map((b) => b.id);
const allText = (out) => out.map(bodyOf).join("\n---\n");
// Round 4 (B1): the one price with [Accept ₹X] (no two-option card).
const cardOf = (out) => out.find((entry) => buttonIds(entry).some((id) => id.startsWith("wa_accept:")));

const makePlatform = () => {
  const box = { user: { id: "c1", fullName: "Priya Shah", role: "CLIENT", roles: ["CLIENT"], phone: PHONE, email: "p@x.in" }, projects: new Map(), calls: [] };
  return {
    box,
    listServices: async () => SERVICES.filter((service) => service.active).map(({ slug, name }) => ({ id: slug, name })),
    getServiceFlow: async () => null,
    findUserByPhone: async () => box.user,
    getUser: async () => box.user,
    hasRecentAdminReply: async () => false,
    notifyAdminsOfHandoff: async () => 1,
    listClientProjects: async () => [],
    listProjectProposals: async () => [],
    getProject: async (id) => box.projects.get(id) || null,
    generateProposalMarkdown: async ({ draft }) => ({ markdown: `# ${draft.title}\n\n## Overview\n${draft.description}` }),
    createProjectFromDraft: async ({ user: owner, draft, status }) => {
      const project = { id: `proj_${box.projects.size + 1}`, ownerId: owner.id, title: draft.title, budget: draft.budget, status: status || "OPEN" };
      box.projects.set(project.id, project);
      return project;
    },
    updateProjectFromDraft: async ({ projectId }) => ({ id: projectId }),
    setProjectBudget: async ({ projectId, amount }) => {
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
      await input.turn.reply(buildText(`${input.payBody}\n\n[PAY LINK]`));
      return { ok: true, linkSent: true };
    },
    resendPayLink: async () => true,
    talkToHuman: async () => true,
  };
};

const setup = (table) => {
  const store = createSessionStore({ forceMemory: true, logger: quiet });
  const sender = createWhatsappSender({ dryRun: true, logger: quiet });
  const platform = makePlatform();
  const salesFlow = makeSales();
  const agent = createAgent({
    platform,
    store,
    sender,
    llm: null,
    frontendUrl: "https://catalance.test",
    jwtSecret: "s".repeat(40),
    logger: quiet,
    now: () => Date.UTC(2026, 11, 30, 6, 0),
    brain: { getLive: async () => null },
    getPriceTable: async () => table,
    salesFlow,
    isSalesFlowEnabled: () => true,
  });
  const say = async (text, buttonId = null) => {
    const before = sender.outbox.length;
    await agent.handleMessage({ phone: PHONE, text, buttonId, senderName: "Priya Shah" });
    return sender.outbox.slice(before);
  };
  return { say, platform, salesFlow };
};

const toProposal = async (run, slug, need) => {
  await run.say("", "wa_new");
  await run.say("", `wa_svc:${slug}`);
  await run.say(need);
  const summary = await run.say("", "wa_tl:t2");
  return { summary, card: summary };
};

test("live: a Mobile App Development (app_dev) price: one price with [Accept ₹X], then the 20% payment link", async () => {
  const run = setup(linkPriceTable(adminTable(), SERVICES));
  const { summary: asked } = await toProposal(run, "app_dev", "A food delivery app for my restaurant with live order tracking and payments");
  // round 6 (R4): an app price waits for "Android, iPhone or both?" when the client did not say.
  assert.match(allText(asked), /Android, iPhone or both\?/);
  const summary = await run.say("", "wa_plat:android");
  const card = summary;
  assert.doesNotMatch(allText(summary), /To be discussed/);
  const text = allText(card);
  assert.match(text, /Your price: \*₹\d[\d,]*\* \+ 18% GST/);
  assert.doesNotMatch(text, /Recommended|Smaller start/);
  const price = cardOf(card);
  assert.ok(price, "the card with the one price");
  const accept = buttonIds(price)[0];
  assert.match(accept, /^wa_accept:\d+$/);
  assert.deepEqual(buttonIds(price).slice(1), ["wa_new", "wa_human"]);

  const out = await run.say("", accept);
  assert.equal(run.salesFlow.calls.start.length, 1, "the payment step starts");
  const start = run.salesFlow.calls.start[0];
  assert.equal(start.salesKey, "app", "the app rows' group, though app_dev is not in the old code list");
  assert.ok(start.amount > 0);
  assert.match(start.payBody, /pay the 20% advance: \*₹[\d,]+\* \(with GST\)/);
  assert.match(allText(out), /\[PAY LINK\]/);
});

test("live: a new service with rows of its own is priced without any code; one without rows says the budget is to be discussed", async () => {
  const run = setup(linkPriceTable(adminTable(), SERVICES));
  const { card } = await toProposal(run, "interior-design", "Interior design for my 2 bedroom flat in Pune, modern look");
  const text = allText(card);
  assert.match(text, /Your price: \*₹\d[\d,]*\* \+ 18% GST/);
  assert.ok(cardOf(card));
  await run.say("", buttonIds(cardOf(card))[0]);
  assert.equal(run.salesFlow.calls.start.length, 1);
  assert.equal(run.salesFlow.calls.start[0].salesKey, null, "a new group: the Sales Bot treats it as 'something else'");

  const bare = setup(linkPriceTable(adminTable(), SERVICES));
  const unpriced = await toProposal(bare, "voice_agent", "A voice agent that answers calls for my clinic and books appointments");
  assert.match(allText(unpriced.summary), /To be discussed/);
  assert.equal(cardOf(unpriced.card), undefined, "no price, no Accept");
});

// ------------------------------------------------------------------ admin API
const startApp = async ({ settings = createMemorySettingsStore(), services = SERVICES } = {}) => {
  const app = express();
  const fakeAuth = (req, _res, next) => ((req.user = { id: "admin1", role: "ADMIN" }), next());
  const versions = { save: async () => "v1", list: async () => [], get: async () => null };
  app.use("/admin", createSalesAdminRouter({ getPrisma: async () => ({ whatsAppLead: {} }), getSettings: () => settings, auth: [fakeAuth], versions, getServices: async () => services }));
  app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ message: error.message }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/admin`;
  const call = async (method, path, body) => {
    const res = await fetch(`${base}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  return { call, close: () => new Promise((resolve) => server.close(resolve)) };
};

test("admin API: the price table comes with its links; saving a row for a new service fills its group; a deleted service is refused", async () => {
  const settings = createMemorySettingsStore();
  const app = await startApp({ settings });
  try {
    const first = await app.call("GET", "/settings");
    assert.equal(first.status, 200);
    const links = first.json.data.priceLinks;
    assert.equal(links.available, true);
    assert.ok(links.missing.some((service) => service.slug === "app_dev"), "the warning: Mobile App Development has no price row");

    const table = first.json.data.settings.price_table;
    const rows = [
      ...table.rows.map((row) => (row.id === "app_one" || row.id === "app_both" ? { ...row, serviceId: "svc_app" } : row)),
      { id: "voice_basic", service: "", serviceId: "svc_voice", scenario: "Voice agent for calls", low: 15000, high: 30000, unit: "one_time", time: "1 to 2 weeks" },
    ];
    const saved = await app.call("PUT", "/settings/price_table", { value: { ...table, rows } });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    const byId = Object.fromEntries(saved.json.data.value.rows.map((row) => [row.id, row]));
    assert.equal(byId.app_one.serviceId, "svc_app");
    assert.equal(byId.voice_basic.service, "voice_agent");
    assert.ok(saved.json.data.preview.voice_basic.basic > 0, "the bot's offer for the new row");
    assert.equal(saved.json.data.priceLinks.missing.some((service) => service.slug === "app_dev" || service.slug === "voice_agent"), false);
    assert.equal((await settings.get("price_table")).rows.find((row) => row.id === "voice_basic").serviceId, "svc_voice");

    const refused = await app.call("PUT", "/settings/price_table", { value: { ...table, rows: [{ ...rows[0], serviceId: "svc_deleted" }] } });
    assert.equal(refused.status, 400);
    assert.match(refused.json.errors[0].message, /no longer in Admin → Services/);
  } finally {
    await app.close();
  }
});
