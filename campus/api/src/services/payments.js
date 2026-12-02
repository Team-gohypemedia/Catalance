import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { env } from "../lib/env.js";
import { httpError } from "../lib/errors.js";
import { notify } from "../lib/notify.js";
import { audit } from "../lib/audit.js";
import { getSettings } from "../lib/settings.js";
import { getCourse } from "./courses.js";
import { seatsTaken } from "./batches.js";

/**
 * Course payments (spec §5.1 steps 3–6, §6.2, §17): 100% advance by default, Razorpay hosted checkout or an
 * admin-verified offline transfer. Card details never touch Campus. Every state change is idempotent, so a payment
 * confirmed by both the browser callback and the webhook (or a duplicate webhook) enrols the student exactly once.
 */

export const RAZORPAY_API = "https://api.razorpay.com/v1";
export const razorpayEnabled = () => Boolean(env.razorpayKeyId && env.razorpayKeySecret);

const ENROLLABLE = ["PUBLISHED", "ENROLMENT_OPEN"];
const REFUND_CLAIM_MS = 10 * 60 * 1000;
const fmtDate = (d) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const rupees = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;

/* ───────────────────────── can this user enrol? ───────────────────────── */

/**
 * Why a user can't enrol in (or pay for) this course right now, or null when they can.
 * Shared by POST /api/courses/:id/enroll and checkout. Returns { status, message }.
 */
export async function enrolmentBlock(course, tx = prisma) {
  const status = course.status || "PUBLISHED";
  if (status === "DRAFT" || status === "ARCHIVED") return { status: 404, message: "Course not found." };
  if (status === "FULL") return { status: 409, message: "This course is full. Check back for the next batch." };
  if (status === "PAUSED") return { status: 409, message: "Enrolment for this course is paused right now." };
  if (!ENROLLABLE.includes(status)) return { status: 409, message: "This course is not open for enrolment." };
  const now = Date.now();
  if (course.enrolmentOpensAt && new Date(course.enrolmentOpensAt).getTime() > now) {
    return { status: 409, message: `Enrolment opens on ${fmtDate(course.enrolmentOpensAt)}.` };
  }
  if (course.enrolmentClosesAt && new Date(course.enrolmentClosesAt).getTime() < now) {
    return { status: 409, message: "Enrolment for this course has closed." };
  }
  if (course.capacity) {
    const taken = await tx.enrollment.count({ where: { courseId: course.id } });
    if (taken >= course.capacity) return { status: 409, message: "This course is full. Check back for the next batch." };
  }
  return null;
}

export async function assertCanEnrol(course, tx = prisma) {
  const block = await enrolmentBlock(course, tx);
  if (block) throw httpError(block.status, block.message);
}

/** The PAID order that grants access to a paid course (refunded orders don't count). */
export const findPaidOrder = (userId, courseId, tx = prisma) =>
  tx.courseOrder.findFirst({ where: { userId, courseId, status: "PAID" }, orderBy: { paidAt: "desc" } });

/* ───────────────────────── pricing ───────────────────────── */

/** Fee (ex GST) × advance % + GST, computed server-side (spec §6.2: fees exclude GST). */
export function priceFor(course, settings) {
  const gstPercent = Number(settings["pricing.gstPercent"] ?? 18);
  const advance = Math.min(100, Math.max(1, Number(settings["payments.advancePercent"] ?? 100)));
  const amountINR = Math.round(((course.priceINR || 0) * advance) / 100);
  const gstINR = Math.round((amountINR * gstPercent) / 100);
  return { amountINR, gstPercent, gstINR, totalINR: amountINR + gstINR, advancePercent: advance };
}

/* ───────────────────────── consent ───────────────────────── */

/** Record timestamped consents with the current policy versions (spec §5.1 step 4, §15). */
export async function recordConsents(req, purposes, context, tx = prisma) {
  const versions = (await getSettings())["policies.versions"] || {};
  const rows = [];
  for (const purpose of [...new Set(purposes)]) {
    rows.push(
      await tx.consentRecord.create({
        data: {
          userId: req.user.id,
          purpose,
          policyVersion: String(versions[purpose] || versions.PRIVACY || "1"),
          context: String(context || "").slice(0, 120),
          ip: req.ip ?? null,
          userAgent: req.headers?.["user-agent"]?.slice(0, 300) ?? null,
        },
      }),
    );
  }
  return rows;
}

