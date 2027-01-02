import test, { afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  __resetPmModuleDepsForTests,
  __setPmModuleDepsForTests,
  listPmConversations,
  listPmUsers,
  searchPmFreelancers,
  sendPmProjectMessage,
} from "../pm.module.controller.js";

/** Runs an Express handler (asyncHandler) and resolves with { statusCode, body }. */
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
  pm1: { id: "pm1", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE" },
  pm2: { id: "pm2", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE" },
  admin1: { id: "admin1", role: "ADMIN", roles: [], status: "ACTIVE" },
};

afterEach(() => {
  __resetPmModuleDepsForTests();
});

// ---------------------------------------------------------------- scoped project messages

const messageWorld = ({ managerId = "pm1", freelancerId = "exp1" } = {}) => {
  const state = { messages: [], notifyCalls: [] };
  const db = {
    user: { findUnique: async ({ where }) => USERS[where.id] || null },
    project: {
      findUnique: async () => ({
        id: "p1",
        title: "Shop website",
        ownerId: "client1",
        managerId,
        owner: { id: "client1" },
        proposals: freelancerId ? [{ freelancerId, status: "ACCEPTED" }] : [],
      }),
    },
    chatConversation: {
      findFirst: async () => ({ id: "conv1", service: "CHAT:p1:client1:exp1" }),
      create: async ({ data }) => ({ id: "conv-new", ...data }),
      update: async () => ({}),
    },
    chatMessage: {
      create: async ({ data }) => {
        const row = { id: `msg${state.messages.length + 1}`, createdAt: new Date(), ...data };
        state.messages.push(row);
        return row;
      },
    },
  };
  const sendNotificationToUser = async (userId, payload) => {
    state.notifyCalls.push({ userId, payload });
    return true;
  };
  __setPmModuleDepsForTests({ prisma: db, sendNotificationToUser });
  return state;
};

const send = (body, userId = "pm1") =>
  invoke(sendPmProjectMessage, { user: { id: userId }, params: { id: "p1" }, body });

test("scoped message: a client-only message is stored with its tag and only the client is told", async () => {
  const state = messageWorld();
  const res = await send({ content: "[SCOPE:CLIENT] Your invoice is ready" });
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.data.scope, "CLIENT");
  // Same tag the expert chat hides (FreelancerChat.jsx filters "[SCOPE:CLIENT]").
  assert.equal(state.messages[0].content, "[SCOPE:CLIENT] Your invoice is ready");
  assert.deepEqual(state.notifyCalls.map((call) => call.userId), ["client1"]);
  assert.equal(state.notifyCalls[0].payload.message, "Project Manager: Your invoice is ready");
  assert.equal(state.notifyCalls[0].payload.audience, "client");
});

test("scoped message: a scope field works too, and an expert-only message reaches only the expert", async () => {
  const state = messageWorld();
  const res = await send({ content: "Please push the fix today", scope: "freelancer" });
  assert.equal(res.statusCode, 201);
  // Same tag the client chat hides (ChatArea.jsx filters "[SCOPE:FREELANCER]").
  assert.equal(state.messages[0].content, "[SCOPE:FREELANCER] Please push the fix today");
  assert.deepEqual(state.notifyCalls.map((call) => call.userId), ["exp1"]);
  assert.doesNotMatch(state.notifyCalls[0].payload.message, /SCOPE/);
});

test("scoped message: everyone / no scope tells both; bad or clashing scopes are 400", async () => {
  let state = messageWorld();
  let res = await send({ content: "[SCOPE:BOTH] Weekly update" });
  assert.equal(res.statusCode, 201);
  assert.deepEqual(state.notifyCalls.map((call) => call.userId).sort(), ["client1", "exp1"]);

  state = messageWorld();
  res = await send({ content: "Plain message" });
  assert.equal(res.statusCode, 201);
  assert.equal(state.messages[0].content, "Plain message");
  assert.equal(state.notifyCalls.length, 2);

  for (const body of [
    { content: "[SCOPE:CLIENT] hi", scope: "FREELANCER" },
    { content: "[SCOPE:NOBODY] hi" },
    { content: "hi", scope: "managers" },
    { content: "[SCOPE:CLIENT]   " },
  ]) {
    state = messageWorld();
    res = await send(body);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(state.messages.length, 0);
    assert.equal(state.notifyCalls.length, 0);
  }

  state = messageWorld({ freelancerId: null });
  res = await send({ content: "hi", scope: "FREELANCER" });
  assert.equal(res.statusCode, 400);
});

