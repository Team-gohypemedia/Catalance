// PM powers: edit a project's details and price (pm.module.controller.js editPmProject /
// previewPmProjectEdit). In-memory fakes only: no database, no Razorpay, no network.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  __resetPmModuleDepsForTests,
  __setPmModuleDepsForTests,
  editPmProject,
  planProjectPriceChange,
  previewPmProjectEdit,
} from "../pm.module.controller.js";
import { resolveProjectPaymentPlan } from "../../modules/projects/project-payment-plan.js";
import { DEFAULT_PAYMENT_PLAN, clonePaymentPlan } from "../../modules/projects/service-payment-plan.js";

/** Runs an Express handler (asyncHandler) and resolves with { statusCode, body }. */
const invoke = (handler, req) =>
  new Promise((resolve) => {
    const res = {
      statusCode: 200,
      body: undefined,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        resolve(this);
        return this;
      },
    };
    handler(req, res, (error) => {
      res.statusCode = error?.statusCode || 500;
      res.body = { message: error?.message };
      resolve(res);
    });
  });

const USERS = {
  pm1: { id: "pm1", fullName: "Priya PM", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE" },
  pm2: { id: "pm2", fullName: "Other PM", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE" },
  admin1: { id: "admin1", fullName: "Asha Admin", role: "ADMIN", roles: [], status: "ACTIVE" },
};

const baseProject = (overrides = {}) => ({
  id: "p1",
  title: "Shop website",
  description: "A small shop website.",
  timeline: "4 weeks",
  status: "AWAITING_PAYMENT",
  budget: 10000,
  spent: 0,
  ownerId: "client1",
  managerId: "pm1",
  paymentPlanVersion: "v1",
  paymentPlan: null,
  customSop: null,
  verifiedTasks: [],
  completedTasks: [],
  createdAt: new Date("2026-12-01T00:00:00Z"),
  updatedAt: new Date("2026-12-20T00:00:00Z"),
  ...overrides,
});

const hired = (amount, overrides = {}) => ({
  id: "prop1",
  projectId: "p1",
  freelancerId: "exp1",
  status: "ACCEPTED",
  amount,
  coverLetter: "Happy to help",
  createdAt: new Date("2026-12-02T00:00:00Z"),
  ...overrides,
});

const v3Plan = (commissionPercent) => ({ ...clonePaymentPlan(DEFAULT_PAYMENT_PLAN), commissionPercent });

const makeWorld = ({
  project = baseProject(),
  proposals = [],
  links = [],
  refunds = [],
  payoutRequests = [],
  payments = [],
  linkPaidOnCancel = false,
} = {}) => {
  const state = {
    project: structuredClone(project),
    proposals: structuredClone(proposals),
    links: structuredClone(links),
    audits: [],
    chat: [],
    notes: [],
    conversations: [],
    cancelCalls: [],
    writes: 0,
  };
  const fullProject = () => ({ ...structuredClone(state.project), proposals: structuredClone(state.proposals) });
  const db = {
    user: { findUnique: async ({ where }) => USERS[where.id] || null },
    project: {
      findUnique: async ({ where, select }) => {
        if (where.id !== state.project.id) return null;
        const row = fullProject();
        return select ? Object.fromEntries(Object.keys(select).map((key) => [key, row[key]])) : row;
      },
      updateMany: async ({ where, data }) => {
        state.writes += 1;
        if (where.id !== state.project.id) return { count: 0 };
        if ("spent" in where && where.spent !== state.project.spent) return { count: 0 };
        Object.assign(state.project, data, { updatedAt: new Date("2027-01-05T10:00:00Z") });
        return { count: 1 };
      },
    },
    proposal: {
      updateMany: async ({ where, data }) => {
        state.writes += 1;
        const row = state.proposals.find(
          (entry) =>
            entry.id === where.id &&
            entry.projectId === where.projectId &&
            entry.status === where.status &&
            entry.amount === where.amount
        );
        if (!row) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
    engagementAdminAuditLog: {
      create: async ({ data }) => {
        state.audits.push(structuredClone(data));
        return data;
      },
    },
    projectRefund: {
      findFirst: async ({ where }) => refunds.find((row) => row.projectId === where.projectId && row.status === where.status) || null,
    },
    payoutRequest: { findMany: async () => structuredClone(payoutRequests) },
    payment: { findMany: async () => structuredClone(payments) },
    chatConversation: {
      findFirst: async ({ where }) => state.conversations.find((row) => row.service === where.service) || null,
      create: async ({ data }) => {
        const row = { id: `conv${state.conversations.length + 1}`, ...data };
        state.conversations.push(row);
        return row;
      },
      update: async () => ({}),
    },
    chatMessage: {
      create: async ({ data }) => {
        const row = { id: `msg${state.chat.length + 1}`, createdAt: new Date(), ...data };
        state.chat.push(row);
        return row;
      },
    },
  };
  db.$transaction = async (callback) => {
    const snapshot = structuredClone({ project: state.project, proposals: state.proposals, audits: state.audits });
    try {
      return await callback(db);
    } catch (error) {
      Object.assign(state, structuredClone(snapshot));
      throw error;
    }
  };

  const linkService = {
    isAvailable: () => true,
    openLinks: async (projectId) => structuredClone(state.links.filter((row) => row.projectId === projectId && row.status === "CREATED")),
    cancelLink: async ({ projectId, linkId, by }) => {
      state.cancelCalls.push({ projectId, linkId, by });
      const row = state.links.find((entry) => entry.id === linkId);
      if (linkPaidOnCancel) {
        row.status = "PAID";
        return { paid: true, link: { ...row } };
      }
      row.status = "CANCELLED";
      return { paid: false, link: { ...row } };
    },
  };

  __setPmModuleDepsForTests({
    prisma: db,
    sendNotificationToUser: async (userId, payload) => {
      state.notes.push({ userId, payload });
      return true;
    },
    getInstallmentLinks: async () => linkService,
    now: () => new Date("2027-01-05T06:00:00Z"),
  });
  return { state, fullProject };
};

afterEach(() => {
  __resetPmModuleDepsForTests();
});

const edit = (body, userId = "pm1") => invoke(editPmProject, { user: { id: userId }, params: { id: "p1" }, body });
const preview = (budget, userId = "pm1") =>
  invoke(previewPmProjectEdit, { user: { id: userId }, params: { id: "p1" }, query: { budget } });

// ---------------------------------------------------------------- price: v1 and v3 totals

test("v1 price change: budget and the hired proposal both hold the client price, and the plan gives the new total", async () => {
  const { state, fullProject } = makeWorld({ proposals: [hired(10000)] });
  const res = await edit({ budget: "₹15,000", reason: "Two more pages" });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));

  assert.equal(state.project.budget, 15000);
  assert.equal(state.proposals[0].amount, 15000, "v1: Proposal.amount is the client price");
  const plan = resolveProjectPaymentPlan(fullProject());
  assert.equal(plan.totalAmount, 15000);
  assert.deepEqual(plan.installments.map((part) => part.amount), [3000, 6000, 6000]);

  assert.deepEqual(res.body.changes, [{ field: "budget", from: 10000, to: 15000 }]);
  assert.equal(res.body.paymentPlan.totalAmount, 15000);
  assert.deepEqual(
    res.body.paymentPlan.installments.map((part) => [part.amount, part.gstAmount, part.status]),
    [
      [3000, 540, "DUE"],
      [6000, 1080, "UPCOMING"],
      [6000, 1080, "UPCOMING"],
    ]
  );
  assert.deepEqual(res.body.expertShare, { from: 5000, to: 7500, alreadyPaidOrRequested: 0 });
  assert.deepEqual(res.body.cancelledLinks, []);
});

test("v3 price change: the proposal holds the expert's quote at the project's commission", async () => {
  const project = baseProject({ paymentPlanVersion: "v3", paymentPlan: v3Plan(30) });
  const { state, fullProject } = makeWorld({ project, proposals: [hired(7000)] });
  assert.equal(resolveProjectPaymentPlan(fullProject()).totalAmount, 10000, "quote 7000 at 30% = client price 10000");

  const res = await edit({ budget: 20000, reason: "Bigger scope" });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(state.project.budget, 20000);
  assert.equal(state.proposals[0].amount, 14000, "v3: the expert quote is 70% of the client price");
  assert.equal(resolveProjectPaymentPlan(fullProject()).totalAmount, 20000);
  assert.equal(res.body.expertShare.to, 14000);
  assert.equal(res.body.expertShare.from, 7000);
});

test("v3 at 50%: a price the quote can't give exactly is refused with the nearest prices", async () => {
  const project = baseProject({ paymentPlanVersion: "v3", paymentPlan: v3Plan(50) });
  const { state } = makeWorld({ project, proposals: [hired(5000)] });
  const res = await edit({ budget: 10001, reason: "Odd price" });
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /₹10,000 or ₹10,002/);
  assert.equal(state.project.budget, 10000);
  assert.equal(state.proposals[0].amount, 5000);
});

// ---------------------------------------------------------------- price: what is refused

test("a price below what the client already paid is refused with the paid amount", async () => {
  const project = baseProject({ status: "IN_PROGRESS", spent: 5000 });
  const { state } = makeWorld({ project, proposals: [hired(25000)] });
  const res = await edit({ budget: 4000, reason: "Smaller" });
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /already paid ₹5,000/);
  assert.equal(state.writes, 0);
});

