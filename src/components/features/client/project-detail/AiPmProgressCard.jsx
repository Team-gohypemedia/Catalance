import { useCallback, useEffect, useMemo, useState } from "react";
import CheckCircle from "lucide-react/dist/esm/icons/check-circle";
import ExternalLink from "lucide-react/dist/esm/icons/external-link";
import { toast } from "sonner";
import { useAuth } from "@/shared/context/AuthContext";
import { aiPmApi, normalizeAiPmRecord, formatDate } from "@/modules/project-manager/services/ai-pm-api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

const PHASE_LABELS = {
  PENDING: "Not started",
  IN_PROGRESS: "In progress",
  AWAITING_APPROVAL: "Waiting for your approval",
  APPROVED: "Approved by you",
};

/**
 * Read-only "Project progress" card for the client, from the AI project manager record
 * (client-safe audience). Shows nothing when the AI project manager is not running on the project.
 */
const AiPmProgressCard = ({ projectId, className = "" }) => {
  const { authFetch } = useAuth();
  const [record, setRecord] = useState(null);
  const [approving, setApproving] = useState("");

  const load = useCallback(async () => {
    if (!projectId || !authFetch) return;
    try {
      setRecord(await aiPmApi.getClientProgress(authFetch, projectId));
    } catch {
      setRecord(null);
    }
  }, [authFetch, projectId]);

  useEffect(() => {
    load();
  }, [load]);

  // Client-safe record from engine.getRecord(..., { audience: "CLIENT" }): phase/task statuses are
  // already plain words, tasks carry `done` and `link`, approvals come as `pendingApprovals`.
  const view = useMemo(() => {
    const normalized = normalizeAiPmRecord(record);
    if (!normalized) return null;
    const phases = normalized.phases;
    const tasks = phases.flatMap((phase) => phase.tasks);
    const isDone = (task) => (typeof task.done === "boolean" ? task.done : task.status === "COMPLETED");
    const completed = tasks.filter(isDone).length;
    const approvals = (Array.isArray(record?.pendingApprovals) ? record.pendingApprovals : []).map((item) => {
      const isPhase = String(item.kind || "").toLowerCase() === "phase";
      const links = Array.isArray(item.links) ? item.links.filter(Boolean) : [];
      return {
        key: `${isPhase ? "phase" : "task"}:${item.id}`,
        target: isPhase ? { phaseId: item.id } : { taskId: item.id },
        title: item.name || item.title || "",
        kind: isPhase ? "Phase" : "Work",
        link: links[0] || null,
        moreLinks: links.length > 1 ? links.length - 1 : 0,
      };
    });
    return { phases, total: tasks.length, completed, approvals };
  }, [record]);

  if (!view || !view.phases.length) return null;

  const approve = async (item) => {
    if (approving) return;
    setApproving(item.key);
    try {
      await aiPmApi.clientApprove(authFetch, projectId, item.target);
      toast.success("Thanks! We noted your approval.");
      await load();
    } catch (error) {
      toast.error(error?.message || "Could not save your approval. Please try again.");
    } finally {
      setApproving("");
    }
  };

  const percent = view.total ? Math.round((view.completed / view.total) * 100) : 0;

  return (
    <Card className={className}>
      <CardContent className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-semibold text-foreground dark:text-white">Project progress</p>
            <p className="text-xs text-muted-foreground">
              {view.completed} of {view.total} tasks completed
            </p>
          </div>
          <span className="text-sm font-semibold text-foreground dark:text-white">{percent}%</span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${percent}%` }} />
        </div>

        {view.approvals.length ? (
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Waiting for your approval</p>
            {view.approvals.map((item) => (
              <div key={item.key} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/30 p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground dark:text-white">{item.title}</p>
                  {item.link ? (
                    <a href={item.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                      <ExternalLink className="h-3 w-3" />
                      See the work
                      {item.moreLinks ? ` (+${item.moreLinks} more)` : ""}
                    </a>
                  ) : (
                    <p className="text-xs text-muted-foreground">{item.kind === "Phase" ? "Please check this part of the project" : "Please check this work"}</p>
                  )}
                </div>
                <Button size="sm" className="rounded-full" disabled={Boolean(approving)} onClick={() => approve(item)}>
                  <CheckCircle className="mr-1.5 h-3.5 w-3.5" />
                  {approving === item.key ? "Saving..." : "Approve"}
                </Button>
              </div>
            ))}
            <p className="text-xs text-muted-foreground">
              Want changes instead? Just tell your expert in the project chat.
            </p>
          </div>
        ) : null}

        <div className="space-y-2">
          {view.phases.map((phase) => (
            <div key={phase.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="min-w-0 truncate text-foreground dark:text-white">{phase.name}</span>
              <span className="flex items-center gap-2">
                {phase.dueDate ? <span className="text-xs text-muted-foreground">by {formatDate(phase.dueDate)}</span> : null}
                <Badge variant="outline">{PHASE_LABELS[phase.status] || phase.status}</Badge>
              </span>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
};

export default AiPmProgressCard;
