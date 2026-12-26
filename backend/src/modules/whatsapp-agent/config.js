// Runtime configuration for the WhatsApp AI agent. Reads process.env directly (env.js has already
// loaded .env into process.env) so the existing env schema stays untouched.

const read = (key, source = process.env) => String(source?.[key] ?? "").trim();

// The placeholder email of an account made from a phone number (same as modules/users/user.service.js).
export const PHONE_ONLY_EMAIL_DOMAIN = "phone.catalance.local";

export const digitsOnly = (value) => String(value || "").replace(/\D/g, "");
export const lastTenDigits = (value) => digitsOnly(value).slice(-10);

export const isAgentEnabled = (source = process.env) =>
  read("WHATSAPP_AI_AGENT_ENABLED", source).toLowerCase() === "true";

export const parseAllowlist = (raw = "") =>
  String(raw || "")
    .split(/[,;\n]+/)
    .map((entry) => lastTenDigits(entry))
    .filter((entry) => entry.length === 10);

/**
 * True when an inbound message from `phone` must go to the new agent instead of the old bot.
 * Off by default: needs WHATSAPP_AI_AGENT_ENABLED=true. When WHATSAPP_AI_AGENT_ALLOWLIST is set,
 * only those numbers (compared by last 10 digits) are routed.
 */
export const shouldRouteToWhatsappAgent = (phone, source = process.env) => {
  if (!isAgentEnabled(source)) return false;
  const allowlist = parseAllowlist(read("WHATSAPP_AI_AGENT_ALLOWLIST", source));
  if (!allowlist.length) return true;
  const sender = lastTenDigits(phone);
  return sender.length === 10 && allowlist.includes(sender);
};

/**
 * Whether the webhook must finish its work (agent turn, old-bot reply, forward) before answering
 * Meta. On serverless (Vercel) the function is frozen once it responds, so anything still running
 * is paused until the next request happens to wake that instance, or is lost. On a long-running
 * server (the VPS) the work continues after the 200.
 */
export const shouldAwaitWebhookWork = (source = process.env) =>
  Boolean(read("VERCEL", source)) || read("WHATSAPP_AI_AGENT_AWAIT_TURN", source).toLowerCase() === "true";

export const resolveAgentModel = (source = process.env) => {
  const override = read("WHATSAPP_AI_AGENT_MODEL", source);
  if (override) return override;
  // Same guard as the existing bot: the default OPENROUTER_MODEL ("openai/gpt-5.1") is not valid.
  const configured = read("OPENROUTER_MODEL", source) || "openai/gpt-4o-mini";
  return configured.includes("5.1") ? "openai/gpt-4o-mini" : configured;
};

export const resolveLlmApiKey = (source = process.env) =>
  read("OPENROUTER_API_KEY", source) || read("OPENAI_API_KEY", source);

export const resolveFrontendUrl = (source = process.env) => {
  const configured = read("FRONTEND_URL", source).split(",")[0].trim();
  return (configured || "https://catalance.in").replace(/\/+$/, "");
};

export const resolveSimulatorKey = (source = process.env) => read("WHATSAPP_AGENT_SIM_KEY", source);

export const resolveBusinessNumber = (source = process.env) =>
  digitsOnly(read("WHATSAPP_BUSINESS_NUMBER", source) || "918882855425");

export const resolveGraphConfig = (source = process.env) => ({
  graphVersion: (read("WHATSAPP_GRAPH_VERSION", source) || "v25.0").replace(/^\/+|\/+$/g, ""),
  phoneNumberId: read("WHATSAPP_PHONE_NUMBER_ID", source),
  accessToken: read("WHATSAPP_ACCESS_TOKEN", source),
});

export const ADMIN_PAUSE_MS = 10 * 60 * 1000;
export const MAGIC_LINK_TTL_SECONDS = 15 * 60;
export const MAX_MATCHES = 10;
