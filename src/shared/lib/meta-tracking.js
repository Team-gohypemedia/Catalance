/**
 * Meta (Facebook) conversion tracking: browser pixel + Conversions API.
 *
 * Every event is sent twice with the SAME event id so Meta deduplicates it:
 *   - browser: window.fbq("track", name, params, { eventID })  (only if the pixel is loaded)
 *   - server:  POST /api/tracking/meta-event -> backend CAPI     (Lead, CompleteRegistration)
 * Purchase is sent server-side by the payment verify endpoint (verified amount);
 * the browser only mirrors it with the event id returned by that endpoint.
 *
 * All functions are safe no-ops on failure and never throw.
 */
import { API_BASE_URL } from "@/shared/lib/api-client";
import { getSession } from "@/shared/lib/auth-storage";

const TRACKING_EXCLUDED_PATH_PATTERN =
  /^\/(client|freelancer|project-manager|admin|agency)(\/|$)/i;
const FBCLID_STORAGE_KEY = "catalance:meta:fbclid";
const FIRED_EVENTS_STORAGE_KEY = "catalance:meta:fired";

const isBrowser = () => typeof window !== "undefined";

/** Dashboards/admin areas where no page tracking should run. */
export const isTrackingExcludedPath = (pathname) =>
  TRACKING_EXCLUDED_PATH_PATTERN.test(String(pathname || ""));

export const isMetaPixelLoaded = () =>
  isBrowser() && typeof window.fbq === "function";

const readCookie = (name) => {
  if (typeof document === "undefined") return null;
  const match = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  if (!match) return null;
  try {
    return decodeURIComponent(match.slice(name.length + 1)) || null;
  } catch {
    return null;
  }
};

const safeStorage = (type) => {
  try {
    return isBrowser() ? window[type] : null;
  } catch {
    return null;
  }
};

const rememberFbclid = () => {
  if (!isBrowser()) return null;
  try {
    const fromUrl = new URLSearchParams(window.location.search).get("fbclid");
    const storage = safeStorage("sessionStorage");
    if (fromUrl) {
      storage?.setItem(FBCLID_STORAGE_KEY, fromUrl);
      return fromUrl;
    }
    return storage?.getItem(FBCLID_STORAGE_KEY) || null;
  } catch {
    return null;
  }
};

// Capture fbclid from the landing URL before the SPA navigates away from it.
rememberFbclid();

export const getMetaBrowserContext = () => {
  if (!isBrowser()) return {};
  const context = {
    eventSourceUrl: window.location.href,
  };
  const fbp = readCookie("_fbp");
  const fbc = readCookie("_fbc");
  const fbclid = rememberFbclid();
  if (fbp) context.fbp = fbp;
  if (fbc) context.fbc = fbc;
  else if (fbclid) context.fbclid = fbclid;
  return context;
};

export const createMetaEventId = (prefix = "evt") => {
  const random =
    isBrowser() && typeof window.crypto?.randomUUID === "function"
      ? window.crypto.randomUUID()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}_${random}`.replace(/[^A-Za-z0-9_\-:.]/g, "").slice(0, 100);
};

const hasFired = (key, storageType = "sessionStorage") => {
  try {
    const raw = safeStorage(storageType)?.getItem(FIRED_EVENTS_STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) && list.includes(key);
  } catch {
    return false;
  }
};

const markFired = (key, storageType = "sessionStorage") => {
  try {
    const storage = safeStorage(storageType);
    if (!storage) return;
    const raw = storage.getItem(FIRED_EVENTS_STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    const next = [...(Array.isArray(list) ? list : []), key].slice(-200);
    storage.setItem(FIRED_EVENTS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage failures
  }
};

const fireBrowserEvent = (eventName, params, eventId) => {
  if (!isMetaPixelLoaded()) return false;
  try {
    window.fbq("track", eventName, params || {}, eventId ? { eventID: eventId } : undefined);
    return true;
  } catch {
    return false;
  }
};

const sendServerEvent = (eventName, eventId, extra = {}, accessToken = null) => {
  if (!isBrowser() || typeof fetch !== "function") return;
  try {
    const headers = { "Content-Type": "application/json" };
    const token = accessToken || getSession()?.accessToken;
    if (token) headers.Authorization = `Bearer ${token}`;
    fetch(`${API_BASE_URL}/tracking/meta-event`, {
      method: "POST",
      headers,
      keepalive: true,
      body: JSON.stringify({
        eventName,
        eventId,
        ...getMetaBrowserContext(),
        ...extra,
      }),
    }).catch(() => {});
  } catch {
    // never break the UI for tracking
  }
};

/**
 * Lead: proposal generated / ready. Pass a stable `dedupeKey` (e.g. chat
 * session id) so re-renders / restored chats on this device never re-fire it.
 */
export const trackLead = ({ dedupeKey, contentName, eventId } = {}) => {
  try {
    const key = dedupeKey ? `lead:${dedupeKey}` : null;
    if (key && hasFired(key, "localStorage")) return null;
    const id = eventId || createMetaEventId("lead");
    fireBrowserEvent("Lead", contentName ? { content_name: contentName } : {}, id);
    sendServerEvent("Lead", id, contentName ? { contentName } : {});
    if (key) markFired(key, "localStorage");
    return id;
  } catch {
    return null;
  }
};

/**
 * CompleteRegistration: WhatsApp OTP verified. Fired automatically by
 * api-client `verifyWhatsappOtp()`; call it yourself only if you verify the OTP
 * some other way. Client accounts only (freelancer sign-ups are not ad
 * conversions). Fires at most once per user per device.
 */
export const trackCompleteRegistration = ({ userId, role, accessToken } = {}) => {
  try {
    if (role && String(role).toUpperCase() !== "CLIENT") return null;
    const resolvedUserId = userId || getSession()?.user?.id || null;
    const key = `complete_registration:${resolvedUserId || "anon"}`;
    if (hasFired(key, "localStorage")) return null;
    const id = resolvedUserId
      ? `complete_registration_${resolvedUserId}`.replace(/[^A-Za-z0-9_\-:.]/g, "").slice(0, 100)
      : createMetaEventId("complete_registration");
    fireBrowserEvent("CompleteRegistration", {}, id);
    sendServerEvent("CompleteRegistration", id, {}, accessToken);
    markFired(key, "localStorage");
    return id;
  } catch {
    return null;
  }
};

/**
 * Purchase: the server already sent the CAPI event after verifying the payment;
 * this only mirrors it in the browser pixel (if loaded) with the same event id.
 * Accepts the `metaPurchase` object returned by the payment verify endpoint.
 */
export const trackPurchase = ({ value, currency = "INR", eventId } = {}) => {
  try {
    const numericValue = Number(value);
    if (!eventId || !Number.isFinite(numericValue) || numericValue <= 0) return false;
    const key = `purchase:${eventId}`;
    if (hasFired(key)) return false;
    const fired = fireBrowserEvent(
      "Purchase",
      { value: numericValue, currency: String(currency || "INR").toUpperCase() },
      eventId,
    );
    markFired(key);
    return fired;
  } catch {
    return false;
  }
};

/** Helper for payment verify responses: `{ data: { metaPurchase } }`. */
export const trackPurchaseFromVerifyResponse = (verifyData) => {
  const purchase = verifyData?.metaPurchase || verifyData?.data?.metaPurchase;
  if (!purchase) return false;
  return trackPurchase(purchase);
};
