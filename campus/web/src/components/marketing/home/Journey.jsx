import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatINR } from "@/lib/utils";
import { Img } from "../Img";
import { SECTION_PHOTOS } from "../photos";
import { NoGuarantee } from "../NoGuarantee";
import { COURSE_PRICE_INR } from "../launch";
import { Reveal } from "../primitives";

const STEPS = [
  { title: "Enrol in a batch", text: `Pick a course and a dated batch. ${formatINR(COURSE_PRICE_INR)} + GST holds your seat.` },
  { title: "Learn with projects", text: "Short lessons and real tasks, with a working mentor and your batch." },
  { title: "Pass the assessment", text: "Do a final practical task. A mentor reviews it." },
  { title: "Get verified", text: "Earn your certificate and a verified skill on your profile." },
  { title: "Become eligible for projects", text: "Verified learners can be offered real Catalance client projects." },
];

/** "How Learn & Earn works": a real photo beside five numbered steps. */
export function Journey() {
  return (
    <section id="how-learn-earn-works" className="scroll-mt-24 border-y border-line bg-surface-2 py-14 sm:py-20">
      <div className="container-campus grid items-center gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-16">
        <Reveal className="order-2 lg:order-1">
          <Img
            photo={SECTION_PHOTOS.mentorPairing}
            alt="A mentor helping a learner at a laptop"
            ratio="4/3"
            sizes="(min-width: 1024px) 50vw, 100vw"
            position="45% 40%"
            className="rounded-2xl border-0"
          />
        </Reveal>

        <Reveal className="order-1 lg:order-2">
          <h2 className="font-display text-[1.75rem] leading-tight font-bold tracking-tight text-balance text-fg sm:text-4xl">How Learn &amp; Earn works</h2>
          <p className="mt-2 text-base text-muted">From your first lesson to real client work, in five steps.</p>

          <ol className="mt-7 space-y-5">
            {STEPS.map((s, i) => (
              <li key={s.title} className="flex gap-4">
                <span
                  className="font-display flex size-9 shrink-0 items-center justify-center rounded-full border border-line-strong bg-surface text-sm font-semibold text-fg tabular-nums"
                  aria-hidden="true"
                >
                  {i + 1}
                </span>
                <div className="min-w-0 pt-1">
                  <h3 className="text-base font-semibold text-fg">
                    <span className="sr-only">Step {i + 1}: </span>
                    {s.title}
                  </h3>
                  <p className="mt-0.5 text-sm leading-relaxed text-muted">{s.text}</p>
                </div>
              </li>
            ))}
          </ol>

          <NoGuarantee className="mt-6 max-w-xl" />
          <Button to="/how-it-works" variant="outline" size="lg" rightIcon={ArrowRight} className="font-display mt-6 rounded-lg font-semibold">
            See how it works in detail
          </Button>
        </Reveal>
      </div>
    </section>
  );
}
