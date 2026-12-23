// Part B: understand.js. Rules path (llm = null) and LLM path with a FAKE llm. Never calls OpenRouter.
import test from "node:test";
import assert from "node:assert/strict";

import { INTENTS, createUnderstander } from "../understand.js";

const quiet = { warn() {}, info() {}, debug() {} };
const fakeLlm = (reply) => {
  const llm = {
    calls: [],
    complete: async ({ messages, model, timeoutMs }) => {
      llm.calls.push({ messages, model, timeoutMs });
      const value = typeof reply === "function" ? reply(messages) : reply;
      return { content: typeof value === "string" ? value : JSON.stringify(value) };
    },
  };
  return llm;
};
const lead = (brief = {}, language = "en") => ({ language, brief });
const goalPending = { topic: "goal", text: "What should the website do for you most?", options: [{ title: "Get enquiries" }, { title: "Take orders" }, { title: "Show my work" }], kind: "question" };

test("control intents by rules, no LLM call", async () => {
  const llm = fakeLlm({ intent: "answer" });
  const { understand } = createUnderstander({ llm, logger: quiet });
  const cases = {
    "kitna lagega": "price",
    "how much for a website": "price",
    "What's the price?": "price",
    "can you do it for less": "discount",
    "kam karo": "discount",
    "Can you make it cheaper?": "discount",
    "insaan se baat": "talk_to_human",
    "expert se baat": "talk_to_human",
    "call me": "talk_to_human",
    "talk to someone": "talk_to_human",
    "I want to talk to a person": "talk_to_human",
    "I'm a freelancer": "freelancer",
    "I'm a freelancer, do you have work?": "freelancer",
    later: "later",
    "baad mein": "later",
    "I'll think about it": "think",
    "I'm busy": "busy",
    "I'm busy, talk later": "busy",
    STOP: "stop",
    "not interested": "not_interested",
    hi: "greeting",
    Namaste: "greeting",
    menu: "menu",
    "What is Catalance?": "about",
    "Is this safe?": "about",
    "send me the details on email": "proposal_link",
  };
  for (const [text, intent] of Object.entries(cases)) {
    const r = await understand({ text, lead: lead() });
    assert.equal(r.intent, intent, text);
    assert.ok(INTENTS.includes(r.intent));
  }
  assert.equal(llm.calls.length, 0);
  const price = await understand({ text: "how much for a website", lead: lead() });
  assert.deepEqual(price.fields.services, ["website"]);
  assert.equal(price.question, "how much for a website");
});

test("tricky questions give the trust key", async () => {
  const { understand } = createUnderstander({ llm: null, logger: quiet });
  const cases = {
    "Is this a scam? How can I trust you?": "trust.scam",
    "Why should I pay before the work?": "trust.pay_before",
    "Can I pay cash? EMI?": "trust.cash_emi",
    "Freelancers on other sites are cheaper.": "trust.cheaper_elsewhere",
    "Who owns the website and files?": "trust.ownership",
    "Are domain and hosting included?": "trust.domain_hosting",
    "How many changes can I ask for?": "trust.changes",
    "Are you a bot?": "trust.bot",
    "Is GST extra?": "trust.gst",
    "What if no expert accepts my project?": "trust.no_expert",
    "Do you have reviews?": "trust.reviews",
    "I need to ask my partner first": "trust.partner",
    "Where are you based? Can I visit?": "trust.location",
    "Can I get it in 2 or 3 days?": "trust.fast",
    "I need website + SEO + social media": "trust.multi_service",
  };
  for (const [text, key] of Object.entries(cases)) {
    const r = await understand({ text, lead: lead() });
    assert.equal(r.intent, "trust", text);
    assert.equal(r.trustKey, key, text);
  }
});

