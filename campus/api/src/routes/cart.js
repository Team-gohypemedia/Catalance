import { Router } from "express";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import { prisma } from "../lib/prisma.js";
import { env } from "../lib/env.js";
import { validate } from "../lib/validate.js";
import { httpError } from "../lib/errors.js";
import { requireAuth } from "../lib/auth.js";
import { getSettings } from "../lib/settings.js";
import { COURSE_INCLUDE, enrollmentOut } from "../lib/serialize.js";
import { ORDER_INCLUDE, orderOut, checkoutOut } from "../lib/serialize-payments.js";
import { getCourse, findEnrollment } from "../services/courses.js";
import { batchBlock, batchOut, seatsTakenMap, assertBatchPayable } from "../services/batches.js";
import {
  assertCanEnrol,
  enrolmentBlock,
  priceFor,
  recordConsents,
  razorpayEnabled,
  razorpayCreateCheckoutOrder,
  verifyPaymentSignature,
  markCheckoutPaid,
  notifyStaff,
  cancelCheckout,
} from "../services/payments.js";

// Learn & Earn launch: cart (one batch per course) and cart checkout — one Razorpay order for the cart total, or one
// offline reference for the whole checkout. See API_CONTRACT.md "Batches, cart & payment alerts".
const router = Router();

const CHECKOUT_CONSENTS = ["TERMS", "PRIVACY", "REFUND"];
const CONSENT_PURPOSES = ["TERMS", "PRIVACY", "REFUND", "ASSESSMENT_POLICY", "PROJECT_POLICY", "MARKETING"];
const rupees = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;

const limiter = (limit, message) =>
  rateLimit({
    windowMs: 60 * 1000,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: (req) => req.user?.id || req.ip,
    message: { error: { message } },
  });
const checkoutLimiter = limiter(10, "Too many payment attempts. Please wait a minute and try again.");
const cartLimiter = limiter(60, "Too many cart changes. Please wait a minute and try again.");

/* ───────────────────────── cart ───────────────────────── */

/** Why this cart line can't be paid for right now, or null. */
async function lineProblem(item, taken, { enrolled, paid, checking }) {
  const { course, batch } = item;
  if (enrolled.has(course.id)) return "You're already enrolled in this course.";
  if (paid.has(course.id)) return "You've already paid for this course.";
  if (checking.has(course.id)) return "Your offline payment for this course is being checked.";
  if (!course.priceINR) return "This course is free. Enrol from the course page.";
  const block = await enrolmentBlock(course);
  if (block) return block.message;
  const b = batchBlock(batch, taken);
  return b ? b.message : null;
}

/** The caller's cart with prices (GST from settings), seat status and availability per line. */
async function buildCart(userId) {
  const items = await prisma.cartItem.findMany({
    where: { userId },
    include: { course: { include: COURSE_INCLUDE }, batch: true },
    orderBy: { createdAt: "asc" },
  });
  const settings = await getSettings();
  const courseIds = items.map((i) => i.courseId);
  const [taken, enrolledRows, paidRows, checkingRows] = await Promise.all([
    seatsTakenMap(items.map((i) => i.batchId)),
    courseIds.length ? prisma.enrollment.findMany({ where: { userId, courseId: { in: courseIds } }, select: { courseId: true } }) : [],
    courseIds.length ? prisma.courseOrder.findMany({ where: { userId, courseId: { in: courseIds }, status: "PAID" }, select: { courseId: true } }) : [],
    courseIds.length
      ? prisma.courseOrder.findMany({ where: { userId, courseId: { in: courseIds }, status: "PENDING", provider: "OFFLINE", offlineReference: { not: null } }, select: { courseId: true } })
      : [],
  ]);
  const ctx = {
    enrolled: new Set(enrolledRows.map((r) => r.courseId)),
    paid: new Set(paidRows.map((r) => r.courseId)),
    checking: new Set(checkingRows.map((r) => r.courseId)),
  };
  const now = Date.now();
  const lines = [];
  for (const item of items) {
    const t = taken.get(item.batchId) || 0;
    const price = priceFor(item.course, settings);
    const problem = await lineProblem(item, t, ctx);
    lines.push({
      id: item.id,
      course: {
        id: item.course.id,
        slug: item.course.slug,
        title: item.course.title,
        level: item.course.level,
        cover: item.course.cover,
        serviceKey: item.course.serviceKey ?? null,
      },
      batch: batchOut(item.batch, t, now),
      priceINR: price.amountINR,
      gstPercent: price.gstPercent,
      gstINR: price.gstINR,
      totalINR: price.totalINR,
      available: !problem,
      problem,
    });
  }
  // totals cover every line (as the demo engine does); unavailable lines carry available:false + problem and block checkout
  const sum = (k) => lines.reduce((s, l) => s + l[k], 0);
  return {
    items: lines,
    count: lines.length,
    subtotalINR: sum("priceINR"),
    gstPercent: Number(settings["pricing.gstPercent"] ?? 18),
    gstINR: sum("gstINR"),
    totalINR: sum("totalINR"),
  };
}

