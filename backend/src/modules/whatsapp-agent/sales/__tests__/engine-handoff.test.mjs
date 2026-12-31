// The Bot Control engine's money parts: agent.js runs the admin-trainable conversation up to the chosen
// plan, then hands over to the sales flow (startFromProposal / resendPayLink / talkToHuman). Also the
// shared plan, payment-plan and refund words (options-api.js). Fakes only: no DB, no WhatsApp, no LLM.
import test from "node:test";
import assert from "node:assert/strict";

import { getAnswer } from "../answers.js";
import { createHandoff } from "../handoff.js";
import { createSalesScheduler } from "../followups.js";
import { DEFAULT_PRICE_ROWS } from "../constants.js";
import { rowPrices } from "../pricing.js";
import { BOT_CONTROL_ORIGIN } from "../sales-flow.js";
import {
  PAYMENT_PLAN_TEXT,
  REFUND_48H_TEXT,
  REFUND_POLICY_PATH,
  buildPlanOptions,
  changeRoundsText,
  paymentPlanText,
  refundAnswerText,
  refundPolicyUrl,
} from "../options-api.js";
import { PHONE, bodyOf, buttonIds, ctaText, ctaUrl, makePayments, makePlatform, makeUnderstander, setupSales } from "./flow-fakes.helper.mjs";

const FRONTEND = "https://catalance.test";
const TALK_NUMBER = "918447788703";
const row = (id) => DEFAULT_PRICE_ROWS.find((entry) => entry.id === id);
const WEB_PLAN = () => buildPlanOptions({ row: row("web_business"), language: "en", business: "restaurant" });
const ANSWERS = [
  { question: "What does your business do?", answer: "A cafe in Delhi" },
  { question: "What should the website do?", answer: "Take orders on WhatsApp" },
];

/** The sales flow with a client account and a DRAFT project the Bot Control flow made. */
const world = ({ failCreate = null, rounds = 3, brainFails = false, handoff = undefined, understander = undefined, responder = undefined, settingsOverrides = {} } = {}) => {
  const platform = makePlatform();
  const user = { id: "u_bc", fullName: "Priya Sharma", email: "priya@example.com", role: "CLIENT", roles: ["CLIENT"] };
  platform.users.set(user.id, user);
  platform.projects.set("proj_bc", { id: "proj_bc", ownerId: user.id, title: "Brew Point website", budget: 0, status: "DRAFT" });
  platform.projects.set("proj_2", { id: "proj_2", ownerId: user.id, title: "Brew Point app", budget: 0, status: "DRAFT" });
  const patched = [];
  const extraDeps = {
    patchProject: async ({ projectId, data }) => {
      patched.push({ projectId, data });
      Object.assign(platform.projects.get(projectId), data);
      return { count: 1 };
    },
    getAiPmBrain: async () => {
      if (brainFails) throw new Error("db down");
      return { settings: { changeRoundsLimit: rounds } };
    },
    ...(responder ? { responder } : {}),
  };
  const s = setupSales({
    platform,
    payments: makePayments({ failCreate }),
    ...(handoff ? { handoff: handoff() } : {}),
    ...(understander ? { understander } : {}),
    extraDeps,
    settingsOverrides,
  });
  const turn = (extra = {}) => ({ phone: PHONE, text: "", buttonId: null, senderName: "Priya Sharma", user, ...extra });
  const tap = async (text, buttonId = null, extra = {}) => {
    const before = s.sender.outbox.length;
    const handled = await s.salesFlow.handle(turn({ text, buttonId, ...extra }));
    return { handled, out: s.sender.outbox.slice(before) };
  };
  const start = async (input = {}) => {
    const plan = WEB_PLAN();
    const before = s.sender.outbox.length;
    const result = await s.salesFlow.startFromProposal({
      turn: turn(),
      user,
      project: { id: "proj_bc" },
      amount: plan.recommended.amount,
      chosenOption: "recommended",
      options: plan,
      salesKey: "website",
      serviceName: "Website Development",
      answers: ANSWERS,
      payBody: "Here is your Recommended plan. Tap below to pay the 20% and start.",
      language: "en",
      business: "restaurant",
      ...input,
    });
    return { result, out: s.sender.outbox.slice(before), plan };
  };
  return { ...s, user, patched, turn, tap, start };
};

// ---------------------------------------------------------------- options-api.js (pure)

