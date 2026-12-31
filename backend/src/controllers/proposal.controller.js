import { asyncHandler } from "../utils/async-handler.js";
import { Prisma, prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import { sendNotificationToUser } from "../lib/notification-util.js";
import { syncFreelancerOpenToWorkStatus } from "../lib/freelancer-open-to-work.js";
import {
  enrichMatchedFreelancersWithAi,
  matchFreelancersForProposal,
  matchFreelancersForProposalPayload,
} from "../services/proposal-matching.service.js";
import {
  annotateProposalForFreelancer,
  maskProposalForClient,
  resolveClientPriceForProposal,
  resolveFreelancerPayForProposal,
  resolveProposalAmountFromClientPrice,
  resolveProposalAmountFromFreelancerPay,
  usesQuotePricing,
} from "../modules/projects/project-pricing.js";
import {
  presentProjectForFreelancer,
  stripBudgetText,
  stripUserSecrets,
} from "../modules/projects/freelancer-view.js";
import {
  emitProposalEvent,
  hasProposalEventHooks,
} from "../services/proposal-events.service.js";
import { clientBusinessLabel, clientNamesOf, hideClientIdentity } from "../modules/experts/client-label.js";
import {
  APPROVAL_SELECT,
  isApprovedExpert,
  PENDING_EXPERT_MESSAGE,
  PENDING_SELF_MESSAGE,
} from "../modules/experts/approval.js";

/**
 * Round 4 approval gate (experts/approval.js): a NEW proposal or a NEW hire only for an approved expert
 * account (ACTIVE + onboarding complete) that has the expert role. 403 EXPERT_NOT_APPROVED otherwise.
 */
const assertProposalExpertApproved = async (freelancerId, { self = false } = {}) => {
  const expert = freelancerId
    ? await prisma.user.findUnique({
      where: { id: String(freelancerId) },
      select: { id: true, role: true, roles: true, ...APPROVAL_SELECT },
    })
    : null;
  if (!expert) throw new AppError("Expert not found", 404);
  const roles = Array.isArray(expert.roles) ? expert.roles.map((role) => String(role).toUpperCase()) : [];
  if (String(expert.role || "").toUpperCase() !== "FREELANCER" && !roles.includes("FREELANCER")) {
    throw new AppError("This account is not an expert account.", 400);
  }
  if (!isApprovedExpert(expert)) {
    throw new AppError(self ? PENDING_SELF_MESSAGE : PENDING_EXPERT_MESSAGE, 403, { code: "EXPERT_NOT_APPROVED" });
  }
  return expert;
};

/** Who changed a proposal, for proposal events: the project owner is the CLIENT. */
const resolveProposalEventActorRole = ({ isOwner, isFreelancer, user }) => {
  if (isOwner) return "CLIENT";
  if (isFreelancer) return "FREELANCER";
  const role = String(user?.role || "").trim().toUpperCase();
  return role === "ADMIN" ? "ADMIN" : role === "CLIENT" ? "CLIENT" : role === "FREELANCER" ? "FREELANCER" : "SYSTEM";
};

/**
 * Shapes a proposal for the person asking: the project owner (client) only
 * ever sees the client price, the freelancer sees their own pay.
 */
const presentProposalForViewer = (proposal, viewerId) => {
  if (!proposal || typeof proposal !== "object") return proposal;
  const project = proposal.project && typeof proposal.project === "object"
    ? proposal.project
    : {};
  const hasProject = Boolean(proposal.project && typeof proposal.project === "object");
  const isFreelancerViewer = String(proposal.freelancerId || "") === String(viewerId || "");
  const isOwnerViewer = String(project.ownerId || "") === String(viewerId || "");

  if (isFreelancerViewer) {
    // The expert sees only their own pay: amount = their pay, and the project without the client's
    // budget, payments or price (modules/projects/freelancer-view.js).
    const annotated = annotateProposalForFreelancer(project, proposal);
    const pay = resolveFreelancerPayForProposal(project, proposal);
    // Round 4 (C1): until hired, the brief names only the business (experts/client-label.js).
    const hired = String(proposal.status || "").toUpperCase() === "ACCEPTED";
    const hide = { names: clientNamesOf(project), label: clientBusinessLabel(project) };
    const coverLetter = typeof annotated.coverLetter === "string" ? stripBudgetText(annotated.coverLetter) : null;
    return {
      ...annotated,
      amount: pay,
      freelancerPay: pay,
      // A proposal sent by the client carries their brief: its budget lines are the client's money.
      ...(coverLetter !== null ? { coverLetter: hired ? coverLetter : hideClientIdentity(coverLetter, hide) } : {}),
      freelancer: stripUserSecrets(annotated.freelancer),
      ...(hasProject ? { project: presentProjectForFreelancer(project, { viewerId, ownProposal: proposal }) } : {}),
    };
  }

  if (isOwnerViewer) {
    const masked = maskProposalForClient(project, proposal);
    return {
      ...masked,
      freelancer: stripUserSecrets(masked.freelancer),
      ...(hasProject ? { project: presentProjectForClient(project) } : {}),
    };
  }

  return {
    ...proposal,
    freelancer: stripUserSecrets(proposal.freelancer),
    ...(hasProject ? { project: { ...project, owner: stripUserSecrets(project.owner) } } : {}),
  };
};

/** The client's view of a project row nested in a proposal: no commission copy, no secrets. */
const presentProjectForClient = (project = {}) => {
  const next = { ...project, owner: stripUserSecrets(project.owner) };
  if (next.paymentPlan && typeof next.paymentPlan === "object" && "commissionPercent" in next.paymentPlan) {
    next.paymentPlan = { ...next.paymentPlan };
    delete next.paymentPlan.commissionPercent;
  }
  return next;
};

const normalizeAmount = (value) => {
  if (value === undefined || value === null || Number.isNaN(Number(value))) {
    return 0;
  }
  const parsed = Math.round(Number(value));
  return parsed < 0 ? 0 : parsed;
};

const parseOptionalBoolean = (value) => {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return false;

  const normalized = value.trim().toLowerCase();
  return ["true", "1", "yes"].includes(normalized);
};

const FREELANCER_REJECTION_REASON_PRESETS = Object.freeze({
  budget_not_fit: "Budget does not fit the project scope",
  timeline_unrealistic: "Timeline is not realistic",
  scope_unclear: "Project requirements are unclear",
  skill_mismatch: "Project is outside my current expertise",
  workload_capacity: "I do not have capacity right now",
});

const CUSTOM_REJECTION_REASON_KEY = "custom";

const FREELANCER_REJECTION_REASON_KEYS = new Set([
  ...Object.keys(FREELANCER_REJECTION_REASON_PRESETS),
  CUSTOM_REJECTION_REASON_KEY,
]);

const normalizeProposalMatchPayload = (proposal = {}) => {
  const resolvedProposal = proposal && typeof proposal === "object" ? proposal : {};
  const project =
    resolvedProposal.project && typeof resolvedProposal.project === "object"
      ? resolvedProposal.project
      : {};

  return {
    ...resolvedProposal,
    serviceType:
      resolvedProposal.serviceType ||
      resolvedProposal.proposalContext?.serviceType ||
      project.serviceType ||
      resolvedProposal.service ||
      resolvedProposal.serviceName ||
      project.serviceName ||
      project.category ||
      "",
    projectStack:
      resolvedProposal.projectStack ||
      resolvedProposal.proposalContext?.projectStack ||
      project.projectStack ||
      project.proposalJson?.projectStack ||
      null,
    techStack:
      resolvedProposal.techStack ||
      resolvedProposal.proposalContext?.techStack ||
      project.techStack ||
      project.proposalJson?.techStack ||
      null,
    projectTitle:
      resolvedProposal.projectTitle || resolvedProposal.title || project.title || "",
    title: resolvedProposal.title || resolvedProposal.projectTitle || project.title || "",
    summary:
      resolvedProposal.summary ||
      resolvedProposal.content ||
      resolvedProposal.coverLetter ||
      project.description ||
      "",
    content:
      resolvedProposal.content ||
      resolvedProposal.summary ||
      resolvedProposal.coverLetter ||
      project.description ||
      "",
    service:
      resolvedProposal.service ||
      resolvedProposal.serviceName ||
      resolvedProposal.serviceKey ||
      project.service ||
      project.serviceName ||
      project.category ||
      "",
    serviceKey:
      resolvedProposal.serviceKey ||
      project.serviceKey ||
      resolvedProposal.service ||
      resolvedProposal.serviceName ||
      project.service ||
      project.category ||
      "",
    budget:
      resolvedProposal.amount ??
      resolvedProposal.budget ??
      resolvedProposal.proposalContext?.budget ??
      project.budget ??
      resolvedProposal.projectBudget ??
      null,
    proposalBudget:
      resolvedProposal.amount ??
      resolvedProposal.budget ??
      resolvedProposal.proposalContext?.budget ??
      project.budget ??
      resolvedProposal.projectBudget ??
      null,
    budgetSummary:
      resolvedProposal.budgetSummary ??
      resolvedProposal.amount ??
      resolvedProposal.budget ??
      resolvedProposal.proposalContext?.budget ??
      project.budgetSummary ??
      project.budget ??
      null,
    syncedProjectId:
      resolvedProposal.syncedProjectId || resolvedProposal.projectId || project.id || null,
    projectId: resolvedProposal.projectId || project.id || null,
    freelancerMatchingJson: null,
  };
};

const clampPercentage = (value, fallback = null) => {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return fallback;
  return Math.max(0, Math.min(100, Math.round(numericValue)));
};

const normalizeMatchedFreelancersForResponse = (
  matchedFreelancers = [],
  {
    proposalBudget = null,
  } = {},
) =>
  (Array.isArray(matchedFreelancers) ? matchedFreelancers : []).map((freelancer) => {
    const matchPercent = clampPercentage(
      freelancer?.matchPercent ??
        freelancer?.matchScore ??
        freelancer?.projectRelevanceScore ??
        freelancer?.score,
      0,
    );
    const rawMatchScore = Number.isFinite(Number(freelancer?.rawMatchScore))
      ? Math.round(Number(freelancer.rawMatchScore))
      : Number.isFinite(Number(freelancer?.scoreMetadata?.rawMatchScore))
        ? Math.round(Number(freelancer.scoreMetadata.rawMatchScore))
        : null;
    const matchedServiceName =
      freelancer?.matchedService?.serviceName ||
      freelancer?.serviceType ||
      freelancer?.serviceName ||
      freelancer?.service ||
      null;
    const matchedServiceKey =
      freelancer?.matchedService?.serviceKey ||
      freelancer?.serviceKey ||
      null;
    const profileRole =
      String(
        freelancer?.profileRole ||
          freelancer?.profileDetails?.profileRole ||
          freelancer?.profileDetails?.role ||
          "",
      )
        .trim()
        .toLowerCase() || null;

    return {
      ...freelancer,
      freelancerId: freelancer?.id || freelancer?.freelancerId || null,
      name: freelancer?.fullName || freelancer?.name || "Freelancer",
      title:
        freelancer?.title ||
        freelancer?.jobTitle ||
        freelancer?.professionalTitle ||
        null,
      bio:
        freelancer?.bio ||
        freelancer?.cleanBio ||
        freelancer?.about ||
        null,
      avatarUrl: freelancer?.avatar || null,
      service: matchedServiceName || matchedServiceKey,
      serviceType: matchedServiceName,
      serviceKey: matchedServiceKey,
      proposalBudget,
      startingPrice: freelancer?.budgetCompatibility?.startingPrice ?? null,
      matchedSkills: Array.isArray(freelancer?.matchedSkills) ? freelancer.matchedSkills : [],
      matchedCaseStudyTitles: Array.isArray(freelancer?.matchedCaseStudyTitles)
        ? freelancer.matchedCaseStudyTitles
        : Array.isArray(freelancer?.caseStudyMatch?.matchedCaseStudyTitles)
          ? freelancer.caseStudyMatch.matchedCaseStudyTitles
          : [],
      budgetFitPercent: clampPercentage(
        freelancer?.budgetFitPercent ??
          freelancer?.budgetMatchPercentage ??
          freelancer?.budgetCompatibility?.budgetMatchPercentage,
      ),
      skillsMatchPercent: clampPercentage(
        freelancer?.skillsMatchPercent ??
          (Number(freelancer?.scoreBreakdown?.skillsScore) / 42) * 100,
      ),
      matchPercent,
      matchScore: matchPercent,
      projectRelevanceScore: matchPercent,
      score: matchPercent,
      rawMatchScore,
      serviceMatch: Boolean(freelancer?.serviceMatch),
      profileRole,
      isAgencyProfile: profileRole === "agency",
      coveredServices: Array.isArray(freelancer?.coveredServices) ? freelancer.coveredServices : [],
      coveredServiceKeys: Array.isArray(freelancer?.coveredServiceKeys)
        ? freelancer.coveredServiceKeys
        : [],
      serviceMatches: Array.isArray(freelancer?.serviceMatches) ? freelancer.serviceMatches : [],
      isOpenToWork:
        freelancer?.openToWork === undefined
          ? freelancer?.available ?? null
          : freelancer.openToWork,
    };
  });

export const matchProposalFreelancers = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  const proposalId = String(req.body?.proposalId || "").trim();
  const proposalPayload =
    req.body?.proposal && typeof req.body.proposal === "object"
      ? req.body.proposal
      : req.body && typeof req.body === "object"
        ? req.body
        : {};
  const hasProposalPayload = Object.keys(proposalPayload).length > 0;

  if (!proposalId && !hasProposalPayload) {
    throw new AppError("Proposal details are required to match freelancers.", 400);
  }

  const proposal = normalizeProposalMatchPayload(proposalPayload);
  const includeAiInsights = parseOptionalBoolean(req.body?.includeAiInsights);
  const useAiShortlist = parseOptionalBoolean(req.body?.useAiShortlist);
  let matchingResult;

  if (proposalId) {
    try {
      matchingResult = await matchFreelancersForProposal(proposalId, {
        limit: req.body?.limit,
        overrides: hasProposalPayload ? proposal : {},
        includeAiInsights,
        useAiShortlist,
      });
    } catch (error) {
      const shouldFallbackToPayload =
        hasProposalPayload &&
        error instanceof AppError &&
        [400, 404].includes(Number(error.statusCode));

      if (!shouldFallbackToPayload) {
        throw error;
      }

      if (process.env.NODE_ENV !== "production") {
        console.warn("[Proposal Match] Falling back to payload matching", {
          proposalId,
          reason: error?.message || null,
        });
      }

      matchingResult = await matchFreelancersForProposalPayload(proposal, {
        limit: req.body?.limit,
        includeAiInsights,
        useAiShortlist,
      });
    }
  } else {
    matchingResult = await matchFreelancersForProposalPayload(proposal, {
      limit: req.body?.limit,
      includeAiInsights,
      useAiShortlist,
    });
  }
  const matchedFreelancers = Array.isArray(matchingResult?.results)
    ? matchingResult.results
    : [];

  if (process.env.NODE_ENV !== "production") {
    console.info("[Proposal Match][Request]", {
      userId,
      sourceType: matchingResult?.meta?.sourceType || matchingResult?.sourceType || null,
      proposalId: proposalId || proposal?.projectId || proposal?.syncedProjectId || null,
      filtersUsed: {
        role: "FREELANCER",
        statuses: ["ACTIVE"],
        onboardingComplete: true,
        includeAiInsights,
        useAiShortlist,
        serviceKey: proposal.serviceKey || proposal.project?.serviceKey || null,
        serviceType: proposal.serviceType || proposal.service || null,
        budget: proposal.budget ?? proposal.proposalBudget ?? null,
        projectTypes: Array.isArray(matchingResult?.source?.projectTypes)
          ? matchingResult.source.projectTypes
          : null,
        niches: Array.isArray(matchingResult?.source?.niches)
          ? matchingResult.source.niches
          : null,
        projectStack: proposal.projectStack || proposal.techStack || null,
      },
      pools: {
        freelancerPoolCount: matchingResult?.meta?.freelancerPoolCount ?? null,
        openToWorkCount: matchingResult?.meta?.openToWorkCount ?? null,
        closedToWorkCount: matchingResult?.meta?.closedToWorkCount ?? null,
        completedProjectPoolCount: matchingResult?.meta?.completedProjectPoolCount ?? null,
        activeProjectCountEntries:
          matchingResult?.meta?.activeProjectCountEntries ?? null,
      },
      ranking: {
        limit: matchingResult?.meta?.limit ?? null,
        minResults: matchingResult?.meta?.minResults ?? null,
        totalMatchedBeforeClientFilters: matchedFreelancers.length,
        levelCounts: matchingResult?.levelCounts || null,
        aiInsightsStatus: matchingResult?.meta?.aiInsightsStatus ?? null,
        aiModel: matchingResult?.meta?.aiModel ?? null,
        aiShortlistApplied: matchingResult?.meta?.aiShortlistApplied ?? false,
      },
    });
    console.info("[Proposal Match][Results]", {
      userId,
      serviceKey: proposal.serviceKey || proposal.project?.serviceKey || null,
      budget: proposal.budget ?? proposal.proposalBudget ?? null,
      matched: matchedFreelancers.length,
      freelancerIds: matchedFreelancers.map((freelancer) => freelancer?.id).filter(Boolean),
    });
  }

  const resolvedProposalBudget =
    proposal.budget ??
    proposal.proposalBudget ??
    matchingResult?.source?.budget ??
    null;
  const resolvedProposalId =
    proposalId ||
    proposal?.id ||
    matchingResult?.proposalId ||
    matchingResult?.sourceProjectId ||
    null;
  const normalizedFreelancers = normalizeMatchedFreelancersForResponse(
    matchedFreelancers,
    {
      proposalBudget: resolvedProposalBudget,
    },
  );

  res.json({
    success: true,
    proposalId: resolvedProposalId,
    data: normalizedFreelancers,
    freelancers: normalizedFreelancers,
    total: normalizedFreelancers.length,
    levelCounts: matchingResult?.levelCounts || null,
    meta: matchingResult?.meta || null,
  });
});

