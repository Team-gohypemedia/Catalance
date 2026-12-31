// Private ("scoped") project chat messages. A PM can write to the client only or the expert only; the
// message is stored with a text prefix (sendPmProjectMessage / resolveScopedPmMessage in
// pm.module.controller.js): "[SCOPE:CLIENT] ..." or "[SCOPE:FREELANCER] ...". "[SCOPE:BOTH]" and
// untagged messages are for everyone.
//
// The server decides who gets them (the chat screens hide the other side's ones too, as a second line):
// - the client never receives "[SCOPE:FREELANCER]" messages, the expert never "[SCOPE:CLIENT]" ones;
// - staff (the project's PM, ADMIN, SUBADMIN) get everything;
// - anyone else (side unknown) gets no scoped message at all.
// Applies to message lists, socket history and live broadcasts, last-message previews and the
// "new message" notifications that drive the unread badges.

export const CHAT_SIDE = Object.freeze({ CLIENT: "CLIENT", FREELANCER: "FREELANCER", STAFF: "STAFF" });

const SCOPE_PREFIX = /^\s*\[SCOPE:(\w+)\]/i;
const STAFF_ROLES = new Set(["ADMIN", "SUBADMIN", "PROJECT_MANAGER"]);

/** "CLIENT", "FREELANCER" or "BOTH" from the message text's prefix; null when there is none. */
export const readChatMessageScope = (content) => {
  if (typeof content !== "string") return null;
  const match = content.match(SCOPE_PREFIX);
  if (!match) return null;
  const word = match[1].toUpperCase();
  if (word === "CLIENT") return "CLIENT";
  if (word === "FREELANCER" || word === "EXPERT") return "FREELANCER";
  if (word === "BOTH" || word === "ALL" || word === "EVERYONE") return "BOTH";
  return null;
};

/** The one party a message is private to ("CLIENT" | "FREELANCER"), or null when it is for everyone. */
export const privateChatScopeOf = (message) => {
  const scope = readChatMessageScope(message?.content);
  return scope === "CLIENT" || scope === "FREELANCER" ? scope : null;
};

const sameId = (left, right) => Boolean(left) && Boolean(right) && String(left) === String(right);

/** The accepted expert of a project row from ensureProjectChatAccess (proposals[0]) or `freelancerId`. */
const acceptedFreelancerIdOf = (project) =>
  project?.freelancerId || project?.proposals?.[0]?.freelancerId || null;

/**
 * Which side of a project chat a viewer is on. Staff (by role, `viewerIsStaff`: boolean or async
 * function) and the project's PM see everything; then the project's client or accepted expert.
 * `project`: the row ensureProjectChatAccess returns (ownerId, managerId, proposals[0].freelancerId)
 * or null for a chat without a project. → "CLIENT" | "FREELANCER" | "STAFF" | null.
 */
export const resolveChatViewerSide = async ({ userId, project = null, viewerIsStaff = false } = {}) => {
  let staff = false;
  try {
    staff = Boolean(typeof viewerIsStaff === "function" ? await viewerIsStaff() : viewerIsStaff);
  } catch {
    staff = false;
  }
  if (staff) return CHAT_SIDE.STAFF;
  if (project) {
    if (sameId(userId, project.managerId)) return CHAT_SIDE.STAFF;
    if (sameId(userId, project.ownerId)) return CHAT_SIDE.CLIENT;
    if (sameId(userId, acceptedFreelancerIdOf(project))) return CHAT_SIDE.FREELANCER;
  }
  return null;
};

/** True when a token / account role is ADMIN, SUBADMIN or PROJECT_MANAGER. */
export const isChatStaffRole = (role) => STAFF_ROLES.has(String(role || "").trim().toUpperCase());

/** May this side see this message? Staff see all; a party sees untagged, BOTH and its own scope. */
export const isChatMessageVisibleToSide = (message, side) => {
  if (!message) return false;
  if (side === CHAT_SIDE.STAFF) return true;
  const scope = privateChatScopeOf(message);
  if (!scope) return true;
  return scope === side;
};

export const filterChatMessagesForSide = (messages, side) =>
  (Array.isArray(messages) ? messages : []).filter((message) => isChatMessageVisibleToSide(message, side));

/** The newest message this side may see, from a list ordered newest first. */
export const pickLatestVisibleMessage = (messagesNewestFirst, side) =>
  (Array.isArray(messagesNewestFirst) ? messagesNewestFirst : []).find((message) =>
    isChatMessageVisibleToSide(message, side)
  ) || null;

/** How many recent messages a preview query reads to find the newest visible one. */
export const PREVIEW_LOOKBACK = 20;

/** Socket room of one party's sockets in a conversation ("<id>:client" / "<id>:freelancer"). */
export const partyRoomFor = (conversationId, side) => `${conversationId}:${String(side || "").toLowerCase()}`;

/**
 * The project people a "new message" notification may go to: a private message skips the other
 * party (the PM is always kept). `scope`: privateChatScopeOf(message) or null.
 */
export const projectChatRecipientsForScope = ({ ownerId = null, managerId = null, freelancerId = null } = {}, scope = null) => [
  scope === "FREELANCER" ? null : ownerId,
  managerId,
  scope === "CLIENT" ? null : freelancerId,
];
