// Public entry of the WhatsApp AI agent module.

import { createAgent } from "./agent.js";
import { createSessionStore } from "./session-store.js";
import { createWhatsappSender } from "./whatsapp-sender.js";
import { createLlmClient } from "./llm.js";
import { resolveFrontendUrl, shouldAwaitWebhookWork } from "./config.js";
import { getLiveBrain } from "./brain/store.js";
import { liveChangeRounds } from "./change-rounds.js";
import { isTakenOver } from "./takeover.js";
import { recordFunnelStep } from "./funnel.js";

export { shouldRouteToWhatsappAgent, isAgentEnabled } from "./config.js";

let sharedStore = null;

const loadDeps = async () => {
  const [{ prisma }, platform] = await Promise.all([import("../../lib/prisma.js"), import("./platform.js")]);
  if (!sharedStore) sharedStore = createSessionStore({ prisma });
  return { prisma, platform, store: sharedStore };
};

export const getAgentSessionStore = async () => (await loadDeps()).store;

// AI project manager bridge (modules/ai-pm). Created once, only when AI_PM_ENABLED=true; any failure
// to load it leaves the agent exactly as it was.
let aiPmBridgePromise = null;

// round 5 (P3): the engine's answer to a reply to the offer of a new expert → { claimed, reply } or null. Never throws.
const claimExpertOfferReply = async (input) => {
  try {
    const { isExpertOfferReply } = await import("../ai-pm/expert-replacement.js");
    if (!isExpertOfferReply(input)) return null;
    const engine = await (await import("../ai-pm/index.js")).getAiPm?.();
    return typeof engine?.handleExpertOfferReply === "function" ? await engine.handleExpertOfferReply(input) : null;
  } catch (error) {
    console.warn("[WhatsApp Agent] the reply to the offer of a new expert failed:", error?.message || error);
    return null;
  }
};

const loadAiPmBridge = async (prisma) => {
  if (String(process.env.AI_PM_ENABLED || "").trim().toLowerCase() !== "true") return null;
  if (!aiPmBridgePromise) {
    aiPmBridgePromise = (async () => {
      try {
        const { createWhatsappBridge } = await import("../ai-pm/whatsapp-bridge.js");
        // A WhatsApp reply saved into the project chat: contact details in it are hidden from the client
        // and the expert in the live copy (staff sockets get the original), like any other chat message.
        const { createChatContactPrivacy } = await import("../../lib/chat-contact-privacy.js");
        const chatPrivacy = createChatContactPrivacy({ prisma });
        const emitChat = async (conversationId, message) => {
          const { getIo } = await import("../../lib/socket-manager.js");
          await chatPrivacy.emitToConversation(getIo(), conversationId, message);
        };
        // A taken over chat: the manager is told that the person wrote on WhatsApp.
        const notifyStaff = async (userId, { projectId, conversationId, title, from, text }) => {
          const { sendNotificationToUser } = await import("../../lib/notification-util.js");
          await sendNotificationToUser(userId, {
            type: "chat",
            title: `${from} wrote on WhatsApp`,
            message: `${title}: ${text.slice(0, 300)}`,
            data: { projectId, conversationId, link: `project-manager/ai-pm/${projectId}` },
          });
        };
        const bridge = createWhatsappBridge({ prisma, emitChat, notifyStaff });
        return {
          // round 5 (P3): a reply to the AI's offer of a new expert (buttons aipm_xo:..., or the typed words
          // SWITCH / WAIT / PERSON / ACCEPT / DECLINE) is answered by the engine first; anything else, or no open
          // offer, goes to the bridge as before.
          claimInbound: async (input) => {
            const offer = await claimExpertOfferReply(input);
            return offer?.claimed ? offer : bridge.claimInbound(input);
          },
          // Engine trigger: fire-and-forget; the engine module may not exist yet.
          onClaimed: (aiProjectId, result) =>
            import("../ai-pm/index.js")
              .then((m) => m.getAiPm?.()) // sync or async singleton
              .then((engine) => engine?.handleEvent?.(aiProjectId, { type: "whatsapp_reply", messageId: result?.chatMessageId || null }))
              .catch((error) => console.warn("[WhatsApp Agent] AI PM engine trigger failed:", error?.message || error)),
        };
      } catch (error) {
        console.warn("[WhatsApp Agent] AI PM bridge unavailable:", error?.message || error);
        aiPmBridgePromise = null;
        return null;
      }
    })();
  }
  return aiPmBridgePromise;
};

// round 8 (B1), senior's 2 Jan list 2.2: a number with a live project (ai-pm/whatsapp-bridge.js
// createLiveProjectDesk): its messages go to the project chat and its manager is emailed. Always on (not
// only with AI_PM_ENABLED); not in dry runs; any failure to load it leaves the agent exactly as it was.
let liveDeskPromise = null;
const loadLiveProjectDesk = async ({ prisma, frontendUrl }) => {
  if (!liveDeskPromise) {
    liveDeskPromise = (async () => {
      try {
        const { createLiveProjectDesk } = await import("../ai-pm/whatsapp-bridge.js");
        const { createChatContactPrivacy } = await import("../../lib/chat-contact-privacy.js");
        const chatPrivacy = createChatContactPrivacy({ prisma });
        const emitChat = async (conversationId, message) => {
          const { getIo } = await import("../../lib/socket-manager.js");
          await chatPrivacy.emitToConversation(getIo(), conversationId, message);
        };
        const sendEmail = async (payload) => (await import("../../lib/email-service.js")).sendEmail(payload);
        return createLiveProjectDesk({ prisma, emitChat, sendEmail, frontendUrl });
      } catch (error) {
        console.warn("[WhatsApp Agent] Live project desk unavailable:", error?.message || error);
        liveDeskPromise = null;
        return null;
      }
    })();
  }
  return liveDeskPromise;
};

