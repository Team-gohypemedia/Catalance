import test from "node:test";
import assert from "node:assert/strict";
import { createProjectRefundService, parseRefundInput, resolveRefundRole } from "../refund-service.js";
import { STALE_LOCK_MS } from "../refund-math.js";
import { classifyRazorpayLookupError, razorpayLookupDetail } from "../payment-sources.js";
import { createClock, createNotifier, createPrisma, createRazorpay, signWebhook, silentLogger } from "./refund-fakes.helper.mjs";

const SECRET = "whsec_test";
const DEC_1 = Date.parse("2026-12-01T00:00:00.000Z");
const WEB_KEY = "WEBSITE:pay_web1";

const setup = (options = {}) => {
  const now = options.now || createClock();
  const prisma = options.prisma || createPrisma({ now, ...(options.world || {}) });
  const rz = options.rz || createRazorpay(options.razorpay || {});
  const notifier = createNotifier();
  const approveCalls = [];
  const prepayments = {
    approveRefund: async (input) => {
      approveCalls.push(input);
      if (options.approveRefund) return options.approveRefund(input, prisma);
      const row = prisma.whatsAppPrepayment.rows.find((entry) => entry.id === input.prepaymentId);
      row.status = "REFUNDED";
      row.refundId = "rfnd_wa1";
      row.refundedAt = new Date(now());
      row.notes = { ...(row.notes || {}), refundStatus: "processed", refundedBy: input.adminId };
      return { ok: true, status: "REFUNDED", prepayment: structuredClone(row) };
    },
  };
  const service = createProjectRefundService({
    prisma,
    razorpay: options.noRazorpay ? null : rz.razorpay,
    getPrepayments: async () => prepayments,
    notifyUser: notifier.notifyUser,
    now,
    logger: silentLogger,
    webhookSecret: () => SECRET,
  });
  return { now, prisma, rz, notifier, service, approveCalls };
};

let keySeq = 0;
const key = () => `key_test_${(keySeq += 1)}_abcdef`;
const refund = (service, input, userId = "admin_1", projectId = "p1") =>
  service.createRefund({ projectId, userId, input: { reason: "The client cancelled the project", idempotencyKey: key(), ...input } });

const rejects = async (promise, code, status) => {
  await assert.rejects(promise, (error) => {
    assert.equal(error.name, "RefundError");
    if (code) assert.equal(error.code, code);
    if (status) assert.equal(error.status, status);
    return true;
  });
};

test("roles: admin and the project's own PM only; others, suspended users and unknown projects refused", async () => {
  const { service } = setup();
  assert.equal((await service.getOverview({ projectId: "p1", userId: "admin_1" })).role, "ADMIN");
  assert.equal((await service.getOverview({ projectId: "p1", userId: "pm_1" })).role, "PROJECT_MANAGER");
  await rejects(service.getOverview({ projectId: "p1", userId: "pm_2" }), "FORBIDDEN", 403);
  await rejects(service.getOverview({ projectId: "p1", userId: "client_1" }), "FORBIDDEN", 403);
  await rejects(service.getOverview({ projectId: "p1", userId: "admin_off" }), "FORBIDDEN", 403);
  await rejects(service.getOverview({ projectId: "nope", userId: "admin_1" }), "NOT_FOUND", 404);
  await rejects(service.getOverview({ projectId: "p1", userId: null }), "AUTH", 401);
  await rejects(refund(service, { paymentKey: WEB_KEY, full: true }, "pm_2"), "FORBIDDEN", 403);
  // a second role on the user counts; the PM must be this project's manager
  const project = { managerId: "u1" };
  assert.equal(resolveRefundRole({ actor: { id: "u1", role: "FREELANCER", roles: ["PROJECT_MANAGER"], status: "ACTIVE" }, project }), "PROJECT_MANAGER");
  assert.equal(resolveRefundRole({ actor: { id: "u1", role: "SUBADMIN", roles: [], status: "ACTIVE" }, project }), null);
});

test("input: reason required (no tags), amount in rupees for a part refund, a key per attempt", () => {
  assert.throws(() => parseRefundInput({ paymentKey: WEB_KEY, full: true, reason: "no", idempotencyKey: "abcdefgh1" }), { code: "BAD_REASON" });
  assert.throws(() => parseRefundInput({ paymentKey: WEB_KEY, full: true, reason: "<b></b>", idempotencyKey: "abcdefgh1" }), { code: "BAD_REASON" });
  assert.throws(() => parseRefundInput({ paymentKey: WEB_KEY, full: false, amount: "abc", reason: "Client unhappy", idempotencyKey: "abcdefgh1" }), { code: "BAD_AMOUNT" });
  assert.throws(() => parseRefundInput({ paymentKey: WEB_KEY, full: true, reason: "Client unhappy", idempotencyKey: "x" }), { code: "BAD_KEY" });
  const ok = parseRefundInput({ paymentKey: WEB_KEY, amount: "2,500.50", reason: "  Client <i>unhappy</i>  ", idempotencyKey: "abcdefgh1" });
  assert.deepEqual(ok, { paymentKey: WEB_KEY, full: false, amountPaise: 250050, reason: "Client iunhappy/i", idempotencyKey: "abcdefgh1", method: "RAZORPAY", bankReference: null });
});

