// Part D: 20% prepayment links, callback / webhook / poll, retry, refunds. Fakes only (no DB, no Razorpay, no email).
import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryLeadStore } from "../lead-store.js";
import { buildReferenceId, computeFirstInstallment, createPrepaymentService, findProjectIdsWithHeldPrepayment } from "../payments.js";
import {
  WEBHOOK_SECRET,
  callbackQuery,
  createClock,
  createFakePrisma,
  createFakeRazorpay,
  createFakeSettings,
  signWebhook,
  silentLogger,
} from "./payments-fakes.helper.mjs";

const PROJECT_ID = "cmprojectabcdefghijklmnop123456";
const SYNTHETIC = "phone-919876543210@phone.catalance.local";

const baseProject = (overrides = {}) => ({
  id: PROJECT_ID,
  title: "Website for Brew Point",
  status: "DRAFT",
  spent: 0,
  ownerId: "user_1",
  paymentPlanVersion: "v3",
  budget: 18000,
  proposals: [],
  ...overrides,
});

const setup = async ({ users, projects, settings = {}, webhookSecret = WEBHOOK_SECRET } = {}) => {
  const now = createClock();
  const prisma = createFakePrisma({
    now,
    projects: projects ?? [baseProject()],
    users: users ?? [{ id: "user_1", email: SYNTHETIC, fullName: "Priya Sharma" }],
  });
  const razorpay = createFakeRazorpay({ now });
  const leadStore = createMemoryLeadStore({ now });
  const emails = [];
  const purchases = [];
  const alerts = [];
  const service = createPrepaymentService({
    prisma,
    razorpay,
    settings: createFakeSettings(settings),
    leadStore,
    now,
    logger: silentLogger,
    callbackUrl: "https://catalance.in/api/whatsapp-agent/sales/pay/callback",
    frontendUrl: "https://catalance.in",
    webhookSecret,
    sendEmail: async (mail) => {
      emails.push(mail);
      return true;
    },
    metaEvents: {
      sendPurchase: async (input) => {
        purchases.push(input);
        return { sent: true };
      },
    },
    alertTeam: async (alert) => {
      alerts.push(alert);
    },
  });
  const lead = await leadStore.ensure("919876543210", { userId: "user_1", projectId: PROJECT_ID, displayName: "Priya", language: "en", ctwaClid: "clid_1" });
  const user = { id: "user_1", fullName: "Priya Sharma", email: SYNTHETIC, phone: "919876543210" };
  const project = { id: PROJECT_ID, title: "Website for Brew Point" };
  const paid = [];
  const failed = [];
  service.onPaid((event) => paid.push(event));
  service.onFailed((event) => failed.push(event));
  return { now, prisma, razorpay, leadStore, service, emails, purchases, alerts, lead, user, project, paid, failed };
};

const createAndPay = async (s, { paymentId = "pay_ABC", email = "Priya@Example.com" } = {}) => {
  const { prepayment } = await s.service.createLink({ lead: s.lead, user: s.user, project: s.project, clientPrice: 18000 });
  s.razorpay.pay(prepayment.paymentLinkId, { paymentId, email });
  const result = await s.service.confirmFromCallback(callbackQuery({ prepayment, paymentId }));
  return { prepayment: result.prepayment, result };
};

const webhookBody = (event, { link = null, payment = null } = {}) =>
  JSON.stringify({ entity: "event", event, payload: { ...(link ? { payment_link: { entity: link } } : {}), ...(payment ? { payment: { entity: payment } } : {}) } });