export const enrichMatchedProposalFreelancersWithAi = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  const proposalId = String(req.body?.proposalId || "").trim();
  const proposalPayload =
    req.body?.proposal && typeof req.body.proposal === "object"
      ? req.body.proposal
      : req.body && typeof req.body === "object"
        ? req.body
        : {};
  const hasProposalPayload = Object.keys(proposalPayload).length > 0;
  const rawCandidates = Array.isArray(req.body?.candidates) ? req.body.candidates : [];
  const useAiShortlist = parseOptionalBoolean(req.body?.useAiShortlist);

  if (!hasProposalPayload) {
    throw new AppError("Proposal details are required to enrich freelancer matches.", 400);
  }

  const proposal = normalizeProposalMatchPayload(proposalPayload);
  const enrichmentResult = await enrichMatchedFreelancersWithAi(
    proposal,
    rawCandidates,
    {
      useAiShortlist,
    },
  );
  const normalizedFreelancers = normalizeMatchedFreelancersForResponse(
    enrichmentResult?.results,
    {
      proposalBudget: proposal.budget ?? proposal.proposalBudget ?? null,
    },
  );
  const resolvedProposalId =
    proposalId ||
    proposal?.id ||
    proposal?.projectId ||
    proposal?.syncedProjectId ||
    null;

  if (process.env.NODE_ENV !== "production") {
    console.info("[Proposal Match][Cata AI][Background]", {
      userId,
      proposalId: resolvedProposalId,
      candidateCount: rawCandidates.length,
      returnedCount: normalizedFreelancers.length,
      aiInsightsStatus: enrichmentResult?.meta?.aiInsightsStatus ?? null,
      aiShortlistApplied: enrichmentResult?.meta?.aiShortlistApplied ?? false,
    });
  }

  res.json({
    success: true,
    proposalId: resolvedProposalId,
    data: normalizedFreelancers,
    freelancers: normalizedFreelancers,
    total: normalizedFreelancers.length,
    levelCounts: null,
    meta: enrichmentResult?.meta || null,
  });
});

