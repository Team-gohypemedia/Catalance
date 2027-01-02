import test from "node:test";
import assert from "node:assert/strict";
import {
  HOME_COUNT_CARDS,
  allClearText,
  countFor,
  daysWaitingText,
  endDateText,
  expertLoadWarning,
  filterRowsByStatus,
  healthChip,
  homeEmptyState,
  homeRowView,
  managedByText,
  tasksDoneText,
  toggleStatusFilter,
  unreadText,
  waitingOnText,
} from "../../../modules/project-manager/lib/pm-home.js";
import { pmHomeApi, isNotFound } from "../../../modules/project-manager/services/pm-home-api.js";

// Fixture rows in the GET /pm/home contract shape (agent B).
const health = (overrides = {}) => ({
  status: "ON_TRACK",
  reason: "Work is moving.",
  waitingOn: "NONE",
  waitingSince: null,
  daysWaiting: 0,
  tasks: { total: 24, done: 12, late: 0 },
  lateTasks: [],
  progressPercent: 50,
  endDate: "2027-01-20T00:00:00.000Z",
  openIssues: { disputes: 0, decisions: 0, total: 0 },
  decisionsWaiting: 0,
  drafts: 0,
  silent: null,
  managedBy: { mode: "HUMAN", pmId: "pm1", pmName: "Asha Rao" },
  ...overrides,
});

const rows = [
  {
    projectId: "p1",
    title: "Saffron Kitchen ordering website",
    rawStatus: "IN_PROGRESS",
    client: { id: "c1", name: "Meera Shah" },
    expert: { id: "e1", name: "Kabir Malhotra" },
    manager: { id: "pm1", name: "Asha Rao", mode: "HUMAN" },
    health: health({ status: "STUCK", reason: "The client has not replied for 3 days.", waitingOn: "CLIENT", daysWaiting: 3 }),
    unreadMessages: 2,
  },
  {
    projectId: "p2",
    title: "Kite Logistics driver app",
    rawStatus: "IN_PROGRESS",
    client: { id: "c2", name: "Ravi Iyer" },
    expert: null,
    manager: { id: "pm2", name: "AI project manager", mode: "AI" },
    health: health({ status: "LATE", waitingOn: "EXPERT", daysWaiting: 1, tasks: { total: 10, done: 4, late: 2 } }),
    unreadMessages: 0,
  },
  {
    projectId: "p3",
    title: "Nimbus Dental clinic website",
    rawStatus: "IN_PROGRESS",
    client: { id: "c1", name: "Meera Shah" },
    expert: { id: "e2", name: "Tanvi Joshi" },
    manager: { id: "pm2", name: "Vikram Sen", mode: "HUMAN" },
    health: health(),
    unreadMessages: 0,
  },
  {
    projectId: "p4",
    title: "Quill & Co. bookstore",
    rawStatus: "PAUSED",
    client: { id: "c3", name: "Neha Gupta" },
    expert: { id: "e1", name: "Kabir Malhotra" },
    manager: { id: "pm1", name: "Asha Rao", mode: "HUMAN" },
    health: health({ status: "PAUSED" }),
    unreadMessages: 0,
  },
];

const counts = { stuck: 1, late: 1, onTrack: 12, waitingForMe: 2, total: 15 };

test("the four count cards are Stuck, Late, On track and Projects waiting for a decision", () => {
  assert.deepEqual(
    HOME_COUNT_CARDS.map((card) => card.label),
    ["Stuck", "Late", "On track", "Projects waiting for a decision"]
  );
  // round 7 (S1): the server's waitingForDecision wins; an older server's waitingForMe is read when it is alone.
  assert.equal(countFor({ waitingForDecision: 3, waitingForMe: 9 }, "WAITING_FOR_ME"), 3);
  assert.equal(countFor(counts, "STUCK"), 1);
  assert.equal(countFor(counts, "on_track"), 12);
  assert.equal(countFor(counts, "WAITING_FOR_ME"), 2);
  assert.equal(countFor({}, "LATE"), 0);
  assert.equal(countFor(counts, "NOPE"), 0);
});

test("clicking a count filters; clicking it again clears the filter", () => {
  assert.equal(toggleStatusFilter("", "STUCK"), "STUCK");
  assert.equal(toggleStatusFilter("STUCK", "STUCK"), "");
  assert.equal(toggleStatusFilter("STUCK", "LATE"), "LATE");
  assert.equal(toggleStatusFilter("late", "LATE"), "");
});

