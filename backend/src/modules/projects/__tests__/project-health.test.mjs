// The shared project health (project-health.js): every status, who the project waits on, the silent flag,
// late tasks, the SOP + AI task merge, scope, and the batched loader. In-memory fakes only: no database.
import test from "node:test";
import assert from "node:assert/strict";

import {
  buildOpenItems,
  canViewProject,
  compareHealth,
  computeProjectHealth,
  describeProblem,
  isPastDue,
  loadChatStats,
  loadTaskProgress,
  loadProjectConversations,
  loadProjectHealth,
  managedByOf,
  mergeTaskLists,
  parseDueDate,
  parseTimelineEnd,
  pickWaitingItem,
  projectEndDate,
  resolveViewerScope,
  scopeWhere,
  taskLeadRole,
  taskProgress,
} from "../project-health.js";

// 31 Dec 2026, 12:00 IST.
const NOW = new Date("2026-12-31T06:30:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (days, hours = 0) => new Date(NOW.getTime() - days * DAY - hours * 60 * 60 * 1000);

const sop = (tasks, phases = [{ id: "1" }, { id: "2" }, { id: "3" }, { id: "4" }]) => ({ phases, tasks });

// ---------------------------------------------------------------- dates

test("due dates: YYYY-MM-DD is 6 pm India time that day (like the AI plan); free text is no date; late only after the due day", () => {
  assert.equal(parseDueDate("2026-12-28").toISOString(), "2026-12-28T12:30:00.000Z");
  assert.equal(parseDueDate("Week 2"), null);
  assert.equal(parseDueDate("1"), null);
  assert.equal(isPastDue("2026-12-30", NOW), true);
  assert.equal(isPastDue("2026-12-31", NOW), false, "due today is not late yet");
  assert.equal(isPastDue(new Date("2026-12-31T20:00:00.000Z"), NOW), false);
  assert.equal(isPastDue(null, NOW), false);
});

test("Project.timeline: a date, 'by <date>', or a length from the start", () => {
  const start = new Date("2026-12-01T00:00:00.000Z");
  assert.equal(parseTimelineEnd("2027-02-15", start).toISOString(), "2027-02-15T12:30:00.000Z");
  assert.equal(parseTimelineEnd("by 15 Feb 2027", start).toISOString(), "2027-02-15T12:30:00.000Z");
  assert.equal(parseTimelineEnd("6 weeks", start).toISOString(), "2027-01-12T00:00:00.000Z");
  assert.equal(parseTimelineEnd("2-3 months", start).toISOString(), "2027-03-01T00:00:00.000Z");
  assert.equal(parseTimelineEnd("as soon as possible", start), null);
  assert.equal(parseTimelineEnd("3", start), null);
  assert.equal(parseTimelineEnd("6 weeks", null), null);
});

test("end date: the AI's plan first, then the SOP deadlines, then the timeline text", () => {
  const plan = sop([{ id: "a", phase: "1", timeline: "2027-01-05" }], [{ id: "1", timeline: "2027-01-20" }]);
  assert.equal(
    projectEndDate({ ai: { endDate: new Date("2027-01-10T00:00:00Z") }, aiPhases: [{ dueDate: new Date("2027-02-01T00:00:00Z") }], sop: plan }).toISOString(),
    "2027-02-01T00:00:00.000Z"
  );
  assert.equal(projectEndDate({ sop: plan }).toISOString(), "2027-01-20T12:30:00.000Z");
  assert.equal(
    projectEndDate({ project: { timeline: "4 weeks" }, sop: sop([]), startedAt: new Date("2026-12-01T00:00:00Z") }).toISOString(),
    "2026-12-29T00:00:00.000Z"
  );
});

// ---------------------------------------------------------------- tasks

test("lead role: assignedRole first, else the expert (the same default as the project page)", () => {
  assert.equal(taskLeadRole({ phase: "1" }), "EXPERT");
  assert.equal(taskLeadRole({ phase: "2" }), "EXPERT");
  assert.equal(taskLeadRole({ phase: "4" }), "EXPERT");
  assert.equal(taskLeadRole({ phase: "1", assignedRole: "CLIENT" }), "CLIENT");
  assert.equal(taskLeadRole({ phase: "1", assignedRole: "FREELANCER" }), "EXPERT");
  assert.equal(taskLeadRole({ phase: "2", assignedRole: "PROJECT_MANAGER" }), "PM");
  assert.equal(taskLeadRole({ phase: "4", assignedRole: "CLIENT" }), "CLIENT");
});

test("merge (agent A's task-sync rule): done when either says so; reported done is not done yet; extra AI tasks follow, cancelled left out", () => {
  const plan = sop(
    [
      { id: "a", phase: "1", title: "Send logo", assignedRole: "CLIENT" },
      { id: "b", phase: "2", title: "Homepage", timeline: "2027-01-03" },
      { id: "c", phase: "2", title: "Contact page" },
      { id: "d", phase: "2", title: "Blog", isHeld: true },
    ],
    [{ id: "1" }, { id: "2", timeline: "2027-01-30" }]
  );
  const tasks = mergeTaskLists({
    sop: plan,
    completedTasks: JSON.stringify(["1-a"]),
    verifiedTasks: ["1-a"],
    aiTasks: [
      { id: "t-b", phaseId: "ph2", sopTaskKey: "2-b", title: "Homepage", status: "COMPLETED", completedAt: ago(1), dueDate: new Date("2027-01-02T00:00:00Z") },
      { id: "t-c", phaseId: "ph2", sopTaskKey: "2-c", title: "Contact page", status: "TODO", createdAt: ago(10) },
      { id: "t-x", phaseId: "ph2", sopTaskKey: null, title: "Change: bigger logo", status: "CLAIMED_DONE", isChangeRequest: true, updatedAt: ago(0, 5), order: 9 },
      { id: "t-y", phaseId: "ph2", sopTaskKey: null, title: "Dropped idea", status: "CANCELLED" },
    ],
    aiPhases: [{ id: "ph2", sopPhaseId: "2", dueDate: null }],
  });
  assert.deepEqual(
    tasks.map((task) => [task.key, task.done, task.verified, task.role, task.waitingOn, task.extra, task.source]),
    [
      ["1-a", true, true, "CLIENT", "NONE", false, "SOP"],
      ["2-b", true, true, "EXPERT", "NONE", false, "SOP+AI"],
      ["2-c", false, false, "EXPERT", "EXPERT", false, "SOP+AI"],
      ["2-d", false, false, "EXPERT", "EXPERT", false, "SOP"],
      ["ai:t-x", false, false, "EXPERT", "EXPERT", true, "AI"],
    ]
  );
  assert.equal(tasks[1].dueDate.toISOString(), "2027-01-02T00:00:00.000Z", "the AI's due date wins");
  assert.equal(tasks[2].dueDate.toISOString(), "2027-01-30T12:30:00.000Z", "no task date: the part's deadline");
  assert.equal(tasks[3].held, true);
});

test("merge: finished work the client asked to change waits on the expert; a cancelled AI task waits on nobody", () => {
  const tasks = mergeTaskLists({
    sop: sop([
      { id: "a", phase: "2", title: "Homepage" },
      { id: "b", phase: "2", title: "Blog" },
    ]),
    completedTasks: ["2-a"],
    verifiedTasks: [],
    aiTasks: [
      { id: "t-a", sopTaskKey: "2-a", title: "Homepage", status: "VERIFIED", waitingOn: "FREELANCER", verifiedAt: ago(3), updatedAt: ago(1) },
      { id: "t-b", sopTaskKey: "2-b", title: "Blog", status: "CANCELLED" },
    ],
  });
  assert.deepEqual(
    tasks.map((task) => [task.key, task.done, task.waitingOn, task.cancelled]),
    [
      ["2-a", true, "EXPERT", false],
      ["2-b", false, "NONE", true],
    ]
  );
  const items = buildOpenItems({ tasks, now: NOW });
  assert.deepEqual(
    items.map((item) => [item.party, item.kind, item.since.toISOString()]),
    [["EXPERT", "task", ago(1).toISOString()]],
    "the change is the expert's from when it was asked; the cancelled task is no open item"
  );
});

test("the AI's extra tasks are open work but not in the count (the count matches the project page)", () => {
  const health = computeProjectHealth(
    {
      project: { id: "p", title: "Site", status: "IN_PROGRESS", customSop: sop([{ id: "a", phase: "2", title: "Homepage" }]), completedTasks: ["2-a"], verifiedTasks: ["2-a"] },
      expert: { id: "exp1", name: "Ravi" },
      ai: { status: "ACTIVE" },
      aiTasks: [
        { id: "t-a", sopTaskKey: "2-a", title: "Homepage", status: "COMPLETED", completedAt: ago(5) },
        { id: "t-x", sopTaskKey: "2-a", title: "Change: bigger logo", status: "TODO", isChangeRequest: true, createdAt: ago(1), dueDate: ago(1) },
      ],
      activity: { EXPERT: ago(0, 2) },
      startedAt: ago(20),
    },
    { now: NOW }
  );
  assert.deepEqual(health.tasks, { total: 1, done: 1, late: 1 });
  assert.equal(health.progressPercent, 100);
  assert.equal(health.waitingOn, "EXPERT");
  assert.equal(health.status, "LATE");
  assert.equal(health.lateTasks[0].title, "Change: bigger logo");
});

test("Royal Optics: 12 of 24 tasks done shows 50% (not 0% from the milestones)", () => {
  const tasks = Array.from({ length: 24 }, (_, index) => ({ id: `t${index + 1}`, phase: String(Math.floor(index / 6) + 1), title: `Task ${index + 1}` }));
  const done = tasks.slice(0, 12).map((task) => `${task.phase}-${task.id}`);
  const health = computeProjectHealth(
    {
      project: { id: "royal", title: "Royal Optics", status: "IN_PROGRESS", customSop: sop(tasks), completedTasks: done, verifiedTasks: done.slice(0, 6) },
      expert: { id: "exp1", name: "Ravi" },
      activity: { CLIENT: ago(0, 2), EXPERT: ago(0, 2) },
      startedAt: ago(30),
    },
    { now: NOW }
  );
  assert.deepEqual(health.tasks, { total: 24, done: 12, late: 0 });
  assert.equal(health.progressPercent, 50);
});

test("the AI's done tasks count too (a task is done if either source says so)", () => {
  const health = computeProjectHealth(
    {
      project: {
        id: "p",
        status: "IN_PROGRESS",
        customSop: sop([
          { id: "a", phase: "2", title: "A" },
          { id: "b", phase: "2", title: "B" },
        ]),
        completedTasks: ["2-a"],
        verifiedTasks: [],
      },
      expert: { id: "exp1" },
      ai: { status: "ACTIVE", humanPmId: "pm1" },
      aiTasks: [{ id: "t", phaseId: "ph", sopTaskKey: "2-b", title: "B", status: "COMPLETED", completedAt: ago(1) }],
      aiPhases: [{ id: "ph", sopPhaseId: "2" }],
    },
    { now: NOW }
  );
  assert.deepEqual(health.tasks, { total: 2, done: 2, late: 0 });
  assert.equal(health.progressPercent, 100);
});

// ---------------------------------------------------------------- exact Health examples

test("exact Health of a LATE project", () => {
  const health = computeProjectHealth(
    {
      project: {
        id: "p-late",
        title: "Shop website",
        status: "IN_PROGRESS",
        createdAt: new Date("2026-12-01T00:00:00Z"),
        customSop: sop(
          [
            { id: "t1", phase: "1", title: "Send logo", assignedRole: "CLIENT" },
            { id: "t2", phase: "2", title: "Build homepage", timeline: "2026-12-28" },
            { id: "t3", phase: "2", title: "Build contact page", timeline: "2027-01-10" },
          ],
          [{ id: "1", name: "Start" }, { id: "2", name: "Build", timeline: "2027-01-20" }]
        ),
        completedTasks: ["1-t1"],
        verifiedTasks: ["1-t1"],
      },
      expert: { id: "exp1", name: "Ravi" },
      manager: { id: "pm1", name: "Asha" },
      activity: { CLIENT: new Date("2026-12-29T10:00:00Z"), EXPERT: new Date("2026-12-30T10:00:00Z"), PM: null },
      startedAt: new Date("2026-12-01T00:00:00Z"),
    },
    { now: NOW }
  );
  assert.deepEqual(health, {
    status: "LATE",
    reason: "1 task is past the due date; the oldest was due on 28 Dec 2026.",
    waitingOn: "EXPERT",
    waitingSince: "2026-12-30T10:00:00.000Z",
    daysWaiting: 0,
    currentPartId: "2",
    tasks: { total: 3, done: 1, late: 1 },
    lateTasks: [{ title: "Build homepage", dueDate: "2026-12-28T12:30:00.000Z", role: "EXPERT" }],
    progressPercent: 33,
    endDate: "2027-01-20T12:30:00.000Z",
    openIssues: { disputes: 0, decisions: 0, total: 0 },
    decisionsWaiting: 0,
    drafts: 0,
    silent: { flagged: false, party: "EXPERT", days: 0 },
    managedBy: { mode: "HUMAN", pmId: "pm1", pmName: "Asha" },
  });
  assert.equal(describeProblem(health), '"Build homepage" is late: it was due on 28 Dec 2026.');
});

test("exact Health of a STUCK project (AI project, finished work waiting for the client's check)", () => {
  const health = computeProjectHealth(
    {
      project: {
        id: "p-stuck",
        title: "Royal Optics website",
        status: "IN_PROGRESS",
        createdAt: new Date("2026-11-01T00:00:00Z"),
        customSop: sop(
          [
            { id: "a", phase: "1", title: "Send brand files" },
            { id: "b", phase: "2", title: "Home page" },
            { id: "c", phase: "2", title: "Product pages" },
            { id: "d", phase: "2", title: "Checkout" },
          ],
          [{ id: "1" }, { id: "2" }]
        ),
        completedTasks: ["1-a", "2-b", "2-c"],
        verifiedTasks: ["1-a"],
      },
      expert: { id: "exp1", name: "Ravi" },
      manager: { id: "pm1", name: "Asha" },
      humanPm: { id: "pm1", name: "Asha" },
      ai: { status: "ACTIVE", takeoverById: null, humanPmId: "pm1", startDate: new Date("2026-11-05T00:00:00Z"), endDate: new Date("2027-01-31T12:00:00Z") },
      aiPhases: [{ id: "ph2", sopPhaseId: "2", name: "Build", status: "IN_PROGRESS", paymentStepStatus: "NONE" }],
      aiTasks: [
        { id: "tb", phaseId: "ph2", sopTaskKey: "2-b", title: "Home page", status: "VERIFIED", verifiedAt: new Date("2026-12-28T06:30:00Z") },
        { id: "tc", phaseId: "ph2", sopTaskKey: "2-c", title: "Product pages", status: "CLAIMED_DONE", updatedAt: new Date("2026-12-29T06:30:00Z") },
        { id: "td", phaseId: "ph2", sopTaskKey: "2-d", title: "Checkout", status: "TODO", createdAt: new Date("2026-11-05T00:00:00Z") },
      ],
      decisions: [{ id: "esc1", title: "Client asked for a refund", createdAt: new Date("2026-12-30T06:30:00Z") }],
      disputes: [{ id: "d1", status: "OPEN" }, { id: "d2", status: "RESOLVED" }],
      drafts: 2,
      activity: { CLIENT: new Date("2026-12-27T06:30:00Z"), EXPERT: new Date("2026-12-30T06:30:00Z"), PM: null },
      startedAt: new Date("2026-11-05T00:00:00Z"),
    },
    { now: NOW }
  );
  assert.deepEqual(health, {
    status: "STUCK",
    reason: "Waiting on the client for 3 days: 2 finished tasks need their check.",
    waitingOn: "CLIENT",
    waitingSince: "2026-12-28T06:30:00.000Z",
    daysWaiting: 3,
    currentPartId: "2",
    tasks: { total: 4, done: 3, late: 0 },
    lateTasks: [],
    progressPercent: 75,
    endDate: "2027-01-31T12:00:00.000Z",
    openIssues: { disputes: 1, decisions: 1, total: 2 },
    decisionsWaiting: 1,
    drafts: 2,
    silent: { flagged: false, party: "CLIENT", days: 3 },
    managedBy: { mode: "AI", pmId: "pm1", pmName: "Asha" },
  });
  assert.equal(describeProblem(health), health.reason);
});

// ---------------------------------------------------------------- statuses

// A running project: three client tasks in part 1, one expert task in part 2, hired 127 days ago.
const runningInput = ({ project = {}, ...rest } = {}) => ({
  project: {
    id: "p1",
    title: "Hello kitty website",
    status: "IN_PROGRESS",
    customSop: sop([
      { id: "a", phase: "1", title: "Send logo", assignedRole: "CLIENT" },
      { id: "b", phase: "1", title: "Send photos", assignedRole: "CLIENT" },
      { id: "c", phase: "1", title: "Send page text", assignedRole: "CLIENT" },
      { id: "d", phase: "2", title: "Home page" },
    ]),
    completedTasks: [],
    verifiedTasks: [],
    ...project,
  },
  expert: { id: "exp1", name: "Ravi" },
  manager: { id: "pm1", name: "Asha" },
  activity: {},
  startedAt: ago(127),
  ...rest,
});

test("PAUSED, FINISHED and not-started projects keep their own status and wait on nobody", () => {
  const paused = computeProjectHealth(runningInput({ project: { status: "PAUSED" } }), { now: NOW });
  assert.equal(paused.status, "PAUSED");
  assert.equal(paused.waitingOn, "NONE");
  assert.equal(paused.silent, null);
  assert.equal(paused.tasks.total, 4);
  const finished = computeProjectHealth(runningInput({ project: { status: "COMPLETED" } }), { now: NOW });
  assert.equal(finished.status, "FINISHED");
  assert.equal(finished.reason, "This project is finished.");
  const proposal = computeProjectHealth(runningInput({ project: { status: "OPEN" } }), { now: NOW });
  assert.equal(proposal.status, "ON_TRACK");
  assert.equal(proposal.waitingOn, "NONE");
  assert.equal(proposal.daysWaiting, 0);
});

test("silent client (Hello kitty, 127 days with no activity): flagged and STUCK", () => {
  const health = computeProjectHealth(runningInput(), { now: NOW });
  assert.equal(health.status, "STUCK");
  assert.equal(health.waitingOn, "CLIENT");
  assert.deepEqual(health.silent, { flagged: true, party: "CLIENT", days: 127 });
  assert.equal(health.daysWaiting, 127);
  assert.equal(health.reason, "No reply from the client for 127 days. 3 tasks are waiting for them.");
});

test("client quiet 5 days: STUCK (48 hours) but not silent yet (7 days); 7 days: silent", () => {
  const five = computeProjectHealth(runningInput({ activity: { CLIENT: ago(5) } }), { now: NOW });
  assert.equal(five.status, "STUCK");
  assert.deepEqual(five.silent, { flagged: false, party: "CLIENT", days: 5 });
  assert.equal(five.reason, "Waiting on the client for 5 days: 3 tasks are theirs to do.");
  const seven = computeProjectHealth(runningInput({ activity: { CLIENT: ago(7) } }), { now: NOW });
  assert.equal(seven.silent.flagged, true);
  const one = computeProjectHealth(runningInput({ activity: { CLIENT: ago(1) } }), { now: NOW });
  assert.equal(one.status, "ON_TRACK");
  assert.equal(one.reason, "On track. Waiting on the client: 3 tasks are theirs to do.");
});

test("silent expert after 2 days; 1.5 days is still on track", () => {
  const plan = { completedTasks: ["1-a", "1-b", "1-c"], verifiedTasks: ["1-a", "1-b", "1-c"] };
  const quiet = computeProjectHealth(runningInput({ project: plan, activity: { EXPERT: ago(2, 12), CLIENT: ago(0, 1) } }), { now: NOW });
  assert.equal(quiet.waitingOn, "EXPERT");
  assert.equal(quiet.status, "STUCK");
  assert.deepEqual(quiet.silent, { flagged: true, party: "EXPERT", days: 2 });
  assert.equal(quiet.reason, "No reply from the expert for 2 days. 1 task is waiting for them.");
  const fine = computeProjectHealth(runningInput({ project: plan, activity: { EXPERT: ago(1, 12) } }), { now: NOW });
  assert.equal(fine.status, "ON_TRACK");
  assert.deepEqual(fine.silent, { flagged: false, party: "EXPERT", days: 1 });
});

test("an approval keeps its own clock: pending 3 days is STUCK even though the client chatted yesterday", () => {
  const done = ["1-a", "1-b", "1-c", "2-d"];
  const health = computeProjectHealth(
    runningInput({
      project: { completedTasks: done, verifiedTasks: done },
      ai: { status: "ACTIVE", humanPmId: "pm1" },
      aiPhases: [{ id: "ph1", sopPhaseId: "2", name: "Build", status: "AWAITING_APPROVAL", approvalRequestedAt: ago(3) }],
      activity: { CLIENT: ago(1) },
    }),
    { now: NOW }
  );
  assert.equal(health.status, "STUCK");
  assert.equal(health.waitingOn, "CLIENT");
  assert.equal(health.daysWaiting, 3);
  assert.deepEqual(health.silent, { flagged: false, party: "CLIENT", days: 1 });
  assert.equal(health.reason, "Waiting on the client for 3 days: 1 part needs their approval.");
});

test("an open AI decision waits on the PM; STUCK after 48 hours; no silent flag for the PM", () => {
  const done = ["1-a", "1-b", "1-c", "2-d"];
  const input = (createdAt) =>
    runningInput({
      project: { completedTasks: done, verifiedTasks: done },
      ai: { status: "ACTIVE", humanPmId: "pm1" },
      decisions: [{ id: "e1", title: "Scope change", createdAt }],
    });
  const old = computeProjectHealth(input(ago(3)), { now: NOW });
  assert.equal(old.waitingOn, "PM");
  assert.equal(old.status, "STUCK");
  assert.equal(old.silent, null);
  assert.equal(old.reason, "Waiting on the project manager for 3 days: 1 AI decision is waiting.");
  assert.deepEqual(old.openIssues, { disputes: 0, decisions: 1, total: 1 });
  const fresh = computeProjectHealth(input(ago(0, 5)), { now: NOW });
  assert.equal(fresh.status, "ON_TRACK");
  assert.equal(fresh.waitingOn, "PM");
});

test("a part the client approved waits for the PM's confirmation", () => {
  const done = ["1-a", "1-b", "1-c", "2-d"];
  const health = computeProjectHealth(
    runningInput({
      project: { completedTasks: done, verifiedTasks: done },
      ai: { status: "ACTIVE", humanPmId: "pm1" },
      aiPhases: [{ id: "ph", sopPhaseId: "2", name: "Build", status: "APPROVED", paymentStepStatus: "READY_FOR_PM", clientApprovedAt: ago(2, 1) }],
    }),
    { now: NOW }
  );
  assert.equal(health.waitingOn, "PM");
  assert.equal(health.status, "STUCK");
  assert.equal(health.reason, "Waiting on the project manager for 2 days: 1 part needs confirming.");
});

// round 7 (S1): who blocks is one rule (src/shared/lib/project-attention.js): in the current part the client's
// check comes before a late expert task. The late task still makes the project late and is listed.
test("round 7: in the current part the client's check comes first, even before a late expert task", () => {
  const health = computeProjectHealth(
    runningInput({
      project: {
        customSop: sop([
          { id: "a", phase: "2", title: "Header" },
          { id: "b", phase: "2", title: "Footer", timeline: "2026-12-20" },
        ]),
        completedTasks: ["2-a"],
        verifiedTasks: [],
      },
      taskDoneAt: { header: ago(10) },
      activity: { EXPERT: ago(0, 3), CLIENT: ago(9) },
    }),
    { now: NOW }
  );
  assert.equal(health.waitingOn, "CLIENT");
  assert.equal(health.status, "STUCK", "the check has waited 10 days");
  assert.equal(health.currentPartId, "2");
  assert.equal(health.tasks.late, 1);
  assert.deepEqual(health.lateTasks, [{ title: "Footer", dueDate: "2026-12-20T12:30:00.000Z", role: "EXPERT" }]);
});

test("a task not done becomes workable when the task before it was done; on the same start, plan order decides", () => {
  const items = buildOpenItems({
    tasks: mergeTaskLists({
      sop: sop([
        { id: "a", phase: "2", title: "Header" },
        { id: "b", phase: "2", title: "Footer" },
      ]),
      completedTasks: ["2-a"],
      verifiedTasks: [],
      taskDoneAt: { header: ago(4) },
    }),
    now: NOW,
  });
  assert.deepEqual(
    items.map((item) => [item.party, item.kind, item.since?.toISOString() || null]),
    [
      ["CLIENT", "check", ago(4).toISOString()],
      ["EXPERT", "task", ago(4).toISOString()],
    ]
  );
  const top = pickWaitingItem(items, ago(30));
  assert.equal(top.party, "CLIENT", "same start: plan order decides");
});

test("no expert hired on a running project: the expert's tasks wait on the PM", () => {
  const done = ["1-a", "1-b", "1-c"];
  const health = computeProjectHealth(
    runningInput({ project: { completedTasks: done, verifiedTasks: done }, expert: null, activity: { PM: ago(3) } }),
    { now: NOW }
  );
  assert.equal(health.waitingOn, "PM");
  assert.equal(health.status, "STUCK");
  assert.equal(health.reason, "Waiting on the project manager for 3 days: no expert is hired for the expert's tasks.");
});

test("everything done and checked: on track, waiting on nobody", () => {
  const done = ["1-a", "1-b", "1-c", "2-d"];
  const health = computeProjectHealth(runningInput({ project: { completedTasks: done, verifiedTasks: done } }), { now: NOW });
  assert.equal(health.status, "ON_TRACK");
  assert.equal(health.waitingOn, "NONE");
  assert.equal(health.waitingSince, null);
  assert.equal(health.progressPercent, 100);
});

test("held tasks count in the total but wait on nobody and are never late", () => {
  const health = computeProjectHealth(
    runningInput({
      project: { customSop: sop([{ id: "a", phase: "2", title: "Paused work", isHeld: true, timeline: "2026-12-01" }]) },
    }),
    { now: NOW }
  );
  assert.deepEqual(health.tasks, { total: 1, done: 0, late: 0 });
  assert.equal(health.waitingOn, "NONE");
});

test("managed by: AI while the AI runs (no takeover), else the human PM", () => {
  assert.deepEqual(managedByOf({ ai: { status: "ACTIVE" }, humanPm: { id: "pm2", name: "B" }, manager: { id: "pm1", name: "A" } }), {
    mode: "AI",
    pmId: "pm2",
    pmName: "B",
  });
  assert.deepEqual(managedByOf({ ai: { status: "ACTIVE", takeoverById: "pm1" }, manager: { id: "pm1", name: "A" } }), {
    mode: "HUMAN",
    pmId: "pm1",
    pmName: "A",
  });
  assert.deepEqual(managedByOf({ ai: { status: "PAUSED" }, manager: null }), { mode: "HUMAN", pmId: null, pmName: null });
  assert.deepEqual(managedByOf({}), { mode: "HUMAN", pmId: null, pmName: null });
});

test("list order: STUCK, LATE, ON_TRACK, paused, finished; then the longest wait first", () => {
  const rows = [
    { status: "FINISHED", daysWaiting: 0 },
    { status: "ON_TRACK", daysWaiting: 1 },
    { status: "STUCK", daysWaiting: 2 },
    { status: "PAUSED", daysWaiting: 0 },
    { status: "STUCK", daysWaiting: 9 },
    { status: "LATE", daysWaiting: 0 },
  ];
  assert.deepEqual(
    rows.sort(compareHealth).map((row) => `${row.status}:${row.daysWaiting}`),
    ["STUCK:9", "STUCK:2", "LATE:0", "ON_TRACK:1", "PAUSED:0", "FINISHED:0"]
  );
});

// ---------------------------------------------------------------- scope

test("scope: an admin is the lead and sees every project (or one PM's); a PM only their own", async () => {
  const users = {
    admin1: { id: "admin1", role: "ADMIN", roles: [] },
    pm1: { id: "pm1", role: "PROJECT_MANAGER", roles: [] },
    both: { id: "both", role: "PROJECT_MANAGER", roles: ["ADMIN"] },
  };
  const db = { user: { findUnique: async ({ where }) => users[where.id] || null } };
  assert.deepEqual(await resolveViewerScope(db, "admin1"), { viewerId: "admin1", isLead: true, managerId: null, all: true });
  assert.deepEqual(await resolveViewerScope(db, "admin1", "pm1"), { viewerId: "admin1", isLead: true, managerId: "pm1", all: false });
  assert.deepEqual(await resolveViewerScope(db, "both", ["pm1", "x"]), { viewerId: "both", isLead: true, managerId: "pm1", all: false });
  assert.deepEqual(await resolveViewerScope(db, "pm1", "pm2"), { viewerId: "pm1", isLead: false, managerId: "pm1", all: false });
  // round 4 (D): deleted projects are never in a PM's list
  assert.deepEqual(scopeWhere({ all: true }), { deletedAt: null });
  assert.deepEqual(scopeWhere({ managerId: "pm1" }), { managerId: "pm1", deletedAt: null });
  assert.deepEqual(scopeWhere({}), { managerId: "__none__", deletedAt: null });
  assert.equal(canViewProject({ viewerId: "pm1", isLead: false }, { managerId: "pm1" }), true);
  assert.equal(canViewProject({ viewerId: "pm1", isLead: false }, { managerId: "pm2" }), false);
  assert.equal(canViewProject({ viewerId: "admin1", isLead: true }, { managerId: "pm2" }), true);
});

// ---------------------------------------------------------------- the loader

const loaderWorld = () => {
  const calls = [];
  const log = (name, args) => calls.push({ name, args });
  const projects = [
    {
      id: "p1",
      title: "Royal Optics website",
      status: "IN_PROGRESS",
      timeline: null,
      ownerId: "c1",
      managerId: "pm1",
      customSop: sop([
        { id: "a", phase: "2", title: "Home page" },
        { id: "b", phase: "2", title: "Shop page" },
      ]),
      completedTasks: ["2-a"],
      verifiedTasks: [],
      createdAt: ago(60),
      updatedAt: ago(1),
      owner: { id: "c1", fullName: "Meera" },
      manager: { id: "pm1", fullName: "Asha" },
      proposals: [{ id: "pr1", status: "ACCEPTED", freelancerId: "e1", updatedAt: ago(50), freelancer: { id: "e1", fullName: "Ravi" } }],
      disputes: [{ id: "d1", status: "IN_PROGRESS" }],
      aiPm: { id: "ai1", status: "ACTIVE", humanPmId: "pm1", freelancerId: "e1", takeoverById: null, startDate: ago(40), endDate: null },
    },
    {
      id: "p2",
      title: "Camel brochure",
      status: "IN_PROGRESS",
      timeline: "6 weeks",
      ownerId: "c2",
      managerId: "pm1",
      customSop: sop([{ id: "a", phase: "2", title: "Draft" }]),
      completedTasks: [],
      verifiedTasks: [],
      createdAt: ago(130),
      updatedAt: ago(127),
      owner: { id: "c2", fullName: "Kabir" },
      manager: { id: "pm1", fullName: "Asha" },
      proposals: [{ id: "pr2", status: "ACCEPTED", freelancerId: "e2", updatedAt: ago(127), freelancer: { id: "e2", fullName: "Neha" } }],
      disputes: [],
      aiPm: null,
    },
  ];
  const db = {
    project: {
      findMany: async (args) => {
        log("project.findMany", args);
        return projects.filter((project) => !args.where.managerId || project.managerId === args.where.managerId);
      },
    },
    chatConversation: {
      findMany: async (args) => {
        log("chatConversation.findMany", args);
        return [
          { id: "conv1", service: "CHAT:p1:c1:e1" },
          { id: "legacy2", service: "CHAT:c2:e2" },
        ];
      },
    },
    aiPmTask: {
      findMany: async (args) => {
        log("aiPmTask.findMany", args);
        return [{ id: "t1", aiProjectId: "ai1", phaseId: "ph1", sopTaskKey: "2-b", title: "Shop page", status: "VERIFIED", verifiedAt: ago(4) }];
      },
    },
    aiPmPhase: {
      findMany: async (args) => {
        log("aiPmPhase.findMany", args);
        return [{ id: "ph1", aiProjectId: "ai1", sopPhaseId: "2", name: "Build", status: "IN_PROGRESS", paymentStepStatus: "NONE" }];
      },
    },
    aiPmEscalation: {
      findMany: async (args) => {
        log("aiPmEscalation.findMany", args);
        return [{ id: "esc1", aiProjectId: "ai1", type: "SCOPE_CHANGE", title: "New page asked", whatHappened: "x", triedSoFar: null, decisionNeeded: "y", createdAt: ago(1) }];
      },
    },
    aiPmOutbox: {
      groupBy: async (args) => {
        log("aiPmOutbox.groupBy", args);
        return [{ aiProjectId: "ai1", _count: { _all: 3 } }];
      },
    },
    chatMessage: {
      groupBy: async (args) => {
        log("chatMessage.groupBy", args);
        return [
          // The AI writes under the PM's account with its own name: not the human PM's activity.
          { conversationId: "conv1", senderId: "pm1", senderName: "Catalance AI PM", _max: { createdAt: ago(0, 1) } },
          { conversationId: "conv1", senderId: "c1", senderName: "Meera", _max: { createdAt: ago(5) } },
          { conversationId: "conv1", senderId: "e1", senderName: "Ravi", _max: { createdAt: ago(0, 6) } },
          { conversationId: "legacy2", senderId: "e2", senderName: "Neha", _max: { createdAt: ago(127) } },
        ];
      },
    },
    notification: {
      findMany: async (args) => {
        log("notification.findMany", args);
        return [
          { type: "task_completed", createdAt: ago(6), data: { projectId: "p1", taskName: "Home page" } },
          { type: "task_verified", createdAt: ago(200), data: { projectId: "other", taskName: "x" } },
        ];
      },
    },
    user: {
      findMany: async (args) => {
        log("user.findMany", args);
        return [];
      },
    },
  };
  return { db, calls };
};

test("loader: one query per table whatever the number of projects, and nothing without a scope", async () => {
  const { db, calls } = loaderWorld();
  assert.deepEqual(await loadProjectHealth(db, {}, { now: NOW }), []);
  assert.equal(calls.length, 0);
  const entries = await loadProjectHealth(db, { managerId: "pm1", statuses: ["IN_PROGRESS"] }, { now: NOW });
  assert.equal(entries.length, 2);
  const names = calls.map((call) => call.name);
  assert.deepEqual(names.filter((name) => name === "project.findMany").length, 1);
  for (const name of ["chatConversation.findMany", "aiPmTask.findMany", "aiPmPhase.findMany", "aiPmEscalation.findMany", "aiPmOutbox.groupBy", "chatMessage.groupBy", "notification.findMany"]) {
    assert.equal(names.filter((entry) => entry === name).length, 1, name);
  }
  assert.ok(!names.includes("user.findMany"), "the AI's human PM is the project's PM: no extra name lookup");
  const projectCall = calls.find((call) => call.name === "project.findMany");
  assert.deepEqual(projectCall.args.where, { deletedAt: null, managerId: "pm1", status: { in: ["IN_PROGRESS"] } });
  const draftCall = calls.find((call) => call.name === "aiPmOutbox.groupBy");
  assert.equal(draftCall.args.where.status, "DRAFT", "drafts are DRAFT rows only");
});

test("loader: activity by account id, task notices, the merge, decisions and drafts", async () => {
  const { db } = loaderWorld();
  const [royal, camel] = await loadProjectHealth(db, { all: true }, { now: NOW });
  assert.deepEqual(royal.client, { id: "c1", name: "Meera" });
  assert.deepEqual(royal.expert, { id: "e1", name: "Ravi" });
  assert.deepEqual(royal.manager, { id: "pm1", name: "Asha" });
  assert.deepEqual(royal.conversationIds, ["conv1"]);
  // Both tasks are done (one by the SOP, one by the AI); the older check (the notice, 6 days) waits on the client.
  assert.deepEqual(royal.health.tasks, { total: 2, done: 2, late: 0 });
  assert.equal(royal.health.waitingOn, "CLIENT");
  assert.equal(royal.health.waitingSince, ago(6).toISOString());
  assert.equal(royal.health.status, "STUCK");
  assert.deepEqual(royal.health.silent, { flagged: false, party: "CLIENT", days: 5 }, "the client wrote 5 days ago");
  assert.deepEqual(royal.health.openIssues, { disputes: 1, decisions: 1, total: 2 });
  assert.equal(royal.health.drafts, 3);
  assert.equal(royal.health.managedBy.mode, "AI");
  assert.equal(royal.decisions.length, 1);
  // Camel: an old client↔expert chat only; the expert has been quiet for 127 days.
  assert.deepEqual(camel.conversationIds, ["legacy2"]);
  assert.equal(camel.health.waitingOn, "EXPERT");
  assert.deepEqual(camel.health.silent, { flagged: true, party: "EXPERT", days: 127 });
  assert.equal(camel.health.reason, "No reply from the expert for 127 days. 1 task is waiting for them.");
  assert.equal(camel.health.endDate, new Date(ago(127).getTime() + 42 * DAY).toISOString(), "6 weeks from the hire");
});

test("conversations: project chats first; the old client↔expert chat only for a project without one", async () => {
  const db = {
    chatConversation: {
      findMany: async () => [
        { id: "a", service: "CHAT:p1:c1:e1" },
        { id: "b", service: "project:p1" },
        { id: "c", service: "CHAT:c1:e1" },
        { id: "d", service: "CHAT:c2:e2" },
      ],
    },
  };
  const map = await loadProjectConversations(db, [
    { id: "p1", ownerId: "c1", proposals: [{ freelancerId: "e1" }] },
    { id: "p2", ownerId: "c2", proposals: [{ freelancerId: "e2" }] },
  ]);
  assert.deepEqual(map.get("p1"), ["a", "b"]);
  assert.deepEqual(map.get("p2"), ["d"]);
});

test("chat stats: unread like the dashboard (not the viewer, not a PM account), totals and the newest message", async () => {
  const seen = [];
  const db = {
    chatMessage: {
      groupBy: async (args) => {
        seen.push(args);
        if (args._max) {
          return [
            { conversationId: "a", _count: { _all: 4 }, _max: { createdAt: ago(2) } },
            { conversationId: "b", _count: { _all: 1 }, _max: { createdAt: ago(1) } },
          ];
        }
        return [{ conversationId: "a", _count: { _all: 2 } }];
      },
      findMany: async (args) => {
        seen.push(args);
        return [{ conversationId: "b", senderId: "c1", senderName: "Meera", senderRole: "CLIENT", createdAt: ago(1) }];
      },
    },
  };
  const stats = await loadChatStats(db, [{ project: { id: "p1" }, conversationIds: ["a", "b"] }], { viewerId: "pm1", withLast: true });
  assert.deepEqual(stats.get("p1"), {
    unread: 2,
    total: 5,
    last: { conversationId: "b", senderId: "c1", senderName: "Meera", senderRole: "CLIENT", createdAt: ago(1) },
  });
  assert.deepEqual(seen[0].where.NOT, [{ senderId: "pm1" }, { senderRole: "PROJECT_MANAGER" }]);
  assert.deepEqual(seen[2].where, { OR: [{ conversationId: "b", createdAt: ago(1) }] });
});

// ---------------------------------------------------------------- round 7 (S1): one blocker, one progress

// Go hype Media (senior's check, 31 Dec): part 1's finished work waits for the client's approval, and part
// 2's expert tasks are already past due. Home and the Overview said "the expert"; the Work plan said "the
// client" (part 2 cannot start until part 1 is approved). Every page now names the client.
const goHypeInput = () => {
  const part1 = Array.from({ length: 6 }, (_, index) => ({ id: `a${index + 1}`, phase: "1", title: `Brief ${index + 1}` }));
  const part2 = Array.from({ length: 12 }, (_, index) => ({ id: `b${index + 1}`, phase: "2", title: `Design ${index + 1}`, timeline: "2026-12-20" }));
  return runningInput({
    project: {
      id: "gohype",
      title: "Go hype Media",
      customSop: sop([...part1, ...part2], [{ id: "1" }, { id: "2" }]),
      completedTasks: part1.map((task) => `1-${task.id}`),
      verifiedTasks: [],
    },
    activity: { CLIENT: ago(3), EXPERT: ago(0, 2) },
    startedAt: ago(20),
  });
};

test("round 7: Go hype Media waits on the client (part 1's approval), not on the expert's late part 2 tasks", () => {
  const health = computeProjectHealth(goHypeInput(), { now: NOW });
  assert.equal(health.waitingOn, "CLIENT");
  assert.equal(health.currentPartId, "1", "the Work plan names the client on part 1; part 2 waits for it");
  assert.equal(health.status, "STUCK", "the client has not answered for 3 days");
  assert.equal(health.tasks.late, 12, "the late tasks are still counted and listed");
  assert.deepEqual(health.tasks, { total: 18, done: 6, late: 12 });
  assert.equal(health.lateTasks[0].role, "EXPERT");
});

test("round 7: a part waiting for the client's payment blocks on the client", () => {
  const done = ["1-a", "1-b", "1-c"];
  const health = computeProjectHealth(
    runningInput({
      project: { completedTasks: done, verifiedTasks: done },
      ai: { status: "ACTIVE", humanPmId: "pm1" },
      aiPhases: [{ id: "ph2", sopPhaseId: "2", name: "Build", status: "AWAITING_PAYMENT", updatedAt: ago(1) }],
      activity: { CLIENT: ago(1), EXPERT: ago(0, 2) },
    }),
    { now: NOW }
  );
  assert.equal(health.waitingOn, "CLIENT", "the payment comes before the expert's task in the same part");
  assert.equal(health.currentPartId, "2");
  assert.match(health.reason, /payment/);
});

test("round 7: an open decision waits on the PM only when the client and the expert owe nothing", () => {
  const withWork = computeProjectHealth(
    runningInput({
      project: { completedTasks: ["1-a", "1-b", "1-c"], verifiedTasks: ["1-a", "1-b", "1-c"] },
      ai: { status: "ACTIVE", humanPmId: "pm1" },
      decisions: [{ id: "e1", title: "Scope", createdAt: ago(1) }],
      activity: { EXPERT: ago(0, 2) },
    }),
    { now: NOW }
  );
  assert.equal(withWork.waitingOn, "EXPERT", "the expert's open task in the current part comes first");
  assert.equal(withWork.decisionsWaiting, 1, "the project still counts as waiting for a decision");
});

test("round 7: taskProgress counts the plan's tasks (not the AI's extras); done when either side says so", () => {
  assert.deepEqual(taskProgress([{ done: true }, { done: false }, { done: true, extra: true }, null]), { total: 2, done: 1, percent: 50 });
  assert.deepEqual(taskProgress([]), { total: 0, done: 0, percent: 0 });
});

test("round 7: loadTaskProgress gives the AI page the same count as Home (Royal optics 18 of 24, Go hype 6 of 18)", async () => {
  const royalTasks = Array.from({ length: 24 }, (_, index) => ({ id: `t${index + 1}`, phase: String(Math.floor(index / 6) + 1), title: `Task ${index + 1}` }));
  const key = (task) => `${task.phase}-${task.id}`;
  // The project page marked tasks 1-12 done; the AI marked tasks 7-18 done (12, what the AI page used to show).
  const aiTasks = royalTasks.map((task, index) => ({
    id: `ai${index + 1}`,
    aiProjectId: "aiRoyal",
    phaseId: "phx",
    sopTaskKey: key(task),
    title: task.title,
    status: index >= 6 && index < 18 ? "COMPLETED" : "TODO",
    order: index,
  }));
  const goHype = goHypeInput().project;
  const calls = [];
  const db = {
    project: {
      findMany: async (args) => {
        calls.push(["project.findMany", args]);
        return [
          { id: "royal", title: "Royal optics", customSop: sop(royalTasks), completedTasks: royalTasks.slice(0, 12).map(key), verifiedTasks: [], aiPm: { id: "aiRoyal" } },
          { id: goHype.id, title: goHype.title, customSop: goHype.customSop, completedTasks: goHype.completedTasks, verifiedTasks: [], aiPm: { id: "aiGo" } },
        ];
      },
    },
    aiPmTask: {
      findMany: async (args) => {
        calls.push(["aiPmTask.findMany", args]);
        return aiTasks;
      },
    },
  };
  const progress = await loadTaskProgress(db, ["royal", "gohype", "royal"]);
  assert.deepEqual(progress.get("royal"), { total: 24, done: 18, percent: 75 });
  assert.deepEqual(progress.get("gohype"), { total: 18, done: 6, percent: 33 }, "the AI page showed 0: no AI task was marked done");
  assert.equal(aiTasks.filter((task) => task.status === "COMPLETED").length, 12, "the old AI page count");
  assert.deepEqual(calls.map(([name]) => name), ["project.findMany", "aiPmTask.findMany"], "two queries for the whole list");
  assert.deepEqual(calls[0][1].where, { id: { in: ["royal", "gohype"] } });
  assert.equal((await loadTaskProgress(db, [])).size, 0);
  // The same 18 of 24 as Home's health for the same project.
  const health = computeProjectHealth(
    {
      project: { id: "royal", status: "IN_PROGRESS", customSop: sop(royalTasks), completedTasks: royalTasks.slice(0, 12).map(key), verifiedTasks: [] },
      expert: { id: "exp1" },
      ai: { status: "ACTIVE", humanPmId: "pm1" },
      aiTasks,
      aiPhases: [],
    },
    { now: NOW }
  );
  assert.equal(health.tasks.done, 18);
  assert.equal(health.tasks.total, 24);
});
