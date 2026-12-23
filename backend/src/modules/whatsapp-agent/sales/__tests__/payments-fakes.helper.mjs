// In-memory fakes for the Part D payment tests: Prisma (only the methods payments.js uses), Razorpay, clock.
// No network, no database.
import crypto from "node:crypto";

const clone = (value) => (value == null ? value : structuredClone(value));

const toComparable = (value) => (value instanceof Date ? value.getTime() : value);

const matchValue = (actual, cond) => {
  if (cond === null) return actual == null;
  if (cond instanceof Date) return toComparable(actual) === cond.getTime();
  if (cond && typeof cond === "object" && !Array.isArray(cond)) {
    if ("in" in cond) return cond.in.includes(actual);
    if ("gte" in cond) return actual != null && toComparable(new Date(actual)) >= toComparable(new Date(cond.gte));
    if ("lt" in cond) return actual != null && toComparable(new Date(actual)) < toComparable(new Date(cond.lt));
    if ("not" in cond) return actual !== cond.not;
    if ("equals" in cond) return actual === cond.equals;
    return true;
  }
  return actual === cond;
};

const matches = (row, where = {}) => Object.entries(where || {}).every(([key, cond]) => matchValue(row[key], cond));

const sortRows = (rows, orderBy) => {
  if (!orderBy) return rows;
  const [[key, dir]] = Object.entries(orderBy);
  return [...rows].sort((a, b) => {
    const left = toComparable(a[key] ?? 0);
    const right = toComparable(b[key] ?? 0);
    if (left === right) return 0;
    return (left < right ? -1 : 1) * (dir === "desc" ? -1 : 1);
  });
};

const PREPAYMENT_DEFAULTS = {
  installment: 1,
  status: "CREATED",
  razorpayPaymentId: null,
  paidAt: null,
  appliedAt: null,
  appliedProposalId: null,
  retryOfId: null,
  refundId: null,
  refundRequestedAt: null,
  refundedAt: null,
  lastCheckedAt: null,
  notes: {},
};

export const createClock = (start = Date.parse("2026-12-23T10:00:00.000Z")) => {
  let t = start;
  const now = () => t;
  now.advance = (ms) => {
    t += ms;
    return t;
  };
  return now;
};

export const createFakePrisma = ({ projects = [], users = [], now = () => Date.now() } = {}) => {
  const db = { whatsAppPrepayment: [], project: clone(projects), user: clone(users) };
  const uniques = { whatsAppPrepayment: ["id", "referenceId", "paymentLinkId", "razorpayPaymentId"], project: ["id"], user: ["id", "email"] };
  let seq = 0;
  const calls = [];

  const checkUnique = (name, row, ignoreId = null) => {
    for (const field of uniques[name]) {
      if (row[field] == null) continue;
      const clash = db[name].find((other) => other.id !== ignoreId && other[field] === row[field]);
      if (clash) {
        const error = new Error(`Unique constraint failed on ${field}`);
        error.code = "P2002";
        throw error;
      }
    }
  };

  const model = (name) => ({
    findUnique: async ({ where }) => {
      calls.push([name, "findUnique", where]);
      return clone(db[name].find((row) => matches(row, where)) || null);
    },
    findFirst: async ({ where = {}, orderBy } = {}) => {
      calls.push([name, "findFirst", where]);
      return clone(sortRows(db[name].filter((row) => matches(row, where)), orderBy)[0] || null);
    },
    findMany: async ({ where = {}, orderBy, take } = {}) => {
      calls.push([name, "findMany", where]);
      return clone(sortRows(db[name].filter((row) => matches(row, where)), orderBy).slice(0, take ?? Infinity));
    },
    create: async ({ data }) => {
      seq += 1;
      const at = new Date(now());
      const row = { ...(name === "whatsAppPrepayment" ? clone(PREPAYMENT_DEFAULTS) : {}), id: `${name}_${seq}`, createdAt: at, updatedAt: at, ...clone(data) };
      checkUnique(name, row);
      db[name].push(row);
      return clone(row);
    },
    updateMany: async ({ where, data }) => {
      calls.push([name, "updateMany", where, data]);
      const rows = db[name].filter((row) => matches(row, where));
      for (const row of rows) {
        checkUnique(name, { ...row, ...data }, row.id);
        Object.assign(row, clone(data), { updatedAt: new Date(now()) });
      }
      return { count: rows.length };
    },
    update: async ({ where, data }) => {
      calls.push([name, "update", where, data]);
      const row = db[name].find((candidate) => matches(candidate, where));
      if (!row) throw Object.assign(new Error("Record not found"), { code: "P2025" });
      checkUnique(name, { ...row, ...data }, row.id);
      Object.assign(row, clone(data), { updatedAt: new Date(now()) });
      return clone(row);
    },
  });

  return {
    whatsAppPrepayment: model("whatsAppPrepayment"),
    project: model("project"),
    user: model("user"),
    _db: db,
    _calls: calls,
  };
};

