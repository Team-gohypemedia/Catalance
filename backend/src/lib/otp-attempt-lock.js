/**
 * OTP brute-force protection (5 wrong tries -> 15 minute lock).
 *
 * Storage: no schema migration. The state lives in the existing
 * `User.otpCode` / `User.otpExpires` columns so it is shared across all
 * serverless instances (in-memory counters are not reliable on Vercel):
 *
 *   "123456"        fresh code, 0 failed attempts
 *   "123456#3"      code with 3 failed attempts so far
 *   "__LOCKED__"    code invalidated after too many failures;
 *                   `otpExpires` then holds the lock-until timestamp
 *
 * After the lock expires the user simply requests a new OTP (the old code is
 * gone). While locked, both verification and new OTP requests return 429.
 *
 * The pure helpers below have no DB/network dependencies (unit tested in
 * src/lib/__tests__/otp-attempt-lock.test.mjs). `verifyOtpWithLock` takes the
 * Prisma user delegate as a parameter and uses compare-and-set updates so
 * concurrent guesses are all counted.
 */
import crypto from "crypto";

export const MAX_OTP_FAILED_ATTEMPTS = 5;
export const OTP_LOCK_DURATION_MS = 15 * 60 * 1000;
export const OTP_LOCKED_MARKER = "__LOCKED__";
const FAILURE_SEPARATOR = "#";

const toTime = (value) => {
  if (value === null || value === undefined) return null;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
};

const toNowMs = (now) => toTime(now ?? Date.now()) ?? Date.now();

export const parseStoredOtp = (storedOtpCode) => {
  const raw = storedOtpCode === null || storedOtpCode === undefined ? "" : String(storedOtpCode);
  if (!raw) return { code: "", failures: 0, locked: false };
  if (raw === OTP_LOCKED_MARKER) return { code: "", failures: MAX_OTP_FAILED_ATTEMPTS, locked: true };

  const separatorIndex = raw.lastIndexOf(FAILURE_SEPARATOR);
  if (separatorIndex <= 0) return { code: raw, failures: 0, locked: false };

  const failures = Number.parseInt(raw.slice(separatorIndex + 1), 10);
  return {
    code: raw.slice(0, separatorIndex),
    failures: Number.isFinite(failures) && failures > 0 ? failures : 0,
    locked: false
  };
};

export const encodeStoredOtp = (code, failures = 0) => {
  const safeCode = String(code || "");
  const count = Number(failures) || 0;
  return count > 0 ? `${safeCode}${FAILURE_SEPARATOR}${count}` : safeCode;
};

export const getOtpLockState = ({ otpCode, otpExpires } = {}, now) => {
  const nowMs = toNowMs(now);
  const parsed = parseStoredOtp(otpCode);
  const lockedUntilMs = toTime(otpExpires);
  if (!parsed.locked || lockedUntilMs === null || lockedUntilMs <= nowMs) {
    return { locked: false, lockedUntil: null, retryAfterSeconds: 0 };
  }
  return {
    locked: true,
    lockedUntil: new Date(lockedUntilMs),
    retryAfterSeconds: Math.max(1, Math.ceil((lockedUntilMs - nowMs) / 1000))
  };
};

export const formatOtpLockMessage = (retryAfterSeconds) => {
  const minutes = Math.max(1, Math.ceil((Number(retryAfterSeconds) || 0) / 60));
  // round 6 (R3): the same words as the in-memory guard (otp-guard.js)
  return `Too many wrong codes. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
};

const safeEqual = (left, right) => {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
};

/**
 * Decide the outcome of one verification attempt.
 * status: "valid" | "invalid" | "locked" | "missing" | "expired"
 * `update` (when present) is the { otpCode, otpExpires } to persist.
 */
export const evaluateOtpAttempt = ({
  otpCode,
  otpExpires,
  submittedOtp,
  now,
  maxAttempts = MAX_OTP_FAILED_ATTEMPTS,
  lockDurationMs = OTP_LOCK_DURATION_MS
}) => {
  const nowMs = toNowMs(now);
  const lockState = getOtpLockState({ otpCode, otpExpires }, nowMs);
  if (lockState.locked) {
    return { status: "locked", ...lockState, remainingAttempts: 0 };
  }

  const parsed = parseStoredOtp(otpCode);
  const expiresMs = toTime(otpExpires);
  if (parsed.locked || !parsed.code || expiresMs === null) {
    return { status: "missing", remainingAttempts: 0 };
  }
  if (nowMs > expiresMs) {
    return { status: "expired", remainingAttempts: 0 };
  }

  const submitted = String(submittedOtp ?? "").trim();
  if (submitted && safeEqual(parsed.code, submitted)) {
    return { status: "valid", update: { otpCode: null, otpExpires: null } };
  }

  const failures = parsed.failures + 1;
  if (failures >= maxAttempts) {
    const lockedUntil = new Date(nowMs + lockDurationMs);
    return {
      status: "locked",
      justLocked: true,
      locked: true,
      lockedUntil,
      retryAfterSeconds: Math.ceil(lockDurationMs / 1000),
      remainingAttempts: 0,
      update: { otpCode: OTP_LOCKED_MARKER, otpExpires: lockedUntil }
    };
  }

  return {
    status: "invalid",
    remainingAttempts: maxAttempts - failures,
    update: { otpCode: encodeStoredOtp(parsed.code, failures), otpExpires: new Date(expiresMs) }
  };
};

/**
 * Apply one attempt against the DB with compare-and-set on otpCode so parallel
 * guesses cannot share a single failure count. Returns the evaluation; the
 * caller maps status -> response (use `createOtpLockedError` for "locked").
 *
 * @param {object} params
 * @param {{ findUnique: Function, updateMany: Function }} params.userDelegate prisma.user
 * @param {{ id: string, otpCode?: string|null, otpExpires?: Date|null }} params.user
 */
export const verifyOtpWithLock = async ({
  userDelegate,
  user,
  submittedOtp,
  now,
  maxRetries = 5
}) => {
  let current = user;
  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    const result = evaluateOtpAttempt({
      otpCode: current?.otpCode,
      otpExpires: current?.otpExpires,
      submittedOtp,
      now: now ?? Date.now()
    });

    if (!result.update || result.status === "valid") {
      // "valid" is persisted by the caller together with its own updates; it
      // must re-check with `otpCode` in the where clause (see claimOtpSuccess).
      return result;
    }

    const { count } = await userDelegate.updateMany({
      where: { id: current.id, otpCode: current.otpCode ?? null },
      data: result.update
    });
    if (count > 0) return result;

    current = await userDelegate.findUnique({
      where: { id: current.id },
      select: { id: true, otpCode: true, otpExpires: true }
    });
    if (!current) return { status: "missing", remainingAttempts: 0 };
  }
  return { status: "invalid", remainingAttempts: 0 };
};

/**
 * Atomically consume a validated OTP (only succeeds if the stored value has
 * not changed since it was read, e.g. not locked by a parallel request).
 */
export const claimOtpSuccess = async ({ userDelegate, user }) => {
  const { count } = await userDelegate.updateMany({
    where: { id: user.id, otpCode: user.otpCode ?? null },
    data: { otpCode: null, otpExpires: null }
  });
  return count > 0;
};

export const createOtpLockedError = (AppErrorClass, result) =>
  new AppErrorClass(formatOtpLockMessage(result?.retryAfterSeconds), 429, {
    code: "OTP_LOCKED",
    retryAfterSeconds: result?.retryAfterSeconds || 0,
    lockedUntil: result?.lockedUntil ? new Date(result.lockedUntil).toISOString() : null
  });
