// Who wrote a chat message and when, in the words every chat screen shows: the PM Messages page, the PM
// project chat, the client chat and the expert chat. Also the PM chat list's preview line, filters and
// "waiting" note. Pure functions with no React and no aliases, so node:test covers them
// (src/shared/lib/__tests__/chat-labels.test.mjs).
//
// The server sends senderKind (AI | PM | CLIENT | EXPERT | STAFF | OTHER) and senderLabel, decided by
// the sender's account id (backend lib/chat-sender-kind.js). A message that arrived live over the socket
// has neither; then the role and name it carries are used, for display only, until the next load.

export const AI_PM_SENDER_NAME = "Catalance AI PM";
export const CHAT_SENDER_KINDS = Object.freeze(["AI", "PM", "CLIENT", "EXPERT", "STAFF", "OTHER"]);
// Kinds written by the Catalance side (the PM's side of a PM chat screen).
export const TEAM_SENDER_KINDS = Object.freeze(["AI", "PM", "STAFF"]);

const KIND_LABEL = Object.freeze({
  AI: "AI project manager",
  PM: "Project manager",
  CLIENT: "Client",
  EXPERT: "Expert",
  STAFF: "Catalance team",
  OTHER: "Message",
});

const upper = (value) => String(value || "").trim().toUpperCase();
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const isAiName = (name) => clean(name).toLowerCase() === AI_PM_SENDER_NAME.toLowerCase();
const isPlaceholderName = (name) => ["project manager", "user", "someone"].includes(clean(name).toLowerCase());
const serverKindOf = (message) => (CHAT_SENDER_KINDS.includes(upper(message?.senderKind)) ? upper(message.senderKind) : "");

/** AI | PM | CLIENT | EXPERT | STAFF | OTHER for one message. */
export const chatSenderKind = (message) => {
  const given = serverKindOf(message);
  if (given) return given;
  const role = upper(message?.senderRole);
  if ((role === "PROJECT_MANAGER" || role === "ADMIN") && isAiName(message?.senderName)) return "AI";
  if (role === "PROJECT_MANAGER") return "PM";
  if (role === "ADMIN" || role === "SUBADMIN") return "STAFF";
  if (role === "CLIENT") return "CLIENT";
  if (role === "FREELANCER") return "EXPERT";
  return "OTHER";
};

/** The AI or a person on the Catalance side (project manager, admin). */
export const isTeamMessage = (message) => TEAM_SENDER_KINDS.includes(chatSenderKind(message));

/**
 * "AI project manager", "Project manager (Asha)", "Client", "Expert" or "Catalance team (Name)".
 * The server's label wins. Without one, `pmName` (the project's PM, when the screen knows it) names a
 * human PM whose message carries no real name.
 */
export const chatSenderLabel = (message, { pmName = "" } = {}) => {
  if (serverKindOf(message) && clean(message?.senderLabel)) return clean(message.senderLabel);
  const kind = chatSenderKind(message);
  const base = KIND_LABEL[kind];
  if (kind !== "PM" && kind !== "STAFF") return base;
  const name = [message?.senderName, kind === "PM" ? pmName : ""]
    .map(clean)
    .find((value) => value && !isAiName(value) && !isPlaceholderName(value));
  return name ? `${base} (${name})` : base;
};

