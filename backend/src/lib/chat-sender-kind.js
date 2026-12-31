// Who wrote a project chat message: the AI project manager, a human project manager, the client or the expert.
// One rule for every screen and API (PM portal, project page, client and expert chats, summaries, alerts).
//
// It never trusts senderName or senderRole alone: both come from the browser. The sender's account id decides,
// matched against the project's own people. The AI posts under the project's PM account
// (ai-pm/messenger.js: senderId = humanPmId, senderName = AI_PM_SENDER_NAME), so a message from a PM account
// carrying the AI name is the AI; any other message from that account is the human PM.

import { AI_PM_SENDER_NAME } from "../modules/ai-pm/constants.js";

export const SENDER_KIND = Object.freeze({
  AI: "AI",
  PM: "PM",
  CLIENT: "CLIENT",
  EXPERT: "EXPERT",
  STAFF: "STAFF", // an admin or another staff account that is not this project's PM
  OTHER: "OTHER",
});

export const SENDER_KIND_LABEL = Object.freeze({
  AI: "AI project manager",
  PM: "Project manager",
  CLIENT: "Client",
  EXPERT: "Expert",
  STAFF: "Catalance team",
  OTHER: "Message",
});

const idOf = (value) => (value === null || value === undefined || value === "" ? null : String(value));
const sameId = (left, right) => Boolean(idOf(left)) && idOf(left) === idOf(right);
const isAiName = (name) => String(name || "").trim().toLowerCase() === AI_PM_SENDER_NAME.toLowerCase();

/**
 * @param message  { senderId, senderName }
 * @param people   { ownerId, freelancerId, managerId, humanPmId, staffIds?: Iterable<string> }
 *                 freelancerId = the hired expert; humanPmId = the AI PM row's human PM (often = managerId).
 * @returns one of SENDER_KIND
 */
export const resolveChatSenderKind = (message = {}, people = {}) => {
  const senderId = idOf(message?.senderId);
  if (!senderId) return SENDER_KIND.OTHER;
  const pmIds = [people.managerId, people.humanPmId].filter(Boolean);
  if (pmIds.some((pmId) => sameId(senderId, pmId))) {
    return isAiName(message?.senderName) ? SENDER_KIND.AI : SENDER_KIND.PM;
  }
  if (sameId(senderId, people.ownerId)) return SENDER_KIND.CLIENT;
  if (sameId(senderId, people.freelancerId)) return SENDER_KIND.EXPERT;
  const staffIds = people.staffIds ? new Set(Array.from(people.staffIds, (id) => String(id))) : null;
  if (staffIds?.has(senderId)) return SENDER_KIND.STAFF;
  return SENDER_KIND.OTHER;
};

/** The label to show for a sender kind; for a human PM or staff the person's name is added when known. */
export const chatSenderLabel = (kind, name = "") => {
  const base = SENDER_KIND_LABEL[kind] || SENDER_KIND_LABEL.OTHER;
  const cleanName = String(name || "").trim();
  if ((kind === SENDER_KIND.PM || kind === SENDER_KIND.STAFF) && cleanName && !isAiName(cleanName) && cleanName !== "Project Manager") {
    return `${base} (${cleanName})`;
  }
  return base;
};
