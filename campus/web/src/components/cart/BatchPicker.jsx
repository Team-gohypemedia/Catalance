/**
 * Batch picker for the course page: a radio list of dated intakes with seats left.
 * <BatchPicker batches={course.batches} value={batchId} onChange={setBatchId} />
 * Full, closed and cancelled batches show but can't be picked.
 */
import { CalendarDays, Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/primitives";
import { batchAvailable, batchBadge, batchDate, batchStartLabel, seatsLabel } from "./batch";

export function BatchPicker({ batches = [], value, onChange, disabled = false, inCartBatchId = null, className }) {
  const list = batches.filter((b) => b.status !== "CANCELLED" && b.displayStatus !== "CANCELLED");
  if (!list.length) return <p className="rounded-xl bg-surface-2/60 px-3.5 py-3 text-sm text-muted">No batches are scheduled yet. Check back soon.</p>;
  return (
    <div role="radiogroup" aria-label="Choose a batch" className={cn("grid gap-2", className)}>
      {list.map((b) => {
        const ok = batchAvailable(b);
        const on = value === b.id;
        const badge = batchBadge(b);
        return (
          <button
            key={b.id}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled || !ok}
            onClick={() => onChange?.(b.id)}
            className={cn(
              "flex w-full cursor-pointer items-start gap-3 rounded-xl border bg-surface p-3.5 text-left transition-colors focus-visible:ring-4 focus-visible:ring-[var(--ring)] focus-visible:outline-none disabled:cursor-not-allowed",
              on ? "border-primary ring-1 ring-primary" : "border-line hover:border-line-strong",
              !ok && "opacity-60 hover:border-line",
            )}
          >
            <span className={cn("mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full border", on ? "border-primary bg-primary text-primary-fg" : "border-line-strong")} aria-hidden="true">
              {on && <Check className="size-3" strokeWidth={3} />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-sm font-medium">{b.name}</span>
                {badge && <Badge tone={badge.tone}>{badge.label}</Badge>}
                {inCartBatchId === b.id && <span className="text-xs text-primary">In your cart</span>}
              </span>
              <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
                <span className="inline-flex items-center gap-1">
                  <CalendarDays className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                  {batchStartLabel(b)}
                  {b.endDate ? ` · ends ${batchDate(b.endDate)}` : ""}
                </span>
                {ok && seatsLabel(b) && <span>{seatsLabel(b)}</span>}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

export default BatchPicker;
