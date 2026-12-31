// Pure helpers for the human Project Manager portal pages (Overview, Projects, Chat, Appointments).
// No React and no network here, so node:test can cover them (see __tests__/pm-workspace.test.mjs).

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const CLOSED_MEETING_STATUSES = new Set(["CANCELLED", "REJECTED"]);
const INACTIVE_PROJECT_STATUSES = new Set(["COMPLETED", "PAUSED"]);

const upper = (value) => String(value || "").trim().toUpperCase();

const toTime = (value) => {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  if (value === null || value === undefined || value === "") return NaN;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : NaN;
};

// ---------------------------------------------------------------------------------------------
// Search

/** True when every word of the query appears in one of the fields (case does not matter). */
export const matchesSearch = (fields, query) => {
  const words = String(query || "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return true;
  const haystack = (Array.isArray(fields) ? fields : [fields])
    .map((field) => String(field ?? ""))
    .join(" ")
    .toLowerCase();
  return words.every((word) => haystack.includes(word));
};

/** Project rows ({ title, clientName, freelancerName }) that match the search box. */
export const filterProjectRows = (rows, query) =>
  (Array.isArray(rows) ? rows : []).filter((row) =>
    matchesSearch([row?.title, row?.clientName, row?.freelancerName], query)
  );

export const SYNC_FILTER_DAYS = Object.freeze({ LAST_7_DAYS: 7, LAST_30_DAYS: 30 });

/** "Last sync" filter: ALL keeps everything, LAST_7_DAYS / LAST_30_DAYS keep recent dates only. */
export const matchesSyncFilter = (dateValue, filter, now = Date.now()) => {
  const days = SYNC_FILTER_DAYS[filter];
  if (!days) return true;
  const time = toTime(dateValue);
  if (!Number.isFinite(time)) return false;
  return time >= toTime(now) - days * DAY_MS;
};

// ---------------------------------------------------------------------------------------------
// Meetings

export const isMeetingClosed = (meeting) => CLOSED_MEETING_STATUSES.has(upper(meeting?.status));

/**
 * True when the meeting is not cancelled or rejected and either starts within the next `hours`
 * hours or is running right now.
 */
export const isMeetingWithinNextHours = (meeting, { now = Date.now(), hours = 24 } = {}) => {
  if (!meeting || isMeetingClosed(meeting)) return false;
  const start = toTime(meeting.startsAt);
  if (!Number.isFinite(start)) return false;
  const nowTime = toTime(now);
  if (start > nowTime + hours * HOUR_MS) return false;
  if (start >= nowTime) return true;
  const end = toTime(meeting.endsAt);
  return Number.isFinite(end) && end > nowTime;
};

export const countMeetingsWithinNextHours = (meetings, options) =>
  (Array.isArray(meetings) ? meetings : []).filter((meeting) =>
    isMeetingWithinNextHours(meeting, options)
  ).length;

/** Meetings that have not ended yet (running or upcoming), cancelled and rejected ones left out. */
export const isMeetingNotEnded = (meeting, now = Date.now()) => {
  if (!meeting || isMeetingClosed(meeting)) return false;
  const nowTime = toTime(now);
  const end = toTime(meeting.endsAt);
  if (Number.isFinite(end)) return end > nowTime;
  const start = toTime(meeting.startsAt);
  return Number.isFinite(start) && start >= nowTime;
};

/** Local calendar day as "YYYY-MM-DD", or "" for a bad date. */
export const toLocalDayKey = (value) => {
  const time = toTime(value);
  if (!Number.isFinite(time)) return "";
  const date = new Date(time);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
};

/** Meetings that start on the given local day. */
export const filterMeetingsByDay = (meetings, day) => {
  const key = toLocalDayKey(day);
  if (!key) return Array.isArray(meetings) ? [...meetings] : [];
  return (Array.isArray(meetings) ? meetings : []).filter(
    (meeting) => toLocalDayKey(meeting?.startsAt) === key
  );
};

/** Set of local day keys that have at least one meeting that is not cancelled or rejected. */
export const collectMeetingDayKeys = (meetings) => {
  const keys = new Set();
  (Array.isArray(meetings) ? meetings : []).forEach((meeting) => {
    if (isMeetingClosed(meeting)) return;
    const key = toLocalDayKey(meeting?.startsAt);
    if (key) keys.add(key);
  });
  return keys;
};

/**
 * Start and end as ISO strings for a local day ("YYYY-MM-DD") and whole hours. The backend stores
 * meetings by whole hours, so the pickers only offer whole hours. Returns null when the input is bad.
 */
export const buildHourWindow = (dayKey, startHour, endHour) => {
  const match = String(dayKey || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const start = Number(startHour);
  const end = Number(endHour);
  if (!match || !Number.isInteger(start) || !Number.isInteger(end)) return null;
  if (start < 0 || end > 24 || end <= start) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const startsAt = new Date(year, month, day, start, 0, 0, 0);
  const endsAt = new Date(year, month, day, end, 0, 0, 0);
  if (!Number.isFinite(startsAt.getTime()) || !Number.isFinite(endsAt.getTime())) return null;
  return { startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() };
};

/** The day key and whole hours of a meeting or a suggested slot, for filling the pickers. */
export const toHourWindowParts = (slot) => {
  const start = toTime(slot?.startsAt);
  if (!Number.isFinite(start)) return null;
  const startDate = new Date(start);
  const end = toTime(slot?.endsAt);
  let endHour = startDate.getHours() + 1;
  if (Number.isFinite(end) && end > start) {
    const endDate = new Date(end);
    const sameDay = toLocalDayKey(endDate) === toLocalDayKey(startDate);
    endHour = sameDay
      ? endDate.getHours() + (endDate.getMinutes() > 0 ? 1 : 0)
      : 24;
  }
  return {
    dayKey: toLocalDayKey(startDate),
    startHour: startDate.getHours(),
    endHour: Math.min(24, Math.max(startDate.getHours() + 1, endHour)),
  };
};

/** A link someone can type in: http or https only. */
export const isHttpUrl = (value) => {
  const text = String(value || "").trim();
  if (!text) return false;
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
};

/**
 * True for a meeting link worth a Join button. Older meetings carry links the server made up:
 * "https://meet.google.com/new" opens an empty new room, "https://zoom.us/j/<timestamp>" is not
 * a real room, and "internal://..." is not a web link at all.
 */
export const isUsableMeetingLink = (link) => {
  if (!isHttpUrl(link)) return false;
  const url = new URL(String(link).trim());
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const path = url.pathname.replace(/\/+$/, "");
  if (host === "meet.google.com" && (path === "" || path === "/new")) return false;
  if ((host === "zoom.us" || host.endsWith(".zoom.us")) && /^\/j\/\d{13,}$/.test(path)) return false;
  return true;
};

/**
 * The conflicts and suggested slots of a 409 answer. The server may put them at the top level
 * ({ error, conflicts, suggestedSlots }), under details, or under data.
 */
export const readMeetingConflicts = (payload) => {
  const source = payload && typeof payload === "object" ? payload : {};
  const nested = [source, source.details, source.data].filter(
    (entry) => entry && typeof entry === "object"
  );
  const pick = (key) => nested.map((entry) => entry[key]).find(Array.isArray) || [];
  const message =
    (typeof source.error === "string" && source.error) ||
    (typeof source.message === "string" && source.message) ||
    "";
  return {
    message,
    conflicts: pick("conflicts"),
    suggestedSlots: pick("suggestedSlots").filter((slot) => Number.isFinite(toTime(slot?.startsAt))),
  };
};

// ---------------------------------------------------------------------------------------------
// Chat list (GET /pm/conversations rows)

export const isActiveProjectStatus = (status) => !INACTIVE_PROJECT_STATUSES.has(upper(status));

const asPerson = (person, fallbackId = null) => {
  if (!person && !fallbackId) return null;
  return {
    id: person?.id ? String(person.id) : fallbackId ? String(fallbackId) : null,
    fullName: String(person?.fullName || person?.name || "").trim(),
    avatar: person?.avatar || null,
  };
};

/** One chat row in the shape of GET /pm/conversations, with safe defaults. */
export const normalizeConversation = (row) => ({
  projectId: String(row?.projectId || row?.id || ""),
  title: String(row?.title || row?.projectName || "Project").trim() || "Project",
  status: String(row?.status || ""),
  client: asPerson(row?.client),
  freelancer: asPerson(row?.freelancer),
  lastMessage:
    row?.lastMessage && typeof row.lastMessage === "object"
      ? {
          content: String(row.lastMessage.content || ""),
          senderRole: String(row.lastMessage.senderRole || ""),
          createdAt: row.lastMessage.createdAt || null,
        }
      : null,
  unreadCount: Math.max(0, Number(row?.unreadCount) || 0),
  updatedAt: row?.updatedAt || null,
});

/**
 * A chat row built from a GET /pm/projects project, used only while /pm/conversations is not live.
 * It has no last message and no unread count.
 */
export const conversationFromProject = (project) => {
  const proposals = Array.isArray(project?.proposals) ? project.proposals : [];
  const proposal =
    proposals.find((entry) => upper(entry?.status) === "ACCEPTED") ||
    proposals.find((entry) => upper(entry?.status) === "REPLACED") ||
    proposals[0] ||
    null;
  const freelancerId = proposal?.freelancerId || proposal?.freelancer?.id || null;
  return normalizeConversation({
    projectId: project?.id,
    title: project?.title,
    status: project?.status,
    client: project?.owner
      ? { id: project?.ownerId || project.owner.id, fullName: project.owner.fullName, avatar: project.owner.avatar }
      : null,
    freelancer: proposal?.freelancer || freelancerId ? { ...(proposal?.freelancer || {}), id: freelancerId } : null,
    lastMessage: null,
    unreadCount: 0,
    updatedAt: project?.updatedAt || project?.createdAt || null,
  });
};

/** Chat rows for the list: optional Active filter, optional expert, then the search box. */
export const filterConversations = (rows, { query = "", freelancerId = "", activeOnly = false } = {}) =>
  (Array.isArray(rows) ? rows : []).filter((row) => {
    if (activeOnly && !isActiveProjectStatus(row?.status)) return false;
    if (freelancerId && String(row?.freelancer?.id || "") !== String(freelancerId)) return false;
    return matchesSearch([row?.title, row?.client?.fullName, row?.freelancer?.fullName], query);
  });
