// GET /pm/home and GET /pm/projects/:id/health (pm-home.controller.js): scope (the lead sees all, a PM
// their own), filters, counts, sorting, unread, expert load, and one project's health. Fake prisma only.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";

import { __resetPmHomeDepsForTests, __setPmHomeDepsForTests, countHomeEntries, getPmHome, getPmProjectHealth } from "../pm-home.controller.js";

const NOW = new Date("2026-12-31T06:30:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (days, hours = 0) => new Date(NOW.getTime() - days * DAY - hours * 3600 * 1000);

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
  admin1: { id: "admin1", role: "ADMIN", roles: [], fullName: "Lead" },
  pm1: { id: "pm1", role: "PROJECT_MANAGER", roles: [], fullName: "Asha" },
  pm2: { id: "pm2", role: "PROJECT_MANAGER", roles: [], fullName: "Vikram" },
  c1: { id: "c1", role: "CLIENT", roles: [], fullName: "Meera" },
  c2: { id: "c2", role: "CLIENT", roles: [], fullName: "Kabir" },
  e1: { id: "e1", role: "FREELANCER", roles: [], fullName: "Ravi" },
  e2: { id: "e2", role: "FREELANCER", roles: [], fullName: "Neha" },
};

const sop = (tasks) => ({ phases: [{ id: "1" }, { id: "2" }, { id: "3" }, { id: "4" }], tasks });
const person = (id) => ({ id, fullName: USERS[id].fullName });
const hired = (projectId, expertId, at) => [
  { id: `pr-${projectId}`, status: "ACCEPTED", freelancerId: expertId, updatedAt: at, freelancer: person(expertId) },
];

const PROJECTS = [
  {
    id: "p1",
    title: "Hello kitty website",
    status: "IN_PROGRESS",
    ownerId: "c1",
    managerId: "pm1",
    customSop: sop([
      { id: "a", phase: "1", title: "Send logo", assignedRole: "CLIENT" },
      { id: "b", phase: "1", title: "Send photos", assignedRole: "CLIENT" },
    ]),
    completedTasks: [],
    verifiedTasks: [],
    createdAt: ago(130),
    updatedAt: ago(127),
    proposals: hired("p1", "e1", ago(127)),
    disputes: [],
    aiPm: null,
  },
  {
    id: "p2",
    title: "Shop website",
    status: "IN_PROGRESS",
    ownerId: "c2",
    managerId: "pm1",
    customSop: sop([{ id: "a", phase: "2", title: "Build homepage", timeline: "2026-12-20" }]),
    completedTasks: [],
    verifiedTasks: [],
    createdAt: ago(40),
    updatedAt: ago(1),
    proposals: hired("p2", "e2", ago(30)),
    disputes: [{ id: "d1", status: "OPEN" }],
    aiPm: null,
  },
  {
    id: "p3",
    title: "Bakery app",
    status: "IN_PROGRESS",
    ownerId: "c1",
    managerId: "pm2",
    customSop: sop([{ id: "a", phase: "2", title: "Menu screen" }]),
    completedTasks: ["2-a"],
    verifiedTasks: ["2-a"],
    createdAt: ago(20),
    updatedAt: ago(2),
    proposals: hired("p3", "e1", ago(15)),
    disputes: [],
    aiPm: { id: "ai3", status: "ACTIVE", humanPmId: "pm2", freelancerId: "e1", takeoverById: null, startDate: ago(15), endDate: null },
  },
  {
    id: "p4",
    title: "Logo refresh",
    status: "PAUSED",
    ownerId: "c2",
    managerId: "pm1",
    customSop: sop([]),
    completedTasks: [],
    verifiedTasks: [],
    createdAt: ago(10),
    updatedAt: ago(3),
    proposals: hired("p4", "e2", ago(9)),
    disputes: [],
    aiPm: null,
  },
  {
    id: "p5",
    title: "Proposal only",
    status: "OPEN",
    ownerId: "c1",
    managerId: "pm1",
    customSop: null,
    completedTasks: [],
    verifiedTasks: [],
    createdAt: ago(5),
    updatedAt: ago(5),
    proposals: [],
    disputes: [],
    aiPm: null,
  },
].map((project) => ({
  ...project,
  timeline: null,
  owner: person(project.ownerId),
  manager: project.managerId ? person(project.managerId) : null,
}));

