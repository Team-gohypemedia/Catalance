// Overview tab of the PM project page (below the "What to do next" card): the client and the
// expert, what the client asked for, progress, the next meeting and the latest messages.
import { useState } from "react";
import PropTypes from "prop-types";
import { Link } from "react-router-dom"; // round 7 (S3)
import CalendarClock from "lucide-react/dist/esm/icons/calendar-clock";
import ExternalLink from "lucide-react/dist/esm/icons/external-link";
import Star from "lucide-react/dist/esm/icons/star";
import UserCog from "lucide-react/dist/esm/icons/user-cog";
import UserPlus from "lucide-react/dist/esm/icons/user-plus";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { formatDateIST, formatDayTimeIST, partsDoneLabel } from "@/modules/project-manager/lib/pm-plain";
import { describeAudience } from "@/modules/project-manager/lib/pm-files-display";
import { previewBrief } from "@/modules/project-manager/lib/pm-project-brief";
import { tasksDoneText } from "@/modules/project-manager/services/pm-project-health-api";
import { isUsableMeetingLink } from "@/shared/lib/pm-workspace";
import { RecentMessages } from "@/modules/project-manager/components/project/ProjectChat";

const initialsOf = (name, fallback) =>
  String(name || fallback)
    .split(" ")
    .map((part) => part?.[0] || "")
    .join("")
    .slice(0, 2)
    .toUpperCase();

