// WS-D: approvals and payment points inside the REAL engine (payments/payment-points.js): the Rules switch
// "Project manager confirms each approval", the next part waiting for the client's payment, the payment
// link with the plan's amounts, daily reminders, the PAYMENT_OVERDUE decision, the release after a payment
// (link or website), running projects, staff sends and the final handover.
//
// The sandbox database (brain/sandbox-world.js), the website SOP, a made-up Razorpay behind the real link
// service (brain/sandbox-payments.js) and a messenger that follows the WS-A contract (FIXED_TEXT_KINDS are
// sent even in draft mode; MONEY_OK_KINDS are checked with allowMoney). No database, no network.
// Run from backend/:  node --test src/modules/ai-pm/__tests__/payments-engine.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

import { createAiPmEngine } from "../engine.js";
import { createComposer } from "../composer.js";
import { createChatReader } from "../chat-reader.js";
import { buildPlan, createPlanStore } from "../plan-builder.js";
import { createSopLibrary, getDefaultSops } from "../sop-library.js";
import { atIst } from "../clock.js";
import { checkOutgoing } from "../guard.js";
import { createSandboxPrisma, seedSandboxProject } from "../brain/sandbox-world.js";
import { createSandboxPayments, preparePaymentPlan, SANDBOX_REVIEWS_URL } from "../brain/sandbox-payments.js";

const quiet = { info() {}, warn() {}, error() {}, log() {}, debug() {} };
const WEEK = { mon: "2027-01-04", tue: "2027-01-05", wed: "2027-01-06", thu: "2027-01-07", fri: "2027-01-08", sat: "2027-01-09", mon2: "2027-01-11" };
const FIXED_TEXT_KINDS = new Set(["HOLDING", "CHANGE_CONFIRM", "INPUT_REQUEST", "INPUT_CHASE", "PAYMENT_REQUEST", "PAYMENT_REMINDER", "HANDOVER", "THANKS", "DELAY_NOTICE"]);
const MONEY_OK_KINDS = new Set(["HOLDING", "PAYMENT_REQUEST", "PAYMENT_REMINDER", "HANDOVER"]);
const PART_DONE = (part) => [1, 2, 3, 4].map((n) => `${n} done https://example.com/bloom/part${part}-task${n}`).join("\n");

