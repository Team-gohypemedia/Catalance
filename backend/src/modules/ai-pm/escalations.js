// Escalation rules for the AI project manager (see CONTRACTS.md section D and "Rules").
// Pure functions: they look at a project's state and the time and return escalation specs
// ({ type, dedupeKey, title, whatHappened, triedSoFar, decisionNeeded, relatedTaskId?, relatedPhaseId?,
// sourceMessageId? }). The engine stores them (one per dedupeKey per project) and tells the human PM.
// Nothing here changes state, sends anything or reads money.
//
// Thresholds come from AI PM Control → Rules (the engine passes its resolved settings as `rules`:
// clientSilentWorkingDays, clientSilentSecondDays, taskLateDays, answerSlaWorkingHours,
// maxRevisionRounds, and for the silent expert followupHour, silentEscalationHour,
// expertFirmReminderHours, expertTakeoverHours). Missing values fall back to the constants.
//
// Timing (WS-C): late work is ONE decision per project (lateWorkSignals + lateWorkEscalation, dedupe
// late:project:<aiProjectId>) and the silent expert is a ladder counted from the first task message the
// expert did not answer (expertSilence: same evening alert, firm reminder at 48 hours, takeover at 72).
// decisions.js stores them, keeps one open at a time and closes them when the problem is gone.

import {
  ANSWER_SLA_WORKING_HOURS,
  CLIENT_SILENT_FIRST_ESCALATION_WORKING_DAYS,
  CLIENT_SILENT_SECOND_ESCALATION_DAYS,
  ESCALATION_TYPE,
  EXPERT_FIRM_REMINDER_HOURS,
  EXPERT_TAKEOVER_HOURS,
  FOLLOWUP_HOUR,
  FREELANCER_SILENT_WORKING_DAYS,
  MAX_REVISION_ROUNDS,
  OPEN_TASK_STATUSES,
  PHASE_STATUS,
  SILENT_ESCALATION_HOUR,
  TASK_LATE_ESCALATION_DAYS,
  TASK_STATUS,
  WAITING_ON,
} from "./constants.js";
import { addWorkingDays, atIst, daysBetween, istDateKey, istParts, isWorkingDay, workingDayHoursBetween, workingDaysBetween } from "./clock.js";

const DONE_TASK_STATUSES = [TASK_STATUS.VERIFIED, TASK_STATUS.APPROVED, TASK_STATUS.COMPLETED];

const toTime = (value) => (value ? new Date(value).getTime() : null);
const isoKey = (value) => (value ? new Date(value).toISOString() : "none");

const positive = (value, fallback) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback);
const hourOf = (value, fallback) => (Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= 23 ? Number(value) : fallback);

