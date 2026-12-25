// Part D: applying the WhatsApp prepayment when the client hires (applyOnHire / onProposalEvent). Fakes only.
import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryLeadStore } from "../lead-store.js";
import { createPrepaymentService } from "../payments.js";
import { callbackQuery, createClock, createFakePrisma, createFakeRazorpay, createFakeSettings, silentLogger } from "./payments-fakes.helper.mjs";

const PROJECT_ID = "cmhireprojectabcdefghijkl";

const setup = async ({ quote = 9000, spent = 0, paymentPlanVersion = "v3" } = {}) => {
  const now = createClock();
  const prisma = createFakePrisma({
    now,
    projects: [
      {
        id: PROJECT_ID,
        title: "Website for Brew Point",
        status: "DRAFT",
        spent,
        ownerId: "user_1",
        paymentPlanVersion,
        budget: 18000,
        proposals: [{ id: "prop_1", status: "PENDING", amount: quote, freelancerId: "expert_1" }],
      },
    ],
    users: [{ id: "user_1", email: "phone-919876543210@phone.catalance.local", fullName: "Priya" }],
  });
  const razorpay = createFakeRazorpay({ now });
  const leadStore = createMemoryLeadStore({ now });
  const hireCalls = { success: [], sync: [], notify: [] };
  const alerts = [];
  const service = createPrepaymentService({
    prisma,
    razorpay,
    settings: createFakeSettings(),
    leadStore,
    now,
    logger: silentLogger,
    callbackUrl: "https://catalance.in/api/whatsapp-agent/sales/pay/callback",
    frontendUrl: "https://catalance.in",
    webhookSecret: "",
    sendEmail: async () => true,
    metaEvents: { sendPurchase: async () => ({ sent: true }) },
    hire: {
      handleProjectPaymentSucceeded: async (input) => {
        hireCalls.success.push(input);
        return { manager: { id: "pm_1" }, assigned: true };
      },
      syncFreelancerOpenToWorkStatus: async (id) => hireCalls.sync.push(id),
      notifyUser: async (userId, notification) => hireCalls.notify.push({ userId, notification }),
    },
    alertTeam: async (alert) => alerts.push(alert),
  });
  const lead = await leadStore.ensure("919876543210", { userId: "user_1", projectId: PROJECT_ID, language: "en" });
  const user = { id: "user_1", fullName: "Priya", phone: "919876543210" };
  const { prepayment } = await service.createLink({ lead, user, project: { id: PROJECT_ID }, clientPrice: 18000 });
  razorpay.pay(prepayment.paymentLinkId, { paymentId: "pay_HIRE1" });
  await service.confirmFromCallback(callbackQuery({ prepayment, paymentId: "pay_HIRE1" }));

  // What the website's hire does before the event (proposal.controller.js updateProposalStatus: the expert accepts,
  // or the client's "Hire Now" on an older quote).
  const hireOnWebsite = () => {
    const project = prisma._db.project[0];
    project.proposals[0].status = "ACCEPTED";
    project.status = "AWAITING_PAYMENT";
    project.budget = project.proposals[0].amount * 2;
  };
  const project = () => prisma._db.project[0];
  const row = () => prisma._db.whatsAppPrepayment[0];
  const event = (overrides = {}) => ({
    type: "proposal.status_changed",
    proposalId: "prop_1",
    projectId: PROJECT_ID,
    freelancerId: "expert_1",
    ownerId: "user_1",
    fromStatus: "QUOTED",
    toStatus: "ACCEPTED",
    actorId: "user_1",
    actorRole: "CLIENT",
    at: new Date(now()),
    ...overrides,
  });
  return { now, prisma, service, hireCalls, alerts, leadStore, lead, hireOnWebsite, project, row, event };
};

test("applyOnHire: applies once like verifyUpfrontPayment, with the same Razorpay payment id", async () => {
  const s = await setup();
  assert.equal(s.row().status, "PAID");
  s.hireOnWebsite();
  const result = await s.service.applyOnHire({ projectId: PROJECT_ID, proposalId: "prop_1" });
  assert.equal(result.applied, true);
  assert.equal(result.reason, "applied");
  assert.deepEqual(result.assignedManager, { id: "pm_1" });

  assert.equal(s.project().spent, 3600);
  assert.equal(s.project().status, "IN_PROGRESS");
  assert.equal(s.project().budget, 18000, "budget = client price before the PM assignment runs");
  assert.equal(s.row().status, "APPLIED");
  assert.equal(s.row().appliedProposalId, "prop_1");
  assert.ok(s.row().appliedAt);

  assert.deepEqual(s.hireCalls.sync, ["expert_1"]);
  assert.equal(s.hireCalls.notify.length, 1);
  assert.equal(s.hireCalls.notify[0].userId, "expert_1");
  assert.equal(s.hireCalls.notify[0].notification.title, "Client Payment Completed");
  assert.match(s.hireCalls.notify[0].notification.message, /Your share for this phase: ₹1,800\./);
  assert.equal(s.hireCalls.success.length, 1);
  assert.deepEqual(s.hireCalls.success[0], {
    projectId: PROJECT_ID,
    installmentSequence: 1,
    paymentId: "pay_HIRE1",
    amount: 4248,
    userId: "user_1",
    req: null,
  });

  const again = await s.service.applyOnHire({ projectId: PROJECT_ID, proposalId: "prop_1" });
  assert.deepEqual([again.applied, again.reason], [false, "already_applied"]);
  const [x, y] = await Promise.all([s.service.applyOnHire({ projectId: PROJECT_ID }), s.service.applyOnHire({ projectId: PROJECT_ID })]);
  assert.equal(x.applied || y.applied, false);
  assert.equal(s.hireCalls.success.length, 1);
  assert.equal(s.project().spent, 3600);
});

