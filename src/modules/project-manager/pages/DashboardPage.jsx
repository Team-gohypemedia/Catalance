import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import Plus from "lucide-react/dist/esm/icons/plus";
import LayoutGrid from "lucide-react/dist/esm/icons/layout-grid";
import List from "lucide-react/dist/esm/icons/list";
import CalendarDays from "lucide-react/dist/esm/icons/calendar-days";
import MessageSquare from "lucide-react/dist/esm/icons/message-square";
import ShieldAlert from "lucide-react/dist/esm/icons/shield-alert";
import BriefcaseBusiness from "lucide-react/dist/esm/icons/briefcase-business";
import CircleCheckBig from "lucide-react/dist/esm/icons/circle-check-big";
import ArrowRight from "lucide-react/dist/esm/icons/arrow-right";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/shared/context/AuthContext";
import { PmShell } from "@/modules/project-manager/components/PmShell";
import { ProjectPremiumCard } from "@/modules/project-manager/components/ProjectPremiumCard";
import { StatusBadge } from "@/modules/project-manager/components/StatusBadge";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { pmApi } from "@/modules/project-manager/services/pm-api";
import { countMeetingsWithinNextHours } from "@/shared/lib/pm-workspace";
import { formatDayTimeIST, timeAgo } from "@/modules/project-manager/lib/pm-plain";
import { buildNeedsYouNow, comingUpMeetings, hasNoExpert, isMeetingRequest } from "@/modules/project-manager/lib/pm-home";
import { cn } from "@/shared/lib/utils";

const COMING_UP_LIMIT = 5;

const TONE_DOT = {
  red: "bg-rose-500",
  amber: "bg-amber-500",
  blue: "bg-sky-500",
  green: "bg-emerald-500",
};

const SectionTitle = ({ id, children, count }) => (
  <div className="flex items-center gap-2.5">
    <h2 id={id} className="text-lg sm:text-xl font-semibold tracking-[-0.01em] text-foreground">
      {children}
    </h2>
    {typeof count === "number" ? (
      <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-muted px-2 text-xs font-semibold text-muted-foreground">
        {count}
      </span>
    ) : null}
  </div>
);

