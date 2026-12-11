// Minimal OpenRouter chat-completions client with tool calling.

import { resolveAgentModel, resolveLlmApiKey } from "./config.js";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

export const createLlmClient = ({
  apiKey = resolveLlmApiKey(),
  model = resolveAgentModel(),
  fetchImpl = globalThis.fetch,
  timeoutMs = 20000,
  logger = console,
} = {}) => {
  if (!apiKey) return null;

  /** Returns the assistant message ({ content, tool_calls }) or throws. */
  const complete = async ({ messages, tools = [], temperature = 0.3, maxTokens = 600 }) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(OPENROUTER_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "X-Title": "Catalance WhatsApp Agent",
        },
        body: JSON.stringify({
          model,
          messages,
          ...(tools.length ? { tools, tool_choice: "auto" } : {}),
          temperature,
          max_tokens: maxTokens,
        }),
        signal: controller.signal,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.error?.message || `LLM HTTP ${response.status}`);
      }
      const message = data?.choices?.[0]?.message;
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
