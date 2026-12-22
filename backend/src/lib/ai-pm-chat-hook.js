// Tells the AI project manager that a project chat got a new message, so it can read it now
// (status replies, approvals, questions). Off unless AI_PM_ENABLED=true. Never throws and never
// delays the chat: it is fire-and-forget, and any error is only logged.

const AI_PM_SENDER_NAME = "Catalance AI PM";

export const notifyAiPmOfChatMessage = ({ service = "", conversationId = null, messageId = null, senderName = null } = {}) => {
  if (String(process.env.AI_PM_ENABLED || "").trim().toLowerCase() !== "true") return;
  if (!String(service || "").startsWith("CHAT:") || !conversationId) return;
  if (senderName === AI_PM_SENDER_NAME) return; // the AI's own messages
  import("../modules/ai-pm/index.js")
    .then((mod) => mod?.notifyAiPmChatMessage?.(conversationId, messageId))
    .catch((error) => console.warn("[AI PM] chat hook skipped:", error?.message || error));
};
