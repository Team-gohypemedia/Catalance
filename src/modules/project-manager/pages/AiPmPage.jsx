import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import BrainCircuit from "lucide-react/dist/esm/icons/brain-circuit";
import Mail from "lucide-react/dist/esm/icons/mail";
import RefreshCcw from "lucide-react/dist/esm/icons/refresh-ccw";
import { useAuth } from "@/shared/context/AuthContext";
import { PmShell } from "@/modules/project-manager/components/PmShell";
import { AiPmDecisionQueue } from "@/modules/project-manager/components/AiPmDecisionQueue"; // WS-C
import { AiPmWorkloadCard } from "@/modules/project-manager/components/AiPmWorkloadCard"; // WS-C
import { AiPmTestCard } from "@/modules/project-manager/components/AiPmTestCard";
import { AiPmWaitingCard } from "@/modules/project-manager/components/AiPmWaitingCard";
// WS-A
import { AiPmAlertsPanel } from "@/modules/project-manager/components/AiPmAlertsPanel";
import { AiPmProjectList } from "@/modules/project-manager/components/AiPmProjectList";
import { AiPmTestProjectsCard } from "@/modules/project-manager/components/AiPmTestProjectsCard";
import { PmWhatsAppPrompt } from "@/modules/project-manager/components/alerts/PmWhatsAppPrompt"; // round 3
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { aiPmApi } from "@/modules/project-manager/services/ai-pm-api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

const Stat = ({ label, value, note = "" }) => (
  <div className="rounded-2xl border border-border/60 bg-card p-4">
    <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">{label}</p>
    <p className="mt-1 text-2xl font-semibold text-foreground">{value}</p>
    {note ? <p className="mt-0.5 text-xs text-muted-foreground">{note}</p> : null}
  </div>
);

const AiPmPage = () => {
  const { authFetch, user } = useAuth();
  const isAdmin = user?.role === "ADMIN";
  const status = useAsyncResource(() => aiPmApi.getStatus(authFetch), [authFetch]);
  const projects = useAsyncResource(() => aiPmApi.listProjects(authFetch), [authFetch]);

  const projectRows = useMemo(() => (Array.isArray(projects.data) ? projects.data : []), [projects.data]);
  const draftRows = useMemo(
    () => projectRows.filter((project) => Number(project.counts?.draftsWaiting || 0) > 0),
    [projectRows]
  );
  const counts = status.data?.counts || {};

  const [waitingKey, setWaitingKey] = useState(0);
  const refreshPage = () => {
    status.refresh().catch(() => null);
    projects.refresh().catch(() => null);
  };
  const refreshAll = () => {
    refreshPage();
    setWaitingKey((key) => key + 1);
  };

  return (
    <PmShell
      title="AI Project Manager"
      subtitle="The AI sends daily tasks, checks work links and keeps clients updated. You see everything here and make the decisions."
      actions={
        <>
          {isAdmin ? (
            <Button asChild variant="outline" className="h-9 rounded-full px-4 text-xs font-semibold">
              <Link to="/admin/ai-pm/control">
                <BrainCircuit className="mr-1.5 h-3.5 w-3.5" />
                Train the AI PM
              </Link>
            </Button>
          ) : null}
          <Button variant="outline" className="h-9 rounded-full px-4 text-xs font-semibold" onClick={refreshAll}>
            <RefreshCcw className="mr-1.5 h-3.5 w-3.5" />
            Refresh
          </Button>
        </>
      }
    >
      {status.data && !status.data.enabled ? (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-800">
          The AI project manager is switched off on the server. No daily runs happen on their own and nothing is
          sent automatically. You can still look at records and press &quot;Run now&quot;.
        </div>
      ) : null}

      {/* Round 3: no WhatsApp number for alerts yet (nothing shows once it is set) */}
      <PmWhatsAppPrompt />

      {/* WS-A: messages that did not fully go out, Retry, and the failed delivery log */}
      <AiPmAlertsPanel authFetch={authFetch} projects={projectRows} onChanged={refreshPage} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Running projects" value={counts.activeProjects ?? "-"} />
        <Stat label="All AI projects" value={counts.totalProjects ?? "-"} />
        {/* round 7 (S1): projects, the same number as Home; the decisions themselves are the note. */}
        <Stat
          label="Projects waiting for a decision"
          value={counts.projectsWaitingForDecision ?? "-"}
          note={Number.isFinite(Number(counts.openEscalations)) ? `${counts.openEscalations} ${Number(counts.openEscalations) === 1 ? "decision" : "decisions"} in all` : ""}
        />
        <Stat label="Drafts to check" value={counts.draftsWaiting ?? "-"} />
      </div>

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="space-y-6">
          {/* WS-C: open decisions grouped by project, with the buttons and bulk close */}
          <AiPmDecisionQueue authFetch={authFetch} refreshKey={waitingKey} onChanged={refreshPage} />

          {/* WS-A: checkboxes, bulk settings and Test / Past due badges */}
          <AiPmProjectList authFetch={authFetch} resource={projects} rows={projectRows} onChanged={refreshAll} />

          <AiPmWaitingCard
            key={`waiting-${waitingKey}`}
            authFetch={authFetch}
            enabled={status.data ? Boolean(status.data.enabled) : true}
            onStarted={refreshPage}
          />

          <AiPmTestProjectsCard key={`tests-${waitingKey}`} authFetch={authFetch} onChanged={refreshAll} />
        </div>

        <div className="space-y-6">
          <AiPmTestCard authFetch={authFetch} />

          <AiPmWorkloadCard authFetch={authFetch} refreshKey={waitingKey} />

          <Card className="rounded-3xl border border-border/60 shadow-xs">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Mail className="h-4 w-4 text-primary" />
                Drafts waiting for you
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {draftRows.length === 0 ? (
                <p className="text-sm text-muted-foreground">No drafts waiting. Messages in draft mode show up here.</p>
              ) : (
                draftRows.map((project) => (
                  <Link
                    key={project.id}
                    to={`/project-manager/ai-pm/${project.projectId}#drafts`}
                    className="flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/20 px-3 py-2 text-sm hover:bg-muted/40"
                  >
                    <span className="truncate font-medium text-foreground">{project.title}</span>
                    <Badge variant="outline" className="bg-blue-100 text-blue-700 border-blue-300">
                      {project.counts.draftsWaiting} to check
                    </Badge>
                  </Link>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </PmShell>
  );
};

export default AiPmPage;
