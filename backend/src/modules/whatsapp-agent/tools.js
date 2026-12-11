// LLM tool definitions (OpenAI/OpenRouter function-calling format) + strict argument validation.

import { z } from "zod";

const fn = (name, description, properties = {}, required = []) => ({
  type: "function",
  function: {
    name,
    description,
    parameters: { type: "object", properties, required, additionalProperties: false },
  },
});

export const CLIENT_TOOLS = [
  fn(
    "update_project_draft",
    "Save what the client told you about the project they want to build. Call it whenever you learn a new detail. Only include fields you learned.",
    {
      service_id: { type: "string", description: "One service id from the catalog list in the system prompt." },
      title: { type: "string", description: "Short project title, max 80 characters." },
      description: { type: "string", description: "What needs to be built and why, in the client's words (cumulative, complete)." },
      features: { type: "array", items: { type: "string" }, description: "Key features / deliverables." },
      budget_inr: { type: "number", description: "Total budget in Indian Rupees (e.g. 50k = 50000, 1.5 lakh = 150000)." },
      timeline: { type: "string", description: "Delivery timeline, e.g. '4 weeks', '2 months'." },
      business_name: { type: "string" },
    }
  ),
  fn("review_draft", "Show the client a summary of the draft with a 'Create proposal' button. Call this once service, description, budget and timeline are known."),
  fn("generate_proposal", "Write the proposal and save it to the client's Catalance account. Only when the client explicitly confirms."),
  fn("find_freelancers", "Find the best matching freelancers for the client's latest (or given) project and show them as a list.", {
    project_id: { type: "string", description: "Optional; defaults to the latest project." },
  }),
  fn("show_freelancer", "Show one freelancer's profile card from the most recent match list.", {
    freelancer_id: { type: "string", description: "Must be an id from the current match list." },
  }, ["freelancer_id"]),
  fn("send_proposal_to_freelancer", "Send the client's latest project proposal to a freelancer from the current match list. Only after the client clearly asks to.", {
    freelancer_id: { type: "string", description: "Must be an id from the current match list." },
  }, ["freelancer_id"]),
  fn("list_my_projects", "Show the client's projects/proposals and their status."),
  fn("open_website", "Send a secure sign-in link to continue on the Catalance website.", {
    page: { type: "string", enum: ["proposals", "project", "marketplace", "dashboard"] },
  }, ["page"]),
  fn("talk_to_human", "Hand the conversation to the Catalance team.", { note: { type: "string" } }),
  fn("show_menu", "Show the main menu buttons."),
];

export const FREELANCER_TOOLS = [
  fn("list_received_proposals", "Show project invitations/proposals this freelancer has received."),
  fn("open_website", "Send a secure sign-in link to continue on the Catalance website.", {
    page: { type: "string", enum: ["dashboard", "proposals", "onboarding", "profile"] },
  }, ["page"]),
  fn("talk_to_human", "Hand the conversation to the Catalance team.", { note: { type: "string" } }),
  fn("show_menu", "Show the main menu buttons."),
];

const shortText = (max) => z.string().trim().min(1).max(max);

const SCHEMAS = {
  update_project_draft: z
    .object({
      service_id: shortText(80).optional(),
      title: shortText(160).optional(),
      description: shortText(4000).optional(),
      features: z.array(shortText(200)).max(20).optional(),
      budget_inr: z.coerce.number().int().positive().max(1_000_000_000).optional(),
      timeline: shortText(80).optional(),
      business_name: shortText(120).optional(),
    })
    .strict(),
  review_draft: z.object({}).passthrough(),
  generate_proposal: z.object({}).passthrough(),
  find_freelancers: z.object({ project_id: shortText(64).optional() }).strict(),
  show_freelancer: z.object({ freelancer_id: shortText(64) }).strict(),
  send_proposal_to_freelancer: z.object({ freelancer_id: shortText(64) }).strict(),
  list_my_projects: z.object({}).passthrough(),
  list_received_proposals: z.object({}).passthrough(),
  open_website: z.object({ page: z.enum(["proposals", "project", "marketplace", "dashboard", "onboarding", "profile"]) }).strict(),
  talk_to_human: z.object({ note: z.string().trim().max(500).optional() }).strict(),
  show_menu: z.object({}).passthrough(),
};

/** Parses + validates a tool call. Returns { ok, name, args } or { ok:false, error }. */
export const parseToolCall = (call, allowedTools) => {
  const name = call?.function?.name;
  const allowed = new Set(allowedTools.map((tool) => tool.function.name));
  if (!name || !allowed.has(name) || !SCHEMAS[name]) return { ok: false, name, error: `Unknown tool ${name}` };
  let raw = {};
  try {
    raw = call.function.arguments ? JSON.parse(call.function.arguments) : {};
  } catch {
    return { ok: false, name, error: "Arguments must be valid JSON" };
  }
  // Drop nulls the model sometimes sends for "unknown".
  if (raw && typeof raw === "object") {
    for (const key of Object.keys(raw)) if (raw[key] === null || raw[key] === "") delete raw[key];
  }
  const parsed = SCHEMAS[name].safeParse(raw || {});
  if (!parsed.success) {
    return { ok: false, name, error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  }
  return { ok: true, name, args: parsed.data };
};
