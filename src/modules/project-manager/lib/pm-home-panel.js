// Rules for the PM Home side panel (ProjectSidePanel): which actions show, the health facts and
// the message lines. Built from GET /pm/projects/:id/health
// ({ health, problem, decisions, recentMessages, client, expert, manager }) and, when it loads,
// the AI PM list (GET /ai-pm/projects → [{ projectId, status, takenOver }]).
// Pure, so node:test covers it (src/shared/lib/__tests__/pm-home-panel.test.mjs).

import { formatDateIST, formatDateTimeIST } from "./pm-plain.js";
import {
  daysWaitingText,
  endDateText,
  healthChip,
  tasksDoneText,
  waitingOnText,
} from "./pm-home.js";

const upper = (value) => String(value ?? "").trim().toUpperCase();

const toCount = (value) => {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
};

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

// AI PM states where the AI still owns the project (it can be taken over or handed back).
const LIVE_AI_STATUSES = new Set(["ACTIVE", "PAUSED"]);

/** Links the panel's buttons open. */
export const panelLinks = (projectId) => {
  const id = encodeURIComponent(String(projectId ?? ""));
  return {
    project: `/project-manager/projects/${id}`,
    messages: `/project-manager/messages?projectId=${id}`,
    dispute: `/project-manager/disputes?projectId=${id}`,
  };
};

/**
 * Whether the AI runs the project and whether a person took it over: { aiRunning, takenOver }.
 * - aiList is the AI PM list, or null when it did not load. When the project is in it, the list
 *   decides: the AI runs while ACTIVE and not taken over; it is taken over when takenOver is set
 *   (AiPmProject.takeoverById, which "Take over" and "Assign human PM" both set) and the AI
 *   record is still live (ACTIVE or PAUSED).
 * - Otherwise health.managedBy decides: mode "AI" means the AI runs it. An explicit
 *   managedBy.takenOver is read when the server sends it.
 */
export const resolveAiState = ({ health, aiList, projectId } = {}) => {
  const managedBy = health?.managedBy || {};
  const mode = upper(managedBy.mode);
  const entry = Array.isArray(aiList)
    ? aiList.find((item) => item && String(item.projectId ?? "") === String(projectId ?? ""))
    : null;

  if (entry) {
    const status = upper(entry.status);
    const live = LIVE_AI_STATUSES.has(status);
    const takenOver = live && Boolean(entry.takenOver);
    return { aiRunning: live && status === "ACTIVE" && !takenOver, takenOver };
  }

  const takenOver = managedBy.takenOver === true;
  return { aiRunning: mode === "AI" && !takenOver, takenOver };
};

/**
 * Which buttons the panel shows.
 * - Open project, Open messages and Assign human PM: always (when there is a project).
 * - Take over: the AI runs the project and nobody took it over.
 * - Give back to AI: someone took it over.
 * - Open dispute: there is an unresolved dispute.
 */
export const sidePanelActions = ({ projectId, health, aiState } = {}) => {
  const hasProject = Boolean(String(projectId ?? "").trim());
  const state = aiState || { aiRunning: false, takenOver: false };
  return {
    openProject: hasProject,
    openMessages: hasProject,
    assignPm: hasProject,
    takeOver: hasProject && Boolean(state.aiRunning) && !state.takenOver,
    giveBack: hasProject && Boolean(state.takenOver),
    openDispute: hasProject && toCount(health?.openIssues?.disputes) > 0,
  };
};

/** "No word from the client for 7 days", or "" when the project is not flagged silent. */
export const silentText = (silent) => {
  if (!silent?.flagged) return "";
  const who = upper(silent.party) === "EXPERT" ? "expert" : "client";
  const days = toCount(silent.days);
  return days ? `No word from the ${who} for ${plural(days, "day", "days")}` : `No word from the ${who}`;
};

const issuesText = (openIssues) => {
  const disputes = toCount(openIssues?.disputes);
  const decisions = toCount(openIssues?.decisions);
  const parts = [];
  if (disputes) parts.push(plural(disputes, "dispute", "disputes"));
  if (decisions) parts.push(plural(decisions, "decision", "decisions"));
  return parts.length ? parts.join(", ") : "None";
};

/** The health facts as [{ label, value }], in reading order. Empty facts are left out. */
export const healthFacts = (health, { viewerIsPm = false } = {}) => {
  if (!health) return [];
  const facts = [{ label: "Status", value: healthChip(health.status).label }];
  const waitingOn = waitingOnText(health, { viewerIsPm });
  facts.push({
    label: "Waiting on",
    value: waitingOn === "Nobody" ? "Nobody" : `${waitingOn}, ${daysWaitingText(health).toLowerCase()}`,
  });
  const since = formatDateIST(health.waitingSince);
  if (since && waitingOn !== "Nobody") facts.push({ label: "Waiting since", value: since });
  const late = toCount(health?.tasks?.late);
  facts.push({ label: "Tasks done", value: `${tasksDoneText(health.tasks)}${late ? ` (${late} late)` : ""}` });
  if (Number.isFinite(Number(health.progressPercent)) && health.progressPercent !== null) {
    facts.push({ label: "Progress", value: `${Math.max(0, Math.min(100, Math.round(Number(health.progressPercent))))}%` });
  }
  facts.push({ label: "End date", value: endDateText(health.endDate) });
  facts.push({ label: "Open issues", value: issuesText(health.openIssues) });
  const drafts = toCount(health.drafts);
  if (drafts) facts.push({ label: "AI drafts waiting", value: String(drafts) });
  const silent = silentText(health.silent);
  if (silent) facts.push({ label: "Silent", value: silent });
  return facts;
};

/** The late tasks (at most 5) as [{ title, due, who }]. */
export const lateTaskLines = (health) =>
  (Array.isArray(health?.lateTasks) ? health.lateTasks : []).slice(0, 5).map((task) => ({
    title: String(task?.title || "").trim() || "A task",
    due: formatDateIST(task?.dueDate) || "No due date",
    who: waitingOnText({ waitingOn: task?.role }),
  }));

/** One message line: { id, who, when, text, attachment }. "when" is in India time. */
export const messageLine = (message, now = Date.now()) => ({
  id: String(message?.id ?? ""),
  who: String(message?.senderLabel || "").trim() || "Someone",
  when: formatDateTimeIST(message?.at, now),
  text: String(message?.text || "").trim(),
  attachment: message?.attachment
    ? String(message.attachment.name || message.attachment.fileName || "").trim() || "Attachment"
    : "",
});

const messageTime = (message) => {
  const time = new Date(message?.at ?? "").getTime();
  return Number.isFinite(time) ? time : 0;
};

/** The last 5 messages in chat order (oldest first, newest last), as message lines. */
export const recentMessageLines = (messages, now = Date.now()) =>
  (Array.isArray(messages) ? messages : [])
    .filter(Boolean)
    .map((message, index) => ({ message, index }))
    .sort((left, right) => messageTime(left.message) - messageTime(right.message) || left.index - right.index)
    .slice(-5)
    .map(({ message }) => messageLine(message, now));

/** One open decision: { id, title, whatHappened, triedSoFar, decisionNeeded, raised }. */
export const decisionView = (decision, now = Date.now()) => ({
  id: String(decision?.id ?? ""),
  title: String(decision?.title || "").trim() || "A decision",
  whatHappened: String(decision?.whatHappened || "").trim(),
  triedSoFar: String(decision?.triedSoFar || "").trim(),
  decisionNeeded: String(decision?.decisionNeeded || "").trim(),
  raised: formatDateTimeIST(decision?.raisedAt, now),
});
