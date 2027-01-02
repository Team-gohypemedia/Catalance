// The shared project health and the manager history, read the same way by the PM project page and
// the AI project manager page, so both pages name the same person, the same task count, the same
// open issues, drafts and payments.
//
// GET /pm/projects/:id/health (backend/src/modules/projects/project-health.js)
//   → { data: { health, problem, decisions, recentMessages, client, expert, manager } }
// GET /pm/projects/:id/manager-history
//   → { data: [{ at, kind, from, to, by, reason }] }, newest first
// Both answer null when the server does not have the endpoint yet (404): the pages then fall back to
// their own counts. The helpers below are pure (no React, no network), so node:test covers them
// (src/shared/lib/__tests__/pm-project-health-api.test.mjs).

import { formatDateIST, formatDateTimeIST, formatRupees } from "../lib/pm-plain.js";

const asArray = (value) => (Array.isArray(value) ? value : []);
const upper = (value) => String(value ?? "").trim().toUpperCase();
const text = (value) => (typeof value === "string" ? value.trim() : "");
const count = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
};
const toNumber = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const id = (value) => encodeURIComponent(String(value ?? ""));

// ---- API ---------------------------------------------------------------------------------------------

const getJson = async (authFetch, path) => {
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
  return payload;
};

const nullOn404 = (error) => {
  if (Number(error?.status) === 404) return null;
  throw error;
};

export const pmProjectHealthApi = {
  /** → readHealthPayload(...) ({ health, problem, decisions, client, expert, manager }), or null on 404. */
  async getHealth(authFetch, projectId) {
    try {
      const payload = await getJson(authFetch, `/pm/projects/${id(projectId)}/health`);
      return readHealthPayload(payload?.data ?? payload);
    } catch (error) {
      return nullOn404(error);
    }
  },

  /** → [Entry] newest first, or null on 404. */
  async getManagerHistory(authFetch, projectId) {
    try {
      const payload = await getJson(authFetch, `/pm/projects/${id(projectId)}/manager-history`);
      const rows = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload) ? payload : [];
      return rows.filter((entry) => entry && typeof entry === "object");
    } catch (error) {
      return nullOn404(error);
    }
  },
};

// ---- health --------------------------------------------------------------------------------------------

const STATUSES = new Set(["STUCK", "LATE", "ON_TRACK", "PAUSED", "FINISHED"]);
const PARTIES = new Set(["CLIENT", "EXPERT", "PM", "NONE"]);

const readPerson = (person) => {
  if (!person || typeof person !== "object") return null;
  const name = text(person.name) || text(person.fullName);
  return { id: person.id ? String(person.id) : "", name };
};

/** The Health object with safe defaults, or null when there is none. */
export const normalizeHealth = (raw) => {
  if (!raw || typeof raw !== "object") return null;
  const status = upper(raw.status);
  const waitingOn = upper(raw.waitingOn);
  const total = count(raw.tasks?.total);
  const done = Math.min(count(raw.tasks?.done), total || Infinity);
  const percent = toNumber(raw.progressPercent);
  const disputes = count(raw.openIssues?.disputes);
  const decisions = count(raw.openIssues?.decisions);
  const issuesTotal = toNumber(raw.openIssues?.total);
  const silentParty = upper(raw.silent?.party);
  const managedMode = upper(raw.managedBy?.mode);

  return {
    status: STATUSES.has(status) ? status : "ON_TRACK",
    reason: text(raw.reason),
    waitingOn: PARTIES.has(waitingOn) ? waitingOn : "NONE",
    waitingSince: raw.waitingSince || null,
    daysWaiting: count(raw.daysWaiting),
    // round 7 (S1): the part that names who blocks; the Work plan shows the same person on it.
    currentPartId: raw.currentPartId === null || raw.currentPartId === undefined ? null : String(raw.currentPartId).trim() || null,
    tasks: { total, done, late: count(raw.tasks?.late) },
    lateTasks: asArray(raw.lateTasks)
      .filter((task) => task && typeof task === "object")
      .slice(0, 5)
      .map((task) => ({ title: text(task.title), dueDate: task.dueDate || null, role: upper(task.role) })),
    progressPercent:
      percent !== null ? Math.min(100, Math.max(0, Math.round(percent))) : total ? Math.round((done / total) * 100) : 0,
    endDate: raw.endDate || null,
    openIssues: {
      disputes,
      decisions,
      total: issuesTotal !== null && issuesTotal >= 0 ? Math.floor(issuesTotal) : disputes + decisions,
    },
    decisionsWaiting: count(raw.decisionsWaiting),
    drafts: count(raw.drafts),
    silent:
      raw.silent && raw.silent.flagged && (silentParty === "CLIENT" || silentParty === "EXPERT")
        ? { flagged: true, party: silentParty, days: count(raw.silent.days) }
        : null,
    managedBy: raw.managedBy
      ? {
          mode: managedMode === "HUMAN" ? "HUMAN" : "AI",
          pmId: raw.managedBy.pmId ? String(raw.managedBy.pmId) : "",
          pmName: text(raw.managedBy.pmName),
        }
      : null,
  };
};

