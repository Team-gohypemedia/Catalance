import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { validate } from "../lib/validate.js";
import { httpError } from "../lib/errors.js";
import { requireAuth, requireRole, optionalAuth } from "../lib/auth.js";
import { audit } from "../lib/audit.js";
import { LISTED_COURSE_STATUSES } from "../lib/catalog.js";
import { getCourse } from "../services/courses.js";
import { BATCH_STATUSES, batchOut, listBatches, seatsTaken } from "../services/batches.js";

// Learn & Earn launch: course batches (dated intakes with seats). See API_CONTRACT.md "Batches, cart & payment alerts".
const router = Router();
// 🛡 ADMIN. /api/admin/* also passes the admin.js guard first; the explicit check keeps these safe if routers move.
const adminOnly = [requireAuth, requireRole("ADMIN")];

/* ───────────── public ───────────── */

router.get("/api/courses/:id/batches", optionalAuth, async (req, res) => {
  const course = await getCourse(req.params.id, { detail: false });
  const isStaff = req.user && (req.user.role === "ADMIN" || req.user.id === course.mentorId);
  if (!LISTED_COURSE_STATUSES.includes(course.status) && !isStaff) throw httpError(404, "Course not found.");
  res.json(await listBatches(course.id));
});

/* ───────────── admin ───────────── */

const zDate = z.coerce.date({ errorMap: () => ({ message: "Enter a valid date." }) });
const batchFields = z.object({
  name: z.string().trim().min(2, "Give the batch a name, e.g. \"January 2027\".").max(120),
  startDate: zDate,
  endDate: z.union([z.null(), z.literal(""), zDate]).transform((v) => v || null),
  seats: z.coerce.number().int().min(1, "A batch needs at least 1 seat.").max(100000),
  status: z.enum(BATCH_STATUSES),
});
const createSchema = batchFields.partial({ endDate: true, status: true });
const updateSchema = batchFields.partial();

const AUDIT_KEYS = ["courseId", "name", "startDate", "endDate", "seats", "status"];
const auditView = (b) => Object.fromEntries(AUDIT_KEYS.map((k) => [k, b?.[k] ?? null]));

function checkDates(startDate, endDate) {
  if (startDate && endDate && new Date(endDate) < new Date(startDate)) throw httpError(400, "The batch must end after it starts.");
}

async function loadBatch(id) {
  const b = await prisma.courseBatch.findUnique({ where: { id } });
  if (!b) throw httpError(404, "Batch not found.");
  return b;
}

router.get("/api/admin/courses/:id/batches", ...adminOnly, async (req, res) => {
  const course = await getCourse(req.params.id, { detail: false });
  res.json(await listBatches(course.id, { includeCancelled: true }));
});

router.post("/api/admin/courses/:id/batches", ...adminOnly, validate({ body: createSchema }), async (req, res) => {
  const course = await getCourse(req.params.id, { detail: false });
  const { name, startDate, endDate = null, seats, status = "OPEN" } = req.body;
  checkDates(startDate, endDate);
  const created = await prisma.$transaction(async (tx) => {
    const b = await tx.courseBatch.create({ data: { courseId: course.id, name, startDate, endDate, seats, status } });
    await audit(req, { action: "batch.create", entity: "CourseBatch", entityId: b.id, after: auditView(b) }, tx);
    return b;
  });
  res.status(201).json(batchOut(created, 0));
});

router.put("/api/admin/batches/:id", ...adminOnly, validate({ body: updateSchema }), async (req, res) => {
  const existing = await loadBatch(req.params.id);
  const patch = Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined));
  checkDates(patch.startDate ?? existing.startDate, "endDate" in patch ? patch.endDate : existing.endDate);
  const taken = await seatsTaken(existing.id);
  if (patch.seats !== undefined && patch.seats < taken) {
    throw httpError(409, `${taken} students have already paid for this batch, so it needs at least ${taken} seats.`);
  }
  const updated = await prisma.$transaction(async (tx) => {
    const b = await tx.courseBatch.update({ where: { id: existing.id }, data: patch });
    const statusChanged = existing.status !== b.status;
    await audit(req, { action: "batch.update", entity: "CourseBatch", entityId: b.id, before: auditView(existing), after: auditView(b), reason: statusChanged ? `status ${existing.status} → ${b.status}` : null }, tx);
    return b;
  });
  res.json(batchOut(updated, taken));
});

router.delete("/api/admin/batches/:id", ...adminOnly, async (req, res) => {
  const existing = await loadBatch(req.params.id);
  const orders = await prisma.courseOrder.count({ where: { batchId: existing.id, status: { not: "CANCELLED" } } });
  if (orders) throw httpError(409, "This batch has orders. Cancel it instead of deleting it.");
  await prisma.$transaction(async (tx) => {
    await tx.cartItem.deleteMany({ where: { batchId: existing.id } });
    await tx.courseBatch.delete({ where: { id: existing.id } });
    await audit(req, { action: "batch.delete", entity: "CourseBatch", entityId: existing.id, before: auditView(existing) }, tx);
  });
  res.json({ ok: true });
});

// Roster: students holding a seat (PAID orders for the batch).
router.get("/api/admin/batches/:id/students", ...adminOnly, async (req, res) => {
  const batch = await loadBatch(req.params.id);
  const orders = await prisma.courseOrder.findMany({
    where: { batchId: batch.id, status: "PAID" },
    include: { user: { select: { id: true, name: true, email: true, username: true } } },
    orderBy: { paidAt: "asc" },
  });
  const enrollments = orders.length
    ? await prisma.enrollment.findMany({ where: { courseId: batch.courseId, userId: { in: orders.map((o) => o.userId) } }, select: { userId: true, startedAt: true } })
    : [];
  const enrolledAt = new Map(enrollments.map((e) => [e.userId, e.startedAt]));
  res.json(
    orders.map((o) => ({
      user: o.user ? { id: o.user.id, name: o.user.name, email: o.user.email, username: o.user.username ?? null } : null,
      order: { id: o.id, receiptNo: o.receiptNo ?? null, totalINR: o.totalINR, paidAt: o.paidAt ?? null },
      enrolledAt: enrolledAt.get(o.userId) ?? null,
    })),
  );
});

export default router;
