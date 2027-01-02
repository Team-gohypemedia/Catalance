// round 8 (P3): the email health log. Pure helpers, the best-effort store (fake Prisma) and one email's entry.
import test from "node:test";
import assert from "node:assert/strict";

import {
  EMAIL_LOG_STATUS,
  createEmailLogHandle,
  createEmailLogStore,
  emailLogView,
  isSensitiveEmail,
  plainMailReason,
  retryPayloadOf,
  safeSubject,
  shortMailError,
} from "../emails/email-log.js";
import { fakeEmailLogDb } from "./email-log-fake.mjs";

const quiet = { warn() {}, log() {}, error() {} };

test("codes, password links and login emails are sensitive: no body kept, subject numbers hidden", () => {
  assert.equal(isSensitiveEmail({ emailKey: "account.otp", subject: "Anything" }), true);
  assert.equal(isSensitiveEmail({ emailKey: "account.password_reset" }), true);
  assert.equal(isSensitiveEmail({ subject: "Your Catalance Sign-In Code" }), true);
  assert.equal(isSensitiveEmail({ subject: "Verify Your Email - Catalance" }), true);
  assert.equal(isSensitiveEmail({ subject: "Reset Your Password - Catalance" }), true);
  assert.equal(isSensitiveEmail({ subject: "Your magic link" }), true);
  assert.equal(isSensitiveEmail({ emailKey: "client.new_quote", subject: "New quote for Logo" }), false);
  assert.equal(safeSubject("Your code is 482913", true), "Your code is ******");
  assert.equal(safeSubject("Invoice 2027 ready", false), "Invoice 2027 ready");
  assert.equal(retryPayloadOf({ to: "a@example.test", subject: "Code", html: "<p>123456</p>" }, true), null);
  assert.deepEqual(retryPayloadOf({ to: "a@example.test", subject: "Hi", html: "<p>x</p>", text: "x", replyTo: "r@example.test" }, false), {
    to: "a@example.test",
    subject: "Hi",
    html: "<p>x</p>",
    text: "x",
    replyTo: "r@example.test",
  });
});

test("the short reason: SMTP code and text, addresses masked, secrets removed", () => {
  const rateLimit = Object.assign(new Error('Message failed: 451 4.7.1 Ratelimit "hostinger_out_ratelimit" exceeded'), { responseCode: 451, code: "EMESSAGE" });
  assert.match(shortMailError(rateLimit), /^Message failed: 451 4\.7\.1 Ratelimit/);
  const auth = Object.assign(new Error("Invalid login: 535 5.7.8 Error: authentication failed"), { code: "EAUTH", responseCode: 535 });
  assert.equal(shortMailError(auth), "EAUTH Invalid login: 535 5.7.8 Error: authentication failed");
  assert.equal(shortMailError("Refused for someone@example.com"), "Refused for so***@example.com");
  const leaky = shortMailError("login failed pass=SuperSecret123 key re_abcdefghijk12345", { secrets: ["SuperSecret123"] });
  assert.doesNotMatch(leaky, /SuperSecret123|re_abcdefghijk12345/);
  assert.equal(shortMailError(null), null);
  assert.ok(shortMailError("x".repeat(500)).length <= 240);
});

test("reasons in plain words", () => {
  assert.equal(plainMailReason({ status: "retrying", lastError: "451 4.7.1 Ratelimit hostinger_out_ratelimit exceeded" }), "Hostinger sending limit, will retry");
  assert.equal(plainMailReason({ status: "queued", lastError: "Hostinger sending limit (paused for a few minutes)" }), "Hostinger sending limit, will retry");
  assert.match(plainMailReason({ status: "failed", lastError: "EAUTH Invalid login: 535 5.7.8" }), /login was refused/);
  assert.equal(plainMailReason({ status: "failed", lastError: "550 5.1.1 user unknown" }), "The email address does not exist");
  assert.equal(plainMailReason({ status: "failed", lastError: "ETIMEDOUT connection timeout" }), "Could not reach the email server");
  assert.equal(plainMailReason({ status: "failed", lastError: "No email sender is set up on the server (SMTP or Resend)" }), "No email sender is set up on the server");
  assert.equal(plainMailReason({ status: "failed", lastError: "Still not sent after 24 hours" }), "Still not sent after 24 hours");
  assert.equal(plainMailReason({ status: "sent" }), "Sent");
  const view = emailLogView({ id: "1", status: "failed", recipients: "a@example.test", subject: "Hi", payload: { to: "a@example.test" }, sensitive: false, emailKey: "client.new_quote" }, { labelOf: () => "New quote" });
  assert.equal(view.canRetry, true);
  assert.equal(view.emailLabel, "New quote");
  assert.equal(emailLogView({ id: "2", status: "failed", payload: null, sensitive: true }).canRetry, false, "codes can't be sent again");
});

