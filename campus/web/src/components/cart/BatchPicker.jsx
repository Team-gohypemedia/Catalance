/**
 * Batch picker for the course page: plain, tappable radio cards for each dated intake with dates and a seats-left bar.
 * <BatchPicker batches={course.batches} value={batchId} onChange={setBatchId} />
 * Full, closed and cancelled batches show but can't be picked.
 */
import { ShoppingBag } from "lucide-react";
import { cn } from "@/lib/utils";
import { SeatsBar } from "@/components/course/SeatsBar";
import { batchAvailable, batchBadge, batchDate, batchStartLabel, batchStatus } from "./batch";

const daysBetween = (a, b) => Math.max(1, Math.round((new Date(b) - new Date(a)) / 86_400_000));

export function BatchPicker({ batches = [], value, onChange, disabled = false, inCartBatchId = null, className }) {
  const list = batches.filter((b) => b.status !== "CANCELLED" && b.displayStatus !== "CANCELLED");
  if (!list.length)
    return <p className="rounded-lg border border-dashed border-line-strong bg-surface-2/60 px-4 py-3.5 text-sm text-muted">No batches are scheduled yet. Check back soon.</p>;
  return (
    <div role="radiogroup" aria-label="Choose a batch" className={cn("grid gap-2.5", className)}>
      {list.map((b) => {
        const ok = batchAvailable(b);
        const on = value === b.id;
        const badge = batchBadge(b);
        const status = batchStatus(b);
        return (
          <button
            key={b.id}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled || !ok}
            onClick={() => onChange?.(b.id)}
            className={cn(
              "group relative flex w-full cursor-pointer items-start gap-3 rounded-lg border bg-surface px-3.5 py-3 text-left transition-colors focus-visible:ring-4 focus-visible:ring-[var(--ring)] focus-visible:outline-none disabled:cursor-not-allowed",
              on ? "border-primary bg-primary-soft/40 ring-1 ring-primary" : "border-line-strong hover:border-subtle",
              !ok && "border-line bg-surface-2/50 hover:border-line",
            )}
          >
            <span
              className={cn(
                "mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full border-2 transition-colors",
                on ? "border-primary bg-surface" : "border-line-strong bg-surface",
                !ok && "opacity-50",
              )}
              aria-hidden="true"
            >
              {on && <span className="size-2 rounded-full bg-primary" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className={cn("text-[15px] font-semibold", !ok && "text-muted")}>{b.name}</span>
                {badge && (
                  <span
                    className={cn(
                      "rounded px-1.5 py-0.5 text-[11px] font-semibold",
                      badge.tone === "warning" ? "bg-danger-soft text-danger" : badge.tone === "sky" ? "bg-sky-soft text-sky" : "bg-surface-3 text-muted",
                    )}
                  >
                    {badge.label}
                  </span>
                )}
                {inCartBatchId === b.id && (
                  <span className="inline-flex items-center gap-1 rounded bg-primary-soft px-1.5 py-0.5 text-[11px] font-semibold text-primary">
                    <ShoppingBag className="size-3" aria-hidden="true" /> In your cart
                  </span>
                )}
              </span>
              <span className="mt-1 flex items-start gap-1.5 text-[13px] text-muted">
                <span>
                  <span className="font-medium text-fg">{batchStartLabel(b)}</span>
                  {b.endDate ? ` · ends ${batchDate(b.endDate)}` : ""}
                  {b.startDate && b.endDate ? <span className="text-subtle"> · {daysBetween(b.startDate, b.endDate)} days</span> : null}
                </span>
              </span>
              {ok ? (
                <SeatsBar batch={b} className="mt-2.5" />
              ) : (
                <span className="mt-2 block text-xs text-muted">{status === "FULL" ? "This batch is full." : "This batch is closed for new students."}</span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export default BatchPicker;
