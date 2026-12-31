// Round 4 (F): monthly billing, the money side without the AI project manager: the Admin → Services billing
// rule, month timing (link N days before, ONE reminder, overdue on the start day), when billing stops,
// month 2 after the first payment, a paid month (once, Project.spent, next month, the expert's share),
// the expert's payout parts for paid months, and one-time / old projects left exactly as they were.
// No database (the sandbox world), no network. Run from backend/:
//   node --test src/modules/projects/monthly-billing/__tests__/billing.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import {
  BILLING_LIMITS,
  DEFAULT_MONTHLY_BILLING,
  clonePaymentPlan,
  describeBilling,
  planBilling,
  validateBilling,
  validatePaymentPlan,
} from "../../service-payment-plan.js";
import {
  PERIOD_STATUS,
  billingStopOf,
  displayStatusOf,
  isMonthlyBillingProject,
  isPeriodLink,
  nextPeriodStep,
  periodAmounts,
  periodLinkInstallment,
} from "../billing-periods.js";
import { ensureFirstRenewal, loadBillingProject, monthlyFeeOf, recordProjectPeriodPayment } from "../billing-service.js";
import { createBillingPeriodStore } from "../period-store.js";
import { createMonthlyBillingPaymentHook } from "../payment-hook.js";
import { resolveProjectPayoutPlan } from "../../project-payout-plan.js";
import { resolveInstallmentPaymentUpdate } from "../../manual-payment.js";
import { resolveNextProjectPaymentState } from "../../../../services/project-installment-payment.service.js";
import { INSTALLMENT_PAYMENT_ERROR } from "../../../../services/project-installment-payment.service.js";
import { createSandboxPrisma, seedSandboxProject } from "../../../ai-pm/brain/sandbox-world.js";

const quiet = { info() {}, warn() {}, error() {}, log() {}, debug() {} };
const DAY = 24 * 60 * 60 * 1000;
const START = new Date("2027-01-04T04:30:00.000Z");
const MONTHLY = { parts: [{ percentage: 100, dueAfterCompletedPhases: 0, label: { en: "to start" } }], billing: { mode: "monthly", linkDaysBefore: 3, reminderAfterDays: 2 } };
const ONE_TIME = { parts: [{ percentage: 100, dueAfterCompletedPhases: 0, label: { en: "to start" } }] };
const BILLING = { mode: "monthly", linkDaysBefore: 3, reminderAfterDays: 2 };
const at = (days, hours = 0) => new Date(START.getTime() + days * DAY + hours * 60 * 60 * 1000);

// ------------------------------------------------------------------ the admin rule (Admin → Services → Billing)
test("billing rule: one-time stores nothing, monthly fills in 3 / 2 days, limits are checked", () => {
  for (const input of [undefined, null, "", "one_time", { mode: "one_time" }]) assert.deepEqual(validateBilling(input), { value: null, errors: [] });
  assert.deepEqual(validateBilling({ mode: "monthly" }).value, { ...DEFAULT_MONTHLY_BILLING });
  assert.deepEqual(validateBilling({ mode: "monthly", linkDaysBefore: 5, reminderAfterDays: "1" }).value, { mode: "monthly", linkDaysBefore: 5, reminderAfterDays: 1 });
  const bad = validateBilling({ mode: "monthly", linkDaysBefore: BILLING_LIMITS.linkDaysBefore.max + 1, reminderAfterDays: 1.5 });
  assert.equal(bad.value, null);
  assert.equal(bad.errors.length, 2);
  assert.equal(validateBilling({ mode: "weekly" }).errors.length, 1);
  assert.match(describeBilling(null), /^One-time/);
  assert.match(describeBilling({ mode: "monthly" }), /3 days before it starts, one reminder 2 days later/);
  assert.doesNotMatch(describeBilling({ mode: "monthly" }), /round/i);
});

