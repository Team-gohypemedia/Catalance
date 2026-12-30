// The client's payment schedule text and "done" checks, from the API installments (old plans and a
// service plan copied onto the project).
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  describeInstallmentSchedule,
  isPaymentPlanSettledAndDone,
  resolveKickoffAmount,
  resolveKickoffPercentage,
} from "../project-pricing.js";

const LEGACY = [
  { sequence: 1, percentage: 20, dueAfterCompletedPhases: 0 },
  { sequence: 2, percentage: 40, dueAfterCompletedPhases: 2 },
  { sequence: 3, percentage: 40, dueAfterCompletedPhases: 4 },
];
const WEBSITE = [
  { sequence: 1, percentage: 20, dueAfterCompletedPhases: 0, whenDue: { en: "to start" } },
  { sequence: 2, percentage: 40, dueAfterCompletedPhases: 2, whenDue: { en: "after the design is approved" } },
  { sequence: 3, percentage: 40, dueAfterCompletedPhases: 3, whenDue: { en: "before going live" } },
];
const phases = (done) => [1, 2, 3, 4].map((id) => ({ id: String(id), isComplete: id <= done }));

describe("payment schedule helpers", () => {
  it("an old-plan project reads exactly as before", () => {
    assert.equal(describeInstallmentSchedule(LEGACY), "20% Advance, 40% after Phase 2, 40% after Phase 4");
  });

  it("a service plan uses its own words", () => {
    assert.equal(describeInstallmentSchedule(WEBSITE), "20% to start, 40% after the design is approved, 40% before going live");
    assert.equal(describeInstallmentSchedule([]), "");
  });

  it("first payment follows the project's plan, else 20%", () => {
    assert.equal(resolveKickoffAmount(100000), 20000);
    assert.equal(resolveKickoffPercentage({ installments: [{ sequence: 1, percentage: 30 }] }), 30);
    assert.equal(resolveKickoffPercentage({ paymentPlan: { installments: [{ sequence: 1, percentage: 25 }] } }), 25);
    assert.equal(resolveKickoffPercentage({ paymentPlanSnapshot: { parts: [{ percentage: 35 }] }, paymentPlan: null }), 35);
    assert.equal(resolveKickoffPercentage({ project: { paymentPlan: { parts: [{ percentage: 50 }, { percentage: 50 }] } } }), 50);
    assert.equal(resolveKickoffPercentage({ amount: 1000 }), 20);
    assert.equal(resolveKickoffAmount(100000, { project: { paymentPlan: { parts: [{ percentage: 30 }] } } }), 30000);
    assert.equal(resolveKickoffAmount(100001, {}), 20000);
  });

  it("fully paid counts as done on old plans; a service plan also needs every phase verified", () => {
    assert.equal(isPaymentPlanSettledAndDone(null), false);
    assert.equal(isPaymentPlanSettledAndDone({ isFullyPaid: false, planSource: "v1" }), false);
    assert.equal(isPaymentPlanSettledAndDone({ isFullyPaid: true }), true);
    assert.equal(isPaymentPlanSettledAndDone({ isFullyPaid: true, planSource: "v3", phases: phases(3) }), true);
    assert.equal(isPaymentPlanSettledAndDone({ isFullyPaid: true, planSource: "service", phases: phases(3) }), false);
    assert.equal(isPaymentPlanSettledAndDone({ isFullyPaid: true, planSource: "service", phases: phases(4) }), true);
  });
});
