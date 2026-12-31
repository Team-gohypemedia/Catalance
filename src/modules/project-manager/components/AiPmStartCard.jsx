import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import Bot from "lucide-react/dist/esm/icons/bot";
import ChevronRight from "lucide-react/dist/esm/icons/chevron-right";
import { toast } from "sonner";
import { useAuth } from "@/shared/context/AuthContext";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { aiPmApi, PROJECT_STATUS_LABELS } from "@/modules/project-manager/services/ai-pm-api";
import { aiPmCountsLine } from "@/modules/project-manager/services/pm-project-health-api";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";

/**
 * Small block on the PM project page: start the AI project manager (only when a freelancer is hired)
 * or open it when it already runs. Shows nothing when the AI PM API is not available.
 */
// buttonVariant: the Start button's look (the project page shows it as an outline button).
// counts: { decisions, drafts, failedOrBlocked? } from the shared project health, so the card shows the
// same numbers as the rest of the page; without it, the AI list's own counts. Drafts are DRAFT only.
export const AiPmStartCard = ({ projectId, hasFreelancer, buttonVariant = "default", counts = null }) => {
  const { authFetch } = useAuth();
  const navigate = useNavigate();
  const [clientAuto, setClientAuto] = useState(false);
  const [starting, setStarting] = useState(false);

  const list = useAsyncResource(() => aiPmApi.listProjects(authFetch), [authFetch]);
  const existing = useMemo(
    () => (Array.isArray(list.data) ? list.data.find((entry) => String(entry.projectId) === String(projectId)) : null),
    [list.data, projectId]
  );

  if (!projectId || list.loading || list.error) return null;
  if (!existing && !hasFreelancer) return null;

  if (existing) {
    return (
      <Card className="mb-6 rounded-3xl border border-primary/20 bg-primary/5 shadow-xs">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <Bot className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-semibold text-foreground">
                AI project manager: {PROJECT_STATUS_LABELS[existing.status] || existing.status}
              </p>
              <p className="text-xs text-muted-foreground">
                {aiPmCountsLine(
                  counts || {
                    decisions: existing.counts?.openEscalations,
                    drafts: existing.counts?.draftsWaiting,
                    // The AI list sends failedOrBlocked next to counts (router.js GET /projects).
                    failedOrBlocked: existing.counts?.failedOrBlocked ?? existing.failedOrBlocked,
                  }
                )}
              </p>
            </div>
          </div>
          <Button asChild variant="outline" className="h-9 rounded-full px-4 text-xs font-semibold">
            <Link to={`/project-manager/ai-pm/${projectId}`}>
              Open AI project manager
              <ChevronRight className="ml-1 h-3.5 w-3.5" />
            </Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const start = async () => {
    if (starting) return;
    setStarting(true);
    try {
      await aiPmApi.start(authFetch, projectId, { clientMessageMode: clientAuto ? "AUTO" : "DRAFT" });
      toast.success("AI project manager started.");
      navigate(`/project-manager/ai-pm/${projectId}`);
    } catch (error) {
      toast.error(error?.message || "Could not start the AI project manager.");
      setStarting(false);
    }
  };

  return (
    <Card className="mb-6 rounded-3xl border border-border/60 bg-card shadow-xs">
      <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <Bot className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-foreground">Let the AI run daily follow-ups</p>
            <p className="max-w-xl text-xs text-muted-foreground">
              It makes a plan from the work plan, sends the expert daily tasks, checks work links and updates the client.
              You stay in charge: it asks you before anything big.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <Switch checked={clientAuto} onCheckedChange={setClientAuto} aria-label="Send client messages automatically" />
            {clientAuto ? "Client messages go out automatically" : "Client messages wait for your check"}
          </label>
          <Button variant={buttonVariant} className="h-9 rounded-full px-4 text-xs font-semibold" onClick={start} disabled={starting}>
            <Bot className="mr-1.5 h-3.5 w-3.5" />
            {starting ? "Starting..." : "Start AI project manager"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};

export default AiPmStartCard;
