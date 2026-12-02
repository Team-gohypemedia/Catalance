/**
 * Demo-engine handlers for the Learn & Earn launch: course batches, the cart, cart checkouts, admin batches and the
 * payments summary. Mirrors API_CONTRACT.md "Batches, cart & payment alerts — Learn & Earn launch (Dec 2026)".
 * Collections: `batches` (CourseBatch), `cartItems` (CartItem), `cartCheckouts` (CartCheckout), `courseOrders` (CourseOrder).
 * Provider DEMO pays instantly (`simulate: "fail"` shows the failure path); OFFLINE creates PENDING orders that finance
 * verifies (verifying one order of a checkout verifies all); RAZORPAY isn't available in the demo (no keys).
 */
import { httpError, requireUser, requireRole, uid, now } from "../utils";
import { demoAudit, isListedCourse } from "./catalog";
import {
  CHECKOUT_CONSENTS,
  checkoutOut,
  enrolmentBlock,
  findPaidOrder,
  markFailed,
  markPaid,
  orderOut,
  priceFor,
  recordConsents,
  settings,
  syncCheckout,
  toEnrollment,
} from "./payments";
import { BATCHES, BATCH_STATUSES, batchOut, batchProblem, courseBatches, notifyTeam, seatsTakenFor } from "./batch-rules";

const ORDERS = "courseOrders";
const CART = "cartItems";
const CHECKOUTS = "cartCheckouts";
const rupees = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;
const ts = (d) => (d ? new Date(d).getTime() : 0);

const findCourse = (db, idOrSlug) => db.findById("courses", idOrSlug) || db.find("courses", (c) => c.slug === idOrSlug);
const findEnrollment = (db, userId, courseId) => db.find("enrollments", (e) => e.userId === userId && e.courseId === courseId);

/** Why this course + batch can't be bought by this user right now (message), or null. */
function lineProblem(db, user, course, batch) {
  if (!course || !isListedCourse(course)) return "This course is no longer available.";
  if (!course.priceINR) return "This course is free. Enrol directly from the course page.";
  if (findEnrollment(db, user.id, course.id)) return "You're already enrolled in this course.";
  if (findPaidOrder(db, user.id, course.id)) return "You've already paid for this course.";
  const block = enrolmentBlock(db, course);
  if (block) return block.message;
  if (!batch || batch.courseId !== course.id) return "This batch no longer exists. Pick another batch.";
  return batchProblem(db, batch);
}

function cartLine(db, user, item) {
  const course = db.findById("courses", item.courseId);
  const batch = item.batchId ? db.findById(BATCHES, item.batchId) : null;
  const price = course ? priceFor(db, course) : { amountINR: 0, gstINR: 0, totalINR: 0 };
  const problem = lineProblem(db, user, course, batch);
  return {
    id: item.id,
    course: course ? { id: course.id, slug: course.slug, title: course.title, level: course.level, cover: course.cover ?? null, serviceKey: course.serviceKey ?? null } : null,
    batch: batch ? batchOut(db, batch) : null,
    priceINR: price.amountINR,
    gstINR: price.gstINR,
    totalINR: price.totalINR,
    available: !problem,
    problem: problem || null,
  };
}

const myItems = (db, user) => db.filter(CART, (i) => i.userId === user.id).sort((a, b) => ts(a.createdAt) - ts(b.createdAt));

/** Cart { items, count, subtotalINR, gstPercent, gstINR, totalINR } — totals cover every line (unavailable ones included). */
function cartOut(db, user) {
  const items = myItems(db, user).map((i) => cartLine(db, user, i));
  const gstPercent = Number(settings(db)["pricing.gstPercent"] ?? 18);
  const subtotalINR = items.reduce((s, l) => s + l.priceINR, 0);
  const gstINR = items.reduce((s, l) => s + l.gstINR, 0);
  return { items, count: items.length, subtotalINR, gstPercent, gstINR, totalINR: subtotalINR + gstINR };
}

function ownCheckout(db, user, id, { staffOk = false } = {}) {
  const c = db.findById(CHECKOUTS, id);
  const staff = staffOk && ["ADMIN", "FINANCE"].includes(user.role);
  if (!c || (c.userId !== user.id && !staff)) throw httpError(404, "Checkout not found.");
  return c;
}

const checkoutOrders = (db, checkoutId) => db.filter(ORDERS, (o) => o.checkoutId === checkoutId).sort((a, b) => ts(a.createdAt) - ts(b.createdAt) || String(a.id).localeCompare(String(b.id)));

