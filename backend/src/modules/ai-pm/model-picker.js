// AI writing model picker (WS-A). Admins pick the OpenRouter model the AI project manager uses for
// reading chats, wording messages and checking work (AI PM Control → Rules → "AI writing model").
// "" means the server default (WHATSAPP_AI_AGENT_MODEL / OPENROUTER_MODEL / openai/gpt-4o-mini).
// Live runs use the published Rules; the Test lab uses the draft's (or the live) Rules it runs with,
// so admins can compare models there. Without an AI key there is no client and nothing changes.

export const AI_MODEL_CHOICES = Object.freeze(["openai/gpt-4o-mini", "openai/gpt-4o", "openai/gpt-4.1-mini", "openai/gpt-4.1"]);

/** Options for the Rules control. The first label gets the server's model added by the admin API. */
export const aiModelOptions = (serverDefault = "") =>
  Object.freeze([
    { value: "", label: serverDefault ? `Server default (${serverDefault})` : "Server default" },
    ...AI_MODEL_CHOICES.map((value) => ({ value, label: value })),
  ]);

const clean = (value) => String(value ?? "").trim();

/** `llm` with a fixed model for every call (a call's own model still wins). null stays null. */
export const withModel = (llm, model) => {
  const chosen = clean(model);
  if (!llm || typeof llm.complete !== "function" || !chosen) return llm;
  return {
    ...llm,
    model: chosen,
    complete: (args = {}) => llm.complete({ ...args, model: args?.model || chosen }),
  };
};

/**
 * `llm` whose model is read before every call (the published Rules, cached by the store). A failing
 * read falls back to the server default; null stays null (no AI key configured).
 */
export const withLiveModel = (llm, getModel) => {
  if (!llm || typeof llm.complete !== "function" || typeof getModel !== "function") return llm;
  return {
    ...llm,
    complete: async (args = {}) => {
      let chosen = "";
      try {
        chosen = clean(await getModel());
      } catch {
        chosen = "";
      }
      return llm.complete(chosen && !args?.model ? { ...args, model: chosen } : args);
    },
  };
};

/** The model a run uses: the Rules pick, else the server default. */
export const modelInUse = (rules, serverDefault = "") => clean(rules?.aiModel) || clean(serverDefault) || null;