test("project messages: another PM gets 403; an admin may write on any project", async () => {
  let state = messageWorld({ managerId: "pm2" });
  let res = await send({ content: "hello" }, "pm1");
  assert.equal(res.statusCode, 403);
  assert.equal(state.messages.length, 0);

  state = messageWorld({ managerId: "pm2" });
  res = await send({ content: "hello" }, "admin1");
  assert.equal(res.statusCode, 201);
  assert.equal(state.messages.length, 1);
});

// ---------------------------------------------------------------- GET /pm/users

const usersWorld = (rows) => {
  const state = { queries: [] };
  const db = {
    user: {
      findMany: async (args) => {
        state.queries.push(args);
        return rows;
      },
    },
  };
  __setPmModuleDepsForTests({ prisma: db });
  return state;
};

test("/pm/users returns id, name, email, avatar and role only: never phone, password or tokens", async () => {
  const state = usersWorld([
    {
      id: "c1",
      fullName: "Asha Client",
      email: "asha@example.com",
      avatar: null,
      phoneNumber: "+910000000000",
      phone: "+910000000000",
      passwordHash: "hash",
      fcmToken: "token",
    },
  ]);
  const res = await invoke(listPmUsers, { user: { id: "pm1" }, query: { role: "client", q: "ash" } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data, [
    { id: "c1", fullName: "Asha Client", email: "asha@example.com", avatar: null, role: "CLIENT" },
  ]);

  const query = state.queries[0];
  assert.deepEqual(Object.keys(query.select).sort(), ["avatar", "email", "fullName", "id"]);
  assert.deepEqual(query.where.AND[0], { role: "CLIENT", status: "ACTIVE" });
  assert.deepEqual(query.where.AND[1], {
    OR: [
      { fullName: { contains: "ash", mode: "insensitive" } },
      { email: { contains: "ash", mode: "insensitive" } },
    ],
  });
  assert.equal(query.take, 20);
});

test("/pm/users: experts are approved and active only; limit is at most 50; role is required", async () => {
  let state = usersWorld([]);
  let res = await invoke(listPmUsers, { user: { id: "pm1" }, query: { role: "FREELANCER", limit: "500" } });
  assert.equal(res.statusCode, 200);
  assert.equal(state.queries[0].take, 50);
  assert.deepEqual(state.queries[0].where.AND[0], {
    OR: [{ role: "FREELANCER" }, { roles: { has: "FREELANCER" } }],
    status: "ACTIVE",
    onboardingComplete: true,
  });

  state = usersWorld([]);
  res = await invoke(listPmUsers, { user: { id: "pm1" }, query: { role: "PROJECT_MANAGER" } });
  assert.deepEqual(state.queries[0].where.AND, [{ role: "PROJECT_MANAGER", status: "ACTIVE" }]);

  for (const role of [undefined, "ADMIN", "anything"]) {
    state = usersWorld([]);
    res = await invoke(listPmUsers, { user: { id: "pm1" }, query: { role } });
    assert.equal(res.statusCode, 400);
    assert.equal(state.queries.length, 0);
  }
});

// ---------------------------------------------------------------- GET /pm/conversations

const AI_NAME = "Catalance AI PM";
const CHAT_USERS = {
  ...USERS,
  pm1: { ...USERS.pm1, fullName: "Priya Shah" },
  admin1: { ...USERS.admin1, fullName: "Asha Admin" },
};
const at = (iso) => new Date(iso);

const defaultProjects = () => [
  {
    id: "pA",
    title: "Old project",
    status: "COMPLETED",
    ownerId: "c1",
    managerId: "pm1",
    updatedAt: at("2026-12-01T10:00:00Z"),
    owner: { id: "c1", fullName: "Asha", avatar: null },
    proposals: [{ id: "x1", status: "ACCEPTED", freelancerId: "e1", freelancer: { id: "e1", fullName: "Ravi", avatar: "a.png" } }],
  },
  {
    id: "pB",
    title: "New project",
    status: "IN_PROGRESS",
    ownerId: "c2",
    managerId: "pm1",
    updatedAt: at("2026-12-20T10:00:00Z"),
    owner: { id: "c2", fullName: "Bina", avatar: null },
    proposals: [],
  },
];

// Legacy client↔expert chat for pA (no project chat), project chat for pB.
const defaultConversations = () => [
  { id: "convA", service: "CHAT:c1:e1", updatedAt: at("2026-12-25T10:00:00Z") },
  { id: "convB", service: "project:pB", updatedAt: at("2026-12-21T10:00:00Z") },
];

const defaultMessages = () => [
  { id: "a1", conversationId: "convA", senderId: "pm1", senderName: "Project Manager", senderRole: "PROJECT_MANAGER", content: "[SCOPE:CLIENT] done", createdAt: at("2026-12-25T10:00:00Z"), readAt: null },
  { id: "b1", conversationId: "convB", senderId: "c2", senderName: "Bina", senderRole: "CLIENT", content: "first", createdAt: at("2026-12-21T08:00:00Z"), readAt: null },
  { id: "b2", conversationId: "convB", senderId: "c2", senderName: "Bina", senderRole: "CLIENT", content: "second", createdAt: at("2026-12-21T09:00:00Z"), readAt: null },
  { id: "b3", conversationId: "convB", senderId: "c2", senderName: "Bina", senderRole: "CLIENT", content: "hi", createdAt: at("2026-12-21T10:00:00Z"), readAt: null },
];

const valueAt = (row, key) => row[key];
const cmp = (value, condition) => {
  if (condition === null) return value === null || value === undefined;
  if (condition instanceof Date || typeof condition !== "object") return String(value) === String(condition);
  if (condition.in) return condition.in.map(String).includes(String(value));
  if (condition.notIn) return !condition.notIn.map(String).includes(String(value));
  if (condition.not !== undefined) return String(value) !== String(condition.not);
  if (condition.gt) return new Date(value).getTime() > new Date(condition.gt).getTime();
  if (condition.startsWith) return String(value || "").startsWith(condition.startsWith);
  return true;
};
/** The small part of Prisma's where the conversation list uses. */
const matchWhere = (row, where = {}) =>
  Object.entries(where || {}).every(([key, condition]) => {
    if (key === "OR") return condition.some((part) => matchWhere(row, part));
    if (key === "NOT") return !condition.some((part) => matchWhere(row, part));
    if (["owner", "proposals"].includes(key)) return true; // search: not used by these tests
    return cmp(valueAt(row, key), condition);
  });

const conversationsWorld = ({
  projects = defaultProjects(),
  conversations = defaultConversations(),
  messages = defaultMessages(),
  aiRows = [],
  health = {}, // round 7 (S1): { [projectId]: health } the fake project health answers with
} = {}) => {
  const state = { projectQueries: [], conversationQueries: [], unreadQueries: [], groupQueries: [], aiQueries: [], healthQueries: [] };
  const latestOf = (conversationId) =>
    messages
      .filter((message) => message.conversationId === conversationId)
      .sort((left, right) => right.createdAt - left.createdAt)
      .slice(0, 1);
  const db = {
    user: {
      findUnique: async ({ where }) => CHAT_USERS[where.id] || null,
      findMany: async ({ where }) => where.id.in.map((id) => CHAT_USERS[id]).filter(Boolean),
    },
    project: {
      findMany: async (args) => {
        state.projectQueries.push(args);
        const { OR, ...rest } = args.where || {};
        return projects.filter((project) => matchWhere(project, rest));
      },
    },
    chatConversation: {
      findMany: async (args) => {
        state.conversationQueries.push(args);
        return conversations
          .filter((conversation) => matchWhere(conversation, args.where))
          .map((conversation) => ({ ...conversation, messages: latestOf(conversation.id) }));
      },
    },
    chatMessage: {
      groupBy: async (args) => {
        if (args._count) state.unreadQueries.push(args);
        else state.groupQueries.push(args);
        const groups = new Map();
        for (const message of messages.filter((row) => matchWhere(row, args.where))) {
          const key = args.by.map((field) => message[field]).join("|");
          const group = groups.get(key) || { rows: [], keys: Object.fromEntries(args.by.map((field) => [field, message[field]])) };
          group.rows.push(message);
          groups.set(key, group);
        }
        return [...groups.values()].map(({ rows, keys }) => ({
          ...keys,
          ...(args._count ? { _count: { _all: rows.length } } : {}),
          ...(args._max ? { _max: { createdAt: new Date(Math.max(...rows.map((row) => row.createdAt.getTime()))) } } : {}),
          ...(args._min ? { _min: { createdAt: new Date(Math.min(...rows.map((row) => row.createdAt.getTime()))) } } : {}),
        }));
      },
    },
    aiPmProject: {
      findMany: async (args) => {
        state.aiQueries.push(args);
        return aiRows
          .filter((row) => args.where.projectId.in.includes(row.projectId))
          .map((row) => ({ ...row, escalations: (row.escalations || []).filter((entry) => entry.status === "OPEN") }));
      },
    },
  };
  // A fresh fake per world, so no cached answer leaks from one test to the next.
  const loadHealth = async (_db, scope) => {
    state.healthQueries.push(scope);
    return (scope.projectIds || []).filter((id) => health[id]).map((id) => ({ project: { id }, health: health[id] }));
  };
  __setPmModuleDepsForTests({ prisma: db, loadHealth });
  return state;
};

const listChats = (query = {}, userId = "pm1") => invoke(listPmConversations, { user: { id: userId }, query });

test("/pm/conversations: a PM gets their own projects, an admin (the lead PM) every project; active by default", async () => {
  let state = conversationsWorld();
  let res = await listChats({});
  assert.equal(res.statusCode, 200);
  assert.equal(state.projectQueries[0].where.managerId, "pm1");
  // Finished projects are not read; paused ones are (the attention counts cover them), then dropped from "active".
  assert.deepEqual(state.projectQueries[0].where.status, { not: "COMPLETED" });
  assert.deepEqual(res.body.data.map((row) => row.projectId), ["pB"]);

  state = conversationsWorld();
  res = await listChats({ filter: "all", q: "ravi" });
  assert.equal(state.projectQueries[0].where.status, undefined);
  assert.ok(Array.isArray(state.projectQueries[0].where.OR));

  state = conversationsWorld();
  res = await listChats({ filter: "all" }, "admin1");
  assert.equal(res.statusCode, 200);
  assert.equal(state.projectQueries[0].where.managerId, undefined);

  state = conversationsWorld();
  res = await listChats({ filter: "archived" });
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /no_reply/);
});

