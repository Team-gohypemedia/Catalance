// round 8 (P3): the admin API of email health, expert reminders and the WhatsApp spend settings
// (routes/admin-health.routes.js) with fake stores and senders: no database, nothing sent, no Meta call.
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { createAdminHealthRouter } from "../../../routes/admin-health.routes.js";
import { createEmailLogStore } from "../emails/email-log.js";
import { createVersionedSetting } from "../versioned-setting.js";
import { normalizeExpertReminderSettings } from "../expert-reminders/expert-reminders.js";
import { normalizeSpendSettings } from "../whatsapp-spend/whatsapp-spend.js";
import { fakeEmailLogDb } from "./email-log-fake.mjs";

const quiet = { log() {}, warn() {}, error() {} };

const settingStore = (key, normalize) => {
  const rows = new Map();
  const versions = [];
  return createVersionedSetting({
    key,
    normalize,
    prisma: {
      whatsAppBotSetting: {
        findUnique: async ({ where }) => rows.get(where.key) || null,
        upsert: async ({ where, create, update }) => {
          const row = { key: where.key, ...(rows.get(where.key) ? update : create), updatedAt: new Date() };
          rows.set(where.key, row);
          return row;
        },
      },
    },
    versions: {
      save: async ({ scope, value, note }) => versions.push({ id: `v${versions.length + 1}`, scope, value, note, createdAt: new Date() }),
      list: async () => versions.map(({ id, note, createdAt }) => ({ id, note, createdAt })),
      get: async (id) => versions.find((entry) => entry.id === id) || null,
    },
    cacheMs: 0,
  });
};

const start = async (options) => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { sub: "admin-1", role: "ADMIN" };
    next();
  });
  app.use("/api/admin", createAdminHealthRouter(options));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/api/admin`;
  const call = async (method, path, body) => {
    const response = await fetch(`${base}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  return { call, close: () => new Promise((resolve) => server.close(resolve)) };
};

test("email health: 7-day counts, the failures with plain reasons, retry one, retry all, test email", async () => {
  const db = fakeEmailLogDb();
  const now = Date.now();
  db.emailLog.rows.push(
    { id: "s1", status: "sent", createdAt: new Date(now - 1000), recipients: "a@example.test", subject: "Hi", attempts: 1 },
    { id: "f1", status: "failed", createdAt: new Date(now - 2000), recipients: "b@example.test", subject: "Update", attempts: 5, lastError: "451 4.7.1 Ratelimit exceeded", payload: { to: "b@example.test", subject: "Update", html: "<p>x</p>" }, emailKey: "client.new_quote" },
    { id: "f2", status: "failed", createdAt: new Date(now - 3000), recipients: "c@example.test", subject: "Your Catalance Sign-In Code", attempts: 1, lastError: "550 5.1.1 user unknown", payload: null, sensitive: true, emailKey: "account.otp" },
    { id: "q1", status: "retrying", createdAt: new Date(now - 4000), recipients: "d@example.test", subject: "Alert", attempts: 2, lastError: "451 4.7.1 Ratelimit", payload: { to: "d@example.test" } }
  );
  const store = createEmailLogStore({ getPrisma: async () => db, logger: quiet });
  const retried = [];
  const tests = [];
  const jobs = [];
  const { call, close } = await start({
    emailLog: () => store,
    emailService: async () => ({
      retryLoggedEmail: async (row) => {
        retried.push(row.id);
        if (!row.payload) return { ok: false, code: "no_body", error: "This email can't be sent again: codes and links are not kept (they expire anyway)." };
        row.status = "sent";
        return { ok: true, status: "sent" };
      },
      sendEmailWithResult: async (payload) => {
        tests.push(payload);
        return { ok: true, status: "queued" };
      },
    }),
    getPrisma: async () => ({ user: { findUnique: async () => ({ email: "admin@example.test", fullName: "Gourav Admin" }) } }),
    background: (work) => jobs.push(work),
  });
  try {
    const page = await call("GET", "/email-health?days=7&status=failed");
    assert.equal(page.status, 200);
    assert.equal(page.body.data.ready, true);
    assert.deepEqual(page.body.data.counts, { sent: 1, failed: 2, waiting: 1, total: 4 });
    assert.deepEqual(page.body.data.rows.map((row) => row.id), ["f1", "f2"]);
    assert.equal(page.body.data.rows[0].reason, "Hostinger sending limit");
    assert.equal(page.body.data.rows[0].canRetry, true);
    assert.equal(page.body.data.rows[0].emailLabel, "Expert accepted your request (new quote)");
    assert.equal(page.body.data.rows[1].canRetry, false);
    assert.match(page.body.data.hint, /SPF and DKIM/);
    const waiting = await call("GET", "/email-health?status=waiting");
    assert.equal(waiting.body.data.rows[0].reason, "Hostinger sending limit, will retry");

    const one = await call("POST", "/email-health/f1/retry");
    assert.equal(one.status, 200);
    assert.equal(one.body.data.status, "sent");
    const code = await call("POST", "/email-health/f2/retry");
    assert.equal(code.status, 400);
    assert.equal(code.body.code, "no_body");
    assert.equal((await call("POST", "/email-health/nope/retry")).status, 404);

    db.emailLog.rows.find((row) => row.id === "f1").status = "failed";
    const all = await call("POST", "/email-health/retry-failed", {});
    assert.deepEqual(all.body.data, { started: 1, skipped: 1 });
    assert.equal(jobs.length, 1);
    await jobs[0]();
    assert.deepEqual(retried, ["f1", "f2", "f1"]);

    const sent = await call("POST", "/email-health/test");
    assert.equal(sent.status, 200);
    assert.equal(sent.body.data.sentTo, "admin@example.test");
    assert.equal(sent.body.data.status, "queued");
    assert.equal(tests[0].logKey, "admin.test_email");
    assert.match(tests[0].text, /^Hi Gourav,/);
  } finally {
    await close();
  }
});

