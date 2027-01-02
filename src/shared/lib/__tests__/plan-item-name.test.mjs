// Round 7 (S2): a status word never stays on the end of a part or task name. Run from the repo root:
// node --test src/shared/lib/__tests__/plan-item-name.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { cleanPlanItemName } from "../plan-item-name.js";

test("the senior's case: the status glued on the part name is taken off", () => {
  assert.equal(cleanPlanItemName("Creative Brief & Planning In progress"), "Creative Brief & Planning");
  assert.equal(cleanPlanItemName("  Creative Brief &  Planning   In progress "), "Creative Brief & Planning");
  assert.equal(cleanPlanItemName("Creative Brief & Planning In progress ( Phase-1 )"), "Creative Brief & Planning ( Phase-1 )");
  assert.equal(cleanPlanItemName("Creative Brief & Planning In Progress"), "Creative Brief & Planning");
});

test("every status word, in brackets, after a dash or colon, as a badge or as an enum", () => {
  const cases = {
    "Logo design (Pending)": "Logo design",
    "Logo design (in-progress)": "Logo design",
    "Homepage - Completed": "Homepage",
    "Homepage – done": "Homepage",
    "Landing page [Done]": "Landing page",
    "Brand kit: Blocked": "Brand kit",
    "Brand kit | awaiting approval": "Brand kit",
    "Final files Awaiting approval": "Final files",
    "Final files Awaiting Client Approval": "Final files",
    "Menu page IN_PROGRESS": "Menu page",
    "Menu page AWAITING_APPROVAL": "Menu page",
    "Social media calendar Pending": "Social media calendar",
    "Core Execution & 50% Delivery Completed": "Core Execution & 50% Delivery",
    "QA, Handover & Closure Done": "QA, Handover & Closure",
    "Website launch Blocked": "Website launch",
    "Website launch Not started": "Website launch",
    "Photo shoot (on hold)": "Photo shoot",
    "Homepage design In progress (Pending)": "Homepage design",
  };
  for (const [input, expected] of Object.entries(cases)) assert.equal(cleanPlanItemName(input), expected, input);
});

test("real names are kept as written", () => {
  for (const name of [
    "Work in progress review",
    "Review completed designs",
    "Collect pending assets",
    "Mark the task done",
    "Check what is done",
    "Put the campaign on hold",
    "Patent Pending",
    "Get It Done",
    "Keep It Pending",
    "Pending invoices list",
    "Done",
    "In progress",
    "(Pending)",
    "Core Execution & 50% Delivery",
    "QA, Handover & Closure",
    "Onboarding & Requirements ( Phase-1 )",
  ]) {
    assert.equal(cleanPlanItemName(name), name, name);
  }
});

test("not a string: an empty name; numbers stay", () => {
  assert.equal(cleanPlanItemName(null), "");
  assert.equal(cleanPlanItemName(undefined), "");
  assert.equal(cleanPlanItemName({ name: "x" }), "");
  assert.equal(cleanPlanItemName(42), "42");
});
