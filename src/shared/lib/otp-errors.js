/**
 * Friendly messages for OTP request/verify errors (see backend
 * src/lib/otp-attempt-lock.js: 5 wrong codes -> 15 minute lock, HTTP 429).
 * Works with errors thrown by `request()` in api-client (error.status/details).
 */
export const isOtpLockedError = (error) =>
  Number(error?.status) === 429 && error?.details?.code === "OTP_LOCKED";

export const getOtpErrorMessage = (error, fallback = "Unable to verify the code.") => {
  const status = Number(error?.status);
  const details = error?.details || {};

  if (status === 429) {
    if (details.code === "OTP_LOCKED") {
      const minutes = Math.max(1, Math.ceil((Number(details.retryAfterSeconds) || 900) / 60));
      return `Too many incorrect codes. For your security, please wait ${minutes} minute${
        minutes === 1 ? "" : "s"
      } and then request a new code.`;
    }
    return error?.message || "Too many attempts. Please wait a few minutes and try again.";
  }

  const remaining = Number(details.remainingAttempts);
  if (details.code === "OTP_INVALID" && Number.isFinite(remaining) && remaining > 0) {
    return `Incorrect code. ${remaining} attempt${remaining === 1 ? "" : "s"} left.`;
  }

  return error?.message || fallback;
};
