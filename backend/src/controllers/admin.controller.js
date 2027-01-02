import { Prisma } from "@prisma/client";
import { asyncHandler } from "../utils/async-handler.js";
import { presentProjectPricingForViewer } from "../modules/projects/project-pricing.js";
import {
  defaultPaymentPlanFor,
  describePaymentPlan,
  validatePaymentPlan,
} from "../modules/projects/service-payment-plan.js";
import { clearServicePaymentPlanCache } from "../modules/projects/service-plan-lookup.js";
import {
  createServiceQuestionHistory,
  toQuestionExport,
} from "../modules/projects/service-questions-history.js";
import {
  getSettingVersion,
  listSettingVersions,
  saveSettingVersion,
} from "../modules/whatsapp-agent/setting-versions.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import { sendNotificationToUser } from "../lib/notification-util.js";
import { createChatContactPrivacy } from "../lib/chat-contact-privacy.js";
import { sendEmail } from "../lib/email-service.js";
import { checkExpertProfileById, describeMissing } from "../modules/experts/profile-completeness.js"; // round 4 (C1)
import { buildFreelancerProfileDetailsObject } from "../modules/users/freelancer-profile-details.mapper.js";
import { hashPassword } from "../modules/users/password.utils.js";
import {
  BUDGET_BAND_KEYS,
  normalizeBudgetBand,
  reassignProjectsFromProjectManager,
} from "../services/project-manager-assignment.service.js";

// PM data model: photo -> User.avatar; WhatsApp number -> User.phoneNumber
// (mirrored to User.phone, which the notification/WhatsApp pipeline reads);
// budget band -> ManagerProfile.profileDetails.budgetBand.
const parseOptionalBudgetBand = (rawValue) => {
  if (rawValue === undefined) return undefined;
  if (rawValue === null || String(rawValue).trim() === "") return null;
  const band = normalizeBudgetBand(rawValue);
  if (!band) {
    throw new AppError(`Budget band must be one of: ${BUDGET_BAND_KEYS.join(", ")}.`, 400);
  }
  return band;
};

const parseOptionalAvatar = (rawValue) => {
  if (rawValue === undefined) return undefined;
  const value = String(rawValue || "").trim();
  if (!value) return null;
  if (!/^https?:\/\//i.test(value)) {
    throw new AppError("Photo must be an uploaded image URL.", 400);
  }
  return value;
};

const pickPmWhatsappNumber = (body = {}) => {
  const raw =
    typeof body.whatsappNumber === "string"
      ? body.whatsappNumber
      : typeof body.phoneNumber === "string"
        ? body.phoneNumber
        : undefined;
  return raw === undefined ? undefined : raw.trim();
};

// Helper to get or initialize catalog - DEPRECATED
// We now use relational tables Service and ServiceQuestion

const PM_ROLE = "PROJECT_MANAGER";
const ADMIN_ROLE = "ADMIN";

const normalizeText = (value) => String(value || "").trim();

const toIsoOrNull = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

const toTaskKeySet = (value) => {
  if (Array.isArray(value)) {
    return new Set(value.map((item) => String(item || "").trim()).filter(Boolean));
  }

  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) {
        return new Set(parsed.map((item) => String(item || "").trim()).filter(Boolean));
      }
    } catch {
      return new Set();
    }
  }

  return new Set();
};

const hasFirstTaskCompletion = (project) => {
  const completedTasks = toTaskKeySet(project?.completedTasks);
  return Array.from(completedTasks).some((taskKey) => String(taskKey).startsWith("1-"));
};

const getApprovedPhaseSet = (project = {}) =>
  new Set(
    (Array.isArray(project?.milestoneApprovals) ? project.milestoneApprovals : [])
      .map((item) => Number(item?.phase))
      .filter(Number.isFinite)
  );

const countCompletedLifecyclePhases = (project = {}) => {
  const approved = getApprovedPhaseSet(project);
  const phase1Done =
    hasFirstTaskCompletion(project) ||
    approved.has(2) ||
    approved.has(3) ||
    approved.has(4);

  return [phase1Done, approved.has(2), approved.has(3), approved.has(4)].filter(Boolean).length;
};

const mapAssignedProjectStatus = (project = {}) => {
  const hasIssue = Array.isArray(project?.disputes)
    ? project.disputes.some((item) => String(item?.status || "").toUpperCase() !== "RESOLVED")
    : false;

  if (hasIssue) return "Issue Raised";

  const rawStatus = String(project?.status || "").toUpperCase();
  if (rawStatus === "DRAFT") return "Proposal";

  const completedPhases = countCompletedLifecyclePhases(project);
  if (completedPhases >= 4) return "Completed";
  if (rawStatus === "IN_PROGRESS" || completedPhases > 0) return "In Progress";

  return "Started";
};

const getAcceptedProposal = (project = {}) => {
  const proposals = Array.isArray(project?.proposals) ? project.proposals : [];
  return (
    proposals.find((item) => String(item?.status || "").toUpperCase() === "ACCEPTED") ||
    proposals.find((item) => String(item?.status || "").toUpperCase() === "REPLACED") ||
    null
  );
};

const getCanonicalProjectChatServiceKey = (project = {}) => {
  const activeProposal = getAcceptedProposal(project);
  const freelancerId = normalizeText(activeProposal?.freelancerId || activeProposal?.freelancer?.id || "unknown");
  return `CHAT:${project.id}:${normalizeText(project.ownerId)}:${freelancerId}`;
};

const resolveProjectChatConversations = async (project = {}) => {
  const canonicalServiceKey = getCanonicalProjectChatServiceKey(project);
  const conversations = await prisma.chatConversation.findMany({
    where: {
      OR: [
        { service: canonicalServiceKey },
        { service: { startsWith: `CHAT:${project.id}:` } },
        { service: { contains: project.id } },
        { projectTitle: project.title || undefined },
      ],
    },
    orderBy: { updatedAt: "desc" },
  });

  const seen = new Set();
  return conversations.filter((conversation) => {
    if (!conversation?.id || seen.has(conversation.id)) return false;
    seen.add(conversation.id);
    return true;
  });
};

const buildMilestonesForAdminProject = (project = {}) => {
  const approved = new Set(
    (Array.isArray(project?.milestoneApprovals) ? project.milestoneApprovals : [])
      .map((item) => Number(item?.phase))
      .filter(Number.isFinite)
  );
  const firstTaskCompleted = hasFirstTaskCompletion(project);
  const phase1Done = firstTaskCompleted || approved.has(2) || approved.has(3) || approved.has(4);

  const phaseRows = [
    { phase: 1, title: "Kickoff & UI Design", percent: 0 },
    { phase: 2, title: "Core Development", percent: 25 },
    { phase: 3, title: "Integration & Testing", percent: 25 },
    { phase: 4, title: "Launch & Documentation", percent: 50 },
  ];

  return phaseRows.map((entry) => {
    const amount = Math.round((Number(project?.budget || 0) * entry.percent) / 100);
    const isApproved = entry.phase === 1 ? phase1Done : approved.has(entry.phase);

    let status = "Locked";
    let eligibleForApproval = false;

    if (entry.phase === 1) {
      status = phase1Done ? "Completed" : "Pending";
    } else if (isApproved) {
      status = "Approved";
    } else if (
      (entry.phase === 2 && phase1Done) ||
      (entry.phase === 3 && approved.has(2)) ||
      (entry.phase === 4 && approved.has(3))
    ) {
      status = "Pending Approval";
      eligibleForApproval = true;
    }

    return {
      phase: entry.phase,
      title: entry.title,
      percentage: entry.percent,
      amount,
      status,
      eligibleForApproval,
      validationNotes:
        entry.phase === 1
          ? firstTaskCompleted
            ? "First task completed by freelancer. Phase 2 can move to PM approval."
            : "Waiting for freelancer to complete first task."
          : eligibleForApproval
            ? "Ready for Project Manager approval."
            : "Waiting for previous phase completion.",
    };
  });
};

// Get dashboard stats
export const getDashboardStats = asyncHandler(async (req, res) => {
  try {
    // round 4 (D): real numbers only. Deleted / cancelled projects, internal projects, test accounts (and
    // their projects), AI PM test projects and voided payments are left out (modules/projects/dashboard-numbers.js).
    // Revenue = what clients paid (Project.spent) on the counted projects, minus voided payments.
    const { computeDashboardNumbers, computeExcludedSummary } = await import("../modules/projects/dashboard-numbers.js");
    const { countableProjectWhere } = await import("../modules/projects/project-flags.js");
    const { listTestProjectIds } = await import("../modules/ai-pm/test-projects.js");
    const testProjectIds = await listTestProjectIds({ prisma }).catch(() => []);
    const [stats, excluded] = await Promise.all([
      computeDashboardNumbers({ prisma, testProjectIds }),
      computeExcludedSummary({ prisma, testProjectIds }),
    ]);

    // Recent users: the 5 newest real accounts (no test or deleted accounts)
    let recentUsers = [];
    try {
      recentUsers = await prisma.user.findMany({
        where: { isTest: false, deletedAt: null },
        orderBy: { createdAt: "desc" },
        take: 5,
        select: { id: true, fullName: true, email: true, role: true, createdAt: true }
      });
    } catch (e) {
      console.error("Recent users query failed:", e);
    }

    // Recent projects: the 5 newest counted projects
    let recentProjects = [];
    try {
      recentProjects = await prisma.project.findMany({
        where: countableProjectWhere({ testProjectIds }),
        orderBy: { createdAt: "desc" },
        take: 5,
        include: { owner: { select: { fullName: true } } }
      });
    } catch (e) {
      console.error("Recent projects query failed:", e);
    }

    res.json({
      data: {
        stats,
        excluded,
        recentUsers,
        recentProjects
      }
    });
  } catch (error) {
    console.error("Admin stats error:", error);
    res.status(500).json({ error: "Failed to fetch admin stats", details: error.message });
  }
});

export const getContactInquiries = asyncHandler(async (req, res) => {
  // Round 4 (E2): status filter (?status=NEW|REPLIED|CLOSED), search and counts; same { inquiries } shape.
  const { getContactInquiryService } = await import("../modules/contact/contact-inquiries.js");
  const service = await getContactInquiryService();
  const result = await service.list({ status: req.query.status, limit: req.query.limit, search: req.query.search });

  res.json({ data: result });
});