export const KEY_SECRET = "test_key_secret";
export const WEBHOOK_SECRET = "test_webhook_secret";

export const signCallback = ({ linkId, referenceId, status = "paid", paymentId }, secret = KEY_SECRET) =>
  crypto.createHmac("sha256", secret).update(`${linkId}|${referenceId}|${status}|${paymentId}`).digest("hex");

export const callbackQuery = ({ prepayment, paymentId, status = "paid", secret = KEY_SECRET }) => ({
  razorpay_payment_id: paymentId,
  razorpay_payment_link_id: prepayment.paymentLinkId,
  razorpay_payment_link_reference_id: prepayment.referenceId,
  razorpay_payment_link_status: status,
  razorpay_signature: signCallback({ linkId: prepayment.paymentLinkId, referenceId: prepayment.referenceId, status, paymentId }, secret),
});

export const signWebhook = (body, secret = WEBHOOK_SECRET) => crypto.createHmac("sha256", secret).update(body).digest("hex");

export const createFakeRazorpay = ({ now = () => Date.now() } = {}) => {
  const links = new Map();
  const payments = new Map();
  const calls = { create: [], fetch: 0, cancel: [], refund: [], paymentFetch: 0 };
  let seq = 0;
  return {
    key_secret: KEY_SECRET,
    paymentLink: {
      create: async (params) => {
        calls.create.push(clone(params));
        seq += 1;
        const id = `plink_${seq}`;
        const link = { id, short_url: `https://rzp.io/i/${id}`, status: "created", amount: params.amount, amount_paid: 0, reference_id: params.reference_id, payments: null, order_id: `order_${seq}` };
        links.set(id, link);
        return clone(link);
      },
      fetch: async (id) => {
        calls.fetch += 1;
        const link = links.get(id);
        if (!link) throw { statusCode: 404, error: { description: "not found" } };
        return clone(link);
      },
      cancel: async (id) => {
        const link = links.get(id);
        if (!link || link.status !== "created") throw { statusCode: 400, error: { description: `cannot cancel a ${link?.status} link` } };
        link.status = "cancelled";
        calls.cancel.push(id);
        return clone(link);
      },
    },
    payments: {
      fetch: async (id) => {
        calls.paymentFetch += 1;
        return clone(payments.get(id) || null);
      },
      refund: async (id, params) => {
        calls.refund.push({ id, params: clone(params) });
        seq += 1;
        return { id: `rfnd_${seq}`, status: "processed", amount: params.amount, payment_id: id };
      },
      fetchMultipleRefund: async () => ({ items: [] }),
    },
    // ---- test controls
    pay(linkId, { paymentId = `pay_${linkId}`, amount = null, email = "void@razorpay.com", contact = "+919876543210" } = {}) {
      const link = links.get(linkId);
      const paid = amount ?? link.amount;
      link.status = "paid";
      link.amount_paid = paid;
      link.payments = [{ payment_id: paymentId, amount: paid, status: "captured", plink_id: linkId, created_at: Math.floor(now() / 1000) }];
      payments.set(paymentId, { id: paymentId, entity: "payment", amount: paid, currency: "INR", status: "captured", email, contact });
      return { link: clone(link), payment: clone(payments.get(paymentId)) };
    },
    expire(linkId) {
      links.get(linkId).status = "expired";
    },
    failAttempt(linkId, { paymentId = `payf_${linkId}` } = {}) {
      const link = links.get(linkId);
      link.payments = [...(link.payments || []), { payment_id: paymentId, amount: link.amount, status: "failed", plink_id: linkId, created_at: Math.floor(now() / 1000) }];
    },
    _links: links,
    _payments: payments,
    calls,
  };
};

export const silentLogger = { info() {}, warn() {}, error() {}, log() {} };

export const createFakeSettings = (values = {}) => ({
  get: async (key) => clone(values[key] ?? (key === "refunds" ? { autoRefundNoAccept: false } : key === "company" ? { legalName: "", gstin: "", address: "Okhla, New Delhi" } : {})),
});
