// Timing pieces of WS-C, pure (no engine, no database): working-day hours, the silent expert clock and
// ladder, late work signals, the Rules cross-checks and the delay texts in Messages.
// Run from backend/: node --test src/modules/ai-pm/__tests__/timing.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { addWorkingDayHours, atIst, istDateKey, workingDayHoursBetween } from "../clock.js";
import {
  escalationThresholds,
  expertSilence,
  expertTakeoverEscalation,
  freelancerSilentEscalation,
  isTaskLate,
  lateWorkEscalation,
  lateWorkSignals,
  silenceAlertAt,
  trackExpertSilence,
} from "../escalations.js";
import { DEFAULT_AI_PM_SETTINGS, resolveAiPmSettings, validateAiPmSettings } from "../brain/settings.js";
import { AI_PM_MESSAGE_GROUPS, createAiPmTexts, getMessageEntry, validateMessages } from "../brain/messages.js";
import { checkOutgoing } from "../guard.js";

const at = (key, hour = 10, minute = 0) => atIst(key, hour, minute);
const SAT = "2027-01-09";
const MON = "2027-01-11";
const TUE = "2027-01-12";

test("working-day hours skip Sundays, both ways", () => {
  assert.equal(workingDayHoursBetween(at(MON, 10), at(MON, 19)), 9);
  assert.equal(workingDayHoursBetween(at(SAT, 10), at(MON, 10)), 24, "Saturday 10:00 to Monday 10:00: Sunday not counted");
  assert.equal(workingDayHoursBetween(at(MON, 10), at(MON, 9)), 0);
  assert.equal(addWorkingDayHours(at(SAT, 10), 24).getTime(), at(MON, 10).getTime());
  assert.equal(addWorkingDayHours(at(MON, 10), 48).getTime(), at("2027-01-13", 10).getTime());
  for (const hours of [1, 13, 47, 72]) {
    assert.equal(Math.round(workingDayHoursBetween(at(SAT, 15), addWorkingDayHours(at(SAT, 15), hours))), hours);
  }
});

test("silence clock: starts at the first unanswered task message, survives a second run the same day, stops at a reply", () => {
  const first = { lastDailyTasks: { dateKey: MON, sentAt: at(MON, 10).toISOString() } };
  const tracked = trackExpertSilence(first);
  assert.equal(tracked.expertSilentSince, at(MON, 10).toISOString());
  assert.deepEqual(tracked.expertTasksSent, { dateKey: MON, at: at(MON, 10).toISOString() });

  // A forced second morning run at 11:00 after the expert answered at 10:30: not silent.
  const second = {
    lastDailyTasks: { dateKey: MON, sentAt: at(MON, 11).toISOString() },
    expertTasksSent: tracked.expertTasksSent,
    freelancerLastMessageAt: at(MON, 10, 30).toISOString(),
  };
  assert.equal(trackExpertSilence(second).expertSilentSince, null);

  // The next day's tasks unanswered too: the clock keeps the first day.
  const nextDay = { lastDailyTasks: { dateKey: TUE, sentAt: at(TUE, 10).toISOString() }, expertSilentSince: at(MON, 10).toISOString(), expertTasksSent: tracked.expertTasksSent };
  assert.equal(trackExpertSilence(nextDay).expertSilentSince, at(MON, 10).toISOString());
  // A reply after the latest tasks stops it.
  assert.equal(trackExpertSilence({ ...nextDay, freelancerLastMessageAt: at(TUE, 12).toISOString() }).expertSilentSince, null);
  assert.equal(trackExpertSilence({}).expertSilentSince, null);
});

