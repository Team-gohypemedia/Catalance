/**
 * Seats-left meter for a batch (real numbers from the API: seats, seatsLeft).
 * <SeatsBar batch={batch} /> → "12 of 30 seats left" + a filled bar. Renders nothing without seat data.
 */
import { cn } from "@/lib/utils";
import { LOW_SEATS } from "@/components/cart/batch";

export function SeatsBar({ batch, className, compact = false }) {
  const seats = Number(batch?.seats) || 0;
  if (!seats || batch?.seatsLeft == null) return null;
  const left = Math.max(0, batch.seatsLeft);
  const filled = Math.round(((seats - left) / seats) * 100);
  const low = left > 0 && left <= LOW_SEATS;
  return (
    <div className={className}>
      {!compact && (
        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
          <span className={cn("font-semibold tabular-nums", low ? "text-danger" : left === 0 ? "text-muted" : "text-fg")}>
            {left === 0 ? "No seats left" : `${left} of ${seats} ${seats === 1 ? "seat" : "seats"} left`}
          </span>
          <span className="text-subtle tabular-nums">{filled}% booked</span>
        </div>
      )}
      <div className="h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
        <div className={cn("h-full rounded-full transition-[width] duration-500", low ? "bg-danger" : left === 0 ? "bg-subtle" : "bg-primary")} style={{ width: `${Math.max(4, filled)}%` }} />
      </div>
    </div>
  );
}

export default SeatsBar;
