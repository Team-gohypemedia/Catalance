import { prisma } from "../lib/prisma.js";
import { httpError } from "../lib/errors.js";

/**
 * Course batches (API_CONTRACT.md "Batches, cart & payment alerts — Learn & Earn launch").
 * A batch is a dated intake with `seats`. Seat math: PAID orders with that batchId (a fully refunded order is REFUNDED,
 * so it no longer counts and its seat is free again). FULL / STARTED are derived, never stored.
 * The web demo engine mirrors these rules — keep both in sync.
 */

export const BATCH_STATUSES = ["OPEN", "CLOSED", "CANCELLED"];

const t = (d) => (d ? new Date(d).getTime() : null);

/** batchId → seats taken (PAID orders), for the given batch ids. */
export async function seatsTakenMap(batchIds, tx = prisma) {
  const ids = [...new Set(batchIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const rows = await tx.courseOrder.groupBy({ by: ["batchId"], where: { batchId: { in: ids }, status: "PAID" }, _count: { _all: true } });
  return new Map(rows.map((r) => [r.batchId, r._count._all]));
}

export const seatsTaken = async (batchId, tx = prisma) => (await seatsTakenMap([batchId], tx)).get(batchId) || 0;

/** Has the batch ended (endDate passed)? Ended batches can't be paid for. */
const ended = (b, now) => b.endDate && t(b.endDate) < now;

/** OPEN | FULL | CLOSED | CANCELLED | STARTED */
export function displayStatus(b, taken, now = Date.now()) {
  if (b.status === "CANCELLED") return "CANCELLED";
  if (b.status === "CLOSED" || ended(b, now)) return "CLOSED";
  if (taken >= b.seats) return "FULL";
  if (t(b.startDate) <= now) return "STARTED";
  return "OPEN";
}

/** Why this batch can't take a new student right now ({ status, message }), or null. */
export function batchBlock(b, taken, now = Date.now()) {
  if (!b) return { status: 404, message: "Batch not found." };
  const s = displayStatus(b, taken, now);
  if (s === "CANCELLED") return { status: 409, message: `${b.name} was cancelled. Pick another batch.` };
  if (s === "CLOSED") return { status: 409, message: `${b.name} is closed. Pick another batch.` };
  if (s === "FULL") return { status: 409, message: `${b.name} is full. Pick another batch.` };
  return null;
}

/** CourseBatch with derived seat fields. */
export function batchOut(b, taken = 0, now = Date.now()) {
  if (!b) return null;
  return {
    id: b.id,
    courseId: b.courseId,
    name: b.name,
    startDate: b.startDate,
    endDate: b.endDate ?? null,
    seats: b.seats,
    status: b.status,
    seatsTaken: taken,
    seatsLeft: Math.max(0, b.seats - taken),
    isFull: taken >= b.seats,
    displayStatus: displayStatus(b, taken, now),
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
  };
}

/** courseId → the earliest batch a student can still join (OPEN or STARTED, not full), with derived fields; for course lists. */
export async function nextBatchMap(courseIds, tx = prisma) {
  const ids = [...new Set(courseIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const rows = await tx.courseBatch.findMany({
    where: { courseId: { in: ids }, status: "OPEN" },
    orderBy: [{ startDate: "asc" }, { createdAt: "asc" }],
  });
  const taken = await seatsTakenMap(rows.map((b) => b.id), tx);
  const now = Date.now();
  const out = new Map();
  for (const b of rows) {
    if (out.has(b.courseId)) continue;
    const view = batchOut(b, taken.get(b.id) || 0, now);
    if (view.displayStatus === "OPEN" || view.displayStatus === "STARTED") out.set(b.courseId, view);
  }
  return out;
}

/** Small ref used on orders, receipts and enrolments. */
export const batchRef = (b) => (b ? { id: b.id, name: b.name, startDate: b.startDate, endDate: b.endDate ?? null } : null);

/** Batches of a course with derived fields, ordered by start date. Public lists leave out CANCELLED. */
export async function listBatches(courseId, { includeCancelled = false, tx = prisma } = {}) {
  const rows = await tx.courseBatch.findMany({
    where: { courseId, ...(includeCancelled ? {} : { status: { not: "CANCELLED" } }) },
    orderBy: [{ startDate: "asc" }, { createdAt: "asc" }],
  });
  const taken = await seatsTakenMap(rows.map((b) => b.id), tx);
  const now = Date.now();
  return rows.map((b) => batchOut(b, taken.get(b.id) || 0, now));
}

/** Does the course have any batch that is still OPEN (status)? Then paying for it needs a batchId. */
export const hasOpenBatches = async (courseId, tx = prisma) => (await tx.courseBatch.count({ where: { courseId, status: "OPEN" } })) > 0;

/** Load a batch of this course and make sure it can take a student; throws 404/409 with the reason. */
export async function assertBatchPayable(courseId, batchId, tx = prisma) {
  const batch = await tx.courseBatch.findUnique({ where: { id: batchId } });
  if (!batch || batch.courseId !== courseId) throw httpError(404, "Batch not found.");
  const block = batchBlock(batch, await seatsTaken(batch.id, tx));
  if (block) throw httpError(block.status, block.message);
  return batch;
}