router.get("/api/me/cart", requireAuth, async (req, res) => {
  res.json(await buildCart(req.user.id));
});

const addSchema = z.object({
  courseId: z.string().trim().min(1, "Choose a course.").max(120),
  batchId: z.string().trim().min(1, "Pick a batch.").max(64),
});

router.post("/api/me/cart", requireAuth, cartLimiter, validate({ body: addSchema }), async (req, res) => {
  const course = await getCourse(req.body.courseId, { detail: false });
  if (course.status === "DRAFT" || course.status === "ARCHIVED") throw httpError(404, "Course not found.");
  if (!course.priceINR) throw httpError(400, "This course is free. Enrol directly.");
  if (await findEnrollment(req.user.id, course.id)) throw httpError(409, "You're already enrolled in this course.");
  const paid = await prisma.courseOrder.findFirst({ where: { userId: req.user.id, courseId: course.id, status: "PAID" }, select: { id: true } });
  if (paid) throw httpError(409, "You've already paid for this course. Open it from My learning.");
  await assertCanEnrol(course);
  const batch = await assertBatchPayable(course.id, req.body.batchId);
  // one line per course: adding the same course again replaces its batch
  await prisma.cartItem.upsert({
    where: { userId_courseId: { userId: req.user.id, courseId: course.id } },
    create: { userId: req.user.id, courseId: course.id, batchId: batch.id },
    update: { batchId: batch.id },
  });
  res.status(201).json(await buildCart(req.user.id));
});

router.delete("/api/me/cart/:itemId", requireAuth, cartLimiter, async (req, res) => {
  const item = await prisma.cartItem.findUnique({ where: { id: req.params.itemId } });
  if (!item || item.userId !== req.user.id) throw httpError(404, "That course isn't in your cart.");
  await prisma.cartItem.deleteMany({ where: { id: item.id, userId: req.user.id } });
  res.json(await buildCart(req.user.id));
});

/* ───────────────────────── cart checkout ───────────────────────── */

const checkoutSchema = z.object({
  provider: z.enum(["RAZORPAY", "OFFLINE", "DEMO"]),
  consents: z.array(z.enum(CONSENT_PURPOSES)).default([]),
});

const lineKey = (rows) =>
  rows
    .map((r) => `${r.courseId}:${r.batchId ?? ""}:${r.totalINR}`)
    .sort()
    .join("|");

const checkoutOrders = (checkoutId) => prisma.courseOrder.findMany({ where: { checkoutId }, include: ORDER_INCLUDE, orderBy: { createdAt: "asc" } });

