// "Work plan" tab of the PM project page: whether the plan is live, the parts of the work (one
// accordion item per part, PhaseAccordionItem) and all tasks with plain filters. Every action is the
// page's own handler (approve / pause the plan, approve a part, approve or hold a task).
import { useEffect, useMemo, useState } from "react";
import PropTypes from "prop-types";
import AlertTriangle from "lucide-react/dist/esm/icons/alert-triangle";
import CircleCheck from "lucide-react/dist/esm/icons/circle-check";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import Lock from "lucide-react/dist/esm/icons/lock";
import Pencil from "lucide-react/dist/esm/icons/pencil";
import Sparkles from "lucide-react/dist/esm/icons/sparkles";
import { Accordion } from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PhaseAccordionItem } from "@/modules/project-manager/components/PhaseAccordionItem";
import { formatRupees } from "@/modules/project-manager/lib/pm-plain";
import { taskRoleLabel, taskStatusLabel } from "@/modules/project-manager/lib/pm-project-view";
import { cn } from "@/shared/lib/utils";

const TASK_PREVIEW = 4;
const TASK_STATUS_CLASS = {
  VERIFIED: "border-emerald-200 bg-emerald-50 text-emerald-800",
  COMPLETED: "border-amber-200 bg-amber-50 text-amber-900",
  PENDING: "border-border bg-muted text-muted-foreground",
};

function TaskActions({ task, approvingTaskKey, onApproveTask, onHoldTask }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {task.status === "COMPLETED" && !task.isHeld ? (
        <Button
          variant="outline"
          size="xs"
          className="rounded-full"
          disabled={Boolean(approvingTaskKey)}
          onClick={() => onApproveTask(task.originalTaskId, task.phaseId)}
          aria-label={`Approve task: ${task.title}`}
        >
          {approvingTaskKey === task.id ? "Approving..." : "Approve"}
        </Button>
      ) : null}
      <Button
        variant="ghost"
        size="xs"
        className="rounded-full border border-border/70"
        onClick={() => onHoldTask(task.originalTaskId, task.phaseId, !task.isHeld)}
        aria-label={`${task.isHeld ? "End hold on" : "Hold"} task: ${task.title}`}
      >
        {task.isHeld ? "End hold" : "Hold"}
      </Button>
    </div>
  );
}

TaskActions.propTypes = {
  task: PropTypes.object.isRequired,
  approvingTaskKey: PropTypes.string,
  onApproveTask: PropTypes.func.isRequired,
  onHoldTask: PropTypes.func.isRequired,
};

