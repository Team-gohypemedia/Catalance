import { useParams, Link, useNavigate } from "react-router-dom";
import AlertCircle from "lucide-react/dist/esm/icons/alert-circle";
import Building2 from "lucide-react/dist/esm/icons/building-2";
import ClipboardCheck from "lucide-react/dist/esm/icons/clipboard-check";
import FolderKanban from "lucide-react/dist/esm/icons/folder-kanban";
import IndianRupee from "lucide-react/dist/esm/icons/indian-rupee";
import ChevronRight from "lucide-react/dist/esm/icons/chevron-right";
import { PmShell } from "@/modules/project-manager/components/PmShell";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/shared/context/AuthContext";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { STATUS_DOT_CLASS } from "@/modules/project-manager/lib/pm-files-display";
import { formatRupees } from "@/modules/project-manager/lib/pm-plain";
import {
  TONE_PILL_CLASS,
  amountWithGstText,
  expertPagePath,
  pmPeopleApi,
  projectHealthInfo,
  projectPagePath,
  waitingOnText,
  waitingSinceText,
} from "@/modules/project-manager/services/pm-people-api";
import { cn } from "@/shared/lib/utils";

const asList = (value) => (Array.isArray(value) ? value : []);

const Section = ({ icon: Icon, title, description, children }) => (
  <Card className="min-w-0 space-y-4 rounded-2xl border-border bg-card p-4 shadow-xs sm:p-6">
    <div className="border-b border-border pb-3">
      <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
        <Icon className="size-5 shrink-0 text-primary" aria-hidden="true" />
        {title}
      </h2>
      {description ? <p className="mt-0.5 text-sm text-muted-foreground">{description}</p> : null}
    </div>
    {children}
  </Card>
);

const EmptyNote = ({ text, help }) => (
  <div className="rounded-xl border border-dashed border-border p-5 text-center">
    <p className="text-sm font-semibold text-foreground">{text}</p>
    {help ? <p className="mt-1 text-xs text-muted-foreground">{help}</p> : null}
  </div>
);

const ProjectLink = ({ id, title }) => (
  <Link
    to={projectPagePath(id)}
    className="break-words font-semibold text-foreground underline-offset-4 hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
  >
    {title || "Project"}
  </Link>
);

const ProjectRows = ({ rows }) => (
  <ul className="space-y-3">
    {rows.map((row) => {
      const status = projectHealthInfo(row);
      const waiting = waitingOnText(row.health);
      const progress = row.health?.progressPercent;
      return (
        <li key={row.id} className="min-w-0 rounded-xl border border-border bg-background p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <ProjectLink id={row.id} title={row.title} />
            <span
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                TONE_PILL_CLASS[status.tone] || TONE_PILL_CLASS.grey
              )}
            >
              <span className={cn("size-2 rounded-full", STATUS_DOT_CLASS[status.tone] || STATUS_DOT_CLASS.grey)} aria-hidden="true" />
              {status.label}
            </span>
          </div>
          {row.health?.reason ? <p className="mt-1 break-words text-sm text-muted-foreground">{row.health.reason}</p> : null}
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {waiting ? <span className="font-medium text-foreground">{waiting}</span> : null}
            {Number.isFinite(progress) ? <span>{Math.round(progress)}% done</span> : null}
            {row.expert ? (
              <span>
                Expert:{" "}
                <Link
                  to={expertPagePath(row.expert.id)}
                  className="font-medium text-foreground underline-offset-4 hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {row.expert.name}
                </Link>
              </span>
            ) : (
              <span>No expert yet</span>
            )}
          </p>
        </li>
      );
    })}
  </ul>
);

const ClientPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { authFetch } = useAuth();
  const { data, loading, error, refresh } = useAsyncResource(() => pmPeopleApi.getClient(authFetch, id), [authFetch, id]);

  const title = data?.client?.name || "Client";
  const subtitle = "Their projects, what is waiting on them and what they have paid.";
  const backButton = (
    <Button asChild variant="ghost" className="h-10 rounded-xl text-sm font-semibold">
      <Link to="/project-manager/projects">Back to projects</Link>
    </Button>
  );

  if (loading && !data) {
    return (
      <PmShell title="Client" subtitle={subtitle}>
        <Card className="h-32 animate-pulse rounded-2xl border-border bg-muted/40" />
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="h-64 animate-pulse rounded-2xl border-border bg-muted/40" />
          <Card className="h-64 animate-pulse rounded-2xl border-border bg-muted/40" />
        </div>
      </PmShell>
    );
  }

  if (!data) {
    const notFound = Number(error?.status) === 404;
    return (
      <PmShell title="Client" subtitle={subtitle} actions={backButton}>
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border px-4 py-16 text-center">
          <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-700 dark:bg-amber-500/10">
            <AlertCircle className="size-7" aria-hidden="true" />
          </div>
          <p className="max-w-md text-base font-semibold text-foreground">
            {notFound
              ? "We could not find this client, or you do not run any of their projects."
              : "We could not load this client."}
          </p>
          {!notFound && error?.message ? <p className="mt-1 text-sm text-muted-foreground">{error.message}</p> : null}
          <Button
            type="button"
            variant="outline"
            className="mt-4 h-10 rounded-lg text-sm font-semibold"
            onClick={() => (notFound ? navigate("/project-manager/projects") : refresh().catch(() => null))}
          >
            {notFound ? "Back to projects" : "Try again"}
          </Button>
        </div>
      </PmShell>
    );
  }

  const projects = asList(data.projects);
  const approvals = asList(data.pendingApprovals);
  const payments = data.payments || {};
  const dueNow = asList(payments.dueNow);
  const dueTotal = dueNow.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  const dueGst = dueNow.reduce((sum, item) => sum + (Number(item.gst) || 0), 0);

  return (
    <PmShell title={title} subtitle={subtitle} actions={backButton}>
      <Card className="min-w-0 rounded-2xl border-border bg-card p-4 shadow-xs sm:p-6">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-lg font-bold text-primary">
            {String(title)[0]?.toUpperCase() || "C"}
          </span>
          <div className="min-w-0">
            <p className="break-words text-lg font-bold text-foreground">{title}</p>
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Building2 className="size-4 shrink-0" aria-hidden="true" />
              <span className="break-words">{data.client?.company || "No company name given"}</span>
            </p>
          </div>
        </div>
        <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-border bg-muted/30 p-3">
            <dt className="text-xs font-medium text-muted-foreground">Projects</dt>
            <dd className="text-xl font-bold text-foreground">{projects.length}</dd>
          </div>
          <div
            className={cn(
              "rounded-xl border p-3",
              approvals.length ? "border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10" : "border-border bg-muted/30"
            )}
          >
            <dt className="text-xs font-medium text-muted-foreground">Waiting on the client</dt>
            <dd className="text-xl font-bold text-foreground">{approvals.length}</dd>
          </div>
          <div className="rounded-xl border border-border bg-muted/30 p-3">
            <dt className="text-xs font-medium text-muted-foreground">Due now (before GST)</dt>
            <dd className="text-xl font-bold text-foreground">{formatRupees(dueTotal)}</dd>
            {dueGst > 0 ? <dd className="text-xs text-muted-foreground">+ {formatRupees(dueGst)} GST</dd> : null}
          </div>
        </dl>
      </Card>

      <div className="grid min-w-0 gap-6 lg:grid-cols-2">
        <Section
          icon={ClipboardCheck}
          title="Waiting on the client"
          description="Finished tasks to check, phases to approve and meeting requests to answer."
        >
          {approvals.length ? (
            <ul className="space-y-3">
              {approvals.map((item, index) => (
                <li key={`${item.projectId}-${index}`} className="min-w-0 rounded-xl border border-border bg-background p-4">
                  <p className="break-words text-sm font-semibold text-foreground">{item.what}</p>
                  <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <ProjectLink id={item.projectId} title={item.projectTitle} />
                    {waitingSinceText(item.since) ? <span>{waitingSinceText(item.since)}</span> : null}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyNote
              text="Nothing is waiting on this client right now."
              help="Tasks they need to check, phases to approve and meeting requests show here."
            />
          )}
        </Section>

        <Section icon={IndianRupee} title="Payments" description="Amounts before GST, with the GST beside them.">
          <div className="rounded-xl border border-border bg-muted/30 p-4">
            <p className="text-xs font-medium text-muted-foreground">Paid so far</p>
            <p className="break-words text-lg font-bold text-foreground">
              {amountWithGstText(payments.paidTotal || 0, payments.paidGst || 0)}
            </p>
          </div>
          <h3 className="text-sm font-bold text-foreground">Due now</h3>
          {dueNow.length ? (
            <ul className="space-y-3">
              {dueNow.map((item) => (
                <li key={`${item.projectId}-${item.label}`} className="min-w-0 rounded-xl border border-border bg-background p-4">
                  <p className="break-words text-sm font-semibold text-foreground">{item.label}</p>
                  <p className="mt-0.5 text-base font-bold text-foreground">{amountWithGstText(item.amount, item.gst)}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    <ProjectLink id={item.projectId} title={item.projectTitle} />
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyNote
              text="Nothing is due from this client right now."
              help="A payment shows here once the work it pays for is approved."
            />
          )}
        </Section>
      </div>

      <Section icon={FolderKanban} title="Projects" description="Stuck and late ones first.">
        {projects.length ? (
          <ProjectRows rows={projects} />
        ) : (
          <EmptyNote
            text="No projects to show for this client yet."
            help="Their projects show here once one is set up with a project manager."
          />
        )}
        {projects.length ? (
          <Button asChild variant="ghost" className="h-10 rounded-lg text-sm font-semibold">
            <Link to="/project-manager/projects">
              All projects
              <ChevronRight className="size-4" aria-hidden="true" />
            </Link>
          </Button>
        ) : null}
      </Section>
    </PmShell>
  );
};

export default ClientPage;
