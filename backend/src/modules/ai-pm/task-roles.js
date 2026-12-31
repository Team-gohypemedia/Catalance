// Who leads each task (the person the task is sent to), worked out from the project's SOP the same way
// the project page does it (src/modules/project-manager/pages/ProjectDetailsPage.jsx):
//
//   the SOP task's own `assignedRole` (SopEditorDialog: CLIENT | FREELANCER | PROJECT_MANAGER), else the
//   default for its phase from src/shared/lib/sop-task-roles.js (today: the expert, for every phase).
//   Round 5 (P4), inside the AI PM: a step the client provides (AI PM SOP step clientProvides, e.g. "Get the
//   logo and photos from the client") is the client's unless the SOP gives it to the project manager.
//
// The SOP is Project.customSop, else the service template from the project title (getSopFromTitle), with
// task keys "<phase>-<id>" (the same keys as Project.completedTasks / verifiedTasks and AiPmTask.sopTaskKey).
//
// AiPmTask.waitingOn keeps the role in the values the AI PM already uses: EXPERT -> FREELANCER,
// CLIENT -> CLIENT, PM -> CATALANCE (the Catalance team, that is the project manager).
//
// Pure: nothing here reads the database or changes anything.

import { WAITING_ON } from "./constants.js";
import { getSopFromTitle } from "../../../../src/shared/data/sopTemplates.js";
import { defaultSopTaskRole } from "../../../../src/shared/lib/sop-task-roles.js";

export const LEAD_ROLE = Object.freeze({ CLIENT: "CLIENT", EXPERT: "EXPERT", PM: "PM" });

const ROLE_WORDS = new Map([
  ["CLIENT", LEAD_ROLE.CLIENT],
  ["FREELANCER", LEAD_ROLE.EXPERT],
  ["EXPERT", LEAD_ROLE.EXPERT],
  ["PROJECT_MANAGER", LEAD_ROLE.PM],
  ["PM", LEAD_ROLE.PM],
  ["MANAGER", LEAD_ROLE.PM],
]);

/** "FREELANCER" / "PROJECT_MANAGER" / "CLIENT" (any case) -> EXPERT / PM / CLIENT; anything else -> null. */
export const normalizeLeadRole = (value) => ROLE_WORDS.get(String(value ?? "").trim().toUpperCase().replace(/[\s-]+/g, "_")) || null;

/** The role of a task with no assignedRole, shared with the project page (sop-task-roles.js): EXPERT unless a part is set there. */
export const phaseLeadRole = (phaseId) => normalizeLeadRole(defaultSopTaskRole(phaseId)) || LEAD_ROLE.EXPERT;

/** One SOP task ({ id, phase, assignedRole? }) -> its lead role. */
export const sopTaskLeadRole = (task) => normalizeLeadRole(task?.assignedRole) || phaseLeadRole(task?.phase);

const parseSop = (value) => {
  let sop = value;
  if (typeof sop === "string") {
    try {
      sop = JSON.parse(sop);
    } catch {
      sop = null;
    }
  }
  return sop && typeof sop === "object" && Array.isArray(sop.tasks) ? sop : null;
};

/** The project's SOP ({ phases, tasks }): Project.customSop, else the template for its title. */
export const projectSop = (project = {}) => parseSop(project?.customSop) || parseSop(getSopFromTitle(String(project?.title || ""))) || { phases: [], tasks: [] };

/** SOP -> Map("<phase>-<id>" -> lead role). */
export const leadRolesFromSop = (sop) => {
  const roles = new Map();
  for (const task of Array.isArray(sop?.tasks) ? sop.tasks : []) {
    if (!task || task.id === undefined || task.id === null || task.phase === undefined || task.phase === null) continue;
    roles.set(`${task.phase}-${task.id}`, sopTaskLeadRole(task));
  }
  return roles;
};

/** Project ({ customSop, title }) -> Map(sop task key -> lead role). */
export const leadRolesForProject = (project) => leadRolesFromSop(projectSop(project));

