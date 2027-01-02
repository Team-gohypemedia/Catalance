// Round 7 (S2, the senior's live check on 31 Dec): the late work decision of Go hype Media closed at 1:00 pm with
// "Nothing is late any more." while the project pages showed 12 late tasks. The check that closes it only
// counted tasks of a running part (IN_PROGRESS / AWAITING_APPROVAL) that were Rules taskLateDays working days
// late; part 1 waited for the client's approval and the 12 late tasks were in parts 2 to 4, which cannot start
// until part 1 is approved. Now an open late work decision stays open while any open task is past its due date
// in a part the client has not approved (the rule of the client's update and the project pages) and closes only
// when each late task is done or its date moves later.
// Run from backend/: node --test src/modules/ai-pm/__tests__/round7-late-close.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { at, makeDecisionWorld, MON } from "./decision-world.mjs";
import { lateWorkSignals, openLateWork, pastDueTasks } from "../escalations.js";
import { istDateKey } from "../clock.js";

const THU = "2027-01-07";
const PM = "sandbox_pm";
const FUTURE = at("2027-01-20", 18);

/**
 * Part 1's four tasks late since Monday, then done and waiting for the client's check (part 1 waits for the
 * client's approval); the 12 tasks of parts 2 to 4 (not started) were due Monday too.
 */
const goHypeWorld = async () => {
  const w = await makeDecisionWorld();
  w.setTime(at(MON, 10));
  await w.start();
  const part1 = w.activePhase();
  const firstTasks = w.activeTasks();
  for (const task of w.tasks()) task.dueDate = at(MON, 18);
  w.setTime(at(THU, 12));
  await w.engine.sweep();
  const later = w.tasks().filter((task) => task.phaseId !== part1.id);
  return { w, part1, firstTasks, later };
};

const row = (w, id) => w.world.aiPmTask.rows.find((task) => task.id === id);

test("late work: 12 late tasks in parts that have not started keep the open decision open", async () => {
  const { w, part1, firstTasks, later } = await goHypeWorld();
  assert.equal(later.length, 12);
  const [alert] = w.open("WORK_SLIPPING");
  assert.ok(alert, "part 1's late tasks raised the decision");

  // Part 1 is finished and waits for the client's approval; parts 2 to 4 cannot start before it is approved.
  for (const task of firstTasks) Object.assign(row(w, task.id), { status: "VERIFIED", waitingOn: "CLIENT" });
  w.setTime(at(THU, 13));
  await w.engine.sweep();
  assert.notEqual(w.phases().find((phase) => phase.id === part1.id).status, "IN_PROGRESS");
  assert.ok(w.phases().filter((phase) => phase.id !== part1.id).every((phase) => phase.status === "PENDING"));

  // The old check found nothing late (the alert rule: running parts only)...
  const signals = lateWorkSignals({ aiProject: w.aiProject(), phases: w.phases(), tasks: w.tasks(), now: w.now(), rules: {} });
  assert.equal(signals.keys.length, 0);
  // ...while 12 tasks are past their due date, as the client's update and the project pages say.
  assert.equal(pastDueTasks({ phases: w.phases(), tasks: w.tasks(), now: w.now() }).length, 12);

  const open = w.open("WORK_SLIPPING");
  assert.equal(open.length, 1, "the decision stays open");
  assert.equal(open[0].id, alert.id);
  assert.match(open[0].title, /\(12 tasks\)$/);
  for (const task of later) assert.ok(open[0].whatHappened.includes(task.title), `lists "${task.title}"`);
  assert.equal(w.escalations("WORK_SLIPPING").filter((item) => item.pmInstruction === "Nothing is late any more.").length, 0);
});

