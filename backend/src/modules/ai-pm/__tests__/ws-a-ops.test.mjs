// WS-A: test projects, the operations checks (drafts waiting, past due, alerts that reach nobody, the
// human PM following the project manager, test projects kept paused), the failed delivery log, the
// project timeline and the engine's start filter. In-memory fakes only: no database, no network.
import test from "node:test";
import assert from "node:assert/strict";

import { clearTestProjectCache, isTestProject, listTestProjectIds, setTestProjects, TEST_PROJECTS_KEY } from "../test-projects.js";
import { OPS_ESCALATION_TYPE, createAiPmOps, formatAge, isPastDue, loadOpsFlags, plannedEnd, withOps } from "../ops-alerts.js";
import { listFailedDeliveries, parseLogFilters } from "../delivery-log.js";
import { buildTimeline, filterTimeline, hideAmounts, loadTimeline, parseTimelineTypes } from "../timeline.js";
import { createAiPmEngine } from "../engine.js";
import { createWsAPrisma, quiet } from "./ws-a-fakes.mjs";

// Tue 22 Dec 2026, 11:00 IST (working hours) and 22:00 IST (closed).
const WORK = new Date("2026-12-22T05:30:00Z");
const NIGHT = new Date("2026-12-22T16:30:00Z");
const hoursBefore = (date, hours) => new Date(date.getTime() - hours * 3600 * 1000);

const RULES = { workStartHour: 9, workEndHour: 21, draftAlertHours: 2, pastDueAlerts: true };

const world = ({ now = WORK, rules = RULES, extra = {} } = {}) => {
  const state = { now, rules: { ...rules } };
  const prisma = createWsAPrisma({
    clock: () => state.now,
    data: {
      user: [
        { id: "pm1", fullName: "Swarn", role: "PROJECT_MANAGER", status: "ACTIVE" },
        { id: "pm2", fullName: "Pooja", role: "PROJECT_MANAGER", status: "ACTIVE" },
      ],
      project: [
        { id: "p1", title: "Cleclo website", managerId: "pm1", ownerId: "c1" },
        { id: "p2", title: "Bakery app", managerId: null, ownerId: "c2" },
      ],
      aiPmProject: [
        { id: "a1", projectId: "p1", status: "ACTIVE", humanPmId: "pm2", endDate: new Date("2027-02-01T12:00:00Z"), settings: {}, clientMessageMode: "DRAFT", updatedAt: 2 },
        { id: "a2", projectId: "p2", status: "ACTIVE", humanPmId: "pm2", endDate: new Date("2026-12-10T12:00:00Z"), settings: {}, clientMessageMode: "AUTO", updatedAt: 1 },
      ],
      ...extra,
    },
  });
  const enqueued = [];
  const messenger = { enqueue: async (aiProject, message) => (enqueued.push({ aiProjectId: aiProject.id, ...message }), { status: "SENT", outbox: { id: `o${enqueued.length}` } }) };
  const paused = [];
  const ops = createAiPmOps({
    prisma,
    messenger,
    getRules: async () => state.rules,
    pauseProject: async (id) => {
      paused.push(id);
      const row = prisma.tables.aiPmProject.find((entry) => entry.id === id);
      row.status = "PAUSED";
    },
    now: () => state.now,
    logger: quiet,
  });
  return { prisma, ops, state, enqueued, paused };
};

// ------------------------------------------------------------------ test projects

