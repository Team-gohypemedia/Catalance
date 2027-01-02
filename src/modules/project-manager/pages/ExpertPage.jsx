// round 7 (S3): the expert's page in the PM portal (/project-manager/experts/:id): who they are, how busy
// they are against the admin's limit, how fast they reply, their late tasks and all their projects.
// A project manager sees the projects they manage; an admin sees them all (GET /pm/experts/:id/work).
import { Link, useNavigate, useParams } from "react-router-dom";
import AlertCircle from "lucide-react/dist/esm/icons/alert-circle";
import AlertTriangle from "lucide-react/dist/esm/icons/alert-triangle";
import Clock from "lucide-react/dist/esm/icons/clock";
import FolderKanban from "lucide-react/dist/esm/icons/folder-kanban";
import MessageSquare from "lucide-react/dist/esm/icons/message-square";
import UserRound from "lucide-react/dist/esm/icons/user-round";
import { PmShell } from "@/modules/project-manager/components/PmShell";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useAuth } from "@/shared/context/AuthContext";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { isAdminUser } from "@/modules/project-manager/lib/pm-assign";
import { safeHttpUrl } from "@/modules/project-manager/services/pm-files-api";
import {
  PEOPLE_LINK_CLASS,
  PeopleEmptyNote,
  PeopleProjectList,
  PeopleSection,
} from "@/modules/project-manager/components/people/PeopleParts";
import {
  TONE_PILL_CLASS,
  expertLoadInfo,
  expertProfilePath,
  lateTaskText,
  pmPeopleApi,
  projectPagePath,
  replyBasisText,
  replyTimeText,
  servicesText,
} from "@/modules/project-manager/services/pm-people-api";
import { cn } from "@/shared/lib/utils";

const asList = (value) => (Array.isArray(value) ? value : []);
const SUBTITLE = "Their projects, late tasks, how fast they reply and how busy they are.";

const ExpertPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { authFetch, user } = useAuth();
  const viewerId = user?.id ? String(user.id) : null;
  const isAdmin = isAdminUser(user);
  const { data, loading, error, refresh } = useAsyncResource(() => pmPeopleApi.getExpertWork(authFetch, id), [authFetch, id]);

  const backButton = (
    <Button asChild variant="ghost" className="h-10 rounded-xl text-sm font-semibold">
      <Link to="/project-manager">Back to Home</Link>
    </Button>
  );

  if (loading && !data) {
    return (
      <PmShell title="Expert" subtitle={SUBTITLE}>
        <Card className="h-36 animate-pulse rounded-2xl border-border bg-muted/40" />
        <Card className="h-64 animate-pulse rounded-2xl border-border bg-muted/40" />
      </PmShell>
    );
  }

  if (!data) {
    const notFound = Number(error?.status) === 404;
    return (
      <PmShell title="Expert" subtitle={SUBTITLE} actions={backButton}>
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border px-4 py-16 text-center">
          <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-700 dark:bg-amber-500/10">
            <AlertCircle className="size-7" aria-hidden="true" />
          </div>
          <p className="max-w-md text-base font-semibold text-foreground">
            {notFound ? "We could not find this expert." : "We could not load this expert."}
          </p>
          {!notFound && error?.message ? <p className="mt-1 text-sm text-muted-foreground">{error.message}</p> : null}
          <Button
            type="button"
            variant="outline"
            className="mt-4 h-10 rounded-lg text-sm font-semibold"
            onClick={() => (notFound ? navigate("/project-manager") : refresh().catch(() => null))}
          >
            {notFound ? "Back to Home" : "Try again"}
          </Button>
        </div>
      </PmShell>
    );
  }

  const expert = data.expert || {};
  const name = String(expert.name || "").trim() || "Expert";
  const services = servicesText(expert.services);
  const avatar = safeHttpUrl(expert.avatar || "");
  const projects = asList(data.projects);
  const lateTasks = asList(data.lateTasks);
  const load = expertLoadInfo(data.load);
  const replyBasis = replyBasisText(data.replyCount, data.replyWindowDays);

  return (
    <PmShell
      title={name}
      subtitle={SUBTITLE}
      actions={
        <>
          {backButton}
          <Button asChild variant="outline" className="h-10 rounded-xl text-sm font-semibold">
            <Link to={expertProfilePath(expert.id || id)}>
              <UserRound className="size-4" aria-hidden="true" />
              Full profile
            </Link>
          </Button>
          <Button asChild variant="outline" className="h-10 rounded-xl text-sm font-semibold">
            <Link to={`/project-manager/messages?freelancerId=${encodeURIComponent(expert.id || id)}`}>
              <MessageSquare className="size-4" aria-hidden="true" />
              Send a message
            </Link>
          </Button>
        </>
      }
    >
      <Card className="min-w-0 rounded-2xl border-border bg-card p-4 shadow-xs sm:p-6">
        <div className="flex min-w-0 items-center gap-4">
          <Avatar className="size-16 shrink-0 rounded-full border-2 border-primary/20 bg-primary/10">
            <AvatarImage src={avatar} alt="" className="object-cover" />
            <AvatarFallback className="bg-primary text-xl font-bold text-primary-foreground">
              {name[0]?.toUpperCase() || "E"}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <p className="break-words text-lg font-bold text-foreground">{name}</p>
            <p className="break-words text-sm text-muted-foreground">{services || "No service listed yet"}</p>
          </div>
        </div>

        <dl className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className={cn("rounded-xl border p-3", load?.warning ? TONE_PILL_CLASS[load.tone] : "border-border bg-muted/30 text-foreground")}>
            <dt className="text-xs font-medium opacity-80">How busy</dt>
            <dd className="mt-0.5 flex items-start gap-1.5 text-sm font-bold">
              {load?.warning ? <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> : null}
              {load ? load.text : "Not known"}
            </dd>
            <dd className="mt-1 text-xs opacity-90">
              {load?.help || "The limit is the one the admin set for this expert."}
            </dd>
          </div>
          <div className="rounded-xl border border-border bg-muted/30 p-3">
            <dt className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Clock className="size-3.5" aria-hidden="true" />
              Average reply time
            </dt>
            <dd className="mt-0.5 text-sm font-bold text-foreground">{replyTimeText(data.avgReplyHours, data.replyWindowDays)}</dd>
            {replyBasis ? <dd className="mt-1 text-xs text-muted-foreground">{replyBasis}</dd> : null}
          </div>
          <div className={cn("rounded-xl border p-3", lateTasks.length ? TONE_PILL_CLASS.amber : "border-border bg-muted/30 text-foreground")}>
            <dt className="text-xs font-medium opacity-80">Late tasks</dt>
            <dd className="mt-0.5 text-sm font-bold">{lateTasks.length ? `${lateTasks.length} late` : "None late"}</dd>
            <dd className="mt-1 text-xs opacity-90">
              {projects.length === 1 ? "On 1 project" : `On ${projects.length} projects`}
              {isAdmin ? "" : " you manage"}
            </dd>
          </div>
        </dl>
      </Card>

      <PeopleSection icon={AlertTriangle} title="Late tasks" description="The expert's tasks past their due date, oldest first.">
        {lateTasks.length ? (
          <ul className="space-y-2">
            {lateTasks.map((task, index) => (
              <li key={`${task.projectId}-${task.title}-${index}`} className="min-w-0 rounded-xl border border-border bg-background px-4 py-3">
                <p className="break-words text-sm font-semibold text-foreground">{task.title}</p>
                <p className="mt-0.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <Link to={projectPagePath(task.projectId)} className={PEOPLE_LINK_CLASS}>
                    {task.projectTitle}
                  </Link>
                  <span className="font-medium text-amber-800 dark:text-amber-300">{lateTaskText(task.dueDate)}</span>
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <PeopleEmptyNote text="No late tasks right now." />
        )}
      </PeopleSection>

      <PeopleSection icon={FolderKanban} title="Projects" description="Stuck and late ones first.">
        {projects.length ? (
          <PeopleProjectList rows={projects} viewerId={viewerId} person="client" showPart />
        ) : (
          <PeopleEmptyNote
            text={isAdmin ? "This expert has no projects yet." : "You do not manage any projects with this expert."}
            help={isAdmin ? "" : "You see the projects you manage. An admin sees all of them."}
          />
        )}
      </PeopleSection>
    </PmShell>
  );
};

export default ExpertPage;
