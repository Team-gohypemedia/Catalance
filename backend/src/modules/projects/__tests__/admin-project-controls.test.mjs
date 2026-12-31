// Round 4 (D): delete / cancel / restore projects, internal projects made from admin, voided payments and
// the dashboard numbers. Fakes only (no database). Made-up data.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  PROJECT_RESTORE_DAYS,
  canRestoreProject,
  countableProjectWhere,
  describeRemoval,
  isCountableProject,
  isInternalProject,
  withNotDeleted,
} from "../project-flags.js";
import { createProjectRemoval, REMOVAL_AUDIT_ACTION } from "../project-removal.js";
import { createPaymentVoids, revenueAfterVoids, sumActiveVoids } from "../payment-voids.js";
import { computeDashboardNumbers, statusCountsFromGroups } from "../dashboard-numbers.js";
import { createAdminProjectService, ADMIN_PROPOSAL_COVER_LETTER } from "../admin-project-create.js";
import { resolveProjectPaymentPlan } from "../project-payment-plan.js";
import { canReadDeletedProject } from "../../../controllers/project.controller.js";

const NOW = new Date("2026-12-31T10:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const quietLogger = { warn() {}, info() {}, error() {} };

// ---------------------------------------------------------------- flags
test("flags: internal, deleted, restore window and the countable filter", () => {
  assert.equal(isInternalProject({ isInternal: true }), true);
  assert.equal(isInternalProject({ isInternal: false }), false);
  assert.equal(isInternalProject(null), false);
  assert.deepEqual(withNotDeleted({ ownerId: "c1" }), { ownerId: "c1", deletedAt: null });

  const deleted = { deletedAt: new Date(NOW.getTime() - 2 * DAY), deleteKind: "DELETED", deleteReason: "Old test", statusBeforeDelete: "IN_PROGRESS" };
  assert.equal(canRestoreProject(deleted, NOW), true);
  assert.equal(canRestoreProject({ ...deleted, deletedAt: new Date(NOW.getTime() - (PROJECT_RESTORE_DAYS + 1) * DAY) }, NOW), false);
  assert.equal(canRestoreProject({ deletedAt: null }, NOW), false);
  const info = describeRemoval(deleted, NOW);
  assert.equal(info.canRestore, true);
  assert.equal(info.reason, "Old test");
  assert.equal(new Date(info.restoreUntil).getTime(), deleted.deletedAt.getTime() + PROJECT_RESTORE_DAYS * DAY);
  assert.equal(describeRemoval({ deletedAt: null }, NOW), null);

  const where = countableProjectWhere({ testProjectIds: ["t1"] });
  assert.equal(where.deletedAt, null);
  assert.equal(where.isInternal, false);
  assert.deepEqual(where.owner, { is: { isTest: false } });
  assert.deepEqual(where.id, { notIn: ["t1"] });
  assert.equal(isCountableProject({ id: "p1", deletedAt: null, isInternal: false, owner: { isTest: false } }), true);
  assert.equal(isCountableProject({ id: "p1", deletedAt: null, isInternal: true, owner: { isTest: false } }), false);
  assert.equal(isCountableProject({ id: "p1", deletedAt: null, isInternal: false, owner: { isTest: true } }), false);
  assert.equal(isCountableProject({ id: "p1", deletedAt: NOW, isInternal: false, owner: { isTest: false } }), false);
});

test("only admins and sub-admins can open a deleted project", () => {
  assert.equal(canReadDeletedProject({ role: "ADMIN" }), true);
  assert.equal(canReadDeletedProject({ role: "PROJECT_MANAGER", roles: ["SUBADMIN"] }), true);
  assert.equal(canReadDeletedProject({ role: "CLIENT" }), false);
  assert.equal(canReadDeletedProject({ role: "FREELANCER" }), false);
  assert.equal(canReadDeletedProject(null), false);
});

// ---------------------------------------------------------------- delete / restore
const removalWorld = ({ projects, ai = null, links = [], prepayments = [] } = {}) => {
  const rows = new Map(projects.map((p) => [p.id, { ...p }]));
  const audits = [];
  const calls = { paused: [], resumed: [], installmentCancelled: [], prepaymentCancelled: [], synced: [] };
  const matches = (row, where) => {
    if (where.id && row.id !== where.id) return false;
    if ("deletedAt" in where) {
      if (where.deletedAt === null && row.deletedAt) return false;
      if (where.deletedAt?.not === null && !row.deletedAt) return false;
    }
    return true;
  };
  const prisma = {
    project: {
      findMany: async ({ where }) => [...rows.values()].filter((row) => where.id.in.includes(row.id)),
      findUnique: async ({ where }) => rows.get(where.id) || null,
      updateMany: async ({ where, data }) => {
        const row = rows.get(where.id);
        if (!row || !matches(row, where)) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
    aiPmProject: { findUnique: async () => (ai ? { ...ai } : null) },
    projectPaymentLink: { findMany: async () => links },
    whatsAppPrepayment: { findMany: async () => prepayments },
    engagementAdminAuditLog: {
      create: async ({ data }) => {
        audits.push({ ...data, createdAt: new Date() });
        return data;
      },
      findFirst: async ({ where }) => [...audits].reverse().find((row) => row.entityId === where.entityId && where.action.in.includes(row.action)) || null,
    },
  };
  let clock = NOW;
  const service = createProjectRemoval({
    prisma,
    logger: quietLogger,
    now: () => clock,
    pauseAi: async (id) => {
      calls.paused.push(id);
      if (ai) ai.status = "PAUSED";
      return true;
    },
    resumeAi: async (id) => {
      calls.resumed.push(id);
      if (ai) ai.status = "ACTIVE";
      return true;
    },
    cancelInstallmentLink: async (args) => {
      calls.installmentCancelled.push(args.linkId);
      return { paid: false };
    },
    cancelPrepaymentLink: async (args) => {
      calls.prepaymentCancelled.push(args.prepaymentId);
      if (args.prepaymentId === "paid-link") {
        const error = new Error("paid");
        error.code = "ALREADY_PAID";
        throw error;
      }
      return {};
    },
    syncOpenToWork: async (id) => calls.synced.push(id),
  });
  return { service, rows, audits, calls, setNow: (value) => (clock = value) };
};

test("delete: a running project is paused, its AI paused, open links cancelled, money kept, audit written", async () => {
  const ai = { id: "ai1", status: "ACTIVE" };
  const world = removalWorld({
    projects: [{ id: "p1", title: "Shop site", status: "IN_PROGRESS", spent: 12000, deletedAt: null, proposals: [{ freelancerId: "e1", status: "ACCEPTED" }] }],
    ai,
    links: [{ id: "l1" }],
    prepayments: [{ id: "w1" }, { id: "paid-link" }],
  });
  const result = await world.service.removeProjects({ projectIds: ["p1"], actorId: "admin1", reason: "Client stopped the work", kind: "CANCELLED" });
  assert.equal(result.done.length, 1);
  assert.equal(result.restoreDays, 7);
  const row = world.rows.get("p1");
  assert.equal(row.status, "PAUSED");
  assert.equal(row.statusBeforeDelete, "IN_PROGRESS");
  assert.equal(row.deleteKind, "CANCELLED");
  assert.equal(row.deleteReason, "Client stopped the work");
  assert.equal(row.deletedById, "admin1");
  assert.equal(row.spent, 12000, "money is never touched");
  assert.deepEqual(world.calls.paused, ["ai1"]);
  assert.deepEqual(world.calls.installmentCancelled, ["l1"]);
  assert.deepEqual(world.calls.prepaymentCancelled, ["w1", "paid-link"]);
  assert.deepEqual(world.calls.synced, ["e1"]);
  const links = result.done[0].links;
  assert.equal(links.installmentLinks, 1);
  assert.equal(links.whatsappLinks, 1);
  assert.equal(links.paidFound, 1);
  assert.ok(result.done[0].notes.some((note) => /Nothing was refunded/.test(note)));
  assert.equal(world.audits[0].action, REMOVAL_AUDIT_ACTION.CANCELLED);
  assert.equal(world.audits[0].reason, "Client stopped the work");
  assert.equal(world.audits[0].newValue.aiPaused, true);
});

test("delete: bulk with a reason; already deleted and unknown ids are skipped; drafts keep their status", async () => {
  const world = removalWorld({
    projects: [
      { id: "d1", title: "Draft", status: "DRAFT", spent: 0, deletedAt: null, proposals: [] },
      { id: "x1", title: "Gone", status: "COMPLETED", spent: 0, deletedAt: new Date(NOW.getTime() - DAY), proposals: [] },
    ],
  });
  const result = await world.service.removeProjects({ projectIds: ["d1", "x1", "missing"], actorId: "admin1", reason: "Old test projects" });
  assert.deepEqual(result.done.map((row) => row.id), ["d1"]);
  assert.deepEqual(result.skipped.map((row) => row.id).sort(), ["missing", "x1"]);
  assert.equal(world.rows.get("d1").status, "DRAFT");
  assert.equal(world.rows.get("d1").deleteKind, "DELETED");
  await assert.rejects(world.service.removeProjects({ projectIds: ["d1"], actorId: "admin1", reason: "x" }), /reason/);
  await assert.rejects(world.service.removeProjects({ projectIds: [], actorId: "admin1", reason: "Old test" }), /at least one/);
});

test("restore: within 7 days the status and the AI come back; after 7 days it stays hidden", async () => {
  const ai = { id: "ai1", status: "ACTIVE" };
  const world = removalWorld({
    projects: [{ id: "p1", title: "Shop site", status: "IN_PROGRESS", spent: 0, deletedAt: null, proposals: [] }],
    ai,
  });
  await world.service.removeProjects({ projectIds: ["p1"], actorId: "admin1", reason: "By mistake?" });
  world.setNow(new Date(NOW.getTime() + 3 * DAY));
  const restored = await world.service.restoreProject({ projectId: "p1", actorId: "admin1" });
  assert.equal(restored.status, "IN_PROGRESS");
  assert.equal(restored.aiResumed, true);
  const row = world.rows.get("p1");
  assert.equal(row.deletedAt, null);
  assert.equal(row.status, "IN_PROGRESS");
  assert.equal(world.audits.at(-1).action, REMOVAL_AUDIT_ACTION.RESTORED);
  await assert.rejects(world.service.restoreProject({ projectId: "p1", actorId: "admin1" }), /not deleted/);

  await world.service.removeProjects({ projectIds: ["p1"], actorId: "admin1", reason: "Really old" });
  world.setNow(new Date(NOW.getTime() + 3 * DAY + (PROJECT_RESTORE_DAYS + 1) * DAY));
  await assert.rejects(world.service.restoreProject({ projectId: "p1", actorId: "admin1" }), /restore window has passed/);
  assert.ok(world.rows.get("p1").deletedAt, "still hidden, never purged");
});

// ---------------------------------------------------------------- voids and revenue
test("revenue: voids come off spent, never below zero per project; undone voids do not count", () => {
  const voids = sumActiveVoids([
    { projectId: "p1", amount: 3000 },
    { projectId: "p1", amount: 1000, undoneAt: NOW },
    { projectId: "p2", amount: 9000 },
  ]);
  assert.equal(voids.get("p1"), 3000);
  const revenue = revenueAfterVoids([{ id: "p1", spent: 10000 }, { id: "p2", spent: 5000 }], voids);
  assert.deepEqual(revenue, { gross: 15000, voided: 8000, net: 7000 });
});

const paidProject = (extra = {}) => ({
  id: "p1",
  title: "Shop site",
  ownerId: "c1",
  spent: 6000,
  budget: 20000,
  deletedAt: null,
  isInternal: false,
  paymentPlanVersion: "v2",
  owner: { id: "c1", fullName: "Client", isTest: false },
  proposals: [{ id: "pr1", status: "ACCEPTED", amount: 20000, coverLetter: "Hello" }],
  ...extra,
});

const voidWorld = (project) => {
  const voids = [];
  const audits = [];
  const prisma = {
    project: { findUnique: async () => project },
    projectPaymentVoid: {
      findMany: async () => voids.map((row) => ({ ...row })),
      create: async ({ data }) => {
        const row = { id: `v${voids.length + 1}`, undoneAt: null, undoneById: null, ...data };
        voids.push(row);
        return row;
      },
      findUnique: async ({ where }) => voids.find((row) => row.id === where.id) || null,
      update: async ({ where, data }) => Object.assign(voids.find((row) => row.id === where.id), data),
    },
    user: { findMany: async () => [{ id: "admin1", fullName: "Admin One" }] },
    engagementAdminAuditLog: { create: async ({ data }) => audits.push(data) },
  };
  return { service: createPaymentVoids({ prisma, now: () => NOW, logger: quietLogger }), voids, audits, project };
};

test("void: a free amount with a reason, never more than was paid; who voided is shown; undo keeps the row", async () => {
  const world = voidWorld(paidProject());
  await assert.rejects(world.service.voidPayment({ projectId: "p1", actorId: "admin1", amount: 1000, reason: "" }), /reason/);
  await assert.rejects(world.service.voidPayment({ projectId: "p1", actorId: "admin1", amount: 7000, reason: "Test payment" }), /more than what was paid/);
  const row = await world.service.voidPayment({ projectId: "p1", actorId: "admin1", amount: 6000, reason: "Test payment by our team" });
  assert.equal(row.amount, 6000);
  assert.equal(world.project.spent, 6000, "spent is never changed");
  let view = await world.service.overview({ projectId: "p1" });
  assert.equal(view.voidedTotal, 6000);
  assert.equal(view.countedInRevenue, 0);
  assert.equal(view.voids[0].voidedBy.name, "Admin One");
  assert.equal(view.voids[0].reason, "Test payment by our team");
  assert.equal(world.audits[0].action, "PAYMENT_VOIDED");

  await world.service.undoVoid({ projectId: "p1", voidId: row.id, actorId: "admin1" });
  view = await world.service.overview({ projectId: "p1" });
  assert.equal(view.voidedTotal, 0);
  assert.equal(view.countedInRevenue, 6000);
  assert.ok(view.voids[0].undoneAt, "the void stays listed, marked undone");
  await assert.rejects(world.service.undoVoid({ projectId: "p1", voidId: row.id, actorId: "admin1" }), /already undone/);
});

test("void overview: internal, test-account and deleted projects count 0 in revenue", async () => {
  assert.equal((await voidWorld(paidProject({ isInternal: true })).service.overview({ projectId: "p1" })).excludedBecause, "internal");
  assert.equal((await voidWorld(paidProject({ owner: { id: "c1", isTest: true } })).service.overview({ projectId: "p1" })).excludedBecause, "test_account");
  const deleted = await voidWorld(paidProject({ deletedAt: NOW })).service.overview({ projectId: "p1" });
  assert.equal(deleted.excludedBecause, "deleted");
  assert.equal(deleted.countedInRevenue, 0);
});

// ---------------------------------------------------------------- dashboard numbers
test("dashboard: every count uses the countable filter; awaiting payment apart from in progress; voids off revenue", async () => {
  const seen = [];
  const prisma = {
    project: {
      count: async ({ where }) => {
        seen.push(where);
        if (where.AND) return 1; // one DRAFT/OPEN project with an open WhatsApp link
        return 10;
      },
      groupBy: async ({ where }) => {
        seen.push(where);
        return [
          { status: "DRAFT", _count: { _all: 2 } },
          { status: "OPEN", _count: { _all: 1 } },
          { status: "IN_PROGRESS", _count: { _all: 4 } },
          { status: "AWAITING_PAYMENT", _count: { _all: 2 } },
          { status: "COMPLETED", _count: { _all: 1 } },
        ];
      },
      aggregate: async ({ where }) => {
        seen.push(where);
        return { _sum: { spent: 50000 } };
      },
      findMany: async ({ where }) => {
        seen.push(where);
        return [{ id: "p1", spent: 6000 }];
      },
    },
    projectPaymentVoid: { findMany: async () => [{ projectId: "p1", amount: 6000 }, { projectId: "pDeleted", amount: 9999 }] },
    whatsAppPrepayment: { findMany: async () => [{ projectId: "pw" }] },
    user: { count: async ({ where }) => (assert.equal(where.isTest, false), assert.equal(where.deletedAt, null), 3) },
    proposal: { count: async ({ where }) => (assert.equal(where.project.isInternal, false), 7) },
  };
  const numbers = await computeDashboardNumbers({ prisma, testProjectIds: ["aiTest"] });
  for (const where of seen) {
    const flat = where.AND ? where.AND[0] : where;
    assert.equal(flat.deletedAt, null);
    assert.equal(flat.isInternal, false);
    assert.deepEqual(flat.owner, { is: { isTest: false } });
    assert.deepEqual(flat.id, { notIn: ["aiTest"] });
  }
  assert.equal(numbers.projectsByStatus.inProgress, 4);
  assert.equal(numbers.projectsByStatus.awaitingPayment, 3, "2 AWAITING_PAYMENT + 1 with an open WhatsApp link");
  assert.equal(numbers.projectsByStatus.proposals, 2, "3 drafts/open − 1 waiting for payment");
  assert.equal(numbers.activeProjects, 4);
  assert.equal(numbers.grossRevenue, 50000);
  assert.equal(numbers.voidedRevenue, 6000, "only voids of counted projects come off");
  assert.equal(numbers.totalRevenue, 44000);
  assert.equal(numbers.totalProposals, 7);
  assert.deepEqual(statusCountsFromGroups([{ status: "PAUSED", _count: { _all: 2 } }]).paused, 2);
});

// ---------------------------------------------------------------- create from admin
const createWorld = ({ teamIds = [], approved = true, aiThrows = false } = {}) => {
  const created = { projects: [], proposals: [], audits: [] };
  const calls = { startAi: [], ensureManager: [], notified: [] };
  const users = {
    c1: { id: "c1", fullName: "Client One", status: "ACTIVE", deletedAt: null },
    e1: { id: "e1", fullName: "Expert One", role: "FREELANCER", roles: [], status: "ACTIVE", onboardingComplete: false, deletedAt: null },
    pm1: { id: "pm1", fullName: "Manager", role: "PROJECT_MANAGER", status: "ACTIVE" },
  };
  const db = {
    project: { create: async ({ data }) => (created.projects.push(data), { id: "np1", ...data }) },
    proposal: { create: async ({ data }) => (created.proposals.push(data), { id: "npr1", ...data }) },
    engagementAdminAuditLog: { create: async ({ data }) => created.audits.push(data) },
  };
  const prisma = {
    ...db,
    $transaction: async (fn) => fn(db),
    service: { findFirst: async () => ({ id: "s1", slug: "web_development", name: "Website Development", active: true }) },
    user: { findUnique: async ({ where }) => users[where.id] || null },
  };
  const service = createAdminProjectService({
    prisma,
    logger: quietLogger,
    listInternalExpertIds: async () => teamIds,
    isApprovedExpert: async () => approved,
    paymentPlanSnapshot: async () => null,
    ensureManager: async ({ projectId }) => (calls.ensureManager.push(projectId), { manager: { id: "pm1", fullName: "Manager" } }),
    startAi: async (args) => {
      calls.startAi.push(args);
      if (aiThrows) throw new Error("AI is down");
      return { started: true };
    },
    syncOpenToWork: async () => {},
    notifyUser: async (id) => calls.notified.push(id),
  });
  return { service, created, calls };
};

test("create from admin: an internal project starts at once with the AI PM, no payment steps", async () => {
  const world = createWorld({ teamIds: ["e1"], approved: false });
  const result = await world.service.createProject({
    actorId: "admin1",
    input: { clientId: "c1", serviceId: "web_development", expertId: "e1", price: "25,000", isInternal: true },
  });
  const data = world.created.projects[0];
  assert.equal(data.status, "IN_PROGRESS");
  assert.equal(data.isInternal, true);
  assert.equal(data.budget, 25000);
  assert.equal(data.serviceKey, "web_development");
  assert.equal(data.ownerId, "c1");
  assert.equal(data.spent, undefined, "no money is recorded: nothing fake in revenue");
  const proposal = world.created.proposals[0];
  assert.equal(proposal.status, "ACCEPTED");
  assert.equal(proposal.freelancerId, "e1");
  assert.equal(proposal.coverLetter, ADMIN_PROPOSAL_COVER_LETTER);
  assert.ok(!/Subadmin/.test(proposal.coverLetter));
  assert.equal(world.calls.startAi.length, 1, "the AI project manager is started");
  assert.deepEqual(world.calls.ensureManager, ["np1"]);
  assert.equal(result.team, true, "a team member is allowed even before approval");
  assert.deepEqual(result.ai, { started: true });
  assert.equal(world.created.audits[0].action, "PROJECT_CREATED_BY_ADMIN");
  assert.deepEqual(world.calls.notified, ["e1"], "the client is not asked to pay on an internal project");

  const plan = resolveProjectPaymentPlan({ ...data, id: "np1", proposals: [{ ...proposal, id: "npr1" }] });
  assert.equal(plan.isFullyPaid, true);
  assert.equal(plan.nextDueInstallment, null);
  assert.deepEqual(plan.installments, []);
});

test("create from admin: a client project waits for payment; a pending non-team expert is refused; AI errors don't fail the create", async () => {
  const world = createWorld({ approved: true });
  const result = await world.service.createProject({
    actorId: "admin1",
    input: { clientId: "c1", serviceId: "s1", expertId: "e1", price: 30000, isInternal: false, managerId: "pm1" },
  });
  assert.equal(world.created.projects[0].status, "AWAITING_PAYMENT");
  assert.equal(world.created.projects[0].isInternal, false);
  assert.equal(world.calls.startAi.length, 0, "the AI starts after the client pays");
  assert.equal(result.ai.reason, "starts_after_payment");
  assert.deepEqual(world.calls.notified.sort(), ["c1", "e1"]);

  const pending = createWorld({ approved: false });
  await assert.rejects(
    pending.service.createProject({ actorId: "admin1", input: { clientId: "c1", serviceId: "s1", expertId: "e1", price: 1000, isInternal: true } }),
    /not approved yet/
  );
  await assert.rejects(
    pending.service.createProject({ actorId: "admin1", input: { clientId: "c1", serviceId: "s1", expertId: "e1", price: 0 } }),
    /price/
  );

  const aiDown = createWorld({ teamIds: ["e1"], aiThrows: true });
  const made = await aiDown.service.createProject({ actorId: "admin1", input: { clientId: "c1", serviceId: "s1", expertId: "e1", price: 1000, isInternal: true } });
  assert.equal(made.ai.started, false);
  assert.equal(made.ai.reason, "error");
});
