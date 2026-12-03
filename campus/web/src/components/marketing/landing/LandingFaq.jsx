import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePlatformConfig } from "@/lib/platform";
import { Faq, Reveal } from "../primitives";
import { NoGuarantee } from "../NoGuarantee";

/** FAQs come from admin settings (spec §1.1); content.js FAQ_ITEMS are no longer used here. */
export function LandingFaq() {
  const { content } = usePlatformConfig();
  return (
    <section id="faq" className="bg-surface py-14 sm:py-20">
      <div className="container-campus">
        <div className="grid gap-8 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] lg:gap-16">
          <Reveal>
            <h2 className="font-display text-[1.75rem] leading-tight font-bold tracking-tight text-balance text-fg sm:text-4xl">Frequently asked questions</h2>
            <p className="mt-2 text-base text-muted">Price, batches, payment, verification and how earning works.</p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Button href="#courses" size="lg" rightIcon={ArrowRight} className="font-display rounded-lg font-semibold">
                Explore courses
              </Button>
              <Button to="/faqs" variant="outline" size="lg" className="font-display rounded-lg font-semibold">
                All FAQs
              </Button>
            </div>
          </Reveal>
          <Reveal delay={0.04}>
            <Faq items={content.faqs.slice(0, 6)} />
            <NoGuarantee className="mt-6" />
          </Reveal>
        </div>
      </div>
    </section>
  );
}