test("overview: the website payment is found from the expert notice and checked with Razorpay; keys never shown", async () => {
  const { service } = setup();
  const overview = await service.getOverview({ projectId: "p1", userId: "pm_1" });
  assert.equal(overview.payments.length, 1);
  const [payment] = overview.payments;
  assert.equal(payment.key, WEB_KEY);
  assert.equal(payment.amountPaise, 1180000);
  assert.equal(payment.refundablePaise, 1180000);
  assert.equal(payment.baseAmount, 10000, "base from the order notes");
  assert.equal(payment.installment, 1);
  assert.equal(payment.countedInSpent, true);
  assert.equal(overview.totals.paidPaise, 1180000);
  assert.equal(overview.razorpayConfigured, true);
  assert.doesNotMatch(JSON.stringify(overview), /secret|key_secret|whsec/i);
});

test("overview: a Razorpay payment whose notes name another project is dropped", async () => {
  const rz = createRazorpay({
    payments: { pay_web1: { id: "pay_web1", amount: 1180000, amount_refunded: 0, status: "captured", order_id: "order_x", notes: {} } },
    orders: { order_x: { id: "order_x", notes: { projectId: "p_other" } } },
  });
  const { service } = setup({ rz });
  assert.equal((await service.getOverview({ projectId: "p1", userId: "admin_1" })).payments.length, 0);
});

test("overview: an earlier expert's payment notices still count; a payment Razorpay does not tie to the project is not refundable", async () => {
  const world = {
    notifications: [
      // Round 6 (R1): recent times (only their order matters here); a 1970 time is past Razorpay's 180-day window.
      { id: "n_old", userId: "fl_old", type: "payment", data: { projectId: "p1", paymentId: "pay_old1", installmentSequence: 1 }, createdAt: new Date(DEC_1 + 1) },
      { id: "n_x", userId: "fl_1", type: "payment", data: { projectId: "p1", paymentId: "pay_nonote", installmentSequence: 2 }, createdAt: new Date(DEC_1 + 2) },
      { id: "n_dup", userId: "fl_1", type: "payment", data: { projectId: "p1", paymentId: "pay_old1" }, createdAt: new Date(DEC_1 + 3) },
      { id: "n_bad", userId: "fl_1", type: "payment", data: { projectId: "p1", paymentId: "not-a-payment" }, createdAt: new Date(DEC_1 + 4) },
      { id: "n_chat", userId: "fl_1", type: "chat", data: { projectId: "p1", paymentId: "pay_chat1" }, createdAt: new Date(DEC_1 + 5) },
    ],
  };
  const rz = createRazorpay({
    payments: {
      pay_old1: { id: "pay_old1", amount: 1180000, amount_refunded: 0, status: "captured", order_id: "o1", notes: {} },
      pay_nonote: { id: "pay_nonote", amount: 590000, amount_refunded: 0, status: "captured", order_id: "o2", notes: {} },
    },
    orders: { o1: { id: "o1", notes: { projectId: "p1", baseAmount: "10000" } }, o2: { id: "o2", notes: {} } },
  });
  const { service } = setup({ world, rz });
  const overview = await service.getOverview({ projectId: "p1", userId: "admin_1" });
  assert.deepEqual(overview.payments.map((payment) => [payment.paymentRef, payment.refundablePaise, payment.problem]), [
    ["pay_old1", 1180000, null],
    ["pay_nonote", 0, "unverified"],
  ]);
  assert.match(overview.payments[1].problemText, /Razorpay dashboard/);
});