function Card({ title, children, action, labelId }) {
  return (
    <section aria-labelledby={labelId} className="rounded-2xl border border-border/70 bg-card p-4 shadow-xs sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 id={labelId} className="text-sm font-semibold text-foreground">
          {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}

Card.propTypes = {
  title: PropTypes.string.isRequired,
  children: PropTypes.node,
  action: PropTypes.node,
  labelId: PropTypes.string.isRequired,
};

function PersonRow({ name, sub, avatar, fallback }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar className="size-11 shrink-0 border border-border">
        <AvatarImage src={avatar || ""} alt="" />
        <AvatarFallback className="bg-muted text-sm font-semibold text-foreground">{initialsOf(name, fallback)}</AvatarFallback>
      </Avatar>
      <div className="min-w-0">
        <p className="truncate text-base font-semibold text-foreground">{name}</p>
        {sub ? <div className="text-sm text-muted-foreground">{sub}</div> : null}
      </div>
    </div>
  );
}

PersonRow.propTypes = {
  name: PropTypes.string.isRequired,
  sub: PropTypes.node,
  avatar: PropTypes.string,
  fallback: PropTypes.string,
};

const historyStatusWord = (status) => (String(status || "").toUpperCase() === "CURRENT" ? "Now" : "Before");

export function ProjectOverviewPanel({
  clientName,
  clientCompany = "",
  clientAvatar = "",
  onClientProfile,
  clientPageHref = "", // round 7 (S3): the client's page
  expertPageHref = "", // round 7 (S3): the expert's page
  expert = null,
  expertHistory = [],
  onExpertProfile,
  onChangeExpert,
  onInviteExpert,
  expertChangeBlocked = "",
  requirementsText = "",
  onFullBrief,
  partsDone = 0,
  partsTotal = 0,
  tasks = null,
  progressPercent = null,
  progressLoading = false,
  onOpenWorkPlan,
  nextMeeting = null,
  meetingsLoading = false,
  onOpenMeetings,
  onSchedule,
  messages = [],
  messagesLoading = false,
  onOpenMessages,
}) {
  const [briefOpen, setBriefOpen] = useState(false);
  const brief = previewBrief(requirementsText);
  // With the shared health, progress is tasks done out of the one merged task list (the same count
  // on every page); without it (older server), parts approved as before.
  const byTasks = Boolean(tasks);
  const taskTotal = byTasks ? Number(tasks.total) || 0 : 0;
  const taskDone = byTasks ? Math.min(Number(tasks.done) || 0, taskTotal) : 0;
  const lateCount = byTasks ? Number(tasks.late) || 0 : 0;
  const partsPercent = partsTotal > 0 ? Math.round((partsDone / partsTotal) * 100) : 0;
  const sentPercent = progressPercent === null || progressPercent === undefined ? NaN : Number(progressPercent);
  let taskPercent = 0;
  if (Number.isFinite(sentPercent)) taskPercent = Math.min(100, Math.max(0, Math.round(sentPercent)));
  else if (taskTotal > 0) taskPercent = Math.round((taskDone / taskTotal) * 100);
  const percent = byTasks ? taskPercent : partsPercent;
  const showBar = byTasks ? taskTotal > 0 : partsTotal > 0;
  const progressText = byTasks
    ? tasksDoneText({ total: taskTotal, done: taskDone })
    : partsTotal > 0
    ? partsDoneLabel(partsPercent, partsTotal)
    : "No parts planned yet";
  const meetingLink = nextMeeting && isUsableMeetingLink(nextMeeting.meetingLink) ? String(nextMeeting.meetingLink).trim() : "";
  const shownHistory = expertHistory.filter((entry) => entry && entry.freelancerName).slice(0, 3);
  const skills = (Array.isArray(expert?.skills) ? expert.skills : [])
    .map((skill) => (typeof skill === "string" ? skill : String(skill?.name || skill?.label || "")))
    .map((skill) => skill.trim())
    .filter(Boolean);

  return (
    <div className="grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="min-w-0 space-y-5">
        <div className="grid gap-5 md:grid-cols-2">
          <Card title="Client" labelId="pm-people-client">
            <PersonRow name={clientName || "Unknown client"} sub={clientCompany || null} avatar={clientAvatar} fallback="C" />
            <div className="mt-4 flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" className="rounded-full" onClick={onClientProfile}>
                Client profile
              </Button>
              {clientPageHref ? (
                <Button asChild variant="outline" size="sm" className="rounded-full">
                  <Link to={clientPageHref}>Client page</Link>
                </Button>
              ) : null}
            </div>
          </Card>

          <Card title="Expert" labelId="pm-people-expert">
            {expert ? (
              <>
                <PersonRow
                  name={expert.freelancerName}
                  avatar={expert.avatar}
                  fallback="E"
                  sub={
                    expert.reviewsCount > 0 || expert.rating > 0 ? (
                      <span className="inline-flex items-center gap-1">
                        <Star className="size-3.5 fill-amber-400 text-amber-400" aria-hidden="true" />
                        {expert.rating} <span>({expert.reviewsCount} reviews)</span>
                      </span>
                    ) : null
                  }
                />
                {skills.length > 0 ? (
                  <p className="mt-3 text-xs text-muted-foreground">
                    {skills.slice(0, 4).join(" · ")}
                    {skills.length > 4 ? ` · +${skills.length - 4} more` : ""}
                  </p>
                ) : null}
                {shownHistory.length > 1 ? (
                  <div className="mt-3">
                    <p className="text-xs font-medium text-muted-foreground">Experts on this project</p>
                    <ul className="mt-1 space-y-1 text-xs text-muted-foreground">
                      {shownHistory.map((entry) => (
                        <li key={entry.proposalId || `${entry.freelancerName}-${entry.startedAt}`}>
                          <span className="font-medium text-foreground">{entry.freelancerName}</span> ({historyStatusWord(entry.status)}
                          {entry.startedAt ? `, from ${formatDateIST(entry.startedAt)}` : ""}
                          {entry.endedAt ? ` to ${formatDateIST(entry.endedAt)}` : ""})
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" className="rounded-full" onClick={onExpertProfile}>
                    Full profile
                  </Button>
                  {expertPageHref ? (
                    <Button asChild variant="outline" size="sm" className="rounded-full">
                      <Link to={expertPageHref}>Expert page</Link>
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="rounded-full border border-border/70"
                    disabled={Boolean(expertChangeBlocked)}
                    title={expertChangeBlocked || undefined}
                    onClick={onChangeExpert}
                  >
                    <UserCog className="size-4" aria-hidden="true" />
                    Change expert
                  </Button>
                </div>
              </>
            ) : (
              <div className="rounded-xl border border-dashed border-border/70 bg-muted/20 p-4 text-center">
                <p className="text-sm font-medium text-foreground">No expert yet</p>
                <p className="mt-0.5 text-xs text-muted-foreground">Invite an expert from the marketplace to start the work.</p>
                <Button type="button" variant="outline" size="sm" className="mt-3 rounded-full" onClick={onInviteExpert}>
                  <UserPlus className="size-4" aria-hidden="true" />
                  Invite an expert
                </Button>
              </div>
            )}
          </Card>
        </div>

        <Card
          title="What the client asked for"
          labelId="pm-client-brief"
          action={
            <Button type="button" variant="ghost" size="sm" className="rounded-full" onClick={onFullBrief}>
              Full brief
            </Button>
          }
        >
          {brief.text ? (
            <>
              <p id="pm-brief-text" className="whitespace-pre-line text-sm leading-relaxed text-muted-foreground break-words">
                {briefOpen ? requirementsText : brief.text}
              </p>
              {brief.isShortened ? (
                <button
                  type="button"
                  aria-expanded={briefOpen}
                  aria-controls="pm-brief-text"
                  onClick={() => setBriefOpen((value) => !value)}
                  className="mt-2 text-sm font-medium text-foreground underline underline-offset-4 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {briefOpen ? "Show less" : "Show more"}
                </button>
              ) : null}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">The client has not written a brief yet.</p>
          )}
        </Card>
      </div>

      <div className="min-w-0 space-y-5">
        <Card
          title="Progress"
          labelId="pm-progress"
          action={
            <Button type="button" variant="ghost" size="sm" className="rounded-full" onClick={onOpenWorkPlan}>
              Work plan
            </Button>
          }
        >
          {progressLoading && !byTasks ? (
            <p className="text-sm text-muted-foreground">Loading progress...</p>
          ) : (
            <>
              <p className="flex flex-wrap items-baseline justify-between gap-x-2 text-lg font-semibold text-foreground">
                <span>{progressText}</span>
                {byTasks && taskTotal > 0 ? <span className="text-sm font-medium tabular-nums text-muted-foreground">{percent}%</span> : null}
              </p>
              {showBar ? (
                <div
                  className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted"
                  role="progressbar"
                  aria-label={byTasks ? "Tasks done" : "Parts done"}
                  aria-valuemin={0}
                  aria-valuemax={byTasks ? taskTotal : partsTotal}
                  aria-valuenow={byTasks ? taskDone : partsDone}
                  aria-valuetext={byTasks ? `${progressText} (${percent}%)` : progressText}
                >
                  <div className="h-full rounded-full bg-emerald-500" style={{ width: `${percent}%` }} />
                </div>
              ) : null}
              {byTasks && (lateCount > 0 || partsTotal > 0) ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  {lateCount > 0 ? (
                    <span className="font-medium text-amber-700 dark:text-amber-400">
                      {lateCount} {lateCount === 1 ? "task is" : "tasks are"} late
                    </span>
                  ) : null}
                  {lateCount > 0 && partsTotal > 0 ? " · " : ""}
                  {partsTotal > 0 ? `${partsDone} of ${partsTotal} parts approved` : ""}
                </p>
              ) : null}
            </>
          )}
        </Card>

        <Card
          title="Next meeting"
          labelId="pm-next-meeting"
          action={
            <Button type="button" variant="ghost" size="sm" className="rounded-full" onClick={onOpenMeetings}>
              All meetings
            </Button>
          }
        >
          {meetingsLoading ? (
            <p className="text-sm text-muted-foreground">Loading meetings...</p>
          ) : nextMeeting ? (
            <div className="space-y-1">
              <p className="flex items-center gap-2 text-sm font-medium text-foreground">
                <CalendarClock className="size-4 text-muted-foreground" aria-hidden="true" />
                {formatDayTimeIST(nextMeeting.startsAt)}
              </p>
              <p className="text-sm text-muted-foreground break-words">{nextMeeting.title}</p>
              <p className="text-xs text-muted-foreground">With: {describeAudience(nextMeeting.participantScope)}</p>
              {meetingLink ? (
                <Button asChild variant="outline" size="sm" className="mt-2 rounded-full">
                  <a href={meetingLink} target="_blank" rel="noopener noreferrer">
                    Join
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                  </a>
                </Button>
              ) : null}
            </div>
          ) : (
            <div>
              <p className="text-sm text-muted-foreground">No meeting planned.</p>
              <Button type="button" variant="outline" size="sm" className="mt-2 rounded-full" onClick={onSchedule}>
                Plan a meeting
              </Button>
            </div>
          )}
        </Card>

        <RecentMessages messages={messages} loading={messagesLoading} onOpen={onOpenMessages} />
      </div>
    </div>
  );
}

ProjectOverviewPanel.propTypes = {
  clientName: PropTypes.string,
  clientCompany: PropTypes.string,
  clientAvatar: PropTypes.string,
  onClientProfile: PropTypes.func.isRequired,
  clientPageHref: PropTypes.string,
  expertPageHref: PropTypes.string,
  expert: PropTypes.shape({
    freelancerName: PropTypes.string,
    avatar: PropTypes.string,
    rating: PropTypes.number,
    reviewsCount: PropTypes.number,
    skills: PropTypes.array,
  }),
  expertHistory: PropTypes.arrayOf(PropTypes.object),
  onExpertProfile: PropTypes.func.isRequired,
  onChangeExpert: PropTypes.func.isRequired,
  onInviteExpert: PropTypes.func.isRequired,
  expertChangeBlocked: PropTypes.string,
  requirementsText: PropTypes.string,
  onFullBrief: PropTypes.func.isRequired,
  partsDone: PropTypes.number,
  partsTotal: PropTypes.number,
  tasks: PropTypes.shape({ total: PropTypes.number, done: PropTypes.number, late: PropTypes.number }),
  progressPercent: PropTypes.number,
  progressLoading: PropTypes.bool,
  onOpenWorkPlan: PropTypes.func.isRequired,
  nextMeeting: PropTypes.object,
  meetingsLoading: PropTypes.bool,
  onOpenMeetings: PropTypes.func.isRequired,
  onSchedule: PropTypes.func.isRequired,
  messages: PropTypes.arrayOf(PropTypes.object),
  messagesLoading: PropTypes.bool,
  onOpenMessages: PropTypes.func.isRequired,
};

export default ProjectOverviewPanel;
