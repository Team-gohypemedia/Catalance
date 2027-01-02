// The expert and client pages of the PM portal (round 3, agent G; round 7, S3): API calls and plain words.
// The helpers are pure and import nothing with an alias, so node:test covers them
// (src/shared/lib/__tests__/pm-people-api.test.mjs).
//
// GET /pm/experts/:id/work  -> { expert, projects, lateTasks, avgReplyHours, replyCount, replyWindowDays, load }
// GET /pm/experts/load?ids= -> { [expertId]: { active, limit, over } }
// GET /pm/clients/:id       -> { client, projects, pendingApprovals, payments }
// A project row: { id, title, rawStatus, part?: { number, total, name, allDone } | null,
//                  health: { status, reason, waitingOn, daysWaiting, progressPercent, tasks, endDate, managedBy } | null,
//                  client?: { id, name }, expert?: { id, name } | null }

import { formatDateIST, formatRupees, projectStatusInfo } from "../lib/pm-plain.js";
// round 7 (S3): the same words as the Home line and the project page for "managed by" and tasks done.
import { managedByText } from "../lib/pm-home.js";
import { tasksDoneText } from "./pm-project-health-api.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_LOAD_IDS = 100;
// round 7 (S3): the server's window for the reply time (pm-people.controller.js REPLY_WINDOW_DAYS).
export const REPLY_WINDOW_DAYS = 30;

const send = async (authFetch, path) => {
  const response = await authFetch(path);
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(
      (typeof payload?.message === "string" && payload.message) ||
        (typeof payload?.error === "string" && payload.error) ||
        "Request failed"
    );
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload?.data ?? null;
};

const cleanId = (value) => String(value ?? "").trim();

export const pmPeopleApi = {
  /** One expert's work on the projects the viewer may see. */
  getExpertWork(authFetch, expertId) {
    return send(authFetch, `/pm/experts/${encodeURIComponent(cleanId(expertId))}/work`);
  },

  /** One client's projects, what waits on them and their payments. */
  getClient(authFetch, clientId) {
    return send(authFetch, `/pm/clients/${encodeURIComponent(cleanId(clientId))}`);
  },

  /** { [expertId]: { active, limit, over } } for up to 100 experts; {} for none. */
  async getExpertLoads(authFetch, expertIds) {
    const ids = Array.from(new Set((Array.isArray(expertIds) ? expertIds : []).map(cleanId).filter(Boolean))).slice(
      0,
      MAX_LOAD_IDS
    );
    if (!ids.length) return {};
    const data = await send(authFetch, `/pm/experts/load?ids=${encodeURIComponent(ids.join(","))}`);
    return data && typeof data === "object" ? data : {};
  },
};

// ---------------------------------------------------------------------------------------------- links

export const clientPagePath = (clientId) => `/project-manager/clients/${encodeURIComponent(cleanId(clientId))}`;
// round 7 (S3): the expert's page (projects, late tasks, reply time, load); their full profile is apart.
export const expertPagePath = (expertId) => `/project-manager/experts/${encodeURIComponent(cleanId(expertId))}`;
export const expertProfilePath = (expertId) => `/project-manager/profile/${encodeURIComponent(cleanId(expertId))}`;
export const projectPagePath = (projectId) => `/project-manager/projects/${encodeURIComponent(cleanId(projectId))}`;

/**
 * round 7 (S3): the client's and the expert's pages for a project line ({ client: { id }, expert: { id } }),
 * or null when the person is not known. Home, the side panel and the project page link names with it.
 */
export const peopleLinksOf = (row) => {
  const clientId = cleanId(row?.client?.id);
  const expertId = cleanId(row?.expert?.id);
  return {
    client: clientId ? clientPagePath(clientId) : null,
    expert: expertId ? expertPagePath(expertId) : null,
  };
};