/** GET /health's data → { health, problem, decisions, client, expert, manager }, or null without a health. */
export const readHealthPayload = (data) => {
  const health = normalizeHealth(data?.health);
  if (!health) return null;
  return {
    health,
    problem: text(data.problem),
    decisions: asArray(data.decisions).filter((entry) => entry && typeof entry === "object"),
    client: readPerson(data.client),
    expert: readPerson(data.expert),
    manager: readPerson(data.manager),
  };
};

export const HEALTH_STATUS_WORDS = Object.freeze({
  STUCK: { label: "Stuck", tone: "red", help: "Someone has not replied for 2 days, or an approval has waited 2 days." },
  LATE: { label: "Late", tone: "amber", help: "At least one open task is past its due date." },
  ON_TRACK: { label: "On track", tone: "green", help: "Nothing is late and nobody is holding the work up." },
  PAUSED: { label: "Paused", tone: "amber", help: "Nothing moves until the project is resumed." },
  FINISHED: { label: "Finished", tone: "green", help: "The work is done and handed over." },
});

/** Props for StatusBadge: { status, label, tone, help }. */
export const healthBadge = (health) => {
  const words = HEALTH_STATUS_WORDS[health?.status] || HEALTH_STATUS_WORDS.ON_TRACK;
  return { status: health?.status || "ON_TRACK", label: words.label, tone: words.tone, help: words.help };
};

const ROLE_WORDS = Object.freeze({ CLIENT: "client", EXPERT: "expert", PM: "project manager" });

/**
 * Who the project waits on, in words: "Rohit Bansal (client)", "the expert" when the name is not
 * known, "Nobody right now" for NONE. names: { client, expert, manager }.
 */
export const waitingOnWho = (waitingOn, names = {}) => {
  const party = upper(waitingOn);
  const role = ROLE_WORDS[party];
  if (!role) return "Nobody right now";
  const name = text(party === "CLIENT" ? names.client : party === "EXPERT" ? names.expert : names.manager);
  return name ? `${name} (${role})` : `The ${role}`;
};

export const daysText = (days) => plural(count(days), "day");

/** "For 3 days, since 28 Dec, 10:00 AM IST", "Since 31 Dec, 9:00 AM IST", or "". */
export const waitingSinceText = (health, now = Date.now()) => {
  if (!health || health.waitingOn === "NONE") return "";
  const since = health.waitingSince ? formatDateTimeIST(health.waitingSince, now) : "";
  const days = count(health.daysWaiting);
  if (days > 0) return since ? `For ${daysText(days)}, since ${since}` : `For ${daysText(days)}`;
  return since ? `Since ${since}` : "";
};

/** "No activity from the client for 7 days", or "". */
export const silentText = (health) => {
  const silent = health?.silent;
  if (!silent?.flagged) return "";
  const who = silent.party === "CLIENT" ? "the client" : "the expert";
  return silent.days > 0 ? `No activity from ${who} for ${daysText(silent.days)}` : `No activity from ${who}`;
};

/** "12 of 24 tasks done", "No tasks planned yet". */
export const tasksDoneText = (tasks) => {
  const total = count(tasks?.total);
  if (!total) return "No tasks planned yet";
  return `${Math.min(count(tasks?.done), total)} of ${total} tasks done`;
};

/** "1 dispute · 2 decisions", "No disputes or decisions open". */
export const openIssuesBreakdown = (openIssues) => {
  const disputes = count(openIssues?.disputes);
  const decisions = count(openIssues?.decisions);
  if (!disputes && !decisions) return "No disputes or decisions open";
  return [plural(disputes, "dispute"), plural(decisions, "decision")].join(" · ");
};

/** "Ends 15 Jan 2027", "" when there is no end date. */
export const endDateText = (health) => {
  const day = formatDateIST(health?.endDate);
  return day ? `Ends ${day}` : "";
};

// ---- managed by and manager history -------------------------------------------------------------------

export const AI_MANAGER_LABEL = "AI project manager";