/** The thresholds to use: rules values when given (AI PM Control), else the constants. */
export const escalationThresholds = (rules = {}) => {
  const source = rules || {};
  const firm = positive(source.expertFirmReminderHours, EXPERT_FIRM_REMINDER_HOURS);
  const takeover = positive(source.expertTakeoverHours, EXPERT_TAKEOVER_HOURS);
  return {
    clientSilentWorkingDays: positive(source.clientSilentWorkingDays, CLIENT_SILENT_FIRST_ESCALATION_WORKING_DAYS),
    clientSilentSecondDays: positive(source.clientSilentSecondDays, CLIENT_SILENT_SECOND_ESCALATION_DAYS),
    expertSilentWorkingDays: positive(source.expertSilentWorkingDays, FREELANCER_SILENT_WORKING_DAYS),
    taskLateDays: positive(source.taskLateDays, TASK_LATE_ESCALATION_DAYS),
    answerSlaWorkingHours: positive(source.answerSlaWorkingHours, ANSWER_SLA_WORKING_HOURS),
    // Round 4: 0 = no limit on change rounds (change-limit.js); only a missing or broken value takes the default.
    maxRevisionRounds: Number.isInteger(Number(source.maxRevisionRounds)) && Number(source.maxRevisionRounds) >= 0 && source.maxRevisionRounds !== null && source.maxRevisionRounds !== "" ? Number(source.maxRevisionRounds) : MAX_REVISION_ROUNDS,
    followupHour: hourOf(source.followupHour, FOLLOWUP_HOUR),
    silentEscalationHour: hourOf(source.silentEscalationHour, SILENT_ESCALATION_HOUR),
    expertFirmReminderHours: firm,
    // The takeover always comes after the firm reminder.
    expertTakeoverHours: takeover > firm ? takeover : firm + 24,
  };
};

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
const ordinal = (n) => {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${{ 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th"}`;
};
/** "2wd" -> "2 working days", "5d" -> "5 days" (silence level labels used in dedupe keys). */
const levelWords = (level) => {
  const match = /^(\d+)(wd|d)$/.exec(String(level || ""));
  if (!match) return String(level || "");
  return plural(Number(match[1]), match[2] === "wd" ? "working day" : "day");
};

/** Short, money-free quote of someone's message for a PM escalation (amounts are redacted). */
export const safeQuote = (text, max = 220) => {
  let value = String(text || "").replace(/\s+/g, " ").trim();
  value = value
    .replace(/(₹|rs\.?|inr)\s*[\d,.]+(?:\s*(?:k|lakh|lakhs|lac|cr|crore)\b)?/gi, "[amount]")
    .replace(/[\d,.]+\s*(k|lakh|lakhs|lac|cr|crore)?\s*(₹|rs\.?|inr|rupees?|rupaye|paise|paisa)\b/gi, "[amount]")
    .replace(/\b\d[\d,.]*\s*(lakh|lakhs|lac|crore|cr)\b/gi, "[amount]")
    // Secrets and words the outgoing guard never lets out (even to the PM), so the PM alert is not
    // blocked and nobody's password ends up in an escalation.
    .replace(/\b(pass\s?(?:word|code)s?|pwd|passwd|otps?|pin)\s*(?:is|was|=|:|-)\s*\S+/gi, "$1 [hidden]")
    .replace(/(पासवर्ड)\s*\S*/g, "[hidden]")
    .replace(/\b(?:\d[ -]?){13,19}\b/g, "[number]")
    .replace(/\b[\w.-]{2,}@[a-z]{2,}\b(?!\.)/gi, "[hidden]") // UPI handles (emails keep their domain dot)
    .replace(/\b[A-Z]{4}0[A-Z0-9]{6}\b/g, "[hidden]") // IFSC
    .replace(/\b(budgets?|commissions?|pay-?\s?outs?|rupees?|rupaye|rupiya|paisa|paise|paisey|paiso|paison)\b/gi, "[money]")
    .replace(/(बजट|कमीशन|मार्जिन|पैसे|पैसा|भुगतान|रुपये|रुपए|रुपया)/g, "[money]");
  if (value.length > max) value = `${value.slice(0, max - 1)}…`;
  return value;
};

const roleWord = (role) => (role === "CLIENT" ? "The client" : role === "FREELANCER" ? "The expert" : "Someone");

// ---------------------------------------------------------------------------------------------
// State rules (checked on every daily run, follow-up and sweep)
// ---------------------------------------------------------------------------------------------

/**
 * Open (not finished) task whose due date passed at least `lateDays` (default TASK_LATE_ESCALATION_DAYS)
 * working days ago (Sundays are not counted, like every other deadline of the AI PM).
 */
export const isTaskLate = (task, now, lateDays = TASK_LATE_ESCALATION_DAYS) =>
  Boolean(task?.dueDate) &&
  OPEN_TASK_STATUSES.includes(task.status) &&
  workingDaysBetween(task.dueDate, now) >= lateDays;

/**
 * Will this phase miss its due date at the current pace? Conservative on purpose:
 * - the due date passed with open tasks -> yes;
 * - fewer than 2 working days of history -> no (too early to judge);
 * - otherwise compare open tasks with what the current rate (done tasks per working day since the
 *   phase started) can finish in the working days left. With no progress at all we only flag it
 *   when even one task per working day could not make it.
 */
export const phasePace = (phase, phaseTasks, now, { phaseStart } = {}) => {
  const tasks = (phaseTasks || []).filter((task) => task.status !== TASK_STATUS.CANCELLED);
  const open = tasks.filter((task) => OPEN_TASK_STATUSES.includes(task.status)).length;
  const done = tasks.filter((task) => DONE_TASK_STATUSES.includes(task.status)).length;
  const result = { open, done, workingDaysLeft: null, elapsedWorkingDays: 0, rate: null, willMiss: false };
  if (!phase?.dueDate || open === 0) return result;
  const due = new Date(phase.dueDate);
  if (now >= due) return { ...result, workingDaysLeft: 0, willMiss: true, reason: "due_date_passed" };
  const start = phaseStart ? new Date(phaseStart) : new Date(phase.createdAt || now);
  const elapsed = workingDaysBetween(start, now);
  const left = workingDaysBetween(now, due);
  result.workingDaysLeft = left;
  result.elapsedWorkingDays = elapsed;
  if (elapsed < 2) return result;
  const rate = done / elapsed;
  result.rate = rate;
  if (rate > 0) {
    result.willMiss = open / rate > left + 0.5;
  } else {
    result.willMiss = open > left;
  }
  if (result.willMiss) result.reason = "pace";
  return result;
};

/** When the phase's work started: the first time one of its tasks was assigned, else when it was created. */
export const phaseStartOf = (phase, phaseTasks, fallback) => {
  const times = (phaseTasks || []).map((task) => toTime(task.lastAssignedAt)).filter(Boolean);
  if (times.length) return new Date(Math.min(...times));
  return phase?.createdAt ? new Date(phase.createdAt) : fallback ? new Date(fallback) : null;
};

/**
 * Silence levels reached since `requestedAt`: "<n>wd" after `firstWorkingDays` working days and "<n>d"
 * after `secondDays` calendar days (defaults 2 and 5: "2wd", "5d").
 */
export const clientSilenceLevel = (
  requestedAt,
  now,
  { firstWorkingDays = CLIENT_SILENT_FIRST_ESCALATION_WORKING_DAYS, secondDays = CLIENT_SILENT_SECOND_ESCALATION_DAYS } = {}
) => {
  if (!requestedAt) return [];
  const levels = [];
  if (workingDaysBetween(requestedAt, now) >= firstWorkingDays) levels.push(`${firstWorkingDays}wd`);
  if (daysBetween(requestedAt, now) >= secondDays) levels.push(`${secondDays}d`);
  return levels;
};

/**
 * Legacy rule (not used by the engine any more, kept for callers): the expert got a reminder and has
 * written nothing since, for at least `silentWorkingDays`. The engine now uses expertSilence below.
 */
export const isFreelancerSilent = ({ lastReminderAt, freelancerLastMessageAt }, now, silentWorkingDays = FREELANCER_SILENT_WORKING_DAYS) => {
  if (!lastReminderAt) return false;
  const reminded = toTime(lastReminderAt);
  const lastMessage = toTime(freelancerLastMessageAt);
  if (lastMessage && lastMessage >= reminded) return false;
  return workingDaysBetween(lastReminderAt, now) >= silentWorkingDays;
};

// ---------------------------------------------------------------------------------------------
// Late work: one decision per project (WS-C)
// ---------------------------------------------------------------------------------------------

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Thu 24 Dec" (IST) for PM texts. */
export const shortDate = (value) => {
  if (!value) return "no date";
  const { weekday, day, month } = istParts(value);
  return `${WEEKDAY_NAMES[weekday]} ${day} ${MONTH_NAMES[month - 1]}`;
};
/** "Thu 24 Dec, 10:00" (IST). */
export const shortDateTime = (value) => {
  if (!value) return "no date";
  const { hour, minute } = istParts(value);
  return `${shortDate(value)}, ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
};

/** Phases whose tasks count for late work: the ones being worked on or waiting for the client. */
export const LATE_WORK_PHASE_STATUSES = Object.freeze([PHASE_STATUS.IN_PROGRESS, PHASE_STATUS.AWAITING_APPROVAL]);
const LATE_STATUS_WORDS = {
  TODO: "not started",
  IN_PROGRESS: "in progress",
  CLAIMED_DONE: "said done, the work link is not checked yet",
  BLOCKED: "on hold",
};
const MAX_LATE_LINES = 15;

/** Signal keys: a task (or phase) with the due date it was late against, so a moved date is new lateness. */
export const lateSignalKey = (kind, id, dueDate) => `${kind}:${id}@${isoKey(dueDate)}`;

/** Open (not finished) task whose due date has passed, by any amount of time. */
export const isTaskPastDue = (task, now) => Boolean(task?.dueDate) && OPEN_TASK_STATUSES.includes(task.status) && toTime(task.dueDate) < toTime(now);

/**
 * Work behind the plan, for what the client is told (never "on track" while any of it is open): every open
 * task past its due date, even by a day, in a phase the client has not approved yet (a client change counts
 * in any phase). Not the threshold of the project manager's late work alert (Rules taskLateDays).
 * → [{ id, title, dueDate, status, waitingOn, phaseId, workingDaysLate }] (oldest due date first)
 */
export const pastDueTasks = ({ phases = [], tasks = [], now }) => {
  const approved = new Set(phases.filter((phase) => phase.status === PHASE_STATUS.APPROVED).map((phase) => phase.id));
  return tasks
    .filter((task) => isTaskPastDue(task, now) && (task.isChangeRequest || !approved.has(task.phaseId)))
    .map((task) => ({
      id: task.id,
      title: task.title,
      dueDate: task.dueDate,
      status: task.status,
      waitingOn: task.waitingOn || null,
      phaseId: task.phaseId,
      workingDaysLate: workingDaysBetween(task.dueDate, now),
    }))
    .sort((a, b) => toTime(a.dueDate) - toTime(b.dueDate));
};

/**
 * What is late in one project now. Tasks: open tasks of IN_PROGRESS / AWAITING_APPROVAL phases whose
 * due date passed at least Rules taskLateDays working days ago. Phases: an IN_PROGRESS phase that will
 * miss its date at the current pace (or whose date passed with open tasks).
 * `keep`: signal keys the project manager was already told about (settings.lateWorkCovered). Such a task
 * stays late while it is open and its due date has not moved, even when its phase was approved meanwhile
 * or Rules taskLateDays went up: a late work decision closes only when the task is done or its date moves.
 * → { tasks: [{ id, title, dueDate, status, waitingOn, phaseId, phaseName, workingDaysLate }],
 *     phases: [{ id, name, dueDate, open, done, workingDaysLeft, elapsedWorkingDays, reason }], keys: [string] }
 */
export const lateWorkSignals = ({ aiProject = null, phases = [], tasks = [], now, rules = {}, keep = [] }) => {
  const limits = escalationThresholds(rules);
  const active = new Map(phases.filter((phase) => LATE_WORK_PHASE_STATUSES.includes(phase.status)).map((phase) => [phase.id, phase]));
  const names = new Map(phases.map((phase) => [phase.id, phase.name]));
  const kept = new Set(Array.isArray(keep) || keep instanceof Set ? [...keep] : []);
  const stillLate = (task) => kept.size > 0 && isTaskPastDue(task, now) && kept.has(lateSignalKey("task", task.id, task.dueDate));
  const lateTasks = tasks
    .filter((task) => (active.has(task.phaseId) && isTaskLate(task, now, limits.taskLateDays)) || stillLate(task))
    .map((task) => ({
      id: task.id,
      title: task.title,
      dueDate: task.dueDate,
      status: task.status,
      waitingOn: task.waitingOn || null,
      phaseId: task.phaseId,
      phaseName: names.get(task.phaseId) || null,
      workingDaysLate: workingDaysBetween(task.dueDate, now),
    }))
    .sort((a, b) => toTime(a.dueDate) - toTime(b.dueDate));
  const latePhases = [];
  for (const phase of phases) {
    if (phase.status !== PHASE_STATUS.IN_PROGRESS) continue;
    const phaseTasks = tasks.filter((task) => task.phaseId === phase.id);
    const pace = phasePace(phase, phaseTasks, now, { phaseStart: phaseStartOf(phase, phaseTasks, aiProject?.startDate) });
    if (!pace.willMiss) continue;
    latePhases.push({
      id: phase.id,
      name: phase.name,
      dueDate: phase.dueDate,
      open: pace.open,
      done: pace.done,
      workingDaysLeft: pace.workingDaysLeft,
      elapsedWorkingDays: pace.elapsedWorkingDays,
      reason: pace.reason,
    });
  }
  const keys = [
    ...lateTasks.map((task) => lateSignalKey("task", task.id, task.dueDate)),
    ...latePhases.map((phase) => lateSignalKey("phase", phase.id, phase.dueDate)),
  ];
  return { tasks: lateTasks, phases: latePhases, keys };
};

/**
 * Round 7 (S2): what an OPEN late work decision lists and stays open for. The signals above decide when a
 * decision opens (running parts, Rules taskLateDays); once open it also keeps every other open task past its
 * due date in a part the client has not approved (pastDueTasks: the rule of the client's update and of the
 * project pages), so it never says "Nothing is late any more" while a task is late. It closes only when each
 * late task is done or its date moved to a day that has not passed.
 * → the signals shape { tasks, phases, keys } (tasks once each, oldest due date first)
 */
export const openLateWork = ({ signals = null, phases = [], tasks = [], now } = {}) => {
  const base = signals || { tasks: [], phases: [], keys: [] };
  const listed = new Set(base.tasks.map((task) => task.id));
  const names = new Map(phases.map((phase) => [phase.id, phase.name]));
  const more = pastDueTasks({ phases, tasks, now })
    .filter((task) => !listed.has(task.id))
    .map((task) => ({ ...task, phaseName: names.get(task.phaseId) || null }));
  if (!more.length) return base;
  const all = [...base.tasks, ...more].sort((a, b) => toTime(a.dueDate) - toTime(b.dueDate));
  return {
    tasks: all,
    phases: base.phases,
    keys: [...all.map((task) => lateSignalKey("task", task.id, task.dueDate)), ...base.phases.map((phase) => lateSignalKey("phase", phase.id, phase.dueDate))],
  };
};

/** The project's one late work decision (WORK_SLIPPING), listing every late task and phase. */
export const lateWorkEscalation = ({ projectTitle, signals, dedupeKey }) => {
  const title = projectTitle || "this project";
  const { tasks = [], phases = [] } = signals || {};
  const lines = [];
  if (tasks.length) {
    lines.push(`${tasks.length === 1 ? "This task is" : `These ${tasks.length} tasks are`} late (counted in working days):`);
    for (const task of tasks.slice(0, MAX_LATE_LINES)) {
      const state =
        task.waitingOn === WAITING_ON.CLIENT
          ? "waiting for the client"
          : task.waitingOn === WAITING_ON.CATALANCE && task.status === TASK_STATUS.CLAIMED_DONE
            ? "reported done, waiting for you to check it in Catalance"
            : task.waitingOn === WAITING_ON.CATALANCE && task.status !== TASK_STATUS.BLOCKED
              ? "the project manager's task"
              : LATE_STATUS_WORDS[task.status] || "open";
      lines.push(`- "${task.title}" was due on ${shortDate(task.dueDate)}, ${plural(task.workingDaysLate, "working day")} ago (${state}).`);
    }
    if (tasks.length > MAX_LATE_LINES) lines.push(`- and ${tasks.length - MAX_LATE_LINES} more.`);
  }
  for (const phase of phases) {
    lines.push(
      phase.reason === "due_date_passed"
        ? `"${phase.name}" was due on ${shortDate(phase.dueDate)} and ${plural(phase.open, "task")} ${phase.open === 1 ? "is" : "are"} still open.`
        : `"${phase.name}" may miss its date (${shortDate(phase.dueDate)}): ${plural(phase.open, "task")} still open, ${plural(phase.workingDaysLeft, "working day")} left, ${phase.done} done in ${plural(phase.elapsedWorkingDays, "working day")}.`
    );
  }
  const first = phases[0];
  return {
    type: ESCALATION_TYPE.WORK_SLIPPING,
    dedupeKey,
    title: tasks.length ? `Work is late on ${title} (${plural(tasks.length, "task")})` : `"${first?.name || "A part"}" may miss its date on ${title}`,
    whatHappened: lines.join("\n") || "Work on this project is late.",
    triedSoFar: "Kept the late tasks at the top of the expert's daily list.",
    decisionNeeded:
      "Choose what to do: move the date, tell the client, message or call the expert, or replace the expert. This closes by itself when nothing is late any more.",
    relatedTaskId: tasks.length === 1 ? tasks[0].id : null,
    relatedPhaseId: tasks[0]?.phaseId || first?.id || null,
  };
};

// ---------------------------------------------------------------------------------------------
// Silent expert: same evening, firm reminder, takeover (WS-C)
// ---------------------------------------------------------------------------------------------

/**
 * When the expert's silence started: the first task message they have not answered. Call after each
 * run with the project's settings; returns the value to keep in settings.expertSilentSince (ISO or null).
 * The clock starts at a daily task message and stops when the expert writes anything; reminders never
 * reset it (so a reminder can no longer hide a silence).
 */
export const nextExpertSilentSince = (settings = {}) => {
  const sentAt = toTime(settings?.lastDailyTasks?.sentAt);
  const lastMessage = toTime(settings?.freelancerLastMessageAt);
  if (!sentAt || (lastMessage && lastMessage >= sentAt)) return null; // answered the latest task message
  const since = toTime(settings?.expertSilentSince);
  if (since && !(lastMessage && lastMessage >= since) && since <= sentAt) return new Date(since).toISOString();
  return new Date(sentAt).toISOString();
};

/**
 * The silence bookkeeping to keep after a run: { expertSilentSince, expertTasksSent }. A second morning
 * run on the same day (a forced run, the Test lab) rewrites lastDailyTasks.sentAt; expertTasksSent keeps
 * the first send of that day, so an expert who answered the first message is not counted as silent.
 */
export const trackExpertSilence = (settings = {}) => {
  const daily = settings?.lastDailyTasks;
  if (!daily?.sentAt) return { expertSilentSince: nextExpertSilentSince(settings), expertTasksSent: null };
  const seen = settings?.expertTasksSent;
  const firstAt =
    seen?.dateKey && seen.dateKey === daily.dateKey && seen.at && toTime(seen.at) <= toTime(daily.sentAt) ? new Date(seen.at).toISOString() : new Date(daily.sentAt).toISOString();
  return {
    expertSilentSince: nextExpertSilentSince({ ...settings, lastDailyTasks: { ...daily, sentAt: firstAt } }),
    expertTasksSent: { dateKey: daily.dateKey || istDateKey(firstAt), at: firstAt },
  };
};

/**
 * The first alert time for a silence that started at `since`: the evening hour of that day (Rules
 * silentEscalationHour, 19:00) when the tasks went out before the afternoon reminder hour; otherwise the
 * evening hour of the next working day (the expert first gets a full afternoon).
 */
export const silenceAlertAt = (since, rules = {}) => {
  const limits = escalationThresholds(rules);
  const start = new Date(since);
  if (start < atIst(start, limits.followupHour) && isWorkingDay(start)) return atIst(start, limits.silentEscalationHour);
  return atIst(addWorkingDays(atIst(start, 12), 1), limits.silentEscalationHour);
};

/**
 * Where a silence is on its ladder. → null when the expert is not silent, else
 * { since, sinceKey, hours, alertAt, alert, firm, takeover } (booleans: due now).
 */
export const expertSilence = ({ settings = {}, now, rules = {} }) => {
  const since = settings?.expertSilentSince;
  if (!since) return null;
  const limits = escalationThresholds(rules);
  const hours = workingDayHoursBetween(since, now);
  const alertAt = silenceAlertAt(since, rules);
  return {
    since: new Date(since).toISOString(),
    sinceKey: istDateKey(since),
    hours,
    alertAt: alertAt.toISOString(),
    alert: new Date(now) >= alertAt,
    firm: hours >= limits.expertFirmReminderHours,
    takeover: hours >= limits.expertTakeoverHours,
    firmHours: limits.expertFirmReminderHours,
    takeoverHours: limits.expertTakeoverHours,
  };
};

/** Same evening alert: the expert has not answered the day's tasks (one per silence). */
export const freelancerSilentEscalation = ({ projectTitle, silence, reminded = false }) => {
  const title = projectTitle || "this project";
  return {
    type: ESCALATION_TYPE.FREELANCER_SILENT,
    // A new prefix: older alerts used freelancer-silent:<reminder date>, so keys never collide.
    dedupeKey: `expert-silent:${silence.sinceKey}`,
    title: `Expert has not replied on ${title}`,
    whatHappened: `The expert has not replied to the tasks sent on ${shortDateTime(silence.since)}${reminded ? " or to the afternoon reminder" : ""} and has written nothing since.`,
    triedSoFar: `Sent the day's tasks${reminded ? " and the afternoon reminder" : ""}.`,
    decisionNeeded: `Please call or message the expert today. If they cannot go on, replace the expert. Move the due dates or tell the client if the work will be late. Without a reply the AI sends a firm reminder after ${silence.firmHours} hours and asks you to take over after ${silence.takeoverHours} hours (Sundays not counted).`,
  };
};

/** 72 hours of silence: the human project manager takes over (or replaces the expert). */
export const expertTakeoverEscalation = ({ projectTitle, silence }) => {
  const title = projectTitle || "this project";
  const hours = Math.floor(silence.hours);
  return {
    type: ESCALATION_TYPE.EXPERT_TAKEOVER,
    dedupeKey: `expert-takeover:${silence.sinceKey}`,
    title: `Expert silent for ${hours} hours on ${title}: please take over`,
    whatHappened: `The expert has written nothing since the tasks sent on ${shortDateTime(silence.since)} (${hours} hours, Sundays not counted).`,
    triedSoFar: "Sent the daily tasks, the afternoon reminders and a firm reminder. The client gets a short note that the project is being looked after, without blaming anyone.",
    decisionNeeded: "Please take over: call the expert, fix the issue or replace the expert, and move the dates if needed.",
  };
};

/** The note the project manager gets with the firm reminder (no decision of its own). */
export const firmReminderNote = ({ projectTitle, silence }) => {
  const title = projectTitle || "this project";
  return {
    subject: `[Catalance AI PM] Expert still silent on ${title}`,
    body: [
      `Project: ${title}`,
      `The expert has not replied for ${Math.floor(silence.hours)} hours (since ${shortDateTime(silence.since)}, Sundays not counted).`,
      "The AI sent them a firm reminder.",
      `If there is still no reply after ${silence.takeoverHours} hours, you will be asked to take over.`,
    ].join("\n"),
  };
};

/**
 * All state-based escalations due now for one project. `state` = { aiProject, project: { title },
 * phases, tasks, settings, now, rules? }. `settings` is the project's own bookkeeping (lastReminderAt...),
 * `rules` the AI PM Control settings (thresholds). Returns specs; dedupe keys make repeated checks harmless.
 * Only the client silence rules live here; late work and the silent expert are grouped and kept one at a
 * time by decisions.js (lateWorkSignals, expertSilence above).
 */
export const evaluateEscalations = ({ phases = [], tasks = [], now, project, rules = {} }) => {
  const out = [];
  const title = project?.title || "this project";
  const limits = escalationThresholds(rules);
  const silence = { firstWorkingDays: limits.clientSilentWorkingDays, secondDays: limits.clientSilentSecondDays };

  for (const phase of phases) {
    // Client silent on a phase approval.
    if (phase.status === PHASE_STATUS.AWAITING_APPROVAL && phase.approvalRequestedAt) {
      for (const level of clientSilenceLevel(phase.approvalRequestedAt, now, silence)) {
        out.push({
          type: ESCALATION_TYPE.CLIENT_SILENT,
          dedupeKey: `client-silent:phase:${phase.id}:${level}:${isoKey(phase.approvalRequestedAt)}`,
          title: `Client has not approved "${phase.name}" on ${title}`,
          whatHappened: `The AI asked the client to approve "${phase.name}" on ${istDateKey(phase.approvalRequestedAt)} and there is no answer yet (${levelWords(level)}). The phase stays unapproved.`,
          triedSoFar: "Sent the approval request with the links, and one reminder.",
          decisionNeeded: "Please contact the client. The phase will not be approved without them.",
          relatedPhaseId: phase.id,
        });
      }
    }
  }

  // Client silent on a single verified task.
  for (const task of tasks) {
    if (task.status !== TASK_STATUS.VERIFIED || task.waitingOn !== WAITING_ON.CLIENT || !task.verifiedAt) continue;
    const phase = phases.find((item) => item.id === task.phaseId);
    if (phase?.status === PHASE_STATUS.AWAITING_APPROVAL) continue; // covered by the phase rule
    for (const level of clientSilenceLevel(task.verifiedAt, now, silence)) {
      out.push({
        type: ESCALATION_TYPE.CLIENT_SILENT,
        dedupeKey: `client-silent:task:${task.id}:${level}:${isoKey(task.verifiedAt)}`,
        title: `Client has not reviewed "${task.title}" on ${title}`,
        whatHappened: `The work was checked on ${istDateKey(task.verifiedAt)} and sent to the client for approval; no answer yet (${levelWords(level)}). It stays pending.`,
        triedSoFar: "Sent the approval request with the link, and one reminder.",
        decisionNeeded: "Please contact the client.",
        relatedTaskId: task.id,
        relatedPhaseId: task.phaseId,
      });
    }
  }

  return out;
};

// ---------------------------------------------------------------------------------------------
// Message rules (from tagged chat messages)
// ---------------------------------------------------------------------------------------------

export const moneyEscalation = ({ projectTitle, message }) => ({
  type: ESCALATION_TYPE.MONEY,
  dedupeKey: `money:${message.id}`,
  title: `Money question on ${projectTitle}`,
  whatHappened: `${roleWord(message.senderRole)} wrote about payment, price, refund or cancelling: "${safeQuote(message.content)}"`,
  triedSoFar: "The AI did not answer. Money questions are only handled by Catalance.",
  decisionNeeded: "Please reply to them yourself.",
  sourceMessageId: message.id,
});

export const scopeEscalation = ({ projectTitle, message, summary, unsure = false }) => ({
  type: ESCALATION_TYPE.SCOPE_CHANGE,
  dedupeKey: `scope:${message.id}`,
  title: `Client asked for something outside the plan on ${projectTitle}`,
  whatHappened: unsure
    // The client's own words (not the AI's summary of them), so the PM decides on what was really asked.
    ? `The client asked for something new: "${safeQuote(message.content || summary)}". It may not be in the approved proposal, and the AI could not check this on its own.`
    : `The client asked: "${safeQuote(message.content || summary)}". This is not in the approved proposal.`,
  triedSoFar: "The AI did not create a task and did not promise anything.",
  decisionNeeded: "Is this a new paid request, or should it be added to the plan? The AI will not change the scope on its own.",
  sourceMessageId: message.id,
});

export const qualityEscalation = ({ projectTitle, message, task, reason }) => ({
  type: ESCALATION_TYPE.QUALITY,
  dedupeKey: `quality:${task ? `${task.id}:` : ""}${message.id}`,
  title: `Quality complaint on ${projectTitle}`,
  whatHappened:
    reason === "rejected_twice" && task
      ? `The client rejected "${task.title}" again (${task.rejectionCount} times): "${safeQuote(message.content)}"`
      : `The client is unhappy with the quality${task ? ` of "${task.title}"` : ""}: "${safeQuote(message.content)}"`,
  triedSoFar: "Recorded the feedback for the expert.",
  decisionNeeded: "Please review the work and talk to the client and the expert. Should the expert get support or a different approach?",
  sourceMessageId: message.id,
  relatedTaskId: task?.id || null,
  relatedPhaseId: task?.phaseId || null,
});

/** One change request more than the included rounds (`maxRounds`, default 3: the "4th" request). */
export const fourthRevisionEscalation = ({ projectTitle, message, phase, summary, maxRounds = MAX_REVISION_ROUNDS }) => ({
  type: ESCALATION_TYPE.FOURTH_REVISION,
  dedupeKey: `fourth-revision:${phase.id}:${message.id}`,
  title: `${ordinal(maxRounds + 1)} change request on "${phase.name}" (${projectTitle})`,
  whatHappened: `The client asked for another change: "${safeQuote(summary || message.content)}". "${phase.name}" already had ${phase.revisionRounds} change rounds (${maxRounds} ${maxRounds === 1 ? "is" : "are"} included).`,
  triedSoFar: "The AI did not create a task for this change.",
  decisionNeeded: "Approve an extra change round (the AI then adds the task), or reply to the client yourself.",
  sourceMessageId: message.id,
  relatedPhaseId: phase.id,
});

export const unclearEscalation = ({ projectTitle, message, reason, dedupeKey }) => ({
  type: ESCALATION_TYPE.UNCLEAR,
  dedupeKey: dedupeKey || `unclear:${message?.id || "state"}`,
  title: `Needs a human look on ${projectTitle}`,
  whatHappened: message
    ? `${roleWord(message.senderRole)} wrote: "${safeQuote(message.content)}". ${reason}`
    : reason,
  triedSoFar: "The AI did not act on it because it was not sure.",
  decisionNeeded: "Please check and reply, or tell the AI what to do.",
  sourceMessageId: message?.id || null,
});

export const couldNotOpenEscalation = ({ projectTitle, task, link, note }) => ({
  type: ESCALATION_TYPE.UNCLEAR,
  dedupeKey: `could-not-open:${task.id}:${link}`,
  title: `Could not open the work link on ${projectTitle}`,
  whatHappened: `The expert said "${task.title}" is done and shared ${link}, but the AI could not open it (${safeQuote(note || "no details")}).`,
  triedSoFar: "Tried to open the link. The task stays as 'claimed done', not verified.",
  decisionNeeded: "Please open the link yourself and check the work, or ask the expert for a public link.",
  relatedTaskId: task.id,
  relatedPhaseId: task.phaseId,
});

export const blockerEscalation = ({ projectTitle, message, task }) => ({
  type: ESCALATION_TYPE.OTHER,
  dedupeKey: `blocker:${message.id}`,
  title: `Work is blocked on ${projectTitle}`,
  whatHappened: `${roleWord(message.senderRole)} says the work is blocked${task ? ` on "${task.title}"` : ""}: "${safeQuote(message.content)}"`,
  triedSoFar: "Marked the task as on hold.",
  decisionNeeded: "Please help remove the blocker (for example get access or content from the client).",
  sourceMessageId: message.id,
  relatedTaskId: task?.id || null,
  relatedPhaseId: task?.phaseId || null,
});

export const overdueAnswerEscalation = ({ projectTitle, tag, hours = ANSWER_SLA_WORKING_HOURS }) => ({
  type: ESCALATION_TYPE.UNCLEAR,
  dedupeKey: `answer-overdue:${tag.id}`,
  title: `Question not answered in ${plural(hours, "working hour")} on ${projectTitle}`,
  whatHappened: `${roleWord(tag.senderRole)} asked: "${safeQuote(tag.summary)}" and it has no answer yet.`,
  triedSoFar: "The AI could not answer it from the project details.",
  decisionNeeded: "Please reply to them.",
  sourceMessageId: tag.messageRef,
});

export const phaseReadyEscalation = ({ projectTitle, phase }) => ({
  type: ESCALATION_TYPE.PHASE_READY,
  dedupeKey: `phase-ready:${phase.id}`,
  title: `Client approved "${phase.name}" on ${projectTitle}`,
  whatHappened: `The client approved "${phase.name}" in the chat. All its tasks were checked by the AI.`,
  triedSoFar: "Marked the phase as approved by the client. The AI did not mark anything in the payment plan.",
  decisionNeeded: "Please confirm the phase in Catalance (payment step). Approve this to confirm it now.",
  relatedPhaseId: phase.id,
});

/** Parses a PM instruction into the safe actions the engine may do on its own. */
export const parseInstruction = (instruction) => {
  const text = String(instruction || "").toLowerCase();
  return {
    resume: /\b(resume|restart|continue|start again)\b/.test(text),
    pause: /\b(pause|hold|stop sending)\b/.test(text) && !/\b(resume|restart|continue)\b/.test(text),
    handBack: /\bhand ?back\b/.test(text),
  };
};
