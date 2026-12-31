// PM project closure (POST /pm/projects/:id/finalize-handover, pm.controller.js createVerifyProjectClosure)
// and "assigned PM or admin" access. In-memory fakes only: no database, no network.
import test from "node:test";
import assert from "node:assert/strict";

import {
  CLOSURE_CHECKLIST,
  canManageProject,
  createVerifyProjectClosure,
  isAdminAccount,
} from "../pm.controller.js";

const quiet = { log() {}, info() {}, warn() {}, error() {} };

const matches = (row, where = {}) =>
  Object.entries(where).every(([key, cond]) => {
    const value = row[key];
    if (cond && typeof cond === "object" && !Array.isArray(cond) && !(cond instanceof Date)) {
      if ("in" in cond) return cond.in.includes(value);
      if ("not" in cond) return value !== cond.not;
      return value && typeof value === "object" ? matches(value, cond) : false;
    }
    return (value ?? null) === (cond ?? null);
  });

const makeDb = ({
  project = {},
  users = [],
  proposals,
  disputes = [],
  payments = [],
  payoutRequests = [],
  refunds = [],
} = {}) => {
  const state = {
    project: {
      id: "p1",
      title: "Bloom Bakery website",
      ownerId: "client_1",
      managerId: "pm_1",
      status: "IN_PROGRESS",
      budget: 40000,
      spent: 40000,
      paymentPlanVersion: "v1",
      verifiedTasks: [],
      completedTasks: [],
      customSop: null,
      ...project,
    },
    proposals: proposals || [
      { id: "prop_1", projectId: "p1", freelancerId: "fl_1", amount: 40000, status: "ACCEPTED", createdAt: new Date("2027-01-01") },
    ],
    updates: [],
  };
  const count = (rows) => async ({ where }) => rows.filter((row) => matches(row, where)).length;
  const db = {
    state,
    user: {
      findUnique: async ({ where }) => users.find((user) => user.id === where.id) || null,
    },
    project: {
      findUnique: async ({ where }) =>
        where.id === state.project.id
          ? { ...state.project, proposals: state.proposals.filter((row) => row.status === "ACCEPTED") }
          : null,
      update: async ({ where, data }) => {
        assert.equal(where.id, state.project.id);
        state.updates.push(data);
        Object.assign(state.project, data, { updatedAt: new Date("2027-02-01T10:00:00Z") });
        return { ...state.project };
      },
    },
    dispute: { count: count(disputes) },
    payment: {
      count: count(payments),
      findMany: async ({ where }) => payments.filter((row) => matches(row, where)),
    },
    payoutRequest: { count: count(payoutRequests) },
    projectRefund: { count: count(refunds) },
  };
  return db;
};

const makeEffects = ({ archiveFails = false, verifyFails = false, syncFails = false } = {}) => {
  const calls = { archive: [], verify: [], sync: [] };
  return {
    calls,
    archiveProject: async (args) => {
      calls.archive.push(args);
      if (archiveFails) throw new Error("archive down");
    },
    markVerified: async (id) => {
      calls.verify.push(id);
      if (verifyFails) throw new Error("verify down");
      return true;
    },
    syncOpenToWork: async (id) => {
      calls.sync.push(id);
      if (syncFails) throw new Error("sync down");
    },
  };
};

const ALL_CHECKED = Object.fromEntries(CLOSURE_CHECKLIST.map(({ key }) => [key, true]));

// Runs an express handler made with asyncHandler and resolves with the response or the error passed to next().
const call = (handler, { userId = "pm_1", projectId = "p1", body = {} } = {}) =>
  new Promise((resolve) => {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        resolve({ status: this.statusCode, body: payload });
        return this;
      },
    };
    handler({ user: { id: userId, sub: userId }, params: { id: projectId }, body }, res, (error) => resolve({ error }));
  });

const build = (db, effects, extra = {}) =>
  createVerifyProjectClosure({ db, logger: quiet, ...effects, ...extra });

test("a fully confirmed closure completes the project and runs the side effects with the hired expert", async () => {
  const db = makeDb();
  const effects = makeEffects();
  const result = await call(build(db, effects), { body: ALL_CHECKED });

  assert.equal(result.error, undefined);
  assert.equal(result.status, 200);
  assert.equal(result.body.completed, true);
  assert.deepEqual(result.body.missing, []);
  assert.equal(result.body.message, "Project closed and marked as completed.");
  assert.equal(result.body.warnings, undefined);
  assert.equal(db.state.project.status, "COMPLETED");
  assert.equal(db.state.project.closureDeliverablesConfirmed, true);
  assert.equal(db.state.project.closureVerifiedById, "pm_1");
  assert.equal(db.state.updates.length, 1, "checklist and status are saved in one write");
  assert.equal(effects.calls.archive.length, 1);
  assert.equal(effects.calls.archive[0].projectId, "p1");
  assert.deepEqual(effects.calls.verify, ["fl_1"]);
  assert.deepEqual(effects.calls.sync, ["fl_1"]);
});

