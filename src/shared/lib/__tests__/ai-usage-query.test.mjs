import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_AI_USAGE_FILTERS, buildAiUsageQuery, describeAiUsageFilters, filterForBreakdownRow } from "../ai-usage-query.js";

test("only set filters go into the query string", () => {
  assert.equal(buildAiUsageQuery(DEFAULT_AI_USAGE_FILTERS), "days=30");
  assert.equal(
    buildAiUsageQuery({ ...DEFAULT_AI_USAGE_FILTERS, visitorType: "system", status: "error" }, { page: 2 }),
    "days=30&visitorType=system&status=error&page=2",
  );
});

test("picked dates replace the days preset", () => {
  assert.equal(buildAiUsageQuery({ ...DEFAULT_AI_USAGE_FILTERS, from: "2026-12-01", to: "2026-12-05" }), "from=2026-12-01&to=2026-12-05");
});

test("badges and row clicks", () => {
  const badges = describeAiUsageFilters(
    { ...DEFAULT_AI_USAGE_FILTERS, featureKey: "ai_pm" },
    { features: [{ value: "ai_pm", label: "AI Project Manager" }] },
  );
  assert.deepEqual(badges, ["Last 30 days", "Feature: AI Project Manager"]);
  assert.deepEqual(filterForBreakdownRow("project", "p1"), { projectId: "p1" });
  assert.equal(filterForBreakdownRow("project", ""), null);
});