test("buildPlanOptions: the Sales Bot's amounts and includes for a row (3 to 5 items, in the language)", () => {
  const plan = WEB_PLAN();
  const prices = rowPrices(row("web_business"));
  assert.equal(plan.basic.amount, prices.basic);
  assert.equal(plan.recommended.amount, prices.recommended);
  assert.ok(plan.recommended.amount > plan.basic.amount);
  assert.deepEqual(
    { rowId: plan.rowId, priceService: plan.priceService, unit: plan.unit, time: plan.time, gstRate: plan.gstRate, openEnded: plan.openEnded },
    { rowId: "web_business", priceService: "website", unit: "one_time", time: "2 to 3 weeks", gstRate: 0.18, openEnded: false }
  );
  for (const option of [plan.basic, plan.recommended]) assert.ok(option.includes.length >= 3 && option.includes.length <= 5, option.includes.join(", "));
  assert.deepEqual(plan.basic.includes, ["menu", "WhatsApp orders", "Google Maps"], "a cafe's must haves");
  assert.ok(plan.basic.includes.every((item) => plan.recommended.includes.includes(item)), "Recommended has everything Basic has");

  const hindi = buildPlanOptions({ row: row("web_business"), language: "hi", business: "restaurant" });
  assert.equal(hindi.basic.amount, plan.basic.amount);
  assert.ok(hindi.basic.includes.some((item) => /[\u0900-\u097F]/.test(item)), "Hindi items");
  assert.match(buildPlanOptions({ row: row("web_business"), text: "my cafe in Delhi" }).basic.includes.join(", "), /menu/, "business from the client's words");

  const logo = buildPlanOptions({ row: row("brand_logo"), language: "en" });
  assert.ok(logo.basic.includes.some((item) => /logo/i.test(item)) && logo.recommended.includes.some((item) => /logo/i.test(item)), "both logo plans include the logo");
  assert.equal(buildPlanOptions({ row: row("seo_local") }).unit, "month");
  assert.equal(buildPlanOptions({ row: row("web_business"), table: { gstRate: 0.12 } }).gstRate, 0.12, "the price table's GST rate");
  assert.equal(buildPlanOptions({ row: { id: "x", service: "website", low: 0, high: 0 } }), null, "no amounts → null");
  assert.equal(buildPlanOptions({ row: null }), null);
});

test("options-api words: payment plan (the default plan: 20% / after phase 2 / after phase 3), the 48 h refund line, the Refund Policy answer, change rounds", () => {
  assert.equal(
    paymentPlanText("en"),
    "Pay in 3 parts, each + 18% GST: 20% to start, 40% after phase 2 (the first half of the work) is approved and 40% after phase 3, before the final handover."
  );
  assert.equal(PAYMENT_PLAN_TEXT.en, paymentPlanText("en"));
  assert.equal(paymentPlanText("en", { short: true }), "20% to start, 40% after phase 2, 40% after phase 3 (each + 18% GST)");
  for (const lang of ["hi", "hinglish"]) {
    assert.equal(PAYMENT_PLAN_TEXT[lang], paymentPlanText(lang));
    assert.notEqual(paymentPlanText(lang), paymentPlanText("en"), lang);
    assert.match(paymentPlanText(lang), /20%.*40%.*40%/);
    assert.match(paymentPlanText(lang, { short: true }), /(phase|फेज़) 2.*(phase|फेज़) 3/, `${lang}: phase 2 then phase 3`);
  }
  for (const lang of ["en", "hi", "hinglish"]) {
    const words = `${paymentPlanText(lang)} ${paymentPlanText(lang, { short: true })} ${JSON.stringify(getAnswer("differentiators", lang))}`;
    assert.doesNotMatch(words, /phase 4|फेज़ 4/i, `${lang}: no phase 4 (the default plan ends after phase 3)`);
  }
  assert.equal(
    REFUND_48H_TEXT("en"),
    "Once you pay the 20% advance, we'll show you the top experts for your budget and requirement. If we can't assign an expert within 48 hours, you get a full refund."
  );
  assert.match(REFUND_48H_TEXT("hi"), /48 घंटे/);
  assert.equal(REFUND_POLICY_PATH, "/refund-policy");
  assert.equal(refundPolicyUrl("https://catalance.in/"), "https://catalance.in/refund-policy");
  assert.equal(
    refundAnswerText("en", "https://catalance.in"),
    "If we can't assign an expert within 48 hours of your 20% advance, you get a full refund. For anything else, our Refund Policy applies: https://catalance.in/refund-policy"
  );
  assert.equal(changeRoundsText("en", 4), "4 rounds of changes in each phase");
  assert.equal(changeRoundsText("en", 3, { free: true }), "Up to 3 rounds of changes in each phase, free.");
  for (const lang of ["en", "hi", "hinglish"]) {
    assert.doesNotMatch(`${paymentPlanText(lang)} ${REFUND_48H_TEXT(lang)} ${refundAnswerText(lang)}`, /design|डिज़ाइन|20% back/i, `${lang}: no design refund`);
  }
});

// ---------------------------------------------------------------- startFromProposal