test("prices must be whole rupees and at least ₹1,000", async () => {
  makeWorld({ proposals: [hired(10000)] });
  for (const budget of [999, "12000.50", -5, "abc", 12000.5]) {
    const res = await edit({ budget, reason: "x" });
    assert.equal(res.statusCode, 400, `budget ${budget}`);
  }
});

test("a price change after a payment that would change a paid part is refused (409), nothing saved", async () => {
  const project = baseProject({ status: "IN_PROGRESS", spent: 2000 });
  const { state } = makeWorld({ project, proposals: [hired(10000)] });
  const res = await edit({ budget: 15000, reason: "More work" });
  assert.equal(res.statusCode, 409);
  assert.match(res.body.message, /Initial 20% payment/);
  assert.match(res.body.message, /asked to pay it again/);
  assert.equal(state.project.budget, 10000);
  assert.equal(state.proposals[0].amount, 10000);
});

test("a reason is required for a price change", async () => {
  const { state } = makeWorld({ proposals: [hired(10000)] });
  const res = await edit({ budget: 15000 });
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /reason/i);
  assert.equal(state.writes, 0);
});

test("a completed project's price can't change", async () => {
  makeWorld({ project: baseProject({ status: "COMPLETED" }), proposals: [hired(10000)] });
  const res = await edit({ budget: 15000, reason: "Late change" });
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /completed/i);
});