router.post("/api/me/cart/checkout", requireAuth, checkoutLimiter, validate({ body: checkoutSchema }), async (req, res) => {
  const { provider, consents } = req.body;
  const userId = req.user.id;
  if (provider === "DEMO") throw httpError(400, "Demo payment only works in the Campus demo. Choose online or offline payment.");
  const missing = CHECKOUT_CONSENTS.filter((p) => !consents.includes(p));
  if (missing.length) throw httpError(400, "Please accept the terms, privacy policy and refund policy to continue.");

  const settings = await getSettings();
  if (provider === "OFFLINE" && !settings["payments.offlineEnabled"]) throw httpError(400, "Offline payment is not available. Pay online instead.");
  if (provider === "RAZORPAY" && !razorpayEnabled()) throw httpError(400, "Online payment is not available right now. Choose offline payment.");

  // re-validate every line now: seats, enrolment window, already paid
  const cart = await buildCart(userId);
  if (!cart.items.length) throw httpError(400, "Your cart is empty. Add a course and pick a batch first.");
  const bad = cart.items.find((l) => !l.available);
  if (bad) throw httpError(409, `${bad.course.title} (${bad.batch?.name}): ${bad.problem}`);
  const lines = cart.items.map((l) => ({
    courseId: l.course.id,
    batchId: l.batch.id,
    amountINR: l.priceINR,
    gstPercent: l.gstPercent,
    gstINR: l.gstINR,
    totalINR: l.totalINR,
  }));
  const key = lineKey(lines);
  const courseIds = new Set(lines.map((l) => l.courseId));

  // Reuse an open PENDING checkout with identical lines and method; replace other unused ones.
  let checkout = null;
  const open = await prisma.cartCheckout.findMany({ where: { userId, status: "PENDING" }, include: { orders: true }, orderBy: { createdAt: "desc" } });
  for (const c of open) {
    const pending = c.orders.filter((o) => o.status === "PENDING");
    if (!checkout && c.provider === provider && lineKey(pending) === key) {
      checkout = c;
      continue;
    }
    if (c.offlineReference) {
      if (c.orders.some((o) => courseIds.has(o.courseId))) throw httpError(409, "Your offline payment for these courses is being checked. We'll confirm it within one working day.");
      continue; // a submitted transfer for other courses stays for finance to check
    }
    await cancelCheckout(c.id);
  }
  // single-course orders for the same courses (started from the course page) are replaced too
  const singles = await prisma.courseOrder.findMany({ where: { userId, courseId: { in: [...courseIds] }, status: "PENDING", checkoutId: null } });
  for (const o of singles) {
    if (o.provider === "OFFLINE" && o.offlineReference) throw httpError(409, "Your offline payment for one of these courses is being checked. We'll confirm it within one working day.");
    await prisma.courseOrder.updateMany({ where: { id: o.id, status: "PENDING" }, data: { status: "CANCELLED", failureReason: "Replaced by a cart checkout." } });
  }

  if (!checkout) {
    const termsVersion = String(settings["policies.versions"]?.TERMS || "");
    const sum = (k) => lines.reduce((s, l) => s + l[k], 0);
    checkout = await prisma.$transaction(async (tx) => {
      const c = await tx.cartCheckout.create({
        data: { userId, provider, currency: "INR", subtotalINR: sum("amountINR"), gstINR: sum("gstINR"), totalINR: sum("totalINR") },
      });
      for (const l of lines) {
        await tx.courseOrder.create({ data: { userId, provider, currency: "INR", termsVersion, checkoutId: c.id, ...l } });
      }
      return c;
    });
  }
  await recordConsents(req, CHECKOUT_CONSENTS, `cart:${checkout.id}`);

  let razorpay;
  if (provider === "RAZORPAY") {
    if (!checkout.providerOrderId) {
      const rp = await razorpayCreateCheckoutOrder(checkout);
      checkout = await prisma.cartCheckout.update({ where: { id: checkout.id }, data: { providerOrderId: rp.id } });
    }
    razorpay = { keyId: env.razorpayKeyId, orderId: checkout.providerOrderId, amount: checkout.totalINR * 100, currency: checkout.currency };
  }
  const orders = await checkoutOrders(checkout.id);
  res.status(201).json({ checkout: checkoutOut(checkout), orders: orders.map((o) => orderOut(o)), ...(razorpay ? { razorpay } : {}) });
});

