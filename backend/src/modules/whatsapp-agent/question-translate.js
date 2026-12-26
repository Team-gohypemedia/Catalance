// The admin's service questions (Admin → Service Questions, written in English) in the client's
// language for the fixed questions: a Hinglish or Hindi chat gets "Aapki company ya brand ka naam
// kya hai?" instead of "What's your company or brand name?".
//
//   translateQuestion({ llm, question, lang, timeoutMs }) → { text, labels } | null
//
// The model translates a question once per language; the result is kept in memory (the server is
// long-running), so later chats get it at once. Anything that goes wrong (no model, a slow or odd
// answer) returns null and the English question is shown, as before. Only what the client sees is
// translated: answers are still recorded against the English question and option texts, so the
// proposal and the experts get English.

const CACHE_LIMIT = 1000;
const cache = new Map(); // key → { text, labels }

const LANGUAGE_NAMES = {
  hinglish: "Hinglish: everyday Hindi written in English letters, the way people in India chat on WhatsApp (for example \"Aapko website kab tak chahiye?\")",
  hi: "Hindi in Devanagari script, simple everyday words (for example \"आपको वेबसाइट कब तक चाहिए?\")",
};

const keyFor = (question, lang) => [lang, question.text, ...(question.options || []).map((option) => option.label)].join("\u0001");

const remember = (key, value) => {
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
  cache.set(key, value);
  return value;
};

const withTimeout = (promise, ms) => {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("translation timed out")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

/** Checks the model's answer: the same number of options, nothing empty, nothing far too long. */
const readTranslation = (content, question) => {
  let parsed;
  try {
    parsed = JSON.parse(String(content || "").replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    return null;
  }
  const text = String(parsed?.text || "").trim();
  if (!text || text.length > question.text.length * 3 + 80) return null;
  const options = question.options || [];
  const labels = Array.isArray(parsed?.options) ? parsed.options.map((label) => String(label || "").trim()) : [];
  if (labels.length !== options.length) return null;
  // An option that comes back empty or very long keeps its English text.
  const safe = labels.map((label, index) => (label && label.length <= Math.max(24, options[index].label.length * 2) ? label : options[index].label));
  return { text, labels: safe };
};

export const translateQuestion = async ({ llm, question, lang, timeoutMs = 6000, logger = console } = {}) => {
  if (!llm || !question?.text || !LANGUAGE_NAMES[lang]) return null;
  const key = keyFor(question, lang);
  if (cache.has(key)) return cache.get(key);
  try {
    const message = await withTimeout(
      llm.complete({
        messages: [
          {
            role: "system",
            content: [
              "You translate one question from Catalance (an Indian platform where clients hire experts) for a WhatsApp chat.",
              `Translate into ${LANGUAGE_NAMES[lang]}.`,
              "Keep the meaning exactly; keep it short and friendly. Keep brand names, technical words (website, app, SEO, logo, e-commerce, Shopify...) and numbers as they are. Do not answer the question and do not add anything.",
              'Reply with JSON only: {"text": "<the question>", "options": ["<option>", ...]} with exactly one option per given option, in the same order (an empty list when there are none).',
            ].join("\n"),
          },
          { role: "user", content: JSON.stringify({ text: question.text, options: (question.options || []).map((option) => option.label) }) },
        ],
        temperature: 0,
        maxTokens: 400,
        responseFormat: { type: "json_object" },
      }),
      timeoutMs
    );
    const translation = readTranslation(message?.content, question);
    return translation ? remember(key, translation) : null;
  } catch (error) {
    logger.warn?.("[WhatsApp Agent] Question not translated, showing it in English:", error?.message || error);
    return null;
  }
};

/** Tests only. */
export const clearTranslationCache = () => cache.clear();