// WhatsApp sales flow (sales/): only loaded when WHATSAPP_SALES_FLOW_ENABLED=true. Any failure to load
// it leaves the agent exactly as it was.
const loadSalesFlow = async ({ prisma, platform, sender, llm, frontendUrl, jwtSecret, store }) => {
  if (String(process.env.WHATSAPP_SALES_FLOW_ENABLED || "").trim().toLowerCase() !== "true") return null;
  try {
    const sales = await import("./sales/index.js");
    const salesFlow = await sales.buildSalesFlow({ prisma, platform, sender, llm, frontendUrl, jwtSecret, store });
    return salesFlow ? { salesFlow, isSalesFlowEnabled: sales.isSalesFlowEnabled } : null;
  } catch (error) {
    console.warn("[WhatsApp Agent] Sales flow unavailable:", error?.message || error);
    return null;
  }
};

/** Builds an agent wired to the real platform. dryRun collects messages instead of sending them. */
export const buildWhatsappAgent = async ({ dryRun = false, useLlm = true } = {}) => {
  const { prisma, platform, store } = await loadDeps();
  const sender = createWhatsappSender({ dryRun, prisma: dryRun ? null : prisma });
  const llm = useLlm ? createLlmClient() : null;
  const frontendUrl = resolveFrontendUrl();
  const jwtSecret = platform.getJwtSecret();
  // Not in dry runs (simulator): the sales flow creates payment links, Meta events and team alerts.
  const sales = dryRun ? null : await loadSalesFlow({ prisma, platform, sender, llm, frontendUrl, jwtSecret, store });
  const agent = createAgent({
    platform,
    store,
    sender,
    llm,
    frontendUrl,
    jwtSecret,
    aiPmBridge: dryRun ? null : await loadAiPmBridge(prisma),
    liveProjects: dryRun ? null : await loadLiveProjectDesk({ prisma, frontendUrl }), // round 8 (B1)
    // Admin training (Admin → WhatsApp bot training), read live; the simulator uses it too.
    brain: { getLive: getLiveBrain },
    // The Sales Bot's price table (admin-editable; its built-in rows until it is changed). Price
    // answers and the recommended budget come only from it.
    getPriceTable: loadPriceTable,
    // The AI PM's free change rounds per phase (admin-editable), quoted on the proposal.
    getChangeRounds: () => liveChangeRounds(),
    // round 4 (B1): Bot Control → Sales flow (the order of the steps after the questions; never throws).
    getSalesFlow: async () => (await import("./sales-flow-settings.js")).readSalesFlow({ prisma }),
    // round 8 (B4): Admin → WhatsApp Sales Bot → International clients (cached 30 s by the settings store).
    getInternational: async () => (await import("./sales/settings.js")).getSettingsStore().get("international"),
    // Not in dry runs (simulator): the Inbox's "Take over" and the funnel report are about real chats.
    ...(dryRun ? {} : { takeover: { isTakenOver }, recordFunnelStep }),
    ...(sales || {}),
  });
  return { agent, sender, store };
};

/**
 * The admin's price table, each row linked to its service in Admin → Services (price-links.js), so a
 * service finds its rows by its id; never throws (the settings store falls back to the built-in rows).
 */
export const loadPriceTable = async () => (await import("./price-links.js")).loadLinkedPriceTable();

// One turn at a time per phone: two quick messages from the same person must not load and save
// the same session concurrently (the later save would drop the earlier turn's changes).
const phoneQueues = new Map();

const runInPhoneQueue = (phone, task) => {
  const key = String(phone || "").replace(/\D/g, "") || "unknown";
  const previous = phoneQueues.get(key) || Promise.resolve();
  const run = previous.catch(() => null).then(task);
  const tail = run.catch(() => null);
  phoneQueues.set(key, tail);
  tail.then(() => {
    if (phoneQueues.get(key) === tail) phoneQueues.delete(key);
  });
  return run;
};

/**
 * Called by the WhatsApp webhook (when routed here) for one inbound message.
 * Never throws: failures are logged and reported in the return value.
 */
export const processWhatsappAgentMessage = ({ fromPhone, userText, buttonId, senderName, referral = null, messageId = null }) =>
  runInPhoneQueue(fromPhone, async () => {
    try {
      const { agent } = await buildWhatsappAgent();
      return await agent.handleMessage({ phone: fromPhone, text: userText, buttonId, senderName, referral, messageId });
    } catch (error) {
      console.error("[WhatsApp Agent] Fatal error:", error);
      return { status: "error", error: error?.message || String(error) };
    }
  });

/**
 * Meta wants the webhook answered quickly and retries slow deliveries, but writing a proposal takes
 * 20–40 s. On a long-running server (the VPS) the turn continues after the 200; on serverless
 * (Vercel) the function may be frozen once it responds, so there the webhook waits for the turn.
 */
export const shouldAwaitAgentTurn = shouldAwaitWebhookWork;

export const __testables = { runInPhoneQueue, phoneQueues };
