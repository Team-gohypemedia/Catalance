import { useEffect, useId, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, BadgeCheck, CalendarDays, ClipboardCheck, Search, SearchX, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import { cn, formatINR } from "@/lib/utils";
import { usePlatformConfig } from "@/lib/platform";
import { InkCta } from "@/components/marketing/primitives";
import { NoGuarantee } from "@/components/marketing/NoGuarantee";
import { CourseGroups, GROUP_ICON_FOR, usePublicCourses } from "@/components/marketing/landing/ServiceCourses";
import { COURSE_PRICE_INR, SERVICES_COUNT, SERVICE_GROUPS, groupCourses } from "@/components/marketing/launch";
import { CategoryTabs } from "@/components/marketing/discover/CategoryTabs";
import { FeatureGrid, PriceStrip, SectionHead } from "@/components/marketing/discover/kit";

/** Short, real search terms (each matches at least one course title). */
const POPULAR = ["SEO", "Video", "Web", "Flutter", "Automation", "Branding", "Ads"];

/**
 * /tracks — the public course catalogue for the Learn & Earn launch: one course per Catalance service, grouped by
 * service family, each ₹1,999 + GST in dated batches. `?q=` searches (hero search sends guests here), `?cat=` picks a
 * category. Cards link to the course page, which asks guests to sign in. Legacy track pages (/tracks/:slug) still resolve.
 */
export default function Tracks() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") || "";
  const cat = params.get("cat") || "all";
  const [draft, setDraft] = useState(q);
  const { isAuthed } = useAuth();
  const { flags } = usePlatformConfig();
  const id = useId();
  useEffect(() => setDraft(q), [q]);

  const { data } = usePublicCourses(q);
    const results = Array.isArray(data) ? data : [];
  const groups = groupCourses(results);

  const update = (patch) => {
    const next = { q, cat, ...patch };
    const out = {};
    if (next.q.trim()) out.q = next.q.trim();
    if (next.cat && next.cat !== "all") out.cat = next.cat;
    setParams(out, { replace: true });
  };
  const apply = (value) => update({ q: value });
  const pickCat = (value) => {
    update({ cat: value });
    document.getElementById("catalogue")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const tabs = [
    ...SERVICE_GROUPS.map((g) => ({ id: g.id, label: g.label, icon: GROUP_ICON_FOR(g.id), count: groups.find((x) => x.id === g.id)?.courses.length ?? 0 })),
    ...groups.filter((g) => !SERVICE_GROUPS.some((s) => s.id === g.id)).map((g) => ({ id: g.id, label: g.label, icon: GROUP_ICON_FOR(g.id), count: g.courses.length })),
  ];
  const activeGroup = cat !== "all" ? tabs.find((t) => t.id === cat) : null;
  const shownCount = activeGroup ? activeGroup.count : results.length;
  const filtering = Boolean(q.trim()) || Boolean(activeGroup);

  return (
    <>
      {/* Header: title, search, popular searches, category tabs (plain white, like a catalogue page) */}
      <section className="bg-surface">
        <div className="container-campus pt-8 pb-6 sm:pt-12 sm:pb-8">
          <h1 className="font-display text-[2rem] leading-tight font-bold tracking-tight sm:text-[2.75rem]">All courses</h1>
          <p className="mt-2 max-w-2xl text-base text-muted sm:text-lg">
            {SERVICES_COUNT} courses, one for each Catalance service. Every course {formatINR(COURSE_PRICE_INR)} + GST, in dated batches with limited seats.
          </p>

          <form
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              apply(draft);
            }}
            className="mt-6 flex h-12 max-w-2xl items-center gap-2 rounded-xl border border-line-strong bg-surface pl-4 transition-shadow focus-within:border-fg focus-within:ring-1 focus-within:ring-fg"
          >
            <Search className="size-5 shrink-0 text-subtle" strokeWidth={2} aria-hidden="true" />
            <label htmlFor={id} className="sr-only">
              Search courses
            </label>
            <input
              id={id}
              type="search"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Search for a course, e.g. SEO, Video, Flutter"
              className="h-full min-w-0 flex-1 bg-transparent text-base text-fg placeholder:text-subtle focus:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {(q || draft) && (
              <button
                type="button"
                onClick={() => {
                  setDraft("");
                  apply("");
                }}
                aria-label="Clear search"
                className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            )}
            <button
              type="submit"
              className="flex h-full shrink-0 cursor-pointer items-center rounded-r-xl bg-primary px-5 text-[15px] font-semibold text-primary-fg transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 sm:px-6"
            >
              Search
            </button>
          </form>

          <div className="-mx-4 mt-4 flex items-center gap-2 overflow-x-auto px-4 scrollbar-none sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
            <span className="mr-1 shrink-0 text-sm text-muted">Popular:</span>
            {POPULAR.map((term) => {
              const on = q.toLowerCase() === term.toLowerCase();
              return (
                <button
                  key={term}
                  type="button"
                  onClick={() => apply(term)}
                  aria-pressed={on}
                  className={cn(
                    "shrink-0 cursor-pointer rounded-md px-1.5 py-1 text-sm font-medium underline-offset-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                    on ? "text-primary underline" : "text-fg hover:text-primary hover:underline",
                  )}
                >
                  {term}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Category tabs (sticky under the site header) */}
      <div id="catalogue" className="sticky top-[68px] z-30 scroll-mt-20 border-b border-line bg-surface sm:top-20">
        <div className="container-campus py-3">
          <CategoryTabs tabs={tabs} value={activeGroup ? cat : "all"} onChange={pickCat} total={results.length} />
        </div>
      </div>

      <section className="container-campus pt-8 pb-16 sm:pb-24" aria-label="Courses">
        <PriceStrip className="mb-8" />

        {filtering && (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <p className="font-display text-lg font-bold tracking-tight sm:text-xl" aria-live="polite">
              {shownCount} {shownCount === 1 ? "course" : "courses"}
              {q.trim() ? <> for &ldquo;{q.trim()}&rdquo;</> : null}
              {activeGroup ? <span className="text-muted"> in {activeGroup.label}</span> : null}
            </p>
            <Button variant="outline" size="md" leftIcon={X} onClick={() => update({ q: "", cat: "all" })}>
              Clear filters
            </Button>
          </div>
        )}

        {activeGroup && activeGroup.count === 0 && results.length > 0 ? (
          <div className="flex flex-col items-center rounded-xl border border-line bg-surface px-6 py-14 text-center">
            <SearchX className="size-7 text-subtle" aria-hidden="true" />
            <h2 className="font-display mt-4 text-xl font-bold tracking-tight">No {activeGroup.label} course matches this search</h2>
            <p className="mt-2 max-w-md text-sm text-muted">Other categories have {results.length} matching {results.length === 1 ? "course" : "courses"}.</p>
            <Button className="mt-6" onClick={() => update({ cat: "all" })}>
              Show all categories
            </Button>
          </div>
        ) : (
          <CourseGroups
            q={q}
            headingLevel={2}
            group={activeGroup ? cat : undefined}
            rail={!filtering}
            onSeeAll={filtering ? undefined : pickCat}
            emptyAction={
              q ? (
                <Button onClick={() => update({ q: "", cat: "all" })} variant="outline">
                  Show all courses
                </Button>
              ) : (
                <Button to="/contact" variant="brandOutline">
                  Ask about the next batch
                </Button>
              )
            }
          />
        )}

        <div className="mt-12 flex flex-col items-center gap-2 text-center">
          {!isAuthed && (
            <p className="text-sm text-muted">
              <Link to="/login?next=%2Fapp%2Fcatalog" className="font-semibold text-primary hover:underline">
                Log in
              </Link>{" "}
              with your Catalance account to see batch dates and join one.
            </p>
          )}
          {flags.aspirants && (
            <p className="text-sm text-muted">
              Preparing for a government exam?{" "}
              <Link to="/aspirants" className="font-semibold text-primary hover:underline">
                See how Campus fits around your prep
              </Link>
            </p>
          )}
        </div>
      </section>

      <section className="border-t border-line bg-surface-2 py-14 sm:py-20">
        <div className="container-campus">
          <SectionHead
            kicker="Before you pick"
            title="Same price for every course"
            description="Choose the service you want to work in. The fee, the batch rules and the assessment are the same for every course."
          />
          <FeatureGrid
            className="mx-auto mt-10 max-w-6xl"
            items={[
              { icon: CalendarDays, title: "Dated batches", body: "Each course starts on fixed dates. Seats in every batch are limited." },
              { icon: ClipboardCheck, title: "Paid before you start", body: "Pay in full before your batch starts. GST is shown separately." },
              { icon: BadgeCheck, title: "Verified, then offers", body: "Pass the final assessment to get verified and become eligible for Catalance projects." },
            ]}
          />
          <NoGuarantee className="mx-auto mt-8 max-w-xl text-center" />
          <div className="mt-8 flex justify-center">
            <Button to="/how-it-works" size="lg" variant="outline" rightIcon={ArrowRight}>
              How Learn &amp; Earn works
            </Button>
          </div>
        </div>
      </section>

      <InkCta
        title="Pick a course. Join a batch."
        description={`Every course ${formatINR(COURSE_PRICE_INR)} + GST. Seats in each batch are limited.`}
        primary={{ to: isAuthed ? "/app/catalog" : "/login?next=%2Fapp%2Fcatalog", label: isAuthed ? "Open the catalogue" : "Log in to join a batch" }}
        secondary={{ to: "/pricing", label: "See pricing" }}
      />
    </>
  );
}
