// Rules for "Assign human PM" (AssignPmDialog) and "Give back to AI" (GiveBackToAiButton).
// Built from GET /pm/managers → [{ id, name, runningProjects, waitingDecisions, capacity, atCapacity, isYou }]
// and the POST /pm/projects/:id/assign-pm answer ({ data, history, notified, message }).
// Pure, so node:test covers it (src/shared/lib/__tests__/pm-assign.test.mjs).

// The server's limits for the reason and the note (backend pm-handover.js).
export const REASON_MIN_LENGTH = 3;
export const REASON_MAX_LENGTH = 300;

/** True for an admin account (role or extra roles): the lead PM, who may also force an assignment. */
export const isAdminUser = (user) =>
  [user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])].some(
    (role) => String(role ?? "").trim().toUpperCase() === "ADMIN"
  );

/**
 * round 7 (S3): who sees "Assign human PM" (Home lines, the side panel, More actions). Only an admin
 * assigns or changes a project manager; the server refuses anyone else (pm-handover.js assignPm).
 */
export const canAssignPm = (user) => isAdminUser(user);

const toCount = (value) => {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
};

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

const joinAnd = (items) =>
  items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

/** How full a PM is, 0 to 100, or null when they have no limit. */
export const capacityPercent = (manager) => {
  const capacity = toCount(manager?.capacity);
  if (!capacity) return null;
  return Math.min(100, Math.round((toCount(manager?.runningProjects) / capacity) * 100));
};

/** "3 running projects · 1 decision waiting". */
export const managerLoadText = (manager) =>
  `${plural(toCount(manager?.runningProjects), "running project", "running projects")} · ${plural(
    toCount(manager?.waitingDecisions),
    "decision",
    "decisions"
  )} waiting`;

/** "8 of 10 projects", "Full: 10 of 10 projects" or "No limit". */
export const capacityText = (manager) => {
  const capacity = toCount(manager?.capacity);
  if (!capacity) return "No limit";
  const text = `${toCount(manager?.runningProjects)} of ${capacity} projects`;
  return manager?.atCapacity ? `Full: ${text}` : text;
};

/** True when the PM already manages the project (picking them only takes the chat over from the AI). */
export const isCurrentManager = (manager, currentManagerId) =>
  Boolean(String(currentManagerId ?? "").trim()) && String(manager?.id ?? "") === String(currentManagerId).trim();

/**
 * A PM at capacity cannot be picked, except by an admin, who sees "Assign anyway" (force: true).
 * The project's own PM is never blocked: the server skips the capacity check for them.
 * → { full, disabled, needsForce }
 */
export const managerOptionState = (manager, { isAdmin = false, currentManagerId = "" } = {}) => {
  const full = Boolean(manager?.atCapacity);
  if (isCurrentManager(manager, currentManagerId)) return { full, disabled: false, needsForce: false };
  return { full, disabled: full && !isAdmin, needsForce: full && Boolean(isAdmin) };
};

/** The submit button's words for the picked PM. */
export const assignButtonLabel = (manager, { isAdmin = false, currentManagerId = "" } = {}) =>
  manager && managerOptionState(manager, { isAdmin, currentManagerId }).needsForce ? "Assign anyway" : "Assign";

/** "" when the form can be sent, else what to fix. */
export const assignFormError = ({ pmId, reason } = {}) => {
  if (!String(pmId ?? "").trim()) return "Choose a project manager.";
  const text = String(reason ?? "").trim().replace(/\s+/g, " ");
  if (!text) return "Write why you are handing this project over.";
  if (text.length < REASON_MIN_LENGTH) return `Write a reason of at least ${REASON_MIN_LENGTH} characters.`;
  if (text.length > REASON_MAX_LENGTH) return `Keep the reason under ${REASON_MAX_LENGTH} characters.`;
  return "";
};

/** The POST body: { pmId, reason, force? }. force is sent only when true. */
export const assignRequestBody = ({ pmId, reason, force = false } = {}) => ({
  pmId: String(pmId ?? "").trim(),
  reason: String(reason ?? "").trim(),
  ...(force ? { force: true } : {}),
});

/** "We told Asha Rao, the client and the expert." from the answer's `notified`. */
export const notifiedText = (notified, { managerName = "", managerIsYou = false } = {}) => {
  const told = [];
  if (notified?.newPm && !managerIsYou) told.push(String(managerName || "").trim() || "the new project manager");
  if (notified?.client) told.push("the client");
  if (notified?.expert) told.push("the expert");
  return told.length ? `We told ${joinAnd(told)}.` : "No one was told.";
};

/** The success toast: { title, description }. */
export const assignToast = (result, { manager, projectTitle } = {}) => {
  const name = String(result?.data?.manager?.name || manager?.name || "").trim() || "The new project manager";
  const managerIsYou = Boolean(manager?.isYou);
  const project = String(projectTitle || "").trim() || "this project";
  return {
    title: managerIsYou ? `You now manage ${project}.` : `${name} now manages ${project}.`,
    description: notifiedText(result?.notified, { managerName: name, managerIsYou }),
  };
};

/** The POST body for give-back-to-ai: { note } only when a note was written. */
export const giveBackRequestBody = (note) => {
  const text = String(note ?? "").trim();
  return text ? { note: text } : {};
};
