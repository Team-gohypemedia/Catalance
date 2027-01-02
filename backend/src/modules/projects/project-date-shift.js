// Round 8 (P2): Admin → Projects → "Shift end date" (senior's final fix list, 4.6: "11 live projects have end
// dates in December 2026, so they show as past due. Add a bulk 'shift end date' that moves the plan with it").
//
// Moves a project's planned end and every open date of its plan by the same number of days:
//   - AiPmProject.endDate (the AI plan's end)
//   - AiPmPhase.dueDate and weeklyTargets of every part that is not APPROVED
//   - AiPmTask.dueDate of open AI tasks only (TODO, IN_PROGRESS, CLAIMED_DONE, BLOCKED: constants.js
//     OPEN_TASK_STATUSES); verified, approved, completed and cancelled tasks keep their dates
//   - Project.customSop: the "YYYY-MM-DD" dates (the SOP editor's date inputs) of open SOP tasks, and of parts
//     that still have open work; a task ticked done (completedTasks) or approved (verifiedTasks) keeps its date
//   - Project.timeline, only when it is a date ("2027-02-15", "by 15 Feb 2027"); a length ("6 weeks") is left
//   - ProjectTask.deadline (the old task board) of tasks not DONE
// AI plan dates stay on working days (Monday to Saturday, plan-builder.js): a date that lands on a Sunday moves
// to the Monday. Nothing money-related is read or written: no payment, installment, billing month, price,
// Project.spent / budget / paymentPlan, part payment step or AiPmProject.settings. No one is messaged.
// Each changed project gets an audit note (EngagementAdminAuditLog PROJECT_DATES_SHIFTED with the reason) and,
// when the AI runs it, a MANUAL run log entry so the AI PM record shows the move.
//
//   createProjectDateShift({ prisma, now, logger }) → { shiftProject, shiftMany }
//   shiftMany({ projectIds, mode: "days" | "date", days, endDate, reason, actorId }) → { changed, skipped, failed }

import { OPEN_TASK_STATUSES, PHASE_STATUS, RUN_KIND } from "../ai-pm/constants.js";
import { atIst, isWorkingDay, istDateKey, istParts } from "../ai-pm/clock.js";
import { taskKeySet } from "../ai-pm/task-sync.js";
import { projectSop } from "../ai-pm/task-roles.js";
import { projectEndDate } from "./project-health.js";

export const DATES_SHIFTED_AUDIT_ACTION = "PROJECT_DATES_SHIFTED";
export const SHIFT_MAX_DAYS = 365;
export const MAX_BULK_SHIFT = 200;
export const SHIFT_MODE = Object.freeze({ DAYS: "days", DATE: "date" });

const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T/;
const MONTH_WORD = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SOP_DONE_STATUSES = new Set(["completed", "complete", "done", "approved", "verified"]);

const text = (value) => String(value ?? "").trim();
const asArray = (value) => (Array.isArray(value) ? value : []);
const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const toDate = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};
const clip = (value, max) => text(value).replace(/\s+/g, " ").slice(0, max);

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

// ---------------------------------------------------------------- pure date helpers

/**
 * An instant moved by whole days. India has no daylight saving, so the time of day stays (a 6 pm due stays
 * 6 pm). workingDay: a Sunday result moves on to the Monday (the AI plan's rule). null stays null.
 */
export const shiftInstant = (value, days, { workingDay = false } = {}) => {
  const date = toDate(value);
  if (!date) return null;
  let out = new Date(date.getTime() + Math.trunc(Number(days) || 0) * DAY_MS);
  if (workingDay) {
    for (let guard = 0; guard < 7 && !isWorkingDay(out); guard += 1) out = new Date(out.getTime() + DAY_MS);
  }
  return out;
};

/** "YYYY-MM-DD" (an India calendar day) moved by whole days. */
export const shiftDayKey = (key, days) => istDateKey(new Date(atIst(key, 12).getTime() + Math.trunc(Number(days) || 0) * DAY_MS));

/** Whole days from one India calendar day to another (both "YYYY-MM-DD" or instants). */
export const daysBetween = (from, to) => {
  const a = DATE_ONLY.test(text(from)) ? text(from) : istDateKey(toDate(from));
  const b = DATE_ONLY.test(text(to)) ? text(to) : istDateKey(toDate(to));
  return Math.round((atIst(b, 12).getTime() - atIst(a, 12).getTime()) / DAY_MS);
};

