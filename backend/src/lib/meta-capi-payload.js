/**
 * Pure helpers for Meta Conversions API payloads (no env, network or DB access,
 * so they can be unit tested with `node --test`).
 *
 * Meta requires customer information parameters (em, ph, external_id, ...) to be
 * normalized and SHA-256 hashed (lowercase hex). client_ip_address,
 * client_user_agent, fbp and fbc must NOT be hashed.
 * https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/customer-information-parameters
 */
import crypto from "crypto";

export const META_ALLOWED_CLIENT_EVENTS = Object.freeze(["Lead", "CompleteRegistration"]);
export const META_SERVER_ONLY_EVENTS = Object.freeze(["Purchase"]);
export const META_ALL_EVENTS = Object.freeze([
  ...META_ALLOWED_CLIENT_EVENTS,
  ...META_SERVER_ONLY_EVENTS
]);

const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;
const DEFAULT_PHONE_COUNTRY_CODE = "91"; // Catalance is India-first

export const sha256 = (value) =>
  crypto.createHash("sha256").update(String(value), "utf8").digest("hex");

const hashNormalized = (normalized) => {
  if (!normalized) return null;
  return SHA256_HEX_PATTERN.test(normalized) ? normalized : sha256(normalized);
};

export const normalizeEmail = (email) => {
  const value = String(email ?? "").trim().toLowerCase();
  if (!value || !value.includes("@")) return "";
  // Synthetic placeholder emails (phone-only accounts) are not real contact data.
  if (/@(phone\.)?catalance\.(local|internal|invalid)$/.test(value)) return "";
  return value;
};

export const normalizePhone = (phone, defaultCountryCode = DEFAULT_PHONE_COUNTRY_CODE) => {
  let digits = String(phone ?? "").replace(/\D/g, "");
  if (!digits) return "";
  digits = digits.replace(/^00/, "");
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10 && defaultCountryCode) digits = `${defaultCountryCode}${digits}`;
  if (digits.length < 8 || digits.length > 15) return "";
  return digits;
};

export const normalizeExternalId = (id) => String(id ?? "").trim();

export const hashEmail = (email) => hashNormalized(normalizeEmail(email));
export const hashPhone = (phone) => hashNormalized(normalizePhone(phone));
export const hashExternalId = (id) => {
  const normalized = normalizeExternalId(id);
  return normalized ? sha256(normalized) : null;
};

const META_COOKIE_PATTERN = /^fb\.\d+\.\d+\.[A-Za-z0-9_\-.]+$/;
export const sanitizeMetaCookie = (value) => {
  const text = String(value ?? "").trim();
  return text && text.length <= 500 && META_COOKIE_PATTERN.test(text) ? text : null;
};

export const buildFbcFromFbclid = (fbclid, nowMs = Date.now()) => {
  const clickId = String(fbclid ?? "").trim();
  if (!clickId || clickId.length > 500 || !/^[A-Za-z0-9_\-.]+$/.test(clickId)) return null;
  return `fb.1.${nowMs}.${clickId}`;
};

export const parseCookieHeader = (header) => {
  const cookies = {};
  String(header || "")
    .split(";")
    .forEach((part) => {
      const index = part.indexOf("=");
      if (index <= 0) return;
      const key = part.slice(0, index).trim();
      const rawValue = part.slice(index + 1).trim();
      if (!key) return;
      try {
        cookies[key] = decodeURIComponent(rawValue);
      } catch {
        cookies[key] = rawValue;
      }
    });
  return cookies;
};

export const extractClientIp = (req) => {
  const forwarded = String(req?.headers?.["x-forwarded-for"] || "")
    .split(",")[0]
    .trim();
  const realIp = String(req?.headers?.["x-real-ip"] || "").trim();
  const ip = forwarded || realIp || req?.ip || req?.socket?.remoteAddress || "";
  return String(ip).replace(/^::ffff:/, "") || null;
};

export const sanitizeEventSourceUrl = (value) => {
  const text = String(value ?? "").trim();
  if (!text || text.length > 2000) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.toString();
  } catch {
    return null;
  }
};

export const sanitizeEventId = (value) => {
  const text = String(value ?? "").trim();
  return text && text.length <= 100 && /^[A-Za-z0-9_\-:.]+$/.test(text) ? text : null;
};

