// Round 8 (P2): Admin → Projects → "Shift end date" (modules/projects/project-date-shift.js).
// Fake prisma only (no database). Made-up projects. Proves that only plan dates move: no payment, billing month,
// price or money field is written, and done / approved work keeps its dates.
import test from "node:test";
import assert from "node:assert/strict";

import {
  DATES_SHIFTED_AUDIT_ACTION,
  MAX_BULK_SHIFT,
  checkShiftInput,
  createProjectDateShift,
  daysBetween,
  shiftCustomSop,
  shiftDayKey,
  shiftInstant,
  shiftTimelineText,
  shiftWeeklyTargets,
} from "../project-date-shift.js";

const NOW = new Date("2027-01-02T06:30:00.000Z"); // Saturday 2 Jan 2027, 12 pm in India
const due = (key) => new Date(`${key}T12:30:00.000Z`); // 6 pm India time that day
const istKey = (date) => new Date(new Date(date).getTime() + 330 * 60000).toISOString().slice(0, 10);

// ------------------------------------------------------------------ fake prisma

const MONEY_MODELS = ["payment", "projectBillingPeriod", "payoutRequest", "paymentVoid", "projectRefund"];

const createDb = (seed) => {
  const tables = {
    project: [],
    aiPmProject: [],
    aiPmPhase: [],
    aiPmTask: [],
    projectTask: [],
    engagementAdminAuditLog: [],
    aiPmRunLog: [],
    payment: [],
    projectBillingPeriod: [],
    ...structuredClone(seed),
  };
  const writes = [];
  const matchOne = (row, where = {}) =>
    Object.entries(where).every(([key, condition]) => {
      if (condition && typeof condition === "object" && !(condition instanceof Date)) {
        if ("in" in condition) return condition.in.includes(row[key]);
        if ("not" in condition) return condition.not === null ? row[key] !== null && row[key] !== undefined : row[key] !== condition.not;
      }
      return row[key] === condition;
    });
  const model = (name) => ({
    findUnique: async ({ where }) => {
      const row = tables[name].find((candidate) => matchOne(candidate, where));
      if (!row) return null;
      if (name === "project") {
        const ai = tables.aiPmProject.find((candidate) => candidate.projectId === row.id) || null;
        return structuredClone({ ...row, aiPm: ai ? { id: ai.id, status: ai.status, startDate: ai.startDate, endDate: ai.endDate } : null });
      }
      return structuredClone(row);
    },
    findMany: async ({ where = {} } = {}) => structuredClone(tables[name].filter((row) => matchOne(row, where))),
    update: async ({ where, data }) => {
      writes.push({ model: name, op: "update", where, data });
      const row = tables[name].find((candidate) => matchOne(candidate, where));
      if (!row) throw new Error(`${name} not found`);
      Object.assign(row, data);
      return structuredClone(row);
    },
    create: async ({ data }) => {
      writes.push({ model: name, op: "create", data });
      const row = { id: `${name}_${tables[name].length + 1}`, ...data };
      tables[name].push(row);
      return structuredClone(row);
    },
  });
  const db = Object.fromEntries(Object.keys(tables).map((name) => [name, model(name)]));
  db.$transaction = async (fn) => fn(db);
  db.tables = tables;
  db.writes = writes;
  return db;
};

const sop = {
  phases: [
    { id: "1", name: "Plan", timeline: "2026-12-10", status: "pending" },
    { id: "2", name: "Build", timeline: "2026-12-20", status: "pending" },
  ],
  tasks: [
    { id: "a", phase: "1", title: "Brief", timeline: "2026-12-05", status: "pending" },
    { id: "b", phase: "1", title: "Sitemap", timeline: "2026-12-08", status: "pending" },
    { id: "c", phase: "2", title: "Pages", timeline: "2026-12-18", status: "pending" },
    { id: "d", phase: "2", title: "Launch", timeline: "free text", status: "pending" },
  ],
};

