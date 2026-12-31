// Round 6 (R1): the senior's live review of 31 Dec 2026. Refunds: each payment says why it can't be refunded
// (Razorpay's 180-day window, not found under this server's keys, already refunded), Razorpay's refusals in those
// words, the key mode (never the key), part then full refund of one payment, and bank transfer records for payments
// Razorpay no longer refunds. Fakes only: no database, no Razorpay.
import test from "node:test";
import assert from "node:assert/strict";
import { createProjectRefundService, parseRefundInput, refundFailureText } from "../refund-service.js";
import { classifyRazorpayLookupError } from "../payment-sources.js";
import { classifyRazorpayRefundError, isPastRefundWindow, isTooOldRazorpayText, razorpayKeyMode } from "../refund-math.js";
import { createClock, createNotifier, createPrisma, createRazorpay, silentLogger } from "./refund-fakes.helper.mjs";

const DAY = 24 * 60 * 60 * 1000;
const START = Date.parse("2026-12-30T06:00:00.000Z");
const secondsAgo = (days) => Math.floor((START - days * DAY) / 1000);
const WEB_KEY = "WEBSITE:pay_web1";

const setup = ({ world = {}, razorpay = {}, keyMode = "live", rz = null } = {}) => {
  const now = createClock(START);
  const prisma = createPrisma({ now, ...world });
  const fake = rz || createRazorpay(razorpay);
  const notifier = createNotifier();
  const service = createProjectRefundService({
    prisma,
    razorpay: fake.razorpay,
    notifyUser: notifier.notifyUser,
    now,
    logger: silentLogger,
    webhookSecret: () => "whsec_test",
    keyMode: () => keyMode,
  });
  return { now, prisma, rz: fake, notifier, service };
};

let seq = 0;
const key = () => `r6_key_${(seq += 1)}_abcdef`;
const refund = (service, input, userId = "admin_1") =>
  service.createRefund({ projectId: "p1", userId, input: { reason: "The client cancelled the project", idempotencyKey: key(), ...input } });
const overviewOf = (service) => service.getOverview({ projectId: "p1", userId: "admin_1" });

const rejects = (promise, code) =>
  assert.rejects(promise, (error) => {
    assert.equal(error.name, "RefundError");
    assert.equal(error.code, code);
    return true;
  });

// Cleclo-like world: three website payments on one project (notices from the expert's "Client Payment Completed").
const threePayments = () => ({
  world: {
    projects: [
      {
        id: "p1",
        title: "Cleclo website",
        ownerId: "client_1",
        managerId: "pm_1",
        spent: 30000,
        budget: 50000,
        status: "IN_PROGRESS",
        proposals: [{ id: "prop_1", status: "ACCEPTED", freelancerId: "fl_1" }],
      },
    ],
    notifications: [
      { id: "n_may", userId: "fl_1", type: "payment", data: { projectId: "p1", paymentId: "pay_may", installmentSequence: 1 }, createdAt: new Date(START - 230 * DAY) },
      { id: "n_jul", userId: "fl_1", type: "payment", data: { projectId: "p1", paymentId: "pay_jul", installmentSequence: 2 }, createdAt: new Date(START - 170 * DAY) },
      { id: "n_new", userId: "fl_1", type: "payment", data: { projectId: "p1", paymentId: "pay_new", installmentSequence: 3 }, createdAt: new Date(START - 2 * DAY) },
    ],
  },
  razorpay: {
    payments: {
      // May: found, but past Razorpay's 180-day window. July: not in this account (paid with the other keys). New: fine.
      pay_may: { id: "pay_may", amount: 1180000, amount_refunded: 0, status: "captured", order_id: "o_may", notes: {}, created_at: secondsAgo(230) },
      pay_new: { id: "pay_new", amount: 590000, amount_refunded: 0, status: "captured", order_id: "o_new", notes: {}, created_at: secondsAgo(2) },
    },
    orders: {
      o_may: { id: "o_may", notes: { projectId: "p1", baseAmount: "10000", paymentSequence: "1" } },
      o_new: { id: "o_new", notes: { projectId: "p1", baseAmount: "5000", paymentSequence: "3" } },
    },
  },
});

