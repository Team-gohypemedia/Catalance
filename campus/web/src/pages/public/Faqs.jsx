import { ArrowRight, LifeBuoy, ReceiptText } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Faq, PageHero } from "@/components/marketing/primitives";
import { NoGuarantee } from "@/components/marketing/NoGuarantee";
import { usePlatformConfig } from "@/lib/platform";
import { COURSE_PRICE_INR } from "@/components/marketing/launch";
import { formatINR } from "@/lib/utils";

/** Public FAQs (spec §4.1): payment, course, assessment, verification and project questions. Copy comes from settings. */
export default function Faqs() {
  const { content } = usePlatformConfig();
  return (
    <>
      <PageHero
        eyebrow="FAQs"
        title="Frequently asked questions"
        description="Learn & Earn: price, batches, payment, assessments, verification and how earning works."
        actions={
          <Button to="/tracks" size="lg" rightIcon={ArrowRight}>
            See the courses
          </Button>
        }
      />
      <section className="container-campus py-12 sm:py-16">
        <div className="mx-auto grid max-w-7xl gap-8 lg:grid-cols-[1fr_300px] lg:items-start">
          <div>
            <h2 className="sr-only">All questions</h2>
            <Faq items={content.faqs} />
            <NoGuarantee className="mt-6 text-center lg:text-left" />
          </div>
          <aside className="space-y-4 lg:sticky lg:top-28">
            <div className="rounded-xl border border-line bg-surface p-5">
              <ReceiptText className="size-5 text-primary" strokeWidth={1.75} aria-hidden="true" />
              <p className="font-display mt-3 text-base font-semibold">Every course {formatINR(COURSE_PRICE_INR)} + GST</p>
              <p className="mt-1 text-sm text-muted">
                Paid before your batch starts. Refunds follow the{" "}
                <Link to="/legal/refund" className="font-semibold text-primary hover:underline">
                  refund and cancellation policy
                </Link>
                .
              </p>
            </div>
            <div className="rounded-xl border border-line bg-surface p-5">
              <LifeBuoy className="size-5 text-primary" strokeWidth={1.75} aria-hidden="true" />
              <p className="font-display mt-3 text-base font-semibold">Still stuck?</p>
              <p className="mt-1 text-sm text-muted">Our support team can help with payments, batches and results.</p>
              <Button to="/contact" variant="outline" className="mt-4 w-full">
                Contact support
              </Button>
            </div>
          </aside>
        </div>
      </section>
    </>
  );
}