const CONVERSATIONS = [
  { id: "conv1", service: "CHAT:p1:c1:e1" },
  { id: "conv2", service: "CHAT:p2:c2:e2" },
  { id: "conv3", service: "CHAT:p3:c1:e1" },
];

const MESSAGES = [
  { id: "m1", conversationId: "conv1", senderId: "e1", senderName: "Ravi", senderRole: "FREELANCER", content: "Waiting for your logo", readAt: null, deleted: false, createdAt: ago(100) },
  { id: "m2", conversationId: "conv1", senderId: "e1", senderName: "Ravi", senderRole: "FREELANCER", content: "Any news?", readAt: null, deleted: false, createdAt: ago(90) },
  { id: "m3", conversationId: "conv2", senderId: "e2", senderName: "Neha", senderRole: "FREELANCER", content: "Working on it", readAt: ago(0, 1), deleted: false, createdAt: ago(0, 3) },
  { id: "m4", conversationId: "conv3", senderId: "c1", senderName: "Meera", senderRole: "CLIENT", content: "[SCOPE:CLIENT] Looks good", readAt: null, deleted: false, createdAt: ago(4) },
  { id: "m5", conversationId: "conv3", senderId: "pm2", senderName: "Catalance AI PM", senderRole: "PROJECT_MANAGER", content: "Thanks, noted.", readAt: null, deleted: false, createdAt: ago(3, 23) },
  { id: "m6", conversationId: "conv3", senderId: "e1", senderName: "Ravi", senderRole: "FREELANCER", content: null, attachment: { name: "menu.pdf", type: "application/pdf", size: 10 }, readAt: null, deleted: false, createdAt: ago(3, 22) },
  { id: "m7", conversationId: "conv3", senderId: "pm2", senderName: "Vikram", senderRole: "PROJECT_MANAGER", content: "I will check it", readAt: null, deleted: false, createdAt: ago(3, 21) },
  { id: "m8", conversationId: "conv3", senderId: "c1", senderName: "Meera", senderRole: "CLIENT", content: "deleted one", readAt: null, deleted: true, createdAt: ago(3, 20) },
];

const DECISIONS = [
  { id: "esc1", aiProjectId: "ai3", type: "SCOPE_CHANGE", title: "Client wants a new page", whatHappened: "The client asked for a blog.", triedSoFar: null, decisionNeeded: "Quote it or say no.", createdAt: ago(3) },
];

const inIds = (cond, value) => !cond || (cond.in ? cond.in.includes(value) : cond.notIn ? !cond.notIn.includes(value) : cond === value);

