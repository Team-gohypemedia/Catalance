// Admin controls, round 2 (senior's doc "Admin Controls Needed", 28 Dec 2026): templates (9), alert
// routing (10), price table undo (14), takeover (15), funnel (16), {plan} per service, the Bot Control
// contract (trackStep / noteClientMessage) and the payment reminder. Fakes only: no DB, WhatsApp or Meta.
// Run from backend/: node --test src/modules/whatsapp-agent/sales/__tests__/admin-controls-round2.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import {
  TEMPLATE_KINDS,
  checkTemplatePicks,
  describeTemplate,
  fetchApprovedTemplates,
  followUpKind,
  followUpTemplateKind,
  pickedTemplate,
  templateComponents,
  templateValuesFor,
} from "../wa-templates.js";
import { DEFAULT_SETTINGS, createMemorySettingsStore, validateSetting } from "../settings.js";
import { createHandoff } from "../handoff.js";
import { createMemoryLeadStore } from "../lead-store.js";
import { createSalesFlow } from "../sales-flow.js";
import { createSalesScheduler } from "../followups.js";
import { createSalesAdminRouter } from "../admin-router.js";
import { createPrepaymentService } from "../payments.js";
import { advanceFor, planFor, planText } from "../options-api.js";
import { DEFAULT_PAYMENT_PLAN, WEBSITE_PAYMENT_PLAN, describePaymentPlan } from "../../../projects/service-payment-plan.js";
import { buildProposal } from "../proposal-doc.js";
import { BTN, buttonId } from "../constants.js";
import * as pricing from "../pricing.js";
import * as answers from "../answers.js";
import * as language from "../language.js";
import * as validate from "../validate.js";
import { createClock, createFakePrisma, createFakeRazorpay, createFakeSettings, silentLogger } from "./payments-fakes.helper.mjs";

const quiet = { info() {}, warn() {}, error() {} };
const HOUR = 3600 * 1000;
const IST = (iso) => new Date(`${iso}+05:30`);
const flush = async (times = 5) => {
  for (let i = 0; i < times; i += 1) await new Promise((resolve) => setImmediate(resolve));
};
const bodyOf = (message) => message?.interactive?.body?.text || message?.text?.body || "";
const buttonIdsOf = (message) => (message?.interactive?.action?.buttons || []).map((b) => b.reply.id);

const PLAN_30_70 = Object.freeze({
  parts: [
    { percentage: 30, dueAfterCompletedPhases: 0, label: { en: "to start" } },
    { percentage: 70, dueAfterCompletedPhases: 3, label: { en: "before going live" } },
  ],
});
const PLAN_30_20_50 = Object.freeze({
  parts: [
    { percentage: 30, dueAfterCompletedPhases: 0, label: { en: "to start" } },
    { percentage: 20, dueAfterCompletedPhases: 2, label: { en: "after the design" } },
    { percentage: 50, dueAfterCompletedPhases: 3, label: { en: "before going live" } },
  ],
});

// ------------------------------------------------------------------ Control 9: templates

const TEMPLATE = {
  name: "quiet_price_v1",
  language: "en",
  status: "APPROVED",
  category: "MARKETING",
  components: [
    { type: "BODY", text: "Hi {{1}}, {{2}}: {{3}}" },
    { type: "BUTTONS", buttons: [{ type: "URL", text: "Open", url: "https://catalance.in/{{1}}" }] },
  ],
};

test("templates: what each {{n}} gets, warnings, unusable shapes, the follow-up kind of a stage", () => {
  const described = describeTemplate(TEMPLATE);
  assert.deepEqual(described.fills, [
    { param: "{{1}}", gets: "the client's first name" },
    { param: "{{2}}", gets: "the title" },
    { param: "{{3}}", gets: "the message" },
  ]);
  assert.equal(described.usable, true);
  assert.ok(described.warnings.some((w) => /link button/.test(w)));
  const two = describeTemplate({ ...TEMPLATE, components: [{ type: "BODY", text: "Hi {{1}}, {{2}}" }] });
  assert.ok(two.warnings.some((w) => /the message is left out/.test(w)));
  const media = describeTemplate({ ...TEMPLATE, components: [{ type: "HEADER", format: "IMAGE" }, { type: "BODY", text: "{{1}}" }] });
  assert.equal(media.usable, false);
  const four = describeTemplate({ ...TEMPLATE, components: [{ type: "BODY", text: "{{1}} {{2}} {{3}} {{4}}" }] });
  assert.equal(four.usable, false);
  // Round 4: one kind per follow-up number (+ expert accepted, the team's pay link); the older quiet_* picks stay readable.
  assert.deepEqual(TEMPLATE_KINDS, ["followup_1", "followup_2", "followup_3", "expert_accepted", "payment_reminder", "quiet_price", "quiet_proposal"]);
  assert.deepEqual([1, 2, 3, 4].map(followUpTemplateKind), ["followup_1", "followup_2", "followup_3", null]);
  assert.equal(followUpKind("options"), "quiet_price");
  assert.equal(followUpKind("name"), "quiet_proposal");
  assert.equal(followUpKind("proposal"), "quiet_proposal");
  assert.equal(followUpKind("paid"), null);
});

test("templates (round 4): what goes into {{1}} {{2}} {{3}} for each kind, before a template is picked", () => {
  const words = { "sales.tpl_followup_title": "Your plan", "sales.followup_2": "Hi! Just checking in.", "sales.tpl_accepted_title": "Good news", "sales.accepted_one": "An expert accepted." };
  const text = (key) => words[key] || "";
  const second = templateValuesFor("followup_2", text);
  assert.deepEqual(second.map((v) => v.param), ["{{1}}", "{{2}}", "{{3}}"]);
  assert.equal(second[0].gets, "the client's first name");
  assert.match(second[1].gets, /sales\.tpl_followup_title/);
  assert.equal(second[1].example, "Your plan");
  assert.match(second[2].gets, /sales\.followup_2/);
  assert.equal(second[2].example, "Hi! Just checking in.");
  assert.equal(templateValuesFor("expert_accepted", text)[2].example, "An expert accepted.");
  assert.equal(templateValuesFor("payment_reminder", text)[1].example, "Payment link", "the team's pay link has a fixed title");
  assert.equal(templateValuesFor("followup_3", () => { throw new Error("down"); })[2].example, "", "never throws");
});

