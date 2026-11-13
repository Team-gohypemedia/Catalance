/**
 * Per-account scoping for CATA chat + proposal data kept in browser storage.
 *
 * - Guest (signed-out) CATA chat sessions live under `catalance:guestAiSessions:v1`;
 *   signed-in users get `catalance:guestAiSessions:v1:<userId>` so one account
 *   never sees another account's chats on a shared device.
 * - On login, chats started as a guest are carried over into the account
 *   (`adoptGuestChatDataForUser`) and removed from the guest slot.
 * - On logout / session expiry, all chat + proposal local data is wiped
 *   (`clearLocalChatData`). The server keeps the account's saved data.
 */
import { getSession } from "@/shared/lib/auth-storage";
import { getGuestChatStorageKeys } from "@/shared/lib/storage-keys";

const isBrowser = () => typeof window !== "undefined";

const getStorage = (type) => {
  try {
    return isBrowser() ? window[type] || null : null;
  } catch {
    return null;
  }
};

const safeParseArray = (raw) => {
  try {
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

// Mirrors toStorageKeyPart() in AIChat.jsx (client dashboard CATA chat keys).
const toAiChatKeyPart = (value) => {
  if (typeof value !== "string") return "general";
  const normalized = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized || "general";
};

const AI_CHAT_KEY_BASES = ["chat_history", "proposal_context", "proposal_content"];

/** Storage keys/prefixes that hold chat or proposal content. */
const CHAT_DATA_KEY_PREFIXES = [
  "catalance:guestAiSessions",
  "markify:guestAiSessions",
  "catalance:savedProposal", // savedProposal, savedProposals, savedProposalSynced (+ :userId)
  "markify:savedProposal",
  "catalance:chatConversationId:",
  "markify:chatConversationId:",
  "catalance:marketplaceChatRequests",
  "catalance:marketplaceChatMessages",
  ...AI_CHAT_KEY_BASES.map((base) => `${base}:`),
];
const CHAT_DATA_EXACT_KEYS = ["catalance_pending_brief"];

export const isChatDataStorageKey = (key) => {
  const value = String(key || "");
  if (!value) return false;
  if (CHAT_DATA_EXACT_KEYS.includes(value)) return true;
  return CHAT_DATA_KEY_PREFIXES.some((prefix) => value.startsWith(prefix));
};

export const resolveStorageUserId = () => {
  try {
    return getSession()?.user?.id || null;
  } catch {
    return null;
  }
};

/** Key for the CATA guest-chat session list of the current account (or guest). */
export const getScopedGuestChatStorageKey = (userId = resolveStorageUserId()) => {
  const { primaryKey } = getGuestChatStorageKeys();
  return userId ? `${primaryKey}:${userId}` : primaryKey;
};

/**
 * Move chats started before login into the account that just logged in.
 * Safe to call repeatedly.
 */
export const adoptGuestChatDataForUser = (userId) => {
  const storage = getStorage("localStorage");
  if (!storage || !userId) return;

  try {
    // 1) Public CATA chat (GuestAIDemo) session list.
    const guestKey = getScopedGuestChatStorageKey(null);
    const userKey = getScopedGuestChatStorageKey(userId);
    const guestSessions = safeParseArray(storage.getItem(guestKey));
    if (guestSessions.length) {
      const userSessions = safeParseArray(storage.getItem(userKey));
      const seen = new Set();
      const merged = [...guestSessions, ...userSessions].filter((entry) => {
        const id = entry?.sessionId;
        if (!id || seen.has(id)) return false;
        seen.add(id);
        return true;
      });
      merged.sort(
        (a, b) =>
          new Date(b?.updatedAt || b?.createdAt || 0).getTime() -
          new Date(a?.updatedAt || a?.createdAt || 0).getTime(),
      );
      storage.setItem(userKey, JSON.stringify(merged));
    }
    storage.removeItem(guestKey);

    // 2) Dashboard CATA chat (AIChat) keys written while signed out.
    const userPart = toAiChatKeyPart(userId);
    const keys = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key) keys.push(key);
    }
    keys.forEach((key) => {
      const base = AI_CHAT_KEY_BASES.find((entry) => key.startsWith(`${entry}:guest:`));
      if (!base) return;
      const targetKey = `${base}:${userPart}:${key.slice(`${base}:guest:`.length)}`;
      if (storage.getItem(targetKey) === null) {
        storage.setItem(targetKey, storage.getItem(key));
      }
      storage.removeItem(key);
    });
  } catch {
    // storage unavailable / quota: never block login
  }
};

/** Wipe every chat / proposal entry from local + session storage (logout). */
export const clearLocalChatData = () => {
  ["localStorage", "sessionStorage"].forEach((type) => {
    const storage = getStorage(type);
    if (!storage) return;
    try {
      const keys = [];
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (isChatDataStorageKey(key)) keys.push(key);
      }
      keys.forEach((key) => storage.removeItem(key));
    } catch {
      // ignore
    }
  });
};
