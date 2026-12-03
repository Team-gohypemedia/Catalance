/**
 * Shared building blocks for the public discovery and info pages (/tracks, /skills, /pricing, /how-it-works, …).
 * Calm, content-first style: plain section headers, thin-bordered cards, numbered steps, a light price note and
 * simple course-group headings (a small coloured dot is the only category colour).
 * Only semantic tokens for chrome; group colours come from course-visuals.
 */
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { cn, formatINR } from "@/lib/utils";
import { usePlatformConfig } from "@/lib/platform";
import { GROUP_THEMES } from "@/components/learning/course-visuals";
import { COURSE_PRICE_INR, priceParts } from "../launch";

/* Tone → token classes (full strings so Tailwind keeps them). */
export const TONES = {
  primary: { soft: "bg-primary-soft text-primary", solid: "bg-primary text-primary-fg", text: "text-primary", ring: "ring-primary/20" },
  violet: { soft: "bg-violet-soft text-violet", solid: "bg-violet text-white", text: "text-violet", ring: "ring-violet/20" },
  sky: { soft: "bg-sky-soft text-sky", solid: "bg-sky text-white", text: "text-sky", ring: "ring-sky/20" },
  success: { soft: "bg-success-soft text-success", solid: "bg-success text-white", text: "text-success", ring: "ring-success/20" },
  warning: { soft: "bg-warning-soft text-warning", solid: "bg-warning text-white", text: "text-warning", ring: "ring-warning/20" },
  danger: { soft: "bg-danger-soft text-danger", solid: "bg-danger text-white", text: "text-danger", ring: "ring-danger/20" },
};
export const TONE_CYCLE = ["primary", "violet", "sky", "success", "warning"];
export const toneAt = (i) => TONE_CYCLE[i % TONE_CYCLE.length];

/** A plain icon (no tinted square). Kept under its old name so callers don't change. */
export function IconTile({ icon: Icon, tone = "primary", size = "md", className }) {
  const s = size === "lg" ? "[&>svg]:size-7" : size === "sm" ? "[&>svg]:size-4" : "[&>svg]:size-5";
  return (
    <span className={cn("flex shrink-0 items-center", tone === "primary" ? "text-primary" : TONES[tone]?.text || "text-primary", s, className)} aria-hidden="true">
      <Icon strokeWidth={1.75} />
    </span>
  );
}

/** Small sentence-case label above a heading. */
// eslint-disable-next-line no-unused-vars
export function Kicker({ children, tone = "primary", className }) {
  return <p className={cn("text-sm font-semibold text-primary", className)}>{children}</p>;
}

/** Section header (left or centre). */
export function SectionHead({ kicker, tone = "primary", title, description, align = "center", as: H = "h2", className, action, dark = false }) {
  const center = align === "center";
  return (
    <div className={cn(center ? "mx-auto max-w-2xl text-center" : "flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between", className)}>
      <div className={cn(!center && "max-w-2xl")}>
        {kicker && <Kicker tone={tone} className={dark ? "text-ink-muted" : undefined}>{kicker}</Kicker>}
        <H className={cn("font-display mt-2 text-2xl leading-tight font-bold tracking-tight text-balance sm:text-[2rem]", dark ? "text-ink-fg" : "text-fg")}>{title}</H>
        {description && <p className={cn("mt-3 text-base text-balance", dark ? "text-ink-muted" : "text-muted", center && "mx-auto max-w-xl")}>{description}</p>}
      </div>
      {action}
    </div>
  );
}

/** Section wrapper: plain | soft (surface-2) | ink (one plain dark band, no glows). */
export function Band({ tone = "plain", className, children, id, ...props }) {
  return (
    <section id={id} className={cn("relative py-14 sm:py-20", tone === "soft" && "bg-surface-2", tone === "ink" && "bg-ink text-ink-fg", className)} {...props}>
      <div className="container-campus">{children}</div>
    </section>
  );
}

/**
 * Numbered steps (a number in a circle, title, one line). steps: [{ icon, title, body }]
 */
