// Round 6 (R3): login security. The email OTP check (POST /api/auth/email/verify-otp) had no attempt limit
// in front of it; the guard counts wrong codes per identifier and per IP and rate limits code sends.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  createOtpGuard,
  formatOtpGuardMessage,
  otpIdentifierKey,
  otpPhoneKey,
  readClientIp,
  runGuardedOtpSend,
  runGuardedOtpVerify
} from "../otp-guard.js";

class FakeAppError extends Error {
  constructor(message, statusCode, details) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
  }
}

const START = Date.parse("2026-12-31T10:00:00.000Z");
const MIN = 60 * 1000;

const clock = () => {
  let t = START;
  return { now: () => t, advance: (ms) => { t += ms; } };
};

// A fake OTP check: the right code is "123456"; anything else is the service's 400.
const fakeCheck = (otp, { exists = true } = {}) => async () => {
  if (!exists) throw new FakeAppError("Invalid or expired verification code", 400);
  if (otp === "123456") return { accessToken: "token" };
  throw new FakeAppError("Invalid or expired verification code", 400, { code: "OTP_INVALID", remainingAttempts: 4 });
};

const verify = (guard, otp, extra = {}) =>
  runGuardedOtpVerify({
    guard,
    AppErrorClass: FakeAppError,
    identifier: otpIdentifierKey("email", extra.email || "client@example.com"),
    ip: extra.ip || "203.0.113.5",
    run: fakeCheck(otp, extra)
  });

const rejectsWith = async (promise, status, code) => {
  try {
    await promise;
  } catch (error) {
    assert.equal(error.statusCode, status, error.message);
    if (code) assert.equal(error.details?.code, code);
    return error;
  }
  assert.fail(`expected a ${status}`);
};

test("5 wrong codes → locked for 15 minutes with the clear message", async () => {
  const c = clock();
  const guard = createOtpGuard({ now: c.now });
  for (let i = 1; i <= 4; i += 1) {
    const error = await rejectsWith(verify(guard, "000000"), 400, "OTP_INVALID");
    assert.equal(error.details.remainingAttempts, 5 - i);
  }
  const locked = await rejectsWith(verify(guard, "000000"), 429, "OTP_LOCKED");
  assert.equal(locked.message, "Too many wrong codes. Try again in 15 minutes.");
  assert.equal(locked.details.retryAfterSeconds, 15 * 60);
});

test("the correct code during the lockout is still refused until the lock ends", async () => {
  const c = clock();
  const guard = createOtpGuard({ now: c.now });
  for (let i = 0; i < 5; i += 1) await verify(guard, "000000").catch(() => {});

  await rejectsWith(verify(guard, "123456"), 429, "OTP_LOCKED");
  c.advance(14 * MIN);
  const stillLocked = await rejectsWith(verify(guard, "123456"), 429, "OTP_LOCKED");
  assert.equal(stillLocked.message, "Too many wrong codes. Try again in 1 minute.");

  c.advance(1 * MIN + 1000);
  assert.deepEqual(await verify(guard, "123456"), { accessToken: "token" });
});

test("a correct code resets the count", async () => {
  const c = clock();
  const guard = createOtpGuard({ now: c.now });
  for (let i = 0; i < 4; i += 1) await verify(guard, "000000").catch(() => {});
  await verify(guard, "123456");
  // 4 more wrong codes are allowed again before the lock
  for (let i = 0; i < 4; i += 1) await rejectsWith(verify(guard, "000000"), 400, "OTP_INVALID");
  await rejectsWith(verify(guard, "000000"), 429, "OTP_LOCKED");
});

test("an unknown email answers exactly like a known one (no hint that it exists)", async () => {
  const guard = createOtpGuard({ now: clock().now });
  const known = await rejectsWith(verify(guard, "000000", { email: "known@example.com" }), 400);
  const unknown = await rejectsWith(verify(guard, "000000", { email: "nobody@example.com", exists: false }), 400);
  assert.equal(known.message, unknown.message);
  assert.deepEqual(known.details, unknown.details);
  for (let i = 0; i < 4; i += 1) await verify(guard, "000000", { email: "nobody@example.com", exists: false }).catch(() => {});
  await rejectsWith(verify(guard, "000000", { email: "nobody@example.com", exists: false }), 429, "OTP_LOCKED");
});

