import test from "node:test";
import assert from "node:assert/strict";
import {
  aiPmCountsLine,
  aiTaskWaitingLabel,
  describeManagerEntry,
  endDateText,
  healthBadge,
  managedByText,
  moneyWithGst,
  normalizeHealth,
  openIssuesBreakdown,
  paidText,
  pmProjectHealthApi,
  readHealthPayload,
  silentText,
  splitOutbox,
  tasksDoneText,
  waitingOnWho,
  waitingSinceText,
} from "../../../modules/project-manager/services/pm-project-health-api.js";

const NOW = Date.parse("2026-12-31T06:30:00.000Z"); // 31 Dec 2026, 12:00 PM IST

const jsonResponse = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

// Royal Optics: 12 of 24 tasks done, 6 finished tasks waiting for the client's check.
const royalOptics = {
  status: "STUCK",
  reason: "Waiting on the client: 6 finished tasks need their check",
  waitingOn: "CLIENT",
  waitingSince: "2026-12-28T04:30:00.000Z",
  daysWaiting: 3,
  tasks: { total: 24, done: 12, late: 0 },
  lateTasks: [],
  progressPercent: 50,
  endDate: "2027-01-15T06:30:00.000Z",
  openIssues: { disputes: 1, decisions: 2, total: 3 },
  decisionsWaiting: 2,
  drafts: 1,
  silent: null,
  managedBy: { mode: "AI", pmId: "u_pm", pmName: "Priya Sharma" },
};

test("normalizeHealth: keeps a good health as it is", () => {
  const health = normalizeHealth(royalOptics);
  assert.equal(health.status, "STUCK");
  assert.equal(health.waitingOn, "CLIENT");
  assert.equal(health.daysWaiting, 3);
  assert.deepEqual(health.tasks, { total: 24, done: 12, late: 0 });
  assert.equal(health.progressPercent, 50);
  assert.deepEqual(health.openIssues, { disputes: 1, decisions: 2, total: 3 });
  assert.equal(health.drafts, 1);
  assert.equal(health.silent, null);
  assert.deepEqual(health.managedBy, { mode: "AI", pmId: "u_pm", pmName: "Priya Sharma" });
});

test("normalizeHealth: fills safe defaults for missing or odd fields", () => {
  assert.equal(normalizeHealth(null), null);
  assert.equal(normalizeHealth("x"), null);
  const health = normalizeHealth({
    status: "late",
    waitingOn: "nobody",
    tasks: { total: 10, done: 4 },
    openIssues: { disputes: 2, decisions: 1 },
    silent: { flagged: true, party: "expert", days: "2" },
    lateTasks: [{ title: " Logo ", dueDate: "2026-12-28", role: "expert" }, null, 7, 1, 2, 3, 4, 5].map((v) =>
      typeof v === "number" ? { title: `T${v}` } : v
    ),
    managedBy: { mode: "human", pmId: 5, pmName: " Asha " },
  });
  assert.equal(health.status, "LATE");
  assert.equal(health.waitingOn, "NONE");
  assert.equal(health.progressPercent, 40); // worked out from the tasks when not sent
  assert.equal(health.openIssues.total, 3); // disputes + decisions when no total is sent
  assert.deepEqual(health.silent, { flagged: true, party: "EXPERT", days: 2 });
  assert.equal(health.lateTasks.length, 5);
  assert.deepEqual(health.lateTasks[0], { title: "Logo", dueDate: "2026-12-28", role: "EXPERT" });
  assert.deepEqual(health.managedBy, { mode: "HUMAN", pmId: "5", pmName: "Asha" });
  // An unknown status is on track; a percent outside 0-100 is clamped.
  assert.equal(normalizeHealth({ status: "WHAT", progressPercent: 140 }).status, "ON_TRACK");
  assert.equal(normalizeHealth({ progressPercent: 140 }).progressPercent, 100);
  assert.equal(normalizeHealth({ silent: { flagged: true, party: "PM" } }).silent, null);
  // round 7 (S1): the part that names who blocks reaches the Work plan as text; none is null.
  assert.equal(normalizeHealth({ currentPartId: 2 }).currentPartId, "2");
  assert.equal(normalizeHealth({ currentPartId: " 1 " }).currentPartId, "1");
  assert.equal(normalizeHealth({}).currentPartId, null);
});

test("readHealthPayload: health plus the people, or null without a health", () => {
  assert.equal(readHealthPayload(null), null);
  assert.equal(readHealthPayload({ problem: "x" }), null);
  const payload = readHealthPayload({
    health: royalOptics,
    problem: " The client has not checked 6 tasks. ",
    decisions: [{ id: "e1", title: "Logo" }, null],
    client: { id: "u_c", name: "Rohit Bansal" },
    expert: { id: "u_e", fullName: "Kabir Malhotra" },
    manager: null,
  });
  assert.equal(payload.health.waitingOn, "CLIENT");
  assert.equal(payload.problem, "The client has not checked 6 tasks.");
  assert.equal(payload.decisions.length, 1);
  assert.deepEqual(payload.client, { id: "u_c", name: "Rohit Bansal" });
  assert.deepEqual(payload.expert, { id: "u_e", name: "Kabir Malhotra" });
  assert.equal(payload.manager, null);
});

