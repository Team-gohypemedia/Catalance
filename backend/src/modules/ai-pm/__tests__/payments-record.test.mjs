// WS-D: services/project-installment-payment.service.js (recordProjectInstallmentPayment), the one place
// a paid installment is recorded. The website verify path must behave exactly like the code it replaced
// (a reference copy of that code is kept below); the AI PM link path loads, checks and records once.
// Fakes only, no database. Run from backend/:
//   node --test src/modules/ai-pm/__tests__/payments-record.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import {
  INSTALLMENT_PAYMENT_ERROR,
  InstallmentPaymentError,
  buildFreelancerPaymentMessage,
  recordProjectInstallmentPayment,
  resolveNextProjectPaymentState,
} from "../../../services/project-installment-payment.service.js";
import { resolveProjectPaymentPlan } from "../../projects/project-payment-plan.js";
import { resolveFreelancerPayFromClientPrice } from "../../projects/project-pricing.js";

// ---------------------------------------------------------------------------------------------
// The success path of verifyUpfrontPayment before WS-D (git HEAD 305c395e, project.controller.js),
// with its imports passed in. Kept verbatim (only the imported functions are parameters).
// ---------------------------------------------------------------------------------------------
const oldWebsiteSuccessPath = async ({ prisma, id, project, paymentPlan, installment, acceptedProposal, razorpayPaymentId, userId, req, gstFor, deps }) => {
  const { syncFreelancerOpenToWorkStatus, sendNotificationToUser, handleProjectPaymentSucceeded } = deps;
  const baseAmount = installment.amount;
  const gstAmount = gstFor(baseAmount);

  const nextSpentAmount = Math.min(paymentPlan.totalAmount, paymentPlan.paidAmount + installment.amount);
  const nextStatus =
    installment.sequence === 1
      ? "IN_PROGRESS"
      : nextSpentAmount >= paymentPlan.totalAmount && paymentPlan.completedPhaseCount >= 4
        ? "COMPLETED"
        : project.status;

  const updatedProjectRecord = await prisma.project.update({
    where: { id },
    data: {
      spent: nextSpentAmount,
      status: nextStatus,
    },
  });

  if (acceptedProposal?.freelancerId) {
    await syncFreelancerOpenToWorkStatus(acceptedProposal.freelancerId).catch(() => null);
  }

  // One intended change (WS-F4): experts only ever see their own pay, also on older projects (the old code
  // showed older projects' experts the client amount), at the project's commission.
  const freelancerShareAmount = resolveFreelancerPayFromClientPrice(baseAmount, project);
  const freelancerPaymentMessage =
    installment.sequence === 1
      ? `The client has paid for "${project.title}". The project is now active. Your share for this phase: ₹${freelancerShareAmount.toLocaleString()}.`
      : `The client has paid the next installment for "${project.title}". Your share for this phase: ₹${freelancerShareAmount.toLocaleString()}.`;

  try {
    await sendNotificationToUser(acceptedProposal.freelancerId, {
      audience: "freelancer",
      type: "payment",
      title: "Client Payment Completed",
      message: freelancerPaymentMessage,
      data: {
        projectId: id,
        paymentId: razorpayPaymentId,
        installmentSequence: installment.sequence,
        freelancerAmount: freelancerShareAmount,
      },
    });
  } catch (notificationError) {
    // (console.error in the original)
  }

  const projectManagerAssignment = await handleProjectPaymentSucceeded({
    projectId: id,
    installmentSequence: installment.sequence,
    paymentId: razorpayPaymentId,
    amount: baseAmount + gstAmount,
    userId,
    req,
  });
  return { nextSpentAmount, nextStatus, updatedProjectRecord, projectManagerAssignment };
};

// ---------------------------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------------------------
const SOP = {
  phases: [1, 2, 3, 4].map((n) => ({ id: String(n), name: `Part ${n}` })),
  tasks: [1, 2, 3, 4].flatMap((p) => [1, 2].map((t) => ({ id: `t${p}${t}`, title: `Task ${p}.${t}`, phase: String(p) }))),
};
const keysOfParts = (count) => SOP.tasks.filter((task) => Number(task.phase) <= count).map((task) => `${task.phase}-${task.id}`);

const makeProject = ({ spent = 10000, verifiedParts = 0, status = "IN_PROGRESS", paymentPlanVersion = "v1", amount = 50000, freelancerId = "fl_1", plan = null } = {}) => ({
  id: "proj_1",
  title: "Bloom Bakery website",
  status,
  spent,
  paymentPlanVersion,
  customSop: SOP,
  verifiedTasks: keysOfParts(verifiedParts),
  ...(plan ? { paymentPlan: plan } : {}),
  proposals: [{ id: "prop_1", status: "ACCEPTED", amount, freelancerId }],
});