test("after a processed refund only an admin may change the price", async () => {
  const refunds = [{ id: "rf1", projectId: "p1", status: "PROCESSED" }];
  let world = makeWorld({ proposals: [hired(10000)], refunds });
  let res = await edit({ budget: 15000, reason: "After refund" }, "pm1");
  assert.equal(res.statusCode, 403);
  assert.match(res.body.message, /refund/i);
  assert.equal(world.state.writes, 0);

  // The PM may still edit the text fields.
  res = await edit({ title: "Shop website v2" }, "pm1");
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));

  world = makeWorld({ proposals: [hired(10000)], refunds });
  res = await edit({ budget: 15000, reason: "After refund" }, "admin1");
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(world.state.project.budget, 15000);
});

test("only the project's PM or an admin can edit", async () => {
  const { state } = makeWorld({ proposals: [hired(10000)] });
  const res = await edit({ title: "Taken over" }, "pm2");
  assert.equal(res.statusCode, 403);
  assert.equal(state.writes, 0);
});

test("the expert's share can't drop below what they were already paid or asked for", async () => {
  const payoutRequests = [{ id: "pr1", freelancerId: "exp1", projectId: "p1", amount: 4000, status: "PAID", createdAt: new Date() }];
  const { state } = makeWorld({ proposals: [hired(10000)], payoutRequests });
  const res = await edit({ budget: 6000, reason: "Less work" });
  assert.equal(res.statusCode, 409);
  assert.match(res.body.message, /₹4,000/);
  assert.equal(state.project.budget, 10000);
});

// ---------------------------------------------------------------- messages