/* ───────────────────────── notifications ───────────────────────── */

/**
 * Payment alerts for the team: an in-app notification to every ADMIN and FINANCE user who isn't suspended
 * (Learn & Earn launch: replaces the finance-only alert). Link defaults to the payments console.
 */
export async function notifyStaff(payload, tx = prisma) {
  const staff = await tx.user.findMany({ where: { role: { in: ["ADMIN", "FINANCE"] }, status: { not: "SUSPENDED" } }, select: { id: true } });
  for (const s of staff) await notify(s.id, { type: "SYSTEM", link: "/admin/payments", ...payload }, tx);
}

const staffLink = (orderId) => `/admin/payments?order=${orderId}`;
const line = (...parts) => parts.filter((p) => p !== null && p !== undefined && p !== "").join(" · ");

/* ───────────────────────── receipts ───────────────────────── */

/** Next receipt number for this year: CC-2026-000123. Unique index on receiptNo guards the race; callers retry. */
async function nextReceiptNo(tx) {
  const prefix = `CC-${new Date().getFullYear()}-`;
  const last = await tx.courseOrder.findFirst({
    where: { receiptNo: { startsWith: prefix } },
    orderBy: { receiptNo: "desc" },
    select: { receiptNo: true },
  });
  const n = last ? Number(last.receiptNo.slice(prefix.length)) || 0 : 0;
  return `${prefix}${String(n + 1).padStart(6, "0")}`;
}

const isReceiptClash = (err) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002" && String(err.meta?.target || "").includes("receiptNo");

/** Run a receipt-issuing transaction, retrying when two payments raced for the same receipt number. */
async function withReceiptRetry(fn) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (isReceiptClash(err) && attempt < 4) continue;
      throw err;
    }
  }
  throw httpError(503, "Couldn't issue a receipt. Please try again.");
}

/* ───────────────────────── enrolment ───────────────────────── */

/** Create the enrolment if missing (+ studentsCount). Records the paid batch. Returns the enrollment row. */
export async function ensureEnrollment(tx, courseId, userId, { batchId = null } = {}) {
  const existing = await tx.enrollment.findUnique({ where: { userId_courseId: { userId, courseId } } });
  if (existing) {
    if (batchId && !existing.batchId) {
      return { enrollment: await tx.enrollment.update({ where: { id: existing.id }, data: { batchId } }), created: false };
    }
    return { enrollment: existing, created: false };
  }
  const course = await getCourse(courseId, { tx });
  const first = course.modules.flatMap((m) => m.lessons)[0];
  const enrollment = await tx.enrollment.create({ data: { userId, courseId, lastLessonId: first?.id ?? null, ...(batchId ? { batchId } : {}) } });
  await tx.course.update({ where: { id: courseId }, data: { studentsCount: { increment: 1 } } });
  return { enrollment, created: true, course };
}

const findEnrollmentTx = (tx, o) => tx.enrollment.findUnique({ where: { userId_courseId: { userId: o.userId, courseId: o.courseId } } });

/* ───────────────────────── state changes ───────────────────────── */

const PAID_ORDER_INCLUDE = {
  course: { select: { id: true, title: true } },
  user: { select: { id: true, name: true } },
  batch: true,
};

/**
 * One order → PAID inside the caller's transaction: receipt, enrolment (with batchId), cart line removed, batch seat
 * re-checked, student + staff notifications, audit. `captured` = the provider confirmed money was taken (signed
 * callback / webhook), which may also revive a CANCELLED order; staff can only mark PENDING/FAILED paid.
 * Returns { order, enrollment, changed }.
 */
