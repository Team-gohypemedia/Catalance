// Expert payouts tied to approvals.
// "With each milestone the client approves, the expert's share of that payment becomes payable to the
// expert." Each part of the project's payment plan (project-payment-plan.js installments) pays the
// expert their share of it (commission.js: half at the default 50%) once BOTH:
//   1. the client has paid that part (Project.spent covers it), and
//   2. the part's phase is approved in Catalance (all its tasks in Project.verifiedTasks, the same
//      rule that makes the next client payment due). The part paid before the work starts (phase 0)
//      becomes payable when phase 1 is approved. A COMPLETED project counts every phase as approved.
// A payout request can never be more than what is payable now (payoutRequest.controller.js checks it).
// Projects made BEFORE this rule (no commission copy on Project.paymentPlan, commission.js) keep the old
// rule: every part counts as approved and paid, so the expert can request up to their whole share (minus
// what was already requested or paid out), and an admin checks each request as before.
// Requests and payouts are matched to the parts in order (oldest request first), so Payout Requests
// can show which part (and approval) each payout belongs to.
// Round 6 (R1, the senior's decision "Payout on internal projects: no payout"): an internal project
// (Project.isInternal, made from admin for the team) never had client money, so it pays no expert payout:
// no parts, nothing payable or earned, the note INTERNAL_PROJECT_PAYOUT_NOTE. New and existing internal
// projects alike; requests or payouts already made on one stay as they are (counted, never matched to a part).
//
//   resolveProjectPayoutPlan(project, { payoutRequests?, payments?, freelancerId?, approvals? }) → plan | null
//   presentPayoutPlanForFreelancer(plan)  → the same without client amounts (for the expert)
//   allocatePayoutRequests(parts, entries) → { byPart, byEntry } (FIFO match of requests to parts)
//   collectPhaseApprovalDates(project)     → { [phaseNumber]: Date } from AI PM phases / PM milestone approvals
//   ACTIVE_PAYOUT_REQUEST_STATUSES          PENDING, APPROVED, PAID (a REJECTED request frees its amount)
// Pure: no database.

import { AppError } from "../../utils/app-error.js";
import { hasCommissionSnapshot, readProjectCommissionPercent } from "./commission.js";
import {
  getAcceptedProposal,
  normalizeProjectAmount,
  resolveProjectPaymentPlan,
} from "./project-payment-plan.js";
import { resolveFreelancerPayFromClientPrice } from "./project-pricing.js";
import { EXTRA_LINK_BASE, PERIOD_LINK_BASE } from "./monthly-billing/billing-periods.js"; // round 4 (F), round 5 (P5): extra work

export const ACTIVE_PAYOUT_REQUEST_STATUSES = Object.freeze(["PENDING", "APPROVED", "PAID"]);
const ACTIVE_REQUEST_SET = new Set(ACTIVE_PAYOUT_REQUEST_STATUSES);
const ACTIVE_PAYMENT_STATUSES = new Set(["PENDING", "PROCESSING", "COMPLETED"]);
// A Payment row written when an admin marks a payout request PAID (payoutRequest.controller.js): the
// request already counts, so the row must not count twice.
const PAYOUT_REQUEST_PAYMENT_NOTE = /^Payout request \S+ marked as PAID/i;
/** Is this Payment row the copy written when a payout request was marked PAID? (Count the request only.) */
export const isPayoutRequestPayment = (payment) => PAYOUT_REQUEST_PAYMENT_NOTE.test(String(payment?.description || ""));

export const INTERNAL_PROJECT_PAYOUT_NOTE = "Internal project: no payout"; // round 6 (R1)
/** Round 6 (R1): an internal project (made from admin for the team): no expert payout on it. */
export const isInternalPayoutProject = (project) => project?.isInternal === true;