function enrollmentsFor(db, orders) {
  return orders
    .filter((o) => o.status === "PAID")
    .map((o) => toEnrollment(findEnrollment(db, o.userId, o.courseId)))
    .filter(Boolean);
}

/* ───────── admin batch validation ───────── */

function validDate(v, field, { required = false } = {}) {
  if (v === null || v === undefined || v === "") {
    if (required) throw httpError(400, `${field}: Pick a date.`);
    return null;
  }
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw httpError(400, `${field}: Enter a valid date.`);
  return d.toISOString();
}

function batchPatch(body, existing = null) {
  const out = {};
  if (!existing || body.name !== undefined) {
    const name = String(body.name ?? "").trim();
    if (!name) throw httpError(400, "name: Give the batch a name.");
    out.name = name.slice(0, 120);
  }
  if (!existing || body.startDate !== undefined) out.startDate = validDate(body.startDate, "startDate", { required: true });
  if (body.endDate !== undefined) out.endDate = validDate(body.endDate, "endDate");
  else if (!existing) out.endDate = null;
  if (!existing || body.seats !== undefined) {
    const seats = Math.round(Number(body.seats));
    if (!Number.isFinite(seats) || seats < 1 || seats > 10000) throw httpError(400, "seats: Enter the number of seats (at least 1).");
    out.seats = seats;
  }
  if (body.status !== undefined) {
    if (!BATCH_STATUSES.includes(body.status)) throw httpError(400, "status: Choose OPEN, CLOSED or CANCELLED.");
    out.status = body.status;
  } else if (!existing) out.status = "OPEN";
  const start = out.startDate ?? existing?.startDate;
  const end = out.endDate !== undefined ? out.endDate : existing?.endDate;
  if (start && end && ts(end) < ts(start)) throw httpError(400, "endDate: The end date must be after the start date.");
  return out;
}

const batchAuditView = (b) => ({ name: b.name, startDate: b.startDate, endDate: b.endDate ?? null, seats: b.seats, status: b.status });

/* ───────── summary helpers ───────── */

const netINR = (o) => Math.max(0, (o.totalINR || 0) - (o.refundINR || 0));
function bucket(orders) {
  return { count: orders.length, totalINR: orders.reduce((s, o) => s + netINR(o), 0) };
}