test("late work: the decision closes only when each late task is done or its date moves later", async () => {
  const { w, firstTasks, later } = await goHypeWorld();
  for (const task of firstTasks) Object.assign(row(w, task.id), { status: "VERIFIED", waitingOn: "CLIENT" });
  const [alert] = w.open("WORK_SLIPPING");

  // One task done: 11 still late.
  row(w, later[0].id).status = "COMPLETED";
  w.setTime(at(THU, 13, 15));
  await w.engine.sweep();
  assert.match(w.open("WORK_SLIPPING")[0].title, /\(11 tasks\)$/);

  // A date moved, but to a day that has passed too: still late.
  row(w, later[1].id).dueDate = at("2027-01-05", 18);
  // Ten dates moved to a later day that has not come yet.
  for (const task of later.slice(2, 11)) row(w, task.id).dueDate = FUTURE;
  w.setTime(at(THU, 13, 30));
  await w.engine.sweep();
  const still = w.open("WORK_SLIPPING");
  assert.equal(still.length, 1);
  assert.match(still[0].title, /\(2 tasks\)$/);

  row(w, later[1].id).dueDate = FUTURE;
  w.setTime(at(THU, 13, 45));
  await w.engine.sweep();
  assert.match(w.open("WORK_SLIPPING")[0].title, /\(1 task\)$/);

  row(w, later[11].id).status = "COMPLETED";
  w.setTime(at(THU, 14));
  await w.engine.sweep();
  const closed = w.escalations("WORK_SLIPPING").find((item) => item.id === alert.id);
  assert.deepEqual([closed.status, closed.pmDecision, closed.pmInstruction], ["RESOLVED", "auto_closed", "Nothing is late any more."]);
});

test("late work: Move the date also moves the late tasks of parts that have not started, then the decision closes", async () => {
  const { w, firstTasks, later } = await goHypeWorld();
  for (const task of firstTasks) Object.assign(row(w, task.id), { status: "VERIFIED", waitingOn: "CLIENT" });
  w.setTime(at(THU, 13));
  await w.engine.sweep();
  const [alert] = w.open("WORK_SLIPPING");
  const result = await w.engine.escalationAction(alert.id, { action: "move_date", date: "2027-01-11", tellClient: false }, { userId: PM });
  assert.equal(result.closed, true);
  assert.deepEqual([...result.moved.tasks].sort(), later.map((task) => task.id).sort());
  for (const task of later) assert.equal(istDateKey(row(w, task.id).dueDate), "2027-01-11");
  w.setTime(at(THU, 13, 15));
  await w.engine.sweep();
  assert.equal(w.open("WORK_SLIPPING").length, 0, "nothing is late any more and the PM already decided");
});

test("late work: a new decision still needs the alert rule (late tasks of a part not started raise none)", async () => {
  const w = await makeDecisionWorld();
  w.setTime(at(MON, 10));
  await w.start();
  const part1 = w.activePhase();
  for (const task of w.tasks()) if (task.phaseId !== part1.id) task.dueDate = at(MON, 18);
  w.setTime(at(THU, 12));
  await w.engine.sweep();
  assert.equal(w.escalations("WORK_SLIPPING").length, 0, "Rules taskLateDays and running parts still decide when a decision opens");
});

test("openLateWork: the alert's tasks plus every other past-due task, once each, oldest first", () => {
  const now = at(THU, 12);
  const phases = [
    { id: "p1", name: "Part one", status: "IN_PROGRESS" },
    { id: "p2", name: "Part two", status: "PENDING" },
    { id: "p3", name: "Part three", status: "APPROVED" },
  ];
  const tasks = [
    { id: "a", title: "A", phaseId: "p1", status: "TODO", dueDate: at(MON, 18) },
    { id: "b", title: "B", phaseId: "p2", status: "TODO", dueDate: at("2027-01-05", 18) },
    { id: "c", title: "C", phaseId: "p2", status: "COMPLETED", dueDate: at(MON, 18) },
    { id: "d", title: "D", phaseId: "p2", status: "TODO", dueDate: at("2027-01-20", 18) },
    { id: "e", title: "E", phaseId: "p3", status: "TODO", dueDate: at(MON, 18) },
  ];
  const signals = lateWorkSignals({ phases, tasks, now, rules: {} });
  assert.deepEqual(signals.tasks.map((task) => task.id), ["a"]);
  const late = openLateWork({ signals, phases, tasks, now });
  assert.deepEqual(late.tasks.map((task) => task.id), ["a", "b"]);
  assert.equal(late.tasks[1].phaseName, "Part two");
  assert.equal(late.keys.length, 2);
  assert.deepEqual(openLateWork({ signals: { tasks: [], phases: [], keys: [] }, phases, tasks: [], now }).keys, []);
});
