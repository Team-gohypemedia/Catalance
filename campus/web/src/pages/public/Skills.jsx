import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BookOpen, Briefcase, Check, ClipboardCheck, Compass, Layers, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/primitives";
import { EmptyState, ErrorState } from "@/components/ui/campus";
import { InkCta, PageHero } from "@/components/marketing/primitives";
import { Img } from "@/components/marketing/Img";
import { NoGuarantee } from "@/components/marketing/NoGuarantee";
import { LEVEL_LABELS } from "@/components/learning/catalog-meta";
import { GROUP_THEMES, SERVICE_VISUALS } from "@/components/learning/course-visuals";
import { COURSE_PRICE_INR, groupOf } from "@/components/marketing/launch";
import { COURSE_PHOTOS, photoSrc, photoSrcSet } from "@/components/marketing/photos";
import { useAuth } from "@/context/AuthContext";
import { formatINR } from "@/lib/utils";
import { Band, SectionHead, StepCards } from "@/components/marketing/discover/kit";

/**
 * Spec §4.1 "Services / Skills": categories → skills, each with its level formats and the client services it supplies.
 * Only published skills show (launch a few at a time); the CTA goes to the course catalogue filtered by skill.
 */

const STEPS = [
  { icon: BookOpen, title: "Learn", body: "A short course with practical tasks." },
  { icon: ClipboardCheck, title: "Submit", body: "One assessment, scored on a clear rubric." },
  { icon: ShieldCheck, title: "Get verified", body: "Pass to earn a skill badge anyone can check." },
];

const SERVICE_TAG = /\s*·?\s*Catalance service:\s*([a-z0-9_]+)\s*$/i;

/** Split "… · Catalance service: seo" into the readable text and the service key (never shown raw). */
function parseClientServices(text = "") {
  const m = text.match(SERVICE_TAG);
  return { text: m ? text.replace(SERVICE_TAG, "").trim() : text, serviceKey: m ? m[1] : null };
}

/** Colour, icon and a friendly service name for a skill. */
function skillVisual(skill) {
  const { text, serviceKey } = parseClientServices(skill.clientServices || "");
  const v = SERVICE_VISUALS[serviceKey] || null;
  const g = groupOf({ serviceKey, title: skill.name, skill: { name: skill.name } });
  const groupId = GROUP_THEMES[g?.id] ? g.id : "other";
  return { text, serviceKey, serviceName: v?.short || null, icon: v?.icon || Layers, theme: GROUP_THEMES[groupId], groupId };
}

const capitalise = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);

/**
 * Skill card: the whole card is one link. Real photo of the service, what the skill is, its levels, the client work
 * it leads to, and the price line. Guests go to the public course list (no forced login); learners to the catalogue.
 */
