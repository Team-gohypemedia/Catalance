import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import { sendNotificationToUser } from "../lib/notification-util.js";
import { matchFreelancersForProposal } from "./proposal-matching.service.js";
import {
  AUTO_SEND_TOP_MATCH_LIMIT,
  QUOTE_PRICING_PLAN_VERSION,
  resolveProposalAmountFromClientPrice,
  selectTopMatchedFreelancerIds,
  usesQuotePricing,
} from "../modules/projects/project-pricing.js";
import { UNPAID_PROPOSAL_PROJECT_STATUSES } from "../modules/projects/project-lifecycle.js";

const OPEN_INVITE_STATUSES = new Set(["PENDING", "QUOTED"]);

const toUpper = (value) => String(value || "").trim().toUpperCase();

const summarizeInvites = (proposals = []) => {
  const open = proposals.filter((proposal) => OPEN_INVITE_STATUSES.has(toUpper(proposal.status)));
  return {
    invitedCount: open.length,
    quotedCount: open.filter((proposal) => toUpper(proposal.status) === "QUOTED").length,
  };
};

/**
 * Sends a client's proposal to the top matched freelancers (max 5 open invites
 * at any time). Safe to call repeatedly: freelancers who already received the
 * proposal are skipped and the cap is enforced under a per-project lock.
 */
export const autoSendProjectToTopMatches = async ({ projectId, ownerId }) => {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      proposals: {
        select: { id: true, freelancerId: true, status: true },
      },
    },
  });

  if (!project) {
    throw new AppError("Proposal not found", 404);
  }

  if (String(project.ownerId) !== String(ownerId)) {
    throw new AppError("Only the client who created this proposal can send it.", 403);
  }

  const projectStatus = toUpper(project.status);
  const hasAcceptedProposal = project.proposals.some(
    (proposal) => toUpper(proposal.status) === "ACCEPTED",
  );

  if (!UNPAID_PROPOSAL_PROJECT_STATUSES.has(projectStatus) || hasAcceptedProposal || project.spent > 0) {
    return {
      projectId,
      status: projectStatus,
      sentFreelancerIds: [],
      ...summarizeInvites(project.proposals),
      alreadyHired: hasAcceptedProposal,
    };
  }

  const existingInvites = summarizeInvites(project.proposals);
  if (existingInvites.invitedCount >= AUTO_SEND_TOP_MATCH_LIMIT) {
    return { projectId, status: projectStatus, sentFreelancerIds: [], ...existingInvites };
  }

  // Projects saved before quote pricing existed are upgraded as long as no
  // freelancer has been offered an amount yet.
  const hasLiveOffers = project.proposals.some((proposal) =>
    ["PENDING", "QUOTED", "ACCEPTED"].includes(toUpper(proposal.status)),
  );
  const pricingProject =
    !usesQuotePricing(project) && !hasLiveOffers
      ? { ...project, paymentPlanVersion: QUOTE_PRICING_PLAN_VERSION }
      : project;

  const matchingResult = await matchFreelancersForProposal(projectId, { limit: 20 });
  const rankedFreelancers = Array.isArray(matchingResult?.results) ? matchingResult.results : [];

  const freelancerOffer = resolveProposalAmountFromClientPrice(pricingProject, project.budget || 0);
  const coverLetter =
    String(project.proposalContent || project.description || project.title || "").trim() ||
    "New project proposal";

  const { createdProposals, summary } = await prisma.$transaction(
    async (tx) => {
      // Serialize auto-send per project (namespace 90211) so double clicks or
      // parallel tabs can never exceed the invite cap.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(90211, hashtext(${projectId}))`;

      const currentProposals = await tx.proposal.findMany({
        where: { projectId },
        select: { id: true, freelancerId: true, status: true },
      });

      if (currentProposals.some((proposal) => toUpper(proposal.status) === "ACCEPTED")) {
        return { createdProposals: [], summary: summarizeInvites(currentProposals) };
      }

      const currentSummary = summarizeInvites(currentProposals);
      const openSlots = Math.max(0, AUTO_SEND_TOP_MATCH_LIMIT - currentSummary.invitedCount);
      const selectedIds = selectTopMatchedFreelancerIds(rankedFreelancers, {
        excludeIds: currentProposals.map((proposal) => proposal.freelancerId),
        ownerId: project.ownerId,
        limit: openSlots,
      });

      const projectUpdate = {};
      if (projectStatus === "DRAFT" && selectedIds.length > 0) {
        projectUpdate.status = "OPEN";
      }
      if (pricingProject.paymentPlanVersion !== project.paymentPlanVersion) {
        projectUpdate.paymentPlanVersion = pricingProject.paymentPlanVersion;
      }
      if (Object.keys(projectUpdate).length > 0) {
        await tx.project.update({ where: { id: projectId }, data: projectUpdate });
      }

      const created = [];
      for (const freelancerId of selectedIds) {
        created.push(
          await tx.proposal.create({
            data: {
              projectId,
              freelancerId,
              coverLetter,
              amount: freelancerOffer,
              status: "PENDING",
            },
            select: { id: true, freelancerId: true, status: true },
          }),
        );
      }

      return {
        createdProposals: created,
        summary: summarizeInvites([...currentProposals, ...created]),
      };
    },
    { maxWait: 10000, timeout: 20000 },
  );

  createdProposals.forEach((proposal) => {
    void sendNotificationToUser(proposal.freelancerId, {
      audience: "freelancer",
      type: "proposal",
      title: "New Proposal Received",
      message: `You have received a new proposal for project "${project.title}".`,
      data: { projectId, proposalId: proposal.id },
    }).catch((error) => {
      console.error("Failed to notify freelancer about auto-sent proposal:", error);
    });
  });

  return {
    projectId,
    status: createdProposals.length > 0 && projectStatus === "DRAFT" ? "OPEN" : projectStatus,
    sentFreelancerIds: createdProposals.map((proposal) => proposal.freelancerId),
    matchedCount: rankedFreelancers.length,
    ...summary,
  };
};
