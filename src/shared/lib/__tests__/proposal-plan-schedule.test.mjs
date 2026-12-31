// Round 4 (doc 2.3): the plan schedule shown on the client proposal page before hiring.
import test from "node:test";
import assert from "node:assert/strict";

import {
  carryProposalPlan,
  isMonthlyPlan,
  resolvePlanFirstPayment,
  resolvePlanSchedule,
} from "../proposal-plan-schedule.js";

const WEBSITE_PLAN = {
  parts: [
    { percentage: 30, dueAfterCompletedPhases: 0, label: { en: "to start" } },
    { percentage: 30, dueAfterCompletedPhases: 2, label: { en: "after the design is approved" } },
    { percentage: 40, dueAfterCompletedPhases: 4, label: "at handover" },
  ],
  serviceSlug: "website",
};

test("each part of the project's own plan with its amount and 18% GST", () => {
  const schedule = resolvePlanSchedule(50000, { paymentPlan: WEBSITE_PLAN });
  assert.deepEqual(schedule, [
    { sequence: 1, percentage: 30, label: "to start", base: 15000, gst: 2700, total: 17700 },
    { sequence: 2, percentage: 30, label: "after the design is approved", base: 15000, gst: 2700, total: 17700 },
    { sequence: 3, percentage: 40, label: "at handover", base: 20000, gst: 3600, total: 23600 },
  ]);
  assert.equal(resolvePlanFirstPayment(50000, { paymentPlan: WEBSITE_PLAN }), 15000);
});

test("rounding leaves the remainder on the last part, so the parts add up to the price", () => {
  const schedule = resolvePlanSchedule(10001, { paymentPlanSnapshot: { parts: [{ percentage: 33 }, { percentage: 33 }, { percentage: 34 }] } });
  assert.equal(schedule.reduce((sum, part) => sum + part.base, 0), 10001);
  assert.equal(schedule[2].base, 10001 - schedule[0].base - schedule[1].base);
});

test("an older project with no plan copy keeps its old 20/40/40 plan; a v2 project shows none", () => {
  const legacy = resolvePlanSchedule(10000, { paymentPlanVersion: "v1" });
  assert.deepEqual(legacy.map((part) => [part.percentage, part.base]), [[20, 2000], [40, 4000], [40, 4000]]);
  assert.equal(legacy[0].label, "to start");
  assert.deepEqual(resolvePlanSchedule(10000, { paymentPlanVersion: "v2" }), []);
  assert.deepEqual(resolvePlanSchedule(0, { paymentPlan: WEBSITE_PLAN }), []);
});

test("the API's computed installments and a proposal's project are read too", () => {
  const fromInstallments = resolvePlanSchedule(20000, {
    paymentPlan: { installments: [{ sequence: 2, percentage: 50, whenDue: { en: "at handover" } }, { sequence: 1, percentage: 50, whenDue: { en: "to start" } }] },
  });
  assert.deepEqual(fromInstallments.map((part) => part.label), ["to start", "at handover"]);
  const fromProject = resolvePlanSchedule(50000, { id: "p1", project: { paymentPlan: WEBSITE_PLAN } });
  assert.equal(fromProject[0].percentage, 30);
});

test("a mapped proposal carries the project's plan copy, version and monthly billing", () => {
  assert.deepEqual(carryProposalPlan(null), {});
  const carried = carryProposalPlan({ paymentPlan: WEBSITE_PLAN, paymentPlanVersion: "v3" });
  assert.deepEqual(carried, { paymentPlanSnapshot: { parts: WEBSITE_PLAN.parts }, paymentPlanVersion: "v3" });
  assert.equal(resolvePlanFirstPayment(50000, carried), 15000);
  assert.deepEqual(carryProposalPlan({ paymentPlan: JSON.stringify(WEBSITE_PLAN) }).paymentPlanSnapshot.parts.length, 3);
  const monthly = carryProposalPlan({ paymentPlan: { ...WEBSITE_PLAN, billing: { mode: "monthly", linkDaysBefore: 3 } } });
  assert.equal(isMonthlyPlan(monthly), true);
  assert.equal(isMonthlyPlan(carried), false);
  assert.deepEqual(carryProposalPlan({ paymentPlanVersion: "v1" }), { paymentPlanVersion: "v1" });
});