test("silent expert ladder: alert the same evening, firm reminder at 48 hours, takeover at 72 (Rules can change them)", () => {
  const settings = { expertSilentSince: at(MON, 10).toISOString() };
  assert.equal(silenceAlertAt(at(MON, 10)).getTime(), at(MON, 19).getTime());
  assert.equal(silenceAlertAt(at(MON, 16)).getTime(), at(TUE, 19).getTime(), "tasks after the reminder hour: the next evening");
  assert.equal(silenceAlertAt(at(SAT, 16)).getTime(), at(MON, 19).getTime(), "never on a Sunday");

  let state = expertSilence({ settings, now: at(MON, 18, 59) });
  assert.equal(state.alert, false);
  state = expertSilence({ settings, now: at(MON, 19) });
  assert.deepEqual([state.alert, state.firm, state.takeover], [true, false, false]);
  state = expertSilence({ settings, now: at("2027-01-13", 10) });
  assert.deepEqual([state.firm, state.takeover], [true, false]);
  state = expertSilence({ settings, now: at("2027-01-14", 10) });
  assert.equal(state.takeover, true);
  assert.equal(state.sinceKey, MON);

  const tuned = { silentEscalationHour: 21, expertFirmReminderHours: 24, expertTakeoverHours: 30 };
  assert.equal(silenceAlertAt(at(MON, 10), tuned).getTime(), at(MON, 21).getTime());
  assert.equal(expertSilence({ settings, now: at(TUE, 10), rules: tuned }).firm, true);
  assert.equal(expertSilence({ settings, now: at(TUE, 16), rules: tuned }).takeover, true);
  assert.equal(escalationThresholds({ expertFirmReminderHours: 48, expertTakeoverHours: 24 }).expertTakeoverHours, 72, "takeover always after the firm reminder");
  assert.equal(expertSilence({ settings: {}, now: at(MON, 19) }), null);
});

test("silent expert decisions: new dedupe prefix, plain words, the client note has no blame", () => {
  const silence = expertSilence({ settings: { expertSilentSince: at(MON, 10).toISOString() }, now: at(MON, 19) });
  const alert = freelancerSilentEscalation({ projectTitle: "Bloom Bakery website", silence, reminded: true });
  assert.equal(alert.type, "FREELANCER_SILENT");
  assert.equal(alert.dedupeKey, `expert-silent:${MON}`);
  assert.match(alert.triedSoFar, /afternoon reminder/);
  assert.match(alert.decisionNeeded, /48 hours/);
  const takeover = expertTakeoverEscalation({ projectTitle: "Bloom Bakery website", silence });
  assert.equal(takeover.type, "EXPERT_TAKEOVER");
  assert.equal(takeover.dedupeKey, `expert-takeover:${MON}`);
});

test("late work: counted in working days, only running parts, one decision listing every task", () => {
  const due = at(SAT, 18);
  assert.equal(isTaskLate({ status: "TODO", dueDate: due }, at(TUE, 17), 2), false, "Sunday is not counted");
  assert.equal(isTaskLate({ status: "TODO", dueDate: due }, at(TUE, 18), 2), true);
  assert.equal(isTaskLate({ status: "COMPLETED", dueDate: due }, at("2027-01-20", 18), 2), false);

  const phases = [
    { id: "ph1", name: "Design", status: "IN_PROGRESS", dueDate: at("2027-03-01", 18) },
    { id: "ph2", name: "Build", status: "PENDING", dueDate: at("2027-03-01", 18) },
  ];
  const tasks = [
    { id: "t1", phaseId: "ph1", title: "Home page", status: "TODO", waitingOn: "FREELANCER", dueDate: due },
    { id: "t2", phaseId: "ph1", title: "Menu page", status: "VERIFIED", waitingOn: "CLIENT", dueDate: due },
    { id: "t3", phaseId: "ph2", title: "Gallery", status: "TODO", waitingOn: "FREELANCER", dueDate: due },
    { id: "t4", phaseId: "ph1", title: "Contact", status: "COMPLETED", waitingOn: "NONE", dueDate: due },
  ];
  const signals = lateWorkSignals({ phases, tasks, now: at(TUE, 18, 30), rules: {} });
  const ids = signals.tasks.map((task) => task.id);
  assert.ok(ids.includes("t1"));
  assert.ok(!ids.includes("t3"), "a part that has not started does not count");
  assert.ok(!ids.includes("t4"), "done work is never late");
  assert.equal(signals.tasks.find((task) => task.id === "t1").workingDaysLate, 2);
  assert.equal(signals.keys.length, signals.tasks.length + signals.phases.length);

  const spec = lateWorkEscalation({ projectTitle: "Bloom Bakery website", signals, dedupeKey: "late:project:ai1" });
  assert.equal(spec.type, "WORK_SLIPPING");
  assert.equal(spec.dedupeKey, "late:project:ai1");
  assert.match(spec.title, /^Work is late on Bloom Bakery website \(\d+ tasks?\)$/);
  assert.match(spec.whatHappened, /Home page/);
  assert.match(spec.decisionNeeded, /closes by itself/);
});

