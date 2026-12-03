import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BookOpen, Bot, Code2, Megaphone, Palette, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState } from "@/components/ui/campus";
import { api, qs } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import { CourseCard, CourseCardSkeleton } from "@/components/learning/CourseCard";
import { GroupHeader, PriceStrip } from "../discover/kit";
import { Reveal, SectionTitle } from "../primitives";
import { courseHref, groupCourses } from "../launch";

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

/* Phones: each group scrolls sideways; sm and up: a grid. */
const ROW = "-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pt-1 pb-4 scrollbar-none sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 sm:pb-0 lg:grid-cols-3 2xl:grid-cols-4";
const ITEM = "w-[84%] max-w-[340px] shrink-0 snap-start sm:w-auto sm:max-w-none";
const GRID = "grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4";

export const GROUP_ICON_FOR = (id) => GROUP_ICONS[id] || BookOpen;

/**
 * Courses grouped by Catalance service family (edtech cards with posters), with loading, empty and error states.
 * Props (all optional, backwards compatible):
 *   q            search term (GET /api/courses?q=)
 *   headingLevel group heading level (cards use h3)
 *   emptyAction  node under the empty state
 *   group        only show this group id ("marketing" | "creative" | "tech" | "ai" | …)
 *   rail         phones: groups scroll sideways (default true); false = stacked grid
 *   onSeeAll     (groupId) => void — adds a "See all" button to each group header
 *   limit        max cards per group (rest reachable through onSeeAll)
 */
export function CourseGroups({ q = "", headingLevel = 3, emptyAction, group, rail = true, onSeeAll, limit }) {
  const { data, isLoading, error, refetch } = usePublicCourses(q);
  const courses = Array.isArray(data) ? data : [];
  const groups = groupCourses(courses).filter((g) => !group || g.id === group);
  const H = `h${headingLevel}`;
  const row = rail ? ROW : GRID;
  const item = rail ? ITEM : "";

  if (error) return <ErrorState error={error} onRetry={refetch} />;
  if (isLoading)
    return (
      <div className={row} aria-busy="true" aria-label="Loading courses">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className={cn(item, i > 2 && "max-sm:hidden")}>
            <CourseCardSkeleton />
          </div>
        ))}
      </div>
    );
  if (groups.length === 0)
    return q.trim() ? (
      <EmptyState icon={SearchX} title={`No course matches "${q.trim()}"`} description="Try a service name such as SEO, App Development or Video." action={emptyAction} />
    ) : (
      <EmptyState icon={BookOpen} title="New batches are being scheduled" description="Courses open here as soon as their first batch is announced." action={emptyAction} />
    );

  return (
    <div className="space-y-12 sm:space-y-16">
      {groups.map((g) => {
        const Icon = GROUP_ICON_FOR(g.id);
        const shown = limit ? g.courses.slice(0, limit) : g.courses;
        return (
          <section key={g.id} aria-labelledby={`group-${g.id}`}>
            <GroupHeader
              groupId={g.id}
              label={g.label}
              count={g.courses.length}
              icon={Icon}
              as={H}
              id={`group-${g.id}`}
              className="mb-5"
              action={
                onSeeAll && g.courses.length > 1 ? (
                  <button
                    type="button"
                    onClick={() => onSeeAll(g.id)}
                    className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-1 rounded-xl px-3 text-sm font-bold text-primary transition-colors hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    See all<span className="sr-only"> {g.label} courses</span> <ArrowRight className="size-4" aria-hidden="true" />
                  </button>
                ) : null
              }
            />
            <ul className={row}>
              {shown.map((c, i) => (
                <li key={c.id} className={item}>
                  <CourseCard course={c} index={i} to={courseHref(c)} />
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

        <Reveal className="mt-12 space-y-5">
          <PriceStrip />
          <div className="flex justify-center">
            <Button to="/tracks" size="lg" variant="brandOutline" rightIcon={ArrowRight}>
              Browse all courses
            </Button>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
