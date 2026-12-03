/**
 * Course page purchase card (sticky on desktop). Same state logic as before:
 *  enrolled → progress + "Continue learning" (and certificate when complete)
 *  batch course, open → CourseCartPanel (batch picker, Add to cart / Go to cart / Change batch)
 *  batch course, closed → price + closed note
 *  other paid / free course → EnrolButton (single-course checkout)
 * Plus a "This course includes" list of real facts.
 */
import { ArrowRight, Award, BadgeCheck, Briefcase, CalendarDays, ClipboardCheck, Globe, PlayCircle } from "lucide-react";
import { cn, formatDate, formatDuration, formatINR } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/primitives";
import { LANGUAGE_SHORT } from "@/components/learning/meta";
import { enrolmentChip, feeParts, timeCommitment } from "@/components/learning/catalog-meta";
import { CoursePoster } from "@/components/learning/CoursePoster";
import { ThinProgress } from "@/components/learning/CourseCard";
import { EnrolButton } from "@/components/payments/EnrolButton";
import { CourseCartPanel, CoursePriceBlock } from "@/components/cart/CourseCartPanel";
import { batchStartLabel } from "@/components/cart/batch";

/** Batch courses (Learn & Earn launch) are bought through the cart; others keep the single-course checkout. */
export const usesBatches = (course) => !course.isFree && (course.priceINR || 0) > 0 && (course.batches?.length || 0) > 0;
export const enrolledBatch = (course, e) => e?.batch || (e?.batchId ? (course.batches || []).find((b) => b.id === e.batchId) : null) || null;

export function closedReason(course) {
  if (course.status === "FULL" || course.seatsLeft === 0) return "This course is full right now.";
  if (course.status === "PAUSED") return "Enrolment is paused for now.";
  if (course.enrolmentOpensAt && new Date(course.enrolmentOpensAt) > new Date()) return `Enrolment opens ${formatDate(course.enrolmentOpensAt)}.`;
  return "Enrolment is closed.";
}

function ClosedNote({ course }) {
  return (
    <div className="mt-5 rounded-lg border border-line bg-surface-2/60 p-4">
      <p className="text-sm text-muted">{closedReason(course)} Ask us to tell you when it opens.</p>
      <Button to="/contact" variant="brandOutline" size="sm" className="mt-3">
        Contact support
      </Button>
    </div>
  );
}

function FeeBlock({ course }) {
  const { fee, tax } = feeParts(course);
  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <p className="font-display text-[2rem] leading-none font-bold tabular-nums">{fee}</p>
        {tax && <span className="text-sm text-muted">{tax}</span>}
      </div>
      {!course.isFree && course.priceWithGstINR ? (
        <p className="mt-1.5 text-[13px] text-muted">
          <span className="font-semibold text-fg">{formatINR(course.priceWithGstINR)}</span> total, paid in full before you start.
        </p>
      ) : null}
    </div>
  );
}

export function IncludedList({ course, maxAttempts, className }) {
  const langs = (course.languages || []).map((l) => LANGUAGE_SHORT[l] || l).join(", ");
  const items = [
    { icon: PlayCircle, text: `${course.lessonsCount} lessons · ${formatDuration(course.durationMinutes)} of content` },
    course.durationDays ? { icon: CalendarDays, text: `${course.durationDays} days${timeCommitment(course) ? ` · ${timeCommitment(course).replace(/^About/, "about")}` : ""}` } : null,
    langs ? { icon: Globe, text: `Taught in ${langs}` } : null,
    { icon: ClipboardCheck, text: `Final project assessment${maxAttempts > 1 ? `, ${maxAttempts - 1} reassessment included` : ""}` },
    { icon: BadgeCheck, text: "Verified skill when you pass" },
    { icon: Award, text: "Course certificate when you finish" },
    { icon: Briefcase, text: "Eligible for Catalance projects once verified" },
  ].filter(Boolean);
  return (
    <div className={className}>
      <p className="mb-3 text-[15px] font-bold">This course includes</p>
      <ul className="space-y-2 text-sm text-fg/85">
        {items.map((it) => (
          <li key={it.text} className="flex items-start gap-3">
            <it.icon className="mt-0.5 size-4 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />
            <span>{it.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * <PurchaseCard course resumeTo onEnrolled maxAttempts showPoster idPrefix />
 */
export function PurchaseCard({ course, resumeTo, onEnrolled, maxAttempts, showPoster = false, idPrefix = "batch", className }) {
  const e = course.enrollment;
  const chip = enrolmentChip(course);
  const eb = enrolledBatch(course, e);
  return (
    <div className={cn("overflow-hidden rounded-xl border border-line bg-surface shadow-sm", className)}>
      {showPoster && (
        <CoursePoster
          course={course}
          size="hero"
          className="rounded-none border-b border-line"
          badge={
            e ? (
              <span className="rounded bg-surface px-2 py-1 text-xs font-semibold text-success shadow-sm">{e.completedAt ? "Completed" : "Enrolled"}</span>
            ) : undefined
          }
        />
      )}
      <div className="p-5 sm:p-6">
        {e ? (
          <>
            {eb && (
              <div className="mb-5 flex items-start gap-3 rounded-lg border border-line px-4 py-3">
                <CalendarDays className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-xs text-muted">Your batch</p>
                  <p className="text-sm font-semibold">{eb.name}</p>
                  <p className="text-xs text-muted">{batchStartLabel(eb)}</p>
                </div>
              </div>
            )}
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-muted">{e.completedAt ? "Completed" : "Your progress"}</p>
                <p className="font-display mt-1 text-[2rem] leading-none font-bold tabular-nums">{e.progressPercent}%</p>
              </div>
              <p className="pb-1 text-xs text-muted tabular-nums">
                {e.completedLessonIds.length} of {course.lessonsCount} lessons
              </p>
            </div>
            <ThinProgress value={e.progressPercent} done={Boolean(e.completedAt)} className="mt-4 h-2" />
            <Button to={resumeTo} size="xl" className="mt-5 w-full rounded-lg font-semibold" rightIcon={ArrowRight}>
              {e.completedAt ? "Revisit course" : e.progressPercent ? "Continue learning" : "Start learning"}
            </Button>
            {e.completedAt && (
              <Button to="/app/certificates" variant="brandOutline" size="lg" className="mt-2 w-full rounded-lg" leftIcon={BadgeCheck}>
                Course certificate
              </Button>
            )}
          </>
        ) : (
          <>
            {(chip || (course.enrolmentClosesAt && course.enrolmentOpen)) && (
              <div className="mb-4 flex items-center justify-between gap-2">
                {chip && <Badge tone={chip.tone}>{chip.label}</Badge>}
                {course.enrolmentClosesAt && course.enrolmentOpen ? <span className="text-xs text-muted">Closes {formatDate(course.enrolmentClosesAt)}</span> : null}
              </div>
            )}
            {usesBatches(course) ? (
              course.enrolmentOpen ? (
                <CourseCartPanel course={course} idPrefix={idPrefix} />
              ) : (
                <>
                  <CoursePriceBlock course={course} />
                  <ClosedNote course={course} />
                </>
              )
            ) : (
              <>
                <FeeBlock course={course} />
                {course.enrolmentOpen ? (
                  <div className="mt-5">
                    <EnrolButton course={course} enrollment={course.enrollment} onEnrolled={onEnrolled} />
                  </div>
                ) : (
                  <ClosedNote course={course} />
                )}
              </>
            )}
          </>
        )}
      </div>
      <IncludedList course={course} maxAttempts={maxAttempts} className="border-t border-line px-5 py-5 sm:px-6" />
    </div>
  );
}

export default PurchaseCard;