test("a missing account (404) answers like a wrong code", async () => {
  const guard = createOtpGuard({ now: clock().now });
  const error = await rejectsWith(
    runGuardedOtpVerify({
      guard,
      AppErrorClass: FakeAppError,
      identifier: "email:x@example.com",
      ip: "1.2.3.4",
      run: async () => { throw new FakeAppError("User not found", 404); },
      invalidMessage: "Invalid verification code"
    }),
    400,
    "OTP_INVALID"
  );
  assert.equal(error.message, "Invalid verification code");
});

test("the per-code lock from the database (429 OTP_LOCKED) locks the identifier here too", async () => {
  const guard = createOtpGuard({ now: clock().now });
  const run = async () => { throw new FakeAppError("old words", 429, { code: "OTP_LOCKED", retryAfterSeconds: 900 }); };
  const error = await rejectsWith(runGuardedOtpVerify({ guard, AppErrorClass: FakeAppError, identifier: "email:a@b.co", ip: "1.1.1.1", run }), 429, "OTP_LOCKED");
  assert.equal(error.message, "Too many wrong codes. Try again in 15 minutes.");
  assert.equal(guard.checkVerify({ identifier: "email:a@b.co" }).allowed, false);
});

test("other errors (500, 409) are not counted as wrong codes", async () => {
  const guard = createOtpGuard({ now: clock().now });
  for (let i = 0; i < 8; i += 1) {
    await rejectsWith(
      runGuardedOtpVerify({ guard, AppErrorClass: FakeAppError, identifier: "phone:911234", ip: "1.1.1.1", run: async () => { throw new FakeAppError("taken", 409); } }),
      409
    );
  }
  assert.equal(guard.checkVerify({ identifier: "phone:911234" }).allowed, true);
});

test("per-IP limit: 30 wrong codes over many emails lock that IP for 15 minutes", async () => {
  const c = clock();
  const guard = createOtpGuard({ now: c.now });
  for (let i = 0; i < 29; i += 1) await rejectsWith(verify(guard, "000000", { email: `user${i}@example.com` }), 400);
  const error = await rejectsWith(verify(guard, "000000", { email: "user99@example.com" }), 429, "OTP_LOCKED");
  assert.match(error.message, /Try again in 15 minutes/);
  // another IP is not affected
  assert.deepEqual(await verify(guard, "123456", { email: "other@example.com", ip: "198.51.100.7" }), { accessToken: "token" });
  c.advance(15 * MIN + 1000);
  assert.deepEqual(await verify(guard, "123456", { email: "user1@example.com" }), { accessToken: "token" });
});

test("sending codes: 30 s cooldown, 5 an hour per identifier, 20 an hour per IP, none while locked", async () => {
  const c = clock();
  const guard = createOtpGuard({ now: c.now });
  const send = (email, ip = "203.0.113.9") =>
    runGuardedOtpSend({ guard, AppErrorClass: FakeAppError, identifier: otpIdentifierKey("email", email), ip, run: async () => ({ sent: true }) });

  assert.deepEqual(await send("a@example.com"), { sent: true });
  const cooldown = await rejectsWith(send("a@example.com"), 429, "OTP_SEND_LIMIT");
  assert.match(cooldown.message, /wait 30 seconds/);
  for (let i = 0; i < 4; i += 1) {
    c.advance(31 * 1000);
    await send("a@example.com");
  }
  c.advance(31 * 1000);
  const hourly = await rejectsWith(send("a@example.com"), 429, "OTP_SEND_LIMIT");
  assert.match(hourly.message, /Try again in \d+ minutes/);

  // per IP: 20 different emails, then the 21st is refused
  const g2 = createOtpGuard({ now: c.now });
  const send2 = (email) => runGuardedOtpSend({ guard: g2, AppErrorClass: FakeAppError, identifier: otpIdentifierKey("email", email), ip: "192.0.2.1", run: async () => true });
  for (let i = 0; i < 20; i += 1) await send2(`p${i}@example.com`);
  await rejectsWith(send2("p20@example.com"), 429, "OTP_SEND_LIMIT");

  // locked identifier: no new code
  const g3 = createOtpGuard({ now: c.now });
  for (let i = 0; i < 5; i += 1) g3.recordFailure({ identifier: "email:l@example.com" });
  await rejectsWith(runGuardedOtpSend({ guard: g3, AppErrorClass: FakeAppError, identifier: "email:l@example.com", ip: "192.0.2.2", run: async () => true }), 429, "OTP_LOCKED");
});

