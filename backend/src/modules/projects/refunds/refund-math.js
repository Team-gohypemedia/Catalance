// Refunds from the project page (WS-F1): small pure helpers (amounts, statuses, client text). No DB, no network.
//
// Money is counted in paise here (Razorpay counts in paise; a partial refund may have paise). Project.spent and the
// payment plan count whole rupees WITHOUT GST, so the client total of a payment (base + 18% GST) is turned back into
// its base share only when Project.spent changes (see baseShareOfPayment).

import { GST_RATE, gstFor } from "../project-payment-plan.js";

export const REFUND_STATUS = Object.freeze({
  CREATING: "CREATING", // our row exists, the Razorpay call runs (or its answer was lost: checked again later)
  PENDING: "PENDING", // Razorpay accepted it and is processing it
  PROCESSED: "PROCESSED", // Razorpay sent the money back (reaches the client in 5 to 7 working days)
  FAILED: "FAILED", // nothing was refunded
});

export const REFUND_SOURCE = Object.freeze({
  WEBSITE: "WEBSITE", // Razorpay Checkout on the website (verifyUpfrontPayment), and any payment recorded the same way
  WHATSAPP_PREPAYMENT: "WHATSAPP_PREPAYMENT", // the 20% paid on WhatsApp before the hire (whatsapp-agent/sales/payments.js)
  // Round 5 (P5): extra work the client added through the AI PM (payment link, installment 2000 + n). In Project.spent
  // only once the plan was fully paid (the link row's notes.countedInSpent).
  AI_PM_EXTRA: "AI_PM_EXTRA",
});

export const REFUND_MODE = Object.freeze({
  RAZORPAY: "RAZORPAY", // refund the Razorpay payment directly (full or partial)
  PREPAYMENT: "PREPAYMENT", // a WhatsApp 20% not applied to the project yet: the WhatsApp flow's own refund (full only)
  // round 6 (R1): a payment Razorpay no longer refunds (older than 180 days): the team sends the money by bank
  // transfer and records it here (nothing goes through Razorpay; the row is PROCESSED at once).
  BANK_TRANSFER: "BANK_TRANSFER",
});

// ------------------------------------------------------------------ round 6 (R1): Razorpay's answers in plain words
// Razorpay refunds a payment only within 180 days of it (its own rule). It answers e.g. "Payment older than 180 days".
export const RAZORPAY_REFUND_WINDOW_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;
const TOO_OLD_WORDS = /\b180\s*-?\s*days?\b|\b(?:older|more) than\s+(?:6|six)\s+months?\b/i;

/** Razorpay's words say the payment is past its refund window (180 days). */
export const isTooOldRazorpayText = (text) => TOO_OLD_WORDS.test(String(text || ""));

/** The payment (paid at `paidAt`) is more than 180 days old at `nowMs`. Unknown date: false. */
export const isPastRefundWindow = (paidAt, nowMs = Date.now()) => {
  const at = paidAt instanceof Date ? paidAt.getTime() : paidAt ? new Date(paidAt).getTime() : NaN;
  return Number.isFinite(at) && Number(nowMs) - at > RAZORPAY_REFUND_WINDOW_DAYS * DAY_MS;
};

/** "test" | "live" | "unknown" from the Razorpay key id (never returns or logs the key); null when no key is set. */
export const razorpayKeyMode = (keyId) => {
  const key = String(keyId || "").trim();
  if (!key) return null;
  if (/^rzp_test_/i.test(key)) return "test";
  if (/^rzp_live_/i.test(key)) return "live";
  return "unknown";
};

export const KEY_MODE_LABELS = Object.freeze({ test: "Test keys", live: "Live keys", unknown: "Keys of an unknown type" });

/**
 * Why Razorpay refused a refund (a 4xx answer to payments.refund), as one of our codes, or null when the words are
 * not known: too_old | already_refunded | over_refund | razorpay_not_found | razorpay_auth_failed.
 */
export const classifyRazorpayRefundError = (error) => {
  const status = Number(error?.statusCode);
  const words = String(error?.error?.description || error?.description || "");
  if (isTooOldRazorpayText(words)) return "too_old";
  if (/fully refunded|already (?:been )?refunded/i.test(words)) return "already_refunded";
  if (/greater than|exceeds|more than (?:the )?(?:amount|captured|refundable)/i.test(words)) return "over_refund";
  if (/does not exist/i.test(words) || status === 404) return "razorpay_not_found";
  if (status === 401 || status === 403 || /authentication failed/i.test(words)) return "razorpay_auth_failed";
  return null;
};