export function StepCards({ steps, className, dark = false, cols }) {
  const lg = cols || steps.length;
  const grid = { 3: "lg:grid-cols-3", 4: "lg:grid-cols-4", 5: "lg:grid-cols-5" }[lg] || "lg:grid-cols-4";
  return (
    <ol className={cn("grid gap-4 sm:grid-cols-2", grid, className)}>
      {steps.map((s, i) => (
        <li key={s.title} className={cn("flex h-full flex-col rounded-xl border p-5 sm:p-6", dark ? "border-ink-line bg-ink-2 text-ink-fg" : "border-line bg-surface")}>
          <span
            className={cn("flex size-8 items-center justify-center rounded-full text-sm font-bold tabular-nums", dark ? "bg-ink text-ink-fg ring-1 ring-ink-line" : "bg-primary-soft text-primary")}
            aria-hidden="true"
          >
            {i + 1}
          </span>
          <h3 className="font-display mt-4 text-base leading-snug font-semibold sm:text-[17px]">
            <span className="sr-only">Step {i + 1}: </span>
            {s.title}
          </h3>
          <p className={cn("mt-1.5 text-sm leading-relaxed", dark ? "text-ink-muted" : "text-muted")}>{s.body}</p>
        </li>
      ))}
    </ol>
  );
}

/** Feature list grid: [{ icon, title, body }] — a small plain icon, title and text in a thin-bordered card. */
export function FeatureGrid({ items, className, cols = 3 }) {
  const grid = { 2: "sm:grid-cols-2", 3: "sm:grid-cols-2 lg:grid-cols-3", 4: "sm:grid-cols-2 lg:grid-cols-4" }[cols];
  return (
    <div className={cn("grid gap-4", grid, className)}>
      {items.map((f) => (
        <div key={f.title} className="flex h-full flex-col rounded-xl border border-line bg-surface p-5 sm:p-6">
          {f.icon ? <f.icon className="size-5 text-primary" strokeWidth={1.75} aria-hidden="true" /> : null}
          <h3 className="font-display mt-3 text-base leading-snug font-semibold sm:text-[17px]">{f.title}</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-muted">{f.body}</p>
          {f.footer}
        </div>
      ))}
    </div>
  );
}

/** "Every course ₹1,999 + GST" note with the real total (GST % from settings). Plain bordered line. */
export function PriceStrip({ className, compact = false }) {
  const { pricing } = usePlatformConfig();
  const { fee, gst, total, gstPercent } = priceParts(pricing?.gstPercent ?? 18, COURSE_PRICE_INR);
  return (
    <div className={cn("flex flex-col gap-2 rounded-xl border border-line bg-surface sm:flex-row sm:items-center sm:justify-between sm:gap-6", compact ? "px-4 py-3" : "px-5 py-4", className)}>
      <p className="text-sm text-muted">
        <span className="font-semibold text-fg">Every course {formatINR(fee)} + GST.</span> {formatINR(total)} in total with {gstPercent}% GST ({formatINR(gst)}). Dated batches,
        limited seats, pay once.
      </p>
      <Link
        to="/pricing"
        className="inline-flex shrink-0 items-center gap-1 rounded-md text-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        Pricing details <ArrowRight className="size-3.5" aria-hidden="true" />
      </Link>
    </div>
  );
}

/** Course-group heading: small coloured dot, label, count, optional action. `icon` is accepted for compatibility. */
// eslint-disable-next-line no-unused-vars
export function GroupHeader({ groupId, label, count, icon, as: H = "h2", id, action, className }) {
  const theme = GROUP_THEMES[groupId] || GROUP_THEMES.other;
  return (
    <div className={cn("flex items-end justify-between gap-4", className)}>
      <div className="min-w-0">
        <H id={id} className="font-display flex items-center gap-2.5 text-xl leading-tight font-bold tracking-tight text-balance sm:text-2xl">
          <span className="size-2.5 shrink-0 rounded-full" style={{ background: theme.from }} aria-hidden="true" />
          {label}
        </H>
        {count != null && (
          <p className="mt-1 text-sm text-muted tabular-nums">
            {count} {count === 1 ? "course" : "courses"}
          </p>
        )}
      </div>
      {action}
    </div>
  );
}

