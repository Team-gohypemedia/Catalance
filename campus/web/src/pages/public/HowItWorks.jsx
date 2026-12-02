import { Link } from "react-router-dom";
import { ArrowRight, BadgeCheck, BriefcaseBusiness, CalendarDays, ClipboardCheck, Compass, Eye, FileText, IndianRupee, MessagesSquare, PlayCircle, RotateCcw, Scale, ShieldCheck, Users, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Faq, InkCta, PageHero, Reveal } from "@/components/marketing/primitives";
import { NoGuarantee } from "@/components/marketing/NoGuarantee";
import { usePlatformConfig } from "@/lib/platform";
import { COURSE_PRICE_INR, priceParts } from "@/components/marketing/launch";
import { formatINR } from "@/lib/utils";

function SectionHeader({ eyebrow, title, description }) {
  return (
    <Reveal className="mx-auto max-w-2xl text-center">
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      <h2 className="mt-3 text-3xl leading-[1.1] font-medium tracking-tight text-balance sm:text-5xl">{title}</h2>
      {description && <p className="mt-4 text-base text-balance text-muted sm:text-lg">{description}</p>}
    </Reveal>
  );
}

/** Learn & Earn journey (Dec 2026 launch). */
const steps = (fee, advance) => [
  { icon: Compass, title: "Pick a course", body: `One course for each Catalance service. Every course is ${formatINR(fee)} + GST, with its outcome shown before you pay.` },
  { icon: CalendarDays, title: "Join a batch", body: `Choose a dated batch. Seats are limited, and the seat is yours once you pay (${advance >= 100 ? "in full" : `${advance}%`} before the batch starts).` },
  { icon: PlayCircle, title: "Learn with a mentor", body: "Practical lessons and tasks, taught by people who do the work, alongside your batch." },
  { icon: BadgeCheck, title: "Get verified", body: "Pass the final practical assessment and complete your profile. Anyone can check your verification with its code." },
  { icon: BriefcaseBusiness, title: "Earn on Catalance projects", body: "Verified learners can be offered real Catalance client projects. Every offer shows the payout before you accept." },
];

/** What the assessment rules look like, from settings (spec §8, §19 defaults). */
function rules(assessment) {
  const reassess = Math.max(0, (assessment.maxAttempts ?? 2) - 1);
  return [
    { icon: FileText, title: "One practical task", body: "A real-world brief with clear instructions and a rubric you can read before you start." },
    { icon: ClipboardCheck, title: `Pass at ${assessment.passScore ?? 70}/100`, body: "You also need every critical criterion met. Your feedback explains each score." },
    {
      icon: RotateCcw,
      title: reassess ? `${reassess === 1 ? "One reassessment" : `${reassess} reassessments`} included` : "Feedback on every attempt",
      body: `Didn't pass? Use the feedback and try again within ${assessment.reassessWindowDays ?? 14} days.`,
    },
    { icon: Scale, title: "Fair appeals", body: "Think a result is wrong? Appeal once. A different reviewer decides." },
  ];
}

const TOGETHER = [
  { icon: MessagesSquare, title: "Community Q&A", body: "Ask a question and get answers from other learners and mentors.", flag: "community" },
  { icon: Video, title: "1:1 mentor sessions", body: "Book a working professional for a portfolio review or a stuck task.", flag: "mentorBooking" },
  { icon: Users, title: "Cohorts", body: "Study groups with a lead mentor and a weekly schedule.", flag: "cohorts" },
];

