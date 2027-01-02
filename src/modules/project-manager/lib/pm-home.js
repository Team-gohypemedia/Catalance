// Words and rules for the PM Home page (DashboardPage).
// - The home list (GET /pm/home): status chips, the four counts, the line texts and the empty states.
// - The meetings strip and the old summary (GET /pm/dashboard/summary): meetings and "Needs you now".
// Pure, so node:test covers it (src/shared/lib/__tests__/pm-home.test.mjs).

import { formatDateIST } from "./pm-plain.js";
import { expertLoadInfo } from "../services/pm-people-api.js"; // round 7 (S1): the limit the admin sets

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

// ---------------------------------------------------------------------------------------------
// The home list: GET /pm/home → { counts, rows, filters, viewer }. Each row is
// { projectId, title, rawStatus, client, expert, manager: { id, name, mode }, health, unreadMessages }.

export const HEALTH_STATUSES = ["STUCK", "LATE", "ON_TRACK", "PAUSED", "FINISHED"];

const CHIPS = {
  STUCK: { label: "Stuck", tone: "red" },
  LATE: { label: "Late", tone: "amber" },
  ON_TRACK: { label: "On track", tone: "green" },
  PAUSED: { label: "Paused", tone: "grey" },
  FINISHED: { label: "Finished", tone: "grey" },
};

/** The chip for health.status: red Stuck, amber Late, green On track, grey Paused or Finished. */
export const healthChip = (status) => CHIPS[upper(status)] || { label: "Not known", tone: "grey" };

/**
 * The four counts at the top, in order. `key` is the field in counts (`oldKey` an older server's name for it),
 * `status` the filter it sets. round 7 (S1): the fourth counts projects with an open AI decision, the same
 * number as the AI page and the Projects list (src/shared/lib/project-attention.js).
 */
export const HOME_COUNT_CARDS = [
  { status: "STUCK", key: "stuck", label: "Stuck", tone: "red" },
  { status: "LATE", key: "late", label: "Late", tone: "amber" },
  { status: "ON_TRACK", key: "onTrack", label: "On track", tone: "green" },
  { status: "WAITING_FOR_ME", key: "waitingForDecision", oldKey: "waitingForMe", label: "Projects waiting for a decision", tone: "blue" },
];

const toCount = (value) => {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
};

/** The number on a count card (0 when the API left it out). */
export const countFor = (counts, status) => {
  const card = HOME_COUNT_CARDS.find((entry) => entry.status === upper(status));
  if (!card) return 0;
  const value = counts?.[card.key] ?? (card.oldKey ? counts?.[card.oldKey] : undefined);
  return toCount(value);
};

/** Clicking a count sets its filter; clicking the active one clears it (""). */
export const toggleStatusFilter = (current, clicked) => {
  const next = upper(clicked);
  return upper(current) === next ? "" : next;
};

/**
 * The rows a status filter shows, in the API's order (stuck first, then the longest wait).
 * Health statuses filter here, so a click needs no reload. WAITING_FOR_ME is filtered by the
 * server (?status=WAITING_FOR_ME), so its rows come back as they are.
 */
export const filterRowsByStatus = (rows, status) => {
  const list = Array.isArray(rows) ? rows.filter(Boolean) : [];
  const wanted = upper(status);
  if (!HEALTH_STATUSES.includes(wanted)) return list;
  return list.filter((row) => upper(row?.health?.status) === wanted);
};

/** "12 of 24" tasks done; "No tasks yet" when the project has none. */
export const tasksDoneText = (tasks) => {
  const total = toCount(tasks?.total);
  if (total === 0) return "No tasks yet";
  return `${Math.min(toCount(tasks?.done), total)} of ${total}`;
};

const WAITING_ON = { CLIENT: "Client", EXPERT: "Expert", PM: "Project manager" };

const isWaiting = (health) => Boolean(WAITING_ON[upper(health?.waitingOn)]);

/** Who the project waits on: "Client", "Expert", "Project manager" ("You" when the viewer is its PM), else "Nobody". */
export const waitingOnText = (health, { viewerIsPm = false } = {}) => {
  const key = upper(health?.waitingOn);
  if (key === "PM" && viewerIsPm) return "You";
  return WAITING_ON[key] || "Nobody";
};

/** "3 days", "1 day", "Less than a day"; "Not waiting" when the project waits on nobody. */
export const daysWaitingText = (health) => {
  if (!isWaiting(health)) return "Not waiting";
  const days = toCount(health?.daysWaiting);
  return days < 1 ? "Less than a day" : plural(days, "day", "days");
};

/** The end date in India time ("30 Dec 2026"), or "No end date". */
export const endDateText = (value) => formatDateIST(value) || "No end date";

const sameId = (left, right) =>
  left !== null && left !== undefined && left !== "" && String(left) === String(right ?? "");

