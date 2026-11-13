import test from "node:test";
import assert from "node:assert/strict";

import {
  AUTO_SEND_TOP_MATCH_LIMIT,
  QUOTE_PRICING_PLAN_VERSION,
  isProjectPaidOrActivated,
  maskProposalForClient,
  presentProjectPricingForViewer,
  resolveClientPriceForProposal,
  resolveFreelancerPayForProposal,
  resolveProposalAmountFromClientPrice,
  selectTopMatchedFreelancerIds,
  toClientPrice,
  toFreelancerQuote,
} from "../project-pricing.js";
import {
  buildDraftProjectDedupWhere,
  resolveClientProjectStatusUpdateError,
} from "../project-lifecycle.js";
import { resolveProjectPaymentPlan } from "../project-payment-plan.js";
import { resolveProjectPayoutPlan } from "../project-payout-plan.js";

const quoteProject = (overrides = {}) => ({
  id: "p1",
  ownerId: "client-1",
  title: "Website build",
  paymentPlanVersion: QUOTE_PRICING_PLAN_VERSION,
  budget: 100000,
  spent: 0,
  status: "AWAITING_PAYMENT",
  verifiedTasks: [],
  proposals: [
    { id: "q1", freelancerId: "fl-1", amount: 50000, status: "ACCEPTED", coverLetter: "Hi" },
    { id: "q2", freelancerId: "fl-2", amount: 40000, status: "REJECTED", coverLetter: "Hi" },
  ],
  ...overrides,
});

test("client price is 2x the quote and freelancer pay is the quote", () => {
  assert.equal(toClientPrice(25000), 50000);
  assert.equal(toFreelancerQuote(50000), 25000);
  const project = quoteProject();
  const accepted = project.proposals[0];
  assert.equal(resolveClientPriceForProposal(project, accepted), 100000);
  assert.equal(resolveFreelancerPayForProposal(project, accepted), 50000);
  assert.equal(resolveProposalAmountFromClientPrice(project, 100000), 50000);
});

test("legacy projects keep their stored amount as the client price", () => {
  const legacy = quoteProject({ paymentPlanVersion: "v1" });
  const accepted = legacy.proposals[0];
  assert.equal(resolveClientPriceForProposal(legacy, accepted), 50000);
  assert.equal(resolveFreelancerPayForProposal(legacy, accepted), 25000);
  assert.equal(resolveProposalAmountFromClientPrice(legacy, 50000), 50000);
});

test("payment plan installments are computed on the client price", () => {
  const plan = resolveProjectPaymentPlan(quoteProject());
  assert.equal(plan.totalAmount, 100000);
  assert.equal(plan.clientPrice, 100000);
  assert.equal(plan.freelancerPayAmount, 50000);
  assert.deepEqual(
    plan.installments.map((installment) => installment.amount),
    [20000, 40000, 40000],
  );
  assert.equal(plan.nextDueInstallment.sequence, 1);
  assert.equal(plan.nextDueInstallment.gstAmount, 3600);
});

test("payout plan gives the freelancer half of the client price (their quote)", () => {
  const payout = resolveProjectPayoutPlan(quoteProject({ spent: 20000 }));
  assert.equal(payout.projectBaseValue, 100000);
  assert.equal(payout.freelancerTotalShare, 50000);
  assert.equal(payout.platformShare, 50000);
});

test("client never sees the freelancer quote", () => {
  const project = quoteProject();
  const masked = maskProposalForClient(project, { ...project.proposals[0], freelancerPay: 50000 });
  assert.equal(masked.amount, 100000);
  assert.equal(masked.clientPrice, 100000);
  assert.equal("freelancerPay" in masked, false);

  const forOwner = presentProjectPricingForViewer(project, { viewerId: "client-1", viewerRole: "CLIENT" });
  assert.deepEqual(forOwner.proposals.map((proposal) => proposal.amount), [100000, 80000]);
  assert.equal(forOwner.budget, 100000);
});

