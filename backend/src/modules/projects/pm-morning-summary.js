// PM morning summary (round 3, agent E).
//
// At 09:00 IST (services/cron.service.js) every project manager with running projects gets ONE message,
// in the app, by email and on WhatsApp (the channels of the AI PM alerts):
//   - the counts: Stuck / Late / Waiting for your decision;
//   - the top 5 lines, for example "Go hype Media: waiting on the client for 3 days (2 tasks late)";
//   - a link to Home (/project-manager).
// Nothing is sent when nothing is stuck, late or waiting. Never twice on one IST date: the in-app notice
// (type pm_morning_summary) is written first and is the record that today's summary went out.
// It covers every project (not only AI ones) and does not depend on AI_PM_ENABLED. A project counts for
// the person in Project.managerId, so an admin gets a summary only for the projects they manage.
// Project health comes from loadProjectHealth in ./project-health.js (agent B), imported on first use.
// Numbers and email addresses are never logged.

import { atIst, istDateKey } from "../ai-pm/clock.js";
import { phoneOf } from "../ai-pm/contacts.js";
import { resolveAlertEmail } from "../../lib/alert-email.js"; // round 8 (P2)

export const SUMMARY_TYPE = "pm_morning_summary";
export const HOME_PATH = "project-manager";
const TOP_LINES = 5;
const NOT_RUNNING = new Set(["PAUSED", "FINISHED"]);
const STAFF_ROLES = new Set(["PROJECT_MANAGER", "ADMIN"]);
const PARTY = Object.freeze({ CLIENT: "the client", EXPERT: "the expert" });

const text = (value) => String(value ?? "").trim();
const count = (value) => Math.max(0, Math.floor(Number(value) || 0));
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const clip = (value, max) => {
  const out = text(value).replace(/\s+/g, " ");
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
};

const isStuck = (health) => health?.status === "STUCK";
const isLate = (health) => health?.status === "LATE";
/** Waiting for the project manager (an open AI decision or a pending PM approval): the Home rule. */
export const isWaitingForYou = (health) => health?.waitingOn === "PM";
const rank = (health) => (isStuck(health) ? 0 : isLate(health) ? 1 : 2);

/** One line for a project: "Go hype Media: waiting on the client for 3 days (2 tasks late)". */
export const summaryLine = ({ project, health } = {}) => {
  const title = text(project?.title) || "Untitled project";
  const days = count(health?.daysWaiting);
  const since = days > 0 ? ` for ${plural(days, "day")}` : " since today";
  let main;
  if (health?.waitingOn === "PM") main = `waiting for your decision${since}`;
  else if (PARTY[health?.waitingOn]) main = `waiting on ${PARTY[health.waitingOn]}${since}`;
  else main = text(health?.reason) || (isLate(health) ? "running late" : "stuck");
  const extras = [];
  const late = count(health?.tasks?.late);
  if (late) extras.push(`${plural(late, "task")} late`);
  const decisions = count(health?.decisionsWaiting);
  if (decisions && health?.waitingOn !== "PM") extras.push(`${plural(decisions, "decision")} waiting for you`);
  return clip(`${title}: ${main}${extras.length ? ` (${extras.join(", ")})` : ""}`, 200);
};

/**
 * The summary of one manager's running projects → { counts: { stuck, late, waiting }, lines, more }.
 * `lines` are the top 5 (stuck first, then late, then waiting; longest wait first); `more` the rest.
 */
export const summarizeForManager = (rows = []) => {
  const running = rows.filter((row) => row?.health && !NOT_RUNNING.has(row.health.status));
  const counts = {
    stuck: running.filter((row) => isStuck(row.health)).length,
    late: running.filter((row) => isLate(row.health)).length,
    waiting: running.filter((row) => isWaitingForYou(row.health)).length,
  };
  const flagged = running
    .filter((row) => isStuck(row.health) || isLate(row.health) || isWaitingForYou(row.health))
    .sort((a, b) => rank(a.health) - rank(b.health) || count(b.health.daysWaiting) - count(a.health.daysWaiting));
  return { counts, lines: flagged.slice(0, TOP_LINES).map(summaryLine), more: Math.max(0, flagged.length - TOP_LINES) };
};

