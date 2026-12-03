/**
 * Shared look for the student Work + Together pages (opportunities, projects, portfolio, community, mentors, cohorts…).
 * WorkHero (plain page header, optional stat row), StatTile (plain KPI tile), StatRow, WorkEmpty (next-step empty state),
 * SegTabs (pill tabs with counts), SectionTitle, FactPill, TONE (tone → class map).
 * Uses semantic tokens only, so light and dark mode both work.
 */
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

/** Literal class strings per tone (kept literal so Tailwind picks them up). */
export const TONE = {
  primary: { soft: "bg-primary-soft", text: "text-primary", solid: "bg-primary text-primary-fg", border: "border-primary/25", glow: "bg-primary/15" },
  violet: { soft: "bg-violet-soft", text: "text-violet", solid: "bg-violet text-white", border: "border-violet/25", glow: "bg-violet/15" },
  sky: { soft: "bg-sky-soft", text: "text-sky", solid: "bg-sky text-white", border: "border-sky/25", glow: "bg-sky/15" },
  success: { soft: "bg-success-soft", text: "text-success", solid: "bg-success text-white", border: "border-success/25", glow: "bg-success/15" },
  warning: { soft: "bg-warning-soft", text: "text-warning", solid: "bg-warning text-white", border: "border-warning/25", glow: "bg-warning/15" },
  danger: { soft: "bg-danger-soft", text: "text-danger", solid: "bg-danger text-white", border: "border-danger/25", glow: "bg-danger/15" },
  accent: { soft: "bg-accent-soft", text: "text-fg dark:text-accent", solid: "bg-accent text-accent-fg", border: "border-accent/30", glow: "bg-accent/20" },
  neutral: { soft: "bg-surface-2", text: "text-muted", solid: "bg-fg text-bg", border: "border-line", glow: "bg-surface-3" },
};
export const tone = (t) => TONE[t] || TONE.primary;

/**
 * Bold page header band.
 * <WorkHero eyebrow="Work" icon={Briefcase} tone="primary" title="Project opportunities" description="…" actions={<Button/>}>
 *   <StatRow>…</StatRow>
 * </WorkHero>
 */
