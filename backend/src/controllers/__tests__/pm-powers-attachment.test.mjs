// PM powers: files in PM chat messages (pm.module.controller.js sendPmProjectMessage with an
// attachment). Only files from this app's own chat upload are accepted. In-memory fakes only.
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";

import {
  __resetPmModuleDepsForTests,
  __setPmModuleDepsForTests,
  chatUploadUrlPrefixes,
  parsePmChatAttachment,
  sendPmProjectMessage,
} from "../pm.module.controller.js";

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

const FILE_KEY = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e.pdf";
const API = "https://api.catalance.test";
const goodUrl = `${API}/api/images/chat/${FILE_KEY}`;

let savedApiUrl;
beforeEach(() => {
  savedApiUrl = process.env.API_URL;
  process.env.API_URL = API;
});
afterEach(() => {
  if (savedApiUrl === undefined) delete process.env.API_URL;
  else process.env.API_URL = savedApiUrl;
  __resetPmModuleDepsForTests();
});

// ---------------------------------------------------------------- the URL check

test("chatUploadUrlPrefixes: API_URL when set, else this request's host", () => {
  assert.deepEqual(chatUploadUrlPrefixes({ apiUrl: API, host: "evil.test" }), [`${API}/api/images/chat/`]);
  assert.deepEqual(chatUploadUrlPrefixes({ apiUrl: "", host: "localhost:5000" }), [
    "http://localhost:5000/api/images/chat/",
    "https://localhost:5000/api/images/chat/",
  ]);
  assert.deepEqual(chatUploadUrlPrefixes({ apiUrl: "", host: "" }), []);
});

test("parsePmChatAttachment: a chat upload is accepted and stored in the client/expert chat shape", () => {
  const prefixes = chatUploadUrlPrefixes({ apiUrl: API });
  assert.equal(parsePmChatAttachment(undefined, { prefixes }), null);
  assert.equal(parsePmChatAttachment(null, { prefixes }), null);
  assert.deepEqual(
    parsePmChatAttachment({ url: goodUrl, name: "Brief.pdf", mimeType: "application/pdf", size: 2048 }, { prefixes }),
    { name: "Brief.pdf", size: 2048, type: "application/pdf", url: goodUrl }
  );
  assert.deepEqual(parsePmChatAttachment({ url: goodUrl }, { prefixes }), { name: FILE_KEY, url: goodUrl });
});

test("parsePmChatAttachment: files from anywhere else are refused", () => {
  const prefixes = chatUploadUrlPrefixes({ apiUrl: API });
  const refused = [
    "https://evil.test/api/images/chat/" + FILE_KEY,
    `${API}.evil.test/api/images/chat/${FILE_KEY}`,
    `${API}/api/images/avatars/${FILE_KEY}`,
    `${API}/api/images/chat/../secret/${FILE_KEY}`,
    `${API}/api/images/chat/not-a-uuid.pdf`,
    `${API}/api/images/chat/${FILE_KEY}?download=1`,
    `${API}/api/images/chat/${FILE_KEY}#x`,
    `${API}/api/images/chat/${FILE_KEY}/more`,
    "javascript:alert(1)",
    "",
  ];
  for (const url of refused) {
    assert.throws(
      () => parsePmChatAttachment({ url, name: "x" }, { prefixes }),
      (error) => error.statusCode === 400 && /chat upload/.test(error.message),
      url
    );
  }
  assert.throws(() => parsePmChatAttachment({ url: goodUrl }, { prefixes: [] }), /chat upload/);
  assert.throws(() => parsePmChatAttachment("https://x", { prefixes }), /must be an object/);
  assert.throws(() => parsePmChatAttachment({ url: goodUrl, size: 26 * 1024 * 1024 }, { prefixes }), /25 MB/);
  assert.throws(() => parsePmChatAttachment({ url: goodUrl, size: 1.5 }, { prefixes }), /size/);
  assert.throws(() => parsePmChatAttachment({ url: goodUrl, mimeType: "text/html; x=<script>" }, { prefixes }), /file type/);
  assert.throws(() => parsePmChatAttachment({ url: goodUrl, name: "n".repeat(256) }, { prefixes }), /file name/);
});

// ---------------------------------------------------------------- sending

