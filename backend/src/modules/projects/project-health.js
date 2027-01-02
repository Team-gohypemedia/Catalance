// The shared "project health" of a PM project: one status, who the project waits on, one merged task list
// (progress, late tasks), the open issues and the silent flag. The PM home, the Overview, the projects
// list, the project and AI pages and the silent-project alerts all read it, so their numbers match.
//
// The agreed rules (round 3, 31 Dec 2026):
//   - PAUSED and FINISHED keep those statuses (Project.status PAUSED / COMPLETED).
//   - STUCK: the party we wait on has not replied for 48 hours, or an approval has waited 48 hours.
//   - Silent (counts as STUCK): waiting on the client and the client quiet for 7 days, or waiting on the
//     expert and the expert quiet for 2 days.
//   - LATE: an open task is past its due date. ON_TRACK: neither.
//   - Who we wait on: a task not done waits on its lead role (the SOP task's assignedRole, else the default
//     in src/shared/lib/sop-task-roles.js, today the expert); a task done but not checked waits on the client; an
//     open AI decision or a part waiting for the PM's confirmation waits on the PM.
//     round 7 (S1): which party the project waits on is src/shared/lib/project-attention.js pickBlocker, the
//     one rule of Home, the Overview and the Work plan: the current part (the first with open work) waits on
//     the client (its approval, payment, a client step or input), else the expert, else the PM. Within that
//     party the oldest item, late items first, gives the wait.
//   - Tasks: the SOP tasks (customSop, else the service template) with done / checked from
//     Project.completedTasks / verifiedTasks, merged with the AI's AiPmTask rows when the AI runs on the
//     project (done when either says so). The merge rule is agent A's mergeTaskState (ai-pm/task-sync.js),
//     the same one the AI PM engine syncs with. Progress = done / total over the SOP tasks, the list the
//     project page shows; the AI's own extra tasks (client changes, tasks a PM added) are open work (who we
//     wait on, late) but not in the count.
//   - Open issues = unresolved disputes + open AI decisions. Drafts = AI outbox rows in DRAFT only.
//
// Choices made where the data is thin (see the tests):
//   - "Quiet since" = the later of when the open item started waiting and the party's last activity
//     (chat messages by account id, task notices, client approvals). An approval with a known start keeps
//     its own clock: chatting does not reset it.
//   - A task's start is rarely stored. A task not done starts when the task before it in the plan was
//     done (when known), else when the work started (expert hired / AI started). A finished task waits for
//     its check from when it was done (AI times, or the "Task Completed" notice), else from the start.
//   - DRAFT and OPEN projects are proposals (project-lifecycle.js), not running: ON_TRACK, waiting on
//     nobody. A running project with no hired expert waits on the PM for the expert's tasks.
//   - AI task statuses (task-sync.js): VERIFIED, APPROVED and COMPLETED are done, COMPLETED is checked (the
//     client approved); a task reported done (CLAIMED_DONE) or BLOCKED waits on whoever the AI says. A done
//     task the client asked to change waits on the expert. A cancelled AI task waits on nobody.
//   - Due dates written as a day ("2027-01-20") are 6 pm India time that day, like the AI plan's.

import { SENDER_KIND, resolveChatSenderKind } from "../../lib/chat-sender-kind.js";
import { atIst, istDateKey } from "../ai-pm/clock.js";
import { mergeTaskState, taskKeySet } from "../ai-pm/task-sync.js";
import { phaseLeadRole as sharedPhaseLeadRole, projectSop as sharedProjectSop, sopTaskLeadRole } from "../ai-pm/task-roles.js";
import { pickBlocker } from "../../../../src/shared/lib/project-attention.js"; // round 7 (S1)

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const STUCK_AFTER_HOURS = 48;
export const SILENT_AFTER_DAYS = Object.freeze({ CLIENT: 7, EXPERT: 2 });
export const HEALTH_STATUS = Object.freeze({
  STUCK: "STUCK",
  LATE: "LATE",
  ON_TRACK: "ON_TRACK",
  PAUSED: "PAUSED",
  FINISHED: "FINISHED",
});
export const PARTY = Object.freeze({ CLIENT: "CLIENT", EXPERT: "EXPERT", PM: "PM", NONE: "NONE" });
/** Paid projects with work going on (project-lifecycle.js). DRAFT / OPEN are proposals. */
export const RUNNING_PROJECT_STATUSES = Object.freeze(["IN_PROGRESS", "AWAITING_PAYMENT"]);
const NOT_STARTED_STATUSES = new Set(["DRAFT", "OPEN"]);
// Items whose own start counts even when the party is active elsewhere ("an approval pending 48 hours").
const APPROVAL_KINDS = new Set(["check", "approval", "payment", "decision", "confirm"]);
// Notices project.controller.js sends when the expert ticks a task done or the client checks one.
export const TASK_NOTICE_TYPES = Object.freeze(["task_completed", "task_verified", "task_unverified"]);
const LATE_LIST_LIMIT = 5;
const STATUS_RANK = Object.freeze({ STUCK: 0, LATE: 1, ON_TRACK: 2, PAUSED: 3, FINISHED: 4 });

const upper = (value) => String(value ?? "").trim().toUpperCase();
const text = (value) => String(value ?? "").trim();
const idOf = (value) => (value === null || value === undefined || value === "" ? null : String(value));
const asArray = (value) => (Array.isArray(value) ? value : []);
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const titleKey = (value) => text(value).toLowerCase().replace(/\s+/g, " ");

const toDate = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};
const latest = (...values) =>
  values.map(toDate).reduce((best, date) => (date && (!best || date > best) ? date : best), null);
const iso = (value) => toDate(value)?.toISOString() ?? null;
const timeOr = (value, fallback) => toDate(value)?.getTime() ?? fallback;

const dayText = (value) =>
  toDate(value)?.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) || "";
const daysText = (days) => (days < 1 ? "less than a day" : plural(days, "day"));

// ---- dates ---------------------------------------------------------------------------------------------

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_WORD = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i;
const UNIT_DAYS = Object.freeze({ day: 1, week: 7, month: 30 });

const DUE_HOUR = 18; // a day's due time, like the AI plan (task-sync.js): 6 pm India time

