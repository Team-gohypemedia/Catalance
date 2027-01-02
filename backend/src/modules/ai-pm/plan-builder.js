// Plan builder and plan store for the AI project manager (CONTRACTS.md, part A).
//
// buildPlan is a pure function: SOP (from sop-library resolveForProject) + project timeline -> phases and
// tasks with due dates. It only reads scope/time fields of the project (id, title, timeline, duration,
// description, featuresDeliverables, proposalJson.timeline/duration). It never reads money fields.
//
// Date rules (all in IST, see clock.js):
//   - due dates are working days only (Mon-Sat), at DUE_HOUR IST (end of the working day)
//   - the project window is the working days after the start day, up to and including endDate
//   - phases share the window by the sum of their steps' typicalDays; every phase gets at least one day
//     when possible, phase due dates never go past endDate
//   - tasks share their phase's window the same way; task due dates stay inside their phase window
//   - weekly targets group each phase's tasks by IST week (Monday to Saturday)

import { PAYMENT_STEP, PHASE_STATUS, TASK_STATUS, WAITING_ON } from "./constants.js";

// A sanity ceiling on a phase's numbered change rounds. The engine decides when a round needs a person
// (Rules → "Change rounds included in each part", 0 = no limit since round 4); the store only refuses
// nonsense numbers, so with no limit a part can take many changes.
const REVISION_ROUND_CEILING = 200;
import { atIst, isWorkingDay, istDateKey, istParts } from "./clock.js";
import { cleanPlanItemName } from "../../../../src/shared/lib/plan-item-name.js"; // round 7 (S2)

export const DUE_HOUR = 18; // 6 pm IST on the due day
export const DEFAULT_TIMELINE_DAYS = 42; // 6 weeks
// Services sold by the month (WhatsApp sells them at a monthly price): one plan covers one month.
export const MONTHLY_SERVICE_KEYS = new Set(["social_media", "seo", "paid_ads", "lead_generation"]);
export const MONTHLY_TIMELINE_DAYS = 30;

// When the work starts is not how long it takes ("Starts in 3 days").
const START_PHRASE_RE = /\b(?:starts?|starting|begins?|beginning|kick(?:s|ing)?[ -]?off)\s+(?:in|within|after|from)\b/i;
// For a monthly service, "Live in 2 days" (ads) or "Results in 2 to 6 months" (SEO) is not the plan's length either.
const MONTHLY_NOT_DURATION_RE = /\b(?:live|go(?:es)?[ -]?live|results?|ranking)\b/i;

const DAY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------------------------
// Timeline parsing
// ---------------------------------------------------------------------------------------------

const WORD_NUMBERS = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, couple: 2, few: 3,
};

const UNIT_DAYS = { day: 1, week: 7, month: 30, year: 365 };

const unitOf = (raw) => {
  const u = String(raw || "").toLowerCase();
  if (/^(d|day|days)$/.test(u)) return "day";
  if (/^(w|wk|wks|week|weeks)$/.test(u)) return "week";
  if (/^(m|mo|mos|mon|month|months)$/.test(u)) return "month";
  if (/^(y|yr|yrs|year|years)$/.test(u)) return "year";
  return null;
};

/**
 * Parses a timeline text into calendar days.
 * "2 weeks" -> 14, "4-6 weeks" -> 42 (upper end of a range: the latest date the client agreed to),
 * "1 month" -> 30, "1-2 months" -> 60, "45 days" -> 45, "3+ months" -> 90 (the stated minimum),
 * "2–3 months" (en dash) -> 90, "6" (bare number) -> 6 days. Returns null when nothing usable is found.
 * A start date is not a length: "Starts in 3 days" -> null. With { monthly: true } (a service sold by the
 * month) "Live in 2 days" and "Results in 2 to 6 months" -> null as well.
 * -> { days, min, max, unit, text } | null
 */
