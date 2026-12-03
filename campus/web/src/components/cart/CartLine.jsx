/**
 * One cart line (CartLine from the contract), Udemy-checkout style row: course photo, title, batch + start date, price, remove.
 * Unavailable lines show the server's `problem` text and a link to pick another batch.
 */
import { Link } from "react-router-dom";
import { AlertTriangle, Trash2 } from "lucide-react";
import { formatINR } from "@/lib/utils";
import { Skeleton, Spinner } from "@/components/ui/primitives";
import { LEVEL_LABELS } from "@/components/learning/catalog-meta";
import { CoursePoster } from "@/components/learning/CoursePoster";
import { batchStartLabel } from "./batch";

export function CartLine({ line, onRemove, removing = false, disabled = false }) {
  const c = line.course || {};
  const unavailable = line.available === false;
  return (
    <li className={"border-b border-line py-5 first:pt-0 last:border-b-0 last:pb-0"}>
      <div className="flex gap-4">
        <Link to={`/app/courses/${c.id}`} className="shrink-0" tabIndex={-1} aria-hidden="true">
          <CoursePoster course={c} size="thumb" className="size-16 rounded-md sm:hidden" />
          <CoursePoster course={c} className="hidden w-32 rounded-md sm:block md:w-40" />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
            <div className="min-w-0">
              <Link to={`/app/courses/${c.id}`} className="line-clamp-2 text-base leading-snug font-bold hover:text-primary">
                {c.title || "Course"}
              </Link>
              <p className="mt-1 text-[13px] text-muted">
                <span className="font-medium text-fg">{line.batch?.name || "Batch"}</span>
                {line.batch?.startDate ? ` · ${batchStartLabel(line.batch)}` : null}
                {c.level ? ` · ${LEVEL_LABELS[c.level] || c.level}` : null}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
                {!disabled && (
                  <Link to={`/app/courses/${c.id}`} className="inline-flex min-h-9 items-center font-medium text-primary underline-offset-4 hover:underline">
                    Change batch
                  </Link>
                )}
                <button
                  type="button"
                  onClick={() => onRemove?.(line)}
                  disabled={disabled || removing}
                  aria-label={`Remove ${c.title || "course"} from cart`}
                  className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 font-medium text-muted underline-offset-4 hover:text-danger hover:underline disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {removing ? <Spinner className="size-3.5" /> : <Trash2 className="size-3.5" aria-hidden="true" />}
                  Remove
                </button>
              </div>
            </div>
            <div className="shrink-0 sm:text-right">
              <p className="font-display text-lg font-bold tabular-nums">{formatINR(line.priceINR)}</p>
              <p className="text-xs text-muted tabular-nums">+ {formatINR(line.gstINR)} GST</p>
            </div>
          </div>
        </div>
      </div>
      {unavailable && (
        <div className="mt-3 flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning-soft px-4 py-3 text-sm text-warning sm:flex-row sm:items-center sm:justify-between">
          <span className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {line.problem || "This batch can't be booked any more."}
          </span>
          <Link to={`/app/courses/${c.id}`} className="shrink-0 font-semibold underline underline-offset-4">
            Pick another batch
          </Link>
        </div>
      )}
    </li>
  );
}

export function CartLineSkeleton() {
  return (
    <li className="flex gap-4 border-b border-line py-5 first:pt-0 last:border-b-0">
      <Skeleton className="h-16 w-16 shrink-0 rounded-md sm:h-[5.6rem] sm:w-40" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="h-6 w-1/2" />
      </div>
    </li>
  );
}

export default CartLine;
