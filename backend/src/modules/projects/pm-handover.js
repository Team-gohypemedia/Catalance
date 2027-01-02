// Who manages a project, and the handover when that changes (PM dashboard checklist, 31 Dec 2026).
//
// One function, applyManagerChange, is used by every path that changes Project.managerId:
//   - "Assign human PM" (POST /api/pm/projects/:id/assign-pm, assignPm below);
//   - the admin change on the project page (PATCH /api/projects/:id { managerId }, project.controller.js);
//   - the automatic reassignment when a PM is suspended (services/project-manager-assignment.service.js).
// Each one writes the same history entry (EngagementAdminAuditLog, action PROJECT_PM_ASSIGNED), moves the
// AI's human PM (AiPmProject.humanPmId) to the new PM, and tells the client, the expert and the new PM.
// "Assign human PM" also takes the chat over from the AI (AiPmProject.takeoverById: the same state as
// "Take over" on the AI PM page), so the AI stops writing to the client and the expert at once.
//
// Also here: the PMs to choose from (listManagers), "Give back to AI" (giveBackToAi) and the manager
// history (managerHistory: the audit entries merged with the AI's take-over and hand-back run-log entries).
//
// Who may act: an ADMIN (the lead PM) on any project; a project manager only on a project they manage.
// round 7 (S3): only an admin assigns or changes the project manager. A project manager may only take the
// chat of their own project over from the AI (assign-pm with pmId = themselves); give back and the history
// stay open to them.
//
// The take-over and hand-back writes are the engine's own (engine.js manualChange): the same AiPmProject
// fields and the same MANUAL run-log entry ({ action: "take_over" | "hand_back", by, set }), plus the reason
// or note. The messenger reads AiPmProject again before every send, so a take-over stops messages at once.

import { prisma as defaultPrisma } from "../../lib/prisma.js";
import { AppError } from "../../utils/app-error.js";
import {
  ACTIVE_PROJECT_EXCLUDED_STATUSES,
  MAX_ACTIVE_PROJECTS,
  isProjectManagerEligibleForProject,
} from "../../services/project-manager-assignment.service.js";
import { capacityTake, describeLimit, getMaxActiveProjects, isCountAtCapacity } from "./pm-capacity.js";
import { sendProjectManagerAssignmentNotifications } from "../../services/project-payment-success.service.js";
import { ESCALATION_STATUS, PROJECT_STATUS as AI_STATUS, RUN_KIND, TASK_STATUS } from "../ai-pm/constants.js";
import { bodyToHtml, resolveProjectConversation, serializeChatMessage } from "../ai-pm/messenger.js";
import { resolveAlertEmail } from "../../lib/alert-email.js"; // round 8 (P2)

export const PM_ASSIGNED_AUDIT_ACTION = "PROJECT_PM_ASSIGNED";
export const MANAGER_CHANGE_SOURCE = Object.freeze({
  ASSIGN: "assign_pm",
  ADMIN: "admin_change",
  AUTO: "auto_reassign",
});
export const HISTORY_KIND = Object.freeze({
  ASSIGNED: "ASSIGNED",
  TAKEN_OVER: "TAKEN_OVER",
  HANDED_BACK: "HANDED_BACK",
  AUTO_REASSIGNED: "AUTO_REASSIGNED",
});
export const REASON_MIN_LENGTH = 3;
// round 7 (S3): the answer to a project manager who tries to assign or change the project manager.
export const ONLY_ADMIN_ASSIGNS_MESSAGE = "Only an admin can assign or change the project manager.";

/** round 7 (S3): an admin may choose any project manager; anyone else only themselves (a take-over). */
export const canChooseProjectManager = ({ isAdmin = false, actorId = "", pmId = "" } = {}) =>
  Boolean(isAdmin) || (Boolean(String(actorId ?? "").trim()) && String(actorId).trim() === String(pmId ?? "").trim());
export const REASON_MAX_LENGTH = 300;
// The default limit (10). The live limit is the admin setting "Max active projects per manager"
// (pm-capacity.js getMaxActiveProjects; blank = no limit), read on every check below.
export const PM_CAPACITY = MAX_ACTIVE_PROJECTS;

const PM_ROLE = "PROJECT_MANAGER";
const ADMIN_ROLE = "ADMIN";
const TAKE_OVER = "take_over";
const HAND_BACK = "hand_back";
// AI tasks still waiting on someone's work (VERIFIED and APPROVED only wait for the final sign-off).
const OPEN_TASK_STATUSES = [TASK_STATUS.TODO, TASK_STATUS.IN_PROGRESS, TASK_STATUS.CLAIMED_DONE, TASK_STATUS.BLOCKED];
const HANDOVER_TASKS_SHOWN = 6;
const DEFAULT_REASON = Object.freeze({
  [MANAGER_CHANGE_SOURCE.ASSIGN]: "Assigned a human project manager.",
  [MANAGER_CHANGE_SOURCE.ADMIN]: "Changed by an admin.",
  [MANAGER_CHANGE_SOURCE.AUTO]: "Moved automatically.",
});

const MANAGER_SELECT = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
  phoneNumber: true,
  avatar: true,
  role: true,
  status: true,
  managerProfile: { select: { profileDetails: true } },
};

