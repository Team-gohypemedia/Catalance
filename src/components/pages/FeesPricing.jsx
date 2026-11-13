import { useEffect } from "react";
import { Badge } from "@/components/ui/badge";
import SeoMeta from "@/components/common/SeoMeta";
import { SEO_DATA } from "@/shared/lib/seo-config";
import IndianRupee from "lucide-react/dist/esm/icons/indian-rupee";

const Section = ({ title, children }) => (
  <div className="mb-10">
    <h2 className="mb-4 text-2xl font-bold text-gray-900 dark:text-white">
      {title}
    </h2>
    <div className="space-y-4 leading-relaxed text-gray-700 dark:text-neutral-300">
      {children}
    </div>
  </div>
);

const FeesPricing = () => {
  useEffect(() => {
    document.documentElement.classList.add("home-page");
    return () => {
      document.documentElement.classList.remove("home-page");
    };
  }, []);

  return (
    <main className="relative min-h-screen w-full overflow-hidden bg-background text-gray-900 dark:text-white selection:bg-primary/30">
      <SeoMeta
        title={SEO_DATA.feesPricing.title}
        description={SEO_DATA.feesPricing.description}
        canonicalUrl="https://catalance.in/fees-pricing"
      />

      <div className="pointer-events-none absolute inset-0 z-0 bg-[radial-gradient(circle_at_top,rgba(200, 80, 40,0.15),transparent_45%)] dark:bg-[radial-gradient(circle_at_top,rgba(253,200,0,0.12),transparent_45%)]" />

      <div className="relative z-10 mx-auto max-w-4xl px-6 pb-20 pt-24">
        <div className="mb-16 text-center">
          <Badge className="mb-6 border-primary/20 bg-primary/10 px-4 py-1.5 text-primary backdrop-blur-md">
            <IndianRupee className="mr-2 h-3.5 w-3.5" />
            Billing
          </Badge>
          <h1 className="mb-4 text-4xl font-bold tracking-tight md:text-6xl">
            Fees and Pricing
          </h1>
          <p className="text-gray-600 dark:text-neutral-400">
            Last updated: February 23, 2026
          </p>
        </div>

        <div className="prose max-w-none prose-slate dark:prose-invert">
          <Section title="Overview">
            <p>
              Pricing on Catalance is simple: you pay the project price plus
              18% GST. That&apos;s it. The full amount is shown in your
              proposal before you pay.
            </p>
          </Section>

          <Section title="For freelancers">
            <p>
              A service fee is charged on each payment earned through the
              platform. Catalance uses contract-based fee logic, and rates may
              vary by project type and agreement terms.
            </p>
            <p>
              The applicable fee is shown before a job is accepted and remains
              fixed for that contract&apos;s duration. If a payment is refunded
              to a client, Catalance refunds the corresponding freelancer
              service fee for that transaction.
            </p>
          </Section>

          <Section title="For clients">
            <p>
              Fees = project price + 18% GST. There is no platform fee for
              clients, and no other charges are added at checkout.
            </p>
            <p>
              Every project is fixed price and comes with a GST invoice, your
              own project manager, and a money-back guarantee for work not
              delivered.
            </p>
          </Section>

          <Section title="Other costs">
            <p>
              Prices are in INR. If you pay in another currency, your bank or
              card provider may charge its own conversion fee; Catalance does
              not add one.
            </p>
          </Section>

          <Section title="Fee transparency and updates">
            <p>
              The price in your proposal is the price you pay. If our pricing
              ever changes, it will only apply to new proposals, never to a
              project you have already paid for.
            </p>
          </Section>
        </div>
      </div>
    </main>
  );
};

export default FeesPricing;
