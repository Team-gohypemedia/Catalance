// Outbound WhatsApp Cloud API client for the agent. Saves every sent message to whatsapp_messages
// (OUTBOUND, status SENT) like the existing bot, so the admin inbox shows the full conversation.
// In dry-run mode nothing leaves the server: messages are collected for the simulator.

import { describeMessage } from "./whatsapp-payloads.js";
import { toClientWords, toPlainWords } from "./plain-words.js";
import { digitsOnly, resolveBusinessNumber, resolveGraphConfig } from "./config.js";

export const createWhatsappSender = ({
  dryRun = false,
  prisma = null,
  fetchImpl = globalThis.fetch,
  config = resolveGraphConfig(),
  businessNumber = resolveBusinessNumber(),
  logger = console,
} = {}) => {
  const outbox = [];

  const record = async ({ to, message, wamid }) => {
    if (!prisma?.whatsAppMessage) return;
    await prisma.whatsAppMessage
      .create({
        data: {
          fromPhone: businessNumber,
          toPhone: to,
          wamid: wamid || null,
          messageType: message.type === "interactive" ? "interactive" : message.type || "text",
          body: describeMessage(message),
          direction: "OUTBOUND",
          status: "SENT",
          rawPayload: { source: "whatsapp_agent" },
        },
      })
      .catch((error) => logger.error?.("[WhatsApp Agent] DB save error for outbound message:", error?.message || error));
  };

  /** Sends one message object from whatsapp-payloads. Resolves { ok, id?, error? }; never throws. */
  const send = async (to, message) => {
    const phone = digitsOnly(to);
    if (!phone || !message) return { ok: false, error: "invalid_message" };
    // The chat says "expert", not "freelancer", in plain everyday words, and never has dashes or
    // emojis (texts, bodies, buttons, list rows, headers and footers; ids and links stay).
    message = toClientWords(toPlainWords(message));

    if (dryRun) {
      outbox.push({ to: phone, message, text: describeMessage(message) });
      return { ok: true, dryRun: true };
    }

    if (!config.phoneNumberId || !config.accessToken) {
      logger.error?.("[WhatsApp Agent] WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_ACCESS_TOKEN missing; cannot send.");
      return { ok: false, error: "missing_config" };
    }

    const url = `https://graph.facebook.com/${config.graphVersion}/${config.phoneNumberId}/messages`;
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: phone, ...message }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        // 131047 = outside the 24h customer-service window (only templates allowed).
        const code = data?.error?.code;
        logger.warn?.(`[WhatsApp Agent] Meta API ${response.status} sending to ${phone}: ${data?.error?.message || "unknown error"}`);
        return { ok: false, error: data?.error?.message || `HTTP ${response.status}`, code };
      }
      const id = data?.messages?.[0]?.id || null;
      await record({ to: phone, message, wamid: id });
      return { ok: true, id };
    } catch (error) {
      logger.error?.("[WhatsApp Agent] Network error sending message:", error?.message || error);
      return { ok: false, error: error?.message || "network_error" };
    }
  };

  // Typing indicator for the message being answered (also marks it as read). Used when a reply
  // will take a moment (an AI call is coming). Optional: callers check that it exists.
  const typings = [];
  const typing = async (messageId) => {
    const id = String(messageId || "").trim();
    if (!id) return { ok: false, error: "no_message_id" };
    if (dryRun) {
      typings.push(id);
      return { ok: true, dryRun: true };
    }
    if (!config.phoneNumberId || !config.accessToken) return { ok: false, error: "missing_config" };
    const url = `https://graph.facebook.com/${config.graphVersion}/${config.phoneNumberId}/messages`;
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", status: "read", message_id: id, typing_indicator: { type: "text" } }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        logger.warn?.(`[WhatsApp Agent] Typing indicator not shown (${response.status}): ${data?.error?.message || "unknown error"}`);
        return { ok: false, error: data?.error?.message || `HTTP ${response.status}` };
      }
      return { ok: true };
    } catch (error) {
      logger.warn?.("[WhatsApp Agent] Typing indicator failed:", error?.message || error);
      return { ok: false, error: error?.message || "network_error" };
    }
  };

  return { send, outbox, dryRun, typing, typings };
};
