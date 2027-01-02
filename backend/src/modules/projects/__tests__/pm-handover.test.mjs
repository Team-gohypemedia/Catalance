// "Assign human PM" (modules/projects/pm-handover.js): the PMs to choose from, assigning (the AI takes the
// chat over, history, people told), give back to the AI, the manager history and the shared change used by
// the admin path and the automatic reassignment. In-memory fake database; no network.
import test from "node:test";
import assert from "node:assert/strict";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "postgresql://localhost:5432/catalance_test_unused";
process.env.JWT_SECRET = process.env.JWT_SECRET || "12345678901234567890123456789012";
process.env.PASSWORD_PEPPER = process.env.PASSWORD_PEPPER || "1234567890abcdef";

const {
  createPmHandover,
  canChooseProjectManager,
  HISTORY_KIND,
  MANAGER_CHANGE_SOURCE,
  ONLY_ADMIN_ASSIGNS_MESSAGE,
  PM_ASSIGNED_AUDIT_ACTION,
  PM_CAPACITY,
} = await import("../pm-handover.js");
const { createFakeDb } = await import("./pm-handover-fake-db.mjs");

const NOW = new Date("2026-12-31T06:30:00.000Z");
const PAST = new Date("2026-12-28T12:00:00.000Z");
const FUTURE = new Date("2027-01-05T12:00:00.000Z");

const user = (id, fullName, role, extra = {}) => ({ id, fullName, role, status: "ACTIVE", email: `${id}@example.test`, ...extra });

const seed = () => {
  const fullProjects = Array.from({ length: PM_CAPACITY }, (_, index) => ({
    id: `full${index}`,
    title: `Busy ${index}`,
    status: "IN_PROGRESS",
    ownerId: "client1",
    managerId: "pmFull",
  }));
  return {
    user: [
      user("admin1", "Asha Admin", "ADMIN"),
      user("pmA", "Priya Sharma", "PROJECT_MANAGER"),
      user("pmB", "Rahul Verma", "PROJECT_MANAGER"),
      user("pmFull", "Farah Khan", "PROJECT_MANAGER"),
      user("pmWeb", "Wasim Web", "PROJECT_MANAGER", { managerProfile: { profileDetails: { allowedServiceKeys: ["web-development"] } } }),
      user("pmOff", "Suresh Suspended", "PROJECT_MANAGER", { status: "SUSPENDED" }),
      user("client1", "Kiran Client", "CLIENT"),
      user("exp1", "Esha Expert", "FREELANCER"),
    ],
    project: [
      { id: "p1", title: "Shop website", status: "IN_PROGRESS", ownerId: "client1", managerId: "pmA", serviceKey: "seo" },
      { id: "p2", title: "Logo refresh", status: "IN_PROGRESS", ownerId: "client1", managerId: "pmB", serviceKey: "seo" },
      { id: "p3", title: "Old job", status: "COMPLETED", ownerId: "client1", managerId: "pmB" },
      { id: "p4", title: "On hold", status: "PAUSED", ownerId: "client1", managerId: "pmB" },
      ...fullProjects,
    ],
    proposal: [{ id: "prop1", projectId: "p1", freelancerId: "exp1", status: "ACCEPTED" }],
    aiPmProject: [
      { id: "ai1", projectId: "p1", status: "ACTIVE", humanPmId: "pmA", clientId: "client1", freelancerId: "exp1", takeoverById: null, takeoverAt: null },
      { id: "ai4", projectId: "p4", status: "PAUSED", humanPmId: "pmB", clientId: "client1", takeoverById: null },
    ],
    aiPmEscalation: [
      {
        id: "esc1",
        aiProjectId: "ai1",
        status: "OPEN",
        title: "Expert silent",
        whatHappened: "No reply for 3 days",
        triedSoFar: "Sent two reminders on WhatsApp",
        decisionNeeded: "Replace the expert or wait",
        createdAt: PAST,
      },
      { id: "esc2", aiProjectId: "ai1", status: "RESOLVED", title: "Old", whatHappened: "x", triedSoFar: "old try", decisionNeeded: "x", createdAt: PAST },
      { id: "esc4", aiProjectId: "ai4", status: "OPEN", title: "Client silent", whatHappened: "x", decisionNeeded: "x", createdAt: PAST },
    ],
    aiPmTask: [
      { id: "t1", aiProjectId: "ai1", title: "Home page design", dueDate: PAST, status: "IN_PROGRESS" },
      { id: "t2", aiProjectId: "ai1", title: "Product pages", dueDate: FUTURE, status: "TODO" },
      { id: "t3", aiProjectId: "ai1", title: "Logo files", dueDate: PAST, status: "COMPLETED" },
    ],
  };
};

