// Who does an SOP task when the SOP editor's role is left on "Usual person" (one rule for the project page,
// the AI project manager and the project health). Run from the repo root:
// node --test src/shared/lib/__tests__/sop-task-roles.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { SOP_PHASE_DEFAULT_ROLE, defaultSopTaskRole } from "../sop-task-roles.js";

test("a task with no role is the expert's in every part (as the AI project manager has always sent it)", () => {
  assert.deepEqual(SOP_PHASE_DEFAULT_ROLE, {});
  for (const phase of ["1", 1, "2", "3", "4", " 4 ", "", null, undefined]) assert.equal(defaultSopTaskRole(phase), "FREELANCER", String(phase));
});

test("the default can't be changed by accident at run time", () => {
  assert.ok(Object.isFrozen(SOP_PHASE_DEFAULT_ROLE));
});