test("startFromProposal: a Bot Control lead at the proposal, budget set, the pay link with the engine's words, buttons, Meta + follow-up", async () => {
  const w = world();
  const { result, out, plan } = await w.start();
  assert.deepEqual(result, { ok: true, linkSent: true });

  // 1. the engine's own words + the pay button; nothing after it (round 4: Links → "Any questions?" off)
  assert.equal(out.length, 1);
  assert.equal(bodyOf(out[0]), "Here is your Recommended plan. Tap below to pay the 20% and start.");
  assert.equal(ctaUrl(out[0]), "https://rzp.io/l/pp_1");
  assert.match(ctaText(out[0]), /₹5,428/, "20% of ₹23,000 + 18% GST");

  const lead = await w.salesFlow.getLead(PHONE);
  assert.equal(lead.stage, "proposal");
  assert.equal(lead.projectId, "proj_bc");
  assert.equal(lead.amount, plan.recommended.amount);
  assert.equal(lead.chosenOption, "recommended");
  assert.equal(lead.userId, "u_bc");
  assert.equal(lead.brief.origin, BOT_CONTROL_ORIGIN);
  assert.deepEqual(lead.brief.services, ["website"]);
  assert.equal(lead.brief.business, "restaurant");
  assert.equal(lead.brief.serviceTitle, "Website Development");
  assert.deepEqual(lead.brief.answers, ANSWERS.map(({ question, answer }) => ({ q: question, a: answer })));
  assert.equal(lead.options.origin, BOT_CONTROL_ORIGIN);
  assert.equal(lead.options.recommended.price, plan.recommended.amount);
  assert.deepEqual(lead.options.basic.includes, plan.basic.includes);

  // the DRAFT project's budget = the chosen price; the link for that price
  assert.deepEqual(w.patched, [{ projectId: "proj_bc", data: { budget: plan.recommended.amount } }]);
  assert.deepEqual(w.payments.calls.filter((c) => c[0] === "createLink").map((c) => c[1]), [{ projectId: "proj_bc", clientPrice: plan.recommended.amount, retryOf: null }]);
  assert.equal(w.metaCalls.length, 1, "Meta LeadSubmitted");
  assert.equal(w.metaCalls[0].project.id, "proj_bc");
  assert.ok(w.handoff.calls.some((c) => c[0] === "alertHighValue" && c[1] === plan.recommended.amount), "the ₹30,000+ check");
  assert.ok(w.scheduler.calls.some((c) => c[0] === "planFollowUp" && c[1] === "proposal"), "follow-ups at the proposal");
});

