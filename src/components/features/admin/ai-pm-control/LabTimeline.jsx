import { CalendarDays, GitCompareArrows } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import LabMessageCard from "./LabMessageCard";
import { ChangesList, EscalationCard, ReadsList, StepTrigger } from "./LabStepParts";
import { STEP_KINDS, dayName, groupByDay, stepKindOf } from "./lab-utils";

// "What happens": the run as a vertical timeline grouped by day. Each step shows what triggered it,
// then how the AI read it, the messages, who it asked for help and the plan changes. In a comparison
// the step bodies of the draft and the live run sit side by side, or one of them with "changed" marks.

const RAIL_TONES = {
  start: "bg-primary text-primary-foreground",
  daily: "bg-amber-400 text-amber-950",
  followup: "bg-orange-400 text-orange-950",
  evening: "bg-indigo-500 text-white", // WS-C
  approve: "bg-emerald-500 text-white",
  pay: "bg-violet-500 text-white",
  client: "bg-sky-500 text-white",
  expert: "bg-emerald-600 text-white",
};

function StepBody({ step, stepPos, marks, otherLabel, filter }) {
  if (!step) return <p className="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">This step did not run here.</p>;
  const messages = step.messages.map((message, index) => ({ message, index }));
  const shown = messages.filter(({ message }) => filter === "all" || message.to === filter || (filter === "PM" && !["CLIENT", "FREELANCER"].includes(message.to)));
  const escalations = filter === "all" || filter === "PM" ? step.escalations : [];
  const hidden = messages.length - shown.length;
  const empty = !messages.length && !step.escalations.length && !step.reads.length && !step.changes.length;

  return (
    <div className="space-y-2.5">
      <ReadsList reads={step.reads} />
      {shown.map(({ message, index }) => (
        <LabMessageCard key={index} message={message} mark={marks?.get(`${stepPos}:${index}`)} otherLabel={otherLabel} />
      ))}
      {escalations.map((escalation, index) => (
        <EscalationCard key={`escalation-${index}`} escalation={escalation} />
      ))}
      <ChangesList changes={step.changes} />
      {empty ? <p className="text-xs italic text-muted-foreground">Nothing is sent at this point.</p> : null}
      {hidden > 0 ? (
        <p className="text-xs text-muted-foreground">
          {hidden} message{hidden === 1 ? "" : "s"} to other people hidden by the filter.
        </p>
      ) : null}
    </div>
  );
}

function ColumnLabel({ children, tone }) {
  return <p className={cn("mb-1.5 text-[11px] font-semibold uppercase tracking-wide lg:hidden", tone)}>{children}</p>;
}

/**
 * primary: the result that drives the timeline (the draft one in a comparison); secondary: the live
 * result in a comparison, else null. marks: compareRuns(primary, secondary). view: side|draft|live.
 */
export default function LabTimeline({ primary, secondary, marks, view = "side", filter = "all", scriptSteps = [] }) {
  const comparing = Boolean(secondary && marks);
  const side = comparing && view === "side";
  const lead = comparing && view === "live" ? secondary : primary;
  const groups = groupByDay(lead.steps);
  const sameLength = lead.steps.length === scriptSteps.length;

  return (
    <div className="space-y-6">
      {side ? (
        <div className="sticky top-0 z-10 hidden grid-cols-2 gap-4 rounded-lg border bg-background/90 px-4 py-2 text-xs font-semibold uppercase tracking-wide backdrop-blur lg:ml-9 lg:grid">
          <span className="flex items-center gap-1.5 text-primary">
            <GitCompareArrows className="size-3.5" aria-hidden="true" />
            Draft (your edits)
          </span>
          <span className="text-muted-foreground">Live (what runs today)</span>
        </div>
      ) : null}

      {groups.map((group, groupIndex) => (
        <section key={`${group.day}-${groupIndex}`} aria-label={group.day ? dayName(group.day) : "Steps"}>
          {group.day ? (
            <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <span className="flex size-7 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <CalendarDays className="size-3.5" aria-hidden="true" />
              </span>
              {dayName(group.day)}
              <span className="text-xs font-normal text-muted-foreground">Day {groupIndex + 1}</span>
            </h3>
          ) : null}
          <ol className="relative ml-3.5 space-y-7 border-l border-border pl-6">
            {group.items.map(({ step, position, time }) => {
              const kind = stepKindOf(step, sameLength ? scriptSteps[position] : null);
              const Icon = STEP_KINDS[kind]?.icon || CalendarDays;
              return (
                <li key={position} className="relative">
                  <span
                    className={cn("absolute -left-[37px] top-0 flex size-6 items-center justify-center rounded-full shadow-sm ring-4 ring-background", RAIL_TONES[kind] || "bg-muted")}
                    aria-hidden="true"
                  >
                    <Icon className="size-3" />
                  </span>
                  <p className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                    {time ? <time className="font-semibold tabular-nums text-foreground">{time}</time> : null}
                    <span>Step {position + 1}</span>
                  </p>
                  <div className="mb-3">
                    <StepTrigger step={step} kind={kind} />
                  </div>
                  {side ? (
                    <div className="grid gap-4 lg:grid-cols-2">
                      <div className="min-w-0">
                        <ColumnLabel tone="text-primary">Draft (your edits)</ColumnLabel>
                        <StepBody step={step} stepPos={position} marks={marks.draft} otherLabel="live" filter={filter} />
                      </div>
                      <div className="min-w-0 lg:border-l lg:pl-4">
                        <ColumnLabel tone="text-muted-foreground">Live</ColumnLabel>
                        <StepBody step={secondary.steps[position]} stepPos={position} marks={marks.live} otherLabel="draft" filter={filter} />
                      </div>
                    </div>
                  ) : (
                    <StepBody
                      step={step}
                      stepPos={position}
                      marks={comparing ? (view === "live" ? marks.live : marks.draft) : null}
                      otherLabel={view === "live" ? "draft" : "live"}
                      filter={filter}
                    />
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}
