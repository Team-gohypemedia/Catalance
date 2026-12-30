// WS-D: the Payments card and SOP note routes (payments/payments-router.js) on a real Express app on a
// free local port, with the sandbox database, the real link service and a made-up Razorpay. No database.
// Run from backend/:  node --test src/modules/ai-pm/__tests__/payments-router.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { createAiPmPaymentsRouters } from "../payments/payments-router.js";
import { createInstallmentLinkService } from "../payments/installment-links.js";
import { createSandboxPrisma } from "../brain/sandbox-world.js";
import { createSandboxRazorpay } from "../brain/sandbox-payments.js";
import { createAiPmTexts } from "../brain/messages.js";
import { WEBSITE_PAYMENT_PLAN } from "../../projects/service-payment-plan.js";
import { recordProjectInstallmentPayment } from "../../../services/project-installment-payment.service.js";

const quiet = { info() {}, warn() {}, error() {}, log() {}, debug() {} };
const SOP = {
  phases: [1, 2, 3, 4].map((n) => ({ id: String(n), name: `Part ${n}` })),
  tasks: [1, 2, 3, 4].flatMap((p) => [1, 2].map((t) => ({ id: `t${p}${t}`, title: `Task ${p}.${t}`, phase: String(p) }))),
};
const keysOfParts = (count) => SOP.tasks.filter((task) => Number(task.phase) <= count).map((task) => `${task.phase}-${task.id}`);