test("price change: the client is told in the chat (client-only), the expert gets only their own share", async () => {
  const { state } = makeWorld({ proposals: [hired(10000)] });
  const res = await edit({ budget: 15000, reason: "Two more pages" });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));

  assert.equal(state.chat.length, 1, "one chat message, for the client");
  assert.equal(
    state.chat[0].content,
    "[SCOPE:CLIENT] The project price changed from ₹10,000 to ₹15,000 (before GST). Reason: Two more pages. Your next payment is now ₹3,000 + GST."
  );
  assert.equal(state.chat[0].senderRole, "PROJECT_MANAGER");

  const client = state.notes.filter((note) => note.userId === "client1");
  assert.equal(client.length, 1);
  assert.match(client[0].payload.message, /₹15,000/);

  const expert = state.notes.filter((note) => note.userId === "exp1");
  assert.equal(expert.length, 1);
  assert.equal(expert[0].payload.audience, "freelancer");
  assert.equal(expert[0].payload.message, 'Your total pay for "Shop website" is now ₹7,500 (it was ₹5,000).');
  const expertText = JSON.stringify(expert[0].payload);
  assert.doesNotMatch(expertText, /15,000|10,000|15000|10000/, "the expert never sees the client price");
  assert.notEqual(expert[0].payload.type, "payment", "never a 'payment' notice (refunds read those as payment records)");
});

test("text edits: saved with history, no messages, no expert refresh", async () => {
  const { state } = makeWorld({ proposals: [hired(10000)] });
  const res = await edit({ title: "  Shop website for Diwali ", timeline: "", description: "New brief." });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(state.project.title, "Shop website for Diwali");
  assert.equal(state.project.timeline, null, "an empty timeline clears it");
  assert.equal(state.project.description, "New brief.");
  assert.equal(state.project.budget, 10000);
  assert.equal(state.chat.length, 0);
  assert.equal(state.notes.length, 0);
  assert.deepEqual(
    res.body.changes.map((change) => change.field),
    ["title", "description", "timeline"]
  );

  assert.equal(state.audits.length, 1);
  const audit = state.audits[0];
  assert.equal(audit.action, "PROJECT_DETAILS_EDITED");
  assert.equal(audit.entityType, "PROJECT");
  assert.equal(audit.entityId, "p1");
  assert.equal(audit.adminId, "pm1");
  assert.match(audit.reason, /^Edited by Priya PM \(PROJECT_MANAGER\)\./);
  assert.deepEqual(audit.newValue.changes[0], { field: "title", from: "Shop website", to: "Shop website for Diwali" });
});

test("text limits: title 3-120, timeline up to 120, description up to 5000", async () => {
  const { state } = makeWorld({ proposals: [hired(10000)] });
  for (const body of [{ title: "ab" }, { title: "x".repeat(121) }, { timeline: "y".repeat(121) }, { description: "z".repeat(5001) }, { description: "  " }, { title: 42 }]) {
    const res = await edit(body);
    assert.equal(res.statusCode, 400, JSON.stringify(body).slice(0, 40));
  }
  const same = await edit({ title: "Shop website" });
  assert.equal(same.statusCode, 400, "nothing to change");
  assert.equal(state.writes, 0);
});

test("price history: who, each field old → new, the reason, the proposal amounts", async () => {
  const { state } = makeWorld({ proposals: [hired(10000)] });
  await edit({ budget: 15000, title: "Shop website plus", reason: "Two more pages" });
  assert.equal(state.audits.length, 1);
  const audit = state.audits[0];
  assert.match(audit.reason, /Reason: Two more pages/);
  assert.deepEqual(audit.oldValue, { title: "Shop website", budget: 10000 });
  assert.deepEqual(audit.newValue.proposalAmount, { from: 10000, to: 15000 });
  assert.deepEqual(audit.newValue.expertShare, { from: 5000, to: 7500 });
});

// ---------------------------------------------------------------- payment links

const linkRow = (overrides = {}) => ({
  id: "link2",
  projectId: "p1",
  installment: 2,
  label: "Phase 2 completion payment",
  baseAmount: 4000,
  gstAmount: 720,
  totalAmount: 4720,
  status: "CREATED",
  shortUrl: "https://rzp.io/i/abc",
  ...overrides,
});

// 10000 → 10002 keeps the paid part (20% of 10002 rounds to 2000) but part 2 becomes 4001.
const paidPartWorld = (extra = {}) =>
  makeWorld({
    project: baseProject({ status: "IN_PROGRESS", spent: 2000 }),
    proposals: [hired(10000)],
    links: [linkRow(), linkRow({ id: "link1", installment: 1, baseAmount: 2000, gstAmount: 360, totalAmount: 2360, status: "PAID" })],
    ...extra,
  });

