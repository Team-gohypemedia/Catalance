// Round 8 (B4), senior's item 3.8: the GST a project is billed with (0 for a project made for a client
// outside India while "No GST for clients outside India" is on), the proposal page's price words and the
// plan schedule shown before hiring. Every other project stays at 18%, exactly as before.
import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_GST_RATE,
  gstAmountFor,
  gstRateOf,
  isProjectGstExempt,
  readProjectGstRate,
  readProjectGstSnapshot,
  rowGstRate,
  withGstSnapshot,
} from "../project-gst.js";
import { buildClientProposalView, formatClientPriceWithGst } from "../client-proposal-display.js";
import { carryProposalPlan, planGstRate, resolvePlanSchedule } from "../proposal-plan-schedule.js";

const PARTS = [
  { percentage: 30, dueAfterCompletedPhases: 0, label: { en: "to start" } },
  { percentage: 70, dueAfterCompletedPhases: 3, label: { en: "before going live" } },
];
const EXPORT = { rate: 0, reason: "export" };

test("project GST: the decision on the plan copy, the API shapes, and 18% for everything else", () => {
  assert.equal(DEFAULT_GST_RATE, 0.18);
  assert.deepEqual(readProjectGstSnapshot({ paymentPlan: { parts: PARTS, gst: EXPORT } }), EXPORT);
  assert.deepEqual(readProjectGstSnapshot({ paymentPlanSnapshot: { parts: PARTS, gst: EXPORT } }), EXPORT);
  assert.deepEqual(readProjectGstSnapshot({ paymentPlan: { servicePlan: { gst: EXPORT } } }), EXPORT);
  assert.deepEqual(readProjectGstSnapshot({ paymentPlan: { gstExempt: true, gstReason: "export" } }), EXPORT, "the computed plan");
  assert.equal(readProjectGstSnapshot({ paymentPlan: { parts: PARTS } }), null);
  assert.equal(readProjectGstSnapshot({ paymentPlan: { gst: { rate: 2 } } }), null, "a rate above 100% is broken: 18%");
  assert.equal(readProjectGstSnapshot(null), null);

  assert.equal(readProjectGstRate({ paymentPlan: { parts: PARTS, gst: EXPORT } }), 0);
  assert.equal(readProjectGstRate({ paymentPlan: { parts: PARTS } }), 0.18);
  assert.equal(isProjectGstExempt({ paymentPlan: JSON.stringify({ parts: PARTS, gst: EXPORT }) }), true);
  assert.equal(isProjectGstExempt({}), false);

  assert.equal(gstRateOf(0), 0);
  assert.equal(gstRateOf(0.18), 0.18);
  assert.equal(gstRateOf(undefined), 0.18);
  assert.equal(gstRateOf(null), 0.18);
  assert.equal(gstRateOf(-1), 0.18);
  assert.equal(gstRateOf("0"), 0.18, "only a number is a rate");
  assert.equal(gstAmountFor(5000), 900);
  assert.equal(gstAmountFor(5000, 0), 0);
  assert.equal(gstAmountFor(5000, { paymentPlan: { gst: EXPORT } }), 0);

  const plan = withGstSnapshot({ parts: PARTS, commissionPercent: 50 }, { exempt: true, at: "2027-01-02T06:00:00.000Z" });
  assert.deepEqual(plan.gst, { rate: 0, reason: "export", decidedAt: "2027-01-02T06:00:00.000Z" });
  assert.equal(plan.commissionPercent, 50);
  assert.deepEqual(withGstSnapshot(plan, { exempt: false }), { parts: PARTS, commissionPercent: 50 });

  assert.equal(rowGstRate({ amount: 5000, gstAmount: 0 }), 0);
  assert.equal(rowGstRate({ amount: 5000, gstAmount: 900 }), undefined);
});

test("proposal page: 'no GST: export of services' instead of '+ 18% GST' only for an export project", () => {
  assert.equal(formatClientPriceWithGst("₹28,000"), "₹28,000 + 18% GST");
  assert.equal(formatClientPriceWithGst("₹28,000", { noGst: true }), "₹28,000 (no GST: export of services)");
  assert.equal(formatClientPriceWithGst("₹28,000. No GST: export of services.", {}), "₹28,000. No GST: export of services.", "never GST twice");
  assert.equal(formatClientPriceWithGst("Ad spend ₹10,000", { noGst: true }), formatClientPriceWithGst("Ad spend ₹10,000"), "ad spend notes stay");

  const parsed = {
    fields: { budget: "₹28,000" },
    sections: [{ title: "Price", lines: ["₹28,000", "No GST: export of services."], list: [] }],
  };
  const view = buildClientProposalView(parsed);
  assert.equal(view.fields.budget, "₹28,000 (no GST: export of services)", "the bot's note in the price section turns it on");
  assert.equal(view.sections[0].lines[0], "₹28,000 (no GST: export of services)");

  const normal = buildClientProposalView({ fields: { budget: "₹28,000" }, sections: [{ title: "Price", lines: ["₹28,000"], list: [] }] });
  assert.equal(normal.fields.budget, "₹28,000 + 18% GST");
  assert.equal(normal.sections[0].lines[0], "₹28,000 + 18% GST");
  assert.equal(buildClientProposalView({ fields: { budget: "₹28,000" }, sections: [] }, { noGst: true }).fields.budget, "₹28,000 (no GST: export of services)");
});

test("plan schedule before hiring: GST 0 per part for an export project; 18% for every other one", () => {
  const exportProject = { paymentPlan: { parts: PARTS, gst: EXPORT } };
  const carried = carryProposalPlan(exportProject);
  assert.deepEqual(carried.paymentPlanSnapshot.gst, EXPORT, "the mapped proposal keeps the decision");
  assert.equal(planGstRate(carried), 0);
  assert.equal(planGstRate({ project: exportProject }), 0);
  assert.equal(planGstRate({ paymentPlan: { parts: PARTS } }), 0.18);
  assert.equal(planGstRate(null), 0.18);
  assert.deepEqual(
    resolvePlanSchedule(20000, carried).map((part) => [part.base, part.gst, part.total]),
    [[6000, 0, 6000], [14000, 0, 14000]]
  );
  assert.deepEqual(
    resolvePlanSchedule(20000, { paymentPlan: { parts: PARTS } }).map((part) => [part.base, part.gst, part.total]),
    [[6000, 1080, 7080], [14000, 2520, 16520]]
  );
  assert.equal("gst" in carryProposalPlan({ paymentPlan: { parts: PARTS } }).paymentPlanSnapshot, false);
});
