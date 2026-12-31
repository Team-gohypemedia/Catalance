import test from "node:test";
import assert from "node:assert/strict";
import {
  decisionView,
  healthFacts,
  lateTaskLines,
  panelLinks,
  recentMessageLines,
  resolveAiState,
  sidePanelActions,
  silentText,
} from "../../../modules/project-manager/lib/pm-home-panel.js";

const NOW = Date.parse("2026-12-31T08:00:00.000Z");

// Fixture in the GET /pm/projects/:id/health contract shape (agent B).
const health = (overrides = {}) => ({
  status: "STUCK",
  reason: "The client has not replied for 3 days.",
  waitingOn: "CLIENT",
  waitingSince: "2026-12-28T06:00:00.000Z",
  daysWaiting: 3,
  tasks: { total: 24, done: 12, late: 2 },
  lateTasks: [{ title: "Upload the logo", dueDate: "2026-12-29T00:00:00.000Z", role: "CLIENT" }],
  progressPercent: 50,
  endDate: "2027-01-20T00:00:00.000Z",
  openIssues: { disputes: 1, decisions: 2, total: 3 },
  decisionsWaiting: 2,
  drafts: 1,
  silent: null,
  managedBy: { mode: "AI", pmId: "pm1", pmName: "Asha Rao" },
  ...overrides,
});

test("panel links", () => {
  assert.deepEqual(panelLinks("p 1"), {
    project: "/project-manager/projects/p%201",
    messages: "/project-manager/messages?projectId=p%201",
    dispute: "/project-manager/disputes?projectId=p%201",
  });
});

test("AI state comes from the AI PM list when the project is in it", () => {
  const list = [
    { projectId: "p1", status: "ACTIVE", takenOver: false },
    { projectId: "p2", status: "ACTIVE", takenOver: true },
    { projectId: "p3", status: "STOPPED", takenOver: true },
    { projectId: "p4", status: "PAUSED", takenOver: false },
    { projectId: "p5", status: "PAUSED", takenOver: true },
  ];
  assert.deepEqual(resolveAiState({ health: health(), aiList: list, projectId: "p1" }), { aiRunning: true, takenOver: false });
  assert.deepEqual(resolveAiState({ health: health(), aiList: list, projectId: "p2" }), { aiRunning: false, takenOver: true });
  // The AI list decides over health: an ACTIVE, not taken over AI is running.
  assert.deepEqual(
    resolveAiState({ health: health({ managedBy: { mode: "HUMAN" } }), aiList: list, projectId: "p1" }),
    { aiRunning: true, takenOver: false }
  );
  // A stopped AI cannot be taken over or handed back.
  assert.deepEqual(resolveAiState({ health: health(), aiList: list, projectId: "p3" }), { aiRunning: false, takenOver: false });
  // A paused AI is not running, but it is not taken over either.
  assert.deepEqual(resolveAiState({ health: health({ managedBy: { mode: "HUMAN" } }), aiList: list, projectId: "p4" }), { aiRunning: false, takenOver: false });
  // Taken over while paused: it can still be given back.
  assert.deepEqual(resolveAiState({ health: health(), aiList: list, projectId: "p5" }), { aiRunning: false, takenOver: true });
});

test("without the AI PM list, health.managedBy decides", () => {
  assert.deepEqual(resolveAiState({ health: health(), aiList: null, projectId: "p1" }), { aiRunning: true, takenOver: false });
  assert.deepEqual(resolveAiState({ health: health({ managedBy: { mode: "HUMAN" } }), aiList: [], projectId: "p1" }), {
    aiRunning: false,
    takenOver: false,
  });
  assert.deepEqual(
    resolveAiState({ health: health({ managedBy: { mode: "HUMAN", takenOver: true } }), aiList: null, projectId: "p1" }),
    { aiRunning: false, takenOver: true }
  );
  assert.deepEqual(resolveAiState(), { aiRunning: false, takenOver: false });
});

test("side panel buttons: take over only while the AI runs, give back only when taken over, dispute only when open", () => {
  const running = sidePanelActions({ projectId: "p1", health: health(), aiState: { aiRunning: true, takenOver: false } });
  assert.deepEqual(running, {
    openProject: true,
    openMessages: true,
    assignPm: true,
    takeOver: true,
    giveBack: false,
    openDispute: true,
  });

  const takenOver = sidePanelActions({
    projectId: "p1",
    health: health({ openIssues: { disputes: 0, decisions: 1, total: 1 } }),
    aiState: { aiRunning: false, takenOver: true },
  });
  assert.equal(takenOver.takeOver, false);
  assert.equal(takenOver.giveBack, true);
  assert.equal(takenOver.openDispute, false);

  const human = sidePanelActions({ projectId: "p1", health: health(), aiState: { aiRunning: false, takenOver: false } });
  assert.equal(human.takeOver, false);
  assert.equal(human.giveBack, false);
  assert.equal(human.assignPm, true);

  const none = sidePanelActions({});
  assert.equal(none.openProject, false);
  assert.equal(none.assignPm, false);
  assert.equal(none.takeOver, false);
});