test("/pm/conversations: rows carry people, last message with its author, unread count, newest activity first", async () => {
  const state = conversationsWorld();
  const res = await listChats({ filter: "all", limit: "999" });
  assert.equal(res.statusCode, 200);
  assert.equal(state.projectQueries[0].take >= 200, true);
  // Unread excludes the PM's own messages.
  assert.deepEqual(state.unreadQueries[0].where.NOT, [{ senderId: "pm1" }, { senderRole: "PROJECT_MANAGER" }]);

  const [first, second] = res.body.data;
  assert.equal(first.projectId, "pA"); // last message on 25 Dec beats pB's 21 Dec
  assert.deepEqual(first.client, { id: "c1", fullName: "Asha", avatar: null });
  assert.deepEqual(first.freelancer, { id: "e1", fullName: "Ravi", avatar: "a.png" });
  assert.equal(first.lastMessage.senderRole, "PROJECT_MANAGER");
  assert.equal(first.lastMessage.senderKind, "PM");
  assert.equal(first.lastMessage.senderLabel, "Project manager (Priya Shah)");
  assert.equal(first.lastMessage.isMine, true);
  assert.equal(first.updatedAt, "2026-12-25T10:00:00.000Z");
  assert.equal(first.unreadCount, 0);
  assert.equal(first.needsReply, false);
  assert.equal(first.waitingSince, null);

  assert.equal(second.projectId, "pB");
  assert.equal(second.freelancer, null);
  assert.equal(second.unreadCount, 3);
  assert.equal(second.status, "IN_PROGRESS");
  assert.equal(second.lastMessage.senderKind, "CLIENT");
  assert.equal(second.lastMessage.senderLabel, "Client");
  assert.deepEqual(Object.keys(second).sort(), [
    "aiNeedsHelp",
    "client",
    "clientUnhappy",
    "freelancer",
    "lastMessage",
    "needsReply",
    "noReply",
    "noReplyFrom",
    "projectId",
    "quietDays",
    "status",
    "title",
    "unreadCount",
    "updatedAt",
    "waitingSince",
  ]);
  assert.deepEqual(Object.keys(res.body.counts).sort(), ["ai_needs_help", "client_unhappy", "needs_reply", "no_reply", "unread"]);

  conversationsWorld();
  const limited = await listChats({ filter: "all", limit: "1" });
  assert.equal(limited.body.data.length, 1);
});

