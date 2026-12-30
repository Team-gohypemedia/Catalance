import test from "node:test";
import assert from "node:assert/strict";

import {
  clientSilenceLevel,
  evaluateEscalations,
  isFreelancerSilent,
  isTaskLate,
  moneyEscalation,
  parseInstruction,
  phasePace,
  safeQuote,
} from "../escalations.js";
import { atIst } from "../clock.js";

const at = (key, hour = 10, minute = 0) => atIst(key, hour, minute);
const MON = "2026-12-21";

test("task late only when open and 2+ days past due", () => {
  const task = { id: "t", status: "IN_PROGRESS", dueDate: at(MON, 18) };
  assert.equal(isTaskLate(task, at("2026-12-23", 17)), false);
  assert.equal(isTaskLate(task, at("2026-12-23", 18)), true);
  assert.equal(isTaskLate({ ...task, status: "VERIFIED" }, at("2026-12-30")), false);
  assert.equal(isTaskLate({ ...task, status: "COMPLETED" }, at("2026-12-30")), false);
  assert.equal(isTaskLate({ ...task, dueDate: null }, at("2026-12-30")), false);
});

test("phase pace is conservative", () => {
  const phase = { id: "p", dueDate: at("2026-12-26", 18), createdAt: at(MON, 9) };
  const open = (n) => Array.from({ length: n }, (_, i) => ({ id: `o${i}`, status: "TODO", phaseId: "p" }));
  const done = (n) => Array.from({ length: n }, (_, i) => ({ id: `d${i}`, status: "VERIFIED", phaseId: "p" }));
  assert.equal(phasePace(phase, open(10), at(MON, 15)).willMiss, false, "too early to judge");
  assert.equal(phasePace(phase, [...done(2), ...open(2)], at("2026-12-23", 10)).willMiss, false);
  assert.equal(phasePace(phase, [...done(1), ...open(4)], at("2026-12-23", 10)).willMiss, true);
  assert.equal(phasePace(phase, open(3), at("2026-12-23", 10)).willMiss, false, "no progress: only when 1/day cannot make it");
  assert.equal(phasePace(phase, open(5), at("2026-12-23", 10)).willMiss, true);
  assert.equal(phasePace(phase, open(1), at("2026-12-28", 10)).reason, "due_date_passed");
  assert.equal(phasePace(phase, done(3), at("2026-12-28", 10)).willMiss, false);
});

test("client silence levels: 2 working days, then 5 calendar days", () => {
  const asked = at(MON, 14);
  assert.deepEqual(clientSilenceLevel(asked, at("2026-12-22", 14)), []);
  assert.deepEqual(clientSilenceLevel(asked, at("2026-12-23", 14)), ["2wd"]);
  assert.deepEqual(clientSilenceLevel(asked, at("2026-12-26", 14)), ["2wd", "5d"]);
  assert.deepEqual(clientSilenceLevel(null, at("2026-12-26", 14)), []);
  assert.deepEqual(clientSilenceLevel(at("2026-12-26", 14), at("2026-12-28", 14)), [], "Sunday is not a working day");
  assert.deepEqual(clientSilenceLevel(at("2026-12-26", 14), at("2026-12-29", 14)), ["2wd"]);
});

test("freelancer silent one working day after the reminder, not if they wrote since", () => {
  const settings = { lastReminderAt: at(MON, 17).toISOString() };
  assert.equal(isFreelancerSilent(settings, at("2026-12-22", 10)), false);
  assert.equal(isFreelancerSilent(settings, at("2026-12-22", 17)), true);
  assert.equal(isFreelancerSilent({ ...settings, freelancerLastMessageAt: at(MON, 18).toISOString() }, at("2026-12-22", 17)), false);
  assert.equal(isFreelancerSilent({}, at("2026-12-22", 17)), false);
  assert.equal(isFreelancerSilent({ lastReminderAt: at("2026-12-26", 17).toISOString() }, at("2026-12-27", 18)), false);
  assert.equal(isFreelancerSilent({ lastReminderAt: at("2026-12-26", 17).toISOString() }, at("2026-12-28", 17)), true);
});

test("evaluateEscalations: distinct dedupe keys, plain words, never changes state", () => {
  const phases = [
    { id: "ph1", name: "Design", status: "AWAITING_APPROVAL", approvalRequestedAt: at(MON, 14), dueDate: at("2026-12-30", 18) },
    { id: "ph2", name: "Build", status: "IN_PROGRESS", dueDate: at("2026-12-24", 18), createdAt: at(MON, 9) },
  ];
  const tasks = [
    { id: "t1", phaseId: "ph1", title: "Logo", status: "VERIFIED", waitingOn: "CLIENT", verifiedAt: at(MON, 13) },
    { id: "t2", phaseId: "ph2", title: "Homepage", status: "IN_PROGRESS", dueDate: at("2026-12-22", 18) },
  ];
  const frozen = JSON.stringify({ phases, tasks });
  const out = evaluateEscalations({
    aiProject: { startDate: at(MON, 9) },
    project: { title: "Site" },
    phases,
    tasks,
    settings: { lastReminderAt: at("2026-12-23", 17).toISOString() },
    now: at("2026-12-26", 15),
  });
  assert.equal(JSON.stringify({ phases, tasks }), frozen);
  const keys = out.map((item) => item.dedupeKey);
  assert.equal(new Set(keys).size, keys.length);
  const types = out.map((item) => item.type);
  assert.ok(types.includes("CLIENT_SILENT"));
  // WS-C: late work (one decision per project) and the silent expert ladder moved to decisions.js
  // (lateWorkSignals, expertSilence): evaluateEscalations keeps only the client silence rules.
  assert.ok(types.every((type) => type === "CLIENT_SILENT"));
  assert.ok(!keys.some((key) => key.startsWith("late:") || key.startsWith("pace:")));
  assert.equal(out.filter((item) => item.type === "CLIENT_SILENT").length, 2, "a task inside an awaiting phase is covered by the phase rule");
  for (const item of out) {
    assert.ok(item.title && item.whatHappened && item.decisionNeeded);
    assert.doesNotMatch(`${item.title} ${item.whatHappened} ${item.decisionNeeded}`, /freelancer/i, "plain words: 'expert'");
  }
});

test("money escalations redact amounts and never answer", () => {
  const spec = moneyEscalation({ projectTitle: "Site", message: { id: "m1", senderRole: "CLIENT", content: "Refund ₹20,000 or Rs. 5000 or 2 lakh rupees please" } });
  assert.equal(spec.type, "MONEY");
  assert.doesNotMatch(spec.whatHappened, /20,000|5000|2 lakh/);
  assert.match(spec.triedSoFar, /did not answer/);
  assert.equal(safeQuote("x".repeat(500)).length, 220);
});

test("PM instruction parsing", () => {
  assert.deepEqual(parseInstruction("Please resume the project"), { resume: true, pause: false, handBack: false });
  assert.deepEqual(parseInstruction("pause for now"), { resume: false, pause: true, handBack: false });
  assert.deepEqual(parseInstruction("hand back to AI"), { resume: false, pause: false, handBack: true });
  assert.deepEqual(parseInstruction(null), { resume: false, pause: false, handBack: false });
});