test("health facts in plain words", () => {
  const facts = Object.fromEntries(healthFacts(health()).map((fact) => [fact.label, fact.value]));
  assert.equal(facts.Status, "Stuck");
  assert.equal(facts["Waiting on"], "Client, 3 days");
  assert.equal(facts["Waiting since"], "28 Dec 2026");
  assert.equal(facts["Tasks done"], "12 of 24 (2 late)");
  assert.equal(facts.Progress, "50%");
  assert.equal(facts["End date"], "20 Jan 2027");
  assert.equal(facts["Open issues"], "1 dispute, 2 decisions");
  assert.equal(facts["AI drafts waiting"], "1");
  assert.equal(facts.Silent, undefined);

  const quiet = Object.fromEntries(
    healthFacts(health({ waitingOn: "NONE", openIssues: { disputes: 0, decisions: 0, total: 0 }, drafts: 0, progressPercent: null }), {})
      .map((fact) => [fact.label, fact.value])
  );
  assert.equal(quiet["Waiting on"], "Nobody");
  assert.equal(quiet["Waiting since"], undefined);
  assert.equal(quiet["Open issues"], "None");
  assert.equal(quiet.Progress, undefined);
  assert.equal(quiet["AI drafts waiting"], undefined);

  const mine = Object.fromEntries(healthFacts(health({ waitingOn: "PM", daysWaiting: 1 }), { viewerIsPm: true }).map((f) => [f.label, f.value]));
  assert.equal(mine["Waiting on"], "You, 1 day");
  assert.deepEqual(healthFacts(null), []);
});

test("silent flag text", () => {
  assert.equal(silentText({ flagged: true, party: "CLIENT", days: 7 }), "No word from the client for 7 days");
  assert.equal(silentText({ flagged: true, party: "EXPERT", days: 2 }), "No word from the expert for 2 days");
  assert.equal(silentText({ flagged: false, party: "EXPERT", days: 2 }), "");
  assert.equal(silentText(null), "");
  const facts = Object.fromEntries(healthFacts(health({ silent: { flagged: true, party: "EXPERT", days: 2 } })).map((f) => [f.label, f.value]));
  assert.equal(facts.Silent, "No word from the expert for 2 days");
});

test("late tasks list", () => {
  assert.deepEqual(lateTaskLines(health()), [{ title: "Upload the logo", due: "29 Dec 2026", who: "Client" }]);
  assert.deepEqual(lateTaskLines({}), []);
});

test("the last 5 messages show the sender label and the IST date and time, in chat order", () => {
  const messages = [
    { id: "m6", at: "2026-12-31T05:30:00.000Z", senderKind: "CLIENT", senderLabel: "Meera (client)", text: "Any update?", attachment: null },
    { id: "m1", at: "2026-12-25T05:30:00.000Z", senderKind: "AI", senderLabel: "AI project manager", text: "old", attachment: null },
    { id: "m2", at: "2026-12-26T05:30:00.000Z", senderKind: "EXPERT", senderLabel: "Kabir (expert)", text: "b", attachment: { name: "logo.png" } },
    { id: "m3", at: "2026-12-27T05:30:00.000Z", senderKind: "PM", senderLabel: "", text: "c", attachment: {} },
    { id: "m4", at: "2026-12-28T05:30:00.000Z", senderKind: "AI", senderLabel: "AI project manager", text: "d", attachment: null },
    { id: "m5", at: "2026-12-29T05:30:00.000Z", senderKind: "AI", senderLabel: "AI project manager", text: "e", attachment: null },
  ];
  const lines = recentMessageLines(messages, NOW);
  assert.deepEqual(lines.map((line) => line.id), ["m2", "m3", "m4", "m5", "m6"]);
  assert.equal(lines[4].who, "Meera (client)");
  assert.equal(lines[4].when, "31 Dec, 11:00 AM IST");
  assert.equal(lines[0].attachment, "logo.png");
  assert.equal(lines[1].who, "Someone");
  assert.equal(lines[1].attachment, "Attachment");
  assert.deepEqual(recentMessageLines(null, NOW), []);
});

test("an open decision reads what happened, what was tried and what is needed", () => {
  assert.deepEqual(
    decisionView(
      {
        id: "d1",
        title: "Expert silent",
        whatHappened: "No reply for 3 days.",
        triedSoFar: "Two reminders.",
        decisionNeeded: "Replace the expert?",
        raisedAt: "2026-12-30T04:30:00.000Z",
      },
      NOW
    ),
    {
      id: "d1",
      title: "Expert silent",
      whatHappened: "No reply for 3 days.",
      triedSoFar: "Two reminders.",
      decisionNeeded: "Replace the expert?",
      raised: "30 Dec, 10:00 AM IST",
    }
  );
  assert.equal(decisionView({}).title, "A decision");
});
