// Round 7 (S1): the three rules every PM page reads the same way (src/shared/lib/project-attention.js):
// who blocks, waiting for a decision, no reply. The backend's project health uses pickBlocker too.
import test from "node:test";
import assert from "node:assert/strict";
import {
  isWaitingForDecision,
  noReplyParty,
  openItemsFromTaskRows,
  partBlockers,
  partStates,
  pickBlocker,
} from "../project-attention.js";

const ORDER = ["1", "2", "3"];

test("pickBlocker: Go hype Media waits on the client (part 1's checks), not on part 2's late expert tasks", () => {
  const items = [
    { party: "CLIENT", kind: "check", phaseId: "1" },
    { party: "CLIENT", kind: "check", phaseId: "1" },
    { party: "EXPERT", kind: "task", phaseId: "2", late: true },
    { party: "EXPERT", kind: "task", phaseId: "2", late: true },
  ];
  const blocker = pickBlocker(items, { phaseOrder: ORDER });
  assert.equal(blocker.party, "CLIENT");
  assert.equal(blocker.currentPhaseId, "1");
  assert.equal(blocker.items.length, 2);
});

test("pickBlocker: in the current part the client first, then the expert, then the project manager", () => {
  assert.equal(
    pickBlocker([{ party: "EXPERT", kind: "task", phaseId: "1" }, { party: "CLIENT", kind: "approval", phaseId: "1" }], { phaseOrder: ORDER }).party,
    "CLIENT"
  );
  assert.equal(pickBlocker([{ party: "CLIENT", kind: "payment", phaseId: "2" }], { phaseOrder: ORDER }).party, "CLIENT");
  assert.equal(
    pickBlocker([{ party: "PM", kind: "decision", phaseId: null }, { party: "EXPERT", kind: "task", phaseId: "2" }], { phaseOrder: ORDER }).party,
    "EXPERT"
  );
  const decisionOnly = pickBlocker([{ party: "PM", kind: "decision", phaseId: null }], { phaseOrder: ORDER });
  assert.deepEqual([decisionOnly.party, decisionOnly.currentPhaseId], ["PM", null]);
  // A part not in the plan counts after every known part.
  assert.equal(pickBlocker([{ party: "CLIENT", kind: "task", phaseId: "9" }, { party: "EXPERT", kind: "task", phaseId: "3" }], { phaseOrder: ORDER }).party, "EXPERT");
  assert.equal(pickBlocker([], { phaseOrder: ORDER }), null);
  assert.equal(pickBlocker([{ party: "NONE", phaseId: "1" }, null]), null);
});

test("openItemsFromTaskRows: the page's own rows (no health): a done task waits for the client's check", () => {
  const rows = [
    { phaseId: 1, leadRole: "FREELANCER", status: "VERIFIED" },
    { phaseId: 1, leadRole: "FREELANCER", status: "COMPLETED" },
    { phaseId: 2, leadRole: "FREELANCER", status: "PENDING" },
    { phaseId: 2, leadRole: "CLIENT", status: "PENDING" },
    { phaseId: 2, leadRole: "PROJECT_MANAGER", status: "PENDING" },
    { phaseId: 3, leadRole: "FREELANCER", status: "PENDING", isHeld: true },
  ];
  assert.deepEqual(openItemsFromTaskRows(rows), [
    { party: "CLIENT", kind: "check", phaseId: "1" },
    { party: "EXPERT", kind: "task", phaseId: "2" },
    { party: "CLIENT", kind: "task", phaseId: "2" },
    { party: "PM", kind: "task", phaseId: "2" },
  ]);
  assert.deepEqual(openItemsFromTaskRows([{ phaseId: 2, leadRole: "FREELANCER", status: "PENDING" }], { hasExpert: false }), [
    { party: "PM", kind: "no_expert", phaseId: "2" },
  ]);
});

test("partStates: parts before the current one are done, after it wait", () => {
  assert.deepEqual(partStates(ORDER, "2"), { 1: "done", 2: "current", 3: "later" });
  assert.deepEqual(partStates(ORDER, null), { 1: "done", 2: "done", 3: "done" });
  assert.deepEqual(partStates([1, 2], 1), { 1: "current", 2: "later" });
});

test("partBlockers: the Work plan names the person the server's health names, on the current part only", () => {
  const rows = [
    { phaseId: "1", leadRole: "FREELANCER", status: "COMPLETED" },
    { phaseId: "2", leadRole: "FREELANCER", status: "PENDING" },
  ];
  const fromHealth = partBlockers({ phaseOrder: ORDER, health: { waitingOn: "CLIENT", currentPartId: "1" }, rows });
  assert.equal(fromHealth.party, "CLIENT");
  assert.equal(fromHealth.currentPhaseId, "1");
  assert.deepEqual(fromHealth.parts, {
    1: { state: "current", party: "CLIENT" },
    2: { state: "later", party: null },
    3: { state: "later", party: null },
  });
  // The server's answer wins over the page's own rows (it merges the AI's tasks too).
  const serverAhead = partBlockers({ phaseOrder: ORDER, health: { waitingOn: "EXPERT", currentPartId: "2" }, rows });
  assert.deepEqual([serverAhead.party, serverAhead.parts["1"].state, serverAhead.parts["2"].party], ["EXPERT", "done", "EXPERT"]);
  // Nobody blocks (finished, paused, all clear): no part names anyone.
  const none = partBlockers({ phaseOrder: ORDER, health: { waitingOn: "NONE", currentPartId: "2" }, rows });
  assert.deepEqual([none.party, none.currentPhaseId, none.parts["2"].state], [null, null, "done"]);
  // No health (not loaded, an error): the page's rows decide with the same rule.
  const fallback = partBlockers({ phaseOrder: ORDER, health: null, rows });
  assert.deepEqual([fallback.party, fallback.currentPhaseId], ["CLIENT", "1"]);
  assert.equal(partBlockers().party, null);
});

test("isWaitingForDecision: at least one open AI decision (projects, not decisions)", () => {
  assert.equal(isWaitingForDecision({ decisionsWaiting: 3 }), true);
  assert.equal(isWaitingForDecision({ openIssues: { decisions: 1, disputes: 0 } }), true);
  assert.equal(isWaitingForDecision({ status: "STUCK", openIssues: { disputes: 2, decisions: 0 }, decisionsWaiting: 0 }), false);
  assert.equal(isWaitingForDecision(null), false);
  const projects = [{ decisionsWaiting: 4 }, { decisionsWaiting: 1 }, { decisionsWaiting: 0 }];
  assert.equal(projects.filter(isWaitingForDecision).length, 2, "5 decisions on 2 projects: 2");
});

test("noReplyParty: the quiet party from the silent flag, else nobody", () => {
  assert.equal(noReplyParty({ silent: { flagged: true, party: "expert", days: 3 } }), "EXPERT");
  assert.equal(noReplyParty({ silent: { flagged: true, party: "CLIENT", days: 9 } }), "CLIENT");
  assert.equal(noReplyParty({ silent: { flagged: false, party: "EXPERT", days: 1 } }), null);
  assert.equal(noReplyParty({ silent: { flagged: true, party: "PM" } }), null);
  assert.equal(noReplyParty({}), null);
});
