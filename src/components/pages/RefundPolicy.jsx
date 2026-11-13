import { useEffect } from "react";
import { Badge } from "@/components/ui/badge";
import SeoMeta from "@/components/common/SeoMeta";
import { SEO_DATA } from "@/shared/lib/seo-config";
import Wallet from "lucide-react/dist/esm/icons/wallet";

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

const RefundPolicy = () => {
  useEffect(() => {
    document.documentElement.classList.add("home-page");
    return () => {
      document.documentElement.classList.remove("home-page");
    };
  }, []);

  return (
    <main className="relative min-h-screen w-full overflow-hidden bg-background text-gray-900 dark:text-white selection:bg-primary/30">
      <SeoMeta
        title={SEO_DATA.refundPolicy.title}
        description={SEO_DATA.refundPolicy.description}
        canonicalUrl="https://catalance.in/refund-policy"
      />

      <div className="pointer-events-none absolute inset-0 z-0 bg-[radial-gradient(circle_at_top,rgba(200, 80, 40,0.15),transparent_45%)] dark:bg-[radial-gradient(circle_at_top,rgba(253,200,0,0.12),transparent_45%)]" />

      <div className="relative z-10 mx-auto max-w-4xl px-6 pb-20 pt-24">
        <div className="mb-16 text-center">
          <Badge className="mb-6 border-primary/20 bg-primary/10 px-4 py-1.5 text-primary backdrop-blur-md">
            <Wallet className="mr-2 h-3.5 w-3.5" />
            Legal
          </Badge>
          <h1 className="mb-4 text-4xl font-bold tracking-tight md:text-6xl">
            Refund Policy and Fees &amp; Pricing
          </h1>
          <p className="text-gray-600 dark:text-neutral-400">
            Last updated: February 23, 2026
          </p>
        </div>

        <div className="prose max-w-none prose-slate dark:prose-invert">
          <Section title="Introduction">
            <p>
              We get your work done, or you get your money back. If work you
              paid for is not delivered, you are entitled to a refund for that
              work.
            </p>
          </Section>

          <Section title="Eligibility and time frame">
            <p>
              Refund = money back for work not delivered. You can request a
              refund within 30 days of payment.
            </p>
          </Section>

          <Section title="Refund process">
            <ol className="list-decimal space-y-3 pl-6">
              <li>
                <strong>Request a refund:</strong> Tell your project manager, or
                email{" "}
                <a
                  className="text-primary hover:underline"
                  href="mailto:support@catalance.in"
                >
                  support@catalance.in
                </a>
                , with your project name and what was not delivered.
              </li>
              <li>
                <strong>Review:</strong> Our team checks the project against
                what was agreed in your proposal.
              </li>
              <li>
                <strong>Refund:</strong> The amount for work not delivered is
                credited back to your original payment method, typically within
                three to five business days after approval.
              </li>
            </ol>
          </Section>

          <Section title="Refund to payment method">
            <p>
              Refunds are returned to the original payment method. Refunds
              cannot be sent to a different payment method.
            </p>
          </Section>

          <Section title="Fees and Pricing">
            <p>
              Fees = project price + 18% GST. There is no platform fee for
              clients. See our{" "}
              <a className="text-primary hover:underline" href="/fees-pricing">
                Fees and Pricing
              </a>{" "}
              page for details.
            </p>
          </Section>
        </div>
      </div>
    </main>
  );
};

export default RefundPolicy;