const NeedsYouNow = ({ rows, loading, error, onRetry }) => (
  <section aria-labelledby="needs-you-now" className="rounded-3xl border border-border/60 bg-card p-5 shadow-xs sm:p-6">
    <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
      <SectionTitle id="needs-you-now">Needs you now</SectionTitle>
      <p className="text-sm text-muted-foreground">Start at the top. Each line has one thing to do.</p>
    </div>

    {loading ? (
      <div className="space-y-2" aria-busy="true">
        {[1, 2, 3].map((key) => (
          <div key={key} className="h-14 animate-pulse rounded-2xl bg-muted/60" />
        ))}
      </div>
    ) : error ? (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/20 bg-destructive/5 px-4 py-3">
        <p className="text-sm text-foreground">Could not load what needs you. {error?.message || ""}</p>
        <Button type="button" variant="outline" size="sm" className="rounded-full" onClick={onRetry}>
          Try again
        </Button>
      </div>
    ) : rows.length === 0 ? (
      <div className="flex items-center gap-3 rounded-2xl bg-emerald-50 px-4 py-4 text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200">
        <CircleCheckBig className="size-5 shrink-0" aria-hidden="true" />
        <p className="text-sm font-medium">All clear. Nothing needs you right now.</p>
      </div>
    ) : (
      <ul className="divide-y divide-border/60 rounded-2xl border border-border/60">
        {rows.map((row, index) => (
          <li key={row.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="flex min-w-0 items-start gap-3 text-sm text-foreground">
              <span aria-hidden="true" className={cn("mt-1.5 size-2 shrink-0 rounded-full", TONE_DOT[row.tone] || "bg-slate-400")} />
              <span>{row.text}</span>
            </p>
            <Button
              asChild
              size="sm"
              variant={index === 0 ? "default" : "outline"}
              className="shrink-0 self-start rounded-full sm:self-auto"
            >
              <Link to={row.to}>
                {row.action}
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </Button>
          </li>
        ))}
      </ul>
    )}
  </section>
);

const StatCard = ({ stat }) => {
  const Icon = stat.icon;
  return (
    <Link
      to={stat.href}
      className="group block rounded-3xl border border-border/60 bg-card p-5 shadow-xs outline-none transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-foreground">{stat.label}</p>
        <span className={cn("flex size-9 items-center justify-center rounded-xl", stat.iconClass)}>
          <Icon className="size-4.5" aria-hidden="true" />
        </span>
      </div>
      <p className="mt-2 text-3xl font-semibold tracking-tight text-foreground">{stat.value}</p>
      <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground group-hover:text-foreground">
        {stat.hint}
        <ArrowRight className="size-3 opacity-60" aria-hidden="true" />
      </p>
    </Link>
  );
};

const ComingUp = ({ meetings, loading, now }) => (
  <section aria-labelledby="coming-up" className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <SectionTitle id="coming-up">Coming up</SectionTitle>
      <Button asChild variant="ghost" size="sm" className="rounded-full">
        <Link to="/project-manager/appointments?time=UPCOMING">
          See all meetings
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Link>
      </Button>
    </div>

    {loading ? (
      <div className="space-y-2">
        {[1, 2, 3].map((key) => (
          <div key={key} className="h-16 animate-pulse rounded-2xl bg-muted/60" />
        ))}
      </div>
    ) : meetings.length === 0 ? (
      <div className="flex flex-col items-start gap-3 rounded-3xl border border-border/60 bg-card p-5 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">No meetings coming up. Book one from the Meetings page.</p>
        <Button asChild variant="outline" size="sm" className="rounded-full">
          <Link to="/project-manager/appointments">Go to Meetings</Link>
        </Button>
      </div>
    ) : (
      <ul className="divide-y divide-border/60 overflow-hidden rounded-3xl border border-border/60 bg-card shadow-xs">
        {meetings.map((meeting) => {
          const request = isMeetingRequest(meeting);
          return (
            <li key={meeting.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <CalendarDays className="size-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground">{formatDayTimeIST(meeting.startsAt, now)}</p>
                  <p className="truncate text-sm text-foreground">{meeting.title || "Meeting"}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {meeting.projectName || "No project"}
                    {request ? " · Waiting for your answer" : " · Confirmed"}
                  </p>
                </div>
              </div>
              {request ? (
                <Button asChild variant="outline" size="sm" className="shrink-0 self-start rounded-full sm:self-auto">
                  <Link to="/project-manager/appointments?time=UPCOMING">Review</Link>
                </Button>
              ) : meeting.projectId ? (
                <Button asChild variant="ghost" size="sm" className="shrink-0 self-start rounded-full sm:self-auto">
                  <Link to={`/project-manager/projects/${meeting.projectId}`}>Open project</Link>
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    )}
  </section>
);

const ProjectListRow = ({ project, onOpen }) => (
  <li className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
    <div className="min-w-0 space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <p className="truncate text-sm font-semibold text-foreground">{project.projectName}</p>
        <StatusBadge status={project.status} />
      </div>
      <p className="truncate text-xs text-muted-foreground">
        Client: {project.clientName || "Not known"} ·{" "}
        {hasNoExpert(project) ? "No expert yet" : `Expert: ${project.assignedFreelancer}`} · Last update{" "}
        {timeAgo(project.lastActivityTime) || "not known"}
      </p>
    </div>
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="shrink-0 self-start rounded-full sm:self-auto"
      aria-label={`Open ${project.projectName}`}
      onClick={() => onOpen(project.id)}
    >
      Open
    </Button>
  </li>
);

const DashboardPage = () => {
  const navigate = useNavigate();
  const { authFetch } = useAuth();
  const { data, loading, error, refresh } = useAsyncResource(
    () => pmApi.getDashboard(authFetch),
    [authFetch]
  );
  const [portfolioView, setPortfolioView] = useState("grid");
  const now = Date.now();

  const projects = useMemo(() => (Array.isArray(data?.projects) ? data.projects : []), [data?.projects]);
  const stats = data?.stats || { activeProjects: 0, openIssues: 0, unreadMessages: 0, upcomingMeetings: 0 };
  const capacity = data?.projectCapacity || null;

  // The summary sends meetings from the start of today; ones that already ended are dropped here.
  const upcoming = useMemo(() => comingUpMeetings(data?.upcomingMeetings), [data?.upcomingMeetings]);
  const meetingsInNext24Hours = useMemo(
    () => countMeetingsWithinNextHours(data?.upcomingMeetings, { hours: 24 }),
    [data?.upcomingMeetings]
  );
  const needsRows = useMemo(
    () => (data ? buildNeedsYouNow({ stats: data.stats, projects, upcomingMeetings: data.upcomingMeetings }) : []),
    [data, projects]
  );
  const firstUnreadProjectId = useMemo(
    () => projects.find((project) => Number(project?.unreadMessages || 0) > 0)?.id || null,
    [projects]
  );

  const statCards = [
    {
      key: "running",
      label: "Projects running",
      value: stats.activeProjects,
      icon: BriefcaseBusiness,
      iconClass: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
      hint: "See your running projects",
      href: "/project-manager/projects?preset=active",
    },
    {
      key: "issues",
      label: "Issues to sort out",
      value: stats.openIssues,
      icon: ShieldAlert,
      iconClass:
        Number(stats.openIssues) > 0
          ? "bg-rose-500/10 text-rose-700 dark:text-rose-300"
          : "bg-muted text-muted-foreground",
      hint: "Open the Disputes page",
      href: "/project-manager/disputes",
    },
    {
      key: "unread",
      label: "Unread messages",
      value: stats.unreadMessages,
      icon: MessageSquare,
      iconClass: "bg-primary/10 text-primary",
      hint: "Read and reply",
      href: firstUnreadProjectId
        ? `/project-manager/messages?projectId=${firstUnreadProjectId}`
        : "/project-manager/messages",
    },
    {
      key: "meetings",
      label: "Meetings in the next 24 hours",
      value: meetingsInNext24Hours,
      icon: CalendarDays,
      iconClass: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
      hint: "See your meetings",
      href: "/project-manager/appointments?time=UPCOMING",
    },
  ];

  const openProject = (id) => navigate(`/project-manager/projects/${id}`);

  return (
    <PmShell title="Home" subtitle="What needs you today">
      <NeedsYouNow
        rows={needsRows}
        loading={loading && !data}
        error={!data ? error : null}
        onRetry={() => refresh().catch(() => null)}
      />

      <section aria-label="Your numbers" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {loading && !data
          ? [1, 2, 3, 4].map((key) => (
              <div key={key} className="h-32 animate-pulse rounded-3xl border border-border/40 bg-muted/50" />
            ))
          : statCards.map((stat) => <StatCard key={stat.key} stat={stat} />)}
      </section>

      <ComingUp meetings={upcoming.slice(0, COMING_UP_LIMIT)} loading={loading && !data} now={now} />

      <section aria-labelledby="your-projects" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <SectionTitle id="your-projects" count={projects.length}>Your projects</SectionTitle>
            {capacity && Number.isFinite(Number(capacity.limit)) ? (
              <p className="text-xs text-muted-foreground">
                You are running {capacity.used} of the {capacity.limit} projects you can take at once.
              </p>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 rounded-full border border-border/60 bg-muted/60 p-1" role="group" aria-label="How to show projects">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Card view"
                title="Card view"
                aria-pressed={portfolioView === "grid"}
                className={cn("size-8 rounded-full", portfolioView === "grid" ? "bg-card text-foreground shadow-xs" : "text-muted-foreground")}
                onClick={() => setPortfolioView("grid")}
              >
                <LayoutGrid className="size-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="List view"
                title="List view"
                aria-pressed={portfolioView === "list"}
                className={cn("size-8 rounded-full", portfolioView === "list" ? "bg-card text-foreground shadow-xs" : "text-muted-foreground")}
                onClick={() => setPortfolioView("list")}
              >
                <List className="size-4" />
              </Button>
            </div>
            <Button asChild variant="ghost" size="sm" className="rounded-full">
              <Link to="/project-manager/projects">
                See all projects
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </div>

        {loading && !data ? (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((key) => (
              <div key={key} className="h-56 animate-pulse rounded-3xl border border-border/40 bg-muted/50" />
            ))}
          </div>
        ) : projects.length === 0 ? (
          <div className="flex flex-col items-center gap-4 rounded-3xl border border-border/60 bg-card px-6 py-12 text-center shadow-xs">
            <p className="max-w-md text-sm text-muted-foreground">
              You have no running projects. Create one, or wait for one to be given to you.
            </p>
            <Button asChild variant="outline" className="rounded-full">
              <Link to="/project-manager/create-project">
                <Plus className="size-4" aria-hidden="true" />
                Create a project
              </Link>
            </Button>
          </div>
        ) : portfolioView === "grid" ? (
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {projects.map((project) => (
              <ProjectPremiumCard key={project.id} project={project} onOpen={openProject} />
            ))}
          </div>
        ) : (
          <ul className="divide-y divide-border/60 overflow-hidden rounded-3xl border border-border/60 bg-card shadow-xs">
            {projects.map((project) => (
              <ProjectListRow key={project.id} project={project} onOpen={openProject} />
            ))}
          </ul>
        )}
      </section>
    </PmShell>
  );
};

export default DashboardPage;