// ---------------------------------------------------------------------------------------------- words

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** "Usually replies in about 5 hours"; null (fewer than 3 replies) says so plainly. */
export const replyTimeText = (hours, days = REPLY_WINDOW_DAYS) => {
  const window = Number.isFinite(Number(days)) && Number(days) > 0 ? Math.round(Number(days)) : REPLY_WINDOW_DAYS;
  const notEnough = `Not enough replies in the last ${window} days to tell yet`;
  if (hours === null || hours === undefined || hours === "") return notEnough;
  const value = Number(hours);
  if (!Number.isFinite(value) || value < 0) return notEnough;
  if (value < 1) return "Usually replies in under an hour";
  if (value < 23.5) {
    const rounded = Math.round(value);
    return `Usually replies in about ${rounded === 1 ? "an hour" : `${rounded} hours`}`;
  }
  const days24 = Math.round(value / 24);
  return `Usually replies in about ${days24 <= 1 ? "a day" : `${days24} days`}`;
};

/** round 7 (S3): "From 4 replies to the client or project manager in the last 30 days"; "" with none. */
export const replyBasisText = (replies, days = REPLY_WINDOW_DAYS) => {
  const count = Math.max(0, Math.floor(Number(replies) || 0));
  if (!count) return "";
  const window = Number.isFinite(Number(days)) && Number(days) > 0 ? Math.round(Number(days)) : REPLY_WINDOW_DAYS;
  return `From ${plural(count, "reply", "replies")} to the client or project manager in the last ${window} days`;
};

/**
 * The expert's load in words: { text: "Has 6 active projects (limit 5)", tone, warning, active, limit, help }.
 * tone: red when over the limit, amber at it, grey under it. Only a warning: inviting is never blocked.
 * null when there is no load to show.
 */
export const expertLoadInfo = (load) => {
  if (!load || typeof load !== "object") return null;
  const active = Number(load.active);
  if (!Number.isFinite(active) || active < 0) return null;
  const rawLimit = Number(load.limit);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : null;
  const over = limit !== null ? active > limit : load.over === true;
  const atLimit = limit !== null && active === limit;
  const tone = over ? "red" : atLimit ? "amber" : "grey";
  const text = `Has ${plural(active, "active project")}${limit !== null ? ` (limit ${limit})` : ""}`;
  const help = over
    ? "More active projects than the limit. You can still invite them, but check they have time first."
    : atLimit
      ? "At the limit of active projects. You can still invite them, but check they have time first."
      : "";
  return { text, tone, warning: over || atLimit, active, limit, help };
};

const HEALTH_WORDS = Object.freeze({
  STUCK: { label: "Stuck", tone: "red" },
  LATE: { label: "Running late", tone: "amber" },
  ON_TRACK: { label: "On track", tone: "green" },
  PAUSED: { label: "Paused", tone: "grey" },
  FINISHED: { label: "Finished", tone: "green" },
});

/** { label, tone } for a project row: its health status, else the plain words for its raw status. */
export const projectHealthInfo = (row) => {
  const words = HEALTH_WORDS[String(row?.health?.status || "").toUpperCase()];
  if (words) return { ...words };
  const fallback = projectStatusInfo(row?.rawStatus);
  return { label: fallback.label, tone: fallback.tone };
};

const PARTY_WORDS = Object.freeze({ CLIENT: "the client", EXPERT: "the expert", PM: "the project manager" });

/** "Waiting on the client for 3 days"; "" when it waits on nobody. */
export const waitingOnText = (health) => {
  const party = PARTY_WORDS[String(health?.waitingOn || "").toUpperCase()];
  if (!party) return "";
  const days = Math.floor(Number(health?.daysWaiting) || 0);
  return days > 0 ? `Waiting on ${party} for ${plural(days, "day")}` : `Waiting on ${party}`;
};

/** "Due 28 Dec 2026, 3 days late"; "Late" alone when the date is unknown. */
export const lateTaskText = (dueDate, now = Date.now()) => {
  const due = new Date(dueDate ?? NaN).getTime();
  const nowTime = new Date(now).getTime();
  if (!Number.isFinite(due)) return "Late";
  const days = Number.isFinite(nowTime) ? Math.floor((nowTime - due) / DAY_MS) : 0;
  const day = formatDateIST(due);
  return days >= 1 ? `Due ${day}, ${plural(days, "day")} late` : `Due ${day}, late`;
};

