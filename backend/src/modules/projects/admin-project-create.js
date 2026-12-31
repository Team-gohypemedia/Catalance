// Create a project from admin (round 4, D, item 4.10): client, service (Admin → Services), expert (approved
// experts; team members first), price, and the "internal project" flag.
//
//   - the project gets the service's payment plan copied (like project.controller.js createProject) and an
//     ACCEPTED proposal for the chosen expert (quote pricing: the price typed is what the client pays, before GST;
//     the expert's pay follows the commission copied onto the project).
//   - internal = Project.isInternal: no payment at all (resolveProjectPaymentPlan treats it as paid, so the AI
//     project manager never asks for money), no 7-day proposal expiry, left out of revenue. It starts IN_PROGRESS,
//     gets a project manager (the one chosen, else the usual automatic choice) and the AI project manager starts.
//     Manual payment is NOT used (it would add to Project.spent: fake revenue).
//   - not internal: AWAITING_PAYMENT; the client pays the first part on the project page as usual, and the usual
//     payment path assigns the manager and starts the AI.
// Logged in EngagementAdminAuditLog (PROJECT_CREATED_BY_ADMIN).

import { AppError } from "../../utils/app-error.js";
import { QUOTE_PRICING_PLAN_VERSION, toFreelancerQuote } from "./project-pricing.js";

export const ADMIN_CREATE_AUDIT_ACTION = "PROJECT_CREATED_BY_ADMIN";
export const ADMIN_PROPOSAL_COVER_LETTER = "Assigned by the Catalance team from admin.";
export const MAX_ADMIN_PROJECT_PRICE = 100_000_000;

const oneSpace = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const idOf = (value) => {
  const text = String(value ?? "").trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(text) ? text : "";
};
const rolesOf = (user) => [user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])].map((role) => String(role || "").toUpperCase());
export const isExpertAccount = (user) => rolesOf(user).includes("FREELANCER");

const defaults = {
  listInternalExpertIds: async (db) => (await import("../experts/internal-team.js")).listInternalExpertIds(db),
  isApprovedExpert: async (user) => (await import("../experts/approval.js")).isApprovedExpert(user),
  paymentPlanSnapshot: async ({ prisma, service }) => {
    const [{ paymentPlanSnapshotFor }, { withCommissionSnapshot }, { currentCommissionPercent }] = await Promise.all([
      import("./service-plan-lookup.js"),
      import("./commission.js"),
      import("./commission-setting.js"),
    ]);
    return withCommissionSnapshot(
      await paymentPlanSnapshotFor({ prisma, serviceId: service.id, serviceSlug: service.slug, serviceName: service.name }),
      await currentCommissionPercent()
    );
  },
  ensureManager: async ({ prisma, projectId }) =>
    (await import("../../services/project-payment-success.service.js")).ensureProjectManagerForPaidProject({ dbClient: prisma, projectId }),
  startAi: async ({ projectId, userId }) => {
    const { getAiPm, isAiPmEnabled } = await import("../ai-pm/index.js");
    if (!isAiPmEnabled()) return { started: false, reason: "ai_pm_off" };
    const result = await getAiPm().startProject(projectId, { userId });
    return { started: true, result };
  },
  syncOpenToWork: async (freelancerId) => (await import("../../lib/freelancer-open-to-work.js")).syncFreelancerOpenToWorkStatus(freelancerId),
  notifyUser: async (userId, payload) => (await import("../../lib/notification-util.js")).sendNotificationToUser(userId, payload),
};