test("full refund of a website payment: Razorpay once, client told, paid total lowered by the part's base, history saved", async () => {
  const { service, prisma, rz, notifier } = setup();
  const result = await refund(service, { paymentKey: WEB_KEY, full: true, reason: "The client cancelled the project" }, "pm_1");
  assert.equal(result.refund.status, "PROCESSED");
  assert.equal(result.refund.amountPaise, 1180000);
  assert.equal(rz.calls.refund.length, 1);
  const call = rz.calls.refund[0];
  assert.equal(call.paymentId, "pay_web1");
  assert.equal(call.params.amount, 1180000);
  assert.equal(call.params.speed, "normal");
  assert.equal(call.params.notes.project_refund_id, result.refund.id);
  assert.equal(call.params.notes.project_id, "p1");
  assert.ok(call.params.receipt.startsWith("prf_"));

  const project = prisma.project.rows[0];
  assert.equal(project.spent, 0, "10,000 base taken off: part 1 is due again");
  const row = prisma.projectRefund.rows[0];
  assert.equal(row.spentDelta, 10000);
  assert.equal(row.spentKey, WEB_KEY);
  assert.equal(row.lockKey, null, "lock released");
  assert.equal(row.requestedByRole, "PROJECT_MANAGER");
  assert.equal(row.reason, "The client cancelled the project");

  const clientNotices = notifier.sent.filter((entry) => entry.userId === "client_1");
  assert.equal(clientNotices.length, 1);
  assert.match(clientNotices[0].message, /₹11,800/);
  assert.match(clientNotices[0].message, /Reason: The client cancelled the project\./);
  assert.match(clientNotices[0].message, /5 to 7 working days/);
  assert.equal(clientNotices[0].type, "refund");

  const actions = prisma.engagementAdminAuditLog.rows.map((entry) => entry.action);
  assert.deepEqual(actions, ["PROJECT_REFUND_REQUESTED", "PROJECT_REFUND_PROCESSED", "PROJECT_REFUND_SPENT_LOWERED"]);

  const overview = await service.getOverview({ projectId: "p1", userId: "admin_1" });
  assert.equal(overview.payments[0].refundablePaise, 0);
  assert.equal(overview.refunds.length, 1);
  assert.equal(overview.refunds[0].requestedBy.name, "Swarn");
  assert.equal(overview.refunds[0].status, "PROCESSED");
  assert.equal(overview.totals.refundedPaise, 1180000);
  await rejects(refund(service, { paymentKey: WEB_KEY, full: true }), "NOTHING_TO_REFUND", 409);
  assert.equal(rz.calls.refund.length, 1);
  assert.equal(notifier.sent.filter((entry) => entry.userId === "client_1").length, 1, "never told twice");
});

test("partial refunds keep the paid total; the one that completes the payment lowers it once", async () => {
  const { service, prisma, rz } = setup();
  const first = await refund(service, { paymentKey: WEB_KEY, amount: 2500, reason: "Goodwill for the delay" });
  assert.equal(first.refund.status, "PROCESSED");
  assert.equal(first.refund.kind, "PARTIAL");
  assert.equal(prisma.project.rows[0].spent, 10000, "goodwill: plan unchanged");
  let overview = await service.getOverview({ projectId: "p1", userId: "admin_1" });
  assert.equal(overview.payments[0].refundablePaise, 1180000 - 250000);

  await rejects(refund(service, { paymentKey: WEB_KEY, amount: 9300.01 }), "OVER_REFUND", 409);
  assert.equal(rz.calls.refund.length, 1, "an over-refund never reaches Razorpay");

  const rest = await refund(service, { paymentKey: WEB_KEY, full: true, reason: "The client cancelled the project" });
  assert.equal(rest.refund.kind, "FULL");
  assert.equal(rest.refund.amountPaise, 930000);
  assert.equal(prisma.project.rows[0].spent, 0);
  assert.equal(prisma.projectRefund.rows.filter((row) => row.spentKey).length, 1);
  overview = await service.getOverview({ projectId: "p1", userId: "admin_1" });
  assert.equal(overview.payments[0].refundablePaise, 0);
});

test("idempotency: the same key twice refunds once; a key from another project is refused", async () => {
  const world = {
    projects: [
      { id: "p1", title: "A", ownerId: "client_1", managerId: "pm_1", spent: 10000, status: "IN_PROGRESS", proposals: [{ id: "x", status: "ACCEPTED", freelancerId: "fl_1" }] },
      { id: "p2", title: "B", ownerId: "client_1", managerId: "pm_1", spent: 0, status: "IN_PROGRESS", proposals: [] },
    ],
  };
  const { service, rz } = setup({ world });
  const input = { paymentKey: WEB_KEY, full: true, reason: "Paid twice by mistake", idempotencyKey: "same_key_123" };
  const one = await service.createRefund({ projectId: "p1", userId: "admin_1", input });
  const two = await service.createRefund({ projectId: "p1", userId: "admin_1", input });
  assert.equal(one.replay, false);
  assert.equal(two.replay, true);
  assert.equal(two.refund.id, one.refund.id);
  assert.equal(rz.calls.refund.length, 1);
  await rejects(service.createRefund({ projectId: "p2", userId: "admin_1", input }), "KEY_USED", 409);
});

