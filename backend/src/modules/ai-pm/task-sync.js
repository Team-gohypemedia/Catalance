// One task list for a project: the SOP tasks with Catalance's own record (Project.completedTasks /
// verifiedTasks, keys "<phase>-<id>") merged with the AI project manager's rows (AiPmTask, same keys in
// sopTaskKey). The rule, used by the AI PM engine before its daily run, afternoon run and sweep, and by the
// project health (projects/project-health.js):
//
//   - a task is done when either side says so (verified or marked done in Catalance; VERIFIED, APPROVED or
//     COMPLETED in the AI PM), and verified when Catalance verified it or the client approved it (COMPLETED);
//   - a task that is done but not verified waits on the CLIENT, who checks it (unless the client asked for
//     a change on it: then it waits on the expert);
//   - a task that is not done waits on its lead role (task-roles.js); a task the AI PM has on hold or that
//     was reported done keeps who the AI PM says it waits on (the client's files, a blocker, a link check).
//
// mergeTaskState(...)  the merged list (pure)
// mergeOneTask(...)    the rule for one task (pure)
// aiTaskSyncPatch(...) what to write to one AiPmTask row so the AI PM follows Catalance (pure)

import { TASK_STATUS, WAITING_ON } from "./constants.js";
import { atIst } from "./clock.js";
import { LEAD_ROLE, leadRoleOfTask, leadRolesFromSop, projectSop, roleOfWaitingOn, sopTaskLeadRole, waitingOnForRole } from "./task-roles.js";

const AI_DONE = [TASK_STATUS.VERIFIED, TASK_STATUS.APPROVED, TASK_STATUS.COMPLETED];
const HELD = [TASK_STATUS.BLOCKED, TASK_STATUS.CLAIMED_DONE];
const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DUE_HOUR = 18; // like the plan's due dates: 6 pm India time

/** Project.completedTasks / verifiedTasks (an array, a Set or JSON text of an array) -> Set of keys. */
export const taskKeySet = (value) => {
  let list = value;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      list = [];
    }
  }
  if (list instanceof Set) list = [...list];
  if (!Array.isArray(list)) return new Set();
  return new Set(list.map((item) => String(item ?? "").trim()).filter(Boolean));
};

/**
 * The rule for one task. role: its lead role (CLIENT | EXPERT | PM) or null; completed / verified: what
 * Catalance says; aiTask: the AiPmTask row or null.
 * -> { done, verified, cancelled, waitingOn: "CLIENT" | "EXPERT" | "PM" | "NONE" }
 */
export const mergeOneTask = ({ role = null, completed = false, verified = false, aiTask = null } = {}) => {
  const status = aiTask?.status || null;
  const aiDone = AI_DONE.includes(status);
  const isVerified = Boolean(verified) || status === TASK_STATUS.COMPLETED;
  const done = isVerified || Boolean(completed) || aiDone;
  const cancelled = status === TASK_STATUS.CANCELLED && !done;
  let waitingOn;
  if (cancelled || isVerified) waitingOn = "NONE";
  else if (done) waitingOn = aiDone && aiTask?.waitingOn === WAITING_ON.FREELANCER ? LEAD_ROLE.EXPERT : LEAD_ROLE.CLIENT;
  else if (status === TASK_STATUS.CLAIMED_DONE && role && role !== LEAD_ROLE.EXPERT && aiTask?.waitingOn === WAITING_ON.FREELANCER) waitingOn = LEAD_ROLE.PM;
  else if (HELD.includes(status) && aiTask?.waitingOn && aiTask.waitingOn !== WAITING_ON.NONE) waitingOn = roleOfWaitingOn(aiTask.waitingOn);
  else waitingOn = role || (aiTask?.waitingOn && aiTask.waitingOn !== WAITING_ON.NONE ? roleOfWaitingOn(aiTask.waitingOn) : LEAD_ROLE.EXPERT);
  return { done, verified: isVerified, cancelled, waitingOn };
};

const dueOf = (aiTask, sopTask) => {
  if (aiTask?.dueDate) return new Date(aiTask.dueDate);
  const timeline = String(sopTask?.timeline || "").trim();
  return DAY_KEY_RE.test(timeline) ? atIst(timeline, DUE_HOUR) : null;
};

/**
 * The project's one task list. project: { customSop, title, completedTasks, verifiedTasks } (a `sop` given
 * here is used instead of the project's). aiTasks: the AI PM's rows for the project ([] when the AI does
 * not run on it). includeExtra: also list the AI PM's tasks that are not SOP steps (client changes and tasks
 * a project manager added); off by default, so the list matches the project page.
 * -> [{ key, title, phase, role, done, verified, cancelled, held, waitingOn, dueDate, status, aiTaskId, extra }]
 *    in SOP order (extra tasks last). status: the AI PM status when it has the task, else
 *    "VERIFIED" | "COMPLETED" | "PENDING" like the project page.
 */