const countsText = (counts) => `Stuck: ${counts.stuck} · Late: ${counts.late} · Waiting for your decision: ${counts.waiting}`;

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** The one message, in the shape each channel needs. */
export const buildSummaryMessage = ({ name = "", counts, lines = [], more = 0, homeUrl = "" } = {}) => {
  const first = text(name).split(/\s+/)[0];
  const greeting = `Good morning${first ? ` ${first}` : ""}. Your projects today:`;
  const short = `${counts.stuck} stuck, ${counts.late} late, ${counts.waiting} waiting for you`;
  const home = `${text(homeUrl).replace(/\/+$/, "")}/${HOME_PATH}`;
  const numbered = lines.map((line, index) => `${index + 1}. ${line}`);
  const moreLine = more ? `And ${plural(more, "more project")} on Home.` : null;
  const body = [greeting, countsText(counts), "", ...numbered, ...(moreLine ? [moreLine] : []), "", `Open Home: ${home}`].join("\n");
  const html = [
    `<p>${escapeHtml(greeting)}</p>`,
    `<p><strong>${escapeHtml(countsText(counts))}</strong></p>`,
    `<ol>${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ol>`,
    moreLine ? `<p>${escapeHtml(moreLine)}</p>` : "",
    `<p><a href="${escapeHtml(home)}">Open Home</a></p>`,
  ]
    .filter(Boolean)
    .join("\n");
  return {
    title: `Your projects this morning: ${short}`,
    subject: `Catalance: your projects this morning (${short})`,
    body,
    html,
    inAppMessage: [countsText(counts), ...numbered].join("\n").slice(0, 600),
    whatsappTitle: clip(`Morning summary: ${short}`, 60),
    whatsappLine: clip([countsText(counts), ...numbered].join(" · "), 480),
  };
};

const rolesOf = (user) => [user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])].map((role) => String(role || "").toUpperCase());
const isStaff = (user) => rolesOf(user).some((role) => STAFF_ROLES.has(role));
const isActive = (user) => !user?.status || String(user.status).toUpperCase() === "ACTIVE";

/**
 * @param {object} deps
 * @param {object} deps.db                      Prisma (user, notification)
 * @param {Function} deps.loadHealth            (db, { all: true }, { now }) → [{ project, manager, health }]
 * @param {Function} deps.notifyInApp           async (userId, { type, title, message, data }) → row (throws on failure)
 * @param {Function} [deps.sendEmail]           async ({ to, subject, title, html, text }) → boolean
 * @param {Function} [deps.sendWhatsapp]        async ({ to, userName, title, message, link }) → { delivered }
 * @param {string}   [deps.homeUrl]             website address, e.g. https://catalance.in
 * @param {string[]} [deps.runningStatuses]     Project.status values of running projects (project-health.js)
 */
