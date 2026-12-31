/**
 * Login security (round 6, R3): an in-memory guard in front of every OTP check and every OTP send
 * (POST /api/auth/verify-otp, /email/verify-otp, /whatsapp/verify-otp, /signup, /resend-otp,
 * /email/request-otp, /whatsapp/request-otp, /forgot-password).
 *
 * It sits on top of the per-code lock kept with the code itself (otp-attempt-lock.js, User.otpCode):
 *   - per identifier (an email or a phone number), whether or not an account exists, so the answers never
 *     tell whether an email is registered: 5 wrong codes → locked for 15 minutes (the code is also
 *     invalidated by otp-attempt-lock.js). A correct code clears the count. While locked, even the right
 *     code is refused and no new code is sent.
 *   - per IP: 30 wrong codes within 15 minutes (any identifiers) → that IP is locked for 15 minutes.
 *   - sends: one code per identifier every 30 seconds, at most 5 an hour per identifier and 20 an hour
 *     per IP.
 * Answers: HTTP 429, "Too many wrong codes. Try again in 15 minutes." with details
 * { code: "OTP_LOCKED", retryAfterSeconds, lockedUntil } (src/shared/lib/otp-errors.js reads them).
 *
 * The counters live in this process (TTL maps, bounded): a restart clears them, the per-code lock in the
 * database stays. No migration.
 */

export const OTP_GUARD_DEFAULTS = Object.freeze({
  maxFailures: 5,
  lockMs: 15 * 60 * 1000,
  ipMaxFailures: 30,
  ipWindowMs: 15 * 60 * 1000,
  ipLockMs: 15 * 60 * 1000,
  sendCooldownMs: 30 * 1000,
  sendMaxPerIdentifier: 5,
  sendMaxPerIp: 20,
  sendWindowMs: 60 * 60 * 1000,
  maxEntries: 20000,
});

const minutesOf = (seconds) => Math.max(1, Math.ceil((Number(seconds) || 0) / 60));

export const formatOtpGuardMessage = (retryAfterSeconds) => {
  const minutes = minutesOf(retryAfterSeconds);
  return `Too many wrong codes. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
};

export const formatOtpSendMessage = (retryAfterSeconds) => {
  const seconds = Math.max(1, Math.ceil(Number(retryAfterSeconds) || 0));
  if (seconds < 60) return `Please wait ${seconds} seconds before asking for another code.`;
  const minutes = minutesOf(seconds);
  return `Too many codes asked for. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
};

/** "email:a@b.com" / "phone:919800000000" / "" (nothing to key on). */
export const otpIdentifierKey = (kind, value) => {
  const text = String(value ?? "").trim().toLowerCase();
  if (!text) return "";
  return `${kind}:${text}`;
};

const digitsOf = (value) => String(value ?? "").replace(/\D/g, "");

/** The phone key the WhatsApp OTP endpoints use (country code + number, no leading zeros). */
export const otpPhoneKey = ({ countryCode, phoneNumber } = {}) => {
  const country = digitsOf(countryCode);
  const phone = digitsOf(phoneNumber).replace(/^0+/, "");
  if (!phone) return "";
  return otpIdentifierKey("phone", phone.startsWith(country) ? phone : `${country}${phone}`);
};

/**
 * The client IP behind nginx (no "trust proxy" is set, so req.ip is the proxy). The last
 * X-Forwarded-For entry is the address the proxy itself saw (a client can only add entries before it),
 * then X-Real-IP, then the socket.
 */