export const createProposal = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  const { projectId, coverLetter, amount, status, freelancerId } = req.body;
  const normalizedIncomingStatus = String(status || "")
    .trim()
    .toUpperCase();
  const nextStatus = ["PENDING", "ACCEPTED", "REJECTED", "REPLACED"].includes(
    normalizedIncomingStatus
  )
    ? normalizedIncomingStatus
    : "PENDING";

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { ownerId: true, title: true, status: true, paymentPlanVersion: true, paymentPlan: true }
  });

  if (!project) {
    throw new AppError("Project not found", 404);
  }

  const projectStatus = String(project.status || "").toUpperCase();
  if (["COMPLETED", "PAUSED"].includes(projectStatus)) {
    throw new AppError(
      "Cannot send a proposal for a completed or paused project.",
      409
    );
  }

  const actingFreelancerId = freelancerId || userId;
  const isOwner = project.ownerId === userId;
  const isSelf = actingFreelancerId === userId;
  // The client works with client prices; the stored amount is the freelancer quote. An expert only
  // ever sees (and so sends) their own pay: on a legacy project that is stored as the client price.
  const storedAmount =
    isOwner && !isSelf
      ? resolveProposalAmountFromClientPrice(project, normalizeAmount(amount))
      : resolveProposalAmountFromFreelancerPay(project, normalizeAmount(amount));

  if (!isOwner && !isSelf) {
    throw new AppError(
      "You do not have permission to add a proposal to this project",
      403
    );
  }

  // Round 4 approval gate: a new proposal (invite or own quote) only for an approved expert account.
  await assertProposalExpertApproved(actingFreelancerId, { self: isSelf && !isOwner });

  let wasReopened = false;
  let reopenedFromStatus = null;
  const proposal = await prisma.$transaction(
    async (tx) => {
      // Serialize create attempts for the same project+freelancer pair to prevent duplicates.
      const lockRows = await tx.$queryRaw`
        SELECT pg_try_advisory_xact_lock(90210, hashtext(${`${projectId}:${actingFreelancerId}`})) AS "locked"
      `;
      const hasLock = Array.isArray(lockRows) && lockRows[0]?.locked === true;
      if (!hasLock) {
        throw new AppError(
          "Another proposal request is already being processed. Please retry.",
          409
        );
      }

      const latestExisting = await tx.proposal.findFirst({
        where: {
          projectId,
          freelancerId: actingFreelancerId,
        },
        orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
      });

      if (latestExisting) {
        const existingStatus = String(latestExisting.status || "").toUpperCase();
        if (["PENDING", "QUOTED", "ACCEPTED"].includes(existingStatus)) {
          const message =
            existingStatus === "ACCEPTED"
              ? "This freelancer has already accepted a proposal for this project."
              : "A proposal has already been sent to this freelancer for this project.";
          throw new AppError(message, 409);
        }

        if (["REJECTED", "REPLACED"].includes(existingStatus)) {
          wasReopened = true;
          reopenedFromStatus = existingStatus;
          return tx.proposal.update({
            where: { id: latestExisting.id },
            data: {
              coverLetter,
              amount: storedAmount,
              status: nextStatus,
              rejectionReason: null,
              rejectionReasonKey: null,
              followupGuidanceSent: false,
              budgetReminderSent: false,
            },
          });
        }
      }

      return tx.proposal.create({
        data: {
          coverLetter,
          amount: storedAmount,
          status: nextStatus,
          freelancerId: actingFreelancerId,
          projectId,
        },
      });
    },
    {
      maxWait: 10000,
      timeout: 20000,
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    }
  );

  if (nextStatus === "ACCEPTED" && proposal?.freelancerId) {
    await syncFreelancerOpenToWorkStatus(proposal.freelancerId).catch(() => null);
  }

  // Determine who should receive the notification:
  // - If CLIENT (project owner) is sending the proposal TO a freelancer -> notify the FREELANCER
  // - If FREELANCER is sending the proposal TO a client's project -> notify the CLIENT (owner)
  // The sender should NEVER receive the notification
  
  const isClientSendingToFreelancer = isOwner && freelancerId && String(freelancerId) !== String(userId);
  const isFreelancerSendingToClient = !isOwner && String(actingFreelancerId) === String(userId);
  
  console.log(`[Proposal] Notification Logic Debug:`);
  console.log(`- Project Owner: ${project.ownerId}`);
  console.log(`- Current User: ${userId}`);
  console.log(`- Target Freelancer: ${freelancerId}`);
  console.log(`- Acting ID: ${actingFreelancerId}`);
  console.log(`- isOwner: ${isOwner}`);
  console.log(`- isClientSendingToFreelancer: ${isClientSendingToFreelancer}`);
  console.log(`- isFreelancerSendingToClient: ${isFreelancerSendingToClient}`);
  
  console.log(`[Proposal] Notification check - isOwner: ${isOwner}, userId: ${userId}, freelancerId: ${freelancerId}`);
  console.log(`[Proposal] isClientSendingToFreelancer: ${isClientSendingToFreelancer}, isFreelancerSendingToClient: ${isFreelancerSendingToClient}`);
  
  // Prevent self-notifications just in case
  if (String(actingFreelancerId) === String(project.ownerId)) {
    console.log("[Proposal] Sender is project owner - checking direction");
  }
  
  if (isClientSendingToFreelancer) {
    // Client is sending a proposal TO a freelancer - notify the freelancer
    console.log(`[Proposal] Client sending to freelancer - notifying freelancer: ${freelancerId}`);
    void sendNotificationToUser(freelancerId, {
        audience: "freelancer",
        type: "proposal",
        emailKey: "expert.new_invite", // round 4 (E2): Admin → Emails, repeats merged
        title: "New Proposal Received",
        message: `You have received a new proposal for project "${project.title}".`,
        data: {
          projectId: projectId,
          proposalId: proposal.id
        }
      })
      .then(() => {
        console.log(`[Proposal] Notification sent successfully to freelancer: ${freelancerId}`);
      })
      .catch((error) => {
        console.error("Failed to send proposal notification to freelancer:", error);
      });
  } else if (isFreelancerSendingToClient) {
    // Freelancer is sending a proposal TO a client's project - notify the client (owner)
    console.log(`[Proposal] Freelancer sending to client - notifying owner: ${project.ownerId}`);
    void sendNotificationToUser(project.ownerId, {
        audience: "client",
        type: "proposal",
        emailKey: "client.new_application", // round 4 (E2)
        title: "New Proposal Application",
        message: `A freelancer has submitted a proposal for your project "${project.title}".`,
        data: { 
          projectId: projectId,
          proposalId: proposal.id 
        }
      })
      .catch((error) => {
        console.error("Failed to send proposal notification to owner:", error);
      });
  } else {
    console.log(`[Proposal] Skipping notification - sender is recipient or unknown scenario`);
  }

  // Proposal events (no-op without listeners), after the DB change succeeded.
  try {
    void emitProposalEvent({
      type: "proposal.created",
      proposalId: proposal.id,
      projectId,
      freelancerId: proposal.freelancerId || actingFreelancerId,
      ownerId: project.ownerId,
      fromStatus: reopenedFromStatus,
      toStatus: String(proposal.status || nextStatus).toUpperCase(),
      actorId: userId,
      actorRole: resolveProposalEventActorRole({ isOwner, isFreelancer: isSelf, user: req.user }),
      at: new Date(),
    });
  } catch (eventError) {
    console.error("Failed to emit proposal.created event:", eventError);
  }

  res.status(wasReopened ? 200 : 201).json({
    data: presentProposalForViewer({ ...proposal, project: { ...project, id: projectId } }, userId),
  });
});