test("each payment shows its own reason; the others stay refundable; key mode shown, never the key", async () => {
  const { service } = setup(threePayments());
  const overview = await overviewOf(service);
  const byRef = Object.fromEntries(overview.payments.map((payment) => [payment.paymentRef, payment]));

  assert.equal(byRef.pay_may.problem, "too_old");
  assert.equal(byRef.pay_may.statusText, "Payment older than 180 days: Razorpay no longer refunds it. Refund it by bank transfer and record it here.");
  assert.equal(byRef.pay_may.refundablePaise, 0);
  assert.equal(byRef.pay_may.canRecordBankRefund, true);
  assert.equal(byRef.pay_may.bankRefundablePaise, 1180000);

  assert.equal(byRef.pay_jul.problem, "razorpay_not_found");
  assert.equal(
    byRef.pay_jul.statusText,
    "This payment is not found in the Razorpay account this server uses (test and live keys may be mixed, or it was paid on another account). This server uses Live keys."
  );
  assert.equal(byRef.pay_jul.problemDetail, "The id provided does not exist");
  assert.equal(byRef.pay_jul.refundablePaise, 0);
  assert.equal(byRef.pay_jul.canRecordBankRefund, false, "a payment not found is never recorded by bank here");

  assert.equal(byRef.pay_new.problem, null);
  assert.equal(byRef.pay_new.statusText, null);
  assert.equal(byRef.pay_new.refundablePaise, 590000, "one failing payment never turns the others off");
  assert.equal(byRef.pay_new.foundAtRazorpay, true);

  assert.deepEqual(
    { mode: overview.razorpayKeys.mode, label: overview.razorpayKeys.label, found: overview.razorpayKeys.paymentsFound, notFound: overview.razorpayKeys.paymentsNotFound },
    { mode: "live", label: "Live keys", found: 2, notFound: 1 }
  );
  assert.match(overview.razorpayKeys.note, /1 payment is not in the Razorpay account this server uses \(Live keys\)\. A payment made while the site used test keys/);
  assert.equal(JSON.stringify(overview).includes("rzp_"), false);

  // The good payment refunds; the others are refused with their own reason.
  assert.equal((await refund(service, { paymentKey: "WEBSITE:pay_new", amount: 100 })).refund.status, "PROCESSED");
  await rejects(refund(service, { paymentKey: "WEBSITE:pay_jul", full: true }), "PAYMENT_PROBLEM");
  await rejects(refund(service, { paymentKey: "WEBSITE:pay_may", full: true }), "PAYMENT_PROBLEM");
});

test("test keys on the server: the mode says Test keys; no key set: Not set up", async () => {
  const test1 = await overviewOf(setup({ ...threePayments(), keyMode: "test" }).service);
  assert.equal(test1.razorpayKeys.label, "Test keys");
  assert.match(test1.razorpayKeys.note, /used live keys/);
  assert.match(test1.payments.find((payment) => payment.paymentRef === "pay_jul").statusText, /This server uses Test keys\.$/);
  const none = await overviewOf(setup({ keyMode: null }).service);
  assert.equal(none.razorpayKeys.mode, null);
  assert.equal(none.razorpayKeys.label, "Not set up");
  assert.equal(none.razorpayKeys.note, "Razorpay found this payment with these keys.");
});

test("part refund, then a full refund of the rest, then nothing left: totals, paid total and payouts", async () => {
  const world = { payouts: [{ id: "pay_out1", projectId: "p1", freelancerId: "fl_1", freelancerAmount: 4000, status: "COMPLETED", description: "Milestone" }] };
  const { service, prisma, rz, notifier, now } = setup({ world });

  const part = await refund(service, { paymentKey: WEB_KEY, amount: "3000", reason: "Goodwill for the delay" });
  now.advance(60 * 1000);
  assert.equal(part.refund.status, "PROCESSED");
  assert.equal(part.refund.kind, "PARTIAL");
  assert.equal(part.refund.amountPaise, 300000);
  assert.equal(prisma.project.rows[0].spent, 10000, "a part refund keeps the paid total");
  let overview = await overviewOf(service);
  let [payment] = overview.payments;
  assert.equal(payment.refundedPaise, 300000);
  assert.equal(payment.refundablePaise, 880000);
  assert.equal(payment.statusText, null, "still refundable");
  assert.equal(overview.totals.refundedPaise, 300000);
  assert.equal(overview.totals.paidPaise, 1180000);

  const rest = await refund(service, { paymentKey: WEB_KEY, full: true });
  assert.equal(rest.refund.status, "PROCESSED");
  assert.equal(rest.refund.kind, "FULL");
  assert.equal(rest.refund.amountPaise, 880000, "full = the rest of the payment");
  assert.equal(prisma.project.rows[0].spent, 0, "the payment is refunded in full: its base (10,000) leaves the paid total");
  assert.equal(rz.state.payments.pay_web1.status, "refunded");

  overview = await overviewOf(service);
  [payment] = overview.payments;
  assert.equal(payment.refundablePaise, 0);
  assert.equal(payment.refundedPaise, 1180000);
  assert.equal(payment.statusText, "Already fully refunded.");
  assert.equal(overview.totals.refundedPaise, 1180000);
  assert.deepEqual(overview.refunds.map((entry) => [entry.kind, entry.amountPaise, entry.status, entry.method]), [
    ["FULL", 880000, "PROCESSED", "RAZORPAY"],
    ["PARTIAL", 300000, "PROCESSED", "RAZORPAY"],
  ]);
  await rejects(refund(service, { paymentKey: WEB_KEY, amount: 1 }), "NOTHING_TO_REFUND");
  await rejects(refund(service, { paymentKey: WEB_KEY, full: true }), "NOTHING_TO_REFUND");
  assert.equal(rz.calls.refund.length, 2);
  assert.equal(notifier.sent.filter((entry) => entry.userId === "client_1").length, 2, "the client is told once per refund");

  // Payouts are never changed by refunds (as designed).
  assert.equal(overview.expertPayouts.payments, 4000);
  assert.deepEqual(prisma.payment.rows.map((row) => [row.id, row.status, row.freelancerAmount]), [["pay_out1", "COMPLETED", 4000]]);
  assert.equal(prisma.projectRefund.rows.filter((row) => row.spentKey).length, 1, "the paid total is lowered once");
});

