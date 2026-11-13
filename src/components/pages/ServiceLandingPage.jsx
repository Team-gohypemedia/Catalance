import { useEffect, useMemo } from "react";
import PropTypes from "prop-types";
import { Link } from "react-router-dom";
import Check from "lucide-react/dist/esm/icons/check";
import ShieldCheck from "lucide-react/dist/esm/icons/shield-check";
import SeoMeta from "@/components/common/SeoMeta";
import MadeOnCatalance from "@/components/Home/MadeOnCatalance";
import { Button } from "@/components/ui/button";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  FREE_PROPOSAL_PATH,
  SITE_URL,
  buildServiceLandingJsonLd,
  getServiceLandingPage,
} from "@/shared/data/service-landing-pages";

const OG_IMAGE = `${SITE_URL}/og-image.jpg`;

const FreeProposalButton = () => (
  <Button
    asChild
    size="lg"
    className="w-full sm:w-auto px-8 text-lg font-semibold text-primary-foreground shadow-[0_14px_36px_rgba(var(--brand-rgb),0.22)]"
  >
    <Link to={FREE_PROPOSAL_PATH}>Get Free Proposal</Link>
  </Button>
);

const ServiceLandingPage = ({ slug }) => {
  const page = getServiceLandingPage(slug);
  const jsonLd = useMemo(() => (page ? buildServiceLandingJsonLd(page) : null), [page]);

  useEffect(() => {
    document.documentElement.classList.add("home-page");
    return () => {
      document.documentElement.classList.remove("home-page");
    };
  }, []);

  if (!page) return null;

  return (
    <main className="min-h-screen bg-background text-foreground">
      <SeoMeta
        title={page.seoTitle}
        description={page.metaDescription}
        keywords={page.keywords}
        canonicalUrl={`${SITE_URL}${page.path}`}
        image={OG_IMAGE}
        jsonLd={jsonLd}
      />

      <section className="mx-auto w-full max-w-5xl px-4 pt-28 pb-16 md:px-8 md:pt-32">
        <header className="mb-14 space-y-6">
          <p className="text-sm uppercase tracking-[0.24em] text-primary">
            {page.eyebrow}
          </p>
          <h1 className="text-4xl font-semibold leading-tight md:text-6xl">
            {page.h1}
          </h1>
          <p className="max-w-4xl text-lg leading-relaxed text-foreground/80 dark:text-neutral-200 md:text-xl">
            {page.promise}
          </p>
          <div className="pt-2">
            <FreeProposalButton />
          </div>
          {page.intro.map((paragraph) => (
            <p
              key={paragraph.slice(0, 32)}
              className="max-w-4xl text-lg leading-relaxed text-muted-foreground dark:text-neutral-300"
            >
              {paragraph}
            </p>
          ))}
        </header>

        <section className="mb-12 rounded-3xl border border-black/10 bg-black/5 p-6 md:p-8 dark:border-white/10 dark:bg-white/5">
          <p className="text-sm uppercase tracking-[0.24em] text-primary">
            What you get
          </p>
          <h2 className="mt-4 text-3xl font-semibold md:text-4xl">
            Everything you need, handled by experts
          </h2>
          <ul className="mt-8 grid gap-4 md:grid-cols-2">
            {page.whatYouGet.map((item) => (
              <li
                key={item.title}
                className="rounded-2xl border border-black/10 bg-black/5 p-5 dark:border-white/10 dark:bg-black/20"
              >
                <div className="flex items-start gap-3">
                  <span className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
                    <Check className="h-4 w-4" />
                  </span>
                  <div>
                    <h3 className="text-lg font-semibold">{item.title}</h3>
                    <p className="mt-2 text-base leading-relaxed text-muted-foreground dark:text-neutral-300">
                      {item.text}
                    </p>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="mb-12">
          <p className="text-sm uppercase tracking-[0.24em] text-primary">
            How it works
          </p>
          <h2 className="mt-4 text-3xl font-semibold md:text-4xl">
            Three simple steps
          </h2>
          <ol className="mt-8 grid gap-4 md:grid-cols-3">
            {page.howItWorks.map((step, index) => (
              <li
                key={step.title}
                className="rounded-2xl border border-black/10 bg-black/5 p-6 dark:border-white/10 dark:bg-white/5"
              >
                <span className="text-sm font-semibold uppercase tracking-[0.24em] text-primary">
                  Step {index + 1}
                </span>
                <h3 className="mt-3 text-xl font-semibold">{step.title}</h3>
                <p className="mt-2 text-base leading-relaxed text-muted-foreground dark:text-neutral-300">
                  {step.text}
                </p>
              </li>
            ))}
          </ol>
        </section>

        <section className="rounded-3xl border border-primary/30 bg-primary/10 p-6 md:p-8">
          <div className="flex items-center gap-3 text-primary">
            <ShieldCheck className="h-7 w-7" />
            <h2 className="text-3xl font-semibold">{page.guarantee.title}</h2>
          </div>
          {page.guarantee.paragraphs.map((paragraph) => (
            <p
              key={paragraph.slice(0, 32)}
              className="mt-4 text-lg leading-relaxed text-foreground/80 dark:text-neutral-200"
            >
              {paragraph}
            </p>
          ))}
          <Link
            to="/refund-policy"
            className="mt-4 inline-block text-base font-medium text-primary underline-offset-4 hover:underline"
          >
            Read our refund policy
          </Link>
        </section>
      </section>

      <section className="w-full">
        <div className="mx-auto w-full max-w-5xl px-4 md:px-8">
          <p className="text-center text-sm uppercase tracking-[0.24em] text-primary">
            Work by our team
          </p>
          <p className="mx-auto mt-3 max-w-2xl text-center text-lg leading-relaxed text-muted-foreground dark:text-neutral-300">
            {page.workIntro}
          </p>
        </div>
        <MadeOnCatalance />
      </section>

      <section className="mx-auto w-full max-w-5xl px-4 pb-20 md:px-8 md:pb-24">
        <section className="mb-12 rounded-3xl border border-black/10 bg-black/5 p-6 md:p-8 dark:border-white/10 dark:bg-white/5">
          <p className="text-sm uppercase tracking-[0.24em] text-primary">FAQs</p>
          <h2 className="mt-4 mb-6 text-3xl font-semibold md:text-4xl">
            Frequently asked questions
          </h2>
          <Accordion type="single" collapsible defaultValue="faq-0" className="space-y-4">
            {page.faqs.map((faq, index) => (
              <AccordionItem
                key={faq.question}
                value={`faq-${index}`}
                className="overflow-hidden rounded-2xl border border-black/10 bg-black/5 px-2 dark:border-white/10 dark:bg-black/20"
              >
                <AccordionTrigger className="px-4 text-left text-lg font-semibold hover:no-underline hover:text-primary">
                  {faq.question}
                </AccordionTrigger>
                <AccordionContent className="px-4 pb-6 text-base leading-relaxed text-muted-foreground dark:text-neutral-300">
                  {faq.answer}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </section>

        <section className="rounded-3xl border border-primary/30 bg-primary/10 p-6 text-center md:p-10">
          <h2 className="text-3xl font-semibold text-primary">{page.closing.title}</h2>
          <p className="mx-auto mt-4 max-w-2xl text-lg leading-relaxed text-foreground/80 dark:text-neutral-200">
            {page.closing.text}
          </p>
          <div className="mt-6 flex justify-center">
            <FreeProposalButton />
          </div>
        </section>
      </section>
    </main>
  );
};

ServiceLandingPage.propTypes = {
  slug: PropTypes.string.isRequired,
};

export default ServiceLandingPage;