/** A fake prisma that logs every call; project rows live in `rows`. */
const makePrisma = (projectRow, { updateManyCount = null } = {}) => {
  const calls = [];
  const rows = projectRow ? [structuredClone(projectRow)] : [];
  const { proposals = [], ...stored } = projectRow || {};
  if (rows[0]) delete rows[0].proposals;
  return {
    calls,
    rows,
    project: {
      findUnique: async ({ where }) => {
        calls.push(["project.findUnique", where]);
        const row = rows.find((item) => item.id === where.id);
        return row ? structuredClone(row) : null;
      },
      update: async ({ where, data }) => {
        calls.push(["project.update", where, data]);
        const row = rows.find((item) => item.id === where.id);
        Object.assign(row, data);
        return structuredClone(row);
      },
      updateMany: async ({ where, data }) => {
        calls.push(["project.updateMany", where, data]);
        const row = rows.find((item) => item.id === where.id && (where.spent === undefined || item.spent === where.spent));
        const count = updateManyCount ?? (row ? 1 : 0);
        if (row && count === 1) Object.assign(row, data);
        return { count };
      },
    },
    proposal: {
      findMany: async ({ where }) => {
        calls.push(["proposal.findMany", where]);
        return stored.id === where.projectId ? proposals.filter((item) => item.status === where.status) : [];
      },
    },
  };
};

const makeDeps = (log, { notifyFails = false, assignment = { manager: { id: "pm_1" } } } = {}) => ({
  notifyUser: async (userId, payload) => {
    log.push(["notifyUser", userId, payload]);
    if (notifyFails) throw new Error("mail down");
  },
  syncOpenToWork: async (freelancerId) => {
    log.push(["syncOpenToWork", freelancerId]);
    return null;
  },
  onPaymentSucceeded: async (payload) => {
    log.push(["onPaymentSucceeded", payload]);
    return assignment;
  },
});

const asOldDeps = (deps) => ({ syncFreelancerOpenToWorkStatus: deps.syncOpenToWork, sendNotificationToUser: deps.notifyUser, handleProjectPaymentSucceeded: deps.onPaymentSucceeded });
const gstFor = (base) => Math.round((Number(base) || 0) * 0.18);

// ---------------------------------------------------------------------------------------------
// Website path: identical to the old code
// ---------------------------------------------------------------------------------------------
const WEBSITE_CASES = [
  { name: "first payment starts the project", project: makeProject({ spent: 0, status: "OPEN" }) },
  { name: "middle payment keeps the status", project: makeProject({ spent: 10000, verifiedParts: 2 }) },
  { name: "last payment after part 4 completes the project", project: makeProject({ spent: 30000, verifiedParts: 4 }) },
  { name: "last payment before part 4 keeps the status", project: makeProject({ spent: 30000, verifiedParts: 3, plan: { parts: [{ percentage: 20, dueAfterCompletedPhases: 0, label: "to start" }, { percentage: 40, dueAfterCompletedPhases: 2, label: "after part 2" }, { percentage: 40, dueAfterCompletedPhases: 3, label: "after part 3" }] } }) },
  { name: "quote priced project: the expert's share only", project: makeProject({ spent: 20000, verifiedParts: 2, paymentPlanVersion: "v3", amount: 50000 }) },
  { name: "notification failure does not stop the payment", project: makeProject({ spent: 10000, verifiedParts: 2 }), notifyFails: true },
];

for (const item of WEBSITE_CASES) {
  test(`website path is identical to the old verify code: ${item.name}`, async () => {
    const plan = resolveProjectPaymentPlan(item.project, { requireAcceptedProposal: true });
    const installment = plan.nextDueInstallment;
    assert.ok(installment, "an installment is due");
    const common = { project: item.project, paymentPlan: plan, installment, acceptedProposal: item.project.proposals[0], razorpayPaymentId: "pay_1", userId: "client_1", req: { ip: "x" } };

    const oldLog = [];
    const oldPrisma = makePrisma(item.project);
    const oldResult = await oldWebsiteSuccessPath({ prisma: oldPrisma, id: item.project.id, gstFor, deps: asOldDeps(makeDeps(oldLog, item)), ...common });

    const newLog = [];
    const newPrisma = makePrisma(item.project);
    const newResult = await recordProjectInstallmentPayment({ prisma: newPrisma, projectId: item.project.id, source: "website", deps: makeDeps(newLog, item), ...common });

    assert.deepEqual(newPrisma.calls, oldPrisma.calls, "the same database writes");
    assert.deepEqual(newLog, oldLog, "the same side effects, in the same order");
    for (const key of ["nextSpentAmount", "nextStatus", "updatedProjectRecord", "projectManagerAssignment"]) assert.deepEqual(newResult[key], oldResult[key], key);
    assert.equal(newResult.baseAmount, installment.amount);
    assert.equal(newResult.gstAmount, gstFor(installment.amount));
    assert.equal(newResult.source, "website");
    assert.ok(!newPrisma.calls.some(([name]) => name === "project.updateMany" || name === "project.findUnique"), "the website path loads nothing again");
  });
}

