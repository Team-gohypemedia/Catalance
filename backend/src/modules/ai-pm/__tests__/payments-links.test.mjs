// WS-D: payment links for a project's next installment (payments/installment-links.js), the webhook
// routing (link-reference.js and the sales webhook route), the payment hook, the Payments card data
// (tracker.js), the guard's allowMoney option and the new Rules and Messages. Fakes only: the sandbox
// database and a made-up Razorpay. Run from backend/:
//   node --test src/modules/ai-pm/__tests__/payments-links.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

import { createSandboxPrisma } from "../brain/sandbox-world.js";
import { createSandboxRazorpay } from "../brain/sandbox-payments.js";
import {
  LINK_LIFETIME_MS,
  PAYMENT_LINK_ERROR,
  PAYMENT_LINK_STATUS,
  PaymentLinkError,
  createInstallmentLinkService,
  isMissingTableError,
} from "../payments/installment-links.js";
import { buildInstallmentReferenceId, isInstallmentLinkEvent, isInstallmentLinkPayload, INSTALLMENT_REFERENCE_PREFIX } from "../payments/link-reference.js";
import { createAiPmPaymentHook } from "../payments/payment-hook.js";
import { buildPaymentTracker, TRACKER_STATUS } from "../payments/tracker.js";
import { formatRupees, installmentAmounts, unpaidInstallmentBefore, askableInstallment } from "../payments/payment-points.js";
import { INSTALLMENT_PAYMENT_ERROR, InstallmentPaymentError, recordProjectInstallmentPayment } from "../../../services/project-installment-payment.service.js";
import { resolveProjectPaymentPlan } from "../../projects/project-payment-plan.js";
import { checkOutgoing } from "../guard.js";
import { validateMessages, createAiPmTexts, getMessageEntry } from "../brain/messages.js";
import { PAYMENT_MESSAGES } from "../brain/messages-payments.js";
import { resolveAiPmSettings, validateAiPmSettings } from "../brain/settings.js";
import { createSalesPaymentsRouter } from "../../whatsapp-agent/sales/payments-router.js";

const quiet = { info() {}, warn() {}, error() {}, log() {}, debug() {} };
const SECRET = "whsec_test";
const T0 = new Date("2027-01-05T05:00:00.000Z").getTime(); // Tue 10:30 IST

const SOP = {
  phases: [1, 2, 3, 4].map((n) => ({ id: String(n), name: `Part ${n}` })),
  tasks: [1, 2, 3, 4].flatMap((p) => [1, 2].map((t) => ({ id: `t${p}${t}`, title: `Task ${p}.${t}`, phase: String(p) }))),
};
const keysOfParts = (count) => SOP.tasks.filter((task) => Number(task.phase) <= count).map((task) => `${task.phase}-${task.id}`);

/** The sandbox database with one project: ₹50,000, plan v1 (20 / 40 after part 2 / 40 after part 4). */
const makeWorld = async ({ spent = 10000, verifiedParts = 2, withTable = true, razorpay = "fake", record = null } = {}) => {
  let clock = T0;
  const now = () => clock;
  const prisma = createSandboxPrisma({ now: () => new Date(clock) });
  await prisma.user.create({ data: { id: "client_1", fullName: "Priya Sharma", email: "priya@example.com", phoneNumber: "90000 00001" } });
  await prisma.project.create({ data: { id: "proj_1", title: "Bloom Bakery website", ownerId: "client_1", managerId: "pm_1", status: "IN_PROGRESS", spent, customSop: SOP, verifiedTasks: keysOfParts(verifiedParts), paymentPlanVersion: "v1" } });
  await prisma.proposal.create({ data: { id: "prop_1", projectId: "proj_1", freelancerId: "fl_1", status: "ACCEPTED", amount: 50000 } });
  const client = withTable ? prisma : new Proxy(prisma, { get: (target, key) => (key === "projectPaymentLink" ? undefined : target[key]) });
  const fakeRazorpay = razorpay === "fake" ? createSandboxRazorpay({ now }) : razorpay;
  const recorded = [];
  const alerts = [];
  const recordPayment =
    record ||
    (async (options) => {
      recorded.push(options);
      return recordProjectInstallmentPayment({ prisma, ...options, guardConcurrent: true, deps: { notifyUser: async () => null, syncOpenToWork: async () => null, onPaymentSucceeded: async () => null } });
    });
  const service = createInstallmentLinkService({
    prisma: client,
    razorpay: fakeRazorpay,
    webhookSecret: () => SECRET,
    frontendUrl: "https://catalance.in/",
    now,
    logger: quiet,
    recordPayment,
    alertTeam: async (alert) => alerts.push(alert),
    getLegalName: async () => "Catalance Tech Pvt Ltd",
  });
  return {
    prisma,
    service,
    razorpay: fakeRazorpay,
    recorded,
    alerts,
    advance: (ms) => {
      clock += ms;
    },
    project: () => prisma.project.rows.find((row) => row.id === "proj_1"),
    links: () => prisma.projectPaymentLink.rows,
  };
};

