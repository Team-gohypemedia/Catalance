// Round 8 (P1), senior's fix list 4.1: "With a situation set to 'AI only' (expert quiet, client files late,
// work late, 72 hour takeover), the AI PM still creates 'asked a person' decisions in Problems."
// Root causes: (1) the Test lab dropped each decision's status, so decisions the AI had closed as handled were
// shown as "Asked a person"; (2) the round 5 lead rule forced the 72 hour takeover to "AI and tell the
// manager" (an open row in Problems) while the client had not said yes to a new expert.
// User's decision: AI only = the AI handles it and it is only logged. Only a client who was told "a person will
// reply" still reaches a person.
// In-memory fakes only (the Test lab's sandbox world): no database, no network, no AI.
import test from "node:test";
import assert from "node:assert/strict";

import { HANDLED_BY_AI, HANDLING, INFO_NOTICE_TYPE, decideHandling, eventHandlingFields, everyEventTo } from "../event-handling.js";
import { runAiPmSimulation } from "../brain/simulator.js";
import { evaluateLabRun } from "../brain/lab-checks.js";
import { AI_PM_SETTINGS_GROUPS } from "../brain/settings.js";
import { makeDecisionWorld, MON, at } from "./decision-world.mjs";

const TUE = "2027-01-05";
const WED = "2027-01-06";
const THU = "2027-01-07";
const FRI = "2027-01-08";

// Everything else goes to the manager, so only these four rows are "AI only".
const FOUR_AI = { handleExpertQuiet: "ai", handleExpertSilent: "ai", handleClientFilesLate: "ai", handleWorkSlipping: "ai" };
const FOUR_TYPES = ["FREELANCER_SILENT", "EXPERT_TAKEOVER", "CLIENT_INPUT_LATE", "WORK_SLIPPING"];
const pmRowsAbout = (w, row) => w.outbox().filter((item) => item.toRole === "PM" && String(item.dedupeKey || "").includes(row.dedupeKey));
const noticesAbout = (w, row) => w.captured.notifications.filter(([, notice]) => notice?.type === INFO_NOTICE_TYPE && notice?.data?.escalationId === row.id);
const assertLoggedOnly = (w, row, label) => {
  assert.ok(row, `${label}: still recorded (history, dedupe, Test lab)`);
  assert.equal(row.status, "RESOLVED", `${label}: nothing waits in Problems`);
  assert.equal(row.pmDecision, HANDLED_BY_AI, `${label}: logged as Handled by the AI`);
  assert.deepEqual(pmRowsAbout(w, row), [], `${label}: no WhatsApp or email to a person`);
  assert.deepEqual(noticesAbout(w, row), [], `${label}: no in-app notice`);
};

test("AI only, expert quiet and the 72 hour takeover: handled by the AI and only logged, the client still told", async () => {
  const w = await makeDecisionWorld({ handling: "manager", brain: { settings: FOUR_AI } });
  w.setTime(at(MON, 10));
  await w.start();
  w.setTime(at(TUE, 10));
  await w.engine.runDaily(w.aiProjectId, { trigger: "test" });
  w.setTime(at(TUE, 19));
  await w.engine.sweep();
  for (const day of [WED, THU, FRI]) {
    w.setTime(at(day, 10));
    await w.engine.runDaily(w.aiProjectId, { trigger: "test" });
    await w.engine.sweep();
  }
  assertLoggedOnly(w, w.escalations("FREELANCER_SILENT")[0], "expert quiet");
  assertLoggedOnly(w, w.escalations("EXPERT_TAKEOVER")[0], "takeover");
  assert.equal(w.escalations().filter((row) => row.dedupeKey?.endsWith(":tell")).length, 0, "no companion row for the manager any more");
  assert.deepEqual(w.open().filter((row) => FOUR_TYPES.includes(row.type)), [], "nothing open in Problems for these events");
  assert.ok(w.outbox({ kind: "DELAY_NOTICE", toRole: "CLIENT" }).length >= 1, "the AI still tells the client the project is looked after");
});

test("AI only, work late: the late work decision is handled by the AI and only logged", async () => {
  const w = await makeDecisionWorld({ handling: "manager", brain: { settings: FOUR_AI } });
  w.setTime(at(MON, 10));
  await w.start();
  const [t1, t2] = w.activeTasks();
  t1.dueDate = at(MON, 18);
  t2.dueDate = at(MON, 18);
  w.setTime(at(THU, 12));
  await w.engine.sweep();
  assertLoggedOnly(w, w.escalations("WORK_SLIPPING")[0], "work late");
});

