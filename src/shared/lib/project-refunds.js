// Refunds from the project page (admin project page and the PM project page): API calls and small pure helpers.
// Backend: /api/projects/:id/refunds (backend/src/modules/projects/refunds). Amounts from the API are in paise.

export const REFUND_STATUS_LABELS = Object.freeze({
  CREATING: "Sending to Razorpay",
  PENDING: "Processing",
  PROCESSED: "Refunded",
  FAILED: "Failed",
});

// Written to the client (they read the reason in the refund message).
export const REFUND_REASON_PRESETS = Object.freeze([
  "We could not assign an expert in time",
  "You asked to cancel the project",
  "You were not happy with the work",
  "The payment was made twice",
]);

export const REASON_MIN_LENGTH = 5;
export const REASON_MAX_LENGTH = 500;
export const MIN_REFUND_PAISE = 100;

/** ₹11,800 or ₹1,234.50 (Indian grouping). */
export const formatInrPaise = (paise) => {
  const value = Math.round(Number(paise || 0));
  const hasPaise = value % 100 !== 0;
  return `₹${(value / 100).toLocaleString("en-IN", { minimumFractionDigits: hasPaise ? 2 : 0, maximumFractionDigits: 2 })}`;
};

/** "2500", "2,500.50", "₹2500" → paise; null when not a positive amount with at most 2 decimals. */
export const parseRupeesToPaise = (value) => {
  if (value === null || value === undefined) return null;
  const text = String(value).replace(/[₹,\s]/g, "").replace(/^rs\.?/i, "");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const paise = Math.round(Number(text) * 100);
  return Number.isSafeInteger(paise) && paise > 0 ? paise : null;
};

/** A fresh key for one refund attempt (the server refunds once per key, so a double click never refunds twice). */
export const newRefundKey = (random = Math.random, now = Date.now) => {
  const cryptoApi = typeof globalThis !== "undefined" ? globalThis.crypto : null;
  if (cryptoApi?.randomUUID) return `rf_${cryptoApi.randomUUID().replace(/-/g, "")}`;
  const part = () => Math.floor(random() * 1e9).toString(36);
  return `rf_${now().toString(36)}${part()}${part()}`;
};

// ------------------------------------------------------------------ round 6 (R1)
// A payment Razorpay no longer refunds (older than 180 days): the team sends the money by bank transfer and records
// it here with the bank's reference (UTR). The server says which payments allow it (canRecordBankRefund).
export const BANK_REFERENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 /_-]{3,59}$/;

/** True when this payment is refunded by recording a bank transfer (not through Razorpay). */
export const isBankRefundPayment = (payment) => Boolean(payment?.canRecordBankRefund) && !payment?.inProgress;

/** Payments Razorpay no longer refunds that can be recorded as refunded by bank transfer. */
export const bankRefundPayments = (overview) =>
  (Array.isArray(overview?.payments) ? overview.payments : []).filter(
    (payment) => isBankRefundPayment(payment) && Number(payment?.bankRefundablePaise || 0) >= MIN_REFUND_PAISE
  );

/** What is left to refund on this payment, the way it is refunded (Razorpay or bank transfer), in paise. */
export const refundableAmountOf = (payment) =>
  Math.round(Number(isBankRefundPayment(payment) ? payment?.bankRefundablePaise : payment?.refundablePaise) || 0);

/** The payment's own line under it: why it can't be refunded now, or "" when it can (the server's words first). */
export const paymentReasonText = (payment) => {
  if (!payment) return "";
  if (typeof payment.statusText === "string") return payment.statusText;
  if (payment.inProgress) return "A refund of this payment is being processed.";
  if (payment.problemText) return String(payment.problemText);
  const amount = Number(payment.amountPaise || 0);
  if (amount > 0 && Number(payment.refundedPaise || 0) >= amount) return "Already fully refunded.";
  return "";
};

/** Right side of a payment row: "₹5,900 can be refunded", "Bank transfer only", "Already refunded"... */
export const paymentStateLabel = (payment) => {
  if (!payment) return "";
  if (payment.inProgress) return "Refund being sent";
  if (Number(payment.refundablePaise || 0) >= MIN_REFUND_PAISE && !payment.problem && !payment.amountFromRecords) {
    return `${formatInrPaise(payment.refundablePaise)} can be refunded`;
  }
  if (isBankRefundPayment(payment) && Number(payment.bankRefundablePaise || 0) >= MIN_REFUND_PAISE) {
    return `${formatInrPaise(payment.bankRefundablePaise)} by bank transfer`;
  }
  const amount = Number(payment.amountPaise || 0);
  if (payment.prepaymentStatus === "REFUNDED" || (amount > 0 && Number(payment.refundedPaise || 0) >= amount)) return "Already refunded";
  return payment.problem ? "Can't refund here" : "Refunded";
};

/** "Razorpay: Live keys" for the panel (the mode only; the server never sends the key). */
export const keyModeLine = (overview) => {
  const keys = overview?.razorpayKeys;
  if (!keys || !keys.label) return "";
  return `Razorpay on this server: ${keys.label}`;
};

/** Payments that can be refunded now. */
export const refundablePayments = (overview) =>
  (Array.isArray(overview?.payments) ? overview.payments : []).filter(
    (payment) =>
      Number(payment?.refundablePaise || 0) >= MIN_REFUND_PAISE && !payment.problem && !payment.amountFromRecords && !payment.inProgress
  );

/**
 * Why payments can't be refunded here, once per reason: [{ text, details }]. text is the server's plain reason;
 * details are Razorpay's own words for it (e.g. "The id provided does not exist"), for the admin / PM only.
 */
