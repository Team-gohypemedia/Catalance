/**
 * Learn & Earn launch (Dec 2026) seed: dated batches for the 20 Catalance service courses, the paid seats in them,
 * and the (empty) cart collections. Collections: batches, cartItems, cartCheckouts, plus additions to courseOrders,
 * enrollments, consentRecords and notifications. Course content: ./service-courses/*.js, built in ./learning.js.
 *
 * Batches (CourseBatch): `b_<slug>_1` starts ~2 weeks out, `b_<slug>_2` ~6 weeks out, 30 seats, OPEN. The two courses the demo
 * student is in also have a running pilot batch `b_<slug>_0` that started 6 days ago. Names follow the start month
 * ("December 2026 batch"), so they stay true as the relative dates move.
 * Testing: b_seo-rank-local-businesses_1 has 28/30 seats paid (2 left); b_whatsapp-chatbot-business_1 is full (30/30).
 * Seats taken = PAID courseOrders with that batchId (checkoutId null here) + matching enrollments with batchId.
 */
import { seeded } from "../utils";
import core from "./core";
import learning, { enrollment, STUDENT_SERVICE_PLAN } from "./learning";

const DAY = 86400000;
const SEATS = 30;
const PRICE = 1999;
const GST = 18;
const YEAR = new Date().getFullYear();
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** ISO date `days` from today at 10:00 IST (04:30 UTC). */
function at(days) {
  const d = new Date(Date.now() + days * DAY);
  d.setUTCHours(4, 30, 0, 0);
  return d.toISOString();
}
const monthName = (iso) => {
  const d = new Date(iso);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
const ago = (days, hour = 0) => new Date(Date.now() - days * DAY - hour * 3600000).toISOString();

const rand = seeded(1999);
const usersById = Object.fromEntries(core.users.map((u) => [u.id, u]));
const students = core.users.filter((u) => /^s_\d+$/.test(u.id)).map((u) => u.id);
const serviceCourses = learning.courses.filter((c) => c.serviceKey);
const studentSlugs = new Set(STUDENT_SERVICE_PLAN.map(([slug]) => slug));

/* ───────────────────────── batches ───────────────────────── */
const PILOT_START = -6;
const FIRST_START = 14;
const SECOND_START = 42;

function batch(course, n, startDays) {
  const startDate = at(startDays);
  return {
    id: `b_${course.slug}_${n}`,
    courseId: course.id,
    name: n === 0 ? `${monthName(startDate)} pilot batch` : `${monthName(startDate)} batch`,
    startDate,
    endDate: at(startDays + (course.durationDays || 21)),
    seats: SEATS,
    status: "OPEN",
    createdAt: ago(n === 0 ? 20 : 12),
    updatedAt: ago(n === 0 ? 6 : 3),
  };
}

const batches = [];
for (const course of serviceCourses) {
  if (studentSlugs.has(course.slug)) batches.push(batch(course, 0, PILOT_START));
  batches.push(batch(course, 1, FIRST_START), batch(course, 2, SECOND_START));
}

/* ───────────────────────── paid seats ───────────────────────── */
// seats paid per batch; everything not listed gets a small random number
const SEAT_PLAN = {
  "b_seo-rank-local-businesses_1": 28, // "2 seats left"
  "b_whatsapp-chatbot-business_1": 30, // FULL
  "b_ai-automation-business-workflows_0": 9, // + u_student
  "b_software-development-saas_0": 7, // + u_student
};

const money = () => {
  const gstINR = Math.round((PRICE * GST) / 100);
  return { amountINR: PRICE, gstPercent: GST, gstINR, totalINR: PRICE + gstINR, currency: "INR" };
};
const orderBase = {
  offlineReference: null,
  providerOrderId: null,
  providerPaymentId: null,
  verifiedById: null,
  refundINR: null,
  refunds: [],
  refundReason: null,
  refundedAt: null,
  refundedById: null,
  failureReason: null,
  checkoutId: null,
  termsVersion: "2026-11-01",
};

const courseOrders = [];
const enrollments = [];
let receiptN = 300;

function paidSeat(userId, course, b, paidDaysAgo, { progress = 0, provider } = {}) {
  receiptN += 1;
  const paidAt = ago(paidDaysAgo, Math.floor(rand() * 9));
  const ref = `SVC${String(receiptN).padStart(6, "0")}`;
  const offline = provider === "OFFLINE";
  courseOrders.push({
    ...orderBase,
    ...money(),
    id: `ord_${b.id}_${userId}`,
    userId,
    courseId: course.id,
    batchId: b.id,
    status: "PAID",
    provider: offline ? "OFFLINE" : "RAZORPAY",
    providerOrderId: offline ? null : `order_${ref}`,
    providerPaymentId: offline ? null : `pay_${ref}`,
    offlineReference: offline ? `UTR ${String(400000000000 + receiptN * 7919)}` : null,
    verifiedById: offline ? "u_finance" : null,
    receiptNo: `CC-${YEAR}-${String(receiptN).padStart(6, "0")}`,
    paidAt,
    createdAt: paidAt,
  });
  const e = enrollment(userId, course, progress, { started: paidDaysAgo });
  enrollments.push({ ...e, id: `en_${userId}_${course.slug}`, batchId: b.id, startedAt: paidAt, createdAt: paidAt, updatedAt: progress ? ago(Math.floor(rand() * 3)) : paidAt });
}

for (const course of serviceCourses) {
  // a shuffled pool of students per course: one enrolment per student per course
  const pool = [...students];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  for (const b of batches.filter((x) => x.courseId === course.id)) {
    const n = b.id.endsWith("_0") ? 0 : b.id.endsWith("_1") ? 1 : 2;
    const count = SEAT_PLAN[b.id] ?? (n === 1 ? 3 + Math.floor(rand() * 10) : Math.floor(rand() * 5));
    for (let k = 0; k < count && pool.length; k++) {
      const userId = pool.shift();
      const paidDaysAgo = n === 0 ? 8 + Math.floor(rand() * 3) : 1 + Math.floor(rand() * 10);
      paidSeat(userId, course, b, paidDaysAgo, {
        progress: n === 0 ? 20 + Math.floor(rand() * 40) : 0,
        provider: rand() < 0.15 ? "OFFLINE" : "RAZORPAY",
      });
    }
  }
}

/* the demo student: paid for the two pilot batches (enrolments with progress are in ./learning.js) */
const consentRecords = [];
const notifications = [];
STUDENT_SERVICE_PLAN.forEach(([slug, , { started }], i) => {
  const course = serviceCourses.find((c) => c.slug === slug);
  if (!course) return;
  const b = batches.find((x) => x.id === `b_${slug}_0`);
  receiptN += 1;
  const paidAt = ago(started, 2);
  const ref = `AARAV${i + 1}${String(receiptN).padStart(4, "0")}`;
  courseOrders.push({
    ...orderBase,
    ...money(),
    id: `ord_svc_aarav_${i + 1}`,
    userId: "u_student",
    courseId: course.id,
    batchId: b.id,
    status: "PAID",
    provider: "RAZORPAY",
    providerOrderId: `order_${ref}`,
    providerPaymentId: `pay_${ref}`,
    receiptNo: `CC-${YEAR}-${String(receiptN).padStart(6, "0")}`,
    paidAt,
    createdAt: paidAt,
  });
  ["TERMS", "PRIVACY", "REFUND"].forEach((purpose) =>
    consentRecords.push({ id: `cr_svc_${i + 1}_${purpose.toLowerCase()}`, userId: "u_student", purpose, policyVersion: "2026-11-01", context: `enrol:${course.id}`, ip: null, userAgent: "demo", acceptedAt: paidAt, withdrawnAt: null }),
  );
  notifications.push({
    id: `n_svc_in_${i + 1}`,
    userId: "u_student",
    type: "COURSE",
    title: `You're in: ${course.title}`,
    body: `${b.name} is under way. Your lessons are open, and the final project unlocks as you go.`,
    link: `/app/courses/${course.id}`,
    read: i > 0,
    createdAt: paidAt,
  });
});

/* team payment alerts (ADMIN + FINANCE) for the latest few seat payments */
const latest = [...courseOrders].sort((a, b) => (a.paidAt < b.paidAt ? 1 : -1)).slice(0, 4);
latest.forEach((o, i) => {
  const course = serviceCourses.find((c) => c.id === o.courseId);
  const b = batches.find((x) => x.id === o.batchId);
  const name = usersById[o.userId]?.name || "Student";
  for (const staff of ["u_admin", "u_finance"]) {
    notifications.push({
      id: `n_svc_pay_${staff}_${i + 1}`,
      userId: staff,
      type: "SYSTEM",
      title: "Payment received",
      body: `₹${o.totalINR.toLocaleString("en-IN")} · ${name} · ${course.title} · ${b.name} · ${o.receiptNo}`,
      link: `/admin/payments?order=${o.id}`,
      read: i > 1,
      createdAt: o.paidAt,
    });
  }
});

/* course cards show real seat counts */
for (const course of serviceCourses) {
  course.studentsCount = enrollments.filter((e) => e.courseId === course.id).length + learning.enrollments.filter((e) => e.courseId === course.id).length;
}

export default { batches, cartItems: [], cartCheckouts: [], courseOrders, enrollments, consentRecords, notifications };
