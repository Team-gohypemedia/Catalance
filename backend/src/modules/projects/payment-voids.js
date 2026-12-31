// Void (test) payments of a project and keep them out of dashboard revenue (round 4, D, item 4.13).
//
// Revenue stays "what clients paid" = Project.spent (rupees before GST, written by every payment route). A void
// never changes spent, payments, payouts or refunds: it is a row in project_payment_voids (ProjectPaymentVoid)
// with the amount left out of revenue, the reason, who and when. "Undo" keeps the row (undoneAt / undoneById).
//
// What can be voided: a paid installment of the project's payment plan (the amount the plan says for it), or,
// for money that does not match the plan (a manual payment), a free amount. Active voids of a project never add
// up to more than its spent.
//
// Admin → project page → "Payments and revenue": the paid installments, voided ones struck through with the
// reason and who. Every change is logged in EngagementAdminAuditLog (PAYMENT_VOIDED / PAYMENT_VOID_UNDONE).

import { AppError } from "../../utils/app-error.js";
import { resolveProjectPaymentPlan } from "./project-payment-plan.js";
import { isDeletedProject, isInternalProject } from "./project-flags.js";

export const VOID_AUDIT_ACTION = Object.freeze({ VOIDED: "PAYMENT_VOIDED", UNDONE: "PAYMENT_VOID_UNDONE" });
export const VOID_REASON_MIN = 3;
export const VOID_REASON_MAX = 500;

const oneSpace = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const toInt = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number) : NaN;
};

/** Rupees of active voids per project id: Map(projectId → amount). */
export const sumActiveVoids = (rows = []) => {
  const out = new Map();
  for (const row of rows || []) {
    if (!row || row.undoneAt) continue;
    const id = String(row.projectId || "");
    if (!id) continue;
    out.set(id, (out.get(id) || 0) + Math.max(0, Number(row.amount) || 0));
  }
  return out;
};

/** Revenue of a set of projects: Σ max(0, spent − active voids). `projects`: [{ id, spent }]. */
export const revenueAfterVoids = (projects = [], voidsByProject = new Map()) => {
  let gross = 0;
  let voided = 0;
  for (const project of projects || []) {
    const spent = Math.max(0, Number(project?.spent) || 0);
    const off = Math.min(spent, voidsByProject.get(String(project?.id)) || 0);
    gross += spent;
    voided += off;
  }
  return { gross, voided, net: Math.max(0, gross - voided) };
};

