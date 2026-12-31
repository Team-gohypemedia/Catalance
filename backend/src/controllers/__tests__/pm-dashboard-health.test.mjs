// The old PM numbers now come from the shared project health: GET /pm/dashboard/summary (Overview) and
// GET /pm/projects (the projects list). Progress = done tasks / all tasks; open issues = unresolved disputes
// + open AI decisions (the AI page's "need your decision"); the lead (admin) sees every project. Fake prisma.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";

import { __resetPmModuleDepsForTests, __setPmModuleDepsForTests, getPmDashboardSummary } from "../pm.module.controller.js";
import { createGetAssignedProjects } from "../pm.controller.js";

const NOW = new Date("2026-12-31T06:30:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (days) => new Date(NOW.getTime() - days * DAY);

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
  admin1: { id: "admin1", role: "ADMIN", roles: [] },
  pm1: { id: "pm1", role: "PROJECT_MANAGER", roles: [] },
  pm2: { id: "pm2", role: "PROJECT_MANAGER", roles: [] },
};

const tasks24 = Array.from({ length: 24 }, (_, index) => ({ id: `t${index + 1}`, phase: String(Math.floor(index / 6) + 1), title: `Task ${index + 1}` }));
const done12 = tasks24.slice(0, 12).map((task) => `${task.phase}-${task.id}`);

const base = (project) => ({
  timeline: null,
  completedTasks: [],
  verifiedTasks: [],
  customSop: { phases: [{ id: "1" }, { id: "2" }], tasks: [{ id: "a", phase: "2", title: "Work" }] },
  createdAt: ago(60),
  updatedAt: ago(1),
  owner: { id: project.ownerId, fullName: "Client" },
  manager: { id: project.managerId, fullName: "PM" },
  proposals: [{ id: `pr-${project.id}`, status: "ACCEPTED", freelancerId: "e1", updatedAt: ago(50), freelancer: { id: "e1", fullName: "Ravi", avatar: null } }],
  milestoneApprovals: [],
  disputes: [],
  aiPm: null,
  ...project,
});

const PROJECTS = [
  // Royal Optics: 12 of 24 tasks done (the Overview used to show 0% from the milestones).
  base({ id: "royal", title: "Royal Optics", status: "IN_PROGRESS", ownerId: "c1", managerId: "pm1", customSop: { phases: [{ id: "1" }, { id: "2" }, { id: "3" }, { id: "4" }], tasks: tasks24 }, completedTasks: done12, verifiedTasks: done12, disputes: [{ id: "d1", status: "IN_PROGRESS" }, { id: "d2", status: "RESOLVED" }] }),
  base({ id: "ai", title: "AI run shop", status: "IN_PROGRESS", ownerId: "c2", managerId: "pm1", aiPm: { id: "ai1", status: "ACTIVE", humanPmId: "pm1", freelancerId: "e1", takeoverById: null, startDate: ago(40), endDate: null } }),
  base({ id: "done", title: "Old finished one", status: "COMPLETED", ownerId: "c3", managerId: "pm1", aiPm: { id: "ai2", status: "DELIVERED", humanPmId: "pm1", freelancerId: "e1", takeoverById: null, startDate: ago(90), endDate: null } }),
  base({ id: "other", title: "Other PM's project", status: "IN_PROGRESS", ownerId: "c4", managerId: "pm2" }),
];

const ESCALATIONS = [
  { id: "x1", aiProjectId: "ai1", type: "SCOPE_CHANGE", title: "A", whatHappened: "", triedSoFar: null, decisionNeeded: "", createdAt: ago(1) },
  { id: "x2", aiProjectId: "ai1", type: "MONEY", title: "B", whatHappened: "", triedSoFar: null, decisionNeeded: "", createdAt: ago(2) },
  { id: "x3", aiProjectId: "ai2", type: "OTHER", title: "C", whatHappened: "", triedSoFar: null, decisionNeeded: "", createdAt: ago(20) },
];

const matchStatus = (cond, value) => !cond || (cond.in ? cond.in.includes(value) : cond.notIn ? !cond.notIn.includes(value) : cond === value);
const filterProjects = (where = {}) =>
  PROJECTS.filter(
    (project) =>
      (!where.managerId || project.managerId === where.managerId) &&
      matchStatus(where.status, project.status) &&
      (!where.id || where.id.in.includes(project.id))
  );

const makeDb = () => {
  const calls = [];
  return {
    calls,
    db: {
      user: { findUnique: async ({ where }) => USERS[where.id] || null, findMany: async () => [] },
      project: {
        findMany: async (args) => {
          calls.push({ name: "project.findMany", where: args.where });
          const rows = filterProjects(args.where);
          return args.take ? rows.slice(0, args.take) : rows;
        },
        count: async ({ where }) => filterProjects(where).length,
      },
      appointment: {
        findMany: async (args) => {
          calls.push({ name: "appointment.findMany", where: args.where });
          return [];
        },
      },
      chatConversation: { findMany: async () => [{ id: "conv-royal", service: "CHAT:royal:c1:e1" }] },
      chatMessage: {
        groupBy: async ({ by, where }) => {
          if (by.length > 1) return [];
          if (where.readAt === null) return [{ conversationId: "conv-royal", _count: { _all: 2 } }];
          return [{ conversationId: "conv-royal", _count: { _all: 7 }, _max: { createdAt: ago(1) } }];
        },
        findMany: async () => [{ conversationId: "conv-royal", senderId: "c1", senderName: "Meera", senderRole: "CLIENT", createdAt: ago(1) }],
      },
      notification: { findMany: async () => [] },
      aiPmTask: { findMany: async () => [] },
      aiPmPhase: { findMany: async () => [] },
      aiPmEscalation: { findMany: async ({ where }) => ESCALATIONS.filter((row) => where.aiProjectId.in.includes(row.aiProjectId)) },
      aiPmOutbox: { groupBy: async () => [] },
    },
  };
};