// ------------------------------------------------------------------ date and time (India time)

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const IST_OFFSET_MS = 330 * MINUTE_MS;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const toDate = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
};
const istParts = (time) => {
  const shifted = new Date(time + IST_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
};
const dayKey = (time) => {
  const { year, month, day } = istParts(time);
  return `${year}-${month}-${day}`;
};

/** "Today, 9:52 PM", "Yesterday, 9:52 PM", "30 Dec, 9:52 PM", "30 Dec 2025, 9:52 PM" (India time). "" for a bad date. */
export const formatChatDateTime = (value, now = Date.now()) => {
  const date = toDate(value);
  if (!date) return "";
  const time = date.getTime();
  const { year, month, day, hour, minute } = istParts(time);
  const clock = `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
  const nowDate = toDate(now);
  if (nowDate) {
    const nowTime = nowDate.getTime();
    if (dayKey(time) === dayKey(nowTime)) return `Today, ${clock}`;
    if (dayKey(time) === dayKey(nowTime - DAY_MS)) return `Yesterday, ${clock}`;
    if (istParts(nowTime).year === year) return `${day} ${MONTHS[month]}, ${clock}`;
  }
  return `${day} ${MONTHS[month]} ${year}, ${clock}`;
};

/** "Waiting 5 min", "Waiting 3 h", "Waiting 1 day", "Waiting 4 days". "" without a date. */
export const formatWaitingTime = (since, now = Date.now()) => {
  const date = toDate(since);
  const nowDate = toDate(now);
  if (!date || !nowDate) return "";
  const gap = Math.max(0, nowDate.getTime() - date.getTime());
  if (gap < HOUR_MS) return `Waiting ${Math.max(1, Math.floor(gap / MINUTE_MS))} min`;
  if (gap < DAY_MS) return `Waiting ${Math.floor(gap / HOUR_MS)} h`;
  const days = Math.floor(gap / DAY_MS);
  return `Waiting ${days} day${days === 1 ? "" : "s"}`;
};

// ------------------------------------------------------------------ the PM chat list

/** Message text without the "[SCOPE:…]" tag; an old "[System]" tag reads "[Project Manager]". */
export const cleanChatText = (raw) =>
  String(raw || "")
    .replace(/^\[SCOPE:\w+\]\s*/i, "")
    .replace(/^\[System\]/i, "[Project Manager]")
    .trim();

/** CLIENT | FREELANCER | BOTH from a "[SCOPE:…]" tag, else null. */
export const chatMessageScope = (raw) => {
  const match = String(raw || "").match(/^\[SCOPE:(\w+)\]/i);
  return match ? match[1].toUpperCase() : null;
};

const isMeetingText = (text) => /meeting/i.test(text) && (text.includes("scheduled") || text.includes("Invitation") || text.includes("Join"));

/**
 * One line for the PM chat list, from a row's lastMessage: "You: …", "AI: …", "AI, to the client only: …",
 * "Project manager (Asha): …", or the client's / expert's text as it is.
 */
export const conversationPreview = (row) => {
  const last = row?.lastMessage;
  if (!last) return "No messages yet";
  const text = cleanChatText(last.content);
  let body = text || (last.attachmentName ? `File: ${last.attachmentName}` : "Sent a file");
  if (text && isMeetingText(text)) {
    const titleMatch = text.match(/"([^"]+)"/);
    body = `Meeting scheduled: ${titleMatch ? titleMatch[1] : "Project call"}`;
  }

  const kind = chatSenderKind(last);
  if (!TEAM_SENDER_KINDS.includes(kind)) return body;
  const scope = chatMessageScope(last.content);
  const to = scope === "CLIENT" ? ", to the client only" : scope === "FREELANCER" ? ", to the expert only" : "";
  if (kind === "AI") return `AI${to}: ${body}`;
  // Without isMine (an older server), a PM message counts as the reader's own, as before.
  const mine = last.isMine === undefined || last.isMine === null ? kind === "PM" : Boolean(last.isMine);
  return `${mine ? "You" : chatSenderLabel(last)}${to}: ${body}`;
};

export const CHAT_LIST_FILTERS = Object.freeze([
  { key: "active", label: "Active", title: "Projects that are running now" },
  { key: "all", label: "All", title: "Also completed and paused projects" },
]);

// Each has a count from GET /pm/conversations (projects that are not finished, matching the search).
// round 7 (S1): "No reply" is Home's "No reply from the client / expert" (the project health: the client
// quiet 7 days, the expert 2 days, while the project waits on them). "Waiting for your reply" is the old
// filter: the client or the expert wrote last.
export const CHAT_ATTENTION_FILTERS = Object.freeze([
  { key: "no_reply", label: "No reply", title: "The client or the expert has not replied while the work waits on them (the same projects as Home)" },
  { key: "needs_reply", label: "Waiting for your reply", title: "The client or the expert wrote last and is waiting for an answer" },
  { key: "client_unhappy", label: "Client unhappy", title: "The AI flagged a quality complaint from the client" },
  { key: "ai_needs_help", label: "AI needs help", title: "The AI is waiting for your decision on this project" },
  { key: "unread", label: "Unread", title: "Messages you have not opened yet" },
]);

export const CHAT_FILTER_KEYS = Object.freeze([...CHAT_LIST_FILTERS, ...CHAT_ATTENTION_FILTERS].map((option) => option.key));

/** { no_reply, needs_reply, client_unhappy, ai_needs_help, unread }, whole numbers ≥ 0. */
export const readChatCounts = (counts) =>
  Object.fromEntries(CHAT_ATTENTION_FILTERS.map(({ key }) => [key, Math.max(0, Math.floor(Number(counts?.[key]) || 0))]));

/**
 * Adds a GET /pm/conversations row's chat fields to a row normalizeConversation (pm-workspace.js) made:
 * needsReply, waitingSince, noReply, noReplyFrom, quietDays, clientUnhappy, aiNeedsHelp and
 * lastMessage.senderKind / senderLabel / isMine.
 */
export const withChatRowFields = (normalized, raw) => {
  const lastRaw = raw?.lastMessage && typeof raw.lastMessage === "object" ? raw.lastMessage : null;
  return {
    ...normalized,
    needsReply: Boolean(raw?.needsReply),
    waitingSince: raw?.needsReply ? raw?.waitingSince || null : null,
    noReply: Boolean(raw?.noReply),
    noReplyFrom: raw?.noReply && ["CLIENT", "EXPERT"].includes(String(raw?.noReplyFrom || "").toUpperCase()) ? String(raw.noReplyFrom).toUpperCase() : null,
    quietDays: raw?.noReply ? Math.max(0, Math.floor(Number(raw?.quietDays) || 0)) : 0,
    clientUnhappy: Boolean(raw?.clientUnhappy),
    aiNeedsHelp: Boolean(raw?.aiNeedsHelp),
    lastMessage: normalized?.lastMessage
      ? {
          ...normalized.lastMessage,
          senderName: String(lastRaw?.senderName || ""),
          ...(serverKindOf(lastRaw) ? { senderKind: serverKindOf(lastRaw), senderLabel: clean(lastRaw?.senderLabel) } : {}),
          ...(typeof lastRaw?.isMine === "boolean" ? { isMine: lastRaw.isMine } : {}),
        }
      : null,
  };
};

/** round 7 (S1): "No reply from the expert for 3 days" on a chat row Home also calls No reply; "" otherwise. */
export const noReplyText = (row) => {
  if (!row?.noReply) return "";
  const who = row.noReplyFrom === "CLIENT" ? "the client" : row.noReplyFrom === "EXPERT" ? "the expert" : "them";
  const days = Math.max(0, Math.floor(Number(row.quietDays) || 0));
  return days > 0 ? `No reply from ${who} for ${days} ${days === 1 ? "day" : "days"}` : `No reply from ${who}`;
};

/**
 * The open chat's row with its last loaded message: the preview, its author, and whether the client or the
 * expert still waits (so a reply shows at once, before the list reloads).
 */
export const withLoadedLastMessage = (row, message, { attachmentName = "" } = {}) => {
  if (!message) return row;
  const kind = chatSenderKind(message);
  const waiting = kind === "CLIENT" || kind === "EXPERT";
  return {
    ...row,
    lastMessage: {
      content: String(message.content || ""),
      senderRole: String(message.senderRole || ""),
      createdAt: message.createdAt || null,
      attachmentName,
      ...(serverKindOf(message) ? { senderKind: serverKindOf(message), senderLabel: clean(message.senderLabel) } : {}),
      ...(typeof message.isMine === "boolean" ? { isMine: message.isMine } : {}),
    },
    needsReply: waiting,
    waitingSince: waiting ? (row?.needsReply && row?.waitingSince) || message.createdAt || null : null,
  };
};