export const PAYOUT_PART_STATUS = Object.freeze({
  PAID: "PAID", // paid out to the expert
  REQUESTED: "REQUESTED", // the expert asked for it, waiting for admin
  PAYABLE: "PAYABLE", // approved and paid by the client: the expert can request it
  WAITING_CLIENT_PAYMENT: "WAITING_CLIENT_PAYMENT", // approved, the client has not paid this part yet
  WAITING_APPROVAL: "WAITING_APPROVAL", // the part's phase is not approved yet
  OTHER_EXPERT: "OTHER_EXPERT", // the expert was changed: this part belongs to the other expert
});

const upper = (value) => String(value || "").trim().toUpperCase();
const toTime = (value) => {
  const time = new Date(value || 0).getTime();
  return Number.isFinite(time) ? time : 0;
};
const validDate = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/**
 * When each phase was approved: the client's approval in the AI PM (AiPmPhase.clientApprovedAt, by
 * order) or the PM's milestone approval (MilestoneApproval.createdAt, by phase). { [phaseNumber]: Date }.
 */
export const collectPhaseApprovalDates = (project = {}) => {
  const dates = {};
  const remember = (phase, value) => {
    const number = Number(phase);
    const date = validDate(value);
    if (!Number.isInteger(number) || number < 1 || !date) return;
    if (!dates[number] || date < dates[number]) dates[number] = date;
  };
  for (const phase of Array.isArray(project?.aiPm?.phases) ? project.aiPm.phases : []) {
    if (phase?.clientApprovedAt) remember(phase.order, phase.clientApprovedAt);
  }
  for (const approval of Array.isArray(project?.milestoneApprovals) ? project.milestoneApprovals : []) {
    remember(approval?.phase, approval?.createdAt);
  }
  return dates;
};

/**
 * Matches payout entries (requests and other payouts, oldest first) to the parts in order: each part
 * takes up to its share. byPart[sequence] = { requested, paidOut }; byEntry[id] = [{ sequence, amount }].
 * Anything beyond the last part stays in `overflow`.
 */
export const allocatePayoutRequests = (parts = [], entries = []) => {
  const capacity = parts.map((part) => ({ sequence: part.sequence, left: Math.max(0, Number(part.amount) || 0) }));
  const byPart = Object.fromEntries(parts.map((part) => [part.sequence, { requested: 0, paidOut: 0 }]));
  const byEntry = {};
  let overflow = 0;
  const ordered = [...entries].sort((left, right) => toTime(left.createdAt) - toTime(right.createdAt));
  for (const entry of ordered) {
    let remaining = Math.max(0, Math.round(Number(entry.amount) || 0));
    const pieces = [];
    for (const slot of capacity) {
      if (remaining <= 0) break;
      if (slot.left <= 0) continue;
      const take = Math.min(slot.left, remaining);
      slot.left -= take;
      remaining -= take;
      pieces.push({ sequence: slot.sequence, amount: take });
      if (entry.paid) byPart[slot.sequence].paidOut += take;
      else byPart[slot.sequence].requested += take;
    }
    if (remaining > 0) overflow += remaining;
    byEntry[entry.id] = pieces;
  }
  return { byPart, byEntry, overflow };
};

const partApprovalPhase = (installment, phaseCount) => {
  const gate = Math.max(1, Number(installment?.dueAfterCompletedPhases) || 0);
  return phaseCount > 0 ? Math.min(gate, phaseCount) : gate;
};

/**
 * Round 7 (S2): what each part of the work plan is worth (the "Worth" on the PM's Work plan): the computed
 * payment plan's installments (resolveProjectPaymentPlan, the amounts the payment tracker shows, client price
 * before GST), each on the part whose approval makes it payable to the expert (partApprovalPhase above: a
 * payment due after part N is part N's, the payment before the work starts is part 1's). The parts add up to
 * the project price. → [{ amount, percentage }] one per part, or null when the plan has no installments
 * (no accepted expert or price yet, an internal or staff-assigned project): the amount is unknown then.
 */
