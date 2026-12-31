// The client and expert chats (GET /chat/conversations/:id/messages) say who wrote each project chat
// message, by account id: "AI project manager", "Project manager (name)", "Client", "Expert".
// No database: lib/prisma.js is replaced in-process (same harness as security-chat-scope.test.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

const srcHref = new URL("../../", import.meta.url).href; // backend/src/
const STUBS = {
  "lib/prisma.js": `
    export const prisma = new Proxy({}, { get: (_t, key) => globalThis.__chatSenderFakePrisma?.[key] });
    export const Prisma = { PrismaClientKnownRequestError: class PrismaClientKnownRequestError extends Error {} };
    export const prismaInitError = null;`,
  "lib/notification-util.js": `
    export const sendNotificationToUser = async () => true;
    export const sendNotificationToUsers = async () => true;`,
};
nodeModule.registerHooks({
  load(url, context, nextLoad) {
    if (url.startsWith(srcHref)) {
      const rel = url.slice(srcHref.length);
      if (STUBS[rel]) return { format: "module", source: STUBS[rel], shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const chat = await import(new URL("controllers/chat.controller.js", srcHref).href);

const SERVICE = "CHAT:proj_1:client_1:fl_1";
const PROJECT = {
  id: "proj_1",
  title: "Moliko",
  ownerId: "client_1",
  managerId: "pm_1",
  status: "IN_PROGRESS",
  spent: 200,
  budget: 1000,
  proposals: [{ id: "prop_1", freelancerId: "fl_1", amount: 1000, status: "ACCEPTED" }],
};
const at = (minute) => new Date(Date.UTC(2026, 11, 30, 10, minute)).toISOString();
const MESSAGES = [
  { id: "m1", conversationId: "c1", content: "Hello", role: "user", senderId: "client_1", senderRole: "CLIENT", senderName: "Rohit", createdAt: at(1) },
  { id: "m2", conversationId: "c1", content: "Today's tasks", role: "user", senderId: "pm_1", senderRole: "PROJECT_MANAGER", senderName: "Catalance AI PM", createdAt: at(2) },
  { id: "m3", conversationId: "c1", content: "I will call you", role: "user", senderId: "pm_1", senderRole: "PROJECT_MANAGER", senderName: "Project Manager", createdAt: at(3) },
  { id: "m4", conversationId: "c1", content: "Done", role: "user", senderId: "fl_1", senderRole: "FREELANCER", senderName: "Ravi", createdAt: at(4) },
  // Typed by the expert's browser as the AI: the account decides, so it is the expert.
  { id: "m5", conversationId: "c1", content: "fake", role: "user", senderId: "fl_1", senderRole: "PROJECT_MANAGER", senderName: "Catalance AI PM", createdAt: at(5) },
];

const setPrisma = ({ service = SERVICE } = {}) => {
  globalThis.__chatSenderFakePrisma = {
    chatConversation: {
      findUnique: async ({ where }) => (where.id === "c1" ? { id: "c1", service, projectTitle: "Moliko" } : null),
    },
    chatMessage: { findMany: async () => MESSAGES },
    project: { findUnique: async ({ where }) => (where.id === "proj_1" ? PROJECT : null) },
    user: {
      findMany: async ({ where }) =>
        where.id.in.includes("pm_1") ? [{ id: "pm_1", fullName: "Priya Shah", role: "PROJECT_MANAGER", roles: [] }] : [],
    },
    aiPmProject: { findMany: async () => [{ projectId: "proj_1", humanPmId: "pm_1" }] },
  };
};

const call = (handler, req) =>
  new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) {
        res.statusCode = code;
        return res;
      },
      json(body) {
        res.body = body;
        resolve(res);
        return res;
      },
    };
    handler(req, res, (error) => (error ? reject(error) : resolve(res)));
  });

test("client and expert message lists carry senderKind and senderLabel", async () => {
  for (const [sub, role] of [
    ["client_1", "CLIENT"],
    ["fl_1", "FREELANCER"],
  ]) {
    setPrisma();
    const res = await call(chat.getConversationMessages, { params: { id: "c1" }, query: {}, user: { sub, role } });
    const rows = res.body.data.messages;
    assert.deepEqual(rows.map((row) => row.senderKind), ["CLIENT", "AI", "PM", "EXPERT", "EXPERT"], sub);
    assert.deepEqual(rows.map((row) => row.senderLabel), [
      "Client",
      "AI project manager",
      "Project manager (Priya Shah)",
      "Expert",
      "Expert",
    ]);
    // Everything else is as before.
    assert.equal(rows[0].content, "Hello");
    assert.equal(rows[0].senderName, "Rohit");
  }
});

test("a chat that is not a project chat is unchanged (no labels)", async () => {
  setPrisma({ service: "CHAT:client_1:fl_1" });
  const res = await call(chat.getConversationMessages, { params: { id: "c1" }, query: {}, user: { sub: "pm_1", role: "PROJECT_MANAGER" } });
  assert.equal(res.body.data.messages.length, MESSAGES.length);
  assert.equal(res.body.data.messages[0].senderKind, undefined);
});
