import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import Play from "lucide-react/dist/esm/icons/play";
import Hourglass from "lucide-react/dist/esm/icons/hourglass";
import Loader from "@/components/common/Loader";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { aiPmApi } from "@/modules/project-manager/services/ai-pm-api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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

/**
 * "Waiting for the AI": paid projects in progress with a hired expert where the AI is not running yet
 * (admin: every project, project manager: their own). Start one, or all of them. Old projects continue
 * where they are: work verified in Catalance is marked done and the expert gets a "joining" welcome.
 */
export const AiPmWaitingCard = ({ authFetch, enabled = true, onStarted }) => {
  const list = useAsyncResource(() => aiPmApi.listStartable(authFetch), [authFetch]);
  const [target, setTarget] = useState(null); // { all: true } | { project }
  const [busy, setBusy] = useState(false);
  const timers = useRef([]);

  useEffect(() => () => timers.current.forEach((timer) => clearTimeout(timer)), []);

  const rows = useMemo(() => (Array.isArray(list.data?.projects) ? list.data.projects : []), [list.data]);
  const autoStart = Boolean(list.data?.autoStart);

  const refreshBoth = () => {
    list.refresh().catch(() => null);
    onStarted?.();
  };
  const refreshLater = (delays) => {
    for (const delay of delays) timers.current.push(setTimeout(refreshBoth, delay));
  };

  const startOne = async (project) => {
    setBusy(true);
    try {
      const result = await aiPmApi.start(authFetch, project.projectId, { clientMessageMode: "DRAFT" });
      toast.success(
        result?.joining
          ? `The AI joined "${project.title}" and continues where the work is.`
          : `The AI is now running "${project.title}".`
      );
      setTarget(null);
      refreshBoth();
    } catch (error) {
      toast.error(error?.message || "Could not start the AI on this project.");
    } finally {
      setBusy(false);
    }
  };

  const startAll = async () => {
    setBusy(true);
    try {
      const result = await aiPmApi.startAll(authFetch, { clientMessageMode: "DRAFT" });
      if (!result?.starting) {
        toast.info("Nothing to start: the AI already runs every project here.");
      } else {
        toast.success(
          `Starting the AI on ${result.starting} project${result.starting === 1 ? "" : "s"}. This takes a few minutes; the list updates by itself.`
        );
      }
      setTarget(null);
      refreshLater([3000, 15000, 45000, 90000]);
    } catch (error) {
      toast.error(error?.message || "Could not start the AI on the projects.");
    } finally {
      setBusy(false);
    }
  };

  const count = rows.length;

  return (
    <Card className="rounded-3xl border border-border/60 shadow-xs">
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Hourglass className="h-4 w-4 text-primary" />
            Waiting for the AI ({list.loading && !list.data ? "..." : count})
          </CardTitle>
          {count > 0 ? (
            <Button
              type="button"
              size="sm"
              className="rounded-full"
              disabled={busy || !enabled}
              onClick={() => setTarget({ all: true })}
            >
              <Play className="mr-1 h-3.5 w-3.5" />
              Start the AI on all {count}
            </Button>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {autoStart
            ? "Auto-start is on: the AI starts on these by itself, a few every 15 minutes, and on every new project as soon as the client has paid and an expert is hired."
            : "Paid projects with a hired expert where the AI is not running yet. Start one, or all of them. To start new projects automatically, turn on auto-start on the server (AI_PM_AUTO_START=true)."}
        </p>
        {!enabled ? (
          <p className="text-sm text-amber-700">The AI project manager is switched off on the server, so nothing can be started.</p>
        ) : null}

        {list.loading && !list.data ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader size="sm" />
            Loading projects...
          </div>
        ) : list.error ? (
          <p className="text-sm text-rose-600">{list.error.message || "Could not load the projects."}</p>
        ) : count === 0 ? (
          <div className="rounded-2xl border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
            No project is waiting. Every paid project with a hired expert already has the AI.
          </div>
        ) : (
          rows.map((project) => (
            <div
              key={project.projectId}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/60 bg-card p-4"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground">{project.title}</p>
                <p className="text-xs text-muted-foreground">
                  {project.clientName ? `Client: ${project.clientName}` : "Client"}
                  {project.expertName ? ` · Expert: ${project.expertName}` : ""}
                </p>
                {project.progress > 0 ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {project.progress}% verified in Catalance. The AI continues from there.
                  </p>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                {project.progress > 0 ? (
                  <Badge variant="outline" className="bg-blue-100 text-blue-700 border-blue-300">
                    Already running
                  </Badge>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="rounded-full"
                  disabled={busy || !enabled}
                  onClick={() => setTarget({ project })}
                >
                  Start
                </Button>
              </div>
            </div>
          ))
        )}
      </CardContent>

      <AlertDialog open={Boolean(target)} onOpenChange={(open) => (!open && !busy ? setTarget(null) : null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {target?.all ? `Start the AI on all ${count} projects?` : `Start the AI on "${target?.project?.title || ""}"?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {target?.all ? "Each expert" : "The expert"} gets a welcome message right away on WhatsApp, email and the
              project chat, with their next tasks. After that they get the day&apos;s tasks every morning at 10 (Monday to
              Saturday). Projects that are already running continue where they are: work verified in Catalance is marked
              done. Messages to clients wait as drafts until you press send.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Not now</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(event) => {
                event.preventDefault();
                if (target?.all) startAll();
                else if (target?.project) startOne(target.project);
              }}
            >
              {busy ? "Starting..." : "Yes, start"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};

export default AiPmWaitingCard;
