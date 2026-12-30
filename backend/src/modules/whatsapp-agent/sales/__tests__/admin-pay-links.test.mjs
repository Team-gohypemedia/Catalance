// Admin control "Correct payment for each proposal" (30 Dec review): the WhatsApp Inbox lists every proposal of a
// client with its own payment, and the team can resend or cancel one proposal's link. Fakes only (no DB, no
// Razorpay, no WhatsApp).

import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryLeadStore } from "../lead-store.js";
import { createPrepaymentService } from "../payments.js";
import { createAdminPayLinks } from "../admin-links.js";
import { buildLeadProposals } from "../../lead-proposals.js";
import { createClock, createFakePrisma, createFakeRazorpay, createFakeSettings, silentLogger } from "./payments-fakes.helper.mjs";

const PHONE = "919876543210";
const OLD = "cmprojectoldwebsite000000000001";
const NEW = "cmprojectnewapp000000000000002";
const project = (id, title, overrides = {}) => ({
  id,
  title,
  status: "DRAFT",
  spent: 0,
  ownerId: "user_1",
  paymentPlanVersion: "v3",
  budget: 0,
  proposals: [],
  ...overrides,
});

const setup = async () => {
  const now = createClock();
  const prisma = createFakePrisma({
    now,
    projects: [project(OLD, "Website for Brew Point"), project(NEW, "Ordering app for Brew Point")],
    users: [{ id: "user_1", email: "priya@example.com", fullName: "Priya Sharma" }],
  });
  const razorpay = createFakeRazorpay({ now });
  const leadStore = createMemoryLeadStore({ now });
  const service = createPrepaymentService({
    prisma,
    razorpay,
    settings: createFakeSettings({}),
    leadStore,
    now,
    logger: silentLogger,
    callbackUrl: "https://catalance.in/api/whatsapp-agent/sales/pay/callback",
    frontendUrl: "https://catalance.in",
    sendEmail: async () => true,
    alertTeam: async () => {},
  });
  const failed = [];
  service.onFailed((event) => failed.push(event));
  const lead = await leadStore.ensure(PHONE, { userId: "user_1", projectId: NEW, displayName: "Priya", language: "en" });
  const user = { id: "user_1", fullName: "Priya Sharma", email: "priya@example.com", phone: PHONE };
  const sent = [];
  const links = createAdminPayLinks({
    prisma,
    payments: service,
    leadStore,
    sendToLead: async (to, messages, options) => {
      sent.push({ to, messages, options });
      return { sent: true, via: "session" };
    },
    getBotTexts: async () => null,
    logger: silentLogger,
  });
  return { now, prisma, razorpay, leadStore, service, failed, lead, user, sent, links };
};

const ctaOf = (message) => ({ body: message?.interactive?.body?.text, button: message?.interactive?.action?.parameters?.display_text, url: message?.interactive?.action?.parameters?.url });

// ------------------------------------------------------------------ payments.cancelLink
test("cancelLink: an open link is cancelled at Razorpay and marked as the team's; the client is never told it failed", async () => {
  const s = await setup();
  const { prepayment } = await s.service.createLink({ lead: s.lead, user: s.user, project: { id: NEW }, clientPrice: 50000 });
  const result = await s.service.cancelLink({ prepaymentId: prepayment.id, adminId: "admin1" });
  assert.equal(result.status, "CANCELLED");
  assert.deepEqual(s.razorpay.calls.cancel, [prepayment.paymentLinkId]);
  const row = s.prisma._db.whatsAppPrepayment.find((entry) => entry.id === prepayment.id);
  assert.equal(row.notes.cancelledByAdmin, true);
  assert.equal(row.notes.cancelledBy, "admin1");
  // Razorpay's "payment_link.cancelled" (webhook or poll) changes nothing and sends nothing.
  await s.service.recheck(prepayment.id).catch(() => null);
  assert.equal(s.failed.length, 0, "no 'payment didn't go through' message");
  const events = await s.leadStore.listEvents(s.lead.id, { type: "prepayment_cancelled" });
  assert.equal(events.length, 1);
  assert.equal(events[0].data.by, "admin1");

  await assert.rejects(s.service.cancelLink({ prepaymentId: prepayment.id }), { code: "NOT_OPEN" }, "a cancelled link can't be cancelled again");
  await assert.rejects(s.service.cancelLink({ prepaymentId: "nope" }), { code: "NOT_FOUND" });
});