// Three running projects and one finished: pW (client waiting since 2 messages ago), pX (the AI wrote last,
// open QUALITY decision), pY (expert waiting, older), pF (finished, client waiting: never counted).
const attentionWorld = (health = {}) => {
  const project = (id, status, ownerId, expertId, updatedAt) => ({
    id,
    title: `Project ${id}`,
    status,
    ownerId,
    managerId: "pm1",
    updatedAt: at(updatedAt),
    owner: { id: ownerId, fullName: `Client ${ownerId}`, avatar: null },
    proposals: [{ id: `pr-${id}`, status: "ACCEPTED", freelancerId: expertId, freelancer: { id: expertId, fullName: `Expert ${expertId}`, avatar: null } }],
  });
  const message = (id, conversationId, senderId, senderName, senderRole, createdAt, readAt = null) => ({
    id,
    conversationId,
    senderId,
    senderName,
    senderRole,
    content: `${id} text`,
    createdAt: at(createdAt),
    readAt,
  });
  const read = at("2026-12-30T00:00:00Z");
  return conversationsWorld({
    projects: [
      project("pW", "IN_PROGRESS", "cW", "eW", "2026-12-01T00:00:00Z"),
      project("pX", "IN_PROGRESS", "cX", "eX", "2026-12-01T00:00:00Z"),
      project("pY", "PAUSED", "cY", "eY", "2026-12-01T00:00:00Z"),
      project("pF", "COMPLETED", "cF", "eF", "2026-12-01T00:00:00Z"),
    ],
    conversations: [
      { id: "cvW", service: "CHAT:pW:cW:eW" },
      { id: "cvX", service: "CHAT:pX:cX:eX" },
      { id: "cvY", service: "CHAT:pY:cY:eY" },
      { id: "cvF", service: "CHAT:pF:cF:eF" },
    ],
    messages: [
      message("w1", "cvW", "cW", "Client W", "CLIENT", "2026-12-30T08:00:00Z", read),
      message("w2", "cvW", "pm1", AI_NAME, "PROJECT_MANAGER", "2026-12-30T09:00:00Z", read),
      message("w3", "cvW", "cW", "Client W", "CLIENT", "2026-12-30T10:00:00Z"),
      message("w4", "cvW", "eW", "Expert W", "FREELANCER", "2026-12-30T11:00:00Z"),
      message("x1", "cvX", "cX", "Client X", "CLIENT", "2026-12-30T08:00:00Z", read),
      message("x2", "cvX", "pm1", AI_NAME, "PROJECT_MANAGER", "2026-12-30T12:00:00Z"),
      message("y1", "cvY", "eY", "Expert Y", "FREELANCER", "2026-12-29T07:00:00Z", read),
      message("f1", "cvF", "cF", "Client F", "CLIENT", "2026-12-01T07:00:00Z"),
    ],
    aiRows: [
      { projectId: "pX", humanPmId: "pm1", escalations: [{ type: "QUALITY", status: "OPEN" }, { type: "MONEY", status: "RESOLVED" }] },
      { projectId: "pY", humanPmId: "pm1", escalations: [{ type: "UNCLEAR", status: "OPEN" }] },
      { projectId: "pF", humanPmId: "pm1", escalations: [{ type: "QUALITY", status: "OPEN" }] },
    ],
    health,
  });
};