export const parseTimeline = (value, { monthly = false } = {}) => {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? { days: Math.round(value), min: value, max: value, unit: "day", text: String(value) } : null;
  }
  let text = String(value).toLowerCase().trim();
  if (!text) return null;
  if (START_PHRASE_RE.test(text)) return null;
  if (monthly && MONTHLY_NOT_DURATION_RE.test(text)) return null;
  text = text
    .replace(/[\u2012\u2013\u2014\u2015\u2212]/g, "-")
    .replace(/\b(a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|couple|few)\b(\s+of)?/g, (m, word) =>
      String(WORD_NUMBERS[word]),
    );
  const number = "(\\d+(?:\\.\\d+)?)";
  const pattern = new RegExp(
    `${number}\\s*(?:\\+|plus)?\\s*(?:(?:-|to|or)\\s*${number}\\s*\\+?\\s*)?(days?|d|weeks?|wks?|wk|w|months?|mos?|mon|m|years?|yrs?|yr|y)\\b`,
  );
  const match = text.match(pattern);
  if (match) {
    const unit = unitOf(match[3]);
    if (!unit) return null;
    const a = Number(match[1]);
    const b = match[2] !== undefined ? Number(match[2]) : a;
    const min = Math.min(a, b);
    const max = Math.max(a, b);
    if (!(max > 0)) return null;
    return { days: Math.max(1, Math.round(max * UNIT_DAYS[unit])), min, max, unit, text: String(value) };
  }
  const bare = text.match(/^(\d+(?:\.\d+)?)$/);
  if (bare) {
    const n = Number(bare[1]);
    return n > 0 ? { days: Math.round(n), min: n, max: n, unit: "day", text: String(value) } : null;
  }
  return null;
};

// ---------------------------------------------------------------------------------------------
// Day helpers ("YYYY-MM-DD" IST keys)
// ---------------------------------------------------------------------------------------------

const keyToNoon = (key) => atIst(key, 12);
const addDaysKey = (key, n) => istDateKey(new Date(keyToNoon(key).getTime() + n * DAY_MS));
const isWorkingKey = (key) => isWorkingDay(keyToNoon(key));
const dueAt = (key) => atIst(key, DUE_HOUR);

const mondayOf = (key) => {
  const { weekday } = istParts(keyToNoon(key));
  return addDaysKey(key, -((weekday + 6) % 7));
};

/** Working day keys strictly after startKey, up to and including endKey. */
const workingKeysBetween = (startKey, endKey) => {
  const keys = [];
  let cursor = addDaysKey(startKey, 1);
  while (cursor <= endKey) {
    if (isWorkingKey(cursor)) keys.push(cursor);
    cursor = addDaysKey(cursor, 1);
  }
  return keys;
};

/**
 * Splits `slots` days across items by weight. Returns each item's end index (1-based, cumulative):
 * non-decreasing, the last equals `slots`; strictly increasing (one day at least each) when slots >= items.
 */
export const allocateByWeight = (weights, slots) => {
  const n = weights.length;
  if (!n) return [];
  const safe = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 1));
  const total = safe.reduce((sum, w) => sum + w, 0);
  const ends = [];
  let cumulative = 0;
  let previous = 0;
  for (let i = 0; i < n; i += 1) {
    cumulative += safe[i];
    let index = Math.round((cumulative / total) * slots);
    if (slots >= n) {
      index = Math.max(index, previous + 1);
      index = Math.min(index, slots - (n - 1 - i));
    } else {
      index = Math.max(index, previous, 1);
      index = Math.min(index, slots);
    }
    if (i === n - 1) index = slots;
    ends.push(index);
    previous = index;
  }
  return ends;
};

// ---------------------------------------------------------------------------------------------
// buildPlan
// ---------------------------------------------------------------------------------------------

// Round 5 (P4): "Same or next day" (a price row's usual time) is one day.
const SAME_DAY_RE = /\b(?:same|next)[\s-]+(?:working\s+)?day\b/i;

/**
 * parseTimeline for the plan fit (round 5): also reads "Same or next day" (1 day). The plain parseTimeline
 * is kept as it was, so a plan built with the setting off is exactly the old one.
 */
export const parseSoldTimeline = (value, options = {}) => {
  const parsed = parseTimeline(value, options);
  if (parsed) return parsed;
  if (typeof value === "string" && SAME_DAY_RE.test(value) && !START_PHRASE_RE.test(value)) return { days: 1, min: 1, max: 1, unit: "day", text: value };
  return null;
};

/** The fastest time of a parsed range in days ("2 to 3 weeks" → 14, "3 to 7 days" → 3, "3 weeks" → 21). */
const fastestDays = (parsed) => {
  const min = Number(parsed?.min);
  const unitDays = UNIT_DAYS[parsed?.unit] || 1;
  return Number.isFinite(min) && min > 0 ? Math.max(1, Math.round(min * unitDays)) : parsed?.days || 1;
};

