import { useEffect, useId, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import { formatINR } from "@/lib/utils";
import { usePlatformConfig } from "@/lib/platform";
import { InkCta, PageHero, Reveal } from "@/components/marketing/primitives";
import { NoGuarantee } from "@/components/marketing/NoGuarantee";
import { CourseGroups } from "@/components/marketing/landing/ServiceCourses";
import { COURSE_PRICE_INR, SERVICES_COUNT } from "@/components/marketing/launch";

/**
 * /tracks — the public course list for the Learn & Earn launch: one course per Catalance service, grouped by
 * service family, each ₹1,999 + GST in dated batches. `?q=` filters (hero search sends guests here).
 * Legacy track pages (/tracks/:slug) still resolve.
 */
export default function Tracks() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") || "";
  const [draft, setDraft] = useState(q);
  const { isAuthed } = useAuth();
  const { flags } = usePlatformConfig();
  const id = useId();
  useEffect(() => setDraft(q), [q]);

  const apply = (value) => {
    const v = value.trim();
    setParams(v ? { q: v } : {}, { replace: true });
  };

  return (
    <>
      <PageHero
        eyebrow="Learn & Earn"
        title={
          <>
            Learn what Catalance clients <em className="accent">hire for</em>
          </>
        }
        description={`${SERVICES_COUNT} courses, one for each Catalance service. Every course ${formatINR(COURSE_PRICE_INR)} + GST, in dated batches with limited seats.`}
      >
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            apply(draft);
          }}
          className="mx-auto mt-10 flex h-12 max-w-xl items-center gap-2 rounded-2xl border border-line-strong bg-surface p-1.5 pl-4 transition-colors focus-within:border-primary focus-within:ring-4 focus-within:ring-ring"
        >
          <Search className="size-4.5 shrink-0 text-subtle" strokeWidth={1.75} aria-hidden="true" />
          <label htmlFor={id} className="sr-only">
            Search courses
          </label>
          <input
            id={id}
            type="search"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Search a service, e.g. SEO or Voice Agent"
            className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-fg placeholder:text-subtle focus:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          {q && (
            <button
              type="button"
              onClick={() => apply("")}
              aria-label="Clear search"
              className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          )}
          <button
            type="submit"
            className="flex h-full shrink-0 cursor-pointer items-center rounded-xl bg-primary px-4 text-sm font-medium text-primary-fg transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
          >
            Search
          </button>
        </form>
      </PageHero>

      <section className="container-campus pb-20 sm:pb-28" aria-label="Courses">
        <CourseGroups
          q={q}
          headingLevel={2}
          emptyAction={
            q ? (
              <Button onClick={() => apply("")} variant="outline">
                Show all courses
              </Button>
            ) : (
              <Button to="/contact" variant="brandOutline">
                Ask about the next batch
              </Button>
            )
          }
        />
        <div className="mt-12 flex flex-col items-center gap-2 text-center">
          <p className="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-full border border-line bg-surface px-4 py-1.5 text-sm shadow-sm">
            <span className="font-medium">Every course {formatINR(COURSE_PRICE_INR)} + GST.</span>
            <span className="text-muted">Pay once, learn with your batch.</span>
          </p>
          {!isAuthed && <p className="text-sm text-muted">Log in with your Catalance account to see batch dates and join one.</p>}
          {flags.aspirants && (
            <p className="text-sm text-muted">
              Preparing for a government exam?{" "}
              <Link to="/aspirants" className="text-primary hover:underline">
                See how Campus fits around your prep
              </Link>
            </p>
          )}
        </div>
      </section>

      <section className="border-y border-line bg-surface-2/40 py-20 sm:py-28">
        <div className="container-campus">
          <Reveal className="mx-auto max-w-2xl text-center">
            <p className="eyebrow">Before you pick</p>
            <h2 className="mt-3 text-3xl leading-[1.1] font-medium tracking-tight text-balance sm:text-5xl">
              Same price. <em className="accent">Your choice.</em>
            </h2>
            <p className="mt-4 text-base text-balance text-muted sm:text-lg">Choose the service you want to work in. The fee, the batch rules and the assessment are the same for every course.</p>
          </Reveal>
          <div className="mx-auto mt-12 grid max-w-4xl gap-4 sm:grid-cols-3">
            {[
              ["Dated batches", "Each course starts on fixed dates. Seats in every batch are limited."],
              ["Paid before you start", "Pay in full before your batch starts. GST is shown separately."],
              ["Verified, then offers", "Pass the final assessment to get verified and become eligible for Catalance projects."],
            ].map(([t, d], i) => (
              <Reveal key={t} delay={i * 0.05} className="rounded-2xl border border-line bg-surface p-6">
                <h3 className="font-medium tracking-tight">{t}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">{d}</p>
              </Reveal>
            ))}
          </div>
          <NoGuarantee className="mx-auto mt-8 max-w-xl text-center" />
          <div className="mt-8 flex justify-center">
            <Button to="/how-it-works" size="lg" variant="brandOutline" rightIcon={ArrowRight}>
              How Learn &amp; Earn works
            </Button>
          </div>
        </div>
      </section>

      <InkCta
        title={
          <>
            Pick a course. <em className="accent">Join a batch.</em>
          </>
        }
        description={`Every course ${formatINR(COURSE_PRICE_INR)} + GST. Seats in each batch are limited.`}
        primary={{ to: isAuthed ? "/app/catalog" : "/login?next=%2Fapp%2Fcatalog", label: isAuthed ? "Open the catalogue" : "Log in to join a batch" }}
        secondary={{ to: "/pricing", label: "See pricing" }}
      />
    </>
  );
}