/** "AI project manager", the person's name, or the fallback. */
export const managedByText = (managedBy, fallback = "No project manager yet") => {
  if (!managedBy) return fallback;
  if (managedBy.mode === "AI") return AI_MANAGER_LABEL;
  return text(managedBy.pmName) || fallback;
};

const nameOf = (person) => text(person?.name) || text(person?.fullName);

/**
 * One manager history entry in words.
 * → { key, who, title, when, by, reason }: who managed from then on, a one-line title, the IST
 * time, who made the change ("" when the system did) and why ("" when no reason was given).
 */
export const describeManagerEntry = (entry, now = Date.now()) => {
  const kind = upper(entry?.kind);
  const to = nameOf(entry?.to);
  const from = nameOf(entry?.from);
  const by = nameOf(entry?.by);
  let who = to || "A project manager";
  let title;
  switch (kind) {
    case "TAKEN_OVER":
      title = `${to || by || "A project manager"} took over from the AI`;
      who = to || by || "A project manager";
      break;
    case "HANDED_BACK":
      title = by ? `${by} gave the project back to the AI` : "The project went back to the AI";
      who = AI_MANAGER_LABEL;
      break;
    case "AUTO_REASSIGNED":
      title = from ? `Moved from ${from} to ${to || "another project manager"} automatically` : `Given to ${to || "a project manager"} automatically`;
      break;
    case "ASSIGNED":
    default:
      title = from ? `${to || "A project manager"} took over from ${from}` : `${to || "A project manager"} became the project manager`;
      break;
  }
  return {
    key: `${entry?.at || ""}-${kind}-${to}`,
    who,
    title,
    when: formatDateTimeIST(entry?.at, now),
    by: kind === "AUTO_REASSIGNED" ? "" : by,
    reason: text(entry?.reason),
  };
};

// ---- payments ------------------------------------------------------------------------------------------

/**
 * "₹3,600 + GST (₹4,248 in total)". With no total (or no GST) only the amount before GST:
 * "₹3,600 before GST".
 */
export const moneyWithGst = (base, total) => {
  const before = toNumber(base) || 0;
  const all = toNumber(total);
  if (all !== null && all > before) return `${formatRupees(before)} + GST (${formatRupees(all)} in total)`;
  return `${formatRupees(before)} before GST`;
};

/** The paid line both payment cards show: "Paid ₹3,600 + GST (₹4,248 in total)", "Nothing paid yet". */
export const paidText = ({ base, total } = {}) => {
  const before = toNumber(base) || 0;
  if (before <= 0) return "Nothing paid yet";
  return `Paid ${moneyWithGst(before, total)}`;
};

// ---- AI outbox and tasks --------------------------------------------------------------------------------

/**
 * The AI's messages by state. drafts: DRAFT only (wait for the PM to send). failedOrBlocked: BLOCKED
 * and FAILED (never counted as drafts). others: everything else (sent, queued, partly sent...).
 */
export const splitOutbox = (outbox) => {
  const drafts = [];
  const failedOrBlocked = [];
  const others = [];
  for (const message of asArray(outbox)) {
    const status = upper(message?.status);
    if (status === "DRAFT") drafts.push(message);
    else if (status === "BLOCKED" || status === "FAILED") failedOrBlocked.push(message);
    else others.push(message);
  }
  return { drafts, failedOrBlocked, others };
};

/**
 * "2 decisions · 1 draft to check", with " · 1 failed or blocked message" only when there are any.
 * Round 7 (S1): a count of decisions says "decisions" (a count of projects says "projects waiting for a decision").
 */
export const aiPmCountsLine = ({ decisions = 0, drafts = 0, failedOrBlocked = 0 } = {}) => {
  const parts = [plural(count(decisions), "decision"), `${plural(count(drafts), "draft")} to check`];
  if (count(failedOrBlocked)) parts.push(plural(count(failedOrBlocked), "failed or blocked message"));
  return parts.join(" · ");
};

export const AI_TASK_WAITING_WORDS = Object.freeze({
  FREELANCER: "Waiting on the expert",
  CLIENT: "Waiting on the client",
  CATALANCE: "Waiting on Catalance",
  NONE: "",
});

/**
 * An AI task's waiting-on badge: "Waiting on the expert", "" for nobody or an unknown value. The
 * stored AiPmTask.waitingOn follows the shared task rule (backend ai-pm/task-sync.js keeps it in step
 * with Catalance's done / checked tasks), so it is shown as it is.
 */
export const aiTaskWaitingLabel = (task) => AI_TASK_WAITING_WORDS[upper(task?.waitingOn)] || "";