const projectCandidates = (project) => {
  const proposal = project?.proposalJson && typeof project.proposalJson === "object" ? project.proposalJson : null;
  return [
    ["timeline", project?.timeline],
    ["duration", project?.duration],
    ["proposal.timeline", proposal?.timeline],
    ["proposal.duration", proposal?.duration],
  ];
};

/**
 * Round 5 (P4): AI PM Control → Rules → "Fit the plan to the proposal's time" (plan-fit.js builds `fit`).
 *   - monthly work (an SOP service sold by the month, a project billed monthly, or a sold price row priced by
 *     the month) always plans one 30-day cycle, whatever the timeline text says;
 *   - the sold time (the price row's usual time kept with the proposal) is the plan's length, at the upper end
 *     of a range ("2 to 3 weeks" → 21 days). A longer timeline the client typed never stretches it; a
 *     shorter one is used when it is not shorter than the row's fastest time (the lower end of the range);
 *   - no sold time: the project's own timeline, as before; nothing usable: the service's price row time
 *     (fit.fallbackTime) instead of the 6-week default.
 */
const fittedTimeline = (project, serviceKey, fit) => {
  const soldText = fit.soldTime && typeof fit.soldTime === "object" ? fit.soldTime.text : fit.soldTime;
  const soldUnit = fit.soldTime && typeof fit.soldTime === "object" ? String(fit.soldTime.unit || "") : "";
  const monthly = MONTHLY_SERVICE_KEYS.has(String(serviceKey || "")) || fit.monthly === true || soldUnit === "month";
  if (monthly) {
    return { days: MONTHLY_TIMELINE_DAYS, min: 1, max: 1, unit: "month", text: soldText ? String(soldText) : null, source: "monthly" };
  }
  let own = null;
  for (const [source, raw] of projectCandidates(project)) {
    const parsed = parseSoldTimeline(raw);
    if (parsed) {
      own = { ...parsed, source };
      break;
    }
  }
  const sold = soldText ? parseSoldTimeline(soldText) : null;
  if (sold) {
    if (own && own.days < sold.days && own.days >= fastestDays(sold)) return { ...own, soldDays: sold.days, shorter: true };
    return { ...sold, source: "sold", soldDays: sold.days };
  }
  if (own) return own;
  const fallbackText = fit.fallbackTime && typeof fit.fallbackTime === "object" ? fit.fallbackTime.text : fit.fallbackTime;
  if (fit.fallbackTime && typeof fit.fallbackTime === "object" && String(fit.fallbackTime.unit || "") === "month") {
    return { days: MONTHLY_TIMELINE_DAYS, min: 1, max: 1, unit: "month", text: fallbackText ? String(fallbackText) : null, source: "monthly" };
  }
  const fallback = fallbackText ? parseSoldTimeline(fallbackText) : null;
  if (fallback) return { ...fallback, source: "price-row" };
  return { days: DEFAULT_TIMELINE_DAYS, min: 6, max: 6, unit: "week", text: null, source: "default" };
};

const firstTimeline = (project, serviceKey = null, fit = null) => {
  if (fit && fit.on === true) return fittedTimeline(project, serviceKey, fit);
  const monthly = MONTHLY_SERVICE_KEYS.has(String(serviceKey || ""));
  for (const [source, raw] of projectCandidates(project)) {
    const parsed = parseTimeline(raw, { monthly });
    if (parsed) return { ...parsed, source };
  }
  if (monthly) return { days: MONTHLY_TIMELINE_DAYS, min: 1, max: 1, unit: "month", text: null, source: "monthly-default" };
  return { days: DEFAULT_TIMELINE_DAYS, min: 6, max: 6, unit: "week", text: null, source: "default" };
};

/** Keys from Project.verifiedTasks / completedTasks (an array, or JSON text of one). */
const toKeyList = (value) => {
  let list = value;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      list = [];
    }
  }
  if (list instanceof Set) list = [...list];
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map((item) => String(item ?? "").trim()).filter(Boolean))];
};

/**
 * Work already recorded on the project before the AI joined (pure).
 * done      = SOP task keys the project manager verified (Project.verifiedTasks)
 * submitted = keys the expert marked done that are not verified yet (Project.completedTasks)
 * -> { done: string[], submitted: string[] }
 */
export const progressFromProject = (project = {}) => {
  const done = toKeyList(project?.verifiedTasks);
  const doneSet = new Set(done);
  const submitted = toKeyList(project?.completedTasks).filter((key) => !doneSet.has(key));
  return { done, submitted };
};

