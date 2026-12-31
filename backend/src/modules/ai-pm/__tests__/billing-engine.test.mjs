// Round 4 (F): monthly billing inside the REAL engine (billing/monthly-billing.js) on the sandbox database:
// month 2 is made, its link goes out N days before, ONE reminder, the payment (a made-up Razorpay link and
// its signed webhook through the real link service) marks the month paid, adds the fee to Project.spent and
// makes month 3, the month's plan starts on its start day; unpaid on the start day the client is told and
// the PM gets a decision; deleted / paused / one-time / old projects are left alone. No database, no network.
// Run from backend/:  node --test src/modules/ai-pm/__tests__/billing-engine.test.mjs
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
import { createSandboxRazorpay } from "../brain/sandbox-payments.js";
import { createInstallmentLinkService } from "../payments/installment-links.js";
import { buildPaymentTracker } from "../payments/tracker.js";
import { recordProjectPeriodPayment, loadBillingProject, monthlyFeeOf } from "../../projects/monthly-billing/billing-service.js";
import { readProjectBilling } from "../../projects/monthly-billing/billing-periods.js";

const quiet = { info() {}, warn() {}, error() {}, log() {}, debug() {} };
const SECRET = "billing_test_webhook_secret";
const FIXED_TEXT_KINDS = new Set(["HOLDING", "CHANGE_CONFIRM", "INPUT_REQUEST", "INPUT_CHASE", "PAYMENT_REQUEST", "PAYMENT_REMINDER", "HANDOVER", "THANKS", "DELAY_NOTICE"]);
const MONEY_OK_KINDS = new Set(["HOLDING", "PAYMENT_REQUEST", "PAYMENT_REMINDER", "HANDOVER"]);
const MONTHLY_PLAN = { parts: [{ percentage: 100, dueAfterCompletedPhases: 0, label: { en: "to start" } }], billing: { mode: "monthly", linkDaysBefore: 3, reminderAfterDays: 2 } };
const SPLIT_PLAN = { parts: [{ percentage: 50, dueAfterCompletedPhases: 0, label: { en: "to start" } }, { percentage: 50, dueAfterCompletedPhases: 2, label: { en: "after phase 2" } }], billing: { mode: "monthly" } };
const ONE_TIME_PLAN = { parts: [{ percentage: 100, dueAfterCompletedPhases: 0, label: { en: "to start" } }] };

