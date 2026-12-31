// Test lab "Run all": the pass / fail checks (brain/lab-checks.js), the service's own version of each
// ready-made script, and the routes. Fakes and the in-memory world only: no database, no AI, no messages.
// Run from backend/: node --test src/modules/ai-pm/__tests__/lab-runall.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { evaluateLabRun, soldTimelineFor } from "../brain/lab-checks.js";
import { runAiPmSimulation, scenarioStepsFor, SIMULATION_SCENARIOS } from "../brain/simulator.js";
import { getDefaultSops } from "../sop-library.js";
import { createAiPmTrainingRouter, LAB_LAST_RUN_KEY } from "../brain/admin-router.js";

const message = (to, kind, body, extra = {}) => ({ to, kind, body, subject: null, status: "SENT", ...extra });
const step = (extra = {}) => ({ messages: [], escalations: [], reads: [], awaiting: [], ...extra });
const run = (steps, extra = {}) => ({ project: { serviceKey: "website" }, warnings: [], plan: { startDate: "2027-01-04T04:30:00Z", endDate: "2027-01-25T12:30:00Z" }, steps, ...extra });
const failed = (result, options) => evaluateLabRun(result, options).filter((check) => !check.passed).map((check) => check.id);
const handlingOf = ({ type }) => (type === "REFUND_REQUEST" ? "manager" : "ai");

test("a clean run passes every check", () => {
  const result = run([
    step({ awaiting: ["Design"], messages: [message("CLIENT", "APPROVAL_REQUEST", "Please approve Design")] }),
    step({ escalations: [{ type: "REFUND_REQUEST", title: "Refund asked" }], messages: [message("PM", "ESCALATION", "Refund asked")] }),
    step({ escalations: [{ type: "FREELANCER_SILENT", title: "Expert quiet" }], messages: [message("CLIENT", "HANDOVER", "All done")] }),
  ]);
  const checks = evaluateLabRun(result, { scenarioId: "final-handover", handlingOf });
  assert.deepEqual(checks.filter((check) => !check.passed), []);
  assert.deepEqual(checks.map((check) => check.id), ["ran", "one_approval_per_part", "handover", "plan_fits", "alerts", "no_round_numbers", "not_asked_twice"]);
});

test("each check fails on its own problem", () => {
  assert.deepEqual(failed(run([], { warnings: ["Step 1: the AI PM reported a problem: boom"] })), ["ran"]);

  const perTask = run([step({ messages: [message("CLIENT", "APPROVAL_REQUEST", "Please check the sitemap")] })]);
  assert.deepEqual(failed(perTask), ["one_approval_per_part"]);
  assert.deepEqual(failed(perTask, { rules: { clientApproves: "per_task" } }), [], "per task mode: not checked");

  const ask = () => step({ awaiting: ["Design"], messages: [message("CLIENT", "APPROVAL_REQUEST", "Please approve Design")] });
  assert.deepEqual(failed(run([ask(), ask()])), ["one_approval_per_part"]);
  assert.deepEqual(failed(run([ask(), step({ reads: [{ type: "CHANGE_REQUEST" }] }), ask()])), [], "asked again after a change");

  assert.deepEqual(failed(run([step()]), { scenarioId: "final-handover" }), ["handover"]);
  assert.deepEqual(failed(run([], { plan: { startDate: "2027-01-04T04:30:00Z", endDate: "2027-01-27T12:30:00Z" } })), ["plan_fits"]);

  const quiet = run([step({ escalations: [{ type: "FREELANCER_SILENT", title: "Expert quiet" }], messages: [message("PM", "ESCALATION", "Expert quiet on the project")] })]);
  assert.deepEqual(failed(quiet, { handlingOf }), ["alerts"]);
  assert.deepEqual(failed(quiet, {}), [], "no table on this server: not checked");

  assert.deepEqual(failed(run([step({ messages: [message("CLIENT", "CHANGE_CONFIRM", "Noted. This is change round 2 of 3.")] })])), ["no_round_numbers"]);

  const input = (body) => step({ messages: [message("CLIENT", "INPUT_REQUEST", body)] });
  assert.deepEqual(failed(run([input("Please send:\n1. Logo\n2. Photos"), input("We still need:\n1. Logo")])), ["not_asked_twice"]);
  assert.deepEqual(failed(run([input("Please send your logo."), input("Please send your logo.")])), ["not_asked_twice"]);
});