/**
 * Pure. Marks a built plan with the work already recorded (see progressFromProject): a verified task
 * becomes COMPLETED (no due date needed), a submitted one CLAIMED_DONE, and a phase whose every task is
 * verified becomes APPROVED. Keys that are not in the plan are ignored. Returns a new plan; with no
 * matching keys the phases and tasks come back unchanged.
 */
export const applyProgressToPlan = (plan, progress = {}) => {
  if (!plan || !Array.isArray(plan.phases)) return plan;
  const done = new Set(toKeyList(progress?.done));
  const submitted = new Set(toKeyList(progress?.submitted));
  if (!done.size && !submitted.size) return plan;
  return {
    ...plan,
    phases: plan.phases.map((phase) => {
      const tasks = (phase.tasks || []).map((task) => {
        const key = task?.sopTaskKey ? String(task.sopTaskKey) : "";
        if (key && done.has(key)) return { ...task, status: TASK_STATUS.COMPLETED, dueDate: null };
        if (key && submitted.has(key) && task.status !== TASK_STATUS.COMPLETED) return { ...task, status: TASK_STATUS.CLAIMED_DONE };
        return task;
      });
      const allDone = tasks.length > 0 && tasks.every((task) => task.status === TASK_STATUS.COMPLETED);
      return allDone
        ? { ...phase, status: PHASE_STATUS.APPROVED, dueDate: null, weeklyTargets: [], tasks }
        : { ...phase, tasks };
    }),
  };
};

/**
 * Pure. project = { id, title, timeline, duration, description, featuresDeliverables, proposalJson }
 * sop = resolveForProject(...) result. Returns
 * { startDate, endDate, timeline, sopSource, serviceKey, phases: [{ sopPhaseId, name, order, startDate,
 *   dueDate, weeklyTargets: [{ weekStart, weekEnd, taskRefs }], tasks: [{ sopTaskKey, sopStep, title,
 *   description, doneDefinition, typicalDays, order, dueDate }] }] }
 * weekStart / weekEnd are IST "YYYY-MM-DD" (Monday / Saturday). Task `order` runs across the whole project
 * in SOP order (phase 1 step 1 = 1, ...). sopStep is the SOP step id (e.g. "w6").
 *
 * progress (optional, from progressFromProject): for a project that was already running before the AI
 * joined. Verified steps are not scheduled again (status COMPLETED, no due date; a fully verified phase is
 * APPROVED); the remaining steps share the remaining part of the timeline from the start day. Without
 * progress the result is exactly the plain plan.
 *
 * fit (optional, round 5, plan-fit.js): { on, soldTime: { text, unit }, monthly, fallbackTime } → the plan
 * fits the sold time (see fittedTimeline). Without it, or with on false, the plan is exactly as before.
 */
