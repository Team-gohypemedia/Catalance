import test from "node:test";
import assert from "node:assert/strict";

import { pmChatApi, readChatSummary, readConversationList } from "../../../modules/project-manager/services/pm-chat-api.js";

const fakeFetch = (status, payload, calls = []) => async (path, options) => {
  calls.push({ path, options });
  return { ok: status >= 200 && status < 300, status, json: async () => payload };
};

test("chat list: rows and counts, with the filter in the query", async () => {
  const calls = [];
  const result = await pmChatApi.listConversations(
    fakeFetch(200, { data: [{ projectId: "p1" }], counts: { no_reply: 2, client_unhappy: 1, ai_needs_help: 3, unread: 4 } }, calls),
    { filter: "no_reply", q: "  shop ", limit: 50 }
  );
  assert.equal(calls[0].path, "/pm/conversations?filter=no_reply&q=shop&limit=50");
  assert.deepEqual(result, { rows: [{ projectId: "p1" }], counts: { no_reply: 2, needs_reply: 0, client_unhappy: 1, ai_needs_help: 3, unread: 4 } });
  // An older server: rows only.
  assert.deepEqual(readConversationList({ data: [] }), { rows: [], counts: { no_reply: 0, needs_reply: 0, client_unhappy: 0, ai_needs_help: 0, unread: 0 } });
});

test("chat list: a 404 keeps its status so the page can fall back", async () => {
  await assert.rejects(pmChatApi.listConversations(fakeFetch(404, { message: "Not found" })), (error) => error.status === 404);
});

test("chat summary: two lines and where line 2 came from", async () => {
  const calls = [];
  const summary = await pmChatApi.getChatSummary(
    fakeFetch(200, { data: { lines: ["Stuck: waiting on the client for 3 days.", "The logo is late."], source: "AI", generatedAt: "2026-12-31T10:00:00Z" } }, calls),
    "p 1"
  );
  assert.equal(calls[0].path, "/pm/projects/p%201/chat-summary");
  assert.deepEqual(summary, { lines: ["Stuck: waiting on the client for 3 days.", "The logo is late."], source: "AI", generatedAt: "2026-12-31T10:00:00Z" });
  assert.equal(readChatSummary({ data: { lines: ["Facts only."], source: "anything" } }).source, "FACTS");
  assert.deepEqual(readChatSummary({ data: { lines: ["Facts only."] } }).lines, ["Facts only.", ""]);
  assert.equal(readChatSummary({ data: { lines: [] } }), null);
  assert.equal(readChatSummary(null), null);
  await assert.rejects(pmChatApi.getChatSummary(fakeFetch(403, { message: "Only this project's manager" }), "p1"), (error) => error.status === 403);
});