/** "₹40,000 + ₹7,200 GST": the amount before GST, the GST beside it. */
export const amountWithGstText = (amount, gst) => `${formatRupees(amount)} + ${formatRupees(gst)} GST`;

/** "Waiting since 28 Dec 2026"; "" when the start is unknown. */
export const waitingSinceText = (since) => {
  const day = formatDateIST(since);
  return day ? `Waiting since ${day}` : "";
};

// ---------------------------------------------------------------------------------------------- round 7 (S3)

/** "web_development" → "Web development"; a name already in words stays as it is. */
export const serviceLabel = (value) => {
  const text = String(value ?? "").trim();
  if (!text) return "";
  if (/[A-Z ]/.test(text) && !/[_-]/.test(text)) return text;
  const words = text
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/\b(seo|gmb|ui|ux|crm|erp|cgi|vfx|3d|saas|smm)\b/g, (word) => word.toUpperCase());
  return words ? words[0].toUpperCase() + words.slice(1) : "";
};

/** "Web development · SEO", or "" when the expert lists no service. */
export const servicesText = (services) =>
  (Array.isArray(services) ? services : []).map(serviceLabel).filter(Boolean).join(" · ");

/** "Part 2 of 4: Build"; "All 4 parts done"; "Finished" for a finished project; "No work plan yet". */
export const partText = (part, health = null) => {
  if (String(health?.status || "").toUpperCase() === "FINISHED") return "Finished";
  const total = Math.floor(Number(part?.total) || 0);
  const number = Math.floor(Number(part?.number) || 0);
  if (!part || total < 1 || number < 1) return "No work plan yet";
  if (part.allDone) return total === 1 ? "The only part is done" : `All ${total} parts done`;
  const name = String(part.name || "").trim();
  return `Part ${number} of ${total}${name ? `: ${name}` : ""}`;
};

/**
 * One project line of the expert or client page in words: the same status, tasks done, end date and
 * "managed by" as the Home line. → { id, title, status: { label, tone }, reason, waiting, tasksDone, part,
 * endDate, managedBy, client, expert }
 */
export const peopleProjectRowView = (row, viewerId = null) => {
  const health = row?.health || null;
  return {
    id: cleanId(row?.id),
    title: String(row?.title || "").trim() || "Project",
    status: projectHealthInfo(row),
    reason: String(health?.reason || "").trim(),
    waiting: waitingOnText(health),
    tasksDone: health?.tasks ? tasksDoneText(health.tasks) : "",
    part: partText(row?.part, health),
    endDate: formatDateIST(health?.endDate) || "No end date",
    managedBy: health?.managedBy ? managedByText({ health: { managedBy: health.managedBy } }, viewerId) : "Not known",
    client: row?.client?.id ? { id: cleanId(row.client.id), name: String(row.client.name || "").trim() || "Client" } : null,
    expert: row?.expert?.id ? { id: cleanId(row.expert.id), name: String(row.expert.name || "").trim() || "Expert" } : null,
  };
};

/**
 * A payment due now and its link, the Payments card words:
 * { status: "Link sent, waiting for the client" | "Due now, no link sent yet", url, sent }.
 */
export const duePaymentLinkInfo = (item, isSafeUrl = (url) => url) => {
  const link = item?.link || null;
  const url = link?.url ? isSafeUrl(String(link.url)) || "" : "";
  if (!link) return { status: "Due now, no link sent yet", url: "", sent: "" };
  const day = formatDateIST(link.sentAt);
  return { status: "Link sent, waiting for the client", url, sent: day ? `Link sent ${day}` : "" };
};

/** "Due after part 2 is done"; "" when the plan does not say. */
export const nextPaymentWhenText = (item) => {
  const parts = Math.floor(Number(item?.afterParts) || 0);
  return parts > 0 ? `Due after part ${parts} is done` : "";
};

/** Tailwind classes for a small pill of each tone (load badge, project status). */
export const TONE_PILL_CLASS = Object.freeze({
  green: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200",
  blue: "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200",
  amber: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200",
  red: "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200",
  grey: "border-border bg-muted text-foreground",
});
