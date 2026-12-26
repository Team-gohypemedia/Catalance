import { CircleCheck, CircleX, FlaskConical, GitCompareArrows, Loader2, RotateCcw, ShieldCheck, Sparkles, Square, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/shared/lib/utils";
import { CLIENT_NAME, EXPERT_NAME } from "./lab-utils";

// What the right panel of the Test lab shows before the first run, while a run is going and when
// the server refused it.

const FEATURES = [
  { icon: Users, title: "Every message", text: "To the client, the expert and the Catalance team, with where it goes and whether it is sent or waits for a person." },
  { icon: Sparkles, title: "Why this text", text: "Fixed wording or written by the AI, which of your reworded messages and knowledge it used." },
  { icon: GitCompareArrows, title: "Draft vs live", text: "Run the same script on your edits and on the published training, and see what changes." },
];

export function LabEmptyState() {
  return (
    <div className="relative overflow-hidden rounded-2xl border bg-card p-6 shadow-sm sm:p-8">
      <div className="pointer-events-none absolute -right-16 -top-16 size-56 rounded-full bg-primary/10 blur-3xl" aria-hidden="true" />
      <div className="relative max-w-2xl space-y-5">
        <span className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <FlaskConical className="size-6" aria-hidden="true" />
        </span>
        <div className="space-y-2">
          <h2 className="text-xl font-semibold tracking-tight">See what the AI PM would do, before you publish</h2>
          <p className="text-sm text-muted-foreground">
            Pick a ready-made script or write your own on the left, then press <span className="font-medium text-foreground">Run test</span>. The real AI project manager plays it out
            on a sample project in memory, day by day, and shows exactly what it would send and why.
          </p>
        </div>
        <p className="flex items-start gap-2 rounded-xl bg-emerald-500/10 px-3 py-2.5 text-sm text-emerald-800 dark:text-emerald-200">
          <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            Nothing is sent. Sample people: {CLIENT_NAME} (client) and {EXPERT_NAME} (expert).
          </span>
        </p>
        <ul className="grid gap-3 sm:grid-cols-3">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <li key={title} className="rounded-xl border bg-background/60 p-3">
              <Icon className="mb-2 size-4 text-primary" aria-hidden="true" />
              <p className="text-sm font-medium">{title}</p>
              <p className="mt-1 text-xs text-muted-foreground">{text}</p>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** labels: the script's step labels; estimate: seconds per step (a guess: the server answers once). */
export function LabLoadingState({ labels, elapsed, useAi, comparing, onStop }) {
  const perStep = useAi ? 4 : 0.5;
  const current = Math.min(Math.max(labels.length - 1, 0), Math.floor(elapsed / perStep));
  const share = labels.length ? Math.min(95, Math.round(((current + 0.5) / labels.length) * 100)) : 50;

  return (
    <div className="space-y-4 rounded-2xl border bg-card p-5 shadow-sm" aria-busy="true">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <Loader2 className="size-5 animate-spin" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1" aria-live="polite">
          <p className="text-sm font-semibold">{comparing ? "Running your draft and the live version…" : "Playing out the script…"}</p>
          <p className="text-xs text-muted-foreground">
            <span className="tabular-nums">{elapsed} s</span> ·{" "}
            {useAi ? "With the real AI this can take up to 40 seconds." : "Without the AI this takes a few seconds."}
          </p>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={onStop}>
          <Square />
          Stop
        </Button>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div className="h-full rounded-full bg-primary transition-all duration-500" style={{ width: `${share}%` }} />
      </div>
      <ol className="space-y-3">
        {labels.map((label, index) => {
          const done = index < current;
          const active = index === current;
          return (
            <li key={index} className={cn("flex gap-3 transition-opacity", !done && !active && "opacity-50")}>
              <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center">
                {done ? (
                  <CircleCheck className="size-4 text-emerald-500" aria-hidden="true" />
                ) : active ? (
                  <Loader2 className="size-4 animate-spin text-primary" aria-hidden="true" />
                ) : (
                  <span className="size-2 rounded-full bg-muted-foreground/40" aria-hidden="true" />
                )}
              </span>
              <div className="min-w-0 flex-1 space-y-2">
                <p className={cn("truncate text-sm", active ? "font-medium" : "text-muted-foreground")}>
                  <span className="mr-1.5 tabular-nums text-muted-foreground">{index + 1}.</span>
                  {label}
                </p>
                {active ? (
                  <div className="space-y-2 rounded-xl border p-3">
                    <div className="flex items-center gap-2">
                      <Skeleton className="size-7 rounded-full" />
                      <Skeleton className="h-3 w-32" />
                      <Skeleton className="ml-auto h-4 w-16 rounded-full" />
                    </div>
                    <Skeleton className="h-3 w-full" />
                    <Skeleton className="h-3 w-4/5" />
                    <Skeleton className="h-3 w-2/3" />
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function LabErrorState({ error, onRetry }) {
  return (
    <div role="alert" className="space-y-3 rounded-2xl border border-rose-500/30 bg-rose-500/6 p-5">
      <div className="flex items-start gap-3">
        <CircleX className="mt-0.5 size-5 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-semibold">The test did not run</p>
          <p className="text-sm text-muted-foreground">{error.message}</p>
          {error.errors?.length ? (
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
              {error.errors.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        <RotateCcw />
        Try again
      </Button>
    </div>
  );
}