const seed = () => ({
  project: [
    {
      id: "p1",
      title: "Shop website",
      status: "IN_PROGRESS",
      timeline: "by 20 Dec 2026",
      createdAt: new Date("2026-11-01T06:00:00Z"),
      customSop: JSON.stringify(sop),
      completedTasks: ["1-a", "1-b"], // the whole first part is done
      verifiedTasks: ["1-a"],
      deletedAt: null,
      budget: 50000,
      spent: 25000,
      paymentPlan: { steps: [50, 50] },
    },
    { id: "p2", title: "Old job", status: "COMPLETED", timeline: "", createdAt: NOW, customSop: null, completedTasks: [], verifiedTasks: [], deletedAt: null },
    { id: "p3", title: "Removed", status: "IN_PROGRESS", timeline: "", createdAt: NOW, customSop: null, completedTasks: [], verifiedTasks: [], deletedAt: NOW },
    { id: "p4", title: "No dates", status: "IN_PROGRESS", timeline: "6 weeks", createdAt: NOW, customSop: null, completedTasks: [], verifiedTasks: [], deletedAt: null },
  ],
  aiPmProject: [{ id: "ai1", projectId: "p1", status: "ACTIVE", startDate: new Date("2026-11-20T06:00:00Z"), endDate: due("2026-12-21"), settings: { paidAt: "2026-11-20T06:00:00.000Z" } }],
  aiPmPhase: [
    { id: "ph1", aiProjectId: "ai1", status: "APPROVED", dueDate: due("2026-12-10"), weeklyTargets: [], paymentStepStatus: "CONFIRMED", clientApprovedAt: due("2026-12-09") },
    {
      id: "ph2",
      aiProjectId: "ai1",
      status: "IN_PROGRESS",
      dueDate: due("2026-12-19"),
      weeklyTargets: [{ weekStart: "2026-12-14", weekEnd: "2026-12-19", taskRefs: ["2-c"], taskIds: ["t1"] }],
      paymentStepStatus: "NONE",
    },
  ],
  aiPmTask: [
    { id: "t1", aiProjectId: "ai1", phaseId: "ph2", status: "TODO", dueDate: due("2026-12-18") },
    { id: "t2", aiProjectId: "ai1", phaseId: "ph2", status: "IN_PROGRESS", dueDate: due("2026-12-19") },
    { id: "t3", aiProjectId: "ai1", phaseId: "ph2", status: "BLOCKED", dueDate: null },
    { id: "t4", aiProjectId: "ai1", phaseId: "ph1", status: "COMPLETED", dueDate: due("2026-12-09") },
    { id: "t5", aiProjectId: "ai1", phaseId: "ph2", status: "APPROVED", dueDate: due("2026-12-15") },
    { id: "t6", aiProjectId: "ai1", phaseId: "ph2", status: "VERIFIED", dueDate: due("2026-12-16") },
    { id: "t7", aiProjectId: "ai1", phaseId: "ph2", status: "CANCELLED", dueDate: due("2026-12-17") },
    { id: "t8", aiProjectId: "ai1", phaseId: "ph2", status: "CLAIMED_DONE", dueDate: due("2026-12-17") },
  ],
  projectTask: [
    { id: "k1", projectId: "p1", status: "TO_DO", deadline: due("2026-12-15") },
    { id: "k2", projectId: "p1", status: "DONE", deadline: due("2026-12-12") },
  ],
  payment: [{ id: "pay1", projectId: "p1", amount: 25000, status: "COMPLETED", createdAt: due("2026-11-20") }],
  projectBillingPeriod: [{ id: "bp1", projectId: "p1", periodNumber: 2, startsOn: due("2026-12-20"), status: "OPEN" }],
});

const service = (db) => createProjectDateShift({ prisma: db, now: () => NOW, logger: { info() {}, warn() {} } });

