// PM powers: pause / resume a whole project (project.controller.js pauseProject, resumeProject) and who
// may read a project (getProject). No database, no network: lib/prisma.js, lib/notification-util.js,
// lib/freelancer-open-to-work.js and modules/ai-pm/index.js are replaced in-process
// (module.registerHooks) by fakes, so the real handlers run against an in-memory store.
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

const srcHref = new URL("../../", import.meta.url).href; // backend/src/
const STUBS = {
  "lib/prisma.js": `
    export const prisma = new Proxy({}, { get: (_t, key) => globalThis.__pmPowersPause?.db?.[key] });
    export const Prisma = { PrismaClientKnownRequestError: class PrismaClientKnownRequestError extends Error {}, TransactionIsolationLevel: { Serializable: "Serializable" } };
    export const prismaInitError = null;`,
  "lib/notification-util.js": `
    export const sendNotificationToUser = async (userId, payload) => { globalThis.__pmPowersPause?.notes.push({ userId, payload }); return true; };
    export const sendNotificationToUsers = async () => true;`,
  "lib/freelancer-open-to-work.js": `
    export const NON_ACTIVE_PROJECT_STATUSES = ["COMPLETED", "PAUSED", "DRAFT"];
    export const OPEN_TO_WORK_MIN_ACTIVE_PROJECT_COUNT = 5;
    export const collectActiveProjectCounts = async () => new Map();
    export const syncFreelancerOpenToWorkStatus = async (id) => { globalThis.__pmPowersPause?.synced.push(id); return null; };
    export const reconcileFreelancerOpenToWorkStatuses = async () => null;`,
  "modules/ai-pm/index.js": `
    export const getAiPm = () => globalThis.__pmPowersPause?.engine;
    export const isAiPmEnabled = () => String(process.env.AI_PM_ENABLED || "").trim().toLowerCase() === "true";`,
};
nodeModule.registerHooks({
  load(url, context, nextLoad) {
    if (url.startsWith(srcHref)) {
      const rel = url.slice(srcHref.length);
      if (STUBS[rel]) return { format: "module", source: STUBS[rel], shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const projects = await import(new URL("controllers/project.controller.js", srcHref).href);
const { pauseProject, resumeProject, getProject, canViewProject, derivePausedProjectResumeStatus } = projects;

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

// ------------------------------------------------------------------ fake store
const USERS = {
  admin: { id: "admin", role: "ADMIN", roles: [], fullName: "Admin", status: "ACTIVE" },
  subadmin: { id: "subadmin", role: "SUBADMIN", roles: [], fullName: "Sub", status: "ACTIVE" },
  multi: { id: "multi", role: "CLIENT", roles: ["CLIENT", "SUBADMIN"], fullName: "Two roles", status: "ACTIVE" },
  pm_a: { id: "pm_a", role: "PROJECT_MANAGER", roles: [], fullName: "PM A", status: "ACTIVE" },
  pm_b: { id: "pm_b", role: "PROJECT_MANAGER", roles: [], fullName: "PM B", status: "ACTIVE" },
  client_1: { id: "client_1", role: "CLIENT", roles: [], fullName: "Client One", status: "ACTIVE" },
  client_2: { id: "client_2", role: "CLIENT", roles: [], fullName: "Client Two", status: "ACTIVE" },
  fl_1: { id: "fl_1", role: "FREELANCER", roles: [], fullName: "Expert One", status: "ACTIVE" },
  fl_2: { id: "fl_2", role: "FREELANCER", roles: [], fullName: "Expert Two", status: "ACTIVE" },
  fl_3: { id: "fl_3", role: "FREELANCER", roles: [], fullName: "Expert Three", status: "ACTIVE" },
  fl_4: { id: "fl_4", role: "FREELANCER", roles: [], fullName: "Expert Four", status: "ACTIVE" },
};

const statusMatches = (row, filter) => {
  if (filter === undefined) return true;
  if (typeof filter === "string") return row.status === filter;
  if (Array.isArray(filter?.in)) return filter.in.includes(row.status);
  return true;
};

const makeWorld = ({ project = {}, aiPm = null, audits = [], runLogs = [] } = {}) => {
  const state = {
    project: {
      id: "p1",
      title: "Shop site",
      description: "A shop",
      ownerId: "client_1",
      managerId: "pm_a",
      status: "IN_PROGRESS",
      budget: 10000,
      spent: 2000,
      paymentPlanVersion: "v1",
      paymentPlan: null,
      customSop: null,
      verifiedTasks: [],
      completedTasks: [],
      createdAt: new Date("2026-12-01T00:00:00Z"),
      updatedAt: new Date("2026-12-20T00:00:00Z"),
      proposals: [
        { id: "prop_1", freelancerId: "fl_1", status: "ACCEPTED", amount: 10000, coverLetter: "Hi", createdAt: new Date("2026-12-02") },
        { id: "prop_2", freelancerId: "fl_2", status: "PENDING", amount: 9000, coverLetter: "", createdAt: new Date("2026-12-03") },
        { id: "prop_3", freelancerId: "fl_3", status: "REJECTED", amount: 8000, coverLetter: "", createdAt: new Date("2026-12-04") },
      ],
      ...project,
    },
    aiPm: aiPm ? { ...aiPm } : null,
    audits: audits.map((row) => structuredClone(row)),
    runLogs: runLogs.map((row) => structuredClone(row)),
    chat: [],
    conversations: [],
    notes: [],
    synced: [],
    engine: null,
    engineCalls: [],
  };
  const row = () => {
    const { proposals, ...rest } = structuredClone(state.project);
    return { rest, proposals };
  };
  const db = {
    user: { findUnique: async ({ where }) => (USERS[where.id] ? { ...USERS[where.id] } : null) },
    project: {
      findUnique: async ({ where, include, select }) => {
        if (where.id !== state.project.id) return null;
        const { rest, proposals } = row();
        const proposalArgs = include?.proposals ?? select?.proposals;
        const pickedProposals = proposalArgs
          ? proposals
              .filter((proposal) => statusMatches(proposal, proposalArgs.where?.status))
              .map((proposal) => ({ ...proposal, freelancer: USERS[proposal.freelancerId] || null }))
          : undefined;
        if (select) {
          const out = {};
          for (const key of Object.keys(select)) out[key] = key === "proposals" ? pickedProposals : rest[key];
          return out;
        }
        if (include) {
          return {
            ...rest,
            proposals: pickedProposals || [],
            ...(include.owner ? { owner: USERS[rest.ownerId] || null } : {}),
            ...(include.manager ? { manager: USERS[rest.managerId] || null } : {}),
            ...(include.disputes ? { disputes: [] } : {}),
            ...(include._count ? { _count: { proposals: proposals.length } } : {}),
          };
        }
        return rest;
      },
      updateMany: async ({ where, data }) => {
        if (where.id !== state.project.id || (where.status && where.status !== state.project.status)) return { count: 0 };
        Object.assign(state.project, data);
        return { count: 1 };
      },
    },
    aiPmProject: {
      findUnique: async ({ where }) => (state.aiPm && where.projectId === state.project.id ? { id: state.aiPm.id, status: state.aiPm.status } : null),
      updateMany: async ({ where, data }) => {
        if (!state.aiPm || where.id !== state.aiPm.id || where.status !== state.aiPm.status) return { count: 0 };
        Object.assign(state.aiPm, data);
        return { count: 1 };
      },
    },
    aiPmRunLog: {
      create: async ({ data }) => {
        state.runLogs.push(structuredClone(data));
        return data;
      },
      findFirst: async ({ where }) =>
        state.runLogs.find(
          (log) =>
            log.aiProjectId === where.aiProjectId &&
            log.kind === where.kind &&
            new Date(log.startedAt) > where.startedAt.gt &&
            where.OR.some((entry) => String(log.trigger || "").startsWith(entry.trigger.startsWith))
        ) || null,
    },
    engagementAdminAuditLog: {
      create: async ({ data }) => {
        const entry = { id: `audit${state.audits.length + 1}`, createdAt: new Date(Date.now() + state.audits.length), ...structuredClone(data) };
        state.audits.push(entry);
        return entry;
      },
      findFirst: async ({ where }) =>
        [...state.audits]
          .filter((entry) => entry.entityType === where.entityType && entry.entityId === where.entityId && where.action.in.includes(entry.action))
          .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0] || null,
    },
    chatConversation: {
      findFirst: async ({ where }) => state.conversations.find((entry) => entry.service === where.service) || null,
      create: async ({ data }) => {
        const entry = { id: `conv${state.conversations.length + 1}`, ...data };
        state.conversations.push(entry);
        return entry;
      },
      update: async () => ({}),
    },
    chatMessage: {
      create: async ({ data }) => {
        const entry = { id: `msg${state.chat.length + 1}`, createdAt: new Date(), ...data };
        state.chat.push(entry);
        return entry;
      },
    },
    review: { findFirst: async () => null },
  };
  state.db = db;
  globalThis.__pmPowersPause = state;
  return state;
};

let savedAiPmEnabled;
beforeEach(() => {
  savedAiPmEnabled = process.env.AI_PM_ENABLED;
  delete process.env.AI_PM_ENABLED;
});
afterEach(() => {
  if (savedAiPmEnabled === undefined) delete process.env.AI_PM_ENABLED;
  else process.env.AI_PM_ENABLED = savedAiPmEnabled;
  delete globalThis.__pmPowersPause;
});

const pause = (userId, body = {}) => invoke(pauseProject, { user: { sub: userId }, params: { id: "p1" }, body });
const resume = (userId, body = {}) => invoke(resumeProject, { user: { sub: userId }, params: { id: "p1" }, body });

// ------------------------------------------------------------------ pause

test("pause: status PAUSED, AI PM paused with a MANUAL run-log entry, history kept, client and expert told", async () => {
  const state = makeWorld({ aiPm: { id: "ai1", status: "ACTIVE" } });
  const res = await pause("pm_a", { reason: "Client is travelling" });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));

  assert.equal(state.project.status, "PAUSED");
  assert.equal(res.body.data.status, "PAUSED");
  assert.equal(res.body.message, "Project has been paused. The AI project manager is paused too.");
  assert.deepEqual(res.body.aiPm, { present: true, paused: true, status: "PAUSED" });

  assert.equal(state.aiPm.status, "PAUSED");
  assert.equal(state.runLogs.length, 1);
  assert.equal(state.runLogs[0].kind, "MANUAL");
  assert.equal(state.runLogs[0].trigger, "pause:pm_a");
  assert.equal(state.runLogs[0].changes[0].set.status, "PAUSED");

  assert.equal(state.audits.length, 1);
  const audit = state.audits[0];
  assert.equal(audit.action, "PROJECT_PAUSED");
  assert.equal(audit.entityType, "PROJECT");
  assert.equal(audit.entityId, "p1");
  assert.equal(audit.adminId, "pm_a");
  assert.deepEqual(audit.oldValue, { status: "IN_PROGRESS", aiPmStatus: "ACTIVE" });
  assert.equal(audit.newValue.aiPmPaused, true);
  assert.equal(audit.newValue.aiProjectId, "ai1");
  assert.equal(audit.reason, "Paused. Reason: Client is travelling");

  assert.equal(state.chat.length, 1);
  assert.equal(state.chat[0].content, "This project is paused for now. Reason: Client is travelling. We'll let you know when it continues.");
  assert.equal(state.chat[0].senderRole, "PROJECT_MANAGER");
  assert.deepEqual(state.notes.map((note) => note.userId).sort(), ["client_1", "fl_1"]);
  assert.deepEqual(res.body.notified.notified, { client: true, freelancer: true });
  assert.deepEqual(state.synced, ["fl_1"]);
});

test("pause without a reason and without an AI PM", async () => {
  const state = makeWorld();
  const res = await pause("admin");
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.message, "Project has been paused.");
  assert.deepEqual(res.body.aiPm, { present: false, paused: false, status: null });
  assert.equal(state.chat[0].content, "This project is paused for now. We'll let you know when it continues.");
});

test("pause: an AI PM that was not running is left as it is", async () => {
  const state = makeWorld({ aiPm: { id: "ai1", status: "DELIVERED" } });
  const res = await pause("pm_a");
  assert.equal(res.statusCode, 200);
  assert.equal(state.aiPm.status, "DELIVERED");
  assert.equal(state.runLogs.length, 0);
  assert.equal(state.audits[0].newValue.aiPmPaused, false);
});

test("pause is refused: already paused, completed, reason too long, other PM, client", async () => {
  let state = makeWorld({ project: { status: "PAUSED" } });
  let res = await pause("pm_a");
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.message, "This project is already paused.");

  state = makeWorld({ project: { status: "COMPLETED" } });
  res = await pause("pm_a");
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /completed/);
  assert.equal(state.project.status, "COMPLETED");

  state = makeWorld();
  res = await pause("pm_a", { reason: "x".repeat(301) });
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /300/);
  res = await pause("pm_a", { reason: 42 });
  assert.equal(res.statusCode, 400);

  for (const userId of ["pm_b", "client_1", "fl_1"]) {
    res = await pause(userId);
    assert.equal(res.statusCode, 403, userId);
  }
  assert.equal(state.project.status, "IN_PROGRESS");
  assert.equal(state.chat.length, 0);
  assert.equal(state.audits.length, 0);
});

