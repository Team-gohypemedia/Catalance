// What the PM Home page (DashboardPage) asks the PM to do, built only from what
// GET /pm/dashboard/summary already sends: { stats, projects, upcomingMeetings }.
// Pure, so node:test covers it (src/shared/lib/__tests__/pm-home.test.mjs).

const MINUTE_MS = 60 * 1000;
const SOON_MS = 30 * MINUTE_MS;

const upper = (value) => String(value ?? "").trim().toUpperCase();

const toTime = (value) => {
  if (value === null || value === undefined || value === "") return NaN;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(time) ? time : NaN;
};

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/** True when the dashboard card says the project has no expert ("Unassigned" or empty). */
export const hasNoExpert = (project) => {
  const name = String(project?.assignedFreelancer ?? "").trim();
  return !name || name.toLowerCase() === "unassigned";
};

/** True when an issue (dispute) is open on the dashboard card. */
export const hasOpenIssue = (project) =>
  Boolean(project?.hasIssue) || upper(project?.status).replace(/\s+/g, "_") === "ISSUE_RAISED";

const isClosedMeeting = (meeting) => ["CANCELLED", "REJECTED"].includes(upper(meeting?.status));

/** Meetings that have not ended, soonest first. Cancelled and rejected ones are left out. */
export const comingUpMeetings = (meetings, now = Date.now()) => {
  const nowTime = toTime(now);
  return (Array.isArray(meetings) ? meetings : [])
    .filter((meeting) => {
      if (!meeting || isClosedMeeting(meeting)) return false;
      const start = toTime(meeting.startsAt);
      const end = toTime(meeting.endsAt);
      if (Number.isFinite(end)) return end > nowTime;
      return Number.isFinite(start) && start >= nowTime;
    })
    .sort((left, right) => toTime(left.startsAt) - toTime(right.startsAt));
};

/** A meeting someone booked that waits for the PM's yes or no (status PENDING). */
export const isMeetingRequest = (meeting) => upper(meeting?.status) === "PENDING";

const startsSoon = (meeting, nowTime) => {
  const start = toTime(meeting?.startsAt);
  return Number.isFinite(start) && start - nowTime <= SOON_MS && !isMeetingRequest(meeting);
};

/**
 * The "Needs you now" rows: [{ id, tone, text, action, to }], most urgent first.
 * - an open issue on a project → Open dispute
 * - a confirmed meeting starting within 30 minutes (or running) → Open project
 * - meeting requests waiting for an answer → Review
 * - a project with no expert → Find an expert
 * - unread messages → Open messages
 * An empty list means "All clear".
 */
export const buildNeedsYouNow = ({ stats, projects, upcomingMeetings } = {}, { now = Date.now() } = {}) => {
  const nowTime = toTime(now);
  const projectRows = Array.isArray(projects) ? projects : [];
  const meetings = comingUpMeetings(upcomingMeetings, nowTime);
  const rows = [];

  projectRows.filter(hasOpenIssue).forEach((project) => {
    rows.push({
      id: `issue-${project.id}`,
      tone: "red",
      text: `${project.projectName || "A project"}: an issue was raised`,
      action: "Open dispute",
      to: `/project-manager/disputes?projectId=${encodeURIComponent(project.id)}`,
    });
  });

  meetings
    .filter((meeting) => startsSoon(meeting, nowTime))
    .forEach((meeting) => {
      const running = toTime(meeting.startsAt) <= nowTime;
      rows.push({
        id: `soon-${meeting.id}`,
        tone: "amber",
        text: `${meeting.title || "A meeting"} ${running ? "is happening now" : "starts soon"}`,
        action: "Open project",
        to: meeting.projectId
          ? `/project-manager/projects/${encodeURIComponent(meeting.projectId)}`
          : "/project-manager/appointments?time=UPCOMING",
        meetingId: meeting.id,
      });
    });

  const requests = meetings.filter(isMeetingRequest).length;
  if (requests > 0) {
    rows.push({
      id: "meeting-requests",
      tone: "amber",
      text: `${plural(requests, "meeting request", "meeting requests")} to approve`,
      action: "Review",
      to: "/project-manager/appointments?time=UPCOMING",
    });
  }

  projectRows
    .filter((project) => !hasOpenIssue(project) && hasNoExpert(project))
    .forEach((project) => {
      rows.push({
        id: `no-expert-${project.id}`,
        tone: "amber",
        text: `${project.projectName || "A project"} has no expert yet`,
        action: "Find an expert",
        to: `/project-manager/marketplace?projectId=${encodeURIComponent(project.id)}`,
      });
    });

  const unread = Number(stats?.unreadMessages) || projectRows.reduce(
    (sum, project) => sum + (Number(project?.unreadMessages) || 0),
    0
  );
  if (unread > 0) {
    const firstUnread = projectRows.find((project) => Number(project?.unreadMessages) > 0);
    rows.push({
      id: "unread",
      tone: "blue",
      text: `${plural(unread, "unread message", "unread messages")}`,
      action: "Open messages",
      to: firstUnread
        ? `/project-manager/messages?projectId=${encodeURIComponent(firstUnread.id)}`
        : "/project-manager/messages",
    });
  }

  return rows;
};
