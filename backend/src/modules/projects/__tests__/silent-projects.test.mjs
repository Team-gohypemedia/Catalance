// Silent-project alerts (silent-projects.js): one alert to the PM per silence period, an AI decision on AI
// projects, a notification otherwise. In-memory fakes only: no database, no messages.
import test from "node:test";
import assert from "node:assert/strict";

import { SILENT_NOTICE_TYPE, runSilentProjectAlerts, silentAlertKey, silentAlertText } from "../silent-projects.js";

const NOW = new Date("2026-12-31T04:30:00.000Z"); // 10:00 IST
const quiet = { warn() {}, info() {}, log() {} };

const entry = ({ id = "p1", title = "Hello kitty website", mode = "HUMAN", party = "CLIENT", flagged = true, pmId = "pm1", aiProjectId = null } = {}) => ({
  project: { id, title, status: "IN_PROGRESS", managerId: pmId },
  aiProjectId,
  health: {
    status: flagged ? "STUCK" : "ON_TRACK",
    reason: flagged ? `No reply from the ${party === "CLIENT" ? "client" : "expert"} for 9 days. 3 tasks are waiting for them.` : "On track.",
    waitingOn: party,
    waitingSince: "2026-12-22T04:30:00.000Z",
    daysWaiting: 9,
    silent: { flagged, party, days: 9 },
    managedBy: { mode, pmId, pmName: pmId ? "Asha" : null },
  },
});

const fakeDb = ({ openDecisions = [], notices = [], admins = [] } = {}) => {
  const state = { notices: [...notices], findFirstCalls: [] };
  const db = {
    aiPmEscalation: { findFirst: async ({ where }) => openDecisions.find((row) => row.aiProjectId === where.aiProjectId && where.type.in.includes(row.type)) || null },
    aiPmProject: { findUnique: async ({ where }) => ({ id: where.id, projectId: "p1", status: "ACTIVE", humanPmId: "pm1", clientId: "c1", freelancerId: "e1", settings: {} }) },
    notification: {
      findFirst: async ({ where }) => {
        state.findFirstCalls.push(where);
        return state.notices.find((row) => row.userId === where.userId && row.type === where.type && row.data?.dedupeKey === where.data.equals) || null;
      },
    },
    user: { findMany: async () => admins.map((id) => ({ id })) },
  };
  return { db, state };
};

test("the alert text and the dedupe key", () => {
  const row = entry();
  assert.equal(silentAlertText(row), "Hello kitty website: no reply from the client for 9 days. 3 tasks are waiting for them.");
  assert.equal(
    silentAlertKey({ projectId: "p1", party: "CLIENT", waitingSince: row.health.waitingSince }),
    "silent-project:p1:CLIENT:2026-12-22T04:30:00.000Z"
  );
});

test("a human-run project: one notification to its PM, then nothing on the next runs of the same silence", async () => {
  const { db, state } = fakeDb();
  const sent = [];
  const notify = async (userId, notification) => {
    sent.push({ userId, notification });
    state.notices.push({ userId, type: notification.type, data: notification.data });
  };
  const options = { db, now: NOW, notify, aiEnabled: true, logger: quiet, loadHealth: async () => [entry(), entry({ id: "p2", flagged: false })] };
  const first = await runSilentProjectAlerts(options);
  assert.deepEqual(first, { checked: 2, silent: 1, decisions: 0, notices: 1, skipped: 0, errors: 0 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].userId, "pm1");
  assert.equal(sent[0].notification.type, SILENT_NOTICE_TYPE);
  assert.equal(sent[0].notification.message, "Hello kitty website: no reply from the client for 9 days. 3 tasks are waiting for them.");
  assert.deepEqual(sent[0].notification.data, {
    projectId: "p1",
    party: "CLIENT",
    days: 9,
    waitingSince: "2026-12-22T04:30:00.000Z",
    dedupeKey: "silent-project:p1:CLIENT:2026-12-22T04:30:00.000Z",
    link: "project-manager/projects/p1",
  });
  const second = await runSilentProjectAlerts(options);
  assert.deepEqual(second, { checked: 2, silent: 1, decisions: 0, notices: 0, skipped: 1, errors: 0 });
  assert.equal(sent.length, 1, "the same silence period alerts once");
  assert.deepEqual(state.findFirstCalls[0], {
    userId: "pm1",
    type: SILENT_NOTICE_TYPE,
    data: { path: ["dedupeKey"], equals: "silent-project:p1:CLIENT:2026-12-22T04:30:00.000Z" },
  });
});

