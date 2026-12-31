import { useState } from "react";
import { Ban, ChevronDown, Circle, CircleCheck, CircleDot, Info, Layers } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { PHASE_STATUS, TASK_STATUS, humanize } from "./lab-utils";

// The sample project's plan as it stands after the test, and the server's notes about the run.

function TaskIcon({ status }) {
  if (TASK_STATUS[status]?.done) return <CircleCheck className="size-3.5 shrink-0 text-emerald-500" aria-hidden="true" />;
  if (status === "BLOCKED") return <Ban className="size-3.5 shrink-0 text-rose-500" aria-hidden="true" />;
  if (status === "CANCELLED") return <Circle className="size-3.5 shrink-0 text-muted-foreground/40" aria-hidden="true" />;
  if (status === "TODO" || !status) return <Circle className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />;
  return <CircleDot className="size-3.5 shrink-0 text-sky-500" aria-hidden="true" />;
}

// round 6 (R2): "Sold as 2 to 3 weeks (price row) · plan Mon 4 Jan to Mon 25 Jan", as the plan check reads it.
const SOLD_FROM = { price_table: "price row", given: "set for this run", monthly: "monthly service", default: "no price row for this service" };
const planDay = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
};
const soldLine = (project) => {
  const sold = project?.soldTime;
  const start = planDay(project?.plan?.startDate);
  const end = planDay(project?.plan?.endDate);
  return [sold?.text ? `Sold as “${sold.text}”${SOLD_FROM[sold.from] ? ` (${SOLD_FROM[sold.from]})` : ""}` : "", start && end ? `plan ${start} to ${end}` : ""].filter(Boolean).join(" · ");
};

/** version: "draft" or "live" in a comparison (whose plan is shown), else "". */
export default function LabPlanCard({ project, warnings, version = "", defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  const phases = project?.phases || [];
  const tasks = phases.flatMap((phase) => phase.tasks).filter((task) => task.status !== "CANCELLED");
  const done = tasks.filter((task) => TASK_STATUS[task.status]?.done).length;
  const share = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  const current = phases.find((phase) => phase.status === "AWAITING_APPROVAL") || phases.find((phase) => phase.status === "IN_PROGRESS");

  return (
    <div className="space-y-2">
      {phases.length ? (
        <section className="overflow-hidden rounded-xl border bg-card shadow-sm">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
            className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Layers className="size-4" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">
                Project plan after the test{version ? ` (${version})` : ""}
                {project.title ? <span className="font-normal text-muted-foreground"> · {project.title}</span> : null}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {project.serviceName || humanize(project.serviceKey) || "Project"} · {phases.length} part{phases.length === 1 ? "" : "s"} · {done} of {tasks.length} tasks done
                {current ? ` · now: ${current.name}` : ""}
              </span>
              {soldLine(project) ? <span className="block truncate text-xs text-muted-foreground">{soldLine(project)}</span> : null}
            </span>
            <span className="hidden w-24 sm:block" aria-hidden="true">
              <span className="block h-1.5 overflow-hidden rounded-full bg-muted">
                <span className="block h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${share}%` }} />
              </span>
            </span>
            <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden="true" />
          </button>
          {open ? (
            <ol className="grid gap-3 border-t p-4 md:grid-cols-2 2xl:grid-cols-3">
              {phases.map((phase, index) => {
                const status = PHASE_STATUS[phase.status] || { label: humanize(phase.status) || "Not started", dot: "bg-muted-foreground/40" };
                const phaseDone = phase.tasks.filter((task) => TASK_STATUS[task.status]?.done).length;
                return (
                  <li key={`${phase.name}-${index}`} className={cn("rounded-lg border p-3", phase === current && "border-primary/40 bg-primary/3")}>
                    <div className="mb-2 flex items-center gap-2">
                      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold">{index + 1}</span>
                      <p className="min-w-0 flex-1 truncate text-sm font-medium">{phase.name || `Part ${index + 1}`}</p>
                      <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span className={cn("size-2 rounded-full", status.dot)} aria-hidden="true" />
                        {status.label}
                      </span>
                    </div>
                    {phase.tasks.length ? (
                      <ul className="space-y-1">
                        {phase.tasks.map((task, taskIndex) => (
                          <li key={taskIndex} className="flex items-start gap-2 text-xs">
                            <span className="mt-px">
                              <TaskIcon status={task.status} />
                            </span>
                            <span className={cn("min-w-0 flex-1", task.status === "CANCELLED" && "text-muted-foreground line-through")}>
                              {task.title || "Untitled task"}
                              {/* WS-B2: the task's own due date, as the expert reads it */}
                              {task.dueText && !TASK_STATUS[task.status]?.done && task.status !== "CANCELLED" ? (
                                <span className="text-muted-foreground"> · due {task.dueText}</span>
                              ) : null}
                            </span>
                            <span className={cn("shrink-0 text-muted-foreground", task.waitingForClient && "text-amber-600")}>
                              {task.waitingForClient ? "Waiting for the client" : TASK_STATUS[task.status]?.label || humanize(task.status)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-muted-foreground">No tasks yet.</p>
                    )}
                    {phase.tasks.length ? (
                      <p className="mt-2 text-[11px] text-muted-foreground">
                        {phaseDone} of {phase.tasks.length} done
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          ) : null}
        </section>
      ) : null}
      {warnings?.length ? (
        <ul className="space-y-1" aria-label="Notes about this test">
          {warnings.map((warning, index) => (
            <li key={index} className="flex items-start gap-2 rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              <Info className="mt-px size-3.5 shrink-0" aria-hidden="true" />
              <span>{warning}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
