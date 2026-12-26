import { useMemo, useState } from "react";
import { cn } from "@/shared/lib/utils";
import { diffWords } from "./lab-utils";

// Two versions of a message: an inline word diff ("Changes") or the two texts next to each other.

function TextBlock({ label, text, muted }) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn("whitespace-pre-wrap wrap-break-word rounded-md border p-3 text-xs leading-relaxed", muted ? "bg-muted/40 text-muted-foreground" : "bg-background")}>
        {text || <span className="italic">(empty)</span>}
      </p>
    </div>
  );
}

export default function LabTextDiff({ before, after, beforeLabel, afterLabel }) {
  const [mode, setMode] = useState("changes");
  const parts = useMemo(() => (mode === "changes" ? diffWords(before, after) : null), [mode, before, after]);
  const showBoth = mode === "both" || !parts;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="How to show the difference" className="inline-flex rounded-md bg-muted p-0.5 text-xs">
          {[
            ["changes", "Changes"],
            ["both", "Both texts"],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              onClick={() => setMode(value)}
              className={cn("rounded px-2.5 py-1 transition", mode === value ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}
            >
              {label}
            </button>
          ))}
        </div>
        {!showBoth ? (
          <p className="flex items-center gap-3 text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-3 rounded-sm bg-rose-500/30" aria-hidden="true" /> {beforeLabel}
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-3 rounded-sm bg-emerald-500/30" aria-hidden="true" /> {afterLabel}
            </span>
          </p>
        ) : null}
      </div>
      {showBoth ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <TextBlock label={beforeLabel} text={before} muted />
          <TextBlock label={afterLabel} text={after} />
        </div>
      ) : (
        <p className="whitespace-pre-wrap wrap-break-word rounded-md border bg-background p-3 text-xs leading-relaxed">
          {parts.map((part, index) => {
            if (part.type === "add") {
              return (
                <ins key={index} className="rounded-sm bg-emerald-500/15 text-emerald-800 no-underline dark:text-emerald-200">
                  {part.text}
                </ins>
              );
            }
            if (part.type === "del") {
              return (
                <del key={index} className="rounded-sm bg-rose-500/15 text-rose-700 decoration-rose-500/60 dark:text-rose-300">
                  {part.text}
                </del>
              );
            }
            return <span key={index}>{part.text}</span>;
          })}
        </p>
      )}
    </div>
  );
}
