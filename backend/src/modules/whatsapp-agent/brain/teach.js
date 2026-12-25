// "Tell the bot what to change": an admin writes a request in plain words ("when people ask about
// refunds, explain the 48-hour rule") and the AI turns it into edits of the training. The AI
// returns operations, not a whole new document, so text the request does not name can never be
// lost. Nothing is saved here: the admin reviews the result in the editor and saves it.

import { applyTeachOperations, clamp, clean, validateContent } from "./content.js";
import { baseAgentLines, buildBrainSection, toWhatsappText } from "./prompt.js";

const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });

const MAX_REQUEST = 4000;
const FAQ_PAYLOAD_BUDGET = 60000; // characters of FAQs sent in full; beyond it answers are shortened

const TEACH_SYSTEM = [
  "You maintain the training of Catalance's WhatsApp assistant. Catalance (catalance.in) helps people hire trusted experts and agencies for websites, apps, software, AI automation, design, branding and marketing.",
  "The training has: instructions (how the assistant talks and behaves), faqs (facts customers ask about) and notes (longer knowledge). An admin asks for a change in plain words. Turn it into edits.",
  'Reply with JSON only, in this shape: {"summary": "...", "instructions": null, "add_faqs": [{"question": "...", "answer": "..."}], "update_faqs": [{"id": "...", "question": "...", "answer": "..."}], "remove_faqs": ["id"], "add_notes": [{"title": "...", "text": "..."}], "remove_notes": ["id"]}',
  "Rules:",
  "- Change only what the admin asks for. Everything else stays exactly as it is. Leave a list empty when it has nothing to do.",
  '- instructions: null when they do not change. Otherwise the COMPLETE new instructions text: keep every existing rule the request does not change. Write short rules in plain English, one per line, each starting with "- ".',
  "- How the assistant should talk or behave → instructions. Facts a customer may ask about (policies, services offered, timings, prices the admin states) → an FAQ. A long piece of reference text the admin pastes → a note.",
  "- Write FAQ questions the way a customer would ask them, and answers the way the assistant should say them on WhatsApp: short, simple, friendly, no emojis, say expert (never freelancer).",
  "- To change an existing FAQ use update_faqs with its id (write the full new answer: answers ending in … were shortened for you). Never add a duplicate of an existing question.",
  "- Never invent facts the admin did not give (numbers, prices, dates, guarantees). If a needed fact is missing, leave it out and say in the summary what the admin should add.",
  "- If the request is unclear or is not about the assistant, change nothing and explain in the summary.",
  '- summary: one or two plain sentences for the admin, e.g. "Added an FAQ about refunds and told the bot to reply in Hindi when the customer writes in Hindi."',
].join("\n");

const extractJson = (text) => {
  const source = String(text || "");
  const start = source.indexOf("{");
  const end = source.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(source.slice(start, end + 1));
  } catch {
    return null;
  }
};

const faqsForPayload = (faqs) => {
  const full = faqs.map(({ id, question, answer }) => ({ id, question, answer }));
  if (JSON.stringify(full).length <= FAQ_PAYLOAD_BUDGET) return full;
  return faqs.map(({ id, question, answer }) => ({ id, question, answer: clamp(answer, 160) }));
};

/** → { content, changes, summary, errors }. Throws 400/502/503 with a plain message. */
export const teachBrain = async ({ llm, content, request, model = null, timeoutMs = 45000 }) => {
  if (!llm) throw httpError(503, "The AI helper is not configured on this server (OPENROUTER_API_KEY). You can still edit the training by hand.");
  const ask = clean(request);
  if (!ask) throw httpError(400, "Write what the bot should do differently.");
  if (ask.length > MAX_REQUEST) throw httpError(400, `Keep the request under ${MAX_REQUEST} characters. Paste long text as a knowledge note instead.`);

  const current = validateContent(content).value;
  const payload = {
    current_training: {
      instructions: current.instructions,
      faqs: faqsForPayload(current.faqs),
      notes: current.notes.map(({ id, title, text }) => ({ id, title, preview: clamp(text, 300) })),
    },
    admin_request: ask,
  };

  let message;
  try {
    message = await llm.complete({
      messages: [
        { role: "system", content: TEACH_SYSTEM },
        { role: "user", content: JSON.stringify(payload) },
      ],
      temperature: 0.2,
      maxTokens: 3000,
      responseFormat: { type: "json_object" },
      timeoutMs,
      ...(model ? { model } : {}),
    });
  } catch (error) {
    throw httpError(502, `The AI helper did not answer (${error?.message || "error"}). Try again in a moment.`);
  }

  const operations = extractJson(message?.content);
  if (!operations || typeof operations !== "object") throw httpError(502, "The AI helper's answer could not be read. Try again, or say it in other words.");

  const { content: next, changes } = applyTeachOperations(current, operations);
  const checked = validateContent(next);
  return {
    content: checked.value,
    changes,
    summary: clamp(clean(operations.summary), 800) || (changes.length ? "" : "Nothing was changed."),
    errors: checked.errors,
  };
};

const PREVIEW_NOTE =
  "This is a test chat in the admin panel, so the tools (projects, experts, proposals) are not available here. If the user wants to start a project, reply that you will ask a few quick questions about it, as the real chat does.";

const cleanHistory = (messages) =>
  (Array.isArray(messages) ? messages : [])
    .filter((entry) => entry && (entry.role === "user" || entry.role === "assistant") && clean(entry.content))
    .slice(-12)
    .map((entry) => ({ role: entry.role, content: clamp(clean(entry.content), 1500) }));

/** The test chat: how the bot would answer with `content` as its training. → { reply } */
export const previewReply = async ({ llm, content, messages, mode = "client" }) => {
  if (!llm) throw httpError(503, "The test chat needs the AI to be configured on this server (OPENROUTER_API_KEY).");
  const history = cleanHistory(messages);
  if (!history.length || history[history.length - 1].role !== "user") throw httpError(400, "Type a message to test.");
  const query = history
    .filter((entry) => entry.role === "user")
    .slice(-2)
    .map((entry) => entry.content)
    .join("\n");
  const system = [
    ...baseAgentLines({ userName: "a customer", isFreelancer: mode === "freelancer" }),
    PREVIEW_NOTE,
    buildBrainSection(validateContent(content).value, { query }),
  ]
    .filter(Boolean)
    .join("\n\n");
  let message;
  try {
    message = await llm.complete({ messages: [{ role: "system", content: system }, ...history], temperature: 0.3, maxTokens: 500 });
  } catch (error) {
    throw httpError(502, `The bot did not answer (${error?.message || "error"}). Try again in a moment.`);
  }
  const reply = toWhatsappText(message?.content);
  return { reply: reply || "(no reply)" };
};