export const paymentProblems = (overview) => {
  const byText = new Map();
  for (const payment of Array.isArray(overview?.payments) ? overview.payments : []) {
    const text = String(payment?.problemText || "").trim();
    if (!text) continue;
    if (!byText.has(text)) byText.set(text, []);
    const detail = String(payment?.problemDetail || "").trim();
    if (detail && !byText.get(text).includes(detail)) byText.get(text).push(detail);
  }
  return [...byText.entries()].map(([text, details]) => ({ text, details }));
};

/** A payment's amount for the list: "₹11,800", "₹11,800 (our records)" when Razorpay could not confirm it, or "Payment". */
export const paymentAmountLabel = (payment) => {
  if (payment?.amountPaise === null || payment?.amountPaise === undefined) return "Payment";
  return `${formatInrPaise(payment.amountPaise)}${payment.amountFromRecords ? " (our records)" : ""}`;
};

/**
 * Checks the dialog's fields. mode = "full" | "partial". A bank transfer record also needs the bank's reference.
 * → { ok: true, amountPaise, full, reason, bank, bankReference } or { ok: false, error }
 */
export const validateRefundForm = ({ payment, mode, amountText, reason, bankReference = "" }) => {
  if (!payment) return { ok: false, error: "Choose the payment to refund." };
  const bank = isBankRefundPayment(payment);
  const refundable = refundableAmountOf(payment);
  if (refundable < MIN_REFUND_PAISE) return { ok: false, error: "Nothing is left to refund on this payment." };
  const full = mode !== "partial" || Boolean(payment.fullOnly);
  let amountPaise = refundable;
  if (!full) {
    amountPaise = parseRupeesToPaise(amountText);
    if (amountPaise === null) return { ok: false, error: "Enter the amount in rupees, for example 2500 or 2500.50." };
    if (amountPaise < MIN_REFUND_PAISE) return { ok: false, error: "The smallest refund is ₹1." };
    if (amountPaise > refundable) return { ok: false, error: `You can refund at most ${formatInrPaise(refundable)} on this payment.` };
  }
  const cleanReason = String(reason || "").replace(/\s+/g, " ").trim();
  if (cleanReason.length < REASON_MIN_LENGTH) return { ok: false, error: "Write the reason. The client sees it." };
  if (cleanReason.length > REASON_MAX_LENGTH) return { ok: false, error: `Keep the reason under ${REASON_MAX_LENGTH} letters.` };
  if (!bank) return { ok: true, amountPaise, full: full || amountPaise === refundable, reason: cleanReason };
  const reference = String(bankReference || "").replace(/\s+/g, " ").trim();
  if (!BANK_REFERENCE_PATTERN.test(reference)) {
    return { ok: false, error: "Enter the bank transfer reference (UTR): 4 to 60 letters or numbers." };
  }
  return { ok: true, amountPaise, full: full || amountPaise === refundable, reason: cleanReason, bank: true, bankReference: reference };
};

/** What the refund will change, in plain words for the team (shown before Confirm). */
export const describeRefundEffect = ({ payment, amountPaise }) => {
  if (!payment) return "";
  if (payment.refundMode === "PREPAYMENT") {
    return "This 20% was paid on WhatsApp before an expert was hired, so it is refunded in full. The project's paid total does not change.";
  }
  const completes = Number(payment.ledgerRefundedPaise || 0) + Number(amountPaise || 0) >= Number(payment.amountPaise || 0);
  // round 6 (R1): a bank transfer the team already sent (Razorpay no longer refunds this payment)
  const bankNote = isBankRefundPayment(payment)
    ? "Razorpay no longer refunds this payment, so send the money by bank transfer first. This only records it: nothing goes through Razorpay. "
    : "";
  if (bankNote) {
    return `${bankNote}${
      payment.countedInSpent && completes && Number(payment.baseAmount || 0) > 0
        ? `The whole payment goes back, so the client's paid total goes down by ${formatInrPaise(Number(payment.baseAmount) * 100)} (before GST).`
        : "A part refund: the payment plan and the client's paid total stay the same."
    }`;
  }
  if (payment.countedInSpent && completes && Number(payment.baseAmount || 0) > 0) {
    return `The whole payment goes back, so the client's paid total goes down by ${formatInrPaise(Number(payment.baseAmount) * 100)} (before GST)${
      payment.installment ? ` and part ${payment.installment} shows as due again` : ""
    }. If the project stops, also pause the AI project manager.`;
  }
  return "A part refund: the payment plan and the client's paid total stay the same.";
};

export const CLIENT_NOTICE_NOTE =
  "The client gets the amount and your reason by email, WhatsApp and in the app. Money reaches them in 5 to 7 working days. Expert payouts are not changed.";

// round 6 (R1)
export const BANK_NOTICE_NOTE =
  "The client gets the amount and your reason by email, WhatsApp and in the app, and is told it was sent by bank transfer (1 to 2 working days). Expert payouts are not changed.";

const readJson = async (response) => {
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(payload?.message || "Request failed");
    error.status = response.status;
    error.code = payload?.code || null;
    throw error;
  }
  return payload?.data ?? null;
};

const refundsPath = (projectId) => `/projects/${encodeURIComponent(String(projectId ?? ""))}/refunds`;

export const projectRefundsApi = {
  get: async (authFetch, projectId) => readJson(await authFetch(refundsPath(projectId), { suppressToast: true })),
  sync: async (authFetch, projectId) =>
    readJson(await authFetch(`${refundsPath(projectId)}/sync`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })),
  create: async (authFetch, projectId, body) =>
    readJson(
      await authFetch(refundsPath(projectId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body || {}),
      })
    ),
};