export const REFUND_KIND = Object.freeze({ FULL: "FULL", PARTIAL: "PARTIAL" });

export const MIN_REFUND_PAISE = 100; // Razorpay's smallest refund is ₹1
export const REASON_MIN_LENGTH = 5;
export const REASON_MAX_LENGTH = 500;
export const STALE_LOCK_MS = 10 * 60 * 1000; // a Razorpay call with no answer for this long is checked and closed
export const RECHECK_PENDING_MS = 60 * 1000; // pending refunds are asked again at most once a minute (page loads)

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
export const notesOf = (row) => (isPlainObject(row?.notes) ? row.notes : {});

export const paymentKeyOf = ({ source, paymentRef } = {}) => `${String(source || "")}:${String(paymentRef || "")}`;

export const rupeesToPaise = (rupees) => Math.round(Number(rupees || 0) * 100);
export const paiseToRupees = (paise) => Math.round(Number(paise || 0)) / 100;

/**
 * An amount typed in rupees ("1,234.50", 1234.5) → whole paise, or null when it is not a positive amount with at
 * most 2 decimals.
 */
export const parseRupeesToPaise = (value) => {
  if (value === null || value === undefined) return null;
  const text = String(value).replace(/[₹,\s]/g, "").replace(/^rs\.?/i, "");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const paise = Math.round(Number(text) * 100);
  return Number.isSafeInteger(paise) && paise > 0 ? paise : null;
};

/** ₹11,800 or ₹1,234.50 (Indian grouping). */
export const formatInrPaise = (paise) => {
  const value = Math.round(Number(paise || 0));
  const hasPaise = value % 100 !== 0;
  return `₹${(value / 100).toLocaleString("en-IN", { minimumFractionDigits: hasPaise ? 2 : 0, maximumFractionDigits: 2 })}`;
};

/** Razorpay refund status → ours. Unknown or missing → PENDING (never assume money moved or failed). */
export const mapRazorpayRefundStatus = (status) => {
  const value = String(status || "").trim().toLowerCase();
  if (value === "processed") return REFUND_STATUS.PROCESSED;
  if (value === "failed") return REFUND_STATUS.FAILED;
  return REFUND_STATUS.PENDING;
};

export const isFinalStatus = (status) => status === REFUND_STATUS.PROCESSED || status === REFUND_STATUS.FAILED;

/**
 * Base (before GST) rupees of a client payment total, as the website charged it: total = base + round(base × 18%).
 * A total that does not fit (an old order without GST) is its own base.
 */
export const deriveBaseFromTotal = (totalRupees) => {
  const total = Math.round(Number(totalRupees || 0));
  if (total <= 0) return 0;
  const guess = Math.round(total / (1 + GST_RATE));
  for (const base of [guess, guess - 1, guess + 1]) {
    if (base > 0 && base + gstFor(base) === total) return base;
  }
  return total;
};

/** Rupees this payment added to Project.spent (its base share). */
export const baseShareOfPayment = ({ amountPaise, baseAmount } = {}) => {
  const known = Math.round(Number(baseAmount));
  if (Number.isFinite(known) && known > 0) return known;
  return deriveBaseFromTotal(paiseToRupees(amountPaise));
};

/** Sum of our refunds of one payment that hold or moved money (everything except FAILED). */
export const ledgerRefundedPaise = (rows = [], { excludeId = null } = {}) =>
  (Array.isArray(rows) ? rows : [])
    .filter((row) => row && row.status !== REFUND_STATUS.FAILED && (!excludeId || row.id !== excludeId))
    .reduce((sum, row) => sum + Math.max(0, Math.round(Number(row.amountPaise || 0))), 0);

export const processedRefundedPaise = (rows = []) =>
  (Array.isArray(rows) ? rows : [])
    .filter((row) => row && row.status === REFUND_STATUS.PROCESSED)
    .reduce((sum, row) => sum + Math.max(0, Math.round(Number(row.amountPaise || 0))), 0);