test("billing rule rides on the plan: saved, copied to a project, and a one-time plan has no billing key", () => {
  const saved = validatePaymentPlan(MONTHLY);
  assert.deepEqual(saved.errors, []);
  assert.deepEqual(saved.value.billing, BILLING);
  assert.deepEqual(clonePaymentPlan(saved.value).billing, BILLING);
  assert.deepEqual(planBilling(saved.value), BILLING);
  const oneTime = validatePaymentPlan(ONE_TIME);
  assert.equal("billing" in oneTime.value, false);
  assert.equal("billing" in clonePaymentPlan(oneTime.value), false);
  assert.equal(planBilling(oneTime.value), null);
  assert.ok(validatePaymentPlan({ ...ONE_TIME, billing: { mode: "monthly", linkDaysBefore: 0 } }).errors.length > 0);
  // Old projects (no copy) and one-time copies are never monthly.
  assert.equal(isMonthlyBillingProject({ paymentPlan: null }), false);
  assert.equal(isMonthlyBillingProject({ paymentPlan: ONE_TIME }), false);
  assert.equal(isMonthlyBillingProject({ paymentPlan: MONTHLY }), true);
});

// ------------------------------------------------------------------ timing
test("a month's steps: link 3 days before, ONE reminder 2 days after it, overdue on the start day", () => {
  const period = { status: "UPCOMING", startsOn: at(30), linkSentAt: null, remindedAt: null, overdueAt: null };
  assert.equal(nextPeriodStep(period, BILLING, at(26, 23)), null);
  assert.equal(nextPeriodStep(period, BILLING, at(27)), "send_link");
  const sent = { ...period, status: "LINK_SENT", linkSentAt: at(27) };
  assert.equal(nextPeriodStep(sent, BILLING, at(28, 23)), null);
  assert.equal(nextPeriodStep(sent, BILLING, at(29)), "remind");
  const reminded = { ...sent, remindedAt: at(29) };
  assert.equal(nextPeriodStep(reminded, BILLING, at(29, 12)), null, "never a second reminder");
  assert.equal(nextPeriodStep(reminded, BILLING, at(30)), "overdue");
  assert.equal(nextPeriodStep({ ...reminded, status: "OVERDUE", overdueAt: at(30) }, BILLING, at(31)), null, "overdue once");
  // Paid: the month starts on its start day (or at once when paid late), then its work is checked.
  const paidEarly = { ...reminded, status: "PAID", paidAt: at(28) };
  assert.equal(nextPeriodStep(paidEarly, BILLING, at(29)), null);
  assert.equal(nextPeriodStep(paidEarly, BILLING, at(30)), "start_month");
  assert.equal(nextPeriodStep({ ...paidEarly, aiPlanStartedAt: at(30) }, BILLING, at(40)), "check_work");
  assert.equal(nextPeriodStep({ ...paidEarly, aiPlanStartedAt: at(30), workCheckedAt: at(55) }, BILLING, at(60)), null);
  assert.equal(nextPeriodStep({ ...period, status: "PAID", paidAt: at(32) }, BILLING, at(32)), "start_month");
  assert.equal(nextPeriodStep({ ...period, status: "CANCELLED" }, BILLING, at(40)), null);
  // The card moves the status on with the clock.
  assert.equal(displayStatusOf(period, BILLING, at(20)), "UPCOMING");
  assert.equal(displayStatusOf(period, BILLING, at(28)), "DUE");
  assert.equal(displayStatusOf(sent, BILLING, at(31)), "OVERDUE");
});

test("billing stops: deleted and completed cancel, paused and AI PM paused wait, deletedAt missing is fine", () => {
  assert.deepEqual(billingStopOf({ status: "IN_PROGRESS", deletedAt: new Date() }), { reason: "deleted", cancel: true });
  assert.deepEqual(billingStopOf({ status: "COMPLETED" }), { reason: "completed", cancel: true });
  assert.deepEqual(billingStopOf({ status: "PAUSED" }), { reason: "paused", cancel: false });
  assert.deepEqual(billingStopOf({ status: "IN_PROGRESS" }, { status: "PAUSED" }), { reason: "ai_paused", cancel: false });
  assert.equal(billingStopOf({ status: "IN_PROGRESS" }), null, "no deletedAt column yet");
  assert.equal(billingStopOf({ status: "IN_PROGRESS", deletedAt: null }, { status: "ACTIVE" }), null);
});

