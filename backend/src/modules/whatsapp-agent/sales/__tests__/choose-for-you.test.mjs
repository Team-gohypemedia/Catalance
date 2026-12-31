// Round 5 (P3, senior's doc item 1): after the first payment the client gets the top expert cards and
// [Let us choose]. AI PM Control → Rules → Starting a project decides what a card shows and after how many
// hours the AI sends the requests itself (0 = only when the client taps). Fakes only: no database, no network.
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
  await s.salesFlow.onPaid({ prepayment: s.payments.rows[0] });
};
const requests = (s) => s.experts.calls.filter(([name]) => name === "sendRequests");
const aiPmRules = (settings) => ({ getAiPmBrain: async () => ({ settings }) });

test("Rules, What an expert card shows: only the chosen details, and no hours line when the AI waits for the tap", async () => {
  const s = setupSales({ extraDeps: aiPmRules({ expertCardFields: ["RATING"], autoChooseHours: 0 }) });
  const before = s.sender.outbox.length;
  await toPaid(s);
  const out = s.sender.outbox.slice(before);
  const cards = out.filter((entry) => buttonIds(entry).some((id) => id.startsWith("ws_req:")));
  assert.equal(cards.length, 3);
  const first = cards[0];
  assert.match(bodyOf(first), /Asha Rao/);
  assert.match(bodyOf(first), /4\.8/);
  assert.ok(!/2 weeks|Cafe site|9 projects/.test(bodyOf(first)), "delivery, past work and projects are off");
  assert.notEqual(first.message?.interactive?.header?.type, "image", "no photo when the photo is off");
  const footer = out.at(-1);
  assert.deepEqual(buttonIds(footer), ["ws_choose", "ws_talk"]);
  assert.ok(!/hours/.test(bodyOf(footer)), "0 hours: no promise to choose by a time");
  const lead = await s.lead();
  assert.ok(lead.brief.autoChoose?.offeredAt, "the offer time is kept even when the AI waits for the tap");
});

test("Rules, What an expert card shows: the photo is the picture when it is on", async () => {
  const s = setupSales({ extraDeps: aiPmRules({ expertCardFields: ["PHOTO", "RATING"], autoChooseHours: 6 }) });
  const before = s.sender.outbox.length;
  await toPaid(s);
  const out = s.sender.outbox.slice(before);
  const first = out.find((entry) => buttonIds(entry).includes("ws_req:fl_1"));
  assert.equal(first.message?.interactive?.header?.type, "image");
  assert.match(bodyOf(out.at(-1)), /6 hours/);
});

test("autoChoose: no choice in time, so the AI sends the requests to the experts shown, once", async () => {
  const s = setupSales();
  await toPaid(s);
  const lead = await s.lead();
  const before = s.sender.outbox.length;
  const result = await s.salesFlow.autoChoose(lead);
  assert.equal(result.done, true);
  assert.equal(result.count, 3);
  const sent = requests(s);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0][1].freelancerIds, ["fl_1", "fl_2", "fl_3"], "the experts the client was shown");
  const out = s.sender.outbox.slice(before);
  assert.equal(out.length, 1);
  assert.match(bodyOf(out[0]), /You haven't picked an expert yet/);
  assert.match(bodyOf(out[0]), /3 experts/);
  assert.deepEqual(buttonIds(out[0]), ["ws_talk"]);
  const after = await s.lead();
  assert.equal(after.brief.autoChoose.how, "after_wait");
  assert.ok(after.brief.autoChoose.doneAt);

  const again = await s.salesFlow.autoChoose(after);
  assert.equal(again.done, false);
  assert.ok(["done_before", "past_step"].includes(again.reason));
  assert.equal(requests(s).length, 1, "never twice");
});

test("autoChoose: never for a chat the team has taken over, after STOP, past this step or when the project is no longer open", async () => {
  {
    const s = setupSales({ extraDeps: { isTakenOver: async () => true } });
    await toPaid(s);
    const result = await s.salesFlow.autoChoose(await s.lead());
    assert.deepEqual([result.done, result.reason], [false, "taken_over"]);
    assert.equal(requests(s).length, 0);
  }
  {
    const s = setupSales();
    await toPaid(s);
    const lead = await s.lead();
    await s.leadStore.update(lead.id, { brief: { ...lead.brief, optOut: { at: new Date(Date.UTC(2026, 11, 23, 7)).toISOString(), source: "test" } } });
    const result = await s.salesFlow.autoChoose(await s.lead());
    assert.deepEqual([result.done, result.reason], [false, "opted_out"]);
    assert.equal(requests(s).length, 0);
  }
  {
    const s = setupSales();
    await toPaid(s);
    await s.say("", "ws_req:fl_2"); // the client chose an expert
    const before = requests(s).length;
    const result = await s.salesFlow.autoChoose(await s.lead());
    assert.deepEqual([result.done, result.reason], [false, "past_step"]);
    assert.equal(requests(s).length, before);
  }
  {
    const s = setupSales();
    await toPaid(s);
    const lead = await s.lead();
    s.platform.projects.get(lead.projectId).status = "IN_PROGRESS"; // an expert is already hired
    const result = await s.salesFlow.autoChoose(lead);
    assert.deepEqual([result.done, result.reason], [false, "project_not_open"]);
    assert.equal(requests(s).length, 0);
    assert.equal((await s.lead()).brief.autoChoose.how, "skipped", "marked, so it is not tried again");
  }
});

test("Let us choose: the tap sends the requests at once", async () => {
  const s = setupSales();
  await toPaid(s);
  const { out } = await s.say("", "ws_choose");
  const sent = requests(s);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0][1].freelancerIds, ["fl_1", "fl_2", "fl_3"]);
  assert.match(out.map(bodyOf).join("\n"), /sent your project to the 3 experts/);
  assert.equal((await s.lead()).brief.autoChoose.how, "client_tap");
  // The timer then has nothing left to do.
  const later = await s.salesFlow.autoChoose(await s.lead());
  assert.equal(later.done, false);
  assert.equal(requests(s).length, 1);
});
