// Round 7 (S2): one AI message to a client read "the creative Brief & Planning In progress for your designs is
// ready". The part's saved name had the status "In progress" stuck on its end. The AI PM now takes such a status
// off where a plan is built (sop-library), where the PM renames a part or task (plan-builder) and where a name is
// put in a message (composer). No database, no network, no AI.
// Run from backend/:  node --test src/modules/ai-pm/__tests__/round7-plan-names.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { createComposer } from "../composer.js";
import { cleanStepTitle, resolveSop } from "../sop-library.js";
import { createPlanStore } from "../plan-builder.js";

const quiet = { info() {}, warn() {}, error() {}, log() {}, debug() {} };
const PROJECT = { title: "Brand designs", serviceKey: "branding" };
const CLIENT = { fullName: "Priya Test" };

test("the approval request names the part without the status word", async () => {
  const composer = createComposer({ logger: quiet });
  const out = await composer.approvalRequest({
    project: PROJECT,
    client: CLIENT,
    item: { name: "Creative Brief & Planning In progress", link: "https://example.com/brief" },
  });
  assert.doesNotMatch(out.body, /in progress/i, out.body);
  assert.match(out.body, /Creative Brief & Planning/, out.body);

  // A whole part with several links: every piece name is cleaned too.
  const many = await composer.approvalRequest({
    project: PROJECT,
    client: CLIENT,
    item: {
      name: "Logo design (Pending)",
      pieces: [
        { name: "Logo concepts - Completed", link: "https://example.com/logo-1" },
        { name: "Colour palette Done", link: "https://example.com/logo-2" },
      ],
    },
  });
  assert.doesNotMatch(many.body, /pending|completed|\bdone\b/i, many.body);
  assert.match(many.body, /Logo concepts/);
  assert.match(many.body, /Colour palette/);
});

test("task lines drop a status word on the end, real titles stay as written", async () => {
  const composer = createComposer({ logger: quiet });
  const out = await composer.dailyTasks({
    project: PROJECT,
    freelancer: { fullName: "Aman Test" },
    tasks: [{ title: "Homepage design In progress" }, { title: "Mark the task done" }, { title: "Work in progress review" }],
  });
  assert.match(out.body, /1\. Homepage design\./, out.body);
  assert.doesNotMatch(out.body, /design In progress/, out.body);
  assert.match(out.body, /2\. Mark the task done\./, out.body);
  assert.match(out.body, /3\. Work in progress review\./, out.body);
});

test("a plan built from a saved work plan keeps no status word in part or task names", () => {
  const customSop = {
    phases: [
      { id: 1, name: "Creative Brief & Planning In progress ( Phase-1 )" },
      { id: 2, name: "Design Execution" },
    ],
    tasks: [
      { id: 1, phase: 1, title: "Collect brand assets (Pending)" },
      { id: 2, phase: 1, title: "Mark the task done" },
      { id: 3, phase: 2, title: "Design logo concepts - Completed" },
    ],
  };
  const sop = resolveSop({ id: "p1", title: "Brand designs", customSop }, []);
  assert.deepEqual(
    sop.phases.map((phase) => phase.name),
    ["Creative Brief & Planning", "Design Execution"],
  );
  const titles = sop.phases.flatMap((phase) => phase.steps || phase.tasks || []).map((step) => step.title);
  assert.ok(titles.includes("Collect brand assets"), titles.join(" | "));
  assert.ok(titles.includes("Mark the task done"), titles.join(" | "));
  assert.ok(titles.includes("Design logo concepts"), titles.join(" | "));
  assert.equal(cleanStepTitle("Website launch Blocked"), "Website launch");
});

test("a PM rename of a part or task keeps no status word on its end", async () => {
  const rows = {
    aiPmPhase: [{ id: "ph1", aiProjectId: "aip1", name: "Old name" }],
    aiPmTask: [{ id: "t1", aiProjectId: "aip1", title: "Old title", status: "TODO" }],
  };
  const model = (list) => ({
    findFirst: async ({ where }) => list.find((row) => row.id === where.id && row.aiProjectId === where.aiProjectId) || null,
    update: async ({ where, data }) => Object.assign(list.find((row) => row.id === where.id), data),
  });
  const tx = { aiPmPhase: model(rows.aiPmPhase), aiPmTask: model(rows.aiPmTask) };
  const prisma = { ...tx, $transaction: async (fn) => fn(tx) };
  const store = createPlanStore({ prisma, now: () => new Date("2027-01-04T04:30:00Z") });

  const phase = await store.applyEdit("aip1", { phaseId: "ph1", patch: { name: "Creative Brief & Planning In progress" } });
  assert.equal(phase.after.name, "Creative Brief & Planning");
  const task = await store.applyEdit("aip1", { taskId: "t1", patch: { title: "Homepage design: Blocked" } });
  assert.equal(task.after.title, "Homepage design");
  const kept = await store.applyEdit("aip1", { taskId: "t1", patch: { title: "Get It Done" } });
  assert.equal(kept.after.title, "Get It Done");
});
