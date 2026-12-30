import { BellRing, Moon, Sunrise } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { hourLabel } from "./control-utils";

// The AI PM's working day at a glance: when messages may go out, the morning run and the reminder.

const START = 5;
const END = 24;
const TICKS = [6, 9, 12, 15, 18, 21, 24];
const at = (hour) => `${((Math.min(END, Math.max(START, hour)) - START) / (END - START)) * 100}%`;

function Marker({ hour, icon: Icon, label, tone, line, side }) {
  const fraction = (hour - START) / (END - START);
  // Near the ends the label grows inwards so it stays inside the card.
  const align = fraction < 0.22 ? "left-0" : fraction > 0.78 ? "right-0" : "left-1/2 -translate-x-1/2";
  return (
    <div className="absolute top-0 flex h-full -translate-x-1/2 flex-col items-center" style={{ left: at(hour) }}>
      <div
        className={cn(
          "absolute flex items-center gap-1 whitespace-nowrap rounded-full border bg-background px-2 py-0.5 text-[11px] font-semibold shadow-sm",
          side === "top" ? "-top-8" : "-bottom-[3.25rem]",
          align,
          tone,
        )}
      >
        <Icon className="h-3 w-3" aria-hidden="true" />
        <span className="tabular-nums">{hourLabel(hour)}</span>
        <span className="hidden font-normal text-muted-foreground sm:inline">{label}</span>
      </div>
      <div className={cn("h-full w-0.5 rounded-full", line)} />
    </div>
  );
}

export default function DayTimeline({ settings, problems = [] }) {
  const { workStartHour: start, workEndHour: end, dailyRunHour: run, followupHour: reminder } = settings;
  const broken = problems.length > 0;
  return (
    <div className={cn("rounded-2xl border bg-muted/10 p-4 sm:p-5", broken && "border-destructive/50")}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold">The AI PM&apos;s day</p>
        <p className="text-xs text-muted-foreground">India time · Monday to Saturday</p>
      </div>
      <div className="px-2 pb-14 pt-10">
        <div className="relative h-8" role="img" aria-label={`Messages go out from ${hourLabel(start)} to ${hourLabel(end)}. Morning tasks at ${hourLabel(run)}, reminder at ${hourLabel(reminder)}.`}>
          <div className="absolute inset-y-2 left-0 right-0 rounded-full bg-muted" />
          <div
            className={cn("absolute inset-y-1 rounded-full border", broken ? "border-destructive/50 bg-destructive/10" : "border-primary/40 bg-primary/15")}
            style={{ left: at(start), width: `calc(${at(end)} - ${at(start)})` }}
          />
          <Marker hour={run} icon={Sunrise} label="Morning tasks & updates" tone="border-primary/40 text-foreground" line="bg-primary" side="top" />
          <Marker hour={reminder} icon={BellRing} label="Reminder" tone="border-sky-500/40 text-foreground" line="bg-sky-500" side="bottom" />
          {/* WS-C: the same evening alert about a silent expert */}
          {Number.isInteger(settings.silentEscalationHour) ? (
            <Marker hour={settings.silentEscalationHour} icon={Moon} label="Silent expert alert" tone="border-indigo-500/40 text-foreground" line="bg-indigo-500" side="top" />
          ) : null}
        </div>
        <div className="relative mt-1 h-4">
          {TICKS.map((hour) => (
            <span key={hour} className="absolute -translate-x-1/2 text-[10px] tabular-nums text-muted-foreground" style={{ left: at(hour) }}>
              {hour === 24 ? "24:00" : hourLabel(hour)}
            </span>
          ))}
        </div>
      </div>
      <ul className="grid gap-2 text-sm sm:grid-cols-3">
        <li className="rounded-xl border bg-background p-2.5">
          <p className="text-xs text-muted-foreground">Messages go out</p>
          <p className="font-semibold tabular-nums">
            {hourLabel(start)}–{hourLabel(end)}
          </p>
        </li>
        <li className="rounded-xl border bg-background p-2.5">
          <p className="text-xs text-muted-foreground">Morning tasks and client updates</p>
          <p className="font-semibold tabular-nums">{hourLabel(run)}</p>
        </li>
        <li className="rounded-xl border bg-background p-2.5">
          <p className="text-xs text-muted-foreground">Reminder to experts who have not replied</p>
          <p className="font-semibold tabular-nums">{hourLabel(reminder)}</p>
        </li>
      </ul>
      {problems.map((problem) => (
        <p key={problem} className="mt-3 text-sm font-medium text-destructive">
          {problem}
        </p>
      ))}
    </div>
  );
}