test("amount: ₹18,000 → 20% + GST = 424800 paise, the same number as project-payment-plan.js", async () => {
  const s = await setup();
  const result = await s.service.createLink({ lead: s.lead, user: s.user, project: s.project, clientPrice: 18000 });
  assert.deepEqual(result.amounts, { base: 3600, gst: 648, total: 4248 });
  const params = s.razorpay.calls.create[0];
  assert.equal(params.amount, 424800);
  const check = computeFirstInstallment({ project: baseProject(), clientPrice: 18000 });
  assert.equal(check.matches, true);
  assert.equal(params.amount, check.plan.total * 100);
  assert.equal(params.currency, "INR");
  assert.equal(params.accept_partial, false);
  assert.deepEqual(params.notify, { sms: false, email: false });
  assert.equal(params.callback_url, "https://catalance.in/api/whatsapp-agent/sales/pay/callback");
  assert.equal(params.callback_method, "get");
  assert.equal(params.expire_by, Math.floor(s.now() / 1000) + 7 * 24 * 3600);
  assert.match(params.description, /^Catalance: 20% to start Website for Brew Point$/);
  assert.equal(params.customer.contact, "+919876543210");
  assert.equal(params.customer.name, "Priya Sharma");
  assert.equal("email" in params.customer, false, "the synthetic phone email is never sent: Razorpay asks for it");
  const row = s.prisma._db.whatsAppPrepayment[0];
  assert.equal(row.status, "CREATED");
  assert.equal(row.totalAmount, 4248);
  assert.equal(row.clientPrice, 18000);
  assert.equal(result.shortUrl, row.shortUrl);
  assert.equal(s.prisma._db.project[0].spent, 0, "Project.spent is never touched before the hire");
});

test("amount: when plain 20% differs from the plan (odd price), the plan's number is charged", async () => {
  const check = computeFirstInstallment({ project: baseProject(), clientPrice: 12347 });
  assert.equal(check.matches, false);
  assert.deepEqual([check.simple.base, check.plan.base], [2469, 2470]);
  const s = await setup();
  const result = await s.service.createLink({ lead: s.lead, user: s.user, project: s.project, clientPrice: 12347 });
  assert.deepEqual(result.amounts, { base: 2470, gst: 445, total: 2915 });
  assert.equal(s.razorpay.calls.create[0].amount, 291500);
});

test("createLink: real email is passed to Razorpay; hired or paid projects are refused; a double call reuses the open link", async () => {
  const s = await setup({ users: [{ id: "user_1", email: "priya@cafe.in", fullName: "Priya" }] });
  const first = await s.service.createLink({ lead: s.lead, user: { ...s.user, email: "priya@cafe.in" }, project: s.project, clientPrice: 18000 });
  assert.equal(s.razorpay.calls.create[0].customer.email, "priya@cafe.in");
  const again = await s.service.createLink({ lead: s.lead, user: s.user, project: s.project, clientPrice: 18000 });
  assert.equal(again.prepayment.id, first.prepayment.id);
  assert.equal(again.reused, true);
  assert.equal(s.razorpay.calls.create.length, 1);

  const hired = await setup({ projects: [baseProject({ proposals: [{ id: "prop_1", status: "ACCEPTED" }] })] });
  await assert.rejects(hired.service.createLink({ lead: hired.lead, user: hired.user, project: hired.project, clientPrice: 18000 }), { code: "ALREADY_HIRED" });
  const spent = await setup({ projects: [baseProject({ spent: 3600 })] });
  await assert.rejects(spent.service.createLink({ lead: spent.lead, user: spent.user, project: spent.project, clientPrice: 18000 }), { code: "ALREADY_PAID" });
});

test("reference id: at most 40 characters and unique", async () => {
  const ids = new Set();
  for (let i = 0; i < 300; i += 1) {
    const id = buildReferenceId({ projectId: "cm" + "x".repeat(60), now: Date.parse("2026-12-23T10:00:00Z") });
    assert.ok(id.length <= 40, id);
    ids.add(id);
  }
  assert.equal(ids.size, 300);
  const s = await setup();
  await s.service.createLink({ lead: s.lead, user: s.user, project: s.project, clientPrice: 18000 });
  assert.ok(s.razorpay.calls.create[0].reference_id.length <= 40);
});