test("an open link whose part gets a new amount is cancelled and reported; paid links are left alone", async () => {
  const { state, fullProject } = paidPartWorld();
  const res = await edit({ budget: 10002, reason: "Rounding fix" });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));

  assert.deepEqual(state.cancelCalls, [{ projectId: "p1", linkId: "link2", by: "pm1" }]);
  assert.equal(state.links.find((row) => row.id === "link1").status, "PAID", "a paid link is never touched");
  assert.equal(res.body.cancelledLinks.length, 1);
  assert.deepEqual(res.body.cancelledLinks[0].oldAmount, { base: 4000, gst: 720, total: 4720 });
  assert.deepEqual(res.body.cancelledLinks[0].newAmount, { base: 4001, gst: 720, total: 4721 });
  assert.equal(res.body.cancelledLinks[0].status, "CANCELLED");
  assert.match(res.body.message, /send a fresh one/);

  const plan = resolveProjectPaymentPlan(fullProject());
  assert.equal(plan.installments[0].isPaid, true, "the paid part stays paid");
  assert.equal(plan.installments[0].amount, 2000);
});

test("a link found paid while cancelling stops the price change", async () => {
  const { state } = paidPartWorld({ linkPaidOnCancel: true });
  const res = await edit({ budget: 10002, reason: "Rounding fix" });
  assert.equal(res.statusCode, 409);
  assert.match(res.body.message, /just paid/);
  assert.equal(state.project.budget, 10000);
  assert.equal(state.proposals[0].amount, 10000);
  assert.equal(state.audits.length, 0);
});

// ---------------------------------------------------------------- preview

test("preview: shows the new plan, the links that would be cancelled and the expert share, and changes nothing", async () => {
  const { state } = paidPartWorld();
  const before = structuredClone({ project: state.project, proposals: state.proposals, links: state.links });

  const res = await preview("10002");
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.preview, true);
  assert.deepEqual(res.body.changes, [{ field: "budget", from: 10000, to: 10002 }]);
  assert.equal(res.body.paymentPlan.totalAmount, 10002);
  assert.equal(res.body.paymentPlanBefore.totalAmount, 10000);
  assert.deepEqual(
    res.body.cancelledLinks.map((link) => [link.id, link.status]),
    [["link2", "WILL_CANCEL"]]
  );
  assert.deepEqual(res.body.expertShare, { from: 5000, to: 5001, alreadyPaidOrRequested: 0 });

  assert.deepEqual(structuredClone({ project: state.project, proposals: state.proposals, links: state.links }), before);
  assert.equal(state.writes, 0);
  assert.equal(state.cancelCalls.length, 0);
  assert.equal(state.audits.length, 0);
  assert.equal(state.chat.length, 0);
  assert.equal(state.notes.length, 0);
});

test("preview gives the same refusals as saving", async () => {
  makeWorld({ project: baseProject({ status: "IN_PROGRESS", spent: 5000 }), proposals: [hired(25000)] });
  assert.equal((await preview("4000")).statusCode, 400);
  assert.equal((await preview("")).statusCode, 400);

  makeWorld({ proposals: [hired(10000)], refunds: [{ id: "rf1", projectId: "p1", status: "PROCESSED" }] });
  assert.equal((await preview("15000")).statusCode, 403);
});

// ---------------------------------------------------------------- no expert hired

test("no expert hired: only the budget changes", async () => {
  const { state } = makeWorld({ project: baseProject({ status: "OPEN" }), proposals: [hired(5000, { status: "PENDING" })] });
  const res = await edit({ budget: 12000, reason: "Client raised the budget" });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(state.project.budget, 12000);
  assert.equal(state.proposals[0].amount, 5000, "a pending invite keeps its offer");
  assert.equal(res.body.expertShare, null);
  assert.equal(res.body.paymentPlan, null);
});

test("planProjectPriceChange is pure: the project passed in is not changed", () => {
  const project = { ...baseProject(), proposals: [hired(10000)] };
  const copy = structuredClone(project);
  const planned = planProjectPriceChange({ project, price: 15000 });
  assert.equal(planned.after.totalAmount, 15000);
  assert.deepEqual(project, copy);
});
