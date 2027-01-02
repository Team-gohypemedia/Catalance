// Alerts and operations routes of the AI project manager (WS-A), mounted inside createAiPmRouter (one
// `// WS-A` line in router.js, before the staff routes, so the two pre-guards below run first).
//
// Staff (PROJECT_MANAGER: only projects where they are humanPmId or project.managerId; ADMIN / SUBADMIN: all):
//   GET    /deliveries/failed?role=&status=&projectId=&days=&limit=   failed delivery log (FAILED / PARTIAL)
//   POST   /outbox/:id/retry                       send a FAILED / PARTIAL message again (only the failed channels)
//   POST   /deliveries/retry-all                   { projectId?, role? } retry the last 7 days' failed messages
//   POST   /projects/bulk                          { projectIds, action } bulk project settings
//   GET    /ops/flags?projectId=                   { flags: { [aiProjectId]: { isTest, pastDue, failedAlerts } }, testProjectIds }
//   GET    /test-projects                          test projects with their titles
//   GET    /projects/:projectId/timeline?types=&limit=   newest-first project timeline
// Pre-guards (they call next() when they do not apply, so the existing routes still answer):
//   POST /outbox/:id/send on a FAILED or PARTIAL row = retry (the existing route only sends drafts)
//   POST /projects/:projectId/start|resume on a test project = 409 with a plain message

import { z } from "zod";
import { AppError } from "../../utils/app-error.js";
import { asyncHandler } from "../../utils/async-handler.js";
import { MESSAGE_MODE, OUTBOX_STATUS, PROJECT_STATUS, RUN_KIND } from "./constants.js";
import { isWorkingDay, istDateKey } from "./clock.js";
import { FAILED_STATUSES, listFailedDeliveries, parseLogFilters } from "./delivery-log.js";
import { loadOpsFlags } from "./ops-alerts.js";
import { isTestProject, listTestProjectIds, setTestProjects } from "./test-projects.js";
import { loadTimeline, parseTimelineTypes } from "./timeline.js";
import { plainRowReasons } from "./contacts.js";
import { pmManagesProject } from "./pm-access.js"; // round 7 (lead)

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
export const RETRY_ALL_LIMIT = 30;
export const RETRY_ALL_DAYS = 7;
export const BULK_LIMIT = 200;

export const BULK_ACTIONS = Object.freeze({
  CLIENT_AUTO: "client_auto",
  CLIENT_DRAFT: "client_draft",
  PAUSE: "pause",
  RESUME: "resume",
  TEST_ON: "test_on",
  TEST_OFF: "test_off",
  SET_END_DATE: "set_end_date",
});

const bulkSchema = z
  .object({
    projectIds: z.array(z.string().trim().regex(ID_PATTERN)).min(1).max(BULK_LIMIT),
    action: z.enum(Object.values(BULK_ACTIONS)),
    // "set_end_date" only: the new day (YYYY-MM-DD) and whether the clients are told (off by default).
    endDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    tellClients: z.boolean().optional(),
  })
  .strict();

const sendBodySchema = z.object({ body: z.string().trim().min(1).max(4000).optional() }).strict();

const retryAllSchema = z
  .object({
    projectId: z.string().trim().regex(ID_PATTERN).optional(),
    role: z.enum(["PM", "CLIENT", "FREELANCER"]).optional(),
  })
  .strict();

export const TEST_PROJECT_MESSAGE =
  "This is a test project, so the AI stays off. Mark it as not a test first (AI PM page → Test projects).";

/** Plain words for a messenger.retry result that did not send. */
export const retryErrorOf = (result = {}) => {
  if (result.skipped === "paused") return { status: 409, message: "The AI is paused on this project. Resume it first, then retry." };
  switch (result.error) {
    case "not_found":
    case "missing":
      return { status: 404, message: "Message not found." };
    case "not_failed":
      return { status: 409, message: "This message has no failed delivery to retry." };
    case "test_project":
      return { status: 409, message: "This is a test project, so messages to the client and expert are not sent." };
    case "blocked":
      return {
        status: 409,
        message: `The safety check stopped this message${Array.isArray(result.reasons) && result.reasons.length ? `: ${result.reasons.join(", ")}` : ""}. Edit it in the project before sending.`,
      };
    case "busy":
      return { status: 409, message: "This message is being sent right now. Refresh in a moment." };
    default:
      return null;
  }
};

const parseBody = (schema, body) => {
  const result = schema.safeParse(body ?? {});
  if (!result.success) throw new AppError("Please check the details you sent.", 400, result.error.flatten());
  return result.data;
};

