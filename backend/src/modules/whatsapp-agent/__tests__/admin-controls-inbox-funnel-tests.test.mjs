// Admin controls, 28 Dec spec: Control 15 (take over / hand back, the Inbox lead panel), Control 16
// (the funnel steps of the Bot Control flow and the report), the Sales Bot contract (trackStep,
// noteClientMessage, wa_resume), {plan} per service and Control 13 (saved test chats).
// Fakes only: no database, no network, no AI.

import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { createAgent } from "../agent.js";
import { createSessionStore } from "../session-store.js";
import { createWhatsappSender } from "../whatsapp-sender.js";
import { buildText } from "../whatsapp-payloads.js";
import { validateContent, validateTests, applyTeachOperations } from "../brain/content.js";
import { createBrainStore } from "../brain/store.js";
import { createBrainAdminRouter } from "../brain/admin-router.js";
import { TRANSLATIONS } from "../brain/messages-i18n.js";
import { defaultText } from "../brain/messages.js";
import { paymentPlanLine } from "../brain/prompt.js";
import { runTestChat, starterTests, TEST_CHECKS } from "../brain/test-chats.js";
import { buildFunnelReport, funnelRange, funnelServiceKey } from "../funnel-report.js";
import { DEFAULT_SERVICE_ORDER } from "../brain/settings.js";

const quiet = { info() {}, warn() {}, error() {}, log() {} };
const PHONE = "919876543210";
const T0 = Date.UTC(2026, 11, 28, 6, 0);
const STORE_TEXT = "An online store for my bakery with cake ordering, payments, delivery slots";
const WEBSITE_PLAN = "20% to start, 40% after the design is approved and 40% before going live";
const DEFAULT_PLAN = "20% to start, 40% after phase 2 (the first half of the work) is approved and 40% after phase 3, before the final handover";

const bodyOf = (entry) => entry.message.interactive?.body?.text ?? entry.message.text?.body ?? "";
const buttonIds = (entry) => (entry.message.interactive?.action?.buttons || []).map((b) => b.reply.id);
const allText = (out) => out.map(bodyOf).join("\n---\n");
const cardOf = (out) => out.find((entry) => buttonIds(entry).some((id) => id.startsWith("wa_opt:") || id.startsWith("wa_accept:")));

const SERVICES = [
  { id: "website_uiux", name: "Web Development" },
  { id: "seo", name: "SEO" },
  { id: "branding", name: "Branding" },
];

const makePlatform = ({ user = null, servicePlan = null } = {}) => {
  const box = { user: user ? { ...user } : null, projects: new Map(), planAsks: [] };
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
    notifyAdminsOfHandoff: async () => 1,
    listClientProjects: async () => [...box.projects.values()].map((p) => ({ ...p, _count: { proposals: 0 } })),
    listProjectProposals: async () => [],
    getProject: async (id) => box.projects.get(id) || null,
    generateProposalMarkdown: async ({ draft }) => ({ markdown: `# ${draft.title}\n\n## Overview\n${draft.description}` }),
    createProjectFromDraft: async ({ user: owner, draft, status }) => {
      const project = { id: `proj_${box.projects.size + 1}`, ownerId: owner.id, title: draft.title, budget: draft.budget, status: status || "OPEN", description: draft.description };
      box.projects.set(project.id, project);
      return project;
    },
    updateProjectFromDraft: async ({ projectId }) => ({ id: projectId }),
    setProjectBudget: async ({ projectId, amount }) => {
      box.projects.get(projectId).budget = amount;
      return { id: projectId, budget: amount };
    },
    matchFreelancers: async () => [],
    ...(servicePlan
      ? {
          getServicePaymentPlan: async (input) => {
            box.planAsks.push(input);
            return servicePlan;
          },
        }
      : {}),
  };
};

