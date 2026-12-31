// What an EXPERT (freelancer) may see of a project: their own pay only, never the client's price.
// "The expert only ever sees their own share, never the client's price. The client never sees the
// expert's share." Used by every project / proposal payload a freelancer gets
// (project-pricing.js presentProjectPricingForViewer, proposal.controller.js, marketplace, payments).
//
//   presentProjectForFreelancer(project, { viewerId, ownProposal? }) → project payload for the expert
//   freelancerPayForProject(project, { viewerId, ownProposal? })     → the expert's pay for it
//   presentPaymentPlanForFreelancer(plan, project)                   → installments as the expert's share
//   stripBudgetText(text)                                            → the text without budget lines
//   stripMoneyKeys(value)                                            → JSON without budget/price keys
//   stripUserSecrets(user)                                           → a user row without password/token fields
//   (round 4) before hire the owner is only the business name: experts/client-label.js
//
// What changes for the expert: `budget` becomes their own pay (`freelancerPay`, flag `freelancerView`);
// `spent`, the client price, the commission, the budget summary and budget lines of the brief are
// removed; the computed payment plan's amounts become their share (flag `amountsAreFreelancerShare`);
// other experts' proposal amounts are 0; payment rows show only their own amount.
// Pure: no database.

import { readProjectCommissionPercent } from "./commission.js";
import { clientBusinessLabel, clientNamesOf, hideClientIdentity, isExpertHiredOnProject, presentOwnerForUnhiredExpert } from "../experts/client-label.js";
import {
  resolveFreelancerPayForProposal,
  resolveFreelancerPayFromClientPrice,
  resolveProposalAmountFromClientPrice,
  usesQuotePricing,
} from "./project-pricing.js";

const toAmount = (value) => {
  if (value === undefined || value === null || value === "") return 0;
  const numeric = typeof value === "number" ? value : Number(String(value).replace(/,/g, "").replace(/[^\d.]/g, ""));
  return Number.isFinite(numeric) ? Math.max(0, Math.round(numeric)) : 0;
};

const upper = (value) => String(value || "").trim().toUpperCase();
const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date);

// Fields of the project payload that are the client's money (or reveal it).
export const CLIENT_MONEY_PROJECT_FIELDS = Object.freeze([
  "spent",
  "clientPrice",
  "platformShare",
  "commissionPercent",
  "paymentPlanSnapshot",
  "budgetSummary",
  "budgetTotal",
  "totalAmount",
  "amount",
  "payoutPlan",
]);

// User row fields that must never leave the server (prisma.js only hides them on top-level user queries).
export const USER_SECRET_FIELDS = Object.freeze([
  "passwordHash",
  "password",
  "resetPasswordToken",
  "resetPasswordExpires",
  "fcmToken",
  "otpCode",
  "otpExpires",
  "githubAccessToken",
]);

/** A user row without password, OTP and token fields (other fields unchanged). */
export const stripUserSecrets = (user) => {
  if (!isPlainObject(user)) return user;
  if (!USER_SECRET_FIELDS.some((field) => field in user)) return user;
  const safe = { ...user };
  for (const field of USER_SECRET_FIELDS) delete safe[field];
  return safe;
};

// ------------------------------------------------------------------ brief text
const MONEY_WORD = "(?:budget|price|pricing|cost|costs|fee|fees)";
// "## Budget" / "### Estimated budget": the heading and its section (until the next heading).
const MONEY_HEADING = new RegExp(`^\\s{0,3}#{1,6}\\s*(?:\\*\\*)?\\s*(?:total\\s+|project\\s+|client\\s+|estimated\\s+|approx(?:imate)?\\s+|expected\\s+)?${MONEY_WORD}\\b`, "i");
// "Budget: ₹20,000", "- **Budget:** INR 20000", "Total cost - 5k", "Budget (approx): 20k", "Budget 20000"
// (not "Budget-friendly design" or "Cost effective"): the money word, then a separator or an amount.
const MONEY_LINE = new RegExp(
  `^\\s*(?:[-*•>]+\\s*)?(?:\\*\\*|__)?\\s*(?:total\\s+|project\\s+|client\\s+|estimated\\s+|approx(?:imate)?\\s+|expected\\s+|your\\s+)?${MONEY_WORD}\\b(?:\\s*\\([^)\\n]{0,20}\\))?(?:\\*\\*|__)?(?:\\s*[:=]|\\s+[-–—]\\s|\\s*(?:inr|rs\\.?)\\s*\\d|\\s*₹|\\s+\\d)`,
  "i",
);
// "- **What is your budget?** ₹20,000" (questionnaire answers)
const MONEY_QUESTION = new RegExp(`^\\s*[-*•]\\s*\\*\\*[^*\\n]*\\b${MONEY_WORD}\\b[^*\\n]*\\*\\*`, "i");
const HEADING = /^\s{0,3}#{1,6}\s/;

