import { Server } from "socket.io";
import { env } from "../config/env.js";
import { prisma } from "./prisma.js";
import { sendNotificationToUser } from "./notification-util.js";
import { setIo } from "./socket-manager.js";
import { notifyAiPmOfChatMessage } from "./ai-pm-chat-hook.js";
import {
  ensureProjectChatAccess,
  normalizeChatService,
  parseProjectIdFromChatService,
  resolveConversationByService,
  resolveProjectChatRecipientIds,
  serializeChatMessage,
} from "./chat-conversation.js";
import { createChatContactPrivacy, staffRoomFor } from "./chat-contact-privacy.js";
import {
  CHAT_SIDE,
  filterChatMessagesForSide,
  partyRoomFor,
  privateChatScopeOf,
  resolveChatViewerSide,
} from "./chat-message-scope.js";
import { verifyAccessToken } from "./access-token.js";
import { createSocketChatAccess, createSocketIdentity } from "./socket-identity.js";

// Contact details typed by a client or an expert: hidden copy to them, original to staff sockets.
const chatPrivacy = createChatContactPrivacy({ prisma });

const chatError = (message, statusCode = 500) => Object.assign(new Error(message), { statusCode });

// Who a socket is: the user of its login token, never the ids the browser sends (lib/socket-identity.js).
const isRegisteredUserId = async (id) =>
  Boolean(await prisma.user.findUnique({ where: { id }, select: { id: true } }));

const identityForSocket = (socket) =>
  createSocketIdentity({
    handshake: socket.handshake,
    verifyToken: (token) => verifyAccessToken(token, env.JWT_SECRET),
    isRegisteredUserId,
  });

// Member-only ("CHAT:...") chats need a signed-in socket that belongs to the chat; others stay open.
const assertChatAccess = createSocketChatAccess({
  ensureProjectChatAccess,
  parseProjectIdFromChatService,
  isStaffUserId: (userId) => chatPrivacy.isStaffUserId(userId),
  errorFactory: chatError,
});

// Event payloads come from the browser: a missing or non-object one must not throw in a handler.
const eventPayload = (value) => (value && typeof value === "object" ? value : {});
const asConversationId = (value) => (typeof value === "string" && value ? value : null);

const normalizeOrigin = (value = "") => value.trim().replace(/\/$/, "");
const parseOrigins = (value = "") =>
  value
    .split(",")
    .map(normalizeOrigin)
    .filter(Boolean);

const allowedOrigins = [
  ...parseOrigins(env.CORS_ORIGIN || ""),
  normalizeOrigin(env.LOCAL_CORS_ORIGIN || ""),
  normalizeOrigin(env.VERCEL_CORS_ORIGIN || ""),
  "http://localhost:5173",
  "http://localhost:5174",
  "https://catalance.in",
  "https://www.catalance.in"
].filter(Boolean);

const buildLegacyRecipientIds = (serviceKey = "", senderId = null) => {
  const parts = String(serviceKey || "").split(":");
  let recipientId = null;

  if (parts.length === 4) {
    const [, , clientId, freelancerId] = parts;
    recipientId =
      String(senderId) === String(clientId) ? freelancerId : clientId;
  } else if (parts.length >= 3) {
    const [, firstId, secondId] = parts;
    recipientId =
      String(senderId) === String(firstId) ? secondId : firstId;
  }

  return recipientId ? [String(recipientId)] : [];
};

let ioInstance;



