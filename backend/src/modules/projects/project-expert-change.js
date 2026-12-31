// Change the expert on a running project (WS-E): Admin → Projects → project → "Change expert", and the
// project manager's project page. Same rules as the existing reassign routes (project.controller
// reassignFreelancer, pm.module.controller replacePmProjectFreelancer), plus what they did not do:
//
//   - the project, its plan, its history and its chat stay: the new expert joins the SAME project chat
//     (lib/project-chat-rekey.js), with everything shared so far;
//   - the old accepted proposal is closed (REPLACED) with the reason; a new accepted proposal for the new
//     expert has the same amount, so the client's payment plan does not change and the client never pays
//     twice (the "Subadmin" marker of a sub-admin assignment is kept);
//   - money: payouts already released stay with the previous expert; nothing old is changed. The payout
//     plan (project-payout-plan.js) counts every payout already made on the project, so only the share not
//     paid out yet goes to the new expert. Payouts still pending for the previous expert are listed in the
//     record for the team to check;
//   - both experts and the client are told in plain words; the AI project manager (if it runs the project)
//     welcomes the new expert with the brief, the files and what is already done (onExpertChanged);
//   - an admin activity record (EngagementAdminAuditLog, action PROJECT_EXPERT_CHANGED) with the reason and
//     the money summary.
//
// Who: an admin, or the project manager assigned to the project. A project manager has 2 direct changes per
// project; after that an admin approves (the same approval request as the existing reassign route).
// The database client and the side effects are injected, so tests need no database.

import { AppError } from "../../utils/app-error.js";
import { APPROVED_EXPERT_WHERE, isApprovedExpert } from "../experts/approval.js";
import { resolveProjectPayoutPlan } from "./project-payout-plan.js";
import { moveProjectChat } from "../../lib/project-chat-rekey.js";

// round 5 (P3): the AI project manager changes the expert on the client's request (AI PM Control → Rules →
// "The AI offers the client a new expert when the expert is silent", off by default; ai-pm/expert-replacement.js).
// changeExpert({ ..., system: true }): no person, so no access check; never counted against a project manager's 2
// direct changes (its own reason key); audited as "AI PM on the client's request" (adminId null, byRole SYSTEM).
// Money, fixed by code: the new expert earns only the parts approved after the change (payout-earnings.js);
// payouts already released, approved or paid requests and payments are never touched; the previous expert's
// payout requests still PENDING that are not for a part approved before the change are declined with a note
// (partly covered ones get a note to check), as project-payout-plan.js allocates them.
export const SYSTEM_EXPERT_CHANGE_ACTOR = Object.freeze({ id: null, role: "SYSTEM", fullName: "AI PM on the client's request" });
export const AI_PM_CLIENT_REQUEST_KEY = "ai_pm_client_request";

/**
 * Pure: the previous expert's PENDING payout requests after the change → { decline: [ids], check: [{ id, covered }] }.
 * project = the project as loaded (its accepted proposal still the previous expert's); requests = that expert's
 * PENDING / APPROVED / PAID requests on it; at = the change time.
 */
export const previousExpertRequestsAfterChange = ({ project, previousFreelancerId, requests = [], at }) => {
  const pending = (Array.isArray(requests) ? requests : []).filter((request) => upper(request?.status) === "PENDING");
  if (!pending.length) return { decline: [], check: [] };
  let plan = null;
  try {
    plan = resolveProjectPayoutPlan(project, { freelancerId: previousFreelancerId, payoutRequests: requests, earnedUntil: new Date(at) });
  } catch {
    plan = null;
  }
  if (!plan) return { decline: [], check: [], skipped: "no_plan" };
  const decline = [];
  const check = [];
  for (const request of pending) {
    const pieces = plan.allocations?.[`request:${request.id}`] || [];
    const covered = pieces.reduce((sum, piece) => sum + (Number(piece?.amount) || 0), 0);
    const amount = Math.round(Number(request.amount) || 0);
    if (covered <= 0) decline.push(request.id);
    else if (covered < amount) check.push({ id: request.id, covered, amount });
  }
  return { decline, check };
};

