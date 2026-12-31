// The name of every place the product spends AI tokens (round 5, P7). Admin → AI Usage shows the labels
// and offers them in the Feature filter.

export const AI_FEATURES = Object.freeze({
  proposal_writer: "Proposal writer",
  proposal_repair: "Proposal repair",
  proposal_editor_chat: "Proposal editor chat",
  sop_writer: "Project SOP writer",
  expert_matching: "Expert matching brief",
  match_insights: "Expert match insights",
  client_chat: "Signed in AI chat",
  guest_chat: "Guest AI chat",
  chat_task_system_validator: "Guest chat answer checker",
  chat_task_system_question_writer: "Guest chat question writer",
  chat_task_system_default: "Internal chat task",
  guest_attachment_vision: "Attachment image reader",
  engagement_ai_generation: "Engagement questions",
  resume_autofill: "Resume autofill",
  github_ai_assist: "IDE assistant",
  github_repo_audit: "Repository audit",
  whatsapp_support_bot: "WhatsApp support bot",
  whatsapp_bot: "WhatsApp bot",
  whatsapp_sales_bot: "WhatsApp sales bot",
  whatsapp_bot_demo: "WhatsApp bot demo",
  whatsapp_bot_test: "WhatsApp bot test chat",
  ai_pm: "AI Project Manager",
  ai_pm_test_lab: "AI PM Test lab",
  pm_summary: "Manager chat summary",
});

/** Feature of one website chat call: internal tasks by their name, else guest or signed in chat. */
export const chatFeatureKey = ({ taskName = "", requestPath = "", userId = null } = {}) => {
  const task = String(taskName || "").trim().toLowerCase();
  if (task.startsWith("system_")) return `chat_task_${task}`.slice(0, 191);
  if (/\/guest(\/|\?|$)/i.test(String(requestPath || "")) || !userId) return "guest_chat";
  return "client_chat";
};