const signed = (payload) => {
  const rawBody = JSON.stringify(payload);
  return { rawBody, signature: createHmac("sha256", SECRET).update(rawBody).digest("hex") };
};
const paidEvent = (paid) => ({ event: "payment_link.paid", payload: { payment_link: { entity: paid.link }, payment: { entity: paid.payment } } });

// ---------------------------------------------------------------------------------------------
// Reference ids and webhook routing
// ---------------------------------------------------------------------------------------------
test("reference id: short, unique per call, marks our links; events are recognised by reference or notes", () => {
  const a = buildInstallmentReferenceId({ projectId: "cm1234567890abcdefghij", sequence: 2, now: T0 });
  const b = buildInstallmentReferenceId({ projectId: "cm1234567890abcdefghij", sequence: 2, now: T0 });
  assert.ok(a.startsWith(`${INSTALLMENT_REFERENCE_PREFIX}abcdefghij_2_`), a);
  assert.ok(a.length <= 40);
  assert.notEqual(a, b);
  assert.equal(isInstallmentLinkPayload({ payload: { payment_link: { entity: { reference_id: a } } } }), true);
  assert.equal(isInstallmentLinkPayload({ payload: { payment: { entity: { notes: { source: "catalance_installment" } } } } }), true);
  assert.equal(isInstallmentLinkEvent(Buffer.from(JSON.stringify({ payload: { payment_link: { entity: { reference_id: a } } } }))), true);
  // The WhatsApp prepayment links keep going to the sales service.
  assert.equal(isInstallmentLinkEvent(Buffer.from(JSON.stringify({ payload: { payment_link: { entity: { reference_id: "prepay_abc", notes: { source: "whatsapp_sales" } } } } }))), false);
  assert.equal(isInstallmentLinkEvent("not json pin_"), false);
  assert.equal(isInstallmentLinkEvent(""), false);
});

test("sales webhook route: installment links go to the AI PM link service, everything else to the sales service", async () => {
  const seen = [];
  const sales = { handleWebhook: async (input) => (seen.push(["sales", input.rawBody.toString()]), { ok: true }) };
  const installment = { handleWebhook: async (input) => (seen.push(["installment", input.rawBody.toString()]), { ok: false, reason: "error" }) };
  const router = createSalesPaymentsRouter({ getService: async () => sales, getInstallmentService: async () => installment, webhookSecret: () => SECRET, logger: quiet });
  const run = (body) =>
    new Promise((resolve, reject) => {
      const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(payload) { resolve({ status: this.statusCode, payload }); return this; }, set() { return this; }, type() { return this; }, send(payload) { resolve({ status: this.statusCode, payload }); return this; } };
      const headers = { "x-razorpay-signature": "sig" };
      router({ method: "POST", url: "/webhook", originalUrl: "/webhook", headers, body: Buffer.from(body), get: (name) => headers[String(name).toLowerCase()] }, res, (error) => (error ? reject(error) : resolve({ status: 404 })));
    });
  const ours = JSON.stringify({ event: "payment_link.paid", payload: { payment_link: { entity: { reference_id: "pin_abc_2_xyz" } } } });
  const theirs = JSON.stringify({ event: "payment_link.paid", payload: { payment_link: { entity: { reference_id: "prepay_1" } } } });
  assert.equal((await run(ours)).status, 500, "a failed installment record is retried by Razorpay");
  assert.equal((await run(theirs)).status, 200);
  assert.deepEqual(seen.map(([name]) => name), ["installment", "sales"]);
});

