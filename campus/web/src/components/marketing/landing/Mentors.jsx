import { useMemo } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Star, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import { api } from "@/lib/api/client";
import { Img, PhotoCredit } from "../Img";
import { MENTORS } from "../data";
import { MENTOR_PHOTOS } from "../photos";
import { Reveal } from "../primitives";
import { CarouselArrows, CarouselTrack, useCarousel } from "./Carousel";

const MENTOR_IDS = ["u_mentor", "m_2", "m_3", "m_4", "m_5", "m_6", "m_7", "m_8"];

/* Guests: a static list matching the seeded mentors (GET /api/mentors needs login). */
const STATIC = MENTORS.map((m, i) => ({
  id: MENTOR_IDS[i],
  name: MENTOR_PHOTOS[MENTOR_IDS[i]]?.alt || m.name,
  headline: m.role,
  skills: [m.skill],
}));

function MentorCard({ m, to }) {
  return (
    <div className="group/photo relative">
    <Link to={to} className="group block focus-visible:outline-none">
      <Img
        photo={MENTOR_PHOTOS[m.id]}
        alt={m.name}
        ratio="4/5"
        sizes="(min-width: 1024px) 230px, (min-width: 640px) 30vw, 62vw"
        widths={[480, 800]}
        position="50% 25%"
        credit={false}
        icon={UserRound}
        className="rounded-xl border border-line group-focus-visible:ring-2 group-focus-visible:ring-primary"
        imgClassName="transition-transform duration-500 group-hover:scale-[1.03] motion-reduce:transition-none"
      >
      </Img>
      <p className="mt-3 text-base font-semibold text-fg transition-colors group-hover:text-primary">{m.name}</p>
      <p className="mt-0.5 line-clamp-1 text-sm text-muted">{m.headline}</p>
      {m.skills?.[0] && <p className="mt-1 line-clamp-1 text-[13px] font-medium text-primary">{m.skills[0]}</p>}
      {m.rating || m.company ? (
      <p className="mt-1 flex items-center gap-1.5 text-[13px] text-subtle">
        {m.rating ? (
          <>
            <Star className="size-3.5 fill-warning text-warning" aria-hidden="true" />
            <span className="font-medium text-fg">{Number(m.rating).toFixed(1)}</span>
            <span aria-hidden="true">·</span>
          </>
        ) : null}
        {m.company ? <span className="truncate">{m.company}</span> : null}
      </p>
      ) : null}
    </Link>
      {/* Credit sits outside the link (no nested anchors), over the photo's bottom-right corner. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 aspect-[4/5]">
        <PhotoCredit
          photo={MENTOR_PHOTOS[m.id]}
          className="pointer-events-auto absolute right-2 bottom-2 z-20 opacity-0 transition-opacity duration-300 group-hover/photo:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-90"
        />
      </div>
    </div>
  );
}

export function Mentors() {
  const { isAuthed } = useAuth();
  const live = useQuery({ queryKey: ["mentors", "landing"], queryFn: () => api.get("/api/mentors"), enabled: isAuthed, retry: false, staleTime: 5 * 60_000 });

  const list = useMemo(() => {
    const items = Array.isArray(live.data) ? live.data : live.data?.items;
    if (!isAuthed || !items?.length) return STATIC;
    return items
      .filter((u) => MENTOR_PHOTOS[u.id])
      .slice(0, 8)
      .map((u) => ({
        id: u.id,
        name: u.name,
        headline: u.mentorProfile?.headline || u.headline,
        company: u.mentorProfile?.company || "",
        skills: u.mentorProfile?.expertise || u.skills || [],
        rating: u.mentorProfile?.rating,
      }));
  }, [live.data, isAuthed]);

  const carousel = useCarousel([list.length]);

  return (
    <section id="mentors" className="bg-surface py-14 sm:py-20">
      <div className="container-campus">
        <Reveal className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <h2 className="font-display text-[1.75rem] leading-tight font-bold tracking-tight text-balance text-fg sm:text-4xl">Learn from people who do the job</h2>
            <p className="mt-2 text-base text-muted">Working designers, marketers, editors and developers. Book a 1:1 when you are stuck.</p>
          </div>
          <CarouselArrows carousel={carousel} label="mentors" className="shrink-0" />
        </Reveal>

        <div className="mt-8">
          <CarouselTrack carousel={carousel} label="Mentors">
            {list.map((m) => (
              <li key={m.id} className="w-[62%] shrink-0 snap-start sm:w-[calc((100%-2.5rem)/3)] lg:w-[calc((100%-3.75rem)/4)] xl:w-[calc((100%-5rem)/5)] 2xl:w-[calc((100%-6.25rem)/6)]">
                <MentorCard m={m} to={isAuthed ? `/app/mentors/${m.id}` : "/signup"} />
              </li>
            ))}
          </CarouselTrack>
        </div>

        <div className="mt-6">
          <Button to={isAuthed ? "/app/mentors" : "/signup"} variant="outline" size="lg" rightIcon={ArrowRight} className="font-display rounded-lg font-semibold">
            {isAuthed ? "See all mentors" : "Sign up to book a mentor"}
          </Button>
        </div>
      </div>
    </section>
  );
}