// Get all users with pagination and filtering
export const getUsers = asyncHandler(async (req, res) => {
  try {
    // Check if prisma client is available
    if (!prisma) {
      console.error("Prisma client is not initialized");
      return res.status(500).json({ error: "Database connection not available" });
    }

    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 10;
    const search = req.query.search || "";
    const role = req.query.role || undefined;
    const status = req.query.status || undefined;
    const isVerified = req.query.isVerified === 'true' ? true : req.query.isVerified === 'false' ? false : undefined;
    const view = req.query.view || undefined;

    console.log("getUsers called with role:", role, "status:", status, "isVerified:", isVerified, "view:", view, "search:", search);

    // Build where clause for Prisma
    let where = {
      ...(role && role !== "ALL" ? { role } : {}),
      ...(status && status !== "ALL" ? { status } : {}),
      ...(isVerified !== undefined && { isVerified }),
      // round 4 (D): accounts deleted from admin show only under the Suspended filter
      ...(status === "SUSPENDED" ? {} : { deletedAt: null }),
      ...(search && {
        OR: [
          { fullName: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } },
          { phone: { contains: search, mode: 'insensitive' } },
          { phoneNumber: { contains: search, mode: 'insensitive' } }
        ]
      })
    };

    // Special view for approvals page
    if (view === 'approvals') {
      where = {
        ...(role ? { role } : { role: { not: 'ADMIN' } }),
        deletedAt: null, // round 4 (D)
        OR: [
          { status: 'PENDING_APPROVAL' },
          {
            AND: [
              { role: 'FREELANCER' },
              { isVerified: false }
            ]
          }
        ],
        ...(search && {
          AND: [
            {
              OR: [
                { fullName: { contains: search, mode: 'insensitive' } },
                { email: { contains: search, mode: 'insensitive' } }
              ]
            }
          ]
        })
      };
    }

    const total = await prisma.user.count({ where });

    const users = await prisma.user.findMany({
      where,
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
        phoneNumber: true,
        role: true,
        status: true,
        isVerified: true,
        avatar: true,
        onboardingComplete: true,
        isTest: true, // round 4 (D)
        deletedAt: true, // round 4 (D)
        createdAt: true,
        updatedAt: true,
        freelancerProfile: {
          select: {
            openToWorkOverride: true, // round 4 (D)
            openToWork: true,
            profileRole: true,
            professionalBio: true,
            services: true,
            serviceDetails: true,
            profilePhoto: true,
            isVerified: true,
            username: true,
            rating: true,
            reviewCount: true,
            experienceYears: true,
            workExperience: true,
            resume: true,
            deliveryPolicyAccepted: true,
            communicationPolicyAccepted: true,
            acceptInProgressProjects: true,
            customProjectLimit: true,
            updatedAt: true,
          },
        },
        managerProfile: {
          select: {
            profileDetails: true,
          },
        },
        proposals: {
          where: { status: 'ACCEPTED', project: { deletedAt: null } }, // round 4 (D): deleted projects left out
          select: {
            id: true,
            status: true,
            project: { select: { id: true, title: true, status: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit
    });

    const paginatedUsers = users.map((user) => {
      const activeProjects = Array.isArray(user.proposals)
        ? user.proposals.filter((p) => p.project?.status === 'IN_PROGRESS' || p.status === 'ACCEPTED')
        : [];
      return {
        ...user,
        activeProjectsCount: activeProjects.length,
        profileDetails:
          user.managerProfile?.profileDetails && typeof user.managerProfile.profileDetails === "object"
            ? user.managerProfile.profileDetails
            : undefined,
      };
    });

    res.json({
      data: {
        users: paginatedUsers,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit)
        }
      }
    });
  } catch (error) {
    console.error("Admin getUsers error:", error.message);
    console.error("Stack:", error.stack);
    res.status(500).json({ error: "Failed to fetch users", details: error.message });
  }
});

export const createProjectManager = asyncHandler(async (req, res) => {
  const fullName = String(req.body?.fullName || "").trim();
  const email = String(req.body?.email || "")
    .trim()
    .toLowerCase();
  const password = String(req.body?.password || "");
  const phoneNumber = pickPmWhatsappNumber(req.body) || "";
  const avatar = parseOptionalAvatar(req.body?.avatar);
  const budgetBand = parseOptionalBudgetBand(req.body?.budgetBand);

  if (!fullName) {
    throw new AppError("Full name is required.", 400);
  }

  if (!email) {
    throw new AppError("Email is required.", 400);
  }

  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailPattern.test(email)) {
    throw new AppError("Please provide a valid email address.", 400);
  }

  if (password.length < 8) {
    throw new AppError("Password must be at least 8 characters long.", 400);
  }

  const existingUser = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });

  if (existingUser) {
    throw new AppError("A user with this email already exists.", 409);
  }

  const passwordHash = await hashPassword(password);

  const manager = await prisma.user.create({
    data: {
      fullName,
      email,
      passwordHash,
      role: "PROJECT_MANAGER",
      status: "ACTIVE",
      isVerified: true,
      onboardingComplete: true,
      ...(phoneNumber ? { phoneNumber, phone: phoneNumber } : {}),
      ...(avatar ? { avatar } : {}),
      managerProfile: {
        create: {
          profileDetails: budgetBand ? { budgetBand } : {},
        },
      },
    },
    select: {
      id: true,
      fullName: true,
      email: true,
      phoneNumber: true,
      avatar: true,
      role: true,
      status: true,
      isVerified: true,
      createdAt: true,
      managerProfile: { select: { profileDetails: true } },
    },
  });

  res.status(201).json({ data: manager });
});

export const updateProjectManager = asyncHandler(async (req, res) => {
  const { userId } = req.params;
  const fullName = typeof req.body?.fullName === "string" ? req.body.fullName.trim() : undefined;
  const rawEmail = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : undefined;
  const phoneNumber = pickPmWhatsappNumber(req.body);
  const password = typeof req.body?.password === "string" ? req.body.password : undefined;
  const status = typeof req.body?.status === "string" ? req.body.status.trim().toUpperCase() : undefined;
  const avatar = parseOptionalAvatar(req.body?.avatar);
  const budgetBand = parseOptionalBudgetBand(req.body?.budgetBand);

  const existingManager = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      role: true,
      email: true,
      managerProfile: { select: { userId: true, profileDetails: true } },
    },
  });

  if (!existingManager || existingManager.role !== "PROJECT_MANAGER") {
    throw new AppError("Project Manager not found.", 404);
  }

  const updateData = {};

  if (fullName !== undefined) {
    if (!fullName) {
      throw new AppError("Full name is required.", 400);
    }
    updateData.fullName = fullName;
  }

  if (rawEmail !== undefined) {
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!rawEmail || !emailPattern.test(rawEmail)) {
      throw new AppError("Please provide a valid email address.", 400);
    }

    if (rawEmail !== existingManager.email) {
      const emailOwner = await prisma.user.findUnique({
        where: { email: rawEmail },
        select: { id: true },
      });
      if (emailOwner && emailOwner.id !== userId) {
        throw new AppError("A user with this email already exists.", 409);
      }
    }

    updateData.email = rawEmail;
  }

  if (phoneNumber !== undefined) {
    updateData.phone = phoneNumber || null;
    updateData.phoneNumber = phoneNumber || null;
  }

  if (avatar !== undefined) {
    updateData.avatar = avatar;
  }

  if (status !== undefined) {
    if (!["ACTIVE", "SUSPENDED", "PENDING_APPROVAL"].includes(status)) {
      throw new AppError("Invalid status.", 400);
    }
    updateData.status = status;
    updateData.suspendedAt = status === "SUSPENDED" ? new Date() : null;
  }

  if (password !== undefined) {
    if (password && password.length < 8) {
      throw new AppError("Password must be at least 8 characters long.", 400);
    }
    if (password) {
      updateData.passwordHash = await hashPassword(password);
    }
  }

  if (Object.keys(updateData).length === 0 && budgetBand === undefined) {
    throw new AppError("No updates provided.", 400);
  }

  if (budgetBand !== undefined) {
    const currentDetails =
      existingManager.managerProfile?.profileDetails &&
      typeof existingManager.managerProfile.profileDetails === "object" &&
      !Array.isArray(existingManager.managerProfile.profileDetails)
        ? existingManager.managerProfile.profileDetails
        : {};
    const nextDetails = { ...currentDetails, budgetBand };
    if (!budgetBand) delete nextDetails.budgetBand;
    await prisma.managerProfile.upsert({
      where: { userId },
      update: { profileDetails: nextDetails },
      create: { userId, profileDetails: nextDetails },
    });
  }

  const updatedManager = await prisma.user.update({
    where: { id: userId },
    data: updateData,
    select: {
      id: true,
      fullName: true,
      email: true,
      role: true,
      status: true,
      isVerified: true,
      phone: true,
      phoneNumber: true,
      avatar: true,
      createdAt: true,
      updatedAt: true,
      managerProfile: { select: { profileDetails: true } },
    },
  });

  // round 8 (P2): a login email changed here gets the same audit note and notices (old and new address) as
  // Admin → "Login and alert email" (modules/users/staff-emails.js). Best effort, in the background.
  if (updateData.email && updateData.email !== existingManager.email) {
    import("../modules/users/staff-emails.js")
      .then(({ createStaffEmails }) =>
        createStaffEmails({ prisma }).recordLoginEmailChange({
          userId,
          actorId: req.user?.sub || req.user?.id || null,
          fullName: updatedManager.fullName,
          oldEmail: existingManager.email,
          newEmail: updatedManager.email,
        })
      )
      .catch((error) => console.warn("[admin] login email change notice failed:", error?.message || error));
  }

  let reassignmentSummary = null;
  if (status === "SUSPENDED") {
    reassignmentSummary = await reassignProjectsFromProjectManager({ managerId: userId });
  }

  res.json({ data: { ...updatedManager, reassignmentSummary } });
});

const ensureProjectBelongsToManager = async (projectId, managerId) => {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      title: true,
      managerId: true,
      status: true,
      closureHandoverConfirmed: true,
      closureDeliverablesConfirmed: true,
      closureReceiptConfirmed: true,
      closureNoIssuesConfirmed: true,
      milestoneApprovals: { select: { phase: true } },
      completedTasks: true,
      verifiedTasks: true,
      customSop: true,
      disputes: { select: { status: true } },
    },
  });

  if (!project || String(project.managerId || "") !== String(managerId)) {
    throw new AppError("Project not found for this Project Manager.", 404);
  }

  return project;
};

export const updateProjectManagerProfile = asyncHandler(async (req, res) => {
  const { userId } = req.params;
  const profileDetails = req.body?.profileDetails && typeof req.body.profileDetails === "object"
    ? req.body.profileDetails
    : {};

  const existingManager = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, managerProfile: { select: { userId: true, profileDetails: true } } },
  });

  if (!existingManager || existingManager.role !== "PROJECT_MANAGER") {
    throw new AppError("Project Manager not found.", 404);
  }

  // Preserve keys the profile form does not edit (e.g. budgetBand) unless sent.
  const previousDetails =
    existingManager.managerProfile?.profileDetails &&
    typeof existingManager.managerProfile.profileDetails === "object" &&
    !Array.isArray(existingManager.managerProfile.profileDetails)
      ? existingManager.managerProfile.profileDetails
      : {};
  if (Object.prototype.hasOwnProperty.call(profileDetails, "budgetBand")) {
    const band = parseOptionalBudgetBand(profileDetails.budgetBand);
    if (band) profileDetails.budgetBand = band;
    else delete profileDetails.budgetBand;
  } else if (previousDetails.budgetBand) {
    profileDetails.budgetBand = previousDetails.budgetBand;
  }

  if (existingManager.managerProfile?.userId) {
    await prisma.managerProfile.update({
      where: { userId },
      data: { profileDetails },
    });
  } else {
    await prisma.managerProfile.create({
      data: { userId, profileDetails },
    });
  }

  const refreshed = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      fullName: true,
      email: true,
      phone: true,
      managerProfile: { select: { profileDetails: true } },
    },
  });

  res.json({ data: refreshed });
});

export const updateProjectManagerNotification = asyncHandler(async (req, res) => {
  const { userId, notificationId } = req.params;
  const read = typeof req.body?.read === "boolean" ? req.body.read : true;

  const notification = await prisma.notification.findUnique({
    where: { id: notificationId },
    select: { id: true, userId: true },
  });

  if (!notification || String(notification.userId || "") !== String(userId)) {
    throw new AppError("Notification not found for this Project Manager.", 404);
  }

  const updated = await prisma.notification.update({
    where: { id: notificationId },
    data: { read },
  });

  res.json({ data: updated });
});

