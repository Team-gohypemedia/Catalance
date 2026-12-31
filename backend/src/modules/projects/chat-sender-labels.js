// Who wrote each project chat message, for the screens that show chat authors: the PM portal (Messages,
// project chat, the chat list), the client and expert chats and the PM chat summary.
//
// Built on lib/chat-sender-kind.js: the sender's account id decides, never senderName / senderRole (both
// come from the browser). This file only adds what one message cannot tell:
//   - the AI PM row's human PM (humanPmId), the account the AI writes under;
//   - every expert the project had (a replaced expert's old messages are still the expert's);
//   - staff accounts (PM or admin) and their names, so a human PM reads "Project manager (Asha)".

import { SENDER_KIND, chatSenderLabel, resolveChatSenderKind } from "../../lib/chat-sender-kind.js";
import { AI_PM_SENDER_NAME } from "../ai-pm/constants.js";

const STAFF_ROLES = new Set(["PROJECT_MANAGER", "ADMIN"]);

const idOf = (value) => (value === null || value === undefined || value === "" ? null : String(value));
const upper = (value) => String(value || "").trim().toUpperCase();
const isAiName = (name) => String(name || "").trim().toLowerCase() === AI_PM_SENDER_NAME.toLowerCase();
const rolesOf = (user = {}) => [user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])].map(upper).filter(Boolean);

/** The project's experts: the hired one first, then any replaced ones (proposals ACCEPTED / REPLACED). */
export const projectExpertIds = (project = {}) => {
  const proposals = Array.isArray(project?.proposals) ? project.proposals : [];
  const ordered = [
    ...proposals.filter((proposal) => upper(proposal?.status) === "ACCEPTED"),
    ...proposals.filter((proposal) => upper(proposal?.status) !== "ACCEPTED"),
  ];
  return [...new Set(ordered.map((proposal) => idOf(proposal?.freelancerId)).filter(Boolean))];
};

/** Map(userId → { name, staff, expert }) for the given ids. staff = a PM or admin account. */
export const loadChatUsers = async (db, ids = []) => {
  const list = [...new Set((Array.isArray(ids) ? ids : [...ids]).map(idOf).filter(Boolean))];
  if (!list.length || typeof db?.user?.findMany !== "function") return new Map();
  const rows = await db.user
    .findMany({ where: { id: { in: list } }, select: { id: true, fullName: true, role: true, roles: true } })
    .catch(() => []);
  return new Map(
    (rows || []).map((user) => {
      const roles = rolesOf(user);
      const staff = roles.some((role) => STAFF_ROLES.has(role));
      return [String(user.id), { name: String(user?.fullName || "").trim(), staff, expert: !staff && roles.includes("FREELANCER") }];
    })
  );
};

/** Map(projectId → humanPmId) from the AI PM rows; projects the AI never ran on are absent. Never throws. */
export const loadHumanPmIds = async (db, projectIds = []) => {
  const ids = [...new Set(projectIds.map(idOf).filter(Boolean))];
  if (!ids.length || typeof db?.aiPmProject?.findMany !== "function") return new Map();
  const rows = await db.aiPmProject
    .findMany({ where: { projectId: { in: ids } }, select: { projectId: true, humanPmId: true } })
    .catch(() => []);
  return new Map((rows || []).filter((row) => idOf(row?.humanPmId)).map((row) => [String(row.projectId), String(row.humanPmId)]));
};

/** The people one project's chat is labelled against. `users` is loadChatUsers' map. */
export const chatPeople = ({ ownerId = null, managerId = null, humanPmId = null, expertIds = [], users = new Map() } = {}) => ({
  ownerId: idOf(ownerId),
  managerId: idOf(managerId),
  humanPmId: idOf(humanPmId),
  expertIds: [...new Set(expertIds.map(idOf).filter(Boolean))],
  users: users instanceof Map ? users : new Map(),
});

/**
 * { senderKind, senderLabel } for one message ({ senderId, senderName }).
 * senderKind: AI | PM | CLIENT | EXPERT | STAFF | OTHER (lib/chat-sender-kind.js).
 */
export const describeChatSender = (message = {}, people = chatPeople()) => {
  const senderId = idOf(message?.senderId);
  const user = senderId ? people.users.get(senderId) : null;
  // Any expert the project had, or (in a project chat only its members can reach) an expert account.
  const isExpert = Boolean(senderId) && (people.expertIds.includes(senderId) || Boolean(user?.expert));
  const staffIds = [...people.users].filter(([, entry]) => entry?.staff).map(([id]) => id);
  let kind = resolveChatSenderKind(message, {
    ownerId: people.ownerId,
    managerId: people.managerId,
    humanPmId: people.humanPmId,
    freelancerId: isExpert ? senderId : people.expertIds[0] || null,
    staffIds,
  });
  // The AI only writes under a staff account (the project's PM, or the fallback PM or admin). After the
  // PM changes, its older messages come from an account that is no longer this project's PM: still the AI.
  if (kind === SENDER_KIND.STAFF && isAiName(message?.senderName)) kind = SENDER_KIND.AI;
  const name = kind === SENDER_KIND.PM || kind === SENDER_KIND.STAFF ? user?.name || message?.senderName || "" : "";
  return { senderKind: kind, senderLabel: chatSenderLabel(kind, name) };
};

/**
 * Labels for one project's messages, in the same order. `project` needs id, ownerId, managerId and its
 * proposals ({ freelancerId, status }). Pass `humanPmId` when it is already known (null = none) to skip
 * the AI PM row lookup. Two small reads at most (AI PM row, sender accounts); never throws.
 */
export const labelProjectMessages = async (db, { project = {}, messages = [], humanPmId } = {}) => {
  const list = Array.isArray(messages) ? messages : [];
  const projectId = idOf(project?.id);
  const humanPm =
    humanPmId !== undefined ? idOf(humanPmId) : projectId ? (await loadHumanPmIds(db, [projectId])).get(projectId) || null : null;
  const expertIds = projectExpertIds(project);
  const party = new Set([idOf(project?.ownerId), ...expertIds].filter(Boolean));
  const lookup = new Set([idOf(project?.managerId), humanPm].filter(Boolean));
  for (const message of list) {
    const senderId = idOf(message?.senderId);
    if (senderId && !party.has(senderId)) lookup.add(senderId);
  }
  const users = await loadChatUsers(db, [...lookup]);
  const people = chatPeople({ ownerId: project?.ownerId, managerId: project?.managerId, humanPmId: humanPm, expertIds, users });
  return list.map((message) => describeChatSender(message, people));
};

/** The same messages with senderKind and senderLabel added. */
export const withChatSenderLabels = async (db, { project = {}, messages = [], humanPmId } = {}) => {
  const labels = await labelProjectMessages(db, { project, messages, humanPmId });
  return (Array.isArray(messages) ? messages : []).map((message, index) => ({ ...message, ...labels[index] }));
};

export { SENDER_KIND };
