import { useId, useMemo, useRef, useState } from "react";
import { ArrowRight, BookOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState } from "@/components/ui/campus";
import { CourseCard, CourseCardSkeleton } from "@/components/learning/CourseCard";
import { GROUP_THEMES } from "@/components/learning/course-visuals";
import { useAuth } from "@/context/AuthContext";
import { cn, formatINR } from "@/lib/utils";
import { COURSE_PRICE_INR, courseHref, groupCourses } from "../launch";
import { Reveal } from "../primitives";
import { useHomeCourses } from "./home-data";

/* Phones: a sideways rail; sm+: a grid. */
const RAIL =
  "-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pt-1 pb-4 scrollbar-none sm:mx-0 sm:grid sm:grid-cols-2 sm:gap-5 sm:overflow-visible sm:px-0 sm:pb-1 lg:grid-cols-3 2xl:grid-cols-4";
const ITEM = "w-[80%] max-w-[320px] shrink-0 snap-start sm:w-auto sm:max-w-none";

/** "Courses" section: one tab per Catalance service group, CourseCards in a rail (phones) or grid. */
export function CourseExplorer() {
  const { isAuthed } = useAuth();
  const data = useHomeCourses();
  const groups = useMemo(() => groupCourses(data.courses), [data.courses]);
  const [active, setActive] = useState(null);
  const current = groups.find((g) => g.id === active) || groups[0];
  const uid = useId();
  const refs = useRef({});

  const onKey = (e) => {
    const i = groups.findIndex((g) => g.id === current?.id);
    let n = null;
    if (e.key === "ArrowRight") n = (i + 1) % groups.length;
    if (e.key === "ArrowLeft") n = (i - 1 + groups.length) % groups.length;
    if (e.key === "Home") n = 0;
    if (e.key === "End") n = groups.length - 1;
    if (n === null) return;
    e.preventDefault();
    setActive(groups[n].id);
    refs.current[groups[n].id]?.focus();
  };

  return (
    <section id="courses" className="scroll-mt-24 bg-surface py-14 sm:py-20">
      <div className="container-campus">
        <Reveal className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <h2 className="font-display text-[1.75rem] leading-tight font-bold tracking-tight text-balance text-fg sm:text-4xl">
              One course for every Catalance service
            </h2>
            <p className="mt-2 text-base text-muted">
              Learn the work clients hire for. Every course {formatINR(COURSE_PRICE_INR)} + GST, in a dated batch.
            </p>
          </div>
          <Button to={isAuthed ? "/app/catalog" : "/tracks"} variant="outline" size="lg" rightIcon={ArrowRight} className="font-display w-fit rounded-lg font-semibold">
            View all {data.isLoading ? "" : data.count} courses
          </Button>
        </Reveal>

        {data.error ? (
          <div className="mt-10">
            <ErrorState error={data.error} onRetry={data.refetch} />
          </div>
        ) : data.isLoading ? (
          <>
            <div className="mt-8 flex gap-2 overflow-hidden" aria-hidden="true">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="skeleton h-10 w-44 shrink-0 rounded-full" />
              ))}
            </div>
            <ul className={cn(RAIL, "mt-6")} aria-busy="true" aria-label="Loading courses">
              {Array.from({ length: 4 }).map((_, i) => (
                <li key={i} className={ITEM}>
                  <CourseCardSkeleton />
                </li>
              ))}
            </ul>
          </>
        ) : groups.length === 0 ? (
          <div className="mt-10">
            <EmptyState
              icon={BookOpen}
              title="New batches are being scheduled"
              description="Courses open here as soon as their first batch is announced."
              action={<Button to="/contact" variant="brandOutline">Ask about the next batch</Button>}
            />
          </div>
        ) : (
          <>
            <div role="tablist" aria-label="Course groups" onKeyDown={onKey} className="-mx-4 mt-7 flex gap-2 overflow-x-auto px-4 pb-1 scrollbar-none sm:mx-0 sm:flex-wrap sm:px-0">
              {groups.map((g) => {
                const on = g.id === current.id;
                const theme = GROUP_THEMES[g.id] || GROUP_THEMES.other;
                return (
                  <button
                    key={g.id}
                    ref={(el) => (refs.current[g.id] = el)}
                    type="button"
                    role="tab"
                    id={`${uid}-tab-${g.id}`}
                    aria-selected={on}
                    aria-controls={`${uid}-panel`}
                    tabIndex={on ? 0 : -1}
                    onClick={() => setActive(g.id)}
                    className={cn(
                      "flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-full border px-4 text-sm font-semibold whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:outline-none",
                      on ? "border-fg bg-fg text-bg" : "border-line bg-surface text-fg hover:border-line-strong hover:bg-surface-2",
                    )}
                  >
                    <span className="size-2 rounded-full" style={{ background: theme.from }} aria-hidden="true" />
                    {g.label}
                    <span className={cn("text-xs tabular-nums", on ? "opacity-70" : "text-muted")}>{g.courses.length}</span>
                  </button>
                );
              })}
            </div>

            <div role="tabpanel" id={`${uid}-panel`} aria-labelledby={`${uid}-tab-${current.id}`} className="mt-6">
              <ul key={current.id} className={cn(RAIL, current.courses.length % 4 === 0 && current.courses.length % 3 !== 0 && "xl:grid-cols-4")}>
                {current.courses.map((c, i) => (
                  <li key={c.id} className={ITEM}>
                    <CourseCard course={c} index={i} to={courseHref(c)} />
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