test("one refund of a payment at a time: a refund still sending blocks a second one", async () => {
  const { service, prisma, now, rz } = setup();
  await prisma.projectRefund.create({
    data: {
      projectId: "p1",
      source: "WEBSITE",
      paymentRef: "pay_web1",
      razorpayPaymentId: "pay_web1",
      amountPaise: 100000,
      kind: "PARTIAL",
      reason: "earlier",
      status: "CREATING",
      idempotencyKey: "older_key_1",
      lockKey: WEB_KEY,
      requestedById: "admin_1",
      requestedByRole: "ADMIN",
      notes: { mode: "RAZORPAY", countedInSpent: true, paymentAmountPaise: 1180000, paymentBaseAmount: 10000 },
      createdAt: new Date(now()),
    },
  });
  await rejects(refund(service, { paymentKey: WEB_KEY, amount: 100 }), "IN_PROGRESS", 409);
  assert.equal(rz.calls.refund.length, 0);
});

test("Razorpay says no (4xx): FAILED, lock released, nothing changes, a new try works", async () => {
  const { service, prisma, rz, notifier } = setup();
  rz.behaviour.refund = () => {
    throw { statusCode: 400, error: { description: "The payment has been fully refunded" } };
  };
  const failed = await refund(service, { paymentKey: WEB_KEY, full: true });
  assert.equal(failed.refund.status, "FAILED");
  assert.match(failed.refund.failureReason, /fully refunded/);
  assert.equal(prisma.projectRefund.rows[0].lockKey, null);
  assert.equal(prisma.project.rows[0].spent, 10000);
  assert.equal(notifier.sent.length, 0, "nobody notified: the dialog shows the error");
  rz.behaviour.refund = null;
  const ok = await refund(service, { paymentKey: WEB_KEY, full: true });
  assert.equal(ok.refund.status, "PROCESSED");
});

test("lost Razorpay answer: found again by our receipt, or 'checking' until Razorpay shows it or the lock is stale", async () => {
  // 1) the refund was made, the answer lost → adopted at once
  {
    const { service, rz, prisma } = setup();
    rz.behaviour.refund = ({ paymentId, params, makeRefund }) => {
      makeRefund(paymentId, params);
      throw new TypeError("Cannot read properties of undefined (reading 'status')");
    };
    const result = await refund(service, { paymentKey: WEB_KEY, full: true });
    assert.equal(result.refund.status, "PROCESSED");
    assert.equal(prisma.project.rows[0].spent, 0);
  }
  // 2) no trace yet → CREATING (checking, lock kept); later found → PROCESSED
  {
    const { service, rz, prisma, now } = setup();
    let pending = null;
    rz.behaviour.refund = ({ paymentId, params }) => {
      pending = { paymentId, params };
      throw new TypeError("socket hang up");
    };
    const result = await refund(service, { paymentKey: WEB_KEY, full: true });
    assert.equal(result.refund.status, "CREATING");
    assert.equal(result.refund.checking, true);
    assert.equal(prisma.projectRefund.rows[0].lockKey, WEB_KEY);
    await rejects(refund(service, { paymentKey: WEB_KEY, amount: 100 }), "IN_PROGRESS", 409);
    rz.makeRefund(pending.paymentId, pending.params); // Razorpay finished it after all
    now.advance(61 * 1000);
    const overview = await service.syncProject({ projectId: "p1", userId: "admin_1" });
    assert.equal(overview.refunds[0].status, "PROCESSED");
    assert.equal(prisma.projectRefund.rows[0].lockKey, null);
  }
  // 3) never made → FAILED after the stale time; the payment can be refunded again
  {
    const { service, rz, prisma, now, notifier } = setup();
    rz.behaviour.refund = () => {
      throw new TypeError("socket hang up");
    };
    await refund(service, { paymentKey: WEB_KEY, full: true });
    now.advance(STALE_LOCK_MS + 1000);
    const overview = await service.getOverview({ projectId: "p1", userId: "admin_1" });
    assert.equal(overview.refunds[0].status, "FAILED");
    assert.equal(overview.payments[0].refundablePaise, 1180000);
    assert.equal(prisma.project.rows[0].spent, 10000);
    assert.equal(notifier.sent.filter((entry) => entry.type === "refund_failed" && entry.userId === "admin_1").length, 1);
  }
});