const makeWorld = async ({ rules = {}, moneyOkKinds = MONEY_OK_KINDS, reviewsUrl = SANDBOX_REVIEWS_URL } = {}) => {
  let current = atIst(WEEK.mon, 9, 55);
  const now = () => new Date(current);
  const world = createSandboxPrisma({ now });
  const website = getDefaultSops().find((sop) => sop.serviceKey === "website");
  // Round 3: tasks go to their lead role (SOP assignedRole, else phase 1 = client, phase 4 = PM). These tests
  // are about approvals and payments with the expert doing every part, so every step is marked as the expert's.
  const customSop = {
    phases: website.phases.map((phase) => ({ id: String(phase.id), name: phase.name })),
    tasks: website.phases.flatMap((phase) => phase.steps.map((step) => ({ id: String(step.id), title: step.title, phase: String(phase.id), assignedRole: "FREELANCER" }))),
  };
  const people = await seedSandboxProject(world, { title: "Bloom Bakery website", serviceKey: "website", serviceName: "Website", description: "A website", deliverables: ["Home"], customSop, hiredAt: atIst(WEEK.mon, 9, 0) });
  await preparePaymentPlan(world, { projectId: people.project.id, proposalId: people.proposal.id, serviceKey: "website", serviceName: "Website" });
  const payments = createSandboxPayments({ world, now, projectId: people.project.id });

  const messenger = {
    enqueue: async (aiProject, { kind, toRole, toUserId, subject, body, channels, dedupeKey }) => {
      const fresh = await world.aiPmProject.findUnique({ where: { id: aiProject.id } });
      if (fresh.status === "PAUSED" || fresh.status === "STOPPED") return { skipped: "paused" };
      if (fresh.takeoverById) return { skipped: "takeover" };
      if (dedupeKey) {
        const dup = await world.aiPmOutbox.findFirst({ where: { aiProjectId: aiProject.id, dedupeKey } });
        if (dup) return { outbox: dup, status: dup.status, duplicate: true };
      }
      const check = toRole === "PM" ? { ok: true, reasons: [] } : checkOutgoing(`${subject || ""}\n${body}`, { role: toRole, allowMoney: moneyOkKinds.has(kind) });
      const draft = !FIXED_TEXT_KINDS.has(kind) && ((toRole === "CLIENT" && fresh.clientMessageMode === "DRAFT") || (toRole === "FREELANCER" && fresh.freelancerMessageMode === "DRAFT"));
      const status = !check.ok ? "BLOCKED" : draft ? "DRAFT" : "SENT";
      const row = await world.aiPmOutbox.create({ data: { aiProjectId: aiProject.id, kind, toRole, toUserId, subject, body, channels: channels || [], dedupeKey, status, sentAt: status === "SENT" ? now() : null, error: check.ok ? null : check.reasons.join(", ") } });
      return { outbox: row, status, ...(check.ok ? {} : { reasons: check.reasons }) };
    },
    sendDraft: async () => ({ ok: false }),
    discard: async () => ({ ok: false }),
    flushDue: async () => ({ sent: 0 }),
  };

  const engine = createAiPmEngine({
    prisma: world,
    llm: null,
    now,
    logger: quiet,
    sopLibrary: createSopLibrary({ prisma: { aiPmSop: { findMany: async () => [website] } }, logger: quiet }),
    buildPlan,
    planStore: createPlanStore({ prisma: world, now }),
    chatReader: createChatReader({ prisma: world, llm: null, logger: quiet }),
    verifier: { verify: async () => ({ result: "VERIFIED", note: "checked (test)", checkedAt: now() }) },
    composer: createComposer({ llm: null, logger: quiet }),
    messenger,
    notifyUser: async () => null,
    debounceMs: 0,
    payments: payments.service,
    getReviewsUrl: async () => reviewsUrl,
    getBrain: async () => ({ settings: rules }),
  });

  let aiProjectId = null;
  const at = (dayKey, hour, minute = 0) => {
    current = atIst(dayKey, hour, minute);
  };
  const later = (minutes = 10) => {
    current = new Date(current.getTime() + minutes * 60 * 1000);
  };
  const w = {
    world,
    engine,
    people,
    payments,
    at,
    later,
    get id() {
      return aiProjectId;
    },
    start: async () => {
      at(WEEK.mon, 10);
      aiProjectId = (await engine.startProject(people.project.id, { userId: people.pm.id, clientMessageMode: "DRAFT" })).aiProjectId;
      // WS-B2: the first part has steps that need the client; the client sends everything right away.
      later();
      const sent = await world.chatMessage.create({ data: { conversationId: people.conversation.id, senderId: people.client.id, senderName: people.client.fullName, senderRole: "CLIENT", role: "user", content: "I have sent the logo, photos, page text and hosting access.", createdAt: now() } });
      await engine.handleEvent(aiProjectId, { type: "chat_message", messageId: sent.id });
      return aiProjectId;
    },
    daily: async (dayKey) => {
      at(dayKey, 10);
      return engine.runDaily(aiProjectId, { trigger: "test" });
    },
    expertDone: async (part) => {
      later();
      const message = await world.chatMessage.create({ data: { conversationId: people.conversation.id, senderId: people.expert.id, senderName: people.expert.fullName, senderRole: "FREELANCER", role: "user", content: PART_DONE(part), createdAt: now() } });
      return engine.handleEvent(aiProjectId, { type: "chat_message", messageId: message.id });
    },
    approve: async () => {
      later();
      const phase = world.aiPmPhase.rows.find((row) => row.aiProjectId === aiProjectId && row.status === "AWAITING_APPROVAL");
      assert.ok(phase, "a part waits for the client's approval");
      return engine.handleEvent(aiProjectId, { type: "client_approval", phaseId: phase.id, userId: people.client.id });
    },
    pay: async () => {
      later();
      return payments.pay(engine, aiProjectId);
    },
    phases: () => world.aiPmPhase.rows.filter((row) => row.aiProjectId === aiProjectId).sort((a, b) => a.order - b.order),
    tasksOf: (phase) => world.aiPmTask.rows.filter((row) => row.phaseId === phase.id),
    outbox: (filter = {}) => world.aiPmOutbox.rows.filter((row) => row.aiProjectId === aiProjectId && Object.entries(filter).every(([key, value]) => row[key] === value)),
    escalations: (type) => world.aiPmEscalation.rows.filter((row) => row.aiProjectId === aiProjectId && (!type || row.type === type)),
    project: () => world.project.rows.find((row) => row.id === people.project.id),
    aiProject: () => world.aiPmProject.rows.find((row) => row.id === aiProjectId),
    links: () => (world.projectPaymentLink?.rows || []).filter((row) => row.projectId === people.project.id),
  };
  return w;
};