test("count filtering keeps the API order and filters health statuses on the page", () => {
  assert.deepEqual(filterRowsByStatus(rows, "").map((row) => row.projectId), ["p1", "p2", "p3", "p4"]);
  assert.deepEqual(filterRowsByStatus(rows, "STUCK").map((row) => row.projectId), ["p1"]);
  assert.deepEqual(filterRowsByStatus(rows, "LATE").map((row) => row.projectId), ["p2"]);
  assert.deepEqual(filterRowsByStatus(rows, "ON_TRACK").map((row) => row.projectId), ["p3"]);
  // The server filters WAITING_FOR_ME, so its rows pass through unchanged.
  assert.deepEqual(filterRowsByStatus(rows.slice(0, 2), "WAITING_FOR_ME").map((row) => row.projectId), ["p1", "p2"]);
  assert.deepEqual(filterRowsByStatus(null, "STUCK"), []);
  assert.deepEqual(filterRowsByStatus([null, rows[0]], "").length, 1);
});

test("status chips: red Stuck, amber Late, green On track, grey Paused and Finished", () => {
  assert.deepEqual(healthChip("STUCK"), { label: "Stuck", tone: "red" });
  assert.deepEqual(healthChip("LATE"), { label: "Late", tone: "amber" });
  assert.deepEqual(healthChip("on_track"), { label: "On track", tone: "green" });
  assert.deepEqual(healthChip("PAUSED"), { label: "Paused", tone: "grey" });
  assert.deepEqual(healthChip("FINISHED"), { label: "Finished", tone: "grey" });
  assert.deepEqual(healthChip(undefined), { label: "Not known", tone: "grey" });
});

test("tasks done reads '12 of 24'", () => {
  assert.equal(tasksDoneText({ total: 24, done: 12 }), "12 of 24");
  assert.equal(tasksDoneText({ total: 3, done: 5 }), "3 of 3");
  assert.equal(tasksDoneText({ total: 0, done: 0 }), "No tasks yet");
  assert.equal(tasksDoneText(null), "No tasks yet");
});

test("days waiting and who it waits on", () => {
  assert.equal(daysWaitingText({ waitingOn: "CLIENT", daysWaiting: 3 }), "3 days");
  assert.equal(daysWaitingText({ waitingOn: "EXPERT", daysWaiting: 1 }), "1 day");
  assert.equal(daysWaitingText({ waitingOn: "PM", daysWaiting: 0 }), "Less than a day");
  assert.equal(daysWaitingText({ waitingOn: "NONE", daysWaiting: 9 }), "Not waiting");
  assert.equal(waitingOnText({ waitingOn: "CLIENT" }), "Client");
  assert.equal(waitingOnText({ waitingOn: "EXPERT" }), "Expert");
  assert.equal(waitingOnText({ waitingOn: "PM" }), "Project manager");
  assert.equal(waitingOnText({ waitingOn: "PM" }, { viewerIsPm: true }), "You");
  assert.equal(waitingOnText({ waitingOn: "NONE" }), "Nobody");
});

test("who manages it: AI, a name, or the name marked you", () => {
  assert.equal(managedByText(rows[1], "pm1"), "AI");
  assert.equal(managedByText(rows[0], "pm1"), "Asha Rao (you)");
  assert.equal(managedByText(rows[0], "pm9"), "Asha Rao");
  assert.equal(managedByText({ manager: null, health: { managedBy: { mode: "HUMAN", pmId: "pm1", pmName: "Asha" } } }, "pm1"), "Asha (you)");
  assert.equal(managedByText({ manager: { id: null, name: "" } }, "pm1"), "No PM yet");
  assert.equal(managedByText({ manager: { id: "pm1", name: "" } }, "pm1"), "You");
});

test("a home line has every field the checklist asks for", () => {
  const view = homeRowView(rows[0], "pm1");
  assert.equal(view.id, "p1");
  assert.equal(view.chip.label, "Stuck");
  assert.equal(view.reason, "The client has not replied for 3 days.");
  assert.equal(view.client, "Meera Shah");
  assert.equal(view.expert, "Kabir Malhotra");
  assert.equal(view.waitingOn, "Client");
  assert.equal(view.daysWaiting, "3 days");
  assert.equal(view.tasksDone, "12 of 24");
  assert.equal(view.endDate, "20 Jan 2027");
  assert.equal(view.managedBy, "Asha Rao (you)");
  assert.equal(view.unread, "2 unread messages");

  const noExpert = homeRowView(rows[1], "pm1");
  assert.equal(noExpert.expert, "No expert yet");
  assert.equal(noExpert.hasExpert, false);
  assert.equal(noExpert.lateTasks, 2);
  assert.equal(homeRowView({ projectId: 5, health: {} }).endDate, "No end date");
  assert.equal(endDateText("2026-12-31T20:00:00.000Z"), "1 Jan 2027");
  assert.equal(unreadText(1), "1 unread message");
  assert.equal(unreadText(0), "");
});