export const initSocket = (server) => {
  const corsOrigins =
    allowedOrigins.includes("*") || allowedOrigins.length === 0
      ? true
      : allowedOrigins;

  const conversationPresence = new Map(); // conversationId -> Set<userId>

  const io = new Server(server, {
    path: env.SOCKET_IO_PATH || "/socket.io",
    cors: {
      origin: corsOrigins,
      credentials: true
    }
  });

  ioInstance = io;
  setIo(io);

  io.on("connection", (socket) => {
    const identity = identityForSocket(socket);
    console.log(
      `[Socket] 🔌 New connection: ${socket.id} (${
        identity.isVerified ? "signed in" : identity.sentToken ? "invalid or expired token" : "no token"
      })`,
    );

    // Personal notification room: the token's user. Without a valid token only a guest id (not an
    // account) keeps its room, as before; an account id the browser merely claims gets none.
    if (identity.isVerified) {
      socket.join(`user:${identity.verifiedUserId}`);
    } else {
      identity
        .resolve()
        .then((guestId) => {
          if (guestId && socket.connected) socket.join(`user:${guestId}`);
        })
        .catch(() => {});
    }

    const joinedConversations = new Set();
    const staffConversations = new Set(); // conversations where this socket is staff (gets original text)
    const presenceKeys = new Map(); // conversationId -> userKey

    const broadcastPresence = (conversationId) => {

      const set = conversationPresence.get(conversationId) || new Set();
      const online = Array.from(set);
      io.to(conversationId).emit("chat:presence", {
        conversationId,
        online
      });
    };

    // conversationId -> "CLIENT" | "FREELANCER" | "STAFF" | null (lib/chat-message-scope.js)
    const conversationSides = new Map();

    /** Joins this socket's side room once per conversation; returns the side. */
    const joinSideRooms = async (conversationId, { userId, project, viewerIsStaff }) => {
      if (conversationSides.has(conversationId)) return conversationSides.get(conversationId);
      const side = await resolveChatViewerSide({ userId, project, viewerIsStaff });
      conversationSides.set(conversationId, side);
      if (side === CHAT_SIDE.CLIENT || side === CHAT_SIDE.FREELANCER) {
        socket.join(partyRoomFor(conversationId, side));
      }
      return side;
    };

    const leaveConversationRoom = (conversationId) => {
      if (!conversationId) return;

      socket.leave(conversationId);
      socket.leave(staffRoomFor(conversationId));
      socket.leave(partyRoomFor(conversationId, CHAT_SIDE.CLIENT));
      socket.leave(partyRoomFor(conversationId, CHAT_SIDE.FREELANCER));
      conversationSides.delete(conversationId);
      staffConversations.delete(conversationId);
      joinedConversations.delete(conversationId);

      const set = conversationPresence.get(conversationId);
      if (!set) return;

      const key = presenceKeys.get(conversationId) || socket.id;
      set.delete(key);
      presenceKeys.delete(conversationId);

      if (set.size === 0) {
        conversationPresence.delete(conversationId);
      } else {
        conversationPresence.set(conversationId, set);
      }

      broadcastPresence(conversationId);
    };

    /**
     * The conversation an event names (by id, else by service key, created when missing) once the
     * socket may use it: a member-only key is checked before anything is looked up or created, then
     * the conversation's own key. → { conversation, chatProject, serviceKey }.
     */
    const openConversation = async ({ conversationId, service, projectTitle = null, requesterId }) => {
      const serviceKey = normalizeChatService(service);
      if (!conversationId && !serviceKey) {
        throw chatError("Conversation id or service is required.", 400);
      }
      const requestedProject = serviceKey
        ? await assertChatAccess({ service: serviceKey, identity, requesterId })
        : null;
      const conversation = await resolveConversationByService({
        conversationId,
        serviceKey,
        projectTitle,
        createdById: requesterId,
        allowCreate: true,
      });
      const conversationService = conversation?.service || serviceKey;
      const chatProject =
        serviceKey && conversationService === serviceKey
          ? requestedProject
          : await assertChatAccess({ service: conversationService, identity, requesterId });
      return { conversation, chatProject, serviceKey };
    };

    socket.on("chat:join", async (payload) => {
      const { conversationId, service, senderId, includeHistory = true, projectTitle = null } = eventPayload(payload);
      console.log(`[Socket] chat:join request: ${socket.id}, conversation ${conversationId || "(by service)"}`);
      try {
        // senderId from the browser only counts for a socket without a login (a guest id).
        const requesterId = await identity.resolve(senderId);
        const { conversation, chatProject } = await openConversation({
          conversationId,
          service,
          projectTitle,
          requesterId,
        });

        console.log(`[Socket] Joining conversation: ${conversation.id}`);
        socket.join(conversation.id);
        const viewerIsStaff = await chatPrivacy.isStaffUserId(requesterId);
        if (viewerIsStaff) {
          socket.join(staffRoomFor(conversation.id));
          staffConversations.add(conversation.id);
        }
        // Client or expert: their own room, which gets the PM's private messages meant for them.
        const viewerSide = await joinSideRooms(conversation.id, {
          userId: requesterId,
          project: chatProject,
          viewerIsStaff,
        });
        socket.emit("chat:joined", { conversationId: conversation.id });
        joinedConversations.add(conversation.id);

        // Track presence
        const userKey = requesterId || socket.id;
        const set = conversationPresence.get(conversation.id) || new Set();
        set.add(userKey);
        conversationPresence.set(conversation.id, set);
        presenceKeys.set(conversation.id, userKey);
        broadcastPresence(conversation.id);

        if (includeHistory !== false) {
          const history = await prisma.chatMessage.findMany({
            where: { conversationId: conversation.id },
            orderBy: { createdAt: "asc" },
            take: 100,
          });

          socket.emit(
            "chat:history",
            await chatPrivacy.presentMessages(
              filterChatMessagesForSide(
                history.map((message) => serializeChatMessage(message)),
                viewerSide,
              ),
              { viewerIsStaff },
            ),
          );
        }
      } catch (error) {
        console.error("chat:join failed", error);
        try {
          const fs = await import('fs');
          const path = await import('path');
          const logPath = path.resolve(process.cwd(), 'socket-errors.log');
          const logEntry = `[${new Date().toISOString()}] chat:join error: ${error.message}\n${error.stack}\n---\n`;
          fs.appendFileSync(logPath, logEntry);
        } catch (e) { /* ignore */ }
        socket.emit("chat:error", {
          message: error?.message || "Unable to join chat. Please try again."
        });
      }
    });

    socket.on("chat:leave", (payload) => {
      const conversationId = asConversationId(eventPayload(payload).conversationId);
      if (conversationId) leaveConversationRoom(conversationId);
    });

    socket.on("chat:read", async (payload) => {
      const { userId } = eventPayload(payload);
      const conversationId = asConversationId(eventPayload(payload).conversationId);
      if (!conversationId) return;

      try {
        // The reader is this socket's user (or guest id), never the userId the browser sends.
        const readerId = await identity.resolve(userId);
        if (!readerId) return;

        if (!socket.rooms.has(conversationId)) {
          // Not joined on this socket (yet): the same check as chat:join.
          const conversation = await prisma.chatConversation.findUnique({
            where: { id: conversationId },
            select: { id: true, service: true },
          });
          if (!conversation) return;
          await assertChatAccess({ service: conversation.service, identity, requesterId: readerId });
        }

        // Mark messages as read in DB where sender is NOT the current user
        await prisma.chatMessage.updateMany({
          where: {
            conversationId,
            senderId: { not: readerId }, // Mark others' messages as read
            readAt: null
          },
          data: {
            readAt: new Date()
          }
        });

        // Broadcast read receipt to the room (so the sender sees blue ticks)
        io.to(conversationId).emit("chat:read_receipt", {
          conversationId,
          readerId,
          readAt: new Date().toISOString()
        });
      } catch (error) {
        if (error?.statusCode) return; // not this socket's chat: nothing to mark
        console.error("Failed to mark messages as read:", error);
      }
    });

    socket.on(
      "chat:message",
      async (payload) => {
        const {
          conversationId,
          content,
          service,
          senderId,
          senderRole,
          senderName,
          attachment
        } = eventPayload(payload);
        if (!content && !attachment) {
          socket.emit("chat:error", {
            message: "Message content is required"
          });
          return;
        }

        try {
          // The sender is this socket's user (or guest id), never the senderId the browser sends.
          const requesterId = await identity.resolve(senderId);
          const { conversation, chatProject, serviceKey } = await openConversation({
            conversationId,
            service,
            requesterId,
          });

          socket.join(conversation.id);
          if (
            !joinedConversations.has(conversation.id) &&
            !staffConversations.has(conversation.id) &&
            (await chatPrivacy.isStaffUserId(requesterId))
          ) {
            socket.join(staffRoomFor(conversation.id));
            staffConversations.add(conversation.id);
          }
          await joinSideRooms(conversation.id, {
            userId: requesterId,
            project: chatProject,
            viewerIsStaff: staffConversations.has(conversation.id),
          });

          const userMessage = await prisma.chatMessage.create({
            data: {
              conversationId: conversation.id,
              senderId: requesterId || null,
              senderName: senderName || null,
              senderRole: senderRole || null,
              role: "user",
              content,
              attachment: attachment || undefined
            }
          });

          // Update conversation timestamp for sorting
          await prisma.chatConversation.update({
            where: { id: conversation.id },
            data: { updatedAt: new Date() }
          });

          await chatPrivacy.emitToConversation(
            io,
            conversation.id,
            serializeChatMessage(userMessage)
          );

          notifyAiPmOfChatMessage({
            service: serviceKey || conversation.service || "",
            conversationId: conversation.id,
            messageId: userMessage.id,
            senderName: userMessage.senderName,
          });

          // Send notification to the other participant
          const convService = serviceKey || conversation.service || "";
          console.log(`[Socket] Checking notification for conversation: ${conversation.id}`);

          if (convService.startsWith("CHAT:")) {
            // A private message ("[SCOPE:CLIENT]" / "[SCOPE:FREELANCER]") is announced to its party only.
            const privateScope = privateChatScopeOf(userMessage);
            let recipientIds = await resolveProjectChatRecipientIds({
              serviceKey: convService,
              senderId: requesterId,
              scope: privateScope,
            });

            if (!recipientIds.length && !privateScope) {
              recipientIds = buildLegacyRecipientIds(convService, requesterId);
            }

            console.log(`[Socket] Notification recipients: ${recipientIds.length}`);

            if (recipientIds.length) {
              // Push and WhatsApp copies of the notification: always with contact details hidden.
              const partyContent = await chatPrivacy.partyText(serializeChatMessage(userMessage));
              const preview =
                typeof partyContent === "string" && partyContent.trim()
                  ? partyContent.trim()
                  : attachment?.name || "Sent an attachment";

              await Promise.all(
                recipientIds
                  .filter((recipientId) => String(recipientId) !== String(requesterId))
                  .map((recipientId) =>
                    sendNotificationToUser(recipientId, {
                      audience: null,
                      type: "chat",
                      title: "New Message",
                      message: `${senderName || "Someone"}: ${preview.slice(0, 50)}${preview.length > 50 ? "..." : ""}`,
                      data: {
                        conversationId: conversation.id,
                        messageId: userMessage.id,
                        service: convService,
                        senderId: requesterId,
                      },
                    }, false).catch(() => null),
                  ),
              );
            }
          } else {
            console.log("[Socket] Skipping notification - not a CHAT: service");
          }
        } catch (error) {
          console.error("chat:message failed", error);
          try {
            const fs = await import('fs');
            const path = await import('path');
            const logPath = path.resolve(process.cwd(), 'socket-errors.log');
            const logEntry = `[${new Date().toISOString()}] chat:message error: ${error.message}\n${error.stack}\n---\n`;
            fs.appendFileSync(logPath, logEntry);
          } catch (e) { /* ignore */ }
          socket.emit("chat:error", {
            message: error?.message || "Unable to send message right now."
          });
        }
      }
    );

    socket.on(
      "chat:typing",
      async (payload) => {
        const { typing = true, userId, userName } = eventPayload(payload);
        const conversationId = asConversationId(eventPayload(payload).conversationId);
        // Only into a conversation this socket has joined (after its access check).
        if (!conversationId || !socket.rooms.has(conversationId)) return;
        try {
          const typerId = await identity.resolve(userId);
          socket.to(conversationId).emit("chat:typing", {
            conversationId,
            typing,
            userId: typerId || socket.id,
            userName
          });
        } catch {
          /* ignore */
        }
      }
    );

    socket.on("disconnect", () => {
      Array.from(joinedConversations).forEach((conversationId) => {
        leaveConversationRoom(conversationId);
      });
    });
  });

  return io;
};
