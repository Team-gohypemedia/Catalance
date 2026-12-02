import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ArrowUpRight, BookOpen, Bot, CalendarDays, Code2, Megaphone, Palette, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/primitives";
import { EmptyState, ErrorState } from "@/components/ui/campus";
import { api, qs } from "@/lib/api/client";
import { cn, formatINR } from "@/lib/utils";
import { Reveal, SectionTitle } from "../primitives";
import { COURSE_PRICE_INR, batchLine, courseHref, groupCourses, outcomeOf } from "../launch";

const GROUP_ICONS = { marketing: Megaphone, creative: Palette, tech: Code2, ai: Bot };

/** Public course list (GET /api/courses). Shared query key with the stats band so the landing page fetches once. */
export function usePublicCourses(q = "") {
  const term = q.trim();
  return useQuery({
    queryKey: term ? ["public", "courses", { q: term }] : ["public", "courses"],
    queryFn: () => api.get(`/api/courses${qs(term ? { q: term } : {})}`),
    retry: false,
    staleTime: 5 * 60_000,
  });
}

function ServiceCourseCard({ course, icon: Icon = BookOpen, titleAs: T = "h4" }) {
  const batch = batchLine(course);
  const outcome = outcomeOf(course);
  const price = course.priceINR || COURSE_PRICE_INR;
  return (
    <Link
      to={courseHref(course)}
      className="group flex h-full flex-col rounded-2xl border border-line bg-surface p-5 transition-colors hover:border-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-2 text-primary">
          <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </span>
        <ArrowUpRight className="size-4 text-subtle transition-colors group-hover:text-primary" aria-hidden="true" />
      </div>
      <T className="mt-4 text-[17px] leading-snug font-medium tracking-tight text-fg">{course.title}</T>
      {outcome && <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-muted">{outcome}</p>}
      <div className="mt-auto pt-5">
        <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2 border-t border-line pt-4">
          <p className="text-[15px] font-medium tracking-tight tabular-nums">
            {formatINR(price)} <span className="text-sm font-normal text-muted">+ GST</span>
          </p>
          {batch && (
            <p className={cn("inline-flex items-center gap-1.5 text-xs", batch.low ? "font-medium text-primary" : "text-muted")}>
              <CalendarDays className="size-3.5 shrink-0" aria-hidden="true" />
              {batch.text}
            </p>
          )}
        </div>
      </div>
    </Link>
  );
}

function CardSkeleton() {
  return (
    <div className="rounded-2xl border border-line bg-surface p-6">
      <Skeleton className="size-9 rounded-full" />
      <Skeleton className="mt-4 h-5 w-3/5" />
      <Skeleton className="mt-2 h-4 w-full" />
      <Skeleton className="mt-1.5 h-4 w-4/5" />
      <Skeleton className="mt-6 h-4 w-1/3" />
    </div>
  );
}

/* Phones: each group scrolls sideways; sm and up: a grid of 3. */
const ROW = "-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 sm:pb-0 lg:grid-cols-3 [&::-webkit-scrollbar]:hidden";
const ITEM = "w-[82%] shrink-0 snap-start sm:w-auto";

/** Courses grouped by Catalance service family, with loading, empty and error states. */
export function CourseGroups({ q = "", headingLevel = 3, emptyAction }) {
  const { data, isLoading, error, refetch } = usePublicCourses(q);
  const courses = Array.isArray(data) ? data : [];
  const groups = groupCourses(courses);
  const H = `h${headingLevel}`;

  if (error) return <ErrorState error={error} onRetry={refetch} />;
  if (isLoading)
    return (
      <div className={ROW} aria-busy="true" aria-label="Loading courses">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className={cn(ITEM, i > 2 && "max-sm:hidden")}>
            <CardSkeleton />
          </div>
        ))}
      </div>
    );
  if (courses.length === 0)
    return q.trim() ? (
      <EmptyState icon={SearchX} title={`No course matches "${q.trim()}"`} description="Try a service name such as SEO, App Development or Video." action={emptyAction} />
    ) : (
      <EmptyState icon={BookOpen} title="New batches are being scheduled" description="Courses open here as soon as their first batch is announced." action={emptyAction} />
    );

  return (
    <div className="space-y-12 sm:space-y-14">
      {groups.map((g) => {
        const Icon = GROUP_ICONS[g.id] || BookOpen;
        return (
          <section key={g.id} aria-labelledby={`group-${g.id}`}>
            <div className="mb-5 flex items-baseline justify-between gap-4 border-b border-line pb-3">
              <H id={`group-${g.id}`} className="text-xl font-medium tracking-tight">
                {g.label}
              </H>
              <span className="text-sm text-subtle tabular-nums">
                {g.courses.length} {g.courses.length === 1 ? "course" : "courses"}
              </span>
            </div>
            <ul className={ROW}>
              {g.courses.map((c) => (
                <li key={c.id} className={ITEM}>
                  <ServiceCourseCard course={c} icon={Icon} titleAs={`h${headingLevel + 1}`} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** Landing section: one course for each Catalance service. */
export function ServiceCourses() {
  return (
    <section id="courses" className="scroll-mt-24 py-20 sm:py-28">
      <div className="container-campus">
        <Reveal>
          <SectionTitle
            eyebrow="The courses"
            title={
              <>
                One course for every <em className="accent">Catalance service</em>
              </>
            }
            description="Each course teaches the work Catalance clients hire for, from SEO and paid ads to apps, AI automation and 3D."
          />
        </Reveal>

        <div className="mt-12 sm:mt-14">
          <CourseGroups emptyAction={<Button to="/contact" variant="brandOutline">Ask about the next batch</Button>} />
        </div>

        <Reveal className="mt-12 flex flex-col items-center gap-3 text-center">
          <p className="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-full border border-line bg-surface px-4 py-1.5 text-sm shadow-sm">
            <span className="font-medium">Every course {formatINR(COURSE_PRICE_INR)} + GST.</span>
            <span className="text-muted">Pay once, learn with your batch.</span>
          </p>
          <Button to="/tracks" variant="link" rightIcon={ArrowRight}>
            Browse all courses
          </Button>
        </Reveal>
      </div>
    </section>
  );
}
