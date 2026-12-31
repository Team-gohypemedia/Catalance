// In-memory fakes for the refund tests: Prisma (only what refunds use), Razorpay, clock. No network, no database.
import crypto from "node:crypto";

const clone = (value) => (value == null ? value : structuredClone(value));

const matchValue = (actual, cond) => {
  if (cond === null) return actual == null;
  if (cond instanceof Date) return actual instanceof Date && actual.getTime() === cond.getTime();
  if (cond && typeof cond === "object" && !Array.isArray(cond)) {
    if ("in" in cond) return cond.in.includes(actual);
    if ("path" in cond) {
      const value = cond.path.reduce((node, key) => (node && typeof node === "object" ? node[key] : undefined), actual);
      return "equals" in cond ? value === cond.equals : true;
    }
    if ("not" in cond) return actual !== cond.not;
    if ("gte" in cond) return actual >= cond.gte;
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
    const left = a[key] instanceof Date ? a[key].getTime() : a[key] ?? 0;
    const right = b[key] instanceof Date ? b[key].getTime() : b[key] ?? 0;
    if (left === right) return 0;
    return (left < right ? -1 : 1) * (dir === "desc" ? -1 : 1);
  });
};

const uniqueError = (field) => Object.assign(new Error(`Unique constraint failed on ${field}`), { code: "P2002", meta: { target: [field] } });

/** A table with findUnique / findFirst / findMany / create / update / updateMany and optional unique fields. */
export const createTable = ({ rows = [], unique = ["id"], defaults = {}, now = () => Date.now(), prefix = "row" } = {}) => {
  const data = rows.map((row) => ({ ...clone(defaults), ...clone(row) }));
  const calls = { create: 0, update: 0, updateMany: 0 };
  let seq = 0;
  const checkUnique = (candidate, selfIndex = -1) => {
    for (const field of unique) {
      const value = candidate[field];
      if (value === null || value === undefined) continue;
      if (data.some((row, index) => index !== selfIndex && row[field] === value)) throw uniqueError(field);
    }
  };
  const applyData = (row, patch) => {
    const next = { ...row };
    for (const [key, value] of Object.entries(patch || {})) {
      if (value && typeof value === "object" && !(value instanceof Date) && "decrement" in value) next[key] = (next[key] || 0) - value.decrement;
      else next[key] = clone(value);
    }
    next.updatedAt = new Date(now());
    return next;
  };
  return {
    rows: data,
    calls,
    findUnique: async ({ where }) => clone(data.find((row) => matches(row, where)) || null),
    findFirst: async ({ where, orderBy } = {}) => clone(sortRows(data.filter((row) => matches(row, where)), orderBy)[0] || null),
    findMany: async ({ where, orderBy, take } = {}) => {
      const list = sortRows(data.filter((row) => matches(row, where)), orderBy);
      return clone(typeof take === "number" ? list.slice(0, take) : list);
    },
    create: async ({ data: input }) => {
      calls.create += 1;
      seq += 1;
      const row = { id: `${prefix}_${seq}`, createdAt: new Date(now()), updatedAt: new Date(now()), ...clone(defaults), ...clone(input) };
      checkUnique(row);
      data.push(row);
      return clone(row);
    },
    update: async ({ where, data: patch }) => {
      calls.update += 1;
      const index = data.findIndex((row) => matches(row, where));
      if (index < 0) throw Object.assign(new Error("Record not found"), { code: "P2025" });
      const next = applyData(data[index], patch);
      checkUnique(next, index);
      data[index] = next;
      return clone(next);
    },
    updateMany: async ({ where, data: patch }) => {
      calls.updateMany += 1;
      let count = 0;
      for (let index = 0; index < data.length; index += 1) {
        if (!matches(data[index], where)) continue;
        const next = applyData(data[index], patch);
        checkUnique(next, index);
        data[index] = next;
        count += 1;
      }
      return { count };
    },
  };
};

export const REFUND_DEFAULTS = {
  razorpayPaymentId: null,
  razorpayRefundId: null,
  lockKey: null,
  spentDelta: 0,
  spentKey: null,
  spentAppliedAt: null,
  clientNotifiedAt: null,
  failureReason: null,
  processedAt: null,
  lastCheckedAt: null,
  notes: {},
};

export const createClock = (start = Date.parse("2026-12-30T06:00:00.000Z")) => {
  let t = start;
  const now = () => t;
  now.advance = (ms) => {
    t += ms;
    return t;
  };
  return now;
};

/**
 * Prisma fake. Default world: project p1 (owner client_1, PM pm_1, expert fl_1 hired, spent 10000 = part 1 of 50,000),
 * one website payment pay_web1 of ₹11,800 (10,000 + GST) recorded by the expert notice.
 */
