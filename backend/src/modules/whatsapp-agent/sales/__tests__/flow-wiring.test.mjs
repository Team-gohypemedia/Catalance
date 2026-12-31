// Part F wiring: switch + allowlist, runtime from parts, scheduler, sendToLead, payloads, sender, router.
import test from "node:test";
import assert from "node:assert/strict";

import {
  HOT,
  REQUIRED_PARTS,
  buildSalesFlow,
  createSalesRuntime,
  isSalesFlowEnabled,
  loadSalesRuntime,
  salesFlowStatus,
  startSalesScheduler,
  stopSalesScheduler,
  withGuardBudget,
} from "../index.js";
import { cleanReferral, createSalesFlow, minDaysOf, reminderTime, serviceFromReferral } from "../sales-flow.js";
import { buildProposal } from "../proposal-doc.js";
import { createMemoryLeadStore } from "../lead-store.js";
import { createMemorySettingsStore } from "../settings.js";
import * as pricing from "../pricing.js";
import { toPlainText, toPlainWords } from "../../plain-words.js";
import { buildButtons, buildText } from "../../whatsapp-payloads.js";
import { createWhatsappSender } from "../../whatsapp-sender.js";
import { quiet } from "./flow-fakes.helper.mjs";

const ON = { WHATSAPP_SALES_FLOW_ENABLED: "true" };

test("isSalesFlowEnabled: off unless the switch is 'true'; allowlist by last 10 digits; status without secrets", () => {
  assert.equal(isSalesFlowEnabled("919876543210", {}), false);
  assert.equal(isSalesFlowEnabled("919876543210", { WHATSAPP_SALES_FLOW_ENABLED: "1" }), false);
  assert.equal(isSalesFlowEnabled("919876543210", ON), true);
  const listed = { ...ON, WHATSAPP_SALES_FLOW_ALLOWLIST: "+91 98765 43210; 9111111111" };
  assert.equal(isSalesFlowEnabled("919876543210", listed), true);
  assert.equal(isSalesFlowEnabled("9876543210", listed), true);
  assert.equal(isSalesFlowEnabled("919000000000", listed), false);
  assert.deepEqual(salesFlowStatus(listed), { enabled: true, allowlistSize: 2 });
  assert.deepEqual(salesFlowStatus({}), { enabled: false, allowlistSize: 0 });
});

test("with the switch off nothing loads: no runtime, no flow, no scheduler", async () => {
  assert.equal(await loadSalesRuntime(null, { source: {} }), null);
  assert.equal(await buildSalesFlow({ source: {} }), null);
  assert.deepEqual(await startSalesScheduler({ source: {} }), { started: false, reason: "off" });
});

const fakeParts = (overrides = {}) => {
  const seen = {};
  const parts = {
    leadStore: { createPrismaLeadStore: () => createMemoryLeadStore() },
    settings: { getSettingsStore: () => createMemorySettingsStore({}) },
    pricing,
    answers: null,
    language: null,
    validate: null,
    understand: { createUnderstander: (opts) => ((seen.understand = opts), { understand: async () => ({ intent: "greeting", fields: {} }) }) },
    planner: { createPlanner: (opts) => ((seen.planner = opts), { next: async () => ({ done: true }) }) },
    checker: {
      createReplyChecker: (opts) => (
        (seen.checker = opts),
        { checkText: async () => ({ ok: true }), checkMessage: async () => ({ ok: true }), guard: async (o) => ((seen.guard = o), { text: "x", by: "ai" }) }
      ),
    },
    responder: { createResponder: (opts) => ((seen.responder = opts), { answerQuestion: async () => ({ text: "x" }), describeOptions: async () => ({}) }) },
    inspiration: null,
    payments: { getPrepaymentService: () => ({ setTeamAlert: (fn) => (seen.teamAlert = fn), onPaid: () => () => {}, onFailed: () => () => {} }) },
    metaEvents: null,
    experts: null,
    handoff: { createRealNotify: () => ({}), createHandoff: () => ({ alertTeam: async (input) => (seen.alerted = input) }) },
    acceptance: { createAcceptanceHandler: (opts) => ((seen.acceptance = opts), { hire: async () => ({ ok: true }), onProposalEvent: async () => {} }) },
    followups: { createSalesScheduler: (opts) => ((seen.scheduler = opts), { planFollowUp: () => ({}), tick: async () => {} }) },
    flow: { createSalesFlow },
    ...overrides,
  };
  const importer = async (name) => {
    if (!parts[name]) throw new Error(`no ${name}`);
    return parts[name];
  };
  return { importer, seen };
};

