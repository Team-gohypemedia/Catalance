import { ArrowRight, BadgeCheck, BriefcaseBusiness, CalendarDays, Check, ClipboardCheck, ReceiptText, RotateCcw, Users } from "lucide-react";
import { Link } from "react-router-dom";
import { formatINR } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Faq, InkCta, PageHero, Reveal } from "@/components/marketing/primitives";
import { NoGuarantee } from "@/components/marketing/NoGuarantee";
import { COURSE_PRICE_INR, SERVICES_COUNT, priceParts } from "@/components/marketing/launch";
import { usePlatformConfig } from "@/lib/platform";

/**
 * Pricing — Learn & Earn launch: every course is ₹1,999 + GST, sold per dated batch with limited seats,
 * paid in full before the batch starts. Refund policy unchanged (linked). GST % and advance % come from settings.
 */
export default function Pricing() {
  const { pricing, payments, assessment } = usePlatformConfig();
  const { fee, gst, total, gstPercent } = priceParts(pricing.gstPercent ?? 18, COURSE_PRICE_INR);
  const advance = payments?.advancePercent ?? 100;
  const reassessments = Math.max(0, (assessment.maxAttempts ?? 2) - 1);
  const windowDays = assessment.reassessWindowDays ?? 14;
  const payRule = advance >= 100 ? "Paid in full before your batch starts" : `${advance}% paid before your batch starts`;

  const included = [
    "Practical lessons and tasks with a working mentor",
    "Learning alongside your batch, on fixed dates",
    reassessments ? `Final practical assessment, plus ${reassessments === 1 ? "one reassessment" : `${reassessments} reassessments`} within ${windowDays} days` : "Final practical assessment",
    "Skill verification when you pass and complete your profile",
    "Course certificate when you complete the course",
  ];

  const rules = [
    { icon: CalendarDays, title: "Dated batches", body: "Every course runs in batches with a start date. Pick the one that suits you." },
    { icon: Users, title: "Limited seats", body: "Each batch has a fixed number of seats. Your seat is confirmed when your payment clears." },
    { icon: ReceiptText, title: advance >= 100 ? "100% advance" : `${advance}% advance`, body: `${payRule}. ${gstPercent}% GST is shown separately and on your receipt.` },
    { icon: RotateCcw, title: "Refunds", body: "Refunds follow the Refund and Cancellation Policy, unchanged for batches. Read it before you pay." },
  ];

  const faqs = [
    { q: "Is every course the same price?", a: `Yes. All ${SERVICES_COUNT} courses, one for each Catalance service, cost ${formatINR(fee)} + ${gstPercent}% GST (${formatINR(total)} in total).` },
    {
      q: "When do I pay?",
      a: advance >= 100 ? "The full fee is paid before your batch starts. You get a receipt by email and in Payments." : `${advance}% of the fee is paid before your batch starts. The rest is shown at checkout.`,
    },
    { q: "What happens if a batch is full?", a: "A full batch can't be added to your cart or paid for. Choose the next batch of the same course." },
    { q: "Is GST included?", a: `No. Fees are shown without GST. ${gstPercent}% GST (${formatINR(gst)} per course) is added at checkout and shown on your receipt.` },
    {
      q: "What if I don't pass the assessment?",
      a: reassessments
        ? `Your fee includes ${reassessments === 1 ? "one reassessment" : `${reassessments} reassessments`} within ${windowDays} days. You get written feedback first.`
        : "You get written feedback on every attempt.",
    },
    { q: "Does paying verify my skill or guarantee projects?", a: "No. Only passing the final assessment and completing your profile verifies a skill. Verified learners become eligible for Catalance project offers; projects and earnings are not guaranteed." },
  ];

  return (
    <>
      <PageHero
        eyebrow="Pricing"
        title={
          <>
            One course, <em className="accent">one price</em>
          </>
        }
        description={`Every course ${formatINR(fee)} + GST. Pay once, learn with your batch.`}
        actions={
          <Button to="/tracks" size="xl" rightIcon={ArrowRight}>
            See the courses
          </Button>
        }
      />

      <section className="container-campus pb-16 sm:pb-24">
        <Reveal className="mx-auto grid max-w-5xl overflow-hidden rounded-2xl border border-line bg-surface md:grid-cols-2">
          <div className="p-6 sm:p-8">
            <p className="text-lg font-medium tracking-tight">Any of the {SERVICES_COUNT} courses</p>
            <p className="mt-1.5 text-sm text-muted">One for each Catalance service, from Branding Kit to Voice Agent.</p>
            <div className="mt-6 flex items-baseline gap-1.5">
              <span className="text-5xl font-medium tracking-tight tabular-nums">{formatINR(fee)}</span>
              <span className="text-sm text-muted">+ GST</span>
            </div>
            <p className="mt-1 text-sm text-muted">
              Total {formatINR(total)} with {gstPercent}% GST ({formatINR(gst)})
            </p>
            <p className="mt-6 text-sm font-medium">{payRule}.</p>
          </div>
          <div className="border-t border-line bg-surface-2/50 p-6 sm:p-8 md:border-t-0 md:border-l">
            <p className="text-sm font-medium">What's included</p>
            <ul className="mt-4 space-y-3 text-sm">
              {included.map((f) => (
                <li key={f} className="flex gap-3">
                  <Check className="mt-0.5 size-4 shrink-0 text-primary" strokeWidth={2.25} aria-hidden="true" />
                  <span>{f}</span>
                </li>
              ))}
            </ul>
          </div>
        </Reveal>

        <div className="mx-auto mt-12 grid max-w-5xl gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {rules.map((r, i) => (
            <Reveal key={r.title} delay={i * 0.05} className="rounded-2xl border border-line bg-surface p-6">
              <span className="flex size-10 items-center justify-center rounded-full bg-surface-2 text-primary">
                <r.icon className="size-4.5" strokeWidth={1.75} aria-hidden="true" />
              </span>
              <h2 className="mt-5 font-medium tracking-tight">{r.title}</h2>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{r.body}</p>
            </Reveal>
          ))}
        </div>
        <p className="mx-auto mt-6 max-w-2xl text-center text-sm text-muted">
          Read the{" "}
          <Link to="/legal/refund" className="text-primary hover:underline">
            refund and cancellation policy
          </Link>{" "}
          before you pay.
        </p>
      </section>

      <section className="border-y border-line bg-surface-2/40 py-20 sm:py-28">
        <div className="container-campus">
          <Reveal className="mx-auto max-w-2xl text-center">
            <p className="eyebrow">After the course</p>
            <h2 className="mt-3 text-3xl leading-[1.1] font-medium tracking-tight text-balance sm:text-5xl">
              Get verified, then <em className="accent">earn</em>
            </h2>
            <p className="mt-4 text-base text-balance text-muted sm:text-lg">The fee covers your learning and assessment. Earning comes from Catalance project offers once you are verified.</p>
          </Reveal>
          <div className="mx-auto mt-12 grid max-w-4xl gap-4 sm:grid-cols-3">
            {[
              [ClipboardCheck, "Pass the assessment", "One practical task, scored on a published rubric."],
              [BadgeCheck, "Get verified", "Complete your profile. Anyone can check your verification with its code."],
              [BriefcaseBusiness, "Receive project offers", "When client work fits your skill. Every offer shows the payout before you accept."],
            ].map(([Icon, t, d], i) => (
              <Reveal key={t} delay={i * 0.05} className="rounded-2xl border border-line bg-surface p-6">
                <span className="flex size-10 items-center justify-center rounded-full bg-surface-2 text-primary">
                  <Icon className="size-4.5" strokeWidth={1.75} aria-hidden="true" />
                </span>
                <h3 className="mt-5 font-medium tracking-tight">{t}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">{d}</p>
              </Reveal>
            ))}
          </div>
          <NoGuarantee className="mx-auto mt-8 max-w-xl text-center" />
        </div>
      </section>

      <section className="py-20 sm:py-28">
        <div className="container-campus">
          <Reveal className="mx-auto max-w-2xl text-center">
            <p className="eyebrow">Questions</p>
            <h2 className="mt-3 text-3xl leading-[1.1] font-medium tracking-tight text-balance sm:text-5xl">About fees and batches</h2>
          </Reveal>
          <Reveal className="mx-auto mt-12 max-w-3xl">
            <Faq items={faqs} />
          </Reveal>
        </div>
      </section>

      <InkCta
        title={
          <>
            Pick a course. <em className="accent">Join a batch.</em>
          </>
        }
        description={`Every course ${formatINR(fee)} + GST. Seats in each batch are limited.`}
        primary={{ to: "/tracks", label: "See the courses" }}
        secondary={{ to: "/how-it-works", label: "How It Works" }}
      />
    </>
  );
}