test("Rules: the evening alert must come after the reminder, the takeover after the firm reminder", () => {
  assert.equal(DEFAULT_AI_PM_SETTINGS.followupHour, 15);
  assert.equal(DEFAULT_AI_PM_SETTINGS.silentEscalationHour, 19);
  assert.equal(DEFAULT_AI_PM_SETTINGS.expertFirmReminderHours, 48);
  assert.equal(DEFAULT_AI_PM_SETTINGS.expertTakeoverHours, 72);
  for (const key of ["tellClientWhenDateMoves", "showCallExpert", "showReplaceExpert", "showRefund"]) assert.equal(DEFAULT_AI_PM_SETTINGS[key], true, key);
  assert.equal("expertSilentWorkingDays" in DEFAULT_AI_PM_SETTINGS, false);

  const bad = validateAiPmSettings({ silentEscalationHour: 14 });
  assert.ok(bad.errors.some((error) => /evening alert about a silent expert \(14:00\) must come after the afternoon reminder \(15:00\)/.test(error)), bad.errors.join(" | "));
  const badLadder = validateAiPmSettings({ expertFirmReminderHours: 72, expertTakeoverHours: 48 });
  assert.ok(badLadder.errors.some((error) => /takeover hours larger than the firm reminder hours/.test(error)));
  const good = validateAiPmSettings({ silentEscalationHour: 20, expertFirmReminderHours: 24, expertTakeoverHours: 48, showRefund: false });
  assert.deepEqual(good.errors, []);
  assert.deepEqual(good.stored, { silentEscalationHour: 20, expertFirmReminderHours: 24, expertTakeoverHours: 48, showRefund: false });

  const resolved = resolveAiPmSettings({ followupHour: 18, silentEscalationHour: 17, expertFirmReminderHours: 72, expertTakeoverHours: 48 });
  assert.ok(resolved.silentEscalationHour > resolved.followupHour);
  assert.deepEqual([resolved.expertFirmReminderHours, resolved.expertTakeoverHours], [48, 72]);
});

test("Messages: the delay texts are plain, friendly, safe for their reader and editable", () => {
  const group = AI_PM_MESSAGE_GROUPS.find((item) => item.id === "delay");
  assert.ok(group, "a Delays and decisions group in Messages");
  const keys = ["delay.handling", "delay.new_date", "delay.expert_firm", "delay.remind_approval", "delay.remind_input", "delay.remind_generic"];
  const t = createAiPmTexts();
  const vars = { name: "Priya", label: "your website", item: 'the "Design" part', date: "Friday 8 January", project: "the Bloom Bakery website", since: "Tuesday 5 January" };
  for (const key of keys) {
    const entry = getMessageEntry(key);
    assert.ok(entry, key);
    const text = t(key, vars);
    assert.doesNotMatch(text, /[—–]|\s-\s/, `${key}: no dashes`);
    assert.doesNotMatch(text, /\{\w+\}/, `${key}: every placeholder filled`);
    assert.ok(checkOutgoing(text, { role: entry.role === "ANY" ? "CLIENT" : entry.role }).ok, `${key}: passes the safety check`);
    if (entry.role === "CLIENT") assert.doesNotMatch(text, /expert|freelancer|late|silent/i, `${key}: no blame in a client text`);
  }
  assert.equal(t("delay.handling", vars), "Hi Priya, we're on it. Your project is being looked after and we'll update you shortly.");
  const edited = validateMessages({ "delay.new_date": "Hi {name}, {item} will be ready by {date}." });
  assert.deepEqual(edited.errors, []);
  const wrong = validateMessages({ "delay.handling": "Hi {name}, your {price} is due." });
  assert.ok(wrong.errors.some((error) => /\{price\}/.test(error)));
  assert.equal(istDateKey(at(MON)), MON);
});