export const buildPlan = ({ project = {}, sop, startDate, now, progress = null, fit = null } = {}) => {
  const nowDate = typeof now === "function" ? now() : now instanceof Date ? now : new Date();
  const start = startDate ? new Date(startDate) : new Date(nowDate);
  if (Number.isNaN(start.getTime())) throw new Error("buildPlan: invalid startDate");
  const sopPhases = (Array.isArray(sop?.phases) ? sop.phases : [])
    .slice()
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  if (!sopPhases.length) throw new Error("buildPlan: the SOP has no phases");

  const doneKeys = new Set(toKeyList(progress?.done));
  const isDoneStep = (step) => Boolean(step?.sopTaskKey) && doneKeys.has(String(step.sopTaskKey));
  const stepsOf = (phase) => (Array.isArray(phase.steps) ? phase.steps : []);
  const openStepsOf = (phase) => stepsOf(phase).filter((step) => !isDoneStep(step));
  // A phase is scheduled while it has a step left (a phase without steps always is).
  const isScheduled = (phase) => !stepsOf(phase).length || openStepsOf(phase).length > 0;
  const stepWeight = (step) => (Number(step.typicalDays) > 0 ? Number(step.typicalDays) : 1);
  const phaseWeight = (steps) => steps.reduce((sum, step) => sum + stepWeight(step), 0) || 1;

  const scheduledPhases = sopPhases.filter(isScheduled);
  const anyDone = sopPhases.some((phase) => stepsOf(phase).some(isDoneStep));

  const startKey = istDateKey(start);
  const timeline = firstTimeline(project, sop?.serviceKey, fit);

  // Days for the work left: the whole timeline, or its share for the steps still open.
  let planDays = timeline.days;
  if (anyDone) {
    const totalWeight = sopPhases.reduce((sum, phase) => sum + phaseWeight(stepsOf(phase)), 0);
    const openWeight = scheduledPhases.reduce((sum, phase) => sum + phaseWeight(openStepsOf(phase)), 0);
    planDays = totalWeight > 0 ? Math.max(1, Math.ceil((timeline.days * openWeight) / totalWeight)) : timeline.days;
  }

  // End day: start + plan days, moved back to a working day, but long enough for one working day per phase.
  let endKey = addDaysKey(startKey, planDays);
  while (!isWorkingKey(endKey) && endKey > startKey) endKey = addDaysKey(endKey, -1);
  let days = workingKeysBetween(startKey, endKey);
  const minDays = scheduledPhases.length;
  while (days.length < minDays) {
    endKey = addDaysKey(endKey, 1);
    days = workingKeysBetween(startKey, endKey);
  }
  if (days.length) endKey = days[days.length - 1];

  const phaseEnds = allocateByWeight(
    scheduledPhases.map((phase) => phaseWeight(openStepsOf(phase))),
    days.length,
  );

  let order = 0;
  let previousEnd = 0;
  let scheduledIndex = 0;
  const phases = sopPhases.map((phase, pIndex) => {
    const steps = stepsOf(phase);
    const base = {
      sopPhaseId: phase.sopPhaseId != null ? String(phase.sopPhaseId) : null,
      name: String(phase.name || `Phase ${pIndex + 1}`),
      order: pIndex + 1,
    };
    const taskBase = (step) => {
      order += 1;
      return {
        sopTaskKey: step.sopTaskKey || null,
        sopStep: step.sopTaskId || null,
        title: String(step.title || "Task"),
        description: step.description || null,
        doneDefinition: step.doneDefinition || null,
        typicalDays: Number(step.typicalDays) || 1,
        order,
        // WS-B2: what the client must send for this step (kept in the plan; the engine reads the live
        // SOP for running projects, so these are not stored on the task row).
        ...(typeof step.needsClientInput === "boolean" ? { needsClientInput: step.needsClientInput } : {}),
        ...(step.clientLabel ? { clientLabel: String(step.clientLabel) } : {}),
        ...(step.clientAsk ? { clientAsk: String(step.clientAsk) } : {}),
        ...(Number.isInteger(step.inputDueDays) ? { inputDueDays: step.inputDueDays } : {}),
        // Round 5 (P4): the client provides it, no expert work (task-roles.js withLeadRoles: the client leads it).
        ...(typeof step.clientProvides === "boolean" ? { clientProvides: step.clientProvides } : {}),
      };
    };

    if (!isScheduled(phase)) {
      // Every step was verified before the AI joined.
      return {
        ...base,
        status: PHASE_STATUS.APPROVED,
        startDate: null,
        dueDate: null,
        weeklyTargets: [],
        tasks: steps.map((step) => ({ ...taskBase(step), status: TASK_STATUS.COMPLETED, dueDate: null })),
      };
    }

    const phaseEnd = phaseEnds[scheduledIndex];
    scheduledIndex += 1;
    const windowStart = previousEnd; // exclusive index
    const windowLength = Math.max(1, phaseEnd - windowStart);
    const openSteps = openStepsOf(phase);
    const taskEnds = allocateByWeight(
      openSteps.map((step) => Number(step.typicalDays) || 1),
      windowLength,
    );
    let openIndex = 0;
    const tasks = steps.map((step) => {
      if (isDoneStep(step)) return { ...taskBase(step), status: TASK_STATUS.COMPLETED, dueDate: null, dueKey: null };
      const dayIndex = Math.min(phaseEnd, windowStart + taskEnds[openIndex]); // 1-based
      openIndex += 1;
      return {
        ...taskBase(step),
        dueDate: dueAt(days[Math.max(0, dayIndex - 1)]),
        dueKey: days[Math.max(0, dayIndex - 1)],
      };
    });

    const weeks = new Map();
    for (const task of tasks) {
      if (!task.dueKey) continue;
      const weekStart = mondayOf(task.dueKey);
      if (!weeks.has(weekStart)) weeks.set(weekStart, { weekStart, weekEnd: addDaysKey(weekStart, 5), taskRefs: [] });
      weeks.get(weekStart).taskRefs.push(task.sopTaskKey || `order:${task.order}`);
    }

    const phaseStartKey = days[Math.min(days.length - 1, windowStart)];
    previousEnd = phaseEnd;
    return {
      ...base,
      startDate: atIst(phaseStartKey, 9),
      dueDate: dueAt(days[phaseEnd - 1]),
      weeklyTargets: [...weeks.values()],
      tasks: tasks.map(({ dueKey, ...task }) => task),
    };
  });

  return {
    startDate: start,
    endDate: dueAt(endKey),
    timeline: {
      source: timeline.source,
      text: timeline.text,
      days: timeline.days,
      // Round 5 (P4): only when the plan was fitted to the sold time.
      ...(fit && fit.on === true ? { fitted: true, ...(timeline.soldDays ? { soldDays: timeline.soldDays } : {}), ...(timeline.shorter ? { shorter: true } : {}) } : {}),
    },
    sopSource: sop?.source || null,
    serviceKey: sop?.serviceKey || null,
    phases,
  };
};

