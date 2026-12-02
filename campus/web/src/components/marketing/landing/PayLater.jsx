import { ArrowRight, Check } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { formatINR } from "@/lib/utils";
import { usePlatformConfig } from "@/lib/platform";
import { Reveal } from "../primitives";
import { COURSE_PRICE_INR, SERVICES_COUNT, priceParts } from "../launch";

/**
 * Orange pricing band. Learn & Earn launch: every course ₹1,999 + GST, paid in full before the batch starts.
 * Kept under the old export name so imports stay stable; "study now, pay later" was removed (spec §9.4).
 */
export function PayLater() {
  const { pricing, payments, assessment } = usePlatformConfig();
  const { fee, gst, total, gstPercent } = priceParts(pricing.gstPercent ?? 18, COURSE_PRICE_INR);
  const advance = payments?.advancePercent ?? 100;
  const reassessments = Math.max(0, (assessment?.maxAttempts ?? 2) - 1);

  return (
    <section id="pricing-band" className="relative isolate overflow-hidden bg-primary py-20 text-primary-fg sm:py-28">
      <div className="pointer-events-none absolute -top-1/2 -right-1/4 -z-10 size-[900px] rounded-full bg-[radial-gradient(closest-side,rgb(255_255_255/0.16),transparent)]" aria-hidden="true" />
      <div className="container-campus grid items-center gap-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-16">
        <Reveal>
          <p className="eyebrow mb-4 !text-primary-fg/75">Pricing</p>
          <h2 className="text-3xl leading-[1.1] font-medium tracking-tight text-balance sm:text-5xl">
            Every course, <em className="accent !text-primary-fg">one price</em>
          </h2>
          <p className="mt-4 text-base text-primary-fg/85 sm:text-lg">
            Every course {formatINR(fee)} + GST. Pay once, learn with your batch.
          </p>
          <ul className="mt-8 space-y-3 text-[15px]">
            {[
              advance >= 100 ? "Paid in full before your batch starts" : `${advance}% paid before your batch starts`,
              "Dated batches with limited seats",
              reassessments ? `Final assessment and ${reassessments === 1 ? "one reassessment" : `${reassessments} reassessments`} included` : "Final assessment included",
            ].map((t) => (
              <li key={t} className="flex items-center gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-fg/15">
                  <Check className="size-3.5" strokeWidth={2.5} aria-hidden="true" />
                </span>
                {t}
              </li>
            ))}
          </ul>
        </Reveal>

        <Reveal delay={0.08} className="text-fg">
          <div className="overflow-hidden rounded-3xl bg-surface shadow-[0_40px_80px_-40px_rgb(0_0_0/0.45)]">
            <div className="p-6 sm:p-8">
              <p className="text-sm font-medium">Any course, any batch</p>
              <p className="mt-1 text-sm text-muted">Same fee for all {SERVICES_COUNT} Catalance service courses.</p>
            </div>
            <dl className="grid grid-cols-3 gap-3 border-t border-line bg-surface-2/50 p-6 sm:gap-4 sm:p-8">
              <div>
                <dt className="text-xs text-muted">Course fee</dt>
                <dd className="mt-1 text-xl font-medium tracking-tight tabular-nums sm:text-3xl">{formatINR(fee)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">GST ({gstPercent}%)</dt>
                <dd className="mt-1 text-xl font-medium tracking-tight tabular-nums sm:text-3xl">{formatINR(gst)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">You pay</dt>
                <dd className="mt-1 text-xl font-medium tracking-tight tabular-nums sm:text-3xl">{formatINR(total)}</dd>
              </div>
            </dl>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-6 py-5 sm:px-8">
              <p className="text-xs text-muted">
                Refunds follow the{" "}
                <Link to="/legal/refund" className="text-primary hover:underline">
                  refund policy
                </Link>
                .
              </p>
              <Button to="/pricing" variant="link" rightIcon={ArrowRight} className="px-0">
                See pricing
              </Button>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