export const MAX_PM_DIRECT_EXPERT_CHANGES = 2; // same as project.controller MAX_PM_DIRECT_REASSIGNMENTS
export const PM_REASSIGNMENT_APPROVAL_SOURCE = "PM_FREELANCER_REASSIGNMENT_APPROVAL";
export const EXPERT_CHANGE_AUDIT_ACTION = "PROJECT_EXPERT_CHANGED";
const PM_REASSIGNMENT_KEYS = new Set(["project_manager_reassignment", "project_manager_reassignment_admin_approved"]);
const ACTIVE_PAYOUT_REQUEST_STATUSES = ["PENDING", "APPROVED"];
const REASON_MIN = 5;
const REASON_MAX = 1000;

const upper = (value) => String(value ?? "").trim().toUpperCase();
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const firstName = (user) => clean(user?.fullName).split(" ")[0] || "Your expert";
const amountOf = (payment) => Math.max(0, Math.round(Number(payment?.freelancerAmount ?? payment?.amount ?? 0) || 0));

const safeJson = (value) => {
  if (!value || typeof value !== "string") return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
};

/** "ADMIN" or "PM" (the project's own project manager), else null. Same rule as requirePmOrAdmin. */
export const expertChangeAccess = (actor, project) => {
  if (!actor || !project) return null;
  if (upper(actor.role) === "ADMIN") return "ADMIN";
  if (upper(actor.role) === "PROJECT_MANAGER" && project.managerId && String(project.managerId) === String(actor.id)) return "PM";
  return null;
};

export const countPmExpertChanges = (proposals = []) =>
  (Array.isArray(proposals) ? proposals : []).filter(
    (proposal) => upper(proposal?.status) === "REPLACED" && PM_REASSIGNMENT_KEYS.has(String(proposal?.rejectionReasonKey || "").toLowerCase())
  ).length;

/** Client change requests: the first PENDING one is resolved by this change (same as the reassign route). */
export const resolveChangeRequests = ({ requests = [], resolverId, replacement, at }) => {
  let resolved = false;
  return (Array.isArray(requests) ? requests : []).map((request) => {
    if (resolved || upper(request?.status) !== "PENDING") return request;
    resolved = true;
    return {
      ...request,
      status: "RESOLVED",
      resolvedAt: at,
      resolvedById: resolverId,
      replacementFreelancerId: replacement?.id || null,
      replacementFreelancerName: replacement?.fullName || null,
    };
  });
};

/**
 * Who has been paid what on this project, for the record and the dialog. Read only: old payments are never
 * changed. → { releasedToPrevious, pendingToPrevious, pendingPaymentIds, pendingPayoutRequests,
 *   expertShareTotal, alreadyCommitted, remainingForNewExpert, clientPaid }
 */
export const summarizeExpertMoney = ({ project, previousFreelancerId, payoutRequests = [] }) => {
  const payments = Array.isArray(project?.payments) ? project.payments : [];
  const previous = payments.filter((payment) => String(payment?.freelancerId || "") === String(previousFreelancerId || ""));
  const released = previous.filter((payment) => upper(payment.status) === "COMPLETED");
  const pending = previous.filter((payment) => ["PENDING", "PROCESSING"].includes(upper(payment.status)));
  let plan = null;
  try {
    // The old expert's payout requests count too (paid or still open), so "left for the new expert" is
    // the share minus what was already paid or asked for.
    plan = resolveProjectPayoutPlan(project, { payoutRequests: payoutRequests || [], freelancerId: previousFreelancerId || null });
  } catch {
    plan = null;
  }
  return {
    releasedToPrevious: released.reduce((sum, payment) => sum + amountOf(payment), 0),
    pendingToPrevious: pending.reduce((sum, payment) => sum + amountOf(payment), 0),
    pendingPaymentIds: pending.map((payment) => payment.id),
    pendingPayoutRequests: (payoutRequests || []).map((request) => ({ id: request.id, amount: Number(request.amount) || 0, status: request.status })),
    expertShareTotal: plan ? plan.freelancerTotalShare : null,
    alreadyCommitted: plan ? plan.committedAmount : null,
    remainingForNewExpert: plan ? plan.remainingAmount : null,
    clientPaid: plan ? plan.clientPaidAmount : null,
  };
};