// ---------------------------------------------------------------------------------------------
// Plan store
// ---------------------------------------------------------------------------------------------

const badRequest = (message, code = "AIPM_INVALID_EDIT") => {
  const error = new Error(message);
  error.statusCode = 400;
  error.code = code;
  return error;
};
const notFound = (message) => {
  const error = new Error(message);
  error.statusCode = 404;
  error.code = "AIPM_NOT_FOUND";
  return error;
};

const TASK_STATUSES = new Set(Object.values(TASK_STATUS));
const WAITING_VALUES = new Set(Object.values(WAITING_ON));
// A plan task's lead role (task-roles.js LEAD_ROLE) -> AiPmTask.waitingOn; no role -> the expert, as before.
const LEAD_WAITING = { CLIENT: WAITING_ON.CLIENT, EXPERT: WAITING_ON.FREELANCER, PM: WAITING_ON.CATALANCE };
const waitingOnOfLead = (role) => LEAD_WAITING[role] || WAITING_ON.FREELANCER;

/** Accepts a Date, ISO string, or "YYYY-MM-DD" (IST day, due at DUE_HOUR). Rejects Sundays. */
export const parseDueDate = (value) => {
  if (value === null) return null;
  let date;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) date = dueAt(value.trim());
  else date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) throw badRequest("dueDate is not a valid date");
  if (!isWorkingDay(date)) throw badRequest("dueDate must be a working day (Monday to Saturday)");
  return date;
};

const cleanText = (value, field, { max, allowEmpty = false, nullable = false }) => {
  if (value === null && nullable) return null;
  if (typeof value !== "string") throw badRequest(`${field} must be text`);
  const text = value.trim();
  if (!text && !allowEmpty) {
    if (nullable) return null;
    throw badRequest(`${field} cannot be empty`);
  }
  if (text.length > max) throw badRequest(`${field} is too long (max ${max})`);
  return text;
};

const TASK_EDIT_FIELDS = {
  title: (v) => cleanPlanItemName(cleanText(v, "title", { max: 300 })), // round 7 (S2): no status word on the end
  description: (v) => cleanText(v, "description", { max: 5000, nullable: true }),
  doneDefinition: (v) => cleanText(v, "doneDefinition", { max: 600, nullable: true }),
  dueDate: (v) => parseDueDate(v),
  status: (v) => {
    const status = String(v || "").trim().toUpperCase();
    if (!TASK_STATUSES.has(status)) throw badRequest(`status must be one of ${[...TASK_STATUSES].join(", ")}`);
    return status;
  },
  waitingOn: (v) => {
    const waitingOn = String(v || "").trim().toUpperCase();
    if (!WAITING_VALUES.has(waitingOn)) throw badRequest(`waitingOn must be one of ${[...WAITING_VALUES].join(", ")}`);
    return waitingOn;
  },
  order: (v) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 100000) throw badRequest("order must be a whole number 0 or more");
    return n;
  },
};

const PHASE_EDIT_FIELDS = {
  // Round 7 (S2): a renamed part keeps no status word on its end ("... In progress").
  name: (v) => cleanPlanItemName(cleanText(v, "name", { max: 160 })),
  dueDate: (v) => parseDueDate(v),
};

const validatePatch = (patch, allowed, what) => {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw badRequest("patch must be an object");
  const keys = Object.keys(patch);
  if (!keys.length) throw badRequest("patch is empty");
  const unknown = keys.filter((key) => !Object.prototype.hasOwnProperty.call(allowed, key));
  if (unknown.length) {
    throw badRequest(`These ${what} fields cannot be edited: ${unknown.join(", ")}. Allowed: ${Object.keys(allowed).join(", ")}`);
  }
  const data = {};
  for (const key of keys) data[key] = allowed[key](patch[key]);
  return data;
};

