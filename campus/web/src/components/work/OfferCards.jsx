/** Cards for project offers on /app/opportunities and /app/projects. Data comes straight from /api/me/offers. */
import { Link } from "react-router-dom";
import { ArrowRight, CalendarClock, Clock, Flag, IndianRupee, Timer } from "lucide-react";
import { cn, formatDate, formatINR } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { OfferChip, PayoutChip } from "@/components/projects/parts";
import { LEVEL_LABEL, expiresIn, offerChip } from "@/components/projects/meta";

const STRIPE = {
  primary: "bg-primary",
  violet: "bg-violet",
  sky: "bg-sky",
  warning: "bg-warning",
  success: "bg-success",
  danger: "bg-danger",
  neutral: "bg-line-strong",
};

/** Big opportunity card: skill + level, status, title, summary, payout / deadline / effort facts, expiry and one primary action. */
export function OpportunityCard({ offer: o }) {
  const exp = expiresIn(o.expiresAt);
  const urgent = o.expiresAt && new Date(o.expiresAt).getTime() - Date.now() < 48 * 3600000;
  return (
    <article className="transition-colors hover:border-line-strong group relative flex h-full flex-col overflow-hidden rounded-xl border border-line bg-surface">
      <div className="flex flex-1 flex-col p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          {o.skill?.name && <span className={"rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-fg/80"}>{o.skill.name}</span>}
          {LEVEL_LABEL[o.level] && <span className="rounded-full border border-line px-2.5 py-0.5 text-xs font-medium text-muted">{LEVEL_LABEL[o.level]}</span>}
          <OfferChip offer={o} className="ml-auto" />
        </div>
        <h2 className="mt-3 font-display text-lg leading-snug font-bold tracking-tight text-fg sm:text-xl">
          <Link to={`/app/projects/${o.id}`} className="after:absolute after:inset-0 focus-visible:outline-none group-hover:text-primary">
            {o.title}
          </Link>
        </h2>
        {o.summary && <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-muted">{o.summary}</p>}

        <dl className="mt-5 grid grid-cols-3 gap-2">
          <div className="col-span-3 flex items-center justify-between rounded-xl border border-line px-4 py-3 sm:col-span-1 sm:block">
            <dt className="flex items-center gap-1 text-xs font-medium text-muted">
              <IndianRupee className="size-3.5 text-success" aria-hidden="true" /> You receive
            </dt>
            <dd className="font-display text-xl font-bold tracking-tight text-fg tabular-nums sm:mt-1">{formatINR(o.payoutINR)}</dd>
          </div>
          <div className="col-span-3 grid grid-cols-2 gap-2 sm:col-span-2">
            <div className="rounded-xl border border-line px-3.5 py-3">
              <dt className="flex items-center gap-1 text-xs font-medium text-muted">
                <CalendarClock className="size-3.5" aria-hidden="true" /> Deadline
              </dt>
              <dd className="mt-1 text-sm font-semibold text-fg">{o.deadline ? formatDate(o.deadline) : "To be agreed"}</dd>
            </div>
            <div className="rounded-xl border border-line px-3.5 py-3">
              <dt className="flex items-center gap-1 text-xs font-medium text-muted">
                <Clock className="size-3.5" aria-hidden="true" /> Effort
              </dt>
              <dd className="mt-1 text-sm font-semibold text-fg">{o.expectedHours ? `${o.expectedHours} hours` : "To be agreed"}</dd>
            </div>
          </div>
        </dl>

        <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-5">
          {exp ? (
            <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold", urgent ? "bg-warning-soft text-warning" : "bg-surface-2 text-muted")}>
              <Timer className="size-3.5" aria-hidden="true" /> {exp}
            </span>
          ) : (
            <span />
          )}
          <Button to={`/app/projects/${o.id}`} rightIcon={ArrowRight} className="relative z-10">
            View project
          </Button>
        </div>
      </div>
    </article>
  );
}

/** Compact row for My projects: status stripe, chips, title, next milestone, payout and action. */
export function ProjectRow({ offer: o }) {
  const s = offerChip(o);
  const next = o.milestones?.find((m) => m.status !== "APPROVED");
  const total = o.milestones?.length || 0;
  const done = o.milestones?.filter((m) => m.status === "APPROVED").length || 0;
  const pct = total ? Math.round((done / total) * 100) : null;
  const showPayout = ["COMPLETED", "ACCEPTED", "IN_PROGRESS", "SUBMITTED"].includes(o.status) && o.payoutStatus !== "NOT_DUE";
  return (
    <article className="transition-colors hover:border-line-strong group relative flex overflow-hidden rounded-2xl border border-line bg-surface">
      <span aria-hidden="true" className={cn("w-1.5 shrink-0", STRIPE[s.tone] || STRIPE.neutral)} />
      <div className="flex min-w-0 flex-1 flex-col gap-4 p-4 sm:flex-row sm:items-center sm:gap-6 sm:p-5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <OfferChip offer={o} />
            {showPayout && <PayoutChip status={o.payoutStatus} />}
            {o.skill?.name && <span className="text-xs text-muted">{[o.skill.name, LEVEL_LABEL[o.level]].filter(Boolean).join(" · ")}</span>}
          </div>
          <h3 className="mt-2 font-display text-base leading-snug font-bold tracking-tight text-fg sm:text-lg">
            <Link to={`/app/projects/${o.id}`} className="after:absolute after:inset-0 focus-visible:outline-none group-hover:text-primary">
              {o.title}
            </Link>
          </h3>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-muted">
            {next ? (
              <span className={cn("inline-flex min-w-0 items-center gap-1.5", next.overdue && "font-medium text-danger")}>
                <Flag className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {next.overdue ? "Overdue: " : "Next: "}
                  {next.title}
                </span>
                {next.dueAt && <span className="shrink-0">· {formatDate(next.dueAt)}</span>}
              </span>
            ) : (
              o.deadline && (
                <span className="inline-flex items-center gap-1.5">
                  <CalendarClock className="size-3.5" aria-hidden="true" /> Due {formatDate(o.deadline)}
                </span>
              )
            )}
          </div>
          {pct != null && (
            <div className="mt-3 flex max-w-sm items-center gap-2.5">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={done} aria-valuemin={0} aria-valuemax={total} aria-label="Milestones approved">
                <div className="h-full rounded-full bg-success" style={{ width: `${pct}%` }} />
              </div>
              <span className="shrink-0 text-xs text-muted tabular-nums">
                {done}/{total} milestones
              </span>
            </div>
          )}
        </div>
        <div className="flex items-center justify-between gap-4 border-t border-line pt-3 sm:flex-col sm:items-end sm:border-0 sm:pt-0">
          <div className="sm:text-right">
            <p className="text-xs text-muted">You receive</p>
            <p className="font-display text-xl font-bold tracking-tight text-fg tabular-nums">{formatINR(o.payoutINR)}</p>
          </div>
          <Button variant="outline" to={`/app/projects/${o.id}`} rightIcon={ArrowRight} className="relative z-10">
            View project
          </Button>
        </div>
      </div>
    </article>
  );
}