test("month links are told apart from installment links; the fee + 18% GST", () => {
  assert.equal(periodLinkInstallment(2), 1002);
  assert.equal(isPeriodLink({ installment: 1002 }), true);
  assert.equal(isPeriodLink({ installment: 2 }), false);
  assert.deepEqual(periodAmounts(10000), { amount: 10000, gstAmount: 1800, totalAmount: 11800 });
});

// ------------------------------------------------------------------ the sandbox world
const makeProject = async ({ plan = MONTHLY, status = "IN_PROGRESS", paid = true } = {}) => {
  let clock = START;
  const prisma = createSandboxPrisma({ now: () => clock });
  const people = await seedSandboxProject(prisma, { title: "Bloom Bakery social media", serviceKey: "social_media", serviceName: "Social Media", hiredAt: START });
  await prisma.proposal.update({ where: { id: people.proposal.id }, data: { amount: 10000 } });
  await prisma.project.update({ where: { id: people.project.id }, data: { paymentPlan: plan === null ? null : structuredClone(plan), status, spent: 0 } });
  const fee = monthlyFeeOf(await loadBillingProject(prisma, people.project.id));
  if (paid) await prisma.project.update({ where: { id: people.project.id }, data: { spent: fee } });
  return {
    prisma,
    people,
    fee,
    projectId: people.project.id,
    setNow: (date) => {
      clock = date;
    },
    project: () => prisma.project.findUnique({ where: { id: people.project.id } }),
    periods: () => prisma.projectBillingPeriod.findMany({ where: { projectId: people.project.id }, orderBy: { periodNumber: "asc" } }),
  };
};

test("month 2 is made 30 days after the first payment, once, only for a monthly project", async () => {
  const w = await makeProject();
  assert.ok(w.fee > 0);
  const first = await ensureFirstRenewal({ prisma: w.prisma, projectId: w.projectId, startedAt: START, logger: quiet });
  assert.equal(first.created, true);
  assert.equal(first.period.periodNumber, 2);
  assert.equal(first.period.status, PERIOD_STATUS.UPCOMING);
  assert.equal(new Date(first.period.startsOn).toISOString(), at(30).toISOString());
  assert.equal(new Date(first.period.endsOn).toISOString(), at(60).toISOString());
  assert.deepEqual([first.period.amount, first.period.gstAmount], [w.fee, Math.round(w.fee * 0.18)]);
  const again = await ensureFirstRenewal({ prisma: w.prisma, projectId: w.projectId, startedAt: at(2), logger: quiet });
  assert.equal(again.created, false);
  assert.equal((await w.periods()).length, 1);

  for (const plan of [ONE_TIME, null]) {
    const other = await makeProject({ plan });
    assert.equal((await ensureFirstRenewal({ prisma: other.prisma, projectId: other.projectId, startedAt: START, logger: quiet })).skipped, "one_time");
    assert.equal((await other.periods()).length, 0);
  }
  const deleted = await makeProject();
  await deleted.prisma.project.update({ where: { id: deleted.projectId }, data: { deletedAt: new Date() } });
  assert.equal((await ensureFirstRenewal({ prisma: deleted.prisma, projectId: deleted.projectId, startedAt: START, logger: quiet })).skipped, "deleted");
});

test("the first-payment hook makes month 2 only on the first payment, and never blocks it", async () => {
  const calls = [];
  const hook = createMonthlyBillingPaymentHook({ ensureFirstRenewal: async (args) => calls.push(args), now: () => START, logger: quiet });
  assert.equal((await hook({ projectId: "p1", installmentSequence: 2 })).skipped, "not_first_payment");
  assert.equal((await hook({ projectId: "p1", installmentSequence: 1 })).scheduled, true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [{ projectId: "p1", startedAt: START }]);
  const failing = createMonthlyBillingPaymentHook({ ensureFirstRenewal: async () => { throw new Error("db down"); }, logger: quiet });
  assert.equal((await failing({ projectId: "p1", installmentSequence: 1 })).scheduled, true);
});