/** The brief / description without budget or price lines (and without a "## Budget" section). */
export const stripBudgetText = (text) => {
  if (typeof text !== "string" || !text) return text;
  const lines = text.split(/\r?\n/);
  const kept = [];
  let skippingSection = false;
  for (const line of lines) {
    if (skippingSection) {
      if (HEADING.test(line)) skippingSection = false;
      else continue;
    }
    if (MONEY_HEADING.test(line)) {
      skippingSection = true;
      continue;
    }
    if (MONEY_LINE.test(line) || MONEY_QUESTION.test(line)) continue;
    kept.push(line);
  }
  const out = kept.join(text.includes("\r\n") ? "\r\n" : "\n");
  return out.replace(/(\r?\n){3,}/g, (match) => (match.includes("\r") ? "\r\n\r\n" : "\n\n"));
};

// ------------------------------------------------------------------ JSON (proposalJson, proposal context)
const MONEY_KEY_PART = /budget|price|pricing|commission|payout|spent/;
const MONEY_KEY_EXACT = /^(?:amount|amounts|totalamount|paidamount|cost|costs|fee|fees|quote|platformshare|platformfee|freelancerpay|freelancerquote)$/;
const isMoneyKey = (key) => {
  const normalized = String(key || "").replace(/[^a-z]/gi, "").toLowerCase();
  return MONEY_KEY_PART.test(normalized) || MONEY_KEY_EXACT.test(normalized);
};
const MONEY_LABEL = /\b(?:budget|price|pricing|cost|fee|fees|quote)\b/i;

/** A copy of a JSON value without budget / price keys (and without { label: "Budget", value } entries). */
export const stripMoneyKeys = (value, depth = 0) => {
  if (depth > 8) return value;
  if (Array.isArray(value)) {
    return value
      .filter((entry) => !(isPlainObject(entry) && MONEY_LABEL.test(String(entry.label || entry.key || entry.question || entry.name || ""))))
      .map((entry) => stripMoneyKeys(entry, depth + 1));
  }
  if (typeof value === "string") return depth > 0 ? stripBudgetText(value) : value;
  if (!isPlainObject(value)) return value;
  const out = {};
  for (const [key, entry] of Object.entries(value)) {
    if (isMoneyKey(key) || MONEY_LABEL.test(key)) continue;
    out[key] = stripMoneyKeys(entry, depth + 1);
  }
  return out;
};

// ------------------------------------------------------------------ pay
const findOwnProposal = (project, viewerId, ownProposal) => {
  if (ownProposal && typeof ownProposal === "object") return ownProposal;
  if (!viewerId || !Array.isArray(project?.proposals)) return null;
  const mine = project.proposals.filter((proposal) => String(proposal?.freelancerId || "") === String(viewerId));
  return mine.find((proposal) => upper(proposal?.status) === "ACCEPTED") || mine[0] || null;
};

/**
 * The expert's pay for a project: from their own proposal when they have one, else the offer the
 * project's budget would give them (what an invite would carry).
 */
export const freelancerPayForProject = (project = {}, { viewerId = null, ownProposal = null } = {}) => {
  const own = findOwnProposal(project, viewerId, ownProposal);
  if (own) return resolveFreelancerPayForProposal(project, own);
  const budget = toAmount(project?.budget);
  if (!budget) return 0;
  return usesQuotePricing(project)
    ? resolveProposalAmountFromClientPrice(project, budget)
    : resolveFreelancerPayFromClientPrice(budget, project);
};

// ------------------------------------------------------------------ payment plan
const mapInstallment = (installment, shareOf) => {
  if (!isPlainObject(installment)) return installment ?? null;
  const out = {
    sequence: installment.sequence,
    key: installment.key,
    label: installment.label,
    percentage: installment.percentage,
    dueAfterCompletedPhases: installment.dueAfterCompletedPhases,
    dueLabel: installment.dueLabel,
    status: installment.status,
    isPaid: Boolean(installment.isPaid),
    isDue: Boolean(installment.isDue),
    phaseGateReached: Boolean(installment.phaseGateReached),
    amount: shareOf(installment.amount),
  };
  if (installment.whenDue) out.whenDue = installment.whenDue;
  return out;
};

/**
 * The project's payment plan as the expert may see it. A computed plan (installments) becomes the
 * expert's share of each installment; a stored plan copy keeps only its parts (percent, when due).
 */
