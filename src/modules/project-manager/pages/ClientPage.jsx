// The client's page in the PM portal (/project-manager/clients/:id): who they are (email and phone masked),
// what waits on them, their payments and all their projects. A project manager sees the projects they
// manage; an admin sees them all (GET /pm/clients/:id). round 7 (S3): masked contacts, still to pay, the
// payment link of the payment due now, the next payment, and the shared project list.
import { useParams, Link, useNavigate } from "react-router-dom";
import AlertCircle from "lucide-react/dist/esm/icons/alert-circle";
import Building2 from "lucide-react/dist/esm/icons/building-2";
import ClipboardCheck from "lucide-react/dist/esm/icons/clipboard-check";
import ExternalLink from "lucide-react/dist/esm/icons/external-link";
import FolderKanban from "lucide-react/dist/esm/icons/folder-kanban";
import IndianRupee from "lucide-react/dist/esm/icons/indian-rupee";
import Mail from "lucide-react/dist/esm/icons/mail";
import Phone from "lucide-react/dist/esm/icons/phone";
import ChevronRight from "lucide-react/dist/esm/icons/chevron-right";
import { PmShell } from "@/modules/project-manager/components/PmShell";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useAuth } from "@/shared/context/AuthContext";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { isAdminUser } from "@/modules/project-manager/lib/pm-assign";
import { formatRupees } from "@/modules/project-manager/lib/pm-plain";
import { safeHttpUrl } from "@/modules/project-manager/services/pm-files-api";
import {
  PeopleEmptyNote,
  PeopleProjectList,
  PeopleSection,
  ProjectPageLink,
} from "@/modules/project-manager/components/people/PeopleParts";
import {
  amountWithGstText,
  duePaymentLinkInfo,
  nextPaymentWhenText,
  pmPeopleApi,
  waitingSinceText,
} from "@/modules/project-manager/services/pm-people-api";
import { cn } from "@/shared/lib/utils";

const asList = (value) => (Array.isArray(value) ? value : []);

const ClientPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { authFetch, user } = useAuth();
  const viewerId = user?.id ? String(user.id) : null;
  const isAdmin = isAdminUser(user);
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

  const client = data.client || {};
  const projects = asList(data.projects);
  const approvals = asList(data.pendingApprovals);
  const payments = data.payments || {};
  const dueNow = asList(payments.dueNow);
  const next = asList(payments.next);
  const dueTotal = dueNow.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  const dueGst = dueNow.reduce((sum, item) => sum + (Number(item.gst) || 0), 0);

  return (
    <PmShell title={title} subtitle={subtitle} actions={backButton}>
      <Card className="min-w-0 rounded-2xl border-border bg-card p-4 shadow-xs sm:p-6">
        <div className="flex min-w-0 items-start gap-3">
          <Avatar className="size-12 shrink-0 rounded-xl border border-border bg-primary/10">
            <AvatarImage src={safeHttpUrl(client.avatar || "")} alt="" className="object-cover" />
            <AvatarFallback className="rounded-xl bg-primary/10 text-lg font-bold text-primary">
              {String(title)[0]?.toUpperCase() || "C"}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 space-y-0.5">
            <p className="break-words text-lg font-bold text-foreground">{title}</p>
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Building2 className="size-4 shrink-0" aria-hidden="true" />
              <span className="break-words">{client.company || "No company name given"}</span>
            </p>
            <p className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-sm text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <Mail className="size-4 shrink-0" aria-hidden="true" />
                <span className="break-all">{client.email || "No email"}</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Phone className="size-4 shrink-0" aria-hidden="true" />
                {client.phone || "No phone number"}
              </span>
            </p>
            <p className="text-xs text-muted-foreground">Contact details are partly hidden. Reach the client in the project chat.</p>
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
        <PeopleSection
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
                    <ProjectPageLink id={item.projectId} title={item.projectTitle} />
                    {waitingSinceText(item.since) ? <span>{waitingSinceText(item.since)}</span> : null}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <PeopleEmptyNote
              text="Nothing is waiting on this client right now."
              help="Tasks they need to check, phases to approve and meeting requests show here."
            />
          )}
        </PeopleSection>

        <PeopleSection icon={IndianRupee} title="Payments" description="Amounts before GST, with the GST beside them.">
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-border bg-muted/30 p-4">
              <dt className="text-xs font-medium text-muted-foreground">Paid so far</dt>
              <dd className="break-words text-lg font-bold text-foreground">
                {amountWithGstText(payments.paidTotal || 0, payments.paidGst || 0)}
              </dd>
            </div>
            <div className="rounded-xl border border-border bg-muted/30 p-4">
              <dt className="text-xs font-medium text-muted-foreground">Still to pay (before GST)</dt>
              <dd className="break-words text-lg font-bold text-foreground">{formatRupees(payments.remainingTotal || 0)}</dd>
            </div>
          </dl>

          <h3 className="text-sm font-bold text-foreground">Due now</h3>
          {dueNow.length ? (
            <ul className="space-y-3">
              {dueNow.map((item) => {
                const link = duePaymentLinkInfo(item, safeHttpUrl);
                return (
                  <li key={`${item.projectId}-${item.label}`} className="min-w-0 rounded-xl border border-border bg-background p-4">
                    <p className="break-words text-sm font-semibold text-foreground">{item.label}</p>
                    <p className="mt-0.5 text-base font-bold text-foreground">{amountWithGstText(item.amount, item.gst)}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      <ProjectPageLink id={item.projectId} title={item.projectTitle} />
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                      <span className={cn("font-medium", item.link ? "text-foreground" : "text-amber-800 dark:text-amber-300")}>
                        {link.status}
                      </span>
                      {link.sent ? <span className="text-muted-foreground">{link.sent}</span> : null}
                      {link.url ? (
                        <a
                          href={link.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          Open the payment link
                          <ExternalLink className="size-3.5" aria-hidden="true" />
                          <span className="sr-only">(opens in a new tab)</span>
                        </a>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <PeopleEmptyNote
              text="Nothing is due from this client right now."
              help="A payment shows here once the work it pays for is approved."
            />
          )}

          {next.length ? (
            <>
              <h3 className="text-sm font-bold text-foreground">Next payment</h3>
              <ul className="space-y-3">
                {next.map((item) => (
                  <li key={`${item.projectId}-${item.label}`} className="min-w-0 rounded-xl border border-border bg-background p-4">
                    <p className="break-words text-sm font-semibold text-foreground">{item.label}</p>
                    <p className="mt-0.5 text-sm font-bold text-foreground">{amountWithGstText(item.amount, item.gst)}</p>
                    <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <ProjectPageLink id={item.projectId} title={item.projectTitle} />
                      {nextPaymentWhenText(item) ? <span>{nextPaymentWhenText(item)}</span> : null}
                    </p>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </PeopleSection>
      </div>

      <PeopleSection icon={FolderKanban} title="Projects" description="Stuck and late ones first.">
        {projects.length ? (
          <PeopleProjectList rows={projects} viewerId={viewerId} person="expert" />
        ) : (
          <PeopleEmptyNote
            text="No projects to show for this client yet."
            help={isAdmin ? "Their projects show here once one is set up." : "You see the projects you manage. An admin sees all of them."}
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
      </PeopleSection>
    </PmShell>
  );
};

export default ClientPage;
