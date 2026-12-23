// Part B: planner.js with a FAKE llm (no network).
import test from "node:test";
import assert from "node:assert/strict";

import { ESSENTIAL_TOPICS, QUESTION_BANK, createPlanner, knownTopics } from "../planner.js";
import { COVERAGE, FORBIDDEN_TOPICS } from "../constants.js";

const quiet = { warn() {}, info() {}, debug() {} };
const fakeLlm = (reply) => {
  const llm = {
    calls: [],
    complete: async (args) => {
      llm.calls.push(args);
      const value = typeof reply === "function" ? reply(llm.calls.length, args) : reply;
      return { content: typeof value === "string" ? value : JSON.stringify(value) };
    },
  };
  return llm;
};
const cafe = (extra = {}) => ({ services: ["website"], business: "restaurant", businessText: "cafe", businessName: "Brew Point", city: "Delhi", asked: [], topics: {}, questionCount: 0, ...extra });

test("AI question for a remaining topic is used, in the lead's words, with tap options", async () => {
  const llm = fakeLlm({ done: false, kind: "question", topic: "goal", text: "What should Brew Point's website do for you most?", options: ["Take orders", "Table bookings", "Show the menu"] });
  const planner = createPlanner({ llm, logger: quiet, model: "planner/model" });
  const r = await planner.next({ brief: cafe(), language: "en" });
  assert.equal(r.done, false);
  assert.equal(r.topic, "goal");
  assert.equal(r.by, "ai");
  assert.equal(r.text, "What should Brew Point's website do for you most?");
  assert.deepEqual(r.options, [{ title: "Take orders" }, { title: "Table bookings" }, { title: "Show the menu" }]);
  assert.equal(llm.calls[0].model, "planner/model");
  assert.ok(llm.calls[0].timeoutMs <= 6000);
});

test("AI recommendation (spec example) keeps items and gets Yes/Something else when options are missing", async () => {
  const llm = fakeLlm({ done: false, kind: "recommendation", topic: "must_haves", text: "For a cafe, the most useful parts are a menu, WhatsApp orders and Google Maps. Shall I include these?", options: [], items: ["menu", "WhatsApp orders", "Google Maps"] });
  const r = await createPlanner({ llm, logger: quiet }).next({ brief: cafe({ asked: ["goal"], topics: { goal: { a: "Take orders" } }, questionCount: 1 }), language: "en" });
  assert.equal(r.kind, "recommendation");
  assert.equal(r.topic, "must_haves");
  assert.deepEqual(r.options, [{ title: "Yes, add these" }, { title: "Something else" }]);
  assert.deepEqual(r.items, ["menu", "WhatsApp orders", "Google Maps"]);
});

test("never a forbidden or already-asked topic: bad AI picks fall back to the bank", async () => {
  const bad = [
    { done: false, kind: "question", topic: "budget", text: "What's your budget?", options: ["10k", "20k"] },
    { done: false, kind: "question", topic: "goal", text: "What should the site do?", options: ["A", "B"] }, // goal already asked
    { done: false, kind: "question", topic: "timeline", text: "When do you need it?", options: ["Soon", "Later"] },
    { done: false, kind: "question", topic: "look", text: "Which look do you like, and what's your budget?", options: ["Modern", "Classic"] }, // allowed topic, forbidden wording
  ];
  for (const reply of bad) {
    const brief = cafe({ asked: ["goal"], topics: { goal: { a: "Take orders" } }, questionCount: 1 });
    const r = await createPlanner({ llm: fakeLlm(reply), logger: quiet }).next({ brief, language: "en" });
    assert.equal(r.done, false);
    assert.ok(!FORBIDDEN_TOPICS.includes(r.topic), r.topic);
    assert.ok(!brief.asked.includes(r.topic), r.topic);
    assert.equal(r.by, "fallback", JSON.stringify(reply));
    assert.doesNotMatch(r.text, /budget|when do you need/i);
  }
});

test("AI wording problems are fed back once; a fixed retry is accepted", async () => {
  const llm = fakeLlm((n, args) =>
    n === 1
      ? { done: false, kind: "question", topic: "look", text: "Which look do you like? Modern or classic?", options: ["Modern", "Classic"] }
      : { done: false, kind: "question", topic: "look", text: "Which look do you like for Brew Point: modern or classic?", options: ["Modern", "Classic"] }
  );
  const r = await createPlanner({ llm, logger: quiet }).next({ brief: cafe({ asked: ["goal", "must_haves"], topics: { goal: { a: "x" }, must_haves: { a: "yes" } }, questionCount: 2 }), language: "en" });
  assert.equal(llm.calls.length, 2);
  assert.match(llm.calls[1].messages.at(-1).content, /fixThese/);
  assert.equal(r.by, "ai");
  assert.equal(r.topic, "look");
});