test("empty states say something useful", () => {
  assert.equal(allClearText({ stuck: 0, onTrack: 12, total: 14 }), "Nothing is stuck. 12 projects are on track.");
  assert.equal(allClearText({ stuck: 0, onTrack: 1, total: 1 }), "Nothing is stuck. 1 project is on track.");
  assert.equal(allClearText({ stuck: 2, onTrack: 12, total: 14 }), "");
  assert.equal(allClearText({ stuck: 0, total: 0 }), "");

  assert.deepEqual(homeEmptyState({ counts: { onTrack: 12, total: 13 }, status: "STUCK" }), {
    title: "Nothing is stuck.",
    text: "12 projects are on track.",
    action: "show-all",
  });
  assert.equal(homeEmptyState({ counts: { total: 0 } }).action, "create");
  assert.equal(homeEmptyState({ counts: { total: 4 }, status: "LATE", hasOtherFilters: true }).action, "clear");
  assert.equal(homeEmptyState({ counts: { total: 4 }, status: "WAITING_FOR_ME" }).title, "No project is waiting for a decision.");
  assert.equal(homeEmptyState({ counts: { total: 4, onTrack: 0 }, status: "LATE" }).text, "No open task is past its due date.");
});

const fakeFetch = (status, body, calls) => async (path, options = {}) => {
  calls.push({ path, options });
  return { ok: status >= 200 && status < 300, status, json: async () => body };
};

test("pmHomeApi reads /pm/home and the project health", async () => {
  const calls = [];
  const home = await pmHomeApi.getHome(
    fakeFetch(200, { data: { counts, rows, filters: { clients: [], experts: [], managers: [] }, viewer: { isLead: true } } }, calls),
    { status: "WAITING_FOR_ME", clientId: "c1", q: "" }
  );
  assert.equal(calls[0].path, "/pm/home?status=WAITING_FOR_ME&clientId=c1");
  assert.equal(home.rows.length, 4);
  assert.equal(home.viewer.isLead, true);

  const empty = await pmHomeApi.getHome(fakeFetch(200, { data: {} }, []), {});
  assert.deepEqual(empty.rows, []);
  assert.equal(empty.viewer.isLead, false);

  const healthCalls = [];
  const detail = await pmHomeApi.getProjectHealth(fakeFetch(200, { data: { problem: "Waiting on the client." } }, healthCalls), "p/1");
  assert.equal(healthCalls[0].path, "/pm/projects/p%2F1/health");
  assert.equal(detail.problem, "Waiting on the client.");

  const takeCalls = [];
  await pmHomeApi.takeOver(fakeFetch(200, { data: { ok: true } }, takeCalls), "p1");
  assert.equal(takeCalls[0].path, "/ai-pm/projects/p1/takeover");
  assert.equal(takeCalls[0].options.method, "POST");

  await assert.rejects(
    () => pmHomeApi.getHome(fakeFetch(404, { message: "Not found" }, []), {}),
    (error) => isNotFound(error) && error.message === "Not found"
  );
});

// round 7 (S1): one expert had 6 of the 10 active projects and Home showed no warning.
test("round 7: a warning chip when the project's expert is at or over the admin's limit", () => {
  assert.deepEqual(expertLoadWarning({ active: 6, limit: 5, over: true }), {
    text: "Expert has 6 active projects (limit 5)",
    tone: "red",
    help: "The expert runs more projects than the limit the admin set. Check they have time for this one.",
  });
  assert.equal(expertLoadWarning({ active: 4, limit: 4, over: false }).text, "Expert has 4 active projects (limit 4)");
  assert.equal(expertLoadWarning({ active: 4, limit: 4, over: false }).tone, "amber");
  assert.equal(expertLoadWarning({ active: 2, limit: 5, over: false }), null, "under the limit: no chip");
  assert.equal(expertLoadWarning(null), null);
  const row = { projectId: "p1", title: "Go hype Media", health: { status: "LATE" }, expert: { id: "e1", name: "Ravi" }, expertLoad: { active: 6, limit: 5, over: true } };
  assert.equal(homeRowView(row, "pm1").expertLoad.text, "Expert has 6 active projects (limit 5)");
  assert.equal(homeRowView({ ...row, expertLoad: null }, "pm1").expertLoad, null);
});
