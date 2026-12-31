// Round 6 (R1): an internal project pays no payout. The expert's pages show 0 and "Internal project: no payout".
import test from "node:test";
import assert from "node:assert/strict";
import { buildPayoutRoadmapFromEarnings, describeProjectPayoutParts, isInternalNoPayout } from "../payout-roadmap.js";

const internal = { projectId: "p_team", isInternal: true, noPayoutReason: "Internal project: no payout", freelancerTotalShare: 0, availableAmount: 0, parts: [] };

test("internal project: one no-payout line on the Payments page and one no-payout item on the project page", () => {
  assert.equal(isInternalNoPayout(internal), true);
  assert.equal(isInternalNoPayout({ parts: [] }), false);
  assert.deepEqual(describeProjectPayoutParts(internal), [{ sequence: 0, status: "INTERNAL", summary: "Internal project: no payout", payableAmount: 0 }]);
  const [item, ...rest] = buildPayoutRoadmapFromEarnings(internal);
  assert.equal(rest.length, 0);
  assert.equal(item.amount, 0);
  assert.equal(item.requestAmount, 0);
  assert.equal(item.status, "no_payout");
  assert.equal(item.note, "Internal project: no payout");
});

test("normal projects: unchanged (no parts → null, the page keeps its own view)", () => {
  assert.equal(buildPayoutRoadmapFromEarnings({ parts: [] }), null);
  assert.deepEqual(describeProjectPayoutParts({ parts: [] }), []);
});
