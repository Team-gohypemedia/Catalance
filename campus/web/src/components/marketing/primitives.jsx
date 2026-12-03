/**
 * Marketing building blocks (calm, content-first style: plain light sections, thin borders, real photos):
 * Reveal, Eyebrow, SectionTitle, Pill, TrackIcon, Marquee, Faq, CountUp, PageHero, InkCta, ContactForm, TrackCard, Feature.
 */
import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, animate, motion, useInView } from "framer-motion";
import {
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Bot,
  BookOpen,
  Briefcase,
  Calculator,
  ClipboardCheck,
  Clapperboard,
  Code2,
  FileSpreadsheet,
  Languages,
  Megaphone,
  Minus,
  Palette,
  PenLine,
  PenTool,
  Plus,
  Smartphone,
  Sparkles,
  Trophy,
  Users,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { cn, formatCompact, formatINR } from "@/lib/utils";

/* ── Reveal on scroll (subtle fade-up, once) ── */
export function Reveal({ as = "div", delay = 0, y = 8, className, children, ...props }) {
  const M = motion[as] || motion.div;
  return (
    <M
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-60px" }}
      transition={{ duration: 0.4, delay, ease: [0.22, 1, 0.36, 1] }}
      className={className}
      {...props}
    >
      {children}
    </M>
  );
}

export const staggerParent = {
  hidden: {},
  show: { transition: { staggerChildren: 0.06 } },
};
export const staggerChild = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: { duration: 0.5, ease: [0.22, 1, 0.36, 1] } },
};

/* ── Eyebrow flanked by hairlines (Catalance "OUR PARTNERS") ── */
export function Eyebrow({ children, className, lines = true }) {
  return (
    <p className={cn("eyebrow flex items-center justify-center gap-4", className)}>
      {lines && <span className="h-px w-10 bg-line-strong sm:w-16" aria-hidden="true" />}
      <span>{children}</span>
      {lines && <span className="h-px w-10 bg-line-strong sm:w-16" aria-hidden="true" />}
    </p>
  );
}

/* ── Section title: small label, headline and muted line, centred by default ── */
export function SectionTitle({ eyebrow, title, description, align = "center", as: H = "h2", className, children }) {
  const center = align === "center";
  return (
    <div className={cn(center ? "mx-auto max-w-3xl text-center" : "max-w-2xl", className)}>
      {eyebrow && (
        <p className="mb-2 text-sm font-semibold text-primary">{eyebrow}</p>
      )}
      <H className="font-display text-2xl leading-tight font-bold tracking-tight text-balance sm:text-[2rem]">{title}</H>
      {description && <p className={cn("mt-3 text-base text-muted", center && "mx-auto max-w-xl text-balance")}>{description}</p>}
      {children}
    </div>
  );
}

/* ── Outline pill (Catalance "22,008+ Projects delivered") ── */
export function Pill({ children, className }) {
  return <span className={cn("inline-flex items-center gap-2 rounded-full border border-line bg-surface px-4 py-1.5 text-sm text-fg shadow-sm", className)}>{children}</span>;
}

/* ── Icons by name (tracks use lucide icon names) ── */
const ICONS = {
  Code2,
  Code: Code2,
  Smartphone,
  PenTool,
  Figma: PenTool,
  BarChart3,
  BarChart: BarChart3,
  ChartBar: BarChart3,
  Bot,
  Sparkles,
  Megaphone,
  PenLine,
  FileText: PenLine,
  Palette,
  Clapperboard,
  Video: Clapperboard,
  Film: Clapperboard,
  BookOpen,
  ClipboardCheck,
  Wallet,
  Briefcase,
  Trophy,
  Users,
  FileSpreadsheet,
  Languages,
  Calculator,
};
const SLUG_ICONS = {
  "web-development": Code2,
  "app-development": Smartphone,
  "ui-ux-design": PenTool,
  "data-analytics": BarChart3,
  "ai-automation": Bot,
  "digital-marketing": Megaphone,
  "content-writing": PenLine,
  "graphic-design": Palette,
  "video-editing": Clapperboard,
  "excel-for-aspirants": FileSpreadsheet,
  "translation-hindi-english": Languages,
  "accounting-tally-gst": Calculator,
};
export function iconFor(name, slug) {
  return ICONS[name] || SLUG_ICONS[slug] || Sparkles;
}
export function TrackIcon({ name, slug, className, ...props }) {
  const Icon = iconFor(name, slug);
  return <Icon className={className} {...props} />;
}