/**
 * @param {import("express").Router} router
 * @param {object} h  helpers from createAiPmRouter
 */
export const registerAiPmOpsRoutes = (router, h) => {
  const { loadActor, requireStaff, db, engine, visibleWhere, canSeeAiProject, aiProjectAccessSelect, loadScopedRow, loadAiProjectForStaff, send, ensureId } = h;
  const now = typeof h.now === "function" ? h.now : () => new Date();

  const messengerOf = async () => {
    const facade = await engine();
    if (typeof facade?.messenger?.retry !== "function") throw new AppError("The AI project manager is not ready yet. Please try again later.", 503);
    return facade.messenger;
  };

  const runLog = async (client, aiProjectId, { action, userId, set = {}, id = aiProjectId, entity = "project", why = null }) => {
    const at = new Date(now());
    try {
      await client.aiPmRunLog.create({
        data: {
          aiProjectId,
          kind: RUN_KIND.MANUAL,
          trigger: `${action}${userId ? `:${userId}` : ""}`,
          startedAt: at,
          finishedAt: at,
          changes: [{ at: at.toISOString(), entity, id, action, by: userId || null, set, ...(why ? { why } : {}) }],
        },
      });
    } catch (error) {
      console.warn("[AI PM] could not write the run log:", error?.message || error);
    }
  };

  /** Ids of the AI projects the actor may see (null = all, for admins). */
  const visibleAiProjectIds = async (actor, client) => {
    if (actor.isAdmin) return null;
    const rows = await client.aiPmProject.findMany({ where: visibleWhere(actor), select: { id: true } });
    return (rows || []).map((row) => row.id);
  };

  /** One AI project by Project.id, when the actor may see it; else a 404 that does not confirm it exists. */
  const visibleAiProjectByProjectId = async (actor, client, rawProjectId) => {
    const projectId = ensureId(rawProjectId, "project id");
    const aiProject = await client.aiPmProject.findUnique({ where: { projectId }, select: aiProjectAccessSelect });
    if (!canSeeAiProject(actor, aiProject)) throw new AppError("AI project manager is not running on this project.", 404);
    return aiProject;
  };

  const retryOne = async (client, messenger, outboxId, actor, { body } = {}) => {
    const result = await messenger.retry(outboxId, { userId: actor.id, ...(body ? { body } : {}) });
    // Every retry that went out is in the project's run log (who, and the status before / after).
    if (result?.outbox?.aiProjectId) {
      await runLog(client, result.outbox.aiProjectId, {
        action: "retry_delivery",
        userId: actor.id,
        entity: "outbox",
        id: outboxId,
        set: { status: result.status, previousStatus: result.previousStatus || null },
      });
    }
    return result;
  };

  const retryView = (result) => {
    const outbox = result?.outbox || null;
    return {
      ok: Boolean(result?.ok),
      status: result?.status || outbox?.status || null,
      previousStatus: result?.previousStatus || null,
      reasons: outbox && outbox.status !== OUTBOX_STATUS.SENT ? plainRowReasons(outbox) : [],
      outbox,
    };
  };

  // ---- failed delivery log -------------------------------------------------------------------------

  router.get(
    "/deliveries/failed",
    requireStaff,
    asyncHandler(async (req, res) => {
      const actor = await loadActor(req);
      const client = await db();
      const filters = parseLogFilters(req.query || {});
      let aiProjectIds;
      if (req.query?.projectId) aiProjectIds = [(await visibleAiProjectByProjectId(actor, client, req.query.projectId)).id];
      else aiProjectIds = await visibleAiProjectIds(actor, client);
      const result = await listFailedDeliveries({ prisma: client, aiProjectIds, ...filters, now: new Date(now()) });
      return send(res, result);
    })
  );

  // ---- retry ----------------------------------------------------------------------------------------

  const retryHandler = async (req, res, actor, row, { body } = {}) => {
    const client = await db();
    const messenger = await messengerOf();
    const result = await retryOne(client, messenger, row.id, actor, { body });
    if (!result?.outbox) {
      const plain = retryErrorOf(result || {});
      if (plain) throw new AppError(plain.message, plain.status);
    }
    return send(res, retryView(result));
  };

  router.post(
    "/outbox/:id/retry",
    requireStaff,
    asyncHandler(async (req, res) => {
      const { actor, row } = await loadScopedRow(req, "aiPmOutbox", "id", "message", { status: true });
      if (!FAILED_STATUSES.includes(row.status)) throw new AppError("This message has no failed delivery to retry.", 409);
      return retryHandler(req, res, actor, row);
    })
  );

  // Pre-guard: "Send now" on a failed or partly failed message retries it (addressed again, only the
  // failed channels). Drafts and blocked messages go on to the existing route.
  router.post(
    "/outbox/:id/send",
    requireStaff,
    asyncHandler(async (req, res, next) => {
      const { actor, row } = await loadScopedRow(req, "aiPmOutbox", "id", "message", { status: true });
      if (!FAILED_STATUSES.includes(row.status)) return next();
      // An edited text (the drafts list) is used while nothing went out yet (messenger.retry).
      const { body } = parseBody(sendBodySchema, req.body);
      return retryHandler(req, res, actor, row, { body });
    })
  );

  let retryAllRunning = false;
  router.post(
    "/deliveries/retry-all",
    requireStaff,
    asyncHandler(async (req, res) => {
      const actor = await loadActor(req);
      const body = parseBody(retryAllSchema, req.body);
      const client = await db();
      if (retryAllRunning) throw new AppError("A retry is already running. Refresh in a minute.", 409);
      let aiProjectIds;
      if (body.projectId) aiProjectIds = [(await visibleAiProjectByProjectId(actor, client, body.projectId)).id];
      else aiProjectIds = await visibleAiProjectIds(actor, client);
      if (Array.isArray(aiProjectIds) && !aiProjectIds.length) return send(res, { tried: 0, fixed: 0, stillFailing: 0, results: [] });
      const rows = await client.aiPmOutbox.findMany({
        where: {
          status: { in: [...FAILED_STATUSES] },
          createdAt: { gte: new Date(new Date(now()).getTime() - RETRY_ALL_DAYS * DAY_MS) },
          ...(body.role ? { toRole: body.role } : {}),
          ...(Array.isArray(aiProjectIds) ? { aiProjectId: { in: aiProjectIds } } : {}),
        },
        orderBy: { createdAt: "desc" },
        take: RETRY_ALL_LIMIT,
        select: { id: true },
      });
      const messenger = await messengerOf();
      retryAllRunning = true;
      const results = [];
      try {
        for (const row of rows || []) {
          try {
            const result = await retryOne(client, messenger, row.id, actor);
            const plain = result?.outbox ? null : retryErrorOf(result || {});
            results.push({ id: row.id, ok: Boolean(result?.ok), status: result?.status || null, error: plain?.message || null });
          } catch (error) {
            results.push({ id: row.id, ok: false, status: null, error: error?.message || "Retry failed" });
          }
        }
      } finally {
        retryAllRunning = false;
      }
      const fixed = results.filter((entry) => entry.status === OUTBOX_STATUS.SENT).length;
      return send(res, { tried: results.length, fixed, stillFailing: results.length - fixed, results });
    })
  );

  // ---- test projects: start / resume refused ----------------------------------------------------------

  router.post(
    "/projects/:projectId/start",
    requireStaff,
    asyncHandler(async (req, _res, next) => {
      const actor = await loadActor(req);
      const projectId = ensureId(req.params.projectId, "project id");
      const client = await db();
      const project = await client.project.findUnique({ where: { id: projectId }, select: { id: true, managerId: true } });
      // Not visible: the existing route answers (404), so nothing about the project is confirmed here.
      if (!project || (!actor.isAdmin && String(project.managerId || "") !== actor.id)) return next();
      if (await isTestProject({ prisma: client, projectId })) throw new AppError(TEST_PROJECT_MESSAGE, 409);
      return next();
    })
  );

  router.post(
    "/projects/:projectId/resume",
    requireStaff,
    asyncHandler(async (req, _res, next) => {
      const { aiProject } = await loadAiProjectForStaff(req);
      const client = await db();
      if (await isTestProject({ prisma: client, projectId: aiProject.projectId })) throw new AppError(TEST_PROJECT_MESSAGE, 409);
      return next();
    })
  );

  // ---- bulk project settings ----------------------------------------------------------------------------

  router.post(
    "/projects/bulk",
    requireStaff,
    asyncHandler(async (req, res) => {
      const actor = await loadActor(req);
      const { projectIds, action, endDate, tellClients } = parseBody(bulkSchema, req.body);
      if (action === BULK_ACTIONS.SET_END_DATE) {
        if (!endDate) throw new AppError("Please pick the new end date.", 400);
        const day = new Date(`${endDate}T12:00:00+05:30`);
        if (Number.isNaN(day.getTime()) || istDateKey(day) !== endDate) throw new AppError("Please pick a valid date.", 400);
        if (!isWorkingDay(day)) throw new AppError("Please pick a working day (Monday to Saturday).", 400);
        if (endDate < istDateKey(new Date(now()))) throw new AppError("Please pick today or a later day.", 400);
      }
      const ids = [...new Set(projectIds)];
      const client = await db();
      const facade = await engine();
      const [projects, aiProjects] = await Promise.all([
        client.project.findMany({ where: { id: { in: ids } }, select: { id: true, title: true, managerId: true } }),
        client.aiPmProject.findMany({
          where: { projectId: { in: ids } },
          select: { id: true, projectId: true, humanPmId: true, status: true, clientMessageMode: true },
        }),
      ]);
      const projectById = new Map((projects || []).map((row) => [row.id, row]));
      const aiByProjectId = new Map((aiProjects || []).map((row) => [row.projectId, row]));
      const allowed = (projectId) => {
        const project = projectById.get(projectId);
        if (!project) return false;
        if (actor.isAdmin) return true;
        const ai = aiByProjectId.get(projectId);
        return pmManagesProject(actor.id, { managerId: project.managerId, humanPmId: ai?.humanPmId }); // round 7 (lead)
      };

      const results = [];
      const result = (projectId, extra) => results.push({ projectId, title: projectById.get(projectId)?.title || null, ...extra });
      const mine = [];
      for (const projectId of ids) {
        if (allowed(projectId)) mine.push(projectId);
        else result(projectId, { ok: false, error: "Not found, or not one of your projects." });
      }

      const testIds = new Set(await listTestProjectIds({ prisma: client }).catch(() => []));

      if (action === BULK_ACTIONS.TEST_ON || action === BULK_ACTIONS.TEST_OFF) {
        const isTest = action === BULK_ACTIONS.TEST_ON;
        if (mine.length) await setTestProjects({ prisma: client, projectIds: mine, isTest, userId: actor.id, now });
        for (const projectId of mine) {
          const ai = aiByProjectId.get(projectId);
          let paused = false;
          if (ai) {
            await runLog(client, ai.id, { action: isTest ? "mark_test" : "unmark_test", userId: actor.id, set: { isTest } });
            if (isTest && ai.status === PROJECT_STATUS.ACTIVE) {
              try {
                await facade.pause(ai.id, { userId: actor.id });
                paused = true;
              } catch (error) {
                console.warn("[AI PM] could not pause a test project:", error?.message || error);
              }
            }
          }
          result(projectId, { ok: true, isTest, ...(paused ? { paused: true } : {}) });
        }
        return send(res, summaryOf(action, results));
      }

      for (const projectId of mine) {
        const ai = aiByProjectId.get(projectId);
        if (!ai) {
          result(projectId, { ok: false, skipped: "The AI is not running on this project." });
          continue;
        }
        try {
          if (action === BULK_ACTIONS.CLIENT_AUTO || action === BULK_ACTIONS.CLIENT_DRAFT) {
            const mode = action === BULK_ACTIONS.CLIENT_AUTO ? MESSAGE_MODE.AUTO : MESSAGE_MODE.DRAFT;
            if (ai.clientMessageMode === mode) {
              result(projectId, { ok: true, skipped: "Already set." });
              continue;
            }
            await facade.setModes(ai.id, { clientMessageMode: mode }, { userId: actor.id });
            result(projectId, { ok: true, clientMessageMode: mode });
          } else if (action === BULK_ACTIONS.SET_END_DATE) {
            if (![PROJECT_STATUS.ACTIVE, PROJECT_STATUS.PAUSED].includes(ai.status)) {
              result(projectId, { ok: true, skipped: "The AI PM's work on this project is over." });
              continue;
            }
            const changed = await facade.setEndDate(ai.id, { date: endDate, tellClient: tellClients === true, userId: actor.id });
            if (changed?.unchanged) result(projectId, { ok: true, skipped: "Already ends on that day." });
            else {
              result(projectId, {
                ok: true,
                endDate,
                ...(changed?.laterPart ? { warning: "A part is still due after this date." } : {}),
                ...(changed?.clientNotice ? { clientNotice: changed.clientNotice.error ? "The client could not be told." : `The note to the client ${changed.clientNotice.words}.` } : {}),
              });
            }
          } else if (action === BULK_ACTIONS.PAUSE) {
            if (ai.status !== PROJECT_STATUS.ACTIVE) {
              result(projectId, { ok: true, skipped: ai.status === PROJECT_STATUS.PAUSED ? "Already paused." : "The AI is not running." });
              continue;
            }
            await facade.pause(ai.id, { userId: actor.id });
            result(projectId, { ok: true, status: PROJECT_STATUS.PAUSED });
          } else if (action === BULK_ACTIONS.RESUME) {
            if (testIds.has(projectId) || (await isTestProject({ prisma: client, projectId }))) {
              result(projectId, { ok: false, skipped: "Test project: the AI stays off." });
              continue;
            }
            if (ai.status !== PROJECT_STATUS.PAUSED) {
              result(projectId, { ok: true, skipped: ai.status === PROJECT_STATUS.ACTIVE ? "Already running." : "The AI is not paused." });
              continue;
            }
            await facade.resume(ai.id, { userId: actor.id });
            result(projectId, { ok: true, status: PROJECT_STATUS.ACTIVE });
          }
        } catch (error) {
          result(projectId, { ok: false, error: error?.message || "Could not change this project." });
        }
      }
      return send(res, summaryOf(action, results));
    })
  );

  // ---- list flags, test projects, timeline -------------------------------------------------------------

  router.get(
    "/ops/flags",
    requireStaff,
    asyncHandler(async (req, res) => {
      const actor = await loadActor(req);
      const client = await db();
      const select = { id: true, projectId: true, status: true, endDate: true, settings: true };
      let aiProjects;
      if (req.query?.projectId) {
        const one = await visibleAiProjectByProjectId(actor, client, req.query.projectId);
        aiProjects = await client.aiPmProject.findMany({ where: { id: one.id }, select });
      } else {
        aiProjects = await client.aiPmProject.findMany({ where: visibleWhere(actor), orderBy: { updatedAt: "desc" }, take: 300, select });
      }
      const testProjectIds = await listTestProjectIds({ prisma: client }).catch(() => []);
      const flags = await loadOpsFlags({ prisma: client, aiProjects: aiProjects || [], now: new Date(now()), testProjectIds });
      const visible = new Set((aiProjects || []).map((row) => row.projectId));
      return send(res, { flags, testProjectIds: actor.isAdmin ? testProjectIds : testProjectIds.filter((id) => visible.has(id)) });
    })
  );

  router.get(
    "/test-projects",
    requireStaff,
    asyncHandler(async (req, res) => {
      const actor = await loadActor(req);
      const client = await db();
      const ids = await listTestProjectIds({ prisma: client }).catch(() => []);
      if (!ids.length) return send(res, []);
      const [projects, aiProjects] = await Promise.all([
        client.project.findMany({ where: { id: { in: ids } }, select: { id: true, title: true, managerId: true } }),
        client.aiPmProject.findMany({ where: { projectId: { in: ids } }, select: { id: true, projectId: true, status: true, humanPmId: true } }),
      ]);
      const aiByProjectId = new Map((aiProjects || []).map((row) => [row.projectId, row]));
      return send(
        res,
        (projects || [])
          .filter((project) => {
            if (actor.isAdmin) return true;
            const ai = aiByProjectId.get(project.id);
            return pmManagesProject(actor.id, { managerId: project.managerId, humanPmId: ai?.humanPmId }); // round 7 (lead)
          })
          .map((project) => {
            const ai = aiByProjectId.get(project.id) || null;
            return { projectId: project.id, title: project.title || "Untitled project", hasAi: Boolean(ai), aiStatus: ai?.status || null };
          })
      );
    })
  );

  router.get(
    "/projects/:projectId/timeline",
    requireStaff,
    asyncHandler(async (req, res) => {
      const { aiProject } = await loadAiProjectForStaff(req);
      const client = await db();
      const full = (await client.aiPmProject.findUnique({ where: { id: aiProject.id }, select: { id: true, projectId: true, startDate: true } })) || aiProject;
      const limit = Number(req.query?.limit);
      const max = Number.isFinite(limit) && limit > 0 ? limit : 200;
      // Round 4 (E2): the whole project timeline (AI events + chat, payments, proposals, people changes);
      // the AI-only one if the project part cannot be read.
      try {
        const { loadProjectTimeline, parseProjectTimelineTypes } = await import("../projects/project-timeline.js");
        const merged = full.projectId
          ? await loadProjectTimeline({ prisma: client, projectId: full.projectId, aiProject: full, types: parseProjectTimelineTypes(req.query?.types), limit: max })
          : null;
        if (merged) return send(res, merged);
      } catch {
        // below
      }
      const result = await loadTimeline({
        prisma: client,
        aiProject: full,
        types: parseTimelineTypes(req.query?.types),
        limit: max,
      });
      return send(res, result);
    })
  );
};

const summaryOf = (action, results) => ({
  action,
  results,
  counts: {
    changed: results.filter((entry) => entry.ok && !entry.skipped).length,
    skipped: results.filter((entry) => entry.skipped).length,
    failed: results.filter((entry) => !entry.ok && !entry.skipped).length,
  },
});
