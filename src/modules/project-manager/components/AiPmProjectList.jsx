import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import ChevronRight from "lucide-react/dist/esm/icons/chevron-right";
import Loader from "@/components/common/Loader";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { aiPmApi, BULK_ACTION_LABELS, formatDate, formatDateTime, PROJECT_STATUS_LABELS } from "@/modules/project-manager/services/ai-pm-api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AiPmExpertWaitingBadge } from "@/modules/project-manager/components/AiPmExpertWaitingBadge"; // WS-E
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { todayInIndia } from "@/shared/lib/ai-pm-decision-queue";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

// WS-A: "Projects run by the AI" with checkboxes and bulk settings (client messages automatic or
// draft, pause, resume, test project or not), plus Test / Past due / alerts failing badges. Project
// managers can only change their own projects (the server checks); every change is in the project's
// run log.

const PROJECT_STATUS_STYLES = {
  ACTIVE: "bg-emerald-100 text-emerald-700 border-emerald-300",
  PAUSED: "bg-amber-100 text-amber-700 border-amber-300",
  DELIVERED: "bg-slate-100 text-slate-700 border-slate-300",
  STOPPED: "bg-rose-100 text-rose-700 border-rose-300",
};

const ACTION_ORDER = ["client_draft", "client_auto", "pause", "resume", "set_end_date", "test_on", "test_off"];

const CONFIRM_TEXT = {
  pause: "The AI stops sending messages and running daily checks on these projects until someone resumes it.",
  client_auto: "Client messages on these projects go out without a person checking them first. Messages still pass the safety check.",
  test_on: "Test projects keep the AI off: it is paused, never started again by itself, and nothing is sent to their client or expert. Alerts to the team still work.",
  test_off: "These projects become normal projects again. The AI stays paused until someone resumes it.",
  set_end_date: "The planned end of these projects moves to the day below. Task dates do not change.",
};

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