test("/pm/conversations: no reply, client unhappy, AI needs help and unread, with counts", async () => {
  attentionWorld();
  let res = await listChats({ filter: "all" });
  assert.equal(res.statusCode, 200);
  const byId = Object.fromEntries(res.body.data.map((row) => [row.projectId, row]));

  // pW: the expert wrote last; the client was already waiting since 10:00 (after the AI's 09:00 reply).
  assert.equal(byId.pW.needsReply, true);
  assert.equal(byId.pW.waitingSince, "2026-12-30T10:00:00.000Z");
  assert.equal(byId.pW.lastMessage.senderKind, "EXPERT");
  // pX: the AI wrote last, so nobody waits; its open QUALITY decision means the client is unhappy.
  assert.equal(byId.pX.needsReply, false);
  assert.equal(byId.pX.lastMessage.senderKind, "AI");
  assert.equal(byId.pX.lastMessage.senderLabel, "AI project manager");
  assert.equal(byId.pX.lastMessage.isMine, false);
  assert.equal(byId.pX.clientUnhappy, true);
  assert.equal(byId.pX.aiNeedsHelp, true);
  // pY: paused, the expert has waited since 29 Dec; an open decision that is not about the client.
  assert.equal(byId.pY.needsReply, true);
  assert.equal(byId.pY.waitingSince, "2026-12-29T07:00:00.000Z");
  assert.equal(byId.pY.clientUnhappy, false);
  assert.equal(byId.pY.aiNeedsHelp, true);
  // Finished projects show their flags in "All" but are never counted.
  assert.equal(byId.pF.needsReply, true);
  // round 7 (S1): "needs_reply" is the old "the client or the expert wrote last"; "no_reply" is Home's rule
  // (no project health here: nobody has gone quiet).
  assert.deepEqual(res.body.counts, { no_reply: 0, needs_reply: 2, client_unhappy: 1, ai_needs_help: 2, unread: 1 });

  attentionWorld();
  res = await listChats({ filter: "needs_reply" });
  // Longest wait first.
  assert.deepEqual(res.body.data.map((row) => row.projectId), ["pY", "pW"]);
  assert.deepEqual(res.body.counts, { no_reply: 0, needs_reply: 2, client_unhappy: 1, ai_needs_help: 2, unread: 1 });

  attentionWorld();
  res = await listChats({ filter: "client_unhappy" });
  assert.deepEqual(res.body.data.map((row) => row.projectId), ["pX"]);

  attentionWorld();
  res = await listChats({ filter: "ai_needs_help" });
  assert.deepEqual(res.body.data.map((row) => row.projectId).sort(), ["pX", "pY"]);

  attentionWorld();
  res = await listChats({ filter: "unread" });
  // pX's only unread message is the AI's own (written under the PM account): not unread for the PM.
  assert.deepEqual(res.body.data.map((row) => row.projectId), ["pW"]);

  // "active" leaves out the paused project; its counts are the same.
  attentionWorld();
  res = await listChats({});
  assert.deepEqual(res.body.data.map((row) => row.projectId).sort(), ["pW", "pX"]);
  assert.equal(res.body.counts.needs_reply, 2);
});

