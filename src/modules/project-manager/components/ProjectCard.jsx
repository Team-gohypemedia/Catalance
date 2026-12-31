import PropTypes from "prop-types";
import Clock3 from "lucide-react/dist/esm/icons/clock-3";
import MessageSquare from "lucide-react/dist/esm/icons/message-square";
import AlertTriangle from "lucide-react/dist/esm/icons/alert-triangle";
import CalendarClock from "lucide-react/dist/esm/icons/calendar-clock";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/modules/project-manager/components/StatusBadge";
import { formatDayTimeIST, partsDoneLabel, timeAgo } from "@/modules/project-manager/lib/pm-plain";

const expertLine = (name) => {
  const text = String(name || "").trim();
  return text && text.toLowerCase() !== "unassigned" ? `Expert: ${text}` : "No expert yet";
};

export const ProjectCard = ({ project, onOpen }) => {
  const progress = Math.min(100, Math.max(0, Number(project.milestoneProgress) || 0));
  return (
    <Card className="rounded-2xl border border-border bg-card shadow-xs">
      <CardHeader className="space-y-3 pb-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <CardTitle className="line-clamp-1 text-lg font-semibold text-foreground">{project.projectName}</CardTitle>
            <p className="text-sm text-muted-foreground">Client: {project.clientName || "Not known"}</p>
            <p className="text-sm text-muted-foreground">{expertLine(project.assignedFreelancer)}</p>
          </div>
          <StatusBadge status={project.status} />
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div className="rounded-xl border border-border bg-muted/30 p-3">
            <p className="text-muted-foreground">Messages</p>
            <p className="text-xl font-semibold text-foreground">{project.totalMessages || 0}</p>
          </div>
          <div className="rounded-xl border border-border bg-muted/30 p-3">
            <p className="text-muted-foreground">Unread</p>
            <p className="text-xl font-semibold text-foreground">{project.unreadMessages || 0}</p>
          </div>
        </div>

        <div className="space-y-1 text-sm text-muted-foreground">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4" aria-hidden="true" />
            Last message from: {project.lastMessageSender || "No messages yet"}
          </div>
          <div className="flex items-center gap-2">
            <Clock3 className="h-4 w-4" aria-hidden="true" />
            Last update {timeAgo(project.lastActivityTime) || "not known"}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-sm">
            <span className="text-foreground">{partsDoneLabel(progress)}</span>
            <span className="text-muted-foreground">{progress}%</span>
          </div>
          <Progress value={progress} className="h-2 rounded-full bg-muted" aria-label={partsDoneLabel(progress)} />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {project.unreadMessages > 0 ? (
            <Badge variant="outline" className="rounded-full px-3 py-1">
              {project.unreadMessages} unread
            </Badge>
          ) : null}
          {project.upcomingMeeting ? (
            <Badge variant="outline" className="gap-1 rounded-full px-3 py-1">
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
              Meeting {formatDayTimeIST(project.upcomingMeeting)}
            </Badge>
          ) : null}
          {project.urgentMeeting ? (
            <Badge className="rounded-full border-amber-200 bg-amber-50 px-3 py-1 text-amber-900">Meeting in 30 minutes</Badge>
          ) : null}
          {project.hasIssue ? (
            <Badge className="gap-1 rounded-full border-rose-200 bg-rose-50 px-3 py-1 text-rose-800">
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              Issue raised
            </Badge>
          ) : null}
        </div>

        <Button variant="outline" className="h-10 w-full rounded-full" onClick={() => onOpen(project.id)}>
          Open
        </Button>
      </CardContent>
    </Card>
  );
};

ProjectCard.propTypes = {
  project: PropTypes.shape({
    id: PropTypes.string.isRequired,
    projectName: PropTypes.string.isRequired,
    clientName: PropTypes.string,
    assignedFreelancer: PropTypes.string,
    status: PropTypes.string.isRequired,
    totalMessages: PropTypes.number,
    unreadMessages: PropTypes.number,
    lastMessageSender: PropTypes.string,
    lastActivityTime: PropTypes.string,
    milestoneProgress: PropTypes.number,
    upcomingMeeting: PropTypes.string,
    urgentMeeting: PropTypes.bool,
    hasIssue: PropTypes.bool,
  }).isRequired,
  onOpen: PropTypes.func.isRequired,
};