const makeWorld = () => {
  const state = { messages: [], notes: [], conversations: [] };
  const project = {
    id: "p1",
    title: "Shop website",
    ownerId: "client1",
    managerId: "pm1",
    owner: { id: "client1" },
    proposals: [{ freelancerId: "exp1", status: "ACCEPTED" }],
  };
  __setPmModuleDepsForTests({
    prisma: {
      user: { findUnique: async () => ({ role: "PROJECT_MANAGER", roles: [], status: "ACTIVE" }) },
      project: { findUnique: async ({ where }) => (where.id === project.id ? structuredClone(project) : null) },
      chatConversation: {
        findFirst: async ({ where }) => state.conversations.find((row) => row.service === where.service) || null,
        create: async ({ data }) => {
          const row = { id: "conv1", ...data };
          state.conversations.push(row);
          return row;
        },
        update: async () => ({}),
      },
      chatMessage: {
        create: async ({ data }) => {
          const row = { id: `msg${state.messages.length + 1}`, createdAt: new Date("2027-01-05T06:00:00Z"), ...data };
          state.messages.push(row);
          return row;
        },
      },
    },
    sendNotificationToUser: async (userId, payload) => {
      state.notes.push({ userId, payload });
      return true;
    },
  });
  return state;
};

const send = (body, { userId = "pm1", host = "localhost:5000" } = {}) =>
  invoke(sendPmProjectMessage, {
    user: { id: userId },
    params: { id: "p1" },
    body,
    headers: { host },
    get: (name) => (name.toLowerCase() === "host" ? host : undefined),
  });

test("a file on its own is sent, stored like client/expert chat files, and announced", async () => {
  const state = makeWorld();
  const res = await send({ attachment: { url: goodUrl, name: "Brief.pdf", mimeType: "application/pdf", size: 2048 } });
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.equal(state.messages.length, 1);
  assert.equal(state.messages[0].content, "");
  assert.deepEqual(state.messages[0].attachment, { name: "Brief.pdf", size: 2048, type: "application/pdf", url: goodUrl });
  assert.equal(state.messages[0].senderRole, "PROJECT_MANAGER");
  assert.deepEqual(res.body.data.attachment, state.messages[0].attachment);
  assert.deepEqual(state.notes.map((note) => note.userId).sort(), ["client1", "exp1"]);
  assert.equal(state.notes[0].payload.message, "Project Manager: sent a file: Brief.pdf");
});

test("a file for the expert only keeps the scope tag and only the expert is told", async () => {
  const state = makeWorld();
  const res = await send({ scope: "FREELANCER", attachment: { url: goodUrl, name: "Spec.pdf" } });
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.equal(state.messages[0].content, "[SCOPE:FREELANCER]");
  assert.deepEqual(state.notes.map((note) => note.userId), ["exp1"]);
});

test("a file with a message keeps both", async () => {
  const state = makeWorld();
  const res = await send({ content: "Here is the brief", scope: "CLIENT", attachment: { url: goodUrl, name: "Brief.pdf" } });
  assert.equal(res.statusCode, 201);
  assert.equal(state.messages[0].content, "[SCOPE:CLIENT] Here is the brief");
  assert.equal(state.messages[0].attachment.url, goodUrl);
});

test("a file from another site is refused and nothing is stored or sent", async () => {
  const state = makeWorld();
  const res = await send({ content: "Look", attachment: { url: `https://evil.test/api/images/chat/${FILE_KEY}` } });
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /chat upload/);
  assert.equal(state.messages.length, 0);
  assert.equal(state.notes.length, 0);
});

test("without API_URL the request's own host is the upload domain", async () => {
  delete process.env.API_URL;
  const state = makeWorld();
  const local = `http://localhost:5000/api/images/chat/${FILE_KEY}`;
  const ok = await send({ attachment: { url: local, name: "a.pdf" } });
  assert.equal(ok.statusCode, 201, JSON.stringify(ok.body));
  const other = await send({ attachment: { url: local, name: "a.pdf" } }, { host: "other.test" });
  assert.equal(other.statusCode, 400);
  assert.equal(state.messages.length, 1);
});

test("an empty message without a file is still refused", async () => {
  const state = makeWorld();
  const res = await send({ content: "   " });
  assert.equal(res.statusCode, 400);
  assert.equal(state.messages.length, 0);
});

test("the manager's typed reply reaches the client whole (WhatsApp), and is marked as a person's message", async () => {
  const state = makeWorld();
  const words = `We looked at your note. ${"The new layout keeps your colours and photos. ".repeat(6)}`.trim();
  const res = await send({ content: words, scope: "CLIENT" });
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.deepEqual(state.notes.map((note) => note.userId), ["client1"]);
  assert.equal(state.notes[0].payload.message, `Project Manager: ${words}`);
  assert.equal(state.notes[0].payload.data.fromPerson, true);
});
