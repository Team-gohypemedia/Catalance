// Round 7 (S2, the senior's live check): every part of the Go hype Media work plan showed "Worth ₹0" while the
// project price was ₹18,000. It was real: the PM page took each part's worth from the SOP phase's `progress`
// (pm.module.controller.js buildMilestonesForProject), and every saved work plan (the AI writer and the PM's
// editor) has progress 0. Now a part's worth comes from the project's payment plan: the installments of
// resolveProjectPaymentPlan (what the payment tracker shows), each on the part whose approval pays it out
// (partAmountsFromPlan, the expert payout rule). Fake data only.
// Run from backend/: node --test src/modules/projects/__tests__/round7-part-worth.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { resolveProjectPaymentPlan } from "../project-payment-plan.js";
import { partAmountsFromPlan, resolveProjectPayoutPlan } from "../project-payout-plan.js";
import { withCommissionSnapshot } from "../commission.js";

// A work plan as the AI writer saves it (ai.service.js normalizeProjectSopJson): 4 parts, progress 0.
const customSop = {
  phases: [
    { id: "1", name: "Creative Brief & Planning ( Phase-1 )", status: "in-progress", progress: 0 },
    { id: "2", name: "First Designs ( Phase-2 )", status: "pending", progress: 0 },
    { id: "3", name: "All Designs ( Phase-3 )", status: "pending", progress: 0 },
    { id: "4", name: "Handover ( Phase-4 )", status: "pending", progress: 0 },
  ],
  tasks: [1, 2, 3, 4].flatMap((phase) => [1, 2, 3, 4].map((n) => ({ id: `p${phase}t${n}`, title: `Part ${phase} step ${n}`, phase: String(phase), status: "pending" }))),
};
const plan2040 = (commission) =>
  withCommissionSnapshot(
    {
      parts: [
        { percentage: 20, dueAfterCompletedPhases: 0, label: { en: "to start" } },
        { percentage: 40, dueAfterCompletedPhases: 2, label: { en: "after the first designs are approved" } },
        { percentage: 40, dueAfterCompletedPhases: 4, label: { en: "at handover" } },
      ],
    },
    commission
  );

// A client project made on the website or sold on WhatsApp (createProject): quote pricing (v3), the service's
// 20 / 40 / 40 plan copied on, the expert's quote ₹9,000 → client price ₹18,000 at the default 50% commission.
const soldProject = (overrides = {}) => ({
  id: "prj_gohype",
  title: "Go hype Media creative design",
  status: "IN_PROGRESS",
  budget: 18000,
  spent: 3600,
  paymentPlanVersion: "v3",
  paymentPlan: plan2040(50),
  customSop,
  verifiedTasks: [],
  completedTasks: [],
  proposals: [{ id: "prop_1", status: "ACCEPTED", amount: 9000, freelancerId: "exp_1", coverLetter: "Happy to help." }],
  ...overrides,
});

const worth = (project) => partAmountsFromPlan(resolveProjectPaymentPlan(project), customSop.phases.length);

test("the bug: the old worth was the SOP phase's progress (always 0)", () => {
  const old = customSop.phases.map((phase) => Math.round((18000 * (phase.progress || 0)) / 100));
  assert.deepEqual(old, [0, 0, 0, 0]);
});

test("a sold project with ₹18,000 and a 20 / 40 / 40 plan: each part's worth, adding up to the price", () => {
  const parts = worth(soldProject());
  assert.deepEqual(parts.map((part) => part.amount), [3600, 7200, 0, 7200]);
  assert.deepEqual(parts.map((part) => part.percentage), [20, 40, 0, 40]);
  assert.equal(parts.reduce((sum, part) => sum + part.amount, 0), 18000);
  // The payment tracker's installments and the expert's payout parts use the same amounts and parts.
  const plan = resolveProjectPaymentPlan(soldProject());
  assert.deepEqual(plan.installments.map((installment) => installment.amount), [3600, 7200, 7200]);
  const payout = resolveProjectPayoutPlan(soldProject());
  assert.deepEqual(payout.parts.map((part) => [part.approvalPhase, part.clientAmount]), [[1, 3600], [2, 7200], [4, 7200]]);
});

test("an older project (plan v1, the price on the accepted proposal) gets the same split", () => {
  const parts = worth(soldProject({ paymentPlanVersion: null, paymentPlan: null, proposals: [{ id: "prop_1", status: "ACCEPTED", amount: 18000, freelancerId: "exp_1" }] }));
  assert.deepEqual(parts.map((part) => part.amount), [3600, 7200, 0, 7200]);
});

test("a plan due after part 3 puts that payment on part 3; a 2-part work plan takes the later payments on its last part", () => {
  const paymentPlan = withCommissionSnapshot(
    { parts: [{ percentage: 30, dueAfterCompletedPhases: 0, label: "to start" }, { percentage: 30, dueAfterCompletedPhases: 2, label: "x" }, { percentage: 40, dueAfterCompletedPhases: 3, label: "y" }] },
    50
  );
  assert.deepEqual(worth(soldProject({ paymentPlan })).map((part) => part.amount), [5400, 5400, 7200, 0]);
  assert.deepEqual(partAmountsFromPlan(resolveProjectPaymentPlan(soldProject({ paymentPlan })), 2).map((part) => part.amount), [5400, 12600]);
});

test("not known: no accepted expert, no price, an internal or staff-assigned project, no parts → null (the page hides Worth)", () => {
  assert.equal(worth(soldProject({ proposals: [] })), null);
  assert.equal(worth(soldProject({ proposals: [{ id: "prop_1", status: "ACCEPTED", amount: 0, freelancerId: "exp_1" }], budget: 0 })), null);
  assert.equal(worth(soldProject({ isInternal: true })), null);
  assert.equal(worth(soldProject({ paymentStatus: "BYPASSED_SUBADMIN" })), null);
  assert.equal(partAmountsFromPlan(resolveProjectPaymentPlan(soldProject()), 0), null);
  assert.equal(partAmountsFromPlan(null, 4), null);
});