// ------------------------------------------------------------------ pure helpers

test("shift dates: the time of day stays; an AI date on a Sunday moves to the Monday", () => {
  const saturday = due("2026-12-19");
  assert.equal(shiftInstant(saturday, 30).toISOString(), "2027-01-18T12:30:00.000Z");
  assert.equal(istKey(shiftInstant(saturday, 1, { workingDay: true })), "2026-12-21", "Sunday 20 Dec → Monday 21 Dec");
  assert.equal(istKey(shiftInstant(saturday, 1)), "2026-12-20", "the old task board keeps any day");
  assert.equal(shiftInstant(null, 5), null);
  assert.equal(shiftDayKey("2026-12-31", 1), "2027-01-01");
  assert.equal(daysBetween("2026-12-21", "2027-01-20"), 30);
  assert.equal(daysBetween(due("2026-12-21"), "2026-12-21"), 0);
});

test("shift dates: Project.timeline moves only when it is a date", () => {
  assert.equal(shiftTimelineText("2026-12-20", 30), "2027-01-19");
  assert.equal(shiftTimelineText("by 20 Dec 2026", 30), "by 19 Jan 2027");
  assert.equal(shiftTimelineText("6 weeks", 30), null, "a length is not a date");
  assert.equal(shiftTimelineText("", 30), null);
});

test("shift dates: weekly targets land on Monday to Saturday again, with the same tasks", () => {
  const weeks = [{ weekStart: "2026-12-14", weekEnd: "2026-12-19", taskRefs: ["2-c"], taskIds: ["t1"] }];
  const moved = shiftWeeklyTargets(weeks, 30);
  assert.deepEqual(moved, [{ weekStart: "2027-01-11", weekEnd: "2027-01-16", taskRefs: ["2-c"], taskIds: ["t1"] }]);
  assert.equal(shiftWeeklyTargets([], 30).length, 0);
});

test("shift dates: the SOP moves open work only and keeps its type", () => {
  const out = shiftCustomSop(JSON.stringify(sop), 30, { completedTasks: ["1-a", "1-b"], verifiedTasks: [] });
  assert.equal(typeof out.value, "string");
  const value = JSON.parse(out.value);
  assert.equal(value.tasks.find((task) => task.id === "a").timeline, "2026-12-05", "done task keeps its date");
  assert.equal(value.tasks.find((task) => task.id === "c").timeline, "2027-01-17");
  assert.equal(value.tasks.find((task) => task.id === "d").timeline, "free text");
  assert.equal(value.phases[0].timeline, "2026-12-10", "a part whose tasks are all done keeps its date");
  assert.equal(value.phases[1].timeline, "2027-01-19");
  assert.deepEqual([out.tasks, out.phases], [1, 1]);
  const asObject = shiftCustomSop(sop, 1, {});
  assert.equal(typeof asObject.value, "object");
  assert.equal(shiftCustomSop(null, 5, {}), null);
});

test("shift dates: the admin's choice is checked", () => {
  assert.throws(() => checkShiftInput({ days: 10, reason: "" }, { now: NOW }), /reason/);
  assert.throws(() => checkShiftInput({ days: 0, reason: "Client asked" }, { now: NOW }), /whole number/);
  assert.throws(() => checkShiftInput({ days: 400, reason: "Client asked" }, { now: NOW }), /whole number/);
  assert.throws(() => checkShiftInput({ days: 2.5, reason: "Client asked" }, { now: NOW }), /whole number/);
  assert.throws(() => checkShiftInput({ mode: "date", endDate: "2026-12-31", reason: "Client asked" }, { now: NOW }), /past/);
  assert.throws(() => checkShiftInput({ mode: "date", endDate: "soon", reason: "Client asked" }, { now: NOW }), /new end date/);
  assert.deepEqual(checkShiftInput({ days: -3, reason: "  Undo   last move " }, { now: NOW }), { mode: "days", days: -3, endDate: null, reason: "Undo last move" });
  assert.equal(checkShiftInput({ mode: "date", endDate: "2027-01-02", reason: "Today" }, { now: NOW }).endDate, "2027-01-02");
});