test("createSalesRuntime: wires the parts with the hot-path timeouts; a missing required part → null (old agent)", async () => {
  const { importer, seen } = fakeParts();
  const sender = createWhatsappSender({ dryRun: true, logger: quiet });
  const rt = await createSalesRuntime({ importer, sender, notifyTemplate: async () => ({ delivered: true }), logger: quiet });
  assert.ok(rt?.flow?.handle);
  assert.equal(seen.understand.timeoutMs, HOT.llmTimeoutMs);
  assert.equal(seen.planner.timeoutMs, 4000);
  assert.equal(seen.checker.judgeTimeoutMs, 2500);
  assert.equal(seen.checker.judge, true);
  assert.equal(seen.responder.timeoutMs, 4000);
  await seen.planner.checker.guard({ timeBudgetMs: 9000 });
  assert.deepEqual([seen.guard.timeBudgetMs, seen.guard.attemptTimeoutMs], [6000, 4000], "B's guard capped to the hot-path budget");
  // the late-bound sendToLead given to acceptance/scheduler reaches the flow
  assert.deepEqual(await seen.acceptance.sendToLead({ phone: null }, []), { sent: false, via: "none" });
  assert.equal(typeof seen.teamAlert, "function");
  await seen.teamAlert({ subject: "x" });
  assert.deepEqual(seen.alerted, { subject: "x" });
  // per-turn flow with another sender
  assert.ok(rt.createFlow({ sender }).handle);

  for (const name of REQUIRED_PARTS) {
    const broken = fakeParts({ [name]: null });
    assert.equal(await createSalesRuntime({ importer: broken.importer, sender, logger: quiet }), null, `${name} missing`);
  }
});

test("withGuardBudget keeps shorter budgets and caps longer ones", async () => {
  const calls = [];
  const checker = withGuardBudget({ guard: async (o) => calls.push(o), checkText: () => 1 });
  await checker.guard({ timeBudgetMs: 3000, attemptTimeoutMs: 1000, maxAttempts: 2 });
  await checker.guard({});
  assert.deepEqual(calls[0], { timeBudgetMs: 3000, attemptTimeoutMs: 1000, maxAttempts: 2 });
  assert.deepEqual(calls[1], { timeBudgetMs: 6000, attemptTimeoutMs: 4000 });
  assert.equal(checker.checkText(), 1);
});

test("startSalesScheduler: hooks, payments.onPaid/onFailed → flow, two unref'd intervals without overlap; idempotent", async () => {
  stopSalesScheduler();
  const hooks = new Map();
  const intervals = [];
  const timers = {
    setInterval: (fn, ms) => {
      const timer = { fn, ms, unrefed: false, unref() { this.unrefed = true; } };
      intervals.push(timer);
      return timer;
    },
    clearInterval: (timer) => (timer.cleared = true),
    setTimeout,
    clearTimeout,
  };
  const subs = { paid: [], failed: [] };
  let tickRuns = 0;
  let release;
  const rt = {
    acceptance: { onProposalEvent: async (e) => hooks.set("acc-called", e) },
    payments: {
      onProposalEvent: async (e) => hooks.set("pay-called", e),
      onPaid: (fn) => (subs.paid.push(fn), () => {}),
      onFailed: (fn) => (subs.failed.push(fn), () => {}),
      pollOpen: async () => 0,
    },
    scheduler: {
      tick: () => {
        tickRuns += 1;
        return new Promise((resolve) => (release = resolve));
      },
    },
    flow: { onPaid: async (e) => hooks.set("paid", e), onFailed: async (e) => hooks.set("failed", e) },
  };
  const registerHook = (name, fn) => hooks.set(name, fn);
  const first = await startSalesScheduler({ source: ON, runtime: rt, registerHook, timers, logger: quiet });
  assert.equal(first.started, true);
  assert.deepEqual(first.hooks, ["whatsapp-sales-acceptance", "whatsapp-sales-prepayment"]);
  assert.deepEqual(intervals.map((t) => t.ms), [300000, 20000]);
  assert.ok(intervals.every((t) => t.unrefed));
  assert.equal((await startSalesScheduler({ source: ON, runtime: rt, registerHook, timers, logger: quiet })).already, true);
  assert.equal(intervals.length, 2);

  await hooks.get("whatsapp-sales-acceptance")({ type: "proposal.status_changed", toStatus: "QUOTED" });
  assert.equal(hooks.get("acc-called").toStatus, "QUOTED");
  await hooks.get("whatsapp-sales-prepayment")({ toStatus: "ACCEPTED" });
  assert.equal(hooks.get("pay-called").toStatus, "ACCEPTED");
  await subs.paid[0]({ prepayment: { id: "pp1" } });
  await subs.failed[0]({ prepayment: { id: "pp2" } });
  await new Promise((r) => setImmediate(r));
  assert.equal(hooks.get("paid").prepayment.id, "pp1");
  assert.equal(hooks.get("failed").prepayment.id, "pp2");

  // no overlap: a second tick while the first runs is skipped
  intervals[0].fn();
  intervals[0].fn();
  await new Promise((r) => setImmediate(r));
  assert.equal(tickRuns, 1);
  release();
  await new Promise((r) => setImmediate(r));
  intervals[0].fn();
  await new Promise((r) => setImmediate(r));
  assert.equal(tickRuns, 2);
  release();

  stopSalesScheduler();
  assert.ok(intervals.every((t) => t.cleared));
});