test("callback: a bad signature is refused and nothing is marked paid", async () => {
  const s = await setup();
  const { prepayment } = await s.service.createLink({ lead: s.lead, user: s.user, project: s.project, clientPrice: 18000 });
  s.razorpay.pay(prepayment.paymentLinkId, { paymentId: "pay_X" });
  const query = callbackQuery({ prepayment, paymentId: "pay_X", secret: "wrong_secret" });
  const result = await s.service.confirmFromCallback(query);
  assert.equal(result.ok, false);
  assert.equal(result.status, "BAD_SIGNATURE");
  const tampered = { ...callbackQuery({ prepayment, paymentId: "pay_X" }), razorpay_payment_id: "pay_OTHER" };
  assert.equal((await s.service.confirmFromCallback(tampered)).status, "BAD_SIGNATURE");
  assert.equal((await s.service.confirmFromCallback({})).ok, false);
  assert.equal(s.prisma._db.whatsAppPrepayment[0].status, "CREATED");
  assert.equal(s.paid.length, 0);
});

test("paid: callback, poll and webhook all arrive → onPaid fires exactly once (email saved, one receipt, one Meta purchase)", async () => {
  const s = await setup();
  const { prepayment } = await s.service.createLink({ lead: s.lead, user: s.user, project: s.project, clientPrice: 18000 });
  const { link, payment } = s.razorpay.pay(prepayment.paymentLinkId, { paymentId: "pay_ABC", email: "Priya@Example.com" });
  const body = webhookBody("payment_link.paid", { link, payment });
  const [callback, webhook, polled] = await Promise.all([
    s.service.confirmFromCallback(callbackQuery({ prepayment, paymentId: "pay_ABC" })),
    s.service.handleWebhook({ rawBody: Buffer.from(body), signature: signWebhook(body) }),
    s.service.pollOpen({ limit: 20 }),
  ]);
  assert.equal(callback.ok, true);
  assert.equal(callback.status, "PAID");
  assert.equal(webhook.ok, true);
  assert.ok(polled <= 1);
  // later duplicates
  await s.service.confirmFromCallback(callbackQuery({ prepayment, paymentId: "pay_ABC" }));
  await s.service.handleWebhook({ rawBody: Buffer.from(body), signature: signWebhook(body) });
  assert.equal(await s.service.pollOpen(), 0);

  assert.equal(s.paid.length, 1);
  assert.equal(s.paid[0].prepayment.status, "PAID");
  assert.equal(s.paid[0].prepayment.razorpayPaymentId, "pay_ABC");
  assert.equal(s.paid[0].lead.id, s.lead.id);
  assert.equal(s.emails.length, 1);
  assert.equal(s.emails[0].to, "priya@example.com");
  assert.match(s.emails[0].text, /Keep this email as your payment receipt/);
  assert.equal(s.purchases.length, 1);
  assert.equal(s.purchases[0].prepayment.razorpayPaymentId, "pay_ABC");
  assert.equal(s.prisma._db.user[0].email, "priya@example.com", "synthetic email replaced by the payer's email");
  assert.equal(s.prisma._db.project[0].spent, 0, "still not applied before the hire");
});

test("paid: an amount mismatch is refused (callback and webhook), the team is alerted once", async () => {
  const s = await setup();
  const { prepayment } = await s.service.createLink({ lead: s.lead, user: s.user, project: s.project, clientPrice: 18000 });
  const { link, payment } = s.razorpay.pay(prepayment.paymentLinkId, { paymentId: "pay_LOW", amount: 100 });
  const result = await s.service.confirmFromCallback(callbackQuery({ prepayment, paymentId: "pay_LOW" }));
  assert.equal(result.ok, false);
  assert.equal(result.status, "AMOUNT_MISMATCH");
  const body = webhookBody("payment_link.paid", { link, payment });
  const webhook = await s.service.handleWebhook({ rawBody: body, signature: signWebhook(body) });
  assert.equal(webhook.reason, "amount_mismatch");
  assert.equal(await s.service.pollOpen(), 0);
  assert.equal(s.prisma._db.whatsAppPrepayment[0].status, "CREATED");
  assert.equal(s.paid.length, 0);
  assert.equal(s.alerts.length, 1);
});