/* ── Marquee (calm, slow, pauses on hover) ── */
export function Marquee({ items, className, itemClassName, separator = "·" }) {
  const row = (hidden) => (
    <div className="flex shrink-0 items-center gap-10 pr-10" aria-hidden={hidden || undefined}>
      {items.map((it, i) => (
        <span key={i} className="flex items-center gap-10 whitespace-nowrap">
          <span className={itemClassName}>{it}</span>
          {separator ? (
            <span className="text-line-strong" aria-hidden="true">
              {separator}
            </span>
          ) : null}
        </span>
      ))}
    </div>
  );
  return (
    <div className={cn("relative flex overflow-hidden [mask-image:linear-gradient(90deg,transparent,#000_10%,#000_90%,transparent)]", className)}>
      <div className="flex w-max animate-[marquee_70s_linear_infinite] hover:[animation-play-state:paused]">
        {row(false)}
        {row(true)}
      </div>
    </div>
  );
}

/* ── Count up when in view ── */
export function CountUp({ value, format = (n) => Math.round(n).toLocaleString("en-IN"), duration = 1.4, className }) {
  const ref = useRef(null);
  const inView = useInView(ref, { once: true, margin: "-40px" });
  const [display, setDisplay] = useState(() => format(0));
  useEffect(() => {
    if (!inView) return;
    const controls = animate(0, Number(value) || 0, { duration, ease: [0.22, 1, 0.36, 1], onUpdate: (v) => setDisplay(format(v)) });
    return () => controls.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inView, value]);
  return (
    <span ref={ref} className={className}>
      {display}
    </span>
  );
}
export const fmtCompactINR = (n) => `₹${formatCompact(n)}`;
export { formatINR };

