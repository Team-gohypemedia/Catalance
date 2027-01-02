// Tests for the AI PM HTTP routes. Runs express on an ephemeral port with a fake prisma, fake engine
// and fake SOP library: no database, no LLM, no messages.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createAiPmRouter, stripMoney } from "../router.js";
import { errorHandler } from "../../../middlewares/error-handler.js";

// ---- fake prisma ----------------------------------------------------------------------------------

const isPlainObject = (value) => value && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date);

const createFakePrisma = (data) => {
  const relate = (table, row) => {
    if (!row) return row;
    const out = { ...row };
    if (table === "aiPmProject") out.project = data.project.find((p) => p.id === row.projectId) || null;
    if (table === "project") out.owner = data.user.find((u) => u.id === row.ownerId) || null;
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
    findUnique: async ({ where }) => {
      const found = data[table].map((row) => relate(table, row)).find((row) => matches(row, where));
      return found || null;
    },
    findFirst: async ({ where }) => data[table].map((row) => relate(table, row)).find((row) => matches(row, where)) || null,
    findMany: async ({ where = {} } = {}) => data[table].map((row) => relate(table, row)).filter((row) => matches(row, where)),
    count: async ({ where = {} } = {}) => data[table].map((row) => relate(table, row)).filter((row) => matches(row, where)).length,
    groupBy: async ({ by, where = {} }) => {
      const groups = new Map();
      for (const row of data[table].filter((entry) => matches(entry, where))) {
        const key = by.map((field) => row[field]).join("|");
        if (!groups.has(key)) groups.set(key, { ...Object.fromEntries(by.map((f) => [f, row[f]])), _count: { _all: 0 } });
        groups.get(key)._count._all += 1;
      }
      return [...groups.values()];
    },
  });
  return Object.fromEntries(Object.keys(data).map((table) => [table, model(table)]));
};

