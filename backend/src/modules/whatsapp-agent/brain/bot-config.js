// The admin's messages and settings in the shape the bot uses, and the "who gets the new bot" check
// the webhook runs for every inbound message.

import { createTexts } from "./messages.js";
import { resolveBotSettings, rolloutDecision } from "./settings.js";
import { getLiveBrain } from "./store.js";
import { shouldRouteToWhatsappAgent } from "../config.js";

/**
 * { t, settings } for one conversation turn. content = training content (or null: built-in);
 * lang = the client's language ("en" | "hinglish" | "hi"), English by default.
 */
export const resolveBotConfig = (content, { lang = "en" } = {}) => ({
  t: createTexts(content?.messages, lang),
  settings: resolveBotSettings(content?.settings),
});

/**
 * Does this number get the new question bot? The published Settings decide; with nothing published
 * (or training not set up) the server's WHATSAPP_AI_AGENT_* settings do. Never throws.
 */
export const shouldRouteToAgentNow = async (phone, { getLive = getLiveBrain, env = process.env } = {}) => {
  let content = null;
  try {
    content = await getLive();
  } catch {
    content = null;
  }
  if (!content) return shouldRouteToWhatsappAgent(phone, env);
  return rolloutDecision(phone, resolveBotSettings(content.settings), env);
};
