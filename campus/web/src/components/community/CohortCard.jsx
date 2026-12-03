import { Link } from "react-router-dom";
import { mentorPhotoSrc } from "@/components/community/mentor-utils";
import { CalendarDays, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/overlays";
import { cn, formatDate } from "@/lib/utils";

export const cohortStatus = (c) => {
  const start = new Date(c.startDate).getTime();
  const days = Math.round((start - Date.now()) / 86400000);
  if (days > 0) return { label: days === 1 ? "Starts tomorrow" : `Starts in ${days} days`, tone: "sky", upcoming: true };
  return { label: `Live · week ${Math.floor(-days / 7) + 1}`, tone: "success", upcoming: false };
};

/** Status pill: green for live, sky for upcoming. */
export function CohortStatus({ cohort, className }) {
  const s = cohortStatus(cohort);
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold", s.upcoming ? "bg-sky-soft text-sky" : "bg-success-soft text-success", className)}>
      <span className={cn("size-1.5 rounded-full", s.upcoming ? "bg-sky" : "animate-pulse bg-success")} aria-hidden="true" />
      {s.label}
    </span>
  );
}

/** Thin seat meter. `dark` is kept for backwards compatibility and ignored. */
export function SeatsMeter({ membersCount, maxMembers }) {
  const pct = Math.min(100, Math.round((membersCount / Math.max(1, maxMembers)) * 100));
  const left = Math.max(0, maxMembers - membersCount);
  return (
    <div>
      <div className="mb-2 flex items-center justify-between text-xs">
        <span className="text-muted tabular-nums">
          <span className="font-medium text-fg">{membersCount}</span> of {maxMembers} seats taken
        </span>
        <span className={cn("tabular-nums", left === 0 ? "font-medium text-danger" : left <= 5 ? "font-medium text-warning" : "text-subtle")}>
          {left === 0 ? "Full" : `${left} left`}
        </span>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-surface-2"
        role="progressbar"
        aria-valuenow={membersCount}
        aria-valuemin={0}
        aria-valuemax={maxMembers}
        aria-label="Seats taken"
      >
        <div
          className={cn("h-full rounded-full transition-[width] duration-700", left === 0 ? "bg-danger" : left <= 5 ? "bg-warning" : "bg-primary")}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function TrackLabel({ track, className }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs text-muted", className)}>
      <span className="size-1.5 rounded-full" style={{ background: track?.color || "var(--primary)" }} />
      {track?.title || "Cohort"}
    </span>
  );
}

export function CohortCard({ cohort, onJoin, joining }) {
  const status = cohortStatus(cohort);
  const full = cohort.membersCount >= cohort.maxMembers;
  const color = cohort.track?.color || "var(--primary)";
  return (
    <article className="transition-colors hover:border-line-strong relative flex h-full flex-col overflow-hidden rounded-xl border border-line bg-surface">
      <div className="relative flex flex-1 flex-col p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-surface px-2.5 py-1 text-xs font-semibold text-fg/80">
            <span className="size-2 rounded-full" style={{ background: color }} aria-hidden="true" />
            {cohort.track?.title || "Cohort"}
          </span>
          <CohortStatus cohort={cohort} />
        </div>
        <h3 className="mt-4 font-display text-lg leading-snug font-bold tracking-tight">
          <Link to={`/app/cohorts/${cohort.id}`} className="hover:text-primary">
            {cohort.title}
          </Link>
        </h3>
        <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-muted">{cohort.description}</p>
        {cohort.leadMentor && (
          <p className="mt-4 flex items-center gap-2.5 text-sm text-muted">
            <Avatar name={cohort.leadMentor.name} src={mentorPhotoSrc(cohort.leadMentor, 64)} size="sm" />
            <span>
              Led by <span className="font-semibold text-fg">{cohort.leadMentor.name}</span>
            </span>
          </p>
        )}
        <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
          <p className="flex min-w-0 items-center gap-1.5 rounded-xl bg-surface-2 px-3 py-2 font-medium text-fg/80">
            <Clock className="size-3.5 shrink-0 text-muted" aria-hidden="true" /> <span className="truncate">{cohort.schedule}</span>
          </p>
          <p className="flex min-w-0 items-center gap-1.5 rounded-xl bg-surface-2 px-3 py-2 font-medium text-fg/80">
            <CalendarDays className="size-3.5 shrink-0 text-muted" aria-hidden="true" />
            <span className="truncate">
              {status.upcoming ? "Starts" : "Started"} {formatDate(cohort.startDate, { day: "numeric", month: "short" })}
            </span>
          </p>
        </div>
        <div className="mt-auto pt-5">
          <SeatsMeter membersCount={cohort.membersCount} maxMembers={cohort.maxMembers} />
          <div className="mt-5 flex gap-2">
            {cohort.isMember ? (
              <Button to={`/app/cohorts/${cohort.id}`} variant="outline" className="flex-1">
                Open cohort
              </Button>
            ) : (
              <>
                <Button className="flex-1" disabled={full} loading={joining} onClick={() => onJoin?.(cohort)}>
                  {full ? "Cohort full" : "Join cohort"}
                </Button>
                <Button to={`/app/cohorts/${cohort.id}`} variant="outline">
                  Details
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}