// round 7 (S1): the senior saw "No reply" at 0 while Home listed 6 projects with "No reply from the expert".
// The chat filter now reads the same project health as Home (the silent flag).
test("round 7: the chat's No reply counts the projects Home shows as No reply from the client or the expert", async () => {
  const quiet = (party, days) => ({ status: "STUCK", waitingOn: party, silent: { flagged: true, party, days } });
  // pX: the AI wrote last, but the expert has been quiet 3 days; pW: the client quiet 9 days; pY paused.
  const health = { pX: quiet("EXPERT", 3), pW: quiet("CLIENT", 9), pY: { status: "PAUSED", silent: null }, pF: quiet("EXPERT", 40) };
  const state = attentionWorld(health);
  let res = await listChats({ filter: "all" });
  const byId = Object.fromEntries(res.body.data.map((row) => [row.projectId, row]));
  assert.equal(byId.pX.noReply, true);
  assert.equal(byId.pX.noReplyFrom, "EXPERT");
  assert.equal(byId.pX.quietDays, 3);
  assert.equal(byId.pX.needsReply, false, "nobody owes the expert an answer");
  assert.equal(byId.pW.noReplyFrom, "CLIENT");
  assert.equal(byId.pY.noReply, false, "a paused project is not quiet");
  assert.equal(byId.pF.noReply, false, "finished projects are not read for the health");
  assert.deepEqual([...state.healthQueries[0].projectIds].sort(), ["pW", "pX", "pY"]);
  assert.equal(res.body.counts.no_reply, 2);
  assert.equal(res.body.counts.needs_reply, 2);

  attentionWorld(health);
  res = await listChats({ filter: "no_reply" });
  assert.deepEqual(res.body.data.map((row) => row.projectId), ["pW", "pX"], "the longest quiet first");

  // A second poll within a minute reuses the answer: the list is polled every 10 seconds.
  const again = attentionWorld(health);
  await listChats({ filter: "no_reply" });
  await listChats({ filter: "no_reply" });
  assert.equal(again.healthQueries.length, 1);
});