export const partAmountsFromPlan = (plan, partCount) => {
  const count = Math.max(0, Math.floor(Number(partCount) || 0));
  const installments = Array.isArray(plan?.installments) ? plan.installments : [];
  if (!count || !installments.length) return null;
  const parts = Array.from({ length: count }, () => ({ amount: 0, percentage: 0 }));
  for (const installment of installments) {
    const part = parts[partApprovalPhase(installment, count) - 1];
    part.amount += Math.max(0, Math.round(Number(installment?.amount) || 0));
    part.percentage += Math.max(0, Number(installment?.percentage) || 0);
  }
  return parts;
};

// A copy that resolveProjectPaymentPlan computes real installments for (a staff-assigned "bypassed"
// project is treated as fully paid by the client, since its installments are not tracked).
const planFor = (project) => {
  const plan = resolveProjectPaymentPlan(project);
  if (!plan?.isSubadminBypassed) return { plan, bypassed: false };
  const proposals = Array.isArray(project?.proposals)
    ? project.proposals.map((proposal) => ({ ...proposal, coverLetter: String(proposal?.coverLetter || "").replace(/subadmin/gi, "") }))
    : project?.proposals;
  const copy = { ...project, proposals, paymentStatus: null, isSubAdminAssignment: false };
  const base = resolveProjectPaymentPlan(copy);
  if (!base) return { plan: null, bypassed: true };
  return { plan: resolveProjectPaymentPlan({ ...copy, spent: base.totalAmount }), bypassed: true };
};

/**
 * The expert's payout plan for a project. `payoutRequests` (PayoutRequest rows of this expert and
 * project) and `payments` (Payment rows) say what was already asked for or paid out.
 */
