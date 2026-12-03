/**
 * Student app building blocks (signed-in /app pages): plain page header, small stat tiles, section titles, panels.
 * Tokens only, so light and dark mode both work.
 */
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

/** tone → soft background + text colour (icon tiles, chips) */
export const TONES = {
  primary: "bg-primary-soft text-primary",
  violet: "bg-violet-soft text-violet",
  sky: "bg-sky-soft text-sky",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  neutral: "bg-surface-2 text-muted",
};

/** Rounded square icon tile. */
export function IconTile({ icon: Icon, tone = "primary", size = "md", className }) {
  const s = size === "lg" ? "size-14 rounded-2xl [&_svg]:size-6" : size === "sm" ? "size-9 rounded-xl [&_svg]:size-4" : "size-11 rounded-xl [&_svg]:size-5";
  return (
    <span className={cn("flex shrink-0 items-center justify-center", s, TONES[tone] || TONES.primary, className)} aria-hidden="true">
      {Icon ? <Icon strokeWidth={2} /> : null}
    </span>
  );
}

/**
 * Bold page header band used at the top of student pages.
 * <StudentHeader icon={Award} tone="violet" eyebrow="Learn" title="Certificates" description="…" actions={<Button/>}>{children}</StudentHeader>
 */
export function StudentHeader({ icon, tone = "primary", eyebrow, title, description, actions, children, className }) {
  // Plain page header (no band, no glow): title, one line of help text, actions on the right.
  void icon;
  void tone;
  return (
    <header className={cn("mb-6 border-b border-line pb-5 sm:mb-8 sm:pb-6", className)}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          {eyebrow && <p className="mb-1 text-[13px] font-medium text-muted">{eyebrow}</p>}
          <h1 className="font-display text-2xl leading-tight font-bold tracking-tight text-balance text-fg sm:text-[30px]">{title}</h1>
          {description && <p className="mt-1.5 max-w-2xl text-sm text-muted sm:text-[15px]">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children ? <div className="mt-5">{children}</div> : null}
    </header>
  );
}

/** Plain stat: small label, number, optional hint. `to` makes it a link. */
export function StatTile({ icon: Icon, label, value, hint, to, className }) {
  const body = (
    <>
      <p className="flex items-center gap-1.5 text-[13px] text-muted">
        {Icon ? <Icon className="size-4 text-subtle" strokeWidth={1.9} aria-hidden="true" /> : null}
        <span className="truncate">{label}</span>
        {to ? <ArrowRight className="ml-auto size-3.5 text-subtle transition-colors group-hover:text-primary" aria-hidden="true" /> : null}
      </p>
      <p className="mt-1.5 text-xl leading-none font-semibold text-fg tabular-nums">{value}</p>
      {hint ? <p className="mt-1 truncate text-xs text-muted">{hint}</p> : null}
    </>
  );
  const cls = cn("group block min-w-0 rounded-xl border border-line bg-surface p-4", to && "transition-colors hover:border-line-strong", className);
  return to ? (
    <Link to={to} className={cls}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** Section title with an optional "see all" link. */
export function SectionTitle({ title, hint, link, linkLabel = "See all", as: H = "h2", className }) {
  return (
    <div className={cn("mb-4 flex items-end justify-between gap-3", className)}>
      <div className="min-w-0">
        <H className="font-display text-lg font-bold tracking-tight text-fg sm:text-xl">{title}</H>
        {hint && <p className="mt-0.5 text-[13px] text-muted">{hint}</p>}
      </div>
      {link && (
        <Link to={link} className="inline-flex min-h-10 shrink-0 items-center gap-1 text-sm font-semibold text-primary hover:underline">
          {linkLabel} <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}

/** Plain white card. */
export function Panel({ className, as: As = "div", ...props }) {
  return <As className={cn("rounded-xl border border-line bg-surface", className)} {...props} />;
}

/** Pill tab-like filter buttons (controlled). items = [{ value, label, count }] */
export function PillTabs({ items, value, onChange, className, label }) {
  return (
    <div role="tablist" aria-label={label} className={cn("scrollbar-none -mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0", className)}>
      {items.map((it) => {
        const active = it.value === value;
        return (
          <button
            key={it.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(it.value)}
            className={cn(
              "inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors",
              active ? "border-fg bg-fg text-bg" : "border-line bg-surface text-fg/80 hover:border-line-strong hover:text-fg",
            )}
          >
            {it.label}
            {it.count != null ? (
              <span className={cn("rounded-full px-1.5 py-px text-[11px] tabular-nums", active ? "bg-bg/20 text-bg" : "bg-surface-2 text-muted")}>{it.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
