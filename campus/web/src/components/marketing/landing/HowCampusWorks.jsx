import { motion, useReducedMotion } from "framer-motion";
import { ArrowRight, BadgeCheck, BriefcaseBusiness, CalendarDays, Compass, PlayCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Reveal } from "../primitives";
import { Img } from "../Img";
import { NoGuarantee } from "../NoGuarantee";

/* Small product moments shown under each photo. */
function LessonChip() {
  return (
    <div className="flex items-center gap-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
        <PlayCircle className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium">Live class · Week 2</p>
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-surface-3">
          <div className="h-full w-2/5 rounded-full bg-primary" />
        </div>
      </div>
      <span className="text-[11px] text-subtle">7 min</span>
    </div>
  );
}
function ChooseChip() {
  return (
    <div className="flex items-center gap-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
        <Compass className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium">SEO</p>
        <p className="truncate text-[11px] text-muted">₹1,999 + GST</p>
      </div>
    </div>
  );
}
function BatchChip() {
  return (
    <div className="flex items-center gap-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
        <CalendarDays className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium">Batch confirmed</p>
        <p className="text-[11px] text-muted">Your seat is held</p>
      </div>
    </div>
  );
}
function OfferChip() {
  return (
    <div className="flex items-center gap-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-surface-2 text-muted">
        <BriefcaseBusiness className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium">Project offer</p>
        <p className="text-[11px] text-muted">Payout shown before you accept</p>
      </div>
    </div>
  );
}
function CertChip() {
  return (
    <div className="flex items-center gap-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
        <BadgeCheck className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium">Skill verified</p>
        <p className="text-[11px] text-muted">Passed the final assessment</p>
      </div>
    </div>
  );
}

// Learn & Earn journey (Dec 2026 launch): Pick a course → Join a batch → Learn with a mentor → Get verified → Earn on Catalance projects
const STEPS = [
  { icon: Compass, title: "Pick a course", text: "One course for each Catalance service. ₹1,999 + GST.", photo: "mobileLearner", pos: "50% 25%", Chip: ChooseChip },
  { icon: CalendarDays, title: "Join a batch", text: "Choose a dated batch and pay to hold your seat. Seats are limited.", photo: "womanHome", pos: "50% 35%", Chip: BatchChip },
  { icon: PlayCircle, title: "Learn with a mentor", text: "Practical lessons and tasks with a working freelancer and your batch.", photo: "mentorTeaching", pos: "55% 35%", Chip: LessonChip },
  { icon: BadgeCheck, title: "Get verified", text: "Pass the final practical assessment and complete your profile.", photo: "graduateWoman", pos: "60% 25%", Chip: CertChip },
  { icon: BriefcaseBusiness, title: "Earn on Catalance projects", text: "Verified learners can be offered real client projects when work fits their skill.", photo: "mentorPortrait", pos: "45% 30%", Chip: OfferChip },
];

/** Horizontal timeline: a line with five numbered stops, each with a photo and a product moment. */
export function HowCampusWorks() {
  const reduce = useReducedMotion();
  return (
    <section id="how-campus-works" className="py-20 sm:py-28">
      <div className="container-campus">
        <Reveal className="mx-auto max-w-2xl text-center">
          <p className="eyebrow mb-4">How it works</p>
          <h2 className="text-3xl leading-[1.1] font-medium tracking-tight text-balance sm:text-5xl">From first lesson to <em className="accent">first project</em></h2>
        </Reveal>

        <div className="relative mt-14 sm:mt-16">
          {/* Timeline rail (desktop) */}
          <div className="absolute top-5 right-[10%] left-[10%] hidden h-px bg-line-strong lg:block" aria-hidden="true">
            <motion.div
              className="h-full origin-left bg-primary"
              initial={reduce ? false : { scaleX: 0 }}
              whileInView={{ scaleX: 1 }}
              viewport={{ once: true, margin: "-120px" }}
              transition={{ duration: 1.4, ease: [0.22, 1, 0.36, 1] }}
            />
          </div>

          <ol className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-2 sm:gap-x-6 sm:gap-y-12 sm:overflow-visible sm:px-0 lg:grid-cols-5 lg:gap-x-5 [&::-webkit-scrollbar]:hidden">
            {STEPS.map((s, i) => (
              <Reveal as="li" key={s.title} delay={i * 0.08} className="relative w-[78%] shrink-0 snap-start sm:w-auto">
                <div className="flex flex-col items-start lg:items-center">
                  <span className="relative z-10 flex size-10 items-center justify-center rounded-full bg-primary text-sm font-medium text-primary-fg shadow-[0_0_0_6px_var(--bg)] tabular-nums">{i + 1}</span>
                </div>
                <div className="mt-5">
                  <Img photo={s.photo} ratio="4/3" sizes="(min-width: 1024px) 230px, (min-width: 640px) 45vw, 78vw" position={s.pos} credit="tr" icon={s.icon} className="rounded-2xl border-0" />
                  <div className="relative mx-3 -mt-7 rounded-xl border border-line bg-surface p-3 shadow-[0_10px_30px_-16px_rgb(0_0_0/0.3)]">
                    <s.Chip />
                  </div>
                </div>
                <h3 className="mt-5 text-xl font-medium tracking-tight lg:text-center">{s.title}</h3>
                <p className="mt-1 text-[15px] text-muted lg:text-center">{s.text}</p>
              </Reveal>
            ))}
          </ol>
        </div>

        <div className="mt-12 text-center">
          <NoGuarantee className="mx-auto max-w-xl" />
          <Button to="/how-it-works" variant="link" rightIcon={ArrowRight} className="mt-3">
            See how it works in detail
          </Button>
        </div>
      </div>
    </section>
  );
}