test("payer email: saved only when the user has the synthetic phone email and the email is free", async () => {
  // real email already → unchanged (receipt goes to the payer email)
  const real = await setup({ users: [{ id: "user_1", email: "owner@shop.in", fullName: "Priya" }] });
  await createAndPay(real, { email: "other@mail.com" });
  assert.equal(real.prisma._db.user[0].email, "owner@shop.in");
  assert.equal(real.emails[0].to, "other@mail.com");

  // synthetic, but the payer email belongs to someone else → unchanged
  const taken = await setup({ users: [{ id: "user_1", email: SYNTHETIC, fullName: "Priya" }, { id: "user_2", email: "taken@mail.com" }] });
  await createAndPay(taken, { email: "taken@mail.com" });
  assert.equal(taken.prisma._db.user[0].email, SYNTHETIC);

  // Razorpay placeholder email → unchanged, no receipt possible
  const placeholder = await setup();
  await createAndPay(placeholder, { email: "void@razorpay.com" });
  assert.equal(placeholder.prisma._db.user[0].email, SYNTHETIC);
  assert.equal(placeholder.emails.length, 0);
  assert.ok(placeholder.leadStore._events.some((event) => event.type === "receipt_skipped"));

  // synthetic + free → saved
  const fresh = await setup();
  await createAndPay(fresh, { email: "new@mail.com" });
  assert.equal(fresh.prisma._db.user[0].email, "new@mail.com");
});

test("poll: an expired link fires onFailed once (webhook duplicate ignored)", async () => {
  const s = await setup();
  const { prepayment } = await s.service.createLink({ lead: s.lead, user: s.user, project: s.project, clientPrice: 18000 });
  assert.equal(await s.service.pollOpen(), 0);
  s.razorpay.expire(prepayment.paymentLinkId);
  s.now.advance(15 * 1000);
  assert.equal(await s.service.pollOpen(), 1);
  assert.equal(s.failed.length, 1);
  assert.equal(s.failed[0].prepayment.status, "EXPIRED");
  assert.equal(s.failed[0].lead.id, s.lead.id);
  const body = webhookBody("payment_link.expired", { link: { id: prepayment.paymentLinkId, status: "expired" } });
  await s.service.handleWebhook({ rawBody: body, signature: signWebhook(body) });
  assert.equal(await s.service.pollOpen(), 0);
  assert.equal(s.failed.length, 1);
});

test("poll: links older than 24 h are not polled; young links are checked every tick", async () => {
  const s = await setup();
  await s.service.createLink({ lead: s.lead, user: s.user, project: s.project, clientPrice: 18000 });
  await s.service.pollOpen();
  const fetches = s.razorpay.calls.fetch;
  s.now.advance(5 * 1000);
  await s.service.pollOpen();
  assert.equal(s.razorpay.calls.fetch, fetches, "checked again only after the interval");
  s.now.advance(10 * 1000);
  await s.service.pollOpen();
  assert.equal(s.razorpay.calls.fetch, fetches + 1);
  s.now.advance(25 * 60 * 60 * 1000);
  await s.service.pollOpen();
  assert.equal(s.razorpay.calls.fetch, fetches + 1);
});

test("failed attempt: FAILED + onFailed after the grace time; the same link can still be paid later", async () => {
  const s = await setup();
  const { prepayment } = await s.service.createLink({ lead: s.lead, user: s.user, project: s.project, clientPrice: 18000 });
  s.razorpay.failAttempt(prepayment.paymentLinkId);
  assert.equal(await s.service.pollOpen(), 0, "the lead may retry on the same page");
  s.now.advance(6 * 60 * 1000);
  assert.equal(await s.service.pollOpen(), 1);
  assert.equal(s.failed.length, 1);
  assert.equal(s.prisma._db.whatsAppPrepayment[0].status, "FAILED");
  s.razorpay.pay(prepayment.paymentLinkId, { paymentId: "pay_LATE" });
  const result = await s.service.confirmFromCallback(callbackQuery({ prepayment, paymentId: "pay_LATE" }));
  assert.equal(result.status, "PAID");
  assert.equal(s.paid.length, 1);
});