export const createAdminProjectService = (deps = {}) => {
  const prisma = deps.prisma;
  const logger = deps.logger || console;
  const d = { ...defaults, ...deps };

  const safely = async (label, fn, fallback = null) => {
    try {
      return await fn();
    } catch (error) {
      logger.warn?.(`[admin project] ${label} failed:`, error?.message || error);
      return fallback;
    }
  };

  /** Experts to choose from: team members first, then approved experts (search by name or email). */
  const listExpertOptions = async ({ search = "", limit = 30 } = {}) => {
    const q = oneSpace(search).slice(0, 80);
    const teamIds = await safely("internal team", () => d.listInternalExpertIds(prisma), []);
    const searchWhere = q
      ? { OR: [{ fullName: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }] }
      : {};
    const expertWhere = { OR: [{ role: "FREELANCER" }, { roles: { has: "FREELANCER" } }] };
    const select = { id: true, fullName: true, email: true, role: true, roles: true, status: true, onboardingComplete: true, deletedAt: true };
    const take = Math.max(1, Math.min(Number(limit) || 30, 100));
    const [team, others] = await Promise.all([
      teamIds.length
        ? prisma.user.findMany({ where: { AND: [{ id: { in: teamIds } }, expertWhere, { status: "ACTIVE", deletedAt: null }, searchWhere] }, select, take })
        : [],
      prisma.user.findMany({
        where: { AND: [expertWhere, { status: "ACTIVE", onboardingComplete: true, deletedAt: null }, ...(teamIds.length ? [{ id: { notIn: teamIds } }] : []), searchWhere] },
        select,
        orderBy: { fullName: "asc" },
        take,
      }),
    ]);
    const row = (user, isTeam) => ({ id: user.id, fullName: user.fullName, email: user.email, isTeam, approved: user.status === "ACTIVE" && user.onboardingComplete === true });
    return [...(team || []).map((user) => row(user, true)), ...(others || []).map((user) => row(user, false))];
  };

  const loadService = async (serviceId) => {
    const key = oneSpace(serviceId);
    if (!key) throw new AppError("Choose a service.", 400);
    const service = await prisma.service.findFirst({ where: { OR: [{ id: key }, { slug: key }] }, select: { id: true, slug: true, name: true, active: true } });
    if (!service) throw new AppError("That service was not found in Admin → Services.", 400);
    return service;
  };

  /**
   * POST /api/admin/projects { clientId, serviceId, expertId, price, isInternal, title?, description?, managerId? }
   * → { project, proposal, internal, manager, ai: { started, reason?, error? } }
   */
  const createProject = async ({ actorId, input = {} } = {}) => {
    if (!actorId) throw new AppError("Authentication required", 401);
    const clientId = idOf(input.clientId);
    const expertId = idOf(input.expertId);
    const managerId = input.managerId ? idOf(input.managerId) : "";
    const isInternal = input.isInternal === true || String(input.isInternal).toLowerCase() === "true";
    const price = Math.round(Number(String(input.price ?? "").replace(/,/g, "")));
    if (!clientId) throw new AppError("Choose the client.", 400);
    if (!expertId) throw new AppError("Choose the expert.", 400);
    if (!Number.isFinite(price) || price < 1 || price > MAX_ADMIN_PROJECT_PRICE) throw new AppError("Enter the price in rupees (before GST).", 400);
    if (input.managerId && !managerId) throw new AppError("Choose a project manager from the list.", 400);

    const service = await loadService(input.serviceId);
    const [client, expert, manager] = await Promise.all([
      prisma.user.findUnique({ where: { id: clientId }, select: { id: true, fullName: true, status: true, deletedAt: true } }),
      prisma.user.findUnique({ where: { id: expertId }, select: { id: true, fullName: true, role: true, roles: true, status: true, onboardingComplete: true, deletedAt: true } }),
      managerId ? prisma.user.findUnique({ where: { id: managerId }, select: { id: true, fullName: true, role: true, status: true } }) : null,
    ]);
    if (!client || client.deletedAt) throw new AppError("That client account was not found.", 400);
    if (String(client.status || "").toUpperCase() === "SUSPENDED") throw new AppError("That client account is suspended.", 400);
    if (!expert || expert.deletedAt || !isExpertAccount(expert)) throw new AppError("Choose an expert account (FREELANCER).", 400);
    if (String(expert.status || "").toUpperCase() !== "ACTIVE") throw new AppError("That expert's account is not active.", 400);
    if (String(expert.id) === String(client.id)) throw new AppError("The client and the expert must be different accounts.", 400);
    const teamIds = await safely("internal team", () => d.listInternalExpertIds(prisma), []);
    const isTeam = teamIds.includes(String(expert.id));
    if (!isTeam && !(await d.isApprovedExpert(expert))) {
      throw new AppError("This expert is not approved yet (pending experts get no new work). Choose an approved expert or a team member.", 400);
    }
    if (managerId && (!manager || String(manager.role).toUpperCase() !== "PROJECT_MANAGER" || String(manager.status).toUpperCase() !== "ACTIVE")) {
      throw new AppError("Choose an active project manager.", 400);
    }

    const title = oneSpace(input.title).slice(0, 200) || `${service.name} for ${oneSpace(client.fullName) || "client"}`;
    const description = String(input.description ?? "").trim().slice(0, 20000) || title;
    const plan = await safely("payment plan copy", () => d.paymentPlanSnapshot({ prisma, service }), null);
    const pricingProject = { paymentPlanVersion: QUOTE_PRICING_PLAN_VERSION, ...(plan ? { paymentPlan: plan } : {}) };
    const quote = Math.max(1, toFreelancerQuote(price, pricingProject));

    const create = async (db) => {
      const project = await db.project.create({
        data: {
          title,
          description,
          budget: price,
          serviceKey: service.slug,
          serviceType: service.name,
          status: isInternal ? "IN_PROGRESS" : "AWAITING_PAYMENT",
          progress: 0,
          ownerId: client.id,
          managerId: managerId || null,
          isInternal,
          paymentPlanVersion: QUOTE_PRICING_PLAN_VERSION,
          ...(plan ? { paymentPlan: plan } : {}),
        },
      });
      const proposal = await db.proposal.create({
        data: { coverLetter: ADMIN_PROPOSAL_COVER_LETTER, amount: quote, status: "ACCEPTED", freelancerId: expert.id, projectId: project.id },
      });
      if (typeof db.engagementAdminAuditLog?.create === "function") {
        await db.engagementAdminAuditLog.create({
          data: {
            adminId: String(actorId),
            targetUserId: client.id,
            action: ADMIN_CREATE_AUDIT_ACTION,
            entityType: "PROJECT",
            entityId: project.id,
            oldValue: null,
            newValue: { serviceKey: service.slug, expertId: expert.id, price, quote, isInternal, managerId: managerId || null, team: isTeam },
            reason: isInternal ? "Internal project made from admin" : "Project made from admin",
          },
        });
      }
      return { project, proposal };
    };
    const { project, proposal } = typeof prisma.$transaction === "function" ? await prisma.$transaction((tx) => create(tx)) : await create(prisma);

    await safely("open-to-work sync", () => d.syncOpenToWork(expert.id));
    let assignedManager = manager ? { id: manager.id, fullName: manager.fullName } : null;
    let ai = { started: false, reason: isInternal ? null : "starts_after_payment" };
    if (isInternal) {
      if (!assignedManager) {
        const result = await safely("manager assignment", () => d.ensureManager({ prisma, projectId: project.id }), null);
        assignedManager = result?.manager ? { id: result.manager.id, fullName: result.manager.fullName || result.manager.name || null } : null;
      }
      try {
        ai = await d.startAi({ projectId: project.id, userId: String(actorId) });
      } catch (error) {
        logger.warn?.("[admin project] AI project manager did not start:", error?.message || error);
        ai = { started: false, reason: "error", error: String(error?.message || error).slice(0, 300) };
      }
    }
    await safely("expert notice", () =>
      d.notifyUser(expert.id, {
        type: "project_assigned",
        title: "You have a new project",
        message: `You were added as the expert on "${title}".`,
        data: { projectId: project.id },
      })
    );
    if (!isInternal) {
      await safely("client notice", () =>
        d.notifyUser(client.id, {
          type: "project_ready",
          title: "Your project is ready",
          message: `"${title}" is ready with your expert. Pay the first part on the project page to start.`,
          data: { projectId: project.id },
        })
      );
    }
    return { project, proposal, internal: isInternal, team: isTeam, manager: assignedManager, ai };
  };

  return { createProject, listExpertOptions };
};

let instance = null;
export const getAdminProjectService = async () => {
  if (!instance) {
    const { prisma } = await import("../../lib/prisma.js");
    instance = createAdminProjectService({ prisma });
  }
  return instance;
};
export const setAdminProjectServiceForTesting = (replacement) => {
  instance = replacement;
};
