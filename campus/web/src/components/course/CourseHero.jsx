/**
 * Course page header (plain, Udemy/Coursera-like): breadcrumb, title, one-line outcome, a simple facts line
 * (level · lessons · days · language · certificate), mentor and the next batch date.
 * Below xl the course photo sits on top; on xl it lives in the sticky purchase card instead.
 */
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { cn, formatDate } from "@/lib/utils";
import { Avatar } from "@/components/ui/overlays";
import { LANGUAGE_SHORT } from "@/components/learning/meta";
import { LEVEL_LABELS } from "@/components/learning/catalog-meta";
import { CoursePoster } from "@/components/learning/CoursePoster";
import { nextOpenBatch } from "@/components/cart/batch";

export function CourseHero({ course, className, posterClassName }) {
  const category = course.skill?.category;
  const langs = (course.languages || []).map((l) => LANGUAGE_SHORT[l] || l).join(", ");
  const next = !course.enrollment && course.batches?.length ? nextOpenBatch(course) : null;
  const facts = [
    course.level && `${LEVEL_LABELS[course.level] || course.level} level`,
    course.lessonsCount ? `${course.lessonsCount} lessons` : null,
    course.durationDays ? `${course.durationDays} days` : null,
    langs || null,
    "Certificate",
  ].filter(Boolean);

  return (
    <section aria-labelledby="course-title" className={className}>
      <CoursePoster course={course} size="hero" className={cn("mb-5 rounded-xl xl:hidden", posterClassName)} />

      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-x-1 gap-y-1 text-[13px] font-medium">
        <Link to="/app/catalog" className="rounded text-primary hover:underline underline-offset-4">
          Courses
        </Link>
        {category && (
          <>
            <ChevronRight className="size-3.5 text-subtle" aria-hidden="true" />
            <Link to={`/app/catalog?category=${category.slug}`} className="rounded text-primary hover:underline underline-offset-4">
              {category.name}
            </Link>
          </>
        )}
        {course.skill && (
          <>
            <ChevronRight className="size-3.5 text-subtle" aria-hidden="true" />
            <Link to={`/app/catalog?skill=${course.skill.slug}`} className="rounded text-primary hover:underline underline-offset-4">
              {course.skill.name}
            </Link>
          </>
        )}
      </nav>

      <h1 id="course-title" className="font-display mt-3 text-[1.75rem] leading-tight font-bold text-balance sm:text-4xl">
        {course.title}
      </h1>
      {(course.outcome || course.subtitle) && <p className="mt-3 max-w-3xl text-base leading-relaxed text-fg/80 sm:text-lg">{course.outcome || course.subtitle}</p>}

      <p className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
        {facts.map((f, i) => (
          <span key={f} className="inline-flex items-center gap-2">
            {i > 0 && <span aria-hidden="true">·</span>}
            <span className={i === 0 ? "font-medium text-fg" : undefined}>{f}</span>
          </span>
        ))}
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        {course.mentor && (
          <Link to={`/app/mentors/${course.mentor.id}`} className="group flex items-center gap-2 rounded-lg">
            <Avatar name={course.mentor.name} src={course.mentor.avatarUrl} size="xs" />
            <span className="text-muted">
              Mentor <span className="font-semibold text-primary group-hover:underline underline-offset-4">{course.mentor.name}</span>
            </span>
          </Link>
        )}
        {next?.startDate && (
          <span className="text-muted">
            Next batch starts <span className="font-semibold text-fg">{formatDate(next.startDate, { day: "numeric", month: "short", year: "numeric" })}</span>
            {next.seatsLeft != null ? ` · ${next.seatsLeft} ${next.seatsLeft === 1 ? "seat" : "seats"} left` : null}
          </span>
        )}
      </div>
    </section>
  );
}

export default CourseHero;
