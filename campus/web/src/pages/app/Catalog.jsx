import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Compass, LayoutGrid, Search, SlidersHorizontal, X } from "lucide-react";
import { api, qs } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorState } from "@/components/ui/campus";
import { Button } from "@/components/ui/button";
import { Select, Skeleton } from "@/components/ui/primitives";
import { CourseCard, CourseCardSkeleton } from "@/components/learning/CourseCard";
import { COURSE_LEVELS, LEVEL_LABELS } from "@/components/learning/catalog-meta";
import { courseVisual } from "@/components/learning/course-visuals";

function Chip({ active, onClick, children, theme, icon: Icon }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors",
        active ? "border-fg bg-fg text-bg" : "border-line bg-surface text-fg/80 hover:border-line-strong hover:text-fg",
      )}
    >
      {Icon ? <Icon className="size-4" aria-hidden="true" /> : null}
      {theme ? <span className="size-2 rounded-full" style={{ background: theme.from }} aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

// note: no bg-* utilities here, tailwind-merge would drop the Select's chevron background position
const quietSelect = "h-10 w-auto min-w-[9.5rem] max-w-[14rem] shrink-0 rounded-full border-line pl-4 text-sm font-medium text-muted shadow-sm hover:border-line-strong";
const activeSelect = "border-primary font-semibold text-primary ring-2 ring-[var(--ring)]";

// spec §13.1 discovery filters: duration and price bands map to the API's maxDays / minPrice / maxPrice
const DURATIONS = [
  ["10", "Up to 10 days"],
  ["15", "Up to 15 days"],
  ["20", "Up to 20 days"],
];
const PRICES = {
  free: { label: "Free", maxPrice: 0 },
  low: { label: "Under ₹3,000", minPrice: 1, maxPrice: 2999 },
  mid: { label: "₹3,000 to ₹6,000", minPrice: 3000, maxPrice: 6000 },
  high: { label: "Over ₹6,000", minPrice: 6001 },
};

export default function Catalog() {
  const [params, setParams] = useSearchParams();
  const get = (k) => params.get(k) || "";
  const q = get("q");
  const category = get("category");
  const skill = get("skill");
  const level = get("level");
  const days = get("days");
  const price = get("price");
  const open = get("open");
  const track = get("track"); // legacy links from older pages
  const sort = get("sort") || "popular";
  const [search, setSearch] = useState(q);
  useEffect(() => setSearch(q), [q]);

  const update = (patch) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };

  // debounce typing into the URL
  useEffect(() => {
    if (search === q) return;
    const t = setTimeout(() => update({ q: search.trim() }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const band = PRICES[price] || {};
  const filters = { q, category, skill, level, maxDays: days, minPrice: band.minPrice, maxPrice: band.maxPrice, open, track, sort: sort === "popular" ? "" : sort };
  const { data: courses, isLoading, error, refetch } = useQuery({ queryKey: ["courses", filters], queryFn: () => api.get(`/api/courses${qs(filters)}`) });

  // facet options: categories and skills that have listed courses
  const all = useQuery({ queryKey: ["courses", {}], queryFn: () => api.get("/api/courses"), staleTime: 300_000 });
  const facets = useMemo(() => {
    const cats = new Map();
    for (const c of all.data || []) {
      if (!c.skill?.category) continue;
      const key = c.skill.category.slug;
      if (!cats.has(key)) cats.set(key, { ...c.skill.category, theme: courseVisual(c).theme, skills: new Map() });
      cats.get(key).skills.set(c.skill.slug, c.skill);
    }
    return [...cats.values()].map((c) => ({ ...c, skills: [...c.skills.values()].sort((a, b) => a.name.localeCompare(b.name)) }));
  }, [all.data]);
  const skillOptions = category ? facets.find((c) => c.slug === category)?.skills || [] : facets.flatMap((c) => c.skills);
  const activeCategory = facets.find((c) => c.slug === category);
  const activeSkill = skillOptions.find((s) => s.slug === skill);

  const hasFilters = Boolean(q || category || skill || level || days || price || open || track);
  const clearAll = () => {
    setSearch("");
    setParams({}, { replace: true });
  };

  const activeFilters = [skill, level, days, price, open].filter(Boolean).length;

  return (
    <div>
      {/* Plain header with the big search */}
      <section className="mb-6 border-b border-line pb-6">
        <h1 className="font-display max-w-2xl text-2xl leading-tight font-bold tracking-tight text-balance sm:text-[30px]">Explore courses</h1>
        <p className="mt-1.5 max-w-xl text-sm text-muted sm:text-[15px]">Practical courses in dated batches. Pass the final assessment to get verified.</p>

        <div className="relative mt-5 max-w-2xl">
          <label htmlFor="catalog-search" className="sr-only">Search courses</label>
          <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-subtle" aria-hidden="true" />
          <input
            id="catalog-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search SEO, video editing, React"
            className="h-12 w-full rounded-lg border border-line-strong bg-surface pr-12 pl-12 text-base text-fg transition-colors placeholder:font-normal placeholder:text-subtle focus:border-primary focus:ring-4 focus:ring-[var(--ring)] focus:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          {search && (
            <button type="button" onClick={() => setSearch("")} className="absolute top-1/2 right-3 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-subtle hover:bg-surface-2 hover:text-fg" aria-label="Clear search">
              <X className="size-4" />
            </button>
          )}
        </div>
      </section>

      {/* Category pills */}
      <div>
        {all.isLoading ? (
          <div className="flex gap-2 overflow-hidden">
            {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-10 w-32 shrink-0 rounded-full" />)}
          </div>
        ) : (
          <div className="scrollbar-none -mx-4 flex items-center gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0" role="group" aria-label="Category">
            <Chip active={!category} onClick={() => update({ category: "", skill: "" })} icon={LayoutGrid}>All courses</Chip>
            {facets.map((c) => (
              <Chip key={c.slug} active={category === c.slug} onClick={() => update({ category: category === c.slug ? "" : c.slug, skill: "" })} theme={c.theme}>
                {c.name}
              </Chip>
            ))}
            {track && (
              <Chip active onClick={() => update({ track: "" })}>
                Track: {track.replace(/-/g, " ")} <X className="ml-1 size-3.5" aria-hidden="true" />
              </Chip>
            )}
          </div>
        )}
      </div>

      {/* Filters: one tidy row; scrolls sideways on phones */}
      <div className="mt-4 flex items-center gap-2">
        <span className="hidden shrink-0 items-center gap-1.5 pr-1 text-sm font-semibold text-fg sm:inline-flex">
          <SlidersHorizontal className="size-4 text-muted" aria-hidden="true" /> Filters
          {activeFilters ? <span className="rounded-full bg-primary px-1.5 py-px text-[11px] font-bold text-primary-fg tabular-nums">{activeFilters}</span> : null}
        </span>
        <div className="scrollbar-none -mx-4 flex flex-1 gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
          <label className="sr-only" htmlFor="f-skill">Skill</label>
          <Select id="f-skill" value={skill} onChange={(e) => update({ skill: e.target.value })} className={cn(quietSelect, skill && activeSelect)}>
            <option value="">All skills</option>
            {skillOptions.map((s) => (
              <option key={s.slug} value={s.slug}>{s.name}</option>
            ))}
          </Select>
          <label className="sr-only" htmlFor="f-level">Level</label>
          <Select id="f-level" value={level} onChange={(e) => update({ level: e.target.value })} className={cn(quietSelect, level && activeSelect)}>
            <option value="">All levels</option>
            {COURSE_LEVELS.map((l) => (
              <option key={l} value={l}>{LEVEL_LABELS[l]}</option>
            ))}
          </Select>
          <label className="sr-only" htmlFor="f-days">Duration</label>
          <Select id="f-days" value={days} onChange={(e) => update({ days: e.target.value })} className={cn(quietSelect, days && activeSelect)}>
            <option value="">Any duration</option>
            {DURATIONS.map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </Select>
          <label className="sr-only" htmlFor="f-price">Price</label>
          <Select id="f-price" value={price} onChange={(e) => update({ price: e.target.value })} className={cn(quietSelect, price && activeSelect)}>
            <option value="">Any price</option>
            {Object.entries(PRICES).map(([v, p]) => (
              <option key={v} value={v}>{p.label}</option>
            ))}
          </Select>
          <label className="sr-only" htmlFor="f-open">Enrolment</label>
          <Select id="f-open" value={open} onChange={(e) => update({ open: e.target.value })} className={cn(quietSelect, open && activeSelect)}>
            <option value="">Open or closed</option>
            <option value="1">Enrolment open</option>
            <option value="0">Enrolment closed</option>
          </Select>
        </div>
      </div>

      {/* Results bar */}
      <div className="mt-6 mb-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
        <p className="text-sm text-muted" aria-live="polite">
          <span className="font-display text-lg font-bold text-fg tabular-nums">{isLoading ? "…" : courses?.length ?? 0}</span>{" "}
          {isLoading ? "Finding courses" : `course${courses?.length === 1 ? "" : "s"}`}
          {activeSkill ? <> in <span className="font-semibold text-fg">{activeSkill.name}</span></> : activeCategory ? <> in <span className="font-semibold text-fg">{activeCategory.name}</span></> : null}
          {q && <> for “<span className="font-semibold text-fg">{q}</span>”</>}
        </p>
        <div className="flex items-center gap-2">
          {hasFilters && (
            <Button variant="ghost" size="sm" leftIcon={X} onClick={clearAll} className="h-10">
              Clear filters
            </Button>
          )}
          <label className="sr-only" htmlFor="f-sort">Sort by</label>
          <Select id="f-sort" value={sort} onChange={(e) => update({ sort: e.target.value === "popular" ? "" : e.target.value })} className={cn(quietSelect, "w-auto font-semibold text-fg")}>
            <option value="popular">Sort: Most popular</option>
            <option value="price">Sort: Lowest price</option>
            <option value="rating">Sort: Highest rated</option>
            <option value="new">Sort: Newest</option>
          </Select>
        </div>
      </div>

      {error ? (
        <ErrorState error={error} onRetry={refetch} />
      ) : isLoading ? (
        <div className="grid gap-5 sm:grid-cols-2 sm:gap-6 xl:grid-cols-3 2xl:grid-cols-4">
          {Array.from({ length: 6 }).map((_, i) => <CourseCardSkeleton key={i} />)}
        </div>
      ) : !courses?.length ? (
        <EmptyState
          icon={Compass}
          title="No courses match"
          description="Try another keyword or clear a filter."
          action={<Button variant="outline" onClick={clearAll}>Show all courses</Button>}
        />
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 sm:gap-6 xl:grid-cols-3 2xl:grid-cols-4">
          {courses.map((c, i) => <CourseCard key={c.id} course={c} index={i} />)}
        </div>
      )}
    </div>
  );
}
