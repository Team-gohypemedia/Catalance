// Round 4 (D): Admin → Projects bulk "Change project manager". Fakes only (no database). Made-up data.
import { test } from "node:test";
import assert from "node:assert/strict";

import { __setAdminProjectsDepsForTests, bulkChangeProjectManager, resolveBulkManagerNotices } from "../admin-projects.controller.js";

const invoke = (handler, req) =>
  new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        resolve({ status: this.statusCode, body });
        return this;
      },
    };
    Promise.resolve(handler(req, res, (error) => (error ? reject(error) : resolve({ status: res.statusCode, body: null })))).catch(reject);
  });

const world = ({ capacityStopAt = null } = {}) => {
  const calls = [];
  const prisma = {
    user: { findUnique: async ({ where }) => (where.id === "pm2" ? { id: "pm2", fullName: "New PM", role: "PROJECT_MANAGER", status: "ACTIVE" } : null) },
    project: {
      findMany: async () => [
        { id: "p1", title: "One", managerId: "pm1", deletedAt: null },
        { id: "p2", title: "Two", managerId: "pm1", deletedAt: null },
        { id: "p3", title: "Three", managerId: "pm2", deletedAt: null },
        { id: "p4", title: "Four", managerId: "pm1", deletedAt: new Date() },
      ],
    },
  };
  const service = {
    applyManagerChange: async (args) => {
      calls.push(args);
      if (capacityStopAt && args.projectId === capacityStopAt && args.force !== true) {
        const error = new Error("New PM already runs 5 active projects (the limit is 5).");
        error.statusCode = 409;
        throw error;
      }
      return {};
    },
  };
  __setAdminProjectsDepsForTests({ getPrisma: async () => prisma, getHandover: async ({ notify }) => ({ service, source: notify ? "ADMIN" : "ADMIN_QUIET" }) });
  return calls;
};

const req = (body) => ({ user: { sub: "admin1", role: "ADMIN" }, body });

test("bulk change PM: each project goes through the handover with the capacity check; deleted and same-PM ones are skipped", async () => {
  const calls = world();
  const { body } = await invoke(bulkChangeProjectManager, req({ projectIds: ["p1", "p2", "p3", "p4", "nope"], pmId: "pm2", reason: "PM on leave", notify: false }));
  assert.deepEqual(body.data.changed.map((row) => row.id), ["p1", "p2"]);
  assert.deepEqual(body.data.skipped.map((row) => row.id).sort(), ["nope", "p3", "p4"]);
  assert.equal(body.data.notified, false);
  assert.equal(calls.length, 2);
  for (const args of calls) {
    assert.equal(args.toManagerId, "pm2");
    assert.equal(args.fromManagerId, "pm1");
    assert.equal(args.setManager, true);
    assert.equal(args.checkLimits, true);
    assert.equal(args.force, false);
    assert.equal(args.reason, "PM on leave");
    assert.equal(args.actorId, "admin1");
  }
});

test("bulk change PM: a capacity stop marks the rest as failed; force (admin) goes past it", async () => {
  let calls = world({ capacityStopAt: "p1" });
  const stopped = await invoke(bulkChangeProjectManager, req({ projectIds: ["p1", "p2"], pmId: "pm2", reason: "Rebalance" }));
  assert.deepEqual(stopped.body.data.changed, []);
  assert.deepEqual(stopped.body.data.failed.map((row) => row.id), ["p1", "p2"]);
  assert.equal(calls.length, 1, "no point trying the rest");

  calls = world({ capacityStopAt: "p1" });
  const forced = await invoke(bulkChangeProjectManager, req({ projectIds: ["p1", "p2"], pmId: "pm2", reason: "Rebalance", force: true }));
  assert.deepEqual(forced.body.data.changed.map((row) => row.id), ["p1", "p2"]);
  assert.ok(calls.every((args) => args.force === true));
});

test("bulk change PM: a reason and an active project manager are required", async () => {
  world();
  await assert.rejects(invoke(bulkChangeProjectManager, req({ projectIds: ["p1"], pmId: "pm2", reason: "" })), /reason/);
  await assert.rejects(invoke(bulkChangeProjectManager, req({ projectIds: ["p1"], pmId: "someone", reason: "Rebalance" })), /active project manager/);
  await assert.rejects(invoke(bulkChangeProjectManager, req({ projectIds: [], pmId: "pm2", reason: "Rebalance" })), /at least one/);
});

// ------------------------------------------------------------------ round 8 (P2): the two switches

test("bulk change PM (round 8): notify alone keeps its old meaning", () => {
  assert.deepEqual(resolveBulkManagerNotices({}), { notifyManager: true, notifyClientAndExpert: true });
  assert.deepEqual(resolveBulkManagerNotices({ notify: true }), { notifyManager: true, notifyClientAndExpert: true });
  assert.deepEqual(resolveBulkManagerNotices({ notify: false }), { notifyManager: false, notifyClientAndExpert: false });
});

test("bulk change PM (round 8): each switch decides its side", () => {
  assert.deepEqual(resolveBulkManagerNotices({ notifyManager: true, notifyClientAndExpert: false }), { notifyManager: true, notifyClientAndExpert: false });
  assert.deepEqual(resolveBulkManagerNotices({ notify: false, notifyClientAndExpert: true }), { notifyManager: false, notifyClientAndExpert: true });
  assert.deepEqual(resolveBulkManagerNotices({ notifyManager: "yes" }), { notifyManager: true, notifyClientAndExpert: true }, "only true / false count");
});

test("bulk change PM (round 8): the switches reach every handover and the answer says who was told", async () => {
  const calls = world();
  const { body } = await invoke(bulkChangeProjectManager, req({ projectIds: ["p1", "p2"], pmId: "pm2", reason: "PM on leave", notifyManager: true, notifyClientAndExpert: false }));
  assert.equal(calls.length, 2);
  for (const args of calls) {
    assert.equal(args.notifyNewManager, true);
    assert.equal(args.notifyClientAndExpert, false);
  }
  assert.equal(body.data.notifiedManager, true);
  assert.equal(body.data.notifiedClientAndExpert, false);
  assert.equal(body.data.notified, true);
});

test("bulk change PM (round 8): an old caller with notify false tells nobody", async () => {
  const calls = world();
  await invoke(bulkChangeProjectManager, req({ projectIds: ["p1"], pmId: "pm2", reason: "PM on leave", notify: false }));
  assert.equal(calls[0].notifyNewManager, false);
  assert.equal(calls[0].notifyClientAndExpert, false);
});
