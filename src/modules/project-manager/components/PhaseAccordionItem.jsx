import PropTypes from "prop-types";
import Lock from "lucide-react/dist/esm/icons/lock";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { formatRupees } from "@/modules/project-manager/lib/pm-plain";
import { taskStatusLabel } from "@/modules/project-manager/lib/pm-project-view";

const phaseStatusStyles = {
  Completed: "border-emerald-200 bg-emerald-50 text-emerald-800",
  Approved: "border-emerald-200 bg-emerald-50 text-emerald-800",
  Paid: "border-emerald-200 bg-emerald-50 text-emerald-800",
  "Pending Approval": "border-amber-200 bg-amber-50 text-amber-900",
  Pending: "border-sky-200 bg-sky-50 text-sky-800",
  Locked: "border-border bg-muted text-muted-foreground",
};

const taskStatusStyles = {
  VERIFIED: "border-emerald-200 bg-emerald-50 text-emerald-800",
  COMPLETED: "border-amber-200 bg-amber-50 text-amber-900",
  PENDING: "border-border bg-muted text-muted-foreground",
};

const getStatusClass = (status, type = "phase") => {
  if (type === "task") {
    return taskStatusStyles[status] || "border-border bg-muted text-muted-foreground";
  }

  return phaseStatusStyles[status] || "border-border bg-muted text-muted-foreground";
};

// The status words the server sends (buildMilestonesForProject), in plain words.
const phaseStatusLabel = (status, previousPhase) => {
  if (status === "Completed") return "Done";
  if (status === "Approved") return "Approved";
  if (status === "Paid") return "Paid";
  if (status === "Pending Approval") return "Waiting for your check";
  if (status === "Pending") return "In progress";
  if (status === "Locked") return previousPhase ? `Starts after part ${previousPhase}` : "Not started";
  return status || "Not started";
};