const PROJECT_SELECT = {
  id: true,
  title: true,
  status: true,
  ownerId: true,
  managerId: true,
  serviceKey: true,
  serviceType: true,
  owner: { select: { id: true, fullName: true } },
  proposals: { where: { status: "ACCEPTED" }, select: { freelancerId: true }, take: 1 },
};

// ------------------------------------------------------------------ small helpers

const text = (value) => String(value ?? "").trim();
const oneSpace = (value) => text(value).replace(/\s+/g, " ");
const clip = (value, max) => {
  const clean = oneSpace(value);
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
};
const list = (value) => (Array.isArray(value) ? value : []);
const obj = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
const iso = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};
const nameOf = (user, fallback = "Project manager") => text(user?.fullName) || fallback;
const firstNameOf = (user) => nameOf(user, "").split(/\s+/)[0] || "there";
const person = (user, fallback = "Project manager") => (user?.id ? { id: String(user.id), name: nameOf(user, fallback) } : null);
const rolesOf = (user) =>
  [user?.role, ...list(user?.roles)].map((role) => text(role).toUpperCase()).filter(Boolean);
const isAdminUser = (user) => rolesOf(user).includes(ADMIN_ROLE);
const isActiveUser = (user) => text(user?.status).toUpperCase() === "ACTIVE";
const uniqueTexts = (values) => [...new Set(values.map((value) => oneSpace(value)).filter(Boolean))];

const IST_DAY = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
const dayIST = (value) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? IST_DAY.format(date) : null;
};

/** Runs fn inside one database transaction when the client has one (tests pass plain fakes). */
const inTransaction = (db, fn) => (typeof db.$transaction === "function" ? db.$transaction((tx) => fn(tx)) : fn(db));

const loadPeople = async (db, ids) => {
  const unique = [...new Set(list(ids).filter(Boolean).map(String))];
  if (!unique.length) return new Map();
  const rows = await db.user.findMany({ where: { id: { in: unique } }, select: { id: true, fullName: true } });
  return new Map(list(rows).map((row) => [String(row.id), row]));
};

const findAiProject = async (db, projectId) =>
  typeof db.aiPmProject?.findUnique === "function"
    ? db.aiPmProject.findUnique({ where: { projectId: String(projectId) } })
    : null;

const expertIdOf = (project, aiProject) => project?.proposals?.[0]?.freelancerId || aiProject?.freelancerId || null;

/**
 * project-health.js, read lazily: { health, problem } or null (problem: describeProblem, the same sentence
 * as GET /api/pm/projects/:id/health). Callers catch its errors.
 */
const loadHealthFromModule = async (db, projectId, { now } = {}) => {
  const mod = await import("./project-health.js");
  if (typeof mod?.loadProjectHealth !== "function") return null;
  const rows = await mod.loadProjectHealth(db, { projectIds: [projectId] }, { now });
  const row = list(rows).find((entry) => String(entry?.project?.id ?? entry?.projectId ?? "") === String(projectId));
  if (!row?.health) return null;
  const problem = typeof mod.describeProblem === "function" ? text(mod.describeProblem(row.health)) : "";
  return { health: row.health, problem: problem && !/^Nothing is known/i.test(problem) ? problem : null };
};

// ------------------------------------------------------------------ history entries

const ref = (people, id, storedName, fallback) =>
  id ? { id: String(id), name: text(people.get(String(id))?.fullName) || text(storedName) || fallback } : null;

const auditEntry = (row, people = new Map()) => {
  const oldValue = obj(row?.oldValue);
  const newValue = obj(row?.newValue);
  return {
    at: iso(row?.createdAt),
    kind: newValue.source === MANAGER_CHANGE_SOURCE.AUTO ? HISTORY_KIND.AUTO_REASSIGNED : HISTORY_KIND.ASSIGNED,
    from: ref(people, oldValue.managerId, oldValue.managerName, "Project manager"),
    to: ref(people, newValue.managerId ?? row?.targetUserId, newValue.managerName, "Project manager"),
    by: ref(people, row?.adminId, newValue.byName, "Catalance team"),
    reason: text(row?.reason) || null,
  };
};

// ------------------------------------------------------------------ factory

