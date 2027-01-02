// HTTP routes of the AI project manager, mounted at /api/ai-pm (see CONTRACTS.md section E).
//
// Staff (PROJECT_MANAGER sees only projects where they are humanPmId or project.managerId;
// ADMIN / SUBADMIN see all):
//   GET    /status                                 enabled flag, model, counts
//   POST   /test-message                           test WhatsApp + email to the signed-in staff member
//   GET    /projects                               AI-run projects + counts
//   GET    /projects/:projectId/record             the project record (engine.getRecord, PM audience)
//   POST   /projects/:projectId/start              { clientMessageMode? } (default: AI PM Control → Rules)
//   GET    /startable                              paid projects in progress with an expert, AI not running yet
//   POST   /start-all                              { clientMessageMode? } start the AI on all of them (background;
//                                                  default mode: AI PM Control → Rules)
//   POST   /projects/:projectId/pause|resume|takeover|handback
//   PATCH  /projects/:projectId/modes              { clientMessageMode?, freelancerMessageMode? }
//   PATCH  /projects/:projectId/tasks/:taskId      { title?, description?, doneDefinition?, dueDate?, status?, waitingOn?, order?, countsAsRound? }
//   PATCH  /projects/:projectId/phases/:phaseId    { name?, dueDate? }
//   POST   /projects/:projectId/tasks              { phaseId, title, description?, doneDefinition?, dueDate?, waitingOn? }
//   POST   /projects/:projectId/run                { kind: "daily" | "followup" | "event" }
//   POST   /outbox/:id/send                        { body? }
//   POST   /outbox/:id/discard
//   POST   /escalations/:id/resolve                { decision, instruction? }
//   POST   /phases/:phaseId/confirm-payment
//   GET    /escalations?status=OPEN                inbox across visible projects
//   WS-A (ops-router.js): GET /deliveries/failed, POST /outbox/:id/retry, POST /deliveries/retry-all,
//   POST /projects/bulk, GET /ops/flags, GET /test-projects, GET /projects/:projectId/timeline
//   (WS-C, decision-routes.js) GET /decision-actions, GET /decisions, GET /workload,
//   POST /escalations/bulk-resolve { ids, note? }, POST /escalations/:id/action { action, date?, text?, note?,
//   tellClient?, close? }; task and phase PATCH also take tellClient (a later date tells the client)
// Admin only (role ADMIN):
//   GET /sops, GET|PUT|DELETE /sops/:serviceKey, POST /sops/seed { overwrite? }
// Client (project owner only):
//   GET  /client/projects/:projectId               client-safe record (or null when no AI PM)
//   POST /client/projects/:projectId/approve       { phaseId } | { taskId }
//     -> engine.handleEvent(aiProjectId, { type: "client_approval", phaseId?, taskId?, userId })
// Expert (the project's hired expert only; round 5, P4):
//   GET  /expert/projects/:projectId/client-waits  { items: [{ key, state: "waiting"|"client"|"received", label, dueDate }] }
//                                                  (no AI PM on the project → { items: [] })
//
// Money is never returned: every response passes through stripMoney().

import { Router } from "express";
import { z } from "zod";
import { AppError } from "../../utils/app-error.js";
import { asyncHandler } from "../../utils/async-handler.js";
import { registerDecisionRoutes } from "./decision-routes.js"; // WS-C
import {
  ESCALATION_STATUS,
  MESSAGE_MODE,
  OUTBOX_STATUS,
  PAYMENT_STEP,
  PHASE_STATUS,
  TASK_STATUS,
  WAITING_ON,
  COMPLETED_TASK_STATUSES,
  isAiPmEnabled,
  isAiPmAutoStartEnabled,
} from "./constants.js";
import { registerAiPmOpsRoutes } from "./ops-router.js"; // WS-A
import { clientWaitsForExpert } from "./client-inputs.js"; // round 5 (P4)
import { loadTaskProgress } from "../projects/project-health.js"; // round 7 (S1): one "tasks done" count
import { pmManagesProject, pmVisibleAiProjectsWhere } from "./pm-access.js"; // round 7 (lead)

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const SERVICE_KEY_PATTERN = /^[a-z0-9_]{2,60}$/; // same rule as sop-library.js
const MONEY_KEYS = new Set([
  "budget",
  "spent",
  "amount",
  "budgetsummary",
  "price",
  "payout",
  "margin",
  "commission",
  "platformfee",
  "freelancerpayout",
  "totalamount",
  "paidamount",
]);

const STAFF_ROLES = ["ADMIN", "SUBADMIN", "PROJECT_MANAGER"];

/** Removes every money-looking field from a value, at any depth. */
export const stripMoney = (value, depth = 0) => {
  if (depth > 20 || value === null || value === undefined) return value;
  if (value instanceof Date) return value;
  if (Array.isArray(value)) return value.map((entry) => stripMoney(entry, depth + 1));
  if (typeof value === "object") {
    const out = {};
    for (const [key, entry] of Object.entries(value)) {
      if (MONEY_KEYS.has(key.toLowerCase())) continue;
      out[key] = stripMoney(entry, depth + 1);
    }
    return out;
  }
  return value;
};

const ensureId = (value, label = "id") => {
  const text = String(value ?? "").trim();
  if (!ID_PATTERN.test(text)) throw new AppError(`Invalid ${label}`, 400);
  return text;
};

const parseBody = (schema, body) => {
  const result = schema.safeParse(body ?? {});
  if (!result.success) {
    throw new AppError("Please check the details you sent.", 400, result.error.flatten());
  }
  return result.data;
};

const dateInput = z
  .union([z.string().trim().min(1), z.null()])
  .refine((value) => value === null || !Number.isNaN(new Date(value).getTime()), "Invalid date")
  .transform((value) => (value === null ? null : new Date(value)));