export const PhaseAccordionItem = ({
  milestone,
  value,
  onApproveMilestone,
  onHoldTask,
  onApproveTask,
  approvingTaskKey = null,
  previousPhase = null,
}) => {
  const totalTasks = Number(milestone.totalTasks || milestone.tasks?.length || 0);
  const verifiedCount = Number(milestone.verifiedCount || 0);
  const pendingCount = Math.max(totalTasks - verifiedCount, 0);
  const isLocked = milestone.status === "Locked";
  const tasks = Array.isArray(milestone.tasks) ? milestone.tasks : [];
  // round 7: the server marks the part after an approved one "Pending Approval" even while its tasks are
  // still open. Then it reads "In progress" here, so it never says "Waiting for your check" beside
  // "Blocked by" the expert. Display only: the Approve button and the payout rules do not change.
  const openTaskCount = tasks.filter((task) => !task.isHeld && task.status === "PENDING").length;
  const stillOpen = milestone.status === "Pending Approval" && openTaskCount > 0;
  const shownStatus = stillOpen ? "Pending" : milestone.status;
  const statusText = phaseStatusLabel(shownStatus, previousPhase);
  const partNote = stillOpen
    ? `${openTaskCount} ${openTaskCount === 1 ? "task is" : "tasks are"} still open in this part. Approve it when they are done.`
    : String(milestone.validationNotes || "").trim();

  return (
    <AccordionItem
      id={`part-${milestone.phase}`}
      value={value}
      className="scroll-mt-24 overflow-hidden rounded-2xl border border-border/70 bg-card transition-colors last:border-b data-[state=open]:border-foreground/20 data-[state=open]:shadow-xs"
    >
      <AccordionTrigger className="px-4 py-3 hover:bg-muted/40 hover:no-underline">
        <div className="flex w-full min-w-0 flex-col gap-2 text-left">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-medium text-muted-foreground">Part {milestone.phase}</p>
              <h4 className="mt-0.5 text-sm font-semibold text-foreground break-words">{milestone.title}</h4>
            </div>
            <Badge
              variant="outline"
              className={`rounded-full border px-2 py-0.5 text-xs font-medium ${getStatusClass(shownStatus)}`}
            >
              {isLocked ? (
                <span className="inline-flex items-center gap-1">
                  <Lock className="h-3 w-3" aria-hidden="true" /> {statusText}
                </span>
              ) : (
                statusText
              )}
            </Badge>
          </div>

          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {/* round 7 (S2): the part's share of the payment plan; hidden while it is not known (null) */}
            {typeof milestone.amount === "number" ? (
              <span>{milestone.amount > 0 ? `Worth ${formatRupees(milestone.amount)}` : "No payment tied to this part"}</span>
            ) : null}
            <span>
              {verifiedCount} of {totalTasks} tasks checked
            </span>
            {pendingCount > 0 ? <span>{pendingCount} to do</span> : null}
          </div>
        </div>
      </AccordionTrigger>

      <AccordionContent className="px-4 pb-4">
        <div className="grid gap-2 border-t border-border/60 pt-3 text-xs md:grid-cols-3">
          <div className="rounded-xl border border-border/60 bg-muted/30 p-3">
            <p className="text-xs font-medium text-muted-foreground">
              {verifiedCount === totalTasks && totalTasks > 0 ? "Checked by" : "Waiting for a check by"}
            </p>
            <p className="mt-1 text-sm font-medium text-foreground break-words">{milestone.verifierName}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {verifiedCount} of {totalTasks} tasks checked
            </p>
          </div>

          <div className="rounded-xl border border-border/60 bg-muted/30 p-3">
            <p className="text-xs font-medium text-muted-foreground">Blocked by</p>
            <p className="mt-1 text-sm font-medium text-foreground break-words">{milestone.stuckOn}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground break-words">{milestone.stuckNote}</p>
          </div>

          <div className="rounded-xl border border-border/60 bg-muted/30 p-3">
            <p className="text-xs font-medium text-muted-foreground">Status</p>
            <Badge
              variant="outline"
              className={`mt-1.5 inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${getStatusClass(shownStatus)}`}
            >
              {statusText}
            </Badge>
            <p className="mt-2 text-xs text-muted-foreground">
              {totalTasks} {totalTasks === 1 ? "task" : "tasks"} in this part
            </p>
          </div>
        </div>

        {partNote ? (
          <div className="mt-2 rounded-xl border border-border/60 bg-muted/30 p-3">
            <p className="text-xs font-medium text-muted-foreground">Notes on this part</p>
            <p className="mt-1 whitespace-pre-line text-sm text-foreground break-words">{partNote}</p>
          </div>
        ) : null}

        <div className="mt-3 space-y-2">
          <p className="text-xs font-medium text-muted-foreground">Tasks</p>
          {tasks.length > 0 ? (
            <div className="overflow-hidden rounded-xl border border-border/60 bg-card">
              <div className="hidden grid-cols-[minmax(0,1fr)_150px_170px_150px] gap-3 border-b border-border/60 bg-muted/40 px-3 py-2 text-xs font-medium text-muted-foreground sm:grid">
                <span>Task</span>
                <span>Who</span>
                <span>Status</span>
                <span>Action</span>
              </div>
              {tasks.map((task) => (
                <div
                  key={task.id}
                  className="grid gap-2 border-t border-border/60 px-3 py-2.5 first:border-t-0 sm:grid-cols-[minmax(0,1fr)_150px_170px_150px] sm:items-center sm:gap-3"
                >
                  <p className="text-sm font-medium text-foreground break-words">
                    {task.title}
                    {task.isHeld ? <span className="ml-2 text-xs font-normal text-amber-800">(on hold)</span> : null}
                  </p>
                  <p className="text-xs text-muted-foreground break-words">{task.leadName}</p>
                  <div>
                    <Badge
                      variant="outline"
                      className={`inline-flex w-fit rounded-full border px-2 py-0.5 text-xs font-medium ${getStatusClass(task.status, "task")}`}
                    >
                      {taskStatusLabel(task.status)}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {task.status === "COMPLETED" && !task.isHeld && onApproveTask ? (
                      <Button
                        variant="outline"
                        size="xs"
                        disabled={Boolean(approvingTaskKey)}
                        onClick={() => onApproveTask(task.originalTaskId || task.id, milestone.phase)}
                        aria-label={`Approve task: ${task.title}`}
                        className="rounded-full"
                      >
                        {approvingTaskKey === task.id ? "Approving..." : "Approve"}
                      </Button>
                    ) : null}
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => onHoldTask(task.originalTaskId || task.id, milestone.phase, !task.isHeld)}
                      aria-label={`${task.isHeld ? "End hold on" : "Hold"} task: ${task.title}`}
                      className="rounded-full border border-border/70"
                    >
                      {task.isHeld ? "End hold" : "Hold"}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-border/70 bg-card px-3 py-3 text-sm text-muted-foreground">
              No tasks in this part yet.
            </p>
          )}
        </div>

        {milestone.eligibleForApproval ? (
          <div className="mt-4 flex flex-col gap-2 border-t border-border/60 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">
              When the work of this part is right, approve it. The expert&apos;s payout for it can then go out.
            </p>
            <Button onClick={() => onApproveMilestone(milestone.phase)} className="h-9 rounded-full px-4 text-sm">
              Approve part {milestone.phase}
            </Button>
          </div>
        ) : null}
      </AccordionContent>
    </AccordionItem>
  );
};

PhaseAccordionItem.propTypes = {
  milestone: PropTypes.shape({
    amount: PropTypes.number,
    eligibleForApproval: PropTypes.bool,
    phase: PropTypes.oneOfType([PropTypes.number, PropTypes.string]).isRequired,
    status: PropTypes.string,
    stuckNote: PropTypes.string,
    stuckOn: PropTypes.string,
    tasks: PropTypes.arrayOf(
      PropTypes.shape({
        id: PropTypes.string.isRequired,
        leadName: PropTypes.string,
        status: PropTypes.string,
        title: PropTypes.string,
      })
    ),
    title: PropTypes.string,
    totalTasks: PropTypes.number,
    verifiedCount: PropTypes.number,
    verifierName: PropTypes.string,
  }).isRequired,
  onApproveMilestone: PropTypes.func.isRequired,
  onHoldTask: PropTypes.func,
  onApproveTask: PropTypes.func,
  approvingTaskKey: PropTypes.string,
  previousPhase: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
  value: PropTypes.string.isRequired,
};

export default PhaseAccordionItem;