async function applyPaidOrder(tx, order, { providerPaymentId = null, captured = Boolean(providerPaymentId), verifiedById = null, req = null, via = "provider" } = {}) {
  if (order.status === "PAID") return { order, enrollment: await findEnrollmentTx(tx, order), changed: false };
  // A provider-confirmed capture on an order replaced by a newer checkout still took money, so the record must say PAID
  // (finance refunds a duplicate).
  const payable = captured ? ["PENDING", "FAILED", "CANCELLED"] : ["PENDING", "FAILED"];
  if (!payable.includes(order.status)) throw httpError(409, `This order is ${order.status.toLowerCase()} and can't be marked paid.`);

  const receiptNo = order.receiptNo || (await nextReceiptNo(tx));
  // claim the transition atomically: a concurrent callback/webhook updates 0 rows and falls through to "already paid"
  const claimed = await tx.courseOrder.updateMany({
    where: { id: order.id, status: { in: payable } },
    data: {
      status: "PAID",
      paidAt: new Date(),
      receiptNo,
      failureReason: null,
      ...(providerPaymentId ? { providerPaymentId } : {}),
      ...(verifiedById ? { verifiedById } : {}),
    },
  });
  const updated = await tx.courseOrder.findUnique({ where: { id: order.id }, include: PAID_ORDER_INCLUDE });
  if (!claimed.count) return { order: updated, enrollment: await findEnrollmentTx(tx, order), changed: false };

  const { enrollment } = await ensureEnrollment(tx, order.courseId, order.userId, { batchId: order.batchId });
  await tx.cartItem.deleteMany({ where: { userId: order.userId, courseId: order.courseId } });
  const duplicate = await tx.courseOrder.findFirst({ where: { userId: order.userId, courseId: order.courseId, status: "PAID", id: { not: order.id } } });

  const title = order.course?.title || "your course";
  const batch = order.batch || null;
  await notify(
    order.userId,
    {
      type: "COURSE",
      title: "Payment received",
      body: `${rupees(order.totalINR)} paid for ${title}${batch ? ` (${batch.name})` : ""}. Receipt ${receiptNo}.`,
      link: `/app/payments?receipt=${order.id}`,
    },
    tx,
  );
  await notify(
    order.userId,
    batch
      ? {
          type: "COURSE",
          title: `You're in: ${title} — ${batch.name} starts ${fmtDate(batch.startDate)}`,
          body: "Your seat is confirmed. Open the course to see the first lesson and the assessment brief.",
          link: `/app/courses/${order.courseId}`,
        }
      : {
          type: "COURSE",
          title: `Start here: ${title}`,
          body: "Your course is unlocked. Open the first lesson and read the assessment brief so you know what to submit.",
          link: `/app/courses/${order.courseId}`,
        },
    tx,
  );
  await notifyStaff({ title: "Payment received", body: line(rupees(order.totalINR), order.user?.name, title, batch?.name, receiptNo), link: staffLink(order.id) }, tx);
  if (duplicate) {
    await notifyStaff(
      { title: "Possible double payment", body: `${order.user?.name || "A student"} · ${title}: ${receiptNo} and ${duplicate.receiptNo || duplicate.id} are both paid. Refund one.`, link: staffLink(order.id) },
      tx,
    );
  }
  if (batch) {
    // The seat was checked when the student checked out; another payment may have taken the last seat since.
    // Money was taken, so the order stays PAID and the team moves the student or refunds.
    const taken = await seatsTaken(batch.id, tx);
    if (taken > batch.seats) {
      await notifyStaff(
        { title: "Batch over capacity", body: line(`${title} — ${batch.name}`, `${taken} paid for ${batch.seats} seats`, order.user?.name, receiptNo, "Move the student to another batch or refund."), link: staffLink(order.id) },
        tx,
      );
    }
  }
  await audit(
    req,
    {
      action: via === "offline" ? "order.verify_offline" : "order.paid",
      entity: "CourseOrder",
      entityId: order.id,
      before: { status: order.status },
      after: { status: "PAID", receiptNo, providerPaymentId: providerPaymentId || undefined, batchId: order.batchId || undefined, checkoutId: order.checkoutId || undefined },
    },
    tx,
  );
  return { order: updated, enrollment, changed: true };
}

/**
 * PENDING/FAILED → PAID, issue receipt, enrol, notify. Idempotent: an order that is already PAID is returned as is.
 * An order that belongs to a cart checkout is paid together with the rest of its checkout. Returns { order, enrollment, changed }.
 */
