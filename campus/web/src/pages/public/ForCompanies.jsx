import { ArrowRight, BadgeCheck, ClipboardList, FileCheck2, MessagesSquare, ShieldCheck, UserCheck, Workflow } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHero } from "@/components/marketing/primitives";
import { Img } from "@/components/marketing/Img";
import { Band, SectionHead, StepCards } from "@/components/marketing/discover/kit";
import { CATALANCE_URL } from "@/lib/catalance";

/**
 * For Businesses (spec §4.1): managed talent and PM-led delivery. Client briefs are captured by Catalance,
 * so "Share a Project" goes to the Catalance brief flow; a Catalance project manager matches verified Campus talent.
 */
const BRIEF_URL = `${CATALANCE_URL}/service`;

const STEPS = [
  { icon: ClipboardList, title: "Share your project", body: "Tell us what you need, your budget and your deadline. It takes a few minutes on Catalance." },
  { icon: UserCheck, title: "A project manager plans it", body: "A Catalance PM scopes the work, agrees the price with you and picks verified talent." },
  { icon: Workflow, title: "Work is delivered and checked", body: "The PM reviews every delivery against your acceptance criteria before it reaches you." },
  { icon: FileCheck2, title: "You accept, then pay out", body: "Payout to the freelancer happens only after you accept the work." },
];

const WHY = [
  { icon: BadgeCheck, t: "Verified skills", d: "Talent has passed a practical, rubric-scored assessment for the skill and level you need." },
  { icon: ShieldCheck, t: "One accountable manager", d: "Your PM owns scope, quality and timelines. You don't manage freelancers yourself." },
  { icon: MessagesSquare, t: "Clear terms", d: "Deliverables, revisions and deadlines are agreed before work starts." },
];

export default function ForCompanies() {
  return (
    <>
      <PageHero
        eyebrow="For businesses"
        title="Managed talent, PM-led delivery"
        description="Share your project. A Catalance project manager delivers it with verified talent, trained in Campus courses built around each Catalance service."
        actions={
          <Button href={BRIEF_URL} size="lg" rightIcon={ArrowRight}>
            Share a Project
          </Button>
        }
        aside={<Img photo="officeTeam" alt="" ratio="4/3" priority sizes="(min-width:1024px) 45vw, 100vw" />}
      />

      <section className="container-campus py-14 sm:py-20">
        <SectionHead kicker="How it works" title="From brief to accepted work" />
        <StepCards steps={STEPS} className="mt-10" />
      </section>

      <Band tone="soft">
        <div className="grid gap-10 lg:grid-cols-2 lg:items-center lg:gap-16">
          <div>
            <SectionHead align="left" kicker="Why Catalance" title="Quality you can count on" />
            <ul className="mt-8 space-y-6">
              {WHY.map((w) => (
                <li key={w.t} className="flex gap-4">
                  <w.icon className="mt-0.5 size-5 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />
                  <div>
                    <h3 className="font-display text-lg font-semibold">{w.t}</h3>
                    <p className="mt-1 text-[15px] leading-relaxed text-muted">{w.d}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
          <Img photo="professional" alt="" ratio="4/3" sizes="(min-width:1024px) 45vw, 100vw" />
        </div>
      </Band>

      <section className="container-campus py-14 sm:py-20">
        <div className="flex flex-col gap-6 rounded-2xl border border-line bg-surface-2 px-6 py-8 sm:px-10 sm:py-10 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl">
            <h2 className="font-display text-2xl leading-tight font-bold tracking-tight sm:text-3xl">Have a project in mind?</h2>
            <p className="mt-2 text-base text-muted">Design, marketing, websites and business support. Tell us what you need.</p>
          </div>
          <Button href={BRIEF_URL} size="lg" rightIcon={ArrowRight} className="shrink-0">
            Share a Project
          </Button>
        </div>
      </section>
    </>
  );
}