test("sold time: website 3 weeks, social media one month", () => {
  assert.equal(soldTimelineFor("website").days, 21);
  assert.equal(soldTimelineFor("social_media").days, 30);
});

test("scripts follow the service: no Website wording elsewhere, the final handover counts the service's parts", () => {
  const seo = getDefaultSops().find((sop) => sop.serviceKey === "seo");
  for (const scenario of SIMULATION_SCENARIOS) {
    const text = scenarioStepsFor(scenario.id, seo).map((item) => item.text || "").join(" ");
    assert.doesNotMatch(text, /sitemap|menu|website|pages/i, scenario.id);
  }
  const small = { serviceKey: "tiny", phases: [{ order: 1, steps: [{ title: "Collect files" }, { title: "Do the work" }] }, { order: 2, steps: [{ title: "Deliver" }] }] };
  const steps = scenarioStepsFor("final-handover", small);
  assert.deepEqual(steps.filter((item) => item.actor === "expert").map((item) => item.text.split("\n").length), [2, 1]);
  assert.match(scenarioStepsFor("client-changes", small).map((item) => item.text || "").join(" "), /"Do the work"/);
  assert.equal(scenarioStepsFor("nothing", small), null);
});

test("a script run for another service returns its steps and the plan", async () => {
  const result = await runAiPmSimulation({ scenarioId: "client-question", serviceKey: "seo", soldTimeline: "6 weeks" });
  assert.equal(result.project.serviceKey, "seo");
  assert.equal(result.script.at(-1).text, "What is included in my project?");
  assert.ok(result.plan.startDate < result.plan.endDate);
});

test("routes: a script run carries checks; the last Run all is saved and read back", async () => {
  const rows = new Map();
  const prisma = {
    whatsAppBotSetting: {
      findUnique: async ({ where }) => rows.get(where.key) || null,
      upsert: async ({ where, create, update }) => rows.set(where.key, rows.has(where.key) ? { ...rows.get(where.key), ...update } : create),
    },
  };
  const calls = [];
  const app = express();
  app.use(
    createAiPmTrainingRouter({
      getStore: async () => null,
      getPrisma: async () => prisma,
      getLlm: async () => null,
      simulate: async (options) => (calls.push(options), { project: { serviceKey: "seo" }, steps: [], warnings: [] }),
      loadHandling: async () => null,
      auth: [(req, _res, next) => ((req.user = { id: "admin1" }), next())],
      logger: { info() {}, warn() {}, error() {} },
    })
  );
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const call = async (method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    return (await res.json()).data;
  };
  try {
    const plain = await call("POST", "/simulate", { steps: [{ action: "start" }] });
    assert.equal(plain.checks, undefined);
    assert.equal(calls[0].scenarioId, undefined);
    const checked = await call("POST", "/simulate", { scenarioId: "first-day", serviceKey: "seo" });
    // round 6 (R2): no fixed "6 weeks" any more; the run sells the project at the service's own price row.
    assert.equal(calls[1].soldTimeline, undefined);
    assert.equal(typeof calls[1].getPriceTable, "function");
    assert.equal(typeof calls[1].getBotTexts, "function");
    assert.ok(checked.checks.length >= 3);

    assert.equal(await call("GET", "/simulate/last"), null);
    await call("PUT", "/simulate/last", { useAi: false, total: 2, junk: 1, results: [{ serviceKey: "seo", scenarioId: "first-day", passed: false, failures: ["x"] }] });
    assert.ok(rows.has(LAB_LAST_RUN_KEY));
    const last = await call("GET", "/simulate/last");
    assert.equal(last.total, 2);
    assert.equal(last.results[0].passed, false);
    assert.equal(last.junk, undefined);
  } finally {
    server.close();
  }
});
