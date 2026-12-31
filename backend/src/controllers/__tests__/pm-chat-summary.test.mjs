import test, { afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  __resetChatSummaryDepsForTests,
  __setChatSummaryDepsForTests,
  getPmChatSummary,
} from "../pm-chat-summary.controller.js";

const invoke = (handler, req) =>
  new Promise((resolve) => {
    const res = {
      statusCode: 200,
      body: undefined,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        resolve(this);
        return this;
      },
    };
    handler(req, res, (error) => {
      res.statusCode = error?.statusCode || 500;
      res.body = { message: error?.message };
      resolve(res);
    });
  });

const USERS = {
  pm1: { id: "pm1", fullName: "Priya Shah", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE" },
  pm2: { id: "pm2", fullName: "Other PM", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE" },
  admin1: { id: "admin1", fullName: "Asha Admin", role: "ADMIN", roles: [], status: "ACTIVE" },
  admin2: { id: "admin2", fullName: "Gone Admin", role: "ADMIN", roles: [], status: "SUSPENDED" },
};

const MESSAGES = [
  { id: "m3", senderId: "c1", senderName: "Rohit", senderRole: "CLIENT", content: "Any update?", attachment: null, createdAt: new Date("2026-12-30T12:00:00Z") },
  { id: "m2", senderId: "pm1", senderName: "Catalance AI PM", senderRole: "PROJECT_MANAGER", content: "[SCOPE:FREELANCER] Please send the design", attachment: null, createdAt: new Date("2026-12-30T11:00:00Z") },
  { id: "m1", senderId: "e1", senderName: "Ravi", senderRole: "FREELANCER", content: "", attachment: { name: "logo.png" }, createdAt: new Date("2026-12-30T10:00:00Z") },
];

const setup = ({ reply = "The client is waiting for the design from Ravi.", facts = true } = {}) => {
  const state = { aiPrompts: [], messageQueries: [] };
  const db = {
    project: {
      findUnique: async ({ where }) =>
        where.id === "p1"
          ? { id: "p1", title: "Shop website", ownerId: "c1", managerId: "pm1", proposals: [{ freelancerId: "e1", status: "ACCEPTED" }] }
          : null,
    },
    user: {
      findUnique: async ({ where }) => USERS[where.id] || null,
      findMany: async ({ where }) => where.id.in.map((id) => USERS[id]).filter(Boolean),
    },
    aiPmProject: { findMany: async () => [{ projectId: "p1", humanPmId: "pm1" }] },
    chatConversation: {
      findMany: async ({ where }) => (where.OR ? [{ id: "conv1" }] : []),
    },
    chatMessage: {
      findMany: async (args) => {
        state.messageQueries.push(args);
        return MESSAGES;
      },
    },
  };
  __setChatSummaryDepsForTests({
    prisma: db,
    now: () => new Date("2026-12-31T10:00:00Z"),
    loadFacts: async (_db, projectId) =>
      facts
        ? {
            project: { id: projectId },
            client: { id: "c1", name: "Rohit" },
            expert: { id: "e1", name: "Ravi" },
            health: {
              status: "STUCK",
              waitingOn: "EXPERT",
              daysWaiting: 2,
              tasks: { total: 5, done: 1, late: 0 },
              lateTasks: [],
              openIssues: { disputes: 0, decisions: 0, total: 0 },
              silent: null,
            },
          }
        : null,
    getLlm: async () => ({
      complete: async ({ messages }) => {
        state.aiPrompts.push(messages);
        return { content: reply };
      },
    }),
  });
  return state;
};

const get = (userId, projectId = "p1") => invoke(getPmChatSummary, { user: { id: userId }, params: { id: projectId } });

afterEach(() => __resetChatSummaryDepsForTests());

test("chat summary: the project's PM gets the two lines; the AI read the labelled messages", async () => {
  const state = setup();
  const res = await get("pm1");
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data, {
    lines: ["Stuck: waiting on the expert for 2 days, no late tasks, no open issues.", "The client is waiting for the design from Ravi."],
    source: "AI",
    generatedAt: "2026-12-31T10:00:00.000Z",
  });
  // The last 30 messages, deleted ones left out, oldest first, each with who wrote it.
  assert.equal(state.messageQueries[0].take, 30);
  assert.equal(state.messageQueries[0].where.deleted, false);
  const prompt = state.aiPrompts[0][1].content;
  assert.ok(prompt.indexOf("Expert: (sent a file: logo.png)") < prompt.indexOf("AI project manager: Please send the design"));
  assert.ok(prompt.indexOf("AI project manager: Please send the design") < prompt.indexOf("Client: Any update?"));
  assert.doesNotMatch(prompt, /SCOPE/);
});

test("chat summary: an admin may read it; another PM, a suspended admin or a missing project may not", async () => {
  setup();
  assert.equal((await get("admin1")).statusCode, 200);
  setup();
  assert.equal((await get("pm2")).statusCode, 403);
  setup();
  assert.equal((await get("admin2")).statusCode, 403);
  setup();
  assert.equal((await get("pm1", "nope")).statusCode, 404);
  setup();
  assert.equal((await invoke(getPmChatSummary, { user: {}, params: { id: "p1" } })).statusCode, 401);
});

test("chat summary: a rejected AI sentence falls back to the facts; no facts is a 503", async () => {
  setup({ reply: "Ravi will deliver it on Monday for ₹500." });
  let res = await get("pm1");
  assert.equal(res.body.data.source, "FACTS");
  assert.equal(res.body.data.lines[1], "The project has been waiting on the expert for 2 days.");

  setup({ facts: false });
  res = await get("pm1");
  assert.equal(res.statusCode, 503);
});