const makeWorld = async ({ plan = MONTHLY_PLAN, paidMonthOne = true } = {}) => {
  let current = atIst("2027-01-04", 10, 0);
  const now = () => new Date(current);
  const world = createSandboxPrisma({ now });
  const social = getDefaultSops().find((sop) => sop.serviceKey === "social_media");
  const customSop = {
    phases: social.phases.map((phase) => ({ id: String(phase.id), name: phase.name })),
    tasks: social.phases.flatMap((phase) => phase.steps.map((step) => ({ id: String(step.id), title: step.title, phase: String(phase.id), assignedRole: "FREELANCER" }))),
  };
  const people = await seedSandboxProject(world, { title: "Bloom Bakery social media", serviceKey: "social_media", serviceName: "Social Media", description: "Posts", deliverables: ["Posts"], customSop, timeline: "1 month", hiredAt: now() });
  await world.proposal.update({ where: { id: people.proposal.id }, data: { amount: 10000 } });
  await world.project.update({ where: { id: people.project.id }, data: { paymentPlan: plan === null ? null : structuredClone(plan), spent: 0 } });
  const fee = monthlyFeeOf(await loadBillingProject(world, people.project.id));
  const firstPart = plan?.parts?.[0]?.percentage ?? 100;
  if (paidMonthOne) await world.project.update({ where: { id: people.project.id }, data: { spent: Math.round((fee * firstPart) / 100) } });

  const razorpay = createSandboxRazorpay({ now: () => now().getTime() });
  const notices = [];
  const service = createInstallmentLinkService({
    prisma: world,
    razorpay,
    webhookSecret: SECRET,
    now: () => now().getTime(),
    logger: quiet,
    recordPayment: async () => {
      throw new Error("an installment was recorded in a month test");
    },
    recordPeriodPayment: (args) => recordProjectPeriodPayment({ prisma: world, now, logger: quiet, ...args, deps: { notifyUser: async (userId, payload) => notices.push({ userId, ...payload }) } }),
    alertTeam: async () => null,
    getLegalName: async () => "Catalance",
  });

  const messenger = {
    enqueue: async (aiProject, { kind, toRole, toUserId, subject, body, channels, dedupeKey }) => {
      const fresh = await world.aiPmProject.findUnique({ where: { id: aiProject.id } });
      if (fresh.status === "PAUSED" || fresh.status === "STOPPED") return { skipped: "paused" };
      if (fresh.takeoverById && toRole !== "PM") return { skipped: "takeover" };
      if (dedupeKey) {
        const dup = await world.aiPmOutbox.findFirst({ where: { aiProjectId: aiProject.id, dedupeKey } });
        if (dup) return { outbox: dup, status: dup.status, duplicate: true };
      }
      const check = toRole === "PM" ? { ok: true, reasons: [] } : checkOutgoing(`${subject || ""}\n${body}`, { role: toRole, allowMoney: MONEY_OK_KINDS.has(kind) });
      const draft = !FIXED_TEXT_KINDS.has(kind) && toRole === "CLIENT" && fresh.clientMessageMode === "DRAFT";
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
    sopLibrary: createSopLibrary({ prisma: { aiPmSop: { findMany: async () => [social] } }, logger: quiet }),
    buildPlan,
    planStore: createPlanStore({ prisma: world, now }),
    chatReader: createChatReader({ prisma: world, llm: null, logger: quiet }),
    verifier: { verify: async () => ({ result: "VERIFIED", note: "checked (test)", checkedAt: now() }) },
    composer: createComposer({ llm: null, logger: quiet }),
    messenger,
    notifyUser: async () => null,
    debounceMs: 0,
    payments: service,
    getBrain: async () => ({ settings: {} }),
    findMonthlyProjectIds: async () => [people.project.id],
  });
  const { aiProjectId } = await engine.startProject(people.project.id, { userId: people.pm.id, clientMessageMode: "AUTO" });

  const projectId = people.project.id;
  return {
    world,
    engine,
    people,
    fee,
    notices,
    razorpay,
    service,
    aiProjectId,
    at: (dayKey, hour, minute = 0) => {
      current = atIst(dayKey, hour, minute);
    },
    tick: () => engine.runMonthlyBillingAll({ trigger: "test" }),
    periods: () => (world.projectBillingPeriod?.rows || []).filter((row) => row.projectId === projectId).sort((a, b) => a.periodNumber - b.periodNumber),
    outbox: (prefix) => world.aiPmOutbox.rows.filter((row) => row.aiProjectId === aiProjectId && String(row.dedupeKey || "").startsWith(prefix)),
    escalations: (prefix) => world.aiPmEscalation.rows.filter((row) => row.aiProjectId === aiProjectId && String(row.dedupeKey || "").startsWith(prefix)),
    project: () => world.project.rows.find((row) => row.id === projectId),
    phases: () => world.aiPmPhase.rows.filter((row) => row.aiProjectId === aiProjectId).sort((a, b) => a.order - b.order),
    links: () => (world.projectPaymentLink?.rows || []).filter((row) => row.projectId === projectId),
    payOpenLink: async () => {
      const link = (world.projectPaymentLink?.rows || []).find((row) => row.projectId === projectId && row.status === "CREATED");
      const paid = razorpay.payLink(link.razorpayLinkId);
      const rawBody = JSON.stringify({ entity: "event", event: "payment_link.paid", payload: { payment_link: { entity: paid.link }, payment: { entity: paid.payment } } });
      const signature = createHmac("sha256", SECRET).update(rawBody).digest("hex");
      return service.handleWebhook({ rawBody, signature });
    },
  };
};