// ------------------------------------------------------------------ resume

test("resume: back to the recorded status; the AI PM this pause paused runs again", async () => {
  const state = makeWorld({ project: { status: "AWAITING_PAYMENT", spent: 0 }, aiPm: { id: "ai1", status: "ACTIVE" } });
  assert.equal((await pause("pm_a")).statusCode, 200);
  const res = await resume("pm_a", { reason: "Client is back" });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));

  assert.equal(state.project.status, "AWAITING_PAYMENT", "the status before the pause, not IN_PROGRESS");
  assert.deepEqual(res.body.status, { from: "PAUSED", to: "AWAITING_PAYMENT", source: "recorded" });
  assert.equal(res.body.message, "Project has been resumed. The AI project manager is running again.");
  assert.deepEqual(res.body.aiPm, { present: true, resumed: true, status: "ACTIVE" });
  assert.equal(state.aiPm.status, "ACTIVE");
  assert.equal(state.runLogs.at(-1).trigger, "resume:pm_a");

  assert.equal(state.audits.at(-1).action, "PROJECT_RESUMED");
  assert.deepEqual(state.audits.at(-1).oldValue, { status: "PAUSED" });
  assert.equal(state.audits.at(-1).newValue.status, "AWAITING_PAYMENT");
  assert.equal(state.chat.at(-1).content, "This project is moving again. Client is back.");
  assert.equal(state.notes.length, 4, "client and expert told on pause and on resume");
});