test("part then full while Razorpay's own refunded total lags (pending refunds): never over-refunds", async () => {
  const { service, rz } = setup();
  let seqRefund = 0;
  rz.behaviour.refund = ({ paymentId, params }) => {
    seqRefund += 1;
    const entity = { id: `rfnd_lag_${seqRefund}`, payment_id: paymentId, amount: params.amount, receipt: params.receipt, notes: params.notes, status: "pending" };
    rz.state.refunds.push(entity); // amount_refunded at Razorpay not updated yet
    return entity;
  };
  assert.equal((await refund(service, { paymentKey: WEB_KEY, amount: 1000 })).refund.status, "PENDING");
  const rest = await refund(service, { paymentKey: WEB_KEY, full: true });
  assert.equal(rest.refund.amountPaise, 1080000);
  await rejects(refund(service, { paymentKey: WEB_KEY, amount: 1 }), "NOTHING_TO_REFUND");
  assert.equal(rz.calls.refund.reduce((sum, call) => sum + call.params.amount, 0), 1180000);
});

test("Razorpay refuses a refund as older than 180 days: that reason, kept on the payment (even if the lookup fails later)", async () => {
  const { service, prisma, rz } = setup();
  rz.behaviour.refund = () => {
    throw { statusCode: 400, error: { code: "BAD_REQUEST_ERROR", description: "Payment older than 180 days" } };
  };
  const failed = await refund(service, { paymentKey: WEB_KEY, full: true });
  assert.equal(failed.refund.status, "FAILED");
  assert.equal(
    failed.refund.failureReason,
    "Payment older than 180 days: Razorpay no longer refunds it. Refund it by bank transfer and record it here. (Razorpay said: Payment older than 180 days)"
  );
  assert.equal(prisma.projectRefund.rows[0].notes.failureCode, "too_old");
  let [payment] = (await overviewOf(service)).payments;
  assert.equal(payment.problem, "too_old");
  assert.equal(payment.refundablePaise, 0);
  assert.equal(payment.canRecordBankRefund, true);

  // The 30 Dec row has only Razorpay's words; the server's keys changed since and the lookup says "does not exist":
  // the 180-day reason still wins (not the keys message).
  prisma.projectRefund.rows[0].notes = {};
  prisma.projectRefund.rows[0].failureReason = "Razorpay: Payment older than 180 days";
  delete rz.state.payments.pay_web1;
  [payment] = (await overviewOf(service)).payments;
  assert.equal(payment.problem, "too_old");
  assert.match(payment.statusText, /^Payment older than 180 days: Razorpay no longer refunds it/);
  assert.doesNotMatch(payment.statusText, /keys/);
  assert.equal(payment.problemDetail, "The id provided does not exist");
});