test("monthly project: month 2 is made 30 days after the start, the link goes out 3 days before, ONE reminder", async () => {
  const w = await makeWorld();
  await w.tick();
  const [two] = w.periods();
  assert.equal(two.periodNumber, 2);
  assert.equal(two.status, "UPCOMING");
  assert.equal(new Date(two.startsOn).toISOString(), atIst("2027-02-03", 10, 0).toISOString(), "30 days after month 1 started");
  assert.equal(two.amount, w.fee, "the full monthly fee");
  assert.equal(two.gstAmount, Math.round(w.fee * 0.18));

  w.at("2027-01-31", 9, 0);
  await w.tick();
  assert.equal(w.outbox("month:request:").length, 0, "not before 3 days ahead");

  w.at("2027-01-31", 10, 30);
  await w.tick();
  const requests = w.outbox("month:request:");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].kind, "PAYMENT_REQUEST");
  assert.equal(requests[0].status, "SENT");
  const total = `₹${(w.fee + Math.round(w.fee * 0.18)).toLocaleString("en-IN")}`;
  assert.ok(requests[0].body.includes(total), "the fee + GST total is in the text");
  assert.match(requests[0].body, /starts on Wednesday 3 February/);
  assert.match(requests[0].body, /https:\/\/rzp\.io\/i\/testlab1/);
  assert.doesNotMatch(requests[0].body, /round/i, "no round numbers in the text");
  const [link] = w.links();
  assert.equal(link.installment, 1002, "a month link, not an installment");
  assert.equal(link.totalAmount, w.fee + Math.round(w.fee * 0.18));
  assert.equal(w.periods()[0].status, "LINK_SENT");

  w.at("2027-02-01", 11, 0);
  await w.tick();
  assert.equal(w.outbox("month:remind:").length, 0, "the reminder waits 2 days");
  w.at("2027-02-02", 11, 0);
  await w.tick();
  w.at("2027-02-02", 15, 0);
  await w.tick();
  assert.equal(w.outbox("month:remind:").length, 1, "exactly one reminder");
  assert.ok(w.periods()[0].remindedAt);
  assert.equal(w.links().length, 1, "the reminder reuses the open link");
});

test("payment: the month is PAID once, Project.spent grows by the fee, month 3 is made, the plan starts on the start day", async () => {
  const w = await makeWorld();
  await w.tick();
  w.at("2027-01-31", 10, 30);
  await w.tick();
  const spentBefore = w.project().spent;
  w.at("2027-02-01", 12, 0);
  const result = await w.payOpenLink();
  assert.equal(result.recorded, true);
  const [two, three] = w.periods();
  assert.equal(two.status, "PAID");
  assert.equal(w.project().spent, spentBefore + w.fee, "revenue counts the month (GST is not part of spent)");
  assert.equal(three.periodNumber, 3);
  assert.equal(three.status, "UPCOMING");
  assert.equal(new Date(three.startsOn).toISOString(), atIst("2027-03-05", 10, 0).toISOString(), "paid early: 30 days after month 2's start day");
  assert.equal(w.notices.length, 1, "the expert is told their share");
  assert.equal(w.notices[0].data.billingPeriod, 2);
  assert.ok(two.expertShare > 0 && two.expertShare < w.fee, "the expert's share, never the client price");
  assert.doesNotMatch(w.notices[0].message, new RegExp(String(w.fee)));

  // A second webhook for the same link never counts twice.
  const again = await w.payOpenLink().catch(() => null);
  assert.ok(!again?.recorded);
  assert.equal(w.project().spent, spentBefore + w.fee);

  const phasesBefore = w.phases().length;
  await w.tick();
  assert.equal(w.outbox("month:paid:2").length, 1, "a thank-you when paid before the month starts");
  assert.equal(w.phases().length, phasesBefore, "the month's plan waits for its start day");

  w.at("2027-02-03", 10, 30);
  await w.tick();
  const added = w.phases().slice(phasesBefore);
  assert.equal(added.length, 4, "the SOP's phases for the new month");
  assert.ok(added.every((phase) => /^Month 2: /.test(phase.name)));
  assert.equal(added[0].status, "IN_PROGRESS");
  assert.ok(w.periods()[0].aiPlanStartedAt);
  const newTasks = w.world.aiPmTask.rows.filter((task) => added.some((phase) => phase.id === task.phaseId));
  assert.ok(newTasks.length > 0 && newTasks.every((task) => task.sopTaskKey === null), "month tasks never touch Project.verifiedTasks");
  assert.equal(w.outbox("month:started:2:client").length, 1);
  assert.equal(w.outbox("month:started:2:expert").length, 1);
  assert.doesNotMatch(w.outbox("month:started:2:expert")[0].body, /₹|fee|pay/i, "no money to the expert");

  await w.tick();
  assert.equal(w.phases().length, phasesBefore + 4, "never added twice");

  // The Payments card lists the months.
  const tracker = buildPaymentTracker({ project: w.project(), plan: null, links: w.links(), billing: readProjectBilling(w.project()), periods: w.periods(), available: true, billingAvailable: true, now: new Date(atIst("2027-02-03", 11, 0)) });
  assert.deepEqual(tracker.billing.months.map((month) => [month.periodNumber, month.status]), [[2, "PAID"], [3, "UPCOMING"]]);
  assert.equal(tracker.installments.length, 0);
});

