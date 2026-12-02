/**
 * Demo-engine batch rules (Learn & Earn launch, API_CONTRACT.md "Batches, cart & payment alerts").
 * Pure helpers shared by payments.js, cart.js and learning.js — no route table here, no imports from other handlers
 * (keeps the module graph free of cycles).
 *
 * Seat math: seatsTaken = PAID orders with that batchId (a full refund flips the order to REFUNDED, freeing the seat).
 */
import { notify } from "../points";

export const BATCHES = "batches";
export const BATCH_STATUSES = ["OPEN", "CLOSED", "CANCELLED"];

const ts = (d) => (d ? new Date(d).getTime() : 0);
export const fmtDate = (d) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** PAID orders holding a seat in this batch (optionally ignoring one order, e.g. the one being paid). */
export const seatsTakenFor = (db, batchId, exceptOrderId = null) =>
  db.filter("courseOrders", (o) => o.batchId === batchId && o.status === "PAID" && o.id !== exceptOrderId).length;

/** Derived display status: CANCELLED | CLOSED | FULL | STARTED | OPEN. */
export function batchDisplayStatus(batch, seatsTaken, at = Date.now()) {
  if (batch.status === "CANCELLED") return "CANCELLED";
  if (batch.status === "CLOSED") return "CLOSED";
  if (batch.endDate && ts(batch.endDate) < at) return "CLOSED";
  if (seatsTaken >= (batch.seats || 0)) return "FULL";
  if (batch.startDate && ts(batch.startDate) <= at) return "STARTED";
  return "OPEN";
}

/** CourseBatch response with derived fields. */
export function batchOut(db, b) {
  const seatsTaken = seatsTakenFor(db, b.id);
  const seats = Number(b.seats) || 0;
  return {
    id: b.id,
    courseId: b.courseId,
    name: b.name,
    startDate: b.startDate,
    endDate: b.endDate ?? null,
    seats,
    status: b.status || "OPEN",
    createdAt: b.createdAt ?? null,
    updatedAt: b.updatedAt ?? b.createdAt ?? null,
    seatsTaken,
    seatsLeft: Math.max(0, seats - seatsTaken),
    isFull: seatsTaken >= seats,
    displayStatus: batchDisplayStatus(b, seatsTaken),
  };
}

export const batchRef = (b) => (b ? { id: b.id, name: b.name, startDate: b.startDate } : null);

const byStart = (a, b) => ts(a.startDate) - ts(b.startDate) || String(a.name).localeCompare(String(b.name));

/** Batches of a course with derived fields. Public lists hide CANCELLED; admin lists pass { all: true }. */
export function courseBatches(db, courseId, { all = false } = {}) {
  return db
    .filter(BATCHES, (b) => b.courseId === courseId && (all || b.status !== "CANCELLED"))
    .sort(byStart)
    .map((b) => batchOut(db, b));
}

/** The course has batches a student could pick (status OPEN) → checkout must name one. */
export const courseHasOpenBatches = (db, courseId) => db.filter(BATCHES, (b) => b.courseId === courseId && (b.status || "OPEN") === "OPEN").length > 0;

/** Why this batch can't be added / paid right now (message), or null. */
export function batchProblem(db, batch, { exceptOrderId = null } = {}) {
  if (!batch) return "This batch no longer exists. Pick another batch.";
  if (batch.status === "CANCELLED") return `${batch.name} was cancelled. Pick another batch.`;
  if (batch.status === "CLOSED") return `${batch.name} is closed. Pick another batch.`;
  if (batch.endDate && ts(batch.endDate) < Date.now()) return `${batch.name} has ended. Pick another batch.`;
  if (seatsTakenFor(db, batch.id, exceptOrderId) >= (Number(batch.seats) || 0)) return `${batch.name} is full. Pick another batch.`;
  return null;
}

/** Every ADMIN and FINANCE user who isn't suspended gets this in-app notification. */
export function notifyTeam(db, payload) {
  const team = db.filter("users", (u) => ["ADMIN", "FINANCE"].includes(u.role) && u.status !== "SUSPENDED");
  for (const u of team) notify(db, u.id, { type: "SYSTEM", link: "/admin/payments", ...payload });
}
