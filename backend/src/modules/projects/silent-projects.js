// Silent projects. Twice a day (10:00 and 16:00 IST, cron.service.js) every running project that the shared
// health (project-health.js) flags as silent raises ONE alert to its PM per silence period: waiting on the
// client and the client quiet for 7 days, or waiting on the expert and the expert quiet for 2 days.
// Deduped on project, party and waitingSince, so the next run (and the one after) stays quiet until the
// silence ends and a new one starts.
//   - AI projects (the AI PM runs them and AI_PM_ENABLED is on): an AI decision through ops-alerts.js
//     raiseDecision (types CLIENT_SILENT / FREELANCER_SILENT, which already exist with their own buttons:
//     remind the client, or chase / replace the expert), which also alerts the PM. Nothing is raised when the
//     AI already has an open silence decision for that party (one alert, not two). Round 5 (P2): AI PM
//     Control → Rules → Who handles each event decides whether a person hears about it ("Expert has not
//     replied to the day's tasks" / "Client has not replied about the work", AI only by default: the row is
//     written as handled by the AI and nobody is alerted; see ai-pm/event-handling.js).
//   - Other projects: a notification to the PM through notification-util.js (to the admins, the lead PMs,
//     when the project has no PM), deduped on Notification.data.dedupeKey.

import { isAiPmEnabled } from "../ai-pm/constants.js";
import { RUNNING_PROJECT_STATUSES, loadProjectHealth } from "./project-health.js";

export const SILENT_NOTICE_TYPE = "pm_silent_project";
const DECISION_TYPE = Object.freeze({ CLIENT: "CLIENT_SILENT", EXPERT: "FREELANCER_SILENT" });
const OPEN_SILENCE_TYPES = Object.freeze({ CLIENT: ["CLIENT_SILENT"], EXPERT: ["FREELANCER_SILENT", "EXPERT_TAKEOVER"] });
const DECISION_WORDS = Object.freeze({
  CLIENT: {
    title: "The client has gone quiet",
    decisionNeeded: "Call or message the client to get the project moving again, or close this if you already know why.",
  },
  EXPERT: {
    title: "The expert has gone quiet",
    decisionNeeded: "Call the expert, move the dates, or replace the expert.",
  },
});

/** The dedupe key of one silence period. */
export const silentAlertKey = ({ projectId, party, waitingSince }) =>
  `silent-project:${projectId}:${party}:${waitingSince || "unknown"}`;

/** "Hello kitty website: no reply from the client for 9 days. 3 tasks are waiting for them." */
export const silentAlertText = (entry) => {
  const reason = String(entry?.health?.reason || "").trim();
  const sentence = reason ? `${reason[0].toLowerCase()}${reason.slice(1)}` : "no reply for a while.";
  return `${entry?.project?.title || "A project"}: ${sentence}`;
};

const lazyRaiseDecision = async (aiProject, spec, options) => {
  const { getAiPm } = await import("../ai-pm/index.js");
  const ops = getAiPm()?.ops;
  if (typeof ops?.raiseDecision !== "function") throw new Error("AI decisions are not available.");
  return ops.raiseDecision(aiProject, spec, options);
};

const lazyNotify = async (userId, notification) => {
  const { sendNotificationToUser } = await import("../../lib/notification-util.js");
  return sendNotificationToUser(userId, notification);
};

const lazyPrisma = async () => (await import("../../lib/prisma.js")).prisma;

const raiseAiDecision = async ({ db, entry, key, raiseDecision }) => {
  const party = entry.health.silent.party;
  const open = await db.aiPmEscalation.findFirst({
    where: { aiProjectId: entry.aiProjectId, status: "OPEN", type: { in: OPEN_SILENCE_TYPES[party] } },
    select: { id: true },
  });
  if (open) return { created: false, reason: "open_decision" };
  const row = await db.aiPmProject.findUnique({ where: { id: entry.aiProjectId } });
  if (!row) return { created: false, reason: "no_ai_project" };
  const aiProject = { ...row, project: { id: entry.project.id, title: entry.project.title, managerId: entry.project.managerId } };
  const words = DECISION_WORDS[party];
  const result = await raiseDecision(
    aiProject,
    {
      type: DECISION_TYPE[party],
      dedupeKey: key,
      title: words.title,
      whatHappened: entry.health.reason,
      triedSoFar: null,
      decisionNeeded: words.decisionNeeded,
    },
    { alert: true }
  );
  return { created: Boolean(result?.created) };
};

const sendNotices = async ({ db, entry, key, notify }) => {
  const pmId = entry.health.managedBy?.pmId || entry.project.managerId || null;
  const recipients = pmId
    ? [String(pmId)]
    : (
        await db.user.findMany({
          where: { status: "ACTIVE", OR: [{ role: "ADMIN" }, { roles: { has: "ADMIN" } }] },
          select: { id: true },
        })
      ).map((user) => String(user.id));
  let sent = 0;
  for (const userId of recipients) {
    const existing = await db.notification.findFirst({
      where: { userId, type: SILENT_NOTICE_TYPE, data: { path: ["dedupeKey"], equals: key } },
      select: { id: true },
    });
    if (existing) continue;
    await notify(userId, {
      type: SILENT_NOTICE_TYPE,
      title: `${entry.project.title || "A project"} has gone quiet`,
      message: silentAlertText(entry),
      data: {
        projectId: entry.project.id,
        party: entry.health.silent.party,
        days: entry.health.silent.days,
        waitingSince: entry.health.waitingSince,
        dedupeKey: key,
        link: `project-manager/projects/${entry.project.id}`,
      },
    });
    sent += 1;
  }
  return { sent };
};

/**
 * One pass over every running project. Never throws for one project; the summary counts what happened:
 * { checked, silent, decisions, notices, skipped, errors }.
 */
export const runSilentProjectAlerts = async ({
  db = null,
  now = new Date(),
  raiseDecision = lazyRaiseDecision,
  notify = lazyNotify,
  aiEnabled = isAiPmEnabled(),
  loadHealth = loadProjectHealth,
  logger = console,
} = {}) => {
  const client = db || (await lazyPrisma());
  const entries = await loadHealth(client, { all: true, statuses: RUNNING_PROJECT_STATUSES }, { now });
  const summary = { checked: entries.length, silent: 0, decisions: 0, notices: 0, skipped: 0, errors: 0 };
  for (const entry of entries) {
    const silent = entry.health?.silent;
    if (!silent?.flagged) continue;
    summary.silent += 1;
    const key = silentAlertKey({ projectId: entry.project.id, party: silent.party, waitingSince: entry.health.waitingSince });
    try {
      if (aiEnabled && entry.aiProjectId && entry.health.managedBy?.mode === "AI") {
        const result = await raiseAiDecision({ db: client, entry, key, raiseDecision });
        if (result.created) summary.decisions += 1;
        else summary.skipped += 1;
      } else {
        const result = await sendNotices({ db: client, entry, key, notify });
        if (result.sent) summary.notices += result.sent;
        else summary.skipped += 1;
      }
    } catch (error) {
      summary.errors += 1;
      logger.warn?.(`[PM health] silent-project alert failed for ${entry.project.id}:`, error?.message || error);
    }
  }
  return summary;
};