test("email health before the migration: a plain message, not an error", async () => {
  const store = createEmailLogStore({ getPrisma: async () => ({}), logger: quiet });
  const { call, close } = await start({ emailLog: () => store });
  try {
    const page = await call("GET", "/email-health");
    assert.equal(page.status, 200);
    assert.equal(page.body.data.ready, false);
    assert.match(page.body.data.message, /20270102120000_email_log/);
    assert.deepEqual(page.body.data.rows, []);
  } finally {
    await close();
  }
});

test("expert reminders and WhatsApp spend settings: Save, History, Restore; Meta's numbers or a plain reason", async () => {
  const reminders = settingStore("expert_profile_reminders", normalizeExpertReminderSettings);
  const spend = settingStore("whatsapp_spend_settings", normalizeSpendSettings);
  let pricingArgs = null;
  const { call, close } = await start({
    expertReminderStore: () => reminders,
    spendStore: () => spend,
    loadMetaTemplates: async () => ({ ok: false, templates: [], error: "Set WHATSAPP_WABA_ID." }),
    metaPricing: async (args) => {
      pricingArgs = args;
      return { ok: false, reason: "no_permission", error: "The WhatsApp access token can't read Meta's spend." };
    },
    config: { WHATSAPP_WABA_ID: "1234567890", WHATSAPP_ACCESS_TOKEN: "secret-token-value" },
  });
  try {
    const first = await call("GET", "/expert-reminders");
    assert.deepEqual(first.body.data.settings, { enabled: true, everyDays: 3, channel: "whatsapp" });
    assert.deepEqual(first.body.data.channels, ["whatsapp", "email", "both"]);
    await call("PUT", "/expert-reminders", { enabled: true, everyDays: 2, channel: "whatsapp" });
    const saved = await call("PUT", "/expert-reminders", { enabled: false, everyDays: 5, channel: "email", note: "Pause" });
    assert.deepEqual(saved.body.data.settings, { enabled: false, everyDays: 5, channel: "email" });
    assert.equal(saved.body.data.history.length, 1);
    const restored = await call("POST", "/expert-reminders/restore", { versionId: saved.body.data.history[0].id });
    assert.deepEqual(restored.body.data.settings, { enabled: true, everyDays: 2, channel: "whatsapp" });

    const spendPage = await call("GET", "/whatsapp/spend-settings");
    assert.deepEqual(spendPage.body.data.settings.templates, { catalance_notification: "marketing" });
    assert.equal(spendPage.body.data.metaTemplates.ok, false);
    assert.equal(spendPage.body.data.metaTemplates.error, "Set WHATSAPP_WABA_ID.");
    const edited = await call("PUT", "/whatsapp/spend-settings", { rates: { marketing: 0.86, utility: 0.12, authentication: 0.12 }, templates: { catalance_notification: "marketing", catalance_notification_v2: "utility" } });
    assert.equal(edited.body.data.settings.rates.marketing, 0.86);
    assert.equal(edited.body.data.settings.templates.catalance_notification_v2, "utility");

    const meta = await call("GET", "/whatsapp/spend/meta?timeframe=30d");
    assert.equal(meta.status, 200);
    assert.equal(meta.body.data.ok, false);
    assert.equal(meta.body.data.timeframe, "30d");
    assert.equal(Math.round((pricingArgs.endMs - pricingArgs.startMs) / 86_400_000), 30);
    assert.doesNotMatch(JSON.stringify(meta.body), /secret-token-value/);
  } finally {
    await close();
  }
});