export const readClientIp = (req) => {
  const forwarded = String(req?.headers?.["x-forwarded-for"] || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const realIp = String(req?.headers?.["x-real-ip"] || "").trim();
  const ip = forwarded[forwarded.length - 1] || realIp || req?.ip || req?.socket?.remoteAddress || "";
  return String(ip).replace(/^::ffff:/, "") || "unknown";
};

export const createOtpGuard = ({ now = () => Date.now(), ...options } = {}) => {
  const conf = { ...OTP_GUARD_DEFAULTS, ...options };
  const failures = new Map(); // identifier → { count, lastAt, lockedUntil }
  const ipFailures = new Map(); // ip → { hits: [t], lockedUntil }
  const sends = new Map(); // identifier → [t]
  const ipSends = new Map(); // ip → [t]

  const prune = (map, isDead) => {
    if (map.size <= conf.maxEntries) return;
    for (const [key, value] of map) if (isDead(value)) map.delete(key);
    while (map.size > conf.maxEntries) map.delete(map.keys().next().value);
  };

  const recent = (list, windowMs, t) => (Array.isArray(list) ? list.filter((at) => t - at < windowMs) : []);
  const secondsUntil = (until, t) => Math.max(1, Math.ceil((until - t) / 1000));

  const identifierState = (identifier, t) => {
    const entry = failures.get(identifier);
    if (!entry) return null;
    if (entry.lockedUntil && entry.lockedUntil > t) return entry;
    if (entry.lockedUntil && entry.lockedUntil <= t) {
      failures.delete(identifier); // the lock ended: a clean start
      return null;
    }
    if (t - entry.lastAt >= conf.lockMs) {
      failures.delete(identifier); // old wrong tries are forgotten after the lock window
      return null;
    }
    return entry;
  };

  const ipState = (ip, t) => {
    const entry = ipFailures.get(ip);
    if (!entry) return null;
    if (entry.lockedUntil && entry.lockedUntil <= t) {
      ipFailures.delete(ip);
      return null;
    }
    entry.hits = recent(entry.hits, conf.ipWindowMs, t);
    if (!entry.lockedUntil && !entry.hits.length) {
      ipFailures.delete(ip);
      return null;
    }
    return entry;
  };

  const lockedResult = (until, t, scope) => ({ allowed: false, locked: true, scope, retryAfterSeconds: secondsUntil(until, t), lockedUntil: new Date(until) });

  /** May this identifier / IP try a code now? */
  const checkVerify = ({ identifier, ip } = {}) => {
    const t = now();
    const id = identifier ? identifierState(identifier, t) : null;
    if (id?.lockedUntil && id.lockedUntil > t) return lockedResult(id.lockedUntil, t, "identifier");
    const byIp = ip ? ipState(ip, t) : null;
    if (byIp?.lockedUntil && byIp.lockedUntil > t) return lockedResult(byIp.lockedUntil, t, "ip");
    return { allowed: true, locked: false, remainingAttempts: conf.maxFailures - (id?.count || 0) };
  };

  /** One wrong code. Returns { locked, retryAfterSeconds, remainingAttempts }. */
  const recordFailure = ({ identifier, ip } = {}) => {
    const t = now();
    let result = { locked: false, remainingAttempts: conf.maxFailures };
    if (ip) {
      const entry = ipState(ip, t) || { hits: [], lockedUntil: 0 };
      entry.hits.push(t);
      if (entry.hits.length >= conf.ipMaxFailures) entry.lockedUntil = t + conf.ipLockMs;
      ipFailures.set(ip, entry);
      prune(ipFailures, (value) => (!value.lockedUntil || value.lockedUntil <= t) && !recent(value.hits, conf.ipWindowMs, t).length);
      if (entry.lockedUntil > t) result = { ...lockedResult(entry.lockedUntil, t, "ip"), remainingAttempts: 0 };
    }
    if (identifier) {
      const entry = identifierState(identifier, t) || { count: 0, lastAt: t, lockedUntil: 0 };
      entry.count += 1;
      entry.lastAt = t;
      if (entry.count >= conf.maxFailures) entry.lockedUntil = t + conf.lockMs;
      failures.set(identifier, entry);
      prune(failures, (value) => (value.lockedUntil ? value.lockedUntil <= t : t - value.lastAt >= conf.lockMs));
      if (entry.lockedUntil > t) return { ...lockedResult(entry.lockedUntil, t, "identifier"), remainingAttempts: 0 };
      if (!result.locked) result = { locked: false, remainingAttempts: Math.max(0, conf.maxFailures - entry.count) };
    }
    return result;
  };

  /** Lock an identifier now (e.g. the per-code lock in the database answered "locked"). */
  const lockIdentifier = ({ identifier } = {}, retryAfterSeconds) => {
    if (!identifier) return;
    const t = now();
    const ms = Number(retryAfterSeconds) > 0 ? Number(retryAfterSeconds) * 1000 : conf.lockMs;
    const entry = failures.get(identifier) || { count: conf.maxFailures, lastAt: t, lockedUntil: 0 };
    entry.count = Math.max(entry.count, conf.maxFailures);
    entry.lastAt = t;
    entry.lockedUntil = Math.max(entry.lockedUntil || 0, t + Math.min(ms, conf.lockMs));
    failures.set(identifier, entry);
  };

  /** A correct code: the identifier starts clean (the IP count is kept). */
  const recordSuccess = ({ identifier } = {}) => {
    if (identifier) failures.delete(identifier);
  };

  /** May a new code be sent to this identifier from this IP now? */
  const checkSend = ({ identifier, ip } = {}) => {
    const t = now();
    const id = identifier ? identifierState(identifier, t) : null;
    if (id?.lockedUntil && id.lockedUntil > t) return { ...lockedResult(id.lockedUntil, t, "identifier"), reason: "locked" };
    if (identifier) {
      const list = recent(sends.get(identifier), conf.sendWindowMs, t);
      const last = list[list.length - 1];
      if (last !== undefined && t - last < conf.sendCooldownMs) {
        return { allowed: false, locked: false, reason: "cooldown", retryAfterSeconds: secondsUntil(last + conf.sendCooldownMs, t) };
      }
      if (list.length >= conf.sendMaxPerIdentifier) {
        return { allowed: false, locked: false, reason: "identifier", retryAfterSeconds: secondsUntil(list[0] + conf.sendWindowMs, t) };
      }
    }
    if (ip) {
      const list = recent(ipSends.get(ip), conf.sendWindowMs, t);
      if (list.length >= conf.sendMaxPerIp) {
        return { allowed: false, locked: false, reason: "ip", retryAfterSeconds: secondsUntil(list[0] + conf.sendWindowMs, t) };
      }
    }
    return { allowed: true, locked: false };
  };

  /** A code was sent. */
  const recordSend = ({ identifier, ip } = {}) => {
    const t = now();
    const dead = (list) => !recent(list, conf.sendWindowMs, t).length;
    if (identifier) {
      sends.set(identifier, [...recent(sends.get(identifier), conf.sendWindowMs, t), t]);
      prune(sends, dead);
    }
    if (ip) {
      ipSends.set(ip, [...recent(ipSends.get(ip), conf.sendWindowMs, t), t]);
      prune(ipSends, dead);
    }
  };

  const reset = () => {
    failures.clear();
    ipFailures.clear();
    sends.clear();
    ipSends.clear();
  };

  return { checkVerify, recordFailure, recordSuccess, lockIdentifier, checkSend, recordSend, reset, config: conf };
};

// ---- errors (AppError is passed in so this file has no app imports) -------------------------------------

const lockDetails = (state) => ({
  code: "OTP_LOCKED",
  retryAfterSeconds: state?.retryAfterSeconds || Math.ceil(OTP_GUARD_DEFAULTS.lockMs / 1000),
  lockedUntil: state?.lockedUntil ? new Date(state.lockedUntil).toISOString() : null,
});

export const createOtpGuardLockedError = (AppErrorClass, state) =>
  new AppErrorClass(formatOtpGuardMessage(state?.retryAfterSeconds || OTP_GUARD_DEFAULTS.lockMs / 1000), 429, lockDetails(state));

const isWrongCodeError = (error) => {
  const status = Number(error?.statusCode);
  return status === 400 || status === 404;
};

/**
 * Run one OTP check behind the guard. `run` is the real check (it throws AppError 400 on a wrong code,
 * 429 OTP_LOCKED when the per-code lock is on). Wrong codes are counted; a missing account (404) answers
 * exactly like a wrong code; the 5th wrong code answers 429.
 */
export const runGuardedOtpVerify = async ({ guard, AppErrorClass, identifier, ip, run, invalidMessage = "Invalid or expired verification code" }) => {
  const ctx = { identifier, ip };
  const gate = guard.checkVerify(ctx);
  if (!gate.allowed) throw createOtpGuardLockedError(AppErrorClass, gate);
  try {
    const result = await run();
    guard.recordSuccess(ctx);
    return result;
  } catch (error) {
    if (Number(error?.statusCode) === 429 && error?.details?.code === "OTP_LOCKED") {
      guard.lockIdentifier(ctx, error.details.retryAfterSeconds);
      throw createOtpGuardLockedError(AppErrorClass, { retryAfterSeconds: error.details.retryAfterSeconds, lockedUntil: error.details.lockedUntil });
    }
    if (!isWrongCodeError(error)) throw error;
    const state = guard.recordFailure(ctx);
    if (state.locked) throw createOtpGuardLockedError(AppErrorClass, state);
    // Other 400s (a bad phone number, an email already verified) are counted too but keep their own answer.
    const isMissing = Number(error?.statusCode) === 404;
    const isCodeAnswer = isMissing || error?.details?.code === "OTP_INVALID" || /invalid|expired/i.test(String(error?.message || ""));
    if (!isCodeAnswer) throw error;
    const fromCode = Number(error?.details?.remainingAttempts);
    const remainingAttempts = Number.isFinite(fromCode) ? Math.min(fromCode, state.remainingAttempts) : state.remainingAttempts;
    const message = isMissing ? invalidMessage : error.message;
    throw new AppErrorClass(message, 400, { ...(error?.details && typeof error.details === "object" ? error.details : {}), code: "OTP_INVALID", remainingAttempts });
  }
};

/** Run one OTP send behind the guard (cooldown, per identifier and per IP). Counted only when it worked. */
export const runGuardedOtpSend = async ({ guard, AppErrorClass, identifier, ip, run }) => {
  const ctx = { identifier, ip };
  const gate = guard.checkSend(ctx);
  if (!gate.allowed) {
    if (gate.locked) throw createOtpGuardLockedError(AppErrorClass, gate);
    throw new AppErrorClass(formatOtpSendMessage(gate.retryAfterSeconds), 429, { code: "OTP_SEND_LIMIT", retryAfterSeconds: gate.retryAfterSeconds });
  }
  const result = await run();
  guard.recordSend(ctx);
  return result;
};

let shared = null;
export const getOtpGuard = () => {
  if (!shared) shared = createOtpGuard();
  return shared;
};
export const setOtpGuardForTesting = (guard) => {
  shared = guard;
};