export const createPrisma = ({ now, projects, users, notifications, prepayments = [], payouts = [], payoutRequests = [] } = {}) => {
  const project = createTable({
    now,
    rows: projects || [
      {
        id: "p1",
        title: "Cleclo website",
        ownerId: "client_1",
        managerId: "pm_1",
        spent: 10000,
        status: "IN_PROGRESS",
        proposals: [{ id: "prop_1", status: "ACCEPTED", freelancerId: "fl_1" }],
      },
    ],
  });
  const user = createTable({
    now,
    rows: users || [
      { id: "admin_1", role: "ADMIN", roles: [], status: "ACTIVE", fullName: "Asha Admin" },
      { id: "pm_1", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE", fullName: "Swarn" },
      { id: "pm_2", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE", fullName: "Other PM" },
      { id: "client_1", role: "CLIENT", roles: [], status: "ACTIVE", fullName: "Client One" },
      { id: "admin_off", role: "ADMIN", roles: [], status: "SUSPENDED", fullName: "Old Admin" },
    ],
  });
  const notification = createTable({
    now,
    rows: notifications || [
      {
        id: "n1",
        userId: "fl_1",
        type: "payment",
        title: "Client Payment Completed",
        data: { projectId: "p1", paymentId: "pay_web1", installmentSequence: 1 },
        createdAt: new Date(Date.parse("2026-12-20T10:00:00.000Z")),
      },
    ],
  });
  const projectRefund = createTable({ now, rows: [], unique: ["id", "idempotencyKey", "lockKey", "spentKey", "razorpayRefundId"], defaults: REFUND_DEFAULTS, prefix: "rf" });
  const whatsAppPrepayment = createTable({ now, rows: prepayments });
  const engagementAdminAuditLog = createTable({ now, rows: [], prefix: "audit" });
  const payment = createTable({ now, rows: payouts });
  const payoutRequest = createTable({ now, rows: payoutRequests });
  return { project, user, notification, projectRefund, whatsAppPrepayment, engagementAdminAuditLog, payment, payoutRequest };
};

/** Razorpay fake: payments (fetch, refund, fetchRefund, fetchMultipleRefund) and orders.fetch. */
export const createRazorpay = ({ payments = null, orders = null } = {}) => {
  const state = {
    payments: payments || {
      // 20 Dec 2026, 10:00 UTC (the expert notice's time; the clock starts 30 Dec 2026). Round 6 (R1): was a year
      // earlier by mistake, which is past Razorpay's 180-day refund window.
      pay_web1: { id: "pay_web1", amount: 1180000, amount_refunded: 0, status: "captured", order_id: "order_1", notes: {}, created_at: 1797760800 },
    },
    orders: orders || { order_1: { id: "order_1", notes: { projectId: "p1", paymentSequence: "1", baseAmount: "10000" } } },
    refunds: [],
  };
  const calls = { refund: [], fetch: [], fetchRefund: [], fetchMultipleRefund: [] };
  const behaviour = { refund: null, refundStatus: "processed", fetchFails: false };
  let seq = 0;
  const makeRefund = (paymentId, params) => {
    seq += 1;
    const refund = { id: `rfnd_${seq}`, entity: "refund", payment_id: paymentId, amount: params.amount, receipt: params.receipt, notes: clone(params.notes || {}), status: behaviour.refundStatus };
    state.refunds.push(refund);
    const payment = state.payments[paymentId];
    if (payment) {
      payment.amount_refunded += params.amount;
      if (payment.amount_refunded >= payment.amount) payment.status = "refunded";
    }
    return refund;
  };
  const razorpay = {
    payments: {
      fetch: async (id) => {
        calls.fetch.push(id);
        if (behaviour.fetchFails) throw new Error("network down");
        if (!state.payments[id]) throw { statusCode: 400, error: { description: "The id provided does not exist" } };
        return clone(state.payments[id]);
      },
      refund: async (paymentId, params) => {
        calls.refund.push({ paymentId, params: clone(params) });
        if (typeof behaviour.refund === "function") return behaviour.refund({ paymentId, params, makeRefund });
        const payment = state.payments[paymentId];
        if (!payment) throw { statusCode: 400, error: { description: "The id provided does not exist" } };
        if (payment.amount_refunded + params.amount > payment.amount) {
          throw { statusCode: 400, error: { description: "The refund amount provided is greater than amount captured" } };
        }
        return clone(makeRefund(paymentId, params));
      },
      fetchRefund: async (paymentId, refundId) => {
        calls.fetchRefund.push({ paymentId, refundId });
        const refund = state.refunds.find((entry) => entry.id === refundId && entry.payment_id === paymentId);
        if (!refund) throw { statusCode: 400, error: { description: "not found" } };
        return clone(refund);
      },
      fetchMultipleRefund: async (paymentId) => {
        calls.fetchMultipleRefund.push(paymentId);
        return { items: clone(state.refunds.filter((entry) => entry.payment_id === paymentId)) };
      },
    },
    orders: {
      fetch: async (id) => {
        if (!state.orders[id]) throw { statusCode: 400, error: { description: "no order" } };
        return clone(state.orders[id]);
      },
    },
  };
  return { razorpay, state, calls, behaviour, makeRefund };
};

export const silentLogger = { log() {}, info() {}, warn() {}, error() {} };

export const signWebhook = (body, secret) => crypto.createHmac("sha256", secret).update(body).digest("hex");

export const createNotifier = () => {
  const sent = [];
  const notifyUser = async (userId, notification) => {
    sent.push({ userId, ...clone(notification) });
    return true;
  };
  return { sent, notifyUser };
};
