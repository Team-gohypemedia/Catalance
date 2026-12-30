import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import FlaskConical from "lucide-react/dist/esm/icons/flask-conical";
import Loader from "@/components/common/Loader";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { aiPmApi, PROJECT_STATUS_LABELS } from "@/modules/project-manager/services/ai-pm-api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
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

// WS-A: "Test projects". A test project keeps the AI off: it is never started by "Start the AI on
// all", auto-start or a bulk resume, and nothing is sent to its client or expert. Mark a waiting
// project as a test here (AI projects: use the checkboxes in the list), or make one a normal project
// again.

export const AiPmTestProjectsCard = ({ authFetch, onChanged }) => {
  const tests = useAsyncResource(() => aiPmApi.listTestProjects(authFetch), [authFetch]);
  const waiting = useAsyncResource(() => aiPmApi.listStartable(authFetch), [authFetch]);
  const [pick, setPick] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const rows = useMemo(() => (Array.isArray(tests.data) ? tests.data : []), [tests.data]);
  const waitingRows = useMemo(() => (Array.isArray(waiting.data?.projects) ? waiting.data.projects : []), [waiting.data]);
  const picked = waitingRows.find((project) => project.projectId === pick) || null;

  const change = async (projectIds, action, done) => {
    setBusy(true);
    try {
      const result = await aiPmApi.bulkProjects(authFetch, projectIds, action);
      const problem = (result?.results || []).find((entry) => !entry.ok);
      if (problem) toast.error(problem.error || problem.skipped || "Could not change this project.");
      else toast.success(done);
    } catch (error) {
      toast.error(error?.message || "Could not change this project.");
    } finally {
      setBusy(false);
      setConfirming(false);
      setPick("");
      tests.refresh().catch(() => null);
      waiting.refresh().catch(() => null);
      onChanged?.();
    }
  };

  return (
    <Card className="rounded-3xl border border-border/60 shadow-xs">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <FlaskConical className="h-4 w-4 text-primary" />
          Test projects
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">
          The AI stays off on test projects and never writes to their client or expert. To mark a project the AI already runs, tick it in the list and choose
          &quot;Mark as test project&quot;.
        </p>
        {tests.loading && !rows.length ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader size="sm" />
            Loading...
          </div>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No test projects.</p>
        ) : (
          <ul className="space-y-2">
            {rows.map((project) => (
              <li key={project.projectId} className="flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/20 px-3 py-2 text-sm">
                <div className="min-w-0">
                  {project.hasAi ? (
                    <Link to={`/project-manager/ai-pm/${project.projectId}`} className="block truncate font-medium text-foreground hover:underline">
                      {project.title}
                    </Link>
                  ) : (
                    <span className="block truncate font-medium text-foreground">{project.title}</span>
                  )}
                  <span className="text-xs text-muted-foreground">{project.hasAi ? `AI: ${PROJECT_STATUS_LABELS[project.aiStatus] || project.aiStatus}` : "AI not started"}</span>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 shrink-0 rounded-full px-3 text-xs"
                  disabled={busy}
                  onClick={() => change([project.projectId], "test_off", `"${project.title}" is a normal project again.`)}
                >
                  Not a test
                </Button>
              </li>
            ))}
          </ul>
        )}

        {waitingRows.length ? (
          <div className="flex flex-col gap-2 border-t pt-3 sm:flex-row sm:items-center">
            <Select value={pick} onValueChange={setPick}>
              <SelectTrigger className="h-8 flex-1 text-xs" aria-label="A project waiting for the AI">
                <SelectValue placeholder="A project waiting for the AI..." />
              </SelectTrigger>
              <SelectContent>
                {waitingRows.map((project) => (
                  <SelectItem key={project.projectId} value={project.projectId}>
                    {project.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" className="h-8 rounded-full px-4 text-xs" disabled={!picked || busy} onClick={() => setConfirming(true)}>
              Mark as test
            </Button>
          </div>
        ) : null}
      </CardContent>

      <AlertDialog open={confirming} onOpenChange={(open) => (!open && !busy ? setConfirming(false) : null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mark &quot;{picked?.title}&quot; as a test project?</AlertDialogTitle>
            <AlertDialogDescription>
              The AI will not start on it, by itself or with &quot;Start the AI on all&quot;, and nothing is sent to its client or expert. You can undo this here.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy || !picked}
              onClick={(event) => {
                event.preventDefault();
                if (picked) change([picked.projectId], "test_on", `"${picked.title}" is now a test project.`);
              }}
            >
              Mark as test
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};
