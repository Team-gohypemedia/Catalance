// A suspended PM's projects move to another PM (reassignProjectsFromProjectManager), and every move goes
// through the shared change of project manager (modules/projects/pm-handover.js applyManagerChange):
// a manager-history entry and the people told. In-memory fake database; no network.
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "postgresql://localhost:5432/catalance_test_unused";
process.env.JWT_SECRET = process.env.JWT_SECRET || "12345678901234567890123456789012";
process.env.PASSWORD_PEPPER = process.env.PASSWORD_PEPPER || "1234567890abcdef";

const { reassignProjectsFromProjectManager } = await import("../project-manager-assignment.service.js");
const { createPmHandover, setPmHandoverForTesting, PM_ASSIGNED_AUDIT_ACTION } = await import("../../modules/projects/pm-handover.js");
const { createFakeDb } = await import("../../modules/projects/__tests__/pm-handover-fake-db.mjs");

const seed = ({ withFreePm = true } = {}) => ({
  user: [
    { id: "pmOff", fullName: "Suresh Suspended", role: "PROJECT_MANAGER", status: "SUSPENDED", createdAt: new Date("2025-01-01") },
    ...(withFreePm ? [{ id: "pmB", fullName: "Rahul Verma", role: "PROJECT_MANAGER", status: "ACTIVE", email: "pmB@example.test", createdAt: new Date("2025-02-01") }] : []),
    { id: "client1", fullName: "Kiran Client", role: "CLIENT", status: "ACTIVE" },
    { id: "exp1", fullName: "Esha Expert", role: "FREELANCER", status: "ACTIVE" },
  ],
  project: [
    { id: "p1", title: "Shop website", status: "IN_PROGRESS", ownerId: "client1", managerId: "pmOff", budget: 20000, createdAt: new Date("2026-12-01") },
    { id: "p9", title: "Done", status: "COMPLETED", ownerId: "client1", managerId: "pmOff", budget: 20000, createdAt: new Date("2026-11-01") },
  ],
  proposal: [{ id: "prop1", projectId: "p1", freelancerId: "exp1", status: "ACCEPTED" }],
});

afterEach(() => setPmHandoverForTesting(null));

test("each moved project is recorded through the shared change, as an automatic reassignment", async () => {
  const db = createFakeDb(seed());
  const recorded = [];
  const summary = await reassignProjectsFromProjectManager({ dbClient: db, managerId: "pmOff", recordChange: async (args) => recorded.push(args) });

  assert.deepEqual(summary, { reassignedCount: 1, unassignedCount: 0 });
  assert.equal(db.tables.project.find((row) => row.id === "p1").managerId, "pmB");
  assert.equal(db.tables.project.find((row) => row.id === "p9").managerId, "pmOff", "finished projects stay");
  assert.equal(recorded.length, 1);
  const [args] = recorded;
  assert.equal(args.db, db);
  assert.equal(args.projectId, "p1");
  assert.equal(args.fromManagerId, "pmOff");
  assert.equal(args.toManagerId, "pmB");
  assert.equal(args.actorId, null);
  assert.equal(args.source, "auto_reassign");
  assert.equal(args.waitForNotices, false);
  assert.match(args.reason, /suspended/);
});

test("no free PM: the project loses its manager and that is recorded too", async () => {
  const db = createFakeDb(seed({ withFreePm: false }));
  const recorded = [];
  const summary = await reassignProjectsFromProjectManager({ dbClient: db, managerId: "pmOff", recordChange: async (args) => recorded.push(args) });
  assert.deepEqual(summary, { reassignedCount: 0, unassignedCount: 1 });
  assert.equal(recorded[0].toManagerId, null);
  assert.match(recorded[0].reason, /no other project manager was free/);
});

test("a failure while recording never stops the reassignment", async () => {
  const db = createFakeDb(seed());
  const original = console.error;
  console.error = () => {};
  try {
    const summary = await reassignProjectsFromProjectManager({
      dbClient: db,
      managerId: "pmOff",
      recordChange: async () => {
        throw new Error("audit table down");
      },
    });
    assert.deepEqual(summary, { reassignedCount: 1, unassignedCount: 0 });
  } finally {
    console.error = original;
  }
});

test("by default the real shared change runs on the same database: history entry, client, expert and new PM told", async () => {
  const db = createFakeDb(seed());
  const notes = [];
  const emails = [];
  setPmHandoverForTesting(
    createPmHandover({
      prisma: createFakeDb({}), // never used: the reassignment passes its own database
      logger: { warn() {}, info() {}, error() {} },
      notifyUser: async (userId, payload) => notes.push({ userId, payload }),
      sendEmail: async (payload) => emails.push(payload) && true,
      emitChat: async () => null,
      loadHealth: null,
      frontendUrl: async () => "https://app.test",
    })
  );

  await reassignProjectsFromProjectManager({ dbClient: db, managerId: "pmOff" });

  const audit = db.tables.engagementAdminAuditLog;
  assert.equal(audit.length, 1);
  assert.equal(audit[0].action, PM_ASSIGNED_AUDIT_ACTION);
  assert.equal(audit[0].newValue.source, "auto_reassign");
  assert.equal(audit[0].oldValue.managerId, "pmOff");
  assert.equal(audit[0].adminId, null);

  // The notices go out in the background; let them finish.
  for (let i = 0; i < 50 && (notes.length < 3 || emails.length < 1); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual([...new Set(notes.map((note) => note.userId))].sort(), ["client1", "exp1", "pmB"]);
  assert.match(emails[0].text, /Why: The previous project manager's account was suspended\. \(automatic\)/);
  assert.equal(db.tables.chatMessage.length, 1);
});
