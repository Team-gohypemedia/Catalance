// Delete or cancel projects from admin, single or bulk, with a reason, and restore within 7 days
// (round 4, D; decision 31 Dec: soft only, after 7 days the project stays hidden forever, never purged).
//
// Delete / cancel (removeProjects):
//   - Project.deletedAt / deletedById / deleteReason / deleteKind (DELETED | CANCELLED) / statusBeforeDelete;
//     a running project (OPEN / IN_PROGRESS / AWAITING_PAYMENT) moves to PAUSED, so it no longer counts as
//     active work for its manager or expert. Drafts, completed and paused projects keep their status.
//   - the AI project manager on it is paused (the engine's own pause, so it is run-logged);
//   - open payment links are cancelled: AI PM installment links (ProjectPaymentLink CREATED) and the WhatsApp
//     20% link (WhatsAppPrepayment CREATED). A link that turns out paid is recorded by those services, never lost.
//   - money is never touched: Project.spent, payments, payouts and refunds stay exactly as they are.
//   - one EngagementAdminAuditLog row per project (PROJECT_DELETED | PROJECT_CANCELLED) with the reason.
// Restore (restoreProject): within PROJECT_RESTORE_DAYS of the delete; puts the status back (when it is still
// the PAUSED set here), resumes the AI if this delete paused it, and logs PROJECT_RESTORED. Cancelled payment
// links are not sent again (staff send a new one from the Payments card).

import { AppError } from "../../utils/app-error.js";
import { PROJECT_DELETE_KIND, PROJECT_RESTORE_DAYS, canRestoreProject } from "./project-flags.js";

export const REMOVAL_AUDIT_ACTION = Object.freeze({
  DELETED: "PROJECT_DELETED",
  CANCELLED: "PROJECT_CANCELLED",
  RESTORED: "PROJECT_RESTORED",
});
export const REMOVAL_REASON_MIN = 3;
export const REMOVAL_REASON_MAX = 500;
export const MAX_PROJECTS_PER_REMOVAL = 200;
// Running statuses that move to PAUSED while the project is deleted (put back on restore).
export const PAUSE_ON_DELETE_STATUSES = Object.freeze(["OPEN", "IN_PROGRESS", "AWAITING_PAYMENT"]);
const PROJECT_STATUSES = new Set(["DRAFT", "OPEN", "IN_PROGRESS", "AWAITING_PAYMENT", "COMPLETED", "PAUSED"]);

const oneSpace = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const cleanIds = (list) =>
  [...new Set((Array.isArray(list) ? list : [list]).map((id) => String(id ?? "").trim()).filter((id) => /^[A-Za-z0-9_-]{1,64}$/.test(id)))];

const defaultPauseAi = async (aiProjectId, { userId } = {}) => {
  const { getAiPm } = await import("../ai-pm/index.js");
  return getAiPm().pause(aiProjectId, { userId });
};
const defaultResumeAi = async (aiProjectId, { userId } = {}) => {
  const { getAiPm } = await import("../ai-pm/index.js");
  return getAiPm().resume(aiProjectId, { userId });
};
const defaultCancelInstallmentLink = async ({ projectId, linkId, by }) => {
  const { getRealInstallmentLinkService } = await import("../ai-pm/payments/real-service.js");
  return getRealInstallmentLinkService().cancelLink({ projectId, linkId, by });
};
const defaultCancelPrepaymentLink = async ({ prepaymentId, adminId }) => {
  const { getPrepaymentService } = await import("../whatsapp-agent/sales/payments.js");
  return getPrepaymentService().cancelLink({ prepaymentId, adminId });
};
const defaultSyncOpenToWork = async (freelancerId) => {
  const { syncFreelancerOpenToWorkStatus } = await import("../../lib/freelancer-open-to-work.js");
  return syncFreelancerOpenToWorkStatus(freelancerId);
};