test("test projects: stored list plus the settings mirror, cached, no migration", async () => {
  const { prisma } = world();
  assert.equal(await isTestProject({ prisma, projectId: "p1" }), false);
  const result = await setTestProjects({ prisma, projectIds: ["p1", "p9", "bad id!"], isTest: true, userId: "admin" });
  assert.deepEqual(result.ids, ["p1", "p9"]);
  assert.deepEqual(result.changed.sort(), ["p1", "p9"]);
  const stored = prisma.tables.whatsAppBotSetting.find((row) => row.key === TEST_PROJECTS_KEY);
  assert.deepEqual(stored.value.projectIds, ["p1", "p9"]);
  assert.equal(stored.updatedById, "admin");
  assert.equal(prisma.tables.aiPmProject[0].settings.isTest, true, "mirrored on the AI project");
  assert.equal(await isTestProject({ prisma, projectId: "p9" }), true, "a project without the AI yet can be a test");
  assert.deepEqual((await listTestProjectIds({ prisma })).sort(), ["p1", "p9"]);

  await setTestProjects({ prisma, projectIds: ["p1"], isTest: false });
  assert.equal(await isTestProject({ prisma, projectId: "p1" }), false);
  assert.equal(prisma.tables.aiPmProject[0].settings.isTest, false);

  // The mirror alone also counts (a row marked elsewhere).
  prisma.tables.aiPmProject[1].settings = { isTest: true };
  clearTestProjectCache(prisma);
  assert.equal(await isTestProject({ prisma, projectId: "p2" }), true);
  assert.ok((await listTestProjectIds({ prisma })).includes("p2"));

  assert.equal(await isTestProject({ prisma: null, projectId: "p1" }), false, "never throws");
});

test("engine: test projects are never offered by listStartable (start all, auto-start)", async () => {
  const prisma = {
    project: { findMany: async () => [{ id: "p1", title: "A", ownerId: "c", managerId: "m", progress: 10 }, { id: "p2", title: "B", ownerId: "c", managerId: "m", progress: 10 }] },
    aiPmProject: { findMany: async () => [] },
    proposal: { findMany: async () => [{ projectId: "p1", freelancerId: "f" }, { projectId: "p2", freelancerId: "f" }] },
    user: { findMany: async () => [] },
  };
  const filtered = createAiPmEngine({ prisma, logger: quiet, listTestProjectIds: async () => ["p2"] });
  assert.deepEqual((await filtered.listStartable()).map((row) => row.projectId), ["p1"]);
  const failing = createAiPmEngine({ prisma, logger: quiet, listTestProjectIds: async () => { throw new Error("x"); } });
  assert.equal((await failing.listStartable()).length, 2, "a failing list never stops the start list");
  const plain = createAiPmEngine({ prisma, logger: quiet });
  assert.equal((await plain.listStartable()).length, 2, "unchanged without the hook");
});

// ------------------------------------------------------------------ ops checks

test("ops sweep: the AI's human PM follows the project's project manager, in the run log", async () => {
  const { prisma, ops } = world();
  const summary = await ops.sweep();
  assert.equal(summary.followedProjectManager, 1);
  assert.equal(prisma.tables.aiPmProject[0].humanPmId, "pm1");
  assert.equal(prisma.tables.aiPmProject[1].humanPmId, "pm2", "no project manager on the project: unchanged");
  const log = prisma.tables.aiPmRunLog.find((row) => row.trigger === "ops:follow_project_manager");
  assert.deepEqual(log.changes[0].set, { humanPmId: "pm1" });
});

test("ops sweep: an ACTIVE test project is paused (through the engine) and mirrored", async () => {
  const { prisma, ops, paused } = world();
  await setTestProjects({ prisma, projectIds: ["p2"], isTest: true });
  prisma.tables.aiPmProject[1].settings = {};
  const summary = await ops.sweep();
  assert.equal(summary.testPaused, 1);
  assert.deepEqual(paused, ["a2"]);
  assert.equal(prisma.tables.aiPmProject[1].settings.isTest, true);
  assert.equal((await ops.sweep()).testPaused, 0, "already paused");
});

