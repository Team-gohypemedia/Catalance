import { ArrowRight, Check } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { formatINR } from "@/lib/utils";
import { usePlatformConfig } from "@/lib/platform";
import { Reveal } from "../primitives";
import { COURSE_PRICE_INR, SERVICES_COUNT, priceParts } from "../launch";

/**
 * Pricing card. Learn & Earn launch: every course ₹1,999 + GST, paid in full before the batch starts.
 * Kept under the old export name so imports stay stable; "study now, pay later" was removed (spec §9.4).
 */
export function PayLater() {
  const { pricing, payments, assessment } = usePlatformConfig();
  const { fee, gst, total, gstPercent } = priceParts(pricing.gstPercent ?? 18, COURSE_PRICE_INR);
  const advance = payments?.advancePercent ?? 100;
  const reassessments = Math.max(0, (assessment?.maxAttempts ?? 2) - 1);

  const points = [
    advance >= 100 ? "Paid in full before your batch starts" : `${advance}% paid before your batch starts`,
    "Dated batches with limited seats",
    reassessments ? `Final assessment and ${reassessments === 1 ? "one reassessment" : `${reassessments} reassessments`} included` : "Final assessment included",
    "Certificate and verified skill when you pass",
  ];

  return (
    <section id="pricing-band" className="border-y border-line bg-surface-2 py-14 sm:py-20">
      <div className="container-campus">
        <Reveal className="grid overflow-hidden rounded-2xl border border-line bg-surface shadow-sm lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="p-6 sm:p-10">
            <h2 className="font-display text-[1.75rem] leading-tight font-bold tracking-tight text-balance text-fg sm:text-4xl">One price for every course</h2>
            <p className="mt-2 text-base text-muted">
              Same fee for all {SERVICES_COUNT} Catalance service courses. Pay once, learn with your batch.
            </p>
            <ul className="mt-6 space-y-3 text-[15px] text-fg">
              {points.map((t) => (
                <li key={t} className="flex items-start gap-3">
                  <Check className="mt-0.5 size-5 shrink-0 text-success" strokeWidth={2.2} aria-hidden="true" />
                  {t}
                </li>
              ))}
            </ul>
          </div>

          <div className="flex flex-col justify-center border-t border-line bg-surface-2/60 p-6 sm:p-10 lg:border-t-0 lg:border-l">
            <dl className="divide-y divide-line text-[15px]">
              <div className="flex items-center justify-between gap-4 pb-3">
                <dt className="text-muted">Course fee</dt>
                <dd className="font-semibold text-fg tabular-nums">{formatINR(fee)}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-3">
                <dt className="text-muted">GST ({gstPercent}%)</dt>
                <dd className="font-semibold text-fg tabular-nums">{formatINR(gst)}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 pt-4">
                <dt className="font-semibold text-fg">You pay</dt>
                <dd className="font-display text-3xl font-bold tracking-tight text-fg tabular-nums">{formatINR(total)}</dd>
              </div>
            </dl>
            <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
              <Button to="/pricing" variant="primary" size="lg" rightIcon={ArrowRight} className="font-display rounded-lg font-semibold">
                See pricing
              </Button>
              <p className="text-sm text-muted">
                Refunds follow the{" "}
                <Link to="/legal/refund" className="font-medium text-primary hover:underline">
                  refund policy
                </Link>
                .
              </p>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