test("cancelLink: a link the client has just paid is never cancelled: it is marked paid instead", async () => {
  const s = await setup();
  const { prepayment } = await s.service.createLink({ lead: s.lead, user: s.user, project: { id: NEW }, clientPrice: 50000 });
  s.razorpay.pay(prepayment.paymentLinkId);
  await assert.rejects(s.service.cancelLink({ prepaymentId: prepayment.id, adminId: "admin1" }), { code: "ALREADY_PAID" });
  const row = s.prisma._db.whatsAppPrepayment.find((entry) => entry.id === prepayment.id);
  assert.equal(row.status, "PAID");
  await assert.rejects(s.service.cancelLink({ prepaymentId: prepayment.id }), { code: "NOT_OPEN" }, "paid links are never touched");
});

// ------------------------------------------------------------------ admin-links.js: Resend link / Cancel link
test("resendLink: the open link again, in the chat, with the proposal's title and amount", async () => {
  const s = await setup();
  const { prepayment } = await s.service.createLink({ lead: s.lead, user: s.user, project: { id: NEW }, clientPrice: 50000 });
  const result = await s.links.resendLink({ phone: PHONE, prepaymentId: prepayment.id, adminId: "admin1", userIds: ["user_1"] });
  assert.equal(result.sent, true);
  assert.equal(result.reused, true, "the open link, not a new one");
  assert.equal(result.prepaymentId, prepayment.id);
  assert.equal(s.razorpay.calls.create.length, 1);
  const message = ctaOf(s.sent[0].messages[0]);
  assert.equal(message.url, prepayment.shortUrl);
  assert.equal(message.body, `Here's the payment link for Ordering app for Brew Point: ₹${prepayment.totalAmount.toLocaleString("en-IN")} with GST to start.`);
  assert.match(message.button, /^Start for ₹/);
  assert.equal(s.sent[0].options.always, true, "the team asked for it: sent even while the chat is taken over");
  assert.equal(s.sent[0].options.template.kind, "payment_reminder", "outside 24 h: the payment reminder template");
  const events = await s.leadStore.listEvents(s.lead.id, { type: "admin_pay_link_resent" });
  assert.equal(events[0].data.by, "admin1");
});

test("resendLink: after the team cancelled (or it expired) a new link for the same price; paid and other chats are refused", async () => {
  const s = await setup();
  const { prepayment } = await s.service.createLink({ lead: s.lead, user: s.user, project: { id: NEW }, clientPrice: 50000 });
  await s.links.cancelLink({ phone: PHONE, prepaymentId: prepayment.id, adminId: "admin1", userIds: ["user_1"] });
  const again = await s.links.resendLink({ phone: PHONE, prepaymentId: prepayment.id, adminId: "admin1", userIds: ["user_1"] });
  assert.equal(again.reused, false);
  assert.notEqual(again.prepaymentId, prepayment.id);
  const fresh = s.prisma._db.whatsAppPrepayment.find((row) => row.id === again.prepaymentId);
  assert.equal(fresh.clientPrice, 50000, "the same price");
  assert.equal(fresh.projectId, NEW);

  await assert.rejects(
    s.links.resendLink({ phone: "918888888888", prepaymentId: again.prepaymentId, userIds: ["someone_else"] }),
    (error) => error.status === 404 && error.code === "NOT_THIS_CHAT"
  );
  await assert.rejects(s.links.cancelLink({ phone: "918888888888", prepaymentId: again.prepaymentId, userIds: [] }), { code: "NOT_THIS_CHAT" });

  s.razorpay.pay(fresh.paymentLinkId);
  await s.service.recheck(fresh.id);
  await assert.rejects(s.links.resendLink({ phone: PHONE, prepaymentId: fresh.id, userIds: ["user_1"] }), (error) => error.status === 409 && error.code === "ALREADY_PAID");
  await assert.rejects(s.links.cancelLink({ phone: PHONE, prepaymentId: fresh.id, userIds: ["user_1"] }), (error) => error.status === 409);
});