/* ── FAQ accordion (calm card list) ── */
export function Faq({ items, className, dark = false }) {
  const [open, setOpen] = useState(0);
  const baseId = useId();
  return (
    <div className={cn("divide-y rounded-xl border", dark ? "divide-ink-line border-ink-line" : "divide-line border-line bg-surface", className)}>
      {items.map((it, i) => {
        const isOpen = open === i;
        const id = `${baseId}-${i}`;
        return (
          <div key={it.q} className={cn(dark && "text-ink-fg")}>
            <h3>
              <button
                type="button"
                className="flex min-h-14 w-full cursor-pointer items-center justify-between gap-4 px-5 py-4 text-left text-[15px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset sm:px-6 sm:text-base"
                aria-expanded={isOpen}
                aria-controls={id}
                onClick={() => setOpen(isOpen ? -1 : i)}
              >
                {it.q}
                <span className={cn("shrink-0", dark ? "text-ink-muted" : "text-muted")}>
                  {isOpen ? <Minus className="size-4" aria-hidden="true" /> : <Plus className="size-4" aria-hidden="true" />}
                </span>
              </button>
            </h3>
            <AnimatePresence initial={false}>
              {isOpen && (
                <motion.div
                  id={id}
                  role="region"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden"
                >
                  <p className={cn("max-w-3xl px-5 pb-5 text-[15px] leading-relaxed sm:px-6", dark ? "text-ink-muted" : "text-muted")}>{it.a}</p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Inner-page hero: plain light background, title, muted line and actions.
 * align="left" (or any `aside`) gives a two-column layout with `aside` (e.g. a real photo) on the right on large screens.
 * `children` render under the actions (search boxes, chips…). `ink` is accepted for backwards compatibility.
 */
// eslint-disable-next-line no-unused-vars
export function PageHero({ eyebrow, title, description, actions, children, ink = false, align = "center", aside, className }) {
  const center = align === "center" && !aside;
  return (
    <section className={cn("border-b border-line bg-surface", className)}>
      <div className={cn("container-campus pt-10 pb-12 sm:pt-14 sm:pb-16", aside && "grid items-center gap-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14")}>
        <Reveal className={cn("min-w-0", center ? "mx-auto flex max-w-3xl flex-col items-center text-center" : "max-w-2xl")}>
          {eyebrow && <p className="mb-3 text-sm font-semibold text-primary">{eyebrow}</p>}
          <h1 className="font-display text-[2rem] leading-[1.12] font-bold tracking-tight text-balance sm:text-5xl">{title}</h1>
          {description && <p className={cn("mt-4 max-w-2xl text-base text-pretty text-muted sm:text-lg", center && "mx-auto")}>{description}</p>}
          {actions && <div className={cn("mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap", center && "sm:justify-center")}>{actions}</div>}
        </Reveal>
        {aside ? <div className="min-w-0">{aside}</div> : null}
        {children ? <div className={cn(aside && "lg:col-span-2")}>{children}</div> : null}
      </div>
    </section>
  );
}

/* ── Closing call to action: a plain light block (title + line on the left, buttons on the right) ── */
export function InkCta({
  title = (
    <>
      Learn &amp; <em className="accent">Earn</em>
    </>
  ),
  description = "One course for each Catalance service. Learn the skill, get verified and become eligible for real Catalance projects.",
  primary = { to: "/tracks", label: "Explore Courses" },
  secondary = { to: "/how-it-works", label: "How It Works" },
  className,
}) {
  return (
    <section className={cn("container-campus py-14 sm:py-20", className)}>
      <div className="flex flex-col gap-6 rounded-2xl border border-line bg-surface-2 px-6 py-8 sm:px-10 sm:py-10 lg:flex-row lg:items-center lg:justify-between">
        <div className="max-w-2xl">
          <h2 className="font-display text-2xl leading-tight font-bold tracking-tight text-balance sm:text-3xl [&_em.accent]:font-[inherit] [&_em.accent]:not-italic [&_em.accent]:text-primary">{title}</h2>
          {description && <p className="mt-2 text-base text-muted">{description}</p>}
        </div>
        <div className="flex shrink-0 flex-col gap-3 sm:flex-row">
          <Button to={primary.to} size="lg" rightIcon={ArrowRight}>
            {primary.label}
          </Button>
          {secondary && (
            <Button to={secondary.to} size="lg" variant="outline">
              {secondary.label}
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

/* ── Track card ── */
export function TrackCard({ track, className }) {
  return (
    <Link
      to={`/tracks/${track.slug}`}
      className={cn("group flex h-full flex-col rounded-xl border border-line bg-surface p-5 transition-colors hover:border-line-strong sm:p-6", className)}
    >
      <div className="flex items-start justify-between gap-3">
        <TrackIcon name={track.icon} slug={track.slug} className="size-6 text-primary" strokeWidth={1.75} aria-hidden="true" />
        <ArrowUpRight className="size-5 text-subtle transition-all group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-primary" aria-hidden="true" />
      </div>
      <h3 className="font-display mt-4 text-lg font-semibold tracking-tight">{track.title}</h3>
      <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-muted">{track.tagline}</p>
      <div className="mt-auto flex flex-wrap items-center gap-x-1.5 gap-y-1 pt-6 text-xs font-medium text-subtle">
        {[
          track.durationWeeks ? `${track.durationWeeks} weeks` : null,
          track.coursesCount ? `${track.coursesCount} courses` : null,
          track.studentsCount ? `${formatCompact(track.studentsCount)} learners` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </div>
    </Link>
  );
}

/* ── Contact form (toast on submit) ── */
export function ContactForm({ kind = "college", className }) {
  const [form, setForm] = useState({ name: "", email: "", org: "", role: "", size: "", message: "" });
  const [errors, setErrors] = useState({});
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const ids = useId();
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const orgLabel = kind === "college" ? "College name" : "Company name";
  const roleLabel = kind === "college" ? "Your role (TPO, HOD, Principal…)" : "Your role";
  const sizeLabel = kind === "college" ? "Students in final two years" : "Hiring need";
  const sizeOptions = kind === "college" ? ["Under 300", "300–1,000", "1,000–3,000", "3,000+"] : ["1–5 interns", "5–20 hires", "Freelance talent on demand", "Bounty challenge"];

  const submit = async (e) => {
    e.preventDefault();
    const next = {};
    if (!form.name.trim()) next.name = "Please tell us your name.";
    if (!/^\S+@\S+\.\S+$/.test(form.email)) next.email = "Enter a valid work email.";
    if (!form.org.trim()) next.org = `Please add your ${kind === "college" ? "college" : "company"}.`;
    setErrors(next);
    if (Object.keys(next).length) return;
    setSending(true);
    await new Promise((r) => setTimeout(r, 700));
    setSending(false);
    setSent(true);
    toast.success(kind === "college" ? "Thanks! Our campus partnerships team will call you within 2 working days." : "Thanks! A Campus talent partner will reach out within 1 working day.");
  };

  if (sent)
    return (
      <div className={cn("flex flex-col items-center justify-center rounded-2xl border border-line bg-surface p-8 text-center", className)}>
        <span className="flex size-12 items-center justify-center rounded-full bg-surface-2 text-primary">
          <Sparkles className="size-5" />
        </span>
        <h3 className="mt-4 text-2xl font-medium tracking-tight">We've got it, {form.name.split(" ")[0]}.</h3>
        <p className="mt-2 max-w-sm text-sm text-muted">Expect an email at {form.email} soon. Meanwhile, see the skills learners can get verified in.</p>
        <Button to="/skills" variant="brandOutline" className="mt-5" rightIcon={ArrowRight}>
          View skills
        </Button>
      </div>
    );

  return (
    <form onSubmit={submit} noValidate className={cn("grid gap-4 rounded-2xl border border-line bg-surface p-6 sm:grid-cols-2 sm:p-8", className)}>
      <Field label="Full name" htmlFor={`${ids}-n`} error={errors.name}>
        <Input id={`${ids}-n`} value={form.name} onChange={set("name")} autoComplete="name" aria-invalid={!!errors.name} />
      </Field>
      <Field label="Work email" htmlFor={`${ids}-e`} error={errors.email}>
        <Input id={`${ids}-e`} type="email" value={form.email} onChange={set("email")} autoComplete="email" aria-invalid={!!errors.email} />
      </Field>
      <Field label={orgLabel} htmlFor={`${ids}-o`} error={errors.org}>
        <Input id={`${ids}-o`} value={form.org} onChange={set("org")} autoComplete="organization" aria-invalid={!!errors.org} />
      </Field>
      <Field label={roleLabel} htmlFor={`${ids}-r`}>
        <Input id={`${ids}-r`} value={form.role} onChange={set("role")} />
      </Field>
      <Field label={sizeLabel} htmlFor={`${ids}-s`} className="sm:col-span-2">
        <Select id={`${ids}-s`} value={form.size} onChange={set("size")}>
          <option value="">Choose one</option>
          {sizeOptions.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </Select>
      </Field>
      <Field label="Anything else?" htmlFor={`${ids}-m`} className="sm:col-span-2">
        <Textarea id={`${ids}-m`} value={form.message} onChange={set("message")} placeholder={kind === "college" ? "Tell us about your placement goals for this year." : "Which skills are you hiring for?"} />
      </Field>
      <div className="flex flex-col gap-3 sm:col-span-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-muted">We reply within 2 working days. No spam, promise.</p>
        <Button type="submit" size="lg" loading={sending} rightIcon={ArrowRight}>
          {kind === "college" ? "Book a partnership call" : "Talk to our team"}
        </Button>
      </div>
    </form>
  );
}

/* ── Small feature card (plain icon, title, text; `tone` picks the icon colour) ── */
const FEATURE_TONES = {
  primary: "bg-primary-soft text-primary",
  violet: "bg-violet-soft text-violet",
  sky: "bg-sky-soft text-sky",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  accent: "bg-accent-soft text-fg",
};
export function Feature({ icon: Icon, title, children, tone = "primary", className }) {
  return (
    <div className={cn("rounded-xl border border-line bg-surface p-5 sm:p-6", className)}>
      <Icon className={cn("size-5", (FEATURE_TONES[tone] || FEATURE_TONES.primary).split(" ").find((c) => c.startsWith("text-")))} strokeWidth={1.75} aria-hidden="true" />
      <h3 className="font-display mt-3 text-base font-semibold sm:text-[17px]">{title}</h3>
      <p className="mt-1.5 text-sm leading-relaxed text-muted">{children}</p>
    </div>
  );
}
