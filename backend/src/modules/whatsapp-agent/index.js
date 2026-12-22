// Public entry of the WhatsApp AI agent module.

import { createAgent } from "./agent.js";
import { createSessionStore } from "./session-store.js";
import { createWhatsappSender } from "./whatsapp-sender.js";
import { createLlmClient } from "./llm.js";
import { resolveFrontendUrl } from "./config.js";

export { shouldRouteToWhatsappAgent, isAgentEnabled } from "./config.js";

let sharedStore = null;

const loadDeps = async () => {
  const [{ prisma }, platform] = await Promise.all([import("../../lib/prisma.js"), import("./platform.js")]);
  if (!sharedStore) sharedStore = createSessionStore({ prisma });
  return { prisma, platform, store: sharedStore };
};

export const getAgentSessionStore = async () => (await loadDeps()).store;

/** Builds an agent wired to the real platform. dryRun collects messages instead of sending them. */
export const buildWhatsappAgent = async ({ dryRun = false, useLlm = true } = {}) => {
  const { prisma, platform, store } = await loadDeps();
  const sender = createWhatsappSender({ dryRun, prisma: dryRun ? null : prisma });
  const agent = createAgent({
    platform,
    store,
    sender,
    llm: useLlm ? createLlmClient() : null,
    frontendUrl: resolveFrontendUrl(),
    jwtSecret: platform.getJwtSecret(),
  });
  return { agent, sender, store };
};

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
export const processWhatsappAgentMessage = ({ fromPhone, userText, buttonId, senderName }) =>
  runInPhoneQueue(fromPhone, async () => {
    try {
      const { agent } = await buildWhatsappAgent();
      return await agent.handleMessage({ phone: fromPhone, text: userText, buttonId, senderName });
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
export const shouldAwaitAgentTurn = (source = process.env) =>
  Boolean(source.VERCEL) || String(source.WHATSAPP_AI_AGENT_AWAIT_TURN || "").toLowerCase() === "true";

export const __testables = { runInPhoneQueue, phoneQueues };