const makeDb = () => {
  const calls = [];
  const db = {
    user: {
      findUnique: async ({ where }) => USERS[where.id] || null,
      findMany: async ({ where }) => Object.values(USERS).filter((user) => where.id.in.includes(user.id)),
    },
    project: {
      findMany: async ({ where = {}, select }) => {
        calls.push({ name: "project.findMany", where });
        if (where.proposals) {
          // getExpertLoad: running projects with an ACCEPTED proposal of these experts.
          const ids = where.proposals.some.freelancerId.in;
          return PROJECTS.filter((project) => inIds(where.status, project.status))
            .map((project) => ({ id: project.id, proposals: project.proposals.filter((p) => ids.includes(p.freelancerId)).map((p) => ({ freelancerId: p.freelancerId })) }))
            .filter((project) => project.proposals.length);
        }
        assert.ok(select, "the health loader selects its fields");
        return PROJECTS.filter(
          (project) => inIds(where.id, project.id) && inIds(where.status, project.status) && (!where.managerId || project.managerId === where.managerId)
        );
      },
    },
    freelancerProfile: { findMany: async () => [{ userId: "e1", customProjectLimit: 1 }] },
    chatConversation: {
      findMany: async ({ where }) => {
        const prefixes = where.OR.filter((part) => part.service?.startsWith).map((part) => part.service.startsWith);
        return CONVERSATIONS.filter((row) => prefixes.some((prefix) => row.service.startsWith(prefix)));
      },
    },
    chatMessage: {
      groupBy: async ({ by, where, _max }) => {
        const rows = MESSAGES.filter(
          (row) =>
            where.conversationId.in.includes(row.conversationId) &&
            (where.deleted === undefined || row.deleted === where.deleted) &&
            (where.readAt === undefined || row.readAt === where.readAt) &&
            !(where.NOT || []).some((cond) => Object.entries(cond).every(([key, value]) => row[key] === value))
        );
        const groups = new Map();
        for (const row of rows) {
          const key = by.map((field) => row[field]).join("|");
          if (!groups.has(key)) groups.set(key, { ...Object.fromEntries(by.map((field) => [field, row[field]])), _count: { _all: 0 }, _max: { createdAt: null } });
          const group = groups.get(key);
          group._count._all += 1;
          if (_max && (!group._max.createdAt || row.createdAt > group._max.createdAt)) group._max.createdAt = row.createdAt;
        }
        return [...groups.values()];
      },
      findMany: async ({ where, take }) =>
        MESSAGES.filter((row) => where.conversationId.in.includes(row.conversationId) && row.deleted === where.deleted)
          .sort((left, right) => right.createdAt - left.createdAt)
          .slice(0, take),
    },
    notification: { findMany: async () => [] },
    aiPmTask: { findMany: async () => [] },
    aiPmPhase: { findMany: async () => [] },
    aiPmEscalation: { findMany: async ({ where }) => DECISIONS.filter((row) => where.aiProjectId.in.includes(row.aiProjectId)) },
    aiPmOutbox: { groupBy: async () => [{ aiProjectId: "ai3", _count: { _all: 1 } }] },
  };
  return { db, calls };
};

afterEach(() => __resetPmHomeDepsForTests());

const home = async (userId, query = {}) => {
  const { db, calls } = makeDb();
  __setPmHomeDepsForTests({ prisma: db, now: () => NOW });
  const res = await invoke(getPmHome, { user: { id: userId }, query });
  return { res, calls };
};

test("a PM sees all their own projects (not started ones too), sorted STUCK, LATE, ON_TRACK, then paused", async () => {
  const { res, calls } = await home("pm1");
  assert.equal(res.statusCode, 200);
  const { counts, rows, filters, viewer } = res.body.data;
  assert.deepEqual(
    rows.map((row) => [row.projectId, row.health.status]),
    [
      ["p1", "STUCK"],
      ["p2", "LATE"],
      ["p5", "ON_TRACK"],
      ["p4", "PAUSED"],
    ]
  );
  assert.deepEqual(counts, { stuck: 1, late: 1, onTrack: 1, waitingForDecision: 0, waitingForMe: 0, total: 4 });
  assert.deepEqual(viewer, { isLead: false });
  assert.deepEqual(filters.managers, [], "only the lead gets the PM filter");
  assert.deepEqual(filters.clients, [{ id: "c2", name: "Kabir" }, { id: "c1", name: "Meera" }]);
  assert.deepEqual(filters.experts, [{ id: "e2", name: "Neha" }, { id: "e1", name: "Ravi" }]);
  const loaderCall = calls.find((call) => call.name === "project.findMany" && !call.where.proposals);
  assert.deepEqual(loaderCall.where, { deletedAt: null, managerId: "pm1", status: { in: ["DRAFT", "OPEN", "IN_PROGRESS", "AWAITING_PAYMENT", "PAUSED", "COMPLETED"] } });

  const [kitty, shop] = rows;
  assert.deepEqual(kitty.client, { id: "c1", name: "Meera" });
  assert.deepEqual(kitty.expert, { id: "e1", name: "Ravi" });
  assert.deepEqual(kitty.manager, { id: "pm1", name: "Asha", mode: "HUMAN" });
  assert.equal(kitty.rawStatus, "IN_PROGRESS");
  assert.equal(kitty.unreadMessages, 2);
  assert.deepEqual(kitty.expertLoad, { active: 2, limit: 1, over: true });
  assert.deepEqual(kitty.health.silent, { flagged: true, party: "CLIENT", days: 127 });
  assert.equal(kitty.health.reason, "No reply from the client for 127 days. 2 tasks are waiting for them.");
  assert.equal(shop.unreadMessages, 0, "read messages are not unread");
  assert.deepEqual(shop.health.openIssues, { disputes: 1, decisions: 0, total: 1 });
});

