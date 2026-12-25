import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  canRecordPaymentWithoutRazorpay,
  resolveInstallmentPaymentUpdate,
} from "../manual-payment.js";
import { resolveProjectPaymentPlan } from "../project-payment-plan.js";

describe("who can mark a payment received without Razorpay", () => {
  it("subadmins and admins can", () => {
    assert.equal(canRecordPaymentWithoutRazorpay({ role: "SUBADMIN" }), true);
    assert.equal(canRecordPaymentWithoutRazorpay({ role: "subadmin" }), true);
    assert.equal(canRecordPaymentWithoutRazorpay({ role: "ADMIN" }), true);
    assert.equal(canRecordPaymentWithoutRazorpay({ role: "CLIENT", roles: ["CLIENT", "SUBADMIN"] }), true);
  });

  it("clients, freelancers and project managers cannot", () => {
    assert.equal(canRecordPaymentWithoutRazorpay({ role: "CLIENT" }), false);
    assert.equal(canRecordPaymentWithoutRazorpay({ role: "FREELANCER", roles: ["FREELANCER"] }), false);
    assert.equal(canRecordPaymentWithoutRazorpay({ role: "PROJECT_MANAGER" }), false);
    assert.equal(canRecordPaymentWithoutRazorpay(null), false);
    assert.equal(canRecordPaymentWithoutRazorpay({}), false);
  });
});

describe("recording the due installment", () => {
  it("first installment: spent grows by it and the project starts", () => {
    const project = { status: "AWAITING_PAYMENT" };
    const update = resolveInstallmentPaymentUpdate({
      project,
      paymentPlan: { totalAmount: 50000, paidAmount: 0, completedPhaseCount: 0 },
      installment: { sequence: 1, amount: 10000 },
    });
    assert.deepEqual(update, { nextSpentAmount: 10000, nextStatus: "IN_PROGRESS" });
  });

  it("middle installment keeps the status", () => {
    const update = resolveInstallmentPaymentUpdate({
      project: { status: "IN_PROGRESS" },
      paymentPlan: { totalAmount: 50000, paidAmount: 10000, completedPhaseCount: 2 },
      installment: { sequence: 2, amount: 20000 },
    });
    assert.deepEqual(update, { nextSpentAmount: 30000, nextStatus: "IN_PROGRESS" });
  });

  it("last installment completes the project once all phases are done", () => {
    const update = resolveInstallmentPaymentUpdate({
      project: { status: "IN_PROGRESS" },
      paymentPlan: { totalAmount: 50000, paidAmount: 30000, completedPhaseCount: 4 },
      installment: { sequence: 3, amount: 20000 },
    });
    assert.deepEqual(update, { nextSpentAmount: 50000, nextStatus: "COMPLETED" });
  });

  it("never records more than the project total", () => {
    const update = resolveInstallmentPaymentUpdate({
      project: { status: "IN_PROGRESS" },
      paymentPlan: { totalAmount: 50000, paidAmount: 45000, completedPhaseCount: 1 },
      installment: { sequence: 2, amount: 20000 },
    });
    assert.equal(update.nextSpentAmount, 50000);
  });

  it("after recording, the payment plan shows the first installment as paid", () => {
    const project = {
      status: "AWAITING_PAYMENT",
      budget: 50000,
      spent: 0,
      proposals: [{ status: "ACCEPTED", amount: 50000 }],
    };
    const before = resolveProjectPaymentPlan(project, { requireAcceptedProposal: true });
    const installment = before?.nextDueInstallment;
    assert.ok(installment, "a first installment is due");
    assert.equal(installment.sequence, 1);

    const { nextSpentAmount, nextStatus } = resolveInstallmentPaymentUpdate({
      project,
      paymentPlan: before,
      installment,
    });
    const after = resolveProjectPaymentPlan(
      { ...project, spent: nextSpentAmount, status: nextStatus },
      { requireAcceptedProposal: true },
    );
    assert.equal(after.installments[0].isPaid, true);
    assert.equal(after.paidAmount, installment.amount);
    assert.equal(nextStatus, "IN_PROGRESS");
  });
});
