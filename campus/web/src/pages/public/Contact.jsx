import { Link } from "react-router-dom";
import { ArrowRight, LifeBuoy, Mail, Megaphone, Scale, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHero } from "@/components/marketing/primitives";
import { IconTile, StepCards } from "@/components/marketing/discover/kit";
import { useAuth } from "@/context/AuthContext";
import { usePlatformConfig } from "@/lib/platform";

/** Contact / Support (spec §4.1): the support route and how complaints are escalated. */
export default function Contact() {
  const { isAuthed } = useAuth();
  const { support } = usePlatformConfig();
  const helpTo = isAuthed ? "/app/help" : "/login?next=%2Fapp%2Fhelp";

  const steps = [
    { icon: LifeBuoy, title: "Raise a ticket", body: "Log in and open Help and support. Pick a topic and tell us what happened. We usually reply within 2 working days." },
    { icon: Megaphone, title: "Escalate a complaint", body: "Not happy with the answer? Open the ticket and choose Raise a complaint. A senior team member takes it over." },
    { icon: Scale, title: "Appeal a result", body: "Disagree with an assessment result? Appeal once from the result page. A different reviewer decides." },
  ];

  return (
    <>
      <PageHero
        eyebrow="Contact"
        title="We're here to help"
        description="Questions about payments, courses, assessments or projects. One place to ask."
        actions={
          <Button to={helpTo} size="lg" rightIcon={ArrowRight}>
            Contact Support
          </Button>
        }
      />

      <section className="container-campus py-12 sm:py-16" aria-labelledby="contact-steps">
        <h2 id="contact-steps" className="font-display text-xl font-bold tracking-tight sm:text-2xl">
          How to get help
        </h2>
        <StepCards steps={steps} cols={3} className="mt-6" />

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div className="flex items-start gap-4 rounded-xl border border-line bg-surface p-5 sm:p-6">
            <IconTile icon={Mail} className="mt-1" />
            <div className="min-w-0">
              <p className="font-display text-base font-semibold">Email us</p>
              <a href={`mailto:${support.email}`} className="mt-1 block font-semibold break-all text-primary hover:underline">
                {support.email}
              </a>
            </div>
          </div>
          <div className="flex items-start gap-4 rounded-xl border border-line bg-surface p-5 sm:p-6">
            <IconTile icon={ShieldAlert} className="mt-1" />
            <div className="min-w-0 text-sm text-muted">
              <p className="font-display text-base font-semibold text-fg">Stay safe</p>
              <p className="mt-1">
                Read the{" "}
                <Link to="/faqs" className="font-semibold text-primary hover:underline">
                  FAQs
                </Link>{" "}
                and{" "}
                <Link to="/legal/refund" className="font-semibold text-primary hover:underline">
                  refund policy
                </Link>{" "}
                first. Never share passwords or OTPs with anyone, including us.
              </p>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
