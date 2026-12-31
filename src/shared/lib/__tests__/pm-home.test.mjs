import test from "node:test";
import assert from "node:assert/strict";
import {
  buildNeedsYouNow,
  comingUpMeetings,
  hasNoExpert,
  hasOpenIssue,
  isMeetingRequest,
} from "../../../modules/project-manager/lib/pm-home.js";

const NOW = Date.parse("2026-12-30T08:00:00.000Z");
const at = (minutes) => new Date(NOW + minutes * 60 * 1000).toISOString();

const projects = [
  { id: "p1", projectName: "Saffron Kitchen ordering website", assignedFreelancer: "Kabir Malhotra", status: "In Progress", unreadMessages: 0 },
  { id: "p2", projectName: "Nimbus Dental clinic website", assignedFreelancer: "Unassigned", status: "Started", unreadMessages: 0 },
  { id: "p3", projectName: "Quill & Co. Shopify bookstore", assignedFreelancer: "Arjun Bhat", status: "Issue Raised", hasIssue: true, unreadMessages: 3 },
  { id: "p4", projectName: "Kite Logistics driver app", assignedFreelancer: "Tanvi Joshi", status: "In Progress", unreadMessages: 1 },
];

const meetings = [
  { id: "m1", title: "Kite Logistics: part 2 approval call", projectId: "p4", status: "PENDING", startsAt: at(24 * 60), endsAt: at(25 * 60) },
  { id: "m2", title: "Quill & Co.: new delivery date", projectId: "p3", status: "PENDING", startsAt: at(26 * 60), endsAt: at(27 * 60) },
  { id: "m3", title: "Saffron Kitchen: cart page review", projectId: "p1", status: "APPROVED", startsAt: at(20), endsAt: at(80) },
  { id: "m4", title: "Old call", projectId: "p1", status: "APPROVED", startsAt: at(-120), endsAt: at(-60) },
  { id: "m5", title: "Cancelled call", projectId: "p1", status: "CANCELLED", startsAt: at(60), endsAt: at(120) },
];

test("hasNoExpert and hasOpenIssue read the dashboard card", () => {
  assert.equal(hasNoExpert({ assignedFreelancer: "Unassigned" }), true);
  assert.equal(hasNoExpert({ assignedFreelancer: "" }), true);
  assert.equal(hasNoExpert({ assignedFreelancer: "Kabir Malhotra" }), false);
  assert.equal(hasOpenIssue({ hasIssue: true }), true);
  assert.equal(hasOpenIssue({ status: "Issue Raised" }), true);
  assert.equal(hasOpenIssue({ status: "In Progress" }), false);
  assert.equal(isMeetingRequest({ status: "pending" }), true);
});

test("comingUpMeetings drops ended and cancelled meetings and sorts soonest first", () => {
  assert.deepEqual(comingUpMeetings(meetings, NOW).map((meeting) => meeting.id), ["m3", "m1", "m2"]);
  assert.deepEqual(comingUpMeetings(null, NOW), []);
});

test("Needs you now: one sentence and one action per row, most urgent first", () => {
  const rows = buildNeedsYouNow(
    { stats: { unreadMessages: 4 }, projects, upcomingMeetings: meetings },
    { now: NOW }
  );
  assert.deepEqual(
    rows.map((row) => [row.text, row.action, row.to]),
    [
      ["Quill & Co. Shopify bookstore: an issue was raised", "Open dispute", "/project-manager/disputes?projectId=p3"],
      ["Saffron Kitchen: cart page review starts soon", "Open project", "/project-manager/projects/p1"],
      ["2 meeting requests to approve", "Review", "/project-manager/appointments?time=UPCOMING"],
      ["Nimbus Dental clinic website has no expert yet", "Find an expert", "/project-manager/marketplace?projectId=p2"],
      ["4 unread messages", "Open messages", "/project-manager/messages?projectId=p3"],
    ]
  );
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
});

test("Needs you now: singular words, running meetings, and unread counted from cards", () => {
  const rows = buildNeedsYouNow(
    {
      stats: {},
      projects: [{ id: "a", projectName: "Harbor Fitness local SEO", assignedFreelancer: "Nikhil Arora", unreadMessages: 1 }],
      upcomingMeetings: [
        { id: "r", title: "Request", status: "PENDING", startsAt: at(300), endsAt: at(360) },
        { id: "n", title: "Weekly check-in", status: "APPROVED", startsAt: at(-10), endsAt: at(50) },
      ],
    },
    { now: NOW }
  );
  assert.deepEqual(rows.map((row) => row.text), [
    "Weekly check-in is happening now",
    "1 meeting request to approve",
    "1 unread message",
  ]);
  // A meeting without a project goes to the Meetings page.
  assert.equal(rows[0].to, "/project-manager/appointments?time=UPCOMING");
});

test("Needs you now is empty when nothing needs the PM", () => {
  assert.deepEqual(buildNeedsYouNow({ stats: { unreadMessages: 0 }, projects: [projects[0]], upcomingMeetings: [] }, { now: NOW }), []);
  assert.deepEqual(buildNeedsYouNow(undefined, { now: NOW }), []);
});

test("Needs you now: a project with an issue is not also listed as needing an expert", () => {
  const rows = buildNeedsYouNow(
    { projects: [{ id: "x", projectName: "Marigold Events brand kit", assignedFreelancer: "Unassigned", hasIssue: true }] },
    { now: NOW }
  );
  assert.deepEqual(rows.map((row) => row.action), ["Open dispute"]);
});