test("startFromProposal: without the engine's words the Sales Bot's proposal text (payment plan + 48 h line); referral kept; high value", async () => {
  const w = world();
  const { result, out } = await w.start({
    amount: 35000,
    options: null,
    payBody: "",
    referral: { source_id: "ad_1", headline: "Cafe websites", ctwa_clid: "clid_1" },
    salesKey: "something_new",
    serviceName: "Packaging design",
    business: "dental clinic",
  });
  assert.deepEqual(result, { ok: true, linkSent: true });
  const body = bodyOf(out[0]);
  assert.match(body, /₹35,000/);
  assert.match(body, /20% to start, 40% after phase 2 \(the first half of the work\) is approved and 40% after phase 3/, "the default plan (not a website)");
  assert.match(body, /If we can't assign an expert within 48 hours, you get a full refund\./);
  assert.doesNotMatch(body, /design, you get|20% back/);
  const lead = await w.salesFlow.getLead(PHONE);
  assert.deepEqual(lead.brief.services, ["other"], "an unknown service key → other");
  assert.equal(lead.brief.serviceText, "Packaging design");
  assert.deepEqual({ business: lead.brief.business, businessText: lead.brief.businessText }, { business: "other", businessText: "dental clinic" });
  assert.equal(lead.options.recommended.price, 35000);
  assert.equal(lead.referral.source_id, "ad_1");
  assert.equal(lead.ctwaClid, "clid_1");
  assert.ok(w.handoff.calls.some((c) => c[0] === "alertHighValue" && c[1] === 35000));
});

test("startFromProposal: a new Bot Control project replaces an unpaid proposal; a double tap sends the link again", async () => {
  const w = world();
  await w.start();
  const again = await w.start();
  assert.deepEqual(again.result, { ok: true, linkSent: true });
  assert.equal(again.out.length, 1);
  const next = await w.start({ project: { id: "proj_2" }, chosenOption: "basic", amount: 12000, answers: [{ question: "Which app?", answer: "Orders app" }] });
  assert.deepEqual(next.result, { ok: true, linkSent: true });
  const lead = await w.salesFlow.getLead(PHONE);
  assert.equal(lead.projectId, "proj_2");
  assert.equal(lead.amount, 12000);
  assert.equal(lead.chosenOption, "basic");
  assert.deepEqual(lead.brief.answers, [{ q: "Which app?", a: "Orders app" }], "the old project's answers are gone");
});

test("round 4 (B1) startFromProposal: the Sales flow's own pay button words; Links → 'Any questions?' on → the buttons after the link; samples only when asked", async () => {
  const w = world({ settingsOverrides: { links: { afterPayQuestion: true, onlyWhenAsked: true, reviewsUrl: "https://reviews.example.com", samples: {} } } });
  const { result, out } = await w.start({ payButton: "Pay {amount} now" });
  assert.deepEqual(result, { ok: true, linkSent: true });
  assert.equal(ctaText(out[0]), "Pay ₹5,428 now", "{amount} is the link's amount");
  assert.ok(!out.some((entry) => /reviews\.example\.com/.test(bodyOf(entry))), "no reviews link before the pay link");
  assert.deepEqual(buttonIds(out[1]), ["ws_talk", "ws_view"]);
  assert.equal(out.length, 2);
});

test("startFromProposal: LATE_STAGE for a paid project in progress (stage or a PAID 20% not processed yet), nothing changes", async () => {
  for (const stage of ["paid", "experts", "sent", "accepted"]) {
    const w = world();
    await w.start();
    const lead = await w.salesFlow.getLead(PHONE);
    await w.leadStore.update(lead.id, { stage });
    const links = w.payments.calls.length;
    const before = w.sender.outbox.length;
    const result = await w.salesFlow.startFromProposal({ turn: w.turn(), user: w.user, project: { id: "proj_2" }, amount: 12000, chosenOption: "basic", salesKey: "website" });
    assert.deepEqual(result, { ok: false, linkSent: false, error: "LATE_STAGE" }, stage);
    const after = await w.salesFlow.getLead(PHONE);
    assert.equal(after.projectId, "proj_bc", stage);
    assert.equal(after.stage, stage);
    assert.equal(w.sender.outbox.length, before, "no message");
    assert.equal(w.payments.calls.length, links, "no link");
  }

  const w = world();
  await w.start();
  w.payments.rows[0].status = "PAID"; // paid a moment ago, onPaid not run yet
  const result = await w.salesFlow.startFromProposal({ turn: w.turn(), user: w.user, project: { id: "proj_2" }, amount: 12000, salesKey: "website" });
  assert.equal(result.error, "LATE_STAGE");
  assert.equal((await w.salesFlow.getLead(PHONE)).projectId, "proj_bc");
});

test("startFromProposal: bad input and a project that is not a DRAFT are refused without a lead", async () => {
  const w = world();
  assert.equal((await w.salesFlow.startFromProposal({ turn: { phone: "" }, project: { id: "proj_bc" }, amount: 1000 })).error, "NO_PHONE");
  assert.equal((await w.salesFlow.startFromProposal({ turn: w.turn(), project: null, amount: 1000 })).error, "NO_PROJECT");
  assert.equal((await w.salesFlow.startFromProposal({ turn: w.turn(), project: { id: "proj_bc" }, amount: 0 })).error, "NO_AMOUNT");
  w.platform.projects.get("proj_bc").status = "IN_PROGRESS";
  assert.deepEqual(await w.salesFlow.startFromProposal({ turn: w.turn(), project: { id: "proj_bc" }, amount: 12000 }), { ok: false, linkSent: false, error: "PROJECT_NOT_READY" });
  assert.equal(await w.salesFlow.getLead(PHONE), null);
  assert.equal(w.sender.outbox.length, 0);
});

test("startFromProposal: the pay link fails → Try again + team alert (TIMEOUT), or 'our team will send it' (not set up)", async () => {
  const w = world({ failCreate: "TIMEOUT" });
  const { result, out } = await w.start();
  assert.deepEqual(result, { ok: true, linkSent: false, error: "TIMEOUT" });
  assert.equal(bodyOf(out[0]), "Here is your Recommended plan. Tap below to pay the 20% and start.");
  assert.deepEqual(buttonIds(out[1]), ["ws_retrypay", "ws_view", "ws_talk"]);
  assert.ok(w.handoff.calls.some((c) => c[0] === "alertTeam" && /pay link could not be created/.test(c[1])));
  assert.equal((await w.salesFlow.getLead(PHONE)).stage, "proposal", "still at the proposal: Try again works");

  const off = world({ failCreate: "RAZORPAY_NOT_CONFIGURED" });
  const second = await off.start({ payBody: "" });
  assert.deepEqual(second.result, { ok: true, linkSent: false, error: "RAZORPAY_NOT_CONFIGURED" });
  assert.equal(ctaUrl(second.out[0]), null, "no pay button");
  assert.deepEqual(buttonIds(second.out[1]), ["ws_talk", "ws_view"]);
  assert.ok(off.handoff.calls.some((c) => c[0] === "alertTeam"));
});

// ---------------------------------------------------------------- resendPayLink

test("resendPayLink: the link again at the proposal; Try again after a failed payment; false when paid or no proposal", async () => {
  const w = world();
  assert.equal(await w.salesFlow.resendPayLink(w.turn()), false, "no lead");
  await w.start();
  let before = w.sender.outbox.length;
  assert.equal(await w.salesFlow.resendPayLink(w.turn()), true);
  let out = w.sender.outbox.slice(before);
  assert.equal(out.length, 1);
  assert.equal(bodyOf(out[0]), "Here's your payment link.");
  assert.match(ctaUrl(out[0]), /^https:\/\/rzp\.io\/l\/pp_\d+$/);

  w.payments.rows.at(-1).status = "FAILED";
  before = w.sender.outbox.length;
  assert.equal(await w.salesFlow.resendPayLink(w.turn()), true);
  out = w.sender.outbox.slice(before);
  assert.ok(w.payments.calls.some((c) => c[0] === "createLink" && c[1].retryOf), "one retry of the failed payment");
  assert.ok(ctaUrl(out[0]));

  w.payments.rows.at(-1).status = "PAID";
  assert.equal(await w.salesFlow.resendPayLink(w.turn()), false, "already paid");
  const lead = await w.salesFlow.getLead(PHONE);
  await w.leadStore.update(lead.id, { stage: "paid" });
  assert.equal(await w.salesFlow.resendPayLink(w.turn()), false, "past the proposal");
});

test("resendPayLink: a link the team cancelled (Inbox → Cancel link) is not remade by the bot; the team is told", async () => {
  const w = world();
  await w.start();
  const row = w.payments.rows.at(-1);
  row.status = "CANCELLED";
  row.notes = { cancelledByAdmin: true, cancelledBy: "admin1" };
  const made = () => w.payments.calls.filter((c) => c[0] === "createLink").length;
  const madeBefore = made();
  const before = w.sender.outbox.length;
  assert.equal(await w.salesFlow.resendPayLink(w.turn()), true);
  const out = w.sender.outbox.slice(before);
  assert.equal(bodyOf(out[0]), "Our team will send you the payment link here shortly.");
  assert.doesNotMatch(bodyOf(out[0]), /didn't go through/, "never 'the payment failed' for a link the team cancelled");
  assert.equal(made(), madeBefore, "no new link from the bot");
  assert.ok(w.handoff.calls.some(([name, subject]) => name === "alertTeam" && /team cancelled/.test(subject)));

  // A link Razorpay cancelled on its own (not the team): the bot still makes a fresh one, as before.
  row.notes = {};
  assert.equal(await w.salesFlow.resendPayLink(w.turn()), true);
  assert.equal(made(), madeBefore + 1);
});

// ---------------------------------------------------------------- talkToHuman

const makeNotify = () => {
  const sent = { whatsapp: [], email: [], admin: [] };
  return {
    sent,
    notify: {
      whatsappTemplate: async (msg) => sent.whatsapp.push(msg),
      email: async (msg) => sent.email.push(msg),
      adminHandoff: async (msg) => sent.admin.push(msg),
    },
  };
};

/** The real hand-off (alerts, wa.me prefill, 10 min dedupe) over the world's lead store. */
const realHandoff = (notify, holder) => () =>
  createHandoff({
    settings: null,
    leadStore: {
      getById: (id) => holder.w.leadStore.getById(id),
      update: (id, patch) => holder.w.leadStore.update(id, patch),
      addEvent: (...args) => holder.w.leadStore.addEvent(...args),
      hasEvent: (...args) => holder.w.leadStore.hasEvent(...args),
    },
    notify,
    frontendUrl: FRONTEND,
    now: () => Date.UTC(2026, 11, 23, 6, 30),
  });

const CHAT = [
  { role: "client", text: "I want a website for my cafe" },
  { role: "bot", text: "Great! Which pages do you need?" },
];

test("talkToHuman without a lead: the wa.me button (plain prefill), the alert + the engine's chat to the Talk number, deduped; nothing saved", async () => {
  const { sent, notify } = makeNotify();
  const holder = {};
  const w = (holder.w = world({ handoff: realHandoff(notify, holder) }));
  const before = w.sender.outbox.length;
  assert.equal(await w.salesFlow.talkToHuman(w.turn({ user: null }), { chat: CHAT, note: "Asked for a call" }), true);
  const out = w.sender.outbox.slice(before);
  assert.equal(out.length, 1);
  assert.match(bodyOf(out[0]), /Tap below to chat with our team/);
  assert.ok(ctaUrl(out[0]).startsWith(`https://wa.me/${TALK_NUMBER}?text=`));
  assert.equal(decodeURIComponent(ctaUrl(out[0]).split("?text=")[1]), "Hi, I'd like to talk to a person at Catalance.");

  const toTalk = sent.whatsapp.filter((msg) => msg.to === TALK_NUMBER);
  assert.ok(toTalk.length >= 2, "the alert, then the chat");
  assert.match(toTalk[0].message, /Inbox: https:\/\/catalance\.test\/admin\/whatsapp-inbox/);
  assert.match(toTalk[0].message, /Asked for a call/);
  assert.doesNotMatch(toTalk[0].message, /Proposal /);
  const chat = toTalk.slice(1).map((msg) => msg.message).join("\n");
  assert.match(chat, /Lead: I want a website for my cafe/);
  assert.match(chat, /Bot: Great! Which pages do you need\?/);
  assert.equal(await w.salesFlow.getLead(PHONE), null, "no lead is made");

  const alerts = sent.whatsapp.length;
  assert.equal(await w.salesFlow.talkToHuman(w.turn({ user: null }), { chat: CHAT }), true);
  assert.equal(sent.whatsapp.length, alerts, "10 min dedupe for a number without a lead");
  assert.equal(w.sender.outbox.length, before + 2, "the button again");
  assert.equal(await w.salesFlow.talkToHuman({ phone: "" }), false);
});

test("talkToHuman with a Bot Control lead: the proposal in the alert and the engine's chat (not the flow's own)", async () => {
  const { sent, notify } = makeNotify();
  const holder = {};
  const w = (holder.w = world({ handoff: realHandoff(notify, holder) }));
  await w.start();
  sent.whatsapp.length = 0;
  assert.equal(await w.salesFlow.talkToHuman(w.turn(), { chat: CHAT, note: "Wants to discuss the plan" }), true);
  const toTalk = sent.whatsapp.filter((msg) => msg.to === TALK_NUMBER);
  assert.match(toTalk[0].message, /Proposal [A-Z0-9]+: https:\/\/catalance\.test\/admin\/projects\/proj_bc/);
  assert.match(toTalk[0].message, /Proposal page: https:\/\/catalance\.test\//);
  assert.match(toTalk[0].message, /Wants to discuss the plan/);
  assert.match(toTalk.slice(1).map((msg) => msg.message).join("\n"), /Lead: I want a website for my cafe/);
  const lead = await w.salesFlow.getLead(PHONE);
  assert.ok(lead.talkToExpertAt, "the lead's 10 min dedupe");
  assert.equal(lead.stage, "proposal");
});

// ---------------------------------------------------------------- a Bot Control lead after the proposal

test("a Bot Control lead goes through paid → experts → requests → hire like the Sales Bot's own", async () => {
  const w = world();
  await w.start();
  const before = w.sender.outbox.length;
  const paid = await w.salesFlow.onPaid({ prepayment: w.payments.rows[0] });
  assert.deepEqual(paid, { sent: true, via: "session" });
  const paidMsg = w.sender.outbox[before];
  assert.match(bodyOf(paidMsg), /Payment received/);
  assert.match(bodyOf(paidMsg), /payment receipt/);
  // round 5 (P3): the cards + [Let us choose] follow the confirmation by themselves.
  assert.deepEqual(buttonIds(paidMsg), []);
  assert.deepEqual(buttonIds(w.sender.outbox.at(-1)), ["ws_choose", "ws_talk"]);
  assert.equal((await w.salesFlow.getLead(PHONE)).stage, "experts");

  let { handled, out } = await w.tap("See experts", "ws_experts");
  assert.equal(handled, true);
  assert.equal(out.length, 4, "3 cards (experts max shown, default 3) + the footer");
  assert.deepEqual(buttonIds(out[3]), ["ws_choose", "ws_talk"]);
  const top = w.experts.calls.find((c) => c[0] === "top")[1];
  assert.deepEqual({ projectId: top.projectId, service: top.service, business: top.business }, { projectId: "proj_bc", service: "website", business: "restaurant" });
  assert.equal((await w.salesFlow.getLead(PHONE)).stage, "experts");

  ({ out } = await w.tap("Send to top 3", "ws_top3"));
  assert.match(bodyOf(out[0]), /Sent to 3 experts/);
  assert.equal((await w.salesFlow.getLead(PHONE)).stage, "sent");

  ({ out } = await w.tap("Hire Asha", "ws_hire:prop_fl_1_0"));
  assert.deepEqual(w.acceptance.calls, [["hire", "prop_fl_1_0"]]);
  assert.equal((await w.salesFlow.getLead(PHONE)).stage, "hired");
});

test("a Bot Control lead never restarts the Sales Bot's questions: no New project, ws_new → its step, before the proposal → not handled", async () => {
  const w = world();
  await w.start();
  let { handled, out } = await w.tap("hi");
  assert.equal(handled, true);
  assert.deepEqual(buttonIds(out[0]), ["ws_cont", "ws_talk"], "welcome back without New project");

  ({ handled, out } = await w.tap("New project", "ws_new"));
  assert.equal(handled, true);
  assert.deepEqual(buttonIds(out[0]), ["ws_talk", "ws_view"], "the proposal step again");
  const lead = await w.salesFlow.getLead(PHONE);
  assert.equal(lead.stage, "proposal");
  assert.equal(lead.projectId, "proj_bc");
  assert.equal(lead.brief.origin, BOT_CONTROL_ORIGIN);

  ({ handled, out } = await w.tap("Is this a scam?"));
  assert.equal(handled, true, "questions after the proposal are answered here");
  assert.deepEqual(buttonIds(out.at(-1)), ["ws_talk", "ws_view"]);

  ({ handled, out } = await w.tap("Try again", "ws_retrypay"));
  assert.equal(handled, true);
  assert.ok(ctaUrl(out[0]), "ws_retrypay sends the link");

  // Before its proposal a Bot Control lead belongs to the agent's flow.
  await w.leadStore.update(lead.id, { stage: "understand" });
  const outbox = w.sender.outbox.length;
  assert.equal((await w.tap("I want a website")).handled, false);
  assert.equal((await w.tap("Continue", "ws_cont")).handled, false);
  assert.equal(w.sender.outbox.length, outbox, "no Sales Bot question");
});

test("change rounds and the Refund Policy link: live from the AI PM training and the frontend URL (fallback 2)", async () => {
  const understander = makeUnderstander({
    "Can I ask for changes?": { intent: "trust", trustKey: "trust.changes" },
    "What is your refund policy?": { intent: "trust", trustKey: "fixed.refund" },
    "Is the work good?": { intent: "trust", trustKey: "trust.quality" },
  });
  const asked = [];
  const responder = {
    describeOptions: async () => ({ basic: "", recommended: "" }),
    answerQuestion: async (input) => {
      asked.push(input.vars);
      return { text: "Most websites take 2 to 3 weeks.", handoff: false };
    },
  };
  const w = world({ rounds: 4, understander, responder });
  await w.start();
  let { out } = await w.tap("Can I ask for changes?");
  assert.equal(bodyOf(out[0]), "4 rounds of changes in each phase, and 7 days of free bug fixes after launch.");
  ({ out } = await w.tap("Is the work good?"));
  assert.match(bodyOf(out[0]), /with 4 rounds of changes in each phase/);
  ({ out } = await w.tap("What is your refund policy?"));
  assert.equal(
    bodyOf(out[0]),
    "If we can't assign an expert within 48 hours of your 20% advance, you get a full refund. For anything else, our Refund Policy applies: https://catalance.test/refund-policy"
  );
  await w.tap("How long does it take?");
  assert.deepEqual(
    asked.at(-1),
    // A website lead with no plan known: the website default's words (WEBSITE_PAYMENT_PLAN).
    { rounds: "4", refundLink: "https://catalance.test/refund-policy", address: "", plan: "Pay in 3 parts, each + 18% GST: 20% to start, 40% after the design is approved and 40% before going live." },
    "the AI answer gets the live values (no company address set: empty)"
  );

  const down = world({ brainFails: true, understander });
  await down.start();
  ({ out } = await down.tap("Can I ask for changes?"));
  // Round 4: the AI PM default is "No limit", so the bot promises free changes until approval (no number).
  assert.match(bodyOf(out[0]), /^Free changes in each phase until you approve it/, "the AI PM training unavailable → no limit");
});

// ---------------------------------------------------------------- the scheduler with a Bot Control lead (no question fields)

const HOUR = 3600 * 1000;
const IST = (iso) => new Date(`${iso}+05:30`);

const fakePrisma = (store) => {
  const leads = store._leads;
  const same = (a, b) => (a == null || b == null ? a == null && b == null : a instanceof Date || b instanceof Date ? new Date(a).getTime() === new Date(b).getTime() : a === b);
  const matches = (lead, where) =>
    Object.entries(where).every(([key, cond]) => {
      if (cond && typeof cond === "object" && !(cond instanceof Date)) {
        if ("lte" in cond && !(lead[key] && new Date(lead[key]) <= cond.lte)) return false;
        if ("gte" in cond && !(lead[key] && new Date(lead[key]) >= cond.gte)) return false;
        if ("notIn" in cond && cond.notIn.includes(lead[key])) return false;
        if ("in" in cond && !cond.in.includes(lead[key])) return false;
        return true;
      }
      return same(lead[key], cond);
    });
  return {
    whatsAppLead: {
      findMany: async ({ where, take = 50 }) => [...leads.values()].filter((lead) => matches(lead, where)).slice(0, take).map((lead) => structuredClone(lead)),
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const lead of leads.values()) {
          if (!matches(lead, where)) continue;
          Object.assign(lead, structuredClone(data), { updatedAt: new Date(new Date(lead.updatedAt).getTime() + 1) });
          count += 1;
        }
        return { count };
      },
    },
    proposal: { count: async () => 0, findMany: async () => [] },
    project: { findUnique: async () => ({ ownerId: "u_bc" }) },
  };
};

test("scheduler: follow-ups, 24 h next matches and the 48 h refund work for Bot Control leads (brief without question fields)", async () => {
  let t = IST("2026-12-23T12:00:00").getTime();
  const w = world();
  const store = w.leadStore;
  const sent = [];
  const calls = { top: [], refunds: [], alertTeam: [] };
  const scheduler = createSalesScheduler({
    prisma: fakePrisma(store),
    leadStore: store,
    settings: null,
    sendToLead: async (lead, messages) => (sent.push({ leadId: lead.id, messages }), { sent: true, via: "session" }),
    experts: {
      top: async (input) => (calls.top.push(input), [{ freelancerId: "exp_8" }]),
      sendRequests: async () => ({ sent: [{ freelancerId: "exp_8", proposalId: "prop_8" }], skipped: [] }),
    },
    handoff: { alertTeam: async (input) => calls.alertTeam.push(input) },
    payments: {
      latestForProject: async () => ({ id: "pp_9", status: "PAID" }),
      requestRefund: async (input) => (calls.refunds.push(input), { id: "pp_9", status: "REFUND_PENDING" }),
    },
    now: () => t,
    random: () => 0.5,
    logger: { error() {}, warn() {} },
  });
  const seed = async (phone, patch) => {
    const lead = await store.ensure(phone, { displayName: "Priya" });
    return store.update(lead.id, {
      language: "en",
      projectId: `proj_${phone.slice(-2)}`,
      amount: 23000,
      brief: { origin: BOT_CONTROL_ORIGIN, services: ["website"], answers: [{ q: "What do you do?", a: "Cafe" }] },
      ...patch,
    });
  };
  const followUp = await seed("910000000001", {
    stage: "proposal",
    lastInboundAt: new Date(t - HOUR),
    lastOutboundAt: new Date(t - HOUR + 1000),
    followUpStage: "proposal",
    followUpCount: 0,
    nextFollowUpAt: new Date(t - 1000),
  });
  const other = await seed("910000000002", {
    stage: "proposal",
    brief: { origin: BOT_CONTROL_ORIGIN, services: ["other"], serviceText: "Packaging design" },
    lastInboundAt: new Date(t - HOUR),
    lastOutboundAt: new Date(t - HOUR + 1000),
    followUpStage: "proposal",
    followUpCount: 0,
    nextFollowUpAt: new Date(t - 1000),
  });
  const noAccept = await seed("910000000003", { stage: "sent", requestsSentAt: new Date(t - 25 * HOUR) });
  const refund = await seed("910000000004", { stage: "sent", requestsSentAt: new Date(t - 49 * HOUR), noAcceptNotifiedAt: new Date(t - 24 * HOUR) });

  const result = await scheduler.tick();
  assert.equal(result.followUps, 2);
  assert.equal(result.noAccept24, 1);
  assert.equal(result.noAccept48, 1);
  // The scheduler hands over bare messages (the outbox wraps them as { message }).
  const bodyFor = (lead) => sent.filter((entry) => entry.leadId === lead.id).map((entry) => bodyOf({ message: entry.messages[0] }));
  // round 4 (B2): follow-up 1's own words (a follow-up planned before the change finishes under the older rule).
  assert.deepEqual(bodyFor(followUp), ["Hi! Your website plan is ready. Shall we start your project? Tap below to continue."]);
  assert.equal(bodyFor(other).length, 1);
  assert.doesNotMatch(bodyFor(other)[0], /\{|undefined|null/, "a service the Sales Bot has no key for still reads well");
  assert.deepEqual(buttonIds({ message: sent.find((entry) => entry.leadId === followUp.id).messages[0] }), ["ws_cont", "ws_talk"]);
  assert.equal(calls.top[0].service, "website");
  assert.equal(calls.top[0].projectId, noAccept.projectId);
  assert.deepEqual(calls.refunds, [{ prepaymentId: "pp_9", reason: "No expert accepted within 48 hours" }]);
  assert.match(bodyFor(refund)[0], /refund/i);
  t += 5 * HOUR;
  assert.equal((await scheduler.tick()).noAccept48, 0, "the refund once");
});