/** Start, first morning, parts 1 and 2 done and approved (Tuesday morning). */
const toPaymentPoint = async (w) => {
  await w.start();
  await w.daily(WEEK.tue);
  await w.expertDone(1);
  await w.approve();
  await w.expertDone(2);
  await w.approve();
};

const sopKeysOf = (w, phase) => w.tasksOf(phase).map((task) => task.sopTaskKey).filter(Boolean).sort();

// ---------------------------------------------------------------------------------------------
// The approval switch
// ---------------------------------------------------------------------------------------------
test("Rules off (default): the client's approval completes the part in Catalance at once; no decision; the next part starts with its tasks", async () => {
  const w = await makeWorld();
  await w.start();
  await w.daily(WEEK.tue);
  await w.expertDone(1);
  const result = await w.approve();
  assert.equal(result.approved, true);
  const [one, two] = w.phases();
  assert.equal(one.status, "APPROVED");
  assert.equal(one.paymentStepStatus, "CONFIRMED");
  assert.deepEqual([...w.project().verifiedTasks].sort(), sopKeysOf(w, one), "the same keys as the PM's Confirm");
  assert.equal(w.escalations("PHASE_READY").length, 0);
  assert.equal(two.status, "IN_PROGRESS");
  // The client also gets a thank-you when they send their files (dedupeKey input-thanks:…): not counted here.
  const thanks = w.outbox({ kind: "THANKS", toRole: "CLIENT" }).filter((row) => !String(row.dedupeKey || "").startsWith("input-thanks:"));
  assert.equal(thanks.length, 1);
  assert.equal(thanks[0].status, "SENT", "a fixed text is sent even when client messages are drafts");
  assert.match(thanks[0].body, /^Thank you for approving "Sign-up & Requirements"|^Thank you for approving "Onboarding & Requirements"/);
  assert.ok(w.outbox({ kind: "NOTE", toRole: "FREELANCER" }).some((row) => row.dedupeKey === `nextup:note:${two.id}`));
  const nextUp = w.outbox({ kind: "DAILY_TASKS" }).find((row) => row.dedupeKey === `nextup:${two.id}`);
  assert.ok(nextUp, "the next part's tasks go out right away (the morning run already happened)");
  assert.match(nextUp.body, /Setup development environment/);
  assert.equal(w.outbox({ kind: "PAYMENT_REQUEST" }).length, 0, "part 2 needs no payment first");
});

test("Rules on: a PHASE_READY decision, Catalance is untouched until the PM confirms; confirming part 2 sends the payment link", async () => {
  const w = await makeWorld({ rules: { pmConfirmsApproval: true } });
  await w.start();
  await w.daily(WEEK.tue);
  await w.expertDone(1);
  await w.approve();
  let [one, two, three] = w.phases();
  assert.equal(one.paymentStepStatus, "READY_FOR_PM");
  assert.deepEqual(w.project().verifiedTasks, [], "the AI does not tick anything");
  assert.equal(w.escalations("PHASE_READY").length, 1);
  assert.equal(two.status, "IN_PROGRESS");

  await w.expertDone(2);
  await w.approve();
  [one, two, three] = w.phases();
  assert.equal(three.status, "AWAITING_PAYMENT", "part 3 waits for the payment after part 2");
  assert.equal(w.outbox({ kind: "PAYMENT_REQUEST" }).length, 0, "not due until part 2 is confirmed in Catalance");
  assert.ok(w.outbox({ kind: "THANKS" }).some((row) => /share the next step with you shortly/.test(row.body)));

  w.later();
  await w.engine.confirmPhasePayment(one.id, { userId: w.people.pm.id });
  assert.equal(w.outbox({ kind: "PAYMENT_REQUEST" }).length, 0);
  w.later();
  await w.engine.confirmPhasePayment(two.id, { userId: w.people.pm.id });
  const [request] = w.outbox({ kind: "PAYMENT_REQUEST" });
  assert.ok(request, "the PM's confirm makes installment 2 due: the link goes out");
  assert.match(request.body, /₹20,000 \+ ₹3,600 GST = ₹23,600/);
  assert.match(request.body, /thank you for approving "Core Execution & 50% Delivery"/);
});

