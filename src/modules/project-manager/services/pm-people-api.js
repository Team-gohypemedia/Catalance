// The expert and client pages of the PM portal (round 3, agent G): API calls and plain words.
// The helpers are pure and import nothing with an alias, so node:test covers them
// (src/shared/lib/__tests__/pm-people-api.test.mjs).
//
// GET /pm/experts/:id/work  -> { expert, projects, lateTasks, avgReplyHours, load }
// GET /pm/experts/load?ids= -> { [expertId]: { active, limit, over } }
// GET /pm/clients/:id       -> { client, projects, pendingApprovals, payments }
// A project row: { id, title, rawStatus, health: { status, reason, waitingOn, daysWaiting, progressPercent } | null,
//                  client?: { id, name }, expert?: { id, name } | null }

import { formatDateIST, formatRupees, projectStatusInfo } from "../lib/pm-plain.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_LOAD_IDS = 100;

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
export const expertPagePath = (expertId) => `/project-manager/profile/${encodeURIComponent(cleanId(expertId))}`;
export const projectPagePath = (projectId) => `/project-manager/projects/${encodeURIComponent(cleanId(projectId))}`;

// ---------------------------------------------------------------------------------------------- words

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** "Usually replies in about 5 hours"; null (fewer than 3 replies) says so plainly. */
export const replyTimeText = (hours) => {
  if (hours === null || hours === undefined || hours === "") return "Not enough replies in the last 60 days to tell yet";
  const value = Number(hours);
  if (!Number.isFinite(value) || value < 0) return "Not enough replies in the last 60 days to tell yet";
  if (value < 1) return "Usually replies in under an hour";
  if (value < 23.5) {
    const rounded = Math.round(value);
    return `Usually replies in about ${rounded === 1 ? "an hour" : `${rounded} hours`}`;
  }
  const days = Math.round(value / 24);
  return `Usually replies in about ${days <= 1 ? "a day" : `${days} days`}`;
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

/** Tailwind classes for a small pill of each tone (load badge, project status). */
export const TONE_PILL_CLASS = Object.freeze({
  green: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200",
  blue: "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200",
  amber: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200",
  red: "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200",
  grey: "border-border bg-muted text-foreground",
});
