// The AI page's counts use the same meaning as every PM page (project-health.js): drafts = DRAFT rows only;
// BLOCKED and FAILED rows are their own "failed or blocked" count; open decisions = OPEN escalations.
// Express on an ephemeral loopback port with a fake prisma: no database, no messages.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createAiPmRouter } from "../router.js";
import { errorHandler } from "../../../middlewares/error-handler.js";

const DATA = {
  user: [
    { id: "pm1", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE" },
    { id: "admin1", role: "ADMIN", roles: [], status: "ACTIVE" },
  ],
  project: [
    { id: "p1", title: "Website", status: "IN_PROGRESS", managerId: "pm1", ownerId: "c1" },
    { id: "p2", title: "SEO", status: "IN_PROGRESS", managerId: "pm2", ownerId: "c2" },
  ],
  aiPmProject: [
    { id: "a1", projectId: "p1", humanPmId: "pm1", status: "ACTIVE" },
    { id: "a2", projectId: "p2", humanPmId: "pm2", status: "ACTIVE" },
  ],
  aiPmTask: [],
  aiPmOutbox: [
    { id: "o1", aiProjectId: "a1", status: "DRAFT" },
    { id: "o2", aiProjectId: "a1", status: "BLOCKED" },
    { id: "o3", aiProjectId: "a1", status: "FAILED" },
    { id: "o4", aiProjectId: "a1", status: "SENT" },
    { id: "o5", aiProjectId: "a2", status: "FAILED" },
  ],
  aiPmEscalation: [
    { id: "e1", aiProjectId: "a1", status: "OPEN" },
    { id: "e2", aiProjectId: "a1", status: "RESOLVED" },
    { id: "e3", aiProjectId: "a2", status: "OPEN" },
  ],
};

const isObject = (value) => value && typeof value === "object" && !Array.isArray(value);
const fakePrisma = () => {
  const withRelations = (table, row) => {
    const out = { ...row };
    if (table === "aiPmProject") out.project = DATA.project.find((project) => project.id === row.projectId) || null;
    if ("aiProjectId" in row) out.aiProject = withRelations("aiPmProject", DATA.aiPmProject.find((entry) => entry.id === row.aiProjectId));
    return out;
  };
  const matches = (row, where = {}) =>
    Object.entries(where).every(([key, value]) => {
      if (key === "OR") return value.some((part) => matches(row, part));
      if (isObject(value) && "in" in value) return value.in.includes(row[key]);
      if (isObject(value)) return row[key] ? matches(row[key], value) : false;
      return row[key] === value;
    });
  const rows = (table, where) => DATA[table].map((row) => withRelations(table, row)).filter((row) => matches(row, where));
  const model = (table) => ({
    findUnique: async ({ where }) => rows(table, where)[0] || null,
    findMany: async ({ where = {} } = {}) => rows(table, where),
    count: async ({ where = {} } = {}) => rows(table, where).length,
    groupBy: async ({ by, where = {} }) => {
      const groups = new Map();
      for (const row of rows(table, where)) {
        const key = by.map((field) => row[field]).join("|");
        if (!groups.has(key)) groups.set(key, { ...Object.fromEntries(by.map((field) => [field, row[field]])), _count: { _all: 0 } });
        groups.get(key)._count._all += 1;
      }
      return [...groups.values()];
    },
  });
  return Object.fromEntries(Object.keys(DATA).map((table) => [table, model(table)]));
};

let server;
let baseUrl;

before(async () => {
  const app = express();
  app.use(express.json());
  app.use(
    "/api/ai-pm",
    createAiPmRouter({
      prisma: () => fakePrisma(),
      getEngine: () => ({}),
      getSopLibrary: () => ({}),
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

const get = async (user, path) => {
  const response = await fetch(`${baseUrl}${path}`, { headers: { "x-test-user": user } });
  return { status: response.status, json: await response.json() };
};

test("status: drafts are DRAFT only; BLOCKED and FAILED are counted apart; decisions are OPEN escalations", async () => {
  const pm = await get("pm1", "/status");
  assert.equal(pm.status, 200);
  assert.equal(pm.json.data.counts.draftsWaiting, 1);
  assert.equal(pm.json.data.counts.openEscalations, 1);
  assert.equal(pm.json.data.failedOrBlocked, 2);
  const admin = await get("admin1", "/status");
  assert.equal(admin.json.data.counts.draftsWaiting, 1);
  assert.equal(admin.json.data.counts.openEscalations, 2);
  assert.equal(admin.json.data.failedOrBlocked, 3);
});

test("project list: each row's drafts are DRAFT only, with failedOrBlocked beside them", async () => {
  const pm = await get("pm1", "/projects");
  assert.equal(pm.status, 200);
  assert.equal(pm.json.data.length, 1);
  assert.equal(pm.json.data[0].counts.draftsWaiting, 1);
  assert.equal(pm.json.data[0].counts.openEscalations, 1);
  assert.equal(pm.json.data[0].failedOrBlocked, 2);
});