/**
 * Round 5 (P4): a "collection" step (the client provides it, no expert work: SOP step clientProvides, see
 * sop-library.js stepClientFields and client-wording.js isCollectionTitle) is the client's, unless the SOP
 * gives it to the project manager. Inside the AI PM only (the step meta comes from the AI PM SOP library), so
 * the expert never gets it as a task and the task sync keeps it waiting on the client.
 */
const collectionRole = (role, clientProvides) => (clientProvides === true && role !== LEAD_ROLE.PM ? LEAD_ROLE.CLIENT : role);

/**
 * The lead role of an AiPmTask (or a plan task): a client change is always the expert's work; an SOP task
 * takes the role of its key (a key the SOP no longer has uses the phase rule on the key's phase); a task
 * without an SOP key (added by the project manager) has no role here -> null (its waitingOn decides).
 * meta (optional, round 5): Map(sopTaskKey -> { clientProvides }) from client-inputs.js loadMeta.
 */
export const leadRoleOfTask = (task, roles = null, meta = null) => {
  if (!task) return null;
  if (task.isChangeRequest) return LEAD_ROLE.EXPERT;
  const key = typeof task.sopTaskKey === "string" ? task.sopTaskKey.trim() : "";
  if (!key) return null;
  const known = roles instanceof Map ? roles.get(key) : null;
  const dash = key.indexOf("-");
  const role = known || phaseLeadRole(dash > 0 ? key.slice(0, dash) : "");
  return collectionRole(role, meta instanceof Map ? meta.get(key)?.clientProvides : undefined);
};

/** Lead role -> the AiPmTask.waitingOn value (EXPERT -> FREELANCER, CLIENT -> CLIENT, PM -> CATALANCE). */
export const waitingOnForRole = (role) =>
  role === LEAD_ROLE.CLIENT ? WAITING_ON.CLIENT : role === LEAD_ROLE.PM ? WAITING_ON.CATALANCE : role === LEAD_ROLE.EXPERT ? WAITING_ON.FREELANCER : null;

/** AiPmTask.waitingOn -> "CLIENT" | "EXPERT" | "PM" | "NONE" (the words the project health uses). */
export const roleOfWaitingOn = (waitingOn) =>
  waitingOn === WAITING_ON.CLIENT ? LEAD_ROLE.CLIENT : waitingOn === WAITING_ON.CATALANCE ? LEAD_ROLE.PM : waitingOn === WAITING_ON.NONE ? "NONE" : LEAD_ROLE.EXPERT;

/** Is this task the expert's to do? SOP tasks by their role; tasks without a role by their waitingOn. */
export const isExpertLead = (task, roles = null, meta = null) => {
  const role = leadRoleOfTask(task, roles, meta);
  if (role) return role === LEAD_ROLE.EXPERT;
  return (task?.waitingOn || WAITING_ON.FREELANCER) === WAITING_ON.FREELANCER;
};

/** Is this task the client's to do? */
export const isClientLead = (task, roles = null, meta = null) => {
  const role = leadRoleOfTask(task, roles, meta);
  if (role) return role === LEAD_ROLE.CLIENT;
  return task?.waitingOn === WAITING_ON.CLIENT;
};

/**
 * A built plan with each task's lead role (`leadRole`), for the plan store to save as waitingOn. Pure.
 * Round 5 (P4): a plan task the client provides (clientProvides, from the SOP) starts waiting on the client.
 */
export const withLeadRoles = (plan, roles = null) => {
  if (!plan || !Array.isArray(plan.phases)) return plan;
  return {
    ...plan,
    phases: plan.phases.map((phase) => ({
      ...phase,
      tasks: (phase.tasks || []).map((task) => {
        const base = leadRoleOfTask(task, roles);
        const leadRole = base && !task.isChangeRequest ? collectionRole(base, task.clientProvides) : base;
        return leadRole ? { ...task, leadRole } : task;
      }),
    })),
  };
};
