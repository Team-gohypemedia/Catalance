import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, BookOpen, Check, ClipboardCheck, Compass, GraduationCap, ShieldCheck } from "lucide-react";
import { api } from "@/lib/api/client";
import { cn, formatCompact, formatINR } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/primitives";
import { EmptyState, ErrorState } from "@/components/ui/campus";
import { trackBySlug } from "@/components/marketing/data";
import { InkCta } from "@/components/marketing/primitives";
import { Img } from "@/components/marketing/Img";
import { TRACK_THUMBS } from "@/components/marketing/photos";
import { NoGuarantee } from "@/components/marketing/NoGuarantee";
import { Band, PriceStrip, SectionHead, StepCards } from "@/components/marketing/discover/kit";
import { CourseCard } from "@/components/learning/CourseCard";

// spec §1.1: learning → assessment → verification → eligibility (never a guaranteed job)
const JOURNEY = [
  { icon: BookOpen, title: "Learn", short: "Short lessons and practical tasks." },
  { icon: ClipboardCheck, title: "Submit", short: "One assessment, scored on a rubric." },
  { icon: ShieldCheck, title: "Get verified", short: "Pass to earn a skill badge." },
  { icon: Compass, title: "Project ready", short: "Become eligible for relevant projects." },
];

const SectionHeader = ({ eyebrow, title, description, ...rest }) => <SectionHead kicker={eyebrow} title={title} description={description} {...rest} />;

function Loading() {
  return (
    <div className="container-campus">
      <div className="mx-auto flex max-w-3xl flex-col items-center gap-5 py-20 sm:py-28">
        <Skeleton className="h-8 w-40 rounded-full" />
        <Skeleton className="h-16 w-full max-w-xl" />
        <Skeleton className="h-6 w-full max-w-md" />
        <Skeleton className="h-12 w-64 rounded-lg" />
      </div>
      <div className="grid gap-4 pb-20 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="h-64 rounded-2xl" />
        ))}
      </div>
    </div>
  );
}