/** True when the viewer is the human PM on the row (row.manager, else health.managedBy). */
export const isViewerPm = (row, viewerId) =>
  sameId(row?.manager?.id ?? row?.health?.managedBy?.pmId, viewerId);

/** Who manages the project: "AI", a name, "Asha Rao (you)" when it is the viewer, or "No PM yet". */
export const managedByText = (row, viewerId) => {
  const manager = row?.manager || {};
  const managedBy = row?.health?.managedBy || {};
  if (upper(manager.mode || managedBy.mode) === "AI") return "AI";
  const name = String(manager.name || managedBy.pmName || "").trim();
  const you = isViewerPm(row, viewerId);
  if (!name) return you ? "You" : "No PM yet";
  return you ? `${name} (you)` : name;
};

/**
 * round 7 (S1): the warning chip when the project's expert is at or over the limit the admin sets
 * (Admin → Freelancer Limits, else the default; backend lib/expert-load.js): { text, tone, help }, or null.
 * "Expert has 6 active projects (limit 5)". Only a warning: nothing is blocked.
 */
export const expertLoadWarning = (load) => {
  const info = expertLoadInfo(load);
  if (!info?.warning) return null;
  return {
    text: `Expert has ${plural(info.active, "active project", "active projects")}${info.limit !== null ? ` (limit ${info.limit})` : ""}`,
    tone: info.tone,
    help:
      info.tone === "red"
        ? "The expert runs more projects than the limit the admin set. Check they have time for this one."
        : "The expert is at the limit of active projects the admin set. Check they have time for this one.",
  };
};

/** "3 unread messages", or "" when there are none. */
export const unreadText = (count) => {
  const unread = toCount(count);
  return unread ? plural(unread, "unread message", "unread messages") : "";
};

/** Everything one line of the home list shows, as plain text. */
export const homeRowView = (row, viewerId) => {
  const health = row?.health || {};
  const viewerIsPm = isViewerPm(row, viewerId);
  return {
    id: String(row?.projectId ?? ""),
    title: String(row?.title || "").trim() || "Untitled project",
    status: upper(health.status),
    chip: healthChip(health.status),
    reason: String(health.reason || "").trim(),
    client: String(row?.client?.name || "").trim() || "Not known",
    expert: String(row?.expert?.name || "").trim() || "No expert yet",
    hasExpert: Boolean(String(row?.expert?.name || "").trim()),
    waitingOn: waitingOnText(health, { viewerIsPm }),
    daysWaiting: daysWaitingText(health),
    waiting: isWaiting(health),
    tasksDone: tasksDoneText(health.tasks),
    lateTasks: toCount(health?.tasks?.late),
    endDate: endDateText(health.endDate),
    managedBy: managedByText(row, viewerId),
    managerId: row?.manager?.id ?? health?.managedBy?.pmId ?? null,
    unread: unreadText(row?.unreadMessages),
    expertLoad: expertLoadWarning(row?.expertLoad), // round 7 (S1)
  };
};

const projectsAre = (count) => `${plural(count, "project is", "projects are")}`;

/** "Nothing is stuck. 12 projects are on track." when nothing is stuck, else "". */
export const allClearText = (counts) => {
  const total = toCount(counts?.total);
  if (!total || toCount(counts?.stuck) > 0) return "";
  const onTrack = toCount(counts?.onTrack);
  return onTrack ? `Nothing is stuck. ${projectsAre(onTrack)} on track.` : "Nothing is stuck.";
};

/**
 * What to say when the list is empty: { title, text, action }.
 * action: "create" (no projects at all), "clear" (filters hide everything) or "show-all" (a count filter).
 */
export const homeEmptyState = ({ counts, status, hasOtherFilters = false } = {}) => {
  const total = toCount(counts?.total);
  const onTrack = toCount(counts?.onTrack);
  const onTrackLine = onTrack ? `${projectsAre(onTrack)} on track.` : "";
  const wanted = upper(status);

  if (hasOtherFilters) {
    return {
      title: "No projects match these filters",
      text: "Try another client, expert or search, or clear the filters.",
      action: "clear",
    };
  }
  if (!wanted && total === 0) {
    return {
      title: "No projects yet",
      text: "When a project is given to you, or you create one, it shows up here.",
      action: "create",
    };
  }
  if (wanted === "STUCK") {
    return { title: "Nothing is stuck.", text: onTrackLine || "No one has kept a project waiting for 2 days.", action: "show-all" };
  }
  if (wanted === "LATE") {
    return { title: "Nothing is late.", text: onTrackLine || "No open task is past its due date.", action: "show-all" };
  }
  if (wanted === "ON_TRACK") {
    return { title: "No project is on track right now.", text: "Look at the stuck and late projects first.", action: "show-all" };
  }
  if (wanted === "WAITING_FOR_ME") {
    return { title: "No project is waiting for a decision.", text: onTrackLine, action: "show-all" };
  }
  return { title: "No projects to show", text: "", action: wanted ? "show-all" : "" };
};
