import test from "node:test";
import assert from "node:assert/strict";

import {
  AI_PM_SENDER_NAME,
  CHAT_ATTENTION_FILTERS,
  CHAT_FILTER_KEYS,
  chatMessageScope,
  chatSenderKind,
  chatSenderLabel,
  cleanChatText,
  conversationPreview,
  formatChatDateTime,
  formatWaitingTime,
  isTeamMessage,
  noReplyText,
  readChatCounts,
  withChatRowFields,
  withLoadedLastMessage,
} from "../chat-labels.js";
import { normalizeConversation } from "../pm-workspace.js";

// ------------------------------------------------------------------ who wrote it

test("the server's senderKind and senderLabel win", () => {
  const ai = { senderKind: "AI", senderLabel: "AI project manager", senderRole: "PROJECT_MANAGER", senderName: AI_PM_SENDER_NAME };
  assert.equal(chatSenderKind(ai), "AI");
  assert.equal(chatSenderLabel(ai), "AI project manager");
  // A client who typed the AI's name and a PM role: the server said CLIENT, so it is the client.
  const forged = { senderKind: "CLIENT", senderLabel: "Client", senderRole: "PROJECT_MANAGER", senderName: AI_PM_SENDER_NAME };
  assert.equal(chatSenderKind(forged), "CLIENT");
  assert.equal(chatSenderLabel(forged), "Client");
  assert.equal(chatSenderLabel({ senderKind: "PM", senderLabel: "Project manager (Asha)" }), "Project manager (Asha)");
  assert.equal(isTeamMessage(ai), true);
  assert.equal(isTeamMessage(forged), false);
});

test("a live message without senderKind falls back to its role and name", () => {
  assert.equal(chatSenderKind({ senderRole: "PROJECT_MANAGER", senderName: AI_PM_SENDER_NAME }), "AI");
  assert.equal(chatSenderLabel({ senderRole: "PROJECT_MANAGER", senderName: AI_PM_SENDER_NAME }), "AI project manager");
  assert.equal(chatSenderLabel({ senderRole: "PROJECT_MANAGER", senderName: "Project Manager" }), "Project manager");
  assert.equal(chatSenderLabel({ senderRole: "PROJECT_MANAGER", senderName: "Project Manager" }, { pmName: "Asha Verma" }), "Project manager (Asha Verma)");
  assert.equal(chatSenderLabel({ senderRole: "PROJECT_MANAGER", senderName: "Ravi PM" }, { pmName: "Asha" }), "Project manager (Ravi PM)");
  assert.equal(chatSenderLabel({ senderRole: "ADMIN", senderName: "Neha" }), "Catalance team (Neha)");
  assert.equal(chatSenderLabel({ senderRole: "CLIENT", senderName: "Rohit" }), "Client");
  assert.equal(chatSenderLabel({ senderRole: "FREELANCER", senderName: "Ravi" }), "Expert");
  assert.equal(chatSenderKind({}), "OTHER");
  assert.equal(chatSenderKind({ senderKind: "nonsense", senderRole: "CLIENT" }), "CLIENT");
});

// ------------------------------------------------------------------ date and time

test("each message shows the date with the time, in India time", () => {
  const now = Date.parse("2026-12-31T16:30:00Z"); // 31 Dec, 10:00 PM IST
  assert.equal(formatChatDateTime("2026-12-31T16:22:00Z", now), "Today, 9:52 PM");
  assert.equal(formatChatDateTime("2026-12-30T16:22:00Z", now), "Yesterday, 9:52 PM");
  assert.equal(formatChatDateTime("2026-12-29T04:05:00Z", now), "29 Dec, 9:35 AM");
  assert.equal(formatChatDateTime("2025-12-30T16:22:00Z", now), "30 Dec 2025, 9:52 PM");
  // Just after midnight in India is already the next day.
  assert.equal(formatChatDateTime("2026-12-31T18:40:00Z", Date.parse("2027-01-01T03:00:00Z")), "Today, 12:10 AM");
  assert.equal(formatChatDateTime("2026-12-31T06:30:00Z", now), "Today, 12:00 PM");
  assert.equal(formatChatDateTime(""), "");
  assert.equal(formatChatDateTime("not a date"), "");
});

