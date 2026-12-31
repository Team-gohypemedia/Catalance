// Security fixes on /api/users and /api/ai (user.routes.js, user.controller.js, user.service.js,
// ai.routes.js). No database and no network: lib/prisma.js is replaced in-process (module.registerHooks)
// by a proxy to an in-memory fake, so the real routes, guards and handlers run against fakes.
import test from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

const srcHref = new URL("../../", import.meta.url).href; // backend/src/
const STUBS = {
  "lib/prisma.js": `
    export const prisma = new Proxy({}, { get: (_t, key) => globalThis.__securityUsersFakePrisma?.[key] });
    export const Prisma = { PrismaClientKnownRequestError: class PrismaClientKnownRequestError extends Error {}, TransactionIsolationLevel: { Serializable: "Serializable" } };
    export const prismaInitError = null;`,
  "lib/notification-util.js": `export const sendNotificationToUser = async () => true; export const sendNotificationToUsers = async () => true;`,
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
const setFakePrisma = (db) => {
  globalThis.__securityUsersFakePrisma = db;
};

const { userRouter } = await import(new URL("routes/user.routes.js", srcHref).href);
const { aiRouter } = await import(new URL("routes/ai.routes.js", srcHref).href);
const { requireAuth } = await import(new URL("middlewares/require-auth.js", srcHref).href);
const { requireAdmin } = await import(new URL("middleware/admin.middleware.js", srcHref).href);
const controller = await import(new URL("controllers/user.controller.js", srcHref).href);
const { isFreelancerUsernameAvailable } = await import(new URL("modules/users/user.service.js", srcHref).href);
const { usernameAvailabilitySchema, normalizeUsernameCandidate } = await import(
  new URL("modules/users/user.schema.js", srcHref).href
);

// ------------------------------------------------------------------ helpers
const makeRes = (onDone) => {
  const res = {
    statusCode: 200,
    body: undefined,
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(body) {
      res.body = body;
      onDone();
      return res;
    },
  };
  return res;
};

/** Runs Express handlers in order, like a route stack; resolves on res.json, next(error) or the end. */
const runChain = (handlers, req) =>
  new Promise((resolve) => {
    let index = 0;
    const res = makeRes(() => resolve({ res, error: null, reachedEnd: false }));
    const next = (error) => {
      if (error) return resolve({ res, error, reachedEnd: false });
      const handler = handlers[index++];
      if (!handler) return resolve({ res, error: null, reachedEnd: true });
      try {
        const result = handler(req, res, next);
        if (result && typeof result.catch === "function") result.catch((err) => resolve({ res, error: err }));
      } catch (err) {
        resolve({ res, error: err, reachedEnd: false });
      }
    };
    next();
  });

const routeHandlers = (router, method, path) => {
  const layer = router.stack.find((entry) => entry.route?.path === path && entry.route.methods?.[method]);
  assert.ok(layer, `${method.toUpperCase()} ${path} is registered`);
  return layer.route.stack.map((entry) => entry.handle);
};

const USERS = {
  admin: { id: "admin", role: "ADMIN", roles: ["ADMIN"], status: "ACTIVE" },
  subadmin: { id: "subadmin", role: "SUBADMIN", roles: [], status: "ACTIVE" },
  subadminByRoles: { id: "subadminByRoles", role: "CLIENT", roles: ["CLIENT", "SUBADMIN"], status: "ACTIVE" },
  pm: { id: "pm", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE" },
  client: { id: "client", role: "CLIENT", roles: ["CLIENT"], status: "ACTIVE" },
  freelancer: { id: "freelancer", role: "FREELANCER", roles: ["FREELANCER"], status: "PENDING_APPROVAL" },
  suspendedAdmin: { id: "suspendedAdmin", role: "ADMIN", roles: [], status: "SUSPENDED" },
};
const userLookupDb = (extra = {}) => ({
  user: {
    findUnique: async ({ where }) => USERS[where.id] || null,
    findMany: async () => [
      {
        id: "u1",
        email: "someone@example.com",
        phoneNumber: "9990001111",
        fullName: "Some One",
        role: "FREELANCER",
        roles: ["FREELANCER"],
        status: "ACTIVE",
      },
    ],
  },
  ...extra,
});

// ------------------------------------------------------------------ GET /users: staff only
test("GET /users: requireAuth then the staff guard run before the list handler", async () => {
  const handlers = routeHandlers(userRouter, "get", "/");
  assert.equal(handlers[0], requireAuth);
  assert.equal(handlers[1], controller.requireStaffAccess);
  assert.equal(handlers.at(-1), controller.getUsers);

  const anonymous = await runChain(handlers, { headers: {}, query: {} });
  assert.equal(anonymous.error?.statusCode, 401, "no token: 401, nothing listed");
  assert.equal(anonymous.res.body, undefined);
});

test("GET /users: Admin, Subadmin (role or extra role) and Project Manager get the list; others get 403", async () => {
  setFakePrisma(userLookupDb());
  const [, ...afterAuth] = routeHandlers(userRouter, "get", "/");
  const call = (userId, query = {}) => runChain(afterAuth, { headers: {}, query, user: { id: userId, sub: userId } });

  for (const userId of ["admin", "subadmin", "subadminByRoles", "pm"]) {
    const { res, error } = await call(userId, { role: "FREELANCER", status: "ACTIVE" });
    assert.equal(error, null, `${userId} is allowed`);
    assert.equal(res.statusCode, 200);
    assert.ok(Array.isArray(res.body?.data));
  }
  for (const userId of ["client", "freelancer", "suspendedAdmin", "nobody"]) {
    const { res, error } = await call(userId);
    assert.equal(error?.statusCode, 403, `${userId} is refused`);
    assert.equal(res.body, undefined, `${userId} sees no user data`);
  }
});

test("createRoleGuard reads the role from the database, not the token", async () => {
  const guard = controller.createRoleGuard(controller.STAFF_ROLES, { loadUser: async () => USERS.client });
  const { error } = await runChain([guard], { headers: {}, user: { id: "client", sub: "client", role: "ADMIN" } });
  assert.equal(error?.statusCode, 403);
  const noUser = await runChain([guard], { headers: {} });
  assert.equal(noUser.error?.statusCode, 401);
});

// ------------------------------------------------------------------ other /users routes
test("POST /users (creates any role) is admin only; GET /users/:id needs a sign-in", () => {
  const create = routeHandlers(userRouter, "post", "/");
  assert.equal(create[0], requireAuth);
  assert.equal(create[1], requireAdmin);
  assert.equal(create.at(-1), controller.createUserHandler);

  const byId = routeHandlers(userRouter, "get", "/:id");
  assert.equal(byId[0], requireAuth);
  assert.equal(byId.at(-1), controller.getUserByIdHandler);

  const search = routeHandlers(userRouter, "get", "/freelancers/search");
  assert.equal(search[0], requireAuth, "unchanged");
  const deleteMe = routeHandlers(userRouter, "delete", "/me");
  assert.equal(deleteMe[0], requireAuth, "unchanged");
});

test("GET /users/:id: contact details only for the user themself and staff", async () => {
  const profile = {
    id: "fl_9",
    fullName: "Asha Rao",
    email: "asha@example.com",
    phone: "9000000001",
    phoneNumber: "9000000002",
    fcmToken: "device-token",
    skills: ["React"],
  };
  const handler = controller.createGetUserByIdHandler({
    loadUser: async () => ({ ...profile }),
    loadViewer: async (id) => USERS[id] || null,
  });
  const call = (viewerId) =>
    runChain([handler], { headers: {}, params: { id: "fl_9" }, user: { id: viewerId, sub: viewerId } });

  const own = await call("fl_9");
  assert.equal(own.res.body.data.email, "asha@example.com");

  for (const viewerId of ["admin", "subadmin", "pm"]) {
    const { res } = await call(viewerId);
    assert.equal(res.body.data.phoneNumber, "9000000002", `${viewerId} keeps contact details`);
  }
  for (const viewerId of ["client", "freelancer", "suspendedAdmin"]) {
    const { res } = await call(viewerId);
    assert.equal(res.body.data.fullName, "Asha Rao");
    assert.deepEqual(res.body.data.skills, ["React"]);
    for (const field of ["email", "phone", "phoneNumber", "fcmToken"]) {
      assert.equal(field in res.body.data, false, `${viewerId} does not get ${field}`);
    }
  }
});

// ------------------------------------------------------------------ username check
test("username schema: 3-40 characters, then the onboarding normalisation", () => {
  const parse = (username) => usernameAvailabilitySchema.shape.query.safeParse({ username });
  assert.equal(parse("Ravi_Jha 01").data?.username, "ravijha01");
  assert.equal(normalizeUsernameCandidate("ABCdef-123"), "abcdef123");
  assert.equal(parse("ab").success, false, "too short");
  assert.equal(parse("x".repeat(41)).success, false, "too long");
  assert.equal(parse("a_-b").success, false, "fewer than 3 letters or numbers after normalising");
  assert.equal(parse(["one", "two"]).success, false, "one value only");
  assert.equal(parse("x".repeat(30)).data?.username.length, 20, "cut to 20 like the screens");
});

const PROFILE_USERS = {
  fl_1: { role: "FREELANCER", roles: ["FREELANCER"] },
  fl_2: { role: "FREELANCER", roles: [] },
  fl_3: { role: "CLIENT", roles: ["CLIENT", "FREELANCER"] },
  fl_4: { role: "FREELANCER", roles: ["FREELANCER"] },
  cl_1: { role: "CLIENT", roles: ["CLIENT"] },
};
const PROFILES = [
  { userId: "fl_1", username: "RaviJha", serviceDetails: {} },
  { userId: "fl_2", username: null, serviceDetails: { __profileDetails: { identity: { username: "Legacy_One" } } } },
  { userId: "fl_3", username: "", serviceDetails: { __profileDetails: { username: "toplevel" } } },
  // The column wins over an older copy kept in serviceDetails.
  { userId: "fl_4", username: "current", serviceDetails: { __profileDetails: { identity: { username: "oldname" } } } },
  // Only freelancers count, as on the screens (they listed role=FREELANCER).
  { userId: "cl_1", username: "clientonly", serviceDetails: {} },
];
const makeProfileDb = () => {
  const calls = [];
  const roleMatches = (userId, clauses) => {
    const user = PROFILE_USERS[userId];
    return Boolean(user) && clauses.some((c) => (c.role && user.role === c.role) || (c.roles?.has && user.roles.includes(c.roles.has)));
  };
  const matches = (row, where = {}) => {
    if (where.userId?.not !== undefined && row.userId === where.userId.not) return false;
    if (where.user?.is?.OR && !roleMatches(row.userId, where.user.is.OR)) return false;
    if (where.OR && !where.OR.some((clause) => row.username === clause.username)) return false;
    return true;
  };
  return {
    calls,
    freelancerProfile: {
      findMany: async ({ where, select }) => {
        calls.push({ where, select });
        return PROFILES.filter((row) => matches(row, where)).map((row) =>
          Object.fromEntries(Object.keys(select).map((key) => [key, structuredClone(row[key])])),
        );
      },
    },
  };
};

test("isFreelancerUsernameAvailable: case-insensitive, same places as the screens, freelancers only", async () => {
  const db = makeProfileDb();
  const check = (username, excludeUserId = null) => isFreelancerUsernameAvailable({ username, excludeUserId }, { db });

  assert.equal(await check("ravijha"), false, "column, other case");
  assert.equal(await check("RAVIJHA"), false);
  assert.equal(await check("legacyone"), false, "identity.username kept in serviceDetails");
  assert.equal(await check("toplevel"), false, "profileDetails.username kept in serviceDetails");
  assert.equal(await check("current"), false);
  assert.equal(await check("oldname"), true, "the column replaced the older copy");
  assert.equal(await check("clientonly"), true, "a client's profile does not count");
  assert.equal(await check("freshname"), true);
  assert.equal(await check("ravijha", "fl_1"), true, "your own username is free for you");
  assert.equal(await check("ab"), false, "too short is never available");

  for (const { select } of db.calls) {
    for (const key of Object.keys(select)) {
      assert.ok(["userId", "username", "serviceDetails"].includes(key), `reads only username data, not ${key}`);
    }
  }
});

test("GET /users/username-available is public and answers only { available }, never email or phone", async () => {
  const handlers = routeHandlers(userRouter, "get", "/username-available");
  assert.equal(handlers.includes(requireAuth), false, "no sign-in needed (onboarding)");
  assert.equal(handlers.at(-1), controller.checkUsernameAvailabilityHandler);

  // The real service reads the fake prisma; the user rows behind it carry an email and a phone.
  setFakePrisma(makeProfileDb());
  const call = (username, headers = {}) => runChain(handlers, { headers, ip: "10.0.0.1", query: { username } });

  const taken = await call("RaviJha");
  assert.equal(taken.error, null);
  assert.deepEqual(taken.res.body, { available: false });
  const free = await call("brandnew");
  assert.deepEqual(free.res.body, { available: true });

  const body = JSON.stringify([taken.res.body, free.res.body]);
  assert.equal(/@|\d{6,}|email|phone/i.test(body), false, "no contact data in the answer");

  const badToken = await call("brandnew", { authorization: "Bearer not-a-real-token" });
  assert.equal(badToken.error, null, "an expired or bad token is ignored, as before");
  assert.deepEqual(badToken.res.body, { available: true });

  const invalid = await call("a");
  assert.equal(invalid.error?.name, "ZodError", "validated: 400 through the error handler");
});

test("username check: leaves the signed-in user out and is rate limited per IP", async () => {
  const seen = [];
  let allowed = true;
  const handler = controller.createUsernameAvailabilityHandler({
    checkAvailable: async (args) => {
      seen.push(args);
      return true;
    },
    allow: () => allowed,
    readViewerId: () => "fl_1",
  });
  const ok = await runChain([handler], { headers: {}, query: { username: "Some.Name" } });
  assert.deepEqual(ok.res.body, { available: true });
  assert.deepEqual(seen, [{ username: "somename", excludeUserId: "fl_1" }]);

  allowed = false;
  const limited = await runChain([handler], { headers: {}, query: { username: "somename" } });
  assert.equal(limited.res.statusCode, 429);
  assert.equal(seen.length, 1, "no lookup once limited");

  let now = 0;
  const allow = controller.createRateLimiter({ limit: 2, windowMs: 1000, now: () => now });
  assert.deepEqual([allow("ip"), allow("ip"), allow("ip"), allow("other")], [true, true, false, true]);
  now = 1000;
  assert.equal(allow("ip"), true, "a new window starts");
});

// ------------------------------------------------------------------ /api/ai
test("POST /ai/sop needs a signed-in staff user; /ai/chat and /ai/proposal need a sign-in", async () => {
  const sop = routeHandlers(aiRouter, "post", "/sop");
  assert.equal(sop[0], requireAuth);
  assert.equal(sop[1], controller.requireStaffAccess);
  assert.equal(routeHandlers(aiRouter, "post", "/chat")[0], requireAuth);
  assert.equal(routeHandlers(aiRouter, "post", "/proposal")[0], requireAuth);
  assert.equal(routeHandlers(aiRouter, "get", "/services").includes(requireAuth), false, "catalog stays open");

  const anonymous = await runChain(sop, { headers: {}, body: {} });
  assert.equal(anonymous.error?.statusCode, 401);

  setFakePrisma(userLookupDb());
  const guardOnly = [sop[1]];
  for (const userId of ["pm", "admin", "subadmin"]) {
    const { error, reachedEnd } = await runChain(guardOnly, { headers: {}, user: { id: userId, sub: userId } });
    assert.equal(error, null, `${userId} may use the SOP writer`);
    assert.equal(reachedEnd, true);
  }
  for (const userId of ["client", "freelancer"]) {
    const { error } = await runChain(guardOnly, { headers: {}, user: { id: userId, sub: userId } });
    assert.equal(error?.statusCode, 403, `${userId} may not`);
  }
});
