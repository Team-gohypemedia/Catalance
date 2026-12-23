// Meta Conversions API events for Click-to-WhatsApp leads (sales flow, CONTRACTS.md "D").
//
//   sendLeadSubmitted({ lead, project })   → "LeadSubmitted", event_id lead_<projectId>, once per lead (leadEventSentAt)
//   sendPurchase({ lead, prepayment })     → "Purchase", event_id purchase_<razorpayPaymentId> (the same id the website's
//                                            Purchase hook uses, so Meta dedupes when both land in the same dataset)
//
// Business-messaging events: action_source "business_messaging", messaging_channel "whatsapp", user_data with the
// ad click id (ctwa_clid), the WhatsApp Business Account id (WHATSAPP_WABA_ID, when set) and the hashed phone
// (same normalisation + SHA-256 as lib/meta-capi-payload.js). No ctwa_clid → skipped (not an ad lead).
//
// Env (read at call time): META_WA_DATASET_ID || META_PIXEL_ID, META_CAPI_ACCESS_TOKEN, META_TEST_EVENT_CODE (optional),
// META_GRAPH_VERSION (default v21.0), WHATSAPP_WABA_ID (optional). Disabled when NODE_ENV=test, like lib/meta-capi.js.
//
// Never throws. Every attempt is recorded as a WhatsAppLeadEvent (meta_lead / meta_purchase) with { eventId, sent, reason }.
// lib/meta-capi.js is not used for sending because it hard-codes action_source "website"; only its pure helpers are reused.

import { buildCapiRequestBody, buildCapiUrl, buildPurchaseEventId, hashPhone, sanitizeEventId } from "../../../lib/meta-capi-payload.js";
import { ENV } from "./constants.js";

const DEFAULT_TIMEOUT_MS = 2500;
const DEFAULT_GRAPH_VERSION = "v21.0";

const readFrom = (source, key) => String(source?.[key] ?? "").trim();

export const resolveMetaWaConfig = (source = process.env) => ({
  datasetId: readFrom(source, ENV.META_WA_DATASET_ID) || readFrom(source, "META_PIXEL_ID"),
  accessToken: readFrom(source, "META_CAPI_ACCESS_TOKEN"),
  testEventCode: readFrom(source, "META_TEST_EVENT_CODE"),
  graphVersion: readFrom(source, "META_GRAPH_VERSION") || DEFAULT_GRAPH_VERSION,
  wabaId: readFrom(source, "WHATSAPP_WABA_ID"),
  disabled: readFrom(source, "NODE_ENV") === "test",
});

export const resolveCtwaClid = (lead) => {
  const value = String(lead?.ctwaClid || lead?.referral?.ctwa_clid || "").trim();
  return value && value.length <= 500 ? value : null;
};

const toValue = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 0 ? Math.round(numeric * 100) / 100 : null;
};

/** One business-messaging server event (pure). */
export const buildBusinessMessagingEvent = ({ eventName, eventId = null, eventTime, ctwaClid, phone = null, wabaId = null, value = null, currency = "INR" }) => {
  const userData = { ctwa_clid: String(ctwaClid) };
  if (wabaId) userData.whatsapp_business_account_id = String(wabaId);
  const ph = phone ? hashPhone(phone) : null;
  if (ph) userData.ph = [ph];
  const event = {
    event_name: eventName,
    event_time: Math.floor(Number(eventTime) || Date.now() / 1000),
    action_source: "business_messaging",
    messaging_channel: "whatsapp",
    user_data: userData,
  };
  const id = sanitizeEventId(eventId);
  if (id) event.event_id = id;
  const numeric = toValue(value);
  if (numeric !== null) event.custom_data = { currency: String(currency || "INR").toUpperCase(), value: numeric };
  return event;
};

export const buildLeadEventId = (projectId) => {
  const id = String(projectId || "").replace(/[^A-Za-z0-9_\-]/g, "");
  return id ? sanitizeEventId(`lead_${id}`) : null;
};