// ---------------------------------------------------------------------------------------------
// Payment points
// ---------------------------------------------------------------------------------------------
test("payment point: the next part waits, the client gets the link with the plan's amounts, the expert hears nothing about money", async () => {
  const w = await makeWorld();
  await toPaymentPoint(w);
  const [, two, three] = w.phases();
  assert.equal(two.paymentStepStatus, "CONFIRMED");
  assert.equal(three.status, "AWAITING_PAYMENT");
  const [request] = w.outbox({ kind: "PAYMENT_REQUEST" });
  assert.equal(request.status, "SENT");
  assert.equal(request.toRole, "CLIENT");
  assert.equal(request.dedupeKey, "pay:request:2");
  assert.equal(
    request.body,
    'Hi Priya, thank you for approving "Core Execution & 50% Delivery". Before we start "Final Execution & 100% Delivery", the next payment is due: 40% of the project, ₹20,000 + ₹3,600 GST = ₹23,600. You can pay securely here: https://rzp.io/i/testlab1'
  );
  assert.equal(request.subject, "Bloom Bakery website: next payment");
  const [link] = w.links();
  assert.equal(link.status, "CREATED");
  assert.equal(link.totalAmount, 23600);
  assert.ok(link.sentAt, "the link is marked as sent");
  const wait = w.outbox({ kind: "NOTE", toRole: "FREELANCER" }).find((row) => row.dedupeKey === `pay:wait:${three.id}`);
  assert.ok(wait);
  assert.equal(checkOutgoing(wait.body, { role: "FREELANCER" }).ok, true, "no money words to the expert");
  assert.ok(!w.outbox({ toRole: "FREELANCER" }).some((row) => /₹|payment/i.test(row.body)));
  assert.equal(w.escalations().length, 0, "no decision needed");
  const state = w.aiProject().settings.payments;
  assert.equal(state.requests[2].status, "SENT");
  assert.ok(state.held[three.id]);
});

test("held part: no tasks in the morning list; one reminder each working morning up to Rules; then a PAYMENT_OVERDUE decision", async () => {
  const w = await makeWorld({ rules: { paymentReminderDays: 2 } });
  await toPaymentPoint(w);
  const three = w.phases()[2];
  const heldTitles = w.tasksOf(three).map((task) => task.title);

  await w.daily(WEEK.wed);
  const wedList = w.outbox({ kind: "DAILY_TASKS" }).find((row) => row.dedupeKey === `daily:${WEEK.wed}`);
  assert.ok(!wedList || heldTitles.every((title) => !wedList.body.includes(title)), "no task of the waiting part");
  assert.ok(w.tasksOf(three).every((task) => task.status === "TODO"));
  let reminders = w.outbox({ kind: "PAYMENT_REMINDER" });
  assert.equal(reminders.length, 1);
  assert.equal(reminders[0].dedupeKey, "pay:remind:2:1");
  assert.match(reminders[0].body, /a gentle reminder: the payment of ₹23,600 for your website is still open/);
  assert.match(reminders[0].body, /https:\/\/rzp\.io\/i\/testlab1/, "the same open link");
  const update = w.outbox({ kind: "PROGRESS" }).find((row) => row.createdAt >= atIst(WEEK.wed, 0));
  assert.ok(update && /starts as soon as the link we sent you is paid/.test(update.body), update?.body);
  assert.equal(checkOutgoing(update.body, { role: "CLIENT" }).ok, true, "the daily update names no amount");

  await w.daily(WEEK.thu);
  reminders = w.outbox({ kind: "PAYMENT_REMINDER" });
  assert.deepEqual(reminders.map((row) => row.dedupeKey), ["pay:remind:2:1", "pay:remind:2:2"]);
  assert.equal(w.escalations("PAYMENT_OVERDUE").length, 0);

  await w.daily(WEEK.fri);
  assert.equal(w.outbox({ kind: "PAYMENT_REMINDER" }).length, 2, "no third reminder");
  const [overdue] = w.escalations("PAYMENT_OVERDUE");
  assert.ok(overdue);
  assert.equal(overdue.dedupeKey, "pay:overdue:2");
  assert.equal(overdue.relatedPhaseId, three.id);
  assert.ok(!/₹/.test(`${overdue.title} ${overdue.whatHappened} ${overdue.decisionNeeded}`), "the PM alert has no amounts");
  assert.match(overdue.decisionNeeded, /Payments card/);

  await w.daily(WEEK.sat);
  assert.equal(w.escalations("PAYMENT_OVERDUE").length, 1, "once");
  assert.equal(w.outbox({ kind: "PAYMENT_REMINDER" }).length, 2);
  assert.equal(w.phases()[2].status, "AWAITING_PAYMENT", "still waiting: a person decides");
});