test("ops sweep: drafts waiting longer than the Rules hours → one decision a day with count and age, closed when sent", async () => {
  const { prisma, ops, state, enqueued } = world({
    extra: {
      aiPmOutbox: [
        { id: "d1", aiProjectId: "a1", toRole: "CLIENT", status: "DRAFT", createdAt: hoursBefore(WORK, 5) },
        { id: "d2", aiProjectId: "a1", toRole: "CLIENT", status: "DRAFT", createdAt: hoursBefore(WORK, 1) },
        { id: "d3", aiProjectId: "a2", toRole: "CLIENT", status: "DRAFT", createdAt: hoursBefore(WORK, 1) },
        { id: "d4", aiProjectId: "a2", toRole: "FREELANCER", status: "DRAFT", createdAt: hoursBefore(WORK, 9) },
      ],
    },
  });
  const first = await ops.sweep();
  assert.deepEqual(first.draftsWaiting, { raised: 1, closed: 0 });
  const decision = prisma.tables.aiPmEscalation.find((row) => row.type === OPS_ESCALATION_TYPE.DRAFTS_WAITING);
  assert.equal(decision.aiProjectId, "a1");
  assert.match(decision.whatHappened, /^2 client messages are waiting as a draft\. The oldest has waited 5 hours\.$/);
  assert.equal(decision.dedupeKey, "drafts-waiting:2026-12-22");
  assert.equal(enqueued.length, 1);
  assert.equal(enqueued[0].toRole, "PM");
  assert.equal(enqueued[0].dedupeKey, "esc:drafts-waiting:2026-12-22");
  assert.match(enqueued[0].subject, /Client messages are waiting for your check/);

  assert.deepEqual((await ops.sweep()).draftsWaiting, { raised: 0, closed: 0 }, "once a day per project");

  state.rules = { ...RULES, draftAlertHours: 6 };
  assert.deepEqual((await ops.sweep()).draftsWaiting, { raised: 0, closed: 1 }, "no draft is that old any more: closed by itself");
  assert.equal(decision.status, "RESOLVED");
  assert.equal(decision.pmDecision, "AUTO_RESOLVED");
});

test("ops sweep: drafts waiting are not raised outside working hours, nor for test projects", async () => {
  const night = world({ now: NIGHT, extra: { aiPmOutbox: [{ id: "d1", aiProjectId: "a1", toRole: "CLIENT", status: "DRAFT", createdAt: hoursBefore(NIGHT, 5) }] } });
  assert.deepEqual((await night.ops.sweep()).draftsWaiting, { raised: 0, closed: 0 });
  const tests = world({ extra: { aiPmOutbox: [{ id: "d1", aiProjectId: "a1", toRole: "CLIENT", status: "DRAFT", createdAt: hoursBefore(WORK, 5) }] } });
  await setTestProjects({ prisma: tests.prisma, projectIds: ["p1"], isTest: true });
  assert.equal((await tests.ops.sweep()).draftsWaiting.raised, 0);
});

test("ops sweep: a PM alert that reached nobody → ALERT_FAILED decision, no message, closed once fixed", async () => {
  const { prisma, ops, enqueued } = world({
    extra: {
      aiPmOutbox: [
        { id: "x1", aiProjectId: "a1", toRole: "PM", status: "FAILED", createdAt: hoursBefore(WORK, 3), deliveries: [{ channel: "WHATSAPP", ok: false, error: "no_phone", recipient: { name: "Swarn" } }, { channel: "EMAIL", ok: false, error: "no_email" }] },
        { id: "x2", aiProjectId: "a2", toRole: "PM", status: "PARTIAL", createdAt: hoursBefore(WORK, 3), deliveries: [] },
      ],
    },
  });
  const summary = await ops.sweep();
  assert.deepEqual(summary.alertFailed, { raised: 1, closed: 0 });
  const decision = prisma.tables.aiPmEscalation.find((row) => row.type === OPS_ESCALATION_TYPE.ALERT_FAILED);
  assert.equal(decision.aiProjectId, "a1");
  assert.match(decision.whatHappened, /No WhatsApp number for Swarn/);
  assert.equal(enqueued.filter((entry) => entry.dedupeKey?.includes("alert-failed")).length, 0, "no alert about the broken alert channel");

  prisma.tables.aiPmOutbox[0].status = "SENT";
  assert.deepEqual((await ops.sweep()).alertFailed, { raised: 0, closed: 1 });
});