const outsideFlow = ({ send = null, now = () => Date.UTC(2026, 11, 23, 6, 30) } = {}) => {
  const leadStore = createMemoryLeadStore({ now });
  const sent = [];
  const templates = [];
  const sender = { send: send || (async (to, message) => (sent.push({ to, message }), { ok: true })) };
  const flow = createSalesFlow({
    leadStore,
    settings: createMemorySettingsStore({ followups: { templateName: "sales_followup" } }),
    pricing,
    sender,
    notifyTemplate: async (args) => (templates.push(args), { delivered: true }),
    frontendUrl: "https://catalance.test",
    now,
    logger: quiet,
  });
  return { flow, leadStore, sent, templates };
};

test("sendToLead: in the 24 h window as messages; outside it the template (plain absolute link, name override); 131047 → template", async () => {
  const at = Date.UTC(2026, 11, 23, 6, 30);
  let t = outsideFlow();
  let lead = await t.leadStore.ensure("919876543210", {});
  lead = await t.leadStore.update(lead.id, { lastInboundAt: new Date(at - 3600000) });
  const message = buildText("hello");
  assert.deepEqual(await t.flow.sendToLead(lead, [message], { template: { title: "T", message: "M", link: "/client/proposal?projectId=p1" } }), { sent: true, via: "session" });
  assert.equal(t.sent.length, 1);
  assert.ok((await t.leadStore.getById(lead.id)).lastOutboundAt);
  assert.equal(String((await t.leadStore.getById(lead.id)).lastInboundAt), String(new Date(at - 3600000)), "lastInboundAt untouched");

  t = outsideFlow();
  lead = await t.leadStore.ensure("919876543210", { displayName: "Priya" });
  lead = await t.leadStore.update(lead.id, { lastInboundAt: new Date(at - 30 * 3600000) });
  assert.deepEqual(await t.flow.sendToLead(lead, [message], { template: { title: "T", message: "M", link: "/client/proposal?projectId=p1" } }), { sent: true, via: "template" });
  assert.equal(t.sent.length, 0);
  assert.equal(t.templates[0].link, "https://catalance.test/client/proposal?projectId=p1");
  assert.equal(t.templates[0].overrideTemplateName, "sales_followup");
  await t.flow.sendToLead(lead, [], { template: { title: "T", message: "M", link: null, name: "custom_tpl" } });
  assert.equal(t.templates[1].link, null);
  assert.equal(t.templates[1].overrideTemplateName, "custom_tpl");

  t = outsideFlow({ send: async () => ({ ok: false, code: 131047, error: "window" }) });
  lead = await t.leadStore.ensure("919876543210", {});
  lead = await t.leadStore.update(lead.id, { lastInboundAt: new Date(at - 3600000) });
  assert.equal((await t.flow.sendToLead(lead, [message], { template: { title: "T", message: "M" } })).via, "template");
  assert.deepEqual(await t.flow.sendToLead({ phone: null }, [message]), { sent: false, via: "none" });
});