export const resolveProjectPayoutPlan = (project, options = {}) => {
  const {
    requireAcceptedProposal = false,
    payoutRequests = [],
    payments = null,
    freelancerId = null,
    approvals = null,
    // When the expert was changed (change the expert): a replaced expert earns only the parts approved
    // on or before `earnedUntil`; the expert who took over earns only parts approved after
    // `earnedAfter` (or with no recorded date). Both null = one expert on the project.
    earnedUntil = null,
    earnedAfter = null,
  } = options || {};
  const acceptedProposal = getAcceptedProposal(project);
  if (!acceptedProposal) {
    if (requireAcceptedProposal) throw new AppError("No accepted proposal found for this project", 400);
    return null;
  }
  // Round 6 (R1): internal project → no payout (before the "bypassed = fully paid" plan below is used).
  if (isInternalPayoutProject(project)) {
    return internalPayoutPlan(project, { acceptedProposal, payoutRequests, payments, freelancerId });
  }
  const { plan, bypassed } = planFor(project);
  if (!plan || !(plan.totalAmount > 0)) {
    if (requireAcceptedProposal) throw new AppError("Invalid project amount for payout", 400);
    return null;
  }

  const expertId = String(freelancerId || acceptedProposal.freelancerId || "");
  const commissionPercent = readProjectCommissionPercent(project);
  const shareOf = (amount) => resolveFreelancerPayFromClientPrice(amount, project);
  const phaseCount = Array.isArray(plan.phases) ? plan.phases.length : 0;
  const isCompletedProject = upper(project?.status) === "COMPLETED";
  const madeBeforePayoutRule = !hasCommissionSnapshot(project); // old projects keep the old rule
  const approvalDates = approvals || collectPhaseApprovalDates(project);
  const phaseName = (number) => plan.phases?.[number - 1]?.name || `Phase ${number}`;

  const until = validDate(earnedUntil);
  const after = validDate(earnedAfter);
  const inWindow = (approvedAt) => {
    const date = validDate(approvedAt);
    if (until) return Boolean(date) && date <= until;
    if (after) return !date || date > after;
    return true;
  };

  const parts = (plan.installments || []).map((installment) => {
    const approvalPhase = partApprovalPhase(installment, phaseCount);
    const reached = madeBeforePayoutRule || isCompletedProject || plan.completedPhaseCount >= approvalPhase;
    const approvedAt = reached ? approvalDates[approvalPhase] || null : null;
    const isApproved = reached && inWindow(approvedAt);
    const isPaidByClient = madeBeforePayoutRule || bypassed || Boolean(installment.isPaid);
    return {
      sequence: installment.sequence,
      key: installment.key,
      label: `Part ${installment.sequence}`,
      planLabel: installment.label,
      percentage: installment.percentage,
      dueAfterCompletedPhases: installment.dueAfterCompletedPhases,
      approvalPhase,
      approvalPhaseName: phaseName(approvalPhase),
      clientAmount: installment.amount,
      amount: shareOf(installment.amount),
      isApproved,
      approvedAt: isApproved ? approvedAt : null,
      // Approved, but before / after this expert's time on the project (the other expert's part).
      isOtherExpertsPart: until ? !isApproved : reached && !isApproved,
      isPaidByClient,
      isEarned: isApproved && isPaidByClient,
    };
  });
  // Rounding: the parts add up to exactly the expert's total share.
  const freelancerTotalShare = shareOf(plan.totalAmount);
  if (parts.length) {
    const others = parts.slice(0, -1).reduce((sum, part) => sum + part.amount, 0);
    parts[parts.length - 1].amount = Math.max(0, freelancerTotalShare - others);
  }

  // Round 4 (F): a monthly project's paid months (ProjectBillingPeriod rows, options.billingPeriods or
  // project.billingPeriods). Each paid month pays the expert their share of it (the commission rule, stored
  // when the month was paid) once the month's work is checked (every part of its AI PM plan approved).
  // One-time projects have no months, so nothing below changes for them.
  const monthRows = Array.isArray(options?.billingPeriods) ? options.billingPeriods : Array.isArray(project?.billingPeriods) ? project.billingPeriods : [];
  const monthParts = monthRows
    .filter((row) => upper(row?.status) === "PAID" && Number(row?.periodNumber) > 1)
    .sort((left, right) => Number(left.periodNumber) - Number(right.periodNumber))
    .map((row) => {
      const number = Number(row.periodNumber);
      const checkedAt = validDate(row.workCheckedAt) || (isCompletedProject && row.aiPlanStartedAt ? validDate(row.paidAt) : null);
      const isApproved = Boolean(checkedAt) && inWindow(checkedAt);
      const clientAmount = normalizeProjectAmount(row.amount);
      return {
        sequence: PERIOD_LINK_BASE + number,
        key: `month_${number}`,
        label: `Month ${number}`,
        planLabel: `Month ${number}`,
        percentage: null,
        dueAfterCompletedPhases: null,
        approvalPhase: null,
        approvalPhaseName: `the work of month ${number}`,
        clientAmount,
        amount: row.expertShare !== null && row.expertShare !== undefined ? normalizeProjectAmount(row.expertShare) : shareOf(clientAmount),
        isApproved,
        approvedAt: isApproved ? checkedAt : null,
        isOtherExpertsPart: until ? !isApproved : Boolean(checkedAt) && !isApproved,
        isPaidByClient: true,
        isEarned: isApproved,
        isMonth: true,
        periodNumber: number,
      };
    });
  parts.push(...monthParts);
  const monthsShare = monthParts.reduce((sum, part) => sum + part.amount, 0);
  const monthsClient = monthParts.reduce((sum, part) => sum + part.clientAmount, 0);

  // Round 5 (P5): paid extra work the client added through the AI PM (project_payment_links rows with installment
  // 2001 to 2999, options.extraWork or project.extraWork). Each pays the expert their share of it (notes.expertShare:
  // the commission rule when it was paid) once the client approved the extra part (notes.workCheckedAt). Projects
  // without extra work have none, so nothing below changes for them.
  const extraRows = Array.isArray(options?.extraWork) ? options.extraWork : Array.isArray(project?.extraWork) ? project.extraWork : [];
  const extraNotes = (row) => (row?.notes && typeof row.notes === "object" && !Array.isArray(row.notes) ? row.notes : {});
  const extraParts = extraRows
    .filter((row) => upper(row?.status) === "PAID" && Number(row?.installment) > EXTRA_LINK_BASE && Number(row?.installment) < EXTRA_LINK_BASE + 1000 && extraNotes(row).recordState === "recorded")
    .sort((left, right) => Number(left.installment) - Number(right.installment))
    .map((row) => {
      const notes = extraNotes(row);
      const number = Number(row.installment) - EXTRA_LINK_BASE;
      const work = String(row.label || "").replace(/^\s*extra:\s*/i, "").trim() || `extra work ${number}`;
      const checkedAt = validDate(notes.workCheckedAt) || (isCompletedProject ? validDate(row.paidAt) : null);
      const isApproved = Boolean(checkedAt) && inWindow(checkedAt);
      const clientAmount = normalizeProjectAmount(row.baseAmount);
      return {
        sequence: Number(row.installment),
        key: `extra_${number}`,
        label: `Extra ${number}`,
        planLabel: `Extra: ${work}`,
        percentage: null,
        dueAfterCompletedPhases: null,
        approvalPhase: null,
        approvalPhaseName: `the extra work ${work}`,
        clientAmount,
        amount: notes.expertShare !== null && notes.expertShare !== undefined ? normalizeProjectAmount(notes.expertShare) : shareOf(clientAmount),
        isApproved,
        approvedAt: isApproved ? checkedAt : null,
        isOtherExpertsPart: until ? !isApproved : Boolean(checkedAt) && !isApproved,
        isPaidByClient: true,
        isEarned: isApproved,
        isExtra: true,
        extraNumber: number,
      };
    });
  parts.push(...extraParts);
  const extrasShare = extraParts.reduce((sum, part) => sum + part.amount, 0);
  const extrasClient = extraParts.reduce((sum, part) => sum + part.clientAmount, 0);
  const totalShare = freelancerTotalShare + monthsShare + extrasShare;
  const baseValue = plan.totalAmount + monthsClient + extrasClient;

  // What was already asked for / paid out on this project, oldest first.
  const entries = [];
  for (const request of Array.isArray(payoutRequests) ? payoutRequests : []) {
    if (!ACTIVE_REQUEST_SET.has(upper(request?.status))) continue;
    if (expertId && request?.freelancerId && String(request.freelancerId) !== expertId) continue;
    entries.push({
      id: `request:${request.id}`,
      requestId: request.id,
      amount: normalizeProjectAmount(request.amount),
      createdAt: request.createdAt,
      paid: upper(request.status) === "PAID",
    });
  }
  for (const payment of Array.isArray(payments) ? payments : Array.isArray(project?.payments) ? project.payments : []) {
    if (!ACTIVE_PAYMENT_STATUSES.has(upper(payment?.status))) continue;
    if (PAYOUT_REQUEST_PAYMENT_NOTE.test(String(payment?.description || ""))) continue;
    if (expertId && String(payment?.freelancerId || "") !== expertId) continue;
    entries.push({
      id: `payment:${payment.id}`,
      paymentId: payment.id,
      amount: normalizeProjectAmount(payment.freelancerAmount),
      createdAt: payment.paidAt || payment.createdAt,
      paid: upper(payment.status) === "COMPLETED",
    });
  }
  // Only this expert's parts take this expert's requests (after a change of expert, the earlier parts
  // belong to the other expert).
  const { byPart, byEntry, overflow } = allocatePayoutRequests(
    parts.filter((part) => !part.isOtherExpertsPart),
    entries,
  );

  for (const part of parts) {
    const { requested = 0, paidOut = 0 } = byPart[part.sequence] || {};
    part.requestedAmount = requested;
    part.paidOutAmount = paidOut;
    part.payableAmount = part.isEarned ? Math.max(0, part.amount - requested - paidOut) : 0;
    part.status =
      part.amount > 0 && paidOut >= part.amount
        ? PAYOUT_PART_STATUS.PAID
        : part.amount > 0 && requested + paidOut >= part.amount
          ? PAYOUT_PART_STATUS.REQUESTED
          : part.isEarned
            ? PAYOUT_PART_STATUS.PAYABLE
            : part.isOtherExpertsPart
              ? PAYOUT_PART_STATUS.OTHER_EXPERT
            : part.isApproved
              ? PAYOUT_PART_STATUS.WAITING_CLIENT_PAYMENT
              : PAYOUT_PART_STATUS.WAITING_APPROVAL;
  }

  const ownShareAmount = parts.filter((part) => !part.isOtherExpertsPart).reduce((sum, part) => sum + part.amount, 0);
  const earnedAmount = parts.filter((part) => part.isEarned).reduce((sum, part) => sum + part.amount, 0);
  const committedAmount = entries.reduce((sum, entry) => sum + entry.amount, 0);
  const paidOutAmount = entries.filter((entry) => entry.paid).reduce((sum, entry) => sum + entry.amount, 0);
  const availableAmount = Math.max(0, earnedAmount - committedAmount);
  const clientPaidAmount = (bypassed ? plan.totalAmount : Math.min(normalizeProjectAmount(project?.spent || 0), plan.totalAmount)) + monthsClient + extrasClient;

  return {
    projectId: project?.id || null,
    freelancerId: expertId || null,
    commissionPercent,
    projectBaseValue: baseValue,
    platformShare: Math.max(0, baseValue - totalShare),
    freelancerTotalShare: totalShare,
    ownShareAmount,
    totalAmount: totalShare,
    clientPaidAmount,
    earnedAmount,
    committedAmount,
    paidOutAmount,
    availableAmount,
    overflowAmount: overflow,
    remainingAmount: Math.max(0, ownShareAmount - committedAmount),
    completedPhaseCount: plan.completedPhaseCount,
    phases: plan.phases,
    parts,
    payouts: parts,
    allocations: byEntry,
    nextPayablePart: parts.find((part) => part.payableAmount > 0) || null,
    isFullyPaidOut: totalShare > 0 && paidOutAmount >= totalShare,
    acceptedProposalId: acceptedProposal.id,
    acceptedProposalAmount: plan.totalAmount,
  };
};

