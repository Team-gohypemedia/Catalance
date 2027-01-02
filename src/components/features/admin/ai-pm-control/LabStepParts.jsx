import { ArrowRight, Ban, Bot, Brain, CircleCheck, CirclePlus, Hand, Link2, ListTodo, Repeat, Siren } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { CLIENT_NAME, ESCALATION_LABELS, EXPERT_NAME, STEP_KINDS, handledByAi, readTypeOf, useLab } from "./lab-utils";

// The parts of one step in the Test lab timeline: what triggered it, how the AI read each chat
// message, who it asked for help, and what it changed in the plan.

const PEOPLE = {
  client: { name: CLIENT_NAME, role: "client", avatar: "bg-sky-500 text-white", bubble: "bg-sky-500/10 border-sky-500/20", initial: "P" },
  expert: { name: EXPERT_NAME, role: "expert", avatar: "bg-emerald-500 text-white", bubble: "bg-emerald-500/10 border-emerald-500/20", initial: "A" },
};

export function StepTrigger({ step, kind }) {
  const person = PEOPLE[kind];
  if (person && step.text) {
    return (
      <div className="flex items-start gap-2.5">
        <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold shadow-sm", person.avatar)} aria-hidden="true">
          {person.initial}
        </span>
        <div className="min-w-0 max-w-xl">
          <p className="mb-1 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{person.name}</span> ({person.role}) writes in the project chat
          </p>
          <blockquote className={cn("whitespace-pre-wrap wrap-break-word rounded-2xl rounded-tl-sm border px-3.5 py-2 text-sm", person.bubble)}>{step.text}</blockquote>
        </div>
      </div>
    );
  }
  const info = STEP_KINDS[kind] || STEP_KINDS.daily;
  const Icon = info.icon;
  return (
    <div className="inline-flex max-w-full items-center gap-2 rounded-full border bg-muted/50 py-1 pl-1 pr-3 text-sm">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-background text-primary shadow-sm">
        <Icon className="size-3.5" aria-hidden="true" />
      </span>
      <span className="truncate font-medium">{step.label || info.label}</span>
      <span className="hidden truncate text-xs text-muted-foreground sm:inline">· {info.hint}</span>
    </div>
  );
}

