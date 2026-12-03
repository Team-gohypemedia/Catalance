import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { BarChart3, CalendarDays, ChevronRight, PlayCircle, Star } from "lucide-react";
import { cn, formatDate, formatDuration, formatINR } from "@/lib/utils";
import { Skeleton } from "@/components/ui/primitives";
import { CoursePoster } from "./CoursePoster";
import { courseVisual } from "./course-visuals";
import { LEVEL_LABELS, durationLabel, enrolmentChip, feeParts } from "./catalog-meta";
import { LOW_SEATS, batchStatus, nextOpenBatch } from "@/components/cart/batch";

/** Thin progress line used on cards and rows. */
export function ThinProgress({ value = 0, done = false, className }) {
  return (
    <div className={cn("h-1 overflow-hidden rounded-full bg-surface-2", className)} role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <div className={cn("h-full rounded-full transition-[width] duration-700", done ? "bg-success" : "bg-primary")} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

/**
 * Catalogue course card, edtech style: vibrant poster, category, title, real facts (lessons · days · level),
 * next batch with a seats bar, price + GST and a clear "Enrol now". Pass `course` (contract Course).
 * `to` overrides the link (public pages link to the same course page; it asks guests to sign in).
 * Only real data is shown: no invented ratings or learner counts (rating appears only when it has ratings).
 */
export function CourseCard({ course, className, index = 0, to }) {
  const enrolled = course.enrollment;
  const chip = enrolmentChip(course);
  const { fee, tax } = feeParts(course);
  const { theme } = courseVisual(course);
  const category = course.skill?.category?.name || theme.label;
  const next = !enrolled && !course.isFree ? nextOpenBatch(course) : null;
  const seats = next?.seats || null;
  const filled = seats && next?.seatsLeft != null ? Math.round(((seats - next.seatsLeft) / seats) * 100) : null;
  const low = next?.seatsLeft != null && next.seatsLeft <= LOW_SEATS;
  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true }}
      transition={{ duration: 0.4, delay: Math.min(index, 8) * 0.04 }}
      className={cn("h-full", className)}
    >
      <Link
        to={to || `/app/courses/${course.id}`}
        aria-label={`View course: ${course.title}`}
        className="card-lift group flex h-full flex-col overflow-hidden rounded-xl border border-line bg-surface"
      >
        <CoursePoster
          course={course}
          badge={
            enrolled ? (
              <span className="rounded-md bg-white px-2 py-0.5 text-xs font-semibold text-success shadow-md">{enrolled.completedAt ? "Completed" : "Enrolled"}</span>
            ) : low ? (
              <span className="rounded-md bg-white px-2 py-0.5 text-xs font-semibold text-danger shadow-md">
                Only {next.seatsLeft} {next.seatsLeft === 1 ? "seat" : "seats"} left
              </span>
            ) : chip && chip.tone !== "success" ? (
              <span className="rounded-md bg-white px-2 py-0.5 text-xs font-semibold text-fg shadow-md">{chip.label}</span>
            ) : null
          }
        />
        <div className="flex flex-1 flex-col p-4 sm:p-5">
          <span
            className="inline-flex w-fit max-w-full items-center truncate rounded px-1.5 py-0.5 text-xs font-semibold"
            style={{ background: theme.tint, color: theme.ink }}
          >
            {category}
          </span>
          <h3 className="mt-2 line-clamp-2 min-h-[2.75rem] text-base leading-snug font-semibold text-fg transition-colors group-hover:text-primary">
            {course.title}
          </h3>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium text-muted">
            {course.lessonsCount ? (
              <span className="inline-flex items-center gap-1"><PlayCircle className="size-3.5" aria-hidden="true" /> {course.lessonsCount} lessons</span>
            ) : null}
            {course.durationDays ? (
              <span className="inline-flex items-center gap-1"><CalendarDays className="size-3.5" aria-hidden="true" /> {durationLabel(course.durationDays)}</span>
            ) : null}
            <span className="inline-flex items-center gap-1"><BarChart3 className="size-3.5" aria-hidden="true" /> {LEVEL_LABELS[course.level] || course.level}</span>
            {course.ratingsCount ? (
              <span className="inline-flex items-center gap-1 text-fg">
                <Star className="size-3.5 fill-warning text-warning" aria-hidden="true" />
                {Number(course.rating || 0).toFixed(1)} <span className="text-muted">({course.ratingsCount})</span>
              </span>
            ) : null}
          </div>

          {next?.startDate ? (
            <div className="mt-3 rounded-lg bg-surface-2 px-3 py-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-fg">
                  {batchStatus(next) === "STARTED" ? "Started" : "Batch starts"} {formatDate(next.startDate, { day: "numeric", month: "short" })}
                </span>
                {next.seatsLeft != null ? (
                  <span className={cn("font-semibold tabular-nums", low ? "text-danger" : "text-muted")}>{next.seatsLeft} seats left</span>
                ) : null}
              </div>
              {filled != null ? (
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
                  <div className={cn("h-full rounded-full", low ? "bg-danger" : "bg-primary")} style={{ width: `${Math.max(6, filled)}%` }} />
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="mt-auto pt-4">
            {enrolled ? (
              <div className="border-t border-line pt-3.5">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-semibold text-fg">{enrolled.completedAt ? "Completed" : "Continue learning"}</span>
                  <span className="font-semibold text-muted tabular-nums">{enrolled.progressPercent}%</span>
                </div>
                <ThinProgress value={enrolled.progressPercent} done={Boolean(enrolled.completedAt)} className="h-1.5" />
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 border-t border-line pt-3.5">
                <span className="min-w-0">
                  <span className="block text-lg leading-none font-bold text-fg tabular-nums">{fee}</span>
                  {tax && <span className="mt-1 block text-[11px] font-medium text-subtle">{tax}</span>}
                </span>
                <span className="inline-flex h-10 shrink-0 items-center gap-1 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-fg transition-colors group-hover:bg-primary-hover">
                  Enrol now <ChevronRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                </span>
              </div>
            )}
          </div>
        </div>
      </Link>
    </motion.div>
  );
}

export function CourseCardSkeleton() {
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-surface">
      <Skeleton className="aspect-[16/9] rounded-none" />
      <div className="space-y-3 p-5">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-5 w-full" />
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="h-3 w-1/2" />
        <Skeleton className="mt-6 h-6 w-full" />
      </div>
    </div>
  );
}

/** Compact horizontal course row (dashboard / recommendations). */
export function CourseRow({ course }) {
  return (
    <Link to={`/app/courses/${course.id}`} className="group flex items-center gap-3 rounded-xl p-2 transition-colors hover:bg-surface-2">
      <CoursePoster course={course} size="thumb" className="size-14" />
      <div className="min-w-0 flex-1">
        <p className="line-clamp-1 text-sm font-medium group-hover:text-primary">{course.title}</p>
        <p className="mt-0.5 line-clamp-1 text-xs text-muted">{course.mentor?.name} · {formatDuration(course.durationMinutes)}</p>
        <div className="mt-1 flex items-center gap-2 text-xs text-muted">
          <span className="inline-flex items-center gap-1"><Star className="size-3 fill-warning text-warning" aria-hidden="true" />{Number(course.rating || 0).toFixed(1)}</span>
          <span className="font-medium text-fg">{course.isFree ? "Free" : formatINR(course.priceINR)}</span>
        </div>
      </div>
      <ChevronRight className="size-4 shrink-0 text-subtle transition-colors group-hover:text-primary" aria-hidden="true" />
    </Link>
  );
}