test("paid by the link: thank you, the part starts and its tasks go out; a repeated webhook changes nothing", async () => {
  const w = await makeWorld();
  await toPaymentPoint(w);
  const outcome = await w.pay();
  assert.ok(!outcome.problem, outcome.problem);
  const three = w.phases()[2];
  assert.equal(three.status, "IN_PROGRESS");
  assert.equal(w.project().spent, 30000, "10,000 + 20,000 (without GST), like the website");
  assert.equal(w.links()[0].status, "PAID");
  const thanks = w.outbox({ kind: "THANKS" }).find((row) => row.dedupeKey === `pay:thanks:${three.id}`);
  assert.equal(thanks.body, 'Thank you, Priya. All set for the next part: work on "Final Execution & 100% Delivery" starts now.');
  assert.ok(w.outbox({ kind: "NOTE" }).some((row) => row.dedupeKey === `pay:go:${three.id}`));
  const nextUp = w.outbox({ kind: "DAILY_TASKS" }).find((row) => row.dedupeKey === `nextup:${three.id}`);
  assert.match(nextUp.body, /Develop all remaining inner pages and features/);
  assert.ok(w.aiProject().settings.payments.paidSeen[2]);
  assert.equal(w.aiProject().settings.payments.held[three.id], undefined);

  const rows = w.world.aiPmOutbox.rows.length;
  const link = w.payments.razorpay.links.get(w.links()[0].razorpayLinkId);
  const payment = [...w.payments.razorpay.paymentRecords.values()][0];
  const rawBody = JSON.stringify({ event: "payment_link.paid", payload: { payment_link: { entity: link }, payment: { entity: payment } } });
  const again = await w.payments.service.handleWebhook({ rawBody, signature: createHmac("sha256", "test_lab_webhook_secret").update(rawBody).digest("hex") });
  assert.equal(again.duplicate, true);
  await w.engine.checkPayments(w.id, { trigger: "test" });
  assert.equal(w.project().spent, 30000);
  assert.equal(w.world.aiPmOutbox.rows.length, rows, "nothing is sent twice");
});

test("paid on the website: the next run releases the part and closes the open link", async () => {
  const w = await makeWorld();
  await toPaymentPoint(w);
  w.project().spent = 30000; // the website's Pay button recorded installment 2
  w.at(WEEK.tue, 17);
  await w.engine.runFollowUp(w.id, { trigger: "test" });
  const three = w.phases()[2];
  assert.equal(three.status, "IN_PROGRESS");
  assert.ok(w.outbox({ kind: "THANKS" }).some((row) => row.dedupeKey === `pay:thanks:${three.id}`));
  assert.equal(w.links()[0].status, "CANCELLED");
  assert.equal(w.links()[0].notes.closeReason, "paid_on_website");
});

test("a running project: an installment already due holds the active part and the morning run sends the link", async () => {
  const w = await makeWorld();
  await w.start();
  const [one, two, three] = w.phases();
  // As if parts 1 and 2 were approved and confirmed before payment points existed.
  for (const phase of [one, two]) {
    Object.assign(phase, { status: "APPROVED", paymentStepStatus: "CONFIRMED" });
    for (const task of w.tasksOf(phase)) task.status = "COMPLETED";
  }
  three.status = "IN_PROGRESS";
  w.project().verifiedTasks = [...sopKeysOf(w, one), ...sopKeysOf(w, two)];
  await w.daily(WEEK.tue);
  assert.equal(w.phases()[2].status, "AWAITING_PAYMENT");
  const [request] = w.outbox({ kind: "PAYMENT_REQUEST" });
  assert.equal(request.dedupeKey, "pay:request:2");
  assert.match(request.body, /^Hi Priya, the next payment for your website is due: 40% of the project, ₹20,000 \+ ₹3,600 GST = ₹23,600\. Work on "Final Execution & 100% Delivery" starts as soon as it is paid\./);
  const list = w.outbox({ kind: "DAILY_TASKS" }).find((row) => row.dedupeKey === `daily:${WEEK.tue}`);
  assert.ok(!list || !w.tasksOf(three).some((task) => list.body.includes(task.title)), "the held part's tasks are not sent");
});

