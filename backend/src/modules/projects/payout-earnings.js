// An expert's earnings across their projects: what is payable now, part by part (project-payout-plan.js),
// for the expert's Payments page, the server check on a new payout request and admin Payout Requests.
//
//   loadFreelancerEarnings({ prisma, freelancerId })                 → earnings over all their projects
//   summarizeFreelancerEarnings({ freelancerId, proposals, payoutRequests, payments }) → pure version (tests)
//   checkPayoutRequestLimit(earnings, { projectId, amount })         → { ok, limit, message }
//   presentEarningsForFreelancer(earnings)                           → without client amounts
//   describeRequestParts(earnings, requestId)                        → [{ sequence, label, amount, approvedAt, ... }]
//   loadRequestPartsForAdmin({ prisma, requests })                   → Map(requestId → parts) for Payout Requests
//
// A request without a project ("General", as before) counts against the expert's total and may not be more than it.
// Round 6 (R1): an internal project pays no payout: its earnings are 0 with "Internal project: no payout", a request on
// it is refused (INTERNAL_PAYOUT_REFUSED) and an admin can't approve or pay one (payoutStatusChangeBlock).

import {
  ACTIVE_PAYOUT_REQUEST_STATUSES,
  INTERNAL_PROJECT_PAYOUT_NOTE,
  isInternalPayoutProject,
  presentPayoutPlanForFreelancer,
  resolveProjectPayoutPlan,
} from "./project-payout-plan.js";
import { EXTRA_LINK_BASE } from "./monthly-billing/billing-periods.js"; // round 5 (P5): extra work links

const upper = (value) => String(value || "").trim().toUpperCase();
const ACTIVE = new Set(ACTIVE_PAYOUT_REQUEST_STATUSES);
const money = (value) => `₹${Math.round(Number(value) || 0).toLocaleString("en-IN")}`;

// round 6 (R1)
export const INTERNAL_PAYOUT_REFUSED = `${INTERNAL_PROJECT_PAYOUT_NOTE}. Internal projects are done for the team and have no client payment, so no money can be requested on them.`;
export const INTERNAL_PAYOUT_ADMIN_REFUSED = `${INTERNAL_PROJECT_PAYOUT_NOTE}. This request is on an internal project (no client payment), so it can't be approved or paid. Reject it.`;

/**
 * Round 6 (R1): may an admin move a payout request to `status`? An internal project's request can only be rejected
 * (or left pending). → null when allowed, else { code, message }.
 */
export const payoutStatusChangeBlock = ({ project, status } = {}) => {
  const next = upper(status);
  if (!isInternalPayoutProject(project) || (next !== "APPROVED" && next !== "PAID")) return null;
  return { code: "INTERNAL_PROJECT", message: INTERNAL_PAYOUT_ADMIN_REFUSED };
};

export const EARNINGS_PROJECT_SELECT = Object.freeze({
  id: true,
  title: true,
  status: true,
  ownerId: true,
  spent: true,
  budget: true,
  paymentPlan: true,
  paymentPlanVersion: true,
  customSop: true,
  verifiedTasks: true,
  isInternal: true, // round 6 (R1): internal projects pay no payout
  milestoneApprovals: { select: { phase: true, createdAt: true } },
  aiPm: { select: { phases: { select: { order: true, status: true, clientApprovedAt: true } } } },
});

const PROPOSAL_SELECT = Object.freeze({
  id: true,
  amount: true,
  status: true,
  freelancerId: true,
  projectId: true,
  coverLetter: true,
  updatedAt: true,
  createdAt: true,
});

const isReplaced = (proposal) => upper(proposal?.status) === "REPLACED";

/**
 * Pure: proposals = the expert's ACCEPTED and REPLACED proposals, each with `project` (EARNINGS_PROJECT_SELECT
 * and `otherReplacedAt`: when an earlier expert on it was replaced, for the current expert).
 */
export const summarizeFreelancerEarnings = ({ freelancerId, proposals = [], payoutRequests = [], payments = [] } = {}) => {
  const id = String(freelancerId || "");
  const projects = [];
  const seen = new Set();
  // The accepted proposal wins over an older replaced one on the same project.
  const ordered = [...proposals].sort((left, right) => (isReplaced(left) ? 1 : 0) - (isReplaced(right) ? 1 : 0));
  for (const proposal of ordered) {
    const project = proposal?.project;
    if (!project?.id || seen.has(project.id)) continue;
    seen.add(project.id);
    const replaced = isReplaced(proposal);
    const plan = resolveProjectPayoutPlan(
      { ...project, proposals: [{ ...proposal, status: "ACCEPTED" }] },
      {
        freelancerId: id,
        payoutRequests: payoutRequests.filter((request) => String(request?.projectId || "") === String(project.id)),
        payments: payments.filter((payment) => String(payment?.projectId || "") === String(project.id)),
        earnedUntil: replaced ? proposal.updatedAt || proposal.createdAt || new Date(0) : null,
        earnedAfter: replaced ? null : project.otherReplacedAt || null,
      },
    );
    if (!plan) continue;
    projects.push({ projectId: project.id, title: project.title || "Project", status: project.status || null, replaced, plan });
  }

  const generalCommitted = payoutRequests
    .filter((request) => !request?.projectId && ACTIVE.has(upper(request?.status)))
    .reduce((sum, request) => sum + (Math.round(Number(request.amount) || 0)), 0);
  const projectAvailable = projects.reduce((sum, entry) => sum + entry.plan.availableAmount, 0);
  return {
    freelancerId: id || null,
    projects,
    generalCommitted,
    totals: {
      share: projects.reduce((sum, entry) => sum + (entry.plan.ownShareAmount ?? entry.plan.freelancerTotalShare), 0),
      earned: projects.reduce((sum, entry) => sum + entry.plan.earnedAmount, 0),
      committed: projects.reduce((sum, entry) => sum + entry.plan.committedAmount, 0) + generalCommitted,
      paidOut: projects.reduce((sum, entry) => sum + entry.plan.paidOutAmount, 0),
      available: Math.max(0, projectAvailable - generalCommitted),
    },
  };
};

