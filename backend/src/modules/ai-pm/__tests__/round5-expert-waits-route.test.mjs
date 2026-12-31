// Round 5 (P4): GET /api/ai-pm/expert/projects/:projectId/client-waits, for the expert's project page
// ("Waiting for the client" next to the SOP steps). Only the project's hired expert; no money; no AI PM → empty.
// A fake prisma and a local server on a free port: no database, no network beyond 127.0.0.1.
// Run from backend/: node --test src/modules/ai-pm/__tests__/round5-expert-waits-route.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createAiPmRouter } from "../router.js";
import { errorHandler } from "../../../middlewares/error-handler.js";

const data = {
  aiPmProject: [{ id: "ai1", projectId: "p1", freelancerId: "free1", settings: { clientInputs: { "t:t1": { id: "t:t1", status: "OPEN", label: "Logo and photos", dueAt: "2027-01-06T12:30:00.000Z" } } } }],
  aiPmTask: [
    { id: "t1", aiProjectId: "ai1", sopTaskKey: "1-w3", title: "Gather required content", order: 3, status: "BLOCKED", waitingOn: "CLIENT", dueDate: null, isChangeRequest: false, budget: 5000 },
    { id: "t2", aiProjectId: "ai1", sopTaskKey: "1-w4", title: "Finalize the plan", order: 4, status: "TODO", waitingOn: "FREELANCER", dueDate: null, isChangeRequest: false },
  ],
};
const matches = (row, where = {}) => Object.entries(where).every(([key, value]) => row[key] === value);
const fakePrisma = {
  aiPmProject: { findUnique: async ({ where }) => data.aiPmProject.find((row) => matches(row, where)) || null },
  aiPmTask: { findMany: async ({ where }) => data.aiPmTask.filter((row) => matches(row, where)) },
};

let server;
let baseUrl;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use(
    "/api/ai-pm",
    createAiPmRouter({
      prisma: () => fakePrisma,
      getEngine: () => ({}),
      getSopLibrary: () => ({}),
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

const get = async (user, path) => {
  const response = await fetch(`${baseUrl}${path}`, { headers: user ? { "x-test-user": user } : {} });
  return { status: response.status, json: await response.json().catch(() => null) };
};

test("client waits: the hired expert sees the steps waiting for the client", async () => {
  const { status, json } = await get("free1", "/expert/projects/p1/client-waits");
  assert.equal(status, 200);
  assert.deepEqual(json.data, { items: [{ key: "1-w3", state: "waiting", label: "Logo and photos", dueDate: "2027-01-06T12:30:00.000Z" }] });
  assert.doesNotMatch(JSON.stringify(json), /budget|5000/i, "never money");
});

test("client waits: anyone else gets not found; signed out gets 401; no AI PM gives an empty list", async () => {
  assert.equal((await get("other", "/expert/projects/p1/client-waits")).status, 404);
  assert.equal((await get(null, "/expert/projects/p1/client-waits")).status, 401);
  const none = await get("free1", "/expert/projects/p2/client-waits");
  assert.equal(none.status, 200);
  assert.deepEqual(none.json.data, { items: [] });
  assert.equal((await get("free1", "/expert/projects/bad%20id!/client-waits")).status, 400);
});