/**
 * Round 6 (R1): the payout plan of an internal project: nothing to earn, request or pay. What was already
 * requested or paid out on it (before this rule) is still counted, so the numbers stay true; none of it is
 * matched to a part (there are none).
 */
const internalPayoutPlan = (project, { acceptedProposal, payoutRequests = [], payments = null, freelancerId = null } = {}) => {
  const expertId = String(freelancerId || acceptedProposal?.freelancerId || "");
  let committedAmount = 0;
  let paidOutAmount = 0;
  for (const request of Array.isArray(payoutRequests) ? payoutRequests : []) {
    if (!ACTIVE_REQUEST_SET.has(upper(request?.status))) continue;
    if (expertId && request?.freelancerId && String(request.freelancerId) !== expertId) continue;
    const amount = normalizeProjectAmount(request.amount);
    committedAmount += amount;
    if (upper(request.status) === "PAID") paidOutAmount += amount;
  }
  for (const payment of Array.isArray(payments) ? payments : Array.isArray(project?.payments) ? project.payments : []) {
    if (!ACTIVE_PAYMENT_STATUSES.has(upper(payment?.status))) continue;
    if (PAYOUT_REQUEST_PAYMENT_NOTE.test(String(payment?.description || ""))) continue;
    if (expertId && String(payment?.freelancerId || "") !== expertId) continue;
    const amount = normalizeProjectAmount(payment.freelancerAmount);
    committedAmount += amount;
    if (upper(payment.status) === "COMPLETED") paidOutAmount += amount;
  }
  let phases = [];
  let completedPhaseCount = 0;
  try {
    const plan = resolveProjectPaymentPlan(project);
    phases = Array.isArray(plan?.phases) ? plan.phases : [];
    completedPhaseCount = Number(plan?.completedPhaseCount) || 0;
  } catch {
    // the phases are only shown; no money depends on them here
  }
  return {
    projectId: project?.id || null,
    freelancerId: expertId || null,
    commissionPercent: readProjectCommissionPercent(project),
    projectBaseValue: 0,
    platformShare: 0,
    freelancerTotalShare: 0,
    ownShareAmount: 0,
    totalAmount: 0,
    clientPaidAmount: 0,
    earnedAmount: 0,
    committedAmount,
    paidOutAmount,
    availableAmount: 0,
    overflowAmount: committedAmount,
    remainingAmount: 0,
    completedPhaseCount,
    phases,
    parts: [],
    payouts: [],
    allocations: {},
    nextPayablePart: null,
    isFullyPaidOut: false,
    acceptedProposalId: acceptedProposal?.id || null,
    acceptedProposalAmount: 0,
    isInternal: true,
    noPayoutReason: INTERNAL_PROJECT_PAYOUT_NOTE,
  };
};

