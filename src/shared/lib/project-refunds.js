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
 * Checks the dialog's fields. mode = "full" | "partial".
 * → { ok: true, amountPaise, full } or { ok: false, error }
 */
export const validateRefundForm = ({ payment, mode, amountText, reason }) => {
  if (!payment) return { ok: false, error: "Choose the payment to refund." };
  const refundable = Math.round(Number(payment.refundablePaise || 0));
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
  return { ok: true, amountPaise, full: full || amountPaise === refundable, reason: cleanReason };
};

/** What the refund will change, in plain words for the team (shown before Confirm). */
export const describeRefundEffect = ({ payment, amountPaise }) => {
  if (!payment) return "";
  if (payment.refundMode === "PREPAYMENT") {
    return "This 20% was paid on WhatsApp before an expert was hired, so it is refunded in full. The project's paid total does not change.";
  }
  const completes = Number(payment.ledgerRefundedPaise || 0) + Number(amountPaise || 0) >= Number(payment.amountPaise || 0);
  if (payment.countedInSpent && completes && Number(payment.baseAmount || 0) > 0) {
    return `The whole payment goes back, so the client's paid total goes down by ${formatInrPaise(Number(payment.baseAmount) * 100)} (before GST)${
      payment.installment ? ` and part ${payment.installment} shows as due again` : ""
    }. If the project stops, also pause the AI project manager.`;
  }
  return "A part refund: the payment plan and the client's paid total stay the same.";
};

export const CLIENT_NOTICE_NOTE =
  "The client gets the amount and your reason by email, WhatsApp and in the app. Money reaches them in 5 to 7 working days. Expert payouts are not changed.";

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