/** A date text moved by days: "YYYY-MM-DD" or an ISO date-time. Anything else → null (not a date). */
export const shiftDateText = (value, days) => {
  const raw = text(value);
  if (DATE_ONLY.test(raw)) return shiftDayKey(raw, days);
  if (ISO_TIME.test(raw)) {
    const moved = shiftInstant(raw, days);
    return moved ? moved.toISOString() : null;
  }
  return null;
};

/**
 * Project.timeline moved by days when it is a date (the same readings as project-health.js parseTimelineEnd):
 * "2027-02-15" → "2027-03-01", "by 15 Feb 2027" → "by 1 Mar 2027". A length ("6 weeks") or free text → null.
 */
export const shiftTimelineText = (timeline, days) => {
  const raw = text(timeline);
  if (!raw) return null;
  const direct = shiftDateText(raw, days);
  if (direct) return direct;
  const match = raw.match(/^((?:by|before|till|until|deadline|due)\b\s*:?\s*)?(.+)$/i);
  const prefix = match?.[1] || "";
  const cleaned = text(match?.[2]);
  if (!/\b\d{4}\b/.test(cleaned) || !MONTH_WORD.test(cleaned)) return null;
  const parsed = toDate(cleaned);
  if (!parsed) return null;
  const key = `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
  const [year, month, day] = shiftDayKey(key, days).split("-").map(Number);
  return `${prefix}${day} ${MONTHS[month - 1]} ${year}`;
};

/** The Monday key of the India week of a day key. */
const mondayOf = (key) => {
  const { weekday } = istParts(atIst(key, 12));
  return shiftDayKey(key, -((weekday + 6) % 7));
};

/**
 * A part's weekly targets moved with its tasks: each week moves by the days and lands on its Monday to
 * Saturday again. The tasks in each week stay the same. Nothing to move → the same array.
 */
export const shiftWeeklyTargets = (weeks, days) => {
  if (!Array.isArray(weeks) || !weeks.length) return weeks;
  let changed = false;
  const out = weeks.map((week) => {
    if (!isPlainObject(week) || !DATE_ONLY.test(text(week.weekStart))) return week;
    const weekStart = mondayOf(shiftDayKey(week.weekStart, days));
    changed = changed || weekStart !== week.weekStart;
    return { ...week, weekStart, weekEnd: shiftDayKey(weekStart, 5) };
  });
  return changed ? out : weeks;
};

/**
 * The project's own SOP (Project.customSop, an object or a JSON string) with the dates of open work moved.
 * → { value (same type as given), tasks, phases } or null when nothing moved.
 */
export const shiftCustomSop = (customSop, days, { completedTasks = [], verifiedTasks = [] } = {}) => {
  if (customSop === null || customSop === undefined || customSop === "") return null;
  let sop;
  const wasText = typeof customSop === "string";
  try {
    sop = wasText ? JSON.parse(customSop) : JSON.parse(JSON.stringify(customSop));
  } catch {
    return null;
  }
  if (!isPlainObject(sop)) return null;
  const done = new Set([...taskKeySet(completedTasks), ...taskKeySet(verifiedTasks)]);
  const tasks = asArray(sop.tasks);
  const isDone = (task) => done.has(`${task?.phase}-${task?.id}`) || SOP_DONE_STATUSES.has(text(task?.status).toLowerCase());
  let movedTasks = 0;
  let movedPhases = 0;
  sop.tasks = tasks.map((task) => {
    if (!isPlainObject(task) || isDone(task)) return task;
    const moved = shiftDateText(task.timeline, days);
    if (!moved || moved === task.timeline) return task;
    movedTasks += 1;
    return { ...task, timeline: moved };
  });
  if (Array.isArray(sop.phases)) {
    sop.phases = sop.phases.map((phase) => {
      if (!isPlainObject(phase) || SOP_DONE_STATUSES.has(text(phase.status).toLowerCase())) return phase;
      const own = tasks.filter((task) => isPlainObject(task) && String(task.phase) === String(phase.id));
      if (own.length && own.every(isDone)) return phase; // every task of the part is done: its date stays
      const moved = shiftDateText(phase.timeline, days);
      if (!moved || moved === phase.timeline) return phase;
      movedPhases += 1;
      return { ...phase, timeline: moved };
    });
  }
  if (!movedTasks && !movedPhases) return null;
  return { value: wasText ? JSON.stringify(sop) : sop, tasks: movedTasks, phases: movedPhases };
};

/**
 * The shift for one project → { days } or { skip: reason }.
 * mode "days": the same days for every project; mode "date": the days from its current end to endDate.
 */
export const resolveShiftDays = ({ mode, days, endDate, currentEnd }) => {
  if (mode === SHIFT_MODE.DATE) {
    if (!currentEnd) return { skip: "The project has no end date to move." };
    const value = daysBetween(currentEnd, endDate);
    if (value === 0) return { skip: "The project already ends on that day." };
    if (Math.abs(value) > SHIFT_MAX_DAYS) return { skip: `That moves the end by more than ${SHIFT_MAX_DAYS} days.` };
    return { days: value };
  }
  return { days };
};

/** Checks the admin's choice → { mode, days, endDate, reason } or throws a 400. `now` for "today". */
export const checkShiftInput = (body = {}, { now = new Date() } = {}) => {
  const mode = body.mode === SHIFT_MODE.DATE ? SHIFT_MODE.DATE : SHIFT_MODE.DAYS;
  const reason = clip(body.reason, 300);
  if (reason.length < 3) throw fail("Write a reason of 3 to 300 characters.");
  if (mode === SHIFT_MODE.DATE) {
    const endDate = text(body.endDate);
    if (!DATE_ONLY.test(endDate) || !toDate(`${endDate}T12:00:00Z`)) throw fail("Choose the new end date.");
    if (endDate < istDateKey(now)) throw fail("The new end date can't be in the past.");
    if (daysBetween(istDateKey(now), endDate) > SHIFT_MAX_DAYS * 2) throw fail("Choose an end date within two years.");
    return { mode, days: null, endDate, reason };
  }
  const days = Number(body.days);
  if (!Number.isInteger(days) || days === 0 || Math.abs(days) > SHIFT_MAX_DAYS) {
    throw fail(`Write a whole number of days from 1 to ${SHIFT_MAX_DAYS} (a minus number moves the dates earlier).`);
  }
  return { mode, days, endDate: null, reason };
};

// ---------------------------------------------------------------- the service

const PROJECT_SELECT = Object.freeze({
  id: true,
  title: true,
  status: true,
  timeline: true,
  createdAt: true,
  customSop: true,
  completedTasks: true,
  verifiedTasks: true,
  deletedAt: true,
  aiPm: { select: { id: true, status: true, startDate: true, endDate: true } },
});

const inTransaction = (db, fn) => (typeof db.$transaction === "function" ? db.$transaction((tx) => fn(tx)) : fn(db));
const iso = (value) => toDate(value)?.toISOString() ?? null;
const dayOf = (value) => (toDate(value) ? istDateKey(toDate(value)) : null);

export const createProjectDateShift = ({ prisma, now = () => new Date(), logger = console } = {}) => {
  const db = prisma;

  const loadPlan = async (project) => {
    const aiId = project.aiPm?.id || null;
    const [phases, tasks, boardTasks] = await Promise.all([
      aiId && typeof db.aiPmPhase?.findMany === "function"
        ? db.aiPmPhase.findMany({ where: { aiProjectId: aiId }, select: { id: true, status: true, dueDate: true, weeklyTargets: true } })
        : [],
      aiId && typeof db.aiPmTask?.findMany === "function"
        ? db.aiPmTask.findMany({ where: { aiProjectId: aiId, status: { in: [...OPEN_TASK_STATUSES] }, dueDate: { not: null } }, select: { id: true, status: true, dueDate: true } })
        : [],
      typeof db.projectTask?.findMany === "function"
        ? db.projectTask.findMany({ where: { projectId: project.id, status: { not: "DONE" }, deadline: { not: null } }, select: { id: true, status: true, deadline: true } })
        : [],
    ]);
    return { phases: asArray(phases), tasks: asArray(tasks), boardTasks: asArray(boardTasks) };
  };

  /** The end the admin sees (project-health.js projectEndDate: the AI end or its last part, else SOP dates, else the timeline). */
  const endOf = (project, phases) =>
    projectEndDate({ project, ai: project.aiPm || null, aiPhases: phases, sop: projectSop(project), startedAt: project.aiPm?.startDate || project.createdAt });

  /** What moves, computed without writing. → { updates, moved, endBefore, endAfter } */
  const planShift = (project, plan, days) => {
    const ai = project.aiPm || null;
    const updates = { aiEnd: null, phases: [], tasks: [], boardTasks: [], project: {} };
    const moved = { aiEndDate: false, phases: 0, tasks: 0, sopTasks: 0, sopPhases: 0, boardTasks: 0, timeline: false };
    if (ai?.endDate) {
      updates.aiEnd = shiftInstant(ai.endDate, days, { workingDay: true });
      moved.aiEndDate = true;
    }
    const shiftedPhases = plan.phases.map((phase) => {
      if (phase.status === PHASE_STATUS.APPROVED) return phase;
      const data = {};
      if (phase.dueDate) data.dueDate = shiftInstant(phase.dueDate, days, { workingDay: true });
      const weeks = shiftWeeklyTargets(phase.weeklyTargets, days);
      if (weeks !== phase.weeklyTargets) data.weeklyTargets = weeks;
      if (!Object.keys(data).length) return phase;
      updates.phases.push({ id: phase.id, data });
      if (data.dueDate) moved.phases += 1;
      return { ...phase, ...data };
    });
    for (const task of plan.tasks) {
      if (!OPEN_TASK_STATUSES.includes(task.status) || !task.dueDate) continue;
      updates.tasks.push({ id: task.id, data: { dueDate: shiftInstant(task.dueDate, days, { workingDay: true }) } });
      moved.tasks += 1;
    }
    for (const task of plan.boardTasks) {
      if (String(task.status || "").toUpperCase() === "DONE" || !task.deadline) continue;
      updates.boardTasks.push({ id: task.id, data: { deadline: shiftInstant(task.deadline, days) } });
      moved.boardTasks += 1;
    }
    const sop = shiftCustomSop(project.customSop, days, { completedTasks: project.completedTasks, verifiedTasks: project.verifiedTasks });
    if (sop) {
      updates.project.customSop = sop.value;
      moved.sopTasks = sop.tasks;
      moved.sopPhases = sop.phases;
    }
    const timeline = shiftTimelineText(project.timeline, days);
    if (timeline && timeline !== project.timeline) {
      updates.project.timeline = timeline;
      moved.timeline = true;
    }
    const after = {
      ...project,
      ...updates.project,
      aiPm: ai ? { ...ai, endDate: updates.aiEnd || ai.endDate } : null,
    };
    return { updates, moved, endBefore: endOf(project, plan.phases), endAfter: endOf(after, shiftedPhases) };
  };

  const somethingMoved = (moved) =>
    moved.aiEndDate || moved.phases || moved.tasks || moved.sopTasks || moved.sopPhases || moved.boardTasks || moved.timeline;

  const writeShift = async ({ project, updates, moved, days, endBefore, endAfter, actorId, reason, mode }) => {
    const at = new Date(now());
    const ai = project.aiPm || null;
    await inTransaction(db, async (tx) => {
      if (ai && updates.aiEnd) await tx.aiPmProject.update({ where: { id: ai.id }, data: { endDate: updates.aiEnd } });
      for (const phase of updates.phases) await tx.aiPmPhase.update({ where: { id: phase.id }, data: phase.data });
      for (const task of updates.tasks) await tx.aiPmTask.update({ where: { id: task.id }, data: task.data });
      for (const task of updates.boardTasks) await tx.projectTask.update({ where: { id: task.id }, data: task.data });
      if (Object.keys(updates.project).length) await tx.project.update({ where: { id: project.id }, data: updates.project });
      const summary = { days, mode, moved };
      if (typeof tx.engagementAdminAuditLog?.create === "function") {
        await tx.engagementAdminAuditLog.create({
          data: {
            adminId: actorId || null,
            action: DATES_SHIFTED_AUDIT_ACTION,
            entityType: "PROJECT",
            entityId: project.id,
            oldValue: { endDate: iso(endBefore), aiEndDate: iso(ai?.endDate), timeline: moved.timeline ? project.timeline : undefined },
            newValue: { endDate: iso(endAfter), aiEndDate: iso(updates.aiEnd || ai?.endDate), timeline: updates.project.timeline, ...summary },
            reason,
          },
        });
      }
      if (ai && typeof tx.aiPmRunLog?.create === "function") {
        await tx.aiPmRunLog.create({
          data: {
            aiProjectId: ai.id,
            kind: RUN_KIND.MANUAL,
            trigger: `shift_dates${actorId ? `:${actorId}` : ""}`,
            startedAt: at,
            finishedAt: at,
            changes: [
              {
                at: at.toISOString(),
                entity: "project",
                id: ai.id,
                action: "shift_dates",
                by: actorId || null,
                days,
                set: { endDate: dayOf(updates.aiEnd || ai.endDate), previousEndDate: dayOf(ai.endDate) },
                parts: moved.phases,
                tasks: moved.tasks,
                note: reason,
              },
            ],
            messages: [],
            escalations: [],
          },
        });
      }
    });
  };

  /**
   * Shifts one project. → { status: "changed", id, title, days, endDateBefore, endDateAfter, moved }
   *                      | { status: "skipped", id, title?, reason }
   */
  const shiftProject = async ({ projectId, mode = SHIFT_MODE.DAYS, days = null, endDate = null, actorId = null, reason = "" }) => {
    const id = text(projectId);
    const project = id ? await db.project.findUnique({ where: { id }, select: PROJECT_SELECT }) : null;
    if (!project) return { status: "skipped", id, reason: "Project not found." };
    if (project.deletedAt) return { status: "skipped", id, title: project.title, reason: "The project is deleted." };
    if (String(project.status || "").toUpperCase() === "COMPLETED") return { status: "skipped", id, title: project.title, reason: "The project is finished." };
    const plan = await loadPlan(project);
    const resolved = resolveShiftDays({ mode, days, endDate, currentEnd: endOf(project, plan.phases) });
    if (resolved.skip) return { status: "skipped", id, title: project.title, reason: resolved.skip };
    const shift = planShift(project, plan, resolved.days);
    if (!somethingMoved(shift.moved)) {
      const length = text(project.timeline);
      return {
        status: "skipped",
        id,
        title: project.title,
        reason: length ? `No dates to move: the plan has no dates and the timeline is "${length.slice(0, 40)}", not a date.` : "No dates to move: the project has no plan dates yet.",
      };
    }
    await writeShift({ project, ...shift, days: resolved.days, actorId, reason, mode });
    logger.info?.(`[project dates] ${id} moved by ${resolved.days} days`);
    return {
      status: "changed",
      id,
      title: project.title,
      days: resolved.days,
      endDateBefore: iso(shift.endBefore),
      endDateAfter: iso(shift.endAfter),
      moved: shift.moved,
    };
  };

  /** Many projects, one at a time. → { changed: [...], skipped: [...], failed: [{ id, title, error }] } */
  const shiftMany = async ({ projectIds = [], mode, days, endDate, reason, actorId = null } = {}) => {
    const ids = [...new Set(asArray(projectIds).map((value) => text(value)).filter(Boolean))];
    if (!ids.length) throw fail("Choose at least one project.");
    if (ids.length > MAX_BULK_SHIFT) throw fail(`Choose at most ${MAX_BULK_SHIFT} projects at a time.`);
    const input = checkShiftInput({ mode, days, endDate, reason }, { now: new Date(now()) });
    const changed = [];
    const skipped = [];
    const failed = [];
    for (const id of ids) {
      try {
        const result = await shiftProject({ projectId: id, ...input, actorId });
        const { status, ...row } = result;
        (status === "changed" ? changed : skipped).push(row);
      } catch (error) {
        logger.warn?.(`[project dates] ${id} not moved:`, error?.message || error);
        failed.push({ id, error: error?.message || "The dates could not be moved." });
      }
    }
    return { changed, skipped, failed, mode: input.mode, days: input.days, endDate: input.endDate };
  };

  return { shiftProject, shiftMany };
};