test("resume is refused when the project is not paused", async () => {
  const state = makeWorld();
  const res = await resume("pm_a");
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.message, "This project is not paused, so there is nothing to resume.");
  assert.equal(state.project.status, "IN_PROGRESS");
  assert.equal((await resume("pm_b")).statusCode, 403);
});

test("resume: an AI PM someone paused or resumed by hand during the pause stays as it is", async () => {
  const state = makeWorld({ aiPm: { id: "ai1", status: "ACTIVE" } });
  await pause("pm_a");
  // Someone resumed and paused it again in AI PM Control.
  state.runLogs.push({ aiProjectId: "ai1", kind: "MANUAL", trigger: "pause:admin", startedAt: new Date(Date.now() + 60_000) });
  const res = await resume("pm_a");
  assert.equal(res.statusCode, 200);
  assert.equal(state.aiPm.status, "PAUSED");
  assert.equal(res.body.aiPm.resumed, false);
  assert.match(res.body.message, /stays paused/);
});

test("resume: an AI PM that was already paused before the project pause stays paused", async () => {
  const state = makeWorld({ aiPm: { id: "ai1", status: "PAUSED" } });
  await pause("pm_a");
  assert.equal(state.audits[0].newValue.aiPmPaused, false);
  const res = await resume("pm_a");
  assert.equal(res.statusCode, 200);
  assert.equal(state.aiPm.status, "PAUSED");
  assert.equal(state.runLogs.length, 0);
});