/**
 * What can still be refunded on a payment, in paise. Razorpay's own refunded total and ours can each lag the other
 * (a pending refund, a refund made in the Razorpay dashboard), so the larger one counts: never over-refund.
 */
export const computeRefundablePaise = ({ amountPaise, razorpayRefundedPaise = 0, ledgerPaise = 0 } = {}) => {
  const amount = Math.max(0, Math.round(Number(amountPaise || 0)));
  const refunded = Math.max(Math.round(Number(razorpayRefundedPaise || 0)), Math.round(Number(ledgerPaise || 0)), 0);
  return Math.max(0, amount - refunded);
};

/**
 * Checks one refund request against a payment. Returns { ok, amountPaise, kind } or { ok: false, code, message }.
 * full = everything still refundable on the payment.
 */
export const checkRefundAmount = ({ payment, full, amountPaise }) => {
  const refundable = Math.max(0, Math.round(Number(payment?.refundablePaise || 0)));
  if (!payment || refundable <= 0) return { ok: false, code: "NOTHING_TO_REFUND", message: "Nothing is left to refund on this payment." };
  if (payment.fullOnly && !full) {
    return { ok: false, code: "FULL_ONLY", message: "This WhatsApp 20% payment can only be refunded in full." };
  }
  const amount = full ? refundable : Math.round(Number(amountPaise || 0));
  if (!Number.isSafeInteger(amount) || amount < MIN_REFUND_PAISE) {
    return { ok: false, code: "BAD_AMOUNT", message: "Enter an amount of at least ₹1." };
  }
  if (amount > refundable) {
    return { ok: false, code: "OVER_REFUND", message: `You can refund at most ${formatInrPaise(refundable)} on this payment.` };
  }
  // FULL = everything still refundable on the payment (after an earlier partial refund: the rest of it).
  return { ok: true, amountPaise: amount, kind: amount === refundable ? REFUND_KIND.FULL : REFUND_KIND.PARTIAL };
};

/** Razorpay receipt for our refund row (≤ 40 chars); also how a refund with a lost answer is found again. */
export const refundReceipt = (rowId) => `prf_${String(rowId || "")}`.slice(0, 40);

export const describeRazorpayError = (error) =>
  String(error?.error?.description || error?.description || error?.message || error || "Razorpay error").slice(0, 300);

/** A 4xx answer from Razorpay means it did NOT create the refund. Anything else (timeout, 5xx) is unknown. */
export const isDefiniteRazorpayRejection = (error) => {
  const code = Number(error?.statusCode);
  return Number.isFinite(code) && code >= 400 && code < 500;
};

/** Plain client text (no dashes, Indian English): amount, reason, 5 to 7 working days (bank transfer: 1 to 2). */
export const buildClientRefundNotice = ({ amountPaise, projectTitle, reason, mode = null } = {}) => {
  const title = String(projectTitle || "").trim() || "your project";
  const cleanReason = String(reason || "").replace(/\s+/g, " ").trim().replace(/[.!\s]+$/, "");
  // round 6 (R1): a refund the team sent by bank transfer (Razorpay no longer refunds the payment).
  const bank = mode === REFUND_MODE.BANK_TRANSFER;
  return {
    title: "Your refund is on its way",
    message: `We have refunded ${formatInrPaise(amountPaise)} for "${title}"${bank ? " by bank transfer" : ""}.${cleanReason ? ` Reason: ${cleanReason}.` : ""} ${
      bank ? "The money will reach your bank account in 1 to 2 working days." : "The money will reach your account in 5 to 7 working days."
    }`,
  };
};

export const buildActorFailureNotice = ({ amountPaise, projectTitle, failureReason } = {}) => ({
  title: "Refund failed",
  message: `The refund of ${formatInrPaise(amountPaise)} for "${String(projectTitle || "the project")}" failed${
    failureReason ? `: ${String(failureReason).slice(0, 200)}` : ""
  }. The client was not told. You can try again from the project page.`,
});

export const SOURCE_LABELS = Object.freeze({
  [REFUND_SOURCE.WEBSITE]: "Paid online (Razorpay)",
  [REFUND_SOURCE.WHATSAPP_PREPAYMENT]: "WhatsApp 20% payment",
  [REFUND_SOURCE.AI_PM_EXTRA]: "Extra work (payment link)", // round 5 (P5)
});
