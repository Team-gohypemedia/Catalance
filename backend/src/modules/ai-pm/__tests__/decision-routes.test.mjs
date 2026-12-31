// HTTP routes of the decisions (WS-C, decision-routes.js through router.js): the problems queue, the
// workload card, decision buttons and bulk close. Express on an ephemeral port with a fake prisma and a
// fake engine: no database, no messages. Run from backend/:
//   node --test src/modules/ai-pm/__tests__/decision-routes.test.mjs
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createAiPmRouter } from "../router.js";
import { errorHandler } from "../../../middlewares/error-handler.js";

const isPlainObject = (value) => value && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date);

const createFakePrisma = (data) => {
  const relate = (table, row) => {
    if (!row) return row;
    const out = { ...row };
    if (table === "aiPmProject") out.project = data.project.find((p) => p.id === row.projectId) || null;
    if ("aiProjectId" in row) out.aiProject = relate("aiPmProject", data.aiPmProject.find((a) => a.id === row.aiProjectId));
    return out;
  };
  const matches = (row, where = {}) =>
    Object.entries(where).every(([key, value]) => {
      if (key === "OR") return value.some((part) => matches(row, part));
      if (isPlainObject(value) && "in" in value) return value.in.includes(row[key]);
      if (isPlainObject(value)) return row[key] ? matches(row[key], value) : false;
      return row[key] === value;
    });
  const model = (table) => ({
    findUnique: async ({ where }) => data[table].map((row) => relate(table, row)).find((row) => matches(row, where)) || null,
    findFirst: async ({ where }) => data[table].map((row) => relate(table, row)).find((row) => matches(row, where)) || null,
    findMany: async ({ where = {} } = {}) => data[table].map((row) => relate(table, row)).filter((row) => matches(row, where)),
    count: async ({ where = {} } = {}) => data[table].map((row) => relate(table, row)).filter((row) => matches(row, where)).length,
  });
  return Object.fromEntries(Object.keys(data).map((table) => [table, model(table)]));
};

