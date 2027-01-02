// Round 7 (lead): a project manager sees an AI project only when they are the project's manager (like every other
// PM page); the AI PM's humanPmId counts only while the project has no manager.
import test from "node:test";
import assert from "node:assert/strict";
import { pmManagesProject, pmVisibleAiProjectsWhere } from "../pm-access.js";

test("the project's manager sees it; a PM moved off it does not, even if still the AI's PM", () => {
  assert.equal(pmManagesProject("pm_a", { managerId: "pm_a", humanPmId: "pm_a" }), true);
  assert.equal(pmManagesProject("pm_a", { managerId: "pm_a", humanPmId: "admin_1" }), true);
  assert.equal(pmManagesProject("pm_old", { managerId: "pm_new", humanPmId: "pm_old" }), false, "stale humanPmId after a reassignment");
  assert.equal(pmManagesProject("pm_a", { managerId: null, humanPmId: "pm_a" }), true, "no manager yet: the AI's PM");
  assert.equal(pmManagesProject("pm_a", { managerId: null, humanPmId: null }), false);
  assert.equal(pmManagesProject("", { managerId: null, humanPmId: null }), false);
});

test("the list filter uses the same rule", () => {
  assert.deepEqual(pmVisibleAiProjectsWhere("pm_a"), {
    OR: [{ project: { managerId: "pm_a" } }, { AND: [{ humanPmId: "pm_a" }, { project: { managerId: null } }] }],
  });
});
