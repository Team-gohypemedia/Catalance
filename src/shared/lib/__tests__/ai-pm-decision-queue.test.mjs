import test from "node:test";
import assert from "node:assert/strict";

import {
  actionBody,
  actionProblem,
  ageHoursOf,
  ageLabel,
  bulkClosableIds,
  DEFAULT_QUEUE_FILTERS,
  filterDecisions,
  filterOptions,
  isSundayKey,
  sameKindIds,
  sortDecisions,
  todayInIndia,
} from "../ai-pm-decision-queue.js";

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse("2027-01-07T06:30:00.000Z"); // Thursday 12:00 in India

const rows = [
  { id: "e1", type: "WORK_SLIPPING", status: "OPEN", projectId: "p1", projectTitle: "Website", ownerId: "pm1", ownerName: "PM One", createdAt: new Date(NOW - 80 * HOUR).toISOString() },
  { id: "e2", type: "WORK_SLIPPING", status: "OPEN", projectId: "p1", projectTitle: "Website", ownerId: "pm1", ownerName: "PM One", createdAt: new Date(NOW - 2 * HOUR).toISOString() },
  { id: "e3", type: "MONEY", status: "OPEN", projectId: "p2", projectTitle: "SEO", ownerId: "pm2", ownerName: "PM Two", createdAt: new Date(NOW - 30 * HOUR).toISOString() },
  { id: "e4", type: "PHASE_READY", status: "OPEN", projectId: "p1", projectTitle: "Website", ownerId: "pm1", ownerName: "PM One", createdAt: new Date(NOW - 1 * HOUR).toISOString() },
  { id: "e5", type: "OTHER", status: "OPEN", projectId: "p3", projectTitle: null, ownerId: null, ownerName: null, createdAt: new Date(NOW - 200 * HOUR).toISOString(), ageHours: 200 },
];

test("age: from the server's hours, else from the creation time, in plain words", () => {
  assert.equal(ageHoursOf(rows[4], NOW), 200);
  assert.equal(ageHoursOf(rows[0], NOW), 80);
  assert.equal(ageHoursOf({}, NOW), 0);
  assert.equal(ageLabel(0), "just now");
  assert.equal(ageLabel(1), "1 hour");
  assert.equal(ageLabel(5), "5 hours");
  assert.equal(ageLabel(24), "1 day");
  assert.equal(ageLabel(80), "3 days");
});

test("filters: kind, project, project manager (or none) and age; oldest first", () => {
  assert.equal(filterDecisions(rows, DEFAULT_QUEUE_FILTERS, NOW).length, 5);
  assert.deepEqual(filterDecisions(rows, { ...DEFAULT_QUEUE_FILTERS, type: "WORK_SLIPPING" }, NOW).map((r) => r.id), ["e1", "e2"]);
  assert.deepEqual(filterDecisions(rows, { ...DEFAULT_QUEUE_FILTERS, projectId: "p2" }, NOW).map((r) => r.id), ["e3"]);
  assert.deepEqual(filterDecisions(rows, { ...DEFAULT_QUEUE_FILTERS, ownerId: "none" }, NOW).map((r) => r.id), ["e5"]);
  assert.deepEqual(filterDecisions(rows, { ...DEFAULT_QUEUE_FILTERS, age: "3d" }, NOW).map((r) => r.id), ["e1", "e5"]);
  assert.deepEqual(filterDecisions(rows, { ...DEFAULT_QUEUE_FILTERS, age: "7d" }, NOW).map((r) => r.id), ["e5"]);
  assert.deepEqual(sortDecisions(rows).map((r) => r.id), ["e5", "e1", "e3", "e2", "e4"]);
  assert.deepEqual(filterDecisions(null), []);
});

test("filter choices come from the rows, with counts and plain labels", () => {
  const options = filterOptions(rows, { WORK_SLIPPING: "Work is late", MONEY: "Money question" });
  assert.deepEqual(options.types[0], { value: "WORK_SLIPPING", label: "Work is late", count: 2 });
  assert.ok(options.types.some((item) => item.value === "OTHER" && item.label === "OTHER"));
  assert.deepEqual(options.projects.find((item) => item.value === "p3"), { value: "p3", label: "Untitled project", count: 1 });
  assert.deepEqual(options.owners.find((item) => item.value === "none"), { value: "none", label: "No project manager", count: 1 });
});

test("bulk: the same kind on the same project; a part waiting for Confirm is never bulk closed", () => {
  assert.deepEqual(sameKindIds(rows, rows[0]), ["e1", "e2"]);
  assert.deepEqual(sameKindIds(rows, rows[2]), ["e3"]);
  assert.deepEqual(bulkClosableIds(rows, ["e1", "e4", "e3", "missing"]), ["e1", "e3"]);
  assert.deepEqual(bulkClosableIds(rows, []), []);
});

test("dates: today in India and Sundays", () => {
  assert.equal(todayInIndia(Date.parse("2027-01-06T19:00:00.000Z")), "2027-01-07", "00:30 in India is already the next day");
  assert.equal(isSundayKey("2027-01-10"), true);
  assert.equal(isSundayKey("2027-01-11"), false);
  assert.equal(isSundayKey("nope"), false);
});

test("button body: only what the button uses is sent; problems are shown before pressing", () => {
  const move = { input: "date", canKeepOpen: true };
  assert.deepEqual(actionBody("move_date", move, { date: "2027-01-11", tellClient: false, note: "  ", close: true, text: "x" }), {
    action: "move_date",
    date: "2027-01-11",
    tellClient: false,
    close: true,
  });
  assert.deepEqual(actionBody("reply_client", { input: "text" }, { text: "  Hello  ", note: "n", close: false }), { action: "reply_client", text: "Hello", note: "n" });
  assert.deepEqual(actionBody("close", { input: "note" }, {}), { action: "close" });

  assert.equal(actionProblem(move, { date: "" }, NOW), "Pick the new date.");
  assert.equal(actionProblem(move, { date: "2027-01-06" }, NOW), "Pick today or a later day.");
  assert.equal(actionProblem(move, { date: "2027-01-10" }, NOW), "Pick a working day (Monday to Saturday).");
  assert.equal(actionProblem(move, { date: "2027-01-07" }, NOW), null);
  assert.equal(actionProblem({ input: "text" }, { text: " " }, NOW), "Write the message first.");
  assert.equal(actionProblem({ input: "text" }, { text: "x".repeat(2001) }, NOW), "Keep the message under 2000 characters.");
  assert.equal(actionProblem({ input: "note" }, {}, NOW), null);
});