// ------------------------------------------------------------------ the service

test("shift by days: the AI end, open parts and open tasks move; done work and money stay", async () => {
  const db = createDb(seed());
  const result = await service(db).shiftMany({ projectIds: ["p1"], mode: "days", days: 30, reason: "Client asked for more time", actorId: "admin1" });
  assert.equal(result.changed.length, 1);
  const [row] = result.changed;
  assert.equal(row.days, 30);
  assert.equal(istKey(db.tables.aiPmProject[0].endDate), "2027-01-20");
  assert.equal(db.tables.aiPmPhase.find((phase) => phase.id === "ph1").dueDate.toISOString(), due("2026-12-10").toISOString(), "approved part untouched");
  assert.equal(istKey(db.tables.aiPmPhase.find((phase) => phase.id === "ph2").dueDate), "2027-01-18", "19 Dec + 30 days = Monday 18 Jan");
  assert.equal(db.tables.aiPmPhase.find((phase) => phase.id === "ph2").weeklyTargets[0].weekStart, "2027-01-11");
  const taskDay = (id) => istKey(db.tables.aiPmTask.find((task) => task.id === id).dueDate);
  assert.equal(taskDay("t1"), "2027-01-18", "TODO moves (Sunday 17 → Monday 18)");
  assert.equal(taskDay("t2"), "2027-01-18", "IN_PROGRESS moves");
  assert.equal(taskDay("t8"), "2027-01-16", "CLAIMED_DONE moves");
  assert.equal(db.tables.aiPmTask.find((task) => task.id === "t3").dueDate, null, "no date stays no date");
  assert.equal(taskDay("t4"), "2026-12-09", "COMPLETED keeps its date");
  assert.equal(taskDay("t5"), "2026-12-15", "APPROVED keeps its date");
  assert.equal(taskDay("t6"), "2026-12-16", "VERIFIED keeps its date");
  assert.equal(taskDay("t7"), "2026-12-17", "CANCELLED keeps its date");
  assert.equal(istKey(db.tables.projectTask.find((task) => task.id === "k1").deadline), "2027-01-14");
  assert.equal(istKey(db.tables.projectTask.find((task) => task.id === "k2").deadline), "2026-12-12", "a DONE board task keeps its date");
  const project = db.tables.project.find((entry) => entry.id === "p1");
  assert.equal(project.timeline, "by 19 Jan 2027");
  assert.equal(JSON.parse(project.customSop).tasks.find((task) => task.id === "c").timeline, "2027-01-17");
  assert.equal(row.moved.tasks, 3);
  assert.equal(row.moved.phases, 1);
  assert.equal(istKey(row.endDateBefore), "2026-12-21");
  assert.equal(istKey(row.endDateAfter), "2027-01-20");

  // Money: nothing money-related is written, and the rows are byte-for-byte the same.
  const fresh = seed();
  assert.deepEqual(db.tables.payment, fresh.payment);
  assert.deepEqual(db.tables.projectBillingPeriod, fresh.projectBillingPeriod);
  assert.ok(db.writes.every((write) => !MONEY_MODELS.includes(write.model)), "no write to a payment or billing table");
  const allowed = { project: ["customSop", "timeline"], aiPmProject: ["endDate"], aiPmPhase: ["dueDate", "weeklyTargets"], aiPmTask: ["dueDate"], projectTask: ["deadline"] };
  for (const write of db.writes.filter((entry) => entry.op === "update")) {
    for (const key of Object.keys(write.data)) assert.ok(allowed[write.model]?.includes(key), `${write.model}.${key} must not be written`);
  }
  assert.equal(project.budget, 50000);
  assert.equal(project.spent, 25000);
  assert.deepEqual(project.paymentPlan, { steps: [50, 50] });
  assert.equal(db.tables.aiPmPhase.find((phase) => phase.id === "ph1").paymentStepStatus, "CONFIRMED");
  assert.deepEqual(db.tables.aiPmProject[0].settings, { paidAt: "2026-11-20T06:00:00.000Z" });
  assert.equal(db.tables.aiPmProject[0].startDate.toISOString(), "2026-11-20T06:00:00.000Z", "the start (billing months count from it) stays");

  // The record: an audit note with the reason, and the AI PM run log.
  const [audit] = db.tables.engagementAdminAuditLog;
  assert.equal(audit.action, DATES_SHIFTED_AUDIT_ACTION);
  assert.equal(audit.entityId, "p1");
  assert.equal(audit.adminId, "admin1");
  assert.equal(audit.reason, "Client asked for more time");
  assert.equal(audit.newValue.days, 30);
  const [log] = db.tables.aiPmRunLog;
  assert.equal(log.kind, "MANUAL");
  assert.equal(log.changes[0].action, "shift_dates");
  assert.equal(log.changes[0].set.previousEndDate, "2026-12-21");
  assert.equal(log.changes[0].set.endDate, "2027-01-20");
});