export async function markOrderPaid(orderId, { providerPaymentId = null, verifiedById = null, req = null, via = "provider" } = {}) {
  const head = await prisma.courseOrder.findUnique({ where: { id: orderId }, select: { id: true, checkoutId: true } });
  if (!head) throw httpError(404, "Order not found.");
  if (head.checkoutId) {
    const r = await markCheckoutPaid(head.checkoutId, { providerPaymentId, verifiedById, req, via });
    const order = r.orders.find((o) => o.id === orderId);
    return { order, enrollment: r.enrollments.find((e) => e.courseId === order?.courseId) || null, changed: r.changed };
  }
  return withReceiptRetry(() =>
    prisma.$transaction(async (tx) => {
      const order = await tx.courseOrder.findUnique({ where: { id: orderId }, include: PAID_ORDER_INCLUDE });
      if (!order) throw httpError(404, "Order not found.");
      return applyPaidOrder(tx, order, { providerPaymentId, verifiedById, req, via });
    }),
  );
}

/**
 * A cart checkout → PAID: every order in it is paid in one transaction (receipt each, enrolments with batchId, cart lines
 * removed). Idempotent: a checkout that is already PAID returns its current orders and enrolments unchanged.
 * Returns { checkout, orders, enrollments, changed }.
 */
export async function markCheckoutPaid(checkoutId, { providerPaymentId = null, verifiedById = null, req = null, via = "provider" } = {}) {
  const captured = Boolean(providerPaymentId);
  return withReceiptRetry(() =>
    prisma.$transaction(async (tx) => {
      const checkout = await tx.cartCheckout.findUnique({ where: { id: checkoutId } });
      if (!checkout) throw httpError(404, "Checkout not found.");
      let changed = false;
      if (checkout.status !== "PAID") {
        const payable = captured ? ["PENDING", "FAILED", "CANCELLED"] : ["PENDING", "FAILED"];
        if (!payable.includes(checkout.status)) throw httpError(409, `This checkout is ${checkout.status.toLowerCase()} and can't be marked paid.`);
        const claim = await tx.cartCheckout.updateMany({
          where: { id: checkout.id, status: { in: payable } },
          data: { status: "PAID", paidAt: new Date(), failureReason: null, ...(providerPaymentId ? { providerPaymentId } : {}) },
        });
        changed = claim.count > 0;
      }
      const rows = await tx.courseOrder.findMany({ where: { checkoutId: checkout.id }, include: PAID_ORDER_INCLUDE, orderBy: { createdAt: "asc" } });
      const orders = [];
      const enrollments = [];
      for (const o of rows) {
        const payableOrder = captured ? ["PENDING", "FAILED", "CANCELLED"] : ["PENDING", "FAILED"];
        if (changed && payableOrder.includes(o.status)) {
          // the provider payment id lives on the checkout (one payment for many orders; CourseOrder.providerPaymentId is unique)
          const r = await applyPaidOrder(tx, o, { captured, verifiedById, req, via });
          orders.push(r.order);
          if (r.enrollment) enrollments.push(r.enrollment);
        } else {
          orders.push(o);
          const e = o.status === "PAID" ? await findEnrollmentTx(tx, o) : null;
          if (e) enrollments.push(e);
        }
      }
      const updated = await tx.cartCheckout.findUnique({ where: { id: checkout.id } });
      return { checkout: updated, orders, enrollments, changed };
    }),
  );
}

