// Small helper on top of whatsapp-agent/llm.js: ask the model for one JSON object.
// Never throws: returns null when there is no LLM, the call fails, times out or the reply is not JSON.

/** First {...} block of a model reply, parsed; null when there is none. */
export const parseJsonObject = (text) => {
  const source = String(text || "").trim();
  if (!source) return null;
  const fenced = source.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : source;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const value = JSON.parse(body.slice(start, end + 1));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
};

/**
 * askJson(llm, { system, user, history?, temperature?, maxTokens?, timeoutMs?, model?, plugins? })
 * → Promise<object|null>
 * `history` is an optional array of { role: "user"|"assistant", content } placed between system and user.
 */
export const askJson = async (
  llm,
  { system, user, history = [], temperature = 0.2, maxTokens = 500, timeoutMs = 8000, model = null, plugins = null, logger = console } = {}
) => {
  if (!llm || typeof llm.complete !== "function") return null;
  const messages = [
    { role: "system", content: `${String(system || "").trim()}\n\nReply with one JSON object only. No markdown, no text outside the JSON.` },
    ...(Array.isArray(history) ? history.filter((m) => m && m.content).map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.content).slice(0, 1500) })) : []),
    { role: "user", content: typeof user === "string" ? user : JSON.stringify(user) },
  ];
  try {
    const message = await llm.complete({
      messages,
      temperature,
      maxTokens,
      timeoutMs,
      // Web-search models (plugins) don't all support json_object; ask for it only without plugins.
      responseFormat: plugins ? null : { type: "json_object" },
      model,
      plugins,
    });
    return parseJsonObject(message?.content);
  } catch (error) {
    logger?.warn?.("[WhatsApp Sales] LLM JSON call failed:", error?.message || error);
    return null;
  }
};
