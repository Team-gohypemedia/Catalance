import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildPayoutRoadmapFromEarnings,
  describeProjectPayoutParts,
  findProjectEarnings,
} from "../payout-roadmap.js";
import {
  resolveAdminFreelancerPay,
  resolveCommissionPercent,
  resolveFreelancerVisiblePay,
  resolveInstallmentShareForFreelancer,
  resolveProposalProjectTotal,
} from "../project-pricing.js";

const earnings = {
  projects: [
    {
      projectId: "p1",
      freelancerTotalShare: 50000,
      availableAmount: 15000,
      parts: [
        { sequence: 1, label: "Part 1", percentage: 20, approvalPhase: 1, amount: 10000, payableAmount: 0, status: "PAID", summary: "Part 1 approved on 1 Jan: ₹10,000 paid to you" },
        { sequence: 2, label: "Part 2", percentage: 40, approvalPhase: 2, amount: 20000, payableAmount: 15000, status: "PAYABLE", approvedAt: "2027-01-03", summary: "Part 2 approved on 3 Jan: ₹15,000 payable" },
        { sequence: 3, label: "Part 3", percentage: 40, approvalPhase: 4, amount: 20000, payableAmount: 0, status: "WAITING_APPROVAL", summary: "Part 3: ₹20,000 payable when Handover is approved" },
      ],
    },
  ],
};

describe("payout roadmap from the server's parts", () => {
  it("finds the project's entry", () => {
    assert.equal(findProjectEarnings(earnings, "p1").projectId, "p1");
    assert.equal(findProjectEarnings(earnings, "p2"), null);
    assert.equal(findProjectEarnings(null, "p1"), null);
  });

  it("maps parts to roadmap items without halving", () => {
    const roadmap = buildPayoutRoadmapFromEarnings(findProjectEarnings(earnings, "p1"));
    assert.deepEqual(
      roadmap.map((item) => [item.label, item.phaseOrder, item.amount, item.requestAmount, item.status]),
      [
        ["Part 1 (20%)", 1, 10000, 0, "paid"],
        ["Part 2 (40%)", 2, 20000, 15000, "eligible"],
        ["Part 3 (40%)", 4, 20000, 0, "upcoming"],
      ],
    );
    assert.equal(roadmap[1].note, "Part 2 approved on 3 Jan: ₹15,000 payable");
    assert.equal(buildPayoutRoadmapFromEarnings(null), null);
    assert.equal(buildPayoutRoadmapFromEarnings({ parts: [] }), null);
  });

  it("gives plain lines for the Payments page", () => {
    const lines = describeProjectPayoutParts(findProjectEarnings(earnings, "p1"));
    assert.deepEqual(lines.map((line) => line.status), ["PAID", "PAYABLE", "WAITING_APPROVAL"]);
    assert.equal(lines[1].payableAmount, 15000);
  });
});

describe("expert pay helpers", () => {
  it("never halves a payload that is already the expert's pay", () => {
    assert.equal(resolveFreelancerVisiblePay({ project: { freelancerView: true, budget: 50000 } }), 50000);
    assert.equal(resolveFreelancerVisiblePay({ project: { budget: 100000 }, proposal: { freelancerPay: 40000 } }), 40000);
    // An older payload with the client's budget: half, as before.
    assert.equal(resolveFreelancerVisiblePay({ project: { budget: 100000 } }), 50000);
    assert.equal(resolveInstallmentShareForFreelancer({ amountsAreFreelancerShare: true }, 20000), 20000);
    assert.equal(resolveInstallmentShareForFreelancer({}, 20000), 10000);
  });

  it("admin pay follows the project's commission (50% when none)", () => {
    assert.equal(resolveCommissionPercent({}), 50);
    assert.equal(resolveCommissionPercent({ commissionPercent: 40 }), 40);
    assert.equal(resolveCommissionPercent({ commissionPercent: 95 }), 50);
    assert.equal(resolveAdminFreelancerPay({ clientPrice: 100000, commissionPercent: 40 }), 60000);
    assert.equal(resolveAdminFreelancerPay({ clientPrice: 100000 }), 50000);
  });

  it("an expert payload has no client total to compare with", () => {
    assert.equal(resolveProposalProjectTotal({ amount: 50000, project: { freelancerView: true, paymentPlanVersion: "v3" } }), 0);
    assert.equal(resolveProposalProjectTotal({ amount: 50000, project: { paymentPlanVersion: "v3" } }), 100000);
    assert.equal(resolveProposalProjectTotal({ amount: 50000, project: { paymentPlanVersion: "v1" } }), 50000);
  });
});
