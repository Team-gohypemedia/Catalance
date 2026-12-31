// HTTP side of "Assign human PM" (pm-assign.controller.js): the four handlers pass the request to the
// handover service and answer with the agreed shapes; errors go to Express. The routes are mounted in
// routes/pm.routes.js. Fake service; no database.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "postgresql://localhost:5432/catalance_test_unused";
process.env.JWT_SECRET = process.env.JWT_SECRET || "12345678901234567890123456789012";
process.env.PASSWORD_PEPPER = process.env.PASSWORD_PEPPER || "1234567890abcdef";

const { createPmAssignHandlers } = await import("../pm-assign.controller.js");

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

const entry = { at: "2026-12-31T06:30:00.000Z", kind: "ASSIGNED", from: null, to: { id: "pmB", name: "Rahul" }, by: { id: "admin1", name: "Asha" }, reason: "Load" };

const fakeService = (calls) => ({
  listManagers: async (args) => {
    calls.push(["listManagers", args]);
    return [{ id: "pmB", name: "Rahul", runningProjects: 2, waitingDecisions: 1, capacity: 10, atCapacity: false, isYou: false }];
  },
  assignPm: async (args) => {
    calls.push(["assignPm", args]);
    if (args.pmId === "bad") throw Object.assign(new Error("Choose an active project manager."), { statusCode: 400 });
    return {
      data: { projectId: args.projectId, manager: { id: "pmB", name: "Rahul" }, mode: "HUMAN" },
      history: entry,
      notified: { newPm: true, client: true, expert: false },
      message: "Rahul now manages it.",
      noticesDone: Promise.resolve({}),
    };
  },
  giveBackToAi: async (args) => {
    calls.push(["giveBackToAi", args]);
    return { data: { projectId: args.projectId, mode: "AI" }, history: { ...entry, kind: "HANDED_BACK" }, message: "Given back to the AI." };
  },
  managerHistory: async (args) => {
    calls.push(["managerHistory", args]);
    return [entry];
  },
});

test("the handlers pass the actor, project and body, and answer with the agreed shapes", async () => {
  const calls = [];
  const handlers = createPmAssignHandlers(() => fakeService(calls));
  const actor = { sub: "admin1", id: "admin1" };

  const managers = await invoke(handlers.listPmManagers, { user: actor });
  assert.deepEqual(Object.keys(managers.body), ["data"]);
  assert.equal(managers.body.data[0].capacity, 10);
  assert.deepEqual(calls.at(-1), ["listManagers", { actorId: "admin1" }]);

  const assigned = await invoke(handlers.assignProjectPm, { user: actor, params: { id: "p1" }, body: { pmId: "pmB", reason: "Load", force: true, extra: 1 } });
  assert.deepEqual(calls.at(-1), ["assignPm", { projectId: "p1", actorId: "admin1", pmId: "pmB", reason: "Load", force: true }]);
  assert.deepEqual(Object.keys(assigned.body), ["data", "history", "notified", "message"], "no internal fields leak");
  assert.equal(assigned.body.data.mode, "HUMAN");

  const back = await invoke(handlers.giveProjectBackToAi, { user: actor, params: { id: "p1" }, body: { note: "Solved" } });
  assert.deepEqual(calls.at(-1), ["giveBackToAi", { projectId: "p1", actorId: "admin1", note: "Solved" }]);
  assert.deepEqual(Object.keys(back.body), ["data", "history", "message"]);
  assert.equal(back.body.data.mode, "AI");

  const history = await invoke(handlers.getProjectManagerHistory, { user: actor, params: { id: "p1" } });
  assert.deepEqual(history.body, { data: [entry] });

  const noBody = await invoke(handlers.giveProjectBackToAi, { user: actor, params: { id: "p1" } });
  assert.equal(noBody.statusCode, 200);
  assert.equal(calls.at(-1)[1].note, undefined);
});

test("service errors reach Express with their status", async () => {
  const handlers = createPmAssignHandlers(() => fakeService([]));
  const res = await invoke(handlers.assignProjectPm, { user: { sub: "pmA" }, params: { id: "p1" }, body: { pmId: "bad", reason: "Load" } });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.message, "Choose an active project manager.");
});

test("the four routes are mounted on the PM router", () => {
  const routes = readFileSync(new URL("../../routes/pm.routes.js", import.meta.url), "utf8");
  assert.match(routes, /pmRouter\.get\("\/managers", listPmManagers\)/);
  assert.match(routes, /pmRouter\.post\("\/projects\/:id\/assign-pm", assignProjectPm\)/);
  assert.match(routes, /pmRouter\.post\("\/projects\/:id\/give-back-to-ai", giveProjectBackToAi\)/);
  assert.match(routes, /pmRouter\.get\("\/projects\/:id\/manager-history", getProjectManagerHistory\)/);
  assert.match(routes, /from "\.\.\/controllers\/pm-assign\.controller\.js"/);
});