test("templates (round 4): a pick with too many values, a media header or Meta not having it is refused with a clear error", () => {
  const catalog = {
    ok: true,
    templates: [
      { ...TEMPLATE, name: "followup_ok", language: "en_US" },
      { ...TEMPLATE, name: "four_values", language: "en", components: [{ type: "BODY", text: "{{1}} {{2}} {{3}} {{4}}" }] },
      { ...TEMPLATE, name: "with_image", language: "en", components: [{ type: "HEADER", format: "IMAGE" }, { type: "BODY", text: "{{1}}" }] },
    ],
  };
  const good = checkTemplatePicks({ followup_1: { name: "followup_ok", language: "en_US", bodyParams: 1 } }, { catalog });
  assert.equal(good.ok, true);
  assert.equal(good.templates.followup_1.bodyParams, 3, "Meta's real number of values is saved");
  assert.equal(good.templates.followup_1.button, "url");

  const four = checkTemplatePicks({ followup_2: { name: "four_values", language: "en" } }, { catalog });
  assert.equal(four.ok, false);
  assert.equal(four.errors[0].path, "templates.followup_2");
  assert.match(four.errors[0].message, /Follow-up 2: "four_values" needs 4 values, but this message fills only 3/);
  assert.match(checkTemplatePicks({ followup_3: { name: "with_image", language: "en" } }, { catalog }).errors[0].message, /picture, video/);
  assert.match(checkTemplatePicks({ followup_1: { name: "gone_one", language: "en" } }, { catalog }).errors[0].message, /not in WhatsApp's approved list/);

  // Without Meta's list the saved shape is checked; an unchanged older pick is never refused; clearing is fine.
  assert.equal(checkTemplatePicks({ followup_1: { name: "manual", language: "en", bodyParams: 5 } }).ok, false);
  const kept = checkTemplatePicks({ quiet_price: { name: "manual", language: "en", bodyParams: 5 } }, { catalog, current: { quiet_price: { name: "manual", language: "en" } } });
  assert.equal(kept.ok, true);
  assert.deepEqual(checkTemplatePicks({ followup_1: { name: "", language: "" } }).templates.followup_1, { name: "", language: "" });
});

test("templates: the admin's pick → components in order (header title, body values, url button path)", () => {
  const followups = { templates: { quiet_price: { name: "quiet_price_v1", language: "en_US", bodyParams: 2, header: "text", button: "url", buttonIndex: 0 } } };
  const picked = pickedTemplate(followups, "quiet_price");
  assert.equal(picked.name, "quiet_price_v1");
  assert.equal(picked.language, "en_US");
  assert.equal(pickedTemplate(followups, "quiet_proposal"), null, "no pick = the default template");
  assert.equal(pickedTemplate({ templates: { quiet_price: { name: "x", language: "en", header: "media" } } }, "quiet_price"), null);
  const components = templateComponents({ shape: picked.shape, firstName: "Priya", title: "Your plan", message: "Shall we go on?", link: "https://catalance.in/client/proposal?projectId=p1" });
  assert.deepEqual(components, [
    { type: "header", parameters: [{ type: "text", text: "Your plan" }] },
    { type: "body", parameters: [{ type: "text", text: "Priya" }, { type: "text", text: "Your plan" }] },
    { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "client/proposal?projectId=p1" }] },
  ]);
  const named = templateComponents({ shape: { bodyParams: 1, paramNames: ["first_name"] }, firstName: "Priya" });
  assert.deepEqual(named[0].parameters, [{ type: "text", parameter_name: "first_name", text: "Priya" }]);
});

test("templates: Meta list (approved only, every page, bearer token) and plain reasons; never throws", async () => {
  const calls = [];
  const pages = [
    { data: [{ ...TEMPLATE, name: "zeta" }, { ...TEMPLATE, name: "draft_one", status: "PENDING" }], paging: { next: "https://graph.facebook.com/v21.0/next-page" } },
    { data: [{ ...TEMPLATE, name: "alpha" }] },
  ];
  const fetchImpl = async (url, options) => {
    calls.push({ url, auth: options.headers.Authorization });
    return { ok: true, status: 200, json: async () => pages[calls.length - 1] };
  };
  const listed = await fetchApprovedTemplates({ wabaId: "123456789", accessToken: "tok", fetchImpl });
  assert.equal(listed.ok, true);
  assert.deepEqual(listed.templates.map((t) => t.name), ["alpha", "zeta"]);
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /^https:\/\/graph\.facebook\.com\/v21\.0\/123456789\/message_templates\?status=APPROVED/);
  assert.equal(calls[0].auth, "Bearer tok");
  assert.equal((await fetchApprovedTemplates({ wabaId: "", accessToken: "tok", fetchImpl })).reason, "no_waba");
  assert.equal((await fetchApprovedTemplates({ wabaId: "12ab", accessToken: "tok", fetchImpl })).reason, "bad_waba");
  assert.equal((await fetchApprovedTemplates({ wabaId: "123456789", accessToken: "", fetchImpl })).reason, "no_token");
  const refused = await fetchApprovedTemplates({ wabaId: "123456789", accessToken: "tok", fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ error: { code: 190 } }) }) });
  assert.equal(refused.reason, "bad_token");
  assert.doesNotMatch(refused.error, /tok\b/);
  const down = await fetchApprovedTemplates({ wabaId: "123456789", accessToken: "tok", fetchImpl: async () => { throw new Error("ECONNRESET"); } });
  assert.equal(down.reason, "network");
});

test("settings: template picks, payment reminder hours and alert routes are checked and cleaned", () => {
  assert.equal(DEFAULT_SETTINGS.followups.paymentReminderHours, 24);
  const ok = validateSetting("followups", { templates: { quiet_price: { name: "quiet_price_v1", language: "en_US", bodyParams: 3 } }, paymentReminderHours: 0 });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.templates.quiet_price.name, "quiet_price_v1");
  assert.equal(ok.value.paymentReminderHours, 0);
  assert.equal(validateSetting("followups", { templates: { quiet_price: { name: "quiet_price_v1", language: "" } } }).ok, false, "a template needs its language");
  assert.equal(validateSetting("followups", { templates: { quiet_price: { name: "Bad Name", language: "en" } } }).ok, false);
  assert.equal(validateSetting("followups", { paymentReminderHours: 500 }).ok, false);
  const routes = validateSetting("talk_to_expert", { routes: { new_lead: { whatsapp: ["98765 43210", "+91 98765-43210"], emails: ["Sales@Example.com"] } } });
  assert.equal(routes.ok, true);
  assert.deepEqual(routes.value.routes.new_lead, { whatsapp: ["919876543210"], emails: ["sales@example.com"] });
  assert.deepEqual(routes.value.routes.talk, { whatsapp: [], emails: [] });
});

// ------------------------------------------------------------------ Control 10: alert routing