test("/pm/conversations: the author comes from the account id, never from the name the browser sent", async () => {
  conversationsWorld({
    messages: [
      // The client typed the AI's name: still the client, and the PM owes a reply.
      { id: "b1", conversationId: "convB", senderId: "c2", senderName: AI_NAME, senderRole: "PROJECT_MANAGER", content: "hi", createdAt: at("2026-12-21T10:00:00Z"), readAt: null },
    ],
  });
  const res = await listChats({ filter: "all" });
  const row = res.body.data.find((entry) => entry.projectId === "pB");
  assert.equal(row.lastMessage.senderKind, "CLIENT");
  assert.equal(row.needsReply, true);
});

test("PM send: the reply says who wrote it", async () => {
  messageWorld();
  let res = await send({ content: "Hello both" });
  assert.equal(res.body.data.senderKind, "PM");
  assert.equal(res.body.data.senderLabel, "Project manager");
  assert.equal(res.body.data.isMine, true);

  messageWorld({ managerId: "pm2" });
  res = await send({ content: "Hello from the team" }, "admin1");
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.data.senderKind, "STAFF");
  assert.equal(res.body.data.senderLabel, "Catalance team");
});

// ---------------------------------------------------------------- GET /pm/freelancers (marketplace)

test("/pm/freelancers: only approved experts, with a real isVerified flag", async () => {
  const listCalls = [];
  const expert = (id, overrides = {}) => ({
    id,
    fullName: `Expert ${id}`,
    email: `${id}@example.com`,
    bio: "Builds websites",
    skills: ["React"],
    status: "ACTIVE",
    onboardingComplete: true,
    isVerified: false,
    ...overrides,
  });
  const db = {
    internalFreelancerReview: { findMany: async () => [] },
    user: { findMany: async () => [{ id: "kyc", isVerified: true }] },
    proposal: { count: async () => 0 },
    notification: { count: async () => 0 },
    appointment: { count: async () => 0 },
  };
  __setPmModuleDepsForTests({
    prisma: db,
    listUsers: async (filters) => {
      listCalls.push(filters);
      return [
        expert("plain"),
        expert("kyc"),
        expert("profile", { isVerified: true }),
        expert("pending", { status: "PENDING_APPROVAL" }),
        expert("draft", { onboardingComplete: false }),
      ];
    },
  });

  const res = await invoke(searchPmFreelancers, { user: { id: "pm1" }, query: {} });
  assert.equal(res.statusCode, 200);
  assert.equal(listCalls[0].status, "ACTIVE");
  assert.equal(listCalls[0].onboardingComplete, "true");

  const byId = Object.fromEntries(res.body.data.freelancers.map((row) => [row.id, row]));
  assert.deepEqual(Object.keys(byId).sort(), ["kyc", "plain", "profile"]);
  assert.equal(byId.plain.isVerified, false);
  assert.equal(byId.kyc.isVerified, true);
  assert.equal(byId.profile.isVerified, true);
});