test("no PM on the project: the admins (lead PMs) are told", async () => {
  const { db } = fakeDb({ admins: ["admin1", "admin2"] });
  const sent = [];
  const result = await runSilentProjectAlerts({
    db,
    now: NOW,
    notify: async (userId) => sent.push(userId),
    aiEnabled: false,
    logger: quiet,
    loadHealth: async () => [entry({ pmId: null })],
  });
  assert.equal(result.notices, 2);
  assert.deepEqual(sent, ["admin1", "admin2"]);
});

test("an AI project: an AI decision with the PM alert, deduped by the decision's key", async () => {
  const { db } = fakeDb();
  const raised = new Map();
  const calls = [];
  const raiseDecision = async (aiProject, spec, options) => {
    calls.push({ aiProject, spec, options });
    if (raised.has(spec.dedupeKey)) return { row: raised.get(spec.dedupeKey), created: false };
    raised.set(spec.dedupeKey, { id: "esc1" });
    return { row: { id: "esc1" }, created: true };
  };
  const notify = async () => assert.fail("no notification for an AI project");
  const options = {
    db,
    now: NOW,
    raiseDecision,
    notify,
    aiEnabled: true,
    logger: quiet,
    loadHealth: async () => [entry({ mode: "AI", party: "EXPERT", aiProjectId: "ai1" })],
  };
  const first = await runSilentProjectAlerts(options);
  assert.equal(first.decisions, 1);
  assert.equal(calls[0].aiProject.id, "ai1");
  assert.deepEqual(calls[0].aiProject.project, { id: "p1", title: "Hello kitty website", managerId: "pm1" });
  assert.deepEqual(calls[0].spec, {
    type: "FREELANCER_SILENT",
    dedupeKey: "silent-project:p1:EXPERT:2026-12-22T04:30:00.000Z",
    title: "The expert has gone quiet",
    whatHappened: "No reply from the expert for 9 days. 3 tasks are waiting for them.",
    triedSoFar: null,
    decisionNeeded: "Call the expert, move the dates, or replace the expert.",
  });
  assert.deepEqual(calls[0].options, { alert: true });
  const second = await runSilentProjectAlerts(options);
  assert.deepEqual([second.decisions, second.skipped], [0, 1]);
});

test("an AI project that already has an open silence decision for that party raises nothing more", async () => {
  const { db } = fakeDb({ openDecisions: [{ aiProjectId: "ai1", type: "CLIENT_SILENT" }] });
  const result = await runSilentProjectAlerts({
    db,
    now: NOW,
    raiseDecision: async () => assert.fail("not raised twice"),
    notify: async () => assert.fail("no notification"),
    aiEnabled: true,
    logger: quiet,
    loadHealth: async () => [entry({ mode: "AI", aiProjectId: "ai1" })],
  });
  assert.deepEqual([result.decisions, result.skipped], [0, 1]);
});

test("the AI switched off on the server: AI projects get the notification instead", async () => {
  const { db } = fakeDb();
  const sent = [];
  const result = await runSilentProjectAlerts({
    db,
    now: NOW,
    raiseDecision: async () => assert.fail("the AI is off"),
    notify: async (userId) => sent.push(userId),
    aiEnabled: false,
    logger: quiet,
    loadHealth: async () => [entry({ mode: "AI", aiProjectId: "ai1" })],
  });
  assert.equal(result.notices, 1);
  assert.deepEqual(sent, ["pm1"]);
});

test("running projects only, and one failing project never stops the rest", async () => {
  const { db } = fakeDb();
  let scope = null;
  const sent = [];
  const result = await runSilentProjectAlerts({
    db,
    now: NOW,
    notify: async (userId, notification) => {
      if (notification.data.projectId === "bad") throw new Error("boom");
      sent.push(notification.data.projectId);
    },
    aiEnabled: false,
    logger: quiet,
    loadHealth: async (_db, givenScope) => {
      scope = givenScope;
      return [entry({ id: "bad" }), entry({ id: "good" })];
    },
  });
  assert.deepEqual(scope, { all: true, statuses: ["IN_PROGRESS", "AWAITING_PAYMENT"] });
  assert.deepEqual(sent, ["good"]);
  assert.equal(result.errors, 1);
});
