// Who may put files into the chat store (POST /api/upload/chat) and who may take them out
// (DELETE /api/upload/chat/:messageId).
//
// Callers of POST /upload/chat (checked 30 Dec):
// - signed in: client messages and project page, expert chat and project page, the expert and agency
//   onboarding (case study files, behind ProtectedRoute) and the Growth Quest contest page;
// - not signed in: the public AI chat on /services and /ai-demo (GuestAIDemo.jsx). It uploads
//   attachments before the visitor has an account, so guests keep a narrow lane:
//   files go to "chat/guest-<uuid>.<ext>" (one prefix to find and clean up), at most 10 MB (the
//   screen's own limit), and at most GUEST_UPLOAD_LIMIT uploads per IP per 10 minutes.
// Signed-in users keep 25 MB and the plain "chat/<uuid>.<ext>" keys.

import { extractClientIp } from "./meta-capi-payload.js";

export const CHAT_UPLOAD_MAX_BYTES = 25 * 1024 * 1024;
export const GUEST_CHAT_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
export const GUEST_UPLOAD_LIMIT = 20;
export const GUEST_UPLOAD_WINDOW_MS = 10 * 60 * 1000;
export const GUEST_CHAT_KEY_PREFIX = "chat/guest-";

const STAFF_ROLES = new Set(["ADMIN", "SUBADMIN"]);
const PM_ROLE = "PROJECT_MANAGER";

// Non-image types: exact matches only.
const ALLOWED_FILE_TYPES = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "application/zip",
  "application/x-zip-compressed",
]);

// Images a browser may show inline. Any other image type (SVG above all: it can carry script)
// is stored as a download.
const INLINE_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
  "image/heic",
  "image/heif",
]);

const baseMime = (mimetype) => String(mimetype || "").split(";")[0].trim().toLowerCase();

export const CHAT_UPLOAD_TYPES_MESSAGE = "File type not allowed. Allowed: images, PDF, Word, text, ZIP";

/** Images, PDF, Word, plain text and ZIP (the same list the chat screens offer). */
export const isAllowedChatUploadType = (mimetype) => {
  const type = baseMime(mimetype);
  if (!type) return false;
  if (/^image\/[a-z0-9.+-]+$/.test(type)) return true;
  return ALLOWED_FILE_TYPES.has(type);
};

/** True when the file may open in the browser (common raster images); everything else downloads. */
export const isInlineChatFileType = (mimetype) => INLINE_IMAGE_TYPES.has(baseMime(mimetype));

/** ".pdf" style extension from a file name: letters and digits only, at most 10, else "". */
export const safeChatFileExtension = (originalname) => {
  const match = String(originalname || "").match(/\.([A-Za-z0-9]{1,10})$/);
  return match ? `.${match[1].toLowerCase()}` : "";
};

/** "chat/<id>.<ext>" for signed-in users, "chat/guest-<id>.<ext>" for guests. */
export const buildChatFileKey = ({ audience = "member", uniqueId, originalname } = {}) => {
  const id = String(uniqueId || "").replace(/[^A-Za-z0-9-]/g, "");
  if (!id) throw new Error("uniqueId is required");
  const prefix = audience === "guest" ? GUEST_CHAT_KEY_PREFIX : "chat/";
  return `${prefix}${id}${safeChatFileExtension(originalname)}`;
};

/** A key this endpoint wrote: "chat/<name>" with no folders and no "..". */
export const isChatAttachmentKey = (key) =>
  typeof key === "string" && /^chat\/[A-Za-z0-9-]+(\.[A-Za-z0-9]{1,10})?$/.test(key);

/** "chat/<file>" from an attachment URL ".../api/images/chat/<file>", or null for anything else. */
export const chatKeyFromAttachmentUrl = (url) => {
  const text = String(url || "");
  const index = text.indexOf("/api/images/");
  if (index < 0) return null;
  const key = text.slice(index + "/api/images/".length).split(/[?#]/)[0];
  return isChatAttachmentKey(key) ? key : null;
};

/** Small fixed-window counter per key (per process, best effort, like the other public limits). */
export const createFixedWindowLimiter = ({ limit, windowMs, now = () => Date.now() }) => {
  const hits = new Map();
  return (key) => {
    const t = now();
    const entry = hits.get(key);
    if (!entry || t >= entry.resetAt) {
      hits.set(key, { count: 1, resetAt: t + windowMs });
      if (hits.size > 5000) {
        for (const [k, v] of hits) if (t >= v.resetAt) hits.delete(k);
      }
      return true;
    }
    entry.count += 1;
    return entry.count <= limit;
  };
};

const userIdOf = (req) => req?.user?.sub || req?.user?.id || null;

/**
 * The middleware between optionalAuth and the handler of POST /upload/chat.
 * memberUpload / guestUpload: multer `.single("file")` middlewares (25 MB / 10 MB).
 * Guests are counted per IP before the body is read, so a blocked guest uploads nothing.
 */
export const createChatUploadGate = ({
  memberUpload,
  guestUpload,
  allowGuest = createFixedWindowLimiter({ limit: GUEST_UPLOAD_LIMIT, windowMs: GUEST_UPLOAD_WINDOW_MS }),
  // Same client IP rule as the other public per-IP limits (tracking, username check).
  readIp = (req) => extractClientIp(req) || "unknown",
} = {}) =>
  (req, res, next) => {
    if (userIdOf(req)) {
      req.chatUploadAudience = "member";
      req.uploadMaxBytes = CHAT_UPLOAD_MAX_BYTES;
      return memberUpload(req, res, next);
    }
    if (!allowGuest(String(readIp(req) || "unknown"))) {
      return res.status(429).json({
        success: false,
        message: "Too many uploads. Please wait a few minutes, or sign in to keep sharing files.",
      });
    }
    req.chatUploadAudience = "guest";
    req.uploadMaxBytes = GUEST_CHAT_UPLOAD_MAX_BYTES;
    return guestUpload(req, res, next);
  };

/** Role names of an account row (primary role and extra roles), upper case. */
const rolesOf = (user) =>
  [user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])]
    .map((role) => String(role || "").trim().toUpperCase())
    .filter(Boolean);

/**
 * May this user remove the attachment of `message`? The sender may; so may an active admin or
 * sub-admin, and the project manager of the project the chat belongs to. A message without a
 * sender (guest or assistant) is staff only.
 * `viewer`: { role, roles, status } of the caller; `projectManagerId`: the chat's project PM or null.
 */
export const canDeleteChatAttachment = ({ message, userId, viewer = null, projectManagerId = null } = {}) => {
  if (!message || !userId) return false;
  if (message.senderId && String(message.senderId) === String(userId)) return true;
  if (!viewer || String(viewer.status || "").toUpperCase() === "SUSPENDED") return false;
  const roles = rolesOf(viewer);
  if (roles.some((role) => STAFF_ROLES.has(role))) return true;
  return roles.includes(PM_ROLE) && Boolean(projectManagerId) && String(projectManagerId) === String(userId);
};