export function WorkHero({ eyebrow, title, description, actions, children, className }) {
  // Plain page header: no band, no glow.
  return (
    <section className={cn("mb-6 border-b border-line pb-5 sm:mb-8 sm:pb-6", className)}>
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          {eyebrow && <p className="mb-1 text-[13px] font-medium text-muted">{eyebrow}</p>}
          <h1 className="font-display text-2xl leading-tight font-bold tracking-tight text-balance text-fg sm:text-[30px]">{title}</h1>
          {description && <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted sm:text-[15px]">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children && <div className="mt-5">{children}</div>}
    </section>
  );
}

/** Responsive row of StatTiles: 2 columns on phones, up to 4 on desktop. */
export function StatRow({ children, className, cols = 4 }) {
  return (
    <div className={cn("grid grid-cols-2 gap-2.5 sm:gap-3", cols === 3 ? "md:grid-cols-3" : "md:grid-cols-4", className)}>{children}</div>
  );
}

/** Plain KPI tile. Show only real numbers. <StatTile icon={Wallet} label="Earned" value="₹6,500" hint="2 projects" /> */
export function StatTile({ icon: Icon, label, value, hint, className }) {
  return (
    <div className={cn("min-w-0 rounded-xl border border-line bg-surface p-3.5 sm:p-4", className)}>
      <p className="flex items-center gap-1.5 text-[13px] text-muted">
        {Icon && <Icon className="hidden size-4 shrink-0 text-subtle sm:block" strokeWidth={1.9} aria-hidden="true" />}
        <span className="truncate">{label}</span>
      </p>
      <p className="mt-1.5 truncate text-xl leading-none font-semibold text-fg tabular-nums">{value}</p>
      {hint && <p className="mt-1 truncate text-xs text-muted">{hint}</p>}
    </div>
  );
}

/**
 * Empty state that explains the next step.
 * <WorkEmpty icon={Inbox} title="…" description="…" steps={[{ label: "Finish a course", done: true }, …]} action={<Button/>} secondary={<Button/>} />
 */
export function WorkEmpty({ icon: Icon, tone: t = "primary", title, description, steps, action, secondary, className, compact = false }) {
  const c = tone(t);
  return (
    <div className={cn("rounded-xl border border-line bg-surface text-center", compact ? "px-5 py-10" : "px-5 py-12 sm:px-10 sm:py-14", className)}>
      {Icon && (
        <Icon className="mx-auto mb-4 size-8 text-subtle" strokeWidth={1.5} aria-hidden="true" />
      )}
      <h3 className="font-display text-lg font-bold tracking-tight text-fg sm:text-xl">{title}</h3>
      {description && <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-balance text-muted">{description}</p>}
      {steps?.length > 0 && (
        <ol className="mx-auto mt-6 flex max-w-xl flex-col gap-2 text-left sm:flex-row sm:justify-center">
          {steps.map((s, i) => (
            <li key={s.label} className="flex flex-1 items-center gap-2.5 rounded-xl border border-line bg-bg px-3 py-2.5 text-sm">
              <span
                className={cn(
                  "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums",
                  s.done ? "bg-success text-white" : i === steps.findIndex((x) => !x.done) ? c.solid : "bg-surface-2 text-muted",
                )}
              >
                {s.done ? <Check className="size-3.5" strokeWidth={3} aria-hidden="true" /> : i + 1}
              </span>
              <span className={cn("min-w-0", s.done ? "text-muted line-through decoration-line-strong" : "font-medium text-fg")}>{s.label}</span>
            </li>
          ))}
        </ol>
      )}
      {(action || secondary) && (
        <div className="mt-6 flex flex-col items-center justify-center gap-2 sm:flex-row">
          {action}
          {secondary}
        </div>
      )}
    </div>
  );
}

/**
 * Pill tabs with counts; scrolls sideways on small phones.
 * <SegTabs label="Project filter" value={tab} onChange={setTab} tabs={[{ key, label, count }]} />
 */
export function SegTabs({ tabs, value, onChange, label, className }) {
  return (
    <div className={cn("scrollbar-none -mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0", className)}>
      <div role="tablist" aria-label={label} className="inline-flex gap-1 border-b border-line">
        {tabs.map((t) => {
          const active = value === t.key;
          return (
            <button
              key={t.key}
              role="tab"
              type="button"
              aria-selected={active}
              onClick={() => onChange(t.key)}
              className={cn(
                "-mb-px inline-flex min-h-11 cursor-pointer items-center gap-2 border-b-2 px-3 text-sm font-semibold whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:outline-none",
                active ? "border-fg text-fg" : "border-transparent text-muted hover:text-fg",
              )}
            >
              {t.label}
              {t.count != null && (
                <span className={cn("rounded-full px-1.5 py-px text-[11px] tabular-nums", "bg-surface-2 text-muted")}>{t.count}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Section heading inside a page. */
export function SectionTitle({ title, count, description, action, className, as: H = "h2" }) {
  return (
    <div className={cn("mb-4 flex flex-wrap items-end justify-between gap-2", className)}>
      <div className="min-w-0">
        <H className="flex items-center gap-2 font-display text-lg font-bold tracking-tight text-fg sm:text-xl">
          {title}
          {count != null && <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-semibold text-muted tabular-nums">{count}</span>}
        </H>
        {description && <p className="mt-0.5 text-sm text-muted">{description}</p>}
      </div>
      {action}
    </div>
  );
}

/** Small fact pill: <FactPill icon={CalendarClock}>Due 4 Dec</FactPill> */
export function FactPill({ icon: Icon, children, tone: t, className }) {
  const c = t ? tone(t) : null;
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium", c ? cn(c.soft, c.text) : "bg-surface-2 text-fg/80", className)}>
      {Icon && <Icon className="size-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />}
      {children}
    </span>
  );
}

/** Two-letter initials badge with a tinted background chosen from the name (decorative). */
const AV_TONES = ["primary", "violet", "sky", "success", "warning", "accent"];
export function toneFor(str = "") {
  let h = 0;
  for (const ch of String(str)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AV_TONES[h % AV_TONES.length];
}
