// Round 4 (C2, senior's doc: the order after the payment): payment confirmation → the AI PM's intro and
// document request → [See experts]. The flow waits for waitForAiPmIntro (index.js: the AI PM's start at
// payment) before it offers the experts; without it, one message as before. Fakes only.
import test from "node:test";
import assert from "node:assert/strict";
import { bodyOf, buttonIds, setupSales } from "./flow-fakes.helper.mjs";

const toPaid = async (s) => {
  await s.say("hi");
  await s.say("", "ws_svc:website");
  await s.say("", "ws_biz:restaurant");
  await s.say("", "ws_ans:goal:0");
  await s.say("", "ws_ans:must_haves:0");
  await s.say("", "ws_style:1");
  await s.say("", "ws_opt:basic");
};

test("with the AI PM on: the payment confirmation, then the AI PM intro, then [See experts]", async () => {
  const order = [];
  let s = null;
  const waitForAiPmIntro = async ({ projectId }) => {
    order.push(`ai_pm_intro:${projectId}`);
    s.sender.outbox.push({ message: { type: "text", text: { body: "AI PM: welcome, please send your logo" } } });
  };
  s = setupSales({ extraDeps: { waitForAiPmIntro } });
  await toPaid(s);
  const before = s.sender.outbox.length;
  await s.salesFlow.onPaid({ prepayment: s.payments.rows[0] });
  const out = s.sender.outbox.slice(before);
  assert.equal(out.length, 3);
  assert.match(bodyOf(out[0]), /Payment received/);
  assert.deepEqual(buttonIds(out[0]), [], "no experts button before the AI PM intro");
  assert.match(bodyOf(out[1]), /AI PM: welcome/);
  assert.deepEqual(buttonIds(out[2]), ["ws_experts", "ws_talk"]);
  assert.equal(order.length, 1);
  assert.equal((await s.lead()).stage, "paid");
});

test("a slow or failing AI PM never holds the experts back past the wait", async () => {
  const s = setupSales({ extraDeps: { waitForAiPmIntro: () => new Promise(() => {}), aiPmIntroWaitMs: 20 } });
  await toPaid(s);
  const before = s.sender.outbox.length;
  await s.salesFlow.onPaid({ prepayment: s.payments.rows[0] });
  const out = s.sender.outbox.slice(before);
  assert.deepEqual(buttonIds(out.at(-1)), ["ws_experts", "ws_talk"]);

  const failing = setupSales({ extraDeps: { waitForAiPmIntro: async () => { throw new Error("down"); } } });
  await toPaid(failing);
  const start = failing.sender.outbox.length;
  await failing.salesFlow.onPaid({ prepayment: failing.payments.rows[0] });
  assert.deepEqual(buttonIds(failing.sender.outbox.at(-1)), ["ws_experts", "ws_talk"]);
  assert.equal(failing.sender.outbox.length - start, 2);
});

test("without the AI PM: one message with [See experts] as before", async () => {
  const s = setupSales();
  await toPaid(s);
  const before = s.sender.outbox.length;
  await s.salesFlow.onPaid({ prepayment: s.payments.rows[0] });
  const out = s.sender.outbox.slice(before);
  assert.equal(out.length, 1);
  assert.deepEqual(buttonIds(out[0]), ["ws_experts"]);
});