const makeSales = () => {
  const calls = { handle: [], start: [], resend: [], track: [], note: [], optOut: [] };
  return {
    calls,
    handle: async (turn) => {
      calls.handle.push(turn.text);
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
    resendPayLink: async (turn) => {
      calls.resend.push(turn.text);
      await turn.reply(buildText("[PAY LINK AGAIN]"));
      return true;
    },
    trackStep: async (input) => {
      calls.track.push(input);
    },
    noteClientMessage: async (input) => {
      calls.note.push(input);
    },
    setOptOut: async (phone, value) => {
      calls.optOut.push([phone, value]);
    },
  };
};

const setup = ({ platform = makePlatform(), salesFlow = makeSales(), content = null, engine, takenOver = false, preview = false, withSales = true } = {}) => {
  const store = createSessionStore({ forceMemory: true, logger: quiet });
  const sender = createWhatsappSender({ dryRun: true, logger: quiet });
  const funnel = [];
  const live = content ? validateContent(content).value : null;
  const agent = createAgent({
    platform,
    store,
    sender,
    llm: null,
    frontendUrl: "https://catalance.test",
    jwtSecret: "s".repeat(40),
    logger: quiet,
    now: () => T0,
    brain: { getLive: async () => live },
    ...(engine ? { engine } : {}),
    ...(preview ? { preview: true } : {}),
    ...(withSales && salesFlow ? { salesFlow, isSalesFlowEnabled: () => true } : {}),
    takeover: { isTakenOver: async () => takenOver },
    recordFunnelStep: async (event) => {
      funnel.push(event);
      return true;
    },
  });
  const say = async (text, buttonId = null) => {
    const before = sender.outbox.length;
    const result = await agent.handleMessage({ phone: PHONE, text, buttonId, senderName: "Priya Shah" });
    return Object.assign(sender.outbox.slice(before), { result });
  };
  return { say, store, platform, salesFlow, funnel, session: () => store.load(PHONE) };
};

const CLIENT = { id: "c1", fullName: "Priya Shah", role: "CLIENT", roles: ["CLIENT"], phone: PHONE, email: "p@x.in" };

/** Up to the one price with [Accept ₹X] (round 4: no two-option card). */
const toPrice = async (run, serviceId = "website_uiux", description = STORE_TEXT) => {
  await run.say("", "wa_new");
  await run.say("", `wa_svc:${serviceId}`);
  await run.say(description);
  return run.say("", "wa_tl:t2");
};
/** Up to the proposal and its pay step: the price, then Accept. */
const toProposal = async (run, serviceId = "website_uiux", description = STORE_TEXT) => {
  const price = await toPrice(run, serviceId, description);
  return run.say("", buttonIds(cardOf(price))[0]);
};

// ================================================================== Control 15: take over
for (const engine of ["bot_control", "sales_bot"]) {
  test(`take over (${engine}): the bot sends nothing; STOP is still recorded, silently`, async () => {
    const run = setup({ platform: makePlatform({ user: CLIENT }), engine, takenOver: true });
    let out = await run.say("hi");
    assert.equal(out.length, 0, "nothing sent");
    assert.deepEqual(out.result, { status: "paused", reason: "takeover" });
    assert.equal(run.salesFlow.calls.handle.length, 0, "the Sales Bot is not asked either");
    out = await run.say("STOP");
    assert.equal(out.length, 0, "no confirmation either: the team is in the chat");
    assert.deepEqual(run.salesFlow.calls.optOut, [[PHONE, true]]);
    assert.equal((await run.session()).state.optedOut, true);
    assert.equal(run.funnel.length, 0);
    // noteClientMessage only for Bot Control chats.
    assert.equal(run.salesFlow.calls.note.length, engine === "bot_control" ? 2 : 0);
  });
}

test("hand back: the bot answers again from the next message", async () => {
  const run = setup({ platform: makePlatform({ user: CLIENT }), takenOver: false });
  const out = await run.say("hi");
  assert.ok(out.length > 0);
  assert.equal(out.result.status, "handled");
});

// ================================================================== Control 16: funnel steps
test("funnel: the Bot Control flow records started, service_picked, price_shown, proposal_made and option_picked once each", async () => {
  const run = setup({ platform: makePlatform({ user: CLIENT }) });
  const card = cardOf(await toPrice(run));
  assert.ok(card, "the price card");
  assert.match(buttonIds(card)[0], /^wa_accept:\d+$/);
  await run.say("", buttonIds(card)[0]);
  await run.say("", buttonIds(card)[0]); // a second tap is not a second step (nor a second proposal)
  const steps = run.funnel.map((event) => event.step);
  assert.deepEqual(steps, ["started", "service_picked", "price_shown", "proposal_made", "option_picked"]);
  assert.ok(run.funnel.every((event) => event.engine === "bot_control" && event.phone === PHONE));
  assert.ok(run.funnel.filter((event) => event.step !== "started").every((event) => event.service === "website_uiux"));
  // Round 4 (B1): Accept is the funnel's option_picked.
  assert.deepEqual(run.funnel.find((event) => event.step === "option_picked").data, { option: "accepted", scope: "recommended" });
  assert.equal(run.platform.box.projects.size, 1, "one proposal");
  assert.equal(run.salesFlow.calls.start.length, 2, "the pay link again");
});

test("funnel: the preview records nothing", async () => {
  const run = setup({ platform: makePlatform({ user: CLIENT }), preview: true, withSales: false });
  const card = cardOf(await toPrice(run));
  assert.ok(card);
  await run.say("", buttonIds(card)[0]);
  assert.equal(run.funnel.length, 0);
});

test("funnel: Talk to a human is recorded when the bot's own handoff runs (no Sales Bot)", async () => {
  const run = setup({ platform: makePlatform({ user: CLIENT }), withSales: false });
  await run.say("", "wa_human");
  assert.deepEqual(run.funnel.map((event) => event.step), ["talk_to_human"]);
});

// ================================================================== the Sales Bot contract
test("sales contract: trackStep at service_picked, price_shown and proposal_made (the recommended amount); noteClientMessage on every message", async () => {
  const run = setup({ platform: makePlatform({ user: CLIENT }) });
  const price = await toPrice(run);
  const card = cardOf(price);
  await run.say("", buttonIds(card)[0]);
  const calls = run.salesFlow.calls.track;
  assert.deepEqual(calls.map((call) => call.step), ["service_picked", "price_shown", "proposal_made"]);
  assert.ok(calls.every((call) => call.phone === PHONE && call.service === "website_uiux" && call.turn && call.language === "en"));
  const proposal = calls.at(-1);
  assert.equal(proposal.projectId, "proj_1");
  const accepted = Number(String(bodyOf(card)).match(/Your price: \*₹([\d,]+)\*/)[1].replace(/,/g, ""));
  assert.equal(proposal.amount, accepted, "the accepted price");
  assert.ok(card);
  assert.equal(run.salesFlow.calls.note.length, 5, "one per inbound message");
  assert.deepEqual(run.salesFlow.calls.note[0], { phone: PHONE });
});

test("wa_resume: re-asks the open question, re-sends the proposal card, or the payment link once an option is picked", async () => {
  const run = setup({ platform: makePlatform({ user: CLIENT }) });
  await run.say("", "wa_new");
  const asked = await run.say("", "wa_svc:website_uiux");
  let out = await run.say("", "wa_resume");
  assert.ok(bodyOf(asked.at(-1)).endsWith(bodyOf(out.at(-1))), "the same question again (without the price range said before it)");

  await run.say(STORE_TEXT);
  const card = cardOf(await run.say("", "wa_tl:t2"));
  out = await run.say("", "wa_resume");
  assert.deepEqual(buttonIds(cardOf(out)), buttonIds(card), "the price card with its buttons");

  await run.say("", buttonIds(card)[0]);
  out = await run.say("", "wa_resume");
  assert.equal(run.salesFlow.calls.resend.length, 1);
  assert.match(allText(out), /\[PAY LINK AGAIN\]/);
});

// ================================================================== {plan}
test("{plan}: a website says the website plan; SEO says the default plan; a service's own plan is used", async () => {
  let run = setup({ platform: makePlatform({ user: CLIENT }) });
  assert.ok(allText(await toProposal(run)).includes(`Pay in parts, each + 18% GST: ${WEBSITE_PLAN}.`));

  run = setup({ platform: makePlatform({ user: CLIENT }) });
  assert.ok(allText(await toProposal(run, "seo", "Rank my bakery website on Google in Pune")).includes(`Pay in parts, each + 18% GST: ${DEFAULT_PLAN}.`));

  const own = { parts: [{ percentage: 50, dueAfterCompletedPhases: 0, label: { en: "to start" } }, { percentage: 50, dueAfterCompletedPhases: 2, label: { en: "at handover" } }] };
  const platform = makePlatform({ user: CLIENT, servicePlan: own });
  run = setup({ platform });
  const text = allText(await toProposal(run, "branding", "A logo for my cafe in Pune"));
  assert.ok(text.includes("Pay in parts, each + 18% GST: 50% to start and 50% at handover."), text);
  assert.equal(platform.box.planAsks[0].serviceKey, "branding");
});

test("{plan}: an admin text without {plan} still works; the built-in texts have {plan} in every language", async () => {
  const run = setup({ platform: makePlatform({ user: CLIENT }), content: { messages: { "proposal.plan": "Pay in three parts." } } });
  const text = allText(await toProposal(run));
  assert.ok(text.includes("Pay in three parts."));
  assert.ok(!text.includes("{plan}"));
  assert.ok(defaultText("proposal.plan").includes("{plan}"));
  assert.ok(TRANSLATIONS.hi["proposal.plan"].includes("{plan}"));
  assert.ok(TRANSLATIONS.hinglish["proposal.plan"].includes("{plan}"));
  assert.match(paymentPlanLine("hi"), /^भुगतान हिस्सों में, हर एक \+ 18% GST: 20% शुरू करने के लिए/);
});

// ================================================================== Control 16: the report
test("funnel report: people per step, per day (India time) and per service, with the conversion from the step before", () => {
  const at = (iso) => new Date(iso);
  const rows = [
    { phone: "9876543210", engine: "bot_control", step: "started", service: null, createdAt: at("2026-12-27T05:00:00Z") },
    { phone: "919876543210", engine: "bot_control", step: "service_picked", service: "website_uiux", createdAt: at("2026-12-27T05:01:00Z") },
    { phone: "919876543210", engine: "bot_control", step: "price_shown", service: "website_uiux", createdAt: at("2026-12-27T05:02:00Z") },
    { phone: "919876543210", engine: "bot_control", step: "price_shown", service: "website_uiux", createdAt: at("2026-12-27T05:03:00Z") },
    { phone: "919811111111", engine: "sales_bot", step: "started", service: null, createdAt: at("2026-12-27T19:00:00Z") }, // 00:30 IST on the 28th
    { phone: "919811111111", engine: "sales_bot", step: "service_picked", service: "seo", createdAt: at("2026-12-27T19:01:00Z") },
    { phone: "919822222222", engine: "sales_bot", step: "started", service: null, createdAt: at("2026-12-28T06:00:00Z") },
    { phone: "919822222222", engine: "sales_bot", step: "talk_to_human", service: null, createdAt: at("2026-12-28T06:01:00Z") },
    { phone: "919833333333", engine: "bot_control", step: "started", service: null, createdAt: at("2026-10-01T06:00:00Z") }, // before the range
  ];
  const report = buildFunnelReport(rows, { now: Date.parse("2026-12-29T10:00:00Z") });
  assert.equal(report.from, "2026-11-30");
  assert.equal(report.to, "2026-12-29");
  assert.equal(report.days.length, 30);
  assert.deepEqual(report.totals.counts, { started: 3, service_picked: 2, price_shown: 1, proposal_made: 0, option_picked: 0, paid: 0, talk_to_human: 1 });
  assert.equal(report.totals.conversion.service_picked, 67);
  assert.equal(report.totals.conversion.price_shown, 50);
  assert.equal(report.totals.conversion.option_picked, null, "nobody at the step before");
  assert.equal(report.totals.conversion.talk_to_human, 33);
  const day = (key) => report.days.find((entry) => entry.day === key).counts;
  assert.equal(day("2026-12-27").started, 1);
  assert.equal(day("2026-12-28").started, 2, "19:00 UTC is the next day in India");
  const website = report.services.find((row) => row.service === "website_uiux");
  assert.equal(website.counts.started, 1, "'started' counts for the service the number picked");
  assert.equal(report.services.find((row) => row.service === "none").counts.talk_to_human, 1);

  const sales = buildFunnelReport(rows, { now: Date.parse("2026-12-29T10:00:00Z"), engine: "sales_bot" });
  assert.equal(sales.totals.counts.started, 2);
  const seo = buildFunnelReport(rows, { now: Date.parse("2026-12-29T10:00:00Z"), service: "seo" });
  assert.deepEqual([seo.totals.counts.started, seo.totals.counts.service_picked], [1, 1]);
  assert.equal(funnelServiceKey("website"), "website_uiux", "the Sales Bot's keys are the same service");
  assert.deepEqual(funnelRange({ from: "2026-12-10", to: "2026-12-01" }).from, "2026-12-01", "swapped dates are put in order");
});

// ================================================================== Control 13: saved test chats
const createFakePrisma = () => {
  const rows = [];
  let id = 0;
  let clock = Date.parse("2026-12-25T10:00:00Z");
  const tick = () => new Date((clock += 1000));
  const matches = (row, where = {}) =>
    Object.entries(where).every(([key, condition]) => {
      if (condition && typeof condition === "object" && !(condition instanceof Date)) {
        if ("in" in condition) return condition.in.includes(row[key]);
        if ("not" in condition) return row[key] !== condition.not;
      }
      return row[key] === condition;
    });
  const sorted = (list, orderBy) => {
    if (!orderBy) return list;
    const [[key, dir]] = Object.entries(orderBy);
    return [...list].sort((a, b) => ((a[key] ?? -Infinity) > (b[key] ?? -Infinity) ? 1 : -1) * (dir === "desc" ? -1 : 1));
  };
  const pick = (row, select) => (row && select ? Object.fromEntries(Object.keys(select).map((key) => [key, row[key]])) : row ? { ...row } : null);
  return {
    rows,
    whatsAppBotBrain: {
      findFirst: async ({ where, orderBy, select } = {}) => pick(sorted(rows.filter((r) => matches(r, where)), orderBy)[0] || null, select),
      findMany: async ({ where, orderBy, take, select } = {}) => sorted(rows.filter((r) => matches(r, where)), orderBy).slice(0, take).map((r) => pick(r, select)),
      findUnique: async ({ where }) => pick(rows.find((r) => matches(r, where)) || null),
      create: async ({ data }) => {
        const row = { id: `row_${(id += 1)}`, version: null, note: null, createdById: null, publishedAt: null, ...data, createdAt: tick(), updatedAt: tick() };
        rows.push(row);
        return { ...row };
      },
      // Like Prisma: an updatedAt given in the data is kept.
      update: async ({ where, data }) => {
        const row = rows.find((r) => r.id === where.id);
        Object.assign(row, { updatedAt: tick() }, data);
        return { ...row };
      },
      updateMany: async ({ where, data }) => {
        const hit = rows.filter((r) => matches(r, where));
        hit.forEach((r) => Object.assign(r, data, { updatedAt: tick() }));
        return { count: hit.length };
      },
      deleteMany: async ({ where }) => {
        const before = rows.length;
        for (let i = rows.length - 1; i >= 0; i -= 1) if (matches(rows[i], where)) rows.splice(i, 1);
        return { count: before - rows.length };
      },
    },
  };
};

const A_TEST = { name: "Bakery website", serviceId: "website_uiux", persona: "client", steps: [{ type: "text", text: "I need a website for my bakery in Pune, live in 3 weeks" }] };

test("test chats: validated in the content; the AI helper never edits them; 12 starter tests, one per service", () => {
  const checked = validateContent({ tests: [A_TEST, { name: "", serviceId: "", steps: [] }, { name: "No steps", serviceId: "seo", steps: [{ type: "text", text: " " }] }] });
  assert.equal(checked.value.tests.length, 2, "the empty one is dropped");
  assert.match(checked.errors.join("\n"), /Test chat 3 \("No steps"\): add at least one step/);
  assert.deepEqual(checked.value.tests[0].steps, A_TEST.steps);
  assert.match(checked.value.tests[0].id, /^test_/);
  assert.deepEqual(validateTests([{ ...A_TEST, steps: [{ type: "tap" }] }]).value[0].steps, [{ type: "tap", button: "first" }]);

  const taught = applyTeachOperations({ tests: checked.value.tests.slice(0, 1) }, { tests: [], faqs: [{ question: "Q?", answer: "A." }] });
  assert.equal(taught.content.tests.length, 1, "teach keeps the tests as they are");

  // round 8 (lead): one per service, then the 7 launch tests (senior's 2 Jan list 3.10).
  const starters = starterTests().filter((entry) => entry.id.startsWith("starter_"));
  assert.equal(starterTests().length, starters.length + 7);
  assert.deepEqual(starters.map((entry) => entry.serviceId), [...DEFAULT_SERVICE_ORDER]);
  for (const entry of starters) {
    assert.equal(validateTests([entry]).errors.length, 0);
    assert.match(entry.steps[0].text, /\bin [A-Z][a-z]+\b/, `${entry.serviceId}: a city`);
    assert.match(entry.steps[0].text, /\b(weeks?|months?|month)\b/, `${entry.serviceId}: a timeline`);
  }
});

test("test chats: versioned with the content; a page save or publish without tests keeps them; saving them keeps the draft's updatedAt", async () => {
  const prisma = createFakePrisma();
  const store = createBrainStore({ prisma, logger: quiet });
  const draft = await store.saveDraft({ content: { instructions: "Be kind." } });
  const saved = await store.saveTests({ tests: [A_TEST] });
  assert.equal(saved.tests.length, 1);
  assert.equal(new Date(saved.draft.updatedAt).getTime(), new Date(draft.updatedAt).getTime(), "no conflict for the page");
  assert.equal((await store.getState()).draft.content.instructions, "Be kind.", "the rest of the draft is kept");

  // The Bot Control page saves and publishes content without a tests key.
  await store.saveDraft({ content: { instructions: "Be very kind." }, expectedUpdatedAt: draft.updatedAt });
  assert.equal((await store.getState()).draft.content.tests.length, 1);
  await store.publish({ content: { instructions: "Be very kind." } });
  const live = await store.getLive();
  assert.equal(live.tests.length, 1);
  assert.equal(live.tests[0].name, "Bakery website");
  // A new draft from the page (no draft now): the live version's tests carry over.
  await store.saveDraft({ content: { instructions: "Again." } });
  assert.equal((await store.getState()).draft.content.tests.length, 1);
  await assert.rejects(store.saveTests({ tests: [{ name: "x", serviceId: "", steps: [] }] }), /fix the test chats/);
});

const runnerBase = () => ({
  listServices: async () => SERVICES.map((service) => ({ ...service })),
  getServiceFlow: async () => null,
  parseBudget: async () => null,
});

test("test chats: the website starter test passes every check through the real preview", async () => {
  const test0 = starterTests().find((entry) => entry.serviceId === "website_uiux");
  const out = await runTestChat({ test: test0, content: null, basePlatform: runnerBase(), getChangeRounds: async () => 3 });
  assert.equal(out.done, true);
  const failed = out.result.checks.filter((check) => !check.passed);
  assert.deepEqual(failed, [], JSON.stringify(failed));
  assert.deepEqual(out.result.checks.map((check) => check.id), TEST_CHECKS.map((check) => check.id));
  assert.ok(out.result.transcript.some((entry) => entry.from === "bot"));
  assert.equal(out.result.transcript[0].from, "client");
});

test("test chats: an admin payment-plan text without {plan} fails the plan check and says why", async () => {
  const content = validateContent({ messages: { "proposal.plan": "Pay in three parts." } }).value;
  const out = await runTestChat({ test: { ...A_TEST, id: "t1" }, content, basePlatform: runnerBase() });
  const plan = out.result.checks.find((check) => check.id === "right_plan");
  assert.equal(plan.passed, false);
  assert.match(plan.detail, /has no \{plan\}/);
  assert.equal(out.result.passed, false);
});

test("test chats: a tap on a button that is not there stops the test; a long test carries on with resume", async () => {
  let out = await runTestChat({ test: { ...A_TEST, id: "t2", steps: [...A_TEST.steps, { type: "tap", button: "wa_nothing" }] }, content: null, basePlatform: runnerBase() });
  assert.match(out.result.stopped, /no "wa_nothing" button/);
  let clock = 0;
  out = await runTestChat({ test: { ...A_TEST, id: "t3" }, content: null, basePlatform: runnerBase(), budgetMs: 0, now: () => (clock += 1) });
  assert.equal(out.done, false);
  out = await runTestChat({ test: { ...A_TEST, id: "t3" }, content: null, basePlatform: runnerBase(), resume: out.resume });
  assert.equal(out.done, true);
  assert.equal(out.result.passed, true);
});

test("test chats admin API: list (starters when none), save into the draft, run one", async () => {
  const store = createBrainStore({ prisma: createFakePrisma(), logger: quiet });
  const app = express();
  const auth = [(req, _res, next) => ((req.user = { id: "admin1", role: "ADMIN" }), next())];
  app.use("/brain", createBrainAdminRouter({ getStore: async () => store, getLlm: async () => null, getPlatform: async () => runnerBase(), getPriceTable: async () => null, auth }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/brain`;
  const call = async (method, path, body) => {
    const res = await fetch(`${base}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  try {
    let res = await call("GET", "/tests");
    assert.equal(res.status, 200);
    assert.deepEqual(res.json.data.tests, []);
    assert.equal(res.json.data.starters.length, 12 + 7); // round 8 (lead): 12 per service + 7 launch tests
    assert.equal(res.json.data.launch.length, 7);
    assert.deepEqual(res.json.data.services.map((s) => s.id), ["website_uiux", "seo", "branding"]);
    res = await call("PUT", "/tests", { tests: [A_TEST] });
    assert.equal(res.status, 200);
    res = await call("GET", "/tests");
    assert.equal(res.json.data.source, "draft");
    assert.equal(res.json.data.tests.length, 1);
    res = await call("POST", "/tests/run", { testId: res.json.data.tests[0].id });
    assert.equal(res.status, 200);
    assert.equal(res.json.data.done, true);
    assert.equal(res.json.data.result.passed, true, JSON.stringify(res.json.data.result.checks.filter((c) => !c.passed)));
    res = await call("POST", "/tests/run", { test: { name: "x", serviceId: "seo", steps: [] } });
    assert.equal(res.status, 400);
    res = await call("POST", "/tests/run", { all: true });
    assert.equal(res.json.data.results.length + res.json.data.notRun.length, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
