// Round 3: one task list (task-sync.js). Catalance's Project.completedTasks / verifiedTasks merged with
// the AI PM's tasks: done when either side says so, done but not verified waits on the client, open tasks
// wait on their lead role. Pure functions only.
// Run from backend/: node --test src/modules/ai-pm/__tests__/task-sync.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { aiTaskSyncPatch, mergeOneTask, mergeTaskState, taskKeySet } from "../task-sync.js";
import { atIst } from "../clock.js";

const SOP = {
  phases: [{ id: "1" }, { id: "2" }, { id: "4" }],
  tasks: [
    { id: "w1", phase: "1", title: "Collect access", timeline: "2027-01-06", assignedRole: "CLIENT" },
    { id: "w2", phase: "1", title: "Sitemap", assignedRole: "FREELANCER" },
    { id: "w5", phase: "2", title: "Build pages" },
    { id: "w6", phase: "2", title: "Home page" },
    { id: "w7", phase: "2", title: "Styling" },
    { id: "w13", phase: "4", title: "Testing", assignedRole: "PROJECT_MANAGER" },
  ],
};
const NOW = atIst("2027-01-07", 10);

test("taskKeySet: arrays, Sets and JSON text; anything else is empty", () => {
  assert.deepEqual([...taskKeySet(["1-w1", " 2-w5 ", "", null])], ["1-w1", "2-w5"]);
  assert.deepEqual([...taskKeySet(new Set(["1-w1"]))], ["1-w1"]);
  assert.deepEqual([...taskKeySet('["1-w1"]')], ["1-w1"]);
  assert.equal(taskKeySet("oops").size, 0);
  assert.equal(taskKeySet(null).size, 0);
});

test("one task: done when either side says so; done but not verified waits on the client; verified waits on nobody", () => {
  assert.deepEqual(mergeOneTask({ role: "EXPERT", completed: true }), { done: true, verified: false, cancelled: false, waitingOn: "CLIENT" });
  assert.deepEqual(mergeOneTask({ role: "EXPERT", verified: true }), { done: true, verified: true, cancelled: false, waitingOn: "NONE" });
  assert.deepEqual(mergeOneTask({ role: "EXPERT", aiTask: { status: "VERIFIED", waitingOn: "CLIENT" } }), { done: true, verified: false, cancelled: false, waitingOn: "CLIENT" });
  assert.deepEqual(mergeOneTask({ role: "EXPERT", aiTask: { status: "COMPLETED", waitingOn: "NONE" } }), { done: true, verified: true, cancelled: false, waitingOn: "NONE" });
  // The AI PM says done while Catalance does not: still done (either side).
  assert.equal(mergeOneTask({ role: "CLIENT", aiTask: { status: "APPROVED" } }).done, true);
  // The client asked for a change on checked work: it waits on the expert.
  assert.equal(mergeOneTask({ role: "EXPERT", aiTask: { status: "VERIFIED", waitingOn: "FREELANCER" } }).waitingOn, "EXPERT");
});

test("one task not done: its lead role, or who the AI PM holds it for", () => {
  assert.equal(mergeOneTask({ role: "CLIENT" }).waitingOn, "CLIENT");
  assert.equal(mergeOneTask({ role: "PM", aiTask: { status: "TODO", waitingOn: "FREELANCER" } }).waitingOn, "PM", "the role wins over an old waitingOn");
  assert.equal(mergeOneTask({ role: "EXPERT", aiTask: { status: "BLOCKED", waitingOn: "CLIENT" } }).waitingOn, "CLIENT", "the expert's step waits for the client's files");
  assert.equal(mergeOneTask({ role: "CLIENT", aiTask: { status: "CLAIMED_DONE", waitingOn: "CATALANCE" } }).waitingOn, "PM", "the client sent it: the project manager checks it");
  assert.equal(mergeOneTask({ role: "CLIENT", aiTask: { status: "CLAIMED_DONE", waitingOn: "FREELANCER" } }).waitingOn, "PM");
  assert.equal(mergeOneTask({ role: "EXPERT", aiTask: { status: "CLAIMED_DONE", waitingOn: "FREELANCER" } }).waitingOn, "EXPERT", "the expert still owes the link");
  assert.equal(mergeOneTask({ role: null, aiTask: { status: "TODO", waitingOn: "CATALANCE" } }).waitingOn, "PM");
  assert.equal(mergeOneTask({}).waitingOn, "EXPERT");
  assert.deepEqual(mergeOneTask({ role: "EXPERT", aiTask: { status: "CANCELLED" } }), { done: false, verified: false, cancelled: true, waitingOn: "NONE" });
});

