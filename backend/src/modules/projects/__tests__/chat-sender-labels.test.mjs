import test from "node:test";
import assert from "node:assert/strict";

import {
  chatPeople,
  describeChatSender,
  labelProjectMessages,
  loadHumanPmIds,
  projectExpertIds,
  withChatSenderLabels,
} from "../chat-sender-labels.js";
import { AI_PM_SENDER_NAME } from "../../ai-pm/constants.js";

const USERS = {
  pm1: { id: "pm1", fullName: "Priya Shah", role: "PROJECT_MANAGER", roles: [] },
  pmOld: { id: "pmOld", fullName: "Old PM", role: "PROJECT_MANAGER", roles: [] },
  admin1: { id: "admin1", fullName: "Asha Admin", role: "CLIENT", roles: ["ADMIN"] },
  eOld: { id: "eOld", fullName: "Former Expert", role: "FREELANCER", roles: [] },
};

const fakeDb = ({ humanPmId = "pm1" } = {}) => {
  const calls = { users: [], ai: [] };
  return {
    calls,
    user: {
      findMany: async (args) => {
        calls.users.push(args);
        return args.where.id.in.map((id) => USERS[id]).filter(Boolean);
      },
    },
    aiPmProject: {
      findMany: async (args) => {
        calls.ai.push(args);
        return humanPmId ? [{ projectId: "p1", humanPmId }] : [];
      },
    },
  };
};

const project = {
  id: "p1",
  ownerId: "c1",
  managerId: "pm1",
  proposals: [
    { freelancerId: "e2", status: "ACCEPTED" },
    { freelancerId: "e1", status: "REPLACED" },
  ],
};

test("experts: the hired one first, then the replaced ones", () => {
  assert.deepEqual(projectExpertIds(project), ["e2", "e1"]);
  assert.deepEqual(projectExpertIds({ proposals: [{ freelancerId: "x" }, { freelancerId: "x" }] }), ["x"]);
});

test("every message of a project chat gets its author by account id", async () => {
  const db = fakeDb();
  const messages = [
    { senderId: "pm1", senderName: AI_PM_SENDER_NAME },
    { senderId: "pm1", senderName: "Project Manager" },
    { senderId: "c1", senderName: AI_PM_SENDER_NAME }, // a client cannot pass for the AI
    { senderId: "e2", senderName: "Ravi" },
    { senderId: "e1", senderName: "Old expert" }, // replaced, still the expert
    { senderId: "admin1", senderName: "Project Manager" },
    { senderId: "pmOld", senderName: AI_PM_SENDER_NAME }, // the AI under the previous PM's account
    { senderId: "eOld" }, // an expert account not in the proposals list
    { senderId: null, senderName: "System" },
  ];
  const labels = await labelProjectMessages(db, { project, messages });
  assert.deepEqual(
    labels.map((label) => label.senderKind),
    ["AI", "PM", "CLIENT", "EXPERT", "EXPERT", "STAFF", "AI", "EXPERT", "OTHER"]
  );
  assert.deepEqual(labels.map((label) => label.senderLabel), [
    "AI project manager",
    "Project manager (Priya Shah)",
    "Client",
    "Expert",
    "Expert",
    "Catalance team (Asha Admin)",
    "AI project manager",
    "Expert",
    "Message",
  ]);
  // One AI PM row read and one account read; the client and the experts are never looked up.
  assert.equal(db.calls.ai.length, 1);
  assert.equal(db.calls.users.length, 1);
  assert.deepEqual(db.calls.users[0].where.id.in.sort(), ["admin1", "eOld", "pm1", "pmOld"]);
});

test("the AI PM row's human PM is a PM when the project has no manager", async () => {
  const db = fakeDb({ humanPmId: "pmOld" });
  const labels = await labelProjectMessages(db, {
    project: { ...project, managerId: null },
    messages: [{ senderId: "pmOld", senderName: AI_PM_SENDER_NAME }, { senderId: "pmOld", senderName: "Project Manager" }],
  });
  assert.deepEqual(labels.map((label) => label.senderKind), ["AI", "PM"]);
  assert.equal(labels[1].senderLabel, "Project manager (Old PM)");
});

test("a known humanPmId skips the AI PM row read; a missing table never throws", async () => {
  const db = fakeDb();
  await labelProjectMessages(db, { project, messages: [{ senderId: "c1" }], humanPmId: null });
  assert.equal(db.calls.ai.length, 0);
  assert.deepEqual(await loadHumanPmIds({}, ["p1"]), new Map());
  const broken = { aiPmProject: { findMany: async () => { throw new Error("no table"); } } };
  assert.deepEqual(await loadHumanPmIds(broken, ["p1"]), new Map());
});

test("withChatSenderLabels keeps every field and adds senderKind / senderLabel", async () => {
  const rows = await withChatSenderLabels(fakeDb(), {
    project,
    messages: [{ id: "m1", content: "hi", senderId: "c1", senderName: "Rohit", contactsHidden: true }],
  });
  assert.deepEqual(rows, [
    { id: "m1", content: "hi", senderId: "c1", senderName: "Rohit", contactsHidden: true, senderKind: "CLIENT", senderLabel: "Client" },
  ]);
});

test("describeChatSender without any accounts loaded", () => {
  const people = chatPeople({ ownerId: "c1", managerId: "pm1", expertIds: ["e2"] });
  assert.deepEqual(describeChatSender({ senderId: "pm1", senderName: "Priya" }, people), {
    senderKind: "PM",
    senderLabel: "Project manager (Priya)",
  });
  assert.equal(describeChatSender({ senderId: "someone" }, people).senderKind, "OTHER");
});
