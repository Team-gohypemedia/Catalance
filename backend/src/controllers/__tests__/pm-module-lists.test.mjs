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

const conversationsWorld = () => {
  const state = { projectQueries: [], conversationQueries: [], unreadQueries: [] };
  const projects = [
    {
      id: "pA",
      title: "Old project",
      status: "COMPLETED",
      ownerId: "c1",
      updatedAt: new Date("2026-12-01T10:00:00Z"),
      owner: { id: "c1", fullName: "Asha", avatar: null },
      proposals: [{ id: "x1", status: "ACCEPTED", freelancerId: "e1", freelancer: { id: "e1", fullName: "Ravi", avatar: "a.png" } }],
    },
    {
      id: "pB",
      title: "New project",
      status: "IN_PROGRESS",
      ownerId: "c2",
      updatedAt: new Date("2026-12-20T10:00:00Z"),
      owner: { id: "c2", fullName: "Bina", avatar: null },
      proposals: [],
    },
  ];
  const db = {
    project: {
      findMany: async (args) => {
        state.projectQueries.push(args);
        return projects;
      },
    },
    chatConversation: {
      findMany: async (args) => {
        state.conversationQueries.push(args);
        if (state.conversationQueries.length === 1) {
          // Project chats: only pB has one.
          return [
            {
              id: "convB",
              service: "project:pB",
              messages: [{ content: "hi", senderRole: "CLIENT", createdAt: new Date("2026-12-21T10:00:00Z") }],
            },
          ];
        }
        // Legacy client↔expert chat for pA.
        return [
          {
            id: "convA",
            service: "CHAT:c1:e1",
            messages: [{ content: "[SCOPE:CLIENT] done", senderRole: "PROJECT_MANAGER", createdAt: new Date("2026-12-25T10:00:00Z") }],
          },
        ];
      },
    },
    chatMessage: {
      groupBy: async (args) => {
        state.unreadQueries.push(args);
        return [{ conversationId: "convB", _count: { _all: 3 } }];
      },
    },
  };
  __setPmModuleDepsForTests({ prisma: db });
  return state;
};

test("/pm/conversations: only the caller's own projects, active by default, all on request", async () => {
  let state = conversationsWorld();
  let res = await invoke(listPmConversations, { user: { id: "pm1" }, query: {} });
  assert.equal(res.statusCode, 200);
  assert.equal(state.projectQueries[0].where.managerId, "pm1");
  assert.deepEqual(state.projectQueries[0].where.status, { notIn: ["COMPLETED", "PAUSED"] });

  state = conversationsWorld();
  res = await invoke(listPmConversations, { user: { id: "pm1" }, query: { filter: "all", q: "ravi" } });
  assert.equal(state.projectQueries[0].where.status, undefined);
  assert.ok(Array.isArray(state.projectQueries[0].where.OR));

  // An admin also gets only the projects they manage themselves.
  state = conversationsWorld();
  res = await invoke(listPmConversations, { user: { id: "admin1" }, query: { filter: "all" } });
  assert.equal(state.projectQueries[0].where.managerId, "admin1");

  state = conversationsWorld();
  res = await invoke(listPmConversations, { user: { id: "pm1" }, query: { filter: "archived" } });
  assert.equal(res.statusCode, 400);
});

test("/pm/conversations: rows carry people, last message and unread count, newest activity first", async () => {
  const state = conversationsWorld();
  const res = await invoke(listPmConversations, { user: { id: "pm1" }, query: { filter: "all", limit: "999" } });
  assert.equal(res.statusCode, 200);
  assert.equal(state.projectQueries[0].take >= 200, true);
  // Unread excludes the PM's own messages.
  assert.deepEqual(state.unreadQueries[0].where.NOT, [{ senderId: "pm1" }, { senderRole: "PROJECT_MANAGER" }]);

  const [first, second] = res.body.data;
  assert.equal(first.projectId, "pA"); // last message on 25 Dec beats pB's 21 Dec
  assert.deepEqual(first.client, { id: "c1", fullName: "Asha", avatar: null });
  assert.deepEqual(first.freelancer, { id: "e1", fullName: "Ravi", avatar: "a.png" });
  assert.equal(first.lastMessage.senderRole, "PROJECT_MANAGER");
  assert.equal(first.updatedAt, "2026-12-25T10:00:00.000Z");
  assert.equal(first.unreadCount, 0);

  assert.equal(second.projectId, "pB");
  assert.equal(second.freelancer, null);
  assert.equal(second.unreadCount, 3);
  assert.equal(second.status, "IN_PROGRESS");
  assert.deepEqual(Object.keys(second).sort(), [
    "client",
    "freelancer",
    "lastMessage",
    "projectId",
    "status",
    "title",
    "unreadCount",
    "updatedAt",
  ]);

  const limited = await (async () => {
    conversationsWorld();
    return invoke(listPmConversations, { user: { id: "pm1" }, query: { filter: "all", limit: "1" } });
  })();
  assert.equal(limited.body.data.length, 1);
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