export const createMetaEvents = ({
  fetchImpl = globalThis.fetch,
  leadStore = null,
  env: source = process.env,
  now = () => Date.now(),
  logger = console,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) => {
  const record = async (lead, type, data) => {
    if (!leadStore || !lead?.id) return;
    try {
      await leadStore.addEvent(lead.id, type, data);
    } catch (error) {
      logger?.warn?.(`[sales/meta] could not record ${type}:`, error?.message || error);
    }
  };

  const post = async (event, config) => {
    if (typeof fetchImpl !== "function") return { sent: false, reason: "no_fetch" };
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const response = await fetchImpl(buildCapiUrl({ pixelId: config.datasetId, graphVersion: config.graphVersion }), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildCapiRequestBody({ events: [event], accessToken: config.accessToken, testEventCode: config.testEventCode })),
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (!response?.ok) {
        const payload = await response?.json?.().catch(() => null);
        logger?.warn?.("[sales/meta] event rejected:", response?.status, payload?.error?.message || "");
        return { sent: false, reason: `http_${response?.status ?? "error"}` };
      }
      return { sent: true };
    } catch (error) {
      logger?.warn?.("[sales/meta] send failed:", error?.name === "AbortError" ? "timeout" : error?.message || error);
      return { sent: false, reason: error?.name === "AbortError" ? "timeout" : "error" };
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  /** Shared path: skip rules, build, send, record. Never throws. */
  const send = async ({ lead, eventName, eventId, value, recordType }) => {
    try {
      const ctwaClid = resolveCtwaClid(lead);
      if (!ctwaClid) return { sent: false, reason: "no_ctwa_clid", skipped: true };
      if (!eventId) return { sent: false, reason: "no_event_id", skipped: true };
      const config = resolveMetaWaConfig(source);
      let result;
      let event = null;
      if (config.disabled) result = { sent: false, reason: "disabled" };
      else if (!config.datasetId || !config.accessToken) result = { sent: false, reason: "not_configured" };
      else {
        event = buildBusinessMessagingEvent({
          eventName,
          eventId,
          eventTime: Math.floor(now() / 1000),
          ctwaClid,
          phone: lead?.phone || null,
          wabaId: config.wabaId || null,
          value,
        });
        result = await post(event, config);
      }
      await record(lead, recordType, { eventId, eventName, sent: result.sent, reason: result.reason || null, value: toValue(value) });
      return { ...result, eventId, event };
    } catch (error) {
      logger?.warn?.("[sales/meta] could not send:", error?.message || error);
      return { sent: false, reason: "error" };
    }
  };

  const sendLeadSubmitted = async ({ lead, project = null } = {}) => {
    if (lead?.leadEventSentAt) return { sent: false, reason: "already_sent", skipped: true };
    const eventId = buildLeadEventId(project?.id || lead?.projectId);
    const value = lead?.amount ?? project?.budget ?? null;
    const result = await send({ lead, eventName: "LeadSubmitted", eventId, value, recordType: "meta_lead" });
    if (result.sent && leadStore && lead?.id) {
      try {
        await leadStore.update(lead.id, { leadEventSentAt: new Date(now()) });
      } catch (error) {
        logger?.warn?.("[sales/meta] could not set leadEventSentAt:", error?.message || error);
      }
    }
    return result;
  };

  const sendPurchase = async ({ lead, prepayment } = {}) => {
    const eventId = buildPurchaseEventId(prepayment?.razorpayPaymentId);
    if (eventId && leadStore && lead?.id) {
      try {
        const previous = await leadStore.listEvents(lead.id, { type: "meta_purchase", limit: 20 });
        if (previous.some((event) => event?.data?.eventId === eventId && event?.data?.sent)) {
          return { sent: false, reason: "already_sent", skipped: true, eventId };
        }
      } catch {
        // dedupe is best effort; Meta also dedupes by event_id
      }
    }
    return send({ lead, eventName: "Purchase", eventId, value: prepayment?.totalAmount, recordType: "meta_purchase" });
  };

  return { sendLeadSubmitted, sendPurchase };
};

// ------------------------------------------------------------------ default instance (real Prisma lead store, lazy)
let defaultInstance = null;
const getDefaultMetaEvents = async () => {
  if (!defaultInstance) {
    const [{ prisma }, { createPrismaLeadStore }] = await Promise.all([import("../../../lib/prisma.js"), import("./lead-store.js")]);
    defaultInstance = createMetaEvents({ leadStore: createPrismaLeadStore({ prisma }) });
  }
  return defaultInstance;
};

/** Contract entry points (CONTRACTS.md "D"). Never throw. */
export const sendLeadSubmitted = async (input) => {
  try {
    return await (await getDefaultMetaEvents()).sendLeadSubmitted(input);
  } catch (error) {
    console.warn("[sales/meta] sendLeadSubmitted failed:", error?.message || error);
    return { sent: false, reason: "error" };
  }
};

export const sendPurchase = async (input) => {
  try {
    return await (await getDefaultMetaEvents()).sendPurchase(input);
  } catch (error) {
    console.warn("[sales/meta] sendPurchase failed:", error?.message || error);
    return { sent: false, reason: "error" };
  }
};