test("stops at max, stops when essentials are known after min, never asks known details", async () => {
  const planner = createPlanner({ llm: null, logger: quiet });
  assert.deepEqual(await planner.next({ brief: cafe({ questionCount: 5 }), language: "en" }), { done: true });
  assert.deepEqual(await planner.next({ brief: cafe({ questionCount: 3 }), language: "en", maxQuestions: 3 }), { done: true });
  const essentials = ESSENTIAL_TOPICS.website;
  const answered = cafe({ asked: essentials, topics: Object.fromEntries(essentials.map((t) => [t, { a: "x" }])), questionCount: essentials.length });
  assert.deepEqual(await planner.next({ brief: answered, language: "en" }), { done: true });
  // SEO lead who gave link and city: those topics are known, so only main_services is left.
  const seo = { services: ["seo"], websiteUrl: "https://brewpoint.in", city: "Delhi", asked: [], topics: {}, questionCount: 0 };
  assert.ok(knownTopics(seo).has("website_url") && knownTopics(seo).has("area"));
  const r = await planner.next({ brief: seo, language: "en" });
  assert.equal(r.topic, "main_services");
  assert.deepEqual(await planner.next({ brief: { ...seo, asked: ["main_services"], questionCount: 1 }, language: "en" }), { done: true });
  // AI "done" is only accepted once min questions were asked.
  const early = await createPlanner({ llm: fakeLlm({ done: true }), logger: quiet }).next({ brief: cafe(), language: "en" });
  assert.equal(early.done, false);
  const late = await createPlanner({ llm: fakeLlm({ done: true }), logger: quiet }).next({ brief: cafe({ asked: ["goal", "look"], topics: { goal: { a: "x" }, look: { a: "y" } }, questionCount: 2 }), language: "en" });
  assert.deepEqual(late, { done: true });
});

test("no LLM / bad JSON / timeout → fixed bank in the lead's language; unsure lead gets the recommendation", async () => {
  for (const llm of [null, fakeLlm("garbage"), fakeLlm("{\"done\": fal"), { complete: () => new Promise(() => {}) }, { complete: async () => { throw new Error("x"); } }]) {
    const r = await createPlanner({ llm, logger: quiet, timeoutMs: 50 }).next({ brief: cafe(), language: "hinglish" });
    assert.equal(r.done, false);
    assert.equal(r.by, "fallback");
    assert.equal(r.topic, "goal");
    assert.equal(r.text, QUESTION_BANK.goal.hinglish.text);
  }
  const unsure = cafe({ asked: ["goal"], topics: { goal: { a: null, unsure: true } }, questionCount: 1 });
  const r = await createPlanner({ llm: null, logger: quiet }).next({ brief: unsure, language: "hinglish" });
  assert.equal(r.kind, "recommendation");
  assert.equal(r.text, "Cafe ke liye menu, WhatsApp order aur Google Maps sabse kaam ke hain. Add kar doon?");
  const hi = await createPlanner({ llm: null, logger: quiet }).next({ brief: { services: ["app"], questionCount: 0 }, language: "hi" });
  assert.equal(hi.topic, "app_purpose");
  assert.match(hi.text, /[\u0900-\u097F]/);
});

test("every service's coverage works without an LLM and never repeats a topic", async () => {
  const planner = createPlanner({ llm: null, logger: quiet });
  for (const service of Object.keys(COVERAGE)) {
    const brief = { services: [service], asked: [], topics: {}, questionCount: 0 };
    const seen = [];
    for (let i = 0; i < 6; i += 1) {
      const r = await planner.next({ brief, language: "en" });
      if (r.done) break;
      assert.ok(!seen.includes(r.topic), `${service} repeats ${r.topic}`);
      seen.push(r.topic);
      brief.asked.push(r.topic);
      brief.topics[r.topic] = { a: "x" };
      brief.questionCount += 1;
    }
    assert.ok(seen.length <= 5, service);
    assert.ok(seen.length >= Math.min(1, COVERAGE[service].length), service);
  }
});