const fixtures = () => ({
  user: [
    { id: "admin1", role: "ADMIN", roles: [], status: "ACTIVE", fullName: "Admin" },
    { id: "pm1", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE", fullName: "PM One" },
    { id: "pm2", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE", fullName: "PM Two" },
    { id: "client1", role: "CLIENT", roles: [], status: "ACTIVE", fullName: "Client One" },
    { id: "client2", role: "CLIENT", roles: [], status: "ACTIVE", fullName: "Client Two" },
    { id: "free1", role: "FREELANCER", roles: [], status: "ACTIVE", fullName: "Free One" },
    { id: "pmBlocked", role: "PROJECT_MANAGER", roles: [], status: "SUSPENDED", fullName: "Blocked" },
  ],
  project: [
    { id: "p1", title: "Website", status: "IN_PROGRESS", managerId: "pm1", ownerId: "client1", budget: 50000, deletedAt: null },
    { id: "p2", title: "SEO", status: "IN_PROGRESS", managerId: "pm2", ownerId: "client2", budget: 9000, deletedAt: null },
    { id: "p3", title: "Ads", status: "IN_PROGRESS", managerId: "pm1", ownerId: "client1", budget: 1, deletedAt: null },
  ],
  aiPmProject: [
    { id: "a1", projectId: "p1", humanPmId: "pm1", status: "ACTIVE", freelancerId: "free1", takeoverById: null, updatedAt: 2 },
    { id: "a2", projectId: "p2", humanPmId: "pm2", status: "ACTIVE", freelancerId: "free1", takeoverById: null, updatedAt: 1 },
  ],
  aiPmPhase: [
    { id: "ph1", aiProjectId: "a1", status: "AWAITING_APPROVAL", paymentStepStatus: "NONE" },
    { id: "ph2", aiProjectId: "a1", status: "APPROVED", paymentStepStatus: "READY_FOR_PM" },
    { id: "ph3", aiProjectId: "a2", status: "APPROVED", paymentStepStatus: "READY_FOR_PM" },
  ],
  aiPmTask: [
    { id: "t1", aiProjectId: "a1", phaseId: "ph1", status: "TODO" },
    { id: "t2", aiProjectId: "a1", phaseId: "ph1", status: "COMPLETED" },
    { id: "t3", aiProjectId: "a1", phaseId: "ph1", status: "VERIFIED" },
    { id: "t4", aiProjectId: "a2", phaseId: "ph3", status: "VERIFIED" },
  ],
  aiPmOutbox: [
    { id: "o1", aiProjectId: "a1", status: "DRAFT" },
    { id: "o2", aiProjectId: "a2", status: "DRAFT" },
    { id: "o3", aiProjectId: "a1", status: "SENT" },
  ],
  aiPmEscalation: [
    { id: "e1", aiProjectId: "a1", status: "OPEN", title: "Money question", createdAt: 1 },
    { id: "e2", aiProjectId: "a2", status: "OPEN", title: "Other PM", createdAt: 2 },
    { id: "e3", aiProjectId: "a1", status: "RESOLVED", title: "Old", createdAt: 0 },
  ],
});

// ---- fake engine / sop library ---------------------------------------------------------------------

let calls = [];
let startable = [];
const record = (name) => async (...args) => {
  calls.push({ name, args });
  return { ok: true, name };
};
const fakeEngine = {
  startProject: record("startProject"),
  autoStart: record("autoStart"),
  listStartable: async (options) => {
    calls.push({ name: "listStartable", args: [options] });
    return startable;
  },
  pause: record("pause"),
  resume: record("resume"),
  takeOver: record("takeOver"),
  handBack: record("handBack"),
  setModes: record("setModes"),
  runDaily: record("runDaily"),
  runFollowUp: record("runFollowUp"),
  handleEvent: record("handleEvent"),
  resolveEscalation: record("resolveEscalation"),
  confirmPhasePayment: record("confirmPhasePayment"),
  getRecord: async (aiProjectId, options) => {
    calls.push({ name: "getRecord", args: [aiProjectId, options] });
    return { aiProjectId, audience: options.audience, project: { title: "x", budget: 100, nested: [{ amount: 5, ok: 1 }] } };
  },
  messenger: {
    sendDraft: record("sendDraft"),
    discard: record("discard"),
    sendTest: async (input) => {
      calls.push({ name: "sendTest", args: [input] });
      return { deliveries: [{ channel: "WHATSAPP", ok: true, mode: "template", fallbackFrom: "window_closed" }, { channel: "EMAIL", ok: true }] };
    },
  },
};
const fakePlanStore = { applyEdit: record("applyEdit"), addTask: record("addTask") };
const sops = new Map([["website", { serviceKey: "website", name: "Website", phases: [] }]]);
const fakeSops = {
  list: async () => [...sops.values()],
  get: async (key) => sops.get(key) || null,
  upsert: async (key, value, meta) => {
    if (value.name === "BAD") throw Object.assign(new Error("Invalid SOP: phases.0.steps missing"), { statusCode: 400 });
    calls.push({ name: "upsert", args: [key, value, meta] });
    sops.set(key, { serviceKey: key, ...value });
    return sops.get(key);
  },
  remove: async (key) => sops.delete(key),
  seedDefaults: record("seedDefaults"),
};

let server;
let baseUrl;
let data;

before(async () => {
  const app = express();
  app.use(express.json());
  app.use(
    "/api/ai-pm",
    createAiPmRouter({
      prisma: () => createFakePrisma(data),
      getEngine: () => fakeEngine,
      getSopLibrary: () => fakeSops,
      getPlanStore: () => fakePlanStore,
      authenticate: (req, _res, next) => {
        const id = req.headers["x-test-user"];
        if (id) req.user = { id, sub: id };
        next();
      },
      env: { AI_PM_ENABLED: "true", AI_PM_MODEL: "test-model" },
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
  startable = [{ projectId: "p9", title: "Waiting project", clientName: "Client One", expertName: "Free One", progress: 40 }];
  data = fixtures();
});

const call = async (user, method, path, body) => {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json().catch(() => null);
  return { status: response.status, json };
};

// ---- tests -----------------------------------------------------------------------------------------

test("stripMoney removes money fields at any depth", () => {
  assert.deepEqual(stripMoney({ a: 1, Budget: 2, x: [{ amount: 3, b: 4 }], spent: 1 }), { a: 1, x: [{ b: 4 }] });
});

test("unauthenticated and non-staff users are refused", async () => {
  assert.equal((await call(null, "GET", "/projects")).status, 401);
  assert.equal((await call("client1", "GET", "/projects")).status, 403);
  assert.equal((await call("free1", "GET", "/escalations")).status, 403);
  assert.equal((await call("pmBlocked", "GET", "/projects")).status, 403);
});

test("PM lists only their own AI projects with counts; admin sees all", async () => {
  const pm = await call("pm1", "GET", "/projects");
  assert.equal(pm.status, 200);
  assert.deepEqual(pm.json.data.map((p) => p.projectId), ["p1"]);
  // round 7 (S1): tasks done of all tasks is the project health's count (the "Website" SOP's 16 tasks; the AI
  // tasks here have no SOP key, so they are extra work and not counted), the same number as Home.
  assert.deepEqual(pm.json.data[0].counts, { pending: 16, completed: 0, tasksDone: 0, tasksTotal: 16, openEscalations: 1, draftsWaiting: 1 });
  assert.equal(pm.json.data[0].freelancerName, "Free One");
  assert.equal(JSON.stringify(pm.json).includes("budget"), false);
  const admin = await call("admin1", "GET", "/projects");
  assert.equal(admin.json.data.length, 2);
});

test("a PM can never open or act on another PM's project", async () => {
  assert.equal((await call("pm1", "GET", "/projects/p2/record")).status, 404);
  assert.equal((await call("pm1", "POST", "/projects/p2/pause")).status, 404);
  assert.equal((await call("pm1", "POST", "/outbox/o2/send", {})).status, 404);
  assert.equal((await call("pm1", "POST", "/escalations/e2/resolve", { decision: "APPROVED" })).status, 404);
  assert.equal((await call("pm1", "POST", "/phases/ph3/confirm-payment")).status, 404);
  assert.equal((await call("pm1", "PATCH", "/projects/p1/tasks/t4", { title: "x" })).status, 404);
  assert.equal((await call("pm1", "POST", "/projects/p2/start", {})).status, 404);
  assert.equal(calls.length, 0);
});

test("record goes through the engine with PM audience and without money", async () => {
  const res = await call("pm1", "GET", "/projects/p1/record");
  assert.equal(res.status, 200);
  assert.deepEqual(calls[0].args, ["a1", { audience: "PM" }]);
  assert.deepEqual(res.json.data.project, { title: "x", nested: [{ ok: 1 }] });
});

test("invalid ids and bodies are rejected", async () => {
  assert.equal((await call("pm1", "GET", "/projects/bad%20id!/record")).status, 400);
  assert.equal((await call("pm1", "PATCH", "/projects/p1/modes", { clientMessageMode: "LOUD" })).status, 400);
  assert.equal((await call("pm1", "PATCH", "/projects/p1/modes", {})).status, 400);
  assert.equal((await call("pm1", "POST", "/projects/p1/run", { kind: "everything" })).status, 400);
  assert.equal((await call("pm1", "PATCH", "/projects/p1/tasks/t1", { dueDate: "not a date" })).status, 400);
  assert.equal((await call("pm1", "PATCH", "/projects/p1/tasks/t1", { budget: 5 })).status, 400);
  assert.equal(calls.length, 0);
});

test("start: only once, only on own project, passes the client mode", async () => {
  assert.equal((await call("pm1", "POST", "/projects/p1/start", {})).status, 409);
  const res = await call("pm1", "POST", "/projects/p3/start", { clientMessageMode: "AUTO" });
  assert.equal(res.status, 201);
  assert.deepEqual(calls[0], { name: "startProject", args: ["p3", { userId: "pm1", clientMessageMode: "AUTO" }] });
});

test("controls map to engine methods with the AI project id", async () => {
  for (const [path, name] of [["pause", "pause"], ["resume", "resume"], ["takeover", "takeOver"], ["handback", "handBack"]]) {
    calls = [];
    const res = await call("pm1", "POST", `/projects/p1/${path}`);
    assert.equal(res.status, 200);
    assert.deepEqual(calls[0], { name, args: ["a1", { userId: "pm1" }] });
  }
  calls = [];
  await call("pm1", "PATCH", "/projects/p1/modes", { freelancerMessageMode: "DRAFT" });
  assert.deepEqual(calls[0].args, ["a1", { freelancerMessageMode: "DRAFT" }, { userId: "pm1" }]);
});

test("run now picks the right engine call", async () => {
  await call("pm1", "POST", "/projects/p1/run", { kind: "daily" });
  await call("pm1", "POST", "/projects/p1/run", { kind: "followup" });
  await call("pm1", "POST", "/projects/p1/run", { kind: "event" });
  assert.deepEqual(calls.map((c) => c.name), ["runDaily", "runFollowUp", "handleEvent"]);
  assert.equal(calls[2].args[1].type, "manual_check");
});

test("task and phase edits and new tasks go to the plan store when the engine has no edit methods", async () => {
  const edit = await call("pm1", "PATCH", "/projects/p1/tasks/t1", { title: "New", dueDate: "2027-01-05" });
  assert.equal(edit.status, 200);
  assert.equal(calls[0].name, "applyEdit");
  assert.equal(calls[0].args[1].taskId, "t1");
  assert.ok(calls[0].args[1].patch.dueDate instanceof Date);
  await call("pm1", "PATCH", "/projects/p1/phases/ph1", { name: "Design" });
  assert.deepEqual(calls[1].args[1], { phaseId: "ph1", patch: { name: "Design" } });
  assert.equal((await call("pm1", "POST", "/projects/p1/tasks", { phaseId: "ph3", title: "x" })).status, 404);
  const add = await call("pm1", "POST", "/projects/p1/tasks", { phaseId: "ph1", title: "Extra page" });
  assert.equal(add.status, 201);
  assert.deepEqual(calls[2].args, ["a1", "ph1", { title: "Extra page" }]);
});

test("drafts: send with edited text, discard, refuse already-sent", async () => {
  const sent = await call("pm1", "POST", "/outbox/o1/send", { body: "Edited text" });
  assert.equal(sent.status, 200);
  assert.deepEqual(calls[0], { name: "sendDraft", args: ["o1", { userId: "pm1", body: "Edited text" }] });
  assert.equal((await call("pm1", "POST", "/outbox/o3/send", {})).status, 409);
  await call("pm1", "POST", "/outbox/o1/discard");
  assert.equal(calls[1].name, "discard");
});

test("escalations inbox is scoped; resolve validates and refuses closed ones", async () => {
  const inbox = await call("pm1", "GET", "/escalations?status=OPEN");
  assert.deepEqual(inbox.json.data.map((e) => e.id), ["e1"]);
  assert.equal(inbox.json.data[0].projectTitle, "Website");
  const all = await call("admin1", "GET", "/escalations?status=ALL");
  assert.equal(all.json.data.length, 3);
  assert.equal((await call("pm1", "GET", "/escalations?status=WHATEVER")).status, 400);
  assert.equal((await call("pm1", "POST", "/escalations/e1/resolve", { decision: "MAYBE" })).status, 400);
  assert.equal((await call("pm1", "POST", "/escalations/e3/resolve", { decision: "RESOLVED" })).status, 409);
  const ok = await call("pm1", "POST", "/escalations/e1/resolve", { decision: "REJECTED", instruction: "Tell them no" });
  assert.equal(ok.status, 200);
  assert.deepEqual(calls[0].args, ["e1", { decision: "REJECTED", instruction: "Tell them no", userId: "pm1" }]);
});

test("confirm payment only after client approval", async () => {
  assert.equal((await call("pm1", "POST", "/phases/ph1/confirm-payment")).status, 409);
  const ok = await call("pm1", "POST", "/phases/ph2/confirm-payment");
  assert.equal(ok.status, 200);
  assert.deepEqual(calls[0], { name: "confirmPhasePayment", args: ["ph2", { userId: "pm1" }] });
});

test("status returns flags and scoped counts", async () => {
  const res = await call("pm1", "GET", "/status");
  assert.equal(res.status, 200);
  assert.equal(res.json.data.enabled, true);
  assert.equal(res.json.data.model, "test-model");
  assert.deepEqual(res.json.data.counts, { activeProjects: 1, totalProjects: 1, openEscalations: 1, draftsWaiting: 1, projectsWaitingForDecision: 1 });
});

// round 7 (S1): the AI page's "Projects waiting for a decision" counts projects, like Home and the Projects list.
// Senior's case: decisions 12 on the AI page against 8 projects on Home; here 5 decisions on 2 live projects.
test("round 7: status counts projects waiting for a decision (not decisions), deleted projects left out", async () => {
  data.project[2].deletedAt = new Date("2026-12-01T00:00:00.000Z");
  data.aiPmProject.push({ id: "a3", projectId: "p3", humanPmId: "pm1", status: "ACTIVE", freelancerId: "free1", takeoverById: null, updatedAt: 0 });
  data.aiPmEscalation.push(
    { id: "e4", aiProjectId: "a1", status: "OPEN", title: "Second", createdAt: 3 },
    { id: "e5", aiProjectId: "a1", status: "OPEN", title: "Third", createdAt: 4 },
    { id: "e6", aiProjectId: "a3", status: "OPEN", title: "Deleted project", createdAt: 5 }
  );
  const res = await call("admin1", "GET", "/status");
  assert.equal(res.status, 200);
  assert.equal(res.json.data.counts.projectsWaitingForDecision, 2, "a1 (3 decisions) and a2 (1); a3's project is deleted");
  assert.equal(res.json.data.counts.openEscalations, 5, "the decisions themselves stay a separate number");
  const pm = await call("pm1", "GET", "/status");
  assert.equal(pm.json.data.counts.projectsWaitingForDecision, 1, "a PM counts only their own projects");
});

test("SOP endpoints are admin only", async () => {
  assert.equal((await call("pm1", "GET", "/sops")).status, 403);
  const list = await call("admin1", "GET", "/sops");
  assert.equal(list.json.data[0].serviceKey, "website");
  assert.equal((await call("admin1", "GET", "/sops/nope")).status, 404);
  assert.equal((await call("admin1", "GET", "/sops/BAD KEY")).status, 400);
  const put = await call("admin1", "PUT", "/sops/seo", {
    name: "SEO",
    phases: [{ name: "Audit", steps: [{ title: "Site audit", doneDefinition: "Report shared", typicalDays: 2 }] }],
    keywords: ["seo"],
    active: true,
  });
  assert.equal(put.status, 200);
  assert.deepEqual(calls[0].args[2], { userId: "admin1" });
  assert.equal((await call("admin1", "PUT", "/sops/seo", { name: "SEO", phases: [] })).status, 400);
  const bad = await call("admin1", "PUT", "/sops/seo", { name: "BAD", phases: [{ name: "x", steps: [] }] });
  assert.equal(bad.status, 400);
  assert.match(bad.json.message, /Invalid SOP/);
  assert.equal((await call("admin1", "DELETE", "/sops/seo")).status, 200);
  assert.equal((await call("admin1", "POST", "/sops/seed", { overwrite: false })).status, 200);
});

test("client sees only their own project, client-safe and without money", async () => {
  const own = await call("client1", "GET", "/client/projects/p1");
  assert.equal(own.status, 200);
  assert.deepEqual(calls[0].args, ["a1", { audience: "CLIENT" }]);
  assert.equal(JSON.stringify(own.json).includes("budget"), false);
  assert.equal((await call("client1", "GET", "/client/projects/p2")).status, 404);
  assert.equal((await call("pm1", "GET", "/client/projects/p1")).status, 404);
  const none = await call("client1", "GET", "/client/projects/p3");
  assert.equal(none.status, 200);
  assert.equal(none.json.data, null);
});

test("client approval records a client_approval event, only for items waiting on them", async () => {
  assert.equal((await call("client1", "POST", "/client/projects/p1/approve", {})).status, 400);
  assert.equal((await call("client1", "POST", "/client/projects/p1/approve", { phaseId: "ph1", taskId: "t3" })).status, 400);
  assert.equal((await call("client1", "POST", "/client/projects/p1/approve", { taskId: "t1" })).status, 409);
  assert.equal((await call("client1", "POST", "/client/projects/p1/approve", { taskId: "t4" })).status, 404);
  assert.equal((await call("client2", "POST", "/client/projects/p1/approve", { taskId: "t3" })).status, 404);
  const ok = await call("client1", "POST", "/client/projects/p1/approve", { taskId: "t3" });
  assert.equal(ok.status, 200);
  assert.deepEqual(calls[0], {
    name: "handleEvent",
    args: ["a1", { type: "client_approval", phaseId: null, taskId: "t3", userId: "client1" }],
  });
  const phase = await call("client1", "POST", "/client/projects/p1/approve", { phaseId: "ph1" });
  assert.equal(phase.status, 200);
});

test("engine not built yet -> 503, not a crash", async () => {
  const app = express();
  app.use(express.json());
  app.use(
    createAiPmRouter({
      prisma: createFakePrisma(fixtures()),
      getEngine: async () => {
        throw new Error("Cannot find module ./index.js");
      },
      getSopLibrary: () => fakeSops,
      authenticate: (req, _res, next) => {
        req.user = { id: "pm1" };
        next();
      },
    })
  );
  app.use(errorHandler);
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const response = await fetch(`http://127.0.0.1:${srv.address().port}/projects/p1/record`);
  assert.equal(response.status, 503);
  await new Promise((resolve) => srv.close(resolve));
});

test("switched off (AI_PM_ENABLED not true): actions refused, pages and SOP admin still work", async () => {
  const app = express();
  app.use(express.json());
  app.use(
    createAiPmRouter({
      prisma: createFakePrisma(fixtures()),
      getEngine: () => fakeEngine,
      getSopLibrary: () => fakeSops,
      getPlanStore: () => fakePlanStore,
      authenticate: (req, _res, next) => {
        const id = req.headers["x-test-user"];
        if (id) req.user = { id, sub: id };
        next();
      },
      env: {},
    })
  );
  app.use(errorHandler);
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${srv.address().port}`;
  calls = [];
  const start = await fetch(`${base}/projects/p1/start`, { method: "POST", headers: { "content-type": "application/json", "x-test-user": "pm1" }, body: "{}" });
  assert.equal(start.status, 503);
  assert.equal(calls.length, 0, "engine must not be called");
  const status = await fetch(`${base}/status`, { headers: { "x-test-user": "pm1" } });
  assert.notEqual(status.status, 503);
  await new Promise((resolve) => srv.close(resolve));
});

test("test message: staff only, goes to the signed-in person, once every 30 seconds", async () => {
  assert.equal((await call("client1", "POST", "/test-message", {})).status, 403);
  assert.equal((await call(null, "POST", "/test-message", {})).status, 401);
  const res = await call("pm2", "POST", "/test-message", {});
  assert.equal(res.status, 200);
  const sent = calls.find((c) => c.name === "sendTest");
  assert.equal(sent.args[0].user.id, "pm2");
  assert.deepEqual(res.json.data.deliveries.map((d) => [d.channel, d.ok]), [["WHATSAPP", true], ["EMAIL", true]]);
  assert.equal(res.json.data.whatsappDryRun, false);
  assert.equal((await call("pm2", "POST", "/test-message", {})).status, 429);
});

test("startable: staff only, scoped (project manager: own projects, admin: all), with the auto-start flag", async () => {
  assert.equal((await call("client1", "GET", "/startable")).status, 403);
  const pm = await call("pm1", "GET", "/startable");
  assert.equal(pm.status, 200);
  assert.equal(pm.json.data.autoStart, false, "AI_PM_AUTO_START is not set in this test server");
  assert.equal(pm.json.data.projects[0].projectId, "p9");
  assert.deepEqual(calls[0], { name: "listStartable", args: [{ managerId: "pm1" }] });
  calls = [];
  await call("admin1", "GET", "/startable");
  assert.deepEqual(calls[0], { name: "listStartable", args: [{ managerId: null }] });
  const status = await call("pm1", "GET", "/status");
  assert.equal(status.json.data.autoStart, false);
});

test("start-all: starts the waiting projects in the background for the person who pressed it", async () => {
  assert.equal((await call("client1", "POST", "/start-all", {})).status, 403);
  assert.equal((await call("pm1", "POST", "/start-all", { clientMessageMode: "SOMETIMES" })).status, 400);
  calls = [];
  const res = await call("pm1", "POST", "/start-all", { clientMessageMode: "AUTO" });
  assert.equal(res.status, 202);
  assert.deepEqual(res.json.data, { waiting: 1, starting: 1 });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const auto = calls.find((entry) => entry.name === "autoStart");
  assert.deepEqual(auto.args[0], { limit: 50, managerId: "pm1", userId: "pm1", clientMessageMode: "AUTO" });

  calls = [];
  await call("admin1", "POST", "/start-all", {});
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(calls.find((entry) => entry.name === "autoStart").args[0], { limit: 50, managerId: null, userId: "admin1", clientMessageMode: "DRAFT" });

  startable = [];
  calls = [];
  const none = await call("admin1", "POST", "/start-all", {});
  assert.equal(none.status, 200);
  assert.deepEqual(none.json.data, { waiting: 0, starting: 0 });
  assert.ok(!calls.some((entry) => entry.name === "autoStart"), "nothing to start");
});