test("mergeTaskState: SOP order, Catalance and the AI PM merged, roles from the SOP, dates from the AI PM or the SOP", () => {
  const project = { customSop: SOP, completedTasks: ["2-w5"], verifiedTasks: ["1-w2"] };
  const aiTasks = [
    { id: "t1", sopTaskKey: "1-w1", status: "BLOCKED", waitingOn: "CLIENT", dueDate: null },
    { id: "t6", sopTaskKey: "2-w6", status: "VERIFIED", waitingOn: "CLIENT", dueDate: atIst("2027-01-08", 18) },
    { id: "t7", sopTaskKey: "2-w7", status: "TODO", waitingOn: "FREELANCER", dueDate: atIst("2027-01-05", 18) },
    { id: "c1", sopTaskKey: "2-w6", status: "TODO", waitingOn: "FREELANCER", isChangeRequest: true, title: "Change: bigger logo" },
    { id: "x1", sopTaskKey: null, status: "TODO", waitingOn: "CATALANCE", title: "Call the client" },
    { id: "x2", sopTaskKey: null, status: "CANCELLED", title: "Old task" },
  ];
  const list = mergeTaskState({ project, aiTasks });
  assert.deepEqual(list.map((item) => item.key), ["1-w1", "1-w2", "2-w5", "2-w6", "2-w7", "4-w13"]);
  const by = Object.fromEntries(list.map((item) => [item.key, item]));
  assert.deepEqual([by["1-w1"].role, by["1-w1"].done, by["1-w1"].waitingOn, by["1-w1"].aiTaskId], ["CLIENT", false, "CLIENT", "t1"]);
  assert.equal(by["1-w1"].dueDate.getTime(), atIst("2027-01-06", 18).getTime(), "the SOP date when the AI PM has none");
  assert.deepEqual([by["1-w2"].role, by["1-w2"].done, by["1-w2"].verified, by["1-w2"].waitingOn, by["1-w2"].status], ["EXPERT", true, true, "NONE", "VERIFIED"]);
  assert.deepEqual([by["2-w5"].done, by["2-w5"].verified, by["2-w5"].waitingOn, by["2-w5"].status], [true, false, "CLIENT", "COMPLETED"], "done in Catalance, not verified: the client checks it");
  assert.deepEqual([by["2-w6"].done, by["2-w6"].waitingOn, by["2-w6"].aiTaskId], [true, "CLIENT", "t6"], "the change task is not the step itself");
  assert.deepEqual([by["2-w7"].done, by["2-w7"].waitingOn, by["2-w7"].status], [false, "EXPERT", "TODO"]);
  assert.deepEqual([by["4-w13"].role, by["4-w13"].waitingOn, by["4-w13"].status, by["4-w13"].aiTaskId], ["PM", "PM", "PENDING", null]);
  const done = list.filter((item) => item.done).length;
  assert.equal(done, 3, "progress = done / total = 3 / 6");

  const all = mergeTaskState({ project, aiTasks, includeExtra: true });
  const extra = all.filter((item) => item.extra);
  assert.deepEqual(extra.map((item) => item.aiTaskId), ["c1", "x1"], "client changes and added tasks, never cancelled ones");
  assert.equal(extra[0].role, "EXPERT");
  assert.equal(extra[1].waitingOn, "PM");
});

test("mergeTaskState without customSop uses the template for the title (no roles there: every step is the expert's)", () => {
  const list = mergeTaskState({ project: { title: "Bloom Bakery website", completedTasks: [], verifiedTasks: [] }, aiTasks: [] });
  assert.ok(list.length >= 8);
  assert.equal(list.find((item) => item.key === "1-w1").waitingOn, "EXPERT");
  assert.equal(list.find((item) => item.key === "2-w5").waitingOn, "EXPERT");
  assert.equal(list.find((item) => item.key === "4-w13").waitingOn, "EXPERT");
  assert.equal(mergeTaskState({ project: {}, sop: SOP }).length, SOP.tasks.length, "a given SOP is used instead");
});

