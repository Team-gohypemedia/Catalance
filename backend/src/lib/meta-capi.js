/**
 * Meta Conversions API sender.
 *
 * Env (all optional; when META_PIXEL_ID or META_CAPI_ACCESS_TOKEN is missing,
 * every call is a silent no-op):
 *   META_PIXEL_ID            Pixel / dataset id (same id as the browser pixel)
 *   META_CAPI_ACCESS_TOKEN   System-user access token for the CAPI (backend only!)
 *   META_TEST_EVENT_CODE     Optional "TEST12345" code from Events Manager > Test events
 *   META_GRAPH_VERSION       Optional Graph API version, default v21.0
 *
 * All functions are fail-safe: they never throw and never log secrets. Callers
 * may `await` them (bounded by a short timeout) so the request is not lost when
 * the serverless function is frozen after the response is sent.
 */
import { env } from "../config/env.js";
import {
  buildCapiRequestBody,
  buildCapiUrl,
  buildPurchaseEventId,
  buildRequestContext,
  buildServerEvent
} from "./meta-capi-payload.js";

const DEFAULT_TIMEOUT_MS = 2500;

const getConfig = () => {
  const pixelId = String(env.META_PIXEL_ID || process.env.META_PIXEL_ID || "").trim();
  const accessToken = String(
    env.META_CAPI_ACCESS_TOKEN || process.env.META_CAPI_ACCESS_TOKEN || ""
  ).trim();
  const testEventCode = String(
    env.META_TEST_EVENT_CODE || process.env.META_TEST_EVENT_CODE || ""
  ).trim();
  const graphVersion = String(
    env.META_GRAPH_VERSION || process.env.META_GRAPH_VERSION || "v21.0"
  ).trim();
  return { pixelId, accessToken, testEventCode, graphVersion };
};

export const isMetaCapiEnabled = () => {
  const { pixelId, accessToken } = getConfig();
  return Boolean(pixelId && accessToken) && env.NODE_ENV !== "test";
};

/**
 * Send events to Meta. Resolves to { sent: boolean, reason?: string }.
 */
export const sendMetaEvents = async (events, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) => {
  try {
    if (!Array.isArray(events) || !events.length) return { sent: false, reason: "no_events" };
    if (!isMetaCapiEnabled()) return { sent: false, reason: "disabled" };
    if (typeof fetch !== "function") return { sent: false, reason: "no_fetch" };

    const { pixelId, accessToken, testEventCode, graphVersion } = getConfig();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(buildCapiUrl({ pixelId, graphVersion }), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildCapiRequestBody({ events, accessToken, testEventCode })),
        signal: controller.signal
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        console.warn("[Meta CAPI] Event rejected:", response.status, payload?.error?.message || "");
        return { sent: false, reason: `http_${response.status}` };
      }
      return { sent: true };
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    console.warn("[Meta CAPI] Send failed:", error?.name === "AbortError" ? "timeout" : error?.message);
    return { sent: false, reason: "error" };
  }
};

/**
 * Build + send one event from an Express request. Never throws.
 */
export const trackMetaServerEvent = async ({
  req,
  eventName,
  eventId,
  user,
  custom,
  browserContext,
  eventSourceUrl
}) => {
  try {
    if (!isMetaCapiEnabled()) return { sent: false, reason: "disabled" };
    const context = buildRequestContext(req, browserContext || req?.body || {});
    const event = buildServerEvent({
      eventName,
      eventId,
      eventSourceUrl,
      user,
      context,
      custom
    });
    return await sendMetaEvents([event]);
  } catch (error) {
    console.warn("[Meta CAPI] Could not build event:", error?.message);
    return { sent: false, reason: "error" };
  }
};

/**
 * Server-side Purchase after a verified Razorpay payment. Returns the browser
 * dedup info ({ eventId, value, currency }) synchronously-safe; the CAPI send
 * itself is awaited by the caller (bounded by timeout) or ignored.
 */
export const buildPurchaseTrackingInfo = ({ paymentId, value, currency = "INR" }) => {
  const eventId = buildPurchaseEventId(paymentId);
  const numeric = Number(value);
  if (!eventId || !Number.isFinite(numeric) || numeric <= 0) return null;
  return { eventId, value: Math.round(numeric * 100) / 100, currency };
};

export const trackMetaPurchase = async ({ req, purchase, user, projectId, projectTitle }) => {
  if (!purchase) return { sent: false, reason: "no_purchase" };
  return trackMetaServerEvent({
    req,
    eventName: "Purchase",
    eventId: purchase.eventId,
    user,
    custom: {
      value: purchase.value,
      currency: purchase.currency,
      contentName: projectTitle,
      contentIds: projectId ? [projectId] : undefined
    }
  });
};
