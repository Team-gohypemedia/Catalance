import { useMemo } from "react";
import PropTypes from "prop-types";
import MessageSquare from "lucide-react/dist/esm/icons/message-square";
import CalendarDays from "lucide-react/dist/esm/icons/calendar-days";
import ArrowRight from "lucide-react/dist/esm/icons/arrow-right";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/modules/project-manager/components/StatusBadge";
import { formatDayTimeIST, partsDoneLabel, projectStatusInfo, timeAgo } from "@/modules/project-manager/lib/pm-plain";
import { cn } from "@/shared/lib/utils";

const hasExpert = (name) => {
  const text = String(name || "").trim();
  return Boolean(text) && text.toLowerCase() !== "unassigned";
};

// A project on the PM Home page: plain status, client, expert, last update, parts done, one Open button.
export const ProjectPremiumCard = ({ project, onOpen }) => {
  const statusInfo = projectStatusInfo(project.status);
  const progress = Math.min(100, Math.max(0, Number(project.milestoneProgress) || 0));
  const expertKnown = hasExpert(project.assignedFreelancer);
  const unread = Number(project.unreadMessages) || 0;

  const activityLine = useMemo(() => {
    const when = project.lastActivityFriendly || timeAgo(project.lastActivityTime);
    return when ? `Last update ${when}` : "No updates yet";
  }, [project.lastActivityFriendly, project.lastActivityTime]);

  const meetingLabel = project.upcomingMeeting ? formatDayTimeIST(project.upcomingMeeting) : "";

  return (
    <article
      onClick={() => onOpen(project.id)}
      className="group flex cursor-pointer flex-col justify-between gap-5 rounded-3xl border border-border/60 bg-card p-5 shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-md sm:p-6"
    >
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-3">
          <StatusBadge status={project.status} />
          {unread > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/40 px-2.5 py-0.5 text-xs text-foreground">
              <MessageSquare className="size-3.5 text-muted-foreground" aria-hidden="true" />
              {unread} unread
            </span>
          ) : null}
        </div>

        <div>
          <h3 className="line-clamp-1 text-lg font-semibold leading-snug text-foreground transition-colors group-hover:text-primary">
            {project.projectName}
          </h3>
          <p className="mt-1 truncate text-sm text-muted-foreground">
            Client: <span className="font-medium text-foreground">{project.clientName || "Not known"}</span>
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Avatar className="size-8 shrink-0 border border-border">
            <AvatarImage src={project.freelancerAvatar || undefined} alt="" />
            <AvatarFallback className="bg-muted text-xs font-semibold text-muted-foreground">
              {expertKnown ? project.assignedFreelancer[0] : "?"}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 text-sm">
            <p className={cn("truncate font-medium", expertKnown ? "text-foreground" : "text-amber-700 dark:text-amber-400")}>
              {expertKnown ? `Expert: ${project.assignedFreelancer}` : "No expert yet"}
            </p>
            <p className="truncate text-xs text-muted-foreground">{activityLine}</p>
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="font-medium text-foreground">{partsDoneLabel(progress)}</span>
            <span className="text-muted-foreground">{progress}%</span>
          </div>
          <div
            className="h-2 w-full overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            aria-label={`${project.projectName}: ${partsDoneLabel(progress)}`}
          >
            <div
              className={cn(
                "h-full rounded-full transition-all duration-500",
                statusInfo.key === "finished" ? "bg-emerald-500" : "bg-primary",
              )}
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-border/40 pt-4">
        <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {meetingLabel ? (
            <>
              <CalendarDays className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {project.urgentMeeting ? "Meeting soon: " : "Next meeting: "}
                {meetingLabel}
              </span>
            </>
          ) : (
            <span className="truncate">No meeting booked</span>
          )}
        </p>

        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0 rounded-full"
          aria-label={`Open ${project.projectName}`}
          onClick={(event) => {
            event.stopPropagation();
            onOpen(project.id);
          }}
        >
          Open
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Button>
      </div>
    </article>
  );
};

ProjectPremiumCard.propTypes = {
  project: PropTypes.shape({
    id: PropTypes.string.isRequired,
    projectName: PropTypes.string.isRequired,
    clientName: PropTypes.string,
    assignedFreelancer: PropTypes.string,
    freelancerAvatar: PropTypes.string,
    status: PropTypes.string.isRequired,
    totalMessages: PropTypes.number,
    unreadMessages: PropTypes.number,
    milestoneProgress: PropTypes.number,
    lastActivityFriendly: PropTypes.string,
    lastActivityTime: PropTypes.string,
    hasIssue: PropTypes.bool,
    urgentMeeting: PropTypes.bool,
    upcomingMeeting: PropTypes.oneOfType([PropTypes.string, PropTypes.instanceOf(Date)]),
  }).isRequired,
  onOpen: PropTypes.func.isRequired,
};