test("webhook: signature checked; refund.processed finishes a pending refund once; refund.failed gives the amount back", async () => {
  const { service, rz, prisma, notifier } = setup();
  rz.behaviour.refundStatus = "pending";
  const result = await refund(service, { paymentKey: WEB_KEY, full: true }, "pm_1");
  assert.equal(result.refund.status, "PENDING");
  assert.equal(prisma.project.rows[0].spent, 10000, "nothing changes while pending");
  assert.equal(notifier.sent.length, 0);
  const refundId = prisma.projectRefund.rows[0].razorpayRefundId;

  const event = (name, status, id = refundId, notes = {}) =>
    JSON.stringify({ event: name, payload: { refund: { entity: { id, payment_id: "pay_web1", amount: 1180000, status, notes } } } });

  const body = event("refund.processed", "processed");
  assert.equal((await service.handleWebhook({ rawBody: Buffer.from(body), signature: "bad" })).reason, "bad_signature");
  assert.equal(prisma.projectRefund.rows[0].status, "PENDING");
  const ok = await service.handleWebhook({ rawBody: Buffer.from(body), signature: signWebhook(body, SECRET) });
  assert.deepEqual([ok.ok, ok.handled, ok.status], [true, true, "PROCESSED"]);
  assert.equal(prisma.project.rows[0].spent, 0);
  const again = await service.handleWebhook({ rawBody: Buffer.from(body), signature: signWebhook(body, SECRET) });
  assert.equal(again.ok, true);
  assert.equal(notifier.sent.filter((entry) => entry.userId === "client_1").length, 1, "a repeated event changes nothing");

  const unknown = event("refund.processed", "processed", "rfnd_someone_else");
  const ignored = await service.handleWebhook({ rawBody: Buffer.from(unknown), signature: signWebhook(unknown, SECRET) });
  assert.deepEqual([ignored.ok, ignored.handled, ignored.reason], [true, false, "unknown_refund"]);
  const other = JSON.stringify({ event: "payment.captured", payload: {} });
  assert.equal((await service.handleWebhook({ rawBody: other, signature: signWebhook(other, SECRET) })).reason, "ignored_event");
});

test("webhook refund.failed: FAILED, the person who refunded is told, the client is not, the amount is refundable again", async () => {
  const { service, rz, prisma, notifier } = setup();
  rz.behaviour.refundStatus = "pending";
  const result = await refund(service, { paymentKey: WEB_KEY, amount: 1000 }, "pm_1");
  // matched by our id in the notes even before the refund id was saved
  const body = JSON.stringify({
    event: "refund.failed",
    payload: { refund: { entity: { id: "rfnd_1", payment_id: "pay_web1", status: "failed", notes: { project_refund_id: result.refund.id } } } },
  });
  await prisma.projectRefund.updateMany({ where: { id: result.refund.id }, data: { razorpayRefundId: null } });
  const handled = await service.handleWebhook({ rawBody: body, signature: signWebhook(body, SECRET) });
  assert.equal(handled.status, "FAILED");
  assert.equal(notifier.sent.filter((entry) => entry.userId === "client_1").length, 0);
  const pmNotice = notifier.sent.find((entry) => entry.userId === "pm_1");
  assert.equal(pmNotice.type, "refund_failed");
  assert.equal(pmNotice.data.link, "project-manager/projects/p1?refund=1");
  rz.state.payments.pay_web1.amount_refunded = 0; // Razorpay gives a failed refund back too
  const overview = await service.getOverview({ projectId: "p1", userId: "pm_1" });
  assert.equal(overview.payments[0].refundablePaise, 1180000);
});

test("pending refunds are asked again on Check status (fetchRefund) and finish there without the webhook", async () => {
  const { service, rz, prisma, now } = setup();
  rz.behaviour.refundStatus = "pending";
  await refund(service, { paymentKey: WEB_KEY, full: true });
  rz.state.refunds[0].status = "processed";
  const light = await service.getOverview({ projectId: "p1", userId: "admin_1" });
  assert.equal(light.refunds[0].status, "PENDING", "a page load asks at most once a minute");
  const forced = await service.syncProject({ projectId: "p1", userId: "admin_1" });
  assert.equal(forced.refunds[0].status, "PROCESSED");
  assert.equal(rz.calls.fetchRefund.length, 1);
  assert.equal(prisma.project.rows[0].spent, 0);
  now.advance(1000);
});

