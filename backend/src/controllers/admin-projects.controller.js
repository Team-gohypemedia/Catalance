// Admin → Projects (round 4, D): delete / cancel (single and bulk) with a reason and a 7-day restore, create a
// project (internal or not), bulk change of project manager, and voided (test) payments.
// Routes: backend/src/routes/admin.routes.js block "round 4 (D)". Admin only (the router's requireAdmin).

import { asyncHandler } from "../utils/async-handler.js";
import { AppError } from "../utils/app-error.js";

const actorIdOf = (req) => req.user?.sub || req.user?.id || null;

const deps = {
  getRemoval: async () => (await import("../modules/projects/project-removal.js")).getProjectRemoval(),
  getCreator: async () => (await import("../modules/projects/admin-project-create.js")).getAdminProjectService(),
  getVoids: async () => {
    const [{ prisma }, { createPaymentVoids }] = await Promise.all([import("../lib/prisma.js"), import("../modules/projects/payment-voids.js")]);
    return createPaymentVoids({ prisma });
  },
  getPrisma: async () => (await import("../lib/prisma.js")).prisma,
  getHandover: async ({ notify }) => {
    const handover = await import("../modules/projects/pm-handover.js");
    if (notify) return { service: handover.getPmHandover(), source: handover.MANAGER_CHANGE_SOURCE.ADMIN };
    // Notify off: no in-app, email or WhatsApp notices (the one-line change notice still lands in the project chat).
    const quiet = handover.createPmHandover({ notifyUser: async () => null, sendEmail: async () => false, emitChat: async () => null });
    return { service: quiet, source: handover.MANAGER_CHANGE_SOURCE.ADMIN };
  },
};

/** For tests: swap the services. */
export const __setAdminProjectsDepsForTests = (overrides = {}) => Object.assign(deps, overrides);

// ---------------------------------------------------------------- delete / cancel / restore

/** POST /api/admin/projects/remove { projectIds: [], reason, kind: "DELETED" | "CANCELLED" } */
export const removeAdminProjects = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const service = await deps.getRemoval();
  const result = await service.removeProjects({
    projectIds: Array.isArray(body.projectIds) ? body.projectIds : body.projectId ? [body.projectId] : [],
    actorId: actorIdOf(req),
    reason: body.reason,
    kind: body.kind,
  });
  res.json({ data: result });
});

/** POST /api/admin/projects/:projectId/restore */
export const restoreAdminProject = asyncHandler(async (req, res) => {
  const service = await deps.getRemoval();
  const result = await service.restoreProject({ projectId: req.params.projectId, actorId: actorIdOf(req) });
  res.json({ data: result });
});

// ---------------------------------------------------------------- create

/** GET /api/admin/projects/expert-options?search= → team members first, then approved experts */
export const listAdminProjectExpertOptions = asyncHandler(async (req, res) => {
  const service = await deps.getCreator();
  const experts = await service.listExpertOptions({ search: req.query?.search || "", limit: req.query?.limit });
  res.json({ data: { experts } });
});

/** POST /api/admin/projects { clientId, serviceId, expertId, price, isInternal, title?, description?, managerId? } */
export const createAdminProject = asyncHandler(async (req, res) => {
  const service = await deps.getCreator();
  const result = await service.createProject({ actorId: actorIdOf(req), input: req.body || {} });
  res.status(201).json({
    data: {
      project: { id: result.project.id, title: result.project.title, status: result.project.status, isInternal: Boolean(result.project.isInternal) },
      internal: result.internal,
      team: result.team,
      manager: result.manager,
      ai: result.ai,
    },
  });
});

// ---------------------------------------------------------------- bulk change of project manager

const MAX_BULK = 200;

