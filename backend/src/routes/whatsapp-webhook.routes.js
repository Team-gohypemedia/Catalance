import { Router } from "express";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import { processIncomingWhatsappBotMessage } from "../services/whatsapp-bot.service.js";
import { isAgentEnabled, shouldAwaitWebhookWork, shouldRouteToWhatsappAgent } from "../modules/whatsapp-agent/config.js";

// WhatsApp sales flow (modules/whatsapp-agent/sales): with WHATSAPP_SALES_FLOW_ENABLED=true (and the
// agent on), numbers on WHATSAPP_SALES_FLOW_ALLOWLIST (or everyone when it is empty) go to the agent too.
const salesFlowRoutesToAgent = async (phone) => {
  if (!isAgentEnabled() || String(process.env.WHATSAPP_SALES_FLOW_ENABLED || "").trim().toLowerCase() !== "true") return false;
  try {
    const sales = await import("../modules/whatsapp-agent/sales/index.js");
    return Boolean(sales.isSalesFlowEnabled(phone));
  } catch (error) {
    console.error("[WhatsApp Webhook] Sales flow check failed:", error?.message || error);
    return false;
  }
};

// New question bot or old bot for this number: Admin → WhatsApp Bot Control → Settings → "Who gets
// the new bot" once published; until then (or if that cannot be read) WHATSAPP_AI_AGENT_ENABLED /
// _ALLOWLIST as before.
const routesToWhatsappAgent = async (phone) => {
  try {
    const { shouldRouteToAgentNow } = await import("../modules/whatsapp-agent/brain/bot-config.js");
    return await shouldRouteToAgentNow(phone);
  } catch (error) {
    console.error("[WhatsApp Webhook] Bot settings check failed, using the server settings:", error?.message || error);
    return shouldRouteToWhatsappAgent(phone);
  }
};

// Click-to-WhatsApp ad data on the first message (Meta "referral"), only the fields the sales flow uses.
const pickReferral = (referral) => {
  if (!referral || typeof referral !== "object") return null;
  const out = {};
  for (const key of ["source_url", "source_id", "source_type", "headline", "body", "ctwa_clid", "media_type", "image_url", "video_url", "thumbnail_url"]) {
    if (referral[key] !== undefined && referral[key] !== null && referral[key] !== "") out[key] = String(referral[key]);
  }
  return Object.keys(out).length ? out : null;
};


const recentlyProcessedWamids = new Set();

export const whatsappWebhookRouter = Router();

whatsappWebhookRouter.get("/", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  const verifyToken = String(env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || "").trim();

  if (!verifyToken) {
    return res.status(500).json({
      message: "WhatsApp webhook verify token is not configured."
    });
  }

  if (mode === "subscribe" && token === verifyToken && challenge) {
    return res.status(200).type("text/plain").send(String(challenge));
  }

  return res.sendStatus(403);
});