test("unpaid on the start day: the client is told the month starts after payment, the PM gets a decision, no new tasks", async () => {
  const w = await makeWorld();
  await w.tick();
  w.at("2027-01-31", 10, 30);
  await w.tick();
  const phasesBefore = w.phases().length;
  w.at("2027-02-03", 10, 30);
  await w.tick();
  const [two] = w.periods();
  assert.equal(two.status, "OVERDUE");
  const notes = w.outbox("month:overdue:");
  assert.equal(notes.length, 1);
  assert.match(notes[0].body, /starts as soon as the monthly fee/);
  assert.equal(w.escalations("month:overdue:2").length, 1, "the project manager is alerted");
  assert.equal(w.phases().length, phasesBefore, "no new month tasks");
  w.at("2027-02-04", 10, 30);
  await w.tick();
  assert.equal(w.outbox("month:overdue:").length, 1, "told once");
  assert.equal(w.outbox("month:remind:").length, 0, "no reminder after the start day");

  // Paid late: the month starts at once, month 3 counts 30 days from the payment.
  const result = await w.payOpenLink();
  assert.equal(result.recorded, true);
  await w.tick();
  assert.ok(w.phases().length > phasesBefore, "the month's plan starts right after a late payment");
  assert.equal(new Date(w.periods()[1].startsOn).toISOString(), new Date(atIst("2027-02-04", 10, 30).getTime() + 30 * 24 * 3600 * 1000).toISOString());
});

test("month 1 not fully paid: the next month's link waits (DUE) and the PM decides on the start day", async () => {
  const w = await makeWorld({ plan: SPLIT_PLAN });
  await w.tick();
  w.at("2027-01-31", 10, 30);
  await w.tick();
  assert.equal(w.outbox("month:request:").length, 0);
  assert.equal(w.periods()[0].status, "DUE");
  w.at("2027-02-03", 10, 30);
  await w.tick();
  assert.equal(w.outbox("month:overdue:").length, 0, "no link for month 2 while month 1 is open");
  assert.equal(w.escalations("month:overdue:2").length, 1);
  // Staff can't send it by hand either (the month's payment would make month 1's open part look paid).
  await assert.rejects(w.engine.sendBillingLink(w.aiProjectId, { periodNumber: 2, userId: w.people.pm.id }), (error) => error.statusCode === 409);
  assert.equal(w.links().length, 0);
});

test("deleted or paused projects stop: open months cancelled (deleted), nothing sent (paused)", async () => {
  const deleted = await makeWorld();
  await deleted.tick();
  deleted.at("2027-01-31", 10, 30);
  await deleted.tick();
  await deleted.world.project.update({ where: { id: deleted.people.project.id }, data: { deletedAt: new Date() } });
  deleted.at("2027-02-02", 11, 0);
  await deleted.tick();
  assert.equal(deleted.periods()[0].status, "CANCELLED");
  assert.equal(deleted.links()[0].status, "CANCELLED", "the open link is cancelled too");
  assert.equal(deleted.outbox("month:remind:").length, 0);

  const paused = await makeWorld();
  await paused.tick();
  await paused.world.project.update({ where: { id: paused.people.project.id }, data: { status: "PAUSED" } });
  paused.at("2027-01-31", 10, 30);
  await paused.tick();
  assert.equal(paused.outbox("month:request:").length, 0);
  assert.equal(paused.periods()[0].status, "UPCOMING", "a paused project only waits");
});

test("one-time and old projects are never billed monthly", async () => {
  const oneTime = await makeWorld({ plan: ONE_TIME_PLAN });
  await oneTime.tick();
  oneTime.at("2027-02-10", 10, 0);
  await oneTime.tick();
  assert.equal(oneTime.periods().length, 0);
  assert.equal(oneTime.outbox("month:").length, 0);

  const old = await makeWorld({ plan: null });
  const result = await old.engine.runBilling(old.aiProjectId, { trigger: "test" });
  assert.equal(result.skipped, "one_time");
  assert.equal(old.periods().length, 0);
});