test("WhatsApp 20% before the hire: full only, through the WhatsApp flow's own refund; paid total untouched", async () => {
  const world = {
    projects: [{ id: "p1", title: "Cleclo website", ownerId: "client_1", managerId: "pm_1", spent: 0, status: "OPEN", proposals: [] }],
    notifications: [],
    prepayments: [
      {
        id: "pp_1",
        projectId: "p1",
        status: "REFUND_PENDING",
        razorpayPaymentId: "pay_wa1",
        totalAmount: 5900,
        baseAmount: 5000,
        gstAmount: 900,
        installment: 1,
        paidAt: new Date(Date.parse("2026-12-27T06:00:00.000Z")),
        createdAt: new Date(Date.parse("2026-12-27T05:59:00.000Z")),
        refundId: null,
        notes: { refundReason: "No expert accepted within 48 hours" },
      },
    ],
  };
  const { service, prisma, approveCalls, notifier, rz } = setup({ world });
  const overview = await service.getOverview({ projectId: "p1", userId: "admin_1" });
  const [payment] = overview.payments;
  assert.equal(payment.key, "WHATSAPP_PREPAYMENT:pp_1");
  assert.equal(payment.fullOnly, true);
  assert.equal(payment.refundRequested, true);
  assert.equal(payment.countedInSpent, false);
  assert.equal(overview.hints.noExpertAfter48h, true, "paid 3 days ago, no expert");

  await rejects(refund(service, { paymentKey: payment.key, amount: 100 }), "FULL_ONLY", 409);
  const result = await refund(service, { paymentKey: payment.key, full: true, reason: "No expert was assigned in time" });
  assert.equal(result.refund.status, "PROCESSED");
  assert.deepEqual(approveCalls, [{ prepaymentId: "pp_1", adminId: "admin_1", reason: "No expert was assigned in time" }]);
  assert.equal(rz.calls.refund.length, 0, "the WhatsApp flow made the Razorpay call");
  assert.equal(prisma.whatsAppPrepayment.rows[0].status, "REFUNDED");
  assert.equal(prisma.projectRefund.rows[0].razorpayRefundId, "rfnd_wa1");
  assert.equal(prisma.project.rows[0].spent, 0);
  assert.equal(notifier.sent.filter((entry) => entry.userId === "client_1").length, 1);
  const after = await service.getOverview({ projectId: "p1", userId: "admin_1" });
  assert.equal(after.payments[0].refundablePaise, 0);
  assert.equal(after.refunds.length, 1, "no duplicate 'outside' entry for our own refund");
});

test("WhatsApp refunds made in the WhatsApp Inbox show in the history; a failed WhatsApp refund is FAILED", async () => {
  const world = {
    projects: [{ id: "p1", title: "Cleclo website", ownerId: "client_1", managerId: "pm_1", spent: 0, status: "OPEN", proposals: [] }],
    notifications: [],
    prepayments: [
      { id: "pp_done", projectId: "p1", status: "REFUNDED", razorpayPaymentId: "pay_wa0", totalAmount: 5900, baseAmount: 5000, installment: 1, paidAt: new Date(), createdAt: new Date(), refundId: "rfnd_old", refundedAt: new Date(), notes: { refundReason: "auto", refundedBy: "auto" } },
      { id: "pp_paid", projectId: "p1", status: "PAID", razorpayPaymentId: "pay_wa1", totalAmount: 5900, baseAmount: 5000, installment: 1, paidAt: new Date(), createdAt: new Date(), refundId: null, notes: {} },
    ],
  };
  const { service } = setup({ world, approveRefund: async () => ({ ok: false, status: "PAID", reason: "razorpay_error" }) });
  const overview = await service.getOverview({ projectId: "p1", userId: "admin_1" });
  assert.equal(overview.refunds.length, 1);
  assert.equal(overview.refunds[0].outside, true);
  assert.equal(overview.refunds[0].requestedBy.name, "Automatic (WhatsApp flow)");
  const failed = await refund(service, { paymentKey: "WHATSAPP_PREPAYMENT:pp_paid", full: true });
  assert.equal(failed.refund.status, "FAILED");
  assert.match(failed.refund.failureReason, /Razorpay could not refund/);
});

test("WhatsApp 20% applied at the hire: refunded at Razorpay like a website payment, listed once", async () => {
  const world = {
    notifications: [
      { id: "n1", userId: "fl_1", type: "payment", data: { projectId: "p1", paymentId: "pay_wa1", installmentSequence: 1 }, createdAt: new Date() },
    ],
    prepayments: [
      { id: "pp_1", projectId: "p1", status: "APPLIED", razorpayPaymentId: "pay_wa1", totalAmount: 11800, baseAmount: 10000, installment: 1, paidAt: new Date(), createdAt: new Date(), notes: {} },
    ],
  };
  const rz = createRazorpay({
    payments: { pay_wa1: { id: "pay_wa1", amount: 1180000, amount_refunded: 0, status: "captured", order_id: "order_link", notes: { project_id: "p1" } } },
    orders: {},
  });
  const { service, prisma, approveCalls } = setup({ world, rz });
  const overview = await service.getOverview({ projectId: "p1", userId: "admin_1" });
  assert.equal(overview.payments.length, 1, "the expert notice of the same payment is not a second payment");
  assert.equal(overview.payments[0].key, "WHATSAPP_PREPAYMENT:pp_1");
  assert.equal(overview.payments[0].fullOnly, false);
  const result = await refund(service, { paymentKey: "WHATSAPP_PREPAYMENT:pp_1", full: true });
  assert.equal(result.refund.status, "PROCESSED");
  assert.equal(approveCalls.length, 0);
  assert.equal(rz.calls.refund[0].paymentId, "pay_wa1");
  assert.equal(prisma.project.rows[0].spent, 0);
  assert.equal(prisma.whatsAppPrepayment.rows[0].status, "APPLIED", "the WhatsApp row is left as it is");
});