test("payment hook: only later installments, only an ACTIVE AI project, never blocks the payment", async () => {
  const calls = [];
  const hook = createAiPmPaymentHook({
    enabled: () => true,
    findAiProject: async (projectId) => (projectId === "proj_1" ? { id: "ai_1", status: "ACTIVE" } : projectId === "proj_2" ? { id: "ai_2", status: "PAUSED" } : null),
    checkPayments: async (id, options) => calls.push([id, options]),
    logger: quiet,
  });
  assert.deepEqual(await hook({ projectId: "proj_1", installmentSequence: 1 }), { skipped: "first_payment" });
  assert.deepEqual(await hook({ projectId: "proj_1", installmentSequence: 2 }), { scheduled: true });
  await hook({ projectId: "proj_2", installmentSequence: 2 });
  await hook({ projectId: "nope", installmentSequence: 3 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [["ai_1", { trigger: "installment_2", mode: "paid" }]]);
  const off = createAiPmPaymentHook({ enabled: () => false, findAiProject: async () => assert.fail("not called"), checkPayments: async () => assert.fail("not called") });
  assert.deepEqual(await off({ projectId: "proj_1", installmentSequence: 2 }), { skipped: "off" });
  const failing = createAiPmPaymentHook({ enabled: () => true, findAiProject: async () => { throw new Error("db down"); }, checkPayments: async () => null, logger: quiet });
  assert.deepEqual(await failing({ projectId: "proj_1", installmentSequence: 2 }), { scheduled: true });
});

// ---------------------------------------------------------------------------------------------
// Creating and reusing links
// ---------------------------------------------------------------------------------------------
test("ensureLink: the plan's next installment plus 18% GST, once; reused while open; refused when nothing is due or for the first payment", async () => {
  const w = await makeWorld();
  const first = await w.service.ensureLink({ projectId: "proj_1", sequence: 2, customer: { name: "Priya Sharma", email: "priya@example.com", phone: "90000 00001" }, createdById: null });
  assert.equal(first.reused, false);
  assert.equal(first.installment.sequence, 2);
  assert.deepEqual(first.amounts, { base: 20000, gst: 3600, total: 23600 });
  const [link] = w.razorpay.links.values();
  assert.equal(link.amount, 2360000, "paise, GST included");
  assert.equal(link.currency, "INR");
  assert.equal(link.notes.source, "catalance_installment");
  assert.equal(link.notes.project_id, "proj_1");
  assert.equal(link.notes.installment, "2");
  assert.match(link.description, /^Catalance Tech Pvt Ltd: Phase 2 completion payment for Bloom Bakery website/);
  assert.ok(link.reference_id.startsWith("pin_"));
  const row = w.links()[0];
  assert.equal(row.status, PAYMENT_LINK_STATUS.CREATED);
  assert.equal(row.totalAmount, 23600);
  assert.equal(row.baseAmount, 20000);
  assert.equal(row.gstAmount, 3600);
  assert.equal(row.referenceId, link.reference_id);
  assert.equal(first.url, row.shortUrl);
  assert.equal(new Date(row.expiresAt).getTime(), T0 + LINK_LIFETIME_MS);

  const again = await w.service.ensureLink({ projectId: "proj_1", sequence: 2 });
  assert.equal(again.reused, true);
  assert.equal(again.url, first.url);
  assert.equal(w.links().length, 1);

  // Close to expiry: a fresh link replaces the old one (cancelled at Razorpay too).
  w.advance(LINK_LIFETIME_MS - 60 * 60 * 1000);
  const fresh = await w.service.ensureLink({ projectId: "proj_1" });
  assert.equal(fresh.reused, false);
  assert.notEqual(fresh.url, first.url);
  assert.equal(w.links()[0].status, PAYMENT_LINK_STATUS.CANCELLED);
  assert.equal(w.links()[0].notes.closeReason, "replaced");
  assert.equal(w.razorpay.links.get(w.links()[0].razorpayLinkId).status, "cancelled");

  const code = (expected) => (error) => error instanceof PaymentLinkError && error.code === expected;
  await assert.rejects(() => w.service.ensureLink({ projectId: "proj_1", sequence: 3 }), code(PAYMENT_LINK_ERROR.NOT_DUE), "not the installment due");
  await assert.rejects(() => w.service.ensureLink({ projectId: "nope" }), code(PAYMENT_LINK_ERROR.PROJECT_NOT_FOUND));
  const early = await makeWorld({ verifiedParts: 1 });
  await assert.rejects(() => early.service.ensureLink({ projectId: "proj_1" }), code(PAYMENT_LINK_ERROR.NOT_DUE), "part 2 not done");
  const unpaid = await makeWorld({ spent: 0, verifiedParts: 0 });
  await assert.rejects(() => unpaid.service.ensureLink({ projectId: "proj_1" }), code(PAYMENT_LINK_ERROR.FIRST_PAYMENT));
});

test("ensureLink falls back to the project page without the table (migration not run) or without Razorpay", async () => {
  const noTable = await makeWorld({ withTable: false });
  assert.equal(noTable.service.isAvailable(), false);
  const a = await noTable.service.ensureLink({ projectId: "proj_1" });
  assert.equal(a.fallback, "no_table");
  assert.equal(a.url, "https://catalance.in/client/project/proj_1");
  assert.equal(a.link, null);
  assert.deepEqual(await noTable.service.listLinks("proj_1"), []);

  const noRazorpay = await makeWorld({ razorpay: null });
  assert.equal(noRazorpay.service.hasRazorpay(), false);
  const b = await noRazorpay.service.ensureLink({ projectId: "proj_1" });
  assert.equal(b.fallback, "no_razorpay");
  assert.equal(b.url, "https://catalance.in/client/project/proj_1");

  // A Prisma "table does not exist" error turns the links off instead of failing.
  const missing = await makeWorld();
  missing.prisma.projectPaymentLink.findMany = async () => {
    throw Object.assign(new Error('The table `public.project_payment_links` does not exist in the current database.'), { code: "P2021" });
  };
  const c = await missing.service.ensureLink({ projectId: "proj_1" });
  assert.equal(c.fallback, "no_table");
  assert.equal(c.url, "https://catalance.in/client/project/proj_1");
  assert.equal(missing.razorpay.links.size, 0, "no Razorpay link is made when it cannot be saved");
  assert.ok(isMissingTableError({ code: "P2021" }));
  assert.equal(missing.service.isAvailable(), false);
});

// ---------------------------------------------------------------------------------------------
// Webhook: checked, claimed and recorded once
// ---------------------------------------------------------------------------------------------
test("webhook: signature checked; a paid link is recorded once; a repeated webhook does nothing", async () => {
  const w = await makeWorld();
  const created = await w.service.ensureLink({ projectId: "proj_1" });
  const paid = w.razorpay.payLink(created.link.razorpayLinkId);

  const noSecret = createInstallmentLinkService({ prisma: w.prisma, razorpay: w.razorpay, webhookSecret: () => "", recordPayment: async () => assert.fail("not recorded"), logger: quiet });
  assert.deepEqual(await noSecret.handleWebhook(signed(paidEvent(paid))), { ok: false, reason: "disabled" });
  const { rawBody } = signed(paidEvent(paid));
  assert.deepEqual(await w.service.handleWebhook({ rawBody, signature: "forged" }), { ok: false, reason: "bad_signature" });
  assert.deepEqual(await w.service.handleWebhook({ rawBody: "{not json", signature: createHmac("sha256", SECRET).update("{not json").digest("hex") }), { ok: false, reason: "bad_json" });
  assert.equal(w.recorded.length, 0);

  const result = await w.service.handleWebhook(signed(paidEvent(paid)));
  assert.equal(result.ok, true);
  assert.equal(result.recorded, true);
  assert.equal(w.recorded.length, 1);
  assert.deepEqual({ ...w.recorded[0] }, { projectId: "proj_1", expectedSequence: 2, amountPaise: 2360000, razorpayPaymentId: paid.payment.id, source: "ai_pm_link" });
  assert.equal(w.project().spent, 30000, "spent + the base amount (without GST), like the website");
  const row = w.links()[0];
  assert.equal(row.status, PAYMENT_LINK_STATUS.PAID);
  assert.equal(row.razorpayPaymentId, paid.payment.id);
  assert.equal(row.notes.recordState, "recorded");

  const again = await w.service.handleWebhook(signed(paidEvent(paid)));
  assert.equal(again.ok, true);
  assert.equal(again.duplicate, true);
  assert.equal(w.recorded.length, 1, "never recorded twice");
  assert.equal(w.project().spent, 30000);
});

test("webhook: an amount that does not match is not counted and the team is told", async () => {
  const w = await makeWorld();
  const created = await w.service.ensureLink({ projectId: "proj_1" });
  const paid = w.razorpay.payLink(created.link.razorpayLinkId);
  const tampered = { ...paid, link: { ...paid.link, amount: 100, amount_paid: 100 } };
  const result = await w.service.handleWebhook(signed(paidEvent(tampered)));
  assert.equal(result.ok, true);
  assert.equal(result.handled, false);
  assert.equal(result.reason, "amount_mismatch");
  assert.equal(w.recorded.length, 0);
  assert.equal(w.project().spent, 10000);
  assert.equal(w.links()[0].status, PAYMENT_LINK_STATUS.CREATED);
  assert.equal(w.alerts.length, 1);
  assert.match(w.alerts[0].subject, /check failed/);
});

test("webhook: a link paid for a part already paid on the website is kept as paid, not counted, and a person is told", async () => {
  const w = await makeWorld();
  const created = await w.service.ensureLink({ projectId: "proj_1" });
  // The client also paid installment 2 on the website meanwhile.
  w.project().spent = 30000;
  const paid = w.razorpay.payLink(created.link.razorpayLinkId);
  const result = await w.service.handleWebhook(signed(paidEvent(paid)));
  assert.equal(result.ok, true);
  assert.equal(result.duplicate, true);
  assert.equal(result.reason, INSTALLMENT_PAYMENT_ERROR.NOT_DUE);
  assert.equal(w.project().spent, 30000, "not counted twice");
  assert.equal(w.links()[0].status, PAYMENT_LINK_STATUS.PAID);
  assert.equal(w.links()[0].notes.recordState, "duplicate");
  assert.match(w.alerts[0].details, /refund/);
});

test("webhook: an unexpected failure gives the claim back so Razorpay's retry records it", async () => {
  let fail = true;
  const w = await makeWorld({
    record: async (options) => {
      if (fail) throw new Error("database is down");
      return { ok: true, options };
    },
  });
  const created = await w.service.ensureLink({ projectId: "proj_1" });
  const paid = w.razorpay.payLink(created.link.razorpayLinkId);
  const first = await w.service.handleWebhook(signed(paidEvent(paid)));
  assert.deepEqual(first, { event: "payment_link.paid", ok: false, reason: "error" });
  assert.equal(w.links()[0].status, PAYMENT_LINK_STATUS.CREATED);
  assert.equal(w.links()[0].razorpayPaymentId, null);
  fail = false;
  const retry = await w.service.handleWebhook(signed(paidEvent(paid)));
  assert.equal(retry.recorded, true);
  assert.equal(w.links()[0].status, PAYMENT_LINK_STATUS.PAID);

  // A concurrent write on spent is retried once (ALREADY_RECORDED), then reported.
  let attempts = 0;
  const raced = await makeWorld({
    record: async () => {
      attempts += 1;
      throw new InstallmentPaymentError(INSTALLMENT_PAYMENT_ERROR.ALREADY_RECORDED, "raced");
    },
  });
  const link = await raced.service.ensureLink({ projectId: "proj_1" });
  const racedPaid = raced.razorpay.payLink(link.link.razorpayLinkId);
  const racedResult = await raced.service.handleWebhook(signed(paidEvent(racedPaid)));
  assert.equal(attempts, 2);
  assert.equal(racedResult.duplicate, true);
});

test("webhook: expired and cancelled links are closed; a failed payment is noted; unknown links are ignored", async () => {
  const w = await makeWorld();
  const created = await w.service.ensureLink({ projectId: "proj_1" });
  const entity = w.razorpay.links.get(created.link.razorpayLinkId);
  const failed = await w.service.handleWebhook(signed({ event: "payment.failed", payload: { payment: { entity: { id: "pay_x", notes: { installment_ref: entity.reference_id }, error_description: "Card declined" } } } }));
  assert.equal(failed.handled, true);
  assert.ok(w.links()[0].notes.failedAt);
  assert.equal(w.links()[0].status, PAYMENT_LINK_STATUS.CREATED);
  const expired = await w.service.handleWebhook(signed({ event: "payment_link.expired", payload: { payment_link: { entity: { ...entity, status: "expired" } } } }));
  assert.equal(expired.changed, true);
  assert.equal(w.links()[0].status, PAYMENT_LINK_STATUS.EXPIRED);
  const unknown = await w.service.handleWebhook(signed({ event: "payment_link.paid", payload: { payment_link: { entity: { id: "plink_other", reference_id: "pin_zzz" } } } }));
  assert.deepEqual(unknown, { ok: true, event: "payment_link.paid", handled: false, reason: "unknown_link" });
  const ignored = await w.service.handleWebhook(signed({ event: "refund.created", payload: {} }));
  assert.equal(ignored.reason, "ignored_event");
});

// ---------------------------------------------------------------------------------------------
// Checks without the webhook, staff cancel, links paid elsewhere
// ---------------------------------------------------------------------------------------------
test("syncOpenLinks finds a paid link without the webhook (at most every 10 minutes); closeLinksPaidElsewhere cancels a link paid on the website", async () => {
  const w = await makeWorld();
  const created = await w.service.ensureLink({ projectId: "proj_1" });
  assert.deepEqual(await w.service.syncOpenLinks("proj_1"), { checked: 1, recorded: 0 });
  w.razorpay.payLink(created.link.razorpayLinkId);
  assert.deepEqual(await w.service.syncOpenLinks("proj_1"), { checked: 1, recorded: 0 }, "checked again only after 10 minutes");
  w.advance(10 * 60 * 1000);
  assert.deepEqual(await w.service.syncOpenLinks("proj_1"), { checked: 1, recorded: 1 });
  assert.equal(w.project().spent, 30000);
  assert.equal(w.links()[0].notes.paidVia, "check");

  const site = await makeWorld();
  const open = await site.service.ensureLink({ projectId: "proj_1" });
  site.project().spent = 30000; // paid on the website
  const plan = resolveProjectPaymentPlan({ ...site.project(), proposals: site.prisma.proposal.rows });
  assert.deepEqual(await site.service.closeLinksPaidElsewhere("proj_1", plan), { closed: 1 });
  assert.equal(site.links()[0].status, PAYMENT_LINK_STATUS.CANCELLED);
  assert.equal(site.links()[0].notes.closeReason, "paid_on_website");
  assert.equal(site.razorpay.links.get(open.link.razorpayLinkId).status, "cancelled");
});

test("cancelLink: staff cancel an open link; a link that turns out paid is recorded instead", async () => {
  const w = await makeWorld();
  const created = await w.service.ensureLink({ projectId: "proj_1" });
  const code = (expected) => (error) => error instanceof PaymentLinkError && error.code === expected;
  await assert.rejects(() => w.service.cancelLink({ projectId: "proj_2", linkId: created.link.id }), code(PAYMENT_LINK_ERROR.NOT_FOUND), "another project's link");
  const result = await w.service.cancelLink({ projectId: "proj_1", linkId: created.link.id, by: "pm_1" });
  assert.equal(result.paid, false);
  assert.equal(result.link.status, PAYMENT_LINK_STATUS.CANCELLED);
  assert.equal(result.link.notes.closedBy, "pm_1");
  await assert.rejects(() => w.service.cancelLink({ projectId: "proj_1", linkId: created.link.id }), code(PAYMENT_LINK_ERROR.NOT_OPEN));

  const second = await w.service.ensureLink({ projectId: "proj_1" });
  w.razorpay.payLink(second.link.razorpayLinkId);
  const paidResult = await w.service.cancelLink({ projectId: "proj_1", linkId: second.link.id });
  assert.equal(paidResult.paid, true);
  assert.equal(paidResult.result.recorded, true);
  assert.equal(w.project().spent, 30000);
});

// ---------------------------------------------------------------------------------------------
// The Payments card
// ---------------------------------------------------------------------------------------------
test("tracker: each installment with amounts, status, links and reminders; buttons only when links work", async () => {
  const w = await makeWorld();
  const created = await w.service.ensureLink({ projectId: "proj_1" });
  const plan = resolveProjectPaymentPlan({ ...w.project(), proposals: w.prisma.proposal.rows });
  const aiProject = { status: "ACTIVE", takeoverById: null, settings: { payments: { requests: { 2: { at: new Date(T0).toISOString(), sentAt: new Date(T0).toISOString() } }, reminders: { 2: [{ at: new Date(T0 + 86400000).toISOString(), number: 1 }] } } } };
  const tracker = buildPaymentTracker({ project: w.project(), plan, links: w.links(), aiProject, reminderDays: 3, available: true, razorpayReady: true, now: new Date(T0) });
  assert.equal(tracker.aiPmRunning, true);
  assert.equal(tracker.reminderDays, 3);
  assert.deepEqual(tracker.totals, { base: 50000, gst: 9000, total: 59000, paidBase: 10000, paidTotal: 11800, remainingBase: 40000, remainingTotal: 47200 });
  const [one, two, three] = tracker.installments;
  assert.equal(one.status, TRACKER_STATUS.PAID);
  assert.equal(one.paidVia, "WEBSITE");
  assert.equal(one.canSend, false, "the first payment is never sent from here");
  assert.equal(two.status, TRACKER_STATUS.LINK_SENT);
  assert.equal(two.totalAmount, 23600);
  assert.equal(two.openLink.shortUrl, created.url);
  assert.equal(two.canSend, true);
  assert.equal(two.canCancel, true);
  assert.equal(two.whenDue, "After part 2 (Part 2) is approved");
  assert.deepEqual(two.reminders.map((item) => item.number), [1]);
  assert.equal(three.status, TRACKER_STATUS.UPCOMING);
  assert.equal(three.canSend, false);

  const overdue = buildPaymentTracker({ project: w.project(), plan, links: [], aiProject: { settings: { payments: { overdue: { 2: "x" } } } }, available: false });
  assert.equal(overdue.installments[1].status, TRACKER_STATUS.OVERDUE);
  assert.equal(overdue.installments[1].canSend, false, "no buttons before the migration");
  const due = buildPaymentTracker({ project: w.project(), plan, links: [], aiProject: null, available: true });
  assert.equal(due.installments[1].status, TRACKER_STATUS.DUE);
  assert.equal(due.aiPmRunning, false);
  assert.equal(buildPaymentTracker({ project: w.project(), plan: null }).hasPlan, false);
});

test("payment points helpers: rupees, GST, the installment before a part, what the AI may ask for", () => {
  assert.equal(formatRupees(123456), "₹1,23,456");
  assert.deepEqual(installmentAmounts({ amount: 20000 }), { base: 20000, gst: 3600, total: 23600 });
  const plan = { installments: [{ sequence: 1, isPaid: true, dueAfterCompletedPhases: 0 }, { sequence: 2, isPaid: false, dueAfterCompletedPhases: 2 }, { sequence: 3, isPaid: false, dueAfterCompletedPhases: 3 }] };
  assert.equal(unpaidInstallmentBefore(plan, 2), null, "part 2 starts after part 1 without a payment");
  assert.equal(unpaidInstallmentBefore(plan, 3).sequence, 2);
  assert.equal(unpaidInstallmentBefore(plan, 4).sequence, 2);
  assert.equal(unpaidInstallmentBefore(null, 3), null);
  assert.equal(askableInstallment({ nextDueInstallment: { sequence: 1, dueAfterCompletedPhases: 0 } }), null, "never the first payment");
  assert.equal(askableInstallment({ nextDueInstallment: { sequence: 2, dueAfterCompletedPhases: 2 } }).sequence, 2);
  assert.equal(askableInstallment({ nextDueInstallment: null }), null);
});

// ---------------------------------------------------------------------------------------------
// Guard, Messages and Rules
// ---------------------------------------------------------------------------------------------
test("guard allowMoney: amounts and the word payment pass in the fixed payment texts; secrets, bank details, commission and a new expert never do", () => {
  const text = "Hi Priya, the next payment is due: 40% of the project, ₹20,000 + ₹3,600 GST = ₹23,600. You can pay securely here: https://rzp.io/i/abc";
  assert.deepEqual(checkOutgoing(text, { role: "CLIENT" }).reasons.sort(), ["currency_amount", "money"]);
  assert.equal(checkOutgoing(text, { role: "CLIENT", allowMoney: true }).ok, true);
  assert.equal(checkOutgoing(text, { role: "CLIENT", allowMoney: "yes" }).ok, false, "only true turns it on");
  for (const bad of ["Our commission is 10%.", "Send it to account number 1234567890123.", "Your password is hunter2", "We can find a new expert for you.", "The budget is fixed."]) {
    assert.equal(checkOutgoing(`${text} ${bad}`, { role: "CLIENT", allowMoney: true }).ok, false, bad);
  }
});

test("Messages: the payment, thank-you and handover texts are in the catalog and pass the safety check; a reworded text keeps {link}", () => {
  const t = createAiPmTexts({});
  for (const entry of PAYMENT_MESSAGES) {
    assert.ok(getMessageEntry(entry.key), entry.key);
    assert.ok(!/[\u2012-\u2015]/.test(entry.text), `${entry.key}: no dashes in client texts`);
    assert.ok(!/\bfreelanc/i.test(entry.text), entry.key);
  }
  const vars = { name: "Priya", phase: '"Design"', next: '"Build"', percent: "40", amount: "₹20,000", gst: "₹3,600", total: "₹23,600", link: "https://rzp.io/i/abc", label: "your website" };
  assert.equal(t("pay.request", vars), 'Hi Priya, thank you for approving "Design". Before we start "Build", the next payment is due: 40% of the project, ₹20,000 + ₹3,600 GST = ₹23,600. You can pay securely here: https://rzp.io/i/abc');
  assert.equal(validateMessages({ "pay.request": "Hi {name}, please pay {total} for {next} here: {link}" }).errors.length, 0, "allowMoney texts may name an amount");
  assert.ok(validateMessages({ "pay.request": "Hi {name}, please pay {total} for {next}." }).errors.some((error) => /keep \{link\}/.test(error)));
  assert.ok(validateMessages({ "thanks.paid": "Thank you {name}, we got your ₹ payment." }).errors.some((error) => /talks about/.test(error)), "a thank-you text may not name money");
  assert.ok(validateMessages({ "pay.reminder": "Hi {name}, our commission is due: {link}" }).errors.some((error) => /talks about/.test(error)), "commission stays blocked even in a payment text");
  assert.ok(validateMessages({ "pay.fact_waiting": "Work on {next} starts after your payment of ₹20,000." }).errors.length > 0, "the daily update line is not a payment text");
});

test("Rules: project manager confirms each approval (off by default) and payment reminder days (5, from 1 to 14)", () => {
  const defaults = resolveAiPmSettings({});
  assert.equal(defaults.pmConfirmsApproval, false);
  assert.equal(defaults.paymentReminderDays, 5);
  const on = validateAiPmSettings({ pmConfirmsApproval: true, paymentReminderDays: 3 });
  assert.deepEqual(on.errors, []);
  assert.deepEqual(on.stored, { pmConfirmsApproval: true, paymentReminderDays: 3 });
  assert.equal(resolveAiPmSettings(on.stored).pmConfirmsApproval, true);
  for (const bad of [0, 15, "x"]) assert.ok(validateAiPmSettings({ paymentReminderDays: bad }).errors.length > 0, String(bad));
});
