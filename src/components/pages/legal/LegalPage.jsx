// One legal page (Terms, Privacy, Refund Policy, Fees and Pricing, Security) from Admin → Website content
// → Legal pages (round 8, W1). GET /api/site-content/legal/:slug gives the title, the "last updated" date,
// the sections and the business details block. The text is plain: paragraphs and "- " bullets, shown as
// text (never as HTML). The page file passes its SeoMeta as children.
// round 8 (lead): `classic` is the page exactly as it was before round 8. It is shown until the team saves
// this page in admin (custom: false), and also when the text cannot be loaded.
import { useCallback, useEffect, useState } from "react";
import PropTypes from "prop-types";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import Loader from "@/components/common/Loader";
import { request } from "@/shared/lib/api-client";
import { LEGAL_PAGE_PATHS, formatLegalDate, mailtoHref, normalizePublicLegalPage, parseLegalBody } from "@/shared/lib/site-info";

const LEGAL_LINKS = [
  { slug: "terms", label: "Terms of Service" },
  { slug: "privacy", label: "Privacy Policy" },
  { slug: "refund", label: "Refund Policy" },
  { slug: "fees", label: "Fees and Pricing" },
  { slug: "security", label: "Security" },
];

const cache = new Map(); // slug → page (one fetch per page load)

const SectionBody = ({ body }) =>
  parseLegalBody(body).map((block, index) =>
    block.type === "list" ? (
      <ul key={index} className="list-disc space-y-2 pl-6">
        {block.items.map((item, at) => (
          <li key={at}>{item}</li>
        ))}
      </ul>
    ) : (
      <p key={index}>{block.text}</p>
    ),
  );

const BusinessDetails = ({ business }) => {
  if (!business) return null;
  const email = mailtoHref(business.email);
  return (
    <section className="mt-12 rounded-2xl border border-border bg-card/60 p-6 text-sm leading-relaxed text-gray-700 backdrop-blur-md dark:text-neutral-300">
      <h2 className="mb-3 text-lg font-bold text-gray-900 dark:text-white">Business details</h2>
      <p>
        Catalance is run by <span className="font-semibold text-foreground">{business.businessName}</span>.
      </p>
      {business.gstin ? <p>GSTIN: {business.gstin}</p> : null}
      <p>Address: {business.address}</p>
      <p>
        Email:{" "}
        {email ? (
          <a className="text-primary hover:underline" href={email}>
            {business.email}
          </a>
        ) : (
          business.email
        )}
      </p>
    </section>
  );
};

const LegalPage = ({ slug, icon: Icon, classic = null, children }) => {
  const [page, setPage] = useState(() => cache.get(slug) || null);
  const [status, setStatus] = useState(() => (cache.has(slug) ? "ready" : "loading"));

  useEffect(() => {
    document.documentElement.classList.add("home-page");
    return () => {
      document.documentElement.classList.remove("home-page");
    };
  }, []);

  const load = useCallback(async () => {
    setStatus("loading");
    try {
      const next = normalizePublicLegalPage(await request(`/site-content/legal/${slug}`, { method: "GET", timeout: 10000 }));
      if (!next) throw new Error("empty page");
      cache.set(slug, next);
      setPage(next);
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }, [slug]);

  useEffect(() => {
    if (!cache.has(slug)) void load();
  }, [load, slug]);

  // round 8 (lead): nothing changes on the website until the team saves the page in admin.
  if (classic && ((status === "ready" && page && !page.custom) || (status === "error" && !page))) return classic;

  return (
    <main className="relative min-h-screen w-full overflow-hidden bg-background text-gray-900 selection:bg-primary/30 dark:text-white">
      {children}

      <div className="pointer-events-none absolute inset-0 z-0 bg-[radial-gradient(circle_at_top,rgba(200,80,40,0.15),transparent_45%)] dark:bg-[radial-gradient(circle_at_top,rgba(253,200,0,0.12),transparent_45%)]" />

      <div className="relative z-10 mx-auto max-w-4xl px-6 pb-20 pt-24">
        {status === "loading" && !page ? (
          <Loader size="lg" className="mx-auto my-24" />
        ) : status === "error" && !page ? (
          <div className="mx-auto my-24 flex max-w-md flex-col items-center gap-4 text-center">
            <p className="text-gray-600 dark:text-neutral-400">This page could not be loaded. Please check your connection and try again.</p>
            <Button variant="outline" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        ) : page ? (
          <>
            <div className="mb-16 text-center">
              <Badge className="mb-6 border-primary/20 bg-primary/10 px-4 py-1.5 text-primary backdrop-blur-md">
                {Icon ? <Icon className="mr-2 h-3.5 w-3.5" /> : null}
                Legal
              </Badge>
              <h1 className="mb-4 text-4xl font-bold tracking-tight md:text-6xl">{page.title}</h1>
              {page.lastUpdated ? <p className="text-gray-600 dark:text-neutral-400">Last updated: {formatLegalDate(page.lastUpdated)}</p> : null}
            </div>

            <div className="max-w-none">
              {page.sections.map((section, index) => (
                <section key={`${index}-${section.heading}`} className="mb-10">
                  <h2 className="mb-4 text-2xl font-bold text-gray-900 dark:text-white">{section.heading}</h2>
                  <div className="space-y-4 leading-relaxed text-gray-700 dark:text-neutral-300">
                    <SectionBody body={section.body} />
                  </div>
                </section>
              ))}
            </div>

            <BusinessDetails business={page.business} />

            <nav aria-label="Legal pages" className="mt-10 flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm">
              {LEGAL_LINKS.filter((link) => link.slug !== slug).map((link) => (
                <Link key={link.slug} to={LEGAL_PAGE_PATHS[link.slug]} className="text-muted-foreground transition-colors hover:text-foreground">
                  {link.label}
                </Link>
              ))}
            </nav>
          </>
        ) : null}
      </div>
    </main>
  );
};

SectionBody.propTypes = { body: PropTypes.string.isRequired };
BusinessDetails.propTypes = {
  business: PropTypes.shape({ businessName: PropTypes.string, gstin: PropTypes.string, address: PropTypes.string, email: PropTypes.string }),
};
LegalPage.propTypes = {
  slug: PropTypes.oneOf(["terms", "privacy", "refund", "fees", "security"]).isRequired,
  icon: PropTypes.elementType,
  classic: PropTypes.node,
  children: PropTypes.node,
};

export default LegalPage;