test("Razorpay's refund refusals in plain words; unknown words kept as Razorpay said them", async () => {
  const live = { keyMode: "live" };
  assert.match(refundFailureText({ statusCode: 400, error: { description: "The id provided does not exist" } }, live).text, /^This payment is not found in the Razorpay account this server uses .* This server uses Live keys\. \(Razorpay said: The id provided does not exist\)$/);
  assert.match(refundFailureText({ statusCode: 400, error: { description: "The payment has been fully refunded" } }).text, /^Already fully refunded at Razorpay\./);
  assert.match(refundFailureText({ statusCode: 400, error: { description: "The refund amount provided is greater than amount captured" } }).text, /more than what is left/);
  assert.equal(refundFailureText({ statusCode: 400, error: { description: "Something new" } }).text, "Razorpay: Something new");
  assert.equal(refundFailureText({ statusCode: 400, error: { description: "Bad key rzp_live_Secret123" } }).text, "Razorpay: Bad key [key]");
  assert.equal(classifyRazorpayRefundError({ statusCode: 401, error: { description: "Authentication failed" } }), "razorpay_auth_failed");

  // In the flow: the dialog gets the plain words.
  const { service, rz } = setup();
  rz.behaviour.refund = () => {
    throw { statusCode: 400, error: { description: "The id provided does not exist" } };
  };
  const failed = await refund(service, { paymentKey: WEB_KEY, amount: 100 });
  assert.match(failed.refund.failureReason, /test and live keys may be mixed/);
});

test("lookup errors: 180 days, not found and other refusals are told apart (no keys message for every 4xx)", () => {
  assert.equal(classifyRazorpayLookupError({ statusCode: 400, error: { code: "BAD_REQUEST_ERROR", description: "Payment older than 180 days" } }), "too_old");
  assert.equal(classifyRazorpayLookupError({ statusCode: 400, error: { code: "BAD_REQUEST_ERROR", description: "The id provided does not exist" } }), "razorpay_not_found");
  assert.equal(classifyRazorpayLookupError({ statusCode: 400, error: { code: "BAD_REQUEST_ERROR", description: "payment_id is not a valid id" } }), "razorpay_refused");
  assert.equal(classifyRazorpayLookupError({ statusCode: 400, error: {} }), "razorpay_not_found");
  assert.equal(isTooOldRazorpayText("Refunds are not allowed for payments older than 6 months"), true);
  assert.equal(isTooOldRazorpayText("The id provided does not exist"), false);
  assert.equal(isPastRefundWindow(new Date(START - 181 * DAY), START), true);
  assert.equal(isPastRefundWindow(new Date(START - 179 * DAY), START), false);
  assert.equal(isPastRefundWindow(null, START), false);
  assert.equal(razorpayKeyMode("rzp_live_abc"), "live");
  assert.equal(razorpayKeyMode("rzp_test_abc"), "test");
  assert.equal(razorpayKeyMode("something"), "unknown");
  assert.equal(razorpayKeyMode(""), null);
});

test("Razorpay's own payment time decides the 180-day window: 179 days refundable, 181 days not", async () => {
  const at = (days) => setup({ razorpay: { payments: { pay_web1: { id: "pay_web1", amount: 1180000, amount_refunded: 0, status: "captured", order_id: "order_1", notes: {}, created_at: secondsAgo(days) } } } });
  const young = (await overviewOf(at(179).service)).payments[0];
  assert.equal(young.problem, null);
  assert.equal(young.refundablePaise, 1180000);
  const old = (await overviewOf(at(181).service)).payments[0];
  assert.equal(old.problem, "too_old");
  assert.equal(old.refundablePaise, 0);
  assert.equal(old.bankRefundablePaise, 1180000);
});