export const getProposal = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const proposalId = req.params.id;

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  const proposal = await prisma.proposal.findUnique({
    where: { id: proposalId },
    include: {
      project: {
        include: {
          owner: true
        }
      },
      freelancer: true
    }
  });

  if (!proposal) {
    throw new AppError("Proposal not found", 404);
  }

  // Check if user has permission to view this proposal
  const isOwner = proposal.project?.ownerId === userId;
  const isFreelancer = proposal.freelancerId === userId;

  if (!isOwner && !isFreelancer) {
    throw new AppError("You do not have permission to view this proposal", 403);
  }

  res.json({ data: presentProposalForViewer(proposal, userId) });
});

export const updateProposal = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const proposalId = req.params.id;
  const { coverLetter, amount } = req.body || {};

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  const proposal = await prisma.proposal.findUnique({
    where: { id: proposalId },
    include: {
      project: {
        select: {
          ownerId: true,
          paymentPlanVersion: true,
          paymentPlan: true,
        },
      },
      freelancer: true,
    },
  });

  if (!proposal) {
    throw new AppError("Proposal not found", 404);
  }

  const isOwner = String(proposal.project?.ownerId || "") === String(userId);
  const isFreelancer = String(proposal.freelancerId || "") === String(userId);

  if (!isOwner && !isFreelancer) {
    throw new AppError("You do not have permission to update this proposal", 403);
  }

  const normalizedStatus = String(proposal.status || "").toUpperCase();
  if (["ACCEPTED", "REPLACED"].includes(normalizedStatus)) {
    throw new AppError("This proposal can no longer be edited.", 409);
  }

  const updates = {};

  if (typeof coverLetter === "string") {
    const trimmedCoverLetter = coverLetter.trim();
    if (!trimmedCoverLetter) {
      throw new AppError("Proposal details cannot be empty.", 400);
    }

    updates.coverLetter = trimmedCoverLetter;
  }

  if (amount !== undefined) {
    // Owners edit the client price; freelancers edit their own pay (stored as the client price on a
    // legacy project, as is on a quote-priced one).
    updates.amount =
      isOwner && !isFreelancer
        ? resolveProposalAmountFromClientPrice(proposal.project, normalizeAmount(amount))
        : resolveProposalAmountFromFreelancerPay(proposal.project, normalizeAmount(amount));
  }

  if (Object.keys(updates).length === 0) {
    throw new AppError("No changes supplied.", 400);
  }

  const updatedProposal = await prisma.proposal.update({
    where: { id: proposalId },
    data: updates,
    include: {
      project: {
        include: {
          owner: true,
        },
      },
      freelancer: true,
    },
  });

  const amountChanged =
    Object.prototype.hasOwnProperty.call(updates, "amount") &&
    Number(updates.amount) !== Number(proposal.amount);

  if (isOwner && amountChanged && updatedProposal?.freelancerId) {
    try {
      // The expert is told their own pay, never the client's amount (a legacy proposal stores the client price).
      const previousPay = resolveFreelancerPayForProposal(proposal.project, proposal);
      const updatedPay = resolveFreelancerPayForProposal(proposal.project, { amount: updates.amount });
      const increased = updatedPay >= previousPay;
      await sendNotificationToUser(updatedProposal.freelancerId, {
        audience: "freelancer",
        type: "proposal",
        title: increased ? "Budget Increased" : "Budget Updated",
        message: increased
          ? `Your proposal for "${updatedProposal?.project?.title || "this project"}" now has a higher budget. Check your proposal section to review the updated amount.`
          : `The budget of your proposal for "${updatedProposal?.project?.title || "this project"}" has changed. Check your proposal section to review the updated amount.`,
        data: {
          projectId: updatedProposal?.project?.id || proposal?.projectId || null,
          proposalId: updatedProposal?.id || proposalId,
          previousAmount: previousPay,
          updatedAmount: updatedPay,
        },
      });
    } catch (notificationError) {
      console.error("Failed to send budget increase notification to freelancer", {
        proposalId,
        freelancerId: updatedProposal?.freelancerId,
        error: notificationError,
      });
    }
  }

  res.json({ data: presentProposalForViewer(updatedProposal, userId) });
});