test("the lead (admin) sees every project, can narrow to one PM, and gets the PM filter list", async () => {
  const all = (await home("admin1")).res.body.data;
  assert.deepEqual(all.rows.map((row) => row.projectId), ["p1", "p3", "p2", "p5", "p4"]);
  assert.deepEqual(all.viewer, { isLead: true });
  assert.deepEqual(all.filters.managers, [{ id: "pm1", name: "Asha" }, { id: "pm2", name: "Vikram" }]);
  // round 7 (S1): projects waiting for a decision = every project in scope with an open AI decision (p3).
  assert.equal(all.counts.waitingForDecision, 1);
  assert.equal(all.counts.waitingForMe, 1, "the old name carries the same number");
  const p3 = all.rows.find((row) => row.projectId === "p3");
  assert.deepEqual(p3.manager, { id: "pm2", name: "Vikram", mode: "AI" });
  assert.equal(p3.health.waitingOn, "PM");
  assert.equal(p3.health.reason, "Waiting on the project manager for 3 days: 1 AI decision is waiting.");

  const narrowed = (await home("admin1", { managerId: "pm2" })).res.body.data;
  assert.deepEqual(narrowed.rows.map((row) => row.projectId), ["p3"]);
  assert.equal(narrowed.counts.total, 1);
  assert.equal(narrowed.filters.managers.length, 2, "the list still offers every PM");
});

test("a PM cannot widen the scope with managerId", async () => {
  const data = (await home("pm2", { managerId: "pm1" })).res.body.data;
  assert.deepEqual(data.rows.map((row) => row.projectId), ["p3"]);
});

test("status, client, expert and search filters", async () => {
  const stuck = (await home("admin1", { status: "STUCK" })).res.body.data;
  assert.deepEqual(stuck.rows.map((row) => row.projectId), ["p1", "p3"], "longest wait first");
  assert.equal(stuck.counts.total, 5, "counts ignore the status tab");
  const waiting = (await home("pm2", { status: "WAITING_FOR_ME" })).res.body.data;
  assert.deepEqual(waiting.rows.map((row) => row.projectId), ["p3"]);
  assert.equal(waiting.counts.waitingForMe, 1);
  const byClient = (await home("admin1", { clientId: "c2" })).res.body.data;
  assert.deepEqual(byClient.rows.map((row) => row.projectId), ["p2", "p4"]);
  const byExpert = (await home("admin1", { expertId: "e1" })).res.body.data;
  assert.deepEqual(byExpert.rows.map((row) => row.projectId), ["p1", "p3"]);
  const search = (await home("admin1", { q: "KITTY" })).res.body.data;
  assert.deepEqual(search.rows.map((row) => row.projectId), ["p1"]);
  const byName = (await home("admin1", { q: "neha" })).res.body.data;
  assert.deepEqual(byName.rows.map((row) => row.projectId), ["p2", "p4"]);
});

const health = async (userId, projectId) => {
  const { db } = makeDb();
  __setPmHomeDepsForTests({ prisma: db, now: () => NOW });
  return invoke(getPmProjectHealth, { user: { id: userId }, params: { id: projectId } });
};