test("resolveNextProjectPaymentState is the website formula", () => {
  const project = { status: "IN_PROGRESS" };
  assert.deepEqual(resolveNextProjectPaymentState({ project, paymentPlan: { totalAmount: 100, paidAmount: 0, completedPhaseCount: 0 }, installment: { sequence: 1, amount: 20 } }), { nextSpentAmount: 20, nextStatus: "IN_PROGRESS" });
  assert.deepEqual(resolveNextProjectPaymentState({ project, paymentPlan: { totalAmount: 100, paidAmount: 60, completedPhaseCount: 4 }, installment: { sequence: 3, amount: 50 } }), { nextSpentAmount: 100, nextStatus: "COMPLETED" }, "never above the total");
  assert.deepEqual(resolveNextProjectPaymentState({ project, paymentPlan: { totalAmount: 100, paidAmount: 20, completedPhaseCount: 2 }, installment: { sequence: 2, amount: 40 } }), { nextSpentAmount: 60, nextStatus: "IN_PROGRESS" });
  assert.match(buildFreelancerPaymentMessage({ project: { title: "X" }, installment: { sequence: 2 }, freelancerShareAmount: 1000 }), /next installment for "X"/);
});

// ---------------------------------------------------------------------------------------------
// Link path: load, check, record once
// ---------------------------------------------------------------------------------------------
test("link path: loads the project, checks installment and exact amount, writes spent only if unchanged", async () => {
  const project = makeProject({ spent: 10000, verifiedParts: 2 });
  const prisma = makePrisma(project);
  const log = [];
  const result = await recordProjectInstallmentPayment({ prisma, projectId: "proj_1", expectedSequence: 2, amountPaise: 2360000, guardConcurrent: true, razorpayPaymentId: "pay_link", source: "ai_pm_link", deps: makeDeps(log) });
  assert.equal(result.installment.sequence, 2);
  assert.equal(result.nextSpentAmount, 30000);
  assert.equal(result.totalAmount, 23600);
  assert.deepEqual(prisma.calls[0], ["project.findUnique", { id: "proj_1" }]);
  assert.deepEqual(prisma.calls[1], ["proposal.findMany", { projectId: "proj_1", status: "ACCEPTED" }]);
  assert.deepEqual(prisma.calls[2], ["project.updateMany", { id: "proj_1", spent: 10000 }, { spent: 30000, status: "IN_PROGRESS" }]);
  assert.equal(prisma.rows[0].spent, 30000);
  assert.deepEqual(log.map(([name]) => name), ["syncOpenToWork", "notifyUser", "onPaymentSucceeded"]);
  assert.equal(log[2][1].amount, 23600);
  assert.equal(log[2][1].installmentSequence, 2);
});

test("link path refuses: missing project, nothing due, another installment, wrong amount, a concurrent write", async () => {
  const code = (expected) => (error) => error instanceof InstallmentPaymentError && error.code === expected;
  const deps = makeDeps([]);
  await assert.rejects(() => recordProjectInstallmentPayment({ prisma: makePrisma(null), projectId: "nope", deps }), code(INSTALLMENT_PAYMENT_ERROR.NOT_FOUND));
  await assert.rejects(
    () => recordProjectInstallmentPayment({ prisma: makePrisma(makeProject({ spent: 50000, verifiedParts: 4 })), projectId: "proj_1", deps }),
    code(INSTALLMENT_PAYMENT_ERROR.NOT_DUE),
    "fully paid"
  );
  await assert.rejects(
    () => recordProjectInstallmentPayment({ prisma: makePrisma(makeProject({ spent: 10000, verifiedParts: 1 })), projectId: "proj_1", expectedSequence: 2, deps }),
    code(INSTALLMENT_PAYMENT_ERROR.NOT_DUE),
    "part 2 not done: installment 2 is not due"
  );
  await assert.rejects(
    () => recordProjectInstallmentPayment({ prisma: makePrisma(makeProject({ spent: 30000, verifiedParts: 4 })), projectId: "proj_1", expectedSequence: 2, deps }),
    code(INSTALLMENT_PAYMENT_ERROR.WRONG_INSTALLMENT)
  );
  const log = [];
  const prisma = makePrisma(makeProject({ spent: 10000, verifiedParts: 2 }));
  await assert.rejects(
    () => recordProjectInstallmentPayment({ prisma, projectId: "proj_1", expectedSequence: 2, amountPaise: 2000000, guardConcurrent: true, deps: makeDeps(log) }),
    code(INSTALLMENT_PAYMENT_ERROR.AMOUNT_MISMATCH),
    "the base amount without GST is not enough"
  );
  assert.equal(prisma.rows[0].spent, 10000);
  assert.deepEqual(log, [], "nothing happens on a refused payment");

  const raced = makePrisma(makeProject({ spent: 10000, verifiedParts: 2 }), { updateManyCount: 0 });
  const raceLog = [];
  await assert.rejects(
    () => recordProjectInstallmentPayment({ prisma: raced, projectId: "proj_1", expectedSequence: 2, amountPaise: 2360000, guardConcurrent: true, deps: makeDeps(raceLog) }),
    code(INSTALLMENT_PAYMENT_ERROR.ALREADY_RECORDED)
  );
  assert.deepEqual(raceLog, [], "no notification and no hook when another payment won");
});