const healthFor = () => ({
  problem: "The expert has not replied for 3 days.",
  health: {
    status: "STUCK",
    reason: "Waiting on the expert since 28 Dec.",
    lateTasks: [{ title: "Home page design", dueDate: PAST.toISOString(), role: "EXPERT" }],
    tasks: { total: 3, done: 1, late: 1 },
  },
});

const setup = ({ data = seed(), loadHealth = async () => healthFor() } = {}) => {
  const clock = { now: NOW };
  const db = createFakeDb(data, { now: () => clock.now });
  const notes = [];
  const emails = [];
  const emitted = [];
  const service = createPmHandover({
    prisma: db,
    now: () => clock.now,
    logger: { warn() {}, info() {}, error() {} },
    notifyUser: async (userId, payload, shouldEmail = true) => {
      notes.push({ userId, payload, shouldEmail });
      return true;
    },
    sendEmail: async (payload) => {
      emails.push(payload);
      return true;
    },
    emitChat: async (conversationId, message) => emitted.push({ conversationId, message }),
    loadHealth,
    frontendUrl: async () => "https://app.test",
  });
  return { db, service, notes, emails, emitted, clock };
};

const audits = (db) => db.tables.engagementAdminAuditLog;
const runLogs = (db) => db.tables.aiPmRunLog;
const aiRow = (db, id = "ai1") => db.tables.aiPmProject.find((row) => row.id === id);
const projectRow = (db, id = "p1") => db.tables.project.find((row) => row.id === id);

