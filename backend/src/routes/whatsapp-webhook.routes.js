import { Router } from "express";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import { processIncomingWhatsappBotMessage } from "../services/whatsapp-bot.service.js";
import { shouldRouteToWhatsappAgent } from "../modules/whatsapp-agent/config.js";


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

            // New WhatsApp AI agent (modules/whatsapp-agent). Off unless WHATSAPP_AI_AGENT_ENABLED=true;
            // WHATSAPP_AI_AGENT_ALLOWLIST limits it to listed numbers. Everyone else keeps the old bot.
            if (shouldRouteToWhatsappAgent(fromPhone)) {
              try {
                const agentModule = await import("../modules/whatsapp-agent/index.js");
                const turn = agentModule.processWhatsappAgentMessage({ fromPhone, userText: body, buttonId, senderName });
                // VPS: answer Meta right away and finish the turn in the background. Vercel: wait.
                if (agentModule.shouldAwaitAgentTurn()) await turn;
                else turn.catch((agentErr) => console.error("[WhatsApp Webhook] AI agent processing error:", agentErr));
              } catch (agentErr) {
                console.error("[WhatsApp Webhook] AI agent processing error:", agentErr);
              }
              continue;
            }

            processIncomingWhatsappBotMessage({
              fromPhone,
              userText: body,
              buttonId
            }).catch((botErr) => console.error("[WhatsApp Webhook] Bot processing error:", botErr));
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
    fetch(forwardUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-Webhook": "true"
      },
      body: JSON.stringify(req.body)
    }).catch((err) => console.error("[WhatsApp Webhook Forward Error]:", err.message));
  }

  return res.sendStatus(200);
});