test("pmProjectHealthApi.getHealth: reads /pm/projects/:id/health, null on 404, throws on others", async () => {
  const calls = [];
  const ok = await pmProjectHealthApi.getHealth(async (path) => {
    calls.push(path);
    return jsonResponse(200, { data: { health: royalOptics, client: { id: "u_c", name: "Rohit" } } });
  }, "prj 1");
  assert.deepEqual(calls, ["/pm/projects/prj%201/health"]);
  assert.equal(ok.health.tasks.done, 12);
  assert.equal(ok.client.name, "Rohit");

  assert.equal(await pmProjectHealthApi.getHealth(async () => jsonResponse(404, { message: "Not found" }), "p"), null);
  await assert.rejects(
    pmProjectHealthApi.getHealth(async () => jsonResponse(500, { message: "Server down" }), "p"),
    (error) => error.status === 500 && error.message === "Server down"
  );
});

test("pmProjectHealthApi.getManagerHistory: rows newest first as sent, null on 404", async () => {
  const entry = { at: "2026-12-30T05:00:00.000Z", kind: "ASSIGNED", to: { id: "u1", name: "Asha" } };
  let seen = "";
  const rows = await pmProjectHealthApi.getManagerHistory(async (path) => {
    seen = path;
    return jsonResponse(200, { data: [entry, null] });
  }, "prj_1");
  assert.equal(seen, "/pm/projects/prj_1/manager-history");
  assert.deepEqual(rows, [entry]);
  assert.equal(await pmProjectHealthApi.getManagerHistory(async () => jsonResponse(404, {}), "prj_1"), null);
  await assert.rejects(pmProjectHealthApi.getManagerHistory(async () => jsonResponse(403, { error: "No access" }), "prj_1"), /No access/);
});

test("waitingOnWho and the waiting lines name the same person on every page", () => {
  const names = { client: "Rohit Bansal", expert: "Kabir Malhotra", manager: "Priya Sharma" };
  assert.equal(waitingOnWho("CLIENT", names), "Rohit Bansal (client)");
  assert.equal(waitingOnWho("EXPERT", names), "Kabir Malhotra (expert)");
  assert.equal(waitingOnWho("PM", names), "Priya Sharma (project manager)");
  assert.equal(waitingOnWho("EXPERT", {}), "The expert");
  assert.equal(waitingOnWho("NONE", names), "Nobody right now");
  assert.equal(waitingOnWho(undefined), "Nobody right now");

  const health = normalizeHealth(royalOptics);
  assert.equal(waitingSinceText(health, NOW), "For 3 days, since 28 Dec, 10:00 AM IST");
  assert.equal(waitingSinceText({ ...health, daysWaiting: 0 }, NOW), "Since 28 Dec, 10:00 AM IST");
  assert.equal(waitingSinceText({ ...health, waitingSince: null, daysWaiting: 1 }, NOW), "For 1 day");
  assert.equal(waitingSinceText({ ...health, waitingOn: "NONE" }, NOW), "");
  assert.equal(silentText(health), "");
  assert.equal(silentText({ silent: { flagged: true, party: "CLIENT", days: 7 } }), "No activity from the client for 7 days");
  assert.equal(silentText({ silent: { flagged: true, party: "EXPERT", days: 0 } }), "No activity from the expert");
});

test("tasks, open issues, end date and the status badge in words", () => {
  assert.equal(tasksDoneText({ total: 24, done: 12 }), "12 of 24 tasks done");
  assert.equal(tasksDoneText({ total: 0, done: 0 }), "No tasks planned yet");
  assert.equal(tasksDoneText(null), "No tasks planned yet");
  assert.equal(openIssuesBreakdown({ disputes: 1, decisions: 2 }), "1 dispute · 2 decisions");
  assert.equal(openIssuesBreakdown({ disputes: 0, decisions: 1 }), "0 disputes · 1 decision");
  assert.equal(openIssuesBreakdown({}), "No disputes or decisions open");
  assert.equal(endDateText({ endDate: "2027-01-15T06:30:00.000Z" }), "Ends 15 Jan 2027");
  assert.equal(endDateText({ endDate: null }), "");
  assert.deepEqual(healthBadge({ status: "STUCK" }).label, "Stuck");
  assert.equal(healthBadge({ status: "STUCK" }).tone, "red");
  assert.equal(healthBadge({ status: "LATE" }).tone, "amber");
  assert.equal(healthBadge(null).label, "On track");
});

test("managedByText: the AI or the person", () => {
  assert.equal(managedByText({ mode: "AI", pmName: "Priya" }), "AI project manager");
  assert.equal(managedByText({ mode: "HUMAN", pmName: "Priya Sharma" }), "Priya Sharma");
  assert.equal(managedByText({ mode: "HUMAN", pmName: "" }, "Asha"), "Asha");
  assert.equal(managedByText(null, "Asha"), "Asha");
  assert.equal(managedByText(null), "No project manager yet");
});