/** PENDING → FAILED with a reason; notifies the student with retry/help steps and the team. Returns the order. */
export async function markOrderFailed(orderId, reason, { req = null, staff = false } = {}) {
  const head = await prisma.courseOrder.findUnique({ where: { id: orderId }, select: { id: true, checkoutId: true } });
  if (!head) throw httpError(404, "Order not found.");
  if (head.checkoutId) {
    // one payment for the whole checkout: failing one order fails them all (as verifying one verifies all)
    await markCheckoutFailed(head.checkoutId, reason, { req, staff });
    return prisma.courseOrder.findUnique({ where: { id: orderId } });
  }
  return prisma.$transaction(async (tx) => {
    const order = await tx.courseOrder.findUnique({ where: { id: orderId }, include: PAID_ORDER_INCLUDE });
    if (order.status === "FAILED") return order;
    if (order.status !== "PENDING") {
      if (staff) throw httpError(409, `This order is ${order.status.toLowerCase()} and can't be marked failed.`);
      return order; // a late failure event for a paid/refunded order changes nothing
    }
    const failureReason = String(reason || "Payment failed.").slice(0, 300);
    await tx.courseOrder.updateMany({ where: { id: order.id, status: "PENDING" }, data: { status: "FAILED", failureReason } });
    const title = order.course?.title || "your course";
    await notify(
      order.userId,
      {
        type: "COURSE",
        title: "Payment didn't go through",
        body: `${title}: ${failureReason} No money was taken for this attempt. Try again from the course page, or contact support if money left your account.`,
        link: `/app/courses/${order.courseId}`,
        event: "payment.failed",
      },
      tx,
    );
    await notifyStaff({ title: "Payment failed", body: line(rupees(order.totalINR), order.user?.name, title, order.batch?.name, failureReason), link: staffLink(order.id) }, tx);
    if (staff) {
      await audit(req, { action: "order.fail", entity: "CourseOrder", entityId: order.id, before: { status: order.status }, after: { status: "FAILED" }, reason: failureReason }, tx);
    }
    return tx.courseOrder.findUnique({ where: { id: order.id } });
  });
}

/** Cart checkout PENDING → FAILED (and its PENDING orders). One student notification, one team alert. Returns the checkout. */
export async function markCheckoutFailed(checkoutId, reason, { req = null, staff = false } = {}) {
  return prisma.$transaction(async (tx) => {
    const checkout = await tx.cartCheckout.findUnique({
      where: { id: checkoutId },
      include: { user: { select: { id: true, name: true } }, orders: { include: { course: { select: { title: true } } }, orderBy: { createdAt: "asc" } } },
    });
    if (!checkout) throw httpError(404, "Checkout not found.");
    if (checkout.status === "FAILED") return checkout;
    if (checkout.status !== "PENDING") {
      if (staff) throw httpError(409, `This payment is ${checkout.status.toLowerCase()} and can't be marked failed.`);
      return checkout;
    }
    const failureReason = String(reason || "Payment failed.").slice(0, 300);
    await tx.cartCheckout.updateMany({ where: { id: checkout.id, status: "PENDING" }, data: { status: "FAILED", failureReason } });
    await tx.courseOrder.updateMany({ where: { checkoutId: checkout.id, status: "PENDING" }, data: { status: "FAILED", failureReason } });
    const titles = checkout.orders.map((o) => o.course?.title).filter(Boolean);
    const what = titles.length === 1 ? titles[0] : `${titles.length} courses`;
    await notify(
      checkout.userId,
      {
        type: "COURSE",
        title: "Payment didn't go through",
        body: `${what}: ${failureReason} No money was taken for this attempt. Your cart is saved, so you can try again, or contact support if money left your account.`,
        link: "/app/cart",
        event: "payment.failed",
      },
      tx,
    );
    await notifyStaff(
      { title: "Payment failed", body: line(rupees(checkout.totalINR), checkout.user?.name, titles.join(", "), failureReason), link: checkout.orders[0] ? staffLink(checkout.orders[0].id) : "/admin/payments" },
      tx,
    );
    if (staff) {
      await audit(req, { action: "checkout.fail", entity: "CartCheckout", entityId: checkout.id, before: { status: "PENDING" }, after: { status: "FAILED", orderIds: checkout.orders.map((o) => o.id) }, reason: failureReason }, tx);
    }
    return tx.cartCheckout.findUnique({ where: { id: checkout.id } });
  });
}

/** Cancel an unused PENDING cart checkout and its PENDING orders (replaced by a newer checkout). */
export async function cancelCheckout(checkoutId, reason = "Replaced by a new checkout.", tx = prisma) {
  await tx.cartCheckout.updateMany({ where: { id: checkoutId, status: "PENDING" }, data: { status: "CANCELLED", failureReason: reason } });
  await tx.courseOrder.updateMany({ where: { checkoutId, status: "PENDING" }, data: { status: "CANCELLED", failureReason: reason } });
}

/**
 * Refund all or part of a PAID order. Partial refunds add up in refundINR (history in `refunds`); the order stays PAID,
 * keeping course access, until the whole total is refunded, then it becomes REFUNDED and access ends.
 * Razorpay orders are refunded through the Razorpay API first, unless `providerRefundId` is given (the refund came from
 * Razorpay itself via webhook); a provider refund id is only ever recorded once, so webhook retries can't double count.
 */
