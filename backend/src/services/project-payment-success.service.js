import { prisma } from "../lib/prisma.js";
import { sendNotificationToUser } from "../lib/notification-util.js";
import {
  findBudgetBandProjectManager,
  resolveBudgetBandForAmount,
} from "./project-manager-assignment.service.js";

/**
 * Payment-success side effects owned by the PM-assignment track.
 *
 * handleProjectPaymentSucceeded() is called once from each payment handler
 * (verifyUpfrontPayment / payUpfront) after the payment is recorded. It:
 *   1. ensures the project has an active Project Manager (budget-band
 *      assignment, see project-manager-assignment.service.js),
 *   2. sends the "welcome" notifications (client + PM) exactly once per project,
 *   3. alerts all admins when no PM could be assigned,
 *   4. runs registered payment-success hooks (e.g. Meta Purchase tracking).
 *
 * It never throws: payment must not fail because of these side effects.
 */

const PM_WELCOME_NOTIFICATION_TYPE = "project_manager_assigned";
const PM_NEW_PROJECT_NOTIFICATION_TYPE = "project_assigned";
const ADMIN_NO_PM_NOTIFICATION_TYPE = "project_manager_unavailable";

const MANAGER_PUBLIC_SELECT = {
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

// ---------------------------------------------------------------------------
// Payment-success hooks (Track E: register the Meta "Purchase" event here)
// Usage: registerProjectPaymentSuccessHook(async ({ projectId, installmentSequence,
//          paymentId, amount, currency, userId, req, project }) => { ... })
// ---------------------------------------------------------------------------
const paymentSuccessHooks = new Set();

export const registerProjectPaymentSuccessHook = (hook) => {
  if (typeof hook === "function") paymentSuccessHooks.add(hook);
  return () => paymentSuccessHooks.delete(hook);
};

const runPaymentSuccessHooks = async (context) => {
  for (const hook of paymentSuccessHooks) {
    try {
      await hook(context);
    } catch (error) {
      console.error("[PaymentSuccess] Hook failed:", error?.message || error);
    }
  }
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
export const normalizeWhatsappDigits = (value) => {
  let digits = String(value || "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return digits.length >= 11 ? digits : null;
};

const getProfileDetails = (manager) => {
  const details = manager?.managerProfile?.profileDetails ?? manager?.profileDetails;
  return details && typeof details === "object" && !Array.isArray(details) ? details : {};
};

export const toPublicProjectManager = (manager) => {
  if (!manager?.id) return null;
  const details = getProfileDetails(manager);
  const whatsappNumber = normalizeWhatsappDigits(
    details.whatsappNumber || manager.phoneNumber || manager.phone
  );
  return {
    id: manager.id,
    fullName: manager.fullName || "Project Manager",
    avatar: manager.avatar || details.avatar || null,
    phone: manager.phoneNumber || manager.phone || null,
    whatsappNumber,
    whatsappLink: whatsappNumber ? `https://wa.me/${whatsappNumber}` : null,
    budgetBand: details.budgetBand || null,
    role: manager.role,
    status: manager.status,
  };
};

const isActiveProjectManager = (manager) =>
  manager?.role === "PROJECT_MANAGER" && String(manager?.status || "").toUpperCase() === "ACTIVE";

const hasWelcomeBeenSent = async (dbClient, { ownerId, projectId }) => {
  if (!ownerId) return false;
  try {
    const existing = await dbClient.notification.findFirst({
      where: {
        userId: ownerId,
        type: PM_WELCOME_NOTIFICATION_TYPE,
        data: { path: ["projectId"], equals: projectId },
      },
      select: { id: true },
    });
    return Boolean(existing);
  } catch (error) {
    console.warn("[PaymentSuccess] Could not check welcome notification:", error?.message);
    return false;
  }
};

const fireAndForget = (label, promise) => {
  Promise.resolve(promise).catch((error) =>
    console.error(`[PaymentSuccess] ${label} failed:`, error?.message || error)
  );
};

// ---------------------------------------------------------------------------
// Notifications
// sendNotificationToUser stores an in-app notification and also delivers it by
// email and WhatsApp (catalance_notification_v2 template) when the user has a
// phone number — the same channel every other notification uses.
// ---------------------------------------------------------------------------
// reason: "payment" (welcome) | "admin_change" | "manager_change" (any later change of project manager,
// from modules/projects/pm-handover.js). On a change the hired expert (freelancerId) is told too, and
// notifyManager: false leaves out the short "New project assigned" note when the new PM gets a handover.
// Returns who was told: { client, expert, manager }.
export const sendProjectManagerAssignmentNotifications = async ({
  project,
  manager,
  reason = "payment",
  notifyUser = sendNotificationToUser,
  freelancerId = null,
  notifyManager = true,
} = {}) => {
  if (!project?.id || !manager?.id) return { client: false, expert: false, manager: false };
  const publicManager = toPublicProjectManager(manager);
  const clientName = project.owner?.fullName || "the client";
  const projectTitle = project.title || "your project";
  const isChange = reason === "admin_change" || reason === "manager_change";
  const whatsappSuffix = publicManager.whatsappLink
    ? ` Say hi on WhatsApp: ${publicManager.whatsappLink}`
    : "";

  const tasks = [];
  if (project.ownerId) {
    tasks.push([
      "client",
      notifyUser(project.ownerId, {
        audience: "client",
        type: PM_WELCOME_NOTIFICATION_TYPE,
        title: isChange ? "Your project manager has changed" : "Welcome aboard!",
        message: isChange
          ? `Your project manager is now ${publicManager.fullName} for "${projectTitle}".${whatsappSuffix}`
          : `Welcome aboard! ${publicManager.fullName} is your project manager for "${projectTitle}".${whatsappSuffix}`,
        data: {
          projectId: project.id,
          managerId: manager.id,
          link: `client/project/${project.id}`,
        },
      }),
    ]);
  }

  if (isChange && freelancerId) {
    tasks.push([
      "expert",
      notifyUser(freelancerId, {
        audience: "freelancer",
        type: PM_WELCOME_NOTIFICATION_TYPE,
        title: "Your project manager has changed",
        message: `Your project manager is now ${publicManager.fullName} for "${projectTitle}".`,
        data: {
          projectId: project.id,
          managerId: manager.id,
          link: `freelancer/project/${project.id}`,
        },
      }),
    ]);
  }

  if (notifyManager) {
    tasks.push([
      "manager",
      notifyUser(manager.id, {
        type: PM_NEW_PROJECT_NOTIFICATION_TYPE,
        title: "New project assigned",
        message: `New project assigned: "${projectTitle}" for client ${clientName}.`,
        data: {
          projectId: project.id,
          clientId: project.ownerId || null,
          link: `project-manager/projects/${project.id}`,
        },
      }),
    ]);
  }

  const settled = await Promise.allSettled(tasks.map(([, task]) => Promise.resolve(task)));
  const told = { client: false, expert: false, manager: false };
  settled.forEach((result, index) => {
    told[tasks[index][0]] = result.status === "fulfilled";
  });
  return told;
};

const alertAdminsNoProjectManager = async ({ dbClient, project, projectBand, notifyUser }) => {
  const admins = await dbClient.user.findMany({
    where: { role: "ADMIN", status: "ACTIVE" },
    select: { id: true },
  });
  await Promise.allSettled(
    admins.map((admin) =>
      notifyUser(admin.id, {
        type: ADMIN_NO_PM_NOTIFICATION_TYPE,
        title: "No project manager available",
        message: `"${project.title || "A project"}" was paid (budget band ${projectBand}) but no active project manager is free. Please assign one.`,
        data: { projectId: project.id, link: `admin/projects/${project.id}` },
      })
    )
  );
};

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------
export const ensureProjectManagerForPaidProject = async ({
  dbClient = prisma,
  projectId,
  isFirstInstallment = true,
  notifyUser = sendNotificationToUser,
} = {}) => {
  const project = await dbClient.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      title: true,
      budget: true,
      serviceKey: true,
      serviceType: true,
      ownerId: true,
      managerId: true,
      owner: { select: { id: true, fullName: true } },
      manager: { select: MANAGER_PUBLIC_SELECT },
    },
  });
  if (!project) return { manager: null, assigned: false, reason: "project_not_found" };

  let manager = isActiveProjectManager(project.manager) ? project.manager : null;
  let assigned = false;
  let projectBand = resolveBudgetBandForAmount(project.budget);
  let strategy = manager ? "existing" : null;

  if (!manager) {
    const selection = await findBudgetBandProjectManager({
      dbClient,
      project,
      excludeManagerId: project.managerId || null,
    });
    projectBand = selection.projectBand;
    strategy = selection.strategy;

    if (selection.manager?.id) {
      // Conditional write keeps concurrent calls idempotent.
      const result = await dbClient.project.updateMany({
        where: { id: project.id, managerId: project.managerId ?? null },
        data: { managerId: selection.manager.id },
      });
      const fresh = await dbClient.project.findUnique({
        where: { id: project.id },
        select: { manager: { select: MANAGER_PUBLIC_SELECT } },
      });
      manager = isActiveProjectManager(fresh?.manager) ? fresh.manager : null;
      assigned = result.count > 0;
    }
  }

  if (!manager) {
    fireAndForget(
      "admin alert",
      alertAdminsNoProjectManager({ dbClient, project, projectBand, notifyUser })
    );
    return { manager: null, assigned: false, projectBand, strategy: "none" };
  }

  // Welcome messages go out once per project: on the first installment, or
  // whenever a PM is assigned late (e.g. after an earlier "no PM" alert).
  if (isFirstInstallment || assigned) {
    const alreadyWelcomed = await hasWelcomeBeenSent(dbClient, {
      ownerId: project.ownerId,
      projectId: project.id,
    });
    if (!alreadyWelcomed) {
      fireAndForget(
        "assignment notifications",
        sendProjectManagerAssignmentNotifications({ project, manager, notifyUser })
      );
    }
  }

  return {
    manager: toPublicProjectManager(manager),
    assigned,
    projectBand,
    strategy,
  };
};

export const handleProjectPaymentSucceeded = async ({
  projectId,
  installmentSequence = 1,
  paymentId = null,
  amount = null,
  currency = "INR",
  userId = null,
  req = null,
  dbClient = prisma,
  notifyUser = sendNotificationToUser,
} = {}) => {
  let assignment = { manager: null, assigned: false };
  try {
    assignment = await ensureProjectManagerForPaidProject({
      dbClient,
      projectId,
      isFirstInstallment: Number(installmentSequence) === 1,
      notifyUser,
    });
  } catch (error) {
    console.error("[PaymentSuccess] PM assignment failed:", error?.message || error);
  }

  await runPaymentSuccessHooks({
    projectId,
    installmentSequence,
    paymentId,
    amount,
    currency,
    userId,
    req,
    assignedManager: assignment.manager,
  });

  return assignment;
};
