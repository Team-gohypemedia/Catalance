import PropTypes from "prop-types";
import Video from "lucide-react/dist/esm/icons/video";
import Users from "lucide-react/dist/esm/icons/users";
import Calendar from "lucide-react/dist/esm/icons/calendar";
import Clock from "lucide-react/dist/esm/icons/clock";
import ExternalLink from "lucide-react/dist/esm/icons/external-link";
import { Card, CardContent } from "@/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { cn } from "@/shared/lib/utils";
import { safeHttpUrl } from "@/modules/project-manager/services/pm-files-api";
import { STATUS_DOT_CLASS } from "@/modules/project-manager/lib/pm-files-display";

const iconMap = {
  video: Video,
  group: Users,
  calendar: Calendar,
};

/** The small meeting card of the Overview page. */
export const MeetingCard = ({
  type = "video",
  status,
  title,
  project,
  participants = [],
  time,
  highlight,
  onOpen,
}) => {
  const Icon = iconMap[type] || Video;
  const interactive = typeof onOpen === "function";

  return (
    <Card
      className={`relative w-full min-w-0 overflow-hidden rounded-3xl border transition-all duration-300 ${
        interactive ? "cursor-pointer hover:-translate-y-1 hover:shadow-md focus-within:-translate-y-1 focus-within:shadow-md" : ""
      } ${
        highlight
          ? "border-primary/30 bg-primary/10 text-foreground shadow-sm dark:bg-primary/15"
          : "border-border/60 bg-card text-card-foreground shadow-xs"
      }`}
    >
      <CardContent className="p-5 sm:p-6 relative z-10">
        <button
          type="button"
          className="block w-full appearance-none border-0 bg-transparent p-0 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-2xl"
          onClick={onOpen}
          disabled={!interactive}
          aria-label={interactive ? `Open the ${project} project` : undefined}
        >
          <div className="mb-4 flex items-center justify-between gap-3">
            <div className={`flex h-11 w-11 items-center justify-center rounded-2xl ${
              highlight ? "bg-primary text-primary-foreground shadow-sm" : "bg-primary/10 text-primary"
            }`}>
              <Icon className="h-5.5 w-5.5" />
            </div>
            <div className="flex items-center gap-2">
              <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-wide ${
                highlight
                  ? "bg-primary/20 text-primary"
                  : "bg-muted text-muted-foreground"
              }`}>
                {status}
              </span>
            </div>
          </div>

          <div className="mb-5">
            <h4 className="text-lg sm:text-xl font-semibold leading-snug text-foreground mb-1 line-clamp-1">{title}</h4>
            <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
              <span className="inline-block size-1.5 rounded-full bg-primary" />
              {project}
            </p>
          </div>

          <div className="flex items-center justify-between pt-4 border-t border-border/50 gap-4">
            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold text-muted-foreground">Who joins</span>
              <div className="flex -space-x-2 overflow-hidden">
                {participants.slice(0, 3).map((p, i) => (
                  <Avatar key={i} className="h-7 w-7 border-2 border-background ring-1 ring-border">
                    <AvatarImage src={p.avatar} />
                    <AvatarFallback className="bg-primary/10 text-primary text-[9px] font-bold uppercase">{p.initials}</AvatarFallback>
                  </Avatar>
                ))}
                {participants.length > 3 && (
                  <div className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-background bg-muted text-muted-foreground text-[10px] font-bold">
                    +{participants.length - 3}
                  </div>
                )}
              </div>
            </div>
            <div className="flex flex-col items-end shrink-0 rounded-2xl bg-muted/50 px-3.5 py-1.5">
              <span className="text-[11px] font-semibold text-muted-foreground">Time</span>
              <span className="text-sm font-semibold text-foreground">{time}</span>
            </div>
          </div>
        </button>
      </CardContent>
    </Card>
  );
};

MeetingCard.propTypes = {
  type: PropTypes.string,
  status: PropTypes.string.isRequired,
  title: PropTypes.string.isRequired,
  project: PropTypes.string.isRequired,
  participants: PropTypes.arrayOf(PropTypes.shape({
    avatar: PropTypes.string,
    initials: PropTypes.string
  })),
  time: PropTypes.string.isRequired,
  highlight: PropTypes.bool,
  onOpen: PropTypes.func,
};

const DetailRow = ({ icon: Icon, label, children }) => (
  <div className="flex min-w-0 items-start gap-2">
    <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    <div className="min-w-0">
      <dt className="text-[11px] font-medium text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm font-semibold text-foreground">{children}</dd>
    </div>
  </div>
);

DetailRow.propTypes = {
  icon: PropTypes.elementType.isRequired,
  label: PropTypes.string.isRequired,
  children: PropTypes.node,
};

/**
 * One meeting on the Meetings page: its state with a colour dot, the time in India time, who is
 * invited, the platform, and the actions that apply (Join only for a real http(s) link).
 */
export const MeetingListCard = ({
  title,
  projectName,
  statusLabel,
  statusTone = "grey",
  timeText,
  whoText,
  platformText,
  notes,
  joinUrl,
  muted = false,
  onOpenProject,
  onMove,
  onCancel,
  onApprove,
  onDecline,
}) => {
  const join = safeHttpUrl(joinUrl);
  const hasActions = Boolean(join || onMove || onCancel || onApprove || onDecline);
  const headingText = title || "Project meeting";

  return (
    <article
      className={cn(
        "rounded-2xl border border-border bg-card p-4 shadow-xs transition-shadow sm:p-5",
        muted ? "opacity-80" : "hover:shadow-md"
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-bold leading-snug text-foreground">
            {onOpenProject ? (
              <button
                type="button"
                onClick={onOpenProject}
                className="cursor-pointer rounded text-left hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                title="Open the project"
              >
                {headingText}
              </button>
            ) : (
              headingText
            )}
          </h3>
          {projectName ? (
            <p className="mt-0.5 truncate text-xs font-medium text-muted-foreground">{projectName}</p>
          ) : null}
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-muted/40 px-2.5 py-1 text-xs font-semibold text-foreground">
          <span aria-hidden="true" className={cn("size-2 rounded-full", STATUS_DOT_CLASS[statusTone] || STATUS_DOT_CLASS.grey)} />
          {statusLabel}
        </span>
      </div>

      <dl className="mt-3 grid gap-3 sm:grid-cols-3">
        <DetailRow icon={Clock} label="When">
          {timeText || "Time not set"}
        </DetailRow>
        <DetailRow icon={Users} label="Who">
          {whoText}
        </DetailRow>
        <DetailRow icon={Video} label="Where">
          {platformText}
        </DetailRow>
      </dl>

      {notes ? <p className="mt-3 line-clamp-2 text-xs text-muted-foreground">{notes}</p> : null}

      {hasActions ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {onApprove ? (
            <Button type="button" className="h-10 rounded-xl px-4 text-sm font-semibold" onClick={onApprove}>
              Approve
            </Button>
          ) : null}
          {join ? (
            <Button asChild className="h-10 rounded-xl px-4 text-sm font-semibold">
              <a href={join} target="_blank" rel="noopener noreferrer" aria-label={`Join ${headingText} (opens in a new tab)`}>
                Join
                <ExternalLink className="size-3.5" aria-hidden="true" />
              </a>
            </Button>
          ) : null}
          {onDecline ? (
            <Button type="button" variant="outline" className="h-10 rounded-xl px-4 text-sm font-semibold" onClick={onDecline}>
              Decline
            </Button>
          ) : null}
          {onMove ? (
            <Button type="button" variant="outline" className="h-10 rounded-xl px-4 text-sm font-semibold" onClick={onMove}>
              Move
            </Button>
          ) : null}
          {onCancel ? (
            <Button
              type="button"
              variant="ghost"
              className="h-10 rounded-xl px-4 text-sm font-semibold text-rose-700 hover:bg-rose-50 hover:text-rose-800 dark:text-rose-400 dark:hover:bg-rose-500/10"
              onClick={onCancel}
            >
              Cancel
            </Button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
};

MeetingListCard.propTypes = {
  title: PropTypes.string,
  projectName: PropTypes.string,
  statusLabel: PropTypes.string.isRequired,
  statusTone: PropTypes.oneOf(["green", "blue", "amber", "red", "grey"]),
  timeText: PropTypes.string,
  whoText: PropTypes.string,
  platformText: PropTypes.string,
  notes: PropTypes.string,
  joinUrl: PropTypes.string,
  muted: PropTypes.bool,
  onOpenProject: PropTypes.func,
  onMove: PropTypes.func,
  onCancel: PropTypes.func,
  onApprove: PropTypes.func,
  onDecline: PropTypes.func,
};