test("failing side effects never turn a successful closure into an error", async () => {
  const db = makeDb();
  const effects = makeEffects({ archiveFails: true, verifyFails: true, syncFails: true });
  const result = await call(build(db, effects), { body: ALL_CHECKED });

  assert.equal(result.error, undefined);
  assert.equal(result.status, 200);
  assert.equal(result.body.completed, true);
  assert.equal(db.state.project.status, "COMPLETED");
  assert.equal(result.body.warnings.length, 1);
  assert.match(result.body.warnings[0], /completed projects history/);
  assert.deepEqual(effects.calls.sync, ["fl_1"], "sync still runs after verification fails");
});

test("a project without a hired expert closes without the freelancer updates", async () => {
  const db = makeDb({ proposals: [] });
  const effects = makeEffects();
  const result = await call(build(db, effects), { body: ALL_CHECKED });

  assert.equal(result.body.completed, true);
  assert.deepEqual(effects.calls.verify, []);
  assert.deepEqual(effects.calls.sync, []);
});

test("a partial checklist is saved, the project stays open and the reply lists what is missing", async () => {
  const db = makeDb();
  const effects = makeEffects();
  const result = await call(build(db, effects), {
    body: { handoverConfirmed: true, deliverablesConfirmed: true, finalFilesDelivered: false, receiptConfirmed: true },
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.completed, false);
  assert.deepEqual(result.body.missing, ["finalFilesDelivered", "noIssuesConfirmed"]);
  assert.equal(result.body.message, "Checklist saved. Still missing: Final files delivered, No open issues.");
  assert.equal(db.state.project.status, "IN_PROGRESS");
  assert.equal(db.state.project.closureHandoverConfirmed, true);
  assert.equal(db.state.project.closureDeliverablesConfirmed, false, "deliverables need the final files too");
  assert.equal(db.state.project.closureNoIssuesConfirmed, false);
  assert.equal(effects.calls.archive.length, 0);
});

test("an open dispute blocks closure with a clear reason and nothing is saved", async () => {
  const db = makeDb({
    disputes: [
      { id: "d1", projectId: "p1", status: "IN_PROGRESS" },
      { id: "d2", projectId: "p1", status: "RESOLVED" },
      { id: "d3", projectId: "other", status: "OPEN" },
    ],
  });
  const effects = makeEffects();
  const result = await call(build(db, effects), { body: ALL_CHECKED });

  assert.equal(result.error?.statusCode, 400);
  assert.match(result.error.message, /cannot be closed yet/);
  assert.match(result.error.message, /1 dispute is still open/);
  assert.deepEqual(result.error.details.blockers.length, 1);
  assert.equal(db.state.updates.length, 0);
  assert.equal(db.state.project.status, "IN_PROGRESS");
  assert.equal(effects.calls.archive.length, 0);
});

test("unfinished money blocks closure: expert payments, payout requests and running refunds", async () => {
  const db = makeDb({
    payments: [
      { id: "pay_1", projectId: "p1", status: "PENDING" },
      { id: "pay_2", projectId: "p1", status: "FAILED" },
      { id: "pay_3", projectId: "p1", status: "COMPLETED" },
    ],
    payoutRequests: [
      { id: "po_1", projectId: "p1", status: "APPROVED" },
      { id: "po_2", projectId: "p1", status: "PAID" },
    ],
    refunds: [{ id: "rf_1", projectId: "p1", status: "PENDING" }],
  });
  const result = await call(build(db, makeEffects()), { body: ALL_CHECKED });

  assert.equal(result.error?.statusCode, 400);
  const { blockers } = result.error.details;
  assert.equal(blockers.length, 4);
  assert.match(blockers[0], /1 payment to the expert is not finished/);
  assert.match(blockers[1], /1 payment to the expert has failed and not been paid again/);
  assert.match(blockers[2], /1 payout request from the expert is still waiting/);
  assert.match(blockers[3], /1 refund to the client is still running/);
  assert.equal(db.state.updates.length, 0);
});

test("the client must have paid in full (real payment plan)", async () => {
  const db = makeDb({ project: { spent: 24000 } });
  const result = await call(build(db, makeEffects()), { body: ALL_CHECKED });

  assert.equal(result.error?.statusCode, 400);
  assert.match(result.error.message, /The client still has INR 16,000 \(before GST\) to pay/);
  assert.equal(db.state.updates.length, 0);
});

test("after a processed refund the client balance check is skipped", async () => {
  const db = makeDb({
    project: { spent: 24000 },
    refunds: [{ id: "rf_1", projectId: "p1", status: "PROCESSED" }],
  });
  const result = await call(build(db, makeEffects()), { body: ALL_CHECKED });

  assert.equal(result.error, undefined);
  assert.equal(result.body.completed, true);
});

test("a payment plan that cannot be read does not block or crash the closure", async () => {
  const db = makeDb();
  const result = await call(
    build(db, makeEffects(), {
      resolvePaymentPlan: () => {
        throw new Error("bad sop");
      },
    }),
    { body: ALL_CHECKED },
  );

  assert.equal(result.body.completed, true);
});

test("blocks are only checked when closing: saving a partial checklist with an open dispute works", async () => {
  const db = makeDb({ disputes: [{ id: "d1", projectId: "p1", status: "OPEN" }] });
  const result = await call(build(db, makeEffects()), { body: { handoverConfirmed: true } });

  assert.equal(result.status, 200);
  assert.equal(result.body.completed, false);
  assert.equal(db.state.updates.length, 1);
});

test("another Project Manager cannot close the project", async () => {
  const db = makeDb({ users: [{ id: "pm_2", role: "PROJECT_MANAGER", roles: [] }] });
  const result = await call(build(db, makeEffects()), { userId: "pm_2", body: ALL_CHECKED });

  assert.equal(result.error?.statusCode, 403);
  assert.equal(db.state.updates.length, 0);
});

test("an admin can close any project", async () => {
  const db = makeDb({ users: [{ id: "admin_1", role: "ADMIN", roles: [] }] });
  const effects = makeEffects();
  const result = await call(build(db, effects), { userId: "admin_1", body: ALL_CHECKED });

  assert.equal(result.error, undefined);
  assert.equal(result.body.completed, true);
  assert.equal(db.state.project.closureVerifiedById, "admin_1");
});

test("unknown project answers 404", async () => {
  const result = await call(build(makeDb(), makeEffects()), { projectId: "missing", body: ALL_CHECKED });
  assert.equal(result.error?.statusCode, 404);
});

test("closing an already completed project changes nothing but re-runs the freelancer updates", async () => {
  const db = makeDb({ project: { status: "COMPLETED" } });
  const effects = makeEffects();
  const result = await call(build(db, effects), { body: { handoverConfirmed: false } });

  assert.equal(result.status, 200);
  assert.equal(result.body.completed, true);
  assert.equal(result.body.alreadyCompleted, true);
  assert.equal(db.state.updates.length, 0);
  assert.equal(effects.calls.archive.length, 0);
  assert.deepEqual(effects.calls.verify, ["fl_1"]);
  assert.deepEqual(effects.calls.sync, ["fl_1"]);
});

test("canManageProject: the assigned PM and any admin pass, other users do not", async () => {
  const lookups = [];
  const db = {
    user: {
      findUnique: async ({ where }) => {
        lookups.push(where.id);
        return (
          {
            admin_1: { role: "ADMIN", roles: [] },
            pm_admin: { role: "PROJECT_MANAGER", roles: ["ADMIN"] },
            pm_2: { role: "PROJECT_MANAGER", roles: [] },
          }[where.id] || null
        );
      },
    },
  };
  const project = { id: "p1", managerId: "pm_1" };

  assert.equal(await canManageProject({ db, project, userId: "pm_1" }), true);
  assert.deepEqual(lookups, [], "the assigned PM needs no role lookup");
  assert.equal(await canManageProject({ db, project, userId: "admin_1" }), true);
  assert.equal(await canManageProject({ db, project, userId: "pm_admin" }), true);
  assert.equal(await canManageProject({ db, project, userId: "pm_2" }), false);
  assert.equal(await canManageProject({ db, project, userId: "ghost" }), false);
  assert.equal(await canManageProject({ db, project: null, userId: "admin_1" }), false);
  assert.equal(await canManageProject({ db, project: { id: "p2", managerId: null }, userId: null }), false);
});

test("isAdminAccount reads role and roles", () => {
  assert.equal(isAdminAccount({ role: "admin" }), true);
  assert.equal(isAdminAccount({ role: "CLIENT", roles: ["admin"] }), true);
  assert.equal(isAdminAccount({ role: "PROJECT_MANAGER", roles: ["FREELANCER"] }), false);
  assert.equal(isAdminAccount(null), false);
});

test("a failed payout that was paid again later does not block closure; one that was not still does", async () => {
  const repaid = makeDb({
    payments: [
      { id: "pay_1", projectId: "p1", status: "FAILED", payoutKey: "phase-2" },
      { id: "pay_2", projectId: "p1", status: "COMPLETED", payoutKey: "phase-2" },
    ],
  });
  const done = await call(build(repaid, makeEffects()), { body: ALL_CHECKED });
  assert.equal(done.error, undefined, String(done.error?.message));

  const stillFailed = makeDb({
    payments: [
      { id: "pay_1", projectId: "p1", status: "FAILED", payoutKey: "phase-3" },
      { id: "pay_2", projectId: "p1", status: "COMPLETED", payoutKey: "phase-2" },
    ],
  });
  const blocked = await call(build(stillFailed, makeEffects()), { body: ALL_CHECKED });
  assert.equal(blocked.error?.statusCode, 400);
  assert.deepEqual(blocked.error.details.blockers.length, 1);
  assert.match(blocked.error.details.blockers[0], /failed and not been paid again/);
});

test("without the refunds table (before its migration) closure still works", async () => {
  const db = makeDb({});
  delete db.projectRefund;
  const result = await call(build(db, makeEffects()), { body: ALL_CHECKED });
  assert.equal(result.error, undefined, String(result.error?.message));
});