afterEach(() => __resetPmModuleDepsForTests());

const summary = async (userId, query = {}) => {
  const world = makeDb();
  __setPmModuleDepsForTests({ prisma: world.db, now: () => NOW });
  const res = await invoke(getPmDashboardSummary, { user: { id: userId }, query });
  return { res, calls: world.calls };
};

test("Overview: open issues = unresolved disputes + open AI decisions, over every project in scope", async () => {
  const { res, calls } = await summary("pm1");
  assert.equal(res.statusCode, 200);
  const { stats, projects, projectCapacity, viewer } = res.body.data;
  // 1 dispute in progress + 3 open AI decisions (2 on the running AI project, 1 left on a finished one),
  // the same 3 the AI page counts as "need your decision".
  assert.deepEqual(stats, { activeProjects: 2, openIssues: 4, openDisputes: 1, decisionsWaiting: 3, unreadMessages: 2, upcomingMeetings: 0 });
  assert.deepEqual(projectCapacity, { used: 2, limit: 10, canTakeMore: true });
  assert.deepEqual(viewer, { isLead: false });
  assert.deepEqual(projects.map((card) => card.id), ["royal", "ai"]);
  const appointmentCall = calls.find((call) => call.name === "appointment.findMany");
  assert.equal(appointmentCall.where.managerId, "pm1");
});

test("Overview cards: progress is done tasks / all tasks (Royal Optics 12 of 24 = 50%), issues from the health", async () => {
  const { res } = await summary("pm1");
  const [royal, ai] = res.body.data.projects;
  assert.equal(royal.milestoneProgress, 50);
  assert.equal(royal.health.progressPercent, 50);
  assert.equal(royal.hasIssue, true);
  assert.deepEqual(royal.openIssues, { disputes: 1, decisions: 0, total: 1 });
  assert.equal(royal.totalMessages, 7);
  assert.equal(royal.unreadMessages, 2);
  assert.equal(royal.lastMessageSender, "Meera");
  assert.equal(royal.status, "Issue Raised", "the old label stays");
  assert.equal(ai.hasIssue, true);
  assert.deepEqual(ai.openIssues, { disputes: 0, decisions: 2, total: 2 });
  assert.equal(ai.status, "In Progress");
});

test("Overview: the lead (admin) sees every project and meeting; ?managerId narrows to one PM", async () => {
  const all = await summary("admin1");
  assert.deepEqual(all.res.body.data.projects.map((card) => card.id), ["royal", "ai", "other"]);
  assert.equal(all.res.body.data.stats.activeProjects, 3);
  assert.deepEqual(all.res.body.data.viewer, { isLead: true });
  assert.equal(all.calls.find((call) => call.name === "appointment.findMany").where.managerId, undefined);
  const narrowed = await summary("admin1", { managerId: "pm2" });
  assert.deepEqual(narrowed.res.body.data.projects.map((card) => card.id), ["other"]);
  assert.equal(narrowed.res.body.data.stats.openIssues, 0);
  const pmTry = await summary("pm2", { managerId: "pm1" });
  assert.deepEqual(pmTry.res.body.data.projects.map((card) => card.id), ["other"], "a PM cannot widen the scope");
});

test("projects list: health and openIssues on every project (old fields kept); the lead sees all", async () => {
  const world = makeDb();
  const handler = createGetAssignedProjects({ db: world.db, now: () => NOW });
  const res = await invoke(handler, { user: { id: "pm1" }, query: {} });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.map((project) => project.id), ["royal", "ai", "done"]);
  const [royal, ai, done] = res.body.data;
  assert.equal(royal.displayStatus, "Issue Raised");
  assert.deepEqual(royal.disputes, [{ id: "d1", status: "IN_PROGRESS" }, { id: "d2", status: "RESOLVED" }]);
  assert.deepEqual(royal.openIssues, { disputes: 1, decisions: 0, total: 1 });
  assert.equal(royal.health.progressPercent, 50);
  assert.deepEqual(ai.openIssues, { disputes: 0, decisions: 2, total: 2 });
  assert.equal(done.health.status, "FINISHED");
  assert.deepEqual(world.calls[0].where, { managerId: "pm1", deletedAt: null });

  const lead = await invoke(createGetAssignedProjects({ db: makeDb().db, now: () => NOW }), { user: { id: "admin1" }, query: {} });
  assert.equal(lead.body.data.length, 4);
  const narrowed = await invoke(createGetAssignedProjects({ db: makeDb().db, now: () => NOW }), { user: { id: "admin1" }, query: { managerId: "pm2" } });
  assert.deepEqual(narrowed.body.data.map((project) => project.id), ["other"]);
});