/** Loads the expert's projects, requests and payouts, then summarizes them. */
export const loadFreelancerEarnings = async ({ prisma, freelancerId } = {}) => {
  if (!prisma || !freelancerId) return summarizeFreelancerEarnings({ freelancerId, proposals: [] });
  const [proposals, payoutRequests, payments] = await Promise.all([
    prisma.proposal.findMany({
      where: { freelancerId, status: { in: ["ACCEPTED", "REPLACED"] } },
      select: { ...PROPOSAL_SELECT, project: { select: EARNINGS_PROJECT_SELECT } },
    }),
    prisma.payoutRequest.findMany({
      where: { freelancerId },
      select: { id: true, projectId: true, freelancerId: true, amount: true, status: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.payment.findMany({
      where: { freelancerId },
      select: { id: true, projectId: true, freelancerId: true, freelancerAmount: true, status: true, description: true, paidAt: true, createdAt: true },
    }),
  ]);
  // For the current expert: when the previous expert on the project was replaced.
  const acceptedProjectIds = proposals.filter((proposal) => upper(proposal.status) === "ACCEPTED").map((proposal) => proposal.projectId);
  let replacedAtByProject = new Map();
  if (acceptedProjectIds.length) {
    const replacedRows = await prisma.proposal.findMany({
      where: { projectId: { in: acceptedProjectIds }, status: "REPLACED", NOT: { freelancerId } },
      select: { projectId: true, updatedAt: true },
    });
    replacedAtByProject = replacedRows.reduce((map, row) => {
      const at = new Date(row.updatedAt || 0);
      const previous = map.get(row.projectId);
      if (!previous || at > previous) map.set(row.projectId, at);
      return map;
    }, new Map());
  }
  const withReplacement = proposals.map((proposal) =>
    upper(proposal.status) === "ACCEPTED" && replacedAtByProject.has(proposal.projectId)
      ? { ...proposal, project: { ...proposal.project, otherReplacedAt: replacedAtByProject.get(proposal.projectId) } }
      : proposal,
  );
  // Round 4 (F): the paid months of monthly projects (each pays the expert's share once its work is checked).
  // Without the table (migration not run) or for one-time projects there are none and nothing changes.
  let monthsByProject = new Map();
  const projectIds = [...new Set(withReplacement.map((proposal) => proposal.projectId).filter(Boolean))];
  if (projectIds.length && typeof prisma.projectBillingPeriod?.findMany === "function") {
    try {
      const rows = await prisma.projectBillingPeriod.findMany({
        where: { projectId: { in: projectIds }, status: "PAID" },
        select: { projectId: true, periodNumber: true, status: true, amount: true, expertShare: true, paidAt: true, aiPlanStartedAt: true, workCheckedAt: true },
      });
      monthsByProject = (rows || []).reduce((map, row) => map.set(row.projectId, [...(map.get(row.projectId) || []), row]), new Map());
    } catch (error) {
      console.warn("[payouts] monthly billing months not read:", error?.message || error);
    }
  }
  const withMonths = monthsByProject.size
    ? withReplacement.map((proposal) =>
        monthsByProject.has(proposal.projectId) ? { ...proposal, project: { ...proposal.project, billingPeriods: monthsByProject.get(proposal.projectId) } } : proposal,
      )
    : withReplacement;
  // Round 5 (P5): paid extra work added through the AI PM (payment links 2001 to 2999): the expert's share of each
  // becomes payable once the client approves the extra part. Without the table or extras nothing changes.
  let extrasByProject = new Map();
  if (projectIds.length && typeof prisma.projectPaymentLink?.findMany === "function") {
    try {
      const rows = await prisma.projectPaymentLink.findMany({
        where: { projectId: { in: projectIds }, status: "PAID", installment: { gt: EXTRA_LINK_BASE, lt: EXTRA_LINK_BASE + 1000 } },
        select: { projectId: true, installment: true, label: true, status: true, baseAmount: true, paidAt: true, notes: true },
      });
      extrasByProject = (rows || []).reduce((map, row) => map.set(row.projectId, [...(map.get(row.projectId) || []), row]), new Map());
    } catch (error) {
      console.warn("[payouts] extra work payments not read:", error?.message || error);
    }
  }
  const withExtras = extrasByProject.size
    ? withMonths.map((proposal) =>
        extrasByProject.has(proposal.projectId) ? { ...proposal, project: { ...proposal.project, extraWork: extrasByProject.get(proposal.projectId) } } : proposal,
      )
    : withMonths;
  return summarizeFreelancerEarnings({ freelancerId, proposals: withExtras, payoutRequests, payments });
};

/** Whether a new request for `amount` on `projectId` fits what is payable now. */
export const checkPayoutRequestLimit = (earnings, { projectId = null, amount = 0 } = {}) => {
  const requested = Math.round(Number(amount) || 0);
  if (!projectId) {
    // A general request (no project), as before: up to what is payable over all the expert's projects.
    const total = Math.max(0, Math.round(Number(earnings?.totals?.available) || 0));
    if (requested > total) {
      return {
        ok: false,
        limit: total,
        message: total > 0 ? `You can request up to ${money(total)} right now (the approved parts the clients have paid for).` : "Nothing is payable right now. A part becomes payable when the client approves it and has paid for it.",
      };
    }
    return { ok: true, limit: total, message: "" };
  }
  const entry = (earnings?.projects || []).find((item) => String(item.projectId) === String(projectId));
  // Round 6 (R1): never a request on an internal project.
  if (entry?.plan?.isInternal) return { ok: false, limit: 0, code: "INTERNAL_PROJECT", message: INTERNAL_PAYOUT_REFUSED };
  if (!entry) {
    return { ok: false, limit: 0, message: "There is nothing payable on this project yet. A part becomes payable when the client approves it and has paid for it." };
  }
  const limit = Math.max(0, Math.min(entry.plan.availableAmount, earnings?.totals?.available ?? entry.plan.availableAmount));
  if (limit <= 0) {
    const next = entry.plan.parts.find((part) => part.status === "WAITING_CLIENT_PAYMENT" || part.status === "WAITING_APPROVAL");
    return {
      ok: false,
      limit: 0,
      message: next
        ? `Nothing is payable on this project right now. ${next.label} (${money(next.amount)}) becomes payable when ${next.status === "WAITING_CLIENT_PAYMENT" ? "the client pays for it" : `${next.approvalPhaseName} is approved and paid for`}.`
        : "Nothing is payable on this project right now. Everything approved so far is already requested or paid.",
    };
  }
  if (requested > limit) {
    return { ok: false, limit, message: `You can request up to ${money(limit)} on this project right now (the approved parts the client has paid for).` };
  }
  return { ok: true, limit, message: "" };
};

/** The parts (and approvals) a payout request belongs to. */
export const describeRequestParts = (earnings, requestId) => {
  for (const entry of earnings?.projects || []) {
    const pieces = entry.plan.allocations?.[`request:${requestId}`];
    if (!pieces) continue;
    return pieces.map((piece) => {
      const part = entry.plan.parts.find((item) => item.sequence === piece.sequence) || {};
      return {
        sequence: piece.sequence,
        label: part.label || `Part ${piece.sequence}`,
        amount: piece.amount,
        percentage: part.percentage ?? null,
        approvalPhase: part.approvalPhase ?? null,
        approvalPhaseName: part.approvalPhaseName || null,
        isApproved: Boolean(part.isApproved),
        approvedAt: part.approvedAt || null,
        isPaidByClient: Boolean(part.isPaidByClient),
      };
    });
  }
  return [];
};

/** Earnings without the client's amounts (for the expert). */
export const presentEarningsForFreelancer = (earnings) => ({
  totals: { ...(earnings?.totals || {}) },
  generalCommitted: earnings?.generalCommitted || 0,
  projects: (earnings?.projects || []).map((entry) => ({
    projectId: entry.projectId,
    title: entry.title,
    status: entry.status,
    replaced: Boolean(entry.replaced),
    ...presentPayoutPlanForFreelancer(entry.plan),
  })),
});

/** For admin Payout Requests: Map(requestId → parts), grouped per expert. Never throws. */
export const loadRequestPartsForAdmin = async ({ prisma, requests = [] } = {}) => {
  const result = new Map();
  const experts = [...new Set(requests.filter((request) => request?.projectId).map((request) => String(request.freelancerId)))];
  for (const freelancerId of experts) {
    try {
      const earnings = await loadFreelancerEarnings({ prisma, freelancerId });
      for (const request of requests) {
        if (String(request.freelancerId) !== freelancerId || !request.projectId) continue;
        const entry = earnings.projects.find((item) => String(item.projectId) === String(request.projectId));
        result.set(request.id, {
          parts: describeRequestParts(earnings, request.id),
          projectPayable: entry ? entry.plan.availableAmount : 0,
          projectEarned: entry ? entry.plan.earnedAmount : 0,
          internalProject: Boolean(entry?.plan?.isInternal), // round 6 (R1)
        });
      }
    } catch (error) {
      console.warn?.(`[payout-earnings] could not work out the parts for an expert's requests: ${error?.message || error}`);
    }
  }
  return result;
};