const startApp = async ({ aiStatus = "ACTIVE", env = { AI_PM_ENABLED: "true" }, verifiedParts = 2, withLinks = true } = {}) => {
  const prisma = createSandboxPrisma({ now: () => new Date("2027-01-05T05:00:00Z") });
  for (const user of [
    { id: "admin_1", role: "ADMIN", status: "ACTIVE", fullName: "Admin" },
    { id: "pm_1", role: "PROJECT_MANAGER", status: "ACTIVE", fullName: "Pooja PM" },
    { id: "pm_2", role: "PROJECT_MANAGER", status: "ACTIVE", fullName: "Other PM" },
    { id: "client_1", role: "CLIENT", status: "ACTIVE", fullName: "Priya Sharma", email: "priya@example.com" },
    { id: "ex_admin", role: "ADMIN", status: "SUSPENDED", fullName: "Gone" },
  ]) await prisma.user.create({ data: user });
  await prisma.project.create({ data: { id: "proj_1", title: "Bloom Bakery website", serviceKey: "website", ownerId: "client_1", managerId: "pm_1", status: "IN_PROGRESS", spent: 10000, customSop: SOP, verifiedTasks: keysOfParts(verifiedParts), paymentPlanVersion: "v1" } });
  await prisma.proposal.create({ data: { id: "prop_1", projectId: "proj_1", freelancerId: "fl_1", status: "ACCEPTED", amount: 50000 } });
  if (aiStatus) await prisma.aiPmProject.create({ data: { id: "ai_1", projectId: "proj_1", status: aiStatus, humanPmId: "pm_1", settings: {} } });
  const razorpay = createSandboxRazorpay({ now: () => Date.now() });
  const links = createInstallmentLinkService({
    prisma,
    razorpay,
    webhookSecret: () => "x",
    frontendUrl: "https://catalance.in",
    logger: quiet,
    recordPayment: (options) => recordProjectInstallmentPayment({ prisma, ...options, guardConcurrent: true, deps: { notifyUser: async () => null, syncOpenToWork: async () => null, onPaymentSucceeded: async () => null } }),
  });
  const calls = { engine: [], notify: [], checks: [] };
  const engine = {
    sendPaymentLink: async (aiProjectId, options) => {
      calls.engine.push([aiProjectId, options]);
      const created = await links.ensureLink({ projectId: "proj_1", sequence: options.sequence });
      return { sequence: 2, linkId: created.link?.id, url: created.url, reused: created.reused, status: "SENT" };
    },
    checkPayments: async (aiProjectId, options) => {
      calls.checks.push([aiProjectId, options]);
      return {};
    },
  };
  const { projectRouter, plansRouter } = createAiPmPaymentsRouters({
    getPrisma: async () => prisma,
    getLinks: async () => (withLinks ? links : null),
    getEngine: async () => engine,
    getRules: async () => ({ paymentReminderDays: 3 }),
    getTexts: async () => createAiPmTexts({}),
    notifyClient: async (userId, payload) => calls.notify.push([userId, payload]),
    getServicePlan: async ({ serviceKey }) => ({ plan: WEBSITE_PAYMENT_PLAN, service: { slug: serviceKey, name: "Website" }, isDefault: true }),
    requireAuth: (req, res, next) => {
      const id = req.get("x-user");
      if (!id) return res.status(401).json({ message: "Authentication required" });
      req.user = { id };
      return next();
    },
    env,
  });
  const app = express();
  app.use(express.json());
  app.use("/api/ai-pm/projects/:projectId/payments", projectRouter);
  app.use("/api/ai-pm/payments", plansRouter);
  app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ message: error.message }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { user = "pm_1", body } = {}) => {
    const res = await fetch(`${base}${path}`, { method, headers: { "Content-Type": "application/json", ...(user ? { "x-user": user } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  return { call, prisma, razorpay, calls, close: () => new Promise((resolve) => server.close(resolve)) };
};

test("GET tracker: the project's manager, the AI PM's human PM and admins see it; anyone else gets 404", async () => {
  const app = await startApp();
  try {
    const path = "/api/ai-pm/projects/proj_1/payments";
    const ok = await app.call("GET", path);
    assert.equal(ok.status, 200);
    const tracker = ok.json.data;
    assert.equal(tracker.available, true);
    assert.equal(tracker.razorpayReady, true);
    assert.equal(tracker.aiPmRunning, true);
    assert.equal(tracker.reminderDays, 3);
    assert.deepEqual(tracker.installments.map((item) => [item.sequence, item.status, item.totalAmount, item.canSend]), [
      [1, "PAID", 11800, false],
      [2, "DUE", 23600, true],
      [3, "UPCOMING", 23600, false],
    ]);
    assert.equal((await app.call("GET", path, { user: "admin_1" })).status, 200);
    assert.equal((await app.call("GET", path, { user: "pm_2" })).status, 404, "another PM");
    assert.equal((await app.call("GET", path, { user: "client_1" })).status, 404, "the client");
    assert.equal((await app.call("GET", path, { user: "ex_admin" })).status, 403, "a suspended account");
    assert.equal((await app.call("GET", path, { user: null })).status, 401);
    assert.equal((await app.call("GET", "/api/ai-pm/projects/nope/payments", { user: "admin_1" })).status, 404);
    assert.equal((await app.call("GET", "/api/ai-pm/projects/bad%20id!/payments", { user: "admin_1" })).status, 400);
  } finally {
    await app.close();
  }
});

test("POST send: through the AI PM when it runs the project; otherwise the link and an in-app notice to the client", async () => {
  const running = await startApp();
  try {
    const result = await running.call("POST", "/api/ai-pm/projects/proj_1/payments/send", { body: { sequence: 2 } });
    assert.equal(result.status, 200, JSON.stringify(result.json));
    assert.deepEqual(running.calls.engine, [["ai_1", { sequence: 2, userId: "pm_1" }]]);
    assert.equal(result.json.data.message.via, "ai_pm");
    assert.match(result.json.data.link.url, /^https:\/\/rzp\.io\/i\/testlab/);
    assert.equal(result.json.data.tracker.installments[1].status, "LINK_SENT");
    assert.equal(running.calls.notify.length, 0);
    assert.equal((await running.call("POST", "/api/ai-pm/projects/proj_1/payments/send", { body: { sequence: 0 } })).status, 400);
  } finally {
    await running.close();
  }

  const paused = await startApp({ aiStatus: "PAUSED" });
  try {
    const result = await paused.call("POST", "/api/ai-pm/projects/proj_1/payments/send", { body: {} });
    assert.equal(result.status, 200, JSON.stringify(result.json));
    assert.equal(paused.calls.engine.length, 0);
    assert.equal(result.json.data.message.via, "notification");
    const [[userId, payload]] = paused.calls.notify;
    assert.equal(userId, "client_1");
    assert.equal(payload.title, "Bloom Bakery website: next payment");
    assert.match(payload.message, /^Hi Priya, the next payment for your website is due: 40% of the project, ₹20,000 \+ ₹3,600 GST = ₹23,600\. Work on the next part starts as soon as it is paid\. You can pay securely here: https:\/\/rzp\.io\/i\/testlab1$/);
    const row = paused.prisma.projectPaymentLink.rows[0];
    assert.ok(row.sentAt, "marked as sent");
    assert.equal((await paused.call("POST", "/api/ai-pm/projects/proj_1/payments/send", { user: "pm_2", body: {} })).status, 404);
  } finally {
    await paused.close();
  }

  const early = await startApp({ aiStatus: null, verifiedParts: 1 });
  try {
    const result = await early.call("POST", "/api/ai-pm/projects/proj_1/payments/send", { body: {} });
    assert.equal(result.status, 409, "nothing is due yet");
    assert.match(result.json.message, /No payment is due/);
  } finally {
    await early.close();
  }
});

test("actions are refused while AI_PM_ENABLED is off; without the links service the send is 503", async () => {
  const off = await startApp({ env: {} });
  try {
    assert.equal((await off.call("POST", "/api/ai-pm/projects/proj_1/payments/send", { body: {} })).status, 503);
    assert.equal((await off.call("POST", "/api/ai-pm/projects/proj_1/payments/links/x/cancel")).status, 503);
    assert.equal((await off.call("GET", "/api/ai-pm/projects/proj_1/payments")).status, 200, "reading stays possible");
  } finally {
    await off.close();
  }
  const noLinks = await startApp({ aiStatus: null, withLinks: false });
  try {
    assert.equal((await noLinks.call("POST", "/api/ai-pm/projects/proj_1/payments/send", { body: {} })).status, 503);
    const tracker = (await noLinks.call("GET", "/api/ai-pm/projects/proj_1/payments")).json.data;
    assert.equal(tracker.available, false);
    assert.ok(tracker.installments.every((item) => !item.canSend), "no buttons");
  } finally {
    await noLinks.close();
  }
});

test("POST cancel: an open link is cancelled; a link found paid is recorded and the AI PM is told", async () => {
  const app = await startApp({ aiStatus: "PAUSED" });
  try {
    await app.call("POST", "/api/ai-pm/projects/proj_1/payments/send", { body: {} });
    const [row] = app.prisma.projectPaymentLink.rows;
    const cancelled = await app.call("POST", `/api/ai-pm/projects/proj_1/payments/links/${row.id}/cancel`);
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.json.data.link.status, "CANCELLED");
    assert.equal((await app.call("POST", `/api/ai-pm/projects/proj_1/payments/links/${row.id}/cancel`)).status, 409, "not open any more");
    assert.equal((await app.call("POST", "/api/ai-pm/projects/proj_1/payments/links/nope/cancel")).status, 404);
  } finally {
    await app.close();
  }

  const running = await startApp();
  try {
    await running.call("POST", "/api/ai-pm/projects/proj_1/payments/send", { body: { sequence: 2 } });
    const [row] = running.prisma.projectPaymentLink.rows;
    running.razorpay.payLink(row.razorpayLinkId);
    const result = await running.call("POST", `/api/ai-pm/projects/proj_1/payments/links/${row.id}/cancel`);
    assert.equal(result.status, 200);
    assert.equal(result.json.data.paid, true);
    assert.equal(result.json.data.tracker.installments[1].status, "PAID");
    assert.equal(result.json.data.tracker.installments[1].paidVia, "LINK");
    assert.deepEqual(running.calls.checks, [["ai_1", { trigger: "cancel_found_paid" }]]);
  } finally {
    await running.close();
  }
});

test("GET plans/:serviceKey: the service's plan for the SOP editor note; staff only", async () => {
  const app = await startApp();
  try {
    const result = await app.call("GET", "/api/ai-pm/payments/plans/website");
    assert.equal(result.status, 200);
    assert.deepEqual(result.json.data.parts.map((part) => [part.percentage, part.dueAfterCompletedPhases]), [[20, 0], [40, 2], [40, 3]]);
    assert.equal(result.json.data.parts[1].label, "after the design is approved");
    assert.equal(result.json.data.isDefault, true);
    assert.equal(typeof result.json.data.summary, "string");
    assert.equal((await app.call("GET", "/api/ai-pm/payments/plans/website", { user: "client_1" })).status, 403);
    assert.equal((await app.call("GET", "/api/ai-pm/payments/plans/Bad-Key!", { user: "admin_1" })).status, 400);
  } finally {
    await app.close();
  }
});