test("AI only, client files late (Test lab): recorded as handled by the AI, never asked a person", async () => {
  const steps = [{ action: "start" }, { action: "daily" }, { action: "daily" }, { action: "daily" }, { action: "daily" }];
  const settings = { ...everyEventTo("manager"), ...FOUR_AI, newProjectClientMode: "AUTO" };
  const result = await runAiPmSimulation({ content: { settings }, steps });
  const late = result.steps.flatMap((step) => step.escalations).find((row) => row.type === "CLIENT_INPUT_LATE");
  assert.ok(late, "the late files are recorded");
  assert.equal(late.handling, "ai");
  assert.equal(late.handledByAi, true);
  assert.equal(late.status, "RESOLVED");
  for (const step of result.steps) assert.ok(!step.messages.some((message) => message.to === "PM" && /files|access/i.test(`${message.subject || ""} ${message.body}`)), `${step.at}: nobody alerted`);
});

test("Test lab: the silent expert script marks AI only rows as handled by the AI and manager rows as asking a person", async () => {
  const aiRun = await runAiPmSimulation({ scenarioId: "silent-expert", serviceKey: "website", content: { settings: everyEventTo("ai") } });
  const aiRows = aiRun.steps.flatMap((step) => step.escalations).filter((row) => FOUR_TYPES.includes(row.type));
  assert.ok(aiRows.length >= 3, "expert quiet, files late and the takeover are all recorded");
  for (const row of aiRows) {
    assert.equal(row.handling, "ai", row.type);
    assert.equal(row.handledByAi, true, row.type);
    assert.equal(row.status, "RESOLVED", row.type);
  }
  const alerts = evaluateLabRun(aiRun, { scenarioId: "silent-expert", handlingOf: () => "ai" }).find((check) => check.id === "alerts");
  assert.equal(alerts.passed, true, alerts.detail);

  const managerRun = await runAiPmSimulation({ scenarioId: "silent-expert", serviceKey: "website", content: { settings: everyEventTo("manager") } });
  const managerRows = managerRun.steps.flatMap((step) => step.escalations).filter((row) => FOUR_TYPES.includes(row.type));
  assert.ok(managerRows.length >= 3);
  for (const row of managerRows) {
    assert.equal(row.handling, "manager", row.type);
    assert.equal(row.handledByAi, false, row.type);
    assert.equal(row.status, "OPEN", row.type);
  }
});

test("the one exception: a client told a person will reply still reaches a person under AI only", () => {
  const rules = everyEventTo("ai");
  assert.equal(decideHandling(rules, { type: "EXPERT_TAKEOVER" }).handling, HANDLING.AI);
  assert.equal(decideHandling(rules, { type: "EXPERT_TAKEOVER", promisedPerson: true }).handling, HANDLING.AI_TELL);
  assert.equal(decideHandling(rules, { type: "FREELANCER_SILENT", triedSoFar: "Sent the client a short holding reply (a person will reply)." }).handling, HANDLING.AI_TELL);
  assert.equal(decideHandling(rules, { type: "WORK_SLIPPING" }).handling, HANDLING.AI);
  assert.equal(decideHandling(rules, { type: "CLIENT_INPUT_LATE" }).handling, HANDLING.AI);
});

test("Test lab check: the handling the run recorded wins over the Rules read afterwards", () => {
  const step = (escalation, messages = []) => ({ label: "x", at: "Mon 10:00", actor: "system", messages, escalations: [escalation], reads: [], changes: [] });
  const alert = { to: "PM", status: "QUEUED", subject: "Refund asked", body: "Refund asked on the project", channels: ["WHATSAPP"] };
  // The Rules now say AI only, but the run lifted this one to the manager (a promised person): no failure.
  const lifted = { steps: [step({ type: "REFUND_REQUEST", title: "Refund asked", handling: "manager" }, [alert])] };
  assert.equal(evaluateLabRun(lifted, { handlingOf: () => "ai" }).find((check) => check.id === "alerts").passed, true);
  // The run handled it by the AI alone, yet a person was alerted about it: a failure.
  const wrong = { steps: [step({ type: "FREELANCER_SILENT", title: "Refund asked", handling: "ai" }, [alert])] };
  assert.equal(evaluateLabRun(wrong, { handlingOf: () => "manager" }).find((check) => check.id === "alerts").passed, false);
});

test("Rules text: the four events say AI only is only logged, and the offer comes before the takeover", () => {
  const fields = Object.fromEntries(eventHandlingFields("who").map((field) => [field.key, field]));
  for (const key of ["handleExpertQuiet", "handleExpertSilent", "handleClientFilesLate", "handleWorkSlipping"]) {
    assert.ok(fields[key], key);
    assert.match(fields[key].help, /AI only: .*only log/, key);
  }
  assert.match(fields.handleExpertSilent.help, /offers the client a new expert/);
  const who = AI_PM_SETTINGS_GROUPS.find((group) => group.id === "who");
  assert.match(who.description, /Handled by the AI/);
  assert.match(who.description, /nothing waits in Problems/);
});
