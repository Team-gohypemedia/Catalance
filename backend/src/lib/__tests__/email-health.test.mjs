// round 8 (P3): every email is written to the email health log (a fake table), a refused email's row follows its
// retries, a restart no longer loses waiting emails, and the admin can send a failed one again. Codes keep no
// body. nodemailer and Resend are fakes: nothing is sent, no database is touched.
import test from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

const srcHref = new URL("../../", import.meta.url).href; // backend/src/
const STUB_PREFIX = "stub:email-health/";
const STUBS = {
  nodemailer:
    "export default { createTransport: () => ({ sendMail: (mail) => globalThis.__emailHealthSend(mail) }) };",
  resend: "export const resend = null; export const ensureResendClient = () => null;",
};
nodeModule.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "nodemailer") return { url: `${STUB_PREFIX}nodemailer`, shortCircuit: true };
    if (specifier === "./resend.js" && String(context.parentURL || "").startsWith(srcHref)) return { url: `${STUB_PREFIX}resend`, shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith(STUB_PREFIX)) return { format: "module", source: STUBS[url.slice(STUB_PREFIX.length)], shortCircuit: true };
    return nextLoad(url, context);
  },
});

process.env.SMTP_PASS = "test-only-secret";
process.env.SMTP_HOST = "smtp.example.test";
process.env.SMTP_USER = "mailer@example.test";
const { resumeLoggedEmails, retryLoggedEmail, sendEmailNow, sendEmailWithResult, setMailRetryQueueForTesting } = await import(new URL("lib/email-service.js", srcHref).href);
const { createEmailLogStore, setEmailLogForTesting } = await import(new URL("modules/admin-ops/emails/email-log.js", srcHref).href);
const { fakeEmailLogDb } = await import(new URL("modules/admin-ops/__tests__/email-log-fake.mjs", srcHref).href);

