import { ArrowRight, GraduationCap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import { formatINR } from "@/lib/utils";
import { COURSE_PRICE_INR } from "../launch";
import { Reveal } from "../primitives";
import { Img } from "../Img";
import { SECTION_PHOTOS } from "../photos";

export function FinalCta() {
  const { isAuthed } = useAuth();
  return (
    <section className="bg-surface pb-14 sm:pb-20" aria-labelledby="final-cta-title">
      <div className="container-campus">
        <Reveal className="grid overflow-hidden rounded-2xl border border-line bg-primary-soft lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
          <div className="flex flex-col justify-center px-6 py-10 sm:px-12 sm:py-14">
            <h2 id="final-cta-title" className="font-display text-[1.75rem] leading-tight font-bold tracking-tight text-balance text-fg sm:text-4xl">
              Learn the skill. Earn from real work.
            </h2>
            <p className="mt-3 max-w-lg text-base text-muted">
              Pick a course, join a dated batch and get verified for the work Catalance clients hire for. {formatINR(COURSE_PRICE_INR)} + GST per course.
            </p>
            <div className="mt-7 flex flex-col gap-3 sm:flex-row">
              <Button to={isAuthed ? "/app" : "/tracks"} size="lg" rightIcon={ArrowRight} className="font-display h-12 rounded-lg px-6 font-semibold">
                {isAuthed ? "Continue learning" : "Explore courses"}
              </Button>
              <Button to="/how-it-works" size="lg" variant="outline" className="font-display h-12 rounded-lg bg-surface px-6 font-semibold">
                How it works
              </Button>
            </div>
          </div>
          <Img
            photo={SECTION_PHOTOS.friendsStudying}
            alt="Friends studying together at a table"
            ratio="16/10"
            sizes="(min-width: 1024px) 45vw, 100vw"
            position="50% 35%"
            icon={GraduationCap}
            className="h-full rounded-none border-0"
          />
        </Reveal>
      </div>
    </section>
  );
}