test("staff send the link from the Payments card; refused when nothing is due; the open link is reused", async () => {
  const w = await makeWorld();
  await w.start();
  await assert.rejects(() => w.engine.sendPaymentLink(w.id, { sequence: 2, userId: w.people.pm.id }), (error) => error.statusCode === 409);
  await w.daily(WEEK.tue);
  await w.expertDone(1);
  await w.approve();
  await w.expertDone(2);
  await w.approve();
  w.later();
  await assert.rejects(() => w.engine.sendPaymentLink(w.id, { sequence: 3, userId: w.people.pm.id }), (error) => error.statusCode === 409, "not the one due");
  const result = await w.engine.sendPaymentLink(w.id, { sequence: 2, userId: w.people.pm.id });
  assert.equal(result.sequence, 2);
  assert.equal(result.reused, true);
  assert.equal(result.url, "https://rzp.io/i/testlab1");
  const requests = w.outbox({ kind: "PAYMENT_REQUEST" });
  assert.equal(requests.length, 2);
  assert.match(requests[1].dedupeKey, /^pay:manual:2:/);
  assert.equal(w.aiProject().settings.payments.manual.length, 1);
  assert.equal(w.aiProject().settings.payments.manual[0].by, w.people.pm.id);
});

test("Hinglish client (language auto): the payment request is in Hinglish with the same amounts", async () => {
  const w = await makeWorld({ rules: { language: "auto" } });
  await w.start();
  w.aiProject().settings = { ...w.aiProject().settings, languages: { CLIENT: "hinglish" } };
  await w.daily(WEEK.tue);
  await w.expertDone(1);
  await w.approve();
  await w.expertDone(2);
  await w.approve();
  const [request] = w.outbox({ kind: "PAYMENT_REQUEST" });
  assert.match(request.body, /approve karne ke liye shukriya/);
  assert.match(request.body, /₹20,000 \+ ₹3,600 GST = ₹23,600/);
});

test("a payment request the safety check refuses (messenger without the WS-A kinds) is kept, the PM is told, no reminders and no waiting line", async () => {
  const w = await makeWorld({ moneyOkKinds: new Set() });
  await toPaymentPoint(w);
  const [request] = w.outbox({ kind: "PAYMENT_REQUEST" });
  assert.equal(request.status, "BLOCKED");
  assert.ok(w.escalations("OTHER").some((row) => /safety check/.test(row.title)));
  await w.daily(WEEK.wed);
  assert.equal(w.outbox({ kind: "PAYMENT_REMINDER" }).length, 0);
  const update = w.outbox({ kind: "PROGRESS" }).find((row) => row.createdAt >= atIst(WEEK.wed, 0));
  assert.ok(!update || !/link we sent you/.test(update.body));
});

