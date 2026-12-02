/**
 * One cart line (CartLine from the contract): cover, title, batch + start date, price, remove.
 * Unavailable lines show the server's `problem` text and a link to pick another batch.
 */
import { Link } from "react-router-dom";
import { AlertTriangle, CalendarDays, Trash2 } from "lucide-react";
import { cn, formatINR } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/primitives";
import { CalmCover } from "@/components/learning/Cover";
import { LEVEL_LABELS } from "@/components/learning/catalog-meta";
import { batchStartLabel } from "./batch";

export function CartLine({ line, onRemove, removing = false, disabled = false }) {
  const c = line.course || {};
  const unavailable = line.available === false;
  return (
    <li className={cn("flex gap-4 p-5 sm:p-6", unavailable && "bg-surface-2/40")}>
      <Link to={`/app/courses/${c.id}`} className="shrink-0" tabIndex={-1} aria-hidden="true">
        <CalmCover slug={c.track?.slug || c.serviceKey || c.slug} size="sm" className="size-16 rounded-xl border border-line sm:size-20" />
      </Link>
      <div className="min-w-0 flex-1">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <Link to={`/app/courses/${c.id}`} className="line-clamp-2 font-medium tracking-tight hover:text-primary">
              {c.title || "Course"}
            </Link>
            <p className="mt-1 flex items-start gap-1.5 text-sm text-muted">
              <CalendarDays className="mt-[3px] size-3.5 shrink-0" strokeWidth={1.6} aria-hidden="true" />
              <span className="min-w-0">
                {line.batch?.name || "Batch"}
                {line.batch?.startDate ? ` · ${batchStartLabel(line.batch)}` : ""}
              </span>
            </p>
            {c.level && <p className="mt-0.5 text-xs text-subtle">{LEVEL_LABELS[c.level] || c.level}</p>}
          </div>
          <div className="shrink-0 sm:text-right">
            <p className="font-medium tabular-nums">{formatINR(line.priceINR)}</p>
            <p className="text-xs text-muted tabular-nums">+ {formatINR(line.gstINR)} GST</p>
          </div>
        </div>
        {unavailable && (
          <div className="mt-3 flex flex-col gap-2 rounded-xl bg-warning-soft px-3.5 py-2.5 text-sm text-warning sm:flex-row sm:items-center sm:justify-between">
            <span className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              {line.problem || "This batch can't be booked any more."}
            </span>
            <Link to={`/app/courses/${c.id}`} className="shrink-0 font-medium underline-offset-4 hover:underline">
              Pick another batch
            </Link>
          </div>
        )}
        <div className="mt-3 flex justify-end">
          <Button variant="ghost" size="sm" leftIcon={Trash2} loading={removing} disabled={disabled} onClick={() => onRemove?.(line)} aria-label={`Remove ${c.title || "course"} from cart`}>
            Remove
          </Button>
        </div>
      </div>
    </li>
  );
}

export function CartLineSkeleton() {
  return (
    <li className="flex gap-4 p-5 sm:p-6">
      <Skeleton className="size-16 shrink-0 rounded-xl sm:size-20" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-4 w-20" />
      </div>
    </li>
  );
}

export default CartLine;