export const markAllProjectManagerNotificationsRead = asyncHandler(async (req, res) => {
  const { userId } = req.params;

  await prisma.notification.updateMany({
    where: { userId, read: false },
    data: { read: true },
  });

  res.json({ data: { success: true } });
});

export const updateProjectManagerReport = asyncHandler(async (req, res) => {
  const { userId, reportId } = req.params;
  const status = typeof req.body?.status === "string" ? req.body.status.trim().toUpperCase() : undefined;
  const notes = typeof req.body?.notes === "string" ? req.body.notes.trim() : undefined;

  const report = await prisma.adminEscalation.findUnique({
    where: { id: reportId },
    select: { id: true, raisedById: true, notes: true },
  });

  if (!report || String(report.raisedById || "") !== String(userId)) {
    throw new AppError("Report not found for this Project Manager.", 404);
  }

  const nextData = {};
  if (status) {
    if (!["OPEN", "IN_PROGRESS", "RESOLVED"].includes(status)) {
      throw new AppError("Invalid report status.", 400);
    }
    nextData.status = status;
  }

  if (notes !== undefined) {
    nextData.notes = notes
      ? JSON.stringify({
          source: "ADMIN_REVIEW",
          note: notes,
          previous: report.notes || null,
        })
      : null;
  }

  const updated = await prisma.adminEscalation.update({
    where: { id: reportId },
    data: nextData,
    include: { project: { select: { id: true, title: true } } },
  });

  res.json({ data: updated });
});

export const createProjectManagerMeeting = asyncHandler(async (req, res) => {
  const { userId } = req.params;
  const projectId = String(req.body?.projectId || "").trim();
  const title = String(req.body?.title || "Project Sync").trim();
  const startsAt = new Date(req.body?.startsAt);
  const endsAt = new Date(req.body?.endsAt);
  const participantScope = String(req.body?.participantScope || "BOTH").trim().toUpperCase();
  const platform = String(req.body?.platform || "INTERNAL").trim().toUpperCase();
  const notes = String(req.body?.notes || "").trim();

  if (!projectId) throw new AppError("projectId is required.", 400);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
    throw new AppError("Invalid meeting time.", 400);
  }

  await ensureProjectBelongsToManager(projectId, userId);

  const date = new Date(startsAt);
  date.setHours(0, 0, 0, 0);
  const startHour = startsAt.getHours();
  const endHour = Math.max(startHour + 1, endsAt.getHours() + (endsAt.getMinutes() > 0 ? 1 : 0));

  const meeting = await prisma.appointment.create({
    data: {
      title,
      description: JSON.stringify({ participantScope, platform, notes, meetingType: "ADMIN_PM_MEETING" }),
      date,
      startHour,
      endHour,
      status: "APPROVED",
      meetingLink:
        platform === "ZOOM"
          ? `https://zoom.us/j/${Date.now()}`
          : platform === "GOOGLE_MEET"
            ? "https://meet.google.com/new"
            : `internal://meeting/${Date.now()}`,
      bookedById: userId,
      managerId: userId,
      projectId,
    },
    include: {
      bookedBy: { select: { id: true, fullName: true, email: true } },
      project: { select: { id: true, title: true } },
    },
  });

  res.status(201).json({ data: meeting });
});

export const updateProjectManagerMeeting = asyncHandler(async (req, res) => {
  const { userId, meetingId } = req.params;
  const startsAt = req.body?.startsAt ? new Date(req.body.startsAt) : null;
  const endsAt = req.body?.endsAt ? new Date(req.body.endsAt) : null;
  const status = typeof req.body?.status === "string" ? req.body.status.trim().toUpperCase() : undefined;

  const meeting = await prisma.appointment.findUnique({
    where: { id: meetingId },
    select: { id: true, managerId: true },
  });

  if (!meeting || String(meeting.managerId || "") !== String(userId)) {
    throw new AppError("Meeting not found for this Project Manager.", 404);
  }

  const updateData = {};

  if (startsAt || endsAt) {
    if (!startsAt || !endsAt || Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
      throw new AppError("Invalid meeting time.", 400);
    }

    const date = new Date(startsAt);
    date.setHours(0, 0, 0, 0);
    const startHour = startsAt.getHours();
    const endHour = Math.max(startHour + 1, endsAt.getHours() + (endsAt.getMinutes() > 0 ? 1 : 0));
    updateData.date = date;
    updateData.startHour = startHour;
    updateData.endHour = endHour;
  }

  if (status) {
    if (!["PENDING", "APPROVED", "REJECTED", "CANCELLED"].includes(status)) {
      throw new AppError("Invalid meeting status.", 400);
    }
    updateData.status = status;
  }

  const updated = await prisma.appointment.update({
    where: { id: meetingId },
    data: updateData,
    include: {
      bookedBy: { select: { id: true, fullName: true, email: true } },
      project: { select: { id: true, title: true } },
    },
  });

  res.json({ data: updated });
});

export const approveProjectManagerMilestone = asyncHandler(async (req, res) => {
  const { userId, projectId } = req.params;
  const phaseNumber = Number(req.body?.phase);
  const note = String(req.body?.pmNote || req.body?.notes || "").trim() || null;

  if (![2, 3, 4].includes(phaseNumber)) {
    throw new AppError("phase must be 2, 3 or 4.", 400);
  }

  const project = await ensureProjectBelongsToManager(projectId, userId);

  const approvedPhases = new Set(
    (Array.isArray(project.milestoneApprovals) ? project.milestoneApprovals : [])
      .map((item) => Number(item.phase))
  );

  if (phaseNumber === 2 && !hasFirstTaskCompletion(project)) {
    throw new AppError("Phase 2 approval unlocks only after freelancer completes the first task.", 400);
  }
  if (phaseNumber === 3 && !approvedPhases.has(2)) {
    throw new AppError("Phase 3 is locked until Phase 2 is approved.", 400);
  }
  if (phaseNumber === 4 && !approvedPhases.has(3)) {
    throw new AppError("Final Phase is locked until Phase 3 is approved.", 400);
  }

  const existing = await prisma.milestoneApproval.findUnique({
    where: { projectId_phase: { projectId, phase: phaseNumber } },
  });
  if (existing) {
    throw new AppError(`Phase ${phaseNumber} is already approved.`, 409);
  }

  const approval = await prisma.milestoneApproval.create({
    data: {
      projectId,
      managerId: userId,
      phase: phaseNumber,
      notes: note,
    },
  });

  res.json({ data: approval });
});

export const finalizeProjectManagerHandover = asyncHandler(async (req, res) => {
  const { userId, projectId } = req.params;
  const handoverConfirmed = Boolean(req.body?.handoverConfirmed);
  const deliverablesConfirmed = Boolean(req.body?.deliverablesConfirmed);
  const finalFilesDelivered = Boolean(req.body?.finalFilesDelivered);
  const receiptConfirmed = Boolean(req.body?.receiptConfirmed);
  const noIssuesConfirmed = Boolean(req.body?.noIssuesConfirmed);

  const project = await ensureProjectBelongsToManager(projectId, userId);

  if (handoverConfirmed && deliverablesConfirmed && finalFilesDelivered && receiptConfirmed && noIssuesConfirmed) {
    const unresolvedDisputes = (project.disputes || []).filter(
      (item) => String(item.status || "").toUpperCase() !== "RESOLVED"
    );
    if (unresolvedDisputes.length) {
      throw new AppError("Cannot complete project: There are unresolved disputes.", 400);
    }
  }

  const updated = await prisma.project.update({
    where: { id: projectId },
    data: {
      closureHandoverConfirmed: handoverConfirmed,
      closureDeliverablesConfirmed: Boolean(deliverablesConfirmed && finalFilesDelivered),
      closureReceiptConfirmed: receiptConfirmed,
      closureNoIssuesConfirmed: noIssuesConfirmed,
      closureVerifiedById: userId,
      closureVerifiedAt: new Date(),
      ...(handoverConfirmed && deliverablesConfirmed && finalFilesDelivered && receiptConfirmed && noIssuesConfirmed
        ? { status: "COMPLETED" }
        : {}),
    },
    select: {
      id: true,
      status: true,
      closureHandoverConfirmed: true,
      closureDeliverablesConfirmed: true,
      closureReceiptConfirmed: true,
      closureNoIssuesConfirmed: true,
      closureVerifiedAt: true,
    },
  });

  res.json({ data: updated });
});

