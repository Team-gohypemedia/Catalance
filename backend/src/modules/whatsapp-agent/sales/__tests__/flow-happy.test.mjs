// Part F: the sales flow end to end through the agent, with fakes for every outside part.
import test from "node:test";
import assert from "node:assert/strict";

import { verifyMagicLinkToken } from "../../magic-link.js";
import { getAnswer } from "../answers.js";
import { proposalPagePath } from "../constants.js";
import {
  PHONE,
  SECRET,
  allText,
  bodyOf,
  buttonIds,
  buttonTitles,
  ctaText,
  ctaUrl,
  makeExperts,
  makeHandoff,
  makePlanner,
  makeUnderstander,
  rowIds,
  setupSales,
  startSales,
} from "./flow-fakes.helper.mjs";

test("happy path: hi → welcome → Hire an expert → hello list → business → AI questions → inspiration → options → proposal → paid → experts → requests", async () => {
  const s = setupSales();
  // 1. a new number's "hi": the Catalance welcome; "Hire an expert" opens the sales hello
  let { out } = await s.say("hi");
  assert.deepEqual(buttonIds(out[0]), ["wa_role:client", "wa_role:freelancer"]);
  ({ out } = await s.say("Hire an expert", "wa_role:client"));
  assert.equal((await s.lead()).stage, "hello", "the sales flow answered");
  assert.equal(out.length, 1);
  assert.equal(bodyOf(out[0]), getAnswer("hello", "en"));
  assert.ok(rowIds(out[0]).includes("ws_svc:website"));
  assert.ok(!JSON.stringify(out).includes("wa_role"));

  // 2. service → business list
  ({ out } = await s.say("Website", "ws_svc:website", { messageId: "wamid.2" }));
  assert.ok(rowIds(out[0]).includes("ws_biz:restaurant"));
  assert.equal(s.understander.calls.length, 0, "a button tap never calls understand()");

  // 2b. business → first AI question (buttons), inspiration prefetched with the find() input
  ({ out } = await s.say("Restaurant / Cafe", "ws_biz:restaurant"));
  assert.equal(bodyOf(out[0]), "What should the website do for you most?");
  assert.deepEqual(buttonIds(out[0]), ["ws_ans:goal:0", "ws_ans:goal:1", "ws_ans:goal:2"]);
  assert.equal(s.inspiration.calls[0][0], "prefetch");
  let lead = await s.lead();
  assert.equal(lead.stage, "understand");
  assert.equal(lead.brief.questionCount, 1);

  // invalid answer → short "didn't get that" + the same question again
  ({ out } = await s.say("asdfgh", null, { messageId: "wamid.3" }));
  assert.deepEqual(s.sender.typings, ["wamid.3"], "typing indicator before the understand() call");
  assert.match(bodyOf(out[0]), /didn.t get that/i);
  assert.deepEqual(buttonIds(out[0]), ["ws_ans:goal:0", "ws_ans:goal:1", "ws_ans:goal:2"]);
  lead = await s.lead();
  assert.equal(lead.brief.topics?.goal, undefined, "gibberish is never saved");

  // price mid-step → the whole range from the price table, then the same step
  ({ out } = await s.say("how much for a website?"));
  assert.match(bodyOf(out[0]), /₹5,000/);
  assert.match(bodyOf(out[0]), /₹1 lakh\+/);
  assert.deepEqual(buttonIds(out[1]), ["ws_ans:goal:0", "ws_ans:goal:1", "ws_ans:goal:2"]);
  assert.equal((await s.lead()).stage, "understand");

  // answers by button → the recommendation → done → inspiration
  ({ out } = await s.say("Take orders", "ws_ans:goal:1"));
  assert.match(bodyOf(out[0]), /Shall I include these\?/);
  ({ out } = await s.say("Yes, add these", "ws_ans:must_haves:0"));
  assert.match(bodyOf(out[0]), /https:\/\/cafe-one\.example/);
  assert.match(bodyOf(out[0]), /1\. Warm cafe site with menu https:\/\/cafe-one\.example\n2\./);
  assert.deepEqual(buttonIds(out[1]), ["ws_style:1", "ws_style:2", "ws_style:3"]);
  const findCall = s.inspiration.calls.find((c) => c[0] === "find")[1];
  const prefetchCall = s.inspiration.calls.find((c) => c[0] === "prefetch")[1];
  assert.equal(findCall.service, prefetchCall.service);
  assert.equal(findCall.businessText, prefetchCall.businessText);
  assert.equal(findCall.language, prefetchCall.language);
  lead = await s.lead();
  assert.equal(lead.brief.recommendation.accepted, true);
  assert.ok(!s.planner.calls.some((c) => (c.brief.asked || []).includes("budget")));

  // style → options with the recommended budget (the lead gave none)
  ({ out } = await s.say("Style 2", "ws_style:2"));
  assert.equal(out.length, 1);
  assert.match(bodyOf(out[0]), /₹12,000 to ₹23,000/);
  assert.match(bodyOf(out[0]), /menu, WhatsApp, Google Maps/);
  assert.match(bodyOf(out[0]), /Plus GST/);
  assert.deepEqual(buttonIds(out[0]), ["ws_opt:basic", "ws_opt:recommended", "ws_talk"]);
  assert.deepEqual(buttonTitles(out[0]).slice(0, 2), ["Basic ₹12,000", "Recommended ₹23,000"]);

  // option → summary + proposal (DRAFT project, silent account) + pay link + [Talk][View proposal]
  ({ out } = await s.say("Recommended ₹23,000", "ws_opt:recommended"));
  assert.match(bodyOf(out[0]), /Here's what you told me/);
  const created = s.platform.calls.find((c) => c[0] === "createProjectFromDraft")[1];
  assert.equal(created.status, "DRAFT");
  assert.equal(created.draft.budget, 23000);
  assert.equal(created.draft.serviceKey, "website_uiux");
  assert.match(created.markdown, /20%/);
  assert.match(created.markdown, /If we can't assign an expert within 48 hours, you get a full refund/);
  assert.doesNotMatch(created.markdown, /20% back/);
  const account = s.platform.calls.find((c) => c[0] === "createWhatsappUser")[1];
  assert.equal(account.role, "CLIENT");
  assert.equal(account.fullName, "Ravi Kumar", "a real-looking WhatsApp name is used");
  assert.equal(ctaUrl(out[1]), "https://rzp.io/l/pp_1");
  assert.equal(ctaText(out[1]), "Start for ₹5,428");
  assert.equal(out.length, 2, "round 4 (B1): nothing after the pay message");
  assert.equal(s.metaCalls.length, 1);
  assert.deepEqual(s.handoff.calls.find((c) => c[0] === "alertHighValue"), ["alertHighValue", 23000]);
  lead = await s.lead();
  assert.equal(lead.stage, "proposal");
  assert.equal(lead.projectId, "proj_1");
  assert.equal(lead.amount, 23000);
  assert.ok(lead.lastOutboundAt && lead.lastInboundAt);
  assert.equal(lead.followUpStage, "proposal", "planFollowUp ran after the turn");

  // View proposal → magic link (button tap) to the proposal page
  ({ out } = await s.say("View proposal", "ws_view"));
  const url = new URL(ctaUrl(out[0]));
  assert.equal(url.pathname, "/wa/continue");
  const payload = verifyMagicLinkToken(url.searchParams.get("token"), { jwtSecret: SECRET });
  assert.equal(payload.redirectTo, proposalPagePath("proj_1"));
  const session = await s.store.load(PHONE);
  assert.ok(session.state.magic.some((entry) => entry.jti === payload.jti), "jti saved like sendWebsiteLink");

  // 6. paid (from D) → "Payment received" + invoice note, in the 24 h window; round 5 (P3): then the
  // expert cards and [Let us choose][Talk] right away (was one message with [See experts]).
  const before = s.sender.outbox.length;
  const paid = await s.salesFlow.onPaid({ prepayment: s.payments.rows[0], lead: null });
  assert.deepEqual(paid, { sent: true, via: "session" });
  const paidMsg = s.sender.outbox[before];
  assert.match(bodyOf(paidMsg), /Payment received/);
  assert.match(bodyOf(paidMsg), /payment receipt/);
  assert.deepEqual(buttonIds(paidMsg), []);
  const offered = s.sender.outbox.slice(before + 1);
  assert.equal(offered.length, 4, "3 cards + the footer");
  assert.deepEqual(buttonIds(offered[3]), ["ws_choose", "ws_talk"]);
  assert.equal((await s.lead()).stage, "experts");
  assert.equal((await s.salesFlow.onPaid({ prepayment: s.payments.rows[0] })).duplicate, true, "onPaid is idempotent");

  // 7. experts (an older [See experts] still works) → 3 cards (Expert rules, default 3; image header when
  // there is a photo) + [Let us choose][Talk]
  ({ out } = await s.say("See experts", "ws_experts"));
  assert.equal(out.length, 4);
  assert.deepEqual(out[0].message.interactive.header, { type: "image", image: { link: "https://cdn.example/asha.jpg" } });
  assert.match(bodyOf(out[0]), /Rating 4\.8\/5 \(12 reviews\)/);
  assert.doesNotMatch(allText(out), /★/);
  assert.match(bodyOf(out[0]), /9 projects done/);
  assert.match(bodyOf(out[1]), /New/);
  assert.deepEqual(buttonIds(out[0]), ["ws_req:fl_1"]);
  assert.deepEqual(buttonIds(out[3]), ["ws_choose", "ws_talk"]);
  assert.equal((await s.lead()).stage, "experts");

  // Let us choose → the best matches shown get the requests + one add-on offer (once)
  ({ out } = await s.say("Let us choose", "ws_choose"));
  assert.deepEqual(s.experts.calls.find((c) => c[0] === "sendRequests")[1].freelancerIds, ["fl_1", "fl_2", "fl_3"]);
  assert.match(bodyOf(out[0]), /sent your project to the 3 experts/);
  assert.equal((await s.lead()).brief.autoChoose.how, "client_tap");
  assert.deepEqual(buttonIds(out[1]), ["ws_addon:yes", "ws_addon:no"]);
  lead = await s.lead();
  assert.equal(lead.stage, "sent");
  assert.ok(lead.requestsSentAt);
  assert.ok(lead.addOnOfferedAt);
  ({ out } = await s.say("Send request", "ws_req:fl_4"));
  assert.match(bodyOf(out[0]), /Sent to 4 experts/);
  assert.equal(out.length, 1, "the add-on is offered only once");

  // 8. hire → acceptance.hire (it sends the confirmation itself)
  ({ out } = await s.say("Hire Asha", "ws_hire:prop_fl_1_0"));
  assert.deepEqual(s.acceptance.calls, [["hire", "prop_fl_1_0"]]);
  assert.equal(out.length, 0);
  assert.equal((await s.lead()).stage, "hired");

  // every message of the flow went through the checker, without the judge
  assert.ok(s.checker.calls.length >= 20);
  assert.ok(s.checker.calls.every((c) => c.ctx.judge === false));
});

test("Hindi greeting gets the Hindi hello", async () => {
  const s = setupSales();
  const { out } = await startSales(s, "नमस्ते");
  assert.equal(bodyOf(out[0]), getAnswer("hello", "hi"));
  assert.match(bodyOf(out[0]), /[\u0900-\u097F]/);
  assert.equal((await s.lead()).language, "hi");
});

test("a Click-to-WhatsApp ad for websites skips to the business question with hello_service", async () => {
  const s = setupSales();
  const referral = { headline: "Get your business website", source_url: "https://fb.me/ad1", source_type: "ad", ctwa_clid: "clid-123" };
  const { out } = await s.say("Hi", null, { referral });
  assert.equal(bodyOf(out[0]), getAnswer("hello_service", "en", { service: "website" }));
  assert.ok(rowIds(out[0]).includes("ws_biz:clinic"));
  const lead = await s.lead();
  assert.equal(lead.ctwaClid, "clid-123");
  assert.equal(lead.referral.headline, "Get your business website");
  assert.deepEqual(lead.brief.services, ["website"]);
});

test("a full first message skips the steps it answers; a budget gives options without budget_reco and the 4,248 pay link", async () => {
  const understander = makeUnderstander({
    "Need a website for my cafe Brew Point in Delhi, budget 18k": {
      fields: { services: ["website"], business: "restaurant", businessText: "cafe", businessName: "Brew Point", city: "Delhi", budget: 18000 },
    },
  });
  const planner = makePlanner([
    { kind: "question", topic: "budget", text: "What's your budget?", options: [] },
    { kind: "question", topic: "goal", text: "What should the website do for you most?", options: [{ title: "Get enquiries" }, { title: "Take orders" }] },
  ]);
  const s = setupSales({ understander, planner });
  let { out } = await s.say("Need a website for my cafe Brew Point in Delhi, budget 18k");
  assert.equal(out.length, 1);
  assert.equal(bodyOf(out[0]), "What should the website do for you most?", "no hello, no business list, never the budget question");
  let lead = await s.lead();
  assert.equal(lead.brief.businessName, "Brew Point");
  assert.equal(lead.brief.city, "Delhi");
  assert.ok(lead.brief.asked.includes("budget"));

  ({ out } = await s.say("Take orders", "ws_ans:goal:1"));
  // inspiration
  ({ out } = await s.say("Style 1", "ws_style:1"));
  assert.doesNotMatch(bodyOf(out[0]), /recommend a budget/);
  assert.match(bodyOf(out[0]), /Brew Point/);
  assert.deepEqual(buttonTitles(out[0]).slice(0, 2), ["Basic ₹12,000", "Recommended ₹18,000"]);
  ({ out } = await s.say("Recommended", "ws_opt:recommended"));
  assert.equal(ctaText(out[1]), "Start for ₹4,248");
  assert.match(bodyOf(out[1]), /₹18,000 \+ GST/);
  lead = await s.lead();
  assert.equal(lead.amount, 18000);
  const created = s.platform.calls.find((c) => c[0] === "createProjectFromDraft")[1];
  assert.match(created.draft.title, /Brew Point/);
  assert.match(created.markdown, /4,248/);
});

test("discount: a smaller scope at their number (never a plain discount); without a number the nearest cheaper scope", async () => {
  const s = setupSales();
  await startSales(s);
  await s.say("", "ws_svc:website");
  await s.say("", "ws_biz:restaurant");
  await s.say("", "ws_ans:goal:0");
  await s.say("", "ws_ans:must_haves:0");
  await s.say("", "ws_style:1");
  let { out } = await s.say("can you do it for less? 15000");
  assert.match(bodyOf(out[0]), /₹15,000/);
  assert.match(bodyOf(out[0]), /Business website/);
  assert.deepEqual(buttonIds(out[0]), ["ws_opt:smaller", "ws_talk"]);
  ({ out } = await s.say("Go with ₹15,000", "ws_opt:smaller"));
  assert.equal((await s.lead()).amount, 15000);

  const t = setupSales();
  await startSales(t);
  await t.say("", "ws_svc:website");
  await t.say("", "ws_biz:restaurant");
  await t.say("", "ws_ans:goal:0");
  await t.say("", "ws_ans:must_haves:0");
  await t.say("", "ws_style:1");
  ({ out } = await t.say("any discount?"));
  assert.match(bodyOf(out[0]), /Landing page/);
  assert.match(bodyOf(out[0]), /₹9,000/);
});

test("₹30,000+: Talk to an expert comes first, and the proposal alerts the team", async () => {
  const s = setupSales();
  await s.say("hi");
  await s.say("", "ws_svc:app");
  await s.say("", "ws_biz:shop");
  await s.say("", "ws_ans:goal:0");
  await s.say("", "ws_ans:must_haves:0");
  let { out } = await s.say("", "ws_style:1");
  assert.deepEqual(buttonIds(out[0]), ["ws_talk", "ws_opt:basic", "ws_opt:recommended"]);
  ({ out } = await s.say("", "ws_opt:basic"));
  assert.deepEqual(s.handoff.calls.find((c) => c[0] === "alertHighValue"), ["alertHighValue", 57000]);
});

test("name rule: a WhatsApp name that isn't a real name → name_q once before the proposal", async () => {
  const s = setupSales();
  const opts = { senderName: "~ ✨" };
  await startSales(s, "hi", opts);
  await s.say("", "ws_svc:website", opts);
  await s.say("", "ws_biz:restaurant", opts);
  await s.say("", "ws_ans:goal:0", opts);
  await s.say("", "ws_ans:must_haves:0", opts);
  await s.say("", "ws_style:1", opts);
  let { out } = await s.say("", "ws_opt:basic", opts);
  assert.equal(out.length, 1);
  assert.equal(bodyOf(out[0]), getAnswer("name_q", "en"));
  ({ out } = await s.say("Priya Sharma", null, opts));
  assert.match(bodyOf(out[0]), /Here's what you told me/);
  assert.equal(s.platform.calls.find((c) => c[0] === "createWhatsappUser")[1].fullName, "Priya Sharma");
  assert.equal((await s.lead()).displayName, "Priya Sharma");
});

test("payment failed → one friendly retry with a fresh link + Talk; never a second retry", async () => {
  const s = setupSales();
  await s.say("hi");
  await s.say("", "ws_svc:website");
  await s.say("", "ws_biz:restaurant");
  await s.say("", "ws_ans:goal:0");
  await s.say("", "ws_ans:must_haves:0");
  await s.say("", "ws_style:1");
  await s.say("", "ws_opt:basic");
  const first = s.payments.rows[0];
  let before = s.sender.outbox.length;
  const result = await s.salesFlow.onFailed({ prepayment: first });
  assert.equal(result.sent, true);
  const sent = s.sender.outbox.slice(before);
  assert.equal(ctaUrl(sent[0]), "https://rzp.io/l/pp_2");
  assert.equal(ctaText(sent[0]), "Try again");
  assert.deepEqual(buttonIds(sent[1]), ["ws_talk"]);
  assert.deepEqual(s.payments.calls.filter((c) => c[0] === "createLink").at(-1)[1].retryOf, "pp_1");
  before = s.sender.outbox.length;
  assert.equal((await s.salesFlow.onFailed({ prepayment: s.payments.rows[1] })).reason, "retry_used");
  assert.equal((await s.salesFlow.onFailed({ prepayment: first })).duplicate, true);
  assert.equal(s.sender.outbox.length, before);
});

test("later / think stop follow-ups (stage kept); a later hi gets welcome back; busy sets a reminder; stop", async () => {
  const s = setupSales();
  await startSales(s);
  await s.say("", "ws_svc:website");
  let { out } = await s.say("later");
  assert.equal(bodyOf(out[0]), getAnswer("later", "en"));
  let lead = await s.lead();
  assert.equal(lead.followUpsStopped, true);
  assert.equal(lead.stage, "business");
  ({ out } = await s.say("hi"));
  assert.equal(bodyOf(out[0]), getAnswer("welcome_back", "en", { service: "website" }));
  assert.deepEqual(buttonIds(out[0]), ["ws_cont", "ws_new", "ws_talk"]);
  assert.deepEqual(buttonTitles(out[0]), ["Continue", "New project", "Talk to a human"]);
  assert.equal((await s.lead()).followUpsStopped, false, "after later, a hi may resume follow-ups");
  ({ out } = await s.say("Continue", "ws_cont"));
  assert.ok(rowIds(out[0]).includes("ws_biz:restaurant"));

  ({ out } = await s.say("I'm busy right now"));
  assert.deepEqual(buttonIds(out[0]), ["ws_remind:evening", "ws_remind:tomorrow", "ws_remind:no"]);
  ({ out } = await s.say("This evening", "ws_remind:evening"));
  lead = await s.lead();
  assert.equal(new Date(lead.remindAt).toISOString(), "2026-12-23T13:30:00.000Z", "7 pm IST");

  ({ out } = await s.say("stop"));
  lead = await s.lead();
  assert.equal(lead.followUpsStopped, true);
  assert.ok(lead.brief.optOut, "STOP is permanent");
});

test("'I want to talk to a person' → wa.me link (and after-hours note outside hours)", async () => {
  const s = setupSales({ handoff: makeHandoff({ outsideHours: true }) });
  await startSales(s);
  const { out } = await s.say("I want to talk to a person");
  assert.match(ctaUrl(out[0]), /^https:\/\/wa\.me\/918447788703/);
  assert.equal(ctaText(out[0]), "Talk to a human");
  assert.match(bodyOf(out[0]), new RegExp(getAnswer("after_hours", "en").slice(0, 20)));
  assert.deepEqual(s.handoff.calls.find((c) => c[0] === "talkToExpert")[1].reason, "typed");
});

test("a freelancer gets the absolute expert signup link and leaves the sales flow", async () => {
  const s = setupSales();
  await startSales(s);
  let { out } = await s.say("I'm a freelancer");
  assert.match(bodyOf(out[0]), /https:\/\/catalance\.test\/signin\/phone\?role=freelancer&redirect=\/freelancer\/onboarding/);
  assert.equal((await s.lead()).stage, "stopped");
  ({ out } = await s.say("hi"));
  assert.deepEqual(buttonIds(out[0]), ["wa_role:client", "wa_role:freelancer"], "the old onboarding takes over");
});

test("side questions are answered from facts, then the step is asked again; unknown → Talk to a human", async () => {
  const s = setupSales();
  await startSales(s);
  let { out } = await s.say("how long does it take?");
  assert.equal(bodyOf(out[0]), "Most websites take 2 to 3 weeks.");
  assert.ok(rowIds(out[1]).includes("ws_svc:website"));
  ({ out } = await s.say("what is your refund policy for aliens?"));
  assert.deepEqual(buttonIds(out[0]), ["ws_talk"]);
  ({ out } = await s.say("is this a scam?"));
  assert.equal(bodyOf(out[0]), getAnswer("trust.scam", "en"));
});

test("voice notes get the voice_note reply and the current step again", async () => {
  const s = setupSales();
  await startSales(s);
  const { out } = await s.say("[AUDIO message]");
  assert.equal(bodyOf(out[0]), getAnswer("voice_note", "en"));
  assert.ok(rowIds(out[1]).includes("ws_svc:website"));
});

test("no experts found → kindly tell the lead and alert the team once", async () => {
  const s = setupSales({ experts: makeExperts({ cards: [] }) });
  await s.say("hi");
  await s.say("", "ws_svc:website");
  await s.say("", "ws_biz:restaurant");
  await s.say("", "ws_ans:goal:0");
  await s.say("", "ws_ans:must_haves:0");
  await s.say("", "ws_style:1");
  await s.say("", "ws_opt:basic");
  await s.salesFlow.onPaid({ prepayment: s.payments.rows[0] });
  let { out } = await s.say("", "ws_experts");
  assert.equal(bodyOf(out[0]), getAnswer("still_finding", "en"));
  ({ out } = await s.say("", "ws_experts"));
  assert.equal(s.handoff.calls.filter((c) => c[0] === "alertTeam" && /No experts/.test(c[1])).length, 1);
});

test("a known client: menu still works; project-like text and Start a project go to the sales flow", async () => {
  const s = setupSales();
  s.platform.users.set("u_9", { id: "u_9", fullName: "Meera Iyer", role: "CLIENT", roles: ["CLIENT"], phone: PHONE });
  let { out, result } = await s.say("menu");
  assert.equal(result.sales, undefined);
  assert.ok(JSON.stringify(out).includes("wa_"), "the agent's own menu");
  ({ out, result } = await s.say("", "wa_new"));
  assert.equal(result.sales, true);
  assert.ok(rowIds(out[0]).includes("ws_svc:website"));
  // with an active lead: "menu" is still the agent's menu
  ({ out, result } = await s.say("menu"));
  assert.equal(result.sales, undefined);
  ({ out, result } = await s.say("", "ws_svc:website"));
  assert.equal(result.sales, true);
});

test("the agent's notifyClientOfResponse is skipped for sales-flow projects", async () => {
  const s = setupSales();
  await s.say("hi");
  await s.say("", "ws_svc:website");
  await s.say("", "ws_biz:restaurant");
  await s.say("", "ws_ans:goal:0");
  await s.say("", "ws_ans:must_haves:0");
  await s.say("", "ws_style:1");
  await s.say("", "ws_opt:basic");
  assert.equal(await s.salesFlow.hasLeadForProject("proj_1"), true);
  assert.equal(await s.salesFlow.hasLeadForProject("proj_x"), false);
});

test("switch off → exactly the old agent (onboarding); allowlist off for this number → old agent", async () => {
  const off = setupSales({ enabled: false });
  let { out, result } = await off.say("hi");
  assert.deepEqual(buttonIds(out[0]), ["wa_role:client", "wa_role:freelancer"]);
  assert.equal(result.sales, undefined);
  assert.equal(await off.lead(), null);

  const notListed = setupSales({ isSalesFlowEnabled: (phone) => phone.endsWith("1111111111") });
  ({ out } = await notListed.say("hi"));
  assert.deepEqual(buttonIds(out[0]), ["wa_role:client", "wa_role:freelancer"]);
  ({ out } = await startSales(notListed, "hi", { phone: "911111111111" }));
  assert.ok(rowIds(out[0]).includes("ws_svc:website"));
});

test("Razorpay not configured → proposal still sent, kind note, Talk offered, team alerted", async () => {
  const { makePayments } = await import("./flow-fakes.helper.mjs");
  const s = setupSales({ payments: makePayments({ failCreate: "RAZORPAY_NOT_CONFIGURED" }) });
  await s.say("hi");
  await s.say("", "ws_svc:website");
  await s.say("", "ws_biz:restaurant");
  await s.say("", "ws_ans:goal:0");
  await s.say("", "ws_ans:must_haves:0");
  await s.say("", "ws_style:1");
  const { out } = await s.say("", "ws_opt:basic");
  assert.match(bodyOf(out[1]), /payment link here shortly/);
  assert.deepEqual(buttonIds(out[2]), ["ws_talk", "ws_view"]);
  assert.ok(s.handoff.calls.some((c) => c[0] === "alertTeam" && /pay link/.test(c[1])));
  assert.equal((await s.lead()).stage, "proposal");
  assert.ok(!allText(out).includes("undefined"));
});

test("a message the agent handles itself still counts as the lead replying (lastInboundAt)", async () => {
  const s = setupSales();
  s.platform.users.set("u_9", { id: "u_9", fullName: "Meera Iyer", role: "CLIENT", roles: ["CLIENT"], phone: PHONE });
  const lead = await s.leadStore.ensure(PHONE, {});
  assert.equal(lead.lastInboundAt, null);
  const { result } = await s.say("menu");
  assert.equal(result.sales, undefined);
  assert.ok((await s.lead()).lastInboundAt);
});