export const listProposals = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  const mode = req.query.as === "owner" ? "owner" : "freelancer";

  const proposals = await prisma.proposal.findMany({
    // round 4 (D): proposals on deleted / cancelled projects are hidden
    where:
      mode === "owner"
        ? { project: { ownerId: userId, deletedAt: null } }
        : { freelancerId: userId, project: { deletedAt: null } },
    include: {
      project: {
        include: {
          owner: true,
          manager: {
            select: {
              id: true,
              fullName: true,
              email: true,
              phone: true,
              avatar: true,
              status: true,
              role: true,
            },
          }
        }
      },
      freelancer: true
    },
    orderBy: { createdAt: "desc" }
  });

  const proposalStatusPriority = {
    ACCEPTED: 5,
    QUOTED: 4,
    PENDING: 3,
    REJECTED: 2,
    REPLACED: 1,
  };

  // Deduplicate old duplicate rows for the same project+freelancer pair.
  // Keep the most relevant record (status priority, then latest timestamp).
  const dedupedMap = new Map();
  proposals.forEach((proposal) => {
    const key = `${proposal.projectId}:${proposal.freelancerId}`;
    const existing = dedupedMap.get(key);
    if (!existing) {
      dedupedMap.set(key, proposal);
      return;
    }

    const currentPriority =
      proposalStatusPriority[String(proposal.status || "").toUpperCase()] || 0;
    const existingPriority =
      proposalStatusPriority[String(existing.status || "").toUpperCase()] || 0;

    if (currentPriority > existingPriority) {
      dedupedMap.set(key, proposal);
      return;
    }
    if (currentPriority < existingPriority) {
      return;
    }

    const currentTimestamp = new Date(
      proposal.updatedAt || proposal.createdAt || 0
    ).getTime();
    const existingTimestamp = new Date(
      existing.updatedAt || existing.createdAt || 0
    ).getTime();
    if (currentTimestamp >= existingTimestamp) {
      dedupedMap.set(key, proposal);
    }
  });
  const dedupedProposals = [...dedupedMap.values()];

  // Fetch chat conversations to get latest activity
  const serviceKeys = dedupedProposals.map(p => {
    const projectId = p.project.id;
    const ownerId = p.project.ownerId;
    const freelancerId = p.freelancerId;
    return `CHAT:${projectId}:${ownerId}:${freelancerId}`;
  });

  const conversations = await prisma.chatConversation.findMany({
    where: { service: { in: serviceKeys } },
    select: { service: true, updatedAt: true }
  });

  const conversationMap = new Map();
  conversations.forEach(c => {
    if (c.service) conversationMap.set(c.service, c.updatedAt);
  });

  const proposalsWithActivity = dedupedProposals.map(p => {
    const key = `CHAT:${p.project.id}:${p.project.ownerId}:${p.freelancerId}`;
    const chatUpdated = conversationMap.get(key);
    // Use the later of proposal update or chat update
    const lastActivity = chatUpdated ? new Date(chatUpdated) : new Date(p.updatedAt);
    return { ...p, lastActivity };
  });

  // Sort by last activity descending
  const sortedProposals = proposalsWithActivity.sort((a, b) => 
    b.lastActivity.getTime() - a.lastActivity.getTime()
  );

  res.json({
    data: sortedProposals.map((proposal) => presentProposalForViewer(proposal, userId)),
  });
});