/**
 * Build request-derived context (IP, UA, fbp/fbc, page URL). Browser-supplied
 * fbp/fbc in `body` win over cookies because the API is usually on a different
 * domain than the site, so the _fbp/_fbc cookies are not sent to it.
 */
export const buildRequestContext = (req, body = {}) => {
  const cookies = parseCookieHeader(req?.headers?.cookie);
  const fbp = sanitizeMetaCookie(body?.fbp) || sanitizeMetaCookie(cookies._fbp);
  const fbc =
    sanitizeMetaCookie(body?.fbc) ||
    sanitizeMetaCookie(cookies._fbc) ||
    buildFbcFromFbclid(body?.fbclid);
  return {
    clientIpAddress: extractClientIp(req),
    clientUserAgent: String(req?.headers?.["user-agent"] || "").slice(0, 500) || null,
    fbp,
    fbc,
    eventSourceUrl:
      sanitizeEventSourceUrl(body?.eventSourceUrl) ||
      sanitizeEventSourceUrl(req?.headers?.referer)
  };
};

export const buildUserData = ({
  email,
  phone,
  externalId,
  clientIpAddress,
  clientUserAgent,
  fbp,
  fbc
} = {}) => {
  const userData = {};
  const em = hashEmail(email);
  const ph = hashPhone(phone);
  const extId = hashExternalId(externalId);
  if (em) userData.em = [em];
  if (ph) userData.ph = [ph];
  if (extId) userData.external_id = [extId];
  if (clientIpAddress) userData.client_ip_address = clientIpAddress;
  if (clientUserAgent) userData.client_user_agent = clientUserAgent;
  if (fbp) userData.fbp = fbp;
  if (fbc) userData.fbc = fbc;
  return userData;
};

export const buildCustomData = ({ eventName, value, currency, contentName, contentIds } = {}) => {
  const customData = {};
  if (eventName === "Purchase" || value !== undefined) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric >= 0) {
      customData.value = Math.round(numeric * 100) / 100;
      customData.currency = String(currency || "INR").toUpperCase();
    }
  }
  if (contentName) customData.content_name = String(contentName).slice(0, 200);
  if (Array.isArray(contentIds) && contentIds.length) {
    customData.content_ids = contentIds.map(String).slice(0, 20);
    customData.content_type = "product";
  }
  return customData;
};

/**
 * Build a single server event for the CAPI `data` array.
 */
export const buildServerEvent = ({
  eventName,
  eventId,
  eventTime,
  eventSourceUrl,
  user = {},
  context = {},
  custom = {}
}) => {
  if (!META_ALL_EVENTS.includes(eventName)) {
    throw new Error(`Unsupported Meta event: ${eventName}`);
  }
  const event = {
    event_name: eventName,
    event_time: Math.floor(Number(eventTime) || Date.now() / 1000),
    action_source: "website",
    user_data: buildUserData({ ...user, ...context })
  };
  const id = sanitizeEventId(eventId);
  if (id) event.event_id = id;
  const sourceUrl = sanitizeEventSourceUrl(eventSourceUrl || context.eventSourceUrl);
  if (sourceUrl) event.event_source_url = sourceUrl;
  const customData = buildCustomData({ eventName, ...custom });
  if (Object.keys(customData).length) event.custom_data = customData;
  return event;
};

export const buildCapiRequestBody = ({ events, accessToken, testEventCode }) => {
  const body = { data: events };
  if (testEventCode) body.test_event_code = String(testEventCode);
  if (accessToken) body.access_token = accessToken;
  return body;
};

export const buildCapiUrl = ({ pixelId, graphVersion = "v21.0" }) => {
  const version = String(graphVersion || "v21.0").startsWith("v")
    ? String(graphVersion)
    : `v${graphVersion}`;
  return `https://graph.facebook.com/${version}/${encodeURIComponent(String(pixelId))}/events`;
};

export const buildPurchaseEventId = (paymentId) => {
  const id = String(paymentId || "").replace(/[^A-Za-z0-9_\-]/g, "");
  return id ? sanitizeEventId(`purchase_${id}`) : null;
};