const modeEnum = z.enum([MESSAGE_MODE.DRAFT, MESSAGE_MODE.AUTO]);
const taskStatusEnum = z.enum(Object.values(TASK_STATUS));
const waitingOnEnum = z.enum(Object.values(WAITING_ON));

const startSchema = z.object({ clientMessageMode: modeEnum.optional() }).strict();
const startAllSchema = z.object({ clientMessageMode: modeEnum.optional() }).strict();
// One press of "start on all" starts at most this many projects (the rest on the next press / tick).
const START_ALL_LIMIT = 50;
const modesSchema = z
  .object({ clientMessageMode: modeEnum.optional(), freelancerMessageMode: modeEnum.optional() })
  .strict()
  .refine((value) => value.clientMessageMode || value.freelancerMessageMode, "Nothing to change");
const taskPatchSchema = z
  .object({
    title: z.string().trim().min(1).max(300).optional(),
    description: z.string().max(5000).nullable().optional(),
    doneDefinition: z.string().max(2000).nullable().optional(),
    dueDate: dateInput.optional(),
    status: taskStatusEnum.optional(),
    waitingOn: waitingOnEnum.optional(),
    order: z.number().int().min(0).max(10000).optional(),
    countsAsRound: z.boolean().optional(), // WS-B1: a client change uses a change round (true) or is rework (false)
    tellClient: z.boolean().optional(), // WS-C
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Nothing to change");
const phasePatchSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    dueDate: dateInput.optional(),
    tellClient: z.boolean().optional(), // WS-C
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Nothing to change");
const addTaskSchema = z
  .object({
    phaseId: z.string().regex(ID_PATTERN),
    title: z.string().trim().min(1).max(300),
    description: z.string().max(5000).optional(),
    doneDefinition: z.string().max(2000).optional(),
    dueDate: dateInput.optional(),
    waitingOn: waitingOnEnum.optional(),
  })
  .strict();
const runSchema = z.object({ kind: z.enum(["daily", "followup", "event"]) }).strict();
const sendDraftSchema = z.object({ body: z.string().trim().min(1).max(4000).optional() }).strict();
const resolveSchema = z
  .object({
    decision: z.enum([ESCALATION_STATUS.APPROVED, ESCALATION_STATUS.REJECTED, ESCALATION_STATUS.RESOLVED]),
    instruction: z.string().trim().max(2000).optional(),
  })
  .strict();
const clientApproveSchema = z
  .object({
    phaseId: z.string().regex(ID_PATTERN).optional(),
    taskId: z.string().regex(ID_PATTERN).optional(),
  })
  .strict()
  .refine((value) => Boolean(value.phaseId) !== Boolean(value.taskId), "Send either phaseId or taskId");
const sopStepSchema = z
  .object({
    id: z.union([z.string(), z.number()]).optional(),
    title: z.string().trim().min(1).max(300),
    doneDefinition: z.string().max(2000).optional().nullable(),
    typicalDays: z.number().min(0).max(365).optional().nullable(),
  })
  .passthrough();
const sopPhaseSchema = z
  .object({
    id: z.union([z.string(), z.number()]).optional(),
    name: z.string().trim().min(1).max(200),
    order: z.number().int().min(0).max(1000).optional(),
    steps: z.array(sopStepSchema).max(100),
  })
  .passthrough();
const sopSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    phases: z.array(sopPhaseSchema).min(1).max(50),
    keywords: z.array(z.string().trim().min(1).max(80)).max(100).optional(),
    active: z.boolean().optional(),
  })
  .strict();
const seedSchema = z.object({ overwrite: z.boolean().optional() }).strict();

const userIdOf = (req) => req.user?.id || req.user?.sub || null;

const notReady = (error) => {
  const wrapped = new AppError("The AI project manager is not ready yet. Please try again later.", 503);
  wrapped.cause = error;
  return wrapped;
};

/**
 * @param {object} deps
 * @param {() => Promise<object>|object} deps.getEngine       engine facade (CONTRACTS.md section D)
 * @param {() => Promise<object>|object} deps.getSopLibrary   SOP library (section A)
 * @param {() => Promise<object>|object} [deps.getPlanStore]  plan store (section A), used for edits when
 *                                                            the engine has no editTask/editPhase/addTask
 * @param {object|(() => Promise<object>)} deps.prisma        Prisma client (or a fake), or a getter
 * @param {import("express").RequestHandler} [deps.authenticate] sets req.user (defaults to none: tests)
 * @param {() => string} [deps.resolveModel]
 * @param {object} [deps.env]
 */