export const createPmMorningSummary = ({ db, loadHealth, notifyInApp, sendEmail = null, sendWhatsapp = null, homeUrl = "", runningStatuses = null, now = () => new Date(), logger = console } = {}) => {
  const sentToday = new Map(); // userId -> IST date (a second tick in this process sends nothing)

  const alreadySent = async (userId, dayStart) => {
    const row = await db.notification.findFirst({ where: { userId, type: SUMMARY_TYPE, createdAt: { gte: dayStart } }, select: { id: true } });
    return Boolean(row);
  };

  /** Sends today's summaries. Never throws. → { managers, sent, nothingToSay, alreadySent, failed } */
  const run = async () => {
    const at = new Date(now());
    const dateKey = istDateKey(at);
    const dayStart = atIst(at, 0);
    const result = { managers: 0, sent: 0, nothingToSay: 0, alreadySent: 0, failed: 0 };
    let rows = [];
    try {
      const scope = Array.isArray(runningStatuses) && runningStatuses.length ? { all: true, statuses: [...runningStatuses] } : { all: true };
      rows = (await loadHealth(db, scope, { now: at })) || [];
    } catch (error) {
      logger.error?.("[PM summary] could not read project health:", error?.message || error);
      result.failed += 1;
      return result;
    }
    const byManager = new Map();
    for (const row of rows) {
      const managerId = row?.manager?.id || row?.project?.managerId || null;
      if (!managerId || !row?.health || NOT_RUNNING.has(row.health.status)) continue;
      if (!byManager.has(managerId)) byManager.set(managerId, []);
      byManager.get(managerId).push(row);
    }
    if (!byManager.size) return result;
    const users = await db.user
      .findMany({ where: { id: { in: [...byManager.keys()] } }, select: { id: true, fullName: true, email: true, phoneNumber: true, phone: true, status: true, role: true, roles: true } })
      .catch(() => []);
    for (const user of users || []) {
      if (!isActive(user) || !isStaff(user)) continue;
      result.managers += 1;
      try {
        const summary = summarizeForManager(byManager.get(user.id) || []);
        if (!summary.lines.length) {
          result.nothingToSay += 1;
          continue;
        }
        if (sentToday.get(user.id) === dateKey || (await alreadySent(user.id, dayStart))) {
          result.alreadySent += 1;
          continue;
        }
        const message = buildSummaryMessage({ name: user.fullName, ...summary, homeUrl });
        // The in-app notice first: it is today's record, so a failure later never sends twice.
        await notifyInApp(user.id, {
          type: SUMMARY_TYPE,
          title: message.title,
          message: message.inAppMessage,
          data: { link: HOME_PATH, dateKey, counts: summary.counts, inAppOnly: true },
        });
        sentToday.set(user.id, dateKey);
        const email = await resolveAlertEmail(db, user); // round 8 (P2): the alert email when set, else the login email
        if (email && typeof sendEmail === "function") {
          await Promise.resolve(sendEmail({ to: email, subject: message.subject, title: message.title, html: message.html, text: message.body, emailKey: "pm.morning_summary" })).catch(() => false); // round 4 (E2)
        }
        const phone = phoneOf(user);
        if (phone && typeof sendWhatsapp === "function") {
          await Promise.resolve(sendWhatsapp({ to: phone, userName: user.fullName || "there", title: message.whatsappTitle, message: message.whatsappLine, link: HOME_PATH })).catch(() => null);
        }
        result.sent += 1;
      } catch (error) {
        result.failed += 1;
        logger.warn?.(`[PM summary] summary for user ${user.id} failed:`, error?.message || error);
      }
    }
    logger.log?.(`[PM summary] ${dateKey}: sent ${result.sent}, nothing to say ${result.nothingToSay}, already sent ${result.alreadySent}, failed ${result.failed}.`);
    return result;
  };

  return { run };
};

let realSummary = null;

/** The real wiring (Prisma, email, WhatsApp template, bell + socket), built on first use. */
export const sendPmMorningSummaries = async () => {
  if (!realSummary) {
    const [{ prisma }, { sendEmail }, { sendWhatsappNotification }, { sendSocketNotification }, { resolveFrontendUrl }, health] = await Promise.all([
      import("../../lib/prisma.js"),
      import("../../lib/email-service.js"),
      import("../../lib/whatsapp.js"),
      import("../../lib/socket-manager.js"),
      import("../whatsapp-agent/config.js"),
      import("./project-health.js"),
    ]);
    if (typeof health.loadProjectHealth !== "function") throw new Error("project-health.js has no loadProjectHealth");
    realSummary = createPmMorningSummary({
      db: prisma,
      loadHealth: health.loadProjectHealth,
      notifyInApp: async (userId, { type, title, message, data }) => {
        const row = await prisma.notification.create({ data: { userId, type, title: String(title).slice(0, 300), message, data, read: false } });
        try {
          sendSocketNotification(userId, { id: row.id, type, title: row.title, message: row.message, data: row.data, read: false, createdAt: row.createdAt });
        } catch {
          // the bell shows it on the next load
        }
        return row;
      },
      sendEmail: (payload) => sendEmail(payload).then(Boolean).catch(() => false),
      sendWhatsapp: (payload) => sendWhatsappNotification(payload).catch(() => ({ delivered: false })),
      homeUrl: resolveFrontendUrl(),
      runningStatuses: Array.isArray(health.RUNNING_PROJECT_STATUSES) ? health.RUNNING_PROJECT_STATUSES : null,
    });
  }
  return realSummary.run();
};