export const deleteProposal = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const proposalId = req.params.id;

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  const proposal = await prisma.proposal.findUnique({
    where: { id: proposalId },
    include: {
      project: { select: { ownerId: true, title: true } },
    },
  });

  if (!proposal) {
    throw new AppError("Proposal not found", 404);
  }

  const isOwner = proposal.project?.ownerId === userId;
  const isFreelancer = proposal.freelancerId === userId;

  if (!isOwner && !isFreelancer) {
    throw new AppError("You do not have permission to delete this proposal", 403);
  }

  await prisma.proposal.delete({
    where: { id: proposalId }
  });

  if (isOwner && proposal.freelancerId) {
    try {
      await sendNotificationToUser(proposal.freelancerId, {
        audience: "freelancer",
        type: "proposal",
        title: "Proposal Rejected",
        message: `Your proposal for "${proposal.project?.title || "this project"}" was rejected by the client.`,
        data: {
          projectId: proposal.projectId || null,
          proposalId: proposal.id,
          status: "REJECTED",
        },
      });
    } catch (notificationError) {
      console.error("Failed to notify freelancer about rejected proposal:", {
        proposalId,
        freelancerId: proposal.freelancerId,
        error: notificationError,
      });
    }
  }

  res.json({ data: { deleted: true } });
});