const formatDay = (date) => {
  const value = validDate(date);
  return value ? value.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }) : null;
};

/** One plain line per part, e.g. "Part 2 approved on 3 Jan: ₹4,000 payable". */
export const describePayoutPart = (part) => {
  if (!part) return "";
  const money = (value) => `₹${Math.round(Number(value) || 0).toLocaleString("en-IN")}`;
  const approved = part.approvedAt ? `approved on ${formatDay(part.approvedAt)}` : "approved";
  switch (part.status) {
    case PAYOUT_PART_STATUS.PAID:
      return `${part.label} ${approved}: ${money(part.amount)} paid to you`;
    case PAYOUT_PART_STATUS.REQUESTED:
      return `${part.label} ${approved}: ${money(part.amount)} requested`;
    case PAYOUT_PART_STATUS.PAYABLE:
      return `${part.label} ${approved}: ${money(part.payableAmount)} payable`;
    case PAYOUT_PART_STATUS.OTHER_EXPERT:
      return `${part.label}: done by the other expert on this project`;
    case PAYOUT_PART_STATUS.WAITING_CLIENT_PAYMENT:
      return `${part.label} ${approved}: ${money(part.amount)} payable once the client pays this part`;
    default:
      return `${part.label}: ${money(part.amount)} payable when ${part.approvalPhaseName || `phase ${part.approvalPhase}`} is approved`;
  }
};

