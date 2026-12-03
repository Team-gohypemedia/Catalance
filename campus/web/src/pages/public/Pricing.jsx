import { ArrowRight, BadgeCheck, BriefcaseBusiness, CalendarDays, Check, ClipboardCheck, Compass, CreditCard, Landmark, ReceiptText, RotateCcw, ShoppingCart, Users } from "lucide-react";
import { Link } from "react-router-dom";
import { formatINR } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Faq, InkCta, PageHero } from "@/components/marketing/primitives";
import { Band, FeatureGrid, SectionHead, StepCards } from "@/components/marketing/discover/kit";
import { COURSE_PRICE_INR, SERVICES_COUNT, priceParts } from "@/components/marketing/launch";
import { usePlatformConfig } from "@/lib/platform";

/**
 * Pricing — Learn & Earn launch: every course is ₹1,999 + GST, sold per dated batch with limited seats,
 * paid in full before the batch starts. Refund policy unchanged (linked). GST % and advance % come from settings.
 */
export default function Pricing() {
  const { pricing, payments, assessment, content } = usePlatformConfig();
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

  const seatSteps = [
    { icon: Compass, title: "Pick a course", body: `Any of the ${SERVICES_COUNT} courses. Same fee for all of them.` },
    { icon: CalendarDays, title: "Choose a batch", body: "Each batch has a start date and a fixed number of seats." },
    { icon: ShoppingCart, title: "Add to cart and pay", body: `${payRule}. You can buy more than one course in one payment.` },
    { icon: BadgeCheck, title: "Seat confirmed", body: "Your seat is confirmed when your payment is. Then you learn with your batch." },
  ];

  return (
    <>
      <PageHero
        align="left"
        eyebrow="Pricing"
        title="One course, one price"
        description={`Every course ${formatINR(fee)} + GST. Pay once, learn with your batch. No hidden charges.`}
        actions={
          <>
            <Button to="/tracks" size="lg" rightIcon={ArrowRight}>
              See the courses
            </Button>
            <Button href="#payment" size="lg" variant="outline">
              Payment options
            </Button>
          </>
        }
        aside={
          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-sm">
              <div className="border-b border-line px-6 py-6 sm:px-8">
                <p className="text-sm font-medium text-muted">Any of the {SERVICES_COUNT} courses</p>
                <p className="mt-2 flex items-baseline gap-2">
                  <span className="font-display text-5xl leading-none font-bold tracking-tight tabular-nums">{formatINR(fee)}</span>
                  <span className="text-base font-medium text-muted">+ GST</span>
                </p>
                <p className="mt-2 text-sm text-muted">One for each Catalance service, from Branding Kit to Voice Agent.</p>
              </div>
              <dl className="divide-y divide-line px-6 text-sm sm:px-8">
                <div className="flex justify-between gap-4 py-3">
                  <dt className="text-muted">Course fee</dt>
                  <dd className="font-semibold tabular-nums">{formatINR(fee)}</dd>
                </div>
                <div className="flex justify-between gap-4 py-3">
                  <dt className="text-muted">GST ({gstPercent}%)</dt>
                  <dd className="font-semibold tabular-nums">{formatINR(gst)}</dd>
                </div>
                <div className="flex justify-between gap-4 py-3.5">
                  <dt className="font-bold">Total you pay</dt>
                  <dd className="font-display text-xl font-bold tabular-nums">{formatINR(total)}</dd>
                </div>
              </dl>
              <div className="border-t border-line bg-surface-2 px-6 py-5 sm:px-8">
                <p className="text-sm font-semibold">What's included</p>
                <ul className="mt-3 space-y-2.5 text-sm">
                  {included.map((f) => (
                    <li key={f} className="flex gap-2.5">
                      <Check className="mt-0.5 size-4 shrink-0 text-success" strokeWidth={2.5} aria-hidden="true" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-4 text-xs font-semibold text-muted">{payRule}.</p>
              </div>
          </div>
        }
      />

      <Band tone="soft">
        <SectionHead kicker="Batches and seats" title="How batches and seats work" description="Every course runs in dated batches. Seats are limited, so pick early." />
        <StepCards steps={seatSteps} className="mt-10" />
        <FeatureGrid
          cols={4}
          className="mt-4"
          items={rules.map((r) => ({ icon: r.icon, title: r.title, body: r.body }))}
        />
        <p className="mx-auto mt-6 max-w-2xl text-center text-sm text-muted">
          Read the{" "}
          <Link to="/legal/refund" className="font-semibold text-primary hover:underline">
            refund and cancellation policy
          </Link>{" "}
          before you pay.
        </p>
      </Band>

      <Band id="payment" className="scroll-mt-24">
        <SectionHead kicker="Payment options" title="Pay the way that suits you" description="Both options pay for your whole cart in one go. GST is shown on your receipt." />
        <div className="mx-auto mt-10 grid max-w-5xl gap-4 md:grid-cols-2">
          {[
            {
              icon: CreditCard,
              tone: "primary",
              title: "Pay online",
              tag: "Instant",
              body: "Pay securely through Razorpay at checkout. Your seat is confirmed as soon as the payment goes through.",
              points: ["Secure Razorpay checkout", "Seat confirmed right away", "Receipt by email and in Payments"],
            },
            {
              icon: Landmark,
              tone: "violet",
              title: "Bank transfer or UPI",
              tag: "Verified by our team",
              body: "Choose the offline option at checkout, pay using the details shown, then enter your UTR or reference number.",
              points: ["Add your checkout ID in the payment note", "Our team checks the payment", "Seat confirmed after verification"],
            },
          ].map((o) => (
            <div key={o.title} className="flex h-full flex-col rounded-xl border border-line bg-surface p-6 sm:p-7">
              <div className="flex items-center justify-between gap-3">
                <o.icon className="size-6 text-primary" strokeWidth={1.75} aria-hidden="true" />
                <span className="rounded-md bg-surface-2 px-2 py-0.5 text-xs font-medium text-muted">{o.tag}</span>
              </div>
              <h3 className="font-display mt-4 text-xl font-bold tracking-tight">{o.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{o.body}</p>
              <ul className="mt-5 space-y-2.5 border-t border-line pt-5 text-sm">
                {o.points.map((pt) => (
                  <li key={pt} className="flex gap-2.5">
                    <Check className="mt-0.5 size-4 shrink-0 text-success" strokeWidth={2.5} aria-hidden="true" />
                    {pt}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Band>

      <Band tone="soft">
        <SectionHead
          kicker="After the course"
          title="Get verified, then earn"
          description="The fee covers your learning and assessment. Earning comes from Catalance project offers once you are verified."
        />
        <StepCards
          cols={3}
          className="mx-auto mt-10 max-w-6xl"
          steps={[
            { icon: ClipboardCheck, title: "Pass the assessment", body: "One practical task, scored on a published rubric." },
            { icon: BadgeCheck, title: "Get verified", body: "Complete your profile. Anyone can check your verification with its code." },
            { icon: BriefcaseBusiness, title: "Receive project offers", body: "When client work fits your skill. Every offer shows the payout before you accept." },
          ]}
        />
        <p className="mx-auto mt-6 max-w-xl text-center text-xs text-muted">{content.noGuarantee}</p>
      </Band>

      <Band>
        <SectionHead kicker="Questions" title="About fees and batches" />
        <div className="mx-auto mt-10 max-w-3xl">
          <Faq items={faqs} />
        </div>
      </Band>

      <InkCta
        title="Pick a course. Join a batch."
        description={`Every course ${formatINR(fee)} + GST. Seats in each batch are limited.`}
        primary={{ to: "/tracks", label: "See the courses" }}
        secondary={{ to: "/how-it-works", label: "How It Works" }}
      />
    </>
  );
}