/** The caller's own checkout, or 404 (staff may read any with `staff: true`). */
async function loadCheckout(req, { staff = false } = {}) {
  const c = await prisma.cartCheckout.findUnique({ where: { id: req.params.id }, include: { user: { select: { id: true, name: true } } } });
  const isStaff = staff && ["ADMIN", "FINANCE"].includes(req.user.role);
  if (!c || (c.userId !== req.user.id && !isStaff)) throw httpError(404, "Checkout not found.");
  return c;
}

const verifySchema = z.object({
  razorpay_order_id: z.string().trim().min(1),
  razorpay_payment_id: z.string().trim().min(1),
  razorpay_signature: z.string().trim().min(1),
});

router.post("/api/checkouts/:id/razorpay/verify", requireAuth, checkoutLimiter, validate({ body: verifySchema }), async (req, res) => {
  const checkout = await loadCheckout(req);
  const { razorpay_order_id: rpOrder, razorpay_payment_id: rpPayment, razorpay_signature: signature } = req.body;
  if (checkout.provider !== "RAZORPAY" || !checkout.providerOrderId || checkout.providerOrderId !== rpOrder) throw httpError(400, "This payment doesn't match your checkout.");
  if (!verifyPaymentSignature(rpOrder, rpPayment, signature)) throw httpError(400, "We couldn't verify this payment. If money left your account, contact support.");
  // idempotent: a retried verify (or one racing the webhook) returns the same paid orders and enrolments
  const result = await markCheckoutPaid(checkout.id, { providerPaymentId: rpPayment, req });
  const orders = await checkoutOrders(checkout.id);
  res.json({ checkout: checkoutOut(result.checkout), orders: orders.map((o) => orderOut(o)), enrollments: result.enrollments.map(enrollmentOut) });
});

router.post(
  "/api/checkouts/:id/offline-reference",
  requireAuth,
  checkoutLimiter,
  validate({ body: z.object({ reference: z.string().trim().min(4, "Enter the UTR or reference number.").max(80) }) }),
  async (req, res) => {
    const checkout = await loadCheckout(req);
    if (checkout.provider !== "OFFLINE") throw httpError(400, "This checkout is not an offline payment.");
    if (checkout.status !== "PENDING") throw httpError(409, `This checkout is ${checkout.status.toLowerCase()}.`);
    const first = !checkout.offlineReference;
    const reference = req.body.reference;
    const updated = await prisma.$transaction(async (tx) => {
      const c = await tx.cartCheckout.update({ where: { id: checkout.id }, data: { offlineReference: reference } });
      // copied onto each order so the finance list and search show it per payment line
      await tx.courseOrder.updateMany({ where: { checkoutId: checkout.id, status: "PENDING" }, data: { offlineReference: reference } });
      return c;
    });
    if (first) {
      const orders = await checkoutOrders(checkout.id);
      const titles = orders.map((o) => (o.batch ? `${o.course?.title} (${o.batch.name})` : o.course?.title)).filter(Boolean);
      await notifyStaff({
        title: "Offline payment to verify",
        body: [rupees(checkout.totalINR), checkout.user?.name, titles.join(", "), `ref ${reference}`].filter(Boolean).join(" · "),
        link: orders[0] ? `/admin/payments?order=${orders[0].id}` : "/admin/payments?status=PENDING",
      });
    }
    res.json(checkoutOut(updated));
  },
);

router.get("/api/checkouts/:id", requireAuth, async (req, res) => {
  const checkout = await loadCheckout(req, { staff: true });
  const orders = await checkoutOrders(checkout.id);
  const staffView = checkout.userId !== req.user.id;
  res.json({ checkout: checkoutOut(checkout), orders: orders.map((o) => orderOut(o, { withUser: staffView })) });
});

export default router;
