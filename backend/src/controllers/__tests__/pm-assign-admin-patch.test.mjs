// The admin change of project manager on the project page (PATCH /api/projects/:id { managerId },
// project.controller.js updateProject) now goes through the shared change in modules/projects/pm-handover.js:
// a manager-history entry, the AI's alerts follow the new PM, and the client, the EXPERT (new) and the new PM
// are told. Its response and its checks stay the same. No database, no network: lib/prisma.js and the
// notification senders are replaced in-process (module.registerHooks) by fakes.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "postgresql://localhost:5432/catalance_test_unused";
process.env.JWT_SECRET = process.env.JWT_SECRET || "12345678901234567890123456789012";
process.env.PASSWORD_PEPPER = process.env.PASSWORD_PEPPER || "1234567890abcdef";

const srcHref = new URL("../../", import.meta.url).href; // backend/src/
const STUBS = {
  "lib/prisma.js": `
    export const prisma = new Proxy({}, { get: (_t, key) => globalThis.__pmAssignPatch?.db?.[key] });
    export const Prisma = { PrismaClientKnownRequestError: class PrismaClientKnownRequestError extends Error {}, TransactionIsolationLevel: { Serializable: "Serializable" } };
    export const prismaInitError = null;`,
  "lib/notification-util.js": `
    export const sendNotificationToUser = async (userId, payload) => { globalThis.__pmAssignPatch?.otherNotes.push({ userId, payload }); return true; };
    export const sendNotificationToUsers = async () => true;`,
  "lib/freelancer-open-to-work.js": `
    export const NON_ACTIVE_PROJECT_STATUSES = ["COMPLETED", "PAUSED", "DRAFT"];
    export const OPEN_TO_WORK_MIN_ACTIVE_PROJECT_COUNT = 5;
    export const collectActiveProjectCounts = async () => new Map();
    export const syncFreelancerOpenToWorkStatus = async () => null;
    export const reconcileFreelancerOpenToWorkStatuses = async () => null;`,
  "modules/ai-pm/index.js": `
    export const getAiPm = () => null;
    export const isAiPmEnabled = () => false;`,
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

const { updateProject } = await import(new URL("controllers/project.controller.js", srcHref).href);
const { createPmHandover, setPmHandoverForTesting, PM_ASSIGNED_AUDIT_ACTION } = await import(new URL("modules/projects/pm-handover.js", srcHref).href);
const { createFakeDb } = await import(new URL("modules/projects/__tests__/pm-handover-fake-db.mjs", srcHref).href);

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

const patch = (userId, body, id = "p1") => invoke(updateProject, { user: { sub: userId, id: userId }, params: { id }, body });

const user = (id, fullName, role, extra = {}) => ({ id, fullName, role, roles: [], status: "ACTIVE", email: `${id}@example.test`, ...extra });

const seed = () => ({
  user: [
    user("admin1", "Asha Admin", "ADMIN"),
    user("pmA", "Priya Sharma", "PROJECT_MANAGER"),
    user("pmB", "Rahul Verma", "PROJECT_MANAGER"),
    user("pmOff", "Suresh Suspended", "PROJECT_MANAGER", { status: "SUSPENDED" }),
    user("pmFull", "Farah Khan", "PROJECT_MANAGER"),
    user("client1", "Kiran Client", "CLIENT"),
    user("exp1", "Esha Expert", "FREELANCER"),
  ],
  project: [
    {
      id: "p1",
      title: "Shop website",
      description: "An online shop",
      status: "IN_PROGRESS",
      ownerId: "client1",
      managerId: "pmA",
      budget: 20000,
      spent: 4000,
      serviceKey: "seo",
      customSop: { phases: [{ id: "1", name: "Plan" }], tasks: [{ id: "1", phase: "1", title: "Brief" }] },
      freelancerMatchingJson: { skills: ["seo"] },
      completedTasks: [],
      verifiedTasks: [],
      createdAt: new Date("2026-12-01T00:00:00Z"),
    },
    ...Array.from({ length: 10 }, (_, index) => ({ id: `full${index}`, title: `Busy ${index}`, status: "IN_PROGRESS", ownerId: "client1", managerId: "pmFull" })),
  ],
  proposal: [{ id: "prop1", projectId: "p1", freelancerId: "exp1", status: "ACCEPTED", amount: 16000, createdAt: new Date("2026-12-02") }],
  aiPmProject: [{ id: "ai1", projectId: "p1", status: "ACTIVE", humanPmId: "pmA", clientId: "client1", freelancerId: "exp1", takeoverById: null }],
});

let world;
beforeEach(() => {
  const db = createFakeDb(seed());
  world = { db, notes: [], emails: [], otherNotes: [] };
  globalThis.__pmAssignPatch = world;
  setPmHandoverForTesting(
    createPmHandover({
      prisma: db,
      logger: { warn() {}, info() {}, error() {} },
      notifyUser: async (userId, payload, shouldEmail = true) => world.notes.push({ userId, payload, shouldEmail }),
      sendEmail: async (payload) => world.emails.push(payload) && true,
      emitChat: async () => null,
      loadHealth: null,
      frontendUrl: async () => "https://app.test",
    })
  );
});

const settle = async (done) => {
  for (let i = 0; i < 100 && !done(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
};
const quietly = async (fn) => {
  const { log, error } = console;
  console.log = () => {};
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.log = log;
    console.error = error;
  }
};

test("admin PATCH managerId: same response, plus a history entry, the AI following, and the expert told", async () => {
  const res = await quietly(() => patch("admin1", { managerId: "pmB" }));
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.id, "p1");
  assert.equal(res.body.data.managerId, "pmB");
  assert.deepEqual(Object.keys(res.body), ["data"], "the response shape is unchanged");

  const audit = world.db.tables.engagementAdminAuditLog;
  assert.equal(audit.length, 1);
  assert.equal(audit[0].action, PM_ASSIGNED_AUDIT_ACTION);
  assert.equal(audit[0].entityType, "PROJECT");
  assert.equal(audit[0].adminId, "admin1");
  assert.equal(audit[0].oldValue.managerId, "pmA");
  assert.equal(audit[0].newValue.managerId, "pmB");
  assert.equal(audit[0].newValue.source, "admin_change");

  const ai = world.db.tables.aiPmProject[0];
  assert.equal(ai.humanPmId, "pmB", "the AI's alerts follow the new PM");
  assert.equal(ai.takeoverById, null, "an admin change does not silence the AI");

  await settle(() => world.notes.length >= 3 && world.emails.length >= 1);
  const told = (userId) => world.notes.find((note) => note.userId === userId);
  assert.match(told("client1").payload.message, /Your project manager is now Rahul Verma/);
  assert.match(told("exp1").payload.message, /Your project manager is now Rahul Verma/, "the expert is told now");
  assert.equal(told("pmB").payload.data.link, "project-manager/projects/p1?tab=messages");
  assert.equal(world.emails[0].to, "pmB@example.test");
  assert.equal(world.db.tables.chatMessage.length, 1);
  assert.match(world.db.tables.chatMessage[0].content, /^Your project manager is now Rahul Verma\./);
});

test("admin PATCH managerId: the existing checks are unchanged", async () => {
  const full = await quietly(() => patch("admin1", { managerId: "pmFull" }));
  assert.equal(full.statusCode, 403);
  assert.equal(full.body.message, "This Project Manager has reached the maximum capacity of 10 active projects.");

  const off = await quietly(() => patch("admin1", { managerId: "pmOff" }));
  assert.equal(off.statusCode, 400);
  assert.equal(off.body.message, "Only active Project Managers can be assigned to projects.");

  const notPm = await quietly(() => patch("admin1", { managerId: "exp1" }));
  assert.equal(notPm.statusCode, 400);
  assert.equal(notPm.body.message, "Invalid Project Manager ID");

  // A PM can't change managerId here (the field is ignored for them).
  const byPm = await quietly(() => patch("pmA", { managerId: "pmB" }));
  assert.equal(byPm.statusCode, 200);
  assert.equal(world.db.tables.project.find((row) => row.id === "p1").managerId, "pmA");

  assert.equal(world.db.tables.engagementAdminAuditLog.length, 0);
  assert.equal(world.notes.length, 0);
});

test("admin PATCH: the same manager again records nothing; removing the manager is only recorded", async () => {
  const same = await quietly(() => patch("admin1", { managerId: "pmA" }));
  assert.equal(same.statusCode, 200);
  assert.equal(world.db.tables.engagementAdminAuditLog.length, 0);

  const removed = await quietly(() => patch("admin1", { managerId: null }));
  assert.equal(removed.statusCode, 200);
  const audit = world.db.tables.engagementAdminAuditLog;
  assert.equal(audit.length, 1);
  assert.equal(audit[0].oldValue.managerId, "pmA");
  assert.equal(audit[0].newValue.managerId, null);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(world.notes.length, 0);
  assert.equal(world.db.tables.chatMessage.length, 0);
});