export async function refundOrder(orderId, { amountINR, reason, req = null, providerRefundId = null }) {
  const order = await prisma.courseOrder.findUnique({
    where: { id: orderId },
    include: { course: { select: { id: true, title: true } }, checkout: { select: { providerPaymentId: true } } },
  });
  if (!order) throw httpError(404, "Order not found.");
  // a cart order shares one Razorpay payment with the rest of its checkout; refunds go against that payment
  const paymentId = order.providerPaymentId || order.checkout?.providerPaymentId || null;
  const history = Array.isArray(order.refunds) ? order.refunds : [];
  if (providerRefundId && history.some((r) => r.providerRefundId === providerRefundId)) return order;
  if (order.status === "REFUNDED") return order;
  if (order.status !== "PAID") throw httpError(409, "Only paid orders can be refunded.");
  const alreadyINR = order.refundINR || 0;
  const remaining = order.totalINR - alreadyINR;
  const amount = Math.round(Number(amountINR));
  if (!Number.isFinite(amount) || amount < 1 || amount > remaining) throw httpError(400, `Refund must be between ₹1 and ${rupees(remaining)}.`);
  let refundId = providerRefundId;

  if (order.provider === "RAZORPAY" && !providerRefundId) {
    if (!paymentId) throw httpError(409, "This order has no Razorpay payment id to refund.");
    // Claim the refund before calling Razorpay so two finance users (or a double click) can't refund twice.
    // The marker lives in refundedById until the refund is recorded; a claim older than 10 minutes counts as abandoned.
    const marker = `refunding:${req?.user?.id || "system"}`;
    const claim = await prisma.courseOrder.updateMany({
      where: {
        id: order.id,
        status: "PAID",
        refundINR: order.refundINR,
        OR: [
          { refundedById: null },
          { NOT: { refundedById: { startsWith: "refunding:" } } }, // set by an earlier partial refund
          { refundedById: { startsWith: "refunding:" }, updatedAt: { lt: new Date(Date.now() - REFUND_CLAIM_MS) } },
        ],
      },
      data: { refundedById: marker },
    });
    if (!claim.count) throw httpError(409, "A refund for this order is already in progress. Refresh in a minute.");
    try {
      const refund = await razorpayRefund(paymentId, amount, { campusOrderId: order.id, reason: String(reason).slice(0, 200) });
      refundId = refund?.id || null;
    } catch (err) {
      await prisma.courseOrder.updateMany({ where: { id: order.id, status: "PAID", refundedById: marker }, data: { refundedById: null } }).catch(() => {});
      throw err;
    }
  }

  return prisma.$transaction(async (tx) => {
    const totalRefunded = alreadyINR + amount;
    const full = totalRefunded >= order.totalINR;
    const entry = { amountINR: amount, reason: String(reason || "").slice(0, 500), at: new Date().toISOString(), byId: req?.user?.id ?? null, providerRefundId: refundId };
    // Optimistic: only applies if nobody recorded another refund since we read the order.
    const claimed = await tx.courseOrder.updateMany({
      where: { id: order.id, status: "PAID", refundINR: order.refundINR },
      data: {
        status: full ? "REFUNDED" : "PAID",
        refundINR: totalRefunded,
        refunds: [...history, entry],
        refundReason: entry.reason,
        refundedAt: new Date(),
        refundedById: req?.user?.id ?? null,
      },
    });
    const updated = await tx.courseOrder.findUnique({ where: { id: order.id } });
    if (!claimed.count) return updated;
    if (full) {
      const removed = await tx.enrollment.deleteMany({ where: { userId: order.userId, courseId: order.courseId } });
      if (removed.count) await tx.course.update({ where: { id: order.courseId }, data: { studentsCount: { decrement: 1 } } });
    }
    const title = order.course?.title || "your course";
    await notify(
      order.userId,
      {
        type: "COURSE",
        title: "Refund processed",
        body: `${rupees(amount)} refunded for ${title}${full ? "" : ` (${rupees(totalRefunded)} of ${rupees(order.totalINR)} so far)`}. It can take 5–7 working days to reach your account.${full ? " Your access to this course has ended." : ""}`,
        link: `/app/payments?receipt=${order.id}`,
      },
      tx,
    );
    await audit(
      req,
      { action: "order.refund", entity: "CourseOrder", entityId: order.id, before: { status: "PAID" }, after: { status: full ? "REFUNDED" : "PAID", refundINR: totalRefunded, refundedNowINR: amount, full }, reason: reason || null },
      tx,
    );
    return updated;
  });
}

