import test from "node:test";
import assert from "node:assert/strict";

import { createSessionStore } from "../session-store.js";
import { createWhatsappSender } from "../whatsapp-sender.js";
import { buildButtons } from "../whatsapp-payloads.js";

const quiet = { info() {}, warn() {}, error() {} };

test("session store falls back to memory when the table is missing", async () => {
  const prisma = {
    whatsAppAgentSession: {
      findUnique: async () => { const e = new Error("The table `public.whatsapp_agent_sessions` does not exist"); e.code = "P2021"; throw e; },
      upsert: async () => { throw new Error("should not be called after fallback"); },
    },
  };
  const store = createSessionStore({ prisma, logger: quiet });
  assert.equal(store.kind, "prisma");
  const session = await store.load("911");
  assert.equal(store.kind, "memory");
  session.mode = "client";
  await store.save(session);
  assert.equal((await store.load("911")).mode, "client");
});

test("session store uses prisma when available", async () => {
  const rows = new Map();
  const prisma = {
    whatsAppAgentSession: {
      findUnique: async ({ where }) => rows.get(where.phone) || null,
      upsert: async ({ where, create, update }) => rows.set(where.phone, { ...(rows.get(where.phone) || create), ...update }),
    },
  };
  const store = createSessionStore({ prisma, logger: quiet });
  const session = await store.load("912");
  session.step = "gather";
  session.state.history = [{ role: "user", content: "x" }];
  await store.save(session);
  const loaded = await store.load("912");
  assert.equal(store.persistent, true);
  assert.equal(loaded.step, "gather");
  assert.deepEqual(loaded.state.history, [{ role: "user", content: "x" }]);
});

test("session store rethrows unrelated errors", async () => {
  const prisma = { whatsAppAgentSession: { findUnique: async () => { throw new Error("connection refused"); } } };
  await assert.rejects(createSessionStore({ prisma, logger: quiet }).load("913"), /connection refused/);
});

test("sender posts the Graph API payload and logs the outbound row", async () => {
  const requests = [];
  const rows = [];
  const sender = createWhatsappSender({
    prisma: { whatsAppMessage: { create: async ({ data }) => rows.push(data) } },
    fetchImpl: async (url, init) => {
      requests.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization });
      return { ok: true, json: async () => ({ messages: [{ id: "wamid.1" }] }) };
    },
    config: { graphVersion: "v25.0", phoneNumberId: "PNID", accessToken: "TOKEN" },
    businessNumber: "918882855425",
    logger: quiet,
  });
  const result = await sender.send("+91 98765 43210", buildButtons({ body: "Hi", buttons: [{ id: "wa_menu", title: "Menu" }] }));
  assert.deepEqual(result, { ok: true, id: "wamid.1" });
  assert.equal(requests[0].url, "https://graph.facebook.com/v25.0/PNID/messages");
  assert.equal(requests[0].auth, "Bearer TOKEN");
  assert.equal(requests[0].body.to, "919876543210");
  assert.equal(requests[0].body.messaging_product, "whatsapp");
  assert.equal(requests[0].body.interactive.type, "button");
  assert.equal(rows[0].direction, "OUTBOUND");
  assert.equal(rows[0].status, "SENT");
  assert.equal(rows[0].wamid, "wamid.1");
});

test("sender reports Meta errors without throwing and dry-run never calls fetch", async () => {
  const failing = createWhatsappSender({
    fetchImpl: async () => ({ ok: false, status: 400, json: async () => ({ error: { code: 131047, message: "Re-engagement message" } }) }),
    config: { graphVersion: "v25.0", phoneNumberId: "P", accessToken: "T" },
    logger: quiet,
  });
  const result = await failing.send("919876543210", { type: "text", text: { body: "x" } });
  assert.equal(result.ok, false);
  assert.equal(result.code, 131047);

  const dry = createWhatsappSender({ dryRun: true, fetchImpl: () => { throw new Error("no network in dry run"); }, logger: quiet });
  assert.equal((await dry.send("919876543210", { type: "text", text: { body: "x" } })).dryRun, true);
  assert.equal(dry.outbox[0].text, "x");
});