test("never touches expert payouts; shows what was released", async () => {
  const world = {
    payouts: [
      { id: "pay_out1", projectId: "p1", status: "COMPLETED", freelancerAmount: 4000 },
      { id: "pay_out2", projectId: "p1", status: "PENDING", freelancerAmount: 999 },
      // The copy written when payout request pr1 was marked PAID: counted once, as the request.
      { id: "pay_out3", projectId: "p1", status: "COMPLETED", freelancerAmount: 1000, description: "Payout request pr1 marked as PAID by admin" },
    ],
    payoutRequests: [{ id: "pr1", projectId: "p1", status: "PAID", amount: 1000 }],
  };
  const { service, prisma } = setup({ world });
  await refund(service, { paymentKey: WEB_KEY, full: true });
  const overview = await service.getOverview({ projectId: "p1", userId: "admin_1" });
  assert.deepEqual(overview.expertPayouts, { payments: 4000, payoutRequests: 1000 });
  for (const table of [prisma.payment, prisma.payoutRequest]) {
    assert.deepEqual(table.calls, { create: 0, update: 0, updateMany: 0 });
  }
});

test("a processed refund whose effects did not finish gets them on the next page load, once", async () => {
  const { service, prisma, notifier, now } = setup();
  await prisma.projectRefund.create({
    data: {
      projectId: "p1",
      source: "WEBSITE",
      paymentRef: "pay_web1",
      razorpayPaymentId: "pay_web1",
      razorpayRefundId: "rfnd_x",
      amountPaise: 1180000,
      kind: "FULL",
      reason: "The client cancelled the project",
      status: "PROCESSED",
      idempotencyKey: "crashed_key_1",
      requestedById: "admin_1",
      requestedByRole: "ADMIN",
      notes: { mode: "RAZORPAY", countedInSpent: true, paymentAmountPaise: 1180000, paymentBaseAmount: 10000 },
      createdAt: new Date(now()),
    },
  });
  await service.getOverview({ projectId: "p1", userId: "admin_1" });
  await service.getOverview({ projectId: "p1", userId: "admin_1" });
  assert.equal(prisma.project.rows[0].spent, 0);
  assert.equal(notifier.sent.filter((entry) => entry.userId === "client_1").length, 1);
  assert.ok(prisma.projectRefund.rows[0].notes.effectsDoneAt);
});

test("without Razorpay keys nothing can be refunded and the reason is shown", async () => {
  const { service } = setup({ noRazorpay: true });
  const overview = await service.getOverview({ projectId: "p1", userId: "admin_1" });
  assert.equal(overview.razorpayConfigured, false);
  assert.equal(overview.payments[0].refundablePaise, 0);
  assert.match(overview.payments[0].problemText, /Razorpay is not set up/);
  await rejects(refund(service, { paymentKey: WEB_KEY, full: true }), "PAYMENT_PROBLEM", 409);
});

test("a server without the project_refunds table answers 503 (not ready), never crashes", () => {
  assert.throws(() => createProjectRefundService({ prisma: {} }), (error) => error.code === "NOT_READY" && error.status === 503);
});

// The live bug: Razorpay answered "The id provided does not exist" (e.g. a test payment looked up with live keys) and the
// card said "could not be reached", "Paid ₹0".
const BILLED_PROJECT = {
  id: "p1",
  title: "Cleclo website",
  ownerId: "client_1",
  managerId: "pm_1",
  spent: 10000,
  budget: 50000,
  status: "IN_PROGRESS",
  proposals: [{ id: "prop_1", status: "ACCEPTED", freelancerId: "fl_1" }],
};