test("ops daily: past due once a day while none is open, respects the Rules switch, closes when the date moves", async () => {
  // Round 5 (P2): "The manager" for this event (the built-in table: AI only, event-handling.test.mjs).
  const { prisma, ops, state, enqueued } = world({ rules: { ...RULES, handlePastEndDate: "manager" } });
  const first = await ops.daily();
  assert.deepEqual(first.pastDue, { raised: 1, closed: 0 });
  const decision = prisma.tables.aiPmEscalation.find((row) => row.type === OPS_ESCALATION_TYPE.PROJECT_PAST_DUE);
  assert.equal(decision.aiProjectId, "a2");
  assert.match(decision.whatHappened, /The planned end date was 10 Dec 2026\./);
  assert.equal(enqueued.length, 1);

  state.now = new Date(WORK.getTime() + 24 * 3600 * 1000);
  assert.deepEqual((await ops.daily()).pastDue, { raised: 0, closed: 0 }, "an open one is not repeated");

  prisma.tables.aiPmProject[1].endDate = new Date("2027-03-01T12:00:00Z");
  assert.deepEqual((await ops.daily()).pastDue, { raised: 0, closed: 1 });

  const off = world({ rules: { ...RULES, pastDueAlerts: false } });
  assert.deepEqual((await off.ops.daily()).pastDue, { raised: 0, closed: 0 });
});

test("past due: the last part's due date counts when it is later than the end date; only running projects", () => {
  const now = WORK;
  const ai = { status: "ACTIVE", endDate: new Date("2026-12-10T12:00:00Z") };
  assert.equal(isPastDue(ai, [], now), true);
  assert.equal(isPastDue(ai, [{ dueDate: new Date("2027-01-05T12:00:00Z") }], now), false);
  assert.equal(isPastDue({ ...ai, status: "PAUSED" }, [], now), false);
  assert.equal(isPastDue({ status: "ACTIVE", endDate: new Date("2026-12-22T03:00:00Z") }, [], now), false, "today is not past");
  assert.equal(plannedEnd({ endDate: null }, []), null);
  assert.equal(formatAge(45 * 60000), "45 minutes");
  assert.equal(formatAge(26 * 3600000), "1 day and 2 hours");
});

test("withOps: the engine's results are unchanged; the checks run after sweep and the daily run, failures never break them", async () => {
  const calls = [];
  const engine = { sweep: async () => (calls.push("sweep"), { flushed: 1 }), runDailyAll: async () => (calls.push("daily"), [{ id: "a1" }]), pause: () => "kept" };
  const ops = { sweep: async () => (calls.push("ops.sweep"), { draftsWaiting: { raised: 1 } }), daily: async () => calls.push("ops.daily") };
  const facade = withOps(engine, ops);
  assert.deepEqual(await facade.sweep(), { flushed: 1, ops: { draftsWaiting: { raised: 1 } } });
  assert.deepEqual(await facade.runDailyAll({ trigger: "schedule" }), [{ id: "a1" }]);
  assert.deepEqual(calls, ["sweep", "ops.sweep", "daily", "ops.daily"]);
  assert.equal(facade.pause(), "kept");

  const broken = withOps(engine, { sweep: async () => { throw new Error("x"); }, daily: async () => { throw new Error("y"); } });
  const originalError = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(await broken.sweep(), { flushed: 1 });
    assert.deepEqual(await broken.runDailyAll(), [{ id: "a1" }]);
  } finally {
    console.error = originalError;
  }
});

test("loadOpsFlags: test, past due and failing alerts per AI project", async () => {
  const { prisma } = world({ extra: { aiPmOutbox: [{ id: "x1", aiProjectId: "a1", toRole: "PM", status: "PARTIAL", createdAt: hoursBefore(WORK, 2) }] } });
  const flags = await loadOpsFlags({ prisma, aiProjects: prisma.tables.aiPmProject, now: WORK, testProjectIds: ["p1"] });
  assert.deepEqual(flags, { a1: { isTest: true, pastDue: false, failedAlerts: 1 }, a2: { isTest: false, pastDue: true, failedAlerts: 0 } });
});

// ------------------------------------------------------------------ failed delivery log