export default function TrackDetail() {
  const { slug } = useParams();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["public", "track", slug], queryFn: () => api.get(`/api/tracks/${slug}`), retry: false });

  if (isLoading) return <Loading />;

  const fallback = trackBySlug(slug);
  let track = data;
  if (error) {
    if (fallback) track = { ...fallback, courses: [] };
    else if (error.status === 404)
      return (
        <div className="container-campus py-20">
          <EmptyState
            icon={Compass}
            title="We couldn't find that track"
            description="It may have been renamed. Browse all nine tracks instead."
            action={
              <Button to="/tracks" leftIcon={ArrowLeft}>
                All tracks
              </Button>
            }
          />
        </div>
      );
    else
      return (
        <div className="container-campus py-20">
          <ErrorState error={error} onRetry={refetch} />
        </div>
      );
  }

  const color = track.color || "#FF5A1F";
  const thumb = TRACK_THUMBS[track.slug] || null;
  const courses = track.courses || [];
  const outcomes = track.outcomes || [];
  const careers = track.careers || [];
  const stats = [
    track.durationWeeks ? `${track.durationWeeks} weeks` : null,
    `${track.coursesCount ?? courses.length} courses`,
    track.studentsCount ? `${formatCompact(track.studentsCount)} learners` : "New track",
    track.level || null,
  ].filter(Boolean);

  return (
    <>
      {/* Hero: plain white header with a real photo */}
      <section className="border-b border-line bg-surface">
        <div className="container-campus pt-6 pb-12 sm:pb-16">
          <Link
            to="/tracks"
            className="inline-flex h-10 items-center gap-1.5 rounded-lg text-sm font-medium text-muted transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <ArrowLeft className="size-4" aria-hidden="true" /> All courses
          </Link>
          <div className={cn("mt-6 grid items-center gap-10", thumb && "lg:grid-cols-[1.05fr_0.95fr] lg:gap-14")}>
            <div className="min-w-0 max-w-2xl">
              <p className="inline-flex items-center gap-2 text-sm font-semibold text-muted">
                <span className="size-2 rounded-full" style={{ background: color }} aria-hidden="true" />
                {track.category === "NON_TECH" ? "Non-tech track" : "Tech track"}
              </p>
              <h1 className="font-display mt-3 text-[2rem] leading-[1.12] font-bold tracking-tight text-balance sm:text-5xl">{track.title}</h1>
              {track.tagline && <p className="mt-4 max-w-2xl text-base text-muted sm:text-lg">{track.tagline}</p>}
              <p className="mt-4 text-sm text-muted">{stats.join(" · ")}</p>
              <div className="mt-7 flex flex-col gap-3 sm:flex-row">
                <Button href="#courses" size="lg" rightIcon={ArrowRight}>
                  View courses
                </Button>
                <Button to="/skills" size="lg" variant="outline">
                  Browse by skill
                </Button>
              </div>
            </div>
            {thumb ? <Img photo={thumb} alt="" ratio="4/3" priority sizes="(min-width:1024px) 45vw, 100vw" /> : null}
          </div>
        </div>
      </section>

      {/* Outcomes + careers */}
      <section className="py-14 sm:py-20">
        <div className="container-campus">
          <SectionHeader eyebrow="Outcomes" title="What you'll be able to do" description="Skills you can show in your work. Pay figures are indicative market data, not a promise." />
          <div className="mt-10 grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-line bg-surface p-6 sm:p-8">
              <p className="font-display text-lg font-semibold">You'll learn to</p>
              {outcomes.length ? (
                <ul className="mt-5 space-y-3.5">
                  {outcomes.map((o) => (
                    <li key={o} className="flex items-start gap-3 text-[15px]">
                      <Check className="mt-0.5 size-4 shrink-0 text-success" strokeWidth={2.5} aria-hidden="true" />
                      <span>{o}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 text-muted">Outcomes for this track are being finalised by our mentors.</p>
              )}
            </div>
            <div className="flex flex-col rounded-xl border border-line bg-surface p-6 sm:p-8">
              <p className="font-display text-lg font-semibold">Where it leads</p>
              {careers.length ? (
                <ul className="mt-3 divide-y divide-line">
                  {careers.map((c) => (
                    <li key={c.title} className="flex items-center justify-between gap-4 py-4">
                      <span className="min-w-0 text-[15px]">{c.title}</span>
                      <span className="shrink-0 text-right">
                        <span className="block font-medium tabular-nums">{formatINR(c.avgPayINR)}</span>
                        <span className="block text-xs text-muted">avg. per year</span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 text-muted">Our mentors are still compiling pay data for this track.</p>
              )}
              <p className="mt-auto pt-4 text-xs text-subtle">Indicative pay for India, from public job listings and Catalance freelancer earnings.</p>
            </div>
          </div>
        </div>
      </section>

      {/* Courses */}
      <section id="courses" className="scroll-mt-24 bg-surface-2 py-14 sm:py-20">
        <div className="container-campus">
        <SectionHeader eyebrow="The path" title="Courses in this track" description="Each course shows its level, length and fee. Each ends with an assessment." />
        <div className="mt-10">
          {courses.length === 0 ? (
            <EmptyState
              icon={GraduationCap}
              title="Courses are being added"
              description="Courses for this track open soon. Browse the skills that are open now."
              action={<Button to="/skills">See skills</Button>}
            />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {courses.map((c, i) => (
                <CourseCard key={c.id} course={c} index={i} />
              ))}
            </div>
          )}
          <PriceStrip className="mt-8" />
        </div>
        </div>
      </section>

      {/* Journey */}
      <Band>
        <SectionHeader eyebrow="After the course" title="From course to verified skill" description={`How a ${track.title} course leads to a verified skill.`} />
        <StepCards className="mt-10" steps={JOURNEY.map((j) => ({ icon: j.icon, title: j.title, body: j.short }))} />
        <NoGuarantee className="mx-auto mt-6 max-w-xl text-center" />
      </Band>

      <InkCta
        title={`Start ${track.title} this week`}
        description="Clear fees, a real assessment and a skill badge anyone can check."
        primary={{ to: `/app/catalog?track=${track.slug}`, label: "Explore courses" }}
        secondary={{ to: "/faqs", label: "Read FAQs" }}
      />
    </>
  );
}
