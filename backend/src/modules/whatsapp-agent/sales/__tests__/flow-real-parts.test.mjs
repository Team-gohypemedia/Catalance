// Part F with the real A/B parts (pricing, answers, language, validate, understand, planner, checker,
// responder) and no LLM: rules + fixed question bank. Outside services stay fakes.
import test from "node:test";
import assert from "node:assert/strict";

import { createUnderstander } from "../understand.js";
import { createPlanner } from "../planner.js";
import { createReplyChecker } from "../checker.js";
import { createResponder } from "../responder.js";
import { createMemorySettingsStore } from "../settings.js";
import { bodyOf, buttonIds, ctaText, quiet, rowIds, setupSales, startSales } from "./flow-fakes.helper.mjs";

const realBrain = () => {
  const warnings = [];
  const logger = { info() {}, error() {}, warn: (...args) => warnings.push(args.map(String).join(" ")) };
  const settings = createMemorySettingsStore({});
  const checker = createReplyChecker({ llm: null, settings, logger, judge: true });
  return {
    warnings,
    understander: createUnderstander({ llm: null, logger: quiet, timeoutMs: 4000 }),
    planner: createPlanner({ llm: null, logger: quiet, checker, timeoutMs: 4000 }),
    extraDeps: { checker, responder: createResponder({ llm: null, checker, logger: quiet, timeoutMs: 4000 }), logger },
  };
};

test("real brain: a full first message skips hello and business; questions from the bank; real prices; proposal + pay link", async () => {
  const brain = realBrain();
  const s = setupSales({ understander: brain.understander, planner: brain.planner, extraDeps: brain.extraDeps });
  let { out } = await s.say("Need a website for my cafe Brew Point in Delhi");
  assert.equal(out.length, 1);
  assert.match(bodyOf(out[0]), /\?/);
  assert.ok(buttonIds(out[0]).every((id) => id.startsWith("ws_ans:")), "the first AI question, not the hello/business lists");
  let lead = await s.lead();
  assert.deepEqual(lead.brief.services, ["website"]);
  assert.equal(lead.brief.business, "restaurant");
  assert.equal(lead.brief.businessName, "Brew Point");
  assert.equal(lead.stage, "understand");

  // answer every question with its first option until the options come
  for (let i = 0; i < 6 && (await s.lead()).stage === "understand"; i += 1) {
    const last = s.sender.outbox.at(-1);
    const first = buttonIds(last)[0] || rowIds(last)[0];
    assert.ok(first, "each question offers options");
    ({ out } = await s.say("", first));
  }
  lead = await s.lead();
  assert.ok(lead.brief.questionCount >= 2 && lead.brief.questionCount <= 5, `2–5 questions (${lead.brief.questionCount})`);
  assert.ok(!lead.brief.asked.some((topic) => /budget|timeline|tech/.test(topic)));
  // inspiration (fake finder) → style
  assert.deepEqual(buttonIds(out.at(-1)), ["ws_style:1", "ws_style:2", "ws_style:3"]);
  ({ out } = await s.say("", "ws_style:1"));
  assert.match(bodyOf(out[0]), /₹12,000/);
  assert.match(bodyOf(out[0]), /₹23,000/);
  ({ out } = await s.say("", "ws_opt:basic"));
  assert.equal(ctaText(out[1]), "Start for ₹2,832");
  assert.equal((await s.lead()).stage, "proposal");

  // a price question at the proposal stage, a trust question, then the same buttons again
  ({ out } = await s.say("is this a scam?"));
  assert.match(bodyOf(out[0]), /registered company/);
  assert.deepEqual(buttonIds(out.at(-1)), ["ws_talk", "ws_view"]);
  ({ out } = await s.say("I want to talk to a person"));
  assert.match(out[0].message.interactive.action.parameters.url, /^https:\/\/wa\.me\//);
});

test("real brain: gibberish is re-asked, 'kitna lagega' gets the range in Hinglish, Hindi hello", async () => {
  const brain = realBrain();
  const s = setupSales({ understander: brain.understander, planner: brain.planner, extraDeps: brain.extraDeps });
  let { out } = await startSales(s);
  assert.ok(rowIds(out[0]).includes("ws_svc:website"));
  ({ out } = await s.say("asdfgh"));
  assert.ok(rowIds(out[0]).includes("ws_svc:website"));
  ({ out } = await s.say("website banana hai, kitna lagega?"));
  assert.match(bodyOf(out[0]), /₹5,000/);
  assert.equal((await s.lead()).language, "hinglish");

  const t = setupSales({ understander: brain.understander, planner: brain.planner, extraDeps: brain.extraDeps });
  ({ out } = await startSales(t, "नमस्ते"));
  assert.match(bodyOf(out[0]), /[\u0900-\u097F]/);
});

test("real checker: the flow's fixed texts pass the rules (no warnings) on the main path", async () => {
  const brain = realBrain();
  const s = setupSales({ understander: brain.understander, planner: brain.planner, extraDeps: brain.extraDeps });
  await s.say("hi");
  await s.say("", "ws_svc:website");
  await s.say("", "ws_biz:restaurant");
  for (let i = 0; i < 6 && (await s.lead()).stage === "understand"; i += 1) {
    const last = s.sender.outbox.at(-1);
    await s.say("", buttonIds(last)[0] || rowIds(last)[0]);
  }
  await s.say("", "ws_style:1");
  await s.say("", "ws_opt:recommended");
  await s.salesFlow.onPaid({ prepayment: s.payments.rows[0] });
  await s.say("", "ws_experts");
  await s.say("", "ws_top3");
  const flagged = brain.warnings.filter((w) => /checker|broke a rule/.test(w));
  assert.deepEqual(flagged, []);
});