test("resume without a pause record: derived from payments and the hire", async () => {
  let state = makeWorld({ project: { status: "PAUSED", spent: 2000 } });
  let res = await resume("pm_a");
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.status, { from: "PAUSED", to: "IN_PROGRESS", source: "derived" });

  state = makeWorld({ project: { status: "PAUSED", spent: 0 } });
  res = await resume("pm_a");
  assert.equal(state.project.status, "AWAITING_PAYMENT", "hired but unpaid never becomes IN_PROGRESS");

  state = makeWorld({ project: { status: "PAUSED", spent: 0, proposals: [] } });
  res = await resume("pm_a");
  assert.equal(state.project.status, "OPEN");

  // A resume entry after the last pause means that pause is over: derive again.
  state = makeWorld({
    project: { status: "PAUSED", spent: 0 },
    audits: [
      { entityType: "PROJECT", entityId: "p1", action: "PROJECT_PAUSED", oldValue: { status: "IN_PROGRESS" }, newValue: {}, createdAt: new Date("2026-12-10") },
      { entityType: "PROJECT", entityId: "p1", action: "PROJECT_RESUMED", oldValue: { status: "PAUSED" }, newValue: {}, createdAt: new Date("2026-12-11") },
    ],
  });
  res = await resume("pm_a");
  assert.equal(state.project.status, "AWAITING_PAYMENT");
});

