/**
 * Batch display rules (CourseBatch from the contract: { id, name, startDate, endDate, seats, status, seatsTaken, seatsLeft,
 * isFull, displayStatus: OPEN|FULL|CLOSED|CANCELLED|STARTED }). STARTED stays payable until endDate unless CLOSED.
 */
import { formatDate } from "@/lib/utils";

export const LOW_SEATS = 5;

export function batchStatus(batch) {
  if (!batch) return "CLOSED";
  if (batch.displayStatus) return batch.displayStatus;
  if (batch.status === "CANCELLED" || batch.status === "CLOSED") return batch.status;
  if (batch.isFull || batch.seatsLeft === 0) return "FULL";
  if (batch.startDate && new Date(batch.startDate) < new Date()) return "STARTED";
  return "OPEN";
}

/** Can this batch be added to the cart / paid for? */
export function batchAvailable(batch) {
  const s = batchStatus(batch);
  if (s === "OPEN") return true;
  if (s === "STARTED") return !batch.endDate || new Date(batch.endDate) > new Date();
  return false;
}

/** { label, tone } for a small badge, or null when nothing needs saying. */
export function batchBadge(batch) {
  const s = batchStatus(batch);
  if (s === "FULL") return { label: "Full", tone: "neutral" };
  if (s === "CLOSED" || s === "CANCELLED") return { label: "Closed", tone: "neutral" };
  if (s === "STARTED" && !batchAvailable(batch)) return { label: "Closed", tone: "neutral" };
  if (batch.seatsLeft != null && batch.seatsLeft <= LOW_SEATS) return { label: `Only ${batch.seatsLeft} ${batch.seatsLeft === 1 ? "seat" : "seats"} left`, tone: "warning" };
  if (s === "STARTED") return { label: "Started", tone: "sky" };
  return null;
}

export const batchDate = (d) => formatDate(d, { day: "numeric", month: "short", year: "numeric" });

/** "Starts 5 Jan 2027" / "Started 5 Jan 2027". */
export function batchStartLabel(batch) {
  if (!batch?.startDate) return "";
  return `${new Date(batch.startDate) < new Date() ? "Started" : "Starts"} ${batchDate(batch.startDate)}`;
}

export function seatsLabel(batch) {
  if (batch?.seatsLeft == null) return "";
  return `${batch.seatsLeft} of ${batch.seats} ${batch.seats === 1 ? "seat" : "seats"} left`;
}

/** First batch a student can still join (course.nextBatch from a list, else the earliest open one in course.batches). */
export function nextOpenBatch(course) {
  if (course?.nextBatch) return course.nextBatch;
  return (course?.batches || []).filter(batchAvailable).sort((a, b) => new Date(a.startDate) - new Date(b.startDate))[0] || null;
}
