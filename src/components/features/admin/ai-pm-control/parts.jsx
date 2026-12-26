import { forwardRef, useMemo, useState } from "react";
import { AlertTriangle, CircleAlert, Info } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { ROLE_LABELS, wordDiff } from "./control-utils";

// Small building blocks shared by the AI PM Control tabs.

/** The UI kit's Textarea look, with a ref (the kit's Textarea does not forward refs). */
export const TextArea = forwardRef(function TextArea({ className, ...props }, ref) {
  return (
    <textarea
      ref={ref}
      data-slot="textarea"
      className={cn(
        "border-input placeholder:text-sm placeholder:text-muted-foreground/50 focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:bg-input/30 flex min-h-16 w-full rounded-md border bg-transparent px-3 py-2 text-base shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        className,
      )}
      {...props}
    />
  );
});

const TONES = {
  neutral: "border-border bg-muted/40 text-foreground",
  success: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  warning: "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200",
  danger: "border-destructive/40 bg-destructive/10 text-destructive",
  info: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  primary: "border-primary/30 bg-primary/10 text-foreground",
};

export function Pill({ tone = "neutral", icon: Icon = null, children, className, title, onClick }) {
  const classes = cn(
    "inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium",
    TONES[tone] || TONES.neutral,
    onClick ? "cursor-pointer transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" : "",
    className,
  );
  const inner = (
    <>
      {Icon ? <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : null}
      <span className="truncate">{children}</span>
    </>
  );
  return onClick ? (
    <button type="button" className={classes} title={title} onClick={onClick}>
      {inner}
    </button>
  ) : (
    <span className={classes} title={title}>
      {inner}
    </span>
  );
}

export function Callout({ tone = "warning", title, children, actions = null, icon = null, className }) {
  const Icon = icon || (tone === "danger" ? CircleAlert : tone === "info" ? Info : AlertTriangle);
  return (
    <div className={cn("flex flex-col gap-3 rounded-2xl border p-4 text-sm sm:flex-row sm:items-start", TONES[tone], className)} role={tone === "danger" ? "alert" : undefined}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1 text-foreground">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function CharCount({ value, max, className }) {
  const length = String(value ?? "").trim().length;
  const over = length > max;
  const near = !over && length > max * 0.9;
  return (
    <span
      className={cn("text-xs tabular-nums", over ? "font-semibold text-destructive" : near ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground", className)}
      aria-live={over ? "polite" : undefined}
    >
      {length.toLocaleString()} / {Number(max).toLocaleString()}
    </span>
  );
}

export function ProgressRing({ value = 0, size = 112, stroke = 10, children, label }) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(1, Number(value) || 0));
  return (
    <div className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth={stroke} className="stroke-muted" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - clamped)}
          className={cn("transition-[stroke-dashoffset] duration-700 ease-out", clamped >= 1 ? "stroke-emerald-500" : "stroke-primary")}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{children}</div>
    </div>
  );
}

export function EmptyState({ icon: Icon = null, title, children, action = null, className }) {
  return (
    <div className={cn("flex flex-col items-center gap-3 rounded-2xl border border-dashed px-6 py-10 text-center", className)}>
      {Icon ? (
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Icon className="h-5 w-5" aria-hidden="true" />
        </span>
      ) : null}
      <div className="space-y-1">
        <p className="font-semibold">{title}</p>
        {children ? <div className="mx-auto max-w-md text-sm text-muted-foreground">{children}</div> : null}
      </div>
      {action}
    </div>
  );
}

const ROLE_TONES = {
  FREELANCER: "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  CLIENT: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  ANY: "border-border bg-muted text-muted-foreground",
};

export function RoleBadge({ role }) {
  const key = ROLE_TONES[role] ? role : "ANY";
  return (
    <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium", ROLE_TONES[key])} title="Who reads this message">
      {key === "ANY" ? "Expert & client" : `${ROLE_LABELS[key]} reads it`}
    </span>
  );
}

const LONG_TEXT = 420;

/** Before → after, with the changed words marked. Long texts fold. */
export function DiffText({ before = "", after = "", className }) {
  const [open, setOpen] = useState(false);
  const parts = useMemo(() => wordDiff(before, after), [before, after]);
  const long = Math.max(String(before).length, String(after).length) > LONG_TEXT;
  if (!before && !after) return <p className={cn("text-xs text-muted-foreground", className)}>(empty)</p>;
  return (
    <div className={cn("space-y-1", className)}>
      <div
        className={cn(
          "whitespace-pre-wrap wrap-break-word rounded-xl border bg-muted/20 px-3 py-2 text-sm leading-relaxed",
          long && !open && "max-h-40 overflow-hidden mask-[linear-gradient(to_bottom,black_70%,transparent)]",
        )}
      >
        {parts.map((part, index) =>
          part.type === "same" ? (
            <span key={index}>{part.text}</span>
          ) : part.type === "add" ? (
            <ins key={index} className="rounded-sm bg-emerald-500/15 text-emerald-800 no-underline dark:text-emerald-200">
              {part.text}
            </ins>
          ) : (
            <del key={index} className="rounded-sm bg-destructive/10 text-destructive/80 decoration-destructive/60">
              {part.text}
            </del>
          ),
        )}
      </div>
      {long ? (
        <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => setOpen((value) => !value)}>
          {open ? "Show less" : "Show all"}
        </button>
      ) : null}
    </div>
  );
}

export function SectionHeading({ icon: Icon = null, title, description, actions = null }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0 space-y-1">
        <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
          {Icon ? <Icon className="h-5 w-5 text-primary" aria-hidden="true" /> : null}
          {title}
        </h2>
        {description ? <p className="max-w-3xl text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}
