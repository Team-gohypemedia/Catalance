// Who does an SOP task when its role in the SOP editor is left on "Usual person".
//
// One rule for the project page (ProjectDetailsPage) and the backend (backend/src/modules/ai-pm/task-roles.js,
// used by the AI project manager and the project health): the two must never disagree about who a task waits on.
//
// Today such a task is the expert's, as the AI project manager has always sent it. A task can still go to the
// client or the project manager by choosing that role in the SOP editor.
//
// To give a whole part to someone else by default, add it here, for example { "1": "CLIENT", "4": "PROJECT_MANAGER" }.
// That changes running projects too (the AI stops reminding the expert about those parts), so agree it first.
export const SOP_PHASE_DEFAULT_ROLE = Object.freeze({});

/** SOP phase id -> "CLIENT" | "FREELANCER" | "PROJECT_MANAGER" for a task with no role set. */
export const defaultSopTaskRole = (phaseId) => SOP_PHASE_DEFAULT_ROLE[String(phaseId ?? "").trim()] || "FREELANCER";
