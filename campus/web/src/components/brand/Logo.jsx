import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import catalanceLogo from "@/assets/catalance-logo.svg";

/** The Catalance mark in a brand circle — identical to the main Catalance navbar. */
export function LogoMark({ className }) {
  return (
    <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-full bg-primary", className)}>
      <img src={catalanceLogo} alt="" className="size-[78%] object-contain invert dark:invert-0" draggable="false" />
    </span>
  );
}

export const TAGLINE = "Learn & Earn";

/**
 * "CATALANCE Campus" wordmark. `dark` = render on a dark surface.
 * `tagline` adds the "Learn & Earn" lockup under the wordmark (footer and other roomy spots, not the navbar pill).
 */
export function Logo({ to = "/", className, dark = false, compact = false, tagline = false }) {
  return (
    <Link to={to} className={cn("inline-flex shrink-0 items-center gap-2.5", className)} aria-label={tagline ? `Catalance Campus, ${TAGLINE}. Home` : "Catalance Campus home"}>
      <LogoMark />
      {!compact && (
        <span className="flex flex-col gap-1">
          <span className={cn("flex items-baseline gap-1.5 leading-none", dark ? "text-ink-fg" : "text-fg")}>
            <span className="text-[17px] font-bold tracking-tight uppercase">Catalance</span>
            <span className="font-accent text-[19px]">Campus</span>
          </span>
          {tagline && <span className={cn("text-[10px] leading-none font-semibold tracking-[0.24em] uppercase", dark ? "text-ink-fg/70" : "text-muted")}>{TAGLINE}</span>}
        </span>
      )}
    </Link>
  );
}
