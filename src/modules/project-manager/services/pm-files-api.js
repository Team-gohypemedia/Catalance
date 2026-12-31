// Files in the PM Messages page: upload one file (POST /upload/chat) and send a project message
// with it (POST /pm/projects/:id/messages). The pure helpers below have no React and no imports,
// so node:test covers them (src/shared/lib/__tests__/pm-files-api.test.mjs).
//
// Upload: multipart field "file", answered with { data: { url, key, name, size, type } }
// (backend/src/controllers/upload.controller.js uploadChatFile). The limits match the server's
// chatUpload multer config in backend/src/routes/upload.routes.js: 25 MB, and images, PDF, Word,
// plain text or ZIP only.
//
// Chat messages keep their file as message.attachment = { url, name, size, type } (the client and
// expert chats write it that way); the PM send uses { url, name, mimeType, size }. Both are read.

export const CHAT_FILE_MAX_BYTES = 25 * 1024 * 1024;

// The server allows a type when the file's type starts with one of these.
export const CHAT_FILE_ALLOWED_TYPES = Object.freeze([
  "image/",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "application/zip",
  "application/x-zip-compressed",
]);

/** For <input type="file" accept>. The server check is by type, so this only helps the picker. */
export const CHAT_FILE_ACCEPT = [
  "image/*",
  ".pdf",
  ".doc",
  ".docx",
  ".txt",
  ".zip",
  ...CHAT_FILE_ALLOWED_TYPES.filter((type) => !type.endsWith("/")),
].join(",");

export const CHAT_FILE_KINDS_TEXT = "a picture, PDF, Word, text or ZIP file";

const IMAGE_TYPES = new Set(["image/jpeg", "image/jpg", "image/pjpeg", "image/png", "image/webp", "image/gif"]);
const IMAGE_EXTENSION = /\.(jpe?g|png|webp|gif)$/i;
const PDF_EXTENSION = /\.pdf$/i;

/** "2.4 MB", "820 KB", "512 B"; "" for a size that is missing or not a number. */
export const formatFileSize = (bytes) => {
  if (bytes === null || bytes === undefined || bytes === "") return "";
  const value = Number(bytes);
  if (!Number.isFinite(value) || value < 0) return "";
  if (value < 1024) return `${Math.round(value)} B`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
  const mb = value / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
};

/** The link when it is a real http(s) URL, else "". Nothing else is ever put in href or src. */
export const safeHttpUrl = (value) => {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return "";
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
};

/** True when the server would take this type ("" or a missing type never passes). */
export const isAllowedChatFileType = (type) => {
  const value = String(type || "").trim().toLowerCase();
  if (!value) return false;
  return CHAT_FILE_ALLOWED_TYPES.some((allowed) => value === allowed || value.startsWith(allowed));
};

/**
 * Checks a picked file the way the server will. → { ok: true } or { ok: false, reason, message }
 * with reason "missing", "size" or "type" and a sentence for a toast.
 */
export const checkChatFile = (file) => {
  if (!file || typeof file !== "object") {
    return { ok: false, reason: "missing", message: "Pick a file to send." };
  }
  const name = String(file.name || "This file");
  const size = Number(file.size);
  if (Number.isFinite(size) && size > CHAT_FILE_MAX_BYTES) {
    return {
      ok: false,
      reason: "size",
      message: `${name} is ${formatFileSize(size)}. Files can be up to 25 MB.`,
    };
  }
  if (!isAllowedChatFileType(file.type)) {
    return {
      ok: false,
      reason: "type",
      message: `${name} cannot be sent. Send ${CHAT_FILE_KINDS_TEXT}.`,
    };
  }
  return { ok: true };
};

/** True for jpg, png, webp and gif files, by type or, when the type is missing, by name or link. */
export const isImageAttachment = (attachment) => {
  if (!attachment || typeof attachment !== "object") return false;
  const type = String(attachment.mimeType || attachment.type || "").trim().toLowerCase();
  if (type) return IMAGE_TYPES.has(type);
  const name = String(attachment.name || "");
  if (IMAGE_EXTENSION.test(name)) return true;
  const url = safeHttpUrl(attachment.url);
  return Boolean(url) && IMAGE_EXTENSION.test(new URL(url).pathname);
};

/** A short kind for a file chip: "PDF", "Word", "Text", "ZIP", "Image" or "File". */
export const describeFileKind = (attachment) => {
  const type = String(attachment?.mimeType || attachment?.type || "").toLowerCase();
  const name = String(attachment?.name || "");
  if (type === "application/pdf" || PDF_EXTENSION.test(name)) return "PDF";
  if (type.includes("word") || type === "application/msword" || /\.docx?$/i.test(name)) return "Word";
  if (type.startsWith("text/") || /\.txt$/i.test(name)) return "Text";
  if (type.includes("zip") || /\.zip$/i.test(name)) return "ZIP";
  if (type.startsWith("image/")) return "Image";
  return "File";
};

