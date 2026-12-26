import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import Bot from "lucide-react/dist/esm/icons/bot";
import BrainCircuit from "lucide-react/dist/esm/icons/brain-circuit";
import ChevronRight from "lucide-react/dist/esm/icons/chevron-right";
import Mail from "lucide-react/dist/esm/icons/mail";
import RefreshCcw from "lucide-react/dist/esm/icons/refresh-ccw";
import Loader from "@/components/common/Loader";
import { useAuth } from "@/shared/context/AuthContext";
import { PmShell } from "@/modules/project-manager/components/PmShell";
import { AiPmEscalationCard } from "@/modules/project-manager/components/AiPmEscalationCard";
import { AiPmTestCard } from "@/modules/project-manager/components/AiPmTestCard";
import { AiPmWaitingCard } from "@/modules/project-manager/components/AiPmWaitingCard";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { aiPmApi, formatDate, formatDateTime, PROJECT_STATUS_LABELS } from "@/modules/project-manager/services/ai-pm-api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

const PROJECT_STATUS_STYLES = {
  ACTIVE: "bg-emerald-100 text-emerald-700 border-emerald-300",
  PAUSED: "bg-amber-100 text-amber-700 border-amber-300",
  DELIVERED: "bg-slate-100 text-slate-700 border-slate-300",
  STOPPED: "bg-rose-100 text-rose-700 border-rose-300",
};

const Stat = ({ label, value }) => (
  <div className="rounded-2xl border border-border/60 bg-card p-4">
    <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">{label}</p>
    <p className="mt-1 text-2xl font-semibold text-foreground">{value}</p>
  </div>
);

const AiPmPage = () => {
  const { authFetch, user } = useAuth();
  const isAdmin = user?.role === "ADMIN";
  const status = useAsyncResource(() => aiPmApi.getStatus(authFetch), [authFetch]);
  const projects = useAsyncResource(() => aiPmApi.listProjects(authFetch), [authFetch]);
  const escalations = useAsyncResource(() => aiPmApi.listEscalations(authFetch, "OPEN"), [authFetch]);

  const projectRows = useMemo(() => (Array.isArray(projects.data) ? projects.data : []), [projects.data]);
  const escalationRows = useMemo(() => (Array.isArray(escalations.data) ? escalations.data : []), [escalations.data]);
  const draftRows = useMemo(
    () => projectRows.filter((project) => Number(project.counts?.draftsWaiting || 0) > 0),
    [projectRows]
  );
  const counts = status.data?.counts || {};

  const [waitingKey, setWaitingKey] = useState(0);
  const refreshPage = () => {
    status.refresh().catch(() => null);
    projects.refresh().catch(() => null);
    escalations.refresh().catch(() => null);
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

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Running projects" value={counts.activeProjects ?? "-"} />
        <Stat label="All AI projects" value={counts.totalProjects ?? "-"} />
        <Stat label="Need your decision" value={counts.openEscalations ?? "-"} />
        <Stat label="Drafts to check" value={counts.draftsWaiting ?? "-"} />
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="space-y-6">
          <Card className="rounded-3xl border border-border/60 shadow-xs">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Projects run by the AI</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {projects.loading && !projectRows.length ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader size="sm" />
                  Loading projects...
                </div>
              ) : projects.error ? (
                <p className="text-sm text-rose-600">{projects.error.message || "Could not load projects."}</p>
              ) : projectRows.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                  No project is run by the AI yet. Paid projects with a hired expert are listed below under
                  &quot;Waiting for the AI&quot;: start them there.
                </div>
              ) : (
                projectRows.map((project) => (
                  <Link
                    key={project.id}
                    to={`/project-manager/ai-pm/${project.projectId}`}
                    className="block rounded-2xl border border-border/60 bg-card p-4 transition-all hover:border-primary/40 hover:shadow-md"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-foreground">{project.title}</p>
                        <p className="text-xs text-muted-foreground">
                          {project.clientName ? `Client: ${project.clientName}` : "Client"}
                          {project.freelancerName ? ` · Freelancer: ${project.freelancerName}` : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {project.takenOver ? (
                          <Badge variant="outline" className="bg-blue-100 text-blue-700 border-blue-300">
                            You took over
                          </Badge>
                        ) : null}
                        <Badge variant="outline" className={PROJECT_STATUS_STYLES[project.status] || ""}>
                          {PROJECT_STATUS_LABELS[project.status] || project.status}
                        </Badge>
                        <ChevronRight className="h-4 w-4 text-muted-foreground" />
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span>
                        <span className="font-semibold text-foreground">{project.counts?.completed ?? 0}</span> completed
                      </span>
                      <span>
                        <span className="font-semibold text-foreground">{project.counts?.pending ?? 0}</span> pending
                      </span>
                      <span className={project.counts?.openEscalations ? "text-amber-700" : ""}>
                        <span className="font-semibold">{project.counts?.openEscalations ?? 0}</span> need your decision
                      </span>
                      <span className={project.counts?.draftsWaiting ? "text-blue-700" : ""}>
                        <span className="font-semibold">{project.counts?.draftsWaiting ?? 0}</span> drafts
                      </span>
                      {project.endDate ? <span>Ends {formatDate(project.endDate)}</span> : null}
                      {project.lastRunAt ? <span>Last check {formatDateTime(project.lastRunAt)}</span> : null}
                    </div>
                  </Link>
                ))
              )}
            </CardContent>
          </Card>

          <AiPmWaitingCard
            key={waitingKey}
            authFetch={authFetch}
            enabled={status.data ? Boolean(status.data.enabled) : true}
            onStarted={refreshPage}
          />
        </div>

        <div className="space-y-6">
          <AiPmTestCard authFetch={authFetch} />

          <Card className="rounded-3xl border border-border/60 shadow-xs">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Bot className="h-4 w-4 text-primary" />
                Needs your decision
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {escalations.loading && !escalationRows.length ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader size="sm" />
                  Loading...
                </div>
              ) : escalationRows.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing waiting for you right now.</p>
              ) : (
                escalationRows.map((escalation) => (
                  <AiPmEscalationCard
                    key={escalation.id}
                    escalation={escalation}
                    authFetch={authFetch}
                    showProject
                    onResolved={refreshAll}
                  />
                ))
              )}
            </CardContent>
          </Card>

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