export default function HowItWorks() {
  const { assessment, content, flags, payments, pricing } = usePlatformConfig();
  const { fee } = priceParts(pricing?.gstPercent ?? 18, COURSE_PRICE_INR);
  const STEPS = steps(fee, payments?.advancePercent ?? 100);
  const together = TOGETHER.filter((t) => flags[t.flag]);

  return (
    <>
      <PageHero
        eyebrow="How Learn & Earn works"
        title={
          <>
            Learn the skill. Get verified. <em className="accent">Earn.</em>
          </>
        }
        description="Pick a course, join a batch, learn with a mentor, get verified and become eligible for real Catalance projects."
        actions={
          <>
            <Button to="/tracks" size="xl" rightIcon={ArrowRight}>
              See the courses
            </Button>
            <Button to="/pricing" size="xl" variant="brandOutline">
              Pricing
            </Button>
          </>
        }
      />

      <section className="container-campus pb-20 sm:pb-28">
        <ol className="mx-auto grid max-w-5xl gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {STEPS.map((s, i) => (
            <Reveal as="li" key={s.title} delay={i * 0.05} className="flex h-full flex-col rounded-2xl border border-line bg-surface p-6">
              <div className="flex items-center justify-between gap-3">
                <span className="flex size-10 items-center justify-center rounded-full bg-surface-2 text-primary">
                  <s.icon className="size-4.5" strokeWidth={1.75} />
                </span>
                <span className="text-sm font-medium text-subtle tabular-nums">{i + 1}</span>
              </div>
              <h2 className="mt-6 text-lg font-medium tracking-tight">{s.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted">{s.body}</p>
            </Reveal>
          ))}
        </ol>
        <NoGuarantee className="mx-auto mt-8 max-w-xl text-center" />
      </section>

      <section className="border-y border-line bg-surface-2/40 py-20 sm:py-28">
        <div className="container-campus">
          <SectionHeader eyebrow="The assessment" title={<>Clear rules, <em className="accent">fair</em> results</>} description="The same rubric for everyone. Paying or finishing lessons never verifies a skill on its own." />
          <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {rules(assessment).map((f, i) => (
              <Reveal key={f.title} delay={i * 0.05} className="rounded-2xl border border-line bg-surface p-6 sm:p-7">
                <span className="flex size-10 items-center justify-center rounded-full bg-surface-2 text-primary">
                  <f.icon className="size-4.5" strokeWidth={1.75} />
                </span>
                <h3 className="mt-5 text-lg font-medium tracking-tight">{f.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">{f.body}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="container-campus py-20 sm:py-28">
        <div className="mx-auto grid max-w-5xl gap-4 lg:grid-cols-2">
          <Reveal className="rounded-2xl border border-line bg-surface p-6 sm:p-8">
            <p className="eyebrow">What verified means</p>
            <h2 className="mt-3 text-2xl leading-[1.15] font-medium tracking-tight sm:text-3xl">A skill someone checked</h2>
            <ul className="mt-6 space-y-4 text-sm leading-relaxed">
              {[
                [ClipboardCheck, "You passed the final practical assessment for that skill and level, scored by an evaluator."],
                [ShieldCheck, "You completed your profile. Paying or finishing lessons never verifies a skill on its own."],
                [Eye, "Your verification shows on your profile, and anyone can check it with its code."],
              ].map(([Icon, t]) => (
                <li key={t} className="flex gap-3">
                  <Icon className="mt-0.5 size-4 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />
                  <span className="text-muted">{t}</span>
                </li>
              ))}
            </ul>
            <p className="mt-6 text-xs text-muted">A Campus verification is a skill credential, not a degree or a government diploma.</p>
          </Reveal>
          <Reveal delay={0.06} className="rounded-2xl border border-line bg-surface p-6 sm:p-8">
            <p className="eyebrow">How earning works</p>
            <h2 className="mt-3 text-2xl leading-[1.15] font-medium tracking-tight sm:text-3xl">Real projects, through Catalance</h2>
            <ul className="mt-6 space-y-4 text-sm leading-relaxed">
              {[
                [BriefcaseBusiness, "When a Catalance client project needs your verified skill, a project manager can send you an offer."],
                [IndianRupee, "Every offer shows the exact payout, the deliverables and the deadline before you accept."],
                [Scale, "You can decline an offer without penalty. Accepted work follows the project policy."],
              ].map(([Icon, t]) => (
                <li key={t} className="flex gap-3">
                  <Icon className="mt-0.5 size-4 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />
                  <span className="text-muted">{t}</span>
                </li>
              ))}
            </ul>
            <NoGuarantee className="mt-6" />
            <p className="mt-2 text-xs text-muted">
              Read the{" "}
              <Link to="/legal/project" className="text-primary hover:underline">
                project policy
              </Link>
              .
            </p>
          </Reveal>
        </div>
      </section>

      {together.length > 0 && (
        <section className="container-campus py-20 sm:py-28">
          <SectionHeader eyebrow="Support" title={<>You're not <em className="accent">alone</em></>} description="Help is built into every step." />
          <div className={`mx-auto mt-14 grid max-w-5xl gap-4 sm:grid-cols-2 ${together.length > 2 ? "lg:grid-cols-3" : ""}`}>
            {together.map((f, i) => (
              <Reveal key={f.title} delay={i * 0.05} className="rounded-2xl border border-line bg-surface p-6 sm:p-7">
                <span className="flex size-10 items-center justify-center rounded-full bg-surface-2 text-primary">
                  <f.icon className="size-4.5" strokeWidth={1.75} />
                </span>
                <h3 className="mt-5 text-lg font-medium tracking-tight">{f.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">{f.body}</p>
              </Reveal>
            ))}
          </div>
        </section>
      )}

      <section className="container-campus border-t border-line py-20 sm:py-28">
        <SectionHeader eyebrow="Questions" title={<>Before you <em className="accent">start</em></>} />
        <Reveal className="mx-auto mt-12 max-w-3xl">
          <Faq items={content.faqs.slice(0, 6)} />
          <p className="mt-6 text-center text-sm text-muted">
            Refunds follow the{" "}
            <Link to="/legal/refund" className="text-primary hover:underline">
              refund and cancellation policy
            </Link>
            .{" "}
            <Link to="/faqs" className="text-primary hover:underline">
              All FAQs
            </Link>
          </p>
        </Reveal>
      </section>

      <InkCta
        title={
          <>
            Pick a course. <em className="accent">Join a batch.</em>
          </>
        }
        description={`Every course ${formatINR(fee)} + GST. Pay once, learn with your batch.`}
        primary={{ to: "/tracks", label: "See the courses" }}
        secondary={{ to: "/pricing", label: "See pricing" }}
      />
    </>
  );
}