export const createPaymentVoids = ({ prisma, now = () => new Date(), logger = console } = {}) => {
  const hasTable = () => typeof prisma?.projectPaymentVoid?.findMany === "function";

  const loadProject = async (projectId) => {
    const id = String(projectId || "").trim();
    const project = id
      ? await prisma.project.findUnique({
          where: { id },
          include: {
            owner: { select: { id: true, fullName: true, isTest: true } },
            proposals: { where: { status: "ACCEPTED" } },
          },
        })
      : null;
    if (!project) throw new AppError("Project not found", 404);
    return project;
  };

  const planOf = (project) => {
    try {
      return resolveProjectPaymentPlan(project);
    } catch {
      return null;
    }
  };

  const loadVoids = async (projectId) => {
    if (!hasTable()) return [];
    return (await prisma.projectPaymentVoid.findMany({ where: { projectId: String(projectId) }, orderBy: { voidedAt: "desc" } })) || [];
  };

  const names = async (ids) => {
    const list = [...new Set(ids.filter(Boolean).map(String))];
    if (!list.length || typeof prisma?.user?.findMany !== "function") return new Map();
    const rows = await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, fullName: true } });
    return new Map((rows || []).map((row) => [String(row.id), row.fullName || null]));
  };

  const audit = async (data) => {
    if (typeof prisma?.engagementAdminAuditLog?.create !== "function") return;
    try {
      await prisma.engagementAdminAuditLog.create({ data });
    } catch (error) {
      logger.warn?.("[payment voids] audit log failed:", error?.message || error);
    }
  };

  /** GET: the project's paid installments and voids, and what of it counts in revenue. */
  const overview = async ({ projectId } = {}) => {
    const project = await loadProject(projectId);
    const plan = planOf(project);
    const voids = await loadVoids(project.id);
    const people = await names(voids.flatMap((row) => [row.voidedById, row.undoneById]));
    const active = voids.filter((row) => !row.undoneAt);
    const voidedTotal = active.reduce((sum, row) => sum + Math.max(0, Number(row.amount) || 0), 0);
    const spent = Math.max(0, Number(project.spent) || 0);
    const activeByInstallment = new Map(active.filter((row) => row.installment != null).map((row) => [Number(row.installment), row]));
    const installments = (plan?.installments || []).map((item) => ({
      sequence: Number(item.sequence),
      label: item.label || `Payment ${item.sequence}`,
      percentage: Number(item.percentage) || null,
      amount: Number(item.amount) || 0,
      gstAmount: Number(item.gstAmount) || 0,
      isPaid: Boolean(item.isPaid),
      voidId: activeByInstallment.get(Number(item.sequence))?.id || null,
    }));
    const excludedBecause = isDeletedProject(project)
      ? "deleted"
      : isInternalProject(project)
        ? "internal"
        : project.owner?.isTest
          ? "test_account"
          : null;
    return {
      projectId: project.id,
      available: hasTable(),
      spent,
      voidedTotal: Math.min(spent, voidedTotal),
      countedInRevenue: excludedBecause ? 0 : Math.max(0, spent - voidedTotal),
      excludedBecause,
      installments,
      voids: voids.map((row) => ({
        id: row.id,
        installment: row.installment ?? null,
        label: row.label || null,
        amount: Number(row.amount) || 0,
        reason: row.reason,
        voidedAt: row.voidedAt,
        voidedBy: { id: row.voidedById, name: people.get(String(row.voidedById)) || null },
        undoneAt: row.undoneAt || null,
        undoneBy: row.undoneById ? { id: row.undoneById, name: people.get(String(row.undoneById)) || null } : null,
      })),
    };
  };

  /** POST: void one paid installment ({ installment }) or a free amount ({ amount }). */
  const voidPayment = async ({ projectId, actorId, installment = null, amount = null, reason } = {}) => {
    if (!actorId) throw new AppError("Authentication required", 401);
    if (!hasTable()) throw new AppError("Voiding payments needs the latest database update. Please run the migration first.", 503);
    const reasonText = oneSpace(reason);
    if (reasonText.length < VOID_REASON_MIN || reasonText.length > VOID_REASON_MAX) {
      throw new AppError(`Write a reason of ${VOID_REASON_MIN} to ${VOID_REASON_MAX} characters.`, 400);
    }
    const project = await loadProject(projectId);
    const spent = Math.max(0, Number(project.spent) || 0);
    const voids = await loadVoids(project.id);
    const active = voids.filter((row) => !row.undoneAt);
    const alreadyVoided = active.reduce((sum, row) => sum + Math.max(0, Number(row.amount) || 0), 0);

    let value;
    let sequence = null;
    let label = null;
    if (installment !== null && installment !== undefined && installment !== "") {
      sequence = toInt(installment);
      const item = (planOf(project)?.installments || []).find((entry) => Number(entry.sequence) === sequence);
      if (!item) throw new AppError("That payment is not in this project's payment plan.", 400);
      if (!item.isPaid) throw new AppError("Only a paid payment can be voided.", 400);
      if (active.some((row) => Number(row.installment) === sequence)) throw new AppError("This payment is already voided.", 409);
      value = Math.max(0, Number(item.amount) || 0);
      label = item.label || `Payment ${sequence}`;
    } else {
      value = toInt(amount);
      if (!Number.isFinite(value) || value < 1) throw new AppError("Enter the amount to void (in rupees, before GST).", 400);
      label = "Other amount";
    }
    if (value < 1) throw new AppError("There is nothing to void on this payment.", 400);
    if (alreadyVoided + value > spent) {
      throw new AppError(`Voids can't add up to more than what was paid on this project (₹${spent.toLocaleString("en-IN")}).`, 400);
    }
    const row = await prisma.projectPaymentVoid.create({
      data: { projectId: project.id, installment: sequence, label, amount: value, reason: reasonText, voidedById: String(actorId), voidedAt: new Date(now()) },
    });
    await audit({
      adminId: String(actorId),
      targetUserId: project.ownerId || null,
      action: VOID_AUDIT_ACTION.VOIDED,
      entityType: "PROJECT",
      entityId: project.id,
      oldValue: { spent },
      newValue: { voidId: row.id, installment: sequence, amount: value },
      reason: reasonText,
    });
    return row;
  };

  /** POST: undo a void (the row is kept with undoneAt). */
  const undoVoid = async ({ projectId, voidId, actorId } = {}) => {
    if (!actorId) throw new AppError("Authentication required", 401);
    if (!hasTable()) throw new AppError("Voiding payments needs the latest database update.", 503);
    const row = await prisma.projectPaymentVoid.findUnique({ where: { id: String(voidId || "") } });
    if (!row || String(row.projectId) !== String(projectId)) throw new AppError("Void not found", 404);
    if (row.undoneAt) throw new AppError("This void was already undone.", 409);
    const updated = await prisma.projectPaymentVoid.update({
      where: { id: row.id },
      data: { undoneAt: new Date(now()), undoneById: String(actorId) },
    });
    await audit({
      adminId: String(actorId),
      action: VOID_AUDIT_ACTION.UNDONE,
      entityType: "PROJECT",
      entityId: String(row.projectId),
      oldValue: { voidId: row.id, amount: row.amount },
      newValue: { undone: true },
      reason: null,
    });
    return updated;
  };

  return { overview, voidPayment, undoVoid };
};