test("how long someone has waited for a reply", () => {
  const now = Date.parse("2026-12-31T12:00:00Z");
  assert.equal(formatWaitingTime("2026-12-31T11:59:50Z", now), "Waiting 1 min");
  assert.equal(formatWaitingTime("2026-12-31T11:15:00Z", now), "Waiting 45 min");
  assert.equal(formatWaitingTime("2026-12-31T09:00:00Z", now), "Waiting 3 h");
  assert.equal(formatWaitingTime("2026-12-30T11:00:00Z", now), "Waiting 1 day");
  assert.equal(formatWaitingTime("2026-12-27T12:00:00Z", now), "Waiting 4 days");
  assert.equal(formatWaitingTime(null, now), "");
});

// ------------------------------------------------------------------ chat list preview

test("the chat list preview: AI messages read 'AI:', never 'You:'", () => {
  const row = (lastMessage) => ({ lastMessage });
  assert.equal(conversationPreview(row({ content: "Here are today's tasks", senderKind: "AI", isMine: false })), "AI: Here are today's tasks");
  assert.equal(
    conversationPreview(row({ content: "[SCOPE:FREELANCER] Please send the file", senderKind: "AI" })),
    "AI, to the expert only: Please send the file"
  );
  // An older payload without senderKind: the AI's name on a PM message still reads "AI".
  assert.equal(conversationPreview(row({ content: "Daily plan", senderRole: "PROJECT_MANAGER", senderName: AI_PM_SENDER_NAME })), "AI: Daily plan");
  assert.equal(conversationPreview(row({ content: "[SCOPE:CLIENT] done", senderKind: "PM", isMine: true })), "You, to the client only: done");
  assert.equal(conversationPreview(row({ content: "Hello", senderKind: "PM", senderLabel: "Project manager (Asha)", isMine: false })), "Project manager (Asha): Hello");
  assert.equal(conversationPreview(row({ content: "Hello", senderRole: "PROJECT_MANAGER" })), "You: Hello");
  assert.equal(conversationPreview(row({ content: "Any update?", senderKind: "CLIENT" })), "Any update?");
  assert.equal(conversationPreview(row({ content: "", attachmentName: "logo.png", senderKind: "EXPERT" })), "File: logo.png");
  assert.equal(
    conversationPreview(row({ content: 'Meeting "Weekly sync" scheduled for 2 Jan. Join Meeting: https://x.y', senderKind: "PM", isMine: true })),
    "You: Meeting scheduled: Weekly sync"
  );
  assert.equal(conversationPreview({ lastMessage: null }), "No messages yet");
  assert.equal(cleanChatText("[System] moved"), "[Project Manager] moved");
  assert.equal(chatMessageScope("[scope:client] x"), "CLIENT");
});

// ------------------------------------------------------------------ chat list rows and filters

test("filters and counts", () => {
  // round 7 (S1): "No reply" is Home's rule; the old "wrote last" filter is "Waiting for your reply".
  assert.deepEqual(CHAT_FILTER_KEYS, ["active", "all", "no_reply", "needs_reply", "client_unhappy", "ai_needs_help", "unread"]);
  assert.deepEqual(CHAT_ATTENTION_FILTERS.map((option) => option.label), ["No reply", "Waiting for your reply", "Client unhappy", "AI needs help", "Unread"]);
  assert.deepEqual(readChatCounts({ no_reply: 2, unread: "3", client_unhappy: -1 }), { no_reply: 2, needs_reply: 0, client_unhappy: 0, ai_needs_help: 0, unread: 3 });
  assert.deepEqual(readChatCounts(null), { no_reply: 0, needs_reply: 0, client_unhappy: 0, ai_needs_help: 0, unread: 0 });
});