test("a pending question: gibberish, not sure, question back and price are never valid", async () => {
  const llm = fakeLlm({ intent: "answer", answer: { valid: true, value: "whatever", optionIndex: null, reason: null }, fields: {} });
  for (const withLlm of [null, llm]) {
    const { understand } = createUnderstander({ llm: withLlm, logger: quiet });
    for (const text of ["asdfgh", "not sure", "nahi bas itna hi", "pata nahi", "what do you mean?", "kya matlab?", "kitna lagega", "ok", "xyz"]) {
      const r = await understand({ text, lead: lead({ services: ["website"] }), pending: goalPending });
      assert.equal(r.answer?.valid, false, `${text} (${withLlm ? "llm" : "rules"})`);
      assert.equal(r.fields.topics?.goal, undefined, text);
    }
  }
  const { understand } = createUnderstander({ llm: null, logger: quiet });
  assert.equal((await understand({ text: "asdfgh", lead: lead(), pending: goalPending })).answer.reason, "gibberish");
  assert.equal((await understand({ text: "not sure", lead: lead(), pending: goalPending })).answer.reason, "not_sure");
  assert.equal((await understand({ text: "what do you mean?", lead: lead(), pending: goalPending })).intent, "side_question");
  const price = await understand({ text: "kitna lagega", lead: lead(), pending: goalPending });
  assert.equal(price.intent, "price");
  assert.equal(price.answer.reason, "price_question");
});

test("a pending question: taps typed as text, numbers and free answers are saved under the topic", async () => {
  const { understand } = createUnderstander({ llm: null, logger: quiet });
  const typed = await understand({ text: "take orders", lead: lead({ services: ["website"] }), pending: goalPending });
  assert.deepEqual(typed.answer, { valid: true, value: "Take orders", optionIndex: 1, reason: null });
  assert.equal(typed.fields.topics.goal, "Take orders");
  assert.equal((await understand({ text: "3", lead: lead(), pending: goalPending })).answer.optionIndex, 2);
  const free = await understand({ text: "people should book tables online", lead: lead({ services: ["website"] }), pending: goalPending });
  assert.equal(free.answer.valid, true);
  const reco = { topic: "must_haves", kind: "recommendation", options: [{ title: "Yes, add these" }, { title: "Something else" }] };
  assert.equal((await understand({ text: "haan add kar do", lead: lead({}, "hinglish"), pending: reco })).answer.optionIndex, 0);
});

test("first message: rules read service, business, name and city (no LLM)", async () => {
  const { understand } = createUnderstander({ llm: null, logger: quiet });
  const r = await understand({ text: "Need a website for my cafe Brew Point in Delhi", lead: lead() });
  assert.equal(r.intent, "answer");
  assert.deepEqual(r.fields.services, ["website"]);
  assert.equal(r.fields.business, "restaurant");
  assert.equal(r.fields.businessText, "cafe");
  assert.equal(r.fields.businessName, "Brew Point");
  assert.equal(r.fields.city, "Delhi");
  const shop = await understand({ text: "Shopify clothing store", lead: lead() });
  assert.deepEqual(shop.fields.services, ["store"]);
  assert.equal(shop.fields.business, "clothing");
  const sell = await understand({ text: "I want to sell products online", lead: lead() });
  assert.deepEqual(sell.fields.services, ["store"]);
  const both = await understand({ text: "website for my clothing store", lead: lead() });
  assert.deepEqual(both.fields.services, ["website"]);
  const app = await understand({ text: "food ordering app for 5000 by tomorrow", lead: lead() });
  assert.equal(app.fields.budget, 5000);
  assert.equal(app.fields.wantsByDays, 1);
});