test("one email's entry: the first outcome creates the row, later ones update it; sensitive rows keep no body", async () => {
  const db = fakeEmailLogDb();
  const store = createEmailLogStore({ getPrisma: async () => db, logger: quiet });
  const entry = createEmailLogHandle({ store, base: { to: ["a@example.test", "b@example.test"], subject: "Hello", emailKey: "team.whatsapp_alert", sensitive: false, payload: { to: "a@example.test", subject: "Hello", html: "<p>x</p>" } } });
  void entry.waiting({ status: EMAIL_LOG_STATUS.QUEUED, error: "451 4.7.1 Ratelimit" });
  void entry.waiting({ status: EMAIL_LOG_STATUS.RETRYING, error: "451 4.7.1 Ratelimit" });
  void entry.sent({ provider: "smtp" });
  await entry.settled();
  assert.equal(db.emailLog.rows.length, 1);
  const row = db.emailLog.rows[0];
  assert.equal(row.recipients, "a@example.test, b@example.test");
  assert.equal(row.status, "sent");
  assert.equal(row.attempts, 3);
  assert.equal(row.lastError, null);
  assert.ok(row.sentAt instanceof Date);
  assert.equal(row.payload.html, "<p>x</p>");

  const code = createEmailLogHandle({ store, base: { to: "u@example.test", subject: "Your code 123456", emailKey: "account.otp", sensitive: true, payload: { html: "<p>123456</p>" } } });
  await code.failed({ error: "550 5.1.1 user unknown" });
  const codeRow = db.emailLog.rows[1];
  assert.equal(codeRow.payload, null);
  assert.equal(codeRow.sensitive, true);
  assert.equal(codeRow.subject, "Your code ******");
  assert.equal(codeRow.status, "failed");
});

test("logging never throws: no table, no client, a failing write", async () => {
  const missing = createEmailLogStore({ getPrisma: async () => ({}), logger: quiet });
  assert.equal(await missing.create({ recipients: "a", subject: "b" }), null, "no emailLog in the Prisma client");
  const noTable = createEmailLogStore({ getPrisma: async () => fakeEmailLogDb({ failWith: Object.assign(new Error("The table `email_logs` does not exist"), { code: "P2021" }) }), logger: quiet });
  assert.equal(await noTable.create({ recipients: "a" }), null);
  assert.equal(await noTable.update("x", { status: "sent" }), false);
  const broken = createEmailLogStore({ getPrisma: async () => { throw new Error("db down"); }, logger: quiet });
  const entry = createEmailLogHandle({ store: broken, base: { to: "a@example.test", subject: "x" } });
  await entry.sent();
  assert.deepEqual(await broken.findWaiting(), []);
  assert.equal(await broken.expireWaiting(), 0);
  const none = createEmailLogHandle({ store: null, base: {} });
  assert.equal(await none.sent(), null, "no store: nothing to do");
  await assert.rejects(() => missing.counts({ days: 7 }), (error) => error.code === "EMAIL_LOG_NOT_READY" && error.statusCode === 503);
});

test("counts for 7 days, waiting rows to resume, expiry after 24 hours, pruning after 90 days", async () => {
  const db = fakeEmailLogDb();
  const now = Date.now();
  const store = createEmailLogStore({ getPrisma: async () => db, now: () => now, logger: quiet });
  const add = (status, ageMs) => db.emailLog.rows.push({ id: `r${db.emailLog.rows.length}`, status, createdAt: new Date(now - ageMs), attempts: 1 });
  add("sent", 1000);
  add("sent", 2000);
  add("failed", 3000);
  add("queued", 4000);
  add("retrying", 30 * 60 * 60 * 1000); // 30 hours: too old to resume
  add("sent", 100 * 24 * 60 * 60 * 1000); // 100 days
  assert.deepEqual(await store.counts({ days: 7 }), { sent: 2, failed: 1, waiting: 2, total: 5 });
  assert.deepEqual((await store.findWaiting()).map((row) => row.status), ["queued"]);
  assert.equal(await store.expireWaiting(), 1);
  assert.equal(db.emailLog.rows[4].status, "failed");
  assert.equal(db.emailLog.rows[4].lastError, "Still not sent after 24 hours");
  assert.equal(await store.prune(), 1);
  assert.equal(db.emailLog.rows.length, 5);
});