test("round 7: a row Home calls No reply says who has gone quiet and for how long", () => {
  const raw = { projectId: "p1", title: "Go hype", status: "IN_PROGRESS", lastMessage: null, noReply: true, noReplyFrom: "expert", quietDays: 3 };
  const row = withChatRowFields(normalizeConversation(raw), raw);
  assert.equal(row.noReply, true);
  assert.equal(row.noReplyFrom, "EXPERT");
  assert.equal(row.quietDays, 3);
  assert.equal(noReplyText(row), "No reply from the expert for 3 days");
  assert.equal(noReplyText({ noReply: true, noReplyFrom: "CLIENT", quietDays: 1 }), "No reply from the client for 1 day");
  assert.equal(noReplyText({ noReply: false, noReplyFrom: "CLIENT", quietDays: 9 }), "");
  const old = withChatRowFields(normalizeConversation({ projectId: "p2", title: "x" }), { projectId: "p2", title: "x" });
  assert.deepEqual([old.noReply, old.noReplyFrom, old.quietDays], [false, null, 0], "an older server sends no flag");
});

test("a server row keeps its chat flags and its last message author after normalizeConversation", () => {
  const raw = {
    projectId: "p1",
    title: "Shop",
    status: "IN_PROGRESS",
    lastMessage: { content: "hi", senderRole: "CLIENT", senderKind: "CLIENT", senderLabel: "Client", isMine: false, createdAt: "2026-12-31T10:00:00Z" },
    unreadCount: 2,
    needsReply: true,
    waitingSince: "2026-12-31T09:00:00Z",
    clientUnhappy: true,
    aiNeedsHelp: false,
  };
  const row = withChatRowFields(normalizeConversation(raw), raw);
  assert.equal(row.needsReply, true);
  assert.equal(row.waitingSince, "2026-12-31T09:00:00Z");
  assert.equal(row.clientUnhappy, true);
  assert.equal(row.aiNeedsHelp, false);
  assert.equal(row.unreadCount, 2);
  assert.deepEqual(row.lastMessage, {
    content: "hi",
    senderRole: "CLIENT",
    createdAt: "2026-12-31T10:00:00Z",
    senderName: "",
    senderKind: "CLIENT",
    senderLabel: "Client",
    isMine: false,
  });
  // An older server: no flags, no author.
  const old = withChatRowFields(normalizeConversation({ projectId: "p2", lastMessage: { content: "x", senderRole: "PROJECT_MANAGER" } }), {
    projectId: "p2",
    lastMessage: { content: "x", senderRole: "PROJECT_MANAGER" },
  });
  assert.equal(old.needsReply, false);
  assert.equal(old.lastMessage.senderKind, undefined);
  assert.equal(conversationPreview(old), "You: x");
});

test("the open chat's last message updates its row at once (a reply clears the wait)", () => {
  const row = { projectId: "p1", needsReply: true, waitingSince: "2026-12-31T09:00:00Z", lastMessage: null };
  const replied = withLoadedLastMessage(row, { content: "On it", senderKind: "PM", senderLabel: "Project manager (Asha)", isMine: true, createdAt: "2026-12-31T11:00:00Z" });
  assert.equal(replied.needsReply, false);
  assert.equal(replied.waitingSince, null);
  assert.equal(conversationPreview(replied), "You: On it");

  const stillWaiting = withLoadedLastMessage(row, { content: "Hello?", senderKind: "CLIENT", createdAt: "2026-12-31T11:00:00Z" });
  assert.equal(stillWaiting.needsReply, true);
  assert.equal(stillWaiting.waitingSince, "2026-12-31T09:00:00Z");

  const fresh = withLoadedLastMessage({ projectId: "p2", needsReply: false }, { content: "Hi", senderKind: "EXPERT", createdAt: "2026-12-31T11:00:00Z" });
  assert.equal(fresh.waitingSince, "2026-12-31T11:00:00Z");

  const ai = withLoadedLastMessage(row, { content: "Tasks", senderKind: "AI", isMine: false, createdAt: "2026-12-31T11:00:00Z" });
  assert.equal(conversationPreview(ai), "AI: Tasks");
  assert.equal(withLoadedLastMessage(row, null), row);
});