export const createProjectRemoval = (deps = {}) => {
  const prisma = deps.prisma;
  const logger = deps.logger || console;
  const nowFn = typeof deps.now === "function" ? deps.now : () => new Date();
  const pauseAi = deps.pauseAi || defaultPauseAi;
  const resumeAi = deps.resumeAi || defaultResumeAi;
  const cancelInstallmentLink = deps.cancelInstallmentLink || defaultCancelInstallmentLink;
  const cancelPrepaymentLink = deps.cancelPrepaymentLink || defaultCancelPrepaymentLink;
  const syncOpenToWork = deps.syncOpenToWork || defaultSyncOpenToWork;

  const safely = async (label, fn, fallback = null) => {
    try {
      return await fn();
    } catch (error) {
      logger.warn?.(`[project removal] ${label} failed:`, error?.message || error);
      return fallback;
    }
  };

  const audit = (data) =>
    typeof prisma?.engagementAdminAuditLog?.create === "function"
      ? safely("audit log", () => prisma.engagementAdminAuditLog.create({ data }))
      : null;

  const expertIdsOf = (project) =>
    [...new Set((project?.proposals || []).filter((p) => p?.status === "ACCEPTED" && p.freelancerId).map((p) => String(p.freelancerId)))];

  const pauseAiFor = async (projectId, actorId) => {
    if (typeof prisma?.aiPmProject?.findUnique !== "function") return false;
    const ai = await safely("AI project lookup", () => prisma.aiPmProject.findUnique({ where: { projectId }, select: { id: true, status: true } }));
    if (!ai || ai.status !== "ACTIVE") return false;
    const paused = await safely("AI pause", () => pauseAi(ai.id, { userId: actorId }), false);
    return paused !== false;
  };

  const cancelOpenLinks = async (projectId, actorId) => {
    const out = { installmentLinks: 0, whatsappLinks: 0, paidFound: 0, failed: 0 };
    if (typeof prisma?.projectPaymentLink?.findMany === "function") {
      const links = await safely("payment links lookup", () => prisma.projectPaymentLink.findMany({ where: { projectId, status: "CREATED" }, select: { id: true } }), []);
      for (const link of links || []) {
        try {
          const result = await cancelInstallmentLink({ projectId, linkId: link.id, by: actorId });
          if (result?.paid) out.paidFound += 1;
          else out.installmentLinks += 1;
        } catch (error) {
          logger.warn?.("[project removal] payment link cancel failed:", error?.message || error);
          out.failed += 1;
        }
      }
    }
    if (typeof prisma?.whatsAppPrepayment?.findMany === "function") {
      const rows = await safely("WhatsApp links lookup", () => prisma.whatsAppPrepayment.findMany({ where: { projectId, status: "CREATED" }, select: { id: true } }), []);
      for (const row of rows || []) {
        try {
          await cancelPrepaymentLink({ prepaymentId: row.id, adminId: actorId });
          out.whatsappLinks += 1;
        } catch (error) {
          if (error?.code === "ALREADY_PAID") out.paidFound += 1;
          else {
            logger.warn?.("[project removal] WhatsApp link cancel failed:", error?.message || error);
            out.failed += 1;
          }
        }
      }
    }
    return out;
  };

  /**
   * Deletes or cancels projects. → { done: [{ id, title, ... }], skipped: [{ id, reason }] }.
   * kind: "DELETED" (old / test project) or "CANCELLED" (the work stopped). Both hide the project.
   */
  const removeProjects = async ({ projectIds, actorId, reason, kind = PROJECT_DELETE_KIND.DELETED } = {}) => {
    const ids = cleanIds(projectIds);
    if (!ids.length) throw new AppError("Choose at least one project.", 400);
    if (ids.length > MAX_PROJECTS_PER_REMOVAL) throw new AppError(`Choose at most ${MAX_PROJECTS_PER_REMOVAL} projects at a time.`, 400);
    const reasonText = oneSpace(reason);
    if (reasonText.length < REMOVAL_REASON_MIN || reasonText.length > REMOVAL_REASON_MAX) {
      throw new AppError(`Write a reason of ${REMOVAL_REASON_MIN} to ${REMOVAL_REASON_MAX} characters.`, 400);
    }
    const removalKind = String(kind || "").toUpperCase() === PROJECT_DELETE_KIND.CANCELLED ? PROJECT_DELETE_KIND.CANCELLED : PROJECT_DELETE_KIND.DELETED;
    if (!actorId) throw new AppError("Authentication required", 401);

    const projects = await prisma.project.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        title: true,
        status: true,
        spent: true,
        deletedAt: true,
        proposals: { where: { status: "ACCEPTED" }, select: { freelancerId: true, status: true } },
      },
    });
    const byId = new Map((projects || []).map((project) => [String(project.id), project]));
    const done = [];
    const skipped = [];
    for (const id of ids) {
      const project = byId.get(id);
      if (!project) {
        skipped.push({ id, reason: "Project not found." });
        continue;
      }
      if (project.deletedAt) {
        skipped.push({ id, title: project.title, reason: "Already deleted or cancelled." });
        continue;
      }
      const now = new Date(nowFn());
      const status = String(project.status || "").toUpperCase();
      const pause = PAUSE_ON_DELETE_STATUSES.includes(status);
      const moved = await prisma.project.updateMany({
        where: { id, deletedAt: null },
        data: {
          deletedAt: now,
          deletedById: String(actorId),
          deleteReason: reasonText,
          deleteKind: removalKind,
          statusBeforeDelete: status || null,
          ...(pause ? { status: "PAUSED" } : {}),
        },
      });
      if (!moved?.count) {
        skipped.push({ id, title: project.title, reason: "Someone changed this project a moment ago." });
        continue;
      }
      const aiPaused = await pauseAiFor(id, String(actorId));
      const links = await cancelOpenLinks(id, String(actorId));
      for (const expertId of expertIdsOf(project)) await safely("open-to-work sync", () => syncOpenToWork(expertId));
      const spent = Math.max(0, Number(project.spent) || 0);
      const notes = [];
      if (spent > 0) notes.push(`₹${spent.toLocaleString("en-IN")} was paid on this project. Nothing was refunded; refund from the project page if needed.`);
      if (links.paidFound) notes.push("A payment link turned out to be paid; the payment was recorded.");
      if (links.failed) notes.push("A payment link could not be cancelled; please check it.");
      await audit({
        adminId: String(actorId),
        action: removalKind === PROJECT_DELETE_KIND.CANCELLED ? REMOVAL_AUDIT_ACTION.CANCELLED : REMOVAL_AUDIT_ACTION.DELETED,
        entityType: "PROJECT",
        entityId: id,
        oldValue: { status: status || null },
        newValue: { kind: removalKind, status: pause ? "PAUSED" : status || null, aiPaused, links, spentKept: spent },
        reason: reasonText,
      });
      done.push({ id, title: project.title, kind: removalKind, statusBefore: status || null, aiPaused, links, notes });
    }
    return { done, skipped, restoreDays: PROJECT_RESTORE_DAYS };
  };

  /** Restores a deleted or cancelled project within the restore window. → { id, status, aiResumed } */
  const restoreProject = async ({ projectId, actorId } = {}) => {
    const id = cleanIds(projectId)[0];
    if (!id) throw new AppError("Project not found", 404);
    if (!actorId) throw new AppError("Authentication required", 401);
    const project = await prisma.project.findUnique({
      where: { id },
      select: {
        id: true,
        title: true,
        status: true,
        deletedAt: true,
        deleteKind: true,
        statusBeforeDelete: true,
        proposals: { where: { status: "ACCEPTED" }, select: { freelancerId: true, status: true } },
      },
    });
    if (!project) throw new AppError("Project not found", 404);
    if (!project.deletedAt) throw new AppError("This project is not deleted.", 409);
    const now = new Date(nowFn());
    if (!canRestoreProject(project, now)) {
      throw new AppError(`The ${PROJECT_RESTORE_DAYS}-day restore window has passed. The project stays hidden (its data is kept).`, 409);
    }
    const before = String(project.statusBeforeDelete || "").toUpperCase();
    const current = String(project.status || "").toUpperCase();
    const status = current === "PAUSED" && PROJECT_STATUSES.has(before) ? before : current;
    const moved = await prisma.project.updateMany({
      where: { id, deletedAt: { not: null } },
      data: { deletedAt: null, deletedById: null, deleteReason: null, deleteKind: null, statusBeforeDelete: null, ...(status !== current ? { status } : {}) },
    });
    if (!moved?.count) throw new AppError("Someone changed this project a moment ago. Refresh and try again.", 409);

    // Resume the AI only when this delete paused it and nobody changed it since.
    let aiResumed = false;
    const lastRemoval =
      typeof prisma?.engagementAdminAuditLog?.findFirst === "function"
        ? await safely("audit lookup", () =>
            prisma.engagementAdminAuditLog.findFirst({
              where: { entityType: "PROJECT", entityId: id, action: { in: [REMOVAL_AUDIT_ACTION.DELETED, REMOVAL_AUDIT_ACTION.CANCELLED] } },
              orderBy: { createdAt: "desc" },
              select: { newValue: true },
            })
          )
        : null;
    if (lastRemoval?.newValue?.aiPaused === true && typeof prisma?.aiPmProject?.findUnique === "function") {
      const ai = await safely("AI project lookup", () => prisma.aiPmProject.findUnique({ where: { projectId: id }, select: { id: true, status: true } }));
      if (ai?.status === "PAUSED") aiResumed = (await safely("AI resume", () => resumeAi(ai.id, { userId: String(actorId) }), false)) !== false;
    }
    for (const expertId of expertIdsOf(project)) await safely("open-to-work sync", () => syncOpenToWork(expertId));
    await audit({
      adminId: String(actorId),
      action: REMOVAL_AUDIT_ACTION.RESTORED,
      entityType: "PROJECT",
      entityId: id,
      oldValue: { status: current || null, kind: project.deleteKind || null },
      newValue: { status, aiResumed },
      reason: null,
    });
    return { id, title: project.title, status, aiResumed };
  };

  return { removeProjects, restoreProject };
};

let instance = null;

/** The process-wide service with the real database (lazy). */
export const getProjectRemoval = async () => {
  if (!instance) {
    const { prisma } = await import("../../lib/prisma.js");
    instance = createProjectRemoval({ prisma });
  }
  return instance;
};

export const setProjectRemovalForTesting = (replacement) => {
  instance = replacement;
};