test("a paid month: PAID once, Project.spent grows by the fee, the next month is made, the expert gets their share only", async () => {
  const w = await makeProject();
  const { period } = await ensureFirstRenewal({ prisma: w.prisma, projectId: w.projectId, startedAt: START, logger: quiet });
  const linkRow = { id: "link_m2", projectId: w.projectId, installment: 1002, notes: { billingPeriodId: period.id } };
  const total = w.fee + Math.round(w.fee * 0.18);
  const notices = [];
  const paidHooks = [];
  const deps = { notifyUser: async (userId, payload) => notices.push({ userId, ...payload }), onPeriodPaid: async (info) => paidHooks.push(info) };

  await assert.rejects(
    recordProjectPeriodPayment({ prisma: w.prisma, linkRow, razorpayPaymentId: "pay_test_1", amountPaise: total * 100 - 1, logger: quiet, deps }),
    (error) => error.code === INSTALLMENT_PAYMENT_ERROR.AMOUNT_MISMATCH,
  );
  w.setNow(at(28));
  const result = await recordProjectPeriodPayment({ prisma: w.prisma, linkRow, razorpayPaymentId: "pay_test_1", amountPaise: total * 100, now: () => at(28), logger: quiet, deps });
  assert.equal(result.period.status, PERIOD_STATUS.PAID);
  assert.equal((await w.project()).spent, w.fee * 2, "month 1 + month 2 (GST is not part of spent)");
  const [two, three] = await w.periods();
  assert.equal(two.status, PERIOD_STATUS.PAID);
  assert.equal(two.razorpayPaymentId, "pay_test_1");
  assert.equal(two.paymentLinkId, "link_m2");
  assert.equal(three.periodNumber, 3);
  assert.equal(new Date(three.startsOn).toISOString(), at(60).toISOString(), "paid early: counted from month 2's start day");
  assert.equal(notices.length, 1);
  assert.equal(notices[0].userId, w.people.expert.id);
  assert.equal(notices[0].type, "payment");
  assert.equal(notices[0].data.paymentId, "pay_test_1");
  assert.ok(two.expertShare > 0 && two.expertShare < w.fee);
  assert.ok(!notices[0].message.includes(w.fee.toLocaleString("en-IN")), "never the client price");
  assert.deepEqual(paidHooks.map((info) => info.periodNumber), [2]);

  await assert.rejects(
    recordProjectPeriodPayment({ prisma: w.prisma, linkRow, razorpayPaymentId: "pay_test_2", logger: quiet, deps }),
    (error) => error.code === INSTALLMENT_PAYMENT_ERROR.ALREADY_RECORDED,
  );
  assert.equal((await w.project()).spent, w.fee * 2, "never counted twice");

  // Paid late (after the start day): month 4 counts 30 days from the payment.
  const lateLink = { id: "link_m3", projectId: w.projectId, installment: 1003, notes: {} };
  await recordProjectPeriodPayment({ prisma: w.prisma, linkRow: lateLink, razorpayPaymentId: "pay_test_3", now: () => at(65), logger: quiet, deps });
  const four = (await w.periods())[2];
  assert.equal(new Date(four.startsOn).toISOString(), at(95).toISOString());
});

test("a cancelled month is not recorded, and a deleted project gets no next month", async () => {
  const w = await makeProject();
  const { period } = await ensureFirstRenewal({ prisma: w.prisma, projectId: w.projectId, startedAt: START, logger: quiet });
  const deps = { notifyUser: async () => null };
  await w.prisma.projectBillingPeriod.update({ where: { id: period.id }, data: { status: PERIOD_STATUS.CANCELLED } });
  await assert.rejects(
    recordProjectPeriodPayment({ prisma: w.prisma, linkRow: { projectId: w.projectId, installment: 1002, notes: {} }, razorpayPaymentId: "pay_x", logger: quiet, deps }),
    (error) => error.code === INSTALLMENT_PAYMENT_ERROR.NOT_DUE,
  );
  await w.prisma.projectBillingPeriod.update({ where: { id: period.id }, data: { status: PERIOD_STATUS.LINK_SENT } });
  await w.prisma.project.update({ where: { id: w.projectId }, data: { deletedAt: new Date() } });
  await recordProjectPeriodPayment({ prisma: w.prisma, linkRow: { projectId: w.projectId, installment: 1002, notes: {} }, razorpayPaymentId: "pay_y", logger: quiet, deps });
  assert.deepEqual((await w.periods()).map((row) => row.periodNumber), [2]);
});