export const createPmHandover = (deps = {}) => {
  const prisma = deps.prisma || defaultPrisma;
  const logger = deps.logger || console;
  const nowFn = typeof deps.now === "function" ? deps.now : () => new Date();
  const notifyUser =
    typeof deps.notifyUser === "function"
      ? deps.notifyUser
      : async (...args) => (await import("../../lib/notification-util.js")).sendNotificationToUser(...args);
  const sendEmail =
    typeof deps.sendEmail === "function"
      ? deps.sendEmail
      : async (payload) => (await import("../../lib/email-service.js")).sendEmail(payload);
  const emitChat =
    typeof deps.emitChat === "function"
      ? deps.emitChat
      : async (conversationId, message) => {
          const { getIo } = await import("../../lib/socket-manager.js");
          const io = getIo();
          if (io && conversationId) io.to(conversationId).emit("chat:message", message);
        };
  const loadHealth = deps.loadHealth === null ? null : typeof deps.loadHealth === "function" ? deps.loadHealth : loadHealthFromModule;
  // The max active projects per manager (null = no limit). Tests may pass a fixed reader.
  const maxActive = typeof deps.maxActiveProjects === "function" ? deps.maxActiveProjects : (db) => getMaxActiveProjects(db);

  /**
   * The same rules as "Assign human PM" and the admin change on the project page: the PM must be eligible
   * for the project's service and under the max active projects. Throws a 400 / 409 AppError.
   */
  const checkManagerLimits = async (db, { project, target }) => {
    if (!isProjectManagerEligibleForProject(target, project)) {
      throw new AppError(`${nameOf(target)} is not eligible for this project's service.`, 400);
    }
    const limit = await maxActive(db);
    if (limit === null) return;
    const runningProjects = Array.isArray(target.managedProjects)
      ? target.managedProjects.length
      : await db.project.count({ where: { managerId: String(target.id), status: { notIn: [...ACTIVE_PROJECT_EXCLUDED_STATUSES] } } });
    if (isCountAtCapacity(runningProjects, limit)) {
      throw new AppError(`${nameOf(target)} already runs ${runningProjects} active projects (the limit is ${describeLimit(limit)}).`, 409);
    }
  };
  const frontendUrl =
    typeof deps.frontendUrl === "function"
      ? deps.frontendUrl
      : async () => (await import("../whatsapp-agent/config.js")).resolveFrontendUrl();

  const loadActor = async (db, actorId) => {
    if (!actorId) throw new AppError("Authentication required", 401);
    const actor = await db.user.findUnique({
      where: { id: String(actorId) },
      select: { id: true, fullName: true, role: true, roles: true, status: true },
    });
    if (!actor) throw new AppError("Authentication required", 401);
    return { ...actor, id: String(actor.id), isAdmin: isAdminUser(actor) };
  };

  /** The project, when the actor may act on it: an admin on any project, a PM on a project they manage. */
  const loadProjectFor = async (db, projectId, actor) => {
    const id = text(projectId);
    const project = id ? await db.project.findUnique({ where: { id }, select: PROJECT_SELECT }) : null;
    if (!project) throw new AppError("Project not found", 404);
    if (!actor.isAdmin && String(project.managerId || "") !== actor.id) {
      throw new AppError("Only this project's project manager or an admin can do this.", 403);
    }
    return project;
  };

  /** The engine's manual change (engine.js manualChange): the AiPmProject update and its MANUAL run log. */
  const writeAiChange = async (tx, { aiProject, actorId, data, action = null, now, extra = {} }) => {
    await tx.aiPmProject.update({ where: { id: aiProject.id }, data });
    if (typeof tx.aiPmRunLog?.create !== "function") return;
    const set = Object.fromEntries(Object.entries(data).map(([key, value]) => [key, value instanceof Date ? value.toISOString() : value]));
    await tx.aiPmRunLog.create({
      data: {
        aiProjectId: aiProject.id,
        kind: RUN_KIND.MANUAL,
        trigger: `${action || "pm_change"}${actorId ? `:${actorId}` : ""}`,
        startedAt: now,
        finishedAt: now,
        changes: [
          { at: now.toISOString(), entity: "project", id: aiProject.id, ...(action ? { action } : {}), by: actorId || null, set, ...extra },
        ],
      },
    });
  };

  const writeAudit = async (tx, { project, fromManager, toManager, actor, reason, source, takenOver, now }) => {
    const data = {
      adminId: actor?.id || null,
      targetUserId: toManager?.id || null,
      action: PM_ASSIGNED_AUDIT_ACTION,
      entityType: "PROJECT",
      entityId: project.id,
      oldValue: { managerId: fromManager?.id || null, managerName: fromManager ? nameOf(fromManager) : null },
      newValue: {
        managerId: toManager?.id || null,
        managerName: toManager ? nameOf(toManager) : null,
        source,
        byName: actor ? nameOf(actor, "Catalance team") : null,
        aiTakenOver: Boolean(takenOver),
      },
      reason,
    };
    if (typeof tx.engagementAdminAuditLog?.create !== "function") return { ...data, id: null, createdAt: now };
    const row = await tx.engagementAdminAuditLog.create({ data });
    return { ...data, ...(row || {}), createdAt: row?.createdAt || now };
  };

  // ---------------------------------------------------------------- the handover for the new PM

  const buildHandover = async (db, { project, aiProject, now }) => {
    const safely = async (label, fn, fallback) => {
      try {
        return await fn();
      } catch (error) {
        logger.warn?.(`[PM handover] ${label} not loaded:`, error?.message || error);
        return fallback;
      }
    };
    const [healthInfo, decisions, aiTasks, base] = await Promise.all([
      loadHealth ? safely("project health", () => loadHealth(db, project.id, { now }), null) : null,
      aiProject && typeof db.aiPmEscalation?.findMany === "function"
        ? safely(
            "open decisions",
            () =>
              db.aiPmEscalation.findMany({
                where: { aiProjectId: aiProject.id, status: ESCALATION_STATUS.OPEN },
                orderBy: { createdAt: "desc" },
                take: 5,
                select: { id: true, title: true, whatHappened: true, triedSoFar: true, decisionNeeded: true, createdAt: true },
              }),
            []
          )
        : [],
      aiProject && typeof db.aiPmTask?.findMany === "function"
        ? safely(
            "open tasks",
            () =>
              db.aiPmTask.findMany({
                where: { aiProjectId: aiProject.id, status: { in: OPEN_TASK_STATUSES } },
                orderBy: { dueDate: "asc" },
                take: 20,
                select: { title: true, dueDate: true, status: true },
              }),
            []
          )
        : [],
      safely("site address", () => frontendUrl(), "https://catalance.in"),
    ]);
    const health = healthInfo?.health || null;
    const openDecisions = list(decisions);

    // What is stuck: the project's problem and health reason, else the AI's open decisions.
    const stuck = uniqueTexts([healthInfo?.problem, health?.reason]).map((line) => clip(line, 240));
    if (!stuck.length) {
      for (const decision of openDecisions.slice(0, 2)) {
        stuck.push(clip(`${text(decision.title)}${text(decision.whatHappened) ? `: ${text(decision.whatHappened)}` : ""}`, 240));
      }
    }
    if (!stuck.length) stuck.push("Nothing is flagged as stuck right now.");

    // What was tried: the AI's own notes on its open decisions.
    const tried = uniqueTexts(openDecisions.map((decision) => decision.triedSoFar)).slice(0, 3).map((line) => clip(line, 240));

    // Pending tasks: the late ones first (project health), then the AI's open tasks by due date.
    const seen = new Set();
    const tasks = [];
    const add = (task, late) => {
      const key = oneSpace(task?.title).toLowerCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      const due = iso(task?.dueDate);
      tasks.push({ title: clip(task.title, 120), dueDate: due, late: Boolean(late || (due && new Date(due) < now)) });
    };
    list(health?.lateTasks).forEach((task) => add(task, true));
    list(aiTasks).forEach((task) => add(task, false));
    const openFromHealth = health?.tasks ? Math.max(0, Number(health.tasks.total || 0) - Number(health.tasks.done || 0)) : 0;
    const openCount = Math.max(openFromHealth, tasks.length);
    const shown = tasks.slice(0, HANDOVER_TASKS_SHOWN);

    const chatPath = `/project-manager/projects/${encodeURIComponent(project.id)}?tab=messages`;
    return {
      stuck,
      tried,
      pendingTasks: shown,
      openCount,
      moreTasks: Math.max(0, openCount - shown.length),
      chatPath,
      chatUrl: `${String(base || "https://catalance.in").replace(/\/+$/, "")}${chatPath}`,
    };
  };

  const handoverWords = ({ project, toManager, actor, reason, source, takenOver, aiRunning, handover, expertName }) => {
    const title = text(project.title) || "this project";
    const by = actor ? ` (by ${nameOf(actor, "the Catalance team")})` : source === MANAGER_CHANGE_SOURCE.AUTO ? " (automatic)" : "";
    const taskLine = (task) => {
      const day = dayIST(task.dueDate);
      const when = day ? `due ${day}${task.late ? ", late" : ""}` : task.late ? "late" : "";
      return `- ${task.title}${when ? ` (${when})` : ""}`;
    };
    const lines = [
      `Hi ${firstNameOf(toManager)},`,
      "",
      `You are now the project manager for "${title}".`,
      `Client: ${nameOf(project.owner, "the client")}. Expert: ${expertName || "not hired yet"}.`,
      `Why: ${reason}${by}`,
      "",
      "What is stuck:",
      ...handover.stuck.map((line) => `- ${line}`),
      "",
      "What was tried:",
      ...(handover.tried.length ? handover.tried.map((line) => `- ${line}`) : ["- Nothing recorded yet."]),
      "",
      "Pending tasks:",
      ...(handover.pendingTasks.length ? handover.pendingTasks.map(taskLine) : ["- No open tasks."]),
      ...(handover.moreTasks > 0 ? [`- and ${handover.moreTasks} more`] : []),
      "",
    ];
    if (takenOver) {
      lines.push('The AI has stopped writing to the client and the expert, so they hear only from you now. When the problem is solved, press "Give back to AI" on the project page.');
    } else if (aiRunning) {
      lines.push("The AI keeps sending its usual updates on this project, and its alerts now come to you.");
    }
    lines.push(`Open the project chat: ${handover.chatUrl}`);

    const pending = handover.openCount === 1 ? "1 pending task" : `${handover.openCount} pending tasks`;
    const firstStuck = /^Nothing is flagged/.test(handover.stuck[0] || "") ? "" : clip(handover.stuck[0], 140);
    const stuckNow = firstStuck ? ` Stuck: ${firstStuck}${/[.!?…]$/.test(firstStuck) ? "" : "."}` : "";
    return {
      subject: `Handover: ${clip(title, 45)}`,
      oneLine: `You now manage "${clip(title, 60)}".${stuckNow} ${pending}. Open the project chat to reply.`,
      body: lines.join("\n"),
    };
  };

  /** In-app (and WhatsApp, through the usual notification) plus a full email. true when either went out. */
  const sendHandover = async (db, { project, aiProject, toManager, actor, reason, source, takenOver, expertId, now }) => {
    const handover = await buildHandover(db, { project, aiProject, now });
    const expert = expertId ? (await loadPeople(db, [expertId])).get(String(expertId)) : null;
    const words = handoverWords({
      project,
      toManager,
      actor,
      reason,
      source,
      takenOver,
      aiRunning: Boolean(aiProject) && aiProject.status === AI_STATUS.ACTIVE,
      handover,
      expertName: expert ? nameOf(expert, "") : "",
    });
    let told = false;
    try {
      await notifyUser(
        toManager.id,
        {
          type: "project_assigned",
          title: words.subject,
          message: words.oneLine,
          data: { projectId: project.id, clientId: project.ownerId || null, link: handover.chatPath.replace(/^\/+/, ""), handover: true },
        },
        false // the email below carries the full handover
      );
      told = true;
    } catch (error) {
      logger.warn?.("[PM handover] in-app handover failed:", error?.message || error);
    }
    // round 8 (P2): the manager's alert email when an admin set one, else the login email (lib/alert-email.js).
    const handoverTo = text(await resolveAlertEmail(db, toManager).catch(() => toManager.email)) || text(toManager.email);
    if (handoverTo) {
      try {
        const sent = await sendEmail({ to: handoverTo, subject: words.subject, title: words.subject, text: words.body, html: bodyToHtml(words.body), emailKey: "pm.project_assigned" }); // round 4 (E2)
        told = told || sent === true;
      } catch (error) {
        logger.warn?.("[PM handover] handover email failed:", error?.message || error);
      }
    }
    return told;
  };

  /** "Your project manager is now <name>." in the project chat (client and expert both see it), as the new PM. */
  const postChatNotice = async (db, { project, expertId, toManager, now }) => {
    if (!expertId || typeof db.chatMessage?.create !== "function") return false;
    try {
      const conversation = await resolveProjectConversation({
        prisma: db,
        aiProject: { projectId: project.id, clientId: project.ownerId, freelancerId: expertId },
        project: { id: project.id, title: project.title, ownerId: project.ownerId },
        createdById: toManager.id,
      });
      if (!conversation) return false;
      const name = nameOf(toManager);
      const content = `Your project manager is now ${name}. ${firstNameOf(toManager)} will look after "${text(project.title) || "this project"}" from here. Reply in this chat any time.`;
      const message = await db.chatMessage.create({
        data: { conversationId: conversation.id, senderId: toManager.id, senderName: name, senderRole: PM_ROLE, role: "user", content },
      });
      await Promise.resolve(db.chatConversation?.update?.({ where: { id: conversation.id }, data: { updatedAt: now } })).catch(() => null);
      await Promise.resolve(emitChat(conversation.id, serializeChatMessage(message))).catch(() => null);
      return true;
    } catch (error) {
      logger.warn?.("[PM handover] could not post the change in the project chat:", error?.message || error);
      return false;
    }
  };

  // ---------------------------------------------------------------- the shared change

  /**
   * Records a change of project manager and tells the people on the project.
   *   setManager: also moves Project.managerId (only if it is still fromManagerId), in the same transaction.
   *   takeOver:   the AI hands the chat to the new PM (the "Take over" state) when it runs on the project.
   *   waitForNotices: false sends the notifications in the background; the chat notice is always awaited.
   *   checkLimits: also check the new PM's service eligibility and "Max active projects per manager"
   *               (pm-capacity.js) before changing anything; force: true (an admin) skips that check.
   *               Off by default, so the automatic paths behave as before.
   *   notifyNewManager / notifyClientAndExpert (round 8, P2): false leaves out the new manager's handover
   *               (in-app and email) / the client's and expert's "Your project manager has changed" notices.
   *               Both on by default, so every caller keeps today's behaviour. The one-line note in the
   *               project chat is always posted (it is the record of the change).
   * Returns { entry, notified: { newPm, client, expert }, takenOver, noticesDone }.
   */
  const applyManagerChange = async ({
    db = prisma,
    projectId,
    fromManagerId,
    toManagerId = null,
    actorId = null,
    reason = "",
    source = MANAGER_CHANGE_SOURCE.ADMIN,
    takeOver = false,
    setManager = false,
    waitForNotices = false,
    checkLimits = false,
    force = false,
    notifyNewManager = true,
    notifyClientAndExpert = true,
  } = {}) => {
    const now = new Date(nowFn());
    const project = await db.project.findUnique({ where: { id: String(projectId) }, select: PROJECT_SELECT });
    if (!project) throw new AppError("Project not found", 404);
    const previousId = fromManagerId === undefined ? project.managerId || null : fromManagerId || null;
    const nextId = toManagerId ? String(toManagerId) : null;
    const [people, toManager, aiProject] = await Promise.all([
      loadPeople(db, [previousId, actorId]),
      nextId ? db.user.findUnique({ where: { id: nextId }, select: MANAGER_SELECT }) : null,
      findAiProject(db, project.id),
    ]);
    if (nextId && !toManager) throw new AppError("Project manager not found", 404);
    if (nextId && checkLimits && force !== true && String(previousId || "") !== nextId) {
      await checkManagerLimits(db, { project, target: toManager });
    }
    const fromManager = previousId ? people.get(String(previousId)) || { id: String(previousId) } : null;
    const actor = actorId ? people.get(String(actorId)) || { id: String(actorId) } : null;
    const reasonText = clip(reason, 2000) || DEFAULT_REASON[source] || DEFAULT_REASON[MANAGER_CHANGE_SOURCE.ADMIN];
    const takenOver = Boolean(takeOver && aiProject && nextId);

    const audit = await inTransaction(db, async (tx) => {
      if (setManager) {
        const moved = await tx.project.updateMany({ where: { id: project.id, managerId: previousId }, data: { managerId: nextId } });
        if (!moved?.count) throw new AppError("Someone changed this project's manager a moment ago. Refresh and try again.", 409);
      }
      if (aiProject && nextId) {
        const data = {};
        if (String(aiProject.humanPmId || "") !== nextId) data.humanPmId = nextId;
        if (takenOver) {
          data.takeoverById = nextId;
          data.takeoverAt = now;
        }
        if (Object.keys(data).length) {
          await writeAiChange(tx, {
            aiProject,
            actorId,
            data,
            action: takenOver ? TAKE_OVER : null,
            now,
            // auditLogged: the history shows this change once, from the audit entry.
            extra: { reason: reasonText, via: source, auditLogged: true, ...(takenOver ? {} : { why: "the project's project manager changed: alerts and access follow them" }) },
          });
        }
      }
      return writeAudit(tx, { project, fromManager, toManager, actor, reason: reasonText, source, takenOver, now });
    });

    const entry = auditEntry(audit, new Map([...people, ...(toManager ? [[String(toManager.id), toManager]] : [])]));
    const expertId = expertIdOf(project, aiProject);
    const nobody = { newPm: false, client: false, expert: false };
    if (!toManager) return { entry, notified: nobody, takenOver, noticesDone: Promise.resolve(nobody) };

    const posted = await postChatNotice(db, { project, expertId, toManager, now });
    const tellNewManager = notifyNewManager !== false; // round 8 (P2)
    const tellClientAndExpert = notifyClientAndExpert !== false; // round 8 (P2)
    const notices = (async () => {
      const told = tellClientAndExpert
        ? await sendProjectManagerAssignmentNotifications({
            project: { id: project.id, title: project.title, ownerId: project.ownerId, owner: project.owner },
            manager: toManager,
            reason: "manager_change",
            freelancerId: expertId,
            notifyManager: false,
            notifyUser,
          }).catch((error) => {
            logger.warn?.("[PM handover] client and expert notices failed:", error?.message || error);
            return {};
          })
        : {};
      const newPm = tellNewManager
        ? await sendHandover(db, { project, aiProject, toManager, actor, reason: reasonText, source, takenOver, expertId, now }).catch((error) => {
            logger.warn?.("[PM handover] handover failed:", error?.message || error);
            return false;
          })
        : false;
      return { newPm, client: Boolean(told?.client || posted), expert: Boolean(told?.expert || posted) };
    })();

    if (waitForNotices) {
      const notified = await notices;
      return { entry, notified, takenOver, noticesDone: Promise.resolve(notified) };
    }
    notices.catch((error) => logger.warn?.("[PM handover] notices failed:", error?.message || error));
    // Who is being told; the sending goes on in the background.
    return {
      entry,
      notified: { newPm: tellNewManager, client: tellClientAndExpert && Boolean(project.ownerId), expert: tellClientAndExpert && Boolean(expertId) },
      takenOver,
      noticesDone: notices,
    };
  };

  // ---------------------------------------------------------------- history

  const buildHistory = async (db, projectId) => {
    const [audits, aiProject] = await Promise.all([
      typeof db.engagementAdminAuditLog?.findMany === "function"
        ? db.engagementAdminAuditLog.findMany({
            where: { entityType: "PROJECT", entityId: String(projectId), action: PM_ASSIGNED_AUDIT_ACTION },
            orderBy: { createdAt: "desc" },
            take: 200,
          })
        : [],
      findAiProject(db, projectId),
    ]);
    const logs =
      aiProject && typeof db.aiPmRunLog?.findMany === "function"
        ? await db.aiPmRunLog.findMany({
            where: {
              aiProjectId: aiProject.id,
              kind: RUN_KIND.MANUAL,
              OR: [{ trigger: { startsWith: TAKE_OVER } }, { trigger: { startsWith: HAND_BACK } }],
            },
            orderBy: { startedAt: "desc" },
            take: 500,
          })
        : [];

    // Oldest first, so a hand-back knows who had the chat.
    const raw = [];
    let holder = null;
    for (const log of [...list(logs)].reverse()) {
      for (const change of list(log?.changes)) {
        if (!change || typeof change !== "object") continue;
        const at = iso(change.at) || iso(log.startedAt);
        if (change.action === TAKE_OVER) {
          const to = change.set?.takeoverById || null;
          holder = to;
          if (change.auditLogged) continue; // shown once, from its audit entry
          raw.push({ at, kind: HISTORY_KIND.TAKEN_OVER, fromId: null, toId: to, byId: change.by || null, reason: text(change.reason) || null });
        } else if (change.action === HAND_BACK) {
          raw.push({ at, kind: HISTORY_KIND.HANDED_BACK, fromId: change.from || holder, toId: null, byId: change.by || null, reason: text(change.note) || null });
          holder = null;
        }
      }
    }

    const ids = [];
    for (const row of list(audits)) {
      ids.push(obj(row.oldValue).managerId, obj(row.newValue).managerId, row.targetUserId, row.adminId);
    }
    for (const item of raw) ids.push(item.fromId, item.toId, item.byId);
    const people = await loadPeople(db, ids);

    const entries = [
      ...list(audits).map((row) => auditEntry(row, people)),
      ...raw.map((item) => ({
        at: item.at,
        kind: item.kind,
        from: ref(people, item.fromId, null, "Project manager"),
        to: ref(people, item.toId, null, "Project manager"),
        by: ref(people, item.byId, null, "Catalance team"),
        reason: item.reason,
      })),
    ];
    return entries.sort((left, right) => (Date.parse(right.at) || 0) - (Date.parse(left.at) || 0));
  };

  // ---------------------------------------------------------------- the API

  /** GET /api/pm/managers: active project managers with their load. */
  const listManagers = async ({ actorId } = {}) => {
    const actor = await loadActor(prisma, actorId);
    const managers = list(
      await prisma.user.findMany({
        where: { role: PM_ROLE, status: "ACTIVE" },
        select: { id: true, fullName: true },
        orderBy: { fullName: "asc" },
      })
    );
    if (!managers.length) return [];
    const ids = managers.map((manager) => String(manager.id));
    const limit = await maxActive(prisma);
    const [projects, decisions] = await Promise.all([
      prisma.project.findMany({
        where: { managerId: { in: ids }, status: { notIn: [...ACTIVE_PROJECT_EXCLUDED_STATUSES] } },
        select: { id: true, managerId: true },
      }),
      typeof prisma.aiPmEscalation?.findMany === "function"
        ? prisma.aiPmEscalation.findMany({
            where: { status: ESCALATION_STATUS.OPEN, aiProject: { project: { managerId: { in: ids } } } },
            select: { id: true, aiProject: { select: { project: { select: { managerId: true } } } } },
          })
        : [],
    ]);
    const running = new Map();
    for (const project of list(projects)) running.set(String(project.managerId), (running.get(String(project.managerId)) || 0) + 1);
    const waiting = new Map();
    for (const decision of list(decisions)) {
      const managerId = decision?.aiProject?.project?.managerId;
      if (managerId) waiting.set(String(managerId), (waiting.get(String(managerId)) || 0) + 1);
    }
    return managers.map((manager) => {
      const id = String(manager.id);
      const runningProjects = running.get(id) || 0;
      return {
        id,
        name: nameOf(manager),
        runningProjects,
        waitingDecisions: waiting.get(id) || 0,
        capacity: limit,
        atCapacity: isCountAtCapacity(runningProjects, limit),
        isYou: id === actor.id,
      };
    });
  };

  /** The current manager takes the chat over from the AI (assign-pm with pmId = the current manager). */
  const takeOverAsManager = async ({ actor, project, target, aiProject, reason }) => {
    const manager = person(target);
    const none = { newPm: false, client: false, expert: false };
    if (!aiProject) {
      throw new AppError(`${nameOf(target)} already manages this project, and the AI is not running on it, so there is nothing to take over.`, 409);
    }
    if (aiProject.takeoverById && String(aiProject.takeoverById) === String(target.id)) {
      const latest = (await buildHistory(prisma, project.id)).find((entry) => entry.kind === HISTORY_KIND.TAKEN_OVER || entry.kind === HISTORY_KIND.ASSIGNED);
      return {
        data: { projectId: project.id, manager, mode: "HUMAN" },
        history: latest || { at: iso(aiProject.takeoverAt), kind: HISTORY_KIND.TAKEN_OVER, from: null, to: manager, by: null, reason: null },
        notified: none,
        message: `${nameOf(target)} is already handling this project's chat. The AI is not writing to the client or the expert.`,
        noticesDone: Promise.resolve(none),
      };
    }
    const now = new Date(nowFn());
    const data = { takeoverById: String(target.id), takeoverAt: now };
    if (String(aiProject.humanPmId || "") !== String(target.id)) data.humanPmId = String(target.id);
    await inTransaction(prisma, (tx) => writeAiChange(tx, { aiProject, actorId: actor.id, data, action: TAKE_OVER, now, extra: { reason } }));
    return {
      data: { projectId: project.id, manager, mode: "HUMAN" },
      history: { at: now.toISOString(), kind: HISTORY_KIND.TAKEN_OVER, from: null, to: manager, by: person(actor, "Catalance team"), reason },
      notified: none,
      message: `${nameOf(target)} has taken over this project's chat. The AI has stopped writing to the client and the expert.`,
      noticesDone: Promise.resolve(none),
    };
  };

  /** POST /api/pm/projects/:id/assign-pm { pmId, reason, force? } */
  const assignPm = async ({ projectId, actorId, pmId, reason, force, waitForNotices = false } = {}) => {
    const actor = await loadActor(prisma, actorId);
    const targetId = typeof pmId === "string" || typeof pmId === "number" ? text(pmId) : "";
    if (!targetId) throw new AppError("Choose a project manager.", 400);
    const reasonText = typeof reason === "string" ? oneSpace(reason) : "";
    if (reasonText.length < REASON_MIN_LENGTH || reasonText.length > REASON_MAX_LENGTH) {
      throw new AppError(`Write a reason of ${REASON_MIN_LENGTH} to ${REASON_MAX_LENGTH} characters.`, 400);
    }
    if (force !== undefined && force !== null && typeof force !== "boolean") throw new AppError("force must be true or false.", 400);
    if (force === true && !actor.isAdmin) throw new AppError("Only an admin can skip the capacity and service checks.", 403);
    // round 7 (S3): a project manager may not hand a project to someone else.
    if (!canChooseProjectManager({ isAdmin: actor.isAdmin, actorId: actor.id, pmId: targetId })) {
      throw new AppError(ONLY_ADMIN_ASSIGNS_MESSAGE, 403);
    }

    const project = await loadProjectFor(prisma, projectId, actor);
    const limit = await maxActive(prisma);
    const target = await prisma.user.findUnique({
      where: { id: targetId },
      select: {
        ...MANAGER_SELECT,
        managedProjects: {
          where: { status: { notIn: [...ACTIVE_PROJECT_EXCLUDED_STATUSES] } },
          select: { id: true },
          ...(capacityTake(limit) ? { take: capacityTake(limit) } : {}),
        },
      },
    });
    if (!target || String(target.role || "").toUpperCase() !== PM_ROLE) throw new AppError("Choose an active project manager.", 400);
    if (!isActiveUser(target)) throw new AppError(`${nameOf(target)} is not active, so they can't manage projects.`, 400);
    const aiProject = await findAiProject(prisma, project.id);

    if (String(project.managerId || "") === String(target.id)) {
      return takeOverAsManager({ actor, project, target, aiProject, reason: reasonText });
    }

    if (force !== true) {
      // The same rules as the admin change on the project page (project.controller.js updateProject).
      if (!isProjectManagerEligibleForProject(target, project)) {
        throw new AppError(`${nameOf(target)} is not eligible for this project's service.`, 400);
      }
      const runningProjects = list(target.managedProjects).length;
      if (isCountAtCapacity(runningProjects, limit)) {
        throw new AppError(`${nameOf(target)} already runs ${runningProjects} active projects (the limit is ${describeLimit(limit)}).`, 409);
      }
    }

    const result = await applyManagerChange({
      db: prisma,
      projectId: project.id,
      fromManagerId: project.managerId || null,
      toManagerId: target.id,
      actorId: actor.id,
      reason: reasonText,
      source: MANAGER_CHANGE_SOURCE.ASSIGN,
      takeOver: true,
      setManager: true,
      waitForNotices,
    });
    const title = text(project.title) || "this project";
    const aiWords = result.takenOver ? " The AI has stopped writing to the client and the expert." : "";
    return {
      data: { projectId: project.id, manager: person(target), mode: "HUMAN" },
      history: result.entry,
      notified: result.notified,
      message: `${nameOf(target)} now manages "${title}".${aiWords}`,
      noticesDone: result.noticesDone,
    };
  };

  /** POST /api/pm/projects/:id/give-back-to-ai { note? } */
  const giveBackToAi = async ({ projectId, actorId, note } = {}) => {
    const actor = await loadActor(prisma, actorId);
    if (note !== undefined && note !== null && typeof note !== "string") throw new AppError("The note must be text.", 400);
    const noteText = oneSpace(note);
    if (noteText.length > REASON_MAX_LENGTH) throw new AppError(`Keep the note under ${REASON_MAX_LENGTH} characters.`, 400);
    const project = await loadProjectFor(prisma, projectId, actor);
    const aiProject = await findAiProject(prisma, project.id);
    if (!aiProject) throw new AppError("The AI is not running on this project, so there is nothing to give back.", 409);
    if (!aiProject.takeoverById) throw new AppError("The AI is already handling this project.", 409);

    const now = new Date(nowFn());
    const fromId = String(aiProject.takeoverById);
    await inTransaction(prisma, (tx) =>
      writeAiChange(tx, {
        aiProject,
        actorId: actor.id,
        data: { takeoverById: null, takeoverAt: null },
        action: HAND_BACK,
        now,
        extra: { from: fromId, note: noteText || null },
      })
    );
    const people = await loadPeople(prisma, [fromId]);
    const paused = aiProject.status !== AI_STATUS.ACTIVE;
    return {
      data: { projectId: project.id, mode: "AI" },
      history: {
        at: now.toISOString(),
        kind: HISTORY_KIND.HANDED_BACK,
        from: ref(people, fromId, null, "Project manager"),
        to: null,
        by: person(actor, "Catalance team"),
        reason: noteText || null,
      },
      message: paused
        ? "Given back to the AI. The AI is paused on this project, so it stays quiet until someone resumes it."
        : "Given back to the AI. It writes to the client and the expert again.",
    };
  };

  /** GET /api/pm/projects/:id/manager-history: newest first. */
  const managerHistory = async ({ projectId, actorId } = {}) => {
    const actor = await loadActor(prisma, actorId);
    const project = await loadProjectFor(prisma, projectId, actor);
    return buildHistory(prisma, project.id);
  };

  return { listManagers, assignPm, giveBackToAi, managerHistory, applyManagerChange, buildHistory, buildHandover };
};

// ------------------------------------------------------------------ process-wide instance

let instance = null;

/** The process-wide handover service with the real database and senders (lazy). */
export const getPmHandover = () => {
  if (!instance) instance = createPmHandover();
  return instance;
};

/** For tests: replace the process-wide instance (null rebuilds it from the real dependencies). */
export const setPmHandoverForTesting = (replacement) => {
  instance = replacement;
};

/** The shared change of project manager (see applyManagerChange above), with the real dependencies. */
export const applyManagerChange = (args) => getPmHandover().applyManagerChange(args);