test("webhook: payment.failed only notes the failure (no onFailed yet)", async () => {
  const s = await setup();
  const { prepayment } = await s.service.createLink({ lead: s.lead, user: s.user, project: s.project, clientPrice: 18000 });
  const body = webhookBody("payment.failed", { payment: { id: "pay_F", amount: 424800, contact: "+919876543210", status: "failed", error_description: "Bank declined" } });
  const result = await s.service.handleWebhook({ rawBody: body, signature: signWebhook(body) });
  assert.equal(result.handled, true);
  const row = s.prisma._db.whatsAppPrepayment.find((item) => item.id === prepayment.id);
  assert.equal(row.status, "CREATED");
  assert.ok(row.notes.failedAt);
  assert.equal(s.failed.length, 0);
  s.now.advance(6 * 60 * 1000);
  await s.service.pollOpen();
  assert.equal(s.failed.length, 1);
});

test("webhook: signature checked with RAZORPAY_WEBHOOK_SECRET; disabled without a secret", async () => {
  const s = await setup();
  const body = webhookBody("payment_link.expired", { link: { id: "plink_1" } });
  assert.deepEqual(await s.service.handleWebhook({ rawBody: body, signature: "bad" }), { ok: false, reason: "bad_signature" });
  assert.deepEqual(await s.service.handleWebhook({ rawBody: body, signature: signWebhook(body, "other_secret") }), { ok: false, reason: "bad_signature" });
  assert.equal((await s.service.handleWebhook({ rawBody: body })).reason, "bad_signature");
  const ok = await s.service.handleWebhook({ rawBody: Buffer.from(body), signature: signWebhook(body) });
  assert.equal(ok.ok, true);
  const off = await setup({ webhookSecret: "" });
  assert.deepEqual(await off.service.handleWebhook({ rawBody: body, signature: signWebhook(body) }), { ok: false, reason: "disabled" });
});

test("retry: one retry per chain; a retry of the retry or a second retry is refused", async () => {
  const s = await setup();
  const first = await s.service.createLink({ lead: s.lead, user: s.user, project: s.project, clientPrice: 18000 });
  s.razorpay.expire(first.prepayment.paymentLinkId);
  await s.service.pollOpen();
  assert.equal(s.failed.length, 1);

  const retry = await s.service.createLink({ lead: s.lead, user: s.user, project: s.project, clientPrice: 18000, retryOf: first.prepayment });
  assert.equal(retry.prepayment.retryOfId, first.prepayment.id);
  assert.notEqual(retry.prepayment.paymentLinkId, first.prepayment.paymentLinkId);
  const doubleTap = await s.service.createLink({ lead: s.lead, user: s.user, project: s.project, clientPrice: 18000, retryOf: first.prepayment.id });
  assert.equal(doubleTap.prepayment.id, retry.prepayment.id, "a double tap gets the same retry link");

  s.razorpay.expire(retry.prepayment.paymentLinkId);
  await s.service.pollOpen();
  assert.equal(s.failed.length, 2);
  await assert.rejects(s.service.createLink({ lead: s.lead, user: s.user, project: s.project, clientPrice: 18000, retryOf: first.prepayment.id }), { code: "RETRY_LIMIT" });
  await assert.rejects(s.service.createLink({ lead: s.lead, user: s.user, project: s.project, clientPrice: 18000, retryOf: retry.prepayment.id }), { code: "RETRY_LIMIT" });
  assert.equal(s.razorpay.calls.create.length, 2);
});

test("retry of a still-open link cancels it at Razorpay without firing onFailed; a paid old link blocks the retry", async () => {
  const s = await setup();
  const first = await s.service.createLink({ lead: s.lead, user: s.user, project: s.project, clientPrice: 18000 });
  await s.service.createLink({ lead: s.lead, user: s.user, project: s.project, clientPrice: 18000, retryOf: first.prepayment.id });
  assert.deepEqual(s.razorpay.calls.cancel, [first.prepayment.paymentLinkId]);
  const old = s.prisma._db.whatsAppPrepayment.find((row) => row.id === first.prepayment.id);
  assert.equal(old.status, "CANCELLED");
  const body = webhookBody("payment_link.cancelled", { link: { id: first.prepayment.paymentLinkId } });
  await s.service.handleWebhook({ rawBody: body, signature: signWebhook(body) });
  assert.equal(s.failed.length, 0);

  const p = await setup();
  const original = await p.service.createLink({ lead: p.lead, user: p.user, project: p.project, clientPrice: 18000 });
  p.razorpay.pay(original.prepayment.paymentLinkId, { paymentId: "pay_RACE" });
  await assert.rejects(
    p.service.createLink({ lead: p.lead, user: p.user, project: p.project, clientPrice: 18000, retryOf: original.prepayment.id }),
    { code: "ALREADY_PAID" }
  );
  assert.equal(p.paid.length, 1, "the payment found while replacing the link is recorded");
});