export const createAiPmRouter = ({
  getEngine,
  getSopLibrary,
  getPlanStore,
  prisma,
  authenticate,
  resolveModel,
  env = process.env,
} = {}) => {
  const router = Router();

  // Feature switch: while AI_PM_ENABLED is not "true" every action that could start the AI or send a
  // message is refused. Pages still load (read-only), and admins can still prepare SOPs.
  router.use((req, res, next) => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
    if (/^\/sops(\/|$)/.test(req.path)) return next();
    if (isAiPmEnabled(env)) return next();
    return res.status(503).json({ message: "The AI project manager is switched off on this server (AI_PM_ENABLED)." });
  });

  const db = async () => (typeof prisma === "function" ? await prisma() : prisma);
  const engine = async () => {
    try {
      const value = await getEngine();
      if (!value) throw new Error("engine missing");
      return value;
    } catch (error) {
      throw notReady(error);
    }
  };
  const sopLibrary = async () => {
    try {
      const value = await getSopLibrary();
      if (!value) throw new Error("sop library missing");
      return value;
    } catch (error) {
      throw notReady(error);
    }
  };
  const planStore = async () => {
    if (!getPlanStore) throw notReady(new Error("plan store missing"));
    try {
      const value = await getPlanStore();
      if (!value) throw new Error("plan store missing");
      return value;
    } catch (error) {
      throw notReady(error);
    }
  };

  // ---- actor + access helpers ------------------------------------------------------------------

  const loadActor = async (req) => {
    if (req.aiPmActor) return req.aiPmActor;
    const userId = userIdOf(req);
    if (!userId) throw new AppError("Authentication required", 401);
    const client = await db();
    const user = await client.user.findUnique({
      where: { id: String(userId) },
      select: { id: true, role: true, roles: true, status: true },
    });
    if (!user || String(user.status || "ACTIVE").toUpperCase() !== "ACTIVE") {
      throw new AppError("Access denied.", 403);
    }
    const roles = new Set(
      [user.role, ...(Array.isArray(user.roles) ? user.roles : [])]
        .map((role) => String(role || "").toUpperCase())
        .filter(Boolean)
    );
    const actor = {
      id: String(user.id),
      roles,
      isAdmin: roles.has("ADMIN") || roles.has("SUBADMIN"),
      isSuperAdmin: roles.has("ADMIN"),
      isPm: roles.has("PROJECT_MANAGER"),
    };
    req.aiPmActor = actor;
    return actor;
  };

  const requireStaff = asyncHandler(async (req, _res, next) => {
    const actor = await loadActor(req);
    if (!STAFF_ROLES.some((role) => actor.roles.has(role))) {
      throw new AppError("Access denied. Project Manager permissions required.", 403);
    }
    next();
  });

  const requireAdminOnly = asyncHandler(async (req, _res, next) => {
    const actor = await loadActor(req);
    if (!actor.isSuperAdmin) throw new AppError("Access denied: Admin privileges required.", 403);
    next();
  });

  /** Prisma where-clause for AI projects the actor may see. */
  // round 7 (lead): the project's manager, like every other PM page (pm-access.js)
  const visibleWhere = (actor) => (actor.isAdmin ? {} : pmVisibleAiProjectsWhere(actor.id));

  const canSeeAiProject = (actor, aiProject) =>
    Boolean(aiProject) &&
    (actor.isAdmin || pmManagesProject(actor.id, { managerId: aiProject.project?.managerId, humanPmId: aiProject.humanPmId }));

  const aiProjectAccessSelect = {
    id: true,
    projectId: true,
    humanPmId: true,
    status: true,
    project: { select: { id: true, managerId: true, ownerId: true } },
  };

  // Not visible and missing look the same, so ids of other PMs' projects are not confirmed.
  const loadAiProjectForStaff = async (req) => {
    const actor = await loadActor(req);
    const projectId = ensureId(req.params.projectId, "project id");
    const client = await db();
    const aiProject = await client.aiPmProject.findUnique({
      where: { projectId },
      select: aiProjectAccessSelect,
    });
    if (!canSeeAiProject(actor, aiProject)) {
      throw new AppError("AI project manager is not running on this project.", 404);
    }
    return { actor, aiProject };
  };

  const loadScopedRow = async (req, model, idParam, label, extraSelect) => {
    const actor = await loadActor(req);
    const id = ensureId(req.params[idParam], `${label} id`);
    const client = await db();
    const row = await client[model].findUnique({
      where: { id },
      select: { id: true, aiProjectId: true, ...extraSelect, aiProject: { select: aiProjectAccessSelect } },
    });
    if (!row || !canSeeAiProject(actor, row.aiProject)) {
      throw new AppError(`${label[0].toUpperCase()}${label.slice(1)} not found.`, 404);
    }
    return { actor, row };
  };

  const send = (res, data, status = 200) => res.status(status).json({ data: stripMoney(data ?? null) });

  const callEngine = async (method, ...args) => {
    const facade = await engine();
    if (typeof facade[method] !== "function") throw notReady(new Error(`engine.${method} missing`));
    return facade[method](...args);
  };

  /** Client message mode for projects started now: the request's, else AI PM Control → Rules (DRAFT by default). */
  const startClientMode = async (requested) => {
    if (requested) return requested;
    try {
      const facade = await engine();
      const rules = typeof facade.getRules === "function" ? await facade.getRules() : null;
      if (Object.values(MESSAGE_MODE).includes(rules?.newProjectClientMode)) return rules.newProjectClientMode;
    } catch (error) {
      console.warn("[AI PM] could not read the AI PM Control rules:", error?.message || error);
    }
    return MESSAGE_MODE.DRAFT;
  };

  // ---- auth ------------------------------------------------------------------------------------

  if (authenticate) router.use(authenticate);

  // ---- client (project owner) --------------------------------------------------------------------

  const loadAiProjectForClient = async (req) => {
    const userId = userIdOf(req);
    if (!userId) throw new AppError("Authentication required", 401);
    const projectId = ensureId(req.params.projectId, "project id");
    const client = await db();
    const project = await client.project.findUnique({
      where: { id: projectId },
      select: { id: true, ownerId: true },
    });
    if (!project || String(project.ownerId) !== String(userId)) {
      throw new AppError("Project not found.", 404);
    }
    const aiProject = await client.aiPmProject.findUnique({
      where: { projectId },
      select: { id: true, projectId: true, status: true },
    });
    return { userId: String(userId), aiProject };
  };

  router.get(
    "/client/projects/:projectId",
    asyncHandler(async (req, res) => {
      const { aiProject } = await loadAiProjectForClient(req);
      if (!aiProject) return send(res, null);
      const record = await callEngine("getRecord", aiProject.id, { audience: "CLIENT" });
      return send(res, record);
    })
  );

  router.post(
    "/client/projects/:projectId/approve",
    asyncHandler(async (req, res) => {
      const { userId, aiProject } = await loadAiProjectForClient(req);
      if (!aiProject) throw new AppError("AI project manager is not running on this project.", 404);
      const body = parseBody(clientApproveSchema, req.body);
      const client = await db();
      if (body.phaseId) {
        const phase = await client.aiPmPhase.findFirst({
          where: { id: body.phaseId, aiProjectId: aiProject.id },
          select: { id: true, status: true },
        });
        if (!phase) throw new AppError("Phase not found.", 404);
        if (phase.status !== PHASE_STATUS.AWAITING_APPROVAL) {
          throw new AppError("This phase is not waiting for your approval.", 409);
        }
      } else {
        const task = await client.aiPmTask.findFirst({
          where: { id: body.taskId, aiProjectId: aiProject.id },
          select: { id: true, status: true },
        });
        if (!task) throw new AppError("Task not found.", 404);
        if (task.status !== TASK_STATUS.VERIFIED) {
          throw new AppError("This item is not waiting for your approval.", 409);
        }
      }
      const result = await callEngine("handleEvent", aiProject.id, {
        type: "client_approval",
        phaseId: body.phaseId || null,
        taskId: body.taskId || null,
        userId,
      });
      return send(res, { ok: true, result: result ?? null });
    })
  );

  // ---- expert (round 5, P4): the steps that wait for the client, for the expert's project page -----------

  router.get(
    "/expert/projects/:projectId/client-waits",
    asyncHandler(async (req, res) => {
      const userId = userIdOf(req);
      if (!userId) throw new AppError("Authentication required", 401);
      const projectId = ensureId(req.params.projectId, "project id");
      const client = await db();
      const aiProject = await client.aiPmProject.findUnique({
        where: { projectId },
        select: { id: true, freelancerId: true, settings: true },
      });
      if (!aiProject) return send(res, { items: [] });
      if (!aiProject.freelancerId || String(aiProject.freelancerId) !== String(userId)) throw new AppError("Project not found.", 404);
      const tasks = await client.aiPmTask.findMany({
        where: { aiProjectId: aiProject.id },
        select: { id: true, sopTaskKey: true, title: true, order: true, status: true, waitingOn: true, dueDate: true, isChangeRequest: true },
      });
      const settings = aiProject.settings && typeof aiProject.settings === "object" ? aiProject.settings : {};
      return send(res, { items: clientWaitsForExpert({ tasks, settings }) });
    })
  );

  // ---- admin SOP library ---------------------------------------------------------------------------

  const ensureServiceKey = (value) => {
    const key = String(value ?? "").trim().toLowerCase();
    if (!SERVICE_KEY_PATTERN.test(key)) throw new AppError("Invalid service key", 400);
    return key;
  };

  router.get(
    "/sops",
    requireAdminOnly,
    asyncHandler(async (_req, res) => send(res, await (await sopLibrary()).list()))
  );

  router.post(
    "/sops/seed",
    requireAdminOnly,
    asyncHandler(async (req, res) => {
      const body = parseBody(seedSchema, req.body);
      const result = await (await sopLibrary()).seedDefaults({ overwrite: Boolean(body.overwrite) });
      return send(res, result ?? { ok: true });
    })
  );

  router.get(
    "/sops/:serviceKey",
    requireAdminOnly,
    asyncHandler(async (req, res) => {
      const sop = await (await sopLibrary()).get(ensureServiceKey(req.params.serviceKey));
      if (!sop) throw new AppError("SOP not found.", 404);
      return send(res, sop);
    })
  );

  router.put(
    "/sops/:serviceKey",
    requireAdminOnly,
    asyncHandler(async (req, res) => {
      const actor = await loadActor(req);
      const key = ensureServiceKey(req.params.serviceKey);
      const body = parseBody(sopSchema, req.body);
      const saved = await (await sopLibrary()).upsert(key, body, { userId: actor.id });
      return send(res, saved);
    })
  );

  router.delete(
    "/sops/:serviceKey",
    requireAdminOnly,
    asyncHandler(async (req, res) => {
      const key = ensureServiceKey(req.params.serviceKey);
      const library = await sopLibrary();
      const existing = await library.get(key);
      if (!existing) throw new AppError("SOP not found.", 404);
      await library.remove(key);
      return send(res, { ok: true, serviceKey: key });
    })
  );

  // WS-A: failed delivery log, retry, bulk project settings, test projects, list flags and the project
  // timeline (ops-router.js). Registered before the staff routes: its pre-guards on /outbox/:id/send and
  // /projects/:projectId/start|resume run first and call next() when they do not apply.
  registerAiPmOpsRoutes(router, {
    loadActor,
    requireStaff,
    db,
    engine,
    visibleWhere,
    canSeeAiProject,
    aiProjectAccessSelect,
    loadScopedRow,
    loadAiProjectForStaff,
    send,
    ensureId,
  });

  // ---- staff ---------------------------------------------------------------------------------------

  router.get(
    "/status",
    requireStaff,
    asyncHandler(async (req, res) => {
      const actor = await loadActor(req);
      const client = await db();
      const where = visibleWhere(actor);
      // One meaning on every PM page (project-health.js): open decisions = OPEN escalations; drafts = DRAFT
      // rows only; BLOCKED and FAILED rows are their own count ("failed or blocked"), never drafts.
      // round 7 (S1): "Projects waiting for a decision" counts projects (not decisions), like Home and the
      // Projects list (src/shared/lib/project-attention.js); deleted projects are left out, as on Home.
      const [activeProjects, totalProjects, openEscalations, draftsWaiting, failedOrBlocked, decisionRows] = await Promise.all([
        client.aiPmProject.count({ where: { ...where, status: "ACTIVE" } }),
        client.aiPmProject.count({ where }),
        client.aiPmEscalation.count({ where: { status: ESCALATION_STATUS.OPEN, aiProject: where } }),
        client.aiPmOutbox.count({ where: { status: OUTBOX_STATUS.DRAFT, aiProject: where } }),
        client.aiPmOutbox.count({ where: { status: { in: [OUTBOX_STATUS.BLOCKED, OUTBOX_STATUS.FAILED] }, aiProject: where } }),
        client.aiPmEscalation.findMany({
          where: { status: ESCALATION_STATUS.OPEN, aiProject: { ...where, project: { deletedAt: null } } },
          select: { aiProjectId: true },
          distinct: ["aiProjectId"],
        }),
      ]);
      const projectsWaitingForDecision = new Set((Array.isArray(decisionRows) ? decisionRows : []).map((row) => row.aiProjectId)).size;
      let model = String(env.AI_PM_MODEL || "").trim();
      if (!model && resolveModel) {
        try {
          model = resolveModel();
        } catch {
          model = "";
        }
      }
      return send(res, {
        enabled: isAiPmEnabled(env),
        autoStart: isAiPmAutoStartEnabled(env),
        llm: Boolean(String(env.OPENROUTER_API_KEY || env.OPENAI_API_KEY || "").trim()),
        model: model || null,
        counts: { activeProjects, totalProjects, openEscalations, draftsWaiting, projectsWaitingForDecision },
        failedOrBlocked,
      });
    })
  );

  // Self-test: a message to the signed-in admin / project manager (their own phone and email), sent
  // the same way the AI's messages to experts are. Once every 30 seconds per person.
  const lastTestAt = new Map();
  router.post(
    "/test-message",
    requireStaff,
    asyncHandler(async (req, res) => {
      const actor = await loadActor(req);
      const now = Date.now();
      if (now - (lastTestAt.get(actor.id) || 0) < 30000) throw new AppError("Please wait a few seconds before sending another test.", 429);
      lastTestAt.set(actor.id, now);
      const client = await db();
      const user = await client.user.findUnique({
        where: { id: actor.id },
        select: { id: true, fullName: true, email: true, phoneNumber: true, phone: true },
      });
      if (!user) throw new AppError("Account not found.", 404);
      const facade = await engine();
      if (typeof facade.messenger?.sendTest !== "function") throw notReady(new Error("messenger.sendTest missing"));
      const result = await facade.messenger.sendTest({ user });
      return send(res, {
        phone: user.phoneNumber || user.phone || null,
        email: user.email || null,
        whatsappDryRun: String(env.AI_PM_WHATSAPP_DRY_RUN || "").trim().toLowerCase() === "true",
        deliveries: result?.deliveries || [],
      });
    })
  );

  router.get(
    "/projects",
    requireStaff,
    asyncHandler(async (req, res) => {
      const actor = await loadActor(req);
      const client = await db();
      const aiProjects = await client.aiPmProject.findMany({
        where: visibleWhere(actor),
        orderBy: { updatedAt: "desc" },
        take: 300,
        select: {
          id: true,
          projectId: true,
          status: true,
          serviceKey: true,
          freelancerId: true,
          clientId: true,
          humanPmId: true,
          startDate: true,
          endDate: true,
          clientMessageMode: true,
          freelancerMessageMode: true,
          takeoverById: true,
          lastRunAt: true,
          lastDailyRunDate: true,
          project: {
            select: { id: true, title: true, status: true, owner: { select: { id: true, fullName: true } } },
          },
        },
      });
      const ids = aiProjects.map((entry) => entry.id);
      const freelancerIds = [...new Set(aiProjects.map((entry) => entry.freelancerId).filter(Boolean))];

      const [taskGroups, escalationGroups, draftGroups, freelancers] = ids.length
        ? await Promise.all([
            client.aiPmTask.groupBy({
              by: ["aiProjectId", "status"],
              where: { aiProjectId: { in: ids } },
              _count: { _all: true },
            }),
            client.aiPmEscalation.groupBy({
              by: ["aiProjectId"],
              where: { aiProjectId: { in: ids }, status: ESCALATION_STATUS.OPEN },
              _count: { _all: true },
            }),
            client.aiPmOutbox.groupBy({
              by: ["aiProjectId", "status"],
              where: { aiProjectId: { in: ids }, status: { in: [OUTBOX_STATUS.DRAFT, OUTBOX_STATUS.BLOCKED, OUTBOX_STATUS.FAILED] } },
              _count: { _all: true },
            }),
            freelancerIds.length
              ? client.user.findMany({ where: { id: { in: freelancerIds } }, select: { id: true, fullName: true } })
              : [],
          ])
        : [[], [], [], []];

      const countOf = (group) => Number(group?._count?._all ?? group?._count ?? 0);
      const byProject = new Map(ids.map((id) => [id, { pending: 0, completed: 0, openEscalations: 0, draftsWaiting: 0 }]));
      for (const group of taskGroups) {
        const counts = byProject.get(group.aiProjectId);
        if (!counts || group.status === TASK_STATUS.CANCELLED) continue;
        if (COMPLETED_TASK_STATUSES.includes(group.status)) counts.completed += countOf(group);
        else counts.pending += countOf(group);
      }
      for (const group of escalationGroups) {
        const counts = byProject.get(group.aiProjectId);
        if (counts) counts.openEscalations += countOf(group);
      }
      // Drafts = DRAFT only; BLOCKED / FAILED are counted apart (failedOrBlocked on each row).
      const failedOrBlocked = new Map();
      for (const group of draftGroups) {
        const counts = byProject.get(group.aiProjectId);
        if (!counts) continue;
        if (group.status === OUTBOX_STATUS.DRAFT) counts.draftsWaiting += countOf(group);
        else failedOrBlocked.set(group.aiProjectId, (failedOrBlocked.get(group.aiProjectId) || 0) + countOf(group));
      }
      const freelancerNames = new Map(freelancers.map((user) => [user.id, user.fullName]));
      // round 7 (S1): tasks done of all tasks is the project health's count (the merged SOP + AI list, done
      // when either side says so), so the list shows the same number as Home and the project page. The old
      // count (AI tasks COMPLETED only, over every AI task) is used only when that cannot be read.
      const progress = await loadTaskProgress(client, aiProjects.map((entry) => entry.projectId)).catch((error) => {
        console.warn("[ai-pm] task progress for the AI list could not be read:", error?.message || error);
        return new Map();
      });
      for (const entry of aiProjects) {
        const shared = progress.get(String(entry.projectId));
        const counts = byProject.get(entry.id);
        if (!shared || !counts) continue;
        counts.completed = shared.done;
        counts.pending = Math.max(0, shared.total - shared.done);
        counts.tasksDone = shared.done;
        counts.tasksTotal = shared.total;
      }

      return send(
        res,
        aiProjects.map((entry) => ({
          id: entry.id,
          projectId: entry.projectId,
          title: entry.project?.title || "Untitled project",
          projectStatus: entry.project?.status || null,
          status: entry.status,
          serviceKey: entry.serviceKey,
          clientName: entry.project?.owner?.fullName || null,
          freelancerName: freelancerNames.get(entry.freelancerId) || null,
          waitingForExpert: !entry.freelancerId, // WS-E: paid before an expert was hired
          startDate: entry.startDate,
          endDate: entry.endDate,
          clientMessageMode: entry.clientMessageMode,
          freelancerMessageMode: entry.freelancerMessageMode,
          takenOver: Boolean(entry.takeoverById),
          lastRunAt: entry.lastRunAt,
          lastDailyRunDate: entry.lastDailyRunDate,
          counts: byProject.get(entry.id),
          failedOrBlocked: failedOrBlocked.get(entry.id) || 0,
        }))
      );
    })
  );

  router.get(
    "/escalations",
    requireStaff,
    asyncHandler(async (req, res) => {
      const actor = await loadActor(req);
      const rawStatus = String(req.query.status || ESCALATION_STATUS.OPEN).toUpperCase();
      const statusFilter =
        rawStatus === "ALL"
          ? {}
          : Object.values(ESCALATION_STATUS).includes(rawStatus)
            ? { status: rawStatus }
            : null;
      if (!statusFilter) throw new AppError("Invalid status", 400);
      const client = await db();
      const rows = await client.aiPmEscalation.findMany({
        where: { ...statusFilter, aiProject: visibleWhere(actor) },
        orderBy: { createdAt: "desc" },
        take: 200,
        select: {
          id: true,
          aiProjectId: true,
          type: true,
          title: true,
          whatHappened: true,
          triedSoFar: true,
          decisionNeeded: true,
          relatedTaskId: true,
          relatedPhaseId: true,
          status: true,
          pmDecision: true,
          pmInstruction: true,
          resolvedAt: true,
          createdAt: true,
          aiProject: { select: { projectId: true, project: { select: { title: true } } } },
        },
      });
      return send(
        res,
        rows.map(({ aiProject, ...row }) => ({
          ...row,
          projectId: aiProject?.projectId || null,
          projectTitle: aiProject?.project?.title || null,
        }))
      );
    })
  );

  router.get(
    "/projects/:projectId/record",
    requireStaff,
    asyncHandler(async (req, res) => {
      const { aiProject } = await loadAiProjectForStaff(req);
      const record = await callEngine("getRecord", aiProject.id, { audience: "PM" });
      return send(res, record);
    })
  );

  router.post(
    "/projects/:projectId/start",
    requireStaff,
    asyncHandler(async (req, res) => {
      const actor = await loadActor(req);
      const projectId = ensureId(req.params.projectId, "project id");
      const body = parseBody(startSchema, req.body);
      const client = await db();
      const project = await client.project.findUnique({
        where: { id: projectId },
        select: { id: true, managerId: true },
      });
      if (!project || (!actor.isAdmin && String(project.managerId || "") !== actor.id)) {
        throw new AppError("Project not found.", 404);
      }
      const existing = await client.aiPmProject.findUnique({ where: { projectId }, select: { id: true } });
      if (existing) throw new AppError("The AI project manager is already running on this project.", 409);
      const result = await callEngine("startProject", projectId, {
        userId: actor.id,
        clientMessageMode: await startClientMode(body.clientMessageMode),
      });
      return send(res, result, 201);
    })
  );

  // Projects the AI could run but is not running yet (admin: all; project manager: their own).
  router.get(
    "/startable",
    requireStaff,
    asyncHandler(async (req, res) => {
      const actor = await loadActor(req);
      const rows = await callEngine("listStartable", { managerId: actor.isAdmin ? null : actor.id });
      return send(res, { autoStart: isAiPmAutoStartEnabled(env), projects: rows || [] });
    })
  );

  // Starts the AI on every waiting project, one after another in the background (each start sends the
  // welcome messages, so this can take a few minutes). One run at a time per server.
  let startAllRunning = false;
  router.post(
    "/start-all",
    requireStaff,
    asyncHandler(async (req, res) => {
      const actor = await loadActor(req);
      const body = parseBody(startAllSchema, req.body);
      if (startAllRunning) throw new AppError("The AI is already being started on the waiting projects. Refresh in a minute.", 409);
      const managerId = actor.isAdmin ? null : actor.id;
      const waiting = (await callEngine("listStartable", { managerId })) || [];
      if (!waiting.length) return send(res, { waiting: 0, starting: 0 });
      startAllRunning = true;
      let facade;
      let clientMessageMode;
      try {
        facade = await engine();
        clientMessageMode = await startClientMode(body.clientMessageMode);
      } catch (error) {
        startAllRunning = false;
        throw error;
      }
      Promise.resolve()
        .then(() =>
          facade.autoStart({
            limit: START_ALL_LIMIT,
            managerId,
            userId: actor.id,
            clientMessageMode,
          })
        )
        .catch((error) => console.error("[AI PM] start-all failed:", error?.message || error))
        .finally(() => {
          startAllRunning = false;
        });
      return send(res, { waiting: waiting.length, starting: Math.min(waiting.length, START_ALL_LIMIT) }, 202);
    })
  );

  const control = (path, method) =>
    router.post(
      `/projects/:projectId/${path}`,
      requireStaff,
      asyncHandler(async (req, res) => {
        const { actor, aiProject } = await loadAiProjectForStaff(req);
        const result = await callEngine(method, aiProject.id, { userId: actor.id });
        return send(res, result ?? { ok: true });
      })
    );
  control("pause", "pause");
  control("resume", "resume");
  control("takeover", "takeOver");
  control("handback", "handBack");

  router.patch(
    "/projects/:projectId/modes",
    requireStaff,
    asyncHandler(async (req, res) => {
      const { actor, aiProject } = await loadAiProjectForStaff(req);
      const body = parseBody(modesSchema, req.body);
      const result = await callEngine("setModes", aiProject.id, body, { userId: actor.id });
      return send(res, result ?? { ok: true });
    })
  );

  /** Edits go through the engine when it offers them (so they are run-logged), else the plan store. */
  const applyEdit = async (aiProjectId, target, patch, userId, tellClient) => {
    const facade = await engine();
    const options = typeof tellClient === "boolean" ? { userId, tellClient } : { userId }; // WS-C
    if (target.taskId && typeof facade.editTask === "function") {
      return facade.editTask(aiProjectId, target.taskId, patch, options);
    }
    if (target.phaseId && typeof facade.editPhase === "function") {
      return facade.editPhase(aiProjectId, target.phaseId, patch, options);
    }
    if (typeof facade.applyEdit === "function") return facade.applyEdit(aiProjectId, { ...target, patch }, { userId });
    return (await planStore()).applyEdit(aiProjectId, { ...target, patch }, { userId });
  };

  router.patch(
    "/projects/:projectId/tasks/:taskId",
    requireStaff,
    asyncHandler(async (req, res) => {
      const { actor, aiProject } = await loadAiProjectForStaff(req);
      const taskId = ensureId(req.params.taskId, "task id");
      const { tellClient, ...patch } = parseBody(taskPatchSchema, req.body);
      const client = await db();
      const task = await client.aiPmTask.findFirst({ where: { id: taskId, aiProjectId: aiProject.id }, select: { id: true } });
      if (!task) throw new AppError("Task not found.", 404);
      // WS-B1: "new change round" ↔ "rework (no round used)" goes through the engine (phase round count).
      const { countsAsRound, ...rest } = patch;
      let switched = null;
      if (countsAsRound !== undefined) switched = await callEngine("setChangeTaskRound", aiProject.id, taskId, { countsAsRound }, { userId: actor.id });
      if (!Object.keys(rest).length) return send(res, switched ?? { ok: true });
      const result = await applyEdit(aiProject.id, { taskId }, rest, actor.id, tellClient);
      return send(res, result ?? { ok: true });
    })
  );

  router.patch(
    "/projects/:projectId/phases/:phaseId",
    requireStaff,
    asyncHandler(async (req, res) => {
      const { actor, aiProject } = await loadAiProjectForStaff(req);
      const phaseId = ensureId(req.params.phaseId, "phase id");
      const { tellClient, ...patch } = parseBody(phasePatchSchema, req.body);
      const client = await db();
      const phase = await client.aiPmPhase.findFirst({ where: { id: phaseId, aiProjectId: aiProject.id }, select: { id: true } });
      if (!phase) throw new AppError("Phase not found.", 404);
      const result = await applyEdit(aiProject.id, { phaseId }, patch, actor.id, tellClient);
      return send(res, result ?? { ok: true });
    })
  );

  router.post(
    "/projects/:projectId/tasks",
    requireStaff,
    asyncHandler(async (req, res) => {
      const { actor, aiProject } = await loadAiProjectForStaff(req);
      const { phaseId, ...fields } = parseBody(addTaskSchema, req.body);
      const client = await db();
      const phase = await client.aiPmPhase.findFirst({ where: { id: phaseId, aiProjectId: aiProject.id }, select: { id: true } });
      if (!phase) throw new AppError("Phase not found.", 404);
      const facade = await engine();
      const result =
        typeof facade.addTask === "function"
          ? await facade.addTask(aiProject.id, phaseId, fields, { userId: actor.id })
          : await (await planStore()).addTask(aiProject.id, phaseId, fields);
      return send(res, result, 201);
    })
  );

  router.post(
    "/projects/:projectId/run",
    requireStaff,
    asyncHandler(async (req, res) => {
      const { actor, aiProject } = await loadAiProjectForStaff(req);
      const { kind } = parseBody(runSchema, req.body);
      const trigger = `manual:${actor.id}`;
      let result;
      // force: a manual daily run may repeat today's run; outbox dedupe keys still stop double messages.
      if (kind === "daily") result = await callEngine("runDaily", aiProject.id, { trigger, force: true, userId: actor.id });
      else if (kind === "followup") result = await callEngine("runFollowUp", aiProject.id, { trigger, userId: actor.id });
      else result = await callEngine("handleEvent", aiProject.id, { type: "manual_check", trigger, userId: actor.id });
      return send(res, result ?? { ok: true });
    })
  );

  /** Draft send/discard: engine.sendDraft/discardDraft, else the engine's messenger. */
  const draftCall = async (engineMethod, messengerMethod, ...args) => {
    const facade = await engine();
    if (typeof facade[engineMethod] === "function") return facade[engineMethod](...args);
    if (facade.messenger && typeof facade.messenger[messengerMethod] === "function") {
      return facade.messenger[messengerMethod](...args);
    }
    throw notReady(new Error(`engine.${engineMethod} missing`));
  };

  router.post(
    "/outbox/:id/send",
    requireStaff,
    asyncHandler(async (req, res) => {
      const { actor, row } = await loadScopedRow(req, "aiPmOutbox", "id", "message", { status: true });
      const body = parseBody(sendDraftSchema, req.body);
      if (![OUTBOX_STATUS.DRAFT, OUTBOX_STATUS.BLOCKED, OUTBOX_STATUS.FAILED].includes(row.status)) {
        throw new AppError("This message is not waiting to be sent.", 409);
      }
      const result = await draftCall("sendDraft", "sendDraft", row.id, {
        userId: actor.id,
        ...(body.body ? { body: body.body } : {}),
      });
      return send(res, result ?? { ok: true });
    })
  );

  router.post(
    "/outbox/:id/discard",
    requireStaff,
    asyncHandler(async (req, res) => {
      const { actor, row } = await loadScopedRow(req, "aiPmOutbox", "id", "message", { status: true });
      if (
        ![OUTBOX_STATUS.DRAFT, OUTBOX_STATUS.QUEUED, OUTBOX_STATUS.BLOCKED, OUTBOX_STATUS.FAILED].includes(row.status)
      ) {
        throw new AppError("This message can no longer be discarded.", 409);
      }
      const result = await draftCall("discardDraft", "discard", row.id, { userId: actor.id });
      return send(res, result ?? { ok: true });
    })
  );

  router.post(
    "/escalations/:id/resolve",
    requireStaff,
    asyncHandler(async (req, res) => {
      const { actor, row } = await loadScopedRow(req, "aiPmEscalation", "id", "escalation", { status: true });
      const body = parseBody(resolveSchema, req.body);
      if (row.status !== ESCALATION_STATUS.OPEN) throw new AppError("This escalation is already closed.", 409);
      const result = await callEngine("resolveEscalation", row.id, {
        decision: body.decision,
        instruction: body.instruction || "",
        userId: actor.id,
      });
      return send(res, result ?? { ok: true });
    })
  );

  router.post(
    "/phases/:phaseId/confirm-payment",
    requireStaff,
    asyncHandler(async (req, res) => {
      const { actor, row } = await loadScopedRow(req, "aiPmPhase", "phaseId", "phase", {
        status: true,
        paymentStepStatus: true,
        clientApprovedAt: true,
      });
      if (row.paymentStepStatus === PAYMENT_STEP.CONFIRMED) {
        throw new AppError("This phase is already confirmed.", 409);
      }
      if (row.paymentStepStatus !== PAYMENT_STEP.READY_FOR_PM && row.status !== PHASE_STATUS.APPROVED) {
        throw new AppError("The client has not approved this phase yet.", 409);
      }
      const result = await callEngine("confirmPhasePayment", row.id, { userId: actor.id });
      return send(res, result ?? { ok: true });
    })
  );

  // WS-C: decisions (buttons per kind, bulk close, the problems queue, the workload card).
  registerDecisionRoutes(router, { db, loadActor, requireStaff, visibleWhere, canSeeAiProject, loadScopedRow, aiProjectAccessSelect, send, callEngine });

  // Engine / library errors that carry a 4xx statusCode (plain Error) become AppErrors, so the
  // shared error handler answers with that status and message instead of a 500.
  router.use((error, _req, _res, next) => {
    const status = Number(error?.statusCode ?? error?.status);
    if (!(error instanceof AppError) && Number.isInteger(status) && status >= 400 && status < 500) {
      return next(new AppError(error.message || "Request failed", status, error.details));
    }
    return next(error);
  });

  return router;
};