const rejects = async (promise, statusCode, pattern) => {
  await assert.rejects(promise, (error) => {
    assert.equal(error.statusCode, statusCode, `status ${error.statusCode}: ${error.message}`);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
};

// ------------------------------------------------------------------ managers

test("managers: running projects, waiting decisions, capacity and isYou", async () => {
  const { service } = setup();
  const rows = await service.listManagers({ actorId: "pmA" });
  const byId = Object.fromEntries(rows.map((row) => [row.id, row]));

  assert.deepEqual(Object.keys(byId).sort(), ["pmA", "pmB", "pmFull", "pmWeb"], "only active project managers");
  assert.deepEqual(byId.pmA, { id: "pmA", name: "Priya Sharma", runningProjects: 1, waitingDecisions: 1, capacity: 10, atCapacity: false, isYou: true });
  // p3 (completed) and p4 (paused) are not running; p4's open decision still waits on pmB.
  assert.equal(byId.pmB.runningProjects, 1);
  assert.equal(byId.pmB.waitingDecisions, 1);
  assert.equal(byId.pmB.isYou, false);
  assert.equal(byId.pmFull.runningProjects, 10);
  assert.equal(byId.pmFull.atCapacity, true);
});

// ------------------------------------------------------------------ assign

test("assign-pm: an admin hands the project over; the AI takes over, history written, everyone told", async () => {
  const { db, service, notes, emails, emitted } = setup();
  const result = await service.assignPm({
    projectId: "p1",
    actorId: "admin1", // round 7 (S3): only an admin assigns or changes the PM
    pmId: "pmB",
    reason: "  Expert silent,   needs a senior PM ",
    waitForNotices: true,
  });

  assert.deepEqual(result.data, { projectId: "p1", manager: { id: "pmB", name: "Rahul Verma" }, mode: "HUMAN" });
  assert.equal(projectRow(db).managerId, "pmB");
  assert.match(result.message, /Rahul Verma now manages "Shop website"\. The AI has stopped writing/);

  // The AI: same take-over state as "Take over", taken by the new PM, and its human PM follows.
  const ai = aiRow(db);
  assert.equal(ai.takeoverById, "pmB");
  assert.equal(ai.humanPmId, "pmB");
  assert.equal(new Date(ai.takeoverAt).toISOString(), NOW.toISOString());
  assert.equal(runLogs(db).length, 1);
  const log = runLogs(db)[0];
  assert.equal(log.kind, "MANUAL");
  assert.equal(log.trigger, "take_over:admin1");
  assert.equal(log.changes[0].action, "take_over");
  assert.equal(log.changes[0].by, "admin1");
  assert.equal(log.changes[0].set.takeoverById, "pmB");
  assert.equal(log.changes[0].auditLogged, true);

  // The audit entry.
  assert.equal(audits(db).length, 1);
  const audit = audits(db)[0];
  assert.equal(audit.action, PM_ASSIGNED_AUDIT_ACTION);
  assert.equal(audit.entityType, "PROJECT");
  assert.equal(audit.entityId, "p1");
  assert.equal(audit.adminId, "admin1");
  assert.equal(audit.targetUserId, "pmB");
  assert.equal(audit.oldValue.managerId, "pmA");
  assert.equal(audit.newValue.managerId, "pmB");
  assert.equal(audit.newValue.source, MANAGER_CHANGE_SOURCE.ASSIGN);
  assert.equal(audit.reason, "Expert silent, needs a senior PM");
  assert.deepEqual(result.history, {
    at: NOW.toISOString(),
    kind: HISTORY_KIND.ASSIGNED,
    from: { id: "pmA", name: "Priya Sharma" },
    to: { id: "pmB", name: "Rahul Verma" },
    by: { id: "admin1", name: "Asha Admin" },
    reason: "Expert silent, needs a senior PM",
  });

  // Told: the project chat (client and expert see it), their notifications, and the new PM's handover.
  assert.deepEqual(result.notified, { newPm: true, client: true, expert: true });
  const conversation = db.tables.chatConversation[0];
  assert.equal(conversation.service, "CHAT:p1:client1:exp1");
  const chat = db.tables.chatMessage;
  assert.equal(chat.length, 1);
  assert.equal(chat[0].senderId, "pmB");
  assert.equal(chat[0].senderRole, "PROJECT_MANAGER");
  assert.match(chat[0].content, /^Your project manager is now Rahul Verma\./);
  assert.equal(emitted.length, 1);

  const toClient = notes.find((note) => note.userId === "client1");
  assert.match(toClient.payload.message, /Your project manager is now Rahul Verma/);
  assert.equal(toClient.payload.audience, "client");
  const toExpert = notes.find((note) => note.userId === "exp1");
  assert.match(toExpert.payload.message, /Your project manager is now Rahul Verma/);
  assert.equal(toExpert.payload.audience, "freelancer");

  const toPm = notes.filter((note) => note.userId === "pmB");
  assert.equal(toPm.length, 1, "one handover, not the short 'New project assigned' note");
  assert.equal(toPm[0].shouldEmail, false);
  assert.equal(toPm[0].payload.data.link, "project-manager/projects/p1?tab=messages");
  assert.match(toPm[0].payload.message, /You now manage "Shop website"\. Stuck: The expert has not replied for 3 days\. 2 pending tasks\./);
  assert.doesNotMatch(toPm[0].payload.message, /\n/, "one line for WhatsApp");

  assert.equal(emails.length, 1);
  assert.equal(emails[0].to, "pmB@example.test");
  const body = emails[0].text;
  assert.match(body, /You are now the project manager for "Shop website"/);
  assert.match(body, /Why: Expert silent, needs a senior PM \(by Asha Admin\)/);
  assert.match(body, /What is stuck:\n- The expert has not replied for 3 days\.\n- Waiting on the expert since 28 Dec\./);
  assert.match(body, /What was tried:\n- Sent two reminders on WhatsApp/);
  assert.doesNotMatch(body, /old try/, "resolved decisions are not in the handover");
  assert.match(body, /- Home page design \(due 28 Dec, late\)/);
  assert.match(body, /- Product pages \(due 5 Jan\)/);
  assert.doesNotMatch(body, /Logo files/, "done tasks are not pending");
  assert.match(body, /Give back to AI/);
  assert.match(body, /https:\/\/app\.test\/project-manager\/projects\/p1\?tab=messages/);
  assert.match(emails[0].html, /<ul>/);
});

test("assign-pm: an admin may assign on any project", async () => {
  const { db, service } = setup();
  const result = await service.assignPm({ projectId: "p2", actorId: "admin1", pmId: "pmA", reason: "Rebalancing load" });
  assert.equal(result.data.manager.id, "pmA");
  assert.equal(projectRow(db, "p2").managerId, "pmA");
  assert.equal(audits(db)[0].adminId, "admin1");
  assert.equal(audits(db)[0].oldValue.managerId, "pmB");
});

test("assign-pm (round 7): a project manager can't assign or change the project manager", async () => {
  const { db, service, notes } = setup();
  // The project's own PM handing it to someone else, and another PM taking a project that is not theirs.
  await rejects(service.assignPm({ projectId: "p1", actorId: "pmA", pmId: "pmB", reason: "Hand over" }), 403, /^Only an admin can assign or change the project manager\.$/);
  await rejects(service.assignPm({ projectId: "p1", actorId: "pmB", pmId: "pmB", reason: "Taking it" }), 403);
  await rejects(service.assignPm({ projectId: "p2", actorId: "pmB", pmId: "pmA", reason: "Going on leave" }), 403, /Only an admin/);
  // Nothing changed and nobody was told.
  assert.equal(projectRow(db).managerId, "pmA");
  assert.equal(projectRow(db, "p2").managerId, "pmB");
  assert.equal(aiRow(db).takeoverById, null);
  assert.equal(audits(db).length, 0);
  assert.equal(runLogs(db).length, 0);
  assert.equal(notes.length, 0);

  // The project's own PM may still take the chat over from the AI (pmId = themselves).
  const takeOver = await service.assignPm({ projectId: "p1", actorId: "pmA", pmId: "pmA", reason: "I will talk to the client" });
  assert.equal(takeOver.data.mode, "HUMAN");
  assert.equal(aiRow(db).takeoverById, "pmA");
  assert.equal(projectRow(db).managerId, "pmA");
  // ... and give it back.
  const back = await service.giveBackToAi({ projectId: "p1", actorId: "pmA" });
  assert.equal(back.data.mode, "AI");
  assert.equal(aiRow(db).takeoverById, null);
});

test("canChooseProjectManager (round 7): an admin any PM, anyone else only themselves", () => {
  assert.equal(canChooseProjectManager({ isAdmin: true, actorId: "admin1", pmId: "pmB" }), true);
  assert.equal(canChooseProjectManager({ isAdmin: false, actorId: "pmA", pmId: "pmA" }), true);
  assert.equal(canChooseProjectManager({ isAdmin: false, actorId: " pmA ", pmId: "pmA" }), true);
  assert.equal(canChooseProjectManager({ isAdmin: false, actorId: "pmA", pmId: "pmB" }), false);
  assert.equal(canChooseProjectManager({ isAdmin: false, actorId: "", pmId: "" }), false);
  assert.equal(canChooseProjectManager(), false);
  assert.equal(ONLY_ADMIN_ASSIGNS_MESSAGE, "Only an admin can assign or change the project manager.");
});

test("assign-pm: a project manager can't act on a project they don't manage", async () => {
  const { db, service } = setup();
  await rejects(service.assignPm({ projectId: "p2", actorId: "pmA", pmId: "pmA", reason: "Taking it" }), 403);
  await rejects(service.assignPm({ projectId: "nope", actorId: "admin1", pmId: "pmA", reason: "Taking it" }), 404);
  await rejects(service.assignPm({ projectId: "p1", actorId: null, pmId: "pmB", reason: "Taking it" }), 401);
  assert.equal(projectRow(db, "p2").managerId, "pmB");
  assert.equal(audits(db).length, 0);
});

test("assign-pm: the new PM must be an active project manager", async () => {
  const { db, service } = setup();
  await rejects(service.assignPm({ projectId: "p1", actorId: "admin1", pmId: "pmOff", reason: "Try" }), 400, /not active/);
  await rejects(service.assignPm({ projectId: "p1", actorId: "admin1", pmId: "pmOff", reason: "Try", force: true }), 400, /not active/);
  await rejects(service.assignPm({ projectId: "p1", actorId: "admin1", pmId: "exp1", reason: "Try" }), 400, /active project manager/);
  await rejects(service.assignPm({ projectId: "p1", actorId: "admin1", pmId: "admin1", reason: "Try" }), 400, /active project manager/);
  await rejects(service.assignPm({ projectId: "p1", actorId: "admin1", pmId: "ghost", reason: "Try" }), 400);
  assert.equal(projectRow(db).managerId, "pmA");
  assert.equal(aiRow(db).takeoverById, null);
});

test("assign-pm: a PM to choose and a reason of 3 to 300 characters", async () => {
  const { service } = setup();
  await rejects(service.assignPm({ projectId: "p1", actorId: "pmA", pmId: "", reason: "Fine reason" }), 400, /Choose a project manager/);
  await rejects(service.assignPm({ projectId: "p1", actorId: "pmA", pmId: "pmB", reason: "ok" }), 400, /3 to 300/);
  await rejects(service.assignPm({ projectId: "p1", actorId: "pmA", pmId: "pmB", reason: "x".repeat(301) }), 400, /3 to 300/);
  await rejects(service.assignPm({ projectId: "p1", actorId: "pmA", pmId: "pmB" }), 400, /3 to 300/);
  await rejects(service.assignPm({ projectId: "p1", actorId: "admin1", pmId: "pmB", reason: "Fine", force: "yes" }), 400);
});

test("assign-pm: capacity; only an admin may force", async () => {
  const { db, service } = setup();
  await rejects(service.assignPm({ projectId: "p1", actorId: "admin1", pmId: "pmFull", reason: "Busy PM" }), 409, /10 active projects/);
  await rejects(service.assignPm({ projectId: "p1", actorId: "pmA", pmId: "pmFull", reason: "Busy PM", force: true }), 403, /Only an admin/);
  assert.equal(projectRow(db).managerId, "pmA");

  const forced = await service.assignPm({ projectId: "p1", actorId: "admin1", pmId: "pmFull", reason: "Only one who knows the client", force: true });
  assert.equal(forced.data.manager.id, "pmFull");
  assert.equal(projectRow(db).managerId, "pmFull");
});

test("assign-pm: the same service rule as the admin path; an admin may force past it", async () => {
  const { db, service } = setup();
  await rejects(service.assignPm({ projectId: "p1", actorId: "admin1", pmId: "pmWeb", reason: "Web expert" }), 400, /not eligible/);
  const forced = await service.assignPm({ projectId: "p1", actorId: "admin1", pmId: "pmWeb", reason: "Web expert", force: true });
  assert.equal(forced.data.manager.id, "pmWeb");
  assert.equal(projectRow(db).managerId, "pmWeb");
});

test("assign-pm: choosing the current manager is a take-over only", async () => {
  const { db, service, notes, emails } = setup();
  const result = await service.assignPm({ projectId: "p1", actorId: "pmA", pmId: "pmA", reason: "I will handle the client" });

  assert.equal(result.data.mode, "HUMAN");
  assert.equal(aiRow(db).takeoverById, "pmA");
  assert.equal(projectRow(db).managerId, "pmA");
  assert.equal(audits(db).length, 0, "no change of manager, so no assignment entry");
  assert.equal(runLogs(db).length, 1);
  assert.equal(runLogs(db)[0].changes[0].action, "take_over");
  assert.equal(runLogs(db)[0].changes[0].reason, "I will handle the client");
  assert.equal(runLogs(db)[0].changes[0].auditLogged, undefined);
  assert.equal(result.history.kind, HISTORY_KIND.TAKEN_OVER);
  assert.deepEqual(result.notified, { newPm: false, client: false, expert: false });
  assert.equal(notes.length, 0);
  assert.equal(emails.length, 0);
  assert.equal(db.tables.chatMessage.length, 0);

  // Again: nothing new is written.
  const again = await service.assignPm({ projectId: "p1", actorId: "pmA", pmId: "pmA", reason: "Still me" });
  assert.match(again.message, /already handling/);
  assert.equal(runLogs(db).length, 1);
  assert.equal(again.history.kind, HISTORY_KIND.TAKEN_OVER);
});

test("assign-pm: the current manager on a project without the AI has nothing to take over", async () => {
  const { service } = setup();
  await rejects(service.assignPm({ projectId: "p2", actorId: "pmB", pmId: "pmB", reason: "Mine" }), 409, /nothing to take over/);
});

test("assign-pm: a project without the AI changes manager, with no take-over", async () => {
  const { db, service, notes } = setup();
  const result = await service.assignPm({ projectId: "p2", actorId: "admin1", pmId: "pmA", reason: "Going on leave", waitForNotices: true });
  assert.equal(projectRow(db, "p2").managerId, "pmA");
  assert.doesNotMatch(result.message, /AI/);
  assert.equal(runLogs(db).length, 0);
  assert.equal(audits(db)[0].newValue.aiTakenOver, false);
  // No expert hired: no chat post, the client is still told.
  assert.equal(db.tables.chatMessage.length, 0);
  assert.deepEqual(result.notified, { newPm: true, client: true, expert: false });
  assert.ok(notes.some((note) => note.userId === "client1"));
});

test("assign-pm: a change made by someone else in the meantime is refused", async () => {
  const { db, service } = setup();
  db.project.updateMany = async () => ({ count: 0 });
  await rejects(service.assignPm({ projectId: "p1", actorId: "admin1", pmId: "pmB", reason: "Hand over" }), 409, /a moment ago/);
  assert.equal(audits(db).length, 0);
  assert.equal(aiRow(db).takeoverById, null);
});

test("assign-pm: the notices go out in the background; notified lists who is told", async () => {
  const { service, notes } = setup();
  const result = await service.assignPm({ projectId: "p1", actorId: "admin1", pmId: "pmB", reason: "Hand over" });
  assert.deepEqual(result.notified, { newPm: true, client: true, expert: true });
  const sent = await result.noticesDone;
  assert.deepEqual(sent, { newPm: true, client: true, expert: true });
  assert.deepEqual([...new Set(notes.map((note) => note.userId))].sort(), ["client1", "exp1", "pmB"]);
});

test("handover: without project health the open AI decisions say what is stuck", async () => {
  const { service, emails } = setup({ loadHealth: async () => null });
  await service.assignPm({ projectId: "p1", actorId: "admin1", pmId: "pmB", reason: "Hand over", waitForNotices: true });
  assert.match(emails[0].text, /What is stuck:\n- Expert silent: No reply for 3 days/);
  assert.match(emails[0].text, /- Home page design \(due 28 Dec, late\)/);
});

test("handover: a failing project-health module never stops the assignment", async () => {
  const { db, service, emails } = setup({
    loadHealth: async () => {
      throw new Error("health broke");
    },
  });
  await service.assignPm({ projectId: "p1", actorId: "admin1", pmId: "pmB", reason: "Hand over", waitForNotices: true });
  assert.equal(projectRow(db).managerId, "pmB");
  assert.match(emails[0].text, /Expert silent: No reply for 3 days/);
});

test("handover: by default project-health.js is read lazily and its sentence says what is stuck", async () => {
  const { createFakeDb: makeDb } = await import("./pm-handover-fake-db.mjs");
  const data = seed();
  data.project[0].customSop = { phases: [{ id: "1", name: "Plan" }], tasks: [{ id: "1", phase: "1", title: "Brief" }] };
  const db = makeDb(data, { now: () => NOW });
  const emails = [];
  const service = createPmHandover({
    prisma: db,
    now: () => NOW,
    logger: { warn() {}, info() {}, error() {} },
    notifyUser: async () => true,
    sendEmail: async (payload) => emails.push(payload) && true,
    emitChat: async () => null,
    frontendUrl: async () => "https://app.test",
  });
  await service.assignPm({ projectId: "p1", actorId: "admin1", pmId: "pmB", reason: "Hand over", waitForNotices: true });
  assert.equal(projectRow(db).managerId, "pmB");
  assert.ok(
    db.calls.some((call) => call.model === "project" && call.op === "findMany" && JSON.stringify(call.args.where?.id) === JSON.stringify({ in: ["p1"] })),
    "project-health.js loaded the project"
  );
  assert.match(emails[0].text, /What is stuck:\n- \S/);
});

// ------------------------------------------------------------------ give back

test("give-back: clears the take-over and logs it with the note", async () => {
  const { db, service } = setup();
  await service.assignPm({ projectId: "p1", actorId: "admin1", pmId: "pmB", reason: "Hand over" });
  const result = await service.giveBackToAi({ projectId: "p1", actorId: "pmB", note: "Expert replied, all fine" });

  assert.deepEqual(result.data, { projectId: "p1", mode: "AI" });
  assert.match(result.message, /Given back to the AI/);
  assert.equal(aiRow(db).takeoverById, null);
  assert.equal(aiRow(db).takeoverAt, null);
  assert.equal(aiRow(db).humanPmId, "pmB", "alerts still go to the PM");
  const log = runLogs(db).at(-1);
  assert.equal(log.trigger, "hand_back:pmB");
  assert.equal(log.changes[0].action, "hand_back");
  assert.equal(log.changes[0].note, "Expert replied, all fine");
  assert.deepEqual(result.history, {
    at: NOW.toISOString(),
    kind: HISTORY_KIND.HANDED_BACK,
    from: { id: "pmB", name: "Rahul Verma" },
    to: null,
    by: { id: "pmB", name: "Rahul Verma" },
    reason: "Expert replied, all fine",
  });
});

test("give-back: who may do it, and only while taken over", async () => {
  const { db, service } = setup();
  await rejects(service.giveBackToAi({ projectId: "p1", actorId: "pmA" }), 409, /already handling/);
  await rejects(service.giveBackToAi({ projectId: "p2", actorId: "pmB" }), 409, /not running/);
  aiRow(db).takeoverById = "pmA";
  await rejects(service.giveBackToAi({ projectId: "p1", actorId: "pmB" }), 403);
  await rejects(service.giveBackToAi({ projectId: "p1", actorId: "pmA", note: "x".repeat(301) }), 400);
  const byAdmin = await service.giveBackToAi({ projectId: "p1", actorId: "admin1" });
  assert.equal(byAdmin.history.by.id, "admin1");
  assert.equal(byAdmin.history.reason, null);
  assert.equal(aiRow(db).takeoverById, null);
});

test("give-back: on a paused AI the message says it stays quiet", async () => {
  const { db, service } = setup();
  aiRow(db, "ai4").takeoverById = "pmB";
  const result = await service.giveBackToAi({ projectId: "p4", actorId: "pmB" });
  assert.match(result.message, /paused/);
});

// ------------------------------------------------------------------ history

test("history: audit entries and the AI's take-over / hand-back merged, newest first", async () => {
  const data = seed();
  const at = (day) => new Date(`2026-12-${String(day).padStart(2, "0")}T05:00:00.000Z`);
  data.engagementAdminAuditLog = [
    {
      id: "a1",
      action: PM_ASSIGNED_AUDIT_ACTION,
      entityType: "PROJECT",
      entityId: "p1",
      adminId: null,
      targetUserId: "pmB",
      oldValue: { managerId: "pmOff", managerName: "Suresh Suspended" },
      newValue: { managerId: "pmB", managerName: "Rahul Verma", source: "auto_reassign" },
      reason: "The previous project manager's account was suspended.",
      createdAt: at(1),
    },
    {
      id: "a2",
      action: PM_ASSIGNED_AUDIT_ACTION,
      entityType: "PROJECT",
      entityId: "p1",
      adminId: "admin1",
      targetUserId: "pmA",
      oldValue: { managerId: "pmB", managerName: "Rahul Verma" },
      newValue: { managerId: "pmA", managerName: "Priya Sharma", source: "admin_change" },
      reason: "Changed by an admin on the project page.",
      createdAt: at(5),
    },
    { id: "other", action: "PROJECT_EXPERT_CHANGED", entityType: "PROJECT", entityId: "p1", createdAt: at(6) },
    { id: "elsewhere", action: PM_ASSIGNED_AUDIT_ACTION, entityType: "PROJECT", entityId: "p2", newValue: {}, createdAt: at(7) },
  ];
  // The engine's own take-over / hand-back (AI PM page), then the ones written here.
  data.aiPmRunLog = [
    { id: "l1", aiProjectId: "ai1", kind: "MANUAL", trigger: "take_over:pmA", startedAt: at(10), changes: [{ at: at(10).toISOString(), entity: "project", id: "ai1", action: "take_over", by: "pmA", set: { takeoverById: "pmA" } }] },
    { id: "l2", aiProjectId: "ai1", kind: "MANUAL", trigger: "hand_back", startedAt: at(11), changes: [{ at: at(11).toISOString(), entity: "project", id: "ai1", action: "hand_back", by: null, set: { takeoverById: null } }] },
    { id: "l3", aiProjectId: "ai1", kind: "MANUAL", trigger: "pause:pmA", startedAt: at(12), changes: [{ at: at(12).toISOString(), action: "pause", by: "pmA" }] },
    { id: "l4", aiProjectId: "ai1", kind: "DAILY", trigger: "take_over_like", startedAt: at(13), changes: [{ action: "take_over", by: "x", set: { takeoverById: "x" } }] },
  ];
  const { service, clock } = setup({ data });
  await service.assignPm({ projectId: "p1", actorId: "admin1", pmId: "pmB", reason: "Senior needed" }); // 31 Dec 12:00 IST
  clock.now = new Date(NOW.getTime() + 60 * 60 * 1000);
  await service.giveBackToAi({ projectId: "p1", actorId: "pmB", note: "Solved" }); // an hour later

  const history = await service.managerHistory({ projectId: "p1", actorId: "pmB" });
  assert.deepEqual(
    history.map((entry) => `${entry.at.slice(0, 13)} ${entry.kind}`),
    [
      "2026-12-31T07 HANDED_BACK", // give back
      "2026-12-31T06 ASSIGNED", // assign-pm (its take-over is shown once, here)
      "2026-12-11T05 HANDED_BACK", // engine hand-back
      "2026-12-10T05 TAKEN_OVER", // engine take-over ("Take over" on the AI PM page)
      "2026-12-05T05 ASSIGNED", // admin change
      "2026-12-01T05 AUTO_REASSIGNED", // PM suspended
    ]
  );

  const giveBack = history.find((entry) => entry.kind === HISTORY_KIND.HANDED_BACK && entry.reason === "Solved");
  assert.deepEqual(giveBack.from, { id: "pmB", name: "Rahul Verma" }, "the PM who had the chat");
  const engineHandBack = history.find((entry) => entry.at.startsWith("2026-12-11"));
  assert.deepEqual(engineHandBack.from, { id: "pmA", name: "Priya Sharma" }, "worked out from the take-over before it");
  assert.equal(engineHandBack.by, null);
  const takeOver = history.find((entry) => entry.kind === HISTORY_KIND.TAKEN_OVER);
  assert.deepEqual(takeOver.to, { id: "pmA", name: "Priya Sharma" });
  assert.deepEqual(takeOver.by, { id: "pmA", name: "Priya Sharma" });
  const auto = history.find((entry) => entry.kind === HISTORY_KIND.AUTO_REASSIGNED);
  assert.deepEqual(auto.from, { id: "pmOff", name: "Suresh Suspended" });
  assert.deepEqual(auto.to, { id: "pmB", name: "Rahul Verma" });
  assert.equal(auto.by, null);
  const admin = history.find((entry) => entry.at.startsWith("2026-12-05"));
  assert.deepEqual(admin.by, { id: "admin1", name: "Asha Admin" });
  assert.equal(admin.reason, "Changed by an admin on the project page.");
});

test("history: only the project's PM or an admin may read it", async () => {
  const { service } = setup();
  await rejects(service.managerHistory({ projectId: "p1", actorId: "pmB" }), 403);
  assert.deepEqual(await service.managerHistory({ projectId: "p1", actorId: "pmA" }), []);
  assert.deepEqual(await service.managerHistory({ projectId: "p2", actorId: "admin1" }), []);
});

// ------------------------------------------------------------------ the shared change (admin path, automatic)

test("shared change, admin path: the expert is told too; the AI follows the new PM without a take-over", async () => {
  const { db, service, notes, emails } = setup();
  projectRow(db).managerId = "pmB"; // the admin PATCH already saved the new manager
  const result = await service.applyManagerChange({
    projectId: "p1",
    fromManagerId: "pmA",
    toManagerId: "pmB",
    actorId: "admin1",
    reason: "Changed by an admin on the project page.",
    source: MANAGER_CHANGE_SOURCE.ADMIN,
    waitForNotices: true,
  });

  assert.equal(result.entry.kind, HISTORY_KIND.ASSIGNED);
  assert.equal(audits(db)[0].newValue.source, "admin_change");
  assert.equal(aiRow(db).humanPmId, "pmB");
  assert.equal(aiRow(db).takeoverById, null, "the AI keeps running");
  assert.equal(runLogs(db)[0].changes[0].action, undefined);
  assert.equal(runLogs(db)[0].changes[0].set.humanPmId, "pmB");
  assert.ok(notes.some((note) => note.userId === "exp1" && /Your project manager is now Rahul Verma/.test(note.payload.message)));
  assert.ok(notes.some((note) => note.userId === "client1"));
  assert.deepEqual(result.notified, { newPm: true, client: true, expert: true });
  assert.match(emails[0].text, /The AI keeps sending its usual updates/);
  assert.match(emails[0].text, /\(by Asha Admin\)/);
});

test("shared change, automatic with no free PM: only recorded", async () => {
  const { db, service, notes } = setup();
  const result = await service.applyManagerChange({
    projectId: "p2",
    fromManagerId: "pmB",
    toManagerId: null,
    reason: "Suspended and no PM free.",
    source: MANAGER_CHANGE_SOURCE.AUTO,
    waitForNotices: true,
  });
  assert.equal(result.entry.kind, HISTORY_KIND.AUTO_REASSIGNED);
  assert.equal(result.entry.to, null);
  assert.equal(result.entry.by, null);
  assert.deepEqual(result.entry.from, { id: "pmB", name: "Rahul Verma" });
  assert.deepEqual(result.notified, { newPm: false, client: false, expert: false });
  assert.equal(notes.length, 0);
  assert.equal(audits(db).length, 1);
});

// ------------------------------------------------------------------ round 8 (P2): who is told, and the alert email

test("shared change (round 8): client and expert off → only the new manager is told; the chat note stays", async () => {
  const { db, service, notes, emails } = setup();
  projectRow(db).managerId = "pmB";
  const result = await service.applyManagerChange({
    projectId: "p1",
    fromManagerId: "pmA",
    toManagerId: "pmB",
    actorId: "admin1",
    reason: "Bulk move",
    source: MANAGER_CHANGE_SOURCE.ADMIN,
    waitForNotices: true,
    notifyClientAndExpert: false,
  });
  assert.equal(notes.filter((note) => note.userId === "client1" || note.userId === "exp1").length, 0, "no notice to the client or the expert");
  assert.ok(notes.some((note) => note.userId === "pmB"), "the new manager gets the in-app handover");
  assert.equal(emails.length, 1, "the handover email still goes out");
  assert.equal(result.notified.newPm, true);
  assert.equal(db.tables.chatMessage.length, 1, "the one-line note in the project chat is the record of the change");
});

test("shared change (round 8): new manager off and client and expert off → nobody is messaged", async () => {
  const { db, service, notes, emails } = setup();
  projectRow(db).managerId = "pmB";
  const result = await service.applyManagerChange({
    projectId: "p1",
    fromManagerId: "pmA",
    toManagerId: "pmB",
    actorId: "admin1",
    reason: "Bulk move",
    waitForNotices: true,
    notifyNewManager: false,
    notifyClientAndExpert: false,
  });
  assert.equal(notes.length, 0);
  assert.equal(emails.length, 0);
  assert.equal(result.notified.newPm, false);
  assert.equal(aiRow(db).humanPmId, "pmB", "the change itself is made");
});

test("shared change (round 8): background notices report who is being told", async () => {
  const { db, service } = setup();
  projectRow(db).managerId = "pmB";
  const result = await service.applyManagerChange({ projectId: "p1", fromManagerId: "pmA", toManagerId: "pmB", actorId: "admin1", reason: "Bulk move", notifyClientAndExpert: false });
  assert.deepEqual(result.notified, { newPm: true, client: false, expert: false });
  await result.noticesDone;
});

test("handover (round 8): the email goes to the manager's alert email when an admin set one", async () => {
  const data = seed();
  data.user = data.user.map((row) => (row.id === "pmB" ? { ...row, alertEmail: "Alerts.PmB@example.test" } : row));
  const { db, service, emails } = setup({ data });
  projectRow(db).managerId = "pmB";
  await service.applyManagerChange({ projectId: "p1", fromManagerId: "pmA", toManagerId: "pmB", actorId: "admin1", reason: "Cover", waitForNotices: true });
  assert.equal(emails[0].to, "alerts.pmb@example.test");
});
