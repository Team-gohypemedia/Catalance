import test from "node:test";
import assert from "node:assert/strict";

import {
  MAX_OTP_FAILED_ATTEMPTS,
  OTP_LOCK_DURATION_MS,
  OTP_LOCKED_MARKER,
  claimOtpSuccess,
  createOtpLockedError,
  encodeStoredOtp,
  evaluateOtpAttempt,
  getOtpLockState,
  parseStoredOtp,
  verifyOtpWithLock
} from "../otp-attempt-lock.js";

const NOW = Date.parse("2026-11-13T10:00:00.000Z");
const IN_10_MIN = new Date(NOW + 10 * 60 * 1000);

class FakeAppError extends Error {
  constructor(message, statusCode, details) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
  }
}

// Minimal in-memory stand-in for prisma.user (compare-and-set semantics).
const createUserDelegate = (initial) => {
  const rows = new Map([[initial.id, { ...initial }]]);
  return {
    rows,
    async findUnique({ where }) {
      const row = rows.get(where.id);
      return row ? { ...row } : null;
    },
    async updateMany({ where, data }) {
      const row = rows.get(where.id);
      if (!row || (row.otpCode ?? null) !== (where.otpCode ?? null)) return { count: 0 };
      rows.set(where.id, { ...row, ...data });
      return { count: 1 };
    }
  };
};

test("parse/encode round-trip of stored OTP with failure counter", () => {
  assert.deepEqual(parseStoredOtp("123456"), { code: "123456", failures: 0, locked: false });
  assert.equal(encodeStoredOtp("123456", 0), "123456");
  assert.equal(encodeStoredOtp("123456", 3), "123456#3");
  assert.deepEqual(parseStoredOtp("123456#3"), { code: "123456", failures: 3, locked: false });
  assert.equal(parseStoredOtp(OTP_LOCKED_MARKER).locked, true);
  assert.deepEqual(parseStoredOtp(null), { code: "", failures: 0, locked: false });
});

test("correct code is accepted and clears the OTP", () => {
  const result = evaluateOtpAttempt({
    otpCode: "123456#2",
    otpExpires: IN_10_MIN,
    submittedOtp: " 123456 ",
    now: NOW
  });
  assert.equal(result.status, "valid");
  assert.deepEqual(result.update, { otpCode: null, otpExpires: null });
});

test("wrong code increments the counter and reports remaining attempts", () => {
  const result = evaluateOtpAttempt({
    otpCode: "123456",
    otpExpires: IN_10_MIN,
    submittedOtp: "000000",
    now: NOW
  });
  assert.equal(result.status, "invalid");
  assert.equal(result.remainingAttempts, MAX_OTP_FAILED_ATTEMPTS - 1);
  assert.equal(result.update.otpCode, "123456#1");
  assert.equal(result.update.otpExpires.getTime(), IN_10_MIN.getTime());
});

test("5th wrong code invalidates the OTP and locks for 15 minutes", () => {
  const result = evaluateOtpAttempt({
    otpCode: `123456#${MAX_OTP_FAILED_ATTEMPTS - 1}`,
    otpExpires: IN_10_MIN,
    submittedOtp: "999999",
    now: NOW
  });
  assert.equal(result.status, "locked");
  assert.equal(result.justLocked, true);
  assert.equal(result.update.otpCode, OTP_LOCKED_MARKER);
  assert.equal(result.update.otpExpires.getTime(), NOW + OTP_LOCK_DURATION_MS);
  assert.equal(result.retryAfterSeconds, 15 * 60);
});

test("while locked even the right code is refused; after the lock a new OTP is needed", () => {
  const lockedUntil = new Date(NOW + 5 * 60 * 1000);
  const locked = evaluateOtpAttempt({
    otpCode: OTP_LOCKED_MARKER,
    otpExpires: lockedUntil,
    submittedOtp: "123456",
    now: NOW
  });
  assert.equal(locked.status, "locked");
  assert.equal(locked.retryAfterSeconds, 300);
  assert.equal(locked.update, undefined);

  const after = evaluateOtpAttempt({
    otpCode: OTP_LOCKED_MARKER,
    otpExpires: lockedUntil,
    submittedOtp: "123456",
    now: lockedUntil.getTime() + 1
  });
  assert.equal(after.status, "missing");
  assert.equal(getOtpLockState({ otpCode: OTP_LOCKED_MARKER, otpExpires: lockedUntil }, lockedUntil.getTime() + 1).locked, false);
});

test("expired and missing codes are rejected without counting", () => {
  assert.equal(
    evaluateOtpAttempt({ otpCode: "123456", otpExpires: new Date(NOW - 1), submittedOtp: "123456", now: NOW }).status,
    "expired"
  );
  assert.equal(
    evaluateOtpAttempt({ otpCode: null, otpExpires: null, submittedOtp: "123456", now: NOW }).status,
    "missing"
  );
});

test("verifyOtpWithLock persists failures and locks after 5 wrong tries", async () => {
  const delegate = createUserDelegate({ id: "u1", otpCode: "654321", otpExpires: IN_10_MIN });
  const statuses = [];
  for (let i = 0; i < MAX_OTP_FAILED_ATTEMPTS; i += 1) {
    const user = await delegate.findUnique({ where: { id: "u1" } });
    const result = await verifyOtpWithLock({ userDelegate: delegate, user, submittedOtp: "111111", now: NOW });
    statuses.push(result.status);
  }
  assert.deepEqual(statuses, ["invalid", "invalid", "invalid", "invalid", "locked"]);
  assert.equal(delegate.rows.get("u1").otpCode, OTP_LOCKED_MARKER);

  const user = await delegate.findUnique({ where: { id: "u1" } });
  const blocked = await verifyOtpWithLock({ userDelegate: delegate, user, submittedOtp: "654321", now: NOW });
  assert.equal(blocked.status, "locked");
});

test("verifyOtpWithLock counts concurrent guesses made from a stale read", async () => {
  const delegate = createUserDelegate({ id: "u2", otpCode: "654321", otpExpires: IN_10_MIN });
  const staleUser = await delegate.findUnique({ where: { id: "u2" } });
  // Two requests read the same row, both guess wrong.
  await verifyOtpWithLock({ userDelegate: delegate, user: staleUser, submittedOtp: "000001", now: NOW });
  await verifyOtpWithLock({ userDelegate: delegate, user: staleUser, submittedOtp: "000002", now: NOW });
  assert.equal(delegate.rows.get("u2").otpCode, "654321#2");
});

test("claimOtpSuccess only consumes the code if it is unchanged", async () => {
  const delegate = createUserDelegate({ id: "u3", otpCode: "654321", otpExpires: IN_10_MIN });
  const user = await delegate.findUnique({ where: { id: "u3" } });
  delegate.rows.set("u3", { ...user, otpCode: OTP_LOCKED_MARKER });
  assert.equal(await claimOtpSuccess({ userDelegate: delegate, user }), false);

  delegate.rows.set("u3", { ...user });
  assert.equal(await claimOtpSuccess({ userDelegate: delegate, user }), true);
  assert.equal(delegate.rows.get("u3").otpCode, null);
});

test("locked error is a 429 with a clear message and retry info", () => {
  const error = createOtpLockedError(FakeAppError, {
    retryAfterSeconds: 900,
    lockedUntil: new Date(NOW + 900000)
  });
  assert.equal(error.statusCode, 429);
  assert.equal(error.message, "Too many wrong codes. Try again in 15 minutes.");
  assert.equal(error.details.code, "OTP_LOCKED");
  assert.equal(error.details.retryAfterSeconds, 900);
});