const HOUR = 60 * 60 * 1000;
const fixtures = () => ({
  user: [
    { id: "admin1", role: "ADMIN", roles: [], status: "ACTIVE", fullName: "Admin" },
    { id: "pm1", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE", fullName: "PM One" },
    { id: "pm2", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE", fullName: "PM Two" },
    { id: "pmIdle", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE", fullName: "PM Idle" },
    { id: "pmGone", role: "PROJECT_MANAGER", roles: [], status: "SUSPENDED", fullName: "PM Gone" },
    { id: "client1", role: "CLIENT", roles: [], status: "ACTIVE", fullName: "Client One" },
  ],
  project: [
    { id: "p1", title: "Website", managerId: "pm1", ownerId: "client1", budget: 50000 },
    { id: "p2", title: "SEO", managerId: "pm2", ownerId: "client1", budget: 9000 },
    { id: "p3", title: "No manager", managerId: null, ownerId: "client1" },
  ],
  aiPmProject: [
    { id: "a1", projectId: "p1", humanPmId: "pm1", status: "ACTIVE" },
    { id: "a2", projectId: "p2", humanPmId: "pm2", status: "ACTIVE" },
    { id: "a3", projectId: "p3", humanPmId: null, status: "PAUSED" },
  ],
  aiPmEscalation: [
    { id: "e1", aiProjectId: "a1", type: "WORK_SLIPPING", status: "OPEN", title: "Work is late", createdAt: new Date(Date.now() - 50 * HOUR) },
    { id: "e2", aiProjectId: "a1", type: "MONEY", status: "OPEN", title: "Money", createdAt: new Date(Date.now() - 2 * HOUR) },
    { id: "e3", aiProjectId: "a2", type: "FREELANCER_SILENT", status: "OPEN", title: "Other PM", createdAt: new Date(Date.now() - 1 * HOUR) },
    { id: "e4", aiProjectId: "a1", type: "OTHER", status: "RESOLVED", title: "Old", createdAt: new Date(Date.now() - 90 * HOUR) },
    { id: "e5", aiProjectId: "a3", type: "OTHER", status: "OPEN", title: "Nobody's", createdAt: new Date(Date.now() - 5 * HOUR) },
  ],
});

let calls = [];
let data;
const catalog = {
  actions: { close: { label: "Close" }, move_date: { label: "Move the date" } },
  byType: { WORK_SLIPPING: ["move_date", "close"], MONEY: ["reply_client", "close"] },
  fallback: ["close"],
  rules: { tellClientWhenDateMoves: true },
};
const fakeEngine = {
  decisionActions: async () => catalog,
  escalationAction: async (...args) => {
    calls.push({ name: "escalationAction", args });
    return { action: args[1].action, closed: true, link: null };
  },
  bulkResolveEscalations: async (ids, options) => {
    calls.push({ name: "bulkResolveEscalations", args: [ids, options] });
    return { closed: ids, skipped: [] };
  },
};

let server;
let baseUrl;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use(
    "/api/ai-pm",
    createAiPmRouter({
      prisma: () => createFakePrisma(data),
      getEngine: () => fakeEngine,
      getSopLibrary: () => ({ list: async () => [] }),
      getPlanStore: () => ({}),
      authenticate: (req, _res, next) => {
        const id = req.headers["x-test-user"];
        if (id) req.user = { id, sub: id };
        next();
      },
      env: { AI_PM_ENABLED: "true" },
    })
  );
  app.use(errorHandler);
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}/api/ai-pm`;
});
after(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => {
  calls = [];
  data = fixtures();
});

const call = async (user, method, path, body) => {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, json: await response.json().catch(() => null) };
};

test("problems queue: a PM sees only their own open decisions with project, owner, age and buttons", async () => {
  const res = await call("pm1", "GET", "/decisions");
  assert.equal(res.status, 200);
  const rows = res.json.data;
  assert.deepEqual(rows.map((row) => row.id).sort(), ["e1", "e2"]);
  const late = rows.find((row) => row.id === "e1");
  assert.equal(late.projectId, "p1");
  assert.equal(late.projectTitle, "Website");
  assert.equal(late.ownerId, "pm1");
  assert.equal(late.ownerName, "PM One");
  assert.ok(late.ageHours >= 49 && late.ageHours <= 51);
  assert.deepEqual(late.actions, ["move_date", "close"]);
  assert.equal(late.takenOver, false); // the home panel's Take over / Hand back button
  assert.equal(JSON.stringify(res.json).includes("budget"), false);

  const all = await call("pm1", "GET", "/decisions?status=ALL");
  assert.ok(all.json.data.some((row) => row.id === "e4"));
  assert.equal((await call("pm1", "GET", "/decisions?status=WHATEVER")).status, 400);
  assert.equal((await call("client1", "GET", "/decisions")).status, 403);

  const admin = await call("admin1", "GET", "/decisions");
  assert.deepEqual(admin.json.data.map((row) => row.id).sort(), ["e1", "e2", "e3", "e5"]);
  const nobody = admin.json.data.find((row) => row.id === "e5");
  assert.equal(nobody.ownerId, null);
  assert.deepEqual(nobody.actions, ["close"], "kinds without buttons get Close");
});

test("workload: admins see every active PM and projects without one; a PM sees their own line", async () => {
  const admin = await call("admin1", "GET", "/workload");
  assert.equal(admin.status, 200);
  const byName = Object.fromEntries(admin.json.data.map((row) => [row.name, row]));
  assert.equal(byName["PM One"].liveProjects, 1);
  assert.equal(byName["PM One"].openDecisions, 2);
  assert.deepEqual(byName["PM One"].byType, { WORK_SLIPPING: 1, MONEY: 1 });
  assert.ok(byName["PM One"].oldestOpenAt);
  assert.equal(byName["PM Idle"].openDecisions, 0, "an idle PM is listed too");
  assert.equal(byName["PM Gone"], undefined, "suspended PMs are not");
  assert.equal(byName["No project manager"].projects, 1);
  assert.equal(byName["No project manager"].liveProjects, 0);
  assert.equal(admin.json.data[admin.json.data.length - 1].pmId, null, "the no-manager line comes last");

  const pm = await call("pm2", "GET", "/workload");
  assert.deepEqual(pm.json.data.map((row) => row.pmId), ["pm2"]);
  assert.equal(pm.json.data[0].openDecisions, 1);
});

test("decision buttons: checked input, own projects only, closed decisions refused", async () => {
  const ok = await call("pm1", "POST", "/escalations/e1/action", { action: "move_date", date: "2027-01-11", tellClient: false });
  assert.equal(ok.status, 200);
  assert.deepEqual(calls[0].args, ["e1", { action: "move_date", date: "2027-01-11", tellClient: false }, { userId: "pm1", isAdmin: false }]);

  assert.equal((await call("pm1", "POST", "/escalations/e1/action", { action: "move_date", date: "11/01/2027" })).status, 400);
  assert.equal((await call("pm1", "POST", "/escalations/e1/action", { action: "DROP TABLE" })).status, 400);
  assert.equal((await call("pm1", "POST", "/escalations/e1/action", { action: "close", extra: 1 })).status, 400, "unknown fields are refused");
  assert.equal((await call("pm1", "POST", "/escalations/e3/action", { action: "close" })).status, 404, "another PM's decision looks missing");
  assert.equal((await call("pm1", "POST", "/escalations/e4/action", { action: "close" })).status, 409);
  const admin = await call("admin1", "POST", "/escalations/e3/action", { action: "close", note: "done" });
  assert.equal(admin.status, 200);
  assert.deepEqual(calls[calls.length - 1].args[2], { userId: "admin1", isAdmin: true });
  assert.equal(calls.length, 2);
});

test("bulk close: hidden ids are reported as not found and never reach the engine", async () => {
  const res = await call("pm1", "POST", "/escalations/bulk-resolve", { ids: ["e1", "e2", "e3", "e1"], note: "Old alerts" });
  assert.equal(res.status, 200);
  assert.deepEqual(calls[0].args, [["e1", "e2"], { note: "Old alerts", userId: "pm1" }]);
  assert.deepEqual(res.json.data.closed, ["e1", "e2"]);
  assert.deepEqual(res.json.data.skipped, [{ id: "e3", reason: "not_found" }]);
  assert.equal((await call("pm1", "POST", "/escalations/bulk-resolve", { ids: [] })).status, 400);
  assert.equal((await call("pm1", "POST", "/escalations/bulk-resolve", { ids: ["bad id!"] })).status, 400);
  assert.equal((await call("pm1", "POST", "/escalations/bulk-resolve", { ids: Array.from({ length: 501 }, (_, i) => `e${i}`) })).status, 400);
});

test("decision catalog is staff only", async () => {
  const res = await call("pm1", "GET", "/decision-actions");
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.data.byType.WORK_SLIPPING, ["move_date", "close"]);
  assert.equal((await call("client1", "GET", "/decision-actions")).status, 403);
});
