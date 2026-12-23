// Part B: responder.js with a FAKE llm (no network).
import test from "node:test";
import assert from "node:assert/strict";

import { createResponder } from "../responder.js";
import { createReplyChecker } from "../checker.js";
import { getAnswer } from "../answers.js";

const quiet = { warn() {}, info() {}, debug() {} };
const fakeLlm = (reply) => {
  const llm = {
    calls: 0,
    complete: async () => {
      llm.calls += 1;
      const value = typeof reply === "function" ? reply(llm.calls) : reply;
      return { content: typeof value === "string" ? value : JSON.stringify(value) };
    },
  };
  return llm;
};
const rulesChecker = createReplyChecker({ settings: null, logger: quiet, judge: false });

test("fixed spec answers without any LLM call, in the lead's language", async () => {
  const llm = fakeLlm({ canAnswer: true, answer: "should not be used" });
  const r = createResponder({ llm, checker: rulesChecker, logger: quiet });
  assert.deepEqual(await r.answerQuestion({ question: "Who owns the website and files?", language: "en" }), { text: getAnswer("trust.ownership", "en"), handoff: false, key: "trust.ownership" });
  assert.equal((await r.answerQuestion({ question: "Is GST extra?", language: "hinglish" })).text, getAnswer("trust.gst", "hinglish"));
  const about = await r.answerQuestion({ question: "What is Catalance?", language: "en" });
  assert.equal(about.messages.length, 3);
  const price = await r.answerQuestion({ question: "How much for a website?", language: "en" });
  assert.equal(price.text, "Websites start at ₹5,000 and go up to ₹1 lakh+, depending on features and requirements.");
  const logo = await r.answerQuestion({ question: "how much is a logo", language: "en", settings: { price_table: { gstRate: 0.18, rows: [{ id: "brand_logo", service: "branding", scenario: "Logo", low: 2000, high: 10000, unit: "one_time", time: "3 to 7 days" }] } } });
  assert.equal(logo.text, "Logos start at ₹2,000 and go up to ₹10,000, depending on features and requirements.");
  const redesign = await r.answerQuestion({ question: "I already have a website, can you improve it?", language: "en" });
  assert.match(redesign.text, /₹8,000 to ₹30,000/);
  const reviewsNoLink = await r.answerQuestion({ question: "Do you have reviews?", language: "en", settings: { links: { reviewsUrl: "" } } });
  assert.equal(reviewsNoLink.key, "trust.past_work");
  const reviews = await r.answerQuestion({ question: "Do you have reviews?", language: "en", settings: { links: { reviewsUrl: "https://g.page/r/x" } } });
  assert.match(reviews.text, /https:\/\/g\.page\/r\/x/);
  assert.equal(llm.calls, 0);
});

test("other questions: short AI answer from facts, checked; unknown → handoff", async () => {
  const good = createResponder({ llm: fakeLlm({ canAnswer: true, answer: "Yes, you get 3 rounds of changes on the design." }), checker: rulesChecker, logger: quiet });
  assert.deepEqual(await good.answerQuestion({ question: "do you also make the design for my menu card page?", language: "en" }), { text: "Yes, you get 3 rounds of changes on the design.", handoff: false });

  const cannot = createResponder({ llm: fakeLlm({ canAnswer: false, answer: "" }), checker: rulesChecker, logger: quiet });
  const r1 = await cannot.answerQuestion({ question: "do you do wedding video shoots in Goa?", language: "en" });
  assert.equal(r1.handoff, true);
  assert.equal(r1.text, getAnswer("ask_expert", "en"));

  // AI breaks a rule twice (invented price + freelancer) → fallback → handoff.
  const liar = fakeLlm({ canAnswer: true, answer: "Our freelancer can do it for ₹3,333." });
  const r2 = await createResponder({ llm: liar, checker: rulesChecker, logger: quiet }).answerQuestion({ question: "do you do wedding video shoots in Goa?", language: "en" });
  assert.equal(r2.handoff, true);
  assert.equal(liar.calls, 2);

  // No LLM, garbage and timeouts → handoff, never a guess.
  for (const llm of [null, fakeLlm("nope"), { complete: () => new Promise(() => {}) }]) {
    const r = await createResponder({ llm, checker: rulesChecker, logger: quiet, timeoutMs: 50 }).answerQuestion({ question: "can you integrate with my billing machine?", language: "hi" });
    assert.equal(r.handoff, true);
    assert.equal(r.text, getAnswer("ask_expert", "hi"));
  }
});

test("describeOptions: AI lists checked; fallback from the business and the service", async () => {
  const options = { service: "website", scenario: "Business website, 5 to 8 pages", basic: { price: 12000 }, recommended: { price: 22000 } };
  const brief = { services: ["website"], business: "restaurant", businessText: "cafe" };
  const ai = createResponder({ llm: fakeLlm({ basic: "menu, WhatsApp, Google Maps", recommended: "all that + table booking, online orders" }), checker: rulesChecker, logger: quiet });
  assert.deepEqual(await ai.describeOptions({ brief, options, language: "en" }), { basic: "menu, WhatsApp, Google Maps", recommended: "all that + table booking, online orders" });

  const noPrefix = createResponder({ llm: fakeLlm({ basic: "menu, WhatsApp, Google Maps", recommended: "table booking, online orders" }), logger: quiet });
  assert.equal((await noPrefix.describeOptions({ brief, options, language: "en" })).recommended, "all that + table booking, online orders");

  for (const reply of [{ basic: "menu ₹5,000", recommended: "x" }, { basic: "10 pages, API", recommended: "all that + CRM" }, "garbage", { basic: "freelancer help", recommended: "all that + more" }]) {
    const r = await createResponder({ llm: fakeLlm(reply), logger: quiet }).describeOptions({ brief, options, language: "en" });
    assert.deepEqual(r, { basic: "menu, WhatsApp orders, Google Maps", recommended: "all that + table booking, online orders" }, JSON.stringify(reply));
  }
  const none = createResponder({ llm: null, logger: quiet });
  assert.deepEqual(await none.describeOptions({ brief: { services: ["seo"] }, options: { service: "seo" }, language: "hinglish" }), {
    basic: "Google Business Profile, local search",
    recommended: "ye sab + website ka poora SEO",
  });
  const accepted = await none.describeOptions({ brief: { ...brief, recommendation: { items: ["menu", "photos"], accepted: true } }, options, language: "en" });
  assert.equal(accepted.basic, "menu, photos");
});