test("delivery log: FAILED and PARTIAL rows of any role, with plain reasons, scoped and filtered", async () => {
  const { prisma } = world({
    extra: {
      aiPmOutbox: [
        { id: "f1", aiProjectId: "a1", kind: "ESCALATION", toRole: "PM", toUserId: "pm1", status: "PARTIAL", channels: ["WHATSAPP", "EMAIL"], subject: "Late work", body: "x", createdAt: hoursBefore(WORK, 1), deliveries: [{ channel: "WHATSAPP", ok: false, error: "no_phone", recipient: { name: "Swarn" } }, { channel: "EMAIL", ok: true, to: "s***@x.in", recipient: { name: "Swarn" } }] },
        { id: "f2", aiProjectId: "a2", kind: "PROGRESS", toRole: "CLIENT", status: "FAILED", channels: ["EMAIL"], body: "Update", createdAt: hoursBefore(WORK, 30), deliveries: [{ channel: "EMAIL", ok: false, error: "not_sent", to: "c***@x.in" }] },
        { id: "f3", aiProjectId: "a1", kind: "PROGRESS", toRole: "CLIENT", status: "SENT", body: "ok", createdAt: WORK, deliveries: [] },
      ],
    },
  });
  const all = await listFailedDeliveries({ prisma, now: WORK });
  assert.deepEqual(all.rows.map((row) => row.id), ["f1", "f2"]);
  assert.deepEqual(all.counts, { failed: 1, partial: 1, pmAlerts: 1 });
  const first = all.rows[0];
  assert.equal(first.projectTitle, "Cleclo website");
  assert.equal(first.toName, "Swarn");
  assert.match(first.reasons[0], /No WhatsApp number for Swarn/);
  assert.deepEqual(first.deliveries.map((delivery) => [delivery.channel, delivery.ok]), [["WHATSAPP", false], ["EMAIL", true]]);

  assert.deepEqual((await listFailedDeliveries({ prisma, aiProjectIds: ["a2"], now: WORK })).rows.map((row) => row.id), ["f2"], "a project manager sees their projects only");
  assert.deepEqual((await listFailedDeliveries({ prisma, aiProjectIds: [], now: WORK })).rows, []);
  assert.deepEqual((await listFailedDeliveries({ prisma, ...parseLogFilters({ role: "pm" }), now: WORK })).rows.map((row) => row.id), ["f1"]);
  assert.deepEqual((await listFailedDeliveries({ prisma, ...parseLogFilters({ days: "1" }), now: WORK })).rows.map((row) => row.id), ["f1"]);
  assert.deepEqual(parseLogFilters({ status: "FAILED,SENT", limit: "9999", role: "nobody" }), { role: null, statuses: ["FAILED"], days: null, limit: 300 });
});

// ------------------------------------------------------------------ timeline

