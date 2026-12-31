// Live chat sockets take the user from the login token, never from the ids the browser sends
// (lib/socket-identity.js, lib/socket.js). Part 1 checks the identity helper; part 2 runs the real
// lib/socket.js handlers against a fake socket.io server and socket.
// No database and no network: lib/prisma.js, lib/notification-util.js, lib/ai-pm-chat-hook.js and the
// socket.io package are replaced in-process (module.registerHooks).
import test from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import jwt from "jsonwebtoken";

const srcHref = new URL("../../", import.meta.url).href; // backend/src/

const FAKE_SOCKET_IO = `
export class Server {
  constructor(httpServer, options) {
    this.options = options;
    this.handlers = new Map();
    this.emitted = [];
    globalThis.__socketIdentityIo = this;
  }
  on(event, handler) { this.handlers.set(event, handler); return this; }
  use() { return this; }
  to(room) {
    const io = this;
    return {
      emit(event, payload) { io.emitted.push({ room, event, payload }); return true; },
      except(other) {
        return { emit(event, payload) { io.emitted.push({ room, except: other, event, payload }); return true; } };
      },
    };
  }
}`;

const STUBS = {
  "lib/prisma.js": `
    export const prisma = new Proxy({}, { get: (_t, key) => globalThis.__socketIdentityPrisma?.[key] });
    export const Prisma = { PrismaClientKnownRequestError: class PrismaClientKnownRequestError extends Error {} };
    export const prismaInitError = null;`,
  "lib/notification-util.js": `
    export const sendNotificationToUser = async (userId, payload) => { (globalThis.__socketIdentityNotified ||= []).push({ userId, payload }); return true; };
    export const sendNotificationToUsers = async () => true;`,
  "lib/ai-pm-chat-hook.js": `export const notifyAiPmOfChatMessage = () => {};`,
};
nodeModule.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "socket.io" && String(context.parentURL || "").endsWith("/lib/socket.js")) {
      return { url: `data:text/javascript,${encodeURIComponent(FAKE_SOCKET_IO)}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith(srcHref)) {
      const rel = url.slice(srcHref.length);
      if (STUBS[rel]) return { format: "module", source: STUBS[rel], shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const {
  createSocketChatAccess,
  createSocketIdentity,
  readSocketToken,
  SOCKET_IDENTITY_KIND,
} = await import(new URL("lib/socket-identity.js", srcHref).href);
const { verifyAccessToken } = await import(new URL("lib/access-token.js", srcHref).href);
const { env } = await import(new URL("config/env.js", srcHref).href);
const { initSocket } = await import(new URL("lib/socket.js", srcHref).href);

// The test's own secret (never the real one): lib/socket.js reads env.JWT_SECRET when it verifies.
const TEST_SECRET = "socket-identity-test-secret";
env.JWT_SECRET = TEST_SECRET;

const tokenFor = (userId, { secret = TEST_SECRET, expiresIn = "1h" } = {}) =>
  jwt.sign({ sub: userId, role: "CLIENT" }, secret, { expiresIn });
const expiredTokenFor = (userId) =>
  jwt.sign({ sub: userId, exp: Math.floor(Date.now() / 1000) - 60 }, TEST_SECRET);

const fakeLogger = () => {
  const lines = [];
  return { lines, warn: (...args) => lines.push(args.join(" ")), info: () => {}, log: () => {} };
};

// ---- part 1: the identity helper ---------------------------------------------------------------

const ACCOUNT_IDS = new Set(["client_1", "fl_1", "pm_1", "admin_1", "outsider_1"]);
const helperIdentity = (handshake, { isRegisteredUserId, logger = fakeLogger() } = {}) =>
  createSocketIdentity({
    handshake,
    verifyToken: (token) => verifyAccessToken(token, TEST_SECRET),
    isRegisteredUserId: isRegisteredUserId || ((id) => ACCOUNT_IDS.has(id)),
    logger,
  });

test("helper: a valid token wins over a spoofed query userId and event ids", async () => {
  const logger = fakeLogger();
  const identity = helperIdentity({ auth: { token: tokenFor("client_1") }, query: { userId: "fl_1" } }, { logger });
  assert.equal(identity.isVerified, true);
  assert.equal(identity.verifiedUserId, "client_1");
  assert.equal(await identity.resolve(), "client_1");
  assert.equal(await identity.resolve("pm_1"), "client_1");
  assert.equal(await identity.kind(), SOCKET_IDENTITY_KIND.USER);
  assert.equal(logger.lines.length, 1, "the mismatch is logged once per socket");
  assert.ok(!/client_1|fl_1|pm_1/.test(logger.lines[0]), "the log has no ids");
});

test("helper: the Authorization header is a fallback; auth.token comes first", async () => {
  assert.equal(readSocketToken({ auth: { token: "abc" }, headers: { authorization: "Bearer xyz" } }), "abc");
  assert.equal(readSocketToken({ auth: { token: "Bearer abc" } }), "abc");
  assert.equal(readSocketToken({ auth: {}, headers: { authorization: "Bearer xyz" } }), "xyz");
  assert.equal(readSocketToken({ auth: { token: "  " }, headers: { authorization: "Basic xyz" } }), null);
  assert.equal(readSocketToken({}), null);
  const identity = helperIdentity({ headers: { authorization: `Bearer ${tokenFor("fl_1")}` } });
  assert.equal(identity.verifiedUserId, "fl_1");
});

test("helper: an invalid or expired token plus a real account id claimed means anonymous", async () => {
  const lookups = [];
  const isRegisteredUserId = (id) => {
    lookups.push(id);
    return ACCOUNT_IDS.has(id);
  };
  for (const token of ["not-a-jwt", tokenFor("client_1", { secret: "someone-elses-secret" }), expiredTokenFor("client_1")]) {
    lookups.length = 0;
    const identity = helperIdentity({ auth: { token }, query: { userId: "client_1" } }, { isRegisteredUserId });
    assert.equal(identity.isVerified, false);
    assert.equal(identity.sentToken, true);
    assert.equal(await identity.resolve(), null);
    assert.equal(await identity.resolve("client_1"), null);
    assert.equal(await identity.kind(), SOCKET_IDENTITY_KIND.ANONYMOUS);
    assert.deepEqual(lookups, ["client_1"], "the account lookup runs once per socket");
  }
  // No token at all, an account id only in the event: anonymous too.
  const noToken = helperIdentity({ query: {} });
  assert.equal(await noToken.resolve("fl_1"), null);
});

test("helper: a guest id (not an account) still works without a token", async () => {
  const identity = helperIdentity({ query: { userId: "guest_5f2c" } });
  assert.equal(identity.isVerified, false);
  assert.equal(await identity.resolve(), "guest_5f2c");
  assert.equal(await identity.kind(), SOCKET_IDENTITY_KIND.GUEST);
  // The handshake's guest id comes first, as the handshake userId did before.
  assert.equal(await identity.resolve("guest_other"), "guest_5f2c");
  const eventOnly = helperIdentity({});
  assert.equal(await eventOnly.resolve("guest_from_event"), "guest_from_event");
  assert.equal(await eventOnly.resolve(), null);
  assert.equal(await eventOnly.resolve("undefined"), null);
});

test("helper: when the account lookup fails the claimed id is not believed", async () => {
  const identity = helperIdentity(
    { query: { userId: "guest_or_user" } },
    { isRegisteredUserId: async () => { throw new Error("db down"); } },
  );
  assert.equal(await identity.resolve(), null);
});

test("helper: member-only chats need a signed-in member; other chats stay open", async () => {
  const projectCalls = [];
  const assertAccess = createSocketChatAccess({
    ensureProjectChatAccess: async ({ serviceKey, userId }) => {
      projectCalls.push({ serviceKey, userId });
      if (userId !== "client_1") throw Object.assign(new Error("no"), { statusCode: 403 });
      return { id: "proj_1" };
    },
    parseProjectIdFromChatService: (service) => (service.split(":").length >= 4 ? service.split(":")[1] : null),
    isStaffUserId: async (id) => id === "admin_1",
  });
  const user = helperIdentity({ auth: { token: tokenFor("client_1") } });
  const outsider = helperIdentity({ auth: { token: tokenFor("outsider_1") } });
  const admin = helperIdentity({ auth: { token: tokenFor("admin_1") } });
  const guest = helperIdentity({ query: { userId: "guest_1" } });

  assert.equal(await assertAccess({ service: "Project Chat", identity: guest, requesterId: "guest_1" }), null);
  assert.equal(await assertAccess({ service: null, identity: guest, requesterId: null }), null);
  await assert.rejects(assertAccess({ service: "CHAT:proj_1:client_1:fl_1", identity: guest, requesterId: "guest_1" }), { statusCode: 401 });
  assert.deepEqual(await assertAccess({ service: "CHAT:proj_1:client_1:fl_1", identity: user, requesterId: "client_1" }), { id: "proj_1" });
  assert.deepEqual(projectCalls, [{ serviceKey: "CHAT:proj_1:client_1:fl_1", userId: "client_1" }]);
  // Old "CHAT:<a>:<b>" chats: one of the two people, or staff.
  assert.equal(await assertAccess({ service: "CHAT:client_1:fl_1", identity: user, requesterId: "client_1" }), null);
  assert.equal(await assertAccess({ service: "CHAT:client_1:fl_1", identity: admin, requesterId: "admin_1" }), null);
  await assert.rejects(assertAccess({ service: "CHAT:client_1:fl_1", identity: outsider, requesterId: "outsider_1" }), { statusCode: 403 });
  await assert.rejects(assertAccess({ service: "CHAT:client_1:fl_1", identity: guest, requesterId: "client_1" }), { statusCode: 401 });
});

// ---- part 2: lib/socket.js with a fake server, socket and database -------------------------------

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
// A project without a PM: ensureProjectChatAccess alone would let a null user through (null === null).
const PROJECT_NO_PM = { ...PROJECT, id: "proj_2", managerId: null };
const SERVICE_NO_PM = "CHAT:proj_2:client_1:fl_1";
const USERS = {
  client_1: { id: "client_1", role: "CLIENT", roles: ["CLIENT"] },
  fl_1: { id: "fl_1", role: "FREELANCER", roles: ["FREELANCER"] },
  pm_1: { id: "pm_1", role: "PROJECT_MANAGER", roles: ["PROJECT_MANAGER"] },
  outsider_1: { id: "outsider_1", role: "CLIENT", roles: ["CLIENT"] },
};
const at = (minute) => new Date(Date.UTC(2026, 11, 30, 10, minute));
const HISTORY = [
  { id: "m1", conversationId: "conv_project", content: "Hello all", role: "user", senderId: "pm_1", senderRole: "PROJECT_MANAGER", senderName: "PM", readAt: null, attachment: null, deleted: false, createdAt: at(1) },
  { id: "m2", conversationId: "conv_project", content: "[SCOPE:FREELANCER] Expert only", role: "user", senderId: "pm_1", senderRole: "PROJECT_MANAGER", senderName: "PM", readAt: null, attachment: null, deleted: false, createdAt: at(2) },
];

const makeDb = () => {
  const conversations = new Map([
    ["conv_project", { id: "conv_project", service: SERVICE, projectTitle: "Moliko", createdById: "client_1" }],
    ["conv_no_pm", { id: "conv_no_pm", service: SERVICE_NO_PM, projectTitle: "No PM", createdById: "client_1" }],
    ["conv_open", { id: "conv_open", service: "Website help", projectTitle: null, createdById: null }],
  ]);
  const db = {
    conversations,
    createdConversations: [],
    createdMessages: [],
    updateManyCalls: [],
    user: {
      findUnique: async ({ where }) => (USERS[where.id] ? { id: where.id } : null),
      findMany: async ({ where }) => (where?.id?.in || []).map((id) => USERS[id]).filter(Boolean),
    },
    project: {
      findUnique: async ({ where }) => ({ proj_1: PROJECT, proj_2: PROJECT_NO_PM })[where.id] || null,
    },
    chatConversation: {
      findUnique: async ({ where }) => conversations.get(where.id) || null,
      findFirst: async ({ where }) => [...conversations.values()].find((c) => c.service === where.service) || null,
      create: async ({ data }) => {
        const conversation = { id: `conv_new_${db.createdConversations.length + 1}`, ...data };
        conversations.set(conversation.id, conversation);
        db.createdConversations.push(conversation);
        return conversation;
      },
      update: async ({ where, data }) => Object.assign(conversations.get(where.id), data),
    },
    chatMessage: {
      findMany: async () => HISTORY,
      updateMany: async (args) => {
        db.updateManyCalls.push(args);
        return { count: 1 };
      },
      create: async ({ data }) => {
        const message = { id: `msg_${db.createdMessages.length + 1}`, readAt: null, deleted: false, createdAt: new Date(), ...data };
        db.createdMessages.push(message);
        return message;
      },
    },
  };
  return db;
};

const flush = () => new Promise((resolve) => setImmediate(resolve));

let io = null;
let socketCount = 0;
let logs = [];
let restoreConsole = null;
let workDir = null;
let previousCwd = null;

test.before(() => {
  // chat:join / chat:message failures append to "<cwd>/socket-errors.log": keep that out of the repo.
  previousCwd = process.cwd();
  workDir = mkdtempSync(path.join(tmpdir(), "socket-identity-"));
  process.chdir(workDir);
  const original = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  const capture = (...args) => logs.push(args.map((a) => (a instanceof Error ? a.message : typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  console.log = capture;
  console.warn = capture;
  console.error = capture;
  console.info = capture;
  restoreConsole = () => Object.assign(console, original);
  initSocket({});
  io = globalThis.__socketIdentityIo;
});

test.after(() => {
  restoreConsole?.();
  process.chdir(previousCwd);
  try {
    rmSync(workDir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

const connect = async ({ auth = {}, query = {}, headers = {} } = {}) => {
  socketCount += 1;
  const id = `sock_${socketCount}`;
  const handlers = new Map();
  const socket = {
    id,
    connected: true,
    data: {},
    handshake: { auth, query, headers },
    rooms: new Set([id]),
    emitted: [],
    toEmitted: [],
    join(room) { this.rooms.add(room); },
    leave(room) { this.rooms.delete(room); },
    on(event, handler) { handlers.set(event, handler); },
    emit(event, payload) { this.emitted.push({ event, payload }); },
    to(room) { return { emit: (event, payload) => socket.toEmitted.push({ room, event, payload }) }; },
    trigger: async (event, payload) => handlers.get(event)?.(payload),
    events: (event) => socket.emitted.filter((entry) => entry.event === event).map((entry) => entry.payload),
  };
  io.handlers.get("connection")(socket);
  await flush();
  return socket;
};

const freshState = () => {
  const db = makeDb();
  globalThis.__socketIdentityPrisma = db;
  globalThis.__socketIdentityNotified = [];
  io.emitted.length = 0;
  logs = [];
  return db;
};

test("socket: a valid token wins over a spoofed query userId (notification room)", async () => {
  freshState();
  const socket = await connect({ auth: { token: tokenFor("client_1") }, query: { userId: "fl_1" } });
  assert.ok(socket.rooms.has("user:client_1"));
  assert.ok(!socket.rooms.has("user:fl_1"));
});

test("socket: an invalid token plus a real user id claimed means anonymous", async () => {
  const db = freshState();
  const socket = await connect({ auth: { token: "forged.token.value" }, query: { userId: "client_1" } });
  assert.ok(![...socket.rooms].some((room) => room.startsWith("user:")), "no personal room");

  await socket.trigger("chat:join", { conversationId: "conv_project", service: SERVICE, senderId: "client_1" });
  assert.equal(socket.events("chat:joined").length, 0);
  assert.equal(socket.events("chat:history").length, 0);
  assert.equal(socket.events("chat:error").length, 1);
  assert.ok(!socket.rooms.has("conv_project"));

  // A new member-only key is refused before a conversation row is created.
  await socket.trigger("chat:join", { service: "CHAT:proj_1:client_1:fl_9", senderId: "client_1" });
  assert.equal(db.createdConversations.length, 0);

  await socket.trigger("chat:read", { conversationId: "conv_project", userId: "client_1" });
  assert.equal(db.updateManyCalls.length, 0);

  await socket.trigger("chat:message", { conversationId: "conv_project", service: SERVICE, content: "hi", senderId: "client_1" });
  assert.equal(db.createdMessages.length, 0);
});

test("socket: an anonymous socket cannot open a project chat that has no PM", async () => {
  freshState();
  const socket = await connect();
  await socket.trigger("chat:join", { conversationId: "conv_no_pm", service: SERVICE_NO_PM });
  assert.equal(socket.events("chat:joined").length, 0);
  assert.ok(!socket.rooms.has("conv_no_pm"));
});

test("socket: a guest id still works for open chats, as before", async () => {
  freshState();
  const socket = await connect({ query: { userId: "guest_7a1" } });
  assert.ok(socket.rooms.has("user:guest_7a1"), "a guest keeps its room");

  await socket.trigger("chat:join", { conversationId: "conv_open", service: "Website help", includeHistory: false });
  assert.deepEqual(socket.events("chat:joined"), [{ conversationId: "conv_open" }]);
  assert.ok(socket.rooms.has("conv_open"));
  const presence = io.emitted.filter((entry) => entry.event === "chat:presence" && entry.room === "conv_open");
  assert.deepEqual(presence.at(-1).payload.online, ["guest_7a1"]);

  // A guest is never a member of a project chat.
  await socket.trigger("chat:join", { conversationId: "conv_project", service: SERVICE, senderId: "guest_7a1" });
  assert.ok(!socket.rooms.has("conv_project"));
});

test("socket: a spoofed chat:join senderId is ignored when the socket is verified", async () => {
  freshState();
  const socket = await connect({ auth: { token: tokenFor("client_1") } });
  await socket.trigger("chat:join", { conversationId: "conv_project", service: SERVICE, senderId: "fl_1" });

  assert.deepEqual(socket.events("chat:joined"), [{ conversationId: "conv_project" }]);
  assert.ok(socket.rooms.has("conv_project:client"), "joins the client's side room");
  assert.ok(!socket.rooms.has("conv_project:freelancer"), "not the expert's");
  const [history] = socket.events("chat:history");
  assert.deepEqual(history.map((m) => m.id), ["m1"], "the expert-only message stays hidden");
  const presence = io.emitted.filter((entry) => entry.event === "chat:presence" && entry.room === "conv_project");
  assert.deepEqual(presence.at(-1).payload.online, ["client_1"]);
  assert.ok(logs.some((line) => line.includes("another user id")), "the mismatch is logged");
  assert.ok(!logs.some((line) => /client_1|fl_1/.test(line)), "logs carry no user ids");

  // A signed-in outsider cannot borrow a member's id.
  const outsider = await connect({ auth: { token: tokenFor("outsider_1") } });
  await outsider.trigger("chat:join", { conversationId: "conv_project", service: SERVICE, senderId: "client_1" });
  assert.equal(outsider.events("chat:joined").length, 0);
  assert.ok(!outsider.rooms.has("conv_project"));
});

test("socket: chat:read uses the verified id", async () => {
  const db = freshState();
  const socket = await connect({ auth: { token: tokenFor("client_1") } });
  // Before the join finished (the client page can send both at once): checked on its own.
  await socket.trigger("chat:read", { conversationId: "conv_project", userId: "fl_1" });
  assert.equal(db.updateManyCalls.length, 1);
  assert.deepEqual(db.updateManyCalls[0].where, { conversationId: "conv_project", senderId: { not: "client_1" }, readAt: null });
  const receipt = io.emitted.find((entry) => entry.event === "chat:read_receipt");
  assert.equal(receipt.room, "conv_project");
  assert.equal(receipt.payload.readerId, "client_1");

  // A signed-in outsider cannot mark someone else's chat read.
  const outsider = await connect({ auth: { token: tokenFor("outsider_1") } });
  await outsider.trigger("chat:read", { conversationId: "conv_project", userId: "client_1" });
  assert.equal(db.updateManyCalls.length, 1);
});

test("socket: chat:message stores the verified sender, not the claimed one", async () => {
  const db = freshState();
  const socket = await connect({ auth: { token: tokenFor("client_1") } });
  await socket.trigger("chat:message", {
    conversationId: "conv_project",
    service: SERVICE,
    content: "Status please",
    senderId: "fl_1",
    senderRole: "CLIENT",
    senderName: "Client",
  });
  assert.equal(db.createdMessages.length, 1);
  assert.equal(db.createdMessages[0].senderId, "client_1");
  const notified = globalThis.__socketIdentityNotified.map((entry) => entry.userId).sort();
  assert.deepEqual(notified, ["fl_1", "pm_1"]);
  assert.ok(globalThis.__socketIdentityNotified.every((entry) => entry.payload.data.senderId === "client_1"));
});

test("socket: chat:typing carries the verified id and only reaches joined chats", async () => {
  freshState();
  const socket = await connect({ auth: { token: tokenFor("client_1") } });
  await socket.trigger("chat:typing", { conversationId: "conv_project", typing: true, userId: "fl_1" });
  assert.equal(socket.toEmitted.length, 0, "not joined yet: dropped");

  await socket.trigger("chat:join", { conversationId: "conv_project", service: SERVICE, includeHistory: false });
  await socket.trigger("chat:typing", { conversationId: "conv_project", typing: true, userId: "fl_1", userName: "C" });
  assert.deepEqual(socket.toEmitted, [
    { room: "conv_project", event: "chat:typing", payload: { conversationId: "conv_project", typing: true, userId: "client_1", userName: "C" } },
  ]);
});

test("socket: missing or odd payloads do not throw", async () => {
  freshState();
  const socket = await connect({ auth: { token: tokenFor("client_1") } });
  for (const event of ["chat:join", "chat:read", "chat:message", "chat:typing", "chat:leave"]) {
    for (const payload of [undefined, null, "text", 42]) {
      await assert.doesNotReject(async () => socket.trigger(event, payload));
    }
  }
});