export const getProjectManagerProjectDetails = asyncHandler(async (req, res) => {
  const { userId, projectId } = req.params;
  await ensureProjectBelongsToManager(projectId, userId);

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      title: true,
      description: true,
      status: true,
      budget: true,
      spent: true,
      progress: true,
      createdAt: true,
      updatedAt: true,
      ownerId: true,
      managerId: true,
      completedTasks: true,
      verifiedTasks: true,
      customSop: true,
      closureHandoverConfirmed: true,
      closureDeliverablesConfirmed: true,
      closureReceiptConfirmed: true,
      closureNoIssuesConfirmed: true,
      owner: {
        select: {
          id: true,
          fullName: true,
          email: true,
          phone: true,
        },
      },
      proposals: {
        where: { status: { in: ["ACCEPTED", "REPLACED"] } },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          id: true,
          status: true,
          freelancerId: true,
          createdAt: true,
          freelancer: {
            select: {
              id: true,
              fullName: true,
              email: true,
              phone: true,
              status: true,
              freelancerProfile: {
                select: {
                  profileRole: true,
                  professionalBio: true,
                  services: true,
                  serviceDetails: true,
                  profilePhoto: true,
                },
              },
            },
          },
        },
      },
      disputes: {
        select: {
          id: true,
          status: true,
          description: true,
          createdAt: true,
          raisedBy: { select: { id: true, fullName: true, email: true } },
        },
        orderBy: { createdAt: "desc" },
      },
      milestoneApprovals: {
        select: {
          phase: true,
          notes: true,
          createdAt: true,
        },
        orderBy: { phase: "asc" },
      },
    },
  });

  if (!project) {
    throw new AppError("Project not found.", 404);
  }

  const appointments = await prisma.appointment.findMany({
    where: { projectId, managerId: userId },
    select: {
      id: true,
      title: true,
      description: true,
      date: true,
      startHour: true,
      endHour: true,
      status: true,
      meetingLink: true,
      createdAt: true,
      bookedBy: { select: { id: true, fullName: true, email: true } },
    },
    orderBy: [{ date: "asc" }, { startHour: "asc" }],
  });

  const notifications = await prisma.notification.findMany({
    where: { userId },
    select: {
      id: true,
      type: true,
      title: true,
      message: true,
      read: true,
      data: true,
      createdAt: true,
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  const projectNotifications = notifications.filter((notification) => {
    const data = notification?.data && typeof notification.data === "object" ? notification.data : {};
    return String(data.projectId || "") === String(projectId);
  });

  const activeProposal = getAcceptedProposal(project);
  const freelancer = activeProposal?.freelancer || null;
  const milestones = buildMilestonesForAdminProject(project);

  res.json({
    data: {
      project: {
        id: project.id,
        title: project.title,
        description: project.description,
        status: project.status,
        displayStatus: mapAssignedProjectStatus(project),
        budget: project.budget,
        spent: project.spent,
        progress: project.progress,
        customSop: typeof project.customSop === "string" ? JSON.parse(project.customSop) : (project.customSop || null),
        createdAt: toIsoOrNull(project.createdAt),
        updatedAt: toIsoOrNull(project.updatedAt),
      },
      clientProfile: project.owner
        ? {
            id: project.owner.id,
            clientName: project.owner.fullName,
            email: project.owner.email,
            phone: project.owner.phone || null,
          }
        : null,
      freelancerProfile: freelancer
        ? {
            id: freelancer.id,
            freelancerName: freelancer.fullName,
            email: freelancer.email,
            phone: freelancer.phone || null,
            status: freelancer.status,
            avatar: freelancer.freelancerProfile?.profilePhoto || null,
            professionalBio: freelancer.freelancerProfile?.professionalBio || "",
            services: Array.isArray(freelancer.freelancerProfile?.services)
              ? freelancer.freelancerProfile.services
              : [],
            serviceDetails: freelancer.freelancerProfile?.serviceDetails || {},
          }
        : null,
      disputes: project.disputes.map((item) => ({
        ...item,
        createdAt: toIsoOrNull(item.createdAt),
      })),
      milestones,
      milestoneApprovals: project.milestoneApprovals.map((item) => ({
        ...item,
        createdAt: toIsoOrNull(item.createdAt),
      })),
      handoverChecklist: {
        handoverConfirmed: Boolean(project.closureHandoverConfirmed),
        deliverablesConfirmed: Boolean(project.closureDeliverablesConfirmed),
        finalFilesDelivered: Boolean(project.closureDeliverablesConfirmed),
        receiptConfirmed: Boolean(project.closureReceiptConfirmed),
        noIssuesConfirmed: Boolean(project.closureNoIssuesConfirmed),
      },
      appointments: appointments.map((item) => ({
        ...item,
        createdAt: toIsoOrNull(item.createdAt),
        date: toIsoOrNull(item.date),
      })),
      notifications: projectNotifications.map((item) => ({
        ...item,
        createdAt: toIsoOrNull(item.createdAt),
      })),
    },
  });
});

export const getProjectManagerProjectMessages = asyncHandler(async (req, res) => {
  const { userId, projectId } = req.params;
  await ensureProjectBelongsToManager(projectId, userId);

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      title: true,
      ownerId: true,
      proposals: {
        where: { status: { in: ["ACCEPTED", "REPLACED"] } },
        select: { freelancerId: true, status: true },
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!project) {
    throw new AppError("Project not found.", 404);
  }

  const conversations = await resolveProjectChatConversations(project);
  const conversationIds = conversations.map((conversation) => conversation.id);

  if (!conversationIds.length) {
    res.json({ data: { conversation: null, conversations: [], messages: [] } });
    return;
  }

  const latestConversation = conversations[0] || null;
  const messages = await prisma.chatMessage.findMany({
    where: { conversationId: { in: conversationIds } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 1000,
  });
  // Admins see the original text; mark what the client and the expert see as hidden.
  const hiddenMarks = await createChatContactPrivacy({ prisma }).staffMarks(messages);

  res.json({
    data: {
      conversation: latestConversation
        ? {
            id: latestConversation.id,
            service: latestConversation.service,
            projectTitle: latestConversation.projectTitle,
          }
        : null,
      conversations: conversations.map((conversation) => ({
        id: conversation.id,
        service: conversation.service,
        projectTitle: conversation.projectTitle,
      })),
      messages: messages.map((message, index) => ({
        id: message.id,
        conversationId: message.conversationId,
        content: message.content,
        senderRole: message.senderRole,
        senderLabel:
          String(message.senderRole || "").toUpperCase() === PM_ROLE
            ? "Project Manager"
            : String(message.senderRole || "").toUpperCase() === ADMIN_ROLE
              ? message.senderName || "Admin"
              : message.senderName || message.senderRole || "User",
        createdAt: toIsoOrNull(message.createdAt),
        ...hiddenMarks[index],
      })),
    },
  });
});

export const sendProjectManagerProjectMessage = asyncHandler(async (req, res) => {
  const { userId, projectId } = req.params;
  const content = normalizeText(req.body?.content || req.body?.message);
  if (!content) throw new AppError("Message content is required.", 400);

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      owner: { select: { id: true } },
      proposals: {
        where: { status: { in: ["ACCEPTED", "REPLACED"] } },
        select: { freelancerId: true, status: true, freelancer: { select: { id: true } } },
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!project || String(project.managerId || "") !== String(userId)) {
    throw new AppError("Project not found for this Project Manager.", 404);
  }

  const serviceKey = getCanonicalProjectChatServiceKey(project);
  let conversation = await prisma.chatConversation.findFirst({
    where: { service: serviceKey },
    orderBy: { updatedAt: "desc" },
  });

  if (!conversation) {
    conversation = await prisma.chatConversation.create({
      data: {
        service: serviceKey,
        projectTitle: project.title,
        createdById: req.user?.id || userId,
      },
    });
  }

  const senderId = req.user?.id || userId;
  const senderName = normalizeText(req.user?.fullName || "Admin");
  const message = await prisma.chatMessage.create({
    data: {
      conversationId: conversation.id,
      senderId,
      senderRole: ADMIN_ROLE,
      senderName,
      role: "user",
      content,
    },
  });

  await prisma.chatConversation.update({
    where: { id: conversation.id },
    data: { updatedAt: new Date() },
  });

  const activeProposal = getAcceptedProposal(project);
  const recipients = [project.ownerId, project.managerId, activeProposal?.freelancerId]
    .filter(Boolean)
    .filter((recipientId) => String(recipientId) !== String(senderId));

  await Promise.all(
    recipients.map((recipientId) =>
      sendNotificationToUser(recipientId, {
        type: "chat",
        title: "Admin project message",
        message: `${senderName}: ${content.slice(0, 120)}`,
        data: { projectId, conversationId: conversation.id, source: "ADMIN_PM_CONTROL" },
      }).catch(() => null)
    )
  );

  res.status(201).json({
    data: {
      id: message.id,
      content: message.content,
      senderRole: message.senderRole,
      senderLabel: senderName,
      createdAt: toIsoOrNull(message.createdAt),
      conversationId: conversation.id,
    },
  });
});

// Update user role
export const updateUserRole = asyncHandler(async (req, res) => {
  const { userId } = req.params;
  const { role } = req.body;

  const validRoles = ["CLIENT", "FREELANCER", "ADMIN", "SUBADMIN", "PROJECT_MANAGER", "SEO_TEAM"];
  if (!validRoles.includes(role)) {
    throw new Error(`Invalid role: ${role}. Valid options: ${validRoles.join(", ")}`);
  }

  // Ensure Postgres enum contains the role value first
  try {
    await prisma.$executeRawUnsafe(`ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS '${role}';`);
  } catch (enumErr) {
    // Ignore error if enum value already exists or not postgres enum
  }

  try {
    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: { role },
      select: { id: true, fullName: true, email: true, role: true }
    });
    return res.json({ data: updatedUser });
  } catch (err) {
    console.warn("[updateUserRole] Prisma client update failed, performing raw SQL update on User table:", err?.message);
    try {
      await prisma.$executeRawUnsafe(`UPDATE "User" SET "role" = '${role}'::"UserRole" WHERE "id" = '${userId}';`);
    } catch (rawErr) {
      console.warn("[updateUserRole] Typed update failed, trying direct update:", rawErr?.message);
      await prisma.$executeRawUnsafe(`UPDATE "User" SET "role" = '${role}' WHERE "id" = '${userId}';`);
    }

    const updatedUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, fullName: true, email: true, role: true }
    }).catch(() => null);

    return res.json({ data: updatedUser || { id: userId, role } });
  }
});



// Update user status (suspend/activate)
export const updateUserStatus = asyncHandler(async (req, res) => {
  const { userId } = req.params;
  const { status } = req.body;

  if (!["ACTIVE", "SUSPENDED", "PENDING_APPROVAL"].includes(status)) {
    throw new Error("Invalid status");
  }

  // round 4 (C1): approving a pending expert needs a complete profile (the shared check, same as
  // Admin → Freelancer onboarding "Approve"). Reactivating any other account is unchanged.
  if (status === "ACTIVE") {
    const current = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, roles: true, status: true } });
    const isExpert = current && (current.role === "FREELANCER" || (Array.isArray(current.roles) && current.roles.includes("FREELANCER")));
    if (isExpert && current.status === "PENDING_APPROVAL") {
      const check = await checkExpertProfileById(prisma, userId);
      if (check.found && !check.complete) {
        throw new AppError(describeMissing(check), 400, { code: "PROFILE_INCOMPLETE", missing: check.missing, counts: check.counts });
      }
    }
  }

  // Build update data
  const updateData = { status };
  // Lead fix: approving an expert here marks onboarding complete too, the same as Admin → Approvals and
  // Freelancer onboarding "Approve" (approval.js needs ACTIVE + onboardingComplete).
  if (status === "ACTIVE") {
    const target = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, roles: true, status: true } });
    const targetIsExpert = target && (target.role === "FREELANCER" || (Array.isArray(target.roles) && target.roles.includes("FREELANCER")));
    if (targetIsExpert && target.status === "PENDING_APPROVAL") updateData.onboardingComplete = true;
  }

  // Set or clear suspendedAt based on status
  if (status === "SUSPENDED") {
    updateData.suspendedAt = new Date();
  } else if (status === "ACTIVE") {
    updateData.suspendedAt = null; // Clear suspension date on reactivation
  }

  const updatedUser = await prisma.user.update({
    where: { id: userId },
    data: updateData,
    select: { id: true, role: true, status: true, fullName: true, email: true, suspendedAt: true }
  });

  let reassignmentSummary = null;
  if (status === "SUSPENDED" && updatedUser.role === PM_ROLE) {
    reassignmentSummary = await reassignProjectsFromProjectManager({ managerId: userId });
  }

  // Notify user about status change
  try {
    let title = "Account Status Updated";
    let message = `Your account status has been updated to ${status}.`;

    if (status === "ACTIVE") {
      title = "Account Activated";
      message = "Congratulations! Your account has been approved and is now active. You can now access all features.";
    } else if (status === "SUSPENDED") {
      title = "Account Suspended";
      // round 4 (D): nothing deletes suspended accounts, so the message no longer promises a 90-day deletion.
      message = "Your account has been suspended. Please contact support if you think this is a mistake or to have it reviewed.";

      // Send suspension email
      try {
        await sendEmail({
          to: updatedUser.email,
          subject: "Your Catalance account is suspended",
          emailKey: "account.suspended", // round 4 (E2): Admin → Emails
          title: "Your Account Has Been Suspended",
          html: `
                <p>Dear ${updatedUser.fullName},</p>
                <p>Your Catalance account has been suspended.</p>
                <p>While it is suspended you can't sign in or take new work. Your account and its records are kept.</p>
                <p>If you believe this was a mistake or would like to appeal this decision, please contact our support team.</p>
                <p>Thank you,<br>The Catalance Team</p>
              `
        });
        console.log(`[Admin] Suspension email sent to ${updatedUser.email}`);
      } catch (emailErr) {
        console.error("[Admin] Failed to send suspension email:", emailErr);
      }
    }

    await sendNotificationToUser(userId, {
      type: "system",
      title,
      message,
      data: { status }
    });
  } catch (e) {
    console.error("Failed to notify user about status change:", e);
  }

  res.json({ data: { ...updatedUser, reassignmentSummary } });
});

// Update user verification (KYC) status
export const updateUserVerification = asyncHandler(async (req, res) => {
  const { userId } = req.params;
  const { isVerified } = req.body;

  if (typeof isVerified !== "boolean") {
    throw new Error("isVerified must be a boolean");
  }

  const updatedUser = await prisma.user.update({
    where: { id: userId },
    data: { isVerified },
    select: {
      id: true,
      fullName: true,
      email: true,
      role: true,
      status: true,
      isVerified: true,
    },
  });

  try {
    await sendNotificationToUser(userId, {
      type: "system",
      title: isVerified ? "Identity Verified" : "Identity Verification Rejected",
      message: isVerified
        ? "Your KYC documents were approved. You can now use payout features."
        : "Your KYC submission was rejected. Please re-upload valid documents.",
      data: { isVerified },
    });
  } catch (e) {
    console.error("Failed to notify user about verification change:", e);
  }

  res.json({ data: updatedUser });
});