test("freelancer sees their own pay, admin sees both prices", () => {
  const project = quoteProject();
  const forFreelancer = presentProjectPricingForViewer(project, { viewerId: "fl-1", viewerRole: "FREELANCER" });
  assert.equal(forFreelancer.proposals[0].amount, 50000);
  assert.equal(forFreelancer.proposals[0].freelancerPay, 50000);
  assert.equal(forFreelancer.clientPrice, undefined);

  const forAdmin = presentProjectPricingForViewer(project, { viewerRole: "ADMIN" });
  assert.equal(forAdmin.clientPrice, 100000);
  assert.equal(forAdmin.freelancerPay, 50000);
  assert.equal(forAdmin.platformShare, 50000);
  assert.equal(forAdmin.proposals[0].clientPrice, 100000);
  assert.equal(forAdmin.proposals[0].freelancerPay, 50000);
});

test("auto-send picks at most the top 5 new matches in rank order", () => {
  const ranked = ["a", "b", "owner", "c", "d", "e", "f", "g"].map((id) => ({ id }));
  assert.deepEqual(
    selectTopMatchedFreelancerIds(ranked, { ownerId: "owner", limit: 10 }),
    ["a", "b", "c", "d", "e"],
  );
  assert.equal(AUTO_SEND_TOP_MATCH_LIMIT, 5);
  assert.deepEqual(
    selectTopMatchedFreelancerIds(ranked, { excludeIds: ["a", "c"], ownerId: "owner", limit: 2 }),
    ["b", "d"],
  );
  assert.deepEqual(selectTopMatchedFreelancerIds(ranked, { limit: 0 }), []);
  assert.deepEqual(selectTopMatchedFreelancerIds([{ id: "a" }, { id: "a" }], { limit: 5 }), ["a"]);
});

test("only paid projects count as active projects", () => {
  assert.equal(isProjectPaidOrActivated({ status: "IN_PROGRESS", spent: 0 }), false);
  assert.equal(isProjectPaidOrActivated({ status: "AWAITING_PAYMENT", spent: 0 }), false);
  assert.equal(isProjectPaidOrActivated({ status: "IN_PROGRESS", spent: 2000 }), true);
  assert.equal(isProjectPaidOrActivated({ status: "IN_PROGRESS", paymentStatus: "BYPASSED_SUBADMIN" }), true);
});

test("clients cannot start a project without paying", () => {
  const unpaidHired = quoteProject();
  assert.match(
    resolveClientProjectStatusUpdateError({ existing: unpaidHired, nextStatus: "IN_PROGRESS" }),
    /first payment/,
  );
  assert.equal(
    resolveClientProjectStatusUpdateError({ existing: unpaidHired, nextStatus: "IN_PROGRESS", isAdmin: true }),
    null,
  );
  assert.equal(
    resolveClientProjectStatusUpdateError({
      existing: { ...unpaidHired, status: "PAUSED", spent: 20000 },
      nextStatus: "IN_PROGRESS",
    }),
    null,
  );
  assert.match(
    resolveClientProjectStatusUpdateError({
      existing: { status: "OPEN", spent: 0, proposals: [] },
      nextStatus: "AWAITING_PAYMENT",
    }),
    /Hire an expert/,
  );
  assert.equal(
    resolveClientProjectStatusUpdateError({ existing: unpaidHired, nextStatus: "AWAITING_PAYMENT" }),
    null,
  );
  assert.match(
    resolveClientProjectStatusUpdateError({ existing: unpaidHired, nextStatus: "DRAFT" }),
    /no longer/,
  );
});

test("duplicate draft lookup matches the same owner and proposal text only", () => {
  assert.equal(buildDraftProjectDedupWhere({ ownerId: "u1", title: "", description: "x" }), null);
  assert.deepEqual(
    buildDraftProjectDedupWhere({ ownerId: "u1", title: " Site ", description: "Build it " }),
    {
      ownerId: "u1",
      title: " Site ",
      description: "Build it ",
      status: { in: ["DRAFT", "OPEN"] },
      spent: 0,
      proposals: { none: { status: "ACCEPTED" } },
    },
  );
});