/**
 * The file of a chat message in one shape, or null when it has none or its link is not http(s).
 * → { url, name, mimeType, size, isImage }
 */
export const readMessageAttachment = (message) => {
  const raw = message?.attachment;
  if (!raw || typeof raw !== "object") return null;
  const url = safeHttpUrl(raw.url);
  if (!url) return null;
  const hasSize = raw.size !== null && raw.size !== undefined && raw.size !== "";
  const size = Number(raw.size);
  const attachment = {
    url,
    name: String(raw.name || raw.fileName || "").trim() || "File",
    mimeType: String(raw.mimeType || raw.type || "").trim(),
    size: hasSize && Number.isFinite(size) && size >= 0 ? size : null,
  };
  return { ...attachment, isImage: isImageAttachment(attachment) };
};

/**
 * The upload answer ({ data: { url, name, size, type } }) as the attachment the PM send takes:
 * { url, name, mimeType, size }. Throws when the server gave no http(s) link.
 */
export const toAttachmentPayload = (uploadPayload, file = null) => {
  const data =
    uploadPayload && typeof uploadPayload === "object" && uploadPayload.data && typeof uploadPayload.data === "object"
      ? uploadPayload.data
      : uploadPayload || {};
  const url = safeHttpUrl(data?.url);
  if (!url) throw new Error("The upload did not return a link to the file. Please try again.");
  const size = Number(data?.size ?? file?.size);
  return {
    url,
    name: String(data?.name || file?.name || "").trim() || "File",
    mimeType: String(data?.type || data?.mimeType || file?.type || "").trim(),
    size: Number.isFinite(size) && size >= 0 ? size : 0,
  };
};

const MESSAGE_SCOPES = new Set(["BOTH", "CLIENT", "FREELANCER"]);

/**
 * The text the PM send posts today: "[SCOPE:BOTH] Hello" (CLIENT, FREELANCER or BOTH). With no
 * text, only the tag is sent ("[SCOPE:CLIENT]") and the file carries the message.
 */
export const buildScopedContent = (content, scope = "BOTH") => {
  const key = String(scope || "").trim().toUpperCase();
  const tag = `[SCOPE:${MESSAGE_SCOPES.has(key) ? key : "BOTH"}]`;
  const text = String(content || "").trim();
  return text ? `${tag} ${text}` : tag;
};

/** True when the server's answer to a send kept the file (it echoes an attachment with a link). */
export const isAttachmentEchoed = (savedMessage, sentAttachment) => {
  if (!sentAttachment) return true;
  const echoed = savedMessage?.attachment;
  return Boolean(echoed && typeof echoed === "object" && safeHttpUrl(echoed.url));
};

const readError = (payload, status, fallback) => {
  const message =
    (typeof payload?.message === "string" && payload.message) ||
    (typeof payload?.error === "string" && payload.error) ||
    fallback;
  const error = new Error(message);
  error.status = status;
  error.payload = payload;
  return error;
};

/**
 * POST /upload/chat with the file as multipart field "file". authFetch adds the login token and
 * sets no JSON Content-Type for FormData, so the browser writes the multipart boundary.
 * → { url, name, mimeType, size }. Errors carry .status and .payload.
 */
export const uploadChatFile = async (authFetch, file) => {
  const check = checkChatFile(file);
  if (!check.ok) {
    const error = new Error(check.message);
    error.reason = check.reason;
    throw error;
  }
  const form = new FormData();
  form.append("file", file);
  const response = await authFetch("/upload/chat", {
    method: "POST",
    body: form,
    skipLogoutOn401: true,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw readError(payload, response.status, "The file could not be uploaded.");
  return toAttachmentPayload(payload, file);
};

/**
 * POST /pm/projects/:id/messages with the same body as pmApi.sendProjectMessage
 * ({ content: "[SCOPE:...] text" }) plus { attachment: { url, name, mimeType, size } } when a
 * file goes with it. → { message, attachmentSaved } where attachmentSaved is false when a file
 * was sent but the server did not echo it back. Errors carry .status and .payload.
 */
export const sendProjectMessage = async (authFetch, projectId, { content = "", attachment = null, scope = "BOTH" } = {}) => {
  const body = { content: buildScopedContent(content, scope) };
  if (attachment) {
    body.attachment = {
      url: attachment.url,
      name: attachment.name,
      mimeType: attachment.mimeType,
      size: attachment.size,
    };
  }
  const response = await authFetch(`/pm/projects/${encodeURIComponent(projectId)}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw readError(payload, response.status, "The message could not be sent.");
  const message = payload?.data ?? payload ?? null;
  return { message, attachmentSaved: isAttachmentEchoed(message, body.attachment || null) };
};