// Get all projects for admin
export const getProjects = asyncHandler(async (req, res) => {
  try {
    // round 4 (D): deleted / cancelled projects are left out; ?view=deleted lists only them (restore within 7 days).
    const showDeleted = String(req.query?.view || "").toLowerCase() === "deleted";
    const { describeRemoval } = await import("../modules/projects/project-flags.js");
    const projects = await prisma.project.findMany({
      where: showDeleted ? { deletedAt: { not: null } } : { deletedAt: null },
      select: {
        id: true,
        title: true,
        isInternal: true,
        deletedAt: true,
        deletedById: true,
        deleteReason: true,
        deleteKind: true,
        statusBeforeDelete: true,
        serviceKey: true,
        serviceType: true,
        description: true,
        budget: true,
        spent: true,
        status: true,
        progress: true,
        completedTasks: true,
        verifiedTasks: true,
        customSop: true,
        managerId: true,
        createdAt: true,
        owner: {
          select: {
            id: true,
            fullName: true,
            email: true,
            isTest: true
          }
        },
        manager: {
          select: {
            id: true,
            fullName: true,
            email: true,
            status: true,
          }
        },
        paymentPlanVersion: true,
        proposals: {
          where: { status: "ACCEPTED" },
          take: 1,
          select: {
            id: true,
            amount: true,
            status: true,
            freelancerId: true,
            freelancer: {
              select: {
                id: true,
                fullName: true,
                email: true
              }
            }
          }
        },
        _count: {
          select: { proposals: true }
        }
      },
      orderBy: showDeleted ? { deletedAt: 'desc' } : { createdAt: 'desc' }
    });

    // Transform to include freelancer at top level for easier frontend access.
    // clientPrice = what the client pays; freelancerPay = half the client price.
    const now = new Date();
    const transformedProjects = projects.map(project => {
      const priced = presentProjectPricingForViewer(project, { viewerRole: "ADMIN" });
      return {
        ...priced,
        freelancer: project.proposals?.[0]?.freelancer || null,
        removal: describeRemoval(project, now),
        proposals: undefined // Remove proposals from response
      };
    });

    res.json({ data: { projects: transformedProjects } });
  } catch (error) {
    console.error("Get projects error:", error);
    res.status(500).json({ error: "Failed to fetch projects" });
  }
});

export const getUserDetails = asyncHandler(async (req, res) => {
  try {
    const { userId } = req.params;

    if (!prisma) {
      return res.status(500).json({ error: "Database connection not available" });
    }

    // Get user with their projects and proposals
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        fullName: true,
        email: true,
        role: true,
        status: true,
        isVerified: true,
        onboardingComplete: true,
        phone: true,
        phoneNumber: true,
        avatar: true,
        createdAt: true,
        updatedAt: true,
        managerProfile: {
          select: {
            profileDetails: true,
          }
        },
        freelancerProfile: {
          select: {
            profileRole: true,
            professionalBio: true,
            services: true,
            serviceDetails: true,
            profilePhoto: true,
            isVerified: true,
            username: true,
            rating: true,
            reviewCount: true,
            experienceYears: true,
            workExperience: true,
            resume: true,
            city: true,
            country: true,
          }
        },
        ownedProjects: {
          where: { deletedAt: null }, // round 4 (D): deleted projects are left out
          select: {
            id: true,
            title: true,
            status: true,
            budget: true,
            spent: true,
            createdAt: true,
            proposals: {
              select: {
                id: true,
                amount: true,
                status: true,
                freelancer: {
                  select: { id: true, fullName: true, email: true, phone: true }
                }
              }
            }
          }
        },
        proposals: {
          where: { project: { deletedAt: null } }, // round 4 (D)
          select: {
            id: true,
            amount: true,
            status: true,
            createdAt: true,
            project: {
              select: {
                id: true,
                title: true,
                status: true,
                budget: true,
                spent: true,
                progress: true,
                owner: {
                  select: { id: true, fullName: true, email: true, phone: true, phoneNumber: true }
                },
                manager: {
                  select: { id: true, fullName: true, email: true, phone: true, phoneNumber: true }
                }
              }
            }
          }
        },
        managedProjects: {
          select: {
            id: true,
            title: true,
            status: true,
            serviceKey: true,
            serviceType: true,
            budget: true,
            spent: true,
            progress: true,
            updatedAt: true,
            completedTasks: true,
            verifiedTasks: true,
            customSop: true,
            createdAt: true,
            owner: {
              select: {
                id: true,
                fullName: true,
                email: true,
              }
            },
            disputes: {
              select: {
                id: true,
                status: true,
              }
            },
            milestoneApprovals: {
              select: {
                phase: true,
              }
            },
            proposals: {
              where: { status: { in: ["ACCEPTED", "REPLACED"] } },
              select: {
                id: true,
                status: true,
                freelancer: {
                  select: {
                    id: true,
                    fullName: true,
                    email: true,
                  }
                }
              },
              orderBy: { createdAt: "desc" },
              take: 1,
            },
          },
          orderBy: { createdAt: "desc" }
        },
        managedDisputes: {
          select: {
            id: true,
            status: true,
            description: true,
            createdAt: true,
            meetingDate: true,
            project: {
              select: {
                id: true,
                title: true,
              }
            },
          },
          orderBy: { createdAt: "desc" }
        },
        managedAppointments: {
          select: {
            id: true,
            title: true,
            date: true,
            startHour: true,
            endHour: true,
            status: true,
            meetingLink: true,
            bookedBy: {
              select: {
                id: true,
                fullName: true,
                email: true,
              }
            },
            project: {
              select: {
                id: true,
                title: true,
              }
            },
          },
          orderBy: { date: "asc" }
        },
        raisedEscalations: {
          select: {
            id: true,
            reason: true,
            status: true,
            createdAt: true,
            project: {
              select: {
                id: true,
                title: true,
              }
            }
          },
          orderBy: { createdAt: "desc" }
        },
        profileUpdateRequests: {
          select: {
            id: true,
            status: true,
            createdAt: true,
          },
          orderBy: { createdAt: "desc" }
        },
        notifications: {
          select: {
            id: true,
            type: true,
            title: true,
            message: true,
            read: true,
            data: true,
            createdAt: true,
          },
          orderBy: { createdAt: "desc" },
          take: 12,
        }
      }
    });

    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    const freelancerProfile =
      user.freelancerProfile && typeof user.freelancerProfile === "object"
        ? user.freelancerProfile
        : {};
    const freelancerProfileDetails = buildFreelancerProfileDetailsObject(freelancerProfile);
    const freelancerIdentity =
      freelancerProfileDetails.identity && typeof freelancerProfileDetails.identity === "object"
        ? freelancerProfileDetails.identity
        : {};

    const ownedProjects = user.ownedProjects || [];
    const userProposals = user.proposals || [];

    // Calculate statistics based on role
    let stats = {};

    if (user.role === "CLIENT") {
      const totalProjects = ownedProjects.length;
      const activeProjects = ownedProjects.filter(p => p.status === "IN_PROGRESS").length;
      const completedProjects = ownedProjects.filter(p => p.status === "COMPLETED").length;

      // Calculate total spent from actual 'spent' field on each project
      const totalSpent = ownedProjects.reduce((sum, project) => sum + (project.spent || 0), 0);

      stats = {
        totalProjects,
        activeProjects,
        completedProjects,
        openProjects: ownedProjects.filter(p => p.status === "OPEN").length,
        totalSpent,
        moneyRemaining: ownedProjects.reduce((sum, p) => sum + (p.budget || 0), 0) - totalSpent
      };
    } else if (user.role === "FREELANCER") {
      const totalProposals = userProposals.length;
      const acceptedProposals = userProposals.filter(p => p.status === "ACCEPTED");
      const pendingProposals = userProposals.filter(p => p.status === "PENDING");
      const rejectedProposals = userProposals.filter(p => p.status === "REJECTED");

      // Platform fee - freelancer receives 50%
      const PLATFORM_FEE_PERCENTAGE = 0.50;
      const FREELANCER_SHARE = 1 - PLATFORM_FEE_PERCENTAGE;

      // Calculate actual earnings from paid amounts (project.spent field)
      // This is the actual money paid to the freelancer
      let grossPaidAmount = 0;
      acceptedProposals.forEach(proposal => {
        const projectSpent = proposal.project?.spent || 0;
        grossPaidAmount += projectSpent;
      });
      const totalEarnings = Math.round(grossPaidAmount * FREELANCER_SHARE);

      // Calculate pending amount = (accepted proposal amounts - already paid amounts) * 70%
      // This is money from accepted proposals that hasn't been paid yet
      let grossAcceptedAmount = 0;
      acceptedProposals.forEach(proposal => {
        grossAcceptedAmount += proposal.amount;
      });
      const pendingAmount = Math.round((grossAcceptedAmount - grossPaidAmount) * FREELANCER_SHARE);

      stats = {
        totalProposals,
        acceptedProposals: acceptedProposals.length,
        pendingProposals: pendingProposals.length,
        rejectedProposals: rejectedProposals.length,
        totalEarnings,
        pendingAmount: pendingAmount > 0 ? pendingAmount : 0,
        activeProjects: acceptedProposals.length
      };
    } else if (user.role === "PROJECT_MANAGER") {
      const dashboardProjects = await Promise.all(
        user.managedProjects.map(async (project) => {
          const conversation = await prisma.chatConversation.findFirst({
            where: {
              OR: [
                { service: { startsWith: `CHAT:${project.id}:` } },
                { service: { contains: project.id } },
              ],
            },
            include: {
              messages: { orderBy: { createdAt: "desc" }, take: 1 },
              _count: { select: { messages: true } },
            },
            orderBy: { updatedAt: "desc" },
          });

          return {
            ...project,
            freelancer: project.proposals?.[0]?.freelancer || null,
            displayStatus: mapAssignedProjectStatus(project),
            chatMetrics: {
              totalMessages: conversation?._count?.messages || 0,
              lastMessagePreview: conversation?.messages?.[0]?.content || null,
              lastMessageSender:
                String(conversation?.messages?.[0]?.senderRole || "").toUpperCase() === PM_ROLE
                  ? "Project Manager"
                  : conversation?.messages?.[0]?.senderName || conversation?.messages?.[0]?.role || null,
              lastInteractionTime: conversation?.messages?.[0]?.createdAt || project.updatedAt,
            },
          };
        })
      );

      const activeProjectStatuses = ["OPEN", "IN_PROGRESS", "STARTED", "PENDING", "REVIEW"];
      const activeProjects = dashboardProjects.filter((project) =>
        activeProjectStatuses.includes(String(project.status || "").toUpperCase())
      );
      const completedProjects = dashboardProjects.filter(
        (project) => String(project.status || "").toUpperCase() === "COMPLETED"
      );
      const openDisputes = user.managedDisputes.filter(
        (dispute) => String(dispute.status || "").toUpperCase() === "OPEN"
      );
      const upcomingMeetings = user.managedAppointments.filter((appointment) => {
        if (!appointment?.date) return false;
        return new Date(appointment.date) >= new Date();
      });
      const profileDetails =
        user.managerProfile?.profileDetails && typeof user.managerProfile.profileDetails === "object"
          ? user.managerProfile.profileDetails
          : {};
      const latestProfileRequest = user.profileUpdateRequests[0] || null;
      const unreadNotifications = user.notifications.filter((notification) => !notification.read);

      stats = {
        totalProjects: dashboardProjects.length,
        activeProjects: activeProjects.length,
        completedProjects: completedProjects.length,
        openDisputes: openDisputes.length,
        totalDisputes: user.managedDisputes.length,
        upcomingMeetings: upcomingMeetings.length,
        totalMeetings: user.managedAppointments.length,
        reportsRaised: user.raisedEscalations.length,
        profileUpdateRequests: user.profileUpdateRequests.length,
        latestProfileRequestStatus: latestProfileRequest?.status || null,
        unreadNotifications: unreadNotifications.length,
      };

      const pmPayload = {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        phone: user.phone || user.phoneNumber || null,
        phoneNumber: user.phoneNumber || user.phone || null,
        avatar: user.avatar || null,
        role: user.role,
        status: user.status || "ACTIVE",
        isVerified: Boolean(user.isVerified),
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
        profileDetails,
      };

      return res.json({
        data: {
          user: pmPayload,
          stats,
          projects: dashboardProjects,
          disputes: user.managedDisputes,
          appointments: user.managedAppointments,
          reports: user.raisedEscalations,
          profileRequests: user.profileUpdateRequests,
          notifications: user.notifications,
          dashboard: {
            projects: dashboardProjects.slice(0, 10),
            stats: {
              activeCount: activeProjects.length,
              upcomingMeetingsCount: upcomingMeetings.length,
              escalationsCount: openDisputes.length,
              unreadNotificationsCount: unreadNotifications.length,
            },
          },
        }
      });
    }

    res.json({
      data: {
        user: {
          id: user.id,
          fullName: user.fullName,
          email: user.email,
          role: user.role,
          onboardingComplete: Boolean(user.onboardingComplete),
          profileDetails: freelancerProfileDetails,
          freelancerProfile: {
            ...freelancerProfile,
            serviceDetails: freelancerProfileDetails.serviceDetails ?? freelancerProfile.serviceDetails ?? {},
          },
          bio:
            freelancerProfileDetails.professionalBio ||
            freelancerProfile.professionalBio ||
            null,
          phone: user.phone || user.phoneNumber || null,
          phoneNumber: user.phoneNumber || user.phone || null,
          isVerified: Boolean(user.isVerified),
          profileVerified: Boolean(freelancerProfile.isVerified),
          status: user.status || 'ACTIVE',
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
          profileRole:
            freelancerProfileDetails.role ||
            freelancerProfileDetails.profileRole ||
            freelancerProfile.profileRole ||
            null,
          professionalTitle: freelancerIdentity.professionalTitle || null,
          location: [freelancerIdentity.city, freelancerIdentity.country].filter(Boolean).join(", "),
          languages: Array.isArray(freelancerIdentity.languages) ? freelancerIdentity.languages : [],
          portfolio: freelancerIdentity.portfolioUrl || null,
          linkedin: freelancerIdentity.linkedinUrl || null,
          github: freelancerIdentity.githubUrl || null,
          username: freelancerIdentity.username || freelancerProfile.username || null,
          services: Array.isArray(freelancerProfileDetails.services)
            ? freelancerProfileDetails.services
            : Array.isArray(freelancerProfile.services)
              ? freelancerProfile.services
              : [],
          skills: Array.isArray(freelancerProfileDetails.skills)
            ? freelancerProfileDetails.skills
            : [],
          serviceDetails: freelancerProfileDetails.serviceDetails ?? freelancerProfile.serviceDetails ?? {},
          portfolioProjects: Array.isArray(freelancerProfileDetails.portfolioProjects)
            ? freelancerProfileDetails.portfolioProjects
            : [],
          profilePhoto: freelancerIdentity.profilePhoto || freelancerProfile.profilePhoto || null
        },
        stats,
        projects: user.role === "CLIENT" ? user.ownedProjects : [],
        proposals: user.role === "FREELANCER" ? user.proposals : []
      }
    });
  } catch (error) {
    console.error("getUserDetails error:", error.message);
    res.status(500).json({ error: "Failed to fetch user details", details: error.message });
  }
});