export const createPlanStore = ({ prisma, now = () => new Date() } = {}) => {
  /**
   * Creates AiPmPhase + AiPmTask rows in one transaction. Refuses when the project already has phases,
   * unless { replace: true } (then old phases and tasks of THIS project are deleted first).
   * Also sets AiPmProject.endDate. weeklyTargets are stored as [{ weekStart, weekEnd, taskRefs, taskIds }].
   */
  const savePlan = async (aiProjectId, plan, { replace = false } = {}) => {
    if (!aiProjectId) throw badRequest("aiProjectId is required", "AIPM_INVALID_PLAN");
    if (!plan || !Array.isArray(plan.phases) || !plan.phases.length) throw badRequest("plan has no phases", "AIPM_INVALID_PLAN");

    return prisma.$transaction(async (tx) => {
      const existing = await tx.aiPmPhase.count({ where: { aiProjectId } });
      if (existing > 0) {
        if (!replace) throw badRequest("A plan is already saved for this project", "AIPM_PLAN_EXISTS");
        await tx.aiPmTask.deleteMany({ where: { aiProjectId } });
        await tx.aiPmPhase.deleteMany({ where: { aiProjectId } });
      }

      const savedPhases = [];
      for (const phase of plan.phases) {
        const phaseRow = await tx.aiPmPhase.create({
          data: {
            aiProjectId,
            sopPhaseId: phase.sopPhaseId ?? null,
            name: String(phase.name || "Phase"),
            order: Number(phase.order) || savedPhases.length + 1,
            dueDate: phase.dueDate ? new Date(phase.dueDate) : null,
            // APPROVED only for a phase verified in Catalance before the AI joined (see applyProgressToPlan).
            ...(phase.status === PHASE_STATUS.APPROVED
              ? { status: PHASE_STATUS.APPROVED, paymentStepStatus: PAYMENT_STEP.CONFIRMED }
              : { status: PHASE_STATUS.PENDING }),
            weeklyTargets: [],
          },
        });
        const idByRef = new Map();
        const taskRows = [];
        for (const task of phase.tasks || []) {
          const row = await tx.aiPmTask.create({
            data: {
              aiProjectId,
              phaseId: phaseRow.id,
              sopTaskKey: task.sopTaskKey ?? null,
              sopStep: task.sopStep ?? null,
              title: String(task.title || "Task"),
              description: task.description ?? null,
              doneDefinition: task.doneDefinition ?? null,
              order: Number(task.order) || 0,
              dueDate: task.dueDate ? new Date(task.dueDate) : null,
              // Work recorded before the AI joined: verified -> COMPLETED, marked done by the expert -> CLAIMED_DONE.
              // A task not started waits on its lead role (task-roles.js withLeadRoles: CLIENT, EXPERT or PM).
              ...(task.status === TASK_STATUS.COMPLETED
                ? { status: TASK_STATUS.COMPLETED, waitingOn: WAITING_ON.NONE, completedAt: now() }
                : task.status === TASK_STATUS.CLAIMED_DONE
                  ? { status: TASK_STATUS.CLAIMED_DONE, waitingOn: WAITING_ON.FREELANCER }
                  : { status: TASK_STATUS.TODO, waitingOn: waitingOnOfLead(task.leadRole) }),
            },
          });
          idByRef.set(task.sopTaskKey || `order:${task.order}`, row.id);
          taskRows.push(row);
        }
        const weeklyTargets = (phase.weeklyTargets || []).map((week) => ({
          weekStart: week.weekStart,
          weekEnd: week.weekEnd,
          taskRefs: week.taskRefs || [],
          taskIds: (week.taskRefs || []).map((ref) => idByRef.get(ref)).filter(Boolean),
        }));
        const updatedPhase = await tx.aiPmPhase.update({ where: { id: phaseRow.id }, data: { weeklyTargets } });
        savedPhases.push({ ...(updatedPhase || phaseRow), weeklyTargets, tasks: taskRows });
      }

      if (plan.endDate && tx.aiPmProject?.update) {
        await tx.aiPmProject.update({ where: { id: aiProjectId }, data: { endDate: new Date(plan.endDate) } });
      }
      return { phases: savedPhases };
    });
  };

  /**
   * Human PM edit of one task ({ taskId, patch }) or one phase ({ phaseId, patch }).
   * Task fields: title, description, doneDefinition, dueDate, status, waitingOn, order.
   * Phase fields: name, dueDate. Anything else is refused (400). Scoped to aiProjectId.
   * -> { kind: "task"|"phase", before, after, changes: [{ field, from, to }], editedById }
   */
  const applyEdit = async (aiProjectId, { taskId, phaseId, patch } = {}, { userId = null } = {}) => {
    if (!aiProjectId) throw badRequest("aiProjectId is required");
    if (!taskId && !phaseId) throw badRequest("taskId or phaseId is required");
    const isTask = Boolean(taskId);
    const data = validatePatch(patch, isTask ? TASK_EDIT_FIELDS : PHASE_EDIT_FIELDS, isTask ? "task" : "phase");

    return prisma.$transaction(async (tx) => {
      const model = isTask ? tx.aiPmTask : tx.aiPmPhase;
      const id = isTask ? taskId : phaseId;
      const before = await model.findFirst({ where: { id, aiProjectId } });
      if (!before) throw notFound(isTask ? "Task not found in this project" : "Phase not found in this project");

      if (isTask && data.status) {
        if (data.status === TASK_STATUS.COMPLETED && !before.completedAt) data.completedAt = now();
        if (data.status !== TASK_STATUS.COMPLETED && before.completedAt && before.status === TASK_STATUS.COMPLETED) {
          data.completedAt = null;
        }
      }
      const after = await model.update({ where: { id }, data });
      const changes = Object.keys(data).map((field) => ({ field, from: before[field] ?? null, to: data[field] ?? null }));
      return { kind: isTask ? "task" : "phase", before, after, changes, editedById: userId || null };
    });
  };

  /**
   * Adds a task to a phase of this project (change-request tasks and PM-added tasks). The task goes after
   * every existing task (order = highest order in the project + 1). Change requests: isChangeRequest true
   * and revisionRound 1..REVISION_ROUND_CEILING (the round after the included ones is an escalation, never a task).
   */
  const addTask = async (aiProjectId, phaseId, fields = {}) => {
    if (!aiProjectId) throw badRequest("aiProjectId is required");
    if (!phaseId) throw badRequest("phaseId is required");
    const title = cleanText(fields.title, "title", { max: 300 });
    const isChangeRequest = Boolean(fields.isChangeRequest);
    let revisionRound = null;
    if (fields.revisionRound !== undefined && fields.revisionRound !== null) {
      revisionRound = Number(fields.revisionRound);
      if (!Number.isInteger(revisionRound) || revisionRound < 1) throw badRequest("revisionRound must be 1 or more");
      if (revisionRound > REVISION_ROUND_CEILING) {
        throw badRequest(`Only ${REVISION_ROUND_CEILING} revision rounds per phase; escalate the next one`, "AIPM_REVISION_LIMIT");
      }
    }
    const data = {
      aiProjectId,
      phaseId,
      title,
      description: fields.description === undefined ? null : cleanText(fields.description, "description", { max: 5000, nullable: true }),
      doneDefinition:
        fields.doneDefinition === undefined ? null : cleanText(fields.doneDefinition, "doneDefinition", { max: 600, nullable: true }),
      dueDate: fields.dueDate === undefined || fields.dueDate === null ? null : parseDueDate(fields.dueDate),
      status: fields.status === undefined ? TASK_STATUS.TODO : TASK_EDIT_FIELDS.status(fields.status),
      waitingOn: fields.waitingOn === undefined ? WAITING_ON.FREELANCER : TASK_EDIT_FIELDS.waitingOn(fields.waitingOn),
      sopTaskKey: typeof fields.sopTaskKey === "string" && fields.sopTaskKey.trim() ? fields.sopTaskKey.trim() : null,
      sopStep: typeof fields.sopStep === "string" && fields.sopStep.trim() ? fields.sopStep.trim() : null,
      isChangeRequest,
      revisionRound,
      sourceMessageId: typeof fields.sourceMessageId === "string" ? fields.sourceMessageId : null,
    };

    return prisma.$transaction(async (tx) => {
      const phase = await tx.aiPmPhase.findFirst({ where: { id: phaseId, aiProjectId } });
      if (!phase) throw notFound("Phase not found in this project");
      const last = await tx.aiPmTask.findFirst({
        where: { aiProjectId },
        orderBy: { order: "desc" },
        select: { order: true },
      });
      const order = (Number(last?.order) || 0) + 1;
      return tx.aiPmTask.create({ data: { ...data, order } });
    });
  };

  return { savePlan, applyEdit, addTask };
};