test("derivePausedProjectResumeStatus", () => {
  assert.equal(derivePausedProjectResumeStatus({ spent: 1, proposals: [] }), "IN_PROGRESS");
  assert.equal(derivePausedProjectResumeStatus({ spent: 0, proposals: [{ status: "ACCEPTED", coverLetter: "Assigned by Subadmin" }] }), "IN_PROGRESS");
  assert.equal(derivePausedProjectResumeStatus({ spent: 0, proposals: [{ status: "ACCEPTED" }] }), "AWAITING_PAYMENT");
  assert.equal(derivePausedProjectResumeStatus({ spent: 0, proposals: [{ status: "PENDING" }] }), "OPEN");
});

test("with the AI PM engine on, pause and resume go through the engine", async () => {
  process.env.AI_PM_ENABLED = "true";
  const state = makeWorld({ aiPm: { id: "ai1", status: "ACTIVE" } });
  state.engine = {
    pause: async (aiProjectId, { userId }) => {
      state.engineCalls.push(["pause", aiProjectId, userId]);
      state.aiPm.status = "PAUSED";
    },
    resume: async (aiProjectId, { userId }) => {
      state.engineCalls.push(["resume", aiProjectId, userId]);
      state.aiPm.status = "ACTIVE";
    },
  };
  assert.equal((await pause("pm_a")).statusCode, 200);
  const res = await resume("pm_a");
  assert.equal(res.statusCode, 200);
  assert.deepEqual(state.engineCalls, [
    ["pause", "ai1", "pm_a"],
    ["resume", "ai1", "pm_a"],
  ]);
  assert.equal(state.runLogs.length, 0, "the engine writes its own run log");
  assert.equal(res.body.aiPm.resumed, true);
});

// ------------------------------------------------------------------ getProject access

const read = (userId, id = "p1") => invoke(getProject, { user: { sub: userId }, params: { id } });

test("getProject: the project's people and Admin / Subadmin may read it; everyone else gets 404", async () => {
  makeWorld();
  for (const userId of ["client_1", "fl_1", "fl_2", "fl_3", "pm_a", "admin", "subadmin", "multi"]) {
    const res = await read(userId);
    assert.equal(res.statusCode, 200, `${userId}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.data.id, "p1");
  }
  for (const userId of ["client_2", "fl_4", "pm_b"]) {
    const res = await read(userId);
    assert.equal(res.statusCode, 404, userId);
    assert.equal(res.body.message, "Project not found");
  }
  assert.equal((await read("admin", "missing")).statusCode, 404);
  assert.equal((await read(null)).statusCode, 401);
});

test("canViewProject", () => {
  const project = { ownerId: "c", managerId: "m", proposals: [{ freelancerId: "f", status: "REJECTED" }] };
  assert.equal(canViewProject(project, { userId: "c", user: { role: "CLIENT" } }), true);
  assert.equal(canViewProject(project, { userId: "m", user: { role: "PROJECT_MANAGER" } }), true);
  assert.equal(canViewProject(project, { userId: "f", user: { role: "FREELANCER" } }), true);
  assert.equal(canViewProject(project, { userId: "x", user: { role: "FREELANCER", roles: ["subadmin"] } }), true);
  assert.equal(canViewProject(project, { userId: "x", user: { role: "PROJECT_MANAGER" } }), false);
  assert.equal(canViewProject(project, { userId: "", user: { role: "ADMIN" } }), false);
  assert.equal(canViewProject(null, { userId: "c" }), false);
});
