// Minimal OpenRouter chat-completions client with tool calling.

import { resolveAgentModel, resolveLlmApiKey } from "./config.js";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const REAL_FETCH = globalThis.fetch;

// Round 4 (E2): usage hook. Every answered call is recorded in AI Usage (table AIUsage) with its feature
// (featureKey: whatsapp_bot, ai_pm, pm_summary, ai_pm_test_lab, ...; per client, or per call), model,
// tokens and cost (OpenRouter's reported cost when the response has it, else the per-model rates of
// Admin → AI Usage → Cost and budget). onUsage replaces the recorder (tests); by default only calls made
// with the real fetch are recorded, so tests with a fake fetch never write anything. Never throws.
const defaultRecordUsage = async ({ featureKey, model, usage, durationMs, projectId = null, title = null }) => {
  const { buildAiUsageContext, recordAiUsageEventSafe } = await import("../../services/ai-usage.service.js");
  return recordAiUsageEventSafe({
    context: buildAiUsageContext({ featureKey, projectId, visitorType: "system" }),
    provider: "openrouter",
    model,
    title,
    usage,
    durationMs,
    metadata: { source: "llm_client" },
  });
};

export const createLlmClient = ({
  apiKey = resolveLlmApiKey(),
  model = resolveAgentModel(),
  fetchImpl = globalThis.fetch,
  timeoutMs = 20000,
  logger = console,
  featureKey = "whatsapp_bot",
  onUsage = undefined,
} = {}) => {
  if (!apiKey) return null;
  const recordUsage = typeof onUsage === "function" ? onUsage : onUsage === undefined && fetchImpl === REAL_FETCH ? defaultRecordUsage : null;

  /**
   * Returns the assistant message ({ content, tool_calls }) or throws.
   * Optional (used by the sales flow, ignored when absent so older callers are unchanged):
   *   responseFormat – e.g. { type: "json_object" }
   *   model          – per-call model override
   *   plugins        – OpenRouter plugins, e.g. [{ id: "web", max_results: 5 }] for web search
   *   timeoutMs      – per-call timeout
   */
  const complete = async ({ messages, tools = [], temperature = 0.3, maxTokens = 600, responseFormat = null, model: modelOverride = null, plugins = null, timeoutMs: callTimeoutMs = null, featureKey: callFeatureKey = null, projectId = null }) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Number(callTimeoutMs) > 0 ? Number(callTimeoutMs) : timeoutMs);
    const startedAt = Date.now();
    try {
      const response = await fetchImpl(OPENROUTER_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "X-Title": "Catalance WhatsApp Agent",
        },
        body: JSON.stringify({
          model: modelOverride || model,
          messages,
          ...(tools.length ? { tools, tool_choice: "auto" } : {}),
          ...(responseFormat ? { response_format: responseFormat } : {}),
          ...(Array.isArray(plugins) && plugins.length ? { plugins } : {}),
          temperature,
          max_tokens: maxTokens,
          usage: { include: true }, // round 4 (E2): OpenRouter reports the call's cost
        }),
        signal: controller.signal,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.error?.message || `LLM HTTP ${response.status}`);
      }
      const message = data?.choices?.[0]?.message;
      if (recordUsage && data?.usage) {
        Promise.resolve()
          .then(() =>
            recordUsage({
              featureKey: callFeatureKey || featureKey,
              model: data.model || modelOverride || model,
              usage: data.usage,
              durationMs: Date.now() - startedAt,
              projectId,
            })
          )
          .catch(() => null);
      }
      if (!message) throw new Error("LLM returned no message");
      return message;
    } catch (error) {
      logger.warn?.("[WhatsApp Agent] LLM call failed:", error?.message || error);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };

  return { complete, model };
};