/* ───────────────────────── Razorpay (plain fetch, basic auth) ───────────────────────── */

async function razorpayFetch(path, body) {
  const auth = Buffer.from(`${env.razorpayKeyId}:${env.razorpayKeySecret}`).toString("base64");
  let res;
  try {
    res = await fetch(`${RAZORPAY_API}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Basic ${auth}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw httpError(502, "Couldn't reach the payment provider. Please try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error("[campus-api] razorpay", path, res.status, data?.error?.description);
    throw httpError(502, data?.error?.description ? `Payment provider: ${data.error.description}` : "The payment provider rejected the request.");
  }
  return data;
}

/** Create a Razorpay order for the total (in paise). */
export function razorpayCreateOrder(order) {
  if (!razorpayEnabled()) throw httpError(400, "Online payment is not available. Choose offline payment.");
  return razorpayFetch("/orders", {
    amount: order.totalINR * 100,
    currency: order.currency || "INR",
    receipt: order.id.slice(0, 40),
    notes: { campusOrderId: order.id, courseId: order.courseId, userId: order.userId },
  });
}

/** One Razorpay order for a whole cart checkout (in paise). */
export function razorpayCreateCheckoutOrder(checkout) {
  if (!razorpayEnabled()) throw httpError(400, "Online payment is not available. Choose offline payment.");
  return razorpayFetch("/orders", {
    amount: checkout.totalINR * 100,
    currency: checkout.currency || "INR",
    receipt: checkout.id.slice(0, 40),
    notes: { campusCheckoutId: checkout.id, userId: checkout.userId },
  });
}

export function razorpayRefund(paymentId, amountINR, notes) {
  if (!razorpayEnabled()) throw httpError(400, "Razorpay is not configured, so this order can't be refunded online.");
  return razorpayFetch(`/payments/${encodeURIComponent(paymentId)}/refund`, { amount: amountINR * 100, notes });
}

const safeEqualHex = (a, b) => {
  const x = Buffer.from(String(a || ""), "utf8");
  const y = Buffer.from(String(b || ""), "utf8");
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** Checkout callback signature: HMAC_SHA256(order_id|payment_id, KEY_SECRET). */
export function verifyPaymentSignature(orderId, paymentId, signature, secret = env.razorpayKeySecret) {
  if (!secret) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");
  return safeEqualHex(expected, signature);
}

/** Webhook signature: HMAC_SHA256(rawBody, WEBHOOK_SECRET). */
export function verifyWebhookSignature(rawBody, signature, secret = env.razorpayWebhookSecret) {
  if (!secret) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  return safeEqualHex(expected, signature);
}

/**
 * Handle one verified Razorpay webhook. Duplicates (same provider + event id) are no-ops via WebhookEvent.
 * If processing throws, the event row is removed so Razorpay's retry is processed. Returns { ok, duplicate?, ignored? }.
 */
export async function handleRazorpayEvent(event, eventId) {
  const type = String(event?.event || "");
  try {
    await prisma.webhookEvent.create({ data: { provider: "razorpay", eventId, type } });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return { ok: true, duplicate: true };
    throw err;
  }
  try {
    return await processRazorpayEvent(type, event?.payload || {});
  } catch (err) {
    await prisma.webhookEvent.deleteMany({ where: { provider: "razorpay", eventId } }).catch(() => {});
    throw err;
  }
}

async function orderForPayment(payment) {
  const campusOrderId = payment?.notes?.campusOrderId;
  return (
    (payment?.order_id && (await prisma.courseOrder.findUnique({ where: { providerOrderId: payment.order_id } }))) ||
    (campusOrderId && (await prisma.courseOrder.findUnique({ where: { id: String(campusOrderId) } }))) ||
    null
  );
}

/** A cart checkout paid with this Razorpay payment (by Razorpay order id, else the campusCheckoutId note). */
async function checkoutForPayment(payment) {
  const campusCheckoutId = payment?.notes?.campusCheckoutId;
  return (
    (payment?.order_id && (await prisma.cartCheckout.findUnique({ where: { providerOrderId: payment.order_id } }))) ||
    (campusCheckoutId && (await prisma.cartCheckout.findUnique({ where: { id: String(campusCheckoutId) } }))) ||
    null
  );
}

/** The order a Razorpay refund belongs to: a single order by payment id, or the matching order of a cart checkout. */
async function orderForRefund(refund) {
  const single = await prisma.courseOrder.findUnique({ where: { providerPaymentId: refund.payment_id } });
  if (single) return single;
  const checkout = await prisma.cartCheckout.findUnique({ where: { providerPaymentId: refund.payment_id }, include: { orders: true } });
  if (!checkout) return null;
  const noted = refund.notes?.campusOrderId && checkout.orders.find((o) => o.id === String(refund.notes.campusOrderId));
  if (noted) return noted;
  const paid = checkout.orders.filter((o) => o.status === "PAID");
  if (paid.length === 1) return paid[0];
  // A dashboard refund on a multi-course payment can't be matched to one course: finance records it by hand.
  await audit(null, { action: "checkout.refund_unmatched", entity: "CartCheckout", entityId: checkout.id, after: { refundId: refund.id, amountPaise: refund.amount } });
  return null;
}

async function processRazorpayEvent(type, payload) {
  if (type === "payment.captured" || type === "payment.failed") {
    const payment = payload.payment?.entity;
    const checkout = await checkoutForPayment(payment);
    if (checkout) {
      if (type === "payment.failed") {
        await markCheckoutFailed(checkout.id, payment?.error_description || "The bank declined the payment.");
        return { ok: true };
      }
      if (Number(payment.amount) !== checkout.totalINR * 100) {
        console.error("[campus-api] razorpay amount mismatch (checkout)", checkout.id, payment.amount, checkout.totalINR);
        await audit(null, { action: "checkout.amount_mismatch", entity: "CartCheckout", entityId: checkout.id, after: { paidPaise: payment.amount, expectedPaise: checkout.totalINR * 100 } });
        return { ok: true, ignored: "amount mismatch" };
      }
      await markCheckoutPaid(checkout.id, { providerPaymentId: payment.id });
      return { ok: true };
    }
  }
  if (type === "payment.captured") {
    const payment = payload.payment?.entity;
    const order = await orderForPayment(payment);
    if (!order) return { ok: true, ignored: "unknown order" };
    if (Number(payment.amount) !== order.totalINR * 100) {
      console.error("[campus-api] razorpay amount mismatch", order.id, payment.amount, order.totalINR);
      await audit(null, { action: "order.amount_mismatch", entity: "CourseOrder", entityId: order.id, after: { paidPaise: payment.amount, expectedPaise: order.totalINR * 100 } });
      return { ok: true, ignored: "amount mismatch" };
    }
    await markOrderPaid(order.id, { providerPaymentId: payment.id });
    return { ok: true };
  }
  if (type === "payment.failed") {
    const payment = payload.payment?.entity;
    const order = await orderForPayment(payment);
    if (!order) return { ok: true, ignored: "unknown order" };
    await markOrderFailed(order.id, payment?.error_description || "The bank declined the payment.");
    return { ok: true };
  }
  if (type === "refund.processed") {
    const refund = payload.refund?.entity;
    const order = refund?.payment_id ? await orderForRefund(refund) : null;
    if (!order) return { ok: true, ignored: "unknown payment" };
    if (order.status !== "PAID") return { ok: true };
    // Refunds we started were recorded with their Razorpay id, so this is a no-op for them; dashboard refunds get recorded here.
    await refundOrder(order.id, { amountINR: Math.round(Number(refund.amount || 0) / 100), reason: "Refunded in Razorpay", providerRefundId: refund.id || `rfnd:${refund.payment_id}:${refund.amount}` });
    return { ok: true };
  }
  return { ok: true, ignored: type };
}