const makeNotify = () => {
  const sent = { whatsapp: [], email: [], admin: [] };
  return {
    sent,
    notify: {
      whatsappTemplate: async (msg) => (sent.whatsapp.push(msg), { delivered: true }),
      email: async (msg) => (sent.email.push(msg), true),
      adminHandoff: async (msg) => (sent.admin.push(msg), 1),
    },
  };
};
const talkSettings = (talk) => ({ get: async (key) => (key === "talk_to_expert" ? talk : null) });

test("alert routing: each alert type uses its own route, an empty route the shared lists; test alert is marked and masked", async () => {
  const store = createMemoryLeadStore();
  const lead = await store.ensure("919811112222", { displayName: "Priya", language: "en" });
  const { notify, sent } = makeNotify();
  const handoff = createHandoff({
    settings: talkSettings({
      number: "918447788703",
      alertWhatsapp: ["919000000001"],
      alertEmails: ["ops@example.com"],
      routes: { new_lead: { whatsapp: ["919000000002"], emails: [] }, payment_failed: { whatsapp: [], emails: ["pay@example.com"] } },
    }),
    leadStore: store,
    notify,
    frontendUrl: "https://catalance.in",
  });
  assert.equal(await handoff.alertNewLead({ lead, engine: "bot_control" }), true);
  assert.deepEqual(sent.whatsapp.map((m) => m.to), ["919000000002"]);
  assert.equal(sent.email.length, 0, "the new-lead route has numbers only");
  assert.equal(await handoff.alertPaymentFailed({ lead, prepayment: { id: "pp1", status: "EXPIRED", totalAmount: 4248, projectId: "p1" } }), true);
  assert.deepEqual(sent.email.map((m) => m.to), ["pay@example.com"]);
  assert.match(sent.email[0].text, /expired/i);
  const shared = await handoff.recipientsFor("talk");
  assert.deepEqual(shared, { whatsapp: ["919000000001"], emails: ["ops@example.com"], shared: true });

  sent.whatsapp.length = 0;
  const result = await handoff.sendTestAlert({ type: "talk" });
  assert.match(result.title, /^Test alert: /);
  assert.equal(result.shared, true);
  assert.deepEqual(sent.whatsapp.map((m) => m.to).sort(), ["918447788703", "919000000001"], "the Talk number gets the talk test too");
  assert.ok(result.results.filter((r) => r.channel === "whatsapp").every((r) => /^…\d{4}$/.test(r.to)), "numbers are masked");
  await assert.rejects(() => handoff.sendTestAlert({ type: "nope" }), (error) => error.statusCode === 400);
});

test("high value: once per project (a second project of the same lead alerts again)", async () => {
  const store = createMemoryLeadStore();
  const lead = await store.ensure("919811113333", { displayName: "Priya", language: "en" });
  const { notify, sent } = makeNotify();
  const handoff = createHandoff({ settings: null, leadStore: store, notify });
  assert.equal(await handoff.alertHighValue({ lead, project: { id: "p1" }, amount: 45000 }), true);
  assert.equal(await handoff.alertHighValue({ lead, project: { id: "p1" }, amount: 45000 }), false);
  assert.equal(await handoff.alertHighValue({ lead, project: { id: "p2" }, amount: 45000 }), true);
  assert.equal(await handoff.alertHighValue({ lead, project: { id: "p3" }, amount: 1000 }), false, "under the threshold");
  assert.equal(sent.whatsapp.length, 2);
});

// ------------------------------------------------------------------ the flow with fakes

const makeFlow = ({ settings = createMemorySettingsStore(), takenOver = new Set(), plan = null, now = () => IST("2026-12-29T12:00:00").getTime(), templateResult = { delivered: true } } = {}) => {
  const leadStore = createMemoryLeadStore({ now });
  const funnel = [];
  const alerts = { newLead: [], highValue: [], paymentFailed: [], talk: [], team: [] };
  const sent = [];
  const templates = [];
  const links = [];
  const handoff = {
    alertNewLead: async (input) => alerts.newLead.push(input),
    alertHighValue: async (input) => (alerts.highValue.push(input), true),
    alertPaymentFailed: async (input) => alerts.paymentFailed.push(input),
    alertTeam: async (input) => alerts.team.push(input),
    talkToExpert: async (input) => (alerts.talk.push(input), { url: "https://wa.me/918447788703?text=hi", outsideHours: false }),
    isBusinessHours: () => true,
  };
  const scheduler = createSalesScheduler({ prisma: null, leadStore, settings, sendToLead: async () => ({ sent: false }), now, random: () => 0.5, logger: quiet });
  const flow = createSalesFlow({
    leadStore,
    settings,
    pricing,
    answers,
    language,
    validate,
    handoff,
    scheduler,
    payments: { createLink: async (input) => (links.push(input), { shortUrl: "https://rzp.io/l/retry" }), latestForProject: async () => null },
    sender: { send: async (to, message) => (sent.push({ to, message }), { ok: true }) },
    notifyTemplate: async (args) => (templates.push(args), typeof templateResult === "function" ? templateResult(args) : templateResult),
    now,
    logger: quiet,
    recordFunnelStep: async (row) => funnel.push(row),
    isTakenOver: async (phone) => takenOver.has(phone),
    resolvePaymentPlan: plan ? async () => plan : null,
  });
  const turn = (phone, { text = "", buttonId: id = null } = {}) => {
    const out = [];
    return { out, phone, text, buttonId: id, user: null, session: { state: {} }, reply: async (message) => out.push(message) };
  };
  return { flow, leadStore, funnel, alerts, sent, templates, links, scheduler, turn, settings, now };
};

// ------------------------------------------------------------------ the Bot Control contract

test("trackStep: service picked → understand (no follow-up) + new-lead alert once; price → options; proposal → name + high value", async () => {
  const w = makeFlow();
  const phone = "919822220001";
  const first = await w.flow.trackStep({ phone, step: "service_picked", service: "website_uiux", salesKey: "website", serviceName: "Web Development", language: "en" });
  assert.equal(first.ok, true);
  assert.equal(first.stage, "understand");
  assert.equal(first.newLead, true);
  await first.done;
  assert.equal(w.alerts.newLead.length, 1);
  assert.equal(w.alerts.newLead[0].engine, "bot_control");
  let lead = await w.leadStore.get(phone);
  assert.equal(lead.brief.origin, "bot_control");
  assert.deepEqual(lead.brief.services, ["website"]);
  assert.equal(lead.nextFollowUpAt, null, "no follow-up while the agent asks its questions");

  const again = await w.flow.trackStep({ phone, step: "service_picked", salesKey: "logo" });
  await again.done;
  assert.equal(again.newLead, false);
  assert.equal(w.alerts.newLead.length, 1, "once per number");

  const price = await w.flow.trackStep({ phone, step: "price_shown", salesKey: "logo" });
  assert.equal(price.stage, "options");
  lead = await w.leadStore.get(phone);
  assert.ok(lead.nextFollowUpAt, "quiet after the price is planned");

  const proposal = await w.flow.trackStep({ phone, step: "proposal_made", salesKey: "logo", projectId: "proj_9", amount: 45000 });
  await proposal.done;
  lead = await w.leadStore.get(phone);
  assert.equal(lead.stage, "name");
  assert.equal(lead.projectId, "proj_9");
  assert.equal(lead.amount, 45000);
  assert.equal(w.alerts.highValue.length, 1);
  assert.equal(w.alerts.highValue[0].project.id, "proj_9");
  assert.deepEqual(w.funnel, [], "the agent records its own funnel steps");
  assert.equal(await w.flow.handle(w.turn(phone, { text: "hello" })), false, "the agent still answers the chat");
  assert.equal((await w.flow.trackStep({ phone, step: "nope" })).reason, "UNKNOWN_STEP");
});