whatsappWebhookRouter.post("/", async (req, res) => {
  try {
    const entry = req.body?.entry?.[0];
    const changes = entry?.changes?.[0];
    const value = changes?.value;
    const messages = value?.messages;
    const contacts = value?.contacts;
    const status = value?.statuses?.[0];

    if (messages && Array.isArray(messages) && messages.length > 0) {
      for (const msg of messages) {
        const fromPhone = String(msg.from || "").replace(/\D/g, "");
        const wamid = msg.id || null;
        const messageType = msg.type || "text";
        const senderName = contacts?.[0]?.profile?.name || null;
        
        let body = null;
        let mediaUrl = null;

        if (messageType === "text") {
          body = msg.text?.body || null;
        } else if (messageType === "image") {
          body = msg.image?.caption || "[Image]";
          mediaUrl = msg.image?.id || null;
        } else if (messageType === "button" || messageType === "interactive") {
          body = msg.button?.text || msg.interactive?.button_reply?.title || msg.interactive?.list_reply?.title || "[Interactive Reply]";
        } else {
          body = `[${messageType.toUpperCase()} message]`;
        }

        if (fromPhone) {
          let isDuplicate = false;
          if (wamid) {
            if (recentlyProcessedWamids.has(wamid)) {
              isDuplicate = true;
            } else {
              recentlyProcessedWamids.add(wamid);
              if (recentlyProcessedWamids.size > 2000) {
                const firstKey = recentlyProcessedWamids.values().next().value;
                recentlyProcessedWamids.delete(firstKey);
              }
              const existingInDb = await prisma.whatsAppMessage.findUnique({
                where: { wamid }
              }).catch(() => null);
              if (existingInDb) {
                isDuplicate = true;
              }
            }
          }

          const businessPhone = String(env.WHATSAPP_BUSINESS_NUMBER || "918882855425").replace(/\D/g, "");

          await prisma.whatsAppMessage.upsert({
            where: { wamid: wamid || "temp_" + Date.now() },
            update: {
              body,
              senderName: senderName || undefined,
              status: "RECEIVED"
            },
            create: {
              fromPhone,
              senderName,
              toPhone: businessPhone,
              wamid,
              messageType,
              body,
              mediaUrl,
              direction: "INBOUND",
              status: "RECEIVED",
              rawPayload: req.body || {}
            }
          }).catch((err) => {
            console.error("[WhatsApp Webhook] Database save error:", err);
          });

          console.log(`[WhatsApp Webhook] Recorded incoming message from ${fromPhone} (${senderName || 'Unknown'}): ${body}${isDuplicate ? ' (Duplicate - skipping bot reply)' : ''}`);

          // Prevent AI Bot processing if request is a forwarded webhook from another server or marked duplicate
          const isForwardedRequest = req.headers["x-forwarded-webhook"] === "true";
          if (!isDuplicate && !isForwardedRequest) {
            // Trigger AI Chatbot processor asynchronously
            const buttonId =
              msg.interactive?.button_reply?.id ||
              msg.interactive?.list_reply?.id ||
              msg.button?.payload ||
              msg.interactive?.button_reply?.title ||
              null;

            // New WhatsApp AI agent (modules/whatsapp-agent) for the numbers admins chose (or, with
            // nothing published, WHATSAPP_AI_AGENT_ENABLED / _ALLOWLIST). Everyone else keeps the old bot.
            if ((await routesToWhatsappAgent(fromPhone)) || (await salesFlowRoutesToAgent(fromPhone))) {
              try {
                const agentModule = await import("../modules/whatsapp-agent/index.js");
                const turn = agentModule.processWhatsappAgentMessage({
                  fromPhone,
                  userText: body,
                  buttonId,
                  senderName,
                  referral: pickReferral(msg.referral),
                  messageId: wamid,
                });
                // VPS: answer Meta right away and finish the turn in the background. Vercel: wait.
                if (shouldAwaitWebhookWork()) await turn;
                else turn.catch((agentErr) => console.error("[WhatsApp Webhook] AI agent processing error:", agentErr));
              } catch (agentErr) {
                console.error("[WhatsApp Webhook] AI agent processing error:", agentErr);
              }
              continue;
            }

            // A chat the team took over from the Inbox: the message is saved above, the bot stays quiet.
            const { isTakenOver } = await import("../modules/whatsapp-agent/takeover.js");
            if (await isTakenOver(fromPhone)) continue;

            // Old bot. Same rule as the agent: on Vercel an un-awaited reply is frozen with the
            // function after the 200, and only goes out when a later webhook wakes the instance (or never).
            const botTurn = processIncomingWhatsappBotMessage({
              fromPhone,
              userText: body,
              buttonId
            }).catch((botErr) => console.error("[WhatsApp Webhook] Bot processing error:", botErr));
            if (shouldAwaitWebhookWork()) await botTurn;
          }
        }
      }
    } else if (status) {

      console.log(`[WhatsApp Webhook] Status update: ${status.status} for ${status.recipient_id}. ID: ${status.id}`);
      if (status.id && status.status) {
        await prisma.whatsAppMessage.updateMany({
          where: { wamid: status.id },
          data: { status: status.status.toUpperCase() }
        }).catch(() => null);
        // round 8 (P3): Meta's billing flag for this message (billable, category), saved once on the message so
        // WhatsApp Analytics can show what Meta really charges. Best effort.
        if (status.pricing && typeof status.pricing.billable === "boolean") {
          const row = await prisma.whatsAppMessage.findUnique({ where: { wamid: status.id }, select: { id: true, rawPayload: true } }).catch(() => null);
          const saved = row?.rawPayload && typeof row.rawPayload === "object" && !Array.isArray(row.rawPayload) ? row.rawPayload : {};
          if (row && !saved.pricing) {
            const pricing = { billable: status.pricing.billable, category: String(status.pricing.category || "").slice(0, 40) || null, model: String(status.pricing.pricing_model || "").slice(0, 20) || null, type: String(status.pricing.type || "").slice(0, 40) || null };
            await prisma.whatsAppMessage.update({ where: { id: row.id }, data: { rawPayload: { ...saved, pricing } } }).catch(() => null);
          }
        }
      }
    }
  } catch (error) {
    console.error("[WhatsApp Webhook] Error processing webhook:", error);
  }

  // Dual Webhook Forwarding to Staging / NeonDB (if configured in .env as FORWARD_WEBHOOK_URL)
  const isForwardedRequest = req.headers["x-forwarded-webhook"] === "true";
  const forwardUrl = process.env.FORWARD_WEBHOOK_URL || process.env.STAGING_WEBHOOK_URL;
  
  // Forward only if configured AND the request is not already a forwarded request (prevents infinite loop)
  if (forwardUrl && !isForwardedRequest) {
    const forward = fetch(forwardUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-Webhook": "true"
      },
      body: JSON.stringify(req.body),
      signal: AbortSignal.timeout(5000)
    }).catch((err) => console.error("[WhatsApp Webhook Forward Error]:", err.message));
    // On Vercel a fire-and-forget fetch is frozen with the function; wait (at most 5 s) there.
    if (shouldAwaitWebhookWork()) await forward;
  }

  return res.sendStatus(200);
});