export function WorkPlanPanel({
  projectId,
  planApproved,
  sopBusy = false,
  onApproveSop,
  onHoldSop,
  onEditPlan,
  phaseRows,
  completedPhases,
  activePhaseValue,
  onActivePhaseChange,
  accordionRef,
  onApproveMilestone,
  onHoldTask,
  onApproveTask,
  approvingTaskKey = null,
  taskRows,
  roleRows,
  totalSummary,
}) {
  const [roleFilter, setRoleFilter] = useState("ALL");
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    setShowAll(false);
  }, [roleFilter, projectId, taskRows.length]);

  useEffect(() => {
    setRoleFilter("ALL");
  }, [projectId]);

  const filteredRows = useMemo(
    () => (roleFilter === "ALL" ? taskRows : taskRows.filter((task) => task.leadRole === roleFilter)),
    [roleFilter, taskRows]
  );
  const visibleRows = showAll ? filteredRows : filteredRows.slice(0, TASK_PREVIEW);

  const money = useMemo(() => {
    const done = phaseRows.filter((row) => ["Approved", "Completed", "Paid"].includes(row.status));
    const sum = (rows) => rows.reduce((total, row) => total + Number(row.amount || 0), 0);
    return { done: sum(done), left: sum(phaseRows) - sum(done) };
  }, [phaseRows]);

  const chips = [totalSummary, ...roleRows];

  return (
    <div className="space-y-6">
      {planApproved ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-card p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <CircleCheck className="mt-0.5 size-5 shrink-0 text-emerald-600" aria-hidden="true" />
            <div>
              <h3 className="text-sm font-semibold text-foreground">Work plan is live: the client and expert can see it</h3>
              <p className="mt-0.5 text-xs text-muted-foreground">Pause it if you need to change something before they go on.</p>
            </div>
          </div>
          <Button type="button" variant="outline" className="rounded-full" disabled={sopBusy} onClick={onHoldSop}>
            {sopBusy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Lock className="size-4" aria-hidden="true" />}
            Pause work plan
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50/60 p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between dark:border-amber-500/30 dark:bg-amber-500/10">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" aria-hidden="true" />
            <div>
              <h3 className="text-sm font-semibold text-foreground">The work plan is waiting for your approval</h3>
              <p className="mt-0.5 text-xs text-muted-foreground">The client and the expert can&apos;t start until you approve it.</p>
            </div>
          </div>
          <Button type="button" className="rounded-full" disabled={sopBusy} onClick={onApproveSop}>
            {sopBusy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <CircleCheck className="size-4" aria-hidden="true" />}
            Approve and release the plan
          </Button>
        </div>
      )}

      <section aria-labelledby="pm-parts-title" className="space-y-4 rounded-2xl border border-border/70 bg-card p-4 shadow-xs sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 id="pm-parts-title" className="text-base font-semibold text-foreground">
              Parts of the work
            </h3>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {phaseRows.length} {phaseRows.length === 1 ? "part" : "parts"} · {completedPhases} done ·{" "}
              {Math.max(phaseRows.length - completedPhases, 0)} to go
            </p>
            {phaseRows.length > 0 ? (
              <p className="mt-0.5 text-xs text-muted-foreground">
                Done parts are worth {formatRupees(money.done)} · parts still to do {formatRupees(money.left)}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" className="rounded-full" onClick={onEditPlan}>
              <Pencil className="size-4" aria-hidden="true" />
              Edit work plan
            </Button>
            <Button type="button" variant="ghost" size="sm" className="rounded-full" onClick={onEditPlan}>
              <Sparkles className="size-4" aria-hidden="true" />
              Edit with AI
            </Button>
          </div>
        </div>

        {phaseRows.length > 0 ? (
          <div ref={accordionRef}>
            <Accordion
              type="single"
              collapsible
              value={activePhaseValue}
              onValueChange={(nextValue) => onActivePhaseChange((currentValue) => (currentValue === nextValue ? "" : nextValue))}
              className="space-y-3"
            >
              {phaseRows.map((milestone, index) => (
                <PhaseAccordionItem
                  key={`phase-${milestone.phase}`}
                  value={`phase-${milestone.phase}`}
                  milestone={milestone}
                  previousPhase={index > 0 ? phaseRows[index - 1].phase : null}
                  onApproveMilestone={onApproveMilestone}
                  onHoldTask={onHoldTask}
                  onApproveTask={onApproveTask}
                  approvingTaskKey={approvingTaskKey}
                />
              ))}
            </Accordion>
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-border/70 bg-muted/20 px-4 py-6 text-sm text-muted-foreground">
            This project has no parts yet. Use Edit work plan to add them.
          </p>
        )}
      </section>

      <section aria-labelledby="pm-all-tasks-title" className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs">
        <div className="space-y-3 border-b border-border/70 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="pm-all-tasks-title" className="text-base font-semibold text-foreground">
              All tasks
            </h3>
            <p className="text-xs text-muted-foreground">
              Showing {visibleRows.length} of {filteredRows.length}
            </p>
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Show tasks for">
            {chips.map((row) => {
              const active = roleFilter === row.role;
              const label = row.role === "ALL" ? "All" : taskRoleLabel(row.role);
              return (
                <button
                  key={row.role}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setRoleFilter(row.role)}
                  title={row.role === "ALL" ? undefined : row.assignee}
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active ? "border-foreground/40 bg-muted text-foreground" : "border-border bg-background text-muted-foreground hover:bg-muted/60"
                  )}
                >
                  {label}
                  <span className="tabular-nums text-muted-foreground">
                    {row.verified}/{row.total}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">The numbers show checked tasks out of all tasks for each person.</p>
        </div>

        <ul className="space-y-2 p-4 md:hidden">
          {visibleRows.map((task) => (
            <li key={task.id} className="rounded-xl border border-border/70 p-3">
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  Part {task.phaseId} · {task.phaseName}
                </p>
                <Badge variant="outline" className={cn("shrink-0 rounded-full text-[11px] font-medium", TASK_STATUS_CLASS[task.status])}>
                  {taskStatusLabel(task.status)}
                </Badge>
              </div>
              <p className="mt-1 text-sm font-medium text-foreground break-words">
                {task.title}
                {task.isHeld ? <span className="ml-1 text-xs font-normal text-amber-800">(on hold)</span> : null}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {taskRoleLabel(task.leadRole)}: {task.leadName}
              </p>
              <div className="mt-2">
                <TaskActions task={task} approvingTaskKey={approvingTaskKey} onApproveTask={onApproveTask} onHoldTask={onHoldTask} />
              </div>
            </li>
          ))}
          {visibleRows.length === 0 ? (
            <li className="rounded-xl border border-dashed border-border/70 px-4 py-6 text-center text-sm text-muted-foreground">No tasks for this person.</li>
          ) : null}
        </ul>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[760px] table-fixed text-left">
            <colgroup>
              <col className="w-12" />
              <col className="w-[170px]" />
              <col />
              <col className="w-[190px]" />
              <col className="w-[170px]" />
              <col className="w-[150px]" />
            </colgroup>
            <thead className="bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2.5 font-medium">#</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Part</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Task</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Who</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Status</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {visibleRows.map((task) => (
                <tr key={task.id} className="align-top">
                  <td className="px-4 py-3 text-sm text-muted-foreground">{task.serial}</td>
                  <td className="px-4 py-3 text-sm text-foreground">
                    Part {task.phaseId}
                    <div className="mt-0.5 text-xs text-muted-foreground break-words">{task.phaseName}</div>
                  </td>
                  <td className="px-4 py-3 text-sm font-medium text-foreground break-words">
                    {task.title}
                    {task.isHeld ? <span className="ml-1 text-xs font-normal text-amber-800">(on hold)</span> : null}
                  </td>
                  <td className="px-4 py-3 text-sm text-foreground break-words">
                    {task.leadName}
                    <div className="text-xs text-muted-foreground">{taskRoleLabel(task.leadRole)}</div>
                  </td>
                  <td className="px-4 py-3">
                    <Badge variant="outline" className={cn("rounded-full text-xs font-medium", TASK_STATUS_CLASS[task.status])}>
                      {taskStatusLabel(task.status)}
                    </Badge>
                  </td>
                  <td className="px-4 py-3">
                    <TaskActions task={task} approvingTaskKey={approvingTaskKey} onApproveTask={onApproveTask} onHoldTask={onHoldTask} />
                  </td>
                </tr>
              ))}
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-muted-foreground">
                    No tasks for this person.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        {filteredRows.length > TASK_PREVIEW ? (
          <div className="flex justify-end border-t border-border/70 px-4 py-3">
            <Button type="button" variant="outline" size="sm" className="rounded-full" onClick={() => setShowAll((current) => !current)}>
              {showAll ? "Show fewer tasks" : `Show all ${filteredRows.length} tasks`}
            </Button>
          </div>
        ) : null}
      </section>
    </div>
  );
}

WorkPlanPanel.propTypes = {
  projectId: PropTypes.string.isRequired,
  planApproved: PropTypes.bool.isRequired,
  sopBusy: PropTypes.bool,
  onApproveSop: PropTypes.func.isRequired,
  onHoldSop: PropTypes.func.isRequired,
  onEditPlan: PropTypes.func.isRequired,
  phaseRows: PropTypes.arrayOf(PropTypes.object).isRequired,
  completedPhases: PropTypes.number.isRequired,
  activePhaseValue: PropTypes.string,
  onActivePhaseChange: PropTypes.func.isRequired,
  accordionRef: PropTypes.oneOfType([PropTypes.func, PropTypes.shape({ current: PropTypes.any })]),
  onApproveMilestone: PropTypes.func.isRequired,
  onHoldTask: PropTypes.func.isRequired,
  onApproveTask: PropTypes.func.isRequired,
  approvingTaskKey: PropTypes.string,
  taskRows: PropTypes.arrayOf(PropTypes.object).isRequired,
  roleRows: PropTypes.arrayOf(PropTypes.object).isRequired,
  totalSummary: PropTypes.object.isRequired,
};

export default WorkPlanPanel;
