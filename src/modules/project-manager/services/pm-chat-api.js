// PM portal chat calls: the chat list with its attention filters and counts, and the two-line chat summary.
// No aliases, so node:test covers the readers (src/shared/lib/__tests__/pm-chat-api.test.mjs).
// Errors carry .status and .payload (a 404 means the server does not have the endpoint yet).

import { CHAT_ATTENTION_FILTERS } from "../../../shared/lib/chat-labels.js";

const asQuery = (params = {}) => {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") return;
    search.set(key, String(value));
  });
  const query = search.toString();
  return query ? `?${query}` : "";
};

const send = async (authFetch, path) => {
  const response = await authFetch(path, { method: "GET" });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(
      (typeof payload?.message === "string" && payload.message) ||
        (typeof payload?.error === "string" && payload.error) ||
        "Request failed"
    );
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
};

// round 7 (S1): the keys are the chat filters' own (chat-labels.js), so a new filter gets its count.
const COUNT_KEYS = CHAT_ATTENTION_FILTERS.map((option) => option.key);

/** { rows, counts } from GET /pm/conversations (an older server answers rows only: counts are 0). */
export const readConversationList = (payload) => {
  const rows = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload) ? payload : [];
  const counts = Object.fromEntries(
    COUNT_KEYS.map((key) => [key, Math.max(0, Math.floor(Number(payload?.counts?.[key]) || 0))])
  );
  return { rows, counts };
};

/** { lines: [line1, line2], source: "AI" | "FACTS", generatedAt } or null when there is nothing to show. */
export const readChatSummary = (payload) => {
  const data = payload?.data ?? null;
  const lines = Array.isArray(data?.lines) ? data.lines.map((line) => String(line ?? "").trim()) : [];
  if (!lines[0]) return null;
  return {
    lines: [lines[0], lines[1] || ""],
    source: data?.source === "AI" ? "AI" : "FACTS",
    generatedAt: data?.generatedAt || null,
  };
};

export const pmChatApi = {
  /**
   * GET /pm/conversations?filter=active|all|no_reply|client_unhappy|ai_needs_help|unread&q=&limit=
   * → { rows: [{ projectId, title, status, client, freelancer, lastMessage, unreadCount, needsReply,
   *     waitingSince, clientUnhappy, aiNeedsHelp, updatedAt }], counts: { no_reply, client_unhappy,
   *     ai_needs_help, unread } }
   */
  async listConversations(authFetch, { filter = "active", q = "", limit = 100 } = {}) {
    return readConversationList(
      await send(authFetch, `/pm/conversations${asQuery({ filter, q: String(q || "").trim(), limit })}`)
    );
  },

  /** GET /pm/projects/:id/chat-summary → readChatSummary's shape. Only the project's PM or an admin. */
  async getChatSummary(authFetch, projectId) {
    return readChatSummary(await send(authFetch, `/pm/projects/${encodeURIComponent(String(projectId || ""))}/chat-summary`));
  },
};