test("helpers: referral, ad service, reminder times in IST, minimum days", () => {
  assert.equal(cleanReferral(null), null);
  assert.deepEqual(cleanReferral({ source_url: "https://fb.me/x", ctwa_clid: "c1", junk: "x", headline: "" }), { source_url: "https://fb.me/x", ctwa_clid: "c1" });
  assert.equal(serviceFromReferral({ headline: "Start selling online with your own Shopify store" }), "store");
  assert.equal(serviceFromReferral({ body: "Rank on Google with local SEO" }), "seo");
  assert.equal(serviceFromReferral({ headline: "Professional website for your clinic" }), "website");
  assert.equal(serviceFromReferral({ headline: "Hello" }), null);
  const noonIst = Date.UTC(2026, 11, 23, 6, 30);
  assert.equal(reminderTime("evening", noonIst).toISOString(), "2026-12-23T13:30:00.000Z");
  assert.equal(reminderTime("tomorrow", noonIst).toISOString(), "2026-12-24T04:30:00.000Z");
  const lateIst = Date.UTC(2026, 11, 23, 16, 0); // 21:30 IST
  assert.equal(reminderTime("evening", lateIst).toISOString(), "2026-12-24T04:30:00.000Z");
  assert.equal(minDaysOf("5 to 7 days"), 5);
  assert.equal(minDaysOf("2 to 3 weeks"), 14);
  assert.equal(minDaysOf("Results in 2 to 3 months"), 60);
  assert.equal(minDaysOf(""), null);
});