// ---------------------------------------------------------------------------------------------
// The end
// ---------------------------------------------------------------------------------------------
test("final handover: after the last approval with everything paid, the handover goes out once and the project is delivered", async () => {
  const w = await makeWorld();
  await toPaymentPoint(w);
  await w.pay();
  await w.expertDone(3);
  await w.approve();
  assert.equal(w.phases()[3].status, "AWAITING_PAYMENT");
  assert.equal(w.outbox({ kind: "PAYMENT_REQUEST" }).length, 2);
  await w.pay();
  await w.expertDone(4);
  await w.approve();

  assert.ok(w.phases().every((phase) => phase.status === "APPROVED" && phase.paymentStepStatus === "CONFIRMED"));
  assert.equal(w.project().spent, 50000);
  const [handover] = w.outbox({ kind: "HANDOVER", toRole: "CLIENT" });
  assert.ok(handover);
  assert.equal(handover.status, "SENT");
  assert.equal(handover.dedupeKey, "handover:client");
  assert.equal(handover.subject, "Bloom Bakery website: your project is complete");
  assert.match(handover.body, /^Hi Priya, the work on your website is complete\. Thank you for working with Catalance!/);
  assert.match(handover.body, /Your final files and links:\nhttps:\/\/example\.com\/bloom\/part4-task1/);
  assert.match(handover.body, /A short guide:/);
  assert.ok(handover.body.includes(SANDBOX_REVIEWS_URL));
  // Round 5 (P1): where the logins are (never a password); the offer of another service only with the Rules switch on.
  assert.match(handover.body, /Your logins and access are shared with you in the project chat on Catalance\./);
  assert.doesNotMatch(handover.body, /Need help with SEO/, "Rules: Offer another service at handover is off by default");
  assert.ok(!/[\u2012-\u2015]/.test(handover.body), "no dashes");
  assert.equal(w.outbox({ kind: "HANDOVER", toRole: "FREELANCER" }).length, 1);
  assert.equal(w.aiProject().status, "DELIVERED");
  assert.ok(w.aiProject().settings.payments.handoverAt);

  const result = await w.daily(WEEK.wed);
  assert.deepEqual(result, { skipped: "delivered" });
  assert.equal(w.outbox({ kind: "HANDOVER" }).length, 2, "once");
});

test("final handover without a reviews link leaves the review line out", async () => {
  const w = await makeWorld({ reviewsUrl: "" });
  await toPaymentPoint(w);
  await w.pay();
  await w.expertDone(3);
  await w.approve();
  await w.pay();
  await w.expertDone(4);
  await w.approve();
  const [handover] = w.outbox({ kind: "HANDOVER", toRole: "CLIENT" });
  assert.ok(handover);
  assert.ok(!/review/i.test(handover.body));
});

// ---------------------------------------------------------------------------------------------
// After a refund (WS-F1)
// ---------------------------------------------------------------------------------------------
test("after a payment was refunded in full (spent lowered), the AI never asks for money on the project", async () => {
  const w = await makeWorld();
  const lookups = [];
  w.world.projectRefund = {
    findFirst: async (args) => {
      lookups.push(args);
      return { id: "refund-1" };
    },
  };
  await toPaymentPoint(w);
  assert.ok(lookups.some((args) => args?.where?.status === "PROCESSED" && args?.where?.spentDelta?.gt === 0), JSON.stringify(lookups[0]));
  assert.equal(w.outbox({ kind: "PAYMENT_REQUEST" }).length, 0, "no payment link");
  assert.ok(!w.phases().some((phase) => phase.status === "AWAITING_PAYMENT"), "no part is held for a payment");
  await w.daily(WEEK.wed);
  assert.equal(w.outbox({ kind: "PAYMENT_REMINDER" }).length, 0, "no reminder");
  assert.equal(w.escalations("PAYMENT_OVERDUE").length, 0);
  assert.ok(w.aiProject().settings.paymentsStoppedByRefund, "noted once on the project");
});

test("PAYMENT_OVERDUE decision: \"Remind the client\" sends the payment link again (amount and link), not a general reminder", async () => {
  // Round 5 (P2): the manager's button needs the decision open: Who handles each event → the manager.
  const w = await makeWorld({ rules: { paymentReminderDays: 1, handlePaymentOverdue: "manager" } });
  await toPaymentPoint(w);
  await w.daily(WEEK.wed);
  await w.daily(WEEK.thu);
  const [overdue] = w.escalations("PAYMENT_OVERDUE");
  assert.ok(overdue, "the decision is there");
  assert.doesNotMatch(overdue.whatHappened, /\d{4}-\d{2}-\d{2}/, "dates are written like other decisions (Tue 5 Jan)");
  const before = w.outbox({ kind: "PAYMENT_REQUEST" }).length;
  const done = await w.engine.escalationAction(overdue.id, { action: "remind_client" }, { userId: w.people.pm.id });
  assert.equal(done.action, "remind_client");
  const requests = w.outbox({ kind: "PAYMENT_REQUEST" });
  assert.equal(requests.length, before + 1, "one more payment message");
  const last = requests[requests.length - 1];
  assert.match(last.body, /₹23,600/);
  assert.match(last.body, /https:\/\/rzp\.io\/i\/testlab1/, "the same open link");
  assert.equal(w.outbox({ kind: "REMINDER" }).filter((row) => row.toRole === "CLIENT" && /waiting for a reply from you/.test(row.body)).length, 0, "no general reminder");
});