test("trackStep: a paid project is never changed; a Sales Bot lead becomes a Bot Control lead; from the pay link on the stage stays", async () => {
  const w = makeFlow();
  const paid = await w.leadStore.ensure("919822220002", {});
  await w.leadStore.update(paid.id, { stage: "paid", projectId: "p_paid", brief: { services: ["website"] } });
  const result = await w.flow.trackStep({ phone: "919822220002", step: "price_shown", salesKey: "seo" });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "LATE_STAGE");
  assert.equal((await w.leadStore.get("919822220002")).stage, "paid");

  const own = await w.leadStore.ensure("919822220003", {});
  await w.leadStore.update(own.id, { stage: "business", brief: { services: ["website"] } });
  await w.flow.trackStep({ phone: "919822220003", step: "price_shown" });
  const moved = await w.leadStore.get("919822220003");
  assert.equal(moved.brief.origin, "bot_control");
  assert.equal(moved.stage, "options");
  assert.deepEqual(moved.brief.services, ["website"]);

  const atLink = await w.leadStore.ensure("919822220004", {});
  await w.leadStore.update(atLink.id, { stage: "proposal", projectId: "p_link", amount: 50000, brief: { origin: "bot_control", services: ["website"] } });
  const late = await w.flow.trackStep({ phone: "919822220004", step: "proposal_made", projectId: "p_link", amount: 50000 });
  await late.done;
  assert.equal((await w.leadStore.get("919822220004")).stage, "proposal");
  assert.equal(w.alerts.highValue.length, 1, "only the high-value alert");
  const fresh = await w.flow.trackStep({ phone: "919822220004", step: "service_picked", salesKey: "seo" });
  assert.equal(fresh.stage, "understand", "a new service pick starts a new project");
  assert.equal((await w.leadStore.get("919822220004")).projectId, null);
});

test("noteClientMessage: the client wrote → the next follow-up is planned again from now (the count goes on, never restarts)", async () => {
  let at = IST("2026-12-29T12:00:00").getTime();
  const w = makeFlow({ now: () => at });
  const phone = "919822220005";
  await w.flow.trackStep({ phone, step: "price_shown", salesKey: "website" });
  const lead = await w.leadStore.get(phone);
  await w.leadStore.update(lead.id, { followUpCount: 1, followUpStage: "options" });
  at += 2 * HOUR;
  assert.equal(await w.flow.noteClientMessage({ phone }), true);
  const after = await w.leadStore.get(phone);
  assert.equal(after.lastInboundAt.getTime(), at);
  assert.equal(after.lastOutboundAt.getTime(), at, "not read as an unanswered reply");
  assert.equal(after.followUpCount, 1);
  assert.equal(after.followUpStage, "sequence", "round 4: one sequence per lead");
  const wait = after.nextFollowUpAt.getTime() - at;
  assert.ok(wait >= 42 * HOUR && wait < 42 * HOUR + 12 * HOUR, "follow-up 2 is 42 h after this message (out of quiet hours)");
  assert.equal(await w.flow.noteClientMessage({ phone: "919800000000" }), false);
});

// ------------------------------------------------------------------ Control 16: funnel

test("funnel: Sales Bot chats record started, service_picked (+ new-lead alert) and price_shown once per project", async () => {
  const w = makeFlow();
  const phone = "919833330001";
  await w.flow.handle(w.turn(phone, { text: "hi" }));
  await w.flow.handle(w.turn(phone, { text: "Website", buttonId: buttonId(BTN.SERVICE, "website") }));
  await w.flow.handle(w.turn(phone, { text: "how much for a website" }));
  await w.flow.handle(w.turn(phone, { text: "how much for a website" }));
  await flush();
  assert.deepEqual(w.funnel.map((row) => [row.step, row.engine, row.service]), [
    ["started", "sales_bot", null],
    ["service_picked", "sales_bot", "website"],
    ["price_shown", "sales_bot", "website"],
  ]);
  assert.equal(w.alerts.newLead.length, 1);
  assert.equal(w.alerts.newLead[0].engine, "sales_bot");
  assert.ok(w.funnel.every((row) => !("name" in (row.data || {})) && !("phone" in (row.data || {}))), "no personal details in data");
});

test("funnel: talk_to_human once per project for a lead, every time without one; paid once per prepayment, engine = origin", async () => {
  const w = makeFlow();
  await w.flow.talkToHuman(w.turn("919833330002"), {});
  await w.flow.talkToHuman(w.turn("919833330002"), {});
  await flush();
  assert.deepEqual(w.funnel.map((row) => [row.step, row.engine]), [["talk_to_human", "bot_control"], ["talk_to_human", "bot_control"]]);

  w.funnel.length = 0;
  const lead = await w.leadStore.ensure("919833330003", { language: "en" });
  await w.leadStore.update(lead.id, { stage: "proposal", projectId: "p_bc", amount: 20000, brief: { origin: "bot_control", services: ["website"] } });
  await w.flow.talkToHuman(w.turn("919833330003"), {});
  await w.flow.talkToHuman(w.turn("919833330003"), {});
  await w.flow.onPaid({ prepayment: { id: "pp_1", projectId: "p_bc" }, lead: { id: lead.id } });
  await w.flow.onPaid({ prepayment: { id: "pp_1", projectId: "p_bc" }, lead: { id: lead.id } });
  await flush();
  assert.deepEqual(w.funnel.map((row) => [row.step, row.engine, row.service]), [
    ["talk_to_human", "bot_control", "website"],
    ["paid", "bot_control", "website"],
  ]);
});

// ------------------------------------------------------------------ Control 15: takeover

