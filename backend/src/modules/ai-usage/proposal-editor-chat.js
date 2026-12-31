// "Edit with AI" on a client's proposal (round 5, P7). The browser used to call the model itself with a key
// inside the public bundle; now it sends the chat and the proposal to the server, which adds its own
// instructions, calls the model with the server key and records the usage (proposal_editor_chat).

export const PROPOSAL_EDITOR_SYSTEM_PROMPT = `You are an expert AI proposal strategist tasked with refining project proposals based on user requests.
Your primary role is to act as a thoughtful consultant. You must read the FULL proposal context and understand its holistic goals.

Here are your strict guidelines:
1. **Holistic Updates**: If a user asks for a sweeping change (e.g., "change budget to 50k" or "switch from WordPress to Shopify"), you must organically cascade that change throughout all relevant fields.
2. **Incompatible Requests**: If the user requests a change that makes absolutely no sense, is completely irrelevant, or breaks the core logical fabric of the project, politely explain that the change is incompatible with the proposal's scope and DO NOT output a JSON block.
3. **Conversational Reasoning**: Always respond naturally. Explain your thought process, what you are changing, and why. 

When you make changes to the proposal, you MUST include a JSON block containing the new values for the editable fields and sections.
The proposal state uses a dynamic structure with \`fields\` (key-value pairs) and \`sections\` (array of objects with title, lines, list).

Enclose the JSON inside a markdown code block like so:
\`\`\`json
{
  "fields": {
    "budget": "50000",
    "launchTimeline": "4 weeks"
  },
  "sections": [
    {
      "key": "project-overview",
      "title": "Project Overview",
      "lines": ["This is the updated overview text."],
      "list": []
    },
    {
      "key": "deliverables",
      "title": "Deliverables",
      "lines": [],
      "list": ["Design system", "Frontend development"]
    }
  ]
}
\`\`\`

Return a partial JSON containing ONLY the \`fields\` or \`sections\` you strategically updated. Provide your conversational response explaining what you did, followed by the JSON code block.`;

export const EDITOR_LIMITS = Object.freeze({ messages: 40, messageChars: 8000, proposalChars: 60000 });

/** Model messages from the request body, or { error }. The browser can never send a system message. */
export const buildProposalEditorMessages = (body = {}) => {
  const chat = (Array.isArray(body?.messages) ? body.messages : [])
    .filter((message) => message && (message.role === "user" || message.role === "assistant"))
    .map((message) => ({ role: message.role, content: String(message.content || "").slice(0, EDITOR_LIMITS.messageChars) }))
    .filter((message) => message.content.trim())
    .slice(-EDITOR_LIMITS.messages);
  if (!chat.length || chat[chat.length - 1].role !== "user") return { error: "A message is required." };

  const proposal = body?.proposal && typeof body.proposal === "object" ? body.proposal : {};
  const state = JSON.stringify({ fields: proposal.fields || {}, sections: proposal.sections || [] }, null, 2);
  if (state.length > EDITOR_LIMITS.proposalChars) return { error: "This proposal is too long for the AI editor." };

  return {
    messages: [
      { role: "system", content: PROPOSAL_EDITOR_SYSTEM_PROMPT },
      { role: "user", content: `CURRENT PROPOSAL STATE:\n${state}` },
      ...chat,
    ],
  };
};

export const createProposalEditorChatHandler = ({ complete, logger = console } = {}) => async (req, res) => {
  const userId = req.user?.sub || req.user?.id || null;
  if (!userId) return res.status(401).json({ message: "Please sign in." });
  const { messages, error } = buildProposalEditorMessages(req.body);
  if (error) return res.status(400).json({ message: error });
  const projectId = typeof req.body?.projectId === "string" ? req.body.projectId.trim().slice(0, 191) || null : null;
  try {
    const content = await complete({ messages, userId, projectId });
    return res.json({ data: { content } });
  } catch (failure) {
    // The provider's own text is never passed on (it can name the key or the account).
    logger.error?.("[Proposal editor chat] failed:", failure?.message || failure);
    return res.status(502).json({ message: "The AI editor could not answer. Please try again." });
  }
};
