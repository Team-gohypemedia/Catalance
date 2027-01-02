// Round 6 (lead): Hostinger refused bursts with "451 4.7.1 Ratelimit hostinger_out_ratelimit exceeded" (live logs,
// 26 and 31 Dec). Emails now go one at a time at a steady pace, and a refused email is sent again later.
// nodemailer and Resend are fakes: nothing is sent.
import test from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

const srcHref = new URL("../../", import.meta.url).href; // backend/src/
const STUB_PREFIX = "stub:mail-retry/";
const STUBS = {
  nodemailer:
    "export default { createTransport: (options) => { globalThis.__mailRetryOptions = options; return { sendMail: (mail) => globalThis.__mailRetrySend(mail) }; } };",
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

process.env.SMTP_PASS = "test-only";
process.env.SMTP_HOST = "smtp.example.test";
process.env.SMTP_USER = "mailer@example.test";
delete process.env.SMTP_MAX_PER_MINUTE;
const { createMailRetryQueue, isTemporaryMailError, sendEmailNow, setMailRetryQueueForTesting, smtpPerMinute } = await import(
  new URL("lib/email-service.js", srcHref).href
);

const RATE_LIMIT = Object.assign(new Error('Message failed: 451 4.7.1 Ratelimit "hostinger_out_ratelimit" exceeded for key "x"'), { responseCode: 451 });
const quiet = { log() {}, warn() {}, error() {} };
const fakeClock = () => {
  const state = { now: 1_000_000, timers: [] };
  return {
    state,
    now: () => state.now,
    setTimer: (fn, ms) => state.timers.push({ fn, at: state.now + ms }),
    /** Moves the clock forward and runs every timer that is due, in order (also ones they add). */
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

test("which refusals are worth sending again", () => {
  assert.equal(isTemporaryMailError(RATE_LIMIT), true);
  assert.equal(isTemporaryMailError(new Error('Message failed: 451 4.7.1 Ratelimit "hostinger_out_ratelimit" exceeded')), true, "by the text alone");
  assert.equal(isTemporaryMailError({ code: "ECONNECTION" }), true);
  assert.equal(isTemporaryMailError({ responseCode: 535, message: "535 5.7.8 Authentication failed" }), false, "a wrong password is not retried");
  assert.equal(isTemporaryMailError({ responseCode: 550, message: "550 5.1.1 mailbox unavailable" }), false);
  assert.equal(smtpPerMinute({}), 10);
  assert.equal(smtpPerMinute({ SMTP_MAX_PER_MINUTE: "4" }), 4);
});

test("the retry queue: waits, pauses while Hostinger says too fast, then sends", async () => {
  const clock = fakeClock();
  let calls = 0;
  const queue = createMailRetryQueue({
    send: async () => {
      calls += 1;
      if (calls < 3) throw RATE_LIMIT;
    },
    delaysMs: [60_000, 180_000, 600_000],
    cooldownMs: 120_000,
    now: clock.now,
    setTimer: clock.setTimer,
    logger: quiet,
  });
  assert.equal(queue.enqueue({ to: "a@example.test" }), true);
  assert.equal(queue.waitingCount(), 1);
  await clock.advance(60_000);
  assert.equal(calls, 1, "first try again after a minute: refused");
  assert.equal(queue.isPaused(), true, "a refusal pauses new emails");
  await clock.advance(180_000);
  assert.equal(calls, 2);
  await clock.advance(600_000);
  assert.equal(calls, 3, "sent on the third try");
  assert.equal(queue.waitingCount(), 0);
});

test("the retry queue gives up on a lasting refusal and never holds more than its limit", async () => {
  const clock = fakeClock();
  const errors = [];
  const queue = createMailRetryQueue({
    send: async () => {
      throw Object.assign(new Error("535 Authentication failed"), { responseCode: 535 });
    },
    delaysMs: [1000, 2000],
    maxWaiting: 1,
    now: clock.now,
    setTimer: clock.setTimer,
    logger: { ...quiet, error: (...args) => errors.push(args.join(" ")) },
  });
  assert.equal(queue.enqueue({}, "one"), true);
  assert.equal(queue.enqueue({}, "two"), false, "over the limit: not queued");
  await clock.advance(10_000);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Gave up after 2 tries: one/);
  assert.equal(queue.waitingCount(), 0);
});

test("sendEmailNow: one connection at a steady pace; a rate-limit refusal is sent again later, not lost", async () => {
  assert.equal(globalThis.__mailRetryOptions.pool, true);
  assert.equal(globalThis.__mailRetryOptions.maxConnections, 1);
  assert.equal(globalThis.__mailRetryOptions.rateLimit, 10);

  const clock = fakeClock();
  setMailRetryQueueForTesting({ delaysMs: [60_000, 180_000], cooldownMs: 120_000, now: clock.now, setTimer: clock.setTimer, logger: quiet });
  const sent = [];
  let refuse = true;
  globalThis.__mailRetrySend = async (mail) => {
    if (refuse) throw RATE_LIMIT;
    sent.push(mail.to);
    return { messageId: `m${sent.length}` };
  };
  const original = { warn: console.warn, error: console.error, log: console.log };
  Object.assign(console, quiet);
  try {
    assert.equal(await sendEmailNow({ to: "swarn@example.test", subject: "Alert", text: "Hi" }), true, "queued counts as on its way");
    let tries = 0;
    globalThis.__mailRetrySend = async (mail) => {
      tries += 1;
      if (refuse) throw RATE_LIMIT;
      sent.push(mail.to);
      return { messageId: `m${sent.length}` };
    };
    assert.equal(await sendEmailNow({ to: "pm@example.test", subject: "Alert", text: "Hi" }), true);
    assert.equal(tries, 0, "while Hostinger says too fast, a new email waits instead of another refusal");
    refuse = false;
    await clock.advance(120_000);
    assert.deepEqual(sent.sort(), ["pm@example.test", "swarn@example.test"]);
  } finally {
    Object.assign(console, original);
    setMailRetryQueueForTesting(null);
  }
});