test("project health: the project's PM and the lead may open it; anyone else gets 404", async () => {
  assert.equal((await health("pm1", "p3")).statusCode, 404);
  assert.equal((await health("pm2", "nope")).statusCode, 404);
  assert.equal((await health("admin1", "p3")).statusCode, 200);
  const res = await health("pm2", "p3");
  assert.equal(res.statusCode, 200);
  const data = res.body.data;
  assert.deepEqual(data.project, { id: "p3", title: "Bakery app", rawStatus: "IN_PROGRESS" }, "the side panel's title when the row is not in the list");
  assert.equal(data.health.status, "STUCK");
  assert.equal(data.problem, "Waiting on the project manager for 3 days: 1 AI decision is waiting.");
  assert.deepEqual(data.decisions, [
    {
      id: "esc1",
      title: "Client wants a new page",
      whatHappened: "The client asked for a blog.",
      triedSoFar: null,
      decisionNeeded: "Quote it or say no.",
      raisedAt: ago(3).toISOString(),
    },
  ]);
  assert.deepEqual(data.client, { id: "c1", name: "Meera" });
  assert.deepEqual(data.expert, { id: "e1", name: "Ravi" });
  assert.deepEqual(data.manager, { id: "pm2", name: "Vikram", mode: "AI" });
});

test("project health: the last 5 messages, oldest first, with who wrote them by account id", async () => {
  const res = await health("pm2", "p3");
  assert.deepEqual(
    res.body.data.recentMessages.map((message) => [message.id, message.senderKind, message.senderLabel, message.text, message.attachment]),
    [
      ["m4", "CLIENT", "Client", "Looks good", null],
      ["m5", "AI", "AI project manager", "Thanks, noted.", null],
      ["m6", "EXPERT", "Expert", "", { name: "menu.pdf", type: "application/pdf", size: 10 }],
      ["m7", "PM", "Project manager (Vikram)", "I will check it", null],
    ]
  );
  assert.equal(res.body.data.recentMessages[0].at, ago(4).toISOString());
});

// round 7 (S1): one meaning on Home, the AI page and Projects: projects (not decisions) with an open AI decision.
test("round 7: waiting for a decision counts projects with an open AI decision, whoever the project waits on", () => {
  const counts = countHomeEntries([
    { health: { status: "STUCK", waitingOn: "PM", decisionsWaiting: 3 } },
    { health: { status: "LATE", waitingOn: "CLIENT", decisionsWaiting: 1 } },
    { health: { status: "ON_TRACK", waitingOn: "PM", decisionsWaiting: 0 }, note: "a part to confirm is not a decision" },
    { health: { status: "ON_TRACK", waitingOn: "EXPERT", openIssues: { decisions: 2 } } },
  ]);
  assert.deepEqual(counts, { stuck: 1, late: 1, onTrack: 2, waitingForDecision: 3, waitingForMe: 3, total: 4 });
});

test("round 7: the Managed by filter lists AI and each project manager who runs a project by hand", async () => {
  const all = (await home("admin1")).res.body.data;
  assert.deepEqual(all.filters.managedBy, [{ id: "AI", name: "AI" }, { id: "pm1", name: "Asha" }], "Vikram only has the AI's project");
  const ai = (await home("admin1", { managedBy: "AI" })).res.body.data;
  assert.deepEqual(ai.rows.map((row) => row.projectId), ["p3"]);
  assert.equal(ai.counts.total, 1, "the counts follow the filter, like the client and expert filters");
  const asha = (await home("admin1", { managedBy: "pm1" })).res.body.data;
  assert.deepEqual(asha.rows.map((row) => row.projectId), ["p1", "p2", "p5", "p4"]);
  assert.ok(asha.rows.every((row) => row.manager.mode === "HUMAN" && row.manager.id === "pm1"));
  const pmView = (await home("pm2", { managedBy: "AI" })).res.body.data;
  assert.deepEqual(pmView.rows.map((row) => row.projectId), ["p3"], "a PM filters their own projects");
  const nobody = (await home("pm2", { managedBy: "pm2" })).res.body.data;
  assert.deepEqual(nobody.rows, []);
  assert.deepEqual(nobody.filters.managedBy, [{ id: "AI", name: "AI" }], "the list comes from the PM's own projects");
});
