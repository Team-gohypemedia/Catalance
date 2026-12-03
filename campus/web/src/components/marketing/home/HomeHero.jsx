import { Fragment, useId, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, CalendarDays, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import { formatINR } from "@/lib/utils";
import { usePlatformConfig } from "@/lib/platform";
import { Img } from "../Img";
import { SECTION_PHOTOS } from "../photos";
import { NoGuarantee } from "../NoGuarantee";
import { COURSE_PRICE_INR } from "../launch";
import { searchHref } from "../landing/Hero";
import { POPULAR, shortDate, useHomeCourses } from "./home-data";

/** Hero title from settings, as plain text (the *asterisk* emphasis marks are dropped). */
const plainTitle = (title) => String(title || "").replace(/\*/g, "").trim();

/** Big search box + popular topic links. Guests search /tracks, signed-in learners the app catalogue. */
export function HomeSearch({ className }) {
  const { isAuthed } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const id = useId();
  return (
    <div className={className}>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          navigate(searchHref(q, isAuthed));
        }}
        className="flex h-14 items-center gap-2 rounded-xl border border-line-strong bg-surface p-1.5 pl-4 shadow-sm transition-colors focus-within:border-primary focus-within:ring-4 focus-within:ring-ring"
      >
        <Search className="size-5 shrink-0 text-muted" strokeWidth={2} aria-hidden="true" />
        <label htmlFor={id} className="sr-only">
          Search courses
        </label>
        <input
          id={id}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="What do you want to learn?"
          className="h-full min-w-0 flex-1 bg-transparent text-base text-fg placeholder:text-subtle focus:outline-none [&::-webkit-search-cancel-button]:hidden"
        />
        <button
          type="submit"
          className="font-display flex h-full shrink-0 cursor-pointer items-center gap-2 rounded-lg bg-primary px-4 text-[15px] font-semibold text-primary-fg transition-colors hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:outline-none sm:px-6"
        >
          <Search className="size-4 sm:hidden" aria-hidden="true" />
          <span className="max-sm:sr-only">Search</span>
        </button>
      </form>
      <p className="mt-3 text-sm leading-8 text-muted">
        <span className="mr-1.5">Popular:</span>
        {POPULAR.map((s, i) => (
          <Fragment key={s.label}>
            <Link
              to={searchHref(s.q, isAuthed)}
              className="rounded font-medium text-fg underline decoration-line-strong underline-offset-4 transition-colors hover:text-primary hover:decoration-primary focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none"
            >
              {s.label}
            </Link>
            {i < POPULAR.length - 1 && <span aria-hidden="true">, </span>}
          </Fragment>
        ))}
      </p>
    </div>
  );
}

/** Small white card on the hero photo: the soonest open batch (real data from the course list). */
function NextBatchCard({ soon }) {
  const left = typeof soon.batch.seatsLeft === "number" ? soon.batch.seatsLeft : null;
  return (
    <div className="absolute bottom-4 left-4 z-10 flex max-w-[calc(100%-2rem)] items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-fg shadow-md sm:bottom-6 sm:left-6">
      <CalendarDays className="size-5 shrink-0 text-primary" strokeWidth={2} aria-hidden="true" />
      <div className="min-w-0">
        <p className="text-sm font-semibold">Next batch starts {shortDate(soon.batch.startDate)}</p>
        <p className="truncate text-xs text-muted">
          {soon.course.title.split(":")[0]}
          {left !== null ? ` · ${left} ${left === 1 ? "seat" : "seats"} left` : ""}
        </p>
      </div>
    </div>
  );
}

/** Home hero: headline, search, CTA and one honest fact line on the left; one real learner photo on the right. */
export function HomeHero() {
  const data = useHomeCourses();
  const { isAuthed } = useAuth();
  const { content } = usePlatformConfig();
  const soon = data.soonest;

  const facts = [
    `${formatINR(COURSE_PRICE_INR)} + GST per course`,
    soon ? `Next batch ${shortDate(soon.batch.startDate)}` : "Dated batches, limited seats",
    "Certificate on passing",
  ];

  return (
    <section className="border-b border-line bg-surface">
      <div className="container-campus grid items-center gap-10 py-10 sm:py-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-16 lg:py-20 2xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] 2xl:gap-24">
        <div className="min-w-0 max-w-[640px] 2xl:max-w-[720px]">
          <p className="text-sm font-semibold text-primary">
            Learn &amp; Earn · {data.isLoading ? "a course" : `${data.count} courses`}, one for every Catalance service
          </p>
          <h1 className="font-display mt-3 text-[2.2rem] leading-[1.1] font-bold tracking-[-0.02em] text-balance text-fg sm:text-5xl lg:text-[3.4rem] 2xl:text-[3.75rem]">
            {plainTitle(content.hero.title)}
          </h1>
          <p className="mt-4 max-w-xl text-base leading-relaxed text-muted sm:text-lg">{content.hero.subtitle}</p>

          <HomeSearch className="mt-7" />

          <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
            {isAuthed ? (
              <>
                <Button to="/app" size="lg" rightIcon={ArrowRight} className="font-display h-12 rounded-lg px-6 font-semibold">
                  Continue learning
                </Button>
                <Button to="/app/catalog" size="lg" variant="outline" className="font-display h-12 rounded-lg px-6 font-semibold">
                  Explore courses
                </Button>
              </>
            ) : (
              <>
                <Button href="#courses" size="lg" rightIcon={ArrowRight} className="font-display h-12 rounded-lg px-6 font-semibold">
                  Explore courses
                </Button>
                <Button href="#how-learn-earn-works" size="lg" variant="outline" className="font-display h-12 rounded-lg px-6 font-semibold">
                  How it works
                </Button>
              </>
            )}
          </div>

          <p className="mt-6 flex flex-wrap gap-x-2 gap-y-1 text-sm font-medium text-fg">
            {facts.map((f, i) => (
              <Fragment key={f}>
                <span>{f}</span>
                {i < facts.length - 1 && (
                  <span className="text-subtle" aria-hidden="true">
                    ·
                  </span>
                )}
              </Fragment>
            ))}
          </p>
          <NoGuarantee className="mt-2 max-w-xl" />
        </div>

        <div className="min-w-0">
          <Img
            photo={SECTION_PHOTOS.heroLearner}
            alt="Student learning on a laptop on her college campus"
            ratio="4/3"
            priority
            sizes="(min-width: 1024px) 50vw, 100vw"
            widths={[480, 800, 1200, 1600]}
            position="30% 50%"
            credit="tr"
            className="rounded-2xl border-0"
          >
            {soon && <NextBatchCard soon={soon} />}
          </Img>
        </div>
      </div>
    </section>
  );
}