export const getProjectDetails = asyncHandler(async (req, res) => {
  const { projectId } = req.params;

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      owner: {
        select: {
          id: true,
          fullName: true,
          email: true,
          role: true,
          status: true,
          isTest: true,
          createdAt: true
        }
      },
      manager: {
        select: {
          id: true,
          fullName: true,
          email: true,
          phone: true,
          phoneNumber: true,
          avatar: true,
          status: true,
          role: true,
        }
      },
      proposals: {
        include: {
          freelancer: {
            select: {
              id: true,
              fullName: true,
              email: true,
              status: true
            }
          }
        },
        orderBy: { createdAt: 'desc' }
      },
      disputes: {
        include: {
          raisedBy: {
            select: { fullName: true }
          },
          manager: {
            select: { fullName: true }
          }
        }
      }
    }
  });

  if (!project) {
    throw new AppError("Project not found", 404);
  }

  const acceptedProposal = project.proposals.find(p => p.status === 'ACCEPTED');
  const conversation = await prisma.chatConversation.findFirst({
    where: {
      projectTitle: project.title,
      createdById: project.owner.id
    },
    include: {
      messages: {
        orderBy: { createdAt: 'asc' },
        include: {
          sender: {
            select: { fullName: true, role: true }
          }
        }
      }
    }
  });
  // Admins see the original text; mark what the client and the expert see as hidden.
  if (conversation?.messages?.length) {
    const hiddenMarks = await createChatContactPrivacy({ prisma }).staffMarks(conversation.messages);
    conversation.messages = conversation.messages.map((message, index) => ({ ...message, ...hiddenMarks[index] }));
  }

  const projectWithDetails = {
    // Adds clientPrice / freelancerPay / platformShare and per-proposal prices.
    ...presentProjectPricingForViewer(project, { viewerRole: "ADMIN" }),
    freelancer: acceptedProposal ? acceptedProposal.freelancer : null,
    conversation: conversation,
    // round 4 (D): deleted / cancelled (admin still opens it here and can restore it within 7 days)
    removal: (await import("../modules/projects/project-flags.js")).describeRemoval(project),
  };

  res.json({ data: { project: projectWithDetails } });
});

// --- Service Management ---

const normalizeServiceToolNames = (values = []) => {
  const source = Array.isArray(values)
    ? values
    : String(values || "").split(/[,\n]/);
  const seen = new Set();

  return source.reduce((accumulator, value) => {
    const normalizedName = String(
      typeof value === "string" ? value : value?.name || value?.label || ""
    ).trim();
    if (!normalizedName) {
      return accumulator;
    }

    const dedupKey = normalizedName.toLowerCase();
    if (seen.has(dedupKey)) {
      return accumulator;
    }

    seen.add(dedupKey);
    accumulator.push(normalizedName);
    return accumulator;
  }, []);
};

// ---------------------------------------------------------------- Service payment plan
// Service.paymentPlan: { parts: [{ percentage, dueAfterCompletedPhases, label }] } or null (the
// default plan). Rules and words: modules/projects/service-payment-plan.js. New projects copy it
// when they are made (service-plan-lookup.js paymentPlanSnapshotFor); live projects never change.
const savedServicePaymentPlan = (service) =>
  service?.paymentPlan ? validatePaymentPlan(service.paymentPlan).value : null;

/**
 * The paymentPlan sent with a service save → { set: false } (not sent: keep the stored plan),
 * { set: true, value } (Prisma value: the cleaned plan, or DbNull for "use the default").
 * A plan with problems is a 400 listing them in plain words (details.paymentPlanErrors).
 */
const readServicePaymentPlanInput = (body = {}) => {
  if (!Object.prototype.hasOwnProperty.call(body || {}, "paymentPlan")) return { set: false };
  const input = body.paymentPlan;
  if (input === null || input === undefined || input === "" || input === "default") {
    return { set: true, value: Prisma.DbNull };
  }
  const { value, errors } = validatePaymentPlan(input);
  if (!value) {
    throw new AppError(`The payment plan needs fixing: ${errors.join(" ")}`, 400, { paymentPlanErrors: errors });
  }
  return { set: true, value };
};

export const getServices = asyncHandler(async (req, res) => {
  const services = await prisma.service.findMany({
    include: {
      _count: {
        select: { questions: true }
      },
      tools: {
        select: {
          id: true,
          name: true,
          sortOrder: true,
        },
        orderBy: [
          { sortOrder: "asc" },
          { name: "asc" },
        ],
      },
    }
  });

  // Sort case-insensitively in JS to ensure "test" (lowercase) appears with "T" (uppercase)
  services.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

  // Return full list for the table/edit
  const formatted = services.map(s => ({
    id: s.slug,
    slug: s.slug,
    name: s.name,
    description: s.description,
    icon: s.icon,
    active: s.active,
    aiPrompt: s.aiPrompt,
    aiGlossary: s.aiGlossary,
    proposalStructure: s.proposalStructure,
    agencyProposalStructure: s.agencyProposalStructure,
    internalProposalStructure: s.internalProposalStructure,
    proposalPrompt: s.proposalPrompt,
    minBudget: s.minBudget,
    currency: s.currency,
    // The admin's plan (null = the default plan below) and the plan in words ({plan}).
    paymentPlan: savedServicePaymentPlan(s),
    defaultPaymentPlan: defaultPaymentPlanFor(s.slug, s.name),
    paymentPlanSummary: describePaymentPlan(savedServicePaymentPlan(s) || defaultPaymentPlanFor(s.slug, s.name)),
    questionCount: s._count.questions,
    serviceTools: Array.isArray(s.tools)
      ? s.tools.map((tool) => ({
          id: tool.id,
          name: tool.name,
          label: tool.name,
          sortOrder: tool.sortOrder,
        }))
      : [],
  }));

  res.json({ data: formatted });
});