test("describeManagerEntry: who managed the project, from when, and why", () => {
  const at = "2026-12-30T05:00:00.000Z"; // 30 Dec, 10:30 AM IST
  assert.deepEqual(
    describeManagerEntry(
      { at, kind: "ASSIGNED", from: null, to: { id: "u1", name: "Asha Rao" }, by: { id: "a1", name: "Admin Neha" }, reason: "Client asked for a call every week" },
      NOW
    ),
    {
      key: `${at}-ASSIGNED-Asha Rao`,
      who: "Asha Rao",
      title: "Asha Rao became the project manager",
      when: "30 Dec, 10:30 AM IST",
      by: "Admin Neha",
      reason: "Client asked for a call every week",
    }
  );
  const swap = describeManagerEntry({ at, kind: "ASSIGNED", from: { name: "Asha Rao" }, to: { name: "Vikram" }, by: { name: "Vikram" } }, NOW);
  assert.equal(swap.title, "Vikram took over from Asha Rao");
  assert.equal(swap.reason, "");
  const takeover = describeManagerEntry({ at, kind: "TAKEN_OVER", to: { name: "Asha Rao" }, by: { name: "Asha Rao" }, reason: "Client upset" }, NOW);
  assert.equal(takeover.title, "Asha Rao took over from the AI");
  assert.equal(takeover.who, "Asha Rao");
  const back = describeManagerEntry({ at, kind: "HANDED_BACK", from: { name: "Asha Rao" }, by: { name: "Asha Rao" }, reason: "All calm" }, NOW);
  assert.equal(back.title, "Asha Rao gave the project back to the AI");
  assert.equal(back.who, "AI project manager");
  const auto = describeManagerEntry({ at, kind: "AUTO_REASSIGNED", from: { name: "Asha Rao" }, to: { name: "Vikram" }, by: { name: "System" } }, NOW);
  assert.equal(auto.title, "Moved from Asha Rao to Vikram automatically");
  assert.equal(auto.by, "");
  assert.equal(describeManagerEntry({}, NOW).title, "A project manager became the project manager");
});

test("money: paid before GST and with GST, written the same on both payment cards", () => {
  assert.equal(moneyWithGst(3600, 4248), "₹3,600 + GST (₹4,248 in total)");
  assert.equal(moneyWithGst(3600, null), "₹3,600 before GST");
  assert.equal(moneyWithGst(3600, 3600), "₹3,600 before GST");
  assert.equal(paidText({ base: 3600, total: 4248 }), "Paid ₹3,600 + GST (₹4,248 in total)");
  assert.equal(paidText({ base: 0, total: 0 }), "Nothing paid yet");
  assert.equal(paidText(), "Nothing paid yet");
});

test("splitOutbox: drafts are DRAFT only; blocked and failed are their own list", () => {
  const outbox = [
    { id: 1, status: "DRAFT" },
    { id: 2, status: "BLOCKED" },
    { id: 3, status: "FAILED" },
    { id: 4, status: "SENT" },
    { id: 5, status: "PARTIAL" },
    { id: 6, status: "draft" },
  ];
  const { drafts, failedOrBlocked, others } = splitOutbox(outbox);
  assert.deepEqual(drafts.map((m) => m.id), [1, 6]);
  assert.deepEqual(failedOrBlocked.map((m) => m.id), [2, 3]);
  assert.deepEqual(others.map((m) => m.id), [4, 5]);
  assert.deepEqual(splitOutbox(null), { drafts: [], failedOrBlocked: [], others: [] });
});

test("aiPmCountsLine: decisions and drafts, failed or blocked only when there are any", () => {
  // round 7 (S1): a count of decisions is called "decisions".
  assert.equal(aiPmCountsLine({ decisions: 2, drafts: 1 }), "2 decisions · 1 draft to check");
  assert.equal(aiPmCountsLine({ decisions: 1, drafts: 0 }), "1 decision · 0 drafts to check");
  assert.equal(aiPmCountsLine({ decisions: 0, drafts: 3, failedOrBlocked: 1 }), "0 decisions · 3 drafts to check · 1 failed or blocked message");
  assert.equal(aiPmCountsLine(), "0 decisions · 0 drafts to check");
});

test("aiTaskWaitingLabel: the stored party in plain words, saying expert", () => {
  assert.equal(aiTaskWaitingLabel({ status: "TODO", waitingOn: "FREELANCER" }), "Waiting on the expert");
  assert.equal(aiTaskWaitingLabel({ status: "VERIFIED", waitingOn: "CLIENT" }), "Waiting on the client");
  assert.equal(aiTaskWaitingLabel({ status: "CLAIMED_DONE", waitingOn: "CATALANCE" }), "Waiting on Catalance");
  assert.equal(aiTaskWaitingLabel({ status: "TODO", waitingOn: "NONE" }), "");
  assert.equal(aiTaskWaitingLabel({ status: "TODO", waitingOn: "SOMEONE" }), "");
  assert.equal(aiTaskWaitingLabel(null), "");
});
