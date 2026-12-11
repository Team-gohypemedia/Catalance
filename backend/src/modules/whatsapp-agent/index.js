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

/**
 * Called by the WhatsApp webhook (when routed here) for one inbound message.
 * Never throws: failures are logged and reported in the return value.
 */
export const processWhatsappAgentMessage = async ({ fromPhone, userText, buttonId, senderName }) => {
  try {
    const { agent } = await buildWhatsappAgent();
    return await agent.handleMessage({ phone: fromPhone, text: userText, buttonId, senderName });
  } catch (error) {
    console.error("[WhatsApp Agent] Fatal error:", error);
    return { status: "error", error: error?.message || String(error) };
  }
};
