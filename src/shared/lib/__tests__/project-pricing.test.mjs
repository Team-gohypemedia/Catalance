import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  resolveAdminClientPrice,
  resolveAdminFreelancerPay,
  resolveFreelancerPayForProposal,
  resolveKickoffAmount,
  resolveProposalProjectTotal,
} from "../project-pricing.js";
import {
  isClientHiredUnpaidProject,
  isClientListedProject,
  isClientPaidProject,
} from "../project-lifecycle.js";
import { resolveProposalProjectId } from "../proposal-auto-send.js";

describe("project pricing helpers", () => {
  it("admin sees the client price and half of it as freelancer pay", () => {
    assert.equal(resolveAdminClientPrice({ clientPrice: 100000, budget: 1 }), 100000);
    assert.equal(resolveAdminFreelancerPay({ clientPrice: 100000 }), 50000);
    assert.equal(resolveAdminFreelancerPay({ clientPrice: 100000, freelancerPay: 50000 }), 50000);
    assert.equal(resolveAdminClientPrice({ budget: 40000 }), 40000);
    assert.equal(resolveAdminFreelancerPay({ budget: 40000 }), 20000);
  });

  it("freelancer pay prefers the API value over the legacy share", () => {
    assert.equal(resolveFreelancerPayForProposal({ amount: 50000, freelancerPay: 50000 }, 0.7), 50000);
    assert.equal(resolveFreelancerPayForProposal({ amount: 50000 }, 0.5), 25000);
  });

  it("project total is 2x the quote on quote-priced projects", () => {
    assert.equal(resolveProposalProjectTotal({ amount: 50000, project: { paymentPlanVersion: "v3" } }), 100000);
    assert.equal(resolveProposalProjectTotal({ amount: 50000, project: { paymentPlanVersion: "v1" } }), 50000);
  });

  it("first payment is 20% of the client price", () => {
    assert.equal(resolveKickoffAmount(100000), 20000);
  });
});

describe("client project list", () => {
  it("knows which projects are paid", () => {
    assert.equal(isClientPaidProject({ status: "DRAFT" }), false);
    assert.equal(isClientPaidProject({ status: "OPEN" }), false);
    assert.equal(isClientPaidProject({ status: "AWAITING_PAYMENT", spent: 0 }), false);
    assert.equal(isClientPaidProject({ status: "IN_PROGRESS", spent: 20000 }), true);
    assert.equal(isClientPaidProject({ status: "COMPLETED" }), true);
    assert.equal(isClientPaidProject({ status: "IN_PROGRESS", isSubAdminAssignment: true }), true);
  });

  it("an expert-accepted project awaiting the first payment is a project", () => {
    const hired = {
      status: "AWAITING_PAYMENT",
      spent: 0,
      proposals: [{ status: "REJECTED" }, { status: "ACCEPTED" }],
    };
    assert.equal(isClientHiredUnpaidProject(hired), true);
    assert.equal(isClientListedProject(hired), true);
    assert.equal(isClientListedProject({ status: "AWAITING_PAYMENT", spent: 0 }), true);
  });

  it("proposals still waiting for an expert are not projects", () => {
    assert.equal(isClientListedProject({ status: "DRAFT" }), false);
    assert.equal(isClientListedProject({ status: "OPEN", proposals: [{ status: "PENDING" }] }), false);
    assert.equal(
      isClientListedProject({ status: "AWAITING_PAYMENT", proposals: [{ status: "PENDING" }] }),
      false,
    );
  });

  it("paid projects stay listed and are not 'awaiting payment'", () => {
    const paid = { status: "IN_PROGRESS", spent: 20000, proposals: [{ status: "ACCEPTED" }] };
    assert.equal(isClientListedProject(paid), true);
    assert.equal(isClientHiredUnpaidProject(paid), false);
  });
});

describe("auto-send", () => {
  it("resolves the backing project id of a proposal or draft", () => {
    assert.equal(resolveProposalProjectId({ id: "draft-project:abc" }), "abc");
    assert.equal(resolveProposalProjectId({ id: "x", projectId: "p1" }), "p1");
    assert.equal(resolveProposalProjectId({ id: "local-1" }), null);
  });
});
