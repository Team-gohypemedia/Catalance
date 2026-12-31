// Who a live chat socket is (lib/socket.js). The browser's word is not enough: the user comes from the
// login token the socket sends (handshake `auth: { token }`, from SOCKET_OPTIONS in
// src/shared/lib/api-client.js; an "Authorization: Bearer" header also works), checked the same way
// as the API's (lib/access-token.js, middlewares/require-auth.js).
//
// - Valid token: that user, whatever `userId` / `senderId` the handshake query or an event claims.
//   A different claim is ignored and logged once per socket, without ids.
// - No token, or an invalid or expired one: an id that belongs to a real account is not believed and
//   the socket is anonymous: no "user:<id>" notification room, no member-only chat. An id that is
//   not an account (a guest id) keeps working as before.
// - Member-only chats are the "CHAT:..." ones (project chats and the old direct chats): they need a
//   signed-in socket (createSocketChatAccess below). Other chats keep their open rules.

import { readBearerToken } from "./access-token.js";

const MAX_CLAIMED_ID_LENGTH = 200;

export const SOCKET_IDENTITY_KIND = Object.freeze({ USER: "user", GUEST: "guest", ANONYMOUS: "anonymous" });

/** A usable id from a query or event value (non-empty string or number), else null. */
export const normalizeClaimedId = (value) => {
  const raw = typeof value === "number" && Number.isFinite(value) ? String(value) : value;
  if (typeof raw !== "string") return null;
  const id = raw.trim();
  if (!id || id.length > MAX_CLAIMED_ID_LENGTH || id === "null" || id === "undefined") return null;
  return id;
};

/** The login token a socket sent: handshake `auth.token` first, then an "Authorization: Bearer" header. */
export const readSocketToken = (handshake = {}) => {
  const authToken = handshake?.auth?.token;
  if (typeof authToken === "string") {
    const trimmed = authToken.trim();
    const token = trimmed.startsWith("Bearer ") ? trimmed.slice(7).trim() : trimmed;
    if (token) return token;
  }
  return readBearerToken(handshake?.headers?.authorization);
};

/**
 * One socket's identity, built once when it connects.
 * @param {{
 *   handshake?: object,
 *   verifyToken: (token: string) => { userId?: string|null },        // throws when invalid or expired
 *   isRegisteredUserId: (id: string) => Promise<boolean>|boolean,    // is this a real User row?
 *   logger?: Console,
 * }} deps
 */
export const createSocketIdentity = ({ handshake = {}, verifyToken, isRegisteredUserId, logger = console } = {}) => {
  const token = readSocketToken(handshake);
  let verifiedUserId = null;
  if (token && typeof verifyToken === "function") {
    try {
      verifiedUserId = normalizeClaimedId(verifyToken(token)?.userId);
    } catch {
      verifiedUserId = null;
    }
  }
  const handshakeClaim = normalizeClaimedId(handshake?.query?.userId);

  const logged = new Set();
  const logOnce = (key, message) => {
    if (logged.has(key)) return;
    logged.add(key);
    logger?.warn?.(message);
  };

  // Claimed id → Promise<boolean> "is a real account", looked up once per socket. When the lookup
  // fails the id counts as an account, so it is not believed.
  const accountChecks = new Map();
  const isAccountId = (id) => {
    if (!accountChecks.has(id)) {
      const check =
        typeof isRegisteredUserId === "function"
          ? Promise.resolve()
              .then(() => isRegisteredUserId(id))
              .then(Boolean, () => true)
          : Promise.resolve(true);
      accountChecks.set(id, check);
    }
    return accountChecks.get(id);
  };

  /**
   * The id this socket acts as for one event: the token's user; without one, a claimed guest id
   * (the handshake's first, then the event's); else null (anonymous).
   */
  const resolve = async (eventClaim = null) => {
    const eventId = normalizeClaimedId(eventClaim);
    if (verifiedUserId) {
      if ((handshakeClaim && handshakeClaim !== verifiedUserId) || (eventId && eventId !== verifiedUserId)) {
        logOnce("mismatch", "[Socket] A signed-in socket sent another user id; it was ignored.");
      }
      return verifiedUserId;
    }
    const claim = handshakeClaim || eventId;
    if (!claim) return null;
    if (await isAccountId(claim)) {
      logOnce("unverified-account", "[Socket] A socket without a valid login claimed an account id; treated as anonymous.");
      return null;
    }
    return claim;
  };

  /** "user" | "guest" | "anonymous" for the handshake claim (logs and the notification room). */
  const kind = async () => {
    if (verifiedUserId) return SOCKET_IDENTITY_KIND.USER;
    return (await resolve()) ? SOCKET_IDENTITY_KIND.GUEST : SOCKET_IDENTITY_KIND.ANONYMOUS;
  };

  return {
    verifiedUserId,
    isVerified: Boolean(verifiedUserId),
    sentToken: Boolean(token),
    resolve,
    kind,
  };
};

/** Member-only chats: project chats "CHAT:<projectId>:<client>:<expert>" and old "CHAT:<a>:<b>" ones. */
export const isMemberOnlyChatService = (service) => String(service || "").startsWith("CHAT:");

const sameId = (left, right) => Boolean(left) && Boolean(right) && String(left) === String(right);

/**
 * The access check for a chat a socket opens, reads or writes, by the chat's service key.
 * - Not member-only: open, as before (null).
 * - Member-only: needs a signed-in socket. Project chats then go through ensureProjectChatAccess
 *   (client, project manager or hired expert; chat unlocked) and return its project row; old
 *   "CHAT:<a>:<b>" chats need one of those two people or staff (null).
 * Throws errorFactory(message, statusCode) when access is refused.
 */
export const createSocketChatAccess = ({
  ensureProjectChatAccess,
  parseProjectIdFromChatService,
  isStaffUserId = async () => false,
  errorFactory = (message, statusCode = 500) => Object.assign(new Error(message), { statusCode }),
}) => async ({ service, identity, requesterId }) => {
  const serviceKey = String(service || "");
  if (!isMemberOnlyChatService(serviceKey)) return null;
  if (!identity?.isVerified || !requesterId) {
    throw errorFactory("Please sign in again to open this chat.", 401);
  }
  if (parseProjectIdFromChatService(serviceKey)) {
    return ensureProjectChatAccess({ serviceKey, userId: requesterId, errorFactory });
  }
  const [, firstId, secondId] = serviceKey.split(":");
  if (sameId(requesterId, firstId) || sameId(requesterId, secondId) || (await isStaffUserId(requesterId))) {
    return null;
  }
  throw errorFactory("You do not have permission to access this chat.", 403);
};