test("no table yet (migration not run): the store answers nothing and billing waits", async () => {
  const missing = Object.assign(new Error('The table "public.project_billing_periods" does not exist'), { code: "P2021" });
  const prisma = { projectBillingPeriod: { findMany: async () => { throw missing; }, findFirst: async () => { throw missing; } } };
  const store = createBillingPeriodStore({ prisma, logger: quiet });
  assert.equal(store.isAvailable(), true);
  assert.deepEqual(await store.listForProject("p1"), []);
  assert.equal(store.isAvailable(), false);
  assert.equal(createBillingPeriodStore({ prisma: {}, logger: quiet }).isAvailable(), false, "an older Prisma client");
});

// ------------------------------------------------------------------ the expert's payout parts, and one-time projects unchanged
test("payout: a paid month is the expert's once its work is checked; one-time parts are unchanged", async () => {
  const w = await makeProject();
  const project = { ...(await loadBillingProject(w.prisma, w.projectId)), paymentPlan: { ...MONTHLY, commissionPercent: 50 } };
  const before = resolveProjectPayoutPlan(project);
  const sameWithNoMonths = resolveProjectPayoutPlan(project, { billingPeriods: [] });
  assert.deepEqual(sameWithNoMonths, before, "no months: exactly the old plan");
  assert.ok(before.parts.every((part) => !part.isMonth));

  const month = { periodNumber: 2, status: "PAID", amount: w.fee, expertShare: Math.round(w.fee / 2), paidAt: at(28), aiPlanStartedAt: at(30), workCheckedAt: null };
  const waiting = resolveProjectPayoutPlan(project, { billingPeriods: [month, { ...month, periodNumber: 3, status: "LINK_SENT" }] });
  const part = waiting.parts.find((entry) => entry.isMonth);
  assert.equal(waiting.parts.filter((entry) => entry.isMonth).length, 1, "only paid months");
  assert.deepEqual([part.sequence, part.key, part.label, part.amount, part.status, part.payableAmount], [1002, "month_2", "Month 2", Math.round(w.fee / 2), "WAITING_APPROVAL", 0]);
  assert.equal(waiting.freelancerTotalShare, before.freelancerTotalShare + Math.round(w.fee / 2));
  assert.equal(waiting.projectBaseValue, before.projectBaseValue + w.fee);
  assert.deepEqual(waiting.parts.filter((entry) => !entry.isMonth), before.parts, "month 1's parts are untouched");

  const checked = resolveProjectPayoutPlan(project, { billingPeriods: [{ ...month, workCheckedAt: at(55) }] });
  const payable = checked.parts.find((entry) => entry.isMonth);
  assert.equal(payable.status, "PAYABLE");
  assert.equal(payable.payableAmount, Math.round(w.fee / 2));
  assert.equal(checked.earnedAmount, before.earnedAmount + Math.round(w.fee / 2));
});

test("month 1's last payment completes a one-time project but never a monthly one", () => {
  const paymentPlan = { totalAmount: 10000, paidAmount: 5000, completedPhaseCount: 4 };
  const installment = { sequence: 2, amount: 5000 };
  const oneTime = { status: "IN_PROGRESS", paymentPlan: ONE_TIME };
  const monthly = { status: "IN_PROGRESS", paymentPlan: MONTHLY };
  assert.equal(resolveNextProjectPaymentState({ project: oneTime, paymentPlan, installment }).nextStatus, "COMPLETED");
  assert.equal(resolveNextProjectPaymentState({ project: { status: "IN_PROGRESS", paymentPlan: null }, paymentPlan, installment }).nextStatus, "COMPLETED");
  assert.equal(resolveNextProjectPaymentState({ project: monthly, paymentPlan, installment }).nextStatus, "IN_PROGRESS");
  assert.equal(resolveInstallmentPaymentUpdate({ project: oneTime, paymentPlan, installment }).nextStatus, "COMPLETED");
  assert.equal(resolveInstallmentPaymentUpdate({ project: monthly, paymentPlan, installment }).nextStatus, "IN_PROGRESS");
});