/** The payout plan without the client's amounts or the commission (what the expert may see). */
export const presentPayoutPlanForFreelancer = (plan) => {
  if (!plan) return null;
  return {
    projectId: plan.projectId,
    freelancerTotalShare: plan.ownShareAmount ?? plan.freelancerTotalShare,
    totalAmount: plan.ownShareAmount ?? plan.freelancerTotalShare,
    earnedAmount: plan.earnedAmount,
    committedAmount: plan.committedAmount,
    paidOutAmount: plan.paidOutAmount,
    availableAmount: plan.availableAmount,
    remainingAmount: plan.remainingAmount,
    completedPhaseCount: plan.completedPhaseCount,
    isFullyPaidOut: plan.isFullyPaidOut,
    // round 6 (R1): an internal project says why there is no payout (only on those, normal plans are unchanged)
    ...(plan.isInternal ? { isInternal: true, noPayoutReason: plan.noPayoutReason || INTERNAL_PROJECT_PAYOUT_NOTE } : {}),
    parts: plan.parts.map((part) => ({
      sequence: part.sequence,
      label: part.label,
      percentage: part.percentage,
      approvalPhase: part.approvalPhase,
      approvalPhaseName: part.approvalPhaseName,
      amount: part.amount,
      isApproved: part.isApproved,
      approvedAt: part.approvedAt,
      isPaidByClient: part.isPaidByClient,
      requestedAmount: part.requestedAmount,
      paidOutAmount: part.paidOutAmount,
      payableAmount: part.payableAmount,
      status: part.status,
      summary: describePayoutPart(part),
    })),
  };
};

export const attachProjectPayoutPlan = (project, options = {}) => ({
  ...project,
  payoutPlan: resolveProjectPayoutPlan(project, options),
});
