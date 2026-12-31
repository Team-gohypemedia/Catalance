// Chat file upload (POST /api/upload/chat) and attachment delete (DELETE /api/upload/chat/:messageId):
// signed-in users as before; guests (the public AI chat) only through the guest lane (10 MB,
// "chat/guest-" keys, per-IP limit); only the sender or staff may delete an attachment, and only
// chat files are ever deleted from storage. No database, no storage, no network: lib/prisma.js and
// lib/r2.js are replaced in-process (module.registerHooks) by fakes.
import test from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

// A test-only signing secret (set before config/env.js loads; dotenv does not override it).
process.env.JWT_SECRET = "chat-upload-test-secret-0123456789abcdefghij";

const srcHref = new URL("../../", import.meta.url).href; // backend/src/
const STUBS = {
  "lib/prisma.js": `
    export const prisma = new Proxy({}, { get: (_t, key) => globalThis.__chatUploadFakePrisma?.[key] });
    export const Prisma = { PrismaClientKnownRequestError: class PrismaClientKnownRequestError extends Error {} };
    export const prismaInitError = null;`,
  "lib/r2.js": `
    export const s3Client = { send: async (command) => { (globalThis.__chatUploadR2Calls ||= []).push(command); return {}; } };
    export const BUCKET_NAME = "test-bucket";
    export const PUBLIC_URL_PREFIX = "";`,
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

const jwt = (await import("jsonwebtoken")).default;
const { uploadRouter } = await import(new URL("routes/upload.routes.js", srcHref).href);
const { optionalAuth } = await import(new URL("middlewares/optional-auth.js", srcHref).href);
const { uploadChatFile, deleteChatAttachment } = await import(new URL("controllers/upload.controller.js", srcHref).href);
const guard = await import(new URL("lib/chat-upload-guard.js", srcHref).href);

const tokenFor = (sub, role = "CLIENT") => jwt.sign({ sub, role }, process.env.JWT_SECRET, { expiresIn: "1h" });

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

/** Runs Express handlers in order; resolves on res.json, next(error) or the end of the chain. */
const runChain = (handlers, req) =>
  new Promise((resolve) => {
    let index = 0;
    const res = makeRes(() => resolve({ res, error: null }));
    const next = (error) => {
      if (error) return resolve({ res, error });
      const handler = handlers[index++];
      if (!handler) return resolve({ res, error: null, reachedEnd: true });
      try {
        const result = handler(req, res, next);
        if (result && typeof result.catch === "function") result.catch((err) => resolve({ res, error: err }));
      } catch (err) {
        resolve({ res, error: err });
      }
    };
    next();
  });

const routeHandlers = (router, method, path) => {
  const layer = router.stack.find((entry) => entry.route?.path === path && entry.route.methods?.[method]);
  assert.ok(layer, `${method.toUpperCase()} ${path} is registered`);
  return layer.route.stack.map((entry) => entry.handle);
};

const fakeReq = ({ ip = "203.0.113.9", token = null, user, file, params = {} } = {}) => ({
  method: "POST",
  url: "/chat",
  headers: { "x-forwarded-for": ip, ...(token ? { authorization: `Bearer ${token}` } : {}) },
  params,
  query: {},
  body: {},
  ...(user ? { user } : {}),
  ...(file ? { file } : {}),
  protocol: "https",
  get: () => "api.example.test",
});

// ------------------------------------------------------------------ the route

test("POST /upload/chat runs optionalAuth, then the chat upload gate, then the handler", () => {
  const handlers = routeHandlers(uploadRouter, "post", "/chat");
  assert.equal(handlers.length, 3);
  assert.equal(handlers[0], optionalAuth);
  assert.equal(handlers[2], uploadChatFile);
});

test("a guest goes through the guest lane (10 MB) and a bad token is refused", async () => {
  const handlers = routeHandlers(uploadRouter, "post", "/chat");

  const guestReq = fakeReq({ ip: "198.51.100.1" });
  const guest = await runChain(handlers, guestReq);
  assert.equal(guestReq.chatUploadAudience, "guest");
  assert.equal(guestReq.uploadMaxBytes, guard.GUEST_CHAT_UPLOAD_MAX_BYTES);
  assert.equal(guest.error?.statusCode, 400); // reached the handler: "No file uploaded"

  const memberReq = fakeReq({ ip: "198.51.100.1", token: tokenFor("client_1") });
  await runChain(handlers, memberReq);
  assert.equal(memberReq.chatUploadAudience, "member");
  assert.equal(memberReq.uploadMaxBytes, guard.CHAT_UPLOAD_MAX_BYTES);

  const bad = await runChain(handlers, fakeReq({ token: "not-a-token" }));
  assert.equal(bad.error?.statusCode, 401);
});

test("guests are limited per IP; signed-in users are not", async () => {
  const handlers = routeHandlers(uploadRouter, "post", "/chat");
  const ip = "192.0.2.77";
  for (let i = 0; i < guard.GUEST_UPLOAD_LIMIT; i += 1) {
    const { res } = await runChain(handlers, fakeReq({ ip }));
    assert.notEqual(res.statusCode, 429, `guest upload ${i + 1} is allowed`);
  }
  const blocked = await runChain(handlers, fakeReq({ ip }));
  assert.equal(blocked.res.statusCode, 429);

  // Another IP is not affected; a signed-in user on the blocked IP is not limited.
  const other = await runChain(handlers, fakeReq({ ip: "192.0.2.78" }));
  assert.notEqual(other.res.statusCode, 429);
  for (let i = 0; i < guard.GUEST_UPLOAD_LIMIT + 5; i += 1) {
    const { res } = await runChain(handlers, fakeReq({ ip, token: tokenFor("fl_1", "FREELANCER") }));
    assert.notEqual(res.statusCode, 429);
  }
});

test("the gate picks the upload by sign-in and checks the guest limit before reading the body", async () => {
  const calls = [];
  let allow = true;
  const gate = guard.createChatUploadGate({
    memberUpload: (_req, _res, next) => {
      calls.push("member");
      next();
    },
    guestUpload: (_req, _res, next) => {
      calls.push("guest");
      next();
    },
    allowGuest: () => allow,
    readIp: () => "x",
  });
  const run = (req) => runChain([gate], req);

  await run({ user: { sub: "u1" }, headers: {} });
  await run({ headers: {} });
  allow = false;
  const blocked = await run({ headers: {} });
  await run({ user: { id: "u2" }, headers: {} });
  assert.deepEqual(calls, ["member", "guest", "member"]);
  assert.equal(blocked.res.statusCode, 429);
});

// ------------------------------------------------------------------ type and size rules

test("chat upload types: images, PDF, Word, text, ZIP only", () => {
  for (const type of ["image/png", "image/jpeg", "image/svg+xml", "application/pdf", "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "text/plain", "text/plain; charset=utf-8",
    "application/zip", "application/x-zip-compressed"]) {
    assert.equal(guard.isAllowedChatUploadType(type), true, type);
  }
  for (const type of ["text/html", "application/x-msdownload", "application/javascript", "application/pdfx", "", "video/mp4"]) {
    assert.equal(guard.isAllowedChatUploadType(type), false, type || "(empty)");
  }
  assert.equal(guard.CHAT_UPLOAD_MAX_BYTES, 25 * 1024 * 1024);
  assert.equal(guard.GUEST_CHAT_UPLOAD_MAX_BYTES, 10 * 1024 * 1024);
});

test("uploadChatFile: guest keys use the guest prefix; SVG and documents download, photos show inline", async () => {
  globalThis.__chatUploadR2Calls = [];
  const file = (name, mimetype) => ({ originalname: name, mimetype, buffer: Buffer.from("x"), size: 1 });

  const guest = await runChain([uploadChatFile], fakeReq({ file: file("brief.pdf", "application/pdf") }));
  assert.match(guest.res.body.data.key, /^chat\/guest-[0-9a-f-]+\.pdf$/);
  assert.match(guest.res.body.data.url, /\/api\/images\/chat\/guest-[0-9a-f-]+\.pdf$/);

  const member = await runChain(
    [uploadChatFile],
    fakeReq({ user: { sub: "client_1" }, file: file("photo.PNG", "image/png") })
  );
  assert.match(member.res.body.data.key, /^chat\/[0-9a-f-]+\.png$/);
  assert.doesNotMatch(member.res.body.data.key, /guest-/);

  const svg = await runChain([uploadChatFile], fakeReq({ user: { sub: "client_1" }, file: file("logo.svg", "image/svg+xml") }));
  const odd = await runChain([uploadChatFile], fakeReq({ user: { sub: "client_1" }, file: file("x.p?ng", "image/png") }));
  assert.match(odd.res.body.data.key, /^chat\/[0-9a-f-]+$/); // the odd extension is dropped
  assert.ok(svg.res.body.data.key.endsWith(".svg"));

  const [guestPut, memberPut, svgPut] = globalThis.__chatUploadR2Calls.map((command) => command.input);
  assert.match(guestPut.ContentDisposition, /^attachment;/);
  assert.equal(memberPut.ContentDisposition, "inline");
  assert.match(svgPut.ContentDisposition, /^attachment;/);
});

// ------------------------------------------------------------------ delete

const USERS = {
  client_1: { role: "CLIENT", roles: ["CLIENT"], status: "ACTIVE" },
  other_client: { role: "CLIENT", roles: [], status: "ACTIVE" },
  admin_1: { role: "ADMIN", roles: [], status: "ACTIVE" },
  sub_1: { role: "SUBADMIN", roles: [], status: "ACTIVE" },
  pm_1: { role: "PROJECT_MANAGER", roles: [], status: "ACTIVE" },
  pm_other: { role: "PROJECT_MANAGER", roles: [], status: "ACTIVE" },
  admin_off: { role: "ADMIN", roles: [], status: "SUSPENDED" },
};

const setupDelete = ({ senderId = "client_1", url = "https://api.example.test/api/images/chat/abc-123.pdf", content = "" } = {}) => {
  const state = { updates: [] };
  globalThis.__chatUploadR2Calls = [];
  globalThis.__chatUploadFakePrisma = {
    chatMessage: {
      findUnique: async () => ({
        id: "m1",
        senderId,
        content,
        attachment: url ? { url, name: "file.pdf" } : null,
        conversation: { id: "c1", service: "CHAT:proj_1:client_1:fl_1" },
      }),
      update: async (args) => {
        state.updates.push(args);
        return {};
      },
    },
    user: { findUnique: async ({ where }) => USERS[where.id] || null },
    project: { findUnique: async ({ where }) => (where.id === "proj_1" ? { managerId: "pm_1" } : null) },
  };
  return state;
};

const runDelete = (userId) =>
  runChain([deleteChatAttachment], { params: { messageId: "m1" }, user: userId ? { sub: userId } : undefined, headers: {} });

test("deleteChatAttachment: the sender may delete", async () => {
  const state = setupDelete();
  const { res, error } = await runDelete("client_1");
  assert.equal(error, null);
  assert.equal(res.body.success, true);
  assert.equal(state.updates.length, 1);
  assert.equal(globalThis.__chatUploadR2Calls[0].input.Key, "chat/abc-123.pdf");
});

test("deleteChatAttachment: another user may not; admins, sub-admins and the project's PM may", async () => {
  for (const userId of ["other_client", "pm_other", "admin_off"]) {
    const state = setupDelete();
    const { error } = await runDelete(userId);
    assert.equal(error?.statusCode, 403, userId);
    assert.equal(state.updates.length, 0, `${userId} changed nothing`);
    assert.equal(globalThis.__chatUploadR2Calls.length, 0);
  }
  for (const userId of ["admin_1", "sub_1", "pm_1"]) {
    const state = setupDelete();
    const { error } = await runDelete(userId);
    assert.equal(error, null, userId);
    assert.equal(state.updates.length, 1);
  }
});

test("deleteChatAttachment: a message without a sender is staff only; no sign-in is refused", async () => {
  setupDelete({ senderId: null });
  assert.equal((await runDelete("client_1")).error?.statusCode, 403);
  setupDelete({ senderId: null });
  assert.equal((await runDelete("admin_1")).error, null);
  setupDelete();
  assert.equal((await runDelete(null)).error?.statusCode, 401);
});

test("deleteChatAttachment never deletes a storage key outside chat/", async () => {
  for (const url of [
    "https://api.example.test/api/images/avatars/someone.png",
    "https://api.example.test/api/images/chat/../avatars/x.png",
    "https://api.example.test/api/images/freelancers/u1/cover/a.png",
    "https://evil.example/elsewhere.pdf",
  ]) {
    const state = setupDelete({ url });
    const { error } = await runDelete("client_1");
    assert.equal(error, null);
    assert.equal(globalThis.__chatUploadR2Calls.length, 0, url);
    assert.equal(state.updates.length, 1); // the message is still cleared
  }
  assert.equal(guard.chatKeyFromAttachmentUrl("https://x/api/images/chat/guest-1a2b.pdf?v=1"), "chat/guest-1a2b.pdf");
});

test("canDeleteChatAttachment rules", () => {
  const message = { senderId: "u1" };
  assert.equal(guard.canDeleteChatAttachment({ message, userId: "u1" }), true);
  assert.equal(guard.canDeleteChatAttachment({ message, userId: "u2", viewer: { role: "CLIENT" } }), false);
  assert.equal(guard.canDeleteChatAttachment({ message, userId: "u2", viewer: { role: "FREELANCER", roles: ["ADMIN"] } }), true);
  assert.equal(guard.canDeleteChatAttachment({ message, userId: "pm", viewer: { role: "PROJECT_MANAGER" }, projectManagerId: "pm" }), true);
  assert.equal(guard.canDeleteChatAttachment({ message, userId: "pm", viewer: { role: "PROJECT_MANAGER" }, projectManagerId: null }), false);
  assert.equal(guard.canDeleteChatAttachment({ message: null, userId: "u1" }), false);
});