/**
 * A due date: a Date, an ISO date-time, or "YYYY-MM-DD" (the SOP editor's date inputs) read as 6 pm India
 * time that day. Anything else (free text) is no date.
 */
export const parseDueDate = (value) => {
  if (value instanceof Date) return toDate(value);
  const raw = text(value);
  if (DATE_ONLY.test(raw)) return toDate(atIst(raw, DUE_HOUR));
  if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) return toDate(raw);
  return null;
};

/** True when the due date's IST day is before today's IST day. */
export const isPastDue = (dueDate, now = new Date()) => {
  const due = parseDueDate(dueDate);
  return Boolean(due) && istDateKey(now) > istDateKey(due);
};

/**
 * The end date in Project.timeline, free text the PM types: "2027-02-15", "by 15 Feb 2027", or a length
 * ("6 weeks", "2-3 months") counted from `startedAt`. Null when it cannot be read.
 */
export const parseTimelineEnd = (timeline, startedAt = null) => {
  const raw = text(timeline);
  if (!raw) return null;
  const direct = parseDueDate(raw);
  if (direct) return direct;
  const cleaned = raw.replace(/^(by|before|till|until|deadline|due)\b\s*:?\s*/i, "").trim();
  if (/\b\d{4}\b/.test(cleaned) && MONTH_WORD.test(cleaned)) {
    const parsed = toDate(cleaned);
    if (parsed) {
      const key = `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
      return parseDueDate(key);
    }
  }
  const length = cleaned.match(/(\d+(?:\.\d+)?)(?:\s*(?:-|–|to)\s*(\d+(?:\.\d+)?))?\s*(day|week|month)s?\b/i);
  const start = toDate(startedAt);
  if (length && start) {
    const days = Number(length[2] ?? length[1]) * UNIT_DAYS[length[3].toLowerCase()];
    if (days > 0 && days <= 3650) return new Date(start.getTime() + Math.round(days) * DAY_MS);
  }
  return null;
};

// ---- the SOP and the merged task list ------------------------------------------------------------------

// The SOP, the task keys and the lead roles are agent A's (ai-pm/task-roles.js, ai-pm/task-sync.js), so
// the AI PM engine and every PM page read a task the same way.

/** The project's work plan: its own customSop, else the service template from the title. */
export const projectSop = (project = {}) => sharedProjectSop(project);

/** Project.completedTasks / verifiedTasks (an array or a JSON string) as a Set of "<phase>-<task>" keys. */
export const toTaskKeySet = (value) => taskKeySet(value);

/** The role of a task with no assignedRole, the same as the PM project page (src/shared/lib/sop-task-roles.js). */
export const phaseLeadRole = (phaseId) => sharedPhaseLeadRole(phaseId);

/** Who leads an SOP task: its assignedRole (CLIENT / FREELANCER / PROJECT_MANAGER), else the phase rule. */
export const taskLeadRole = (task = {}) => sopTaskLeadRole(task);

/** When an AI task was done, from its own timestamps. */
const aiDoneAt = (aiTask) => {
  const status = upper(aiTask?.status);
  if (status === "COMPLETED") return latest(aiTask.completedAt) || latest(aiTask.clientApprovedAt) || toDate(aiTask.updatedAt);
  if (status === "APPROVED") return toDate(aiTask.clientApprovedAt) || toDate(aiTask.updatedAt);
  if (status === "VERIFIED") return toDate(aiTask.verifiedAt) || toDate(aiTask.updatedAt);
  if (status === "CLAIMED_DONE") return toDate(aiTask.updatedAt);
  return null;
};

/**
 * The one task list of a project, in plan order:
 * [{ key, title, phaseId, position, role, waitingOn, done, verified, cancelled, held, extra, dueDate, doneAt,
 *    createdAt, updatedAt, source }].
 * done / verified / cancelled / waitingOn are agent A's rule (mergeTaskState in ai-pm/task-sync.js). SOP
 * tasks come first within each phase; the AI's tasks that are no SOP step (change requests, added tasks)
 * follow, with extra: true (not counted in progress, like the project page).
 * Due date: the AI task's, else the SOP task's date, else its part's deadline (AI part, then SOP part).
 *
 * @param taskDoneAt  { [task title, lower case]: Date } when the expert ticked an SOP task done (notices)
 */
export const mergeTaskLists = ({ sop, completedTasks, verifiedTasks, aiTasks = [], aiPhases = [], taskDoneAt = {} } = {}) => {
  const phases = asArray(sop?.phases);
  const sopTasks = asArray(sop?.tasks).filter((task) => task && task.id !== undefined && task.id !== null);
  const phaseRank = new Map(phases.map((phase, index) => [text(phase?.id), index]));
  const sopPhaseDue = new Map(phases.map((phase) => [text(phase?.id), parseDueDate(phase?.timeline)]));
  const sopByKey = new Map(sopTasks.map((task, index) => [`${task.phase}-${task.id}`, { task, index }]));
  const verified = toTaskKeySet(verifiedTasks);
  const aiRows = asArray(aiTasks).filter(Boolean);
  const aiById = new Map(aiRows.map((task) => [task.id, task]));
  const aiPhaseById = new Map(asArray(aiPhases).map((phase) => [phase?.id, phase]));
  const merged = mergeTaskState({
    project: { completedTasks, verifiedTasks },
    sop: { phases, tasks: sopTasks },
    aiTasks: aiRows,
    includeExtra: true,
  });

  const rows = merged.map((row, index) => {
    const ai = row.aiTaskId ? aiById.get(row.aiTaskId) || null : null;
    const shared = {
      title: text(row.title) || "Task",
      waitingOn: row.waitingOn,
      done: Boolean(row.done),
      verified: Boolean(row.verified),
      cancelled: Boolean(row.cancelled),
      held: Boolean(row.held),
      extra: Boolean(row.extra),
      createdAt: toDate(ai?.createdAt),
      updatedAt: toDate(ai?.updatedAt),
    };
    if (!row.extra) {
      const { task = {}, index: sopIndex = index } = sopByKey.get(row.key) || {};
      const phaseId = text(row.phase);
      const aiPhase = ai ? aiPhaseById.get(ai.phaseId) : null;
      return {
        ...shared,
        rank: [phaseRank.get(phaseId) ?? phases.length, 0, sopIndex],
        key: row.key,
        phaseId,
        role: row.role || phaseLeadRole(phaseId),
        dueDate:
          toDate(row.dueDate) || parseDueDate(task.timeline) || parseDueDate(aiPhase?.dueDate) || sopPhaseDue.get(phaseId) || null,
        doneAt: shared.done
          ? aiDoneAt(ai) || toDate(taskDoneAt?.[titleKey(task.title)]) || (verified.has(row.key) ? toDate(task.approvedByPmAt) : null)
          : null,
        source: ai ? "SOP+AI" : "SOP",
      };
    }
    const phase = aiPhaseById.get(ai?.phaseId) || null;
    const phaseId = text(phase?.sopPhaseId);
    return {
      ...shared,
      rank: [phaseRank.get(phaseId) ?? phases.length + Number(phase?.order || 0), 1, Number(ai?.order || 0), index],
      key: `ai:${row.aiTaskId}`,
      phaseId,
      role: row.role || (row.waitingOn !== PARTY.NONE ? row.waitingOn : null) || phaseLeadRole(phaseId),
      dueDate: toDate(row.dueDate) || parseDueDate(phase?.dueDate) || null,
      doneAt: shared.done ? aiDoneAt(ai) : null,
      source: "AI",
    };
  });

  const compareRank = (left, right) => {
    for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
      const diff = (left[i] ?? 0) - (right[i] ?? 0);
      if (diff) return diff;
    }
    return 0;
  };
  return rows
    .sort((left, right) => compareRank(left.rank, right.rank))
    .map(({ rank: _rank, ...row }, position) => ({ ...row, position }));
};

// ---- who the project waits on ----------------------------------------------------------------------------

/**
 * Every open item: [{ party, kind, since, late, dueDate, title, position, phaseId }].
 * kind: "task" (not done), "no_expert" (an expert task with no expert hired: the PM's), "check" (done, not
 * checked), "approval" (an AI part waiting for the client's approval), "payment" (an AI part waiting for the
 * client's installment), "decision" (an open AI decision), "confirm" (a part the client approved, waiting
 * for the PM's confirmation). phaseId: the SOP part of a task, approval or payment; null for decisions,
 * confirmations and AI tasks outside the plan (round 7: pickBlocker reads it).
 */
export const buildOpenItems = ({ tasks = [], decisions = [], aiPhases = [], hasExpert = true, now = new Date() } = {}) => {
  const items = [];
  let lastDoneAt = null;
  // task-sync.js says who a task waits on; a list built without it falls back to the lead role / the client.
  const partyOf = (task, fallback) => (task.waitingOn && PARTY[task.waitingOn] ? task.waitingOn : fallback);
  for (const task of tasks) {
    if (task.cancelled) continue;
    if (task.done) {
      lastDoneAt = latest(lastDoneAt, task.doneAt);
      if (task.verified || task.held) continue;
      const party = partyOf(task, PARTY.CLIENT);
      if (party === PARTY.CLIENT) {
        items.push({ party, kind: "check", since: task.doneAt || null, late: false, dueDate: null, title: task.title, position: task.position, phaseId: task.phaseId || null });
      } else if (party !== PARTY.NONE) {
        // The client asked for a change on finished work: the expert's to redo, from when that was asked.
        items.push({
          party,
          kind: "task",
          since: latest(task.doneAt, task.updatedAt),
          late: isPastDue(task.dueDate, now),
          dueDate: task.dueDate || null,
          title: task.title,
          position: task.position,
          phaseId: task.phaseId || null,
        });
      }
      continue;
    }
    if (task.held) continue;
    const owner = partyOf(task, task.role);
    if (owner === PARTY.NONE) continue;
    const noExpert = owner === PARTY.EXPERT && !hasExpert;
    items.push({
      party: noExpert ? PARTY.PM : owner,
      kind: noExpert ? "no_expert" : "task",
      since: latest(lastDoneAt, task.createdAt),
      late: isPastDue(task.dueDate, now),
      dueDate: task.dueDate || null,
      title: task.title,
      position: task.position,
      phaseId: task.phaseId || null,
    });
  }
  for (const decision of asArray(decisions)) {
    items.push({ party: PARTY.PM, kind: "decision", since: toDate(decision?.createdAt), late: false, dueDate: null, title: text(decision?.title), position: null, phaseId: null });
  }
  for (const phase of asArray(aiPhases)) {
    const phaseId = text(phase?.sopPhaseId) || null;
    if (upper(phase?.paymentStepStatus) === "READY_FOR_PM") {
      items.push({ party: PARTY.PM, kind: "confirm", since: toDate(phase.clientApprovedAt) || toDate(phase.updatedAt), late: false, dueDate: null, title: text(phase.name), position: null, phaseId: null });
    }
    if (upper(phase?.status) === "AWAITING_APPROVAL") {
      items.push({ party: PARTY.CLIENT, kind: "approval", since: toDate(phase.approvalRequestedAt) || toDate(phase.updatedAt), late: false, dueDate: null, title: text(phase.name), position: null, phaseId });
    }
    // round 7 (S1): the next part waits for the client's installment (no tasks go out): the client's step.
    if (upper(phase?.status) === "AWAITING_PAYMENT") {
      items.push({ party: PARTY.CLIENT, kind: "payment", since: toDate(phase.updatedAt), late: false, dueDate: null, title: text(phase.name), position: null, phaseId });
    }
  }
  return items;
};

/** The item the project waits on: late items first (oldest due date), then the oldest, then plan order. */
export const pickWaitingItem = (items = [], fallbackSince = null) => {
  const ranked = asArray(items).map((item) => ({
    ...item,
    sinceKnown: Boolean(toDate(item.since)),
    effectiveSince: toDate(item.since) || toDate(fallbackSince),
  }));
  ranked.sort((left, right) => {
    if (Boolean(left.late) !== Boolean(right.late)) return left.late ? -1 : 1;
    if (left.late) {
      const due = timeOr(left.dueDate, Infinity) - timeOr(right.dueDate, Infinity);
      if (due) return due;
    }
    const leftSince = timeOr(left.effectiveSince, Infinity);
    const rightSince = timeOr(right.effectiveSince, Infinity);
    if (leftSince !== rightSince) return leftSince < rightSince ? -1 : 1;
    return (left.position ?? Number.MAX_SAFE_INTEGER) - (right.position ?? Number.MAX_SAFE_INTEGER);
  });
  return ranked[0] || null;
};

// ---- plain words -------------------------------------------------------------------------------------------

const PARTY_NAME = Object.freeze({ CLIENT: "the client", EXPERT: "the expert", PM: "the project manager" });

const joinList = (parts) => {
  if (parts.length <= 1) return parts[0] || "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
};

const countKinds = (items) => {
  const counts = { task: 0, late: 0, no_expert: 0, check: 0, approval: 0, payment: 0, decision: 0, confirm: 0 };
  for (const item of items) {
    counts[item.kind] = (counts[item.kind] || 0) + 1;
    if (item.late) counts.late += 1;
  }
  return counts;
};

/** What the party owes, in words: "6 finished tasks need their check and 2 tasks are theirs to do". */
const owedWords = (party, items) => {
  const c = countKinds(items);
  const parts = [];
  if (party === PARTY.CLIENT) {
    if (c.check) parts.push(`${plural(c.check, "finished task")} ${c.check === 1 ? "needs" : "need"} their check`);
    if (c.approval) parts.push(`${plural(c.approval, "part")} ${c.approval === 1 ? "needs" : "need"} their approval`);
    if (c.payment) parts.push(`${plural(c.payment, "part")} ${c.payment === 1 ? "waits" : "wait"} for their payment`);
    if (c.task) parts.push(`${plural(c.task, "task")} ${c.task === 1 ? "is" : "are"} theirs to do`);
  } else if (party === PARTY.EXPERT) {
    if (c.task) parts.push(`${plural(c.task, "task")} to do${c.late ? `, ${c.late} of them late` : ""}`);
  } else if (party === PARTY.PM) {
    if (c.decision) parts.push(`${plural(c.decision, "AI decision")} ${c.decision === 1 ? "is" : "are"} waiting`);
    if (c.confirm) parts.push(`${plural(c.confirm, "part")} ${c.confirm === 1 ? "needs" : "need"} confirming`);
    if (c.no_expert) parts.push("no expert is hired for the expert's tasks");
    if (c.task) parts.push(`${plural(c.task, "task")} to do`);
  }
  return joinList(parts);
};

const lateWords = (lateTasks) => {
  if (!lateTasks.length) return "";
  const oldest = lateTasks[0];
  return `${plural(lateTasks.length, "task")} ${lateTasks.length === 1 ? "is" : "are"} past the due date; the oldest was due on ${dayText(oldest.dueDate)}`;
};

/** How many open items wait on the party (for "3 tasks are waiting for them"). */
const waitingCountWords = (count) => `${plural(count, "task")} ${count === 1 ? "is" : "are"} waiting for them.`;

const healthReason = ({ status, party, daysWaiting, silent, items, lateTasks }) => {
  const owed = owedWords(party, items);
  const name = PARTY_NAME[party];
  if (status === HEALTH_STATUS.STUCK && silent?.flagged) {
    return `No reply from ${name} for ${daysText(silent.days)}. ${waitingCountWords(items.length)}`;
  }
  if (status === HEALTH_STATUS.STUCK) return `Waiting on ${name} for ${daysText(daysWaiting)}${owed ? `: ${owed}` : ""}.`;
  if (status === HEALTH_STATUS.LATE) return `${lateWords(lateTasks)}.`.replace(/^./, (first) => first.toUpperCase());
  return `On track. Waiting on ${name}${owed ? `: ${owed}` : ""}.`;
};

/**
 * One plain sentence about what blocks the project, for the project and AI pages:
 * "Waiting on the client for 3 days: 6 finished tasks need their check." For a late project it names the
 * oldest late task.
 */
export const describeProblem = (health = {}) => {
  if (health?.status === HEALTH_STATUS.LATE && asArray(health.lateTasks).length) {
    const [first] = health.lateTasks;
    const more = Math.max(0, Number(health.tasks?.late || health.lateTasks.length) - 1);
    return `"${first.title}" is late: it was due on ${dayText(first.dueDate)}${more ? ` and ${plural(more, "more task")} ${more === 1 ? "is" : "are"} late too` : ""}.`;
  }
  return text(health?.reason) || "Nothing is known about this project yet.";
};

// ---- the health of one project ---------------------------------------------------------------------------

/**
 * The project's planned end: the AI's end (AiPmProject.endDate, or the last AI part's due date when
 * later), else the latest SOP part or task deadline, else Project.timeline read as a date or a length.
 */
export const projectEndDate = ({ project = {}, ai = null, aiPhases = [], sop = null, startedAt = null } = {}) => {
  if (ai) {
    const end = latest(ai.endDate, ...asArray(aiPhases).map((phase) => phase?.dueDate));
    if (end) return end;
  }
  const sopDates = [
    ...asArray(sop?.phases).map((phase) => parseDueDate(phase?.timeline)),
    ...asArray(sop?.tasks).map((task) => parseDueDate(task?.timeline)),
  ].filter(Boolean);
  if (sopDates.length) return latest(...sopDates);
  return parseTimelineEnd(project?.timeline, startedAt);
};

/** AI when the AI PM runs the project (ACTIVE, no human took over the chat); else the human PM. */
export const managedByOf = ({ ai = null, manager = null, humanPm = null, takeoverBy = null } = {}) => {
  const person = (value) => (value?.id ? { pmId: idOf(value.id), pmName: text(value.name) || null } : null);
  if (ai && upper(ai.status) === "ACTIVE" && !ai.takeoverById) {
    return { mode: "AI", ...(person(humanPm) || person(manager) || { pmId: null, pmName: null }) };
  }
  return { mode: "HUMAN", ...(person(manager) || person(takeoverBy) || person(humanPm) || { pmId: null, pmName: null }) };
};

/**
 * Tasks done of all tasks, over the one merged list: the SOP tasks (the AI's extra tasks are open work, not
 * counted), done when either side says so (task-sync.js mergeTaskState). The count Home, the project page,
 * the AI page and the AI list all show. → { total, done, percent }
 */
export const taskProgress = (tasks = []) => {
  const counted = asArray(tasks).filter((task) => task && !task.extra);
  const done = counted.filter((task) => task.done).length;
  return { total: counted.length, done, percent: counted.length ? Math.round((done / counted.length) * 100) : 0 };
};

/**
 * The Health of one project. Pure: everything it needs is in `input`.
 *
 * @param input.project      { id, title, status, timeline, createdAt, customSop, completedTasks, verifiedTasks }
 * @param input.sop          optional: the work plan (default projectSop(project))
 * @param input.expert       the hired expert { id, name } or null
 * @param input.manager      Project.managerId's { id, name } or null
 * @param input.humanPm      the AI's human PM { id, name } or null; input.takeoverBy likewise
 * @param input.ai           AiPmProject { status, takeoverById, humanPmId, startDate, endDate } or null
 * @param input.aiTasks      AiPmTask rows; input.aiPhases AiPmPhase rows; input.decisions open AiPmEscalation rows
 * @param input.disputes     [{ status }]; input.drafts the AI drafts count
 * @param input.activity     { CLIENT, EXPERT, PM }: each party's last activity (Date or null)
 * @param input.taskDoneAt   { [task title, lower case]: Date } SOP tasks ticked done (notices)
 * @param input.startedAt    when the work started (expert hired / AI started)
 */
export const computeProjectHealth = (input = {}, { now = new Date() } = {}) => {
  const at = toDate(now) || new Date();
  const project = input.project || {};
  const rawStatus = upper(project.status);
  const sop = input.sop || projectSop(project);
  const aiTasks = input.ai ? asArray(input.aiTasks) : [];
  const aiPhases = input.ai ? asArray(input.aiPhases) : [];
  const decisions = asArray(input.decisions);
  const tasks = mergeTaskLists({
    sop,
    completedTasks: project.completedTasks,
    verifiedTasks: project.verifiedTasks,
    aiTasks,
    aiPhases,
    taskDoneAt: input.taskDoneAt || {},
  });
  const running = !NOT_STARTED_STATUSES.has(rawStatus) && rawStatus !== "PAUSED" && rawStatus !== "COMPLETED";
  const startedAt = toDate(input.startedAt) || toDate(project.createdAt);
  // The count is the SOP list (as on the project page); the AI's extra tasks are open work, not counted.
  const { total, done, percent } = taskProgress(tasks);
  const lateTasks = running
    ? tasks
        .filter((task) => !task.done && !task.held && !task.cancelled && isPastDue(task.dueDate, at))
        .sort((left, right) => timeOr(left.dueDate, 0) - timeOr(right.dueDate, 0) || left.position - right.position)
    : [];
  const disputes = asArray(input.disputes).filter((dispute) => upper(dispute?.status) !== "RESOLVED").length;

  const tail = {
    tasks: { total, done, late: lateTasks.length },
    lateTasks: lateTasks.slice(0, LATE_LIST_LIMIT).map((task) => ({ title: task.title, dueDate: iso(task.dueDate), role: task.role })),
    progressPercent: percent,
    endDate: iso(projectEndDate({ project, ai: input.ai, aiPhases, sop, startedAt })),
    openIssues: { disputes, decisions: decisions.length, total: disputes + decisions.length },
    decisionsWaiting: decisions.length,
    drafts: Math.max(0, Math.floor(Number(input.drafts) || 0)),
  };
  const managedBy = managedByOf(input);
  const shape = (status, reason, waiting = null) => ({
    status,
    reason,
    waitingOn: waiting?.party || PARTY.NONE,
    waitingSince: waiting ? iso(waiting.since) : null,
    daysWaiting: waiting?.days || 0,
    // round 7 (S1): the part that names who blocks (the Work plan shows the same person on it); null for none.
    currentPartId: waiting?.currentPartId || null,
    ...tail,
    silent: waiting?.silent || null,
    managedBy,
  });

  if (rawStatus === "PAUSED") return shape(HEALTH_STATUS.PAUSED, "This project is paused. Nothing moves until it is resumed.");
  if (rawStatus === "COMPLETED") return shape(HEALTH_STATUS.FINISHED, "This project is finished.");
  if (!running) return shape(HEALTH_STATUS.ON_TRACK, "Not started yet: the client has not hired and paid an expert.");

  const items = buildOpenItems({ tasks, decisions, aiPhases, hasExpert: Boolean(input.expert?.id), now: at });
  // round 7 (S1): one rule names who blocks (project-attention.js); the wait is that party's oldest item.
  const blocker = pickBlocker(items, { phaseOrder: asArray(sop?.phases).map((phase) => text(phase?.id)) });
  const top = blocker ? pickWaitingItem(blocker.items, startedAt) : null;
  if (!top) {
    return shape(
      HEALTH_STATUS.ON_TRACK,
      total && done === total
        ? "On track. Every task is done and checked: close the project once the handover is done."
        : "On track. Nothing is waiting on anyone."
    );
  }

  const party = top.party;
  const quietSince = latest(top.effectiveSince, input.activity?.[party]) || at;
  const waitingSince = APPROVAL_KINDS.has(top.kind) && top.sinceKnown ? toDate(top.since) : quietSince;
  const waitedMs = Math.max(0, at.getTime() - waitingSince.getTime());
  const quietMs = Math.max(0, at.getTime() - quietSince.getTime());
  const silentAfter = SILENT_AFTER_DAYS[party];
  const silent = silentAfter ? { flagged: quietMs >= silentAfter * DAY_MS, party, days: Math.floor(quietMs / DAY_MS) } : null;
  const stuck = waitedMs >= STUCK_AFTER_HOURS * HOUR_MS || Boolean(silent?.flagged);
  const status = stuck ? HEALTH_STATUS.STUCK : lateTasks.length ? HEALTH_STATUS.LATE : HEALTH_STATUS.ON_TRACK;
  const daysWaiting = Math.floor(waitedMs / DAY_MS);
  const partyItems = blocker.items;
  return shape(status, healthReason({ status, party, daysWaiting, silent, items: partyItems, lateTasks }), {
    party,
    since: waitingSince,
    days: daysWaiting,
    silent,
    currentPartId: blocker.currentPhaseId,
  });
};

/** Sort order of the PM lists: STUCK, LATE, ON_TRACK, paused, finished; then the longest wait first. */
export const compareHealth = (left = {}, right = {}) =>
  (STATUS_RANK[left?.status] ?? 9) - (STATUS_RANK[right?.status] ?? 9) ||
  Number(right?.daysWaiting || 0) - Number(left?.daysWaiting || 0);

// ---- who may see what --------------------------------------------------------------------------------

/** True for an admin account (role or extra roles): the lead PM, who sees every project. */
export const isLeadAccount = (user) =>
  Boolean(user) && [user.role, ...asArray(user.roles)].map(upper).includes("ADMIN");

/**
 * The viewer's project scope: an admin (the lead PM) sees every project, or one PM's projects when
 * `requestedManagerId` is given; a project manager sees only the projects whose managerId is them.
 * → { viewerId, isLead, managerId, all }
 */
export const resolveViewerScope = async (db, userId, requestedManagerId = null) => {
  const viewerId = idOf(userId);
  if (!viewerId) return { viewerId: null, isLead: false, managerId: null, all: false };
  const user = await db.user.findUnique({ where: { id: viewerId }, select: { id: true, role: true, roles: true } });
  if (isLeadAccount(user)) {
    const requested = Array.isArray(requestedManagerId) ? requestedManagerId[0] : requestedManagerId;
    const managerId = idOf(text(typeof requested === "string" ? requested : "").slice(0, 64));
    return { viewerId, isLead: true, managerId, all: !managerId };
  }
  return { viewerId, isLead: false, managerId: viewerId, all: false };
};

/** Prisma where for the scope (an admin without a filter: every project). */
// round 4 (D): deleted / cancelled projects are left out of every PM list
export const scopeWhere = (scope = {}) => (scope.all ? { deletedAt: null } : { managerId: scope.managerId || "__none__", deletedAt: null });

/** True when the viewer may open the project (the lead: any; a PM: their own). */
export const canViewProject = (scope = {}, project = {}) =>
  Boolean(scope.isLead) || (Boolean(scope.viewerId) && idOf(project?.managerId) === scope.viewerId);

// ---- loading -----------------------------------------------------------------------------------------------

const PROJECT_SELECT = Object.freeze({
  id: true,
  title: true,
  status: true,
  timeline: true,
  ownerId: true,
  managerId: true,
  customSop: true,
  completedTasks: true,
  verifiedTasks: true,
  createdAt: true,
  updatedAt: true,
  owner: { select: { id: true, fullName: true } },
  manager: { select: { id: true, fullName: true } },
  proposals: {
    where: { status: { in: ["ACCEPTED", "REPLACED"] } },
    select: { id: true, status: true, freelancerId: true, updatedAt: true, freelancer: { select: { id: true, fullName: true } } },
    orderBy: { createdAt: "desc" },
  },
  disputes: { select: { id: true, status: true } },
  aiPm: { select: { id: true, status: true, humanPmId: true, freelancerId: true, takeoverById: true, startDate: true, endDate: true } },
});

const AI_TASK_SELECT = Object.freeze({
  id: true,
  aiProjectId: true,
  phaseId: true,
  sopTaskKey: true,
  title: true,
  order: true,
  dueDate: true,
  status: true,
  waitingOn: true,
  isChangeRequest: true,
  completedAt: true,
  verifiedAt: true,
  clientApprovedAt: true,
  createdAt: true,
  updatedAt: true,
});

const AI_PHASE_SELECT = Object.freeze({
  id: true,
  aiProjectId: true,
  sopPhaseId: true,
  name: true,
  order: true,
  dueDate: true,
  status: true,
  approvalRequestedAt: true,
  clientApprovedAt: true,
  paymentStepStatus: true,
  updatedAt: true,
});

const DECISION_SELECT = Object.freeze({
  id: true,
  aiProjectId: true,
  type: true,
  title: true,
  whatHappened: true,
  triedSoFar: true,
  decisionNeeded: true,
  createdAt: true,
});

const groupRows = (rows, key) => {
  const map = new Map();
  for (const row of asArray(rows)) {
    const value = row?.[key];
    if (!map.has(value)) map.set(value, []);
    map.get(value).push(row);
  }
  return map;
};
const countOf = (group) => Number(group?._count?._all ?? group?._count ?? 0);

/** The hired expert's proposal (ACCEPTED), or null. */
const hiredProposal = (project) => asArray(project?.proposals).find((proposal) => upper(proposal?.status) === "ACCEPTED") || null;

/**
 * Map(projectId → [conversationId]) of the project chats, in one query: CHAT:<projectId>:…, project:<id>,
 * and, for a project without those, the old client↔expert chat CHAT:<ownerId>:<expertId> (read only).
 */
export const loadProjectConversations = async (db, projects = []) => {
  const map = new Map(asArray(projects).map((project) => [String(project.id), []]));
  if (!map.size) return map;
  const legacy = new Map();
  for (const project of projects) {
    for (const proposal of asArray(project.proposals)) {
      if (!project.ownerId || !proposal?.freelancerId) continue;
      const key = `CHAT:${project.ownerId}:${proposal.freelancerId}`;
      if (!legacy.has(key)) legacy.set(key, new Set());
      legacy.get(key).add(String(project.id));
    }
  }
  const rows = await db.chatConversation.findMany({
    where: {
      OR: [
        ...projects.map((project) => ({ service: { startsWith: `CHAT:${project.id}:` } })),
        { service: { in: [...projects.map((project) => `project:${project.id}`), ...legacy.keys()] } },
      ],
    },
    select: { id: true, service: true },
  });
  const legacyRows = [];
  for (const row of asArray(rows)) {
    const service = String(row?.service || "");
    const parts = service.split(":");
    if (parts[0] === "project" && map.has(parts[1])) map.get(parts[1]).push(row.id);
    else if (parts[0] === "CHAT" && parts.length >= 4 && map.has(parts[1])) map.get(parts[1]).push(row.id);
    else if (legacy.has(service)) legacyRows.push(row);
  }
  const withProjectChat = new Set([...map].filter(([, ids]) => ids.length).map(([projectId]) => projectId));
  for (const row of legacyRows) {
    for (const projectId of legacy.get(String(row.service))) {
      if (!withProjectChat.has(projectId)) map.get(projectId).push(row.id);
    }
  }
  return map;
};

const loadHealthFacts = async (db, projects) => {
  const aiIds = projects.map((project) => project.aiPm?.id).filter(Boolean);
  const conversations = await loadProjectConversations(db, projects);
  const conversationIds = [...new Set([...conversations.values()].flat())];
  const people = new Set();
  const extraPmIds = new Set();
  for (const project of projects) {
    if (project.ownerId) people.add(String(project.ownerId));
    const hired = hiredProposal(project);
    if (hired?.freelancerId) people.add(String(hired.freelancerId));
    for (const id of [project.aiPm?.humanPmId, project.aiPm?.takeoverById]) {
      if (id && String(id) !== String(project.managerId || "")) extraPmIds.add(String(id));
    }
  }

  const [aiTasks, aiPhases, decisions, draftGroups, messageGroups, notices, pmUsers] = await Promise.all([
    aiIds.length
      ? db.aiPmTask.findMany({ where: { aiProjectId: { in: aiIds } }, select: AI_TASK_SELECT, orderBy: [{ order: "asc" }, { createdAt: "asc" }] })
      : [],
    aiIds.length ? db.aiPmPhase.findMany({ where: { aiProjectId: { in: aiIds } }, select: AI_PHASE_SELECT, orderBy: { order: "asc" } }) : [],
    aiIds.length
      ? db.aiPmEscalation.findMany({ where: { aiProjectId: { in: aiIds }, status: "OPEN" }, select: DECISION_SELECT, orderBy: { createdAt: "asc" } })
      : [],
    aiIds.length
      ? db.aiPmOutbox.groupBy({ by: ["aiProjectId"], where: { aiProjectId: { in: aiIds }, status: "DRAFT" }, _count: { _all: true } })
      : [],
    conversationIds.length
      ? db.chatMessage.groupBy({
          by: ["conversationId", "senderId", "senderName"],
          where: { conversationId: { in: conversationIds }, deleted: false },
          _max: { createdAt: true },
        })
      : [],
    people.size
      ? db.notification.findMany({
          where: { type: { in: [...TASK_NOTICE_TYPES] }, userId: { in: [...people] } },
          select: { type: true, createdAt: true, data: true },
        })
      : [],
    extraPmIds.size ? db.user.findMany({ where: { id: { in: [...extraPmIds] } }, select: { id: true, fullName: true } }) : [],
  ]);

  const noticesByProject = new Map();
  for (const notice of asArray(notices)) {
    const projectId = idOf(notice?.data && typeof notice.data === "object" ? notice.data.projectId : null);
    if (!projectId) continue;
    if (!noticesByProject.has(projectId)) noticesByProject.set(projectId, []);
    noticesByProject.get(projectId).push(notice);
  }
  const conversationProject = new Map();
  for (const [projectId, ids] of conversations) for (const id of ids) conversationProject.set(id, projectId);
  const messagesByProject = new Map();
  for (const group of asArray(messageGroups)) {
    const projectId = conversationProject.get(group.conversationId);
    if (!projectId) continue;
    if (!messagesByProject.has(projectId)) messagesByProject.set(projectId, []);
    messagesByProject.get(projectId).push(group);
  }

  return {
    conversations,
    aiTasks: groupRows(aiTasks, "aiProjectId"),
    aiPhases: groupRows(aiPhases, "aiProjectId"),
    decisions: groupRows(decisions, "aiProjectId"),
    drafts: new Map(asArray(draftGroups).map((group) => [group.aiProjectId, countOf(group)])),
    messagesByProject,
    noticesByProject,
    pmNames: new Map(asArray(pmUsers).map((user) => [String(user.id), user.fullName || null])),
  };
};

const buildEntry = (project, facts, now) => {
  const id = String(project.id);
  const ai = project.aiPm || null;
  const hired = hiredProposal(project);
  const expert = hired?.freelancerId ? { id: String(hired.freelancerId), name: hired.freelancer?.fullName || null } : null;
  const manager = project.managerId ? { id: String(project.managerId), name: project.manager?.fullName || null } : null;
  const personFor = (userId) =>
    userId ? { id: String(userId), name: String(userId) === manager?.id ? manager.name : facts.pmNames.get(String(userId)) || null } : null;
  const people = { ownerId: project.ownerId, freelancerId: expert?.id || null, managerId: project.managerId, humanPmId: ai?.humanPmId || null };

  const activity = { CLIENT: null, EXPERT: null, PM: null };
  const seen = (party, at) => {
    activity[party] = latest(activity[party], at);
  };
  for (const group of facts.messagesByProject.get(id) || []) {
    const kind = resolveChatSenderKind({ senderId: group.senderId, senderName: group.senderName }, people);
    const at = group?._max?.createdAt;
    if (kind === SENDER_KIND.CLIENT) seen(PARTY.CLIENT, at);
    else if (kind === SENDER_KIND.EXPERT) seen(PARTY.EXPERT, at);
    else if (kind === SENDER_KIND.PM) seen(PARTY.PM, at);
  }
  const taskDoneAt = {};
  for (const notice of facts.noticesByProject.get(id) || []) {
    const type = String(notice.type || "").toLowerCase();
    if (type === "task_completed") {
      seen(PARTY.EXPERT, notice.createdAt);
      const key = titleKey(notice.data?.taskName);
      if (key) taskDoneAt[key] = latest(taskDoneAt[key], notice.createdAt);
    } else {
      seen(PARTY.CLIENT, notice.createdAt);
    }
  }
  const aiTasks = ai ? facts.aiTasks.get(ai.id) || [] : [];
  const aiPhases = ai ? facts.aiPhases.get(ai.id) || [] : [];
  for (const row of [...aiTasks, ...aiPhases]) seen(PARTY.CLIENT, row.clientApprovedAt);
  const decisions = ai ? facts.decisions.get(ai.id) || [] : [];

  const health = computeProjectHealth(
    {
      project,
      expert,
      manager,
      humanPm: personFor(ai?.humanPmId),
      takeoverBy: personFor(ai?.takeoverById),
      ai,
      aiTasks,
      aiPhases,
      decisions,
      disputes: project.disputes,
      drafts: ai ? facts.drafts.get(ai.id) || 0 : 0,
      activity,
      taskDoneAt,
      startedAt: hired?.updatedAt || ai?.startDate || project.createdAt,
    },
    { now }
  );

  return {
    project: {
      id,
      title: project.title,
      status: project.status,
      ownerId: project.ownerId,
      managerId: project.managerId || null,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
    },
    client: { id: idOf(project.owner?.id || project.ownerId), name: project.owner?.fullName || null },
    expert,
    manager,
    health,
    aiProjectId: ai?.id || null,
    decisions,
    conversationIds: facts.conversations.get(id) || [],
    people,
  };
};

/**
 * The health of the projects in scope, with batched queries (one per table, never one per project).
 * → [{ project, client, expert, manager, health, aiProjectId, decisions, conversationIds, people }],
 * newest change first.
 *
 * @param scope  { managerId?, all?, projectIds?, statuses? }: at least one of managerId / all / projectIds,
 *               else nothing is loaded. statuses limits Project.status.
 */
export const loadProjectHealth = async (db, scope = {}, { now = new Date() } = {}) => {
  const { managerId = null, all = false, projectIds = null, statuses = null } = scope || {};
  if (!all && !managerId && !Array.isArray(projectIds)) return [];
  const where = { deletedAt: null }; // round 4 (D): deleted projects are left out
  if (Array.isArray(projectIds)) {
    const ids = [...new Set(projectIds.map(idOf).filter(Boolean))];
    if (!ids.length) return [];
    where.id = { in: ids };
  }
  if (managerId) where.managerId = String(managerId);
  if (Array.isArray(statuses) && statuses.length) where.status = { in: [...statuses] };
  const projects = await db.project.findMany({ where, select: PROJECT_SELECT, orderBy: { updatedAt: "desc" } });
  if (!asArray(projects).length) return [];
  const facts = await loadHealthFacts(db, projects);
  return projects.map((project) => buildEntry(project, facts, now));
};

/**
 * round 7 (S1): tasks done of all tasks per project, the same count as the health (taskProgress over the
 * merged SOP + AI list), in two queries: Map(projectId → { total, done, percent }). For the AI list, which
 * has no other use for a whole health.
 */
export const loadTaskProgress = async (db, projectIds = []) => {
  const ids = [...new Set(asArray(projectIds).map(idOf).filter(Boolean))];
  const result = new Map();
  if (!ids.length) return result;
  const projects = await db.project.findMany({
    where: { id: { in: ids } },
    select: { id: true, title: true, customSop: true, completedTasks: true, verifiedTasks: true, aiPm: { select: { id: true } } },
  });
  const aiIds = asArray(projects).map((project) => project?.aiPm?.id).filter(Boolean);
  const aiTasks = aiIds.length
    ? await db.aiPmTask.findMany({ where: { aiProjectId: { in: aiIds } }, select: AI_TASK_SELECT, orderBy: [{ order: "asc" }, { createdAt: "asc" }] })
    : [];
  const tasksByAi = groupRows(aiTasks, "aiProjectId");
  for (const project of asArray(projects)) {
    const tasks = mergeTaskLists({
      sop: projectSop(project),
      completedTasks: project.completedTasks,
      verifiedTasks: project.verifiedTasks,
      aiTasks: project.aiPm?.id ? tasksByAi.get(project.aiPm.id) || [] : [],
    });
    result.set(String(project.id), taskProgress(tasks));
  }
  return result;
};

/**
 * Chat numbers per project, in three queries: Map(projectId → { unread, total, last }).
 * unread: the same rule as the PM dashboard (not read, not from the viewer, not from a PM account);
 * last (only with `withLast`): { senderId, senderName, senderRole, createdAt } of the newest message.
 */
export const loadChatStats = async (db, entries = [], { viewerId = null, withLast = false } = {}) => {
  const stats = new Map(asArray(entries).map((entry) => [String(entry.project.id), { unread: 0, total: 0, last: null }]));
  const projectOf = new Map();
  for (const entry of asArray(entries)) for (const id of asArray(entry.conversationIds)) projectOf.set(id, String(entry.project.id));
  const ids = [...projectOf.keys()];
  if (!ids.length) return stats;
  const unreadWhere = {
    conversationId: { in: ids },
    readAt: null,
    NOT: [...(viewerId ? [{ senderId: String(viewerId) }] : []), { senderRole: "PROJECT_MANAGER" }],
  };
  const [unreadGroups, totalGroups] = await Promise.all([
    db.chatMessage.groupBy({ by: ["conversationId"], where: unreadWhere, _count: { _all: true } }),
    withLast
      ? db.chatMessage.groupBy({ by: ["conversationId"], where: { conversationId: { in: ids } }, _count: { _all: true }, _max: { createdAt: true } })
      : [],
  ]);
  for (const group of asArray(unreadGroups)) {
    const row = stats.get(projectOf.get(group.conversationId));
    if (row) row.unread += countOf(group);
  }
  if (!withLast) return stats;
  const newest = new Map();
  for (const group of asArray(totalGroups)) {
    const projectId = projectOf.get(group.conversationId);
    const row = stats.get(projectId);
    if (!row) continue;
    row.total += countOf(group);
    const at = toDate(group?._max?.createdAt);
    if (at && (!newest.has(projectId) || at > newest.get(projectId).at)) newest.set(projectId, { conversationId: group.conversationId, at });
  }
  if (!newest.size) return stats;
  const lastRows = await db.chatMessage.findMany({
    where: { OR: [...newest.values()].map(({ conversationId, at }) => ({ conversationId, createdAt: at })) },
    select: { conversationId: true, senderId: true, senderName: true, senderRole: true, createdAt: true },
  });
  for (const message of asArray(lastRows)) {
    const row = stats.get(projectOf.get(message.conversationId));
    if (row && !row.last) row.last = message;
  }
  return stats;
};
