import test, { afterEach, describe } from "node:test";
import assert from "node:assert/strict";

import {
  __resetPmPeopleDepsForTests,
  __setPmPeopleDepsForTests,
  computeAverageReplyHours,
  countExpertLoadLocally,
  getPmClientPage,
  getPmExpertLoads,
  getPmExpertWork,
  pendingApprovalsForProject,
  summarizeClientPayments,
} from "../pm-people.controller.js";
import { AI_PM_SENDER_NAME } from "../../modules/ai-pm/constants.js";

/** Runs an Express handler (asyncHandler) and resolves with { statusCode, body }. */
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

const NOW = new Date("2026-12-31T06:30:00.000Z"); // 31 Dec 2026, 12:00 PM IST
const HOUR = 60 * 60 * 1000;
const at = (hoursAgo) => new Date(NOW.getTime() - hoursAgo * HOUR);

const USERS = {
  pm1: { id: "pm1", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE" },
  admin1: { id: "admin1", role: "ADMIN", roles: [], status: "ACTIVE" },
  exp1: { id: "exp1", fullName: "Asha Expert", role: "FREELANCER", roles: [], status: "ACTIVE" },
  client1: {
    id: "client1",
    fullName: "Ravi Client",
    email: "ravi@example.com",
    phoneNumber: "9999999999",
    role: "CLIENT",
    roles: [],
    status: "ACTIVE",
    clientProfile: { profileDetails: { companyName: "Kite Logistics" } },
    freelancerProfile: null,
  },
};

afterEach(() => {
  __resetPmPeopleDepsForTests();
});

// ------------------------------------------------------------------------------- reply time

describe("computeAverageReplyHours", () => {
  const people = { ownerId: "client1", freelancerId: "exp1", managerId: "pm1", humanPmId: "pm1" };
  const msg = (senderId, hoursAgo, extra = {}) => ({ senderId, createdAt: at(hoursAgo), content: "hi", ...extra });

  test("times the expert's answer to the client, the PM and the AI", () => {
    const result = computeAverageReplyHours([
      {
        people,
        messages: [
          msg("client1", 30),
          msg("exp1", 28), // 2 h
          msg("pm1", 20),
          msg("exp1", 16), // 4 h
          msg("pm1", 10, { senderName: AI_PM_SENDER_NAME }),
          msg("exp1", 4), // 6 h
        ],
      },
    ]);
    assert.deepEqual(result, { avgHours: 4, replies: 3 });
  });

  test("a burst of messages counts once, from the first one the expert had not answered", () => {
    const result = computeAverageReplyHours([
      {
        people,
        messages: [msg("client1", 50), msg("client1", 49), msg("pm1", 48), msg("exp1", 45), msg("exp1", 44)],
      },
    ]);
    assert.equal(result.replies, 1);
    assert.equal(result.avgHours, null); // fewer than 3 replies
  });

  test("is null with fewer than 3 replies and leaves out waits not answered yet", () => {
    const result = computeAverageReplyHours([
      { people, messages: [msg("client1", 10), msg("exp1", 9), msg("client1", 8), msg("exp1", 7), msg("client1", 2)] },
    ]);
    assert.deepEqual(result, { avgHours: null, replies: 2 });
  });

  test("ignores messages private to the client, staff and unknown senders", () => {
    const result = computeAverageReplyHours([
      {
        people,
        messages: [
          msg("pm1", 40, { content: "[SCOPE:CLIENT] Only for the client" }),
          msg("someone-else", 39),
          msg("client1", 30),
          msg("exp1", 29), // 1 h (from 30, not 40)
          msg("client1", 20),
          msg("exp1", 19.5), // 0.5 h
          msg("pm1", 10, { content: "[SCOPE:FREELANCER] For the expert" }),
          msg("exp1", 9), // 1 h
        ],
      },
    ]);
    assert.deepEqual(result, { avgHours: 0.8, replies: 3 });
  });

  test("decides by account id, not by the name the browser sent", () => {
    const result = computeAverageReplyHours([
      {
        people,
        messages: [
          msg("client1", 10, { senderName: "Asha Expert" }),
          msg("exp1", 9),
          msg("client1", 8),
          msg("exp1", 7),
          msg("client1", 6),
          msg("exp1", 3),
        ],
      },
    ]);
    assert.deepEqual(result, { avgHours: 1.7, replies: 3 });
  });
});

// ------------------------------------------------------------------------------- expert page

const expertWorld = ({ viewer = "pm1", health = "rows", conversations, messages } = {}) => {
  const calls = { projectWhere: null, healthScope: null, messageWhere: null, loadIds: null };
  const projects = [
    {
      id: "p1",
      title: "Shop website",
      status: "IN_PROGRESS",
      ownerId: "client1",
      managerId: "pm1",
      owner: { id: "client1", fullName: "Ravi Client" },
      aiPm: { humanPmId: "pm1" },
    },
    {
      id: "p2",
      title: "Logo",
      status: "IN_PROGRESS",
      ownerId: "client2",
      managerId: "pm1",
      owner: { id: "client2", fullName: "Meera" },
      aiPm: null,
    },
    {
      id: "p3",
      title: "Old app",
      status: "COMPLETED",
      ownerId: "client1",
      managerId: "pm1",
      owner: { id: "client1", fullName: "Ravi Client" },
      aiPm: null,
    },
  ];
  const db = {
    user: { findUnique: async ({ where }) => USERS[where.id] || null },
    project: {
      findMany: async ({ where }) => {
        calls.projectWhere = where;
        return projects;
      },
    },
    chatConversation: {
      findMany: async () =>
        conversations || [
          { id: "c1", service: "CHAT:p1:client1:exp1" },
          { id: "c-old", service: "CHAT:p1:client1:exp-old" }, // the expert before, not this one
          { id: "c2", service: "project:p2" },
        ],
    },
    chatMessage: {
      findMany: async ({ where }) => {
        calls.messageWhere = where;
        const all = messages || [
          { conversationId: "c1", senderId: "client1", createdAt: at(30), content: "Any news?" },
          { conversationId: "c1", senderId: "exp1", createdAt: at(26), content: "Yes" },
          { conversationId: "c1", senderId: "pm1", senderName: AI_PM_SENDER_NAME, createdAt: at(12), content: "Tasks" },
          { conversationId: "c1", senderId: "exp1", createdAt: at(10), content: "Done" },
          { conversationId: "c-old", senderId: "client1", createdAt: at(9), content: "Hello?" },
          { conversationId: "c2", senderId: "pm1", createdAt: at(8), content: "Logo?" },
          { conversationId: "c2", senderId: "exp1", createdAt: at(2), content: "Sent" },
        ];
        return all.filter((row) => where.conversationId.in.includes(row.conversationId));
      },
    },
  };
  const healthRows = [
    {
      project: { id: "p1" },
      health: {
        status: "LATE",
        reason: "1 task is late.",
        waitingOn: "EXPERT",
        daysWaiting: 2,
        progressPercent: 40,
        lateTasks: [
          { title: "Homepage", dueDate: "2026-12-28T12:30:00.000Z", role: "EXPERT" },
          { title: "Send logo files", dueDate: "2026-12-20T12:30:00.000Z", role: "CLIENT" },
        ],
      },
    },
    {
      project: { id: "p2" },
      health: {
        status: "STUCK",
        reason: "Waiting 3 days for the expert.",
        waitingOn: "EXPERT",
        daysWaiting: 3,
        progressPercent: 10,
        lateTasks: [{ title: "First draft", dueDate: "2026-12-25T12:30:00.000Z" }],
      },
    },
    { project: { id: "p3" }, health: { status: "FINISHED", waitingOn: "NONE", daysWaiting: 0, progressPercent: 100, lateTasks: [] } },
    // Not one of this page's projects: must never show.
    { project: { id: "p-other" }, health: { status: "STUCK", waitingOn: "CLIENT", daysWaiting: 9, lateTasks: [{ title: "Secret" }] } },
  ];
  __setPmPeopleDepsForTests({
    prisma: db,
    now: () => NOW,
    loadProjectHealth: async (_db, scope) => {
      calls.healthScope = scope;
      return health === "rows" ? healthRows : null;
    },
    getExpertLoad: async (_db, ids) => {
      calls.loadIds = ids;
      return new Map([["exp1", { active: 6, limit: 5, over: true }]]);
    },
  });
  return { req: { user: { id: viewer }, params: { id: "exp1" } }, calls };
};

describe("GET /pm/experts/:id/work", () => {
  test("a PM sees only the expert's projects they manage", async () => {
    const { req, calls } = expertWorld({ viewer: "pm1" });
    const res = await invoke(getPmExpertWork, req);
    assert.equal(res.statusCode, 200);
    assert.equal(calls.projectWhere.managerId, "pm1");
    assert.deepEqual(calls.projectWhere.proposals, { some: { freelancerId: "exp1", status: "ACCEPTED" } });
    assert.deepEqual(calls.healthScope, { projectIds: ["p1", "p2", "p3"], managerId: "pm1" });
  });

  test("the lead PM (admin) sees all of them", async () => {
    const { req, calls } = expertWorld({ viewer: "admin1" });
    const res = await invoke(getPmExpertWork, req);
    assert.equal(res.statusCode, 200);
    assert.equal("managerId" in calls.projectWhere, false);
    assert.equal(calls.healthScope.all, true);
  });

  test("answers with projects (stuck first), the expert's late tasks, reply time and load", async () => {
    const { req, calls } = expertWorld();
    const res = await invoke(getPmExpertWork, req);
    const { data } = res.body;
    assert.deepEqual(data.expert, { id: "exp1", name: "Asha Expert" });
    assert.deepEqual(
      data.projects.map((row) => [row.id, row.health?.status]),
      [
        ["p2", "STUCK"],
        ["p1", "LATE"],
        ["p3", "FINISHED"],
      ]
    );
    assert.deepEqual(data.projects[1], {
      id: "p1",
      title: "Shop website",
      rawStatus: "IN_PROGRESS",
      health: { status: "LATE", reason: "1 task is late.", waitingOn: "EXPERT", daysWaiting: 2, progressPercent: 40 },
      client: { id: "client1", name: "Ravi Client" },
    });
    // The client's late task is not the expert's; another project's task never leaks in.
    assert.deepEqual(data.lateTasks, [
      { projectId: "p2", projectTitle: "Logo", title: "First draft", dueDate: "2026-12-25T12:30:00.000Z" },
      { projectId: "p1", projectTitle: "Shop website", title: "Homepage", dueDate: "2026-12-28T12:30:00.000Z" },
    ]);
    // 4 h, 2 h and 6 h; the old expert's chat is not counted.
    assert.equal(data.avgReplyHours, 4);
    assert.deepEqual(data.load, { active: 6, limit: 5, over: true });
    assert.deepEqual(calls.loadIds, ["exp1"]);
    assert.equal(calls.messageWhere.conversationId.in.includes("c-old"), false);
    assert.equal(calls.messageWhere.createdAt.gte.toISOString(), new Date(NOW.getTime() - 60 * 24 * HOUR).toISOString());
  });

  test("health is null and no late tasks while project-health.js is missing", async () => {
    const { req } = expertWorld({ health: "missing" });
    const res = await invoke(getPmExpertWork, req);
    assert.equal(res.statusCode, 200);
    assert.ok(res.body.data.projects.every((row) => row.health === null));
    assert.deepEqual(res.body.data.lateTasks, []);
    // Active ones first, finished last.
    assert.equal(res.body.data.projects.at(-1).id, "p3");
  });

  test("reply time is null with fewer than 3 replies", async () => {
    const { req } = expertWorld({
      messages: [
        { conversationId: "c1", senderId: "client1", createdAt: at(5), content: "Hi" },
        { conversationId: "c1", senderId: "exp1", createdAt: at(4), content: "Hi" },
      ],
    });
    const res = await invoke(getPmExpertWork, req);
    assert.equal(res.body.data.avgReplyHours, null);
  });

  test("404 for someone who is not an expert", async () => {
    const { req } = expertWorld();
    const res = await invoke(getPmExpertWork, { ...req, params: { id: "client1" } });
    assert.equal(res.statusCode, 404);
  });
});

describe("GET /pm/experts/load", () => {
  test("gives each asked expert's load", async () => {
    let asked = null;
    __setPmPeopleDepsForTests({
      prisma: { user: { findUnique: async ({ where }) => USERS[where.id] || null } },
      getExpertLoad: async (_db, ids) => {
        asked = ids;
        return new Map([
          ["exp1", { active: 5, limit: 5, over: false }],
          ["exp2", { active: 7, limit: 5, over: true }],
        ]);
      },
    });
    const res = await invoke(getPmExpertLoads, { user: { id: "pm1" }, query: { ids: "exp1, exp2,exp1,,exp3" } });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(asked, ["exp1", "exp2", "exp3"]);
    assert.deepEqual(res.body.data, {
      exp1: { active: 5, limit: 5, over: false },
      exp2: { active: 7, limit: 5, over: true },
    });
  });

  test("asks for nothing when no ids are given", async () => {
    __setPmPeopleDepsForTests({
      prisma: { user: { findUnique: async () => USERS.pm1 } },
      getExpertLoad: async () => {
        throw new Error("should not be called");
      },
    });
    const res = await invoke(getPmExpertLoads, { user: { id: "pm1" }, query: {} });
    assert.deepEqual(res.body, { data: {} });
  });
});

describe("countExpertLoadLocally (until lib/expert-load.js exists)", () => {
  test("counts active projects with an accepted proposal, against the profile limit or 5", async () => {
    let projectWhere = null;
    const db = {
      project: {
        findMany: async ({ where }) => {
          projectWhere = where;
          return [
            ...Array.from({ length: 6 }, () => ({ proposals: [{ freelancerId: "exp1" }] })),
            { proposals: [{ freelancerId: "exp2" }, { freelancerId: "exp2" }] }, // one project, counted once
            { proposals: [{ freelancerId: "exp3" }] },
          ];
        },
      },
      freelancerProfile: {
        findMany: async () => [
          { userId: "exp2", customProjectLimit: 1 },
          { userId: "exp3", customProjectLimit: null },
        ],
      },
    };
    const loads = await countExpertLoadLocally(db, ["exp1", "exp2", "exp3", "exp4"]);
    assert.deepEqual(projectWhere.status, { notIn: ["COMPLETED", "PAUSED", "DRAFT"] });
    assert.deepEqual(loads.get("exp1"), { active: 6, limit: 5, over: true });
    assert.deepEqual(loads.get("exp2"), { active: 1, limit: 1, over: false });
    assert.deepEqual(loads.get("exp3"), { active: 1, limit: 5, over: false });
    assert.deepEqual(loads.get("exp4"), { active: 0, limit: 5, over: false });
  });
});

// ------------------------------------------------------------------------------- client page

const sop = {
  phases: [
    { id: "1", name: "Start" },
    { id: "2", name: "Build" },
  ],
  tasks: [
    { id: "a", phase: "1", title: "Brief" },
    { id: "b", phase: "1", title: "Sitemap" },
    { id: "c", phase: "2", title: "Homepage" },
    { id: "d", phase: "2", title: "About page" },
  ],
};

describe("pendingApprovalsForProject", () => {
  test("groups tasks the client has not checked into one row", () => {
    const items = pendingApprovalsForProject({
      id: "p1",
      title: "Shop website",
      customSop: sop,
      completedTasks: ["1-a", "1-b", "2-c", "9-zz"],
      verifiedTasks: ["1-a"],
    });
    assert.deepEqual(items, [
      { projectId: "p1", projectTitle: "Shop website", what: 'Check 2 finished tasks: "Sitemap" and "Homepage"', since: null },
    ]);
  });

  test("adds AI tasks, drops ones the client approved, and leaves tasks of a phase waiting for approval to the phase row", () => {
    const items = pendingApprovalsForProject(
      {
        id: "p1",
        title: "Shop website",
        customSop: JSON.stringify(sop),
        completedTasks: JSON.stringify(["1-b", "2-c"]),
        verifiedTasks: "[]",
        aiPm: {
          phases: [{ id: "ph2", sopPhaseId: "2", name: "Build", order: 2, status: "AWAITING_APPROVAL", approvalRequestedAt: at(50) }],
          tasks: [
            { id: "t1", sopTaskKey: "1-a", title: "Brief", status: "VERIFIED", phaseId: "ph1", completedAt: at(30) },
            { id: "t2", sopTaskKey: "1-b", title: "Sitemap", status: "COMPLETED", phaseId: "ph1" },
            { id: "t3", sopTaskKey: null, title: "Change: bigger logo", status: "CLAIMED_DONE", phaseId: "ph1", updatedAt: at(20) },
            { id: "t4", sopTaskKey: "2-d", title: "About page", status: "VERIFIED", phaseId: "ph2" },
          ],
        },
      },
      {
        meetings: [
          { id: "m1", projectId: "p1", title: "Design review", createdAt: at(5) },
          { id: "m2", projectId: "p9", title: "Other project", createdAt: at(5) },
        ],
      }
    );
    assert.deepEqual(items, [
      {
        projectId: "p1",
        projectTitle: "Shop website",
        what: 'Check 2 finished tasks: "Brief" and "Change: bigger logo"',
        since: at(30).toISOString(),
      },
      { projectId: "p1", projectTitle: "Shop website", what: 'Approve the finished phase "Build"', since: at(50).toISOString() },
      { projectId: "p1", projectTitle: "Shop website", what: 'Answer the meeting request "Design review"', since: at(5).toISOString() },
    ]);
  });

  test("says one task plainly and shortens long lists", () => {
    const one = pendingApprovalsForProject({ id: "p1", title: "T", customSop: sop, completedTasks: ["2-c"], verifiedTasks: [] });
    assert.equal(one[0].what, 'Check the finished task "Homepage"');
    const many = pendingApprovalsForProject({
      id: "p1",
      title: "T",
      customSop: sop,
      completedTasks: ["1-a", "1-b", "2-c", "2-d"],
      verifiedTasks: [],
    });
    assert.equal(many[0].what, 'Check 4 finished tasks: "Brief", "Sitemap", "Homepage" and 1 more');
  });

  test("a task on hold waits on nobody; a change request is its own task", () => {
    const heldSop = { ...sop, tasks: sop.tasks.map((task) => (task.id === "c" ? { ...task, isHeld: true } : task)) };
    const items = pendingApprovalsForProject({
      id: "p1",
      title: "T",
      customSop: heldSop,
      completedTasks: ["2-c", "2-d"],
      verifiedTasks: [],
      aiPm: {
        phases: [],
        tasks: [
          { id: "t9", sopTaskKey: "2-d", isChangeRequest: true, title: "Change: new photo", status: "CLAIMED_DONE", phaseId: "ph2" },
        ],
      },
    });
    assert.equal(items[0].what, 'Check 2 finished tasks: "About page" and "Change: new photo"');
  });

  test("nothing waiting gives no rows", () => {
    assert.deepEqual(pendingApprovalsForProject({ id: "p1", title: "T", customSop: sop, completedTasks: ["1-a"], verifiedTasks: ["1-a"] }), []);
  });
});

// A WEBSITE-template project billed by plan v1 (20% to start, 40% after phase 2, 40% at the end).
const websiteProject = (overrides = {}) => ({
  id: "p1",
  title: "Website development",
  status: "IN_PROGRESS",
  budget: 100000,
  spent: 20000,
  paymentPlanVersion: "v1",
  customSop: null,
  // Phases 1 and 2 of the WEBSITE template are verified, so the 40% payment is due.
  verifiedTasks: ["1-w1", "1-w2", "1-w3", "1-w4", "2-w5", "2-w6", "2-w7", "2-w8"],
  completedTasks: [],
  proposals: [{ id: "prop1", status: "ACCEPTED", amount: 100000, coverLetter: "Hi", freelancerId: "exp1" }],
  ...overrides,
});

describe("summarizeClientPayments", () => {
  test("adds up what was paid and lists what is due now, before GST with the GST beside it", () => {
    const result = summarizeClientPayments([websiteProject()]);
    assert.deepEqual(result, {
      paidTotal: 20000,
      paidGst: 3600,
      dueNow: [{ projectId: "p1", projectTitle: "Website development", label: "Phase 2 completion payment", amount: 40000, gst: 7200 }],
    });
  });

  test("a part already paid towards the due installment is taken off", () => {
    const result = summarizeClientPayments([websiteProject({ spent: 30000 })]);
    assert.equal(result.paidTotal, 30000);
    assert.deepEqual(result.dueNow[0], {
      projectId: "p1",
      projectTitle: "Website development",
      label: "Phase 2 completion payment",
      amount: 30000,
      gst: 5400,
    });
  });

  test("a project with no plan or a broken one is skipped, not fatal", () => {
    const result = summarizeClientPayments(
      [{ id: "a" }, { id: "b" }],
      (project) => {
        if (project.id === "a") throw new Error("bad SOP");
        return null;
      }
    );
    assert.deepEqual(result, { paidTotal: 0, paidGst: 0, dueNow: [] });
  });
});

const clientWorld = ({ viewer = "pm1", projects } = {}) => {
  const calls = { projectWhere: null, appointmentWhere: null, healthScope: null };
  const rows = projects || [
    websiteProject({
      managerId: "pm1",
      ownerId: "client1",
      completedTasks: ["3-w9"],
      proposals: [
        {
          id: "prop1",
          status: "ACCEPTED",
          amount: 100000,
          coverLetter: "Hi",
          freelancerId: "exp1",
          freelancer: { id: "exp1", fullName: "Asha Expert" },
        },
      ],
      aiPm: null,
    }),
    {
      id: "p2",
      title: "Logo design",
      status: "COMPLETED",
      ownerId: "client1",
      managerId: "pm1",
      budget: 10000,
      spent: 10000,
      paymentPlanVersion: "v1",
      verifiedTasks: [],
      completedTasks: ["1-x"],
      proposals: [],
      aiPm: null,
    },
  ];
  const db = {
    user: { findUnique: async ({ where }) => USERS[where.id] || null },
    project: {
      findMany: async ({ where }) => {
        calls.projectWhere = where;
        return rows;
      },
    },
    appointment: {
      findMany: async ({ where }) => {
        calls.appointmentWhere = where;
        return [{ id: "m1", projectId: "p1", title: "Kick-off call", createdAt: at(1) }];
      },
    },
  };
  __setPmPeopleDepsForTests({
    prisma: db,
    now: () => NOW,
    loadProjectHealth: async (_db, scope) => {
      calls.healthScope = scope;
      return [
        { project: { id: "p1" }, health: { status: "ON_TRACK", reason: "", waitingOn: "CLIENT", daysWaiting: 1, progressPercent: 50 } },
        { project: { id: "p2" }, health: { status: "FINISHED", reason: "", waitingOn: "NONE", daysWaiting: 0, progressPercent: 100 } },
      ];
    },
  });
  return { req: { user: { id: viewer }, params: { id: "client1" } }, calls };
};

describe("GET /pm/clients/:id", () => {
  test("answers with the client, projects, what waits on them and payments", async () => {
    const { req, calls } = clientWorld();
    const res = await invoke(getPmClientPage, req);
    assert.equal(res.statusCode, 200);
    const { data } = res.body;
    assert.deepEqual(data.client, { id: "client1", name: "Ravi Client", company: "Kite Logistics" });
    assert.deepEqual(data.projects[0], {
      id: "p1",
      title: "Website development",
      rawStatus: "IN_PROGRESS",
      health: { status: "ON_TRACK", reason: "", waitingOn: "CLIENT", daysWaiting: 1, progressPercent: 50 },
      expert: { id: "exp1", name: "Asha Expert" },
    });
    assert.equal(data.projects[1].expert, null);
    // The finished project's leftovers do not wait on the client; oldest-known wait first, unknown last.
    assert.deepEqual(data.pendingApprovals, [
      { projectId: "p1", projectTitle: "Website development", what: 'Answer the meeting request "Kick-off call"', since: at(1).toISOString() },
      {
        projectId: "p1",
        projectTitle: "Website development",
        what: 'Check the finished task "Develop all remaining inner pages and features"',
        since: null,
      },
    ]);
    assert.deepEqual(data.payments, {
      paidTotal: 20000,
      paidGst: 3600,
      dueNow: [{ projectId: "p1", projectTitle: "Website development", label: "Phase 2 completion payment", amount: 40000, gst: 7200 }],
    });
    // Meeting requests: someone else asked, still open, from today on, on open projects only.
    assert.deepEqual(calls.appointmentWhere.projectId, { in: ["p1"] });
    assert.equal(calls.appointmentWhere.status, "PENDING");
    assert.deepEqual(calls.appointmentWhere.bookedById, { not: "client1" });
    assert.equal(calls.appointmentWhere.date.gte.toISOString(), "2026-12-31T00:00:00.000Z");
    // No email or phone number on this page.
    const text = JSON.stringify(res.body);
    assert.equal(text.includes("ravi@example.com"), false);
    assert.equal(text.includes("9999999999"), false);
  });

  test("a PM sees only the client's projects they manage, and no page when they manage none", async () => {
    const { req, calls } = clientWorld({ projects: [] });
    const res = await invoke(getPmClientPage, req);
    assert.equal(calls.projectWhere.managerId, "pm1");
    assert.equal(calls.projectWhere.ownerId, "client1");
    assert.equal(res.statusCode, 404);
  });

  test("the lead PM (admin) sees every project, and the page even with none", async () => {
    const { req, calls } = clientWorld({ viewer: "admin1", projects: [] });
    const res = await invoke(getPmClientPage, req);
    assert.equal("managerId" in calls.projectWhere, false);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.data.projects, []);
    assert.deepEqual(res.body.data.pendingApprovals, []);
    assert.deepEqual(res.body.data.payments, { paidTotal: 0, paidGst: 0, dueNow: [] });
  });

  test("404 for an unknown client", async () => {
    const { req } = clientWorld({ viewer: "admin1" });
    const res = await invoke(getPmClientPage, { ...req, params: { id: "nobody" } });
    assert.equal(res.statusCode, 404);
  });
});