// ------------------------------------------------------------------ lead-proposals.js: the panel's list
test("lead panel: a client with two proposals shows two separate payments; the new one never shows the old one's", async () => {
  const s = await setup();
  const paidOld = await s.service.createLink({ lead: { ...s.lead, projectId: OLD }, user: s.user, project: { id: OLD }, clientPrice: 20000 });
  s.razorpay.pay(paidOld.prepayment.paymentLinkId);
  await s.service.recheck(paidOld.prepayment.id);
  s.now.advance?.(60_000);
  const openNew = await s.service.createLink({ lead: s.lead, user: s.user, project: { id: NEW }, clientPrice: 50000 });

  const projects = s.prisma._db.project.map((row, index) => ({ ...row, createdAt: new Date(Date.UTC(2026, 11, 20 + index)) }));
  const session = {
    userId: "user_1",
    lastProjectId: NEW,
    stateJson: { offer: { projectId: NEW, chosen: "recommended", serviceName: "Mobile App Development", plan: { unit: "one_time", recommended: { amount: 50000 }, basic: { amount: 35000 } } } },
  };
  const resolvePlan = () => ({ totalAmount: 20000, paidAmount: 4000, installments: [{ sequence: 1, percentage: 20, amount: 4000, totalWithGst: 4720, status: "PAID" }] });
  const { currentProjectId, proposals } = buildLeadProposals({ session, lead: s.lead, projects, prepayments: s.prisma._db.whatsAppPrepayment, resolvePlan });

  assert.equal(currentProjectId, NEW);
  assert.deepEqual(proposals.map((entry) => entry.projectId), [NEW, OLD], "newest first");
  const [now, old] = proposals;
  assert.equal(now.current, true);
  assert.equal(now.engine, "bot_control");
  assert.equal(now.service, "Mobile App Development");
  assert.equal(now.amount, 50000);
  assert.equal(now.options.basic.amount, 35000);
  assert.equal(now.payment.state, "sent");
  assert.deepEqual(now.payment.links.map((link) => link.id), [openNew.prepayment.id], "only its own link");
  assert.equal(now.payment.links[0].url, openNew.prepayment.shortUrl, "an open link's address");
  assert.equal(now.payment.links[0].canCancel, true);
  assert.equal(now.payment.canResend, true);
  assert.equal(now.payment.resendId, openNew.prepayment.id);
  assert.equal(now.payment.installments, null, "nothing paid yet");

  assert.equal(old.current, false);
  assert.equal(old.payment.state, "paid");
  assert.deepEqual(old.payment.links.map((link) => link.id), [paidOld.prepayment.id]);
  assert.equal(old.payment.links[0].url, null, "no address once paid");
  assert.equal(old.payment.links[0].canCancel, false);
  assert.equal(old.payment.canResend, false, "a paid proposal is never sent a link again");
  assert.equal(old.payment.installments.list[0].status, "PAID");
  assert.equal(old.amount, 20000, "its own amount, from its link");
});

test("lead panel: a cancelled link shows as the team's; a hired proposal or one never sent a link can't be resent", () => {
  const projects = [
    { id: "p1", title: "Logo", status: "DRAFT", spent: 0, budget: 8000, createdAt: new Date("2026-12-28"), proposals: [] },
    { id: "p2", title: "SEO", status: "OPEN", spent: 0, budget: 12000, createdAt: new Date("2026-12-27"), proposals: [{ id: "x", status: "ACCEPTED" }] },
    { id: "p3", title: "Website", status: "DRAFT", spent: 0, budget: 0, createdAt: new Date("2026-12-26"), proposals: [] },
  ];
  const prepayments = [
    { id: "pp1", projectId: "p1", status: "CANCELLED", clientPrice: 8000, totalAmount: 1888, shortUrl: "https://rzp.io/i/a", notes: { cancelledByAdmin: true }, createdAt: new Date("2026-12-28T10:00:00Z") },
    { id: "pp2", projectId: "p2", status: "EXPIRED", clientPrice: 12000, totalAmount: 2832, shortUrl: "https://rzp.io/i/b", notes: {}, createdAt: new Date("2026-12-27T10:00:00Z") },
  ];
  const { proposals } = buildLeadProposals({ projects, prepayments });
  const byId = Object.fromEntries(proposals.map((entry) => [entry.projectId, entry]));
  assert.equal(byId.p1.payment.state, "cancelled");
  assert.equal(byId.p1.payment.links[0].cancelledByTeam, true);
  assert.equal(byId.p1.payment.links[0].url, null);
  assert.equal(byId.p1.payment.canResend, true, "a cancelled, unpaid proposal can get a new link");
  assert.equal(byId.p2.payment.canResend, false, "an expert is hired: the client pays on the website");
  assert.equal(byId.p3.payment.state, "none");
  assert.equal(byId.p3.payment.canResend, false, "never sent a link: nothing to resend");
  assert.equal(proposals.some((entry) => entry.current), false, "no bot session: none is marked as now");
});
