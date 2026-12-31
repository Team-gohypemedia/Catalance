// Private ("scoped") PM messages in the project chat: "[SCOPE:CLIENT] ..." reaches the client and staff
// only, "[SCOPE:FREELANCER] ..." the expert and staff only. Checked on the server for the message
// list (GET /chat/conversations/:id/messages), the live socket broadcast (emitToConversation), the
// "new message" notifications that drive the unread badges, and the client's last-message preview.
// No database and no network: lib/prisma.js and lib/notification-util.js are replaced in-process.
import test from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

const srcHref = new URL("../../", import.meta.url).href; // backend/src/
const STUBS = {
  "lib/prisma.js": `
    export const prisma = new Proxy({}, { get: (_t, key) => globalThis.__chatScopeFakePrisma?.[key] });
    export const Prisma = { PrismaClientKnownRequestError: class PrismaClientKnownRequestError extends Error {} };
    export const prismaInitError = null;`,
  "lib/notification-util.js": `
    export const sendNotificationToUser = async (userId, payload) => { (globalThis.__chatScopeNotified ||= []).push({ userId, payload }); return true; };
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
const scope = await import(new URL("lib/chat-message-scope.js", srcHref).href);
const { createChatContactPrivacy } = await import(new URL("lib/chat-contact-privacy.js", srcHref).href);
const { getClientChatBootstrapData } = await import(new URL("lib/client-chat-bootstrap.js", srcHref).href);
const { resolveProjectChatRecipientIds } = await import(new URL("lib/chat-conversation.js", srcHref).href);

const quiet = () => {
  const original = { log: console.log, info: console.info };
  console.log = () => {};
  console.info = () => {};
  return () => Object.assign(console, original);
};

const SERVICE = "CHAT:proj_1:client_1:fl_1";
const PROJECT = {
  id: "proj_1",
  title: "Moliko",
  ownerId: "client_1",
  managerId: "pm_1",
  status: "IN_PROGRESS",
  spent: 200,
  budget: 1000,
  budgetSummary: null,
  proposalJson: null,
  paymentPlanVersion: "v1",
  verifiedTasks: [],
  customSop: null,
  proposals: [{ id: "prop_1", freelancerId: "fl_1", amount: 1000, status: "ACCEPTED" }],
};

const at = (minute) => new Date(Date.UTC(2026, 11, 30, 10, minute)).toISOString();
const MESSAGES = [
  { id: "m1", conversationId: "c1", content: "Hello from the client", role: "user", senderId: "client_1", createdAt: at(1) },
  { id: "m2", conversationId: "c1", content: "[SCOPE:CLIENT] Only for the client", role: "user", senderId: "pm_1", senderRole: "PROJECT_MANAGER", createdAt: at(2) },
  { id: "m3", conversationId: "c1", content: "[SCOPE:FREELANCER] Only for the expert", role: "user", senderId: "pm_1", senderRole: "PROJECT_MANAGER", createdAt: at(3) },
  { id: "m4", conversationId: "c1", content: "[SCOPE:BOTH] For everyone", role: "user", senderId: "pm_1", senderRole: "PROJECT_MANAGER", createdAt: at(4) },
];

const setPrisma = ({ service = SERVICE, messages = MESSAGES } = {}) => {
  const state = { created: [] };
  globalThis.__chatScopeNotified = [];
  globalThis.__chatScopeFakePrisma = {
    chatConversation: {
      findUnique: async ({ where }) => (where.id === "c1" ? { id: "c1", service, projectTitle: "Moliko" } : null),
      findMany: async () => [
        { id: "c1", service, createdAt: at(0), updatedAt: at(9), projectTitle: "Moliko", messages: [...messages].reverse(), _count: { messages: messages.length } },
      ],
      update: async () => ({}),
    },
    chatMessage: {
      findMany: async () => messages,
      create: async ({ data }) => {
        const row = { id: `new_${state.created.length + 1}`, createdAt: new Date(), readAt: null, deleted: false, ...data };
        state.created.push(row);
        return row;
      },
    },
    project: { findUnique: async ({ where }) => (where.id === "proj_1" ? PROJECT : null) },
    proposal: {
      findMany: async () => [
        {
          id: "prop_1",
          amount: 1000,
          createdAt: at(0),
          updatedAt: at(0),
          freelancerId: "fl_1",
          freelancer: { id: "fl_1", fullName: "Expert One", email: null, avatar: null },
          project: { ...PROJECT, clientName: "Client", businessName: "Moliko", serviceType: "Web", serviceKey: "web", updatedAt: at(0) },
        },
      ],
    },
    user: { findMany: async () => [] },
  };
  return state;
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

const listFor = async (sub, role, service) => {
  setPrisma({ service });
  const res = await call(chat.getConversationMessages, { params: { id: "c1" }, query: {}, user: { sub, role } });
  return res.body.data.messages.map((message) => message.id);
};

// ------------------------------------------------------------------ list

test("message list: the client never gets expert-only messages, the expert never client-only ones", async () => {
  const restore = quiet();
  try {
    assert.deepEqual(await listFor("client_1", "CLIENT"), ["m1", "m2", "m4"]);
    assert.deepEqual(await listFor("fl_1", "FREELANCER"), ["m1", "m3", "m4"]);
    assert.deepEqual(await listFor("pm_1", "PROJECT_MANAGER"), ["m1", "m2", "m3", "m4"]);
  } finally {
    restore();
  }
});

test("message list outside a project chat: staff see all, anyone else no scoped message", async () => {
  const restore = quiet();
  try {
    assert.deepEqual(await listFor("admin_1", "ADMIN", "support:general"), ["m1", "m2", "m3", "m4"]);
    assert.deepEqual(await listFor("someone", "CLIENT", "support:general"), ["m1", "m4"]);
  } finally {
    restore();
  }
});

// ------------------------------------------------------------------ notifications (unread badges)

const sendAs = async (sub, role, content) => {
  const state = setPrisma();
  await call(chat.addConversationMessage, {
    params: { id: "c1" },
    body: { content, senderName: "Project Manager" },
    user: { sub, role },
  });
  return { state, notified: globalThis.__chatScopeNotified.map((entry) => entry.userId).sort() };
};

test("a private message is announced to its party only (unread badges follow)", async () => {
  const restore = quiet();
  try {
    assert.deepEqual((await sendAs("pm_1", "PROJECT_MANAGER", "[SCOPE:CLIENT] Your invoice")).notified, ["client_1"]);
    assert.deepEqual((await sendAs("pm_1", "PROJECT_MANAGER", "[SCOPE:FREELANCER] Your payout")).notified, ["fl_1"]);
    assert.deepEqual((await sendAs("pm_1", "PROJECT_MANAGER", "Hello both")).notified, ["client_1", "fl_1"]);
    assert.deepEqual((await sendAs("client_1", "CLIENT", "Hi")).notified, ["fl_1", "pm_1"]);
  } finally {
    restore();
  }
});

test("recipient lookup with a scope keeps the PM and drops the other party", async () => {
  setPrisma();
  assert.deepEqual(await resolveProjectChatRecipientIds({ serviceKey: SERVICE, senderId: "pm_1", scope: "CLIENT" }), ["client_1"]);
  assert.deepEqual(await resolveProjectChatRecipientIds({ serviceKey: SERVICE, senderId: "client_1", scope: "FREELANCER" }), ["pm_1", "fl_1"]);
  assert.deepEqual(
    (await resolveProjectChatRecipientIds({ serviceKey: SERVICE, senderId: "fl_1", scope: "CLIENT" })).sort(),
    ["client_1", "pm_1"]
  );
});

// ------------------------------------------------------------------ live push

const fakeIo = () => {
  const sent = [];
  const roomApi = (rooms, excluded = []) => ({
    emit: (event, payload) => sent.push({ rooms, excluded, event, payload }),
    except: (room) => roomApi(rooms, [...excluded, room]),
  });
  return { sent, to: (room) => roomApi([room]) };
};

test("live push: a private message goes to that party's room and the staff room, never the whole room", async () => {
  const privacy = createChatContactPrivacy({ prisma: { user: { findMany: async () => [] } }, isEnabled: () => true });

  const forClient = fakeIo();
  await privacy.emitToConversation(forClient, "c1", MESSAGES[1]);
  assert.deepEqual(forClient.sent.map((entry) => entry.rooms[0]).sort(), ["c1:client", "c1:staff"]);

  const forExpert = fakeIo();
  await privacy.emitToConversation(forExpert, "c1", MESSAGES[2]);
  assert.deepEqual(forExpert.sent.map((entry) => entry.rooms[0]).sort(), ["c1:freelancer", "c1:staff"]);

  for (const message of [MESSAGES[0], MESSAGES[3]]) {
    const io = fakeIo();
    await privacy.emitToConversation(io, "c1", message);
    assert.deepEqual(io.sent.map((entry) => entry.rooms[0]), ["c1"]);
  }
});

test("live push: a private message with contact details still goes only to its party (hidden) and staff (original)", async () => {
  const privacy = createChatContactPrivacy({ prisma: { user: { findMany: async () => [] } }, isEnabled: () => true });
  const io = fakeIo();
  await privacy.emitToConversation(io, "c1", { ...MESSAGES[2], senderId: "someone", content: "[SCOPE:FREELANCER] call me on 9876543210" });
  const byRoom = Object.fromEntries(io.sent.map((entry) => [entry.rooms[0], entry.payload]));
  assert.deepEqual(Object.keys(byRoom).sort(), ["c1:freelancer", "c1:staff"]);
  assert.doesNotMatch(byRoom["c1:freelancer"].content, /9876543210/);
  assert.match(byRoom["c1:staff"].content, /9876543210/);
});

// ------------------------------------------------------------------ previews

test("client preview: the newest message the client may see (not an expert-only one)", async () => {
  const restore = quiet();
  try {
    setPrisma({ messages: [MESSAGES[0], MESSAGES[2]] }); // newest is expert-only
    const data = await getClientChatBootstrapData("client_1");
    assert.equal(data.conversations[0].lastMessage.id, "m1");
    assert.equal(data.conversations[0].previewText, "Hello from the client");
  } finally {
    restore();
  }
});

// ------------------------------------------------------------------ helpers

test("scope helpers", async () => {
  assert.equal(scope.readChatMessageScope("[SCOPE:CLIENT] x"), "CLIENT");
  assert.equal(scope.readChatMessageScope("  [scope:expert] x"), "FREELANCER");
  assert.equal(scope.readChatMessageScope("[SCOPE:BOTH] x"), "BOTH");
  assert.equal(scope.readChatMessageScope("hello [SCOPE:CLIENT]"), null);
  assert.equal(scope.readChatMessageScope(null), null);
  assert.equal(scope.privateChatScopeOf({ content: "[SCOPE:BOTH] x" }), null);

  assert.equal(await scope.resolveChatViewerSide({ userId: "client_1", project: PROJECT }), "CLIENT");
  assert.equal(await scope.resolveChatViewerSide({ userId: "fl_1", project: PROJECT }), "FREELANCER");
  assert.equal(await scope.resolveChatViewerSide({ userId: "pm_1", project: PROJECT }), "STAFF");
  assert.equal(await scope.resolveChatViewerSide({ userId: "x", project: null, viewerIsStaff: async () => true }), "STAFF");
  assert.equal(await scope.resolveChatViewerSide({ userId: "x", project: null, viewerIsStaff: async () => { throw new Error("db"); } }), null);

  assert.deepEqual(scope.filterChatMessagesForSide(MESSAGES, null).map((m) => m.id), ["m1", "m4"]);
  assert.equal(scope.pickLatestVisibleMessage([...MESSAGES].reverse(), "CLIENT").id, "m4");
  assert.equal(scope.partyRoomFor("c1", "FREELANCER"), "c1:freelancer");
});