// ---- real wiring (lazy, so importing this file never opens a DB connection) ----------------------

let realRouter = null;
const buildRealRouter = async () => {
  const [{ prisma }, { requireAuth }, config] = await Promise.all([
    import("../../lib/prisma.js"),
    import("../../middlewares/require-auth.js"),
    import("../whatsapp-agent/config.js"),
  ]);
  let sopLibrary = null;
  let planStore = null;
  return createAiPmRouter({
    prisma,
    authenticate: requireAuth,
    resolveModel: () => config.resolveAgentModel(),
    getEngine: async () => (await import("./index.js")).getAiPm(),
    getSopLibrary: async () => {
      if (!sopLibrary) {
        const { createSopLibrary } = await import("./sop-library.js");
        sopLibrary = createSopLibrary({ prisma, logger: console });
      }
      return sopLibrary;
    },
    getPlanStore: async () => {
      if (!planStore) {
        const { createPlanStore } = await import("./plan-builder.js");
        planStore = createPlanStore({ prisma, logger: console, now: () => new Date() });
      }
      return planStore;
    },
  });
};

export const aiPmRouter = Router();
aiPmRouter.use((req, res, next) => {
  if (!realRouter) realRouter = buildRealRouter();
  realRouter.then((router) => router(req, res, next)).catch((error) => {
    realRouter = null;
    next(error);
  });
});

export default aiPmRouter;