test("bank transfer record for a payment Razorpay no longer refunds: part, then the rest; nothing goes to Razorpay", async () => {
  const { service, prisma, rz, notifier, now } = setup(threePayments());
  const MAY = "WEBSITE:pay_may";
  await rejects(refund(service, { paymentKey: MAY, full: true, method: "BANK_TRANSFER" }), "BAD_REFERENCE");
  await rejects(refund(service, { paymentKey: "WEBSITE:pay_new", full: true, method: "BANK_TRANSFER", bankReference: "UTR123456" }), "BANK_NOT_ALLOWED");
  await rejects(refund(service, { paymentKey: "WEBSITE:pay_jul", full: true, method: "BANK_TRANSFER", bankReference: "UTR123456" }), "BANK_NOT_ALLOWED");

  const part = await refund(service, { paymentKey: MAY, amount: "2000", method: "BANK_TRANSFER", bankReference: "UTR 4455 6677", reason: "Goodwill for the delay" });
  assert.equal(part.refund.status, "PROCESSED");
  assert.equal(part.refund.method, "BANK_TRANSFER");
  assert.equal(prisma.project.rows[0].spent, 30000, "a part keeps the paid total");
  const clientNotice = notifier.sent.find((entry) => entry.userId === "client_1");
  assert.match(clientNotice.message, /We have refunded ₹2,000 for "Cleclo website" by bank transfer\. Reason: Goodwill for the delay\. The money will reach your bank account in 1 to 2 working days\./);

  let may = (await overviewOf(service)).payments.find((payment) => payment.paymentRef === "pay_may");
  assert.equal(may.bankRefundablePaise, 980000);
  assert.equal(may.refundedPaise, 200000);
  await rejects(refund(service, { paymentKey: MAY, amount: "9800.01", method: "BANK_TRANSFER", bankReference: "UTR123456" }), "OVER_REFUND");
  now.advance(60 * 1000);

  const rest = await refund(service, { paymentKey: MAY, full: true, method: "BANK_TRANSFER", bankReference: "UTR998877" });
  assert.equal(rest.refund.amountPaise, 980000);
  assert.equal(rest.refund.kind, "FULL");
  assert.equal(prisma.project.rows[0].spent, 20000, "refunded in full: its base (10,000) leaves the paid total");

  const overview = await overviewOf(service);
  may = overview.payments.find((payment) => payment.paymentRef === "pay_may");
  assert.equal(may.bankRefundablePaise, 0);
  assert.equal(may.canRecordBankRefund, false);
  assert.equal(may.statusText, "Already fully refunded.");
  assert.deepEqual(
    overview.refunds.filter((entry) => entry.method === "BANK_TRANSFER").map((entry) => [entry.amountPaise, entry.bankReference]),
    [
      [980000, "UTR998877"],
      [200000, "UTR 4455 6677"],
    ]
  );
  assert.equal(overview.totals.refundedPaise, 1180000);
  assert.equal(rz.calls.refund.length, 0, "a bank transfer record never calls Razorpay");
  await rejects(refund(service, { paymentKey: MAY, amount: 1, method: "BANK_TRANSFER", bankReference: "UTR123456" }), "NOTHING_TO_REFUND");
  const actions = prisma.engagementAdminAuditLog.rows.map((row) => row.action);
  assert.ok(actions.includes("PROJECT_REFUND_PROCESSED") && actions.includes("PROJECT_REFUND_SPENT_LOWERED"));
});

test("input: a bank transfer needs its reference; a Razorpay refund does not", () => {
  const base = { paymentKey: WEB_KEY, full: true, reason: "Client unhappy", idempotencyKey: "abcdefgh1" };
  assert.equal(parseRefundInput(base).method, "RAZORPAY");
  assert.throws(() => parseRefundInput({ ...base, method: "BANK_TRANSFER", bankReference: "x" }), { code: "BAD_REFERENCE" });
  assert.throws(() => parseRefundInput({ ...base, method: "BANK_TRANSFER", bankReference: "<script>" }), { code: "BAD_REFERENCE" });
  assert.equal(parseRefundInput({ ...base, method: "BANK_TRANSFER", bankReference: "  NEFT/2026/123  " }).bankReference, "NEFT/2026/123");
  assert.throws(() => parseRefundInput({ ...base, method: "CASH" }), { code: "BAD_INPUT" });
});

test("a bank transfer record left half-saved is closed as FAILED after the lock time; nothing was recorded", async () => {
  const { service, prisma, now } = setup(threePayments());
  await prisma.projectRefund.create({
    data: {
      projectId: "p1",
      source: "WEBSITE",
      paymentRef: "pay_may",
      razorpayPaymentId: "pay_may",
      amountPaise: 100000,
      kind: "PARTIAL",
      reason: "earlier",
      status: "CREATING",
      idempotencyKey: "bank_left_1",
      lockKey: "WEBSITE:pay_may",
      requestedById: "admin_1",
      requestedByRole: "ADMIN",
      notes: { mode: "BANK_TRANSFER", bankReference: "UTR1", countedInSpent: true, paymentAmountPaise: 1180000, paymentBaseAmount: 10000 },
    },
  });
  now.advance(11 * 60 * 1000);
  const overview = await overviewOf(service);
  assert.equal(overview.refunds[0].status, "FAILED");
  assert.match(overview.refunds[0].failureReason, /record it again/);
  assert.equal(overview.payments.find((payment) => payment.paymentRef === "pay_may").bankRefundablePaise, 1180000);
});