export const mergeTaskState = ({ project = {}, sop = null, aiTasks = [], includeExtra = false } = {}) => {
  const steps = (sop && Array.isArray(sop.tasks) ? sop : projectSop(project)).tasks.filter((task) => task && task.id !== undefined && task.id !== null);
  const completed = taskKeySet(project?.completedTasks);
  const verified = taskKeySet(project?.verifiedTasks);
  const rows = Array.isArray(aiTasks) ? aiTasks.filter(Boolean) : [];
  const byKey = new Map();
  for (const row of rows) {
    const key = typeof row.sopTaskKey === "string" ? row.sopTaskKey.trim() : "";
    if (key && !row.isChangeRequest && !byKey.has(key)) byKey.set(key, row);
  }
  const used = new Set();
  const list = steps.map((step) => {
    const key = `${step.phase}-${step.id}`;
    const aiTask = byKey.get(key) || null;
    if (aiTask) used.add(aiTask);
    const role = sopTaskLeadRole(step);
    const merged = mergeOneTask({ role, completed: completed.has(key), verified: verified.has(key), aiTask });
    return {
      key,
      title: String(step.title || aiTask?.title || "Task"),
      phase: String(step.phase),
      role,
      ...merged,
      held: Boolean(step.isHeld),
      dueDate: dueOf(aiTask, step),
      status: aiTask?.status || (verified.has(key) ? "VERIFIED" : completed.has(key) ? "COMPLETED" : "PENDING"),
      aiTaskId: aiTask?.id || null,
      extra: false,
    };
  });
  if (!includeExtra) return list;
  const roles = leadRolesFromSop({ tasks: steps });
  for (const row of rows) {
    if (used.has(row) || row.status === TASK_STATUS.CANCELLED) continue;
    const role = leadRoleOfTask(row, roles) || roleOfWaitingOn(row.waitingOn || WAITING_ON.FREELANCER);
    const merged = mergeOneTask({ role: role === "NONE" ? null : role, aiTask: row });
    list.push({
      key: row.sopTaskKey || null,
      title: String(row.title || "Task"),
      phase: null,
      role: role === "NONE" ? null : role,
      ...merged,
      held: false,
      dueDate: row.dueDate ? new Date(row.dueDate) : null,
      status: row.status,
      aiTaskId: row.id || null,
      extra: true,
    });
  }
  return list;
};

/**
 * What to write to one AiPmTask row so the AI PM follows Catalance and the SOP's lead role, or null.
 *   - verified in Catalance -> COMPLETED (waits on nobody);
 *   - marked done in Catalance, not verified -> VERIFIED, waiting on the CLIENT (unless the AI PM already
 *     has it as checked work);
 *   - otherwise a task not started or in progress waits on its lead role; a task reported done that is not
 *     the expert's waits on the project manager, not on the expert.
 * Never touches COMPLETED or CANCELLED rows. -> { data, why } | null
 */
export const aiTaskSyncPatch = (aiTask, { role = null, completed = false, verified = false, now = new Date() } = {}) => {
  if (!aiTask || [TASK_STATUS.COMPLETED, TASK_STATUS.CANCELLED].includes(aiTask.status)) return null;
  const at = new Date(now);
  if (verified) return { data: { status: TASK_STATUS.COMPLETED, waitingOn: WAITING_ON.NONE, completedAt: at }, why: "verified in Catalance" };
  if (completed) {
    if ([TASK_STATUS.VERIFIED, TASK_STATUS.APPROVED].includes(aiTask.status)) return null;
    return { data: { status: TASK_STATUS.VERIFIED, waitingOn: WAITING_ON.CLIENT, verifiedAt: at }, why: "marked done in Catalance: waits for the client to check it" };
  }
  const want = waitingOnForRole(role);
  if (!want) return null;
  if ([TASK_STATUS.TODO, TASK_STATUS.IN_PROGRESS].includes(aiTask.status) && aiTask.waitingOn !== want) {
    return { data: { waitingOn: want }, why: `the SOP says the ${role === LEAD_ROLE.PM ? "project manager" : role === LEAD_ROLE.CLIENT ? "client" : "expert"} leads this task` };
  }
  if (aiTask.status === TASK_STATUS.CLAIMED_DONE && role !== LEAD_ROLE.EXPERT && aiTask.waitingOn === WAITING_ON.FREELANCER && !aiTask.isChangeRequest) {
    return { data: { waitingOn: WAITING_ON.CATALANCE }, why: "reported done on a task the expert does not lead: the project manager checks it" };
  }
  return null;
};