export default {
  /* ── public ── */
  "GET /api/courses/:id/batches": ({ params, db, user }) => {
    const course = findCourse(db, params.id);
    const staff = user && (user.role === "ADMIN" || user.id === course?.mentorId);
    if (!course || (!isListedCourse(course) && !staff && !(user && findEnrollment(db, user.id, course.id)))) throw httpError(404, "Course not found.");
    return courseBatches(db, course.id);
  },

  /* ── cart ── */
  "GET /api/me/cart": ({ db, user }) => {
    requireUser(user);
    return cartOut(db, user);
  },

  "POST /api/me/cart": ({ body, db, user }) => {
    requireUser(user);
    const course = body?.courseId ? findCourse(db, body.courseId) : null;
    if (!course || ["DRAFT", "ARCHIVED"].includes(course.status)) throw httpError(404, "Course not found.");
    if (!body?.batchId) throw httpError(400, "batchId: Pick a batch.");
    const batch = db.findById(BATCHES, body.batchId);
    if (!batch || batch.courseId !== course.id) throw httpError(404, "Batch not found.");
    const problem = lineProblem(db, user, course, batch);
    if (problem) throw httpError(course.priceINR ? 409 : 400, problem);
    const existing = db.find(CART, (i) => i.userId === user.id && i.courseId === course.id);
    if (existing) db.update(CART, existing.id, { batchId: batch.id });
    else db.insert(CART, { id: uid("cart"), userId: user.id, courseId: course.id, batchId: batch.id, createdAt: now() });
    return cartOut(db, user);
  },

  "DELETE /api/me/cart/:itemId": ({ params, db, user }) => {
    requireUser(user);
    const item = db.findById(CART, params.itemId);
    if (!item || item.userId !== user.id) throw httpError(404, "Cart item not found.");
    db.remove(CART, item.id);
    return cartOut(db, user);
  },

  "POST /api/me/cart/checkout": ({ body, db, user }) => {
    requireUser(user);
    const provider = body?.provider;
    if (!["RAZORPAY", "OFFLINE", "DEMO"].includes(provider)) throw httpError(400, "provider: Choose a payment method.");
    const consents = Array.isArray(body?.consents) ? body.consents : [];
    if (CHECKOUT_CONSENTS.some((p) => !consents.includes(p))) throw httpError(400, "Please accept the terms, privacy policy and refund policy to continue.");

    const items = myItems(db, user);
    if (!items.length) throw httpError(400, "Your cart is empty. Add a course batch first.");

    // re-validate every line; name the one that became unavailable
    const lines = items.map((item) => {
      const course = db.findById("courses", item.courseId);
      const batch = item.batchId ? db.findById(BATCHES, item.batchId) : null;
      const problem = lineProblem(db, user, course, batch);
      if (problem) throw httpError(409, `${course?.title || "A course in your cart"}${batch ? ` (${batch.name})` : ""}: ${problem}`);
      return { item, course, batch, price: priceFor(db, course) };
    });

    const s = settings(db);
    if (provider === "RAZORPAY") throw httpError(400, "Online payment is not available in the demo. Use demo payment or offline payment.");
    if (provider === "OFFLINE" && !s["payments.offlineEnabled"]) throw httpError(400, "Offline payment is not available. Pay online instead.");

    recordConsents(db, user, CHECKOUT_CONSENTS, "cart");

    const key = (courseId, batchId) => `${courseId}:${batchId || ""}`;
    const wanted = new Set(lines.map((l) => key(l.course.id, l.batch.id)));
    const courseIds = new Set(lines.map((l) => l.course.id));

    // reuse an open PENDING checkout with identical lines; cancel stale pending orders for these courses
    let checkout = null;
    const openCheckouts = db.filter(CHECKOUTS, (c) => c.userId === user.id && c.status === "PENDING").sort((a, b) => ts(b.createdAt) - ts(a.createdAt));
    for (const c of openCheckouts) {
      const pending = checkoutOrders(db, c.id).filter((o) => o.status === "PENDING");
      const keys = new Set(pending.map((o) => key(o.courseId, o.batchId)));
      const identical = keys.size === wanted.size && [...wanted].every((k) => keys.has(k)) && pending.every((o) => o.totalINR === priceFor(db, db.findById("courses", o.courseId)).totalINR);
      if (!checkout && identical && c.provider === provider) {
        checkout = c;
        continue;
      }
      if (!pending.some((o) => courseIds.has(o.courseId))) continue;
      if (pending.some((o) => o.offlineReference)) throw httpError(409, "Your offline payment is being checked. We'll confirm it within one working day.");
      for (const o of pending) db.update(ORDERS, o.id, { status: "CANCELLED", failureReason: "Replaced by a new checkout." });
      syncCheckout(db, c.id);
    }
    for (const o of db.filter(ORDERS, (x) => x.userId === user.id && !x.checkoutId && x.status === "PENDING" && courseIds.has(x.courseId))) {
      if (o.provider === "OFFLINE" && o.offlineReference) throw httpError(409, "Your offline payment for one of these courses is being checked. We'll confirm it within one working day.");
      db.update(ORDERS, o.id, { status: "CANCELLED", failureReason: "Replaced by a cart checkout." });
    }

    if (!checkout) {
      const subtotalINR = lines.reduce((sum, l) => sum + l.price.amountINR, 0);
      const gstINR = lines.reduce((sum, l) => sum + l.price.gstINR, 0);
      checkout = db.insert(CHECKOUTS, {
        id: uid("chk"),
        userId: user.id,
        subtotalINR,
        gstINR,
        totalINR: subtotalINR + gstINR,
        currency: "INR",
        provider,
        status: "PENDING",
        providerOrderId: null,
        providerPaymentId: null,
        offlineReference: null,
        paidAt: null,
        createdAt: now(),
        updatedAt: now(),
      });
      for (const l of lines) {
        db.insert(ORDERS, {
          id: uid("ord"),
          userId: user.id,
          courseId: l.course.id,
          batchId: l.batch.id,
          checkoutId: checkout.id,
          ...l.price,
          currency: "INR",
          status: "PENDING",
          provider,
          offlineReference: null,
          providerOrderId: null,
          providerPaymentId: null,
          receiptNo: null,
          termsVersion: String(s["policies.versions"]?.TERMS || ""),
          failureReason: null,
          refundINR: null,
          refundReason: null,
          refundedAt: null,
          paidAt: null,
          createdAt: now(),
        });
      }
    }

    if (provider === "DEMO") {
      const pending = checkoutOrders(db, checkout.id).filter((o) => o.status === "PENDING" || o.status === "FAILED");
      if (body?.simulate === "fail") {
        for (const o of pending) markFailed(db, o, "The bank declined the payment.");
        const orders = checkoutOrders(db, checkout.id);
        return { checkout: checkoutOut(syncCheckout(db, checkout.id)), orders: orders.map((o) => orderOut(db, o)) };
      }
      db.update(CHECKOUTS, checkout.id, { providerPaymentId: `pay_demo_${checkout.id}` });
      for (const o of pending) markPaid(db, db.findById(ORDERS, o.id), { paymentId: `pay_demo_${checkout.id}` });
      const orders = checkoutOrders(db, checkout.id);
      return { checkout: checkoutOut(syncCheckout(db, checkout.id)), orders: orders.map((o) => orderOut(db, o)), enrollments: enrollmentsFor(db, orders) };
    }
    return { checkout: checkoutOut(db.findById(CHECKOUTS, checkout.id)), orders: checkoutOrders(db, checkout.id).filter((o) => o.status !== "CANCELLED").map((o) => orderOut(db, o)) };
  },

  /* ── checkouts ── */
  "POST /api/checkouts/:id/razorpay/verify": ({ params, db, user }) => {
    requireUser(user);
    const c = ownCheckout(db, user, params.id);
    if (c.status === "PAID") {
      const orders = checkoutOrders(db, c.id);
      return { checkout: checkoutOut(c), orders: orders.map((o) => orderOut(db, o)), enrollments: enrollmentsFor(db, orders) };
    }
    throw httpError(400, "Online payment is not available in the demo.");
  },

  "POST /api/checkouts/:id/offline-reference": ({ params, body, db, user }) => {
    requireUser(user);
    const c = ownCheckout(db, user, params.id);
    const reference = String(body?.reference || "").trim();
    if (reference.length < 4) throw httpError(400, "reference: Enter the UTR or reference number.");
    if (c.provider !== "OFFLINE") throw httpError(400, "This checkout is not an offline payment.");
    if (c.status !== "PENDING") throw httpError(409, `This checkout is ${String(c.status).toLowerCase()}.`);
    const pending = checkoutOrders(db, c.id).filter((o) => o.status === "PENDING");
    const first = !c.offlineReference && !pending.some((o) => o.offlineReference);
    const ref = reference.slice(0, 80);
    for (const o of pending) db.update(ORDERS, o.id, { offlineReference: ref });
    const updated = db.update(CHECKOUTS, c.id, { offlineReference: ref, updatedAt: now() });
    if (first && pending.length) {
      const student = db.findById("users", c.userId);
      const titles = pending.map((o) => db.findById("courses", o.courseId)?.title).filter(Boolean);
      notifyTeam(db, {
        title: "Offline payment to verify",
        body: `${rupees(c.totalINR)} · ${student?.name || "A student"} · ${titles.join(", ")} · ref ${ref}`,
        link: `/admin/payments?order=${pending[0].id}`,
      });
    }
    return checkoutOut(updated);
  },

  "GET /api/checkouts/:id": ({ params, db, user }) => {
    requireUser(user);
    const c = ownCheckout(db, user, params.id, { staffOk: true });
    const staff = ["ADMIN", "FINANCE"].includes(user.role);
    return { checkout: checkoutOut(c), orders: checkoutOrders(db, c.id).filter((o) => o.status !== "CANCELLED").map((o) => orderOut(db, o, { withUser: staff })) };
  },

  /* ── admin batches ── */
  "GET /api/admin/courses/:id/batches": ({ params, db, user }) => {
    requireRole(user, "ADMIN");
    const course = findCourse(db, params.id);
    if (!course) throw httpError(404, "Course not found.");
    return courseBatches(db, course.id, { all: true });
  },

  "POST /api/admin/courses/:id/batches": ({ params, body, db, user }) => {
    requireRole(user, "ADMIN");
    const course = findCourse(db, params.id);
    if (!course) throw httpError(404, "Course not found.");
    const fields = batchPatch(body || {});
    const batch = db.insert(BATCHES, { id: uid("bat"), courseId: course.id, ...fields, createdAt: now(), updatedAt: now() });
    demoAudit(db, user, { action: "batch.create", entity: "CourseBatch", entityId: batch.id, after: batchAuditView(batch) });
    return batchOut(db, batch);
  },

  "PUT /api/admin/batches/:id": ({ params, body, db, user }) => {
    requireRole(user, "ADMIN");
    const existing = db.findById(BATCHES, params.id);
    if (!existing) throw httpError(404, "Batch not found.");
    const fields = batchPatch(body || {}, existing);
    if (fields.seats !== undefined) {
      const taken = seatsTakenFor(db, existing.id);
      if (fields.seats < taken) throw httpError(409, `This batch already has ${taken} paid seat${taken === 1 ? "" : "s"}. Seats can't go below that.`);
    }
    const updated = db.update(BATCHES, existing.id, { ...fields, updatedAt: now() });
    demoAudit(db, user, { action: "batch.update", entity: "CourseBatch", entityId: existing.id, before: batchAuditView(existing), after: batchAuditView(updated) });
    return batchOut(db, updated);
  },

  "DELETE /api/admin/batches/:id": ({ params, db, user }) => {
    requireRole(user, "ADMIN");
    const b = db.findById(BATCHES, params.id);
    if (!b) throw httpError(404, "Batch not found.");
    if (db.find(ORDERS, (o) => o.batchId === b.id)) throw httpError(409, "This batch has orders. Cancel it instead.");
    for (const line of db.filter(CART, (i) => i.batchId === b.id)) db.remove(CART, line.id);
    db.remove(BATCHES, b.id);
    demoAudit(db, user, { action: "batch.delete", entity: "CourseBatch", entityId: b.id, before: batchAuditView(b) });
    return { ok: true };
  },

  "GET /api/admin/batches/:id/students": ({ params, db, user }) => {
    requireRole(user, "ADMIN");
    const b = db.findById(BATCHES, params.id);
    if (!b) throw httpError(404, "Batch not found.");
    return db
      .filter(ORDERS, (o) => o.batchId === b.id && o.status === "PAID")
      .sort((a, b2) => ts(a.paidAt) - ts(b2.paidAt))
      .map((o) => {
        const u = db.findById("users", o.userId);
        const e = findEnrollment(db, o.userId, o.courseId);
        return {
          user: u ? { id: u.id, name: u.name, email: u.email, username: u.username } : null,
          order: { id: o.id, receiptNo: o.receiptNo ?? null, totalINR: o.totalINR, paidAt: o.paidAt ?? null },
          enrolledAt: e?.startedAt ?? o.paidAt ?? null,
        };
      });
  },

  /* ── finance summary ── */
  "GET /api/admin/payments/summary": ({ query, db, user }) => {
    requireRole(user, "FINANCE");
    const paid = db.filter(ORDERS, (o) => o.status === "PAID");
    const at = (o) => ts(o.paidAt || o.createdAt);
    const nowMs = Date.now();
    const d = new Date();
    const startOfDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const startOfMonth = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    const from = query.from ? ts(query.from) : null;
    const to = query.to ? ts(query.to) : null;
    const inRange = paid.filter((o) => (from == null || Number.isNaN(from) || at(o) >= from) && (to == null || Number.isNaN(to) || at(o) <= to));

    const byCourse = new Map();
    const byBatch = new Map();
    for (const o of inRange) {
      const course = db.findById("courses", o.courseId);
      const c = byCourse.get(o.courseId) || { courseId: o.courseId, title: course?.title || "Deleted course", count: 0, totalINR: 0 };
      c.count += 1;
      c.totalINR += netINR(o);
      byCourse.set(o.courseId, c);
      if (o.batchId) {
        const b = db.findById(BATCHES, o.batchId);
        const row = byBatch.get(o.batchId) || {
          batchId: o.batchId,
          name: b?.name || "Deleted batch",
          courseTitle: course?.title || "Deleted course",
          count: 0,
          totalINR: 0,
          seats: Number(b?.seats) || 0,
          seatsTaken: seatsTakenFor(db, o.batchId),
        };
        row.count += 1;
        row.totalINR += netINR(o);
        byBatch.set(o.batchId, row);
      }
    }
    const desc = (a, b) => b.totalINR - a.totalINR || b.count - a.count;
    return {
      today: bucket(paid.filter((o) => at(o) >= startOfDay)),
      last7Days: bucket(paid.filter((o) => at(o) >= nowMs - 7 * 86400000)),
      thisMonth: bucket(paid.filter((o) => at(o) >= startOfMonth)),
      allTime: bucket(paid),
      byCourse: [...byCourse.values()].sort(desc),
      byBatch: [...byBatch.values()].sort(desc),
    };
  },
};

