import { Link } from "react-router-dom";
import { ArrowRight, BadgeCheck, BriefcaseBusiness, CalendarDays, ClipboardCheck, Compass, Eye, FileText, IndianRupee, MessagesSquare, PlayCircle, RotateCcw, Scale, ShieldCheck, Users, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Faq, InkCta, PageHero } from "@/components/marketing/primitives";
import { Img } from "@/components/marketing/Img";
import { SECTION_PHOTOS } from "@/components/marketing/photos";
import { NoGuarantee } from "@/components/marketing/NoGuarantee";
import { Band, FeatureGrid, SectionHead } from "@/components/marketing/discover/kit";
import { usePlatformConfig } from "@/lib/platform";
import { COURSE_PRICE_INR, priceParts } from "@/components/marketing/launch";
import { formatINR } from "@/lib/utils";

const SectionHeader = ({ eyebrow, title, description, ...rest }) => <SectionHead kicker={eyebrow} title={title} description={description} {...rest} />;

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
        title="Learn the skill. Get verified. Earn."
        description="Pick a course, join a batch, learn with a mentor, get verified and become eligible for real Catalance projects."
        actions={
          <>
            <Button to="/tracks" size="lg" rightIcon={ArrowRight}>
              See the courses
            </Button>
            <Button to="/pricing" size="lg" variant="outline">
              Pricing
            </Button>
          </>
        }
        aside={<Img photo={SECTION_PHOTOS.onlineLesson} alt="" ratio="4/3" priority sizes="(min-width:1024px) 45vw, 100vw" />}
      />

      <section className="container-campus py-14 sm:py-20" aria-label="The five steps">
        <div className="grid gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:items-center lg:gap-16">
          <Img photo="mentorTeaching" alt="" ratio="4/5" position="35% 50%" sizes="(min-width:1024px) 40vw, 100vw" className="max-lg:hidden" />
          <div>
            <SectionHead align="left" kicker="Five steps" title="From your first lesson to real client work" />
            <ol className="mt-8 space-y-6">
              {STEPS.map((s, i) => (
                <li key={s.title} className="flex gap-4">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-soft text-sm font-bold text-primary tabular-nums" aria-hidden="true">
                    {i + 1}
                  </span>
                  <div className="min-w-0 border-b border-line pb-6">
                    <h3 className="font-display text-lg font-semibold">
                      <span className="sr-only">Step {i + 1}: </span>
                      {s.title}
                    </h3>
                    <p className="mt-1 text-[15px] leading-relaxed text-muted">{s.body}</p>
                  </div>
                </li>
              ))}
            </ol>
            <NoGuarantee />
          </div>
        </div>
      </section>

      <Band tone="soft">
        <SectionHeader eyebrow="The assessment" title="Clear rules, fair results" description="The same rubric for everyone. Paying or finishing lessons never verifies a skill on its own." />
        <FeatureGrid cols={4} className="mt-10" items={rules(assessment).map((f) => ({ icon: f.icon, title: f.title, body: f.body }))} />
      </Band>

      <Band>
        <div className="mx-auto grid max-w-7xl gap-4 lg:grid-cols-2">
          {[
            {
              kicker: "What verified means",
              tone: "success",
              icon: ShieldCheck,
              title: "A skill someone checked",
              items: [
                [ClipboardCheck, "You passed the final practical assessment for that skill and level, scored by an evaluator."],
                [ShieldCheck, "You completed your profile. Paying or finishing lessons never verifies a skill on its own."],
                [Eye, "Your verification shows on your profile, and anyone can check it with its code."],
              ],
              foot: <p className="mt-6 text-xs text-muted">A Campus verification is a skill credential, not a degree or a government diploma.</p>,
            },
            {
              kicker: "How earning works",
              tone: "primary",
              icon: BriefcaseBusiness,
              title: "Real projects, through Catalance",
              items: [
                [BriefcaseBusiness, "When a Catalance client project needs your verified skill, a project manager can send you an offer."],
                [IndianRupee, "Every offer shows the exact payout, the deliverables and the deadline before you accept."],
                [Scale, "You can decline an offer without penalty. Accepted work follows the project policy."],
              ],
              foot: (
                <>
                  <NoGuarantee className="mt-6" />
                  <p className="mt-2 text-xs text-muted">
                    Read the{" "}
                    <Link to="/legal/project" className="font-semibold text-primary hover:underline">
                      project policy
                    </Link>
                    .
                  </p>
                </>
              ),
            },
          ].map((c) => (
            <div key={c.title} className="flex h-full flex-col rounded-xl border border-line bg-surface p-6 sm:p-8">
              <p className="text-sm font-semibold text-primary">{c.kicker}</p>
              <h2 className="font-display mt-1 text-2xl leading-tight font-bold tracking-tight">{c.title}</h2>
              <ul className="mt-5 space-y-3 text-[15px] leading-relaxed">
                {c.items.map(([Icon, t]) => (
                  <li key={t} className="flex gap-3">
                    <Icon className="mt-1 size-4 shrink-0 text-muted" strokeWidth={2} aria-hidden="true" />
                    <span className="text-fg/90">{t}</span>
                  </li>
                ))}
              </ul>
              {c.foot}
            </div>
          ))}
        </div>
      </Band>

      {together.length > 0 && (
        <Band tone="soft">
          <SectionHeader eyebrow="Support" title="You're not alone" description="Help is built into every step." />
          <FeatureGrid cols={together.length > 2 ? 3 : 2} className="mx-auto mt-10 max-w-6xl" items={together.map((f) => ({ icon: f.icon, title: f.title, body: f.body }))} />
        </Band>
      )}

      <Band>
        <SectionHeader eyebrow="Questions" title="Before you start" />
        <div className="mx-auto mt-10 max-w-3xl">
          <Faq items={content.faqs.slice(0, 6)} />
          <p className="mt-6 text-center text-sm text-muted">
            Refunds follow the{" "}
            <Link to="/legal/refund" className="text-primary hover:underline">
              refund and cancellation policy
            </Link>
            .{" "}
            <Link to="/faqs" className="font-semibold text-primary hover:underline">
              All FAQs
            </Link>
          </p>
        </div>
      </Band>

      <InkCta
        title="Pick a course. Join a batch."
        description={`Every course ${formatINR(fee)} + GST. Pay once, learn with your batch.`}
        primary={{ to: "/tracks", label: "See the courses" }}
        secondary={{ to: "/pricing", label: "See pricing" }}
      />
    </>
  );
}