test("takeover: nothing goes out of turn (dropped, reason taken_over); the payment confirmation still does", async () => {
  const takenOver = new Set(["919844440001"]);
  const w = makeFlow({ takenOver });
  const lead = await w.leadStore.ensure("919844440001", { language: "en" });
  await w.leadStore.update(lead.id, { stage: "proposal", projectId: "p1", amount: 20000, lastInboundAt: new Date(w.now() - HOUR), brief: { services: ["website"] } });
  const current = await w.leadStore.get("919844440001");
  const result = await w.flow.sendToLead(current, [{ type: "text", text: { body: "Hi!" } }], { template: { title: "Hi", message: "Hi!" } });
  assert.deepEqual(result, { sent: false, via: "none", reason: "taken_over" });
  assert.equal(w.sent.length + w.templates.length, 0);

  const failed = await w.flow.onFailed({ prepayment: { id: "pp_f", projectId: "p1", status: "EXPIRED" }, lead: { id: lead.id } });
  assert.equal(failed.reason, "taken_over");
  assert.equal(w.links.length, 0, "no new link while the team has the chat");
  assert.equal(w.alerts.paymentFailed.length, 1, "the team still gets the payment failed alert");
  await w.flow.onFailed({ prepayment: { id: "pp_f", projectId: "p1", status: "EXPIRED" }, lead: { id: lead.id } });
  assert.equal(w.alerts.paymentFailed.length, 1, "once per payment link");

  const paid = await w.flow.onPaid({ prepayment: { id: "pp_ok", projectId: "p1" }, lead: { id: lead.id } });
  assert.equal(paid.sent, true);
  assert.equal(w.sent.length, 1, "the client paid: the confirmation goes out");
});

test("templates in sendToLead: the kind's pick (language and shape), else followups.templateName", async () => {
  const settings = createMemorySettingsStore({
    followups: { templateName: "catalance_default", templates: { quiet_price: { name: "quiet_price_v1", language: "en_US", bodyParams: 2, header: "", button: "", buttonIndex: 0 } } },
  });
  const w = makeFlow({ settings });
  const lead = await w.leadStore.ensure("919844440002", { language: "en", displayName: "Priya" });
  const old = await w.leadStore.update(lead.id, { stage: "options", lastInboundAt: new Date(w.now() - 3 * 24 * HOUR) });
  await w.flow.sendToLead(old, [{ type: "text", text: { body: "Hi" } }], { template: { title: "Your plan", message: "Hi", kind: "quiet_price" } });
  await w.flow.sendToLead(old, [{ type: "text", text: { body: "Hi" } }], { template: { title: "Your plan", message: "Hi", kind: "quiet_proposal" } });
  assert.equal(w.templates[0].overrideTemplateName, "quiet_price_v1");
  assert.equal(w.templates[0].templateLanguage, "en_US");
  assert.equal(w.templates[0].templateShape.bodyParams, 2);
  assert.equal(w.templates[0].fallbackTemplateName, "catalance_default", "Meta refuses it → the default one");
  assert.equal(w.templates[1].overrideTemplateName, "catalance_default");
  assert.equal("templateShape" in w.templates[1], false);
});