test("shift to a new end date: the days are counted from the current end", async () => {
  const db = createDb(seed());
  const result = await service(db).shiftMany({ projectIds: ["p1"], mode: "date", endDate: "2027-02-15", reason: "New plan agreed" });
  const [row] = result.changed;
  assert.equal(row.days, 56, "21 Dec 2026 → 15 Feb 2027");
  assert.equal(istKey(db.tables.aiPmProject[0].endDate), "2027-02-15");
  assert.equal(istKey(row.endDateAfter), "2027-02-15");

  const again = await service(db).shiftMany({ projectIds: ["p1"], mode: "date", endDate: "2027-02-15", reason: "Twice" });
  assert.equal(again.changed.length, 0);
  assert.match(again.skipped[0].reason, /already ends on that day/);
});

test("shift dates: finished, deleted, unknown and date-less projects are skipped with a reason", async () => {
  const db = createDb(seed());
  const result = await service(db).shiftMany({ projectIds: ["p2", "p3", "nope", "p4", "p2"], mode: "days", days: 14, reason: "Cleanup" });
  assert.equal(result.changed.length, 0);
  const reasons = Object.fromEntries(result.skipped.map((row) => [row.id, row.reason]));
  assert.match(reasons.p2, /finished/);
  assert.match(reasons.p3, /deleted/);
  assert.match(reasons.nope, /not found/);
  assert.match(reasons.p4, /"6 weeks", not a date/);
  assert.equal(result.skipped.length, 4, "the same id twice counts once");
  assert.equal(db.writes.length, 0, "nothing written");
});

test("shift dates: one failing project does not stop the rest", async () => {
  const db = createDb(seed());
  const original = db.aiPmProject.update;
  db.aiPmProject.update = async () => {
    throw new Error("database busy");
  };
  const result = await service(db).shiftMany({ projectIds: ["p1", "p4"], mode: "days", days: 7, reason: "Retry later" });
  assert.deepEqual(result.failed.map((row) => row.id), ["p1"]);
  assert.match(result.failed[0].error, /database busy/);
  assert.equal(result.skipped.length, 1);
  db.aiPmProject.update = original;
});

test("shift dates: at least one and at most 200 projects", async () => {
  const db = createDb(seed());
  await assert.rejects(service(db).shiftMany({ projectIds: [], mode: "days", days: 7, reason: "Nothing" }), /at least one/);
  const many = Array.from({ length: MAX_BULK_SHIFT + 1 }, (_, index) => `p${index}`);
  await assert.rejects(service(db).shiftMany({ projectIds: many, mode: "days", days: 7, reason: "Too many" }), /at most 200/);
});