export const upsertService = asyncHandler(async (req, res) => {
  const {
    id,
    name,
    description,
    icon,
    active,
    aiPrompt,
    aiGlossary,
    proposalStructure,
    agencyProposalStructure,
    internalProposalStructure,
    proposalPrompt,
    minBudget,
    currency,
    serviceTools
  } = req.body; // id here is the SLUG
  if (!id || !name) {
    throw new AppError("Service ID (slug) and Name are required", 400);
  }

  const normalizedServiceTools = normalizeServiceToolNames(serviceTools);
  // Checked before anything is saved, so a plan with problems changes nothing.
  const paymentPlanInput = readServicePaymentPlanInput(req.body);
  const paymentPlanData = paymentPlanInput.set ? { paymentPlan: paymentPlanInput.value } : {};
  // round 4 (E1): the website requirement box placeholder; left as saved when the body has none.
  const { readRequirementPlaceholderInput } = await import("../modules/site-content/requirement-placeholder.js");
  let placeholderInput;
  try {
    placeholderInput = readRequirementPlaceholderInput(req.body);
  } catch (error) {
    throw new AppError(error.message, 400);
  }
  const placeholderData = placeholderInput.set ? { requirementPlaceholder: placeholderInput.value } : {};

  let service;
  try {
    service = await prisma.service.upsert({
      where: { slug: id },
      update: {
        name,
        description,
        icon,
        active: active === undefined ? true : active,
        aiPrompt,
        aiGlossary,
        proposalStructure: proposalStructure || null,
        agencyProposalStructure: agencyProposalStructure || null,
        internalProposalStructure: internalProposalStructure || null,
        proposalPrompt: proposalPrompt || null,
        minBudget: minBudget ? Number(minBudget) : 0,
        currency: currency || "INR",
        ...paymentPlanData,
        ...placeholderData
      },
      create: {
        slug: id,
        name,
        description,
        icon,
        active: active === undefined ? true : active,
        aiPrompt,
        aiGlossary,
        proposalStructure: proposalStructure || null,
        agencyProposalStructure: agencyProposalStructure || null,
        internalProposalStructure: internalProposalStructure || null,
        proposalPrompt: proposalPrompt || null,
        minBudget: minBudget ? Number(minBudget) : 0,
        currency: currency || "INR",
        ...paymentPlanData,
        ...placeholderData
      }
    });
  } catch (error) {
    if (paymentPlanInput.set && /paymentPlan/i.test(String(error?.message || ""))) {
      throw new AppError(
        "The payment plan can't be saved on this server yet: apply the migration 20261229120000_add_whatsapp_admin_controls (npx prisma migrate deploy), run prisma generate and restart the backend.",
        503
      );
    }
    if (placeholderInput.set && /requirementPlaceholder/i.test(String(error?.message || ""))) {
      throw new AppError(
        "The requirement box placeholder can't be saved on this server yet: apply the migration 20261231122000_service_requirement_placeholder (npx prisma migrate deploy), run prisma generate and restart the backend.",
        503
      );
    }
    throw error;
  }
  if (paymentPlanInput.set) clearServicePaymentPlanCache();

  await prisma.serviceTool.deleteMany({
    where: { serviceId: service.id },
  });

  if (normalizedServiceTools.length > 0) {
    await prisma.serviceTool.createMany({
      data: normalizedServiceTools.map((toolName, index) => ({
        serviceId: service.id,
        name: toolName,
        sortOrder: index,
      })),
    });
  }

  // Bust the cached catalog so /ai/services immediately reflects the change
  const { invalidateServicesCatalogCache } = await import(
    "../services/ai.service.js"
  );
  invalidateServicesCatalogCache();

  res.json({ data: { success: true } });
});

// ---------------------------------------------------------------- Service Questions: options and rules
// Options are kept as sent; each option's `examples` (what clients say that means it, used by the
// WhatsApp bot to fill the answer from what the client said) are cleaned: text only, no repeats, at
// most 10 of 80 characters. Logic rules with a nextQuestionSlug are the branching (website and
// WhatsApp). Two rules jump nowhere and are only read by the WhatsApp bot (the website's guest chat
// passes over them): { type: "show_when", field, condition, value } (ask only when that question's
// answer matches) and { type: "prefill", enabled } (may be filled from what the client said).
const QUESTION_RULE_CONDITIONS = new Set(["equals", "not_equals", "contains"]);
const OPTION_EXAMPLES_MAX = 10;
const OPTION_EXAMPLE_LENGTH = 80;

const cleanOptionExamples = (raw) => {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,;\n]+/) : [];
  const out = [];
  for (const entry of list) {
    const text = (typeof entry === "string" || typeof entry === "number" ? String(entry) : "").replace(/\s+/g, " ").trim().slice(0, OPTION_EXAMPLE_LENGTH);
    if (!text || out.some((example) => example.toLowerCase() === text.toLowerCase())) continue;
    out.push(text);
    if (out.length === OPTION_EXAMPLES_MAX) break;
  }
  return out;
};

const cleanQuestionOptions = (options) => {
  if (!Array.isArray(options)) return [];
  return options.map((option) => {
    if (!option || typeof option !== "object" || Array.isArray(option)) return option;
    const { examples, ...rest } = option;
    const cleaned = cleanOptionExamples(examples);
    return cleaned.length ? { ...rest, examples: cleaned } : rest;
  });
};

/** The logic list as stored; throws a 400 with a plain sentence for a rule that cannot work. */
const cleanQuestionLogic = (logic, { slug = "", where = "" } = {}) => {
  if (!Array.isArray(logic)) return [];
  const out = [];
  let showWhen = false;
  let prefill = false;
  for (const rule of logic) {
    if (!rule || typeof rule !== "object" || Array.isArray(rule)) continue;
    const type = String(rule.type || "").trim().toLowerCase();
    if (!type) {
      out.push(rule);
      continue;
    }
    if (type === "show_when") {
      const field = String(rule.field || "").trim();
      const value = String(rule.value ?? "").trim();
      const condition = String(rule.condition || "equals").trim().toLowerCase();
      if (!field || !value) throw new AppError(`${where}"Show only when" needs an earlier question and an answer.`, 400);
      if (slug && field === slug) throw new AppError(`${where}"Show only when" must point to another question.`, 400);
      if (showWhen) throw new AppError(`${where}a question can have one "Show only when" rule.`, 400);
      showWhen = true;
      out.push({ type, field, condition: QUESTION_RULE_CONDITIONS.has(condition) ? condition : "equals", value: value.slice(0, 200) });
    } else if (type === "prefill") {
      if (prefill) continue;
      prefill = true;
      out.push({ type, enabled: rule.enabled !== false });
    }
    // Unknown rule types are dropped: nothing reads them.
  }
  return out;
};

// The rows an imported (or restored) list of questions becomes; same rules as a single save.
const buildServiceQuestionRows = (questions, serviceRowId) =>
  questions.map((q, index) => {
    const id = q?.id || q?.slug;
    const questionText = q?.question || q?.text;
    const type = q?.type || "input";

    if (!id || !questionText) {
      throw new AppError(`Missing id or question text for item at index ${index}`, 400);
    }

    return {
      serviceId: serviceRowId,
      slug: id,
      text: questionText,
      type,
      options: cleanQuestionOptions(q.options),
      logic: cleanQuestionLogic(q.logic, { slug: id, where: `Question ${index + 1}: ` }),
      required: q.required === undefined ? true : q.required,
      order: index,
      subtitle: q.subtitle || null,
      saveResponse: q.saveResponse === undefined ? false : q.saveResponse,
      showRecommendationPopup:
        q.showRecommendationPopup === undefined ? false : q.showRecommendationPopup,
      disableAutoRecommendationPopup:
        q.disableAutoRecommendationPopup === undefined ? false : q.disableAutoRecommendationPopup,
      questionResponseMode: String(q.questionResponseMode || "").trim().toLowerCase() || null,
      questionReplyLength: String(q.questionReplyLength || "").trim() || null,
      nextQuestionSlug: q.nextQuestionSlug || null
    };
  });

// ---------------------------------------------------------------- Service Questions: version history
// A copy of a service's questions is kept before each change (save, delete, reorder, import,
// restore), for undo: modules/projects/service-questions-history.js.
const serviceQuestionHistory = createServiceQuestionHistory({
  prisma,
  versions: { save: saveSettingVersion, list: listSettingVersions, get: getSettingVersion },
});

const saveServiceQuestionsVersion = ({ service, note, userId }) =>
  serviceQuestionHistory.keepCopy({ service, note, userId });

export const getServiceQuestions = asyncHandler(async (req, res) => {
  const { serviceId } = req.params; // This is the SLUG from the frontend URL

  const service = await prisma.service.findUnique({
    where: { slug: serviceId },
    include: {
      questions: {
        orderBy: { order: 'asc' }
      }
    }
  });

  if (!service) {
    throw new AppError("Service not found", 404);
  }

  // Transform to match frontend expectations + new fields
  const questions = service.questions.map(toQuestionExport);

  res.json({ data: questions });
});

export const upsertQuestion = asyncHandler(async (req, res) => {
  const { serviceId } = req.params; // Service SLUG
  const {
    id,
    type,
    question,
    options,
    logic,
    existingId,
    required,
    subtitle,
    saveResponse,
    showRecommendationPopup,
    disableAutoRecommendationPopup,
    questionResponseMode,
    questionReplyLength,
    nextQuestionSlug
  } = req.body; // id is question SLUG

  if (!serviceId || !id || !type || !question) {
    throw new AppError("Missing required fields", 400);
  }

  const service = await prisma.service.findUnique({
    where: { slug: serviceId }
  });

  if (!service) {
    throw new AppError("Service not found", 404);
  }

  const cleanOptions = cleanQuestionOptions(options);
  const cleanLogic = cleanQuestionLogic(logic, { slug: id });
  const isRequired = required === undefined ? true : required;
  const isSaveResponse = saveResponse === undefined ? false : saveResponse;
  const isShowRecommendationPopup =
    showRecommendationPopup === undefined ? false : showRecommendationPopup;
  const isDisableAutoRecommendationPopup =
    disableAutoRecommendationPopup === undefined ? false : disableAutoRecommendationPopup;
  const normalizedQuestionResponseMode = String(questionResponseMode || "").trim().toLowerCase();
  const normalizedQuestionReplyLength = String(questionReplyLength || "").trim();

  await saveServiceQuestionsVersion({
    service,
    note: existingId ? `Before saving question "${existingId}"` : `Before saving question "${id}"`,
    userId: req.user?.sub,
  });

  // If existingId is provided, we might be renaming the slug.
  if (existingId && existingId !== id) {
    // Check if new id already exists
    const collision = await prisma.serviceQuestion.findUnique({
      where: { serviceId_slug: { serviceId: service.id, slug: id } }
    });
    if (collision) {
      throw new AppError("Question ID already exists", 400);
    }

    // Update with slug change
    await prisma.serviceQuestion.update({
      where: { serviceId_slug: { serviceId: service.id, slug: existingId } },
      data: {
        slug: id,
        text: question,
        type,
        options: cleanOptions,
        logic: cleanLogic,
        required: isRequired,
        subtitle: subtitle || null,
        saveResponse: isSaveResponse,
        showRecommendationPopup: isShowRecommendationPopup,
        disableAutoRecommendationPopup: isDisableAutoRecommendationPopup,
        questionResponseMode: normalizedQuestionResponseMode || null,
        questionReplyLength: normalizedQuestionReplyLength || null,
        nextQuestionSlug: nextQuestionSlug || null
      }
    });
  } else {
    // Normal upsert
    const lastQ = await prisma.serviceQuestion.findFirst({
      where: { serviceId: service.id },
      orderBy: { order: 'desc' }
    });
    const nextOrder = (lastQ?.order ?? -1) + 1;

    await prisma.serviceQuestion.upsert({
      where: {
        serviceId_slug: { serviceId: service.id, slug: id }
      },
      update: {
        text: question,
        type,
        options: cleanOptions,
        logic: cleanLogic,
        required: isRequired,
        subtitle: subtitle || null,
        saveResponse: isSaveResponse,
        showRecommendationPopup: isShowRecommendationPopup,
        disableAutoRecommendationPopup: isDisableAutoRecommendationPopup,
        questionResponseMode: normalizedQuestionResponseMode || null,
        questionReplyLength: normalizedQuestionReplyLength || null,
        nextQuestionSlug: nextQuestionSlug || null
      },
      create: {
        serviceId: service.id,
        slug: id,
        text: question,
        type,
        options: cleanOptions,
        logic: cleanLogic,
        required: isRequired,
        order: nextOrder,
        subtitle: subtitle || null,
        saveResponse: isSaveResponse,
        showRecommendationPopup: isShowRecommendationPopup,
        disableAutoRecommendationPopup: isDisableAutoRecommendationPopup,
        questionResponseMode: normalizedQuestionResponseMode || null,
        questionReplyLength: normalizedQuestionReplyLength || null,
        nextQuestionSlug: nextQuestionSlug || null
      }
    });
  }

  res.json({ data: { success: true } });
});

