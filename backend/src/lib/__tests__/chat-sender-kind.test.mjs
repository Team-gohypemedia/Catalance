import test from "node:test";
import assert from "node:assert/strict";
import { resolveChatSenderKind, chatSenderLabel, SENDER_KIND } from "../chat-sender-kind.js";
import { AI_PM_SENDER_NAME } from "../../modules/ai-pm/constants.js";

const people = { ownerId: "client-1", freelancerId: "expert-1", managerId: "pm-1", humanPmId: "pm-1", staffIds: ["admin-1"] };

test("the AI is a message from the PM account with the AI name", () => {
  assert.equal(resolveChatSenderKind({ senderId: "pm-1", senderName: AI_PM_SENDER_NAME }, people), SENDER_KIND.AI);
});

test("any other message from the PM account is the human PM", () => {
  assert.equal(resolveChatSenderKind({ senderId: "pm-1", senderName: "Project Manager" }, people), SENDER_KIND.PM);
  assert.equal(resolveChatSenderKind({ senderId: "pm-1", senderName: "Asha" }, people), SENDER_KIND.PM);
});

test("the AI PM row's human PM counts as the PM when it differs from managerId", () => {
  const split = { ...people, managerId: "pm-2", humanPmId: "pm-1" };
  assert.equal(resolveChatSenderKind({ senderId: "pm-1", senderName: AI_PM_SENDER_NAME }, split), SENDER_KIND.AI);
  assert.equal(resolveChatSenderKind({ senderId: "pm-2", senderName: "Ravi" }, split), SENDER_KIND.PM);
});

test("client and expert come from the account id, never from the name", () => {
  assert.equal(resolveChatSenderKind({ senderId: "client-1", senderName: AI_PM_SENDER_NAME }, people), SENDER_KIND.CLIENT);
  assert.equal(resolveChatSenderKind({ senderId: "expert-1", senderName: "Project Manager" }, people), SENDER_KIND.EXPERT);
});

test("staff and unknown senders", () => {
  assert.equal(resolveChatSenderKind({ senderId: "admin-1" }, people), SENDER_KIND.STAFF);
  assert.equal(resolveChatSenderKind({ senderId: "someone" }, people), SENDER_KIND.OTHER);
  assert.equal(resolveChatSenderKind({}, people), SENDER_KIND.OTHER);
});

test("labels", () => {
  assert.equal(chatSenderLabel(SENDER_KIND.AI, AI_PM_SENDER_NAME), "AI project manager");
  assert.equal(chatSenderLabel(SENDER_KIND.PM, "Asha Verma"), "Project manager (Asha Verma)");
  assert.equal(chatSenderLabel(SENDER_KIND.PM, "Project Manager"), "Project manager");
  assert.equal(chatSenderLabel(SENDER_KIND.CLIENT, "Rohit"), "Client");
});