/** POST /api/admin/projects/bulk-manager { projectIds, pmId, reason, notify = true, force = false } */
export const bulkChangeProjectManager = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const actorId = actorIdOf(req);
  if (!actorId) throw new AppError("Authentication required", 401);
  const ids = [...new Set((Array.isArray(body.projectIds) ? body.projectIds : []).map((id) => String(id || "").trim()).filter(Boolean))];
  if (!ids.length) throw new AppError("Choose at least one project.", 400);
  if (ids.length > MAX_BULK) throw new AppError(`Choose at most ${MAX_BULK} projects at a time.`, 400);
  const pmId = String(body.pmId || "").trim();
  if (!pmId) throw new AppError("Choose a project manager.", 400);
  const reason = String(body.reason || "").replace(/\s+/g, " ").trim();
  if (reason.length < 3 || reason.length > 300) throw new AppError("Write a reason of 3 to 300 characters.", 400);
  const force = body.force === true;
  const notify = body.notify !== false;

  const prisma = await deps.getPrisma();
  const target = await prisma.user.findUnique({ where: { id: pmId }, select: { id: true, fullName: true, role: true, status: true } });
  if (!target || String(target.role || "").toUpperCase() !== "PROJECT_MANAGER") throw new AppError("Choose an active project manager.", 400);
  if (String(target.status || "").toUpperCase() !== "ACTIVE") throw new AppError(`${target.fullName || "This manager"} is not active.`, 400);

  const projects = await prisma.project.findMany({ where: { id: { in: ids } }, select: { id: true, title: true, managerId: true, deletedAt: true } });
  const byId = new Map((projects || []).map((project) => [String(project.id), project]));
  const { service, source } = await deps.getHandover({ notify });
  const changed = [];
  const skipped = [];
  const failed = [];
  for (const id of ids) {
    const project = byId.get(id);
    if (!project) {
      skipped.push({ id, reason: "Project not found." });
      continue;
    }
    if (project.deletedAt) {
      skipped.push({ id, title: project.title, reason: "The project is deleted." });
      continue;
    }
    if (String(project.managerId || "") === pmId) {
      skipped.push({ id, title: project.title, reason: "Already managed by this project manager." });
      continue;
    }
    try {
      await service.applyManagerChange({
        db: prisma,
        projectId: id,
        fromManagerId: project.managerId || null,
        toManagerId: pmId,
        actorId,
        reason,
        source,
        setManager: true,
        takeOver: false,
        checkLimits: true,
        force,
      });
      changed.push({ id, title: project.title });
    } catch (error) {
      failed.push({ id, title: project.title, error: error?.message || "Could not change the manager." });
      // A capacity stop applies to every project after it too: no point trying the rest without force.
      if (!force && Number(error?.statusCode || error?.status) === 409 && /active projects/i.test(String(error?.message || ""))) {
        for (const rest of ids.slice(ids.indexOf(id) + 1)) {
          const other = byId.get(rest);
          if (other && !other.deletedAt && String(other.managerId || "") !== pmId) failed.push({ id: rest, title: other.title, error: error.message });
        }
        break;
      }
    }
  }
  res.json({ data: { manager: { id: target.id, fullName: target.fullName }, changed, skipped, failed, notified: notify } });
});

// ---------------------------------------------------------------- voided (test) payments

/** GET /api/admin/projects/:projectId/payments */
export const getAdminProjectPayments = asyncHandler(async (req, res) => {
  const service = await deps.getVoids();
  res.json({ data: await service.overview({ projectId: req.params.projectId }) });
});

/** POST /api/admin/projects/:projectId/payments/void { installment? | amount?, reason } */
export const voidAdminProjectPayment = asyncHandler(async (req, res) => {
  const service = await deps.getVoids();
  const body = req.body || {};
  await service.voidPayment({ projectId: req.params.projectId, actorId: actorIdOf(req), installment: body.installment ?? null, amount: body.amount ?? null, reason: body.reason });
  res.status(201).json({ data: await service.overview({ projectId: req.params.projectId }) });
});

/** POST /api/admin/projects/:projectId/payments/voids/:voidId/undo */
export const undoAdminProjectPaymentVoid = asyncHandler(async (req, res) => {
  const service = await deps.getVoids();
  await service.undoVoid({ projectId: req.params.projectId, voidId: req.params.voidId, actorId: actorIdOf(req) });
  res.json({ data: await service.overview({ projectId: req.params.projectId }) });
});