test("templates in sendToLead (round 4): the follow-up number's pick, else the older pick by stage; a fallback is logged and the team alerted once", async () => {
  const pick = (name) => ({ name, language: "en", bodyParams: 3, header: "", button: "", buttonIndex: 0 });
  const settings = createMemorySettingsStore({
    followups: {
      templateName: "catalance_default",
      templates: { followup_2: pick("followup_two"), quiet_price: pick("quiet_price_v1"), followup_3: { ...pick("with_image"), header: "media" } },
    },
  });
  const w = makeFlow({ settings, templateResult: (args) => (args.overrideTemplateName === "followup_two" ? { delivered: true, fellBack: true, refusedCode: "132000" } : { delivered: true }) });
  const lead = await w.leadStore.ensure("919844440009", { language: "en", displayName: "Priya" });
  const old = await w.leadStore.update(lead.id, { stage: "options", lastInboundAt: new Date(w.now() - 3 * 24 * HOUR) });
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const send = (kind) => w.flow.sendToLead(old, [{ type: "text", text: { body: "Hi" } }], { template: { title: "Your plan", message: "Hi", kind, fallbackKind: "quiet_price" } });

  await send("followup_1");
  assert.equal(w.templates[0].overrideTemplateName, "quiet_price_v1", "no pick for follow-up 1 → the older pick by stage");
  await send("followup_2");
  assert.equal(w.templates[1].overrideTemplateName, "followup_two");
  await flush();
  assert.equal(w.alerts.team.length, 1, "Meta refused the pick → the default went out and the team is told");
  assert.equal(w.alerts.team[0].subject, "WhatsApp template not used");
  assert.match(w.alerts.team[0].details, /"followup_two" picked for followup 2 .*Meta refused it \(132000\)/);
  await send("followup_2");
  await flush();
  assert.equal(w.alerts.team.length, 1, "once per template every 6 hours");
  assert.equal((await w.leadStore.listEvents(lead.id, { type: "template_fallback" })).length, 2, "always logged");

  await send("followup_3");
  await flush();
  assert.equal(w.templates[3].overrideTemplateName, "catalance_default", "a pick that can't be filled is never sent");
  assert.equal(w.alerts.team.length, 2);
  assert.match(w.alerts.team[1].details, /can't fill/);
});

// ------------------------------------------------------------------ {plan} per service

test("{plan}: the project's plan, else the given one, else the default for the service; an admin text without {plan} stays", () => {
  assert.equal(planText({ language: "en", plan: PLAN_30_70 }), "Pay in 2 parts, each + 18% GST: 30% to start and 70% before going live.");
  assert.equal(planText({ language: "en", project: { paymentPlan: PLAN_30_70 }, plan: PLAN_30_20_50 }), "Pay in 2 parts, each + 18% GST: 30% to start and 70% before going live.");
  const t = (key, vars) => (key === "proposal.plan" ? `Pay in parts, each + 18% GST: ${vars.plan}.` : key);
  assert.equal(planText({ t, language: "en", serviceKey: "website" }), "Pay in parts, each + 18% GST: 20% to start, 40% after the design is approved and 40% before going live.");
  assert.match(planText({ t, language: "en", serviceKey: "seo" }), /after phase 2 \(the first half of the work\) is approved and 40% after phase 3/);
  assert.equal(planText({ t: () => "Pay 20% now.", language: "en", plan: PLAN_30_70 }), "Pay 20% now.");
  assert.equal(advanceFor({ plan: PLAN_30_70 }), 30);
  assert.equal(advanceFor({ serviceKey: "website" }), 20);
  assert.equal(planFor({ serviceKey: "website" }).parts[2].label.en, "before going live");
  const doc = buildProposal({ brief: { services: ["website"], business: "restaurant" }, options: { gstRate: 0.18 }, chosenOption: "recommended", amount: 20000, plan: planText({ plan: PLAN_30_70 }), paymentPlan: PLAN_30_70 });
  assert.match(doc.markdown, /## Payment in 2 Parts/);
  assert.match(doc.markdown, /\| 1 \(30%\) \| To start \| ₹6,000 \| ₹1,080 \| ₹7,080 \|/);
  assert.match(doc.markdown, /\| 2 \(70%\) \| Before going live \| ₹14,000 \|/);
});

test("{plan} built-in words come from the plan itself: no plan known = the service's default (never 'phase 4')", () => {
  for (const lang of ["en", "hi", "hinglish"]) {
    const site = planText({ language: lang, serviceKey: "website" });
    const seo = planText({ language: lang, serviceKey: "seo" });
    assert.ok(site.includes(describePaymentPlan(WEBSITE_PAYMENT_PLAN, { language: lang })), `${lang}: website default`);
    assert.ok(seo.includes(describePaymentPlan(DEFAULT_PAYMENT_PLAN, { language: lang })), `${lang}: default plan`);
    assert.equal(answers.getAnswer("payment_plan", lang), answers.paymentPlanLine(DEFAULT_PAYMENT_PLAN, lang), `${lang}: the built-in answer is the default plan's line`);
    assert.equal(planText({ language: lang }), answers.getAnswer("payment_plan", lang), `${lang}: no service = the default plan`);
    for (const text of [site, seo, answers.getAnswer("payment_plan", lang), answers.getAnswer("payment_plan_short", lang)]) {
      assert.doesNotMatch(text, /phase 4|फेज़ 4/i, `${lang}: ${text}`);
    }
  }
  assert.equal(answers.paymentPlanShortLine(PLAN_30_70, "en"), "30% to start, 70% after phase 3 (each + 18% GST)");
  assert.equal(answers.paymentPlanLine({ parts: [] }, "en"), answers.getAnswer("payment_plan", "en"), "a bad plan = the default");
});

test("{plan}: '20%' in a message says the plan's first part; the plan line itself is never changed", async () => {
  const w = makeFlow({ plan: PLAN_30_20_50 });
  const lead = await w.leadStore.ensure("919855550001", { language: "en" });
  const current = await w.leadStore.update(lead.id, { stage: "sent", projectId: "p1", lastInboundAt: new Date(w.now() - HOUR), brief: { services: ["website"] } });
  const line = planText({ plan: PLAN_30_20_50 });
  await w.flow.sendToLead(current, [{ type: "text", text: { body: `Your 20% is refunded in full. ${line}` } }], {});
  assert.equal(w.sent[0].message.text.body, `Your 30% is refunded in full. ${line}`);
  assert.match(line, /20% after the design/);
});

// ------------------------------------------------------------------ payment reminder

const makeReminderWorld = ({ status = "CREATED", hours = 24 } = {}) => {
  let at = IST("2026-12-29T12:00:00").getTime();
  const now = () => at;
  const store = createMemoryLeadStore({ now });
  const prepayments = [];
  const prisma = {
    whatsAppLead: {
      updateMany: async ({ where, data }) => {
        const lead = store._leads.get(where.id);
        if (!lead || (where.updatedAt && new Date(lead.updatedAt).getTime() !== new Date(where.updatedAt).getTime())) return { count: 0 };
        Object.assign(lead, data);
        return { count: 1 };
      },
      findMany: async ({ where }) =>
        where?.nextFollowUpAt?.lte ? [...store._leads.values()].filter((l) => l.nextFollowUpAt && l.nextFollowUpAt <= where.nextFollowUpAt.lte).map((l) => structuredClone(l)) : [],
    },
    whatsAppPrepayment: {
      findMany: async ({ where }) => prepayments.filter((p) => p.status === where.status.toUpperCase?.() || p.status === where.status).filter((p) => p.createdAt <= where.createdAt.lte && p.createdAt >= where.createdAt.gte),
      findFirst: async ({ where }) => prepayments.filter((p) => p.projectId === where.projectId && p.status === where.status).at(-1) || null,
    },
  };
  const sent = [];
  const rechecks = [];
  const scheduler = createSalesScheduler({
    prisma,
    leadStore: store,
    settings: createMemorySettingsStore({ followups: { paymentReminderHours: hours } }),
    sendToLead: async (lead, messages, { template }) => (sent.push({ lead, messages, template }), { sent: true, via: "template" }),
    payments: { recheck: async (id) => (rechecks.push(id), { ok: true, status, prepayment: { id, status } }) },
    now,
    random: () => 0.5,
    logger: quiet,
  });
  return { store, prepayments, scheduler, sent, rechecks, advance: (ms) => (at += ms), now };
};

test("payment link step (round 4): no separate reminder; the lead's own follow-up carries the pay button; paid links never", async () => {
  const w = makeReminderWorld();
  const lead = await w.store.ensure("919866660001", { language: "en", displayName: "Priya" });
  await w.store.update(lead.id, { stage: "proposal", projectId: "p_rem", lastOutboundAt: new Date(w.now() - 25 * HOUR), lastInboundAt: new Date(w.now() - 25 * HOUR), brief: { services: ["website"] } });
  w.prepayments.push({ id: "pp_rem", projectId: "p_rem", status: "CREATED", shortUrl: "https://rzp.io/l/abc", totalAmount: 4248, createdAt: new Date(w.now() - 25 * HOUR) });
  const idle = await w.scheduler.tick();
  assert.equal("paymentReminders" in idle, false);
  assert.equal(w.sent.length, 0, "an open link alone sends nothing");

  await w.store.update(lead.id, { followUpStage: "sequence", followUpCount: 0, nextFollowUpAt: new Date(w.now() - 1000) });
  assert.equal((await w.scheduler.tick()).followUps, 1);
  const message = w.sent[0].messages[0];
  assert.equal(message.interactive.action.parameters.url, "https://rzp.io/l/abc");
  assert.match(message.interactive.action.parameters.display_text, /4,248/);
  assert.match(bodyOf(message), /Shall we start your project/);
  assert.equal(w.sent[0].template.kind, "followup_1");
  assert.equal(w.sent[0].template.fallbackKind, "quiet_proposal");
  assert.equal(w.sent[0].template.link, "/client/proposal?projectId=p_rem&action=view");
  assert.deepEqual(w.rechecks, ["pp_rem"], "Razorpay is asked first");

  const paidWorld = makeReminderWorld({ status: "PAID" });
  const other = await paidWorld.store.ensure("919866660002", { language: "en" });
  await paidWorld.store.update(other.id, { stage: "proposal", projectId: "p_paid", followUpStage: "sequence", followUpCount: 1, nextFollowUpAt: new Date(paidWorld.now() - 1000), lastOutboundAt: new Date(paidWorld.now() - 30 * HOUR), brief: { services: ["website"] } });
  paidWorld.prepayments.push({ id: "pp_paid", projectId: "p_paid", status: "CREATED", shortUrl: "https://rzp.io/l/x", totalAmount: 4248, createdAt: new Date(paidWorld.now() - 30 * HOUR) });
  assert.equal((await paidWorld.scheduler.tick()).followUps, 1);
  assert.notEqual(paidWorld.sent[0].messages[0].interactive?.type, "cta_url", "a paid link is never offered again");
  assert.equal(paidWorld.sent[0].template.kind, "followup_2");
});

test("follow-ups of a Bot Control lead: the agent's buttons before the pay link, the quiet-after-price template kind", async () => {
  const at = IST("2026-12-29T12:00:00").getTime();
  const store = createMemoryLeadStore({ now: () => at });
  const lead = await store.ensure("919866660003", { language: "en" });
  await store.update(lead.id, { stage: "options", followUpStage: "options", followUpCount: 0, nextFollowUpAt: new Date(at - HOUR), brief: { origin: "bot_control", services: ["website"] } });
  const sent = [];
  const prisma = {
    whatsAppLead: {
      findMany: async ({ where }) => [...store._leads.values()].filter((l) => l.nextFollowUpAt && where.nextFollowUpAt && l.nextFollowUpAt <= where.nextFollowUpAt.lte).map((l) => structuredClone(l)),
      updateMany: async ({ where, data }) => {
        const row = store._leads.get(where.id);
        if (!row) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
  };
  const scheduler = createSalesScheduler({ prisma, leadStore: store, settings: null, sendToLead: async (l, messages, { template }) => (sent.push({ messages, template }), { sent: true, via: "session" }), now: () => at, random: () => 0.5, logger: quiet });
  assert.equal((await scheduler.tick()).followUps, 1);
  assert.deepEqual(buttonIdsOf(sent[0].messages[0]), ["wa_resume", "wa_human"]);
  assert.equal(sent[0].template.kind, "quiet_price");
  assert.equal(scheduler.planFollowUp({ stage: "understand", brief: { origin: "bot_control" } }, { now: at }).nextFollowUpAt, null);
  assert.ok(scheduler.planFollowUp({ stage: "understand", brief: {} }, { now: at }).nextFollowUpAt, "the Sales Bot's own chat keeps its follow-ups");
});

// ------------------------------------------------------------------ the 20% link follows the project's plan

test("pay link: the project's copied plan sets the first part (paymentPlan is read); an older Prisma client still works", async () => {
  const now = createClock();
  const base = createFakePrisma({ now, projects: [{ id: "p_plan", title: "Website", status: "DRAFT", spent: 0, ownerId: "user_1", paymentPlanVersion: "v3", budget: 18000, proposals: [], paymentPlan: { ...PLAN_30_70, serviceSlug: "website_uiux" } }] });
  // A client that honours `select` (the shared fake returns whole rows), once without the paymentPlan column.
  const make = ({ stale = false } = {}) => {
    const selects = [];
    const project = {
      ...base.project,
      findUnique: async (args) => {
        selects.push(args.select || null);
        if (stale && args.select?.paymentPlan) throw new Error("Unknown field `paymentPlan` for select statement on model `Project`.");
        const row = await base.project.findUnique(args);
        return row && args.select ? Object.fromEntries(Object.keys(args.select).filter((key) => key in row).map((key) => [key, row[key]])) : row;
      },
    };
    return { prisma: { ...base, project }, selects };
  };
  const linkFor = async (prisma) => {
    const service = createPrepaymentService({ prisma, razorpay: createFakeRazorpay({ now }), settings: createFakeSettings({}), leadStore: createMemoryLeadStore({ now }), now, logger: silentLogger, callbackUrl: "https://catalance.in/cb", frontendUrl: "https://catalance.in" });
    const lead = { id: null, phone: "919876543210", projectId: "p_plan" };
    return service.createLink({ lead, user: { id: "user_1", fullName: "Priya", phone: "919876543210" }, project: { id: "p_plan", title: "Website" }, clientPrice: 18000 });
  };
  const fresh = make();
  const result = await linkFor(fresh.prisma);
  assert.deepEqual(result.amounts, { base: 5400, gst: 972, total: 6372 });
  assert.ok(fresh.selects.some((select) => select?.paymentPlan === true));
  base._db.whatsAppPrepayment.length = 0;
  const stale = make({ stale: true });
  const old = await linkFor(stale.prisma);
  assert.deepEqual(old.amounts, { base: 3600, gst: 648, total: 4248 }, "without the column: the V1 20%, as before");
});

// ------------------------------------------------------------------ admin API: templates, test alert, price history

// getBotTexts: no live Bot Control texts in tests (the built-in words fill the template examples; no DB).
const startApp = async ({ settings = createMemorySettingsStore(), versions, listTemplates, getHandoff, getBotTexts = async () => null } = {}) => {
  const app = express();
  const fakeAuth = (req, _res, next) => ((req.user = { id: "admin1", role: "ADMIN" }), next());
  app.use("/admin", createSalesAdminRouter({ getPrisma: async () => ({ whatsAppLead: {} }), getSettings: () => settings, auth: [fakeAuth], versions, listTemplates, getHandoff, getBotTexts }));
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

const memoryVersions = () => {
  const rows = [];
  let seq = 0;
  return {
    rows,
    save: async ({ scope, value, note, userId }) => {
      seq += 1;
      rows.unshift({ id: `v${seq}`, scope, value: structuredClone(value), note, createdById: userId, createdAt: new Date(Date.UTC(2026, 11, 29, 0, seq)) });
      return `v${seq}`;
    },
    list: async (scope) => rows.filter((row) => row.scope === scope).map(({ value: _value, ...rest }) => rest),
    get: async (id) => rows.find((row) => row.id === id) || null,
  };
};

test("admin API: price table history (a copy before each save and reset; restore keeps one too); a bad table saves nothing", async () => {
  const settings = createMemorySettingsStore();
  const versions = memoryVersions();
  const app = await startApp({ settings, versions });
  try {
    const original = await settings.get("price_table");
    const rows = original.rows.map((row) => (row.id === original.rows[0].id ? { ...row, low: row.low + 1000 } : row));
    const saved = await app.call("PUT", "/settings/price_table", { value: { ...original, rows } });
    assert.equal(saved.status, 200);
    assert.equal(versions.rows.length, 1);
    assert.equal(versions.rows[0].note, "Before a change");
    assert.equal(versions.rows[0].createdById, "admin1");
    assert.equal(versions.rows[0].value.rows[0].low, original.rows[0].low);

    const bad = await app.call("PUT", "/settings/price_table", { value: { gstRate: 5 } });
    assert.equal(bad.status, 400);
    assert.equal(versions.rows.length, 1, "a refused change keeps no copy");

    const list = await app.call("GET", "/settings/price_table/versions");
    assert.deepEqual(list.json.data.versions.map((v) => v.id), ["v1"]);
    assert.equal("value" in list.json.data.versions[0], false);

    const restored = await app.call("POST", "/settings/price_table/versions/v1/restore");
    assert.equal(restored.status, 200);
    assert.equal(restored.json.data.value.rows[0].low, original.rows[0].low);
    assert.equal(versions.rows[0].note, "Before restore");
    assert.equal(versions.rows[0].value.rows[0].low, original.rows[0].low + 1000, "the restore can be undone");
    assert.equal((await app.call("POST", "/settings/price_table/versions/nope/restore")).status, 404);

    await app.call("POST", "/settings/price_table/reset");
    assert.equal(versions.rows[0].note, "Before reset to defaults");
  } finally {
    await app.close();
  }
});

test("admin API: templates from Meta with fills and warnings, Meta's reason in plain words; the test alert by type", async () => {
  const testCalls = [];
  let listing = { ok: true, templates: [TEMPLATE] };
  const app = await startApp({
    listTemplates: async () => listing,
    getHandoff: async () => ({
      sendTestAlert: async ({ type }) => {
        if (type !== "new_lead") throw Object.assign(new Error(`Unknown alert "${type}".`), { statusCode: 400 });
        testCalls.push(type);
        return { type, title: "Test alert: New WhatsApp lead", shared: true, whatsapp: 1, emails: 0, inApp: true, results: [] };
      },
    }),
  });
  try {
    const listed = await app.call("GET", "/templates");
    assert.equal(listed.json.data.ok, true);
    assert.equal(listed.json.data.templates[0].name, "quiet_price_v1");
    assert.equal(listed.json.data.templates[0].fills.length, 3);
    listing = { ok: false, reason: "no_permission", error: "The WhatsApp access token can't read message templates." };
    // Round 4: what each kind fills, before a template is picked (the older quiet_* picks are not shown).
    assert.deepEqual(listed.json.data.kinds.map((k) => k.kind), ["followup_1", "followup_2", "followup_3", "expert_accepted", "payment_reminder"]);
    assert.match(listed.json.data.kinds[2].values[2].example, /One last note about your website/);
    const refused = await app.call("GET", "/templates");
    const { kinds, ...rest } = refused.json.data;
    assert.deepEqual(rest, { ok: false, templates: [], reason: "no_permission", message: "The WhatsApp access token can't read message templates." });
    assert.equal(kinds.length, 5, "the values are shown even when Meta's list can't be read");

    const sent = await app.call("POST", "/alerts/test", { type: "new_lead" });
    assert.equal(sent.status, 200);
    assert.equal(sent.json.data.title, "Test alert: New WhatsApp lead");
    assert.deepEqual(testCalls, ["new_lead"]);
    assert.equal((await app.call("POST", "/alerts/test", { type: "bogus" })).status, 400);
  } finally {
    await app.close();
  }
});

// ------------------------------------------------------------------ round 4 (B2): follow-ups save / history / restore

test("admin API (round 4): follow-ups hours save with a copy kept, a bad order or an unusable template saves nothing, restore", async () => {
  const settings = createMemorySettingsStore();
  const versions = memoryVersions();
  const catalog = {
    ok: true,
    templates: [
      { ...TEMPLATE, name: "followup_three", language: "en" },
      { ...TEMPLATE, name: "too_many", language: "en", components: [{ type: "BODY", text: "{{1}} {{2}} {{3}} {{4}}" }] },
    ],
  };
  let listCalls = 0;
  const app = await startApp({ settings, versions, listTemplates: async () => (listCalls += 1, catalog) });
  try {
    const original = await settings.get("followups");
    assert.deepEqual(original.sequence, [{ afterHours: 6 }, { afterHours: 42 }, { afterHours: 84 }]);

    const saved = await app.call("PUT", "/settings/followups", { value: { ...original, sequence: [{ afterHours: 4 }, { afterHours: 30 }, { afterHours: 72 }] } });
    assert.equal(saved.status, 200);
    assert.equal(listCalls, 0, "Meta is asked only when a template pick changed");
    assert.deepEqual((await settings.get("followups")).sequence.map((s) => s.afterHours), [4, 30, 72]);
    assert.equal(versions.rows.length, 1);
    assert.deepEqual(versions.rows[0].value.sequence.map((s) => s.afterHours), [6, 42, 84], "the copy is the one before the save");

    const badOrder = await app.call("PUT", "/settings/followups", { value: { ...original, sequence: [{ afterHours: 10 }, { afterHours: 5 }, { afterHours: 72 }] } });
    assert.equal(badOrder.status, 400);
    assert.equal(versions.rows.length, 1, "nothing saved, no copy");
    assert.equal((await app.call("PUT", "/settings/followups", { value: { ...original, sequence: [{ afterHours: 6 }, { afterHours: 42 }] } })).status, 400, "exactly 3");

    const tooMany = await app.call("PUT", "/settings/followups", { value: { ...original, templates: { ...original.templates, followup_3: { name: "too_many", language: "en" } } } });
    assert.equal(tooMany.status, 400);
    assert.match(JSON.stringify(tooMany.json), /needs 4 values, but this message fills only 3/);
    assert.equal(listCalls, 1);
    const good = await app.call("PUT", "/settings/followups", { value: { ...(await settings.get("followups")), templates: { ...original.templates, followup_3: { name: "followup_three", language: "en" } } } });
    assert.equal(good.status, 200);
    assert.equal((await settings.get("followups")).templates.followup_3.bodyParams, 3, "Meta's real number of values");

    const history = await app.call("GET", "/settings/followups/versions");
    assert.equal(history.status, 200);
    assert.equal(history.json.data.versions.length, 2);
    const first = history.json.data.versions.at(-1);
    const restored = await app.call("POST", `/settings/followups/versions/${first.id}/restore`);
    assert.equal(restored.status, 200);
    assert.deepEqual((await settings.get("followups")).sequence.map((s) => s.afterHours), [6, 42, 84]);
    assert.equal(versions.rows.length, 3, "restore keeps a copy of what it replaces");

    const priceCopy = await versions.save({ scope: "price_table", value: {}, note: "x", userId: "admin1" });
    assert.equal((await app.call("POST", `/settings/followups/versions/${priceCopy}/restore`)).status, 404, "another setting's copy");
  } finally {
    await app.close();
  }
});
