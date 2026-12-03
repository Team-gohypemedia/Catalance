import { useEffect, useState } from "react";
import { mentorPhotoSrc } from "@/components/community/mentor-utils";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { ArrowRight, Briefcase, CalendarClock, Gift, GraduationCap, Languages, Search, Star, Users } from "lucide-react";
import { api, qs } from "@/lib/api/client";
import { cn, formatNumber } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input, Select, Skeleton } from "@/components/ui/primitives";
import { Avatar, Switch } from "@/components/ui/overlays";
import { ErrorState } from "@/components/ui/campus";
import { StatRow, StatTile, WorkEmpty, WorkHero } from "@/components/work/WorkUI";
import { PriceTag } from "@/components/community/PriceTag";
import { EXPERTISE_CHIPS, formatSlot, langLabel } from "@/components/community/constants";

const LANGS = ["en", "hinglish", "hi", "ta", "te", "bn", "mr"];

export default function Mentors() {
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [expertise, setExpertise] = useState("");
  const [language, setLanguage] = useState("");
  const [free, setFree] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const filters = { q, expertise, language, free };
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["mentors", filters],
    queryFn: () => api.get(`/api/mentors${qs(filters)}`),
    placeholderData: (prev) => prev,
  });

  const clear = () => {
    setSearch("");
    setExpertise("");
    setLanguage("");
    setFree(false);
  };

  return (
    <div>
      <WorkHero
        eyebrow="Mentors"
        icon={GraduationCap}
        tone="success"
        title="Learn from working freelancers"
        description="Book a 1:1 to review your portfolio, price your work or get unstuck on a project. Many sessions are free."
      >
        <StatRow cols={3} className="grid-cols-3">
          <StatTile dense icon={Users} tone="success" label="Mentors" value={data ? data.length : "–"} />
          <StatTile dense icon={Gift} tone="primary" label="Free 1:1s" value={data ? data.filter((m) => !m.mentorProfile?.priceINR).length : "–"} />
          <StatTile dense icon={Languages} tone="sky" label="Languages" value={data ? new Set(data.flatMap((m) => m.mentorProfile?.languages || [])).size : "–"} />
        </StatRow>
      </WorkHero>

      {/* Filters */}
      <div className="flex flex-col gap-2.5 md:flex-row md:items-center">
        <div className="flex-1">
          <label htmlFor="mentor-search" className="sr-only">
            Search mentors
          </label>
          <Input id="mentor-search" leftIcon={Search} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name, skill or company" />
        </div>
        <div className="flex items-center gap-4">
          <label htmlFor="mentor-lang" className="sr-only">
            Language
          </label>
          <Select id="mentor-lang" value={language} onChange={(e) => setLanguage(e.target.value)} className="min-w-0 flex-1 md:w-44">
            <option value="">Any language</option>
            {LANGS.map((l) => (
              <option key={l} value={l}>
                {langLabel(l)}
              </option>
            ))}
          </Select>
          <label className="flex shrink-0 cursor-pointer items-center gap-2.5 text-sm text-muted">
            <Switch checked={free} onCheckedChange={setFree} aria-label="Free sessions only" />
            Free only
          </label>
        </div>
      </div>
      <div className="scrollbar-none -mx-4 mt-4 flex gap-1.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
        <Chip active={!expertise} onClick={() => setExpertise("")}>
          All
        </Chip>
        {EXPERTISE_CHIPS.map((e) => (
          <Chip key={e} active={expertise === e} onClick={() => setExpertise(expertise === e ? "" : e)}>
            {e}
          </Chip>
        ))}
      </div>

      <div className="mt-8">
        {isLoading ? (
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-72 rounded-2xl" />
            ))}
          </div>
        ) : error ? (
          <ErrorState error={error} onRetry={refetch} />
        ) : !data?.length ? (
          <WorkEmpty
            compact
            tone="success"
            icon={GraduationCap}
            title="No mentors match these filters"
            description="Try another skill or language, or ask your doubt in the community. Mentors answer there too."
            action={
              <Button variant="outline" onClick={clear}>
                Clear filters
              </Button>
            }
          />
        ) : (
          <>
            <p className="mb-4 text-sm font-medium text-muted">{data.length} mentors available</p>
            <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {data.map((m, i) => (
                <motion.div key={m.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, delay: Math.min(i, 8) * 0.03 }}>
                  <MentorCard mentor={m} />
                </motion.div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Chip({ active, children, ...props }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cn(
        "min-h-10 shrink-0 cursor-pointer rounded-full border px-4 text-sm font-semibold whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:outline-none",
        active ? "border-fg bg-fg text-bg" : "border-line bg-surface text-muted hover:border-line-strong hover:text-fg",
      )}
      {...props}
    >
      {children}
    </button>
  );
}


function MentorCard({ mentor }) {
  const p = mentor.mentorProfile || {};
  return (
    <Link
      to={`/app/mentors/${mentor.id}`}
      className="group relative flex h-full flex-col overflow-hidden rounded-xl border border-line bg-surface transition-colors hover:border-line-strong focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:outline-none"
    >
      <div className="relative flex flex-1 flex-col p-5 sm:p-6">
        <div className="flex items-end justify-between gap-3">
          <Avatar name={mentor.name} src={mentorPhotoSrc(mentor, 160)} size="lg" className="size-16" />
          <PriceTag price={p.priceINR} className="rounded-full border border-line px-2.5 py-1" />
        </div>
        <h3 className="mt-4 font-display text-lg font-bold tracking-tight text-fg group-hover:text-primary">{mentor.name}</h3>
        <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-muted">{p.headline || mentor.headline}</p>
        {(p.company || p.yearsExperience) && (
          <p className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-fg/70">
            <Briefcase className="size-3.5" aria-hidden="true" />
            {p.company}
            {p.yearsExperience ? `${p.company ? " · " : ""}${p.yearsExperience} yrs freelancing` : ""}
          </p>
        )}
        {(p.expertise || []).length > 0 && (
          <div className="mt-4 flex flex-wrap gap-1.5">
            {p.expertise.slice(0, 3).map((e) => (
              <span key={e} className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-fg/80">
                {e}
              </span>
            ))}
          </div>
        )}

        <div className="mt-auto pt-5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-4 text-xs text-muted">
            <span className="inline-flex items-center gap-1">
              <Star className="size-3.5 fill-warning text-warning" aria-hidden="true" />
              <span className="font-semibold text-fg">{Number(p.rating || 0).toFixed(1)}</span>
              <span className="text-subtle">({formatNumber(p.reviewsCount || 0)})</span>
            </span>
            <span className="text-line-strong" aria-hidden="true">·</span>
            <span>{formatNumber(p.sessionsCount || 0)} sessions</span>
            {(p.languages || []).length > 0 && (
              <>
                <span className="text-line-strong" aria-hidden="true">·</span>
                <span className="truncate">{(p.languages || []).map(langLabel).join(", ")}</span>
              </>
            )}
          </div>
          <p className="mt-2 flex items-center gap-1.5 truncate text-xs text-muted">
            <CalendarClock className="size-3.5 shrink-0 text-success" aria-hidden="true" />
            {mentor.nextAvailable ? (
              <>
                Next slot <span className="font-semibold text-fg">{formatSlot(mentor.nextAvailable.date, mentor.nextAvailable.time)}</span>
              </>
            ) : (
              "See availability"
            )}
          </p>
          <span className="mt-4 inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-primary text-sm font-semibold text-primary-fg transition-colors group-hover:bg-primary-hover">
            Book a session <ArrowRight className="size-4" aria-hidden="true" />
          </span>
        </div>
      </div>
    </Link>
  );
}