test("first message: LLM path merges a fake reply, rules win for the service, invented fields are dropped", async () => {
  const llm = fakeLlm({
    intent: "answer",
    answer: null,
    fields: {
      services: ["social"],
      business: "restaurant",
      businessText: "cafe",
      businessName: "Brew Point",
      city: "Delhi",
      budget: 20000, // not in the text: must be dropped
      topics: { goal: "take orders", budget: "20k" },
      notes: ["Has a Zomato listing"],
    },
    question: null,
  });
  const { understand } = createUnderstander({ llm, logger: quiet, model: "test/model" });
  const r = await understand({ text: "Need a website for my cafe Brew Point in Delhi", lead: lead() });
  assert.equal(llm.calls.length, 1);
  assert.equal(llm.calls[0].model, "test/model");
  assert.ok(llm.calls[0].timeoutMs <= 6000);
  assert.deepEqual(r.fields.services, ["website"]);
  assert.equal(r.fields.businessName, "Brew Point");
  assert.equal(r.fields.city, "Delhi");
  assert.equal(r.fields.budget, undefined);
  assert.equal(r.fields.topics.goal, "take orders");
  assert.equal(r.fields.topics.budget, undefined);
  assert.deepEqual(r.fields.notes, ["Has a Zomato listing"]);

  // City / name the LLM invents (not in the text) are dropped.
  const liar = fakeLlm({ intent: "answer", fields: { services: ["logo"], businessName: "Sharma Dhaba", city: "Mumbai" } });
  const r2 = await createUnderstander({ llm: liar, logger: quiet }).understand({ text: "I need a logo for my restaurant", lead: lead() });
  assert.equal(r2.fields.businessName, undefined);
  assert.equal(r2.fields.city, undefined);
  assert.deepEqual(r2.fields.services, ["logo"]);
});

test("LLM judges a free-text answer; garbage, invalid JSON and timeouts fall back to rules", async () => {
  const pending = { topic: "customers", text: "Who are your customers?", options: [{ title: "Local people" }, { title: "Tourists" }, { title: "Businesses" }] };
  const judged = fakeLlm({ intent: "answer", answer: { valid: true, value: "College students", optionIndex: null, reason: null }, fields: {} });
  const ok = await createUnderstander({ llm: judged, logger: quiet }).understand({ text: "mostly college students nearby", lead: lead({ services: ["website"] }), pending });
  assert.equal(ok.answer.valid, true);
  assert.equal(ok.answer.value, "College students");
  assert.equal(ok.fields.topics.customers, "College students");

  const unrelated = fakeLlm({ intent: "unclear", answer: { valid: false, value: null, optionIndex: null, reason: "unrelated" }, fields: {} });
  const bad = await createUnderstander({ llm: unrelated, logger: quiet }).understand({ text: "my cousin lives in Canada", lead: lead({ services: ["website"] }), pending });
  assert.equal(bad.answer.valid, false);

  for (const broken of [fakeLlm("not json at all"), fakeLlm("{\"intent\": "), { complete: async () => { throw new Error("boom"); } }, { complete: () => new Promise(() => {}) }]) {
    const u = createUnderstander({ llm: broken, logger: quiet, timeoutMs: 50 });
    const r = await u.understand({ text: "mostly college students nearby", lead: lead({ services: ["website"] }), pending });
    assert.equal(r.answer.valid, true, "rules fallback accepts a real free answer");
    const g = await u.understand({ text: "asdfgh", lead: lead(), pending });
    assert.equal(g.answer.valid, false);
    const first = await u.understand({ text: "Need a website for my cafe Brew Point in Delhi", lead: lead() });
    assert.equal(first.fields.businessName, "Brew Point");
  }
});

test("language follows the lead, and understand never throws", async () => {
  const { understand } = createUnderstander({ llm: null, logger: quiet });
  assert.equal((await understand({ text: "mujhe website chahiye", lead: lead() })).language, "hinglish");
  assert.equal((await understand({ text: "मुझे वेबसाइट चाहिए", lead: lead() })).language, "hi");
  assert.equal((await understand({ text: "ok", lead: lead({}, "hi") })).language, "hi");
  const weird = await understand({ text: null, lead: null, pending: goalPending });
  assert.equal(weird.answer.valid, false);
  const none = await understand();
  assert.equal(none.intent, "unclear");
});