test("proposal-doc: title, business, included list, price + GST, 20/40/40 table, refund line, time; budget = chosen price", () => {
  const options = { rowId: "web_business", scenario: "Business website, 5 to 8 pages", time: "2 to 3 weeks", unit: "one_time", basic: { price: 12000 }, recommended: { price: 18000 }, gstRate: 0.18 };
  const brief = { services: ["website"], business: "restaurant", businessText: "cafe", businessName: "Brew Point", city: "Delhi", recommendation: { accepted: true, items: ["menu", "WhatsApp orders"] } };
  const { title, markdown, draft } = buildProposal({
    brief,
    options,
    chosenOption: "recommended",
    amount: 18000,
    clientName: "Priya Sharma",
    includes: { basic: "menu, WhatsApp", recommended: "all that + online orders" },
    installments: pricing.installments,
  });
  assert.equal(title, "Website Development for Brew Point", "no dash in the title");
  assert.match(markdown, /\*\*Client Name:\*\* Priya Sharma/);
  assert.match(markdown, /\*\*Business Name:\*\* Brew Point/);
  assert.match(markdown, /- menu, WhatsApp, online orders/);
  assert.match(markdown, /₹18,000/);
  assert.match(markdown, /Plus 18% GST \(₹3,240\), so ₹21,240 in total\./);
  assert.match(markdown, /\| 1 \(20%\) \| To start \| ₹3,600 \| ₹648 \| ₹4,248 \|/);
  assert.doesNotMatch(markdown, /20% back|don't like the design/);
  // No plan of its own: the website default's words (service-payment-plan.js WEBSITE_PAYMENT_PLAN).
  assert.match(markdown, /Pay in 3 parts, each \+ 18% GST: 20% to start, 40% after the design is approved and 40% before going live\./);
  assert.match(markdown, /\| 2 \(40%\) \| After the design is approved \|/);
  assert.match(markdown, /\| 3 \(40%\) \| Before going live \| ₹7,200 \| ₹1,296 \| ₹8,496 \|/);
  assert.doesNotMatch(markdown, /phase 4/i);
  // Any other service: the default plan (40% after phase 2, 40% after phase 3).
  const seo = buildProposal({ brief: { services: ["seo"], business: "restaurant" }, options: { ...options, rowId: "seo_local" }, chosenOption: "basic", amount: 10000 }).markdown;
  assert.match(seo, /Pay in 3 parts, each \+ 18% GST: 20% to start, 40% after phase 2 \(the first half of the work\) is approved and 40% after phase 3, before the final handover\./);
  assert.match(seo, /\| 3 \(40%\) \| After phase 3, before the final handover \|/);
  assert.match(markdown, /If we can't assign an expert within 48 hours, you get a full refund\./);
  assert.match(markdown, /- Free changes in each phase until you approve it\./); // round 4: no limit by default
  assert.match(markdown, /- Your own project manager keeps the work on track and sends you daily updates\./);
  assert.match(buildProposal({ brief, options, chosenOption: "basic", amount: 12000, rounds: 5 }).markdown, /Up to 5 rounds of changes in each phase, free\./);
  assert.match(markdown, /2 to 3 weeks/);
  assert.doesNotMatch(markdown, /freelancer/i);
  assert.equal(draft.budget, 18000);
  assert.equal(draft.serviceKey, "website_uiux");
});

test("plain-words: URLs inside body text are never rewritten; words around them still are", () => {
  const text = "Join as a freelancer here: https://catalance.in/signin/phone?role=freelancer&redirect=/freelancer/onboarding thanks";
  assert.equal(toPlainText(text), "Join as an expert here: https://catalance.in/signin/phone?role=freelancer&redirect=/freelancer/onboarding thanks");
  assert.equal(toPlainText("See www.freelancer.com or ask a freelancer"), "See www.freelancer.com or ask an expert");
  assert.equal(toPlainText("Find freelancers"), "Find experts");
  const out = toPlainWords(buildText(text));
  assert.match(out.text.body, /role=freelancer&redirect=\/freelancer\/onboarding/);
});

test("buildButtons: optional image header (https link) wins over a text header; without it nothing changes", () => {
  const withImage = buildButtons({ body: "Asha", buttons: [{ id: "ws_req:1", title: "Send request" }], header: "x", image: "https://cdn.example/a.jpg" });
  assert.deepEqual(withImage.interactive.header, { type: "image", image: { link: "https://cdn.example/a.jpg" } });
  const objectImage = buildButtons({ body: "Asha", buttons: [{ id: "a", title: "A" }], image: { link: "https://cdn.example/b.jpg" } });
  assert.equal(objectImage.interactive.header.image.link, "https://cdn.example/b.jpg");
  const plain = buildButtons({ body: "Asha", buttons: [{ id: "a", title: "A" }] });
  assert.equal(plain.interactive.header, undefined);
  const insecure = buildButtons({ body: "Asha", buttons: [{ id: "a", title: "A" }], image: "http://cdn.example/a.jpg" });
  assert.equal(insecure.interactive.header, undefined);
});

test("sender.typing: dry run records; no id → error; real call posts the read + typing payload; never throws", async () => {
  const dry = createWhatsappSender({ dryRun: true, logger: quiet });
  assert.deepEqual(await dry.typing("wamid.1"), { ok: true, dryRun: true });
  assert.deepEqual(dry.typings, ["wamid.1"]);
  assert.deepEqual(await dry.typing(""), { ok: false, error: "no_message_id" });
  const calls = [];
  const live = createWhatsappSender({
    logger: quiet,
    config: { phoneNumberId: "123", accessToken: "token", graphVersion: "v21.0" },
    fetchImpl: async (url, init) => (calls.push({ url, body: JSON.parse(init.body) }), { ok: true, json: async () => ({}) }),
  });
  assert.deepEqual(await live.typing("wamid.2"), { ok: true });
  assert.equal(calls[0].url, "https://graph.facebook.com/v21.0/123/messages");
  assert.deepEqual(calls[0].body, { messaging_product: "whatsapp", status: "read", message_id: "wamid.2", typing_indicator: { type: "text" } });
  const broken = createWhatsappSender({ logger: quiet, config: { phoneNumberId: "1", accessToken: "t", graphVersion: "v21.0" }, fetchImpl: async () => { throw new Error("down"); } });
  assert.equal((await broken.typing("w")).ok, false);
});

test("router: lazy mounts answer 503 when a part can't load, and pass through when it can", async () => {
  const { lazyRouter } = await import("../../router.js");
  const failing = lazyRouter(async () => {
    throw new Error("missing");
  }, "x");
  const res = { statusCode: 200, headersSent: false, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  const origError = console.error;
  console.error = () => {};
  failing({}, res, () => {});
  await new Promise((r) => setTimeout(r, 5));
  console.error = origError;
  assert.equal(res.statusCode, 503);
  let hit = false;
  const ok = lazyRouter(async () => (req, r, next) => ((hit = true), next()), "y");
  await new Promise((resolve) => ok({}, {}, resolve));
  assert.equal(hit, true);
});