export const presentPaymentPlanForFreelancer = (plan, project = {}) => {
  if (!isPlainObject(plan)) return plan ?? null;
  if (plan.amountsAreFreelancerShare) return plan;
  const commissionProject = { commissionPercent: readProjectCommissionPercent(project) };
  const shareOf = (amount) => resolveFreelancerPayFromClientPrice(amount, commissionProject);

  if (!Array.isArray(plan.installments)) {
    if (!Array.isArray(plan.parts)) return null;
    return {
      parts: plan.parts.map((part) => ({
        percentage: part?.percentage,
        dueAfterCompletedPhases: part?.dueAfterCompletedPhases,
        label: part?.label,
      })),
    };
  }

  const installments = plan.installments.map((installment) => mapInstallment(installment, shareOf));
  const total = installments.reduce((sum, installment) => sum + (Number(installment?.amount) || 0), 0);
  const bySequence = (entry) => (entry ? installments.find((item) => item?.sequence === entry.sequence) || null : null);
  return {
    audience: "freelancer",
    amountsAreFreelancerShare: true,
    planSource: plan.planSource,
    planSummary: plan.planSummary ?? null,
    totalAmount: total || shareOf(plan.totalAmount),
    freelancerPay: total || shareOf(plan.totalAmount),
    completedPhaseCount: plan.completedPhaseCount,
    completedPhaseIds: plan.completedPhaseIds,
    phases: plan.phases,
    installments,
    nextDueInstallment: bySequence(plan.nextDueInstallment),
    nextUnpaidInstallment: bySequence(plan.nextUnpaidInstallment),
    isInitialPaymentPending: Boolean(plan.isInitialPaymentPending),
    isFullyPaid: Boolean(plan.isFullyPaid),
    isSubadminBypassed: Boolean(plan.isSubadminBypassed),
    acceptedProposalId: plan.acceptedProposalId ?? null,
  };
};

// ------------------------------------------------------------------ payments (Payment rows)
const presentPaymentForFreelancer = (payment) => {
  if (!isPlainObject(payment)) return payment;
  const own = toAmount(payment.freelancerAmount);
  const out = { ...payment, amount: own, freelancerAmount: own };
  delete out.platformFee;
  return out;
};

// ------------------------------------------------------------------ project
/**
 * A project payload (raw row or API payload) as the expert sees it. `viewerId` is the expert;
 * `ownProposal` their proposal when the project is nested inside it (GET /proposals).
 */
export const presentProjectForFreelancer = (project = null, { viewerId = null, ownProposal = null } = {}) => {
  if (!isPlainObject(project)) return project;
  const pay = freelancerPayForProject(project, { viewerId, ownProposal });
  const next = { ...project };
  for (const field of CLIENT_MONEY_PROJECT_FIELDS) delete next[field];

  next.budget = pay > 0 ? pay : null;
  next.freelancerPay = pay;
  next.freelancerView = true;

  if ("paymentPlan" in project) next.paymentPlan = presentPaymentPlanForFreelancer(project.paymentPlan, project);
  if ("proposalJson" in project && project.proposalJson) next.proposalJson = stripMoneyKeys(project.proposalJson);
  if (typeof project.proposalContent === "string") next.proposalContent = stripBudgetText(project.proposalContent);
  if (typeof project.description === "string") next.description = stripBudgetText(project.description);

  if (Array.isArray(project.proposals)) {
    next.proposals = project.proposals.map((proposal) => {
      if (!isPlainObject(proposal)) return proposal;
      const isOwn = Boolean(viewerId) && String(proposal.freelancerId || "") === String(viewerId);
      const safe = { ...proposal, freelancer: stripUserSecrets(proposal.freelancer) };
      if (typeof safe.coverLetter === "string") safe.coverLetter = stripBudgetText(safe.coverLetter);
      delete safe.clientPrice;
      delete safe.freelancerQuote;
      if (isOwn) {
        const ownPay = resolveFreelancerPayForProposal(project, proposal);
        return { ...safe, amount: ownPay, freelancerPay: ownPay };
      }
      delete safe.freelancerPay;
      return { ...safe, amount: 0 };
    });
  }

  if (Array.isArray(project.payments)) {
    next.payments = project.payments
      .filter((payment) => !viewerId || String(payment?.freelancerId || "") === String(viewerId))
      .map(presentPaymentForFreelancer);
  }

  // Round 4 privacy: until the expert is hired they see only the client's business name (fallback:
  // business type + service), never the client's name, email or phone (experts/client-label.js).
  const hired = isExpertHiredOnProject(project, { viewerId, ownProposal });
  if ("owner" in project) next.owner = hired ? stripUserSecrets(project.owner) : presentOwnerForUnhiredExpert(project.owner, project);
  if (!hired) {
    const hide = { names: clientNamesOf(project), label: clientBusinessLabel(project) };
    if ("clientName" in project) next.clientName = hide.label;
    for (const field of ["title", "description", "proposalContent", "projectOverview"]) {
      if (typeof next[field] === "string") next[field] = hideClientIdentity(next[field], hide);
    }
    if (next.proposalJson && typeof next.proposalJson === "object") next.proposalJson = hideClientIdentity(next.proposalJson, hide);
  }
  if ("manager" in project) next.manager = stripUserSecrets(project.manager);
  return next;
};

/** A Payment row as its expert sees it: only their own amount, no platform fee. */
export { presentPaymentForFreelancer };
