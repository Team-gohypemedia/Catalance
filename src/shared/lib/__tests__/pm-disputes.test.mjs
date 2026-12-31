import test from "node:test";
import assert from "node:assert/strict";
import {
  DISPUTE_TABS,
  appendResolutionNote,
  disputeStatusInfo,
  groupDisputesByStatus,
  normalizeDispute,
  normalizeDisputeStatus,
  pickDisputeFromQuery,
  roleWord,
  summarizeDispute,
} from "../../../modules/project-manager/lib/pm-disputes.js";

// The shape GET /api/disputes sends (dispute.controller.js listDisputes).
const rawDispute = {
  id: "d1",
  description: "Expert missed two delivery dates.\nThe client wants a new plan.",
  status: "OPEN",
  resolutionNotes: null,
  meetingLink: null,
  meetingDate: null,
  projectId: "p3",
  createdAt: "2026-12-29T14:42:42.000Z",
  updatedAt: "2026-12-29T14:42:42.000Z",
  project: {
    id: "p3",
    title: "Quill & Co. Shopify bookstore",
    owner: { id: "c1", fullName: "Sameer Kulkarni", role: "CLIENT" },
    manager: { id: "pm1", fullName: "Asha Verma", role: "PROJECT_MANAGER" },
    proposals: [{ status: "ACCEPTED", freelancer: { id: "f1", fullName: "Arjun Bhat", role: "FREELANCER" } }],
  },
  raisedBy: { id: "c1", fullName: "Sameer Kulkarni", role: "CLIENT" },
  manager: { id: "pm1", fullName: "Asha Verma" },
};

test("tabs and status words", () => {
  assert.deepEqual(DISPUTE_TABS.map((tab) => tab.label), ["Open", "Being handled", "Sorted"]);
  assert.equal(disputeStatusInfo("OPEN").label, "Open");
  assert.equal(disputeStatusInfo("in_progress").label, "Being handled");
  assert.equal(disputeStatusInfo("RESOLVED").label, "Sorted");
  assert.equal(disputeStatusInfo("RESOLVED").tone, "green");
  assert.equal(normalizeDisputeStatus("in progress"), "IN_PROGRESS");
  assert.equal(normalizeDisputeStatus("weird"), "OPEN");
  assert.equal(roleWord("FREELANCER"), "Expert");
  assert.equal(roleWord("nobody"), "");
});

test("normalizeDispute reads project, who raised it, client and expert", () => {
  const row = normalizeDispute(rawDispute, { viewerId: "pm1" });
  assert.equal(row.id, "d1");
  assert.equal(row.status, "OPEN");
  assert.equal(row.projectId, "p3");
  assert.equal(row.projectTitle, "Quill & Co. Shopify bookstore");
  assert.equal(row.raisedByName, "Sameer Kulkarni");
  assert.equal(row.raisedByRole, "Client");
  assert.equal(row.raisedByYou, false);
  assert.equal(row.clientName, "Sameer Kulkarni");
  assert.equal(row.expertName, "Arjun Bhat");
  assert.equal(row.summary, "Expert missed two delivery dates.");
  assert.equal(row.resolutionNotes, "");
  assert.equal(normalizeDispute({ ...rawDispute, raisedBy: { id: "pm1", fullName: "Asha Verma", role: "PROJECT_MANAGER" } }, { viewerId: "pm1" }).raisedByYou, true);
});

test("normalizeDispute copes with GET /disputes/:id, which has no owner or proposals", () => {
  const row = normalizeDispute({ id: "d2", status: "IN_PROGRESS", projectId: "p9", project: { id: "p9", title: "Harbor Fitness local SEO" }, raisedBy: null });
  assert.equal(row.projectTitle, "Harbor Fitness local SEO");
  assert.equal(row.raisedByName, "Someone");
  assert.equal(row.clientName, "");
  assert.equal(row.expertName, "");
  assert.equal(normalizeDispute(null).projectTitle, "Untitled project");
});

test("summarizeDispute cuts long text at a word", () => {
  const long = "The expert has not answered for a week and the client cannot reach anyone about the new checkout page that was due on Monday last week";
  const summary = summarizeDispute(long, 60);
  assert.ok(summary.length <= 61, summary);
  assert.ok(summary.endsWith("…"));
  assert.ok(!summary.includes("  "));
  assert.equal(summarizeDispute("\n\n  First real line  \nsecond"), "First real line");
  assert.equal(summarizeDispute(null), "");
});

test("groupDisputesByStatus puts each dispute in its tab, newest first", () => {
  const rows = [
    { id: "a", status: "OPEN", createdAt: "2026-12-20T00:00:00Z" },
    { id: "b", status: "OPEN", createdAt: "2026-12-28T00:00:00Z" },
    { id: "c", status: "RESOLVED", createdAt: "2026-12-18T00:00:00Z" },
    { id: "d", status: "IN_PROGRESS", createdAt: "2026-12-25T00:00:00Z" },
  ];
  const groups = groupDisputesByStatus(rows);
  assert.deepEqual(groups.OPEN.map((row) => row.id), ["b", "a"]);
  assert.deepEqual(groups.IN_PROGRESS.map((row) => row.id), ["d"]);
  assert.deepEqual(groups.RESOLVED.map((row) => row.id), ["c"]);
  assert.deepEqual(groupDisputesByStatus(null), { OPEN: [], IN_PROGRESS: [], RESOLVED: [] });
});

test("appendResolutionNote keeps earlier notes and dates the new one in India time", () => {
  const now = "2026-12-30T19:00:00.000Z"; // already 31 Dec in India
  assert.equal(appendResolutionNote("", "Refund agreed for part 2.", now), "[31 Dec 2026] Refund agreed for part 2.");
  assert.equal(
    appendResolutionNote("[System]: Reassigned to Nikhil Arora.", "  New dates agreed.  ", now),
    "[System]: Reassigned to Nikhil Arora.\n\n[31 Dec 2026] New dates agreed."
  );
  assert.equal(appendResolutionNote("Earlier note", "   ", now), "Earlier note");
});

test("pickDisputeFromQuery: ?id= wins, else the project's newest dispute that is not sorted", () => {
  const rows = [
    { id: "x1", projectId: "p3", status: "RESOLVED", createdAt: "2026-12-29T00:00:00Z" },
    { id: "x2", projectId: "p3", status: "OPEN", createdAt: "2026-12-20T00:00:00Z" },
    { id: "x3", projectId: "p5", status: "RESOLVED", createdAt: "2026-12-10T00:00:00Z" },
  ];
  assert.equal(pickDisputeFromQuery(rows, { id: "x3" }).id, "x3");
  assert.equal(pickDisputeFromQuery(rows, { projectId: "p3" }).id, "x2");
  assert.equal(pickDisputeFromQuery(rows, { projectId: "p5" }).id, "x3");
  assert.equal(pickDisputeFromQuery(rows, { projectId: "nope" }), null);
  assert.equal(pickDisputeFromQuery(rows, {}), null);
  assert.equal(pickDisputeFromQuery(rows, { id: "missing" }), null);
});
