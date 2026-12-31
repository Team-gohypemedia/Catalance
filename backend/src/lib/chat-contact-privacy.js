// Who sees what when a client or an expert types contact details in a project chat (27 Dec fix plan:
// "Hide contact details shared in the project chat").
//
// - The database always keeps the message exactly as it was typed (nothing is rewritten, old messages
//   included), so the Catalance team can read it.
// - The client and the expert get the copy with phone numbers, emails, UPI ids, contact links and outside
//   payment links shown as "[hidden]" (src/shared/lib/contact-mask.js): live socket messages, history,
//   conversation previews, notifications and the email / WhatsApp / push copies of those notifications.
//   That copy has `contactsHidden: true`; the website shows the sender a short safety notice.
// - Staff (ADMIN, SUBADMIN, PROJECT_MANAGER) get the original with `contactsHidden: true, showsOriginal: true`,
//   shown as a small "Hidden from client and expert" mark.
// - Never hidden: messages from staff (sender's account role checked in the database, not the role the
//   browser sends), the AI project manager ("Catalance AI PM") and the assistant.
// - Switch: Admin → AI PM Control → Rules → "Hide contact details in the project chat" (AI PM training
//   setting `hideChatContacts`, on by default, saved with the training's draft → publish → History →
//   Restore). Read through the training's 30 s cache; when it cannot be read the details stay hidden.

import { maskContactDetails } from "./contact-mask.js";
import { partyRoomFor, privateChatScopeOf } from "./chat-message-scope.js";

export const CHAT_STAFF_ROLES = Object.freeze(["ADMIN", "SUBADMIN", "PROJECT_MANAGER"]);
// Same text as modules/ai-pm/constants.js AI_PM_SENDER_NAME (copied so this file needs no AI PM import).
export const AI_PM_CHAT_SENDER_NAME = "Catalance AI PM";
export const HIDE_CHAT_CONTACTS_SETTING = "hideChatContacts";

const upper = (value) => String(value ?? "").trim().toUpperCase();
const lower = (value) => String(value ?? "").trim().toLowerCase();

export const isStaffRole = (role) => CHAT_STAFF_ROLES.includes(upper(role));

export const isStaffUser = (user) =>
  Boolean(user) && (isStaffRole(user.role) || (Array.isArray(user.roles) && user.roles.some(isStaffRole)));

/** Socket room of the staff sockets in one conversation (they get the original text). */
export const staffRoomFor = (conversationId) => `${conversationId}:staff`;

const isSystemMessage = (message) => ["assistant", "system"].includes(lower(message?.role));

/**
 * Pure: is this message never hidden? `staffIds` = sender ids verified as staff in the database.
 * A message without a sender id is exempt only when it is the AI project manager's.
 */
export const isExemptChatMessage = (message, staffIds = new Set()) => {
  if (!message) return true;
  if (isSystemMessage(message)) return true;
  if (message.senderId) return staffIds.has(String(message.senderId));
  return message.senderName === AI_PM_CHAT_SENDER_NAME && isStaffRole(message.senderRole);
};

/** Pure: the copy of one serialized message a viewer gets. `masked` = maskContactDetails result or null. */
export const presentChatMessageForViewer = (message, { masked = null, viewerIsStaff = false } = {}) => {
  if (!message || !masked?.masked) return message;
  return viewerIsStaff
    ? { ...message, contactsHidden: true, showsOriginal: true }
    : { ...message, content: masked.text, contactsHidden: true };
};

/** The admin switch (on by default; on when the training cannot be read). */
export const isChatContactHidingEnabled = async () => {
  try {
    const [{ getLiveAiPmBrain }, { resolveAiPmSettings }] = await Promise.all([
      import("../modules/ai-pm/brain/store.js"),
      import("../modules/ai-pm/brain/settings.js"),
    ]);
    const brain = await getLiveAiPmBrain();
    return resolveAiPmSettings(brain?.settings)?.[HIDE_CHAT_CONTACTS_SETTING] !== false;
  } catch {
    return true;
  }
};

/**
 * @param {{ prisma?: object, isEnabled?: () => Promise<boolean>|boolean, logger?: Console }} deps
 */