test("applyOnHire: concurrent calls apply exactly once", async () => {
  const s = await setup();
  s.hireOnWebsite();
  const results = await Promise.all([1, 2, 3].map(() => s.service.applyOnHire({ projectId: PROJECT_ID })));
  assert.equal(results.filter((r) => r.applied).length, 1);
  assert.equal(s.hireCalls.success.length, 1);
});

test("applyOnHire: a different plan amount → MISMATCH + team alert, the project is not touched", async () => {
  const s = await setup({ quote: 10000 }); // the hired quote makes the client price ₹20,000, not ₹18,000
  s.hireOnWebsite();
  const result = await s.service.applyOnHire({ projectId: PROJECT_ID, proposalId: "prop_1" });
  assert.deepEqual([result.applied, result.reason], [false, "amount_mismatch"]);
  assert.equal(s.row().status, "MISMATCH");
  assert.deepEqual(s.row().notes.mismatch.expected, { base: 4000, gst: 720, total: 4720 });
  assert.equal(s.project().spent, 0);
  assert.equal(s.project().status, "AWAITING_PAYMENT");
  assert.equal(s.alerts.length, 1);
  assert.match(s.alerts[0].details, /NOT applied/);
  assert.equal(s.hireCalls.success.length, 0);
  // a MISMATCH can be refunded by an admin
  const refund = await s.service.approveRefund({ prepaymentId: s.row().id, adminId: "admin_1" });
  assert.equal(refund.status, "REFUNDED");
});

test("applyOnHire: a project already paid on the website → MISMATCH (never a double charge applied)", async () => {
  const s = await setup();
  s.hireOnWebsite();
  s.project().spent = 3600;
  const result = await s.service.applyOnHire({ projectId: PROJECT_ID });
  assert.deepEqual([result.applied, result.reason], [false, "project_already_paid"]);
  assert.equal(s.row().status, "MISMATCH");
  assert.equal(s.alerts.length, 1);
});

test("applyOnHire: nothing to do without an accepted proposal or a paid prepayment", async () => {
  const s = await setup();
  assert.equal((await s.service.applyOnHire({ projectId: PROJECT_ID })).reason, "no_accepted_proposal");
  assert.equal(s.row().status, "PAID");
  assert.equal((await s.service.applyOnHire({ projectId: "other" })).reason, "no_paid_prepayment");
  assert.equal((await s.service.applyOnHire({})).reason, "missing_project");
});

test("onProposalEvent: only a hire on a project with a PAID prepayment applies it", async () => {
  const s = await setup();
  s.hireOnWebsite();
  assert.equal((await s.service.onProposalEvent(s.event({ type: "proposal.created" }))).reason, "ignored_type");
  assert.equal((await s.service.onProposalEvent(s.event({ toStatus: "QUOTED", actorRole: "FREELANCER", actorId: "expert_1" }))).reason, "ignored_status");
  assert.equal((await s.service.onProposalEvent(s.event({ actorRole: "SYSTEM", actorId: null }))).reason, "not_client_hire");
  assert.equal((await s.service.onProposalEvent(s.event({ projectId: "no_prepayment_project" }))).reason, "no_paid_prepayment");
  assert.equal(s.project().spent, 0);

  const result = await s.service.onProposalEvent(s.event());
  assert.equal(result.handled, true);
  assert.equal(result.applied, true);
  assert.equal(s.project().spent, 3600);
  const repeat = await s.service.onProposalEvent(s.event());
  assert.equal(repeat.reason, "no_paid_prepayment");
  assert.equal(s.hireCalls.success.length, 1);
});

test("onProposalEvent: the expert accepting the client's proposal is a hire and applies the prepayment", async () => {
  const s = await setup();
  s.hireOnWebsite();
  const result = await s.service.onProposalEvent(s.event({ fromStatus: "PENDING", actorRole: "FREELANCER", actorId: "expert_1" }));
  assert.equal(result.handled, true);
  assert.equal(result.applied, true);
  assert.equal(s.project().spent, 3600);
  assert.equal(s.project().status, "IN_PROGRESS");
  assert.equal(s.row().status, "APPLIED");
  assert.equal(s.hireCalls.success.length, 1);
});

test("onProposalEvent: the owner as actor counts as the client; errors never escape", async () => {
  const s = await setup();
  s.hireOnWebsite();
  const result = await s.service.onProposalEvent(s.event({ actorRole: undefined }));
  assert.equal(result.applied, true);

  const broken = createPrepaymentService({
    prisma: { whatsAppPrepayment: { findFirst: async () => { throw new Error("db down"); } } },
    logger: silentLogger,
  });
  assert.deepEqual(await broken.onProposalEvent(s.event()), { handled: false, reason: "error" });
});