export const reorderQuestions = asyncHandler(async (req, res) => {
  const { serviceId } = req.params;
  const { orderedIds } = req.body;

  if (!orderedIds || !Array.isArray(orderedIds)) {
    throw new AppError("Invalid data", 400);
  }

  const service = await prisma.service.findUnique({
    where: { slug: serviceId }
  });

  if (!service) {
    throw new AppError("Service not found", 404);
  }

  const currentOrder = (await serviceQuestionHistory.exportQuestions(service.id)).map((question) => question.id);
  if (JSON.stringify(currentOrder) !== JSON.stringify(orderedIds)) {
    await saveServiceQuestionsVersion({ service, note: "Before changing the question order", userId: req.user?.sub });
  }

  await prisma.$transaction(
    orderedIds.map((slug, index) =>
      prisma.serviceQuestion.update({
        where: {
          serviceId_slug: {
            serviceId: service.id,
            slug: slug
          }
        },
        data: { order: index }
      })
    )
  );

  res.json({ success: true });
});

export const deleteQuestion = asyncHandler(async (req, res) => {
  const { serviceId, id } = req.params; // id is the question slug

  const service = await prisma.service.findUnique({
    where: { slug: serviceId }
  });

  if (!service) {
    throw new AppError("Service not found", 404);
  }

  await saveServiceQuestionsVersion({ service, note: `Before deleting question "${id}"`, userId: req.user?.sub });

  await prisma.serviceQuestion.delete({
    where: {
      serviceId_slug: {
        serviceId: service.id,
        slug: id
      }
    }
  });

  res.json({ success: true });
});

export const importServiceQuestions = asyncHandler(async (req, res) => {
  const { serviceId } = req.params;
  const { questions } = req.body;

  if (!questions || !Array.isArray(questions)) {
    throw new AppError("Invalid questions data", 400);
  }

  const service = await prisma.service.findUnique({
    where: { slug: serviceId }
  });

  if (!service) {
    throw new AppError("Service not found", 404);
  }

  // Checked before anything changes, so a list with a problem keeps the current questions.
  const questionsData = buildServiceQuestionRows(questions, service.id);

  await saveServiceQuestionsVersion({ service, note: "Before importing a flow", userId: req.user?.sub });

  await prisma.$transaction(async (tx) => {
    // Delete existing questions
    await tx.serviceQuestion.deleteMany({
      where: { serviceId: service.id }
    });

    // Bulk insert questions
    await tx.serviceQuestion.createMany({
      data: questionsData
    });
  });

  res.json({ success: true });
});

/** GET /admin/services/:serviceId/questions/versions → the saved copies, newest first (date, who, note). */
export const listServiceQuestionVersions = asyncHandler(async (req, res) => {
  const { serviceId } = req.params;
  const service = await prisma.service.findUnique({ where: { slug: serviceId }, select: { id: true, slug: true } });
  if (!service) {
    throw new AppError("Service not found", 404);
  }

  const versions = await serviceQuestionHistory.list(service, { limit: Number(req.query?.limit) || 30 });
  const userIds = Array.from(new Set(versions.map((version) => version.createdById).filter(Boolean)));
  const users = userIds.length
    ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true, email: true } })
    : [];
  const byId = new Map(users.map((user) => [user.id, user]));

  res.json({
    data: versions.map((version) => ({
      id: version.id,
      note: version.note || "",
      createdAt: version.createdAt,
      createdBy: version.createdById
        ? {
          id: version.createdById,
          name: byId.get(version.createdById)?.fullName || byId.get(version.createdById)?.email || "An admin",
        }
        : null,
    })),
  });
});

/**
 * POST /admin/services/:serviceId/questions/versions/:versionId/restore → puts a saved copy back.
 * The questions as they are now are saved as a copy first, so a restore can be undone too.
 */
export const restoreServiceQuestionVersion = asyncHandler(async (req, res) => {
  const { serviceId, versionId } = req.params;
  const service = await prisma.service.findUnique({ where: { slug: serviceId }, select: { id: true, slug: true } });
  if (!service) {
    throw new AppError("Service not found", 404);
  }

  const result = await serviceQuestionHistory.restore({
    service,
    versionId,
    userId: req.user?.sub,
    buildRows: buildServiceQuestionRows,
  });

  // The website's guest chat reads the questions through the cached catalog.
  try {
    const { invalidateServicesCatalogCache } = await import("../services/ai.service.js");
    invalidateServicesCatalogCache();
  } catch {
    // the cache expires by itself
  }

  res.json({ data: { success: true, ...result } });
});

export const getFreelancerLimits = asyncHandler(async (req, res) => {
  const { collectActiveProjectCounts, OPEN_TO_WORK_MIN_ACTIVE_PROJECT_COUNT } = await import("../lib/freelancer-open-to-work.js");
  const activeProjectCounts = await collectActiveProjectCounts();
  
  const freelancers = await prisma.user.findMany({
    where: {
      status: { not: "SUSPENDED" },
      OR: [
        { role: "FREELANCER" },
        { roles: { has: "FREELANCER" } },
      ],
    },
    select: {
      id: true,
      fullName: true,
      email: true,
      freelancerProfile: {
        select: {
          openToWork: true,
          customProjectLimit: true,
          openToWorkOverride: true, // round 4 (D)
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  const formattedFreelancers = freelancers.map(user => {
    const profile = user.freelancerProfile || {};
    const activeProjectCount = activeProjectCounts.get(user.id) || 0;
    const customLimit = profile.customProjectLimit;
    const systemLimit = OPEN_TO_WORK_MIN_ACTIVE_PROJECT_COUNT;
    const limit = customLimit !== null && customLimit !== undefined ? customLimit : systemLimit;

    return {
      id: user.id,
      name: user.fullName || user.email,
      email: user.email,
      activeProjects: activeProjectCount,
      customLimit: customLimit,
      systemLimit: systemLimit,
      effectiveLimit: limit,
      openToWork: profile.openToWork ?? false,
      // round 4 (D): the admin Open to Work switch: ON | OFF | AUTO (the automatic rule)
      openToWorkMode: String(profile.openToWorkOverride || "").toUpperCase() === "ON" ? "ON" : String(profile.openToWorkOverride || "").toUpperCase() === "OFF" ? "OFF" : "AUTO",
      isEligible: activeProjectCount < limit && profile.openToWork !== false
    };
  });

  res.json({
    success: true,
    data: formattedFreelancers
  });
});

export const updateFreelancerLimit = asyncHandler(async (req, res) => {
  const { userId } = req.params;
  const { customProjectLimit } = req.body;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { freelancerProfile: true }
  });

  if (!user) {
    throw new AppError("User not found", 404);
  }

  const limitValue = customProjectLimit === "" || customProjectLimit === null ? null : parseInt(customProjectLimit, 10);
  if (limitValue !== null && isNaN(limitValue)) {
    throw new AppError("Invalid limit value", 400);
  }

  await prisma.freelancerProfile.upsert({
    where: { userId },
    update: { customProjectLimit: limitValue },
    create: { userId, customProjectLimit: limitValue }
  });

  // Re-sync their status
  const { syncFreelancerOpenToWorkStatus } = await import("../lib/freelancer-open-to-work.js");
  await syncFreelancerOpenToWorkStatus(userId);

  res.json({ success: true, message: "Freelancer limit updated successfully" });
});

// ==========================================
// SEO / CONTENT TEAM CREDENTIALS MANAGEMENT
// ==========================================

export const getSeoTeamMembers = asyncHandler(async (_req, res) => {
  const members = await prisma.user.findMany({
    where: {
      OR: [
        { roles: { has: "SEO_TEAM" } },
        { roles: { has: "BLOG_AUTHOR" } },
        { role: ADMIN_ROLE }
      ]
    },
    select: {
      id: true,
      fullName: true,
      email: true,
      role: true,
      roles: true,
      status: true,
      phoneNumber: true,
      isVerified: true,
      createdAt: true,
      updatedAt: true
    },
    orderBy: { createdAt: "desc" }
  });

  res.json({
    success: true,
    data: members
  });
});

export const createSeoTeamMember = asyncHandler(async (req, res) => {
  const fullName = String(req.body?.fullName || "").trim();
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const designation = String(req.body?.designation || "SEO Specialist").trim();
  const phoneNumber = String(req.body?.phoneNumber || "").trim();

  if (!fullName) {
    throw new AppError("Full name is required.", 400);
  }

  if (!email) {
    throw new AppError("Email ID is required.", 400);
  }

  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailPattern.test(email)) {
    throw new AppError("Please provide a valid email address.", 400);
  }

  if (!password || password.length < 6) {
    throw new AppError("Password must be at least 6 characters long.", 400);
  }

  const existingUser = await prisma.user.findUnique({
    where: { email },
    select: { id: true }
  });

  if (existingUser) {
    throw new AppError("An account with this email already exists.", 409);
  }

  const passwordHash = await hashPassword(password);

  const newMember = await prisma.user.create({
    data: {
      fullName,
      email,
      passwordHash,
      role: ADMIN_ROLE,
      roles: ["SEO_TEAM", "BLOG_AUTHOR", designation],
      status: "ACTIVE",
      isVerified: true,
      onboardingComplete: true,
      ...(phoneNumber ? { phoneNumber, phone: phoneNumber } : {})
    },
    select: {
      id: true,
      fullName: true,
      email: true,
      role: true,
      roles: true,
      status: true,
      isVerified: true,
      createdAt: true
    }
  });

  res.status(201).json({
    success: true,
    message: `SEO Team account created for ${fullName}`,
    data: newMember
  });
});

export const updateSeoTeamMember = asyncHandler(async (req, res) => {
  const { userId } = req.params;
  const fullName = req.body?.fullName ? String(req.body.fullName).trim() : undefined;
  const email = req.body?.email ? String(req.body.email).trim().toLowerCase() : undefined;
  const password = req.body?.password ? String(req.body.password) : undefined;
  const status = req.body?.status ? String(req.body.status).toUpperCase() : undefined;
  const designation = req.body?.designation ? String(req.body.designation).trim() : undefined;

  const existing = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, roles: true }
  });

  if (!existing) {
    throw new AppError("User not found.", 404);
  }

  const updateData = {};
  if (fullName) updateData.fullName = fullName;
  if (email && email !== existing.email) {
    const conflict = await prisma.user.findUnique({ where: { email } });
    if (conflict) throw new AppError("That email is already in use.", 409);
    updateData.email = email;
  }
  if (password && password.length >= 6) {
    updateData.passwordHash = await hashPassword(password);
  }
  if (status && ["ACTIVE", "SUSPENDED"].includes(status)) {
    updateData.status = status;
  }
  if (designation) {
    updateData.roles = ["SEO_TEAM", "BLOG_AUTHOR", designation];
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data: updateData,
    select: {
      id: true,
      fullName: true,
      email: true,
      role: true,
      roles: true,
      status: true,
      updatedAt: true
    }
  });

  res.json({
    success: true,
    message: "SEO team credentials updated successfully",
    data: updated
  });
});

export const deleteSeoTeamMember = asyncHandler(async (req, res) => {
  const { userId } = req.params;

  const existing = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true }
  });

  if (!existing) {
    throw new AppError("User not found.", 404);
  }

  // Prevent accidental self-deletion if logged in admin is deleting their own primary root
  if (req.user?.id === userId) {
    throw new AppError("You cannot delete your own logged-in admin account.", 400);
  }

  await prisma.user.delete({
    where: { id: userId }
  });

  res.json({
    success: true,
    message: "SEO team member deleted successfully"
  });
});