const RATE_LIMIT = Object.assign(new Error('Message failed: 451 4.7.1 Ratelimit "hostinger_out_ratelimit" exceeded'), { responseCode: 451 });
const quiet = { log() {}, warn() {}, error() {} };
const fakeClock = () => {
  const state = { now: 1_000_000, timers: [] };
  return {
    now: () => state.now,
    setTimer: (fn, ms) => state.timers.push({ fn, at: state.now + ms }),
    async advance(ms) {
      const until = state.now + ms;
      for (;;) {
        state.timers.sort((a, b) => a.at - b.at);
        const next = state.timers[0];
        if (!next || next.at > until) break;
        state.timers.shift();
        state.now = Math.max(state.now, next.at);
        await next.fn();
      }
      state.now = until;
    },
  };
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const silence = async (work) => {
  const original = { warn: console.warn, error: console.error, log: console.log };
  Object.assign(console, quiet);
  try {
    return await work();
  } finally {
    Object.assign(console, original);
  }
};
const setup = () => {
  const db = fakeEmailLogDb();
  const store = createEmailLogStore({ getPrisma: async () => db, logger: quiet });
  setEmailLogForTesting(store);
  const clock = fakeClock();
  setMailRetryQueueForTesting({ delaysMs: [60_000, 180_000], cooldownMs: 120_000, now: clock.now, setTimer: clock.setTimer, logger: quiet });
  return { db, store, clock };
};
test.afterEach(() => {
  setEmailLogForTesting(null);
  setMailRetryQueueForTesting(null);
});

test("a sent email gets one row: recipient, subject, key, sent, 1 try, the body to send it again", async () => {
  const { db } = setup();
  globalThis.__emailHealthSend = async () => ({ messageId: "m1" });
  await silence(() => sendEmailNow({ to: "asha@example.test", subject: "New quote", text: "Hi", logKey: "client.new_quote" }));
  await settle();
  assert.equal(db.emailLog.rows.length, 1);
  const row = db.emailLog.rows[0];
  assert.equal(row.recipients, "asha@example.test");
  assert.equal(row.emailKey, "client.new_quote");
  assert.equal(row.status, "sent");
  assert.equal(row.provider, "smtp");
  assert.equal(row.attempts, 1);
  assert.equal(row.payload.to, "asha@example.test");
  assert.match(row.payload.html, /Hi/);
});

test("a code (OTP) keeps no body and can't be sent again", async () => {
  const { db, store } = setup();
  globalThis.__emailHealthSend = async () => {
    throw Object.assign(new Error("550 5.1.1 user unknown"), { responseCode: 550 });
  };
  const ok = await silence(() => sendEmailNow({ to: "u@example.test", subject: "Your Catalance Sign-In Code", html: "<p>Your code is <b>482913</b></p>", rawHtml: true, emailKey: "account.otp" }));
  assert.equal(ok, false);
  await settle();
  const row = db.emailLog.rows[0];
  assert.equal(row.sensitive, true);
  assert.equal(row.payload, null);
  assert.equal(row.status, "failed");
  assert.doesNotMatch(JSON.stringify(row), /482913/);
  const retry = await retryLoggedEmail(row, { store });
  assert.equal(retry.code, "no_body");
});

test("Hostinger's limit: the row is queued, then retrying, then sent; callers still get true", async () => {
  const { db, clock } = setup();
  let calls = 0;
  globalThis.__emailHealthSend = async () => {
    calls += 1;
    if (calls <= 2) throw RATE_LIMIT;
    return { messageId: "m" };
  };
  const result = await silence(() => sendEmailWithResult({ to: "pm@example.test", subject: "Alert", text: "Hi", logKey: "team.whatsapp_alert" }));
  assert.equal(result.ok, true);
  assert.equal(result.status, "queued");
  await settle();
  assert.equal(db.emailLog.rows[0].status, "queued");
  assert.match(db.emailLog.rows[0].lastError, /451 4\.7\.1/);
  await silence(() => clock.advance(120_000));
  await settle();
  assert.equal(db.emailLog.rows[0].status, "retrying");
  await silence(() => clock.advance(180_000));
  await settle();
  const row = db.emailLog.rows[0];
  assert.equal(row.status, "sent");
  assert.equal(row.attempts, 3);
  assert.equal(db.emailLog.rows.length, 1, "one row per email");
  assert.doesNotMatch(JSON.stringify(row), /test-only-secret/);
});

test("a lasting refusal ends as failed with the reason; the admin can send it again", async () => {
  const { db, store } = setup();
  globalThis.__emailHealthSend = async () => {
    throw Object.assign(new Error("Invalid login: 535 5.7.8 Error: authentication failed"), { responseCode: 535, code: "EAUTH" });
  };
  assert.equal(await silence(() => sendEmailNow({ to: "c@example.test", subject: "Receipt words", text: "Hi" })), false);
  await settle();
  const row = db.emailLog.rows[0];
  assert.equal(row.status, "failed");
  assert.match(row.lastError, /535/);
  globalThis.__emailHealthSend = async () => ({ messageId: "again" });
  const retry = await silence(() => retryLoggedEmail(row, { store }));
  assert.equal(retry.ok, true);
  assert.equal(db.emailLog.rows[0].status, "sent");
  assert.equal(db.emailLog.rows[0].attempts, 2);
  assert.equal((await retryLoggedEmail(db.emailLog.rows[0], { store })).code, "not_failed", "a sent email is not sent twice");
});

test("after a restart: waiting rows younger than 24 hours go back in the queue, older ones fail, codes are dropped", async () => {
  const { db, store, clock } = setup();
  const now = Date.now();
  db.emailLog.rows.push(
    { id: "w1", status: "retrying", attempts: 2, createdAt: new Date(now - 60_000), recipients: "a@example.test", subject: "Update", sensitive: false, payload: { to: "a@example.test", subject: "Update", html: "<p>x</p>" } },
    { id: "w2", status: "queued", attempts: 0, createdAt: new Date(now - 60_000), recipients: "b@example.test", subject: "Code", sensitive: true, payload: null },
    { id: "w3", status: "retrying", attempts: 5, createdAt: new Date(now - 30 * 60 * 60 * 1000), recipients: "c@example.test", subject: "Old", sensitive: false, payload: { to: "c@example.test" } },
    // queued by this server after it started: already in its queue, not added twice
    { id: "w4", status: "queued", attempts: 0, createdAt: new Date(now + 60_000), recipients: "e@example.test", subject: "New", sensitive: false, payload: { to: "e@example.test" } }
  );
  const sent = [];
  globalThis.__emailHealthSend = async (mail) => {
    sent.push(mail.to);
    return { messageId: "r" };
  };
  const result = await silence(() => resumeLoggedEmails({ store, logger: quiet }));
  assert.deepEqual(result, { resumed: 1, expired: 1, dropped: 1 });
  await settle();
  assert.equal(db.emailLog.rows.find((row) => row.id === "w3").status, "failed");
  assert.equal(db.emailLog.rows.find((row) => row.id === "w2").status, "failed");
  await silence(() => clock.advance(60_000));
  await settle();
  assert.deepEqual(sent, ["a@example.test"]);
  assert.equal(db.emailLog.rows.find((row) => row.id === "w4").status, "queued");
  const resumed = db.emailLog.rows.find((row) => row.id === "w1");
  assert.equal(resumed.status, "sent");
  assert.equal(resumed.attempts, 3);
});

test("the log never blocks or fails a send (no table, a broken database, the log switched off)", async () => {
  setEmailLogForTesting(createEmailLogStore({ getPrisma: async () => { throw new Error("db down"); }, logger: quiet }));
  setMailRetryQueueForTesting({ logger: quiet });
  globalThis.__emailHealthSend = async () => ({ messageId: "ok" });
  assert.equal(await silence(() => sendEmailNow({ to: "x@example.test", subject: "Hi", text: "Hi" })), true);
  setEmailLogForTesting(createEmailLogStore({ getPrisma: async () => ({}), logger: quiet }));
  assert.equal(await silence(() => sendEmailNow({ to: "x@example.test", subject: "Hi", text: "Hi" })), true);
  setEmailLogForTesting(null);
  assert.equal(await silence(() => sendEmailNow({ to: "x@example.test", subject: "Hi", text: "Hi" })), true);
});