export const createExpertChangeService = ({
  prisma,
  notifyUser = async () => null,
  syncOpenToWork = async () => null,
  onExpertChanged = null,
  moveChat = moveProjectChat,
  now = () => new Date(),
  logger = console,
  // round 4 (D, 4.11): team members (experts/internal-team.js) with a FREELANCER account can be chosen too.
  listTeamIds = async (db) => (await import("../experts/internal-team.js")).listInternalExpertIds(db),
} = {}) => {
  const teamIdsSafe = async () => {
    try {
      return (await listTeamIds(prisma)) || [];
    } catch {
      return [];
    }
  };
  const loadActor = async (actorId) => {
    if (!actorId) throw new AppError("Authentication required", 401);
    const actor = await prisma.user.findUnique({ where: { id: String(actorId) }, select: { id: true, role: true, fullName: true } });
    if (!actor) throw new AppError("Authentication required", 401);
    return actor;
  };

  const loadProject = (projectId) =>
    prisma.project.findUnique({
      where: { id: String(projectId) },
      include: {
        owner: { select: { id: true, fullName: true } },
        proposals: { include: { freelancer: { select: { id: true, fullName: true, email: true } } }, orderBy: { createdAt: "desc" } },
        payments: true,
      },
    });

  const access = async (projectId, actorId) => {
    const actor = await loadActor(actorId);
    const project = await loadProject(projectId);
    if (!project) throw new AppError("Project not found", 404);
    const role = expertChangeAccess(actor, project);
    if (!role) throw new AppError("Only an admin or this project's project manager can change the expert.", 403);
    return { actor, project, role };
  };

  const currentProposal = (project) => (project?.proposals || []).find((proposal) => upper(proposal.status) === "ACCEPTED") || null;

  const findOpenApproval = (projectId) =>
    prisma.adminEscalation.findFirst({
      where: { projectId: String(projectId), status: "OPEN", notes: { contains: `"source":"${PM_REASSIGNMENT_APPROVAL_SOURCE}"` } },
      orderBy: { createdAt: "desc" },
    });

  const loadPayoutRequests = async (projectId, freelancerId) => {
    if (!freelancerId || typeof prisma.payoutRequest?.findMany !== "function") return [];
    try {
      return await prisma.payoutRequest.findMany({
        where: { projectId: String(projectId), freelancerId: String(freelancerId), status: { in: ACTIVE_PAYOUT_REQUEST_STATUSES } },
        select: { id: true, amount: true, status: true, createdAt: true, freelancerId: true },
      });
    } catch (error) {
      logger.warn?.("[Expert change] payout requests not read:", error?.message || error);
      return [];
    }
  };

  const safely = async (label, work) => {
    try {
      return await work();
    } catch (error) {
      logger.error?.(`[Expert change] ${label} failed:`, error?.message || error);
      return null;
    }
  };

  // ---------------------------------------------------------------- candidates
  /** Active experts to choose from (search by name, email or skill), with the current expert and the money. */
  const listCandidates = async ({ projectId, actorId, search = "", limit = 20 } = {}) => {
    const { project, role } = await access(projectId, actorId);
    const current = currentProposal(project);
    const q = clean(search).slice(0, 80);
    // Approved experts only (round 4: experts/approval.js, ACTIVE + onboarding complete).
    const where = {
      role: "FREELANCER",
      ...APPROVED_EXPERT_WHERE,
      ...(current?.freelancerId ? { id: { not: current.freelancerId } } : {}),
      ...(q
        ? {
            OR: [
              { fullName: { contains: q, mode: "insensitive" } },
              { email: { contains: q, mode: "insensitive" } },
              { freelancerProfile: { is: { serviceTitle: { contains: q, mode: "insensitive" } } } },
              { freelancerProfile: { is: { profileRole: { contains: q, mode: "insensitive" } } } },
              { freelancerProfile: { is: { services: { has: q } } } },
            ],
          }
        : {}),
    };
    const candidateSelect = {
      id: true,
      fullName: true,
      email: true,
      avatar: true,
      freelancerProfile: { select: { services: true, serviceTitle: true, profileRole: true, rating: true, openToWork: true, isVerified: true, serviceKeywords: true } },
    };
    const take = Math.max(1, Math.min(Number(limit) || 20, 50));
    // round 4 (D, 4.11): team members first (FREELANCER accounts that are ACTIVE), then approved experts.
    const teamIds = await teamIdsSafe();
    const teamWhere = { ...where };
    delete teamWhere.status;
    delete teamWhere.onboardingComplete;
    const team = teamIds.length
      ? await prisma.user.findMany({
          where: { AND: [teamWhere, { status: "ACTIVE" }, { id: { in: teamIds } }] },
          select: candidateSelect,
          orderBy: { fullName: "asc" },
          take,
        })
      : [];
    const teamSet = new Set((team || []).map((user) => String(user.id)));
    const others = await prisma.user.findMany({ where, select: candidateSelect, orderBy: { fullName: "asc" }, take });
    const users = [...(team || []), ...(others || []).filter((user) => !teamSet.has(String(user.id)))].slice(0, take + teamSet.size);
    const payoutRequests = await loadPayoutRequests(project.id, current?.freelancerId);
    return {
      project: { id: project.id, title: project.title, status: project.status },
      access: role,
      current: current ? { id: current.freelancerId, fullName: current.freelancer?.fullName || null } : null,
      pmChangesUsed: countPmExpertChanges(project.proposals),
      pmChangesAllowed: MAX_PM_DIRECT_EXPERT_CHANGES,
      money: current ? summarizeExpertMoney({ project, previousFreelancerId: current.freelancerId, payoutRequests }) : null,
      candidates: (users || []).map((user) => {
        const profile = user.freelancerProfile || {};
        const skills = [...new Set([...(profile.services || []), ...(profile.serviceKeywords || [])].map(clean).filter(Boolean))].slice(0, 8);
        return {
          id: user.id,
          fullName: user.fullName,
          email: user.email,
          avatar: user.avatar || null,
          title: profile.serviceTitle || profile.profileRole || null,
          skills,
          rating: profile.rating != null ? Number(profile.rating) : null,
          openToWork: profile.openToWork !== false,
          isVerified: Boolean(profile.isVerified),
          isTeam: teamSet.has(String(user.id)), // round 4 (D)
        };
      }),
    };
  };

  // ---------------------------------------------------------------- the change
  const notifyAdminsForApproval = async ({ project, actor, freelancer }) => {
    const admins = await prisma.user.findMany({ where: { role: "ADMIN", status: "ACTIVE" }, select: { id: true } });
    await Promise.all(
      (admins || []).map((admin) =>
        Promise.resolve(
          notifyUser(admin.id, {
            type: "admin_approval_required",
            title: "Freelancer reassignment approval required",
            message: `${actor.fullName || "A project manager"} asked to change the expert on "${project.title}" to ${freelancer.fullName}.`,
            data: { projectId: project.id },
          })
        ).catch(() => null)
      )
    );
  };

  /** round 5 (P3): the system actor (AI PM on the client's request): the project without an access check. */
  const systemAccess = async (projectId) => {
    const project = await loadProject(projectId);
    if (!project) throw new AppError("Project not found", 404);
    return { actor: SYSTEM_EXPERT_CHANGE_ACTOR, project, role: "SYSTEM" };
  };

  /** round 5 (P3): the previous expert's pending payout requests not covered by parts approved before the change. */
  const settlePreviousPayouts = async ({ project, previousId, at }) => {
    if (!previousId || typeof prisma.payoutRequest?.findMany !== "function") return { declined: [], toCheck: [] };
    const requests = await prisma.payoutRequest.findMany({
      where: { projectId: String(project.id), freelancerId: String(previousId), status: { in: ["PENDING", "APPROVED", "PAID"] } },
      select: { id: true, amount: true, status: true, createdAt: true, freelancerId: true },
    });
    const { decline, check } = previousExpertRequestsAfterChange({ project, previousFreelancerId: previousId, requests, at });
    const day = new Date(at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
    for (const id of decline) {
      await prisma.payoutRequest.update({
        where: { id },
        data: {
          status: "REJECTED",
          processedAt: new Date(at),
          adminNote: `Declined automatically: the expert was changed on ${day} on the client's request, and this request is for parts that were not approved before the change. Payouts already released stay with the expert.`,
        },
      });
    }
    for (const entry of check) {
      await prisma.payoutRequest.update({
        where: { id: entry.id },
        data: { adminNote: `Please check before paying: the expert was changed on ${day} on the client's request. Only ₹${entry.covered.toLocaleString("en-IN")} of this request is for parts approved before the change.` },
      });
    }
    return { declined: decline, toCheck: check };
  };

  const changeExpert = async ({ projectId, actorId, freelancerId, reason, system = false } = {}) => {
    const reasonText = clean(reason);
    if (reasonText.length < REASON_MIN) throw new AppError("Please write why the expert is changed (a few words).", 400);
    if (reasonText.length > REASON_MAX) throw new AppError(`The reason can be at most ${REASON_MAX} characters.`, 400);
    const { actor, project, role } = system === true ? await systemAccess(projectId) : await access(projectId, actorId);
    if (upper(project.status) === "COMPLETED") throw new AppError("This project is completed, so the expert can no longer be changed.", 400);
    const current = currentProposal(project);
    if (!current?.freelancerId) throw new AppError("This project has no expert yet. Hire one the usual way.", 400);

    const nextId = clean(freelancerId);
    if (!nextId) throw new AppError("Choose the new expert.", 400);
    const freelancer = await prisma.user.findUnique({ where: { id: nextId }, select: { id: true, fullName: true, email: true, role: true, status: true, onboardingComplete: true } });
    if (!freelancer || upper(freelancer.role) !== "FREELANCER") throw new AppError("Choose an expert from the list.", 404);
    if (upper(freelancer.status) !== "ACTIVE") throw new AppError("This expert's account is not active.", 400);
    // round 4 (D, 4.11): a team member with a FREELANCER account may be chosen before their profile is approved.
    if (!isApprovedExpert(freelancer) && !(await teamIdsSafe()).includes(String(freelancer.id))) {
      throw new AppError("This expert's profile is not approved yet.", 400);
    }
    if (String(freelancer.id) === String(current.freelancerId)) throw new AppError("This expert already works on the project.", 400);

    const previous = current.freelancer || { id: current.freelancerId, fullName: null };
    const directCount = countPmExpertChanges(project.proposals);
    const pending = await findOpenApproval(project.id);

    // A project manager past the direct limit asks an admin (the same request as the reassign route).
    if (role === "PM" && directCount >= MAX_PM_DIRECT_EXPERT_CHANGES) {
      if (pending) {
        const meta = safeJson(pending.notes);
        return {
          approvalRequired: true,
          pendingApprovalId: pending.id,
          reassignmentCount: directCount,
          maxDirectReassignments: MAX_PM_DIRECT_EXPERT_CHANGES,
          requestedFreelancerId: meta.requestedFreelancerId || freelancer.id,
          requestedFreelancerName: meta.requestedFreelancerName || freelancer.fullName,
          message: "An admin approval is already pending for another expert change on this project.",
        };
      }
      const approval = await prisma.adminEscalation.create({
        data: {
          projectId: project.id,
          raisedById: actor.id,
          reason: "Freelancer reassignment approval required",
          description: `Direct PM reassignment limit reached for "${project.title}". Approval requested to assign ${freelancer.fullName}. Reason: ${reasonText}`,
          status: "OPEN",
          notes: JSON.stringify({
            source: PM_REASSIGNMENT_APPROVAL_SOURCE,
            requestedFreelancerId: freelancer.id,
            requestedFreelancerName: freelancer.fullName,
            previousFreelancerId: previous.id || null,
            previousFreelancerName: previous.fullName || null,
            directReassignmentCount: directCount,
            maxDirectReassignments: MAX_PM_DIRECT_EXPERT_CHANGES,
            reason: reasonText,
            requestedAt: new Date(now()).toISOString(),
          }),
        },
      });
      await safely("admin approval notification", () => notifyAdminsForApproval({ project, actor, freelancer }));
      return {
        approvalRequired: true,
        pendingApprovalId: approval.id,
        reassignmentCount: directCount,
        maxDirectReassignments: MAX_PM_DIRECT_EXPERT_CHANGES,
        requestedFreelancerId: freelancer.id,
        requestedFreelancerName: freelancer.fullName,
        message: "This project already had 2 expert changes by its project manager, so an admin must approve this one. The request was sent.",
      };
    }

    const pendingMeta = safeJson(pending?.notes);
    const resolvesApproval = Boolean(
      role === "ADMIN" && pending && (!pendingMeta.requestedFreelancerId || String(pendingMeta.requestedFreelancerId) === String(freelancer.id))
    );
    const payoutRequests = await loadPayoutRequests(project.id, previous.id);
    const money = summarizeExpertMoney({ project, previousFreelancerId: previous.id, payoutRequests });
    const at = new Date(now()).toISOString();
    const amount = Math.max(0, Math.round(Number(current.amount ?? project.budget ?? 0) || 0));
    const subadmin = String(current.coverLetter || "").includes("Subadmin");
    const nextStatus = upper(project.status) === "PAUSED" ? (Number(project.spent || 0) > 0 ? "IN_PROGRESS" : "OPEN") : project.status;

    let created = null;
    await prisma.$transaction(async (tx) => {
      await tx.proposal.updateMany({
        where: { projectId: project.id, status: "ACCEPTED" },
        data: {
          status: "REPLACED",
          // round 5 (P3): the AI PM on the client's request has its own key, never counted as a project manager's change.
          rejectionReason: (role === "SYSTEM" ? `Changed by the Catalance AI project manager on the client's request. Reason: ${reasonText}` : `Reassigned by the Catalance team to another expert. Reason: ${reasonText}`).slice(0, 2000),
          rejectionReasonKey: role === "SYSTEM" ? AI_PM_CLIENT_REQUEST_KEY : resolvesApproval ? "project_manager_reassignment_admin_approved" : "project_manager_reassignment",
        },
      });
      const changedBy = role === "SYSTEM" ? "the Catalance AI project manager on the client's request" : "the Catalance team";
      created = await tx.proposal.create({
        data: {
          projectId: project.id,
          freelancerId: freelancer.id,
          amount,
          coverLetter: subadmin ? `Subadmin assignment: the expert was changed by ${changedBy}.` : `The expert was changed by ${changedBy}.`,
          status: "ACCEPTED",
        },
      });
      await tx.project.update({
        where: { id: project.id },
        data: {
          status: nextStatus,
          freelancerChangeRequests: resolveChangeRequests({ requests: project.freelancerChangeRequests, resolverId: actor.id, replacement: freelancer, at }),
        },
      });
    });

    await Promise.allSettled([syncOpenToWork(previous.id), syncOpenToWork(freelancer.id)]);

    const chat = (await safely("chat move", () => moveChat({ prisma, projectId: project.id, ownerId: project.ownerId, fromFreelancerId: previous.id, toFreelancerId: freelancer.id }))) || { moved: false, reason: "error" };

    if (resolvesApproval) {
      await safely("approval request update", () =>
        prisma.adminEscalation.update({
          where: { id: pending.id },
          data: {
            status: "RESOLVED",
            notes: JSON.stringify({ ...pendingMeta, approvedAt: at, approvedById: actor.id, approvedFreelancerId: freelancer.id, approvedFreelancerName: freelancer.fullName }),
          },
        })
      );
      await safely("approval notification", () =>
        notifyUser(pending.raisedById, {
          audience: "client",
          type: "freelancer_change_resolved",
          title: "Admin approved reassignment",
          message: `${freelancer.fullName} has been approved and assigned to "${project.title}".`,
          data: { projectId: project.id, freelancerId: freelancer.id },
        })
      );
    }

    // round 5 (P3): money after a change on the client's request (fixed rules above).
    const payoutCheck = role === "SYSTEM" ? await safely("previous expert's pending payout requests", () => settlePreviousPayouts({ project, previousId: previous.id, at })) : null;

    if (typeof prisma.engagementAdminAuditLog?.create === "function") {
      await safely("activity record", () =>
        prisma.engagementAdminAuditLog.create({
          data: {
            adminId: actor.id,
            targetUserId: freelancer.id,
            action: EXPERT_CHANGE_AUDIT_ACTION,
            entityType: "PROJECT",
            entityId: project.id,
            oldValue: { freelancerId: previous.id || null, freelancerName: previous.fullName || null, proposalId: current.id },
            newValue: {
              freelancerId: freelancer.id,
              freelancerName: freelancer.fullName,
              proposalId: created?.id || null,
              amount,
              byRole: role,
              money,
              ...(payoutCheck ? { payoutCheck } : {}),
              chat: { moved: Boolean(chat?.moved), conversationId: chat?.conversationId || null },
            },
            reason: `Expert changed by ${actor.fullName || role} (${role}). Reason: ${reasonText}`.slice(0, 2000),
          },
        })
      );
    }

    const title = project.title || "your project";
    await safely("client notification", () =>
      notifyUser(project.ownerId, {
        audience: "client",
        type: "freelancer_change_resolved",
        title: "Your expert has been updated",
        message: `${firstName(freelancer)} is now working on "${title}". Your chat, your plan and the work done so far stay the same.`,
        data: { projectId: project.id, freelancerId: freelancer.id },
      })
    );
    await safely("new expert notification", () =>
      notifyUser(freelancer.id, {
        audience: "freelancer",
        type: "proposal",
        title: "You were assigned to a project",
        message: `You have been assigned to "${title}". Open the project chat to see the brief, the files and the work done so far.`,
        data: { projectId: project.id, status: "ACCEPTED" },
      })
    );
    await safely("previous expert notification", () =>
      notifyUser(previous.id, {
        audience: "freelancer",
        type: "proposal",
        title: "Project assignment updated",
        message: `You are no longer working on "${title}". Payouts already released to you stay with you. Thank you for your work.`,
        data: { projectId: project.id, status: "REPLACED" },
      })
    );

    if (typeof onExpertChanged === "function") {
      await safely("AI project manager update", () =>
        onExpertChanged({ projectId: project.id, freelancerId: freelancer.id, previousFreelancerId: previous.id, userId: actor.id, reason: reasonText })
      );
    }

    return {
      changed: true,
      project: { id: project.id, title: project.title },
      previousFreelancer: { id: previous.id || null, fullName: previous.fullName || null },
      freelancer: { id: freelancer.id, fullName: freelancer.fullName },
      proposalId: created?.id || null,
      money,
      ...(payoutCheck ? { payoutCheck } : {}), // round 5 (P3)
      chat: { moved: Boolean(chat?.moved), conversationId: chat?.conversationId || null },
      message: `${freelancer.fullName} now works on this project and has joined the project chat.`,
    };
  };

  return { listCandidates, changeExpert };
};