export const AiPmProjectList = ({ authFetch, resource, rows, onChanged }) => {
  // Reloaded with the project list (the page's Refresh, a bulk change).
  const flags = useAsyncResource(() => aiPmApi.getOpsFlags(authFetch), [authFetch, rows]);
  const [selected, setSelected] = useState(() => new Set());
  const [action, setAction] = useState("");
  const [confirming, setConfirming] = useState(null);
  const [busy, setBusy] = useState(false);
  const [endDate, setEndDate] = useState("");
  const [tellClients, setTellClients] = useState(false);

  const flagsOf = useMemo(() => flags.data?.flags || {}, [flags.data]);
  const visibleIds = useMemo(() => rows.map((row) => row.projectId), [rows]);
  const chosen = visibleIds.filter((id) => selected.has(id));
  const allChosen = visibleIds.length > 0 && chosen.length === visibleIds.length;

  const toggle = (projectId, on) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(projectId);
      else next.delete(projectId);
      return next;
    });
  const toggleAll = (on) => setSelected(on ? new Set(visibleIds) : new Set());

  const run = async (chosenAction) => {
    setBusy(true);
    try {
      const result = await aiPmApi.bulkProjects(authFetch, chosen, chosenAction, chosenAction === "set_end_date" ? { endDate, tellClients } : {});
      const note = (result?.results || []).find((entry) => entry.warning)?.warning;
      if (note) toast.info(`Some projects: ${note}`);
      const counts = result?.counts || {};
      const firstProblem = (result?.results || []).find((entry) => !entry.ok)?.error || (result?.results || []).find((entry) => entry.skipped)?.skipped;
      const text = [
        counts.changed ? `${plural(counts.changed, "project")} changed` : null,
        counts.skipped ? `${counts.skipped} skipped` : null,
        counts.failed ? `${counts.failed} not changed` : null,
      ]
        .filter(Boolean)
        .join(", ");
      if (counts.failed) toast.warning(`${text}. ${firstProblem || ""}`.trim());
      else if (counts.changed) toast.success(`${text}.`);
      else toast.info(`Nothing changed${firstProblem ? `: ${firstProblem}` : "."}`);
      setSelected(new Set());
      setAction("");
      setEndDate("");
      setTellClients(false);
    } catch (error) {
      toast.error(error?.message || "Could not change the projects.");
    } finally {
      setBusy(false);
      setConfirming(null);
      flags.refresh().catch(() => null);
      onChanged?.();
    }
  };

  const apply = () => {
    if (!action || !chosen.length) return;
    if (CONFIRM_TEXT[action]) setConfirming(action);
    else run(action);
  };

  return (
    <Card className="rounded-3xl border border-border/60 shadow-xs">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Projects run by the AI</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {rows.length ? (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border/60 bg-muted/20 px-3 py-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
              <Checkbox checked={allChosen ? true : chosen.length ? "indeterminate" : false} onCheckedChange={(next) => toggleAll(next === true)} aria-label="Select all projects" />
              {chosen.length ? `${chosen.length} selected` : "Select all"}
            </label>
            {chosen.length ? (
              <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
                <Select value={action} onValueChange={setAction}>
                  <SelectTrigger className="h-8 w-64 text-xs" aria-label="Change the selected projects">
                    <SelectValue placeholder="Change the selected projects..." />
                  </SelectTrigger>
                  <SelectContent>
                    {ACTION_ORDER.map((value) => (
                      <SelectItem key={value} value={value}>
                        {BULK_ACTION_LABELS[value]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {action === "set_end_date" ? (
                  <>
                    <Input type="date" className="h-8 w-40 text-xs" value={endDate} min={todayInIndia()} onChange={(event) => setEndDate(event.target.value)} aria-label="New end date" />
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                      <Checkbox checked={tellClients} onCheckedChange={(next) => setTellClients(next === true)} />
                      Tell the clients
                    </label>
                  </>
                ) : null}
                <Button size="sm" className="h-8 rounded-full px-4 text-xs" disabled={!action || busy || (action === "set_end_date" && !endDate)} onClick={apply}>
                  {busy ? "Working..." : "Apply"}
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}

        {resource.loading && !rows.length ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader size="sm" />
            Loading projects...
          </div>
        ) : resource.error ? (
          <p className="text-sm text-rose-600">{resource.error.message || "Could not load projects."}</p>
        ) : rows.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            No project is run by the AI yet. Paid projects with a hired expert are listed below under &quot;Waiting for the AI&quot;: start them there.
          </div>
        ) : (
          rows.map((project) => {
            const flag = flagsOf[project.id] || {};
            const checked = selected.has(project.projectId);
            return (
              <div
                key={project.id}
                className={`flex items-start gap-3 rounded-2xl border bg-card p-4 transition-all hover:border-primary/40 hover:shadow-md ${checked ? "border-primary/50" : "border-border/60"}`}
              >
                <Checkbox className="mt-0.5" checked={checked} onCheckedChange={(next) => toggle(project.projectId, next === true)} aria-label={`Select ${project.title}`} />
                <Link to={`/project-manager/ai-pm/${project.projectId}`} className="block min-w-0 flex-1">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground">{project.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {project.clientName ? `Client: ${project.clientName}` : "Client"}
                        {project.freelancerName ? ` · Expert: ${project.freelancerName}` : ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {flag.isTest ? (
                        <Badge variant="outline" className="bg-violet-100 text-violet-700 border-violet-300">
                          Test
                        </Badge>
                      ) : null}
                      {flag.pastDue ? (
                        <Badge variant="outline" className="bg-rose-100 text-rose-700 border-rose-300">
                          Past due
                        </Badge>
                      ) : null}
                      {flag.failedAlerts ? (
                        <Badge variant="outline" className="bg-rose-100 text-rose-700 border-rose-300">
                          Alerts failing
                        </Badge>
                      ) : null}
                      {project.takenOver ? (
                        <Badge variant="outline" className="bg-blue-100 text-blue-700 border-blue-300">
                          You took over
                        </Badge>
                      ) : null}
                      <AiPmExpertWaitingBadge waiting={project.waitingForExpert} />
                      <Badge variant="outline" className={PROJECT_STATUS_STYLES[project.status] || ""}>
                        {PROJECT_STATUS_LABELS[project.status] || project.status}
                      </Badge>
                      <ChevronRight className="h-4 w-4 text-muted-foreground" />
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    {/* round 7 (S1): the same task list and "done" as Home and the project page. */}
                    <span>
                      <span className="font-semibold text-foreground">{project.counts?.tasksDone ?? project.counts?.completed ?? 0}</span> of{" "}
                      <span className="font-semibold text-foreground">
                        {project.counts?.tasksTotal ?? (project.counts?.completed ?? 0) + (project.counts?.pending ?? 0)}
                      </span>{" "}
                      tasks done
                    </span>
                    <span className={project.counts?.openEscalations ? "text-amber-700" : ""}>
                      <span className="font-semibold">{project.counts?.openEscalations ?? 0}</span>{" "}
                      {project.counts?.openEscalations === 1 ? "decision" : "decisions"}
                    </span>
                    {/* Drafts are DRAFT messages only; blocked and failed ones are never counted as drafts. */}
                    <span className={project.counts?.draftsWaiting ? "text-blue-700" : ""}>
                      <span className="font-semibold">{project.counts?.draftsWaiting ?? 0}</span> drafts to check
                    </span>
                    {(project.counts?.failedOrBlocked ?? project.failedOrBlocked) ? (
                      <span className="text-rose-700">
                        <span className="font-semibold">{project.counts?.failedOrBlocked ?? project.failedOrBlocked}</span> failed or blocked
                      </span>
                    ) : null}
                    <span>Client messages: {project.clientMessageMode === "AUTO" ? "automatic" : "draft first"}</span>
                    {project.endDate ? <span>Ends {formatDate(project.endDate)}</span> : null}
                    {project.lastRunAt ? <span>Last check {formatDateTime(project.lastRunAt)}</span> : null}
                  </div>
                </Link>
              </div>
            );
          })
        )}
      </CardContent>

      <AlertDialog open={Boolean(confirming)} onOpenChange={(open) => (!open && !busy ? setConfirming(null) : null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirming ? `${BULK_ACTION_LABELS[confirming]} for ${plural(chosen.length, "project")}?` : ""}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirming ? CONFIRM_TEXT[confirming] : ""}
              {confirming === "set_end_date" ? ` New end date: ${formatDate(endDate)}. ${tellClients ? "Each client gets a short note with the new date." : "The clients are not told."}` : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(event) => {
                event.preventDefault();
                run(confirming);
              }}
            >
              {busy ? "Working..." : "Yes, change them"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};