test("Razorpay says the payment does not exist: razorpay_not_found, our recorded amount shown, never refunded", async () => {
  const rz = createRazorpay({ payments: {}, orders: {} });
  const { service } = setup({ rz, world: { projects: [structuredClone(BILLED_PROJECT)] } });
  const overview = await service.getOverview({ projectId: "p1", userId: "admin_1" });
  assert.equal(overview.payments.length, 1);
  const [payment] = overview.payments;
  assert.equal(payment.problem, "razorpay_not_found");
  assert.match(payment.problemText, /not found in the Razorpay account this server uses \(test and live keys may be mixed/);
  assert.doesNotMatch(payment.problemText, /could not be reached/);
  assert.equal(payment.problemDetail, "The id provided does not exist");
  assert.equal(payment.amountPaise, 1180000, "part 1 of the plan: 10,000 + GST");
  assert.equal(payment.amountFromRecords, true);
  assert.equal(payment.refundablePaise, 0);
  assert.equal(overview.totals.paidPaise, 1180000);
  assert.equal(overview.totals.fromRecordsPaise, 1180000);
  await rejects(refund(service, { paymentKey: WEB_KEY, full: true }), "PAYMENT_PROBLEM", 409);
  await rejects(refund(service, { paymentKey: WEB_KEY, amount: "100" }), "PAYMENT_PROBLEM", 409);
  assert.equal(rz.calls.refund.length, 0, "never asks Razorpay to refund a payment it could not read");
});

test("Razorpay not reachable (network): razorpay_unavailable, our recorded amount shown, not refundable", async () => {
  const rz = createRazorpay();
  rz.behaviour.fetchFails = true;
  const { service } = setup({ rz, world: { projects: [structuredClone(BILLED_PROJECT)] } });
  const overview = await service.getOverview({ projectId: "p1", userId: "pm_1" });
  const [payment] = overview.payments;
  assert.equal(payment.problem, "razorpay_unavailable");
  assert.match(payment.problemText, /could not be reached/);
  assert.equal(payment.problemDetail, null);
  assert.equal(payment.amountPaise, 1180000);
  assert.equal(payment.amountFromRecords, true);
  assert.equal(payment.refundablePaise, 0);
  await rejects(refund(service, { paymentKey: WEB_KEY, full: true }), "PAYMENT_PROBLEM", 409);
  assert.equal(rz.calls.refund.length, 0);
  // Razorpay back: confirmed by Razorpay again, refundable.
  rz.behaviour.fetchFails = false;
  const again = (await service.getOverview({ projectId: "p1", userId: "pm_1" })).payments[0];
  assert.equal(again.problem, null);
  assert.equal(again.amountFromRecords, false);
  assert.equal(again.refundablePaise, 1180000);
});

test("lookup failed and no plan to read: the amount stays unknown (not ₹0 from a guess), not refundable", async () => {
  const rz = createRazorpay({ payments: {}, orders: {} });
  const { service } = setup({ rz });
  const overview = await service.getOverview({ projectId: "p1", userId: "admin_1" });
  assert.equal(overview.payments[0].problem, "razorpay_not_found");
  assert.equal(overview.payments[0].amountPaise, null);
  assert.equal(overview.payments[0].amountFromRecords, false);
  assert.equal(overview.payments[0].refundablePaise, 0);
});

test("WhatsApp 20% applied at the hire, Razorpay lookup refused: the prepayment row's amount, marked as ours, not refundable", async () => {
  const world = {
    notifications: [],
    prepayments: [
      { id: "pp_1", projectId: "p1", status: "APPLIED", razorpayPaymentId: "pay_wa1", totalAmount: 11800, baseAmount: 10000, installment: 1, paidAt: new Date(), createdAt: new Date(), notes: {} },
    ],
  };
  const rz = createRazorpay({ payments: {}, orders: {} });
  const { service } = setup({ world, rz });
  const overview = await service.getOverview({ projectId: "p1", userId: "admin_1" });
  const [payment] = overview.payments;
  assert.equal(payment.problem, "razorpay_not_found");
  assert.equal(payment.amountPaise, 1180000);
  assert.equal(payment.amountFromRecords, true);
  assert.equal(payment.refundablePaise, 0);
  await rejects(refund(service, { paymentKey: "WHATSAPP_PREPAYMENT:pp_1", full: true }), "PAYMENT_PROBLEM", 409);
  assert.equal(rz.calls.refund.length, 0);
});

test("Razorpay lookup errors: not found vs keys refused vs not reachable; Razorpay's words kept short, never a key", () => {
  assert.equal(classifyRazorpayLookupError({ statusCode: 400, error: { code: "BAD_REQUEST_ERROR", description: "The id provided does not exist" } }), "razorpay_not_found");
  assert.equal(classifyRazorpayLookupError({ statusCode: 404, error: {} }), "razorpay_not_found");
  assert.equal(classifyRazorpayLookupError({ error: { code: "BAD_REQUEST_ERROR", description: "The id provided does not exist" } }), "razorpay_not_found");
  assert.equal(classifyRazorpayLookupError({ statusCode: 401, error: { code: "BAD_REQUEST_ERROR", description: "Authentication failed" } }), "razorpay_auth_failed");
  assert.equal(classifyRazorpayLookupError({ statusCode: 429, error: { description: "Too many requests" } }), "razorpay_unavailable");
  assert.equal(classifyRazorpayLookupError({ statusCode: 502, error: { code: "SERVER_ERROR" } }), "razorpay_unavailable");
  assert.equal(classifyRazorpayLookupError(new TypeError("Cannot read properties of undefined (reading 'status')")), "razorpay_unavailable");
  assert.equal(classifyRazorpayLookupError(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })), "razorpay_unavailable");
  assert.equal(razorpayLookupDetail(new Error("network down")), null);
  assert.equal(razorpayLookupDetail({ error: { description: "Key rzp_live_AbC123xyz is not valid <b>now</b>" } }), "Key [key] is not valid bnow/b");
  assert.equal(razorpayLookupDetail({ error: { description: "x".repeat(500) } }).length, 200);
});