test("timeline: messages, decisions, approvals, controls and skipped messages, newest first", () => {
  const events = buildTimeline({
    outbox: [
      { id: "o1", kind: "PROGRESS", toRole: "CLIENT", toUserId: "c1", status: "SENT", channels: ["CHAT"], body: "Daily update", createdAt: "2026-12-20T05:00:00Z", sentAt: "2026-12-20T05:00:00Z" },
      { id: "o2", kind: "ESCALATION", toRole: "PM", status: "PARTIAL", channels: ["WHATSAPP", "EMAIL"], subject: "Late", body: "x", createdAt: "2026-12-21T05:00:00Z" },
    ],
    escalations: [{ id: "e1", type: "DRAFTS_WAITING", title: "Client messages are waiting", whatHappened: "2 drafts", status: "RESOLVED", pmDecision: "AUTO_RESOLVED", resolvedAt: "2026-12-21T09:00:00Z", createdAt: "2026-12-21T06:00:00Z" }],
    runLogs: [
      {
        id: "r1",
        startedAt: "2026-12-21T07:00:00Z",
        changes: [
          { at: "2026-12-21T07:00:00Z", entity: "project", action: "pause", by: "pm1", set: { status: "PAUSED" } },
          { at: "2026-12-21T07:01:00Z", entity: "phase", name: "Design", set: { status: "APPROVED" }, why: "client approved in chat" },
          { at: "2026-12-21T07:02:00Z", entity: "project", action: "set_modes", set: { clientMessageMode: "AUTO" } },
          { at: "2026-12-21T07:03:00Z", entity: "outbox", action: "retry_delivery", set: { status: "SENT" } },
        ],
        messages: [{ at: "2026-12-21T07:04:00Z", kind: "PROGRESS", toRole: "CLIENT", skipped: "test_project" }],
      },
    ],
    names: new Map([["pm1", "Swarn"], ["c1", "Meera"]]),
  });
  assert.deepEqual(events.map((event) => event.type), ["decision", "message", "control", "control", "approval", "control", "decision", "message", "message"]);
  assert.equal(events[0].title, "Decision closed by itself: Client messages are waiting");
  assert.equal(events[1].statusText, "not sent");
  assert.match(events[1].detail, /test project/);
  assert.equal(events[2].title, "A failed message was sent again");
  assert.equal(events[3].detail, "client messages: automatic");
  assert.equal(events[4].title, "Client approved Design");
  assert.equal(events[5].actor, "Swarn");
  const partial = events.find((event) => event.id === "out:o2");
  assert.equal(partial.statusText, "partly failed");
  assert.equal(partial.tone, "warning");
  assert.equal(events.at(-1).title, "Daily update to the client (Meera)".replace("Daily update", "Daily update"));

  assert.deepEqual(filterTimeline(events, { types: ["approval"] }).map((event) => event.id), [events[4].id]);
  assert.equal(filterTimeline(events, { limit: 2 }).length, 2);
  assert.deepEqual(parseTimelineTypes("message,decision,nonsense"), ["message", "decision"]);
});

test("timeline: amounts in bot messages are hidden, ordinary words are not", () => {
  assert.equal(hideAmounts("Pay Rs 5,000 now or ₹12,000 later, or 3000 rupees"), "Pay ₹… now or ₹… later, or ₹…");
  assert.equal(hideAmounts("Your hours 5 to 7 are booked"), "Your hours 5 to 7 are booked");
  assert.equal(hideAmounts("INR 25,000/-"), "₹…/-");
});

test("loadTimeline: the AI PM rows plus the sales bot's messages before the AI started", async () => {
  const { prisma } = world({
    extra: {
      aiPmOutbox: [{ id: "o1", aiProjectId: "a1", kind: "KICKOFF", toRole: "CLIENT", status: "SENT", channels: ["CHAT"], body: "Welcome", createdAt: new Date("2026-12-15T05:00:00Z") }],
      aiPmEscalation: [],
      aiPmRunLog: [],
      whatsAppLead: [{ id: "l1", projectId: "p1", phone: "919876500001" }],
      whatsAppMessage: [
        { id: "w1", toPhone: "919876500001", direction: "OUTBOUND", body: "Your plan is ₹25,000", status: "SENT", createdAt: new Date("2026-12-10T05:00:00Z") },
        { id: "w2", toPhone: "919876500001", direction: "OUTBOUND", body: "Copy of an AI PM message", status: "SENT", createdAt: new Date("2026-12-16T05:00:00Z") },
      ],
      whatsAppLeadEvent: [{ id: "ev1", leadId: "l1", type: "talk_to_expert", createdAt: new Date("2026-12-11T05:00:00Z") }],
    },
  });
  prisma.tables.aiPmProject[0].startDate = new Date("2026-12-15T04:00:00Z");
  const result = await loadTimeline({ prisma, aiProject: prisma.tables.aiPmProject[0] });
  assert.deepEqual(result.events.map((event) => event.id), ["out:o1", "bot-event:ev1", "bot:w1"]);
  assert.equal(result.events[2].detail, "Your plan is ₹…");
  assert.equal(result.counts.bot, 2);
  const only = await loadTimeline({ prisma, aiProject: prisma.tables.aiPmProject[0], types: ["message"] });
  assert.deepEqual(only.events.map((event) => event.id), ["out:o1"]);
  assert.equal(only.total, 3);
});