export const createChatContactPrivacy = ({ prisma = null, isEnabled = isChatContactHidingEnabled, logger = console } = {}) => {
  const staffIdsFor = async (ids) => {
    const unique = [...new Set((ids || []).filter(Boolean).map(String))];
    if (!unique.length || typeof prisma?.user?.findMany !== "function") return new Set();
    try {
      const users = await prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, role: true, roles: true } });
      return new Set((users || []).filter(isStaffUser).map((user) => String(user.id)));
    } catch (error) {
      logger.warn?.("[Chat privacy] Could not check the senders' roles; their contact details stay hidden:", error?.message || error);
      return new Set();
    }
  };

  const enabled = async () => {
    try {
      return (await isEnabled()) !== false;
    } catch {
      return true;
    }
  };

  /** → [{ message, masked }]: masked = what to hide from the client and the expert, or null. */
  const prepare = async (messages) => {
    const list = Array.isArray(messages) ? messages : [];
    if (!list.length) return [];
    const results = list.map((message) => {
      if (!message || isSystemMessage(message) || typeof message.content !== "string" || !message.content.trim()) return null;
      const result = maskContactDetails(message.content);
      return result.masked ? result : null;
    });
    if (!results.some(Boolean) || !(await enabled())) return list.map((message) => ({ message, masked: null }));
    const staffIds = await staffIdsFor(list.filter((message, index) => results[index] && message.senderId).map((message) => message.senderId));
    return list.map((message, index) => ({
      message,
      masked: results[index] && !isExemptChatMessage(message, staffIds) ? results[index] : null,
    }));
  };

  /**
   * Serialized messages → the copies one viewer gets. `viewerIsStaff`: boolean, or an async function
   * that is only called when something has to be hidden (saves a query on every chat poll).
   */
  const presentMessages = async (messages, { viewerIsStaff = false } = {}) => {
    const prepared = await prepare(messages);
    if (!prepared.some((entry) => entry.masked)) return prepared.map((entry) => entry.message);
    let staff = false;
    try {
      staff = Boolean(typeof viewerIsStaff === "function" ? await viewerIsStaff() : viewerIsStaff);
    } catch {
      staff = false;
    }
    return prepared.map(({ message, masked }) => presentChatMessageForViewer(message, { masked, viewerIsStaff: staff }));
  };

  const presentMessage = async (message, options = {}) => (message ? (await presentMessages([message], options))[0] : message);

  /** The text the client and the expert may see (for notification, email and WhatsApp previews). */
  const partyText = async (message) => {
    if (!message) return "";
    const [entry] = await prepare([message]);
    return entry?.masked ? entry.masked.text : message.content;
  };

  const isStaffUserId = async (userId) => (userId ? (await staffIdsFor([userId])).has(String(userId)) : false);

  /** For staff views that build their own message shape: per message `{ contactsHidden, showsOriginal }` or `{}`. */
  const staffMarks = async (messages) =>
    (await prepare(messages)).map((entry) => (entry.masked ? { contactsHidden: true, showsOriginal: true } : {}));

  /**
   * Live broadcast of one serialized message into its conversation room: the hidden copy to everyone
   * but the staff sockets (room staffRoomFor(conversationId)), the original to the staff sockets.
   */
  const emitToConversation = async (io, conversationId, message, event = "chat:message") => {
    if (!io || !conversationId || !message) return;
    const [entry] = await prepare([message]);
    // A private PM message ("[SCOPE:CLIENT]" / "[SCOPE:FREELANCER]"): only that party's sockets and
    // the staff sockets get it, never the whole room (lib/chat-message-scope.js).
    const privateScope = privateChatScopeOf(message);
    if (privateScope) {
      const forParty = entry?.masked
        ? presentChatMessageForViewer(message, { masked: entry.masked, viewerIsStaff: false })
        : message;
      const forStaff = entry?.masked
        ? presentChatMessageForViewer(message, { masked: entry.masked, viewerIsStaff: true })
        : message;
      io.to(partyRoomFor(conversationId, privateScope)).emit(event, forParty);
      io.to(staffRoomFor(conversationId)).emit(event, forStaff);
      return;
    }
    const room = io.to(conversationId);
    if (!entry?.masked) {
      room.emit(event, message);
      return;
    }
    const forParties = presentChatMessageForViewer(message, { masked: entry.masked, viewerIsStaff: false });
    if (typeof room.except !== "function") {
      room.emit(event, forParties); // no way to leave the staff out: everyone gets the hidden copy
      return;
    }
    const staffRoom = staffRoomFor(conversationId);
    room.except(staffRoom).emit(event, forParties);
    io.to(staffRoom).emit(event, presentChatMessageForViewer(message, { masked: entry.masked, viewerIsStaff: true }));
  };

  return { prepare, presentMessages, presentMessage, partyText, isStaffUserId, staffMarks, emitToConversation };
};