test("refund: request → REFUND_PENDING, approve → REFUNDED; both idempotent, Razorpay refunded once in full", async () => {
  const s = await setup();
  const { prepayment } = await createAndPay(s);
  const requested = await s.service.requestRefund({ prepaymentId: prepayment.id, reason: "no_accept_48h" });
  assert.equal(requested.status, "REFUND_PENDING");
  const again = await s.service.requestRefund({ prepaymentId: prepayment.id, reason: "no_accept_48h" });
  assert.equal(again.status, "REFUND_PENDING");
  assert.equal(s.leadStore._events.filter((event) => event.type === "refund_requested").length, 1);
  assert.equal(s.razorpay.calls.refund.length, 0, "no automatic refund unless refunds.autoRefundNoAccept");

  const [a, b] = await Promise.all([
    s.service.approveRefund({ prepaymentId: prepayment.id, adminId: "admin_1" }),
    s.service.approveRefund({ prepaymentId: prepayment.id, adminId: "admin_1" }),
  ]);
  assert.ok([a.status, b.status].includes("REFUNDED"));
  const third = await s.service.approveRefund({ prepaymentId: prepayment.id, adminId: "admin_1" });
  assert.equal(third.status, "REFUNDED");
  assert.equal(s.razorpay.calls.refund.length, 1);
  assert.equal(s.razorpay.calls.refund[0].id, "pay_ABC");
  assert.equal(s.razorpay.calls.refund[0].params.amount, 424800);
  const row = s.prisma._db.whatsAppPrepayment[0];
  assert.match(row.refundId, /^rfnd_/);
  assert.ok(row.refundedAt);
  assert.equal((await s.service.requestRefund({ prepaymentId: prepayment.id })).status, "REFUNDED");
});

test("refund: refunds.autoRefundNoAccept refunds at once; unpaid links are not refundable", async () => {
  const s = await setup({ settings: { refunds: { autoRefundNoAccept: true } } });
  const { prepayment } = await createAndPay(s);
  const result = await s.service.requestRefund({ prepaymentId: prepayment.id, reason: "no_accept_48h" });
  assert.equal(result.status, "REFUNDED");
  assert.equal(s.razorpay.calls.refund.length, 1);
  await s.service.requestRefund({ prepaymentId: prepayment.id, reason: "no_accept_48h" });
  assert.equal(s.razorpay.calls.refund.length, 1);

  const open = await setup({ settings: { refunds: { autoRefundNoAccept: true } } });
  const link = await open.service.createLink({ lead: open.lead, user: open.user, project: open.project, clientPrice: 18000 });
  const refused = await open.service.requestRefund({ prepaymentId: link.prepayment.id });
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "not_refundable");
});

test("refund: an admin can refund a PAID prepayment directly (admin page 'Approve refund')", async () => {
  const s = await setup();
  const { prepayment } = await createAndPay(s);
  const result = await s.service.approveRefund({ prepaymentId: prepayment.id, adminId: "admin_1" });
  assert.equal(result.status, "REFUNDED");
  assert.equal(s.razorpay.calls.refund.length, 1);
  assert.ok(s.leadStore._events.some((event) => event.type === "refund_requested"));
  assert.equal(s.prisma._db.whatsAppPrepayment[0].notes.refundedBy, "admin_1");
});

test("guard helper: projects with an open link or held money are reported", async () => {
  const s = await setup();
  await s.service.createLink({ lead: s.lead, user: s.user, project: s.project, clientPrice: 18000 });
  const held = await findProjectIdsWithHeldPrepayment(s.prisma, [PROJECT_ID, "other_project"]);
  assert.deepEqual([...held], [PROJECT_ID]);
  assert.equal((await findProjectIdsWithHeldPrepayment(s.prisma, [])).size, 0);
});