export const updateProposalStatus = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const proposalId = req.params.id;
  const { status, rejectionReason, rejectionReasonKey } = req.body || {};

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  const normalizedStatus = (() => {
    const incoming = (status || "").toString().trim().toUpperCase();
    if (incoming === "RECEIVED") return "PENDING";
    if (["PENDING", "ACCEPTED", "REJECTED"].includes(incoming)) {
      return incoming;
    }
    return null;
  })();

  if (!normalizedStatus) {
    throw new AppError("Invalid proposal status", 400);
  }

  const proposal = await prisma.proposal.findUnique({
    where: { id: proposalId },
    include: {
      project: {
        select: {
          ownerId: true,
          title: true,
          status: true,
          spent: true,
          paymentPlanVersion: true,
          paymentPlan: true,
        },
      }
    }
  });

  if (!proposal) {
    throw new AppError("Proposal not found", 404);
  }
  if (!proposal.project) {
    throw new AppError("Proposal project not found", 404);
  }

  const isOwner = String(proposal.project.ownerId) === String(userId);
  const isFreelancer = String(proposal.freelancerId) === String(userId);

  if (!isOwner && !isFreelancer) {
    throw new AppError("You do not have permission to update this proposal", 403);
  }

  // A freelancer accepting the client's proposal hires them for the project
  // (same result as the client's "Hire Now"): the project waits for the first
  // payment and then starts. Proposals already QUOTED can still be hired by the client.
  const currentProposalStatus = String(proposal.status || "").toUpperCase();

  if (
    normalizedStatus === "ACCEPTED" &&
    isFreelancer &&
    !isOwner &&
    currentProposalStatus === "ACCEPTED"
  ) {
    // Idempotent: this freelancer is already hired.
    const current = await prisma.proposal.findUnique({
      where: { id: proposalId },
      include: { project: true, freelancer: true },
    });
    return res.json({ data: presentProposalForViewer(current, userId) });
  }

  // Round 4 approval gate: no NEW hire of a pending expert (an already accepted proposal and a
  // running project stay as they are: the idempotent case above returns before this check).
  if (normalizedStatus === "ACCEPTED" && currentProposalStatus !== "ACCEPTED") {
    await assertProposalExpertApproved(proposal.freelancerId, { self: isFreelancer && !isOwner });
  }

  const effectiveStatus = normalizedStatus;

  const normalizedReasonKey = String(rejectionReasonKey || "")
    .trim()
    .toLowerCase();
  const trimmedRejectionReason = String(rejectionReason || "").trim();
  const shouldCollectFreelancerRejectionReason =
    normalizedStatus === "REJECTED" && isFreelancer;

  if (shouldCollectFreelancerRejectionReason) {
    if (
      !normalizedReasonKey ||
      !FREELANCER_REJECTION_REASON_KEYS.has(normalizedReasonKey)
    ) {
      throw new AppError(
        "Please select a valid rejection reason before rejecting this proposal.",
        400
      );
    }

    if (
      normalizedReasonKey === CUSTOM_REJECTION_REASON_KEY &&
      trimmedRejectionReason.length < 3
    ) {
      throw new AppError(
        "Please provide a custom rejection reason (at least 3 characters).",
        400
      );
    }
  }

  const rejectionReasonForSave = shouldCollectFreelancerRejectionReason
    ? normalizedReasonKey === CUSTOM_REJECTION_REASON_KEY
      ? trimmedRejectionReason
      : trimmedRejectionReason ||
        FREELANCER_REJECTION_REASON_PRESETS[normalizedReasonKey] ||
        ""
    : null;

  try {
    // Use a transaction to atomically check and update to prevent race conditions
    const { updated, rejectedFreelancerIds, projectTitle } = await prisma.$transaction(async (tx) => {
      let rejectedFreelancerIds = [];

      // Check AGAIN inside transaction to prevent race conditions
      if (normalizedStatus === "ACCEPTED") {
        // Serialize acceptance attempts per project to guarantee only one winner.
        // Advisory lock avoids coupling to a physical table name in raw SQL.
        const lockRows = await tx.$queryRaw`
          SELECT pg_try_advisory_xact_lock(481516, hashtext(${proposal.projectId})) AS "locked"
        `;
        const hasLock = Array.isArray(lockRows) && lockRows[0]?.locked === true;

        if (!hasLock) {
          throw new AppError(
            "Another acceptance is already being processed for this project. Please retry.",
            409
          );
        }

        const currentProposal = await tx.proposal.findUnique({
          where: { id: proposalId },
          select: { status: true }
        });

        if (!currentProposal) {
          throw new AppError("Proposal not found", 404);
        }

        if (["REJECTED", "REPLACED"].includes(currentProposal.status)) {
          throw new AppError(
            "This proposal is no longer available to accept.",
            409
          );
        }

        const existingAccepted = await tx.proposal.findFirst({
          where: {
            projectId: proposal.projectId,
            status: "ACCEPTED",
            id: { not: proposalId }
          }
        });

        if (existingAccepted) {
          throw new AppError(
            "This project has already been awarded to another freelancer. You cannot accept this proposal.",
            409
          );
        }
        
        // Get list of other open proposals/quotes to reject and notify their freelancers
        const otherPendingProposals = await tx.proposal.findMany({
          where: {
            projectId: proposal.projectId,
            id: { not: proposalId },
            status: { in: ["PENDING", "QUOTED"] }
          },
          select: { id: true, freelancerId: true }
        });
        
        rejectedFreelancerIds = otherPendingProposals.map(p => p.freelancerId);
        
        // Auto-reject all other open proposals/quotes for the same project
        if (otherPendingProposals.length > 0) {
          await tx.proposal.updateMany({
            where: {
              projectId: proposal.projectId,
              id: { not: proposalId },
              status: { in: ["PENDING", "QUOTED"] }
            },
            data: {
              status: "REJECTED",
              rejectionReason: "Another proposal was accepted for this project.",
              rejectionReasonKey: "system_awarded_to_another",
            }
          });
        }
      }
      
      // Now do the update atomically
      const proposalUpdateData = {
        status: effectiveStatus,
      };

      if (normalizedStatus === "REJECTED" && isFreelancer) {
        proposalUpdateData.rejectionReason = rejectionReasonForSave;
        proposalUpdateData.rejectionReasonKey = normalizedReasonKey;
      } else if (normalizedStatus !== "REJECTED") {
        proposalUpdateData.rejectionReason = null;
        proposalUpdateData.rejectionReasonKey = null;
      }

      const updated = await tx.proposal.update({
        where: { id: proposalId },
        data: proposalUpdateData,
        include: {
          project: true,
          freelancer: true
        }
      });
      
      return { 
        updated, 
        rejectedFreelancerIds,
        projectTitle: updated.project?.title || "the project"
      };
    }, {
      maxWait: 10000,
      timeout: 20000,
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    });

    // Hired (the client chose this expert, or the expert accepted the client's
    // proposal): the project now waits for the first payment.
    // It only becomes an active (IN_PROGRESS) project in verifyUpfrontPayment.
    if (effectiveStatus === "ACCEPTED" && (isOwner || isFreelancer)) {
      try {
        const projectStatus = String(proposal.project?.status || "").toUpperCase();
        const isUnpaid = Number(proposal.project?.spent || 0) <= 0;
        if (isUnpaid && ["DRAFT", "OPEN", "AWAITING_PAYMENT"].includes(projectStatus)) {
          const hireData = { status: "AWAITING_PAYMENT" };
          if (usesQuotePricing(proposal.project)) {
            // After hiring, the project budget is the client price.
            hireData.budget = resolveClientPriceForProposal(proposal.project, updated);
          }
          await prisma.project.update({
            where: { id: proposal.projectId },
            data: hireData,
          });
        }
      } catch (hireError) {
        console.error("Failed to mark project as awaiting payment after hire:", hireError);
      }
    }

    // Cleanup duplicate sibling projects outside the transaction to avoid tx expiry (P2028).
    if (effectiveStatus === "ACCEPTED") {
      try {
        const ownerId = updated.project?.ownerId || proposal.project?.ownerId;
        const searchTitle = String(updated.project?.title || proposal.project?.title || "").trim();

        if (ownerId && searchTitle) {
          const siblingProjects = await prisma.project.findMany({
            where: {
              ownerId,
              title: { equals: searchTitle, mode: "insensitive" },
              id: { not: proposal.projectId },
              status: { in: ["OPEN", "DRAFT"] },
            },
            select: { id: true },
          });

          // WhatsApp sales flow: never delete a sibling that holds a WhatsApp prepayment (paid 20% or a
          // live pay link). If the check is unavailable, the cleanup works exactly as before.
          if (siblingProjects.length > 0) {
            try {
              const { findProjectIdsWithHeldPrepayment } = await import(
                "../modules/whatsapp-agent/sales/payments.js"
              );
              const heldIds = await findProjectIdsWithHeldPrepayment(
                prisma,
                siblingProjects.map((p) => p.id)
              );
              if (heldIds?.size > 0) {
                const kept = siblingProjects.filter((p) => !heldIds.has(String(p.id)));
                siblingProjects.splice(0, siblingProjects.length, ...kept);
              }
            } catch (heldPrepaymentError) {
              console.error("Held-prepayment check for sibling cleanup unavailable:", heldPrepaymentError?.message || heldPrepaymentError);
            }
          }

          if (siblingProjects.length > 0) {
            const siblingIds = siblingProjects.map((p) => p.id);
            await prisma.proposal.deleteMany({
              where: { projectId: { in: siblingIds } },
            });
            await prisma.project.deleteMany({
              where: { id: { in: siblingIds } },
            });
            console.log(
              `[Proposal] Cleanup removed sibling projects: ${siblingIds.join(", ")}`
            );
          }
        }
      } catch (cleanupError) {
        console.error("Failed to cleanup sibling projects:", cleanupError);
      }
    }
    
    // Send notifications to freelancers whose proposals were auto-rejected
    if (rejectedFreelancerIds && rejectedFreelancerIds.length > 0) {
      for (const freelancerId of rejectedFreelancerIds) {
        try {
          sendNotificationToUser(freelancerId, {
            audience: "freelancer",
            type: "proposal",
            emailKey: "expert.project_awarded", // round 4 (E2)
            title: "Project Awarded to Another",
            message: `The project "${projectTitle}" has been awarded to another freelancer.`,
            data: { 
              projectId: proposal.projectId,
              status: "REJECTED"
            }
          });
        } catch (err) {
          console.error(`Failed to notify freelancer ${freelancerId}:`, err);
        }
      }
    }

    // Notify Freelancer if Client changes status
    if (isOwner && proposal.status !== normalizedStatus) {
      let title = "Proposal Update";
      let message = `Your proposal for "${proposal.project.title}" was updated to ${normalizedStatus}`;
      
      if (normalizedStatus === "ACCEPTED") {
        title = "Proposal Accepted";
        message = `Congratulations! Your proposal for "${proposal.project.title}" has been accepted.`;
      } else if (normalizedStatus === "REJECTED") {
        title = "Proposal Rejected";
        message = `Your proposal for "${proposal.project.title}" was declined.`;
      }

      try {
        sendNotificationToUser(proposal.freelancerId, {
          audience: "freelancer",
          type: "proposal",
          emailKey: "expert.proposal_status", // round 4 (E2)
          title,
          message,
          data: { 
            projectId: proposal.projectId, 
            proposalId: proposal.id,
            status: normalizedStatus
          }
        });
      } catch (err) {
        console.error("Failed to notify freelancer:", err);
      }
    }

    // Tell the owner when an expert declines. Round 4 (E2): neutral words, the expert's reason is
    // never sent to the client (it stays on the proposal for the team).
    if (
      isFreelancer &&
      normalizedStatus === "REJECTED" &&
      proposal.status !== normalizedStatus
    ) {
      try {
        sendNotificationToUser(updated.project.ownerId, {
          audience: "client",
          type: "proposal",
          emailKey: "client.expert_declined",
          title: "An expert could not take your request",
          message: `An expert could not take your request for "${updated.project.title}". You can send it to another expert from your dashboard.`,
          data: {
            projectId: updated.projectId,
            proposalId: updated.id,
            status: normalizedStatus,
          }
        });
      } catch (err) {
        console.error("Failed to notify client about rejection:", err);
      }
    }

    // A freelancer accepting awards the project (project status is set above).
    if (effectiveStatus === "ACCEPTED" && isFreelancer) {
      // Notify the client that freelancer accepted their proposal
      try {
        const freelancerName = updated.freelancer?.fullName || updated.freelancer?.name || "A freelancer";
        await sendNotificationToUser(updated.project.ownerId, {
          audience: "client",
          type: "proposal",
          emailKey: "client.new_quote", // round 4 (E2): repeats merged ("3 new quotes received for ...")
          title: "Proposal Accepted",
          message: `${freelancerName} has accepted your proposal for "${updated.project.title}". Make the first payment to start the project.`,
          data: { 
            projectId: updated.projectId, 
            proposalId: updated.id,
            status: normalizedStatus
          }
        });
      } catch (err) {
        console.error("Failed to notify client about acceptance:", err);
      }
    }

    if (effectiveStatus === "ACCEPTED" && updated?.freelancerId) {
      await syncFreelancerOpenToWorkStatus(updated.freelancerId).catch(() => null);
    }

    // Proposal events (no-op without listeners), after the DB change succeeded. Awaited before the
    // response so a listener's work (e.g. a WhatsApp prepayment applied when the client hires) is done
    // first; each listener is bounded by a timeout and its errors are swallowed.
    try {
      const eventToStatus = String(effectiveStatus || "").toUpperCase();
      if (currentProposalStatus !== eventToStatus) {
        await emitProposalEvent({
          type: "proposal.status_changed",
          proposalId: updated.id,
          projectId: updated.projectId,
          freelancerId: updated.freelancerId,
          ownerId: updated.project?.ownerId || proposal.project.ownerId,
          fromStatus: currentProposalStatus || null,
          toStatus: eventToStatus,
          actorId: userId,
          actorRole: resolveProposalEventActorRole({ isOwner, isFreelancer, user: req.user }),
          at: new Date(),
        });
        // A listener may have changed the project on hire (payment applied): answer with the fresh row.
        if (eventToStatus === "ACCEPTED" && (isOwner || isFreelancer) && hasProposalEventHooks()) {
          const freshProject = await prisma.project.findUnique({ where: { id: updated.projectId } });
          if (freshProject) updated.project = freshProject;
        }
      }
    } catch (eventError) {
      console.error("Failed to emit proposal.status_changed event:", eventError);
    }

    res.json({ data: presentProposalForViewer(updated, userId) });
  } catch (error) {
    console.error("Failed to update proposal status", {
      proposalId,
      normalizedStatus,
      error
    });
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2004"
    ) {
      throw new AppError("Invalid proposal status value", 400);
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2028") {
        throw new AppError(
          "Proposal update timed out while processing acceptance. Please retry.",
          409,
          { code: error.code, meta: error.meta }
        );
      }
      throw new AppError(`Database error (${error.code}) updating proposal`, 500, {
        code: error.code,
        meta: error.meta
      });
    }

    throw error;
  }
});