function SkillCard({ skill, signedIn }) {
  const { text, serviceName, serviceKey, theme } = skillVisual(skill);
  const photo = COURSE_PHOTOS[serviceKey] || null;
  const items = text
    .split(",")
    .map((t) => capitalise(t.trim()))
    .filter(Boolean)
    .slice(0, 4);
  const count = skill.coursesCount || 0;
  const to = signedIn ? `/app/catalog?skill=${skill.slug}` : `/tracks?q=${encodeURIComponent(serviceName || skill.name)}`;
  return (
    <Link
      to={to}
      aria-label={`${skill.name}: view courses`}
      className="card-lift group flex h-full flex-col overflow-hidden rounded-xl border border-line bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <div className="relative aspect-[16/9] overflow-hidden" style={{ backgroundColor: photo?.color || theme.tint }}>
        {photo ? (
          <img
            src={photoSrc(photo, 640, { height: 360 })}
            srcSet={photoSrcSet(photo, [400, 640, 800])}
            sizes="(min-width: 1536px) 22vw, (min-width: 1024px) 30vw, (min-width: 640px) 48vw, 92vw"
            alt=""
            loading="lazy"
            decoding="async"
            className="absolute inset-0 size-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
          />
        ) : null}
        {serviceName ? (
          <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-md bg-white px-2 py-1 text-xs font-semibold text-[#1c1b1f] shadow-sm">
            <span className="size-1.5 rounded-full" style={{ background: theme.from }} aria-hidden="true" />
            {serviceName}
          </span>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col p-5">
        <h3 className="text-lg leading-snug font-semibold text-fg transition-colors group-hover:text-primary">{skill.name}</h3>
        {skill.description && <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-muted">{skill.description}</p>}

        {(skill.formats || []).length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs font-medium text-subtle">Levels</span>
            {skill.formats.map((f) => (
              <span key={f} className="rounded-md bg-surface-2 px-2 py-0.5 text-xs font-medium text-fg">
                {LEVEL_LABELS[f] || f}
              </span>
            ))}
          </div>
        )}

        {items.length > 0 && (
          <div className="mt-4 rounded-lg bg-surface-2/70 p-3.5">
            <p className="text-xs font-semibold text-fg">Work you can do for clients</p>
            <ul className="mt-2 grid gap-x-3 gap-y-1.5 text-sm text-muted sm:grid-cols-2">
              {items.map((it) => (
                <li key={it} className="flex items-start gap-1.5">
                  <Check className="mt-0.5 size-3.5 shrink-0 text-success" strokeWidth={2.5} aria-hidden="true" />
                  <span className="leading-snug">{it}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-auto flex items-center justify-between gap-3 pt-5">
          <span className="min-w-0 text-sm">
            {count ? (
              <>
                <span className="font-semibold text-fg">{count} course{count === 1 ? "" : "s"}</span>
                <span className="text-muted"> · {formatINR(COURSE_PRICE_INR)} + GST</span>
              </>
            ) : (
              <span className="text-muted">Courses coming soon</span>
            )}
          </span>
          <span className="inline-flex h-10 shrink-0 items-center gap-1 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-fg transition-colors group-hover:bg-primary-hover">
            View courses <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
          </span>
        </div>
      </div>
    </Link>
  );
}

/** Category header colour: the group most of its skills belong to. */
function categoryTheme(skills) {
  const counts = {};
  for (const s of skills) {
    const id = skillVisual(s).groupId;
    counts[id] = (counts[id] || 0) + 1;
  }
  const id = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || "other";
  const Icon = skills.map((s) => skillVisual(s).icon)[0] || Layers;
  return { theme: GROUP_THEMES[id], Icon };
}

export default function PublicSkills() {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["public", "categories"], queryFn: () => api.get("/api/categories"), staleTime: 300_000 });
  const categories = data || [];
  const skillsCount = categories.reduce((n, c) => n + (c.skills?.length || 0), 0);
  const { isAuthed } = useAuth();

  return (
    <>
      <PageHero
        eyebrow="Skills"
        title="Skills we teach and verify"
        description="Practical digital skills, taught in short courses and checked by a real assessment. Pass it and the skill is verified on your profile."
        actions={
          <>
            <Button to="/app/catalog" size="lg" rightIcon={ArrowRight}>
              Explore courses
            </Button>
            <Button to="/tracks" size="lg" variant="outline">
              Browse all courses
            </Button>
          </>
        }
        aside={<Img photo="heroStudentAlt" alt="" ratio="4/3" priority sizes="(min-width:1024px) 45vw, 100vw" className="max-lg:hidden" />}
      />

      {categories.length > 0 && (
        <nav aria-label="Jump to a category" className="sticky top-[68px] z-30 border-b border-line bg-surface sm:top-20">
          <div className="container-campus -mx-0 flex gap-2 overflow-x-auto py-3 scrollbar-none">
            {categories.map((c) => {
              const { theme } = categoryTheme(c.skills || []);
              return (
                <a
                  key={c.id}
                  href={`#cat-${c.slug || c.id}`}
                  className="inline-flex h-10 shrink-0 items-center gap-2 rounded-full border border-line bg-surface px-4 text-sm font-medium transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <span className="size-2 rounded-full" style={{ background: theme.from }} aria-hidden="true" />
                  {c.name}
                  <span className="text-xs text-subtle tabular-nums">{c.skills.length}</span>
                </a>
              );
            })}
          </div>
        </nav>
      )}

      <section className="container-campus py-12 sm:py-16">
        {error ? (
          <ErrorState error={error} onRetry={refetch} />
        ) : isLoading ? (
          <div className="space-y-12">
            {Array.from({ length: 2 }).map((_, i) => (
              <div key={i}>
                <Skeleton className="mb-6 h-16 w-full rounded-2xl" />
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                  {Array.from({ length: 3 }).map((__, j) => (
                    <Skeleton key={j} className="h-80 rounded-2xl" />
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : !skillsCount ? (
          <EmptyState icon={Compass} title="Skills are on their way" description="We are opening our first skills soon. Check back shortly." action={<Button to="/contact">Contact us</Button>} />
        ) : (
          <div className="space-y-12 sm:space-y-16">
            {categories.map((c) => {
              const { theme } = categoryTheme(c.skills);
              return (
                <section key={c.id} id={`cat-${c.slug || c.id}`} aria-labelledby={`cat-h-${c.id}`} className="scroll-mt-28">
                  <div className="mb-5">
                    <h2 id={`cat-h-${c.id}`} className="font-display flex items-center gap-2.5 text-xl leading-tight font-bold tracking-tight sm:text-2xl">
                      <span className="size-2.5 shrink-0 rounded-full" style={{ background: theme.from }} aria-hidden="true" />
                      {c.name}
                    </h2>
                    <p className="mt-1 text-sm text-muted">
                      {c.skills.length} skill{c.skills.length === 1 ? "" : "s"}
                    </p>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                    {c.skills.map((s) => (
                      <SkillCard key={s.id} skill={s} signedIn={isAuthed} />
                    ))}
                  </div>
                </section>
              );
            })}
            <p className="text-center text-sm text-muted">More skills open as client demand is confirmed.</p>
          </div>
        )}
      </section>

      <Band tone="soft">
        <SectionHead
          kicker="How it works"
          title="Learn, submit, get verified"
          description="Every skill follows the same clear path."
        />
        <StepCards steps={STEPS} cols={3} className="mx-auto mt-10 max-w-6xl" />
        <div className="mx-auto mt-4 flex max-w-6xl items-start gap-3 rounded-xl border border-line bg-surface p-5 text-sm">
          <Briefcase className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
          <p className="text-muted">Verified learners become eligible for Catalance client projects that need their skill.</p>
        </div>
        <NoGuarantee className="mx-auto mt-6 max-w-xl text-center" />
      </Band>

      <InkCta
        title="Pick a skill. Start this week."
        description="Short courses with clear prices. Questions first? Read the FAQs."
        primary={{ to: "/app/catalog", label: "Explore courses" }}
        secondary={{ to: "/faqs", label: "Read FAQs" }}
      />
    </>
  );
}