test("aiTaskSyncPatch: Catalance wins for done and verified; open tasks wait on their lead; finished rows are never touched", () => {
  const verified = aiTaskSyncPatch({ status: "VERIFIED", waitingOn: "CLIENT" }, { role: "EXPERT", verified: true, now: NOW });
  assert.deepEqual(verified.data, { status: "COMPLETED", waitingOn: "NONE", completedAt: NOW });
  const completed = aiTaskSyncPatch({ status: "TODO", waitingOn: "FREELANCER" }, { role: "EXPERT", completed: true, now: NOW });
  assert.deepEqual(completed.data, { status: "VERIFIED", waitingOn: "CLIENT", verifiedAt: NOW });
  assert.equal(aiTaskSyncPatch({ status: "VERIFIED", waitingOn: "CLIENT" }, { role: "EXPERT", completed: true }), null, "already checked work");
  assert.equal(aiTaskSyncPatch({ status: "COMPLETED" }, { verified: true }), null);
  assert.equal(aiTaskSyncPatch({ status: "CANCELLED" }, { completed: true }), null);
  assert.deepEqual(aiTaskSyncPatch({ status: "TODO", waitingOn: "FREELANCER" }, { role: "CLIENT" }).data, { waitingOn: "CLIENT" });
  assert.deepEqual(aiTaskSyncPatch({ status: "IN_PROGRESS", waitingOn: "FREELANCER" }, { role: "PM" }).data, { waitingOn: "CATALANCE" });
  assert.deepEqual(aiTaskSyncPatch({ status: "TODO", waitingOn: "CLIENT" }, { role: "EXPERT" }).data, { waitingOn: "FREELANCER" });
  assert.equal(aiTaskSyncPatch({ status: "TODO", waitingOn: "FREELANCER" }, { role: "EXPERT" }), null, "nothing to change");
  assert.equal(aiTaskSyncPatch({ status: "BLOCKED", waitingOn: "CLIENT" }, { role: "EXPERT" }), null, "a task on hold keeps who it waits on");
  assert.deepEqual(aiTaskSyncPatch({ status: "CLAIMED_DONE", waitingOn: "FREELANCER" }, { role: "CLIENT" }).data, { waitingOn: "CATALANCE" });
  assert.equal(aiTaskSyncPatch({ status: "CLAIMED_DONE", waitingOn: "FREELANCER" }, { role: "EXPERT" }), null);
  assert.equal(aiTaskSyncPatch({ status: "TODO", waitingOn: "FREELANCER" }, { role: null }), null, "no role: left as it is");
});

test("aiTaskSyncPatch and mergeTaskState agree after a sync", () => {
  const project = { customSop: SOP, completedTasks: ["2-w5"], verifiedTasks: ["1-w2"] };
  const rows = [
    { id: "a", sopTaskKey: "1-w1", status: "TODO", waitingOn: "FREELANCER" },
    { id: "b", sopTaskKey: "1-w2", status: "IN_PROGRESS", waitingOn: "FREELANCER" },
    { id: "c", sopTaskKey: "2-w5", status: "TODO", waitingOn: "FREELANCER" },
    { id: "d", sopTaskKey: "4-w13", status: "TODO", waitingOn: "FREELANCER" },
  ];
  const roles = { "1-w1": "CLIENT", "1-w2": "EXPERT", "2-w5": "EXPERT", "4-w13": "PM" };
  const synced = rows.map((row) => {
    const patch = aiTaskSyncPatch(row, { role: roles[row.sopTaskKey], completed: project.completedTasks.includes(row.sopTaskKey), verified: project.verifiedTasks.includes(row.sopTaskKey), now: NOW });
    return patch ? { ...row, ...patch.data } : row;
  });
  assert.deepEqual(synced.map((row) => [row.status, row.waitingOn]), [["TODO", "CLIENT"], ["COMPLETED", "NONE"], ["VERIFIED", "CLIENT"], ["TODO", "CATALANCE"]]);
  const before = mergeTaskState({ project, aiTasks: rows }).map((item) => [item.key, item.done, item.waitingOn]);
  const after = mergeTaskState({ project, aiTasks: synced }).map((item) => [item.key, item.done, item.waitingOn]);
  assert.deepEqual(after, before, "the merged list is the same before and after the AI PM catches up");
});