function ConfidenceMeter({ value }) {
  const { confidence } = useLab();
  if (typeof value !== "number" || Number.isNaN(value)) return null;
  const share = value > 1 ? value / 100 : value;
  const percent = Math.round(Math.min(1, Math.max(0, share)) * 100);
  const below = share < confidence;
  return (
    <span
      className="flex items-center gap-1.5"
      title={below ? `Below your bar of ${Math.round(confidence * 100)}%: the AI asks a person instead of acting` : `Sure enough to act (your bar is ${Math.round(confidence * 100)}%)`}
    >
      <span
        role="meter"
        aria-label="How sure the AI is"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${percent}%${below ? ", below your bar" : ""}`}
        className="relative h-1.5 w-14 overflow-hidden rounded-full bg-muted"
      >
        <span className={cn("absolute inset-y-0 left-0 rounded-full", below ? "bg-amber-500" : "bg-emerald-500")} style={{ width: `${percent}%` }} />
        <span className="absolute inset-y-0 w-px bg-foreground/40" style={{ left: `${Math.round(confidence * 100)}%` }} aria-hidden="true" />
      </span>
      <span className="tabular-nums text-[11px] text-muted-foreground">{percent}%</span>
    </span>
  );
}

export function ReadsList({ reads }) {
  if (!reads.length) return null;
  return (
    <section aria-label="How the AI read it" className="rounded-xl border border-dashed bg-muted/20 px-3 py-2.5">
      <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        <Brain className="size-3.5" aria-hidden="true" />
        How the AI read it
      </p>
      <ul className="space-y-2">
        {reads.map((read, index) => {
          const type = readTypeOf(read.type);
          const who = read.actor === "client" ? CLIENT_NAME : read.actor === "expert" ? EXPERT_NAME : "";
          return (
            <li key={index} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
              <span className={cn("rounded-full px-2 py-0.5 font-medium ring-1 ring-inset", type.tone)}>{type.label}</span>
              <ConfidenceMeter value={read.confidence} />
              {read.summary ? <span className="min-w-0 text-foreground/80">{read.summary}</span> : null}
              {read.text && reads.length > 1 ? (
                <span className="w-full truncate text-muted-foreground">
                  {who ? `${who}: ` : ""}“{read.text}”
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function EscalationCard({ escalation }) {
  const typeLabel = ESCALATION_LABELS[String(escalation.type || "").toUpperCase()] || "";
  // round 8 (P1): under "AI only" the AI handled it alone and only logged it; no person was asked
  if (handledByAi(escalation)) {
    return (
      <article className="rounded-xl border border-border bg-muted/40 p-3.5">
        <header className="flex flex-wrap items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-full bg-muted text-muted-foreground" aria-hidden="true">
            <Bot className="size-3.5" />
          </span>
          <p className="min-w-0 flex-1 text-sm font-medium text-foreground/80">Handled by the AI (logged): {escalation.title || typeLabel || "a decision"}</p>
          {typeLabel ? <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{typeLabel}</span> : null}
        </header>
        {escalation.whatHappened ? <p className="mt-2 whitespace-pre-wrap pl-9 text-sm text-muted-foreground">{escalation.whatHappened}</p> : null}
      </article>
    );
  }
  return (
    <article className="rounded-xl border border-amber-500/30 bg-amber-500/7 p-3.5 shadow-sm dark:bg-amber-500/10">
      <header className="flex flex-wrap items-center gap-2">
        <span className="flex size-7 items-center justify-center rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300" aria-hidden="true">
          <Siren className="size-3.5" />
        </span>
        <p className="min-w-0 flex-1 text-sm font-semibold text-amber-900 dark:text-amber-100">Asked a person: {escalation.title || typeLabel || "needs a decision"}</p>
        {typeLabel ? <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">{typeLabel}</span> : null}
      </header>
      {escalation.whatHappened || escalation.decisionNeeded ? (
        <dl className="mt-2 space-y-1.5 pl-9 text-sm">
          {escalation.whatHappened ? (
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-amber-800/80 dark:text-amber-300/80">What happened</dt>
              <dd className="whitespace-pre-wrap text-foreground/90">{escalation.whatHappened}</dd>
            </div>
          ) : null}
          {escalation.decisionNeeded ? (
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-amber-800/80 dark:text-amber-300/80">Decision needed</dt>
              <dd className="whitespace-pre-wrap text-foreground/90">{escalation.decisionNeeded}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
    </article>
  );
}

/** An icon for a plain change sentence. */
function changeIcon(text) {
  const value = text.toLowerCase();
  if (/approv|complet|\bdone\b|verified|checked/.test(value)) return { icon: CircleCheck, tone: "text-emerald-600 dark:text-emerald-400" };
  if (/block|stuck/.test(value)) return { icon: Ban, tone: "text-rose-600 dark:text-rose-400" };
  if (/carried|again|round/.test(value)) return { icon: Repeat, tone: "text-sky-600 dark:text-sky-400" };
  if (/\blink\b/.test(value)) return { icon: Link2, tone: "text-indigo-600 dark:text-indigo-400" };
  if (/added|new task|created/.test(value)) return { icon: CirclePlus, tone: "text-sky-600 dark:text-sky-400" };
  if (/wait|review|ready/.test(value)) return { icon: Hand, tone: "text-amber-600 dark:text-amber-400" };
  if (/start|moved|next|progress/.test(value)) return { icon: ArrowRight, tone: "text-primary" };
  return { icon: ListTodo, tone: "text-muted-foreground" };
}

export function ChangesList({ changes }) {
  if (!changes.length) return null;
  return (
    <section aria-label="Changes to the plan" className="rounded-xl bg-muted/30 px-3 py-2.5">
      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Changes to the plan</p>
      <ul className="space-y-1">
        {changes.map((change, index) => {
          const { icon: Icon, tone } = changeIcon(change);
          return (
            <li key={index} className="flex items-start gap-2 text-sm">
              <Icon className={cn("mt-0.5 size-4 shrink-0", tone)} aria-hidden="true" />
              <span className="min-w-0">{change}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
