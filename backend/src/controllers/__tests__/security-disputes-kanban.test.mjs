// Security fixes: dispute scoping for Project Managers (dispute.controller.js), who may read a
// project's kanban tasks and who may release escrow (project.controller.js). No database, no network:
// lib/prisma.js and lib/notification-util.js are replaced in-process (module.registerHooks) by fakes,
// so the real handlers run against an in-memory store.
import test from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

const srcHref = new URL("../../", import.meta.url).href; // backend/src/
const STUBS = {
  "lib/prisma.js": `
    export const prisma = new Proxy({}, { get: (_t, key) => globalThis.__securityDisputesFakePrisma?.[key] });
    export const Prisma = { PrismaClientKnownRequestError: class PrismaClientKnownRequestError extends Error {}, TransactionIsolationLevel: { Serializable: "Serializable" } };
    export const prismaInitError = null;`,
  "lib/notification-util.js": `export const sendNotificationToUser = async () => true; export const sendNotificationToUsers = async () => true;`,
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

const disputes = await import(new URL("controllers/dispute.controller.js", srcHref).href);
const projects = await import(new URL("controllers/project.controller.js", srcHref).href);

// ------------------------------------------------------------------ fake store
const USERS = {
  admin: { id: "admin", role: "ADMIN", roles: [], fullName: "Admin" },
  subadmin: { id: "subadmin", role: "SUBADMIN", roles: [], fullName: "Sub" },
  pm_a: { id: "pm_a", role: "PROJECT_MANAGER", roles: [], fullName: "PM A" },
  pm_b: { id: "pm_b", role: "PROJECT_MANAGER", roles: [], fullName: "PM B" },
  pm_c: { id: "pm_c", role: "PROJECT_MANAGER", roles: [], fullName: "PM C" },
  pm_x: { id: "pm_x", role: "PROJECT_MANAGER", roles: [], fullName: "PM X" },
  client_1: { id: "client_1", role: "CLIENT", roles: [], fullName: "Client One", email: "c1@example.com" },
  client_2: { id: "client_2", role: "CLIENT", roles: [], fullName: "Client Two" },
  fl_1: { id: "fl_1", role: "FREELANCER", roles: [], fullName: "Expert One", email: "f1@example.com" },
  fl_2: { id: "fl_2", role: "FREELANCER", roles: [], fullName: "Expert Two", email: "f2@example.com" },
};

const makeDb = () => {
  const projectRows = {
    // p1: client_1's project, managed by pm_a, expert fl_1 accepted, fl_2 only invited.
    p1: {
      id: "p1",
      title: "Shop site",
      ownerId: "client_1",
      managerId: "pm_a",
      budget: 1000,
      proposals: [
        { id: "prop_1", freelancerId: "fl_1", status: "ACCEPTED", amount: 800 },
        { id: "prop_2", freelancerId: "fl_2", status: "PENDING", amount: 700 },
      ],
    },
    p2: { id: "p2", title: "Logo", ownerId: "client_2", managerId: "pm_b", budget: 500, proposals: [] },
  };
  const disputeRows = {
    // d1: on pm_a's project, but handled by pm_c (assigned).
    d1: { id: "d1", projectId: "p1", raisedById: "client_1", managerId: "pm_c", status: "OPEN", description: "Late" },
    // d2: on pm_b's project, nobody assigned yet.
    d2: { id: "d2", projectId: "p2", raisedById: "client_2", managerId: null, status: "OPEN", description: "Bad logo" },
  };
  const tasks = [
    { id: "t1", projectId: "p1", title: "Wireframes" },
    { id: "t2", projectId: "p2", title: "Sketches" },
  ];
  const writes = [];

  const accepted = (project) => project.proposals.filter((p) => p.status === "ACCEPTED");
  const disputeWithRelations = (row) => {
    if (!row) return null;
    const project = projectRows[row.projectId];
    return {
      ...structuredClone(row),
      project: { ...structuredClone(project), owner: USERS[project.ownerId], proposals: accepted(project).map((p) => ({ ...p, freelancer: USERS[p.freelancerId] })) },
      raisedBy: USERS[row.raisedById] || null,
      manager: USERS[row.managerId] || null,
    };
  };
  const disputeMatches = (row, where = {}) => {
    if (where.OR) return where.OR.some((clause) => disputeMatches(row, clause));
    return Object.entries(where).every(([key, value]) =>
      key === "project" ? projectRows[row.projectId]?.managerId === value.managerId : row[key] === value,
    );
  };

  const db = {
    writes,
    user: { findUnique: async ({ where }) => (USERS[where.id] ? structuredClone(USERS[where.id]) : null) },
    dispute: {
      findUnique: async ({ where }) => disputeWithRelations(disputeRows[where.id]),
      findMany: async ({ where }) => Object.values(disputeRows).filter((row) => disputeMatches(row, where)).map(disputeWithRelations),
      findFirst: async () => null,
      update: async ({ where, data }) => {
        writes.push(["dispute.update", where.id, data]);
        Object.assign(disputeRows[where.id], data);
        return structuredClone(disputeRows[where.id]);
      },
    },
    appointment: { findFirst: async () => null },
    project: {
      findUnique: async ({ where }) => {
        const project = projectRows[where.id];
        return project ? { ...structuredClone(project), proposals: accepted(project) } : null;
      },
    },
    projectTask: { findMany: async ({ where }) => tasks.filter((task) => task.projectId === where.projectId) },
    proposal: {
      updateMany: async (args) => (writes.push(["proposal.updateMany", args.where]), { count: 1 }),
      create: async (args) => (writes.push(["proposal.create", args.data.freelancerId]), { id: "prop_new" }),
    },
    payment: {
      findFirst: async () => null,
      create: async (args) => (writes.push(["payment.create", args.data]), { id: "pay_1", ...args.data }),
      update: async (args) => (writes.push(["payment.update", args.data]), { id: args.where.id }),
    },
    milestoneApproval: { findFirst: async () => ({ id: "ma_1" }) },
    $transaction: async (fn) => fn(db),
  };
  return db;
};

const useDb = () => {
  const db = makeDb();
  globalThis.__securityDisputesFakePrisma = db;
  return db;
};

/** Calls an asyncHandler-wrapped handler; resolves on res.json or next(error). */
const call = (handler, { userId, params = {}, body = {}, query = {} }) =>
  new Promise((resolve) => {
    const res = {
      statusCode: 200,
      body: undefined,
      status(code) {
        res.statusCode = code;
        return res;
      },
      json(payload) {
        res.body = payload;
        resolve({ res, error: null });
        return res;
      },
    };
    handler({ user: userId ? { id: userId, sub: userId } : undefined, params, body, query, headers: {} }, res, (error) =>
      resolve({ res, error: error || null }),
    );
  });

// ------------------------------------------------------------------ disputes
test("isDisputeInManagerScope: assigned to the PM, or on a project the PM manages", () => {
  const dispute = { managerId: "pm_c", project: { managerId: "pm_a" } };
  assert.equal(disputes.isDisputeInManagerScope(dispute, "pm_c"), true);
  assert.equal(disputes.isDisputeInManagerScope(dispute, "pm_a"), true);
  assert.equal(disputes.isDisputeInManagerScope(dispute, "pm_b"), false);
  assert.equal(disputes.isDisputeInManagerScope({ managerId: null, project: { managerId: null } }, "pm_b"), false);
  assert.equal(disputes.isDisputeInManagerScope(dispute, ""), false);
  assert.equal(disputes.isDisputeInManagerScope(null, "pm_a"), false);
});

test("listDisputes: a PM lists only their disputes; Admin all; a client only theirs", async () => {
  useDb();
  const ids = async (userId) => (await call(disputes.listDisputes, { userId })).res.body.data.map((d) => d.id).sort();
  assert.deepEqual(await ids("pm_a"), ["d1"], "project manager of p1");
  assert.deepEqual(await ids("pm_c"), ["d1"], "assigned to d1");
  assert.deepEqual(await ids("pm_b"), ["d2"]);
  assert.deepEqual(await ids("pm_x"), []);
  assert.deepEqual(await ids("admin"), ["d1", "d2"]);
  assert.deepEqual(await ids("client_1"), ["d1"]);
  assert.deepEqual(await ids("subadmin"), [], "Subadmin keeps the regular-user rule (raised by them)");
});

test("getDispute: PMs only in scope; Admin any; the person who raised it; nobody else", async () => {
  useDb();
  const status = async (userId, id) => {
    const { res, error } = await call(disputes.getDispute, { userId, params: { id } });
    return error ? error.statusCode : res.statusCode;
  };
  assert.equal(await status("pm_c", "d1"), 200, "assigned PM");
  assert.equal(await status("pm_a", "d1"), 200, "project's PM");
  assert.equal(await status("pm_b", "d1"), 403, "another PM");
  assert.equal(await status("pm_x", "d2"), 403, "a PM may not read an unassigned dispute on someone else's project");
  assert.equal(await status("pm_b", "d2"), 200);
  assert.equal(await status("admin", "d2"), 200);
  assert.equal(await status("client_1", "d1"), 200, "raised it");
  assert.equal(await status("client_2", "d1"), 403);
  assert.equal(await status("fl_1", "d1"), 403, "unchanged: only the raiser among clients and experts");
  assert.equal(await status("subadmin", "d1"), 403, "unchanged for Subadmin");
});

test("updateDispute: an out-of-scope PM is refused before anything is written", async () => {
  const db = useDb();
  const refused = await call(disputes.updateDispute, { userId: "pm_x", params: { id: "d2" }, body: { status: "RESOLVED" } });
  assert.equal(refused.error?.statusCode, 403);
  assert.equal(db.writes.length, 0, "nothing changed");

  const otherPm = await call(disputes.updateDispute, { userId: "pm_b", params: { id: "d1" }, body: { resolutionNotes: "x" } });
  assert.equal(otherPm.error?.statusCode, 403);
  assert.equal(db.writes.length, 0);

  const ownProject = await call(disputes.updateDispute, { userId: "pm_b", params: { id: "d2" }, body: { status: "IN_PROGRESS" } });
  assert.equal(ownProject.error, null);
  assert.deepEqual(db.writes.at(-1), ["dispute.update", "d2", { status: "IN_PROGRESS", managerId: "pm_b" }], "self-assigns as before");

  const admin = await call(disputes.updateDispute, { userId: "admin", params: { id: "d1" }, body: { resolutionNotes: "Talked" } });
  assert.equal(admin.error, null, "Admin keeps full access");

  const client = await call(disputes.updateDispute, { userId: "client_1", params: { id: "d1" }, body: { status: "RESOLVED" } });
  assert.equal(client.error?.statusCode, 403, "unchanged: clients cannot update");
});

test("reassignFreelancer on a dispute: Admin only (no screen calls it)", async () => {
  const db = useDb();
  for (const userId of ["pm_a", "pm_c", "pm_x", "client_1", "subadmin"]) {
    const { error } = await call(disputes.reassignFreelancer, { userId, params: { id: "d1" }, body: { newFreelancerId: "fl_2" } });
    assert.equal(error?.statusCode, 403, `${userId} is refused`);
  }
  assert.equal(db.writes.length, 0, "no proposal touched");

  const admin = await call(disputes.reassignFreelancer, { userId: "admin", params: { id: "d1" }, body: { newFreelancerId: "fl_2" } });
  assert.equal(admin.error, null);
  assert.equal(admin.res.body.message, "Project reassigned successfully");
});

// ------------------------------------------------------------------ kanban tasks
test("getKanbanTasks: only the client, the accepted expert, the project's manager, Admin and Subadmin", async () => {
  useDb();
  const result = async (userId, id = "p1") => {
    const { res, error } = await call(projects.getKanbanTasks, { userId, params: { id } });
    return error ? error.statusCode : res.body.data.map((task) => task.id);
  };
  for (const userId of ["client_1", "fl_1", "pm_a", "admin", "subadmin"]) {
    assert.deepEqual(await result(userId), ["t1"], `${userId} sees the tasks`);
  }
  for (const userId of ["client_2", "fl_2", "pm_b", "pm_c"]) {
    assert.equal(await result(userId), 403, `${userId} is refused`);
  }
  assert.equal(await result("admin", "missing"), 404);
  assert.equal(await result(undefined), 401);
});

// ------------------------------------------------------------------ escrow release
test("releaseEscrow: Admin only; the project's PM is refused before any payment is made", async () => {
  const db = useDb();
  for (const userId of ["pm_a", "client_1", "fl_1", "subadmin"]) {
    const { error } = await call(projects.releaseEscrow, { userId, params: { id: "p1" } });
    assert.equal(error?.statusCode, 403, `${userId} is refused`);
  }
  assert.equal(db.writes.length, 0, "no payment written");

  // Admin passes the guard and reaches the unchanged release logic (p2 has no accepted expert).
  const admin = await call(projects.releaseEscrow, { userId: "admin", params: { id: "p2" } });
  assert.equal(admin.error?.statusCode, 400);
  assert.match(admin.error.message, /No accepted freelancer proposal/);
});