test("a failed send is not counted (the person can try again at once)", async () => {
  const guard = createOtpGuard({ now: clock().now });
  const failing = () => runGuardedOtpSend({ guard, AppErrorClass: FakeAppError, identifier: "email:f@example.com", ip: "1.1.1.1", run: async () => { throw new FakeAppError("mail down", 502); } });
  await rejectsWith(failing(), 502);
  await rejectsWith(failing(), 502);
});

test("keys and IP: phone formats agree, the proxy's own X-Forwarded-For entry wins", () => {
  assert.equal(otpPhoneKey({ countryCode: "+91", phoneNumber: "098765 43210" }), otpPhoneKey({ countryCode: "91", phoneNumber: "919876543210" }));
  assert.equal(otpIdentifierKey("email", "  A@B.COM "), "email:a@b.com");
  assert.equal(otpIdentifierKey("email", ""), "");
  assert.equal(readClientIp({ headers: { "x-forwarded-for": "6.6.6.6, 203.0.113.5" }, ip: "127.0.0.1" }), "203.0.113.5");
  assert.equal(readClientIp({ headers: { "x-real-ip": "203.0.113.8" }, ip: "127.0.0.1" }), "203.0.113.8");
  assert.equal(readClientIp({ headers: {}, ip: "::ffff:10.0.0.1" }), "10.0.0.1");
  assert.equal(formatOtpGuardMessage(60), "Too many wrong codes. Try again in 1 minute.");
});

test("the maps stay bounded", () => {
  const c = clock();
  const guard = createOtpGuard({ now: c.now, maxEntries: 50 });
  for (let i = 0; i < 500; i += 1) guard.recordFailure({ identifier: `email:${i}@x.co`, ip: `10.0.${Math.floor(i / 250)}.${i % 250}` });
  for (let i = 0; i < 500; i += 1) guard.recordSend({ identifier: `email:${i}@x.co`, ip: `10.1.${Math.floor(i / 250)}.${i % 250}` });
  // the newest are still tracked
  assert.equal(guard.checkVerify({ identifier: "email:499@x.co" }).remainingAttempts, 4);
});

test("every OTP route goes through the guard (auth.controller.js)", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const source = fs.readFileSync(path.join(here, "../../controllers/auth.controller.js"), "utf8");
  for (const call of [
    "guardVerify(req, emailKeyOf(req), () => verifyUserOtp",
    "guardVerify(req, emailKeyOf(req), () => verifyEmailSigninOtp",
    "guardVerify(req, otpPhoneKey(req.body), () =>\n    verifyWhatsappOtp",
    "guardSend(req, emailKeyOf(req), () => registerUser",
    "guardSend(req, emailKeyOf(req), () => resendOtp",
    "guardSend(req, emailKeyOf(req), () => requestEmailSigninOtp",
    "guardSend(req, otpPhoneKey(req.body), () =>\n    requestWhatsappOtp",
    "guardSend(req, otpIdentifierKey(\"reset\", email), () => requestPasswordReset"
  ]) {
    assert.ok(source.replace(/\r\n/g, "\n").includes(call), `missing: ${call}`);
  }
});
