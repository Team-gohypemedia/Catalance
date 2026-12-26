// Escalation rules for the AI project manager (see CONTRACTS.md section D and "Rules").
// Pure functions: they look at a project's state and the time and return escalation specs
// ({ type, dedupeKey, title, whatHappened, triedSoFar, decisionNeeded, relatedTaskId?, relatedPhaseId?,
// sourceMessageId? }). The engine stores them (one per dedupeKey per project) and tells the human PM.
// Nothing here changes state, sends anything or reads money.
//
// Thresholds come from AI PM Control → Rules (the engine passes its resolved settings as `rules`:
// clientSilentWorkingDays, clientSilentSecondDays, expertSilentWorkingDays, taskLateDays,
// answerSlaWorkingHours, maxRevisionRounds). Missing values fall back to the constants, so the texts and
// dedupe keys are exactly the old ones with the default rules.

import {
  ANSWER_SLA_WORKING_HOURS,
  CLIENT_SILENT_FIRST_ESCALATION_WORKING_DAYS,
  CLIENT_SILENT_SECOND_ESCALATION_DAYS,
  ESCALATION_TYPE,
  FREELANCER_SILENT_WORKING_DAYS,
  MAX_REVISION_ROUNDS,
  OPEN_TASK_STATUSES,
  PHASE_STATUS,
  TASK_LATE_ESCALATION_DAYS,
  TASK_STATUS,
  WAITING_ON,
} from "./constants.js";
import { daysBetween, istDateKey, workingDaysBetween } from "./clock.js";

const DONE_TASK_STATUSES = [TASK_STATUS.VERIFIED, TASK_STATUS.APPROVED, TASK_STATUS.COMPLETED];

const toTime = (value) => (value ? new Date(value).getTime() : null);
const isoKey = (value) => (value ? new Date(value).toISOString() : "none");

const positive = (value, fallback) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback);

/** The thresholds to use: rules values when given (AI PM Control), else the constants. */
export const escalationThresholds = (rules = {}) => {
  const source = rules || {};
  return {
    clientSilentWorkingDays: positive(source.clientSilentWorkingDays, CLIENT_SILENT_FIRST_ESCALATION_WORKING_DAYS),
    clientSilentSecondDays: positive(source.clientSilentSecondDays, CLIENT_SILENT_SECOND_ESCALATION_DAYS),
    expertSilentWorkingDays: positive(source.expertSilentWorkingDays, FREELANCER_SILENT_WORKING_DAYS),
    taskLateDays: positive(source.taskLateDays, TASK_LATE_ESCALATION_DAYS),
    answerSlaWorkingHours: positive(source.answerSlaWorkingHours, ANSWER_SLA_WORKING_HOURS),
    maxRevisionRounds: positive(source.maxRevisionRounds, MAX_REVISION_ROUNDS),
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

/** Open (not finished) task whose due date passed at least `lateDays` (default TASK_LATE_ESCALATION_DAYS) ago. */
export const isTaskLate = (task, now, lateDays = TASK_LATE_ESCALATION_DAYS) =>
  Boolean(task?.dueDate) &&
  OPEN_TASK_STATUSES.includes(task.status) &&
  daysBetween(task.dueDate, now) >= lateDays;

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

/** Freelancer got a reminder and has written nothing since, for at least `silentWorkingDays` (default 1). */
export const isFreelancerSilent = ({ lastReminderAt, freelancerLastMessageAt }, now, silentWorkingDays = FREELANCER_SILENT_WORKING_DAYS) => {
  if (!lastReminderAt) return false;
  const reminded = toTime(lastReminderAt);
  const lastMessage = toTime(freelancerLastMessageAt);
  if (lastMessage && lastMessage >= reminded) return false;
  return workingDaysBetween(lastReminderAt, now) >= silentWorkingDays;
};

/**
 * All state-based escalations due now for one project. `state` = { aiProject, project: { title },
 * phases, tasks, settings, now, rules? }. `settings` is the project's own bookkeeping (lastReminderAt...),
 * `rules` the AI PM Control settings (thresholds). Returns specs; dedupe keys make repeated checks harmless.
 */
export const evaluateEscalations = ({ aiProject, project, phases = [], tasks = [], settings = {}, now, rules = {} }) => {
  const out = [];
  const title = project?.title || "this project";
  const limits = escalationThresholds(rules);
  const silence = { firstWorkingDays: limits.clientSilentWorkingDays, secondDays: limits.clientSilentSecondDays };
  const expertDays = limits.expertSilentWorkingDays;

  // Freelancer silent a working day after the reminder.
  if (isFreelancerSilent(settings, now, expertDays)) {
    out.push({
      type: ESCALATION_TYPE.FREELANCER_SILENT,
      dedupeKey: `freelancer-silent:${istDateKey(settings.lastReminderAt)}`,
      title: `Expert has not replied on ${title}`,
      whatHappened: `The expert did not reply to today's tasks and has written nothing for at least ${expertDays === 1 ? "one working day" : plural(expertDays, "working day")} after the reminder (${istDateKey(settings.lastReminderAt)}).`,
      triedSoFar: "Sent the daily task message and one reminder in the project chat, WhatsApp and email.",
      decisionNeeded: "Please call or message the expert. Should the AI keep sending tasks, or pause the project?",
    });
  }

  // Tasks two days late.
  for (const task of tasks) {
    if (!isTaskLate(task, now, limits.taskLateDays)) continue;
    out.push({
      type: ESCALATION_TYPE.WORK_SLIPPING,
      dedupeKey: `late:${task.id}`,
      title: `Task is ${Math.floor(daysBetween(task.dueDate, now))} days late on ${title}`,
      whatHappened: `"${task.title}" was due on ${istDateKey(task.dueDate)} and is still not done (status: ${task.status}).`,
      triedSoFar: `Kept it at the top of the daily task list${task.carriedOverCount ? ` (carried over ${task.carriedOverCount} times)` : ""}.`,
      decisionNeeded: "Do you want to talk to the expert, change the due date, or tell the client about a delay?",
      relatedTaskId: task.id,
      relatedPhaseId: task.phaseId,
    });
  }

  for (const phase of phases) {
    const phaseTasks = tasks.filter((task) => task.phaseId === phase.id);

    // Phase pace.
    if (phase.status === PHASE_STATUS.IN_PROGRESS) {
      const pace = phasePace(phase, phaseTasks, now, { phaseStart: phaseStartOf(phase, phaseTasks, aiProject?.startDate) });
      if (pace.willMiss) {
        out.push({
          type: ESCALATION_TYPE.WORK_SLIPPING,
          dedupeKey: `pace:${phase.id}:${istDateKey(phase.dueDate)}`,
          title: `"${phase.name}" may miss its date on ${title}`,
          whatHappened:
            pace.reason === "due_date_passed"
              ? `The phase was due on ${istDateKey(phase.dueDate)} and ${pace.open} task(s) are still open.`
              : `${pace.open} task(s) are still open, ${pace.workingDaysLeft} working day(s) are left before ${istDateKey(phase.dueDate)}, and at the current pace (${pace.done} done in ${pace.elapsedWorkingDays} working days) it will not be finished in time.`,
          triedSoFar: "Sent the open tasks every working morning in order of priority.",
          decisionNeeded: "Should the due date move, should the client be told, or do you want to talk to the expert?",
          relatedPhaseId: phase.id,
        });
      }
    }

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
    ? `The client asked for something new: "${safeQuote(summary || message.content)}". It may not be in the approved proposal, and the AI could not check this on its own.`
    : `The client asked: "${safeQuote(summary || message.content)}". This is not in the approved proposal.`,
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
