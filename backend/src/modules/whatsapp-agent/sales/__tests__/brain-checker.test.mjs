// Part B: checker.js (rules, judge with a FAKE llm, guard, Meta limits). No network.
import test from "node:test";
import assert from "node:assert/strict";

import { allowedPriceSet, createReplyChecker, parseMoney, ruleProblems } from "../checker.js";
import { getAnswer } from "../answers.js";
import { buildButtons, buildList } from "../../whatsapp-payloads.js";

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
const settings = { get: async (key) => (key === "price_table" ? { gstRate: 0.18, rows: undefined } : key === "flow" ? { aiJudge: true } : undefined) };
const rulesOnly = createReplyChecker({ settings: null, logger: quiet, judge: false });
const ai = (language = "en", extra = {}) => ({ language, kind: "question", source: "ai", ...extra });
const has = (problems, re) => problems.some((p) => re.test(p));

test("forbidden questions: budget, timeline, tech stack / platform", async () => {
  for (const text of ["What's your budget?", "How much can you spend on this?", "Aapka budget kitna hai?", "Please tell me your budget."]) {
    const r = await rulesOnly.checkText(text, ai(/budget kitna/.test(text) ? "hinglish" : "en"));
    assert.equal(r.ok, false, text);
    assert.ok(has(r.problems, /budget/i), text);
  }
  for (const text of ["When do you need it by?", "What's your deadline?", "How soon do you want it live?"]) {
    assert.ok(has((await rulesOnly.checkText(text, ai())).problems, /timeline|deadline/i), text);
  }
  for (const text of ["Should we use WordPress or Shopify?", "Which tech stack do you prefer?", "Which platform should we build it on?"]) {
    assert.ok(has((await rulesOnly.checkText(text, ai())).problems, /tech/i), text);
  }
  for (const text of ["Which phones is the app for: Android, iPhone or both?", "Where should your posts go: Instagram, Facebook or both?", "Who are your customers?"]) {
    assert.equal((await rulesOnly.checkText(text, ai())).ok, true, text);
  }
});

test("₹ amounts must come from the price table (or be computed from it)", async () => {
  assert.deepEqual(parseMoney("₹1 lakh+, ₹1,00,000, ₹10,000 a month, Rs. 5000/-, ₹1.5 लाख, 12000 rupees").map((m) => m.value), [100000, 100000, 10000, 5000, 150000, 12000]);
  const ok = [
    "Websites start at ₹5,000 and go up to ₹1 lakh+, depending on features.",
    "Websites go up to ₹1,00,000.",
    "SEO starts at ₹5,000 a month.",
    "Your 20% to start is ₹4,248 for ₹18,000 with GST.",
    "That would be ₹12,000 + GST (₹2,160).",
  ];
  for (const text of ok) {
    const r = await rulesOnly.checkText(text, ai("en", { allowedPrices: [18000, 12000] }));
    assert.equal(r.ok, true, `${text} → ${r.problems.join(" | ")}`);
  }
  const bad = await rulesOnly.checkText("We can do it for ₹13,333.", ai());
  assert.equal(bad.ok, false);
  assert.ok(has(bad.problems, /₹13,333 is not from the price table/));
  const set = allowedPriceSet({ allowedPrices: [18000] });
  for (const n of [18000, 3240, 21240, 3600, 648, 4248, 7200]) assert.ok(set.has(n), String(n));
  // The lead's own budget may be repeated back.
  assert.equal((await rulesOnly.checkText("For ₹7,000 we can keep the must haves.", ai("en", { brief: { budget: 7000 } }))).ok, true);
  // Prices from a settings store (admin table) are read with settings.get("price_table").
  const custom = createReplyChecker({ settings: { get: async (k) => (k === "price_table" ? { gstRate: 0.18, rows: [{ id: "x", service: "website", scenario: "S", low: 7777, high: 9999, unit: "one_time", time: "1 week" }] } : null) }, logger: quiet, judge: false });
  assert.equal((await custom.checkText("Websites start at ₹7,777.", ai())).ok, true);
  assert.equal((await custom.checkText("Websites start at ₹5,000.", ai())).ok, false);
});

test("freelancer word, replace/pay the expert, promises, refunds, urgency, jargon", async () => {
  const cases = [
    ["Our freelancer will start tomorrow.", /freelancer/],
    ["We can replace the expert if you are unhappy.", /replaced/],
    ["The expert gets paid after each stage.", /how experts are paid/],
    ["We guarantee first page of Google.", /promise/],
    ["You will get a full refund anytime.", /refund/],
    ["Hurry, this offer is for today only!", /Urgency/],
    ["We will connect your CRM through an API.", /jargon/],
    ["Our backend team is great.", /jargon/],
    ["Please pay now to start.", /pay/i],
  ];
  for (const [text, re] of cases) {
    const r = await rulesOnly.checkText(text, ai());
    assert.equal(r.ok, false, text);
    assert.ok(has(r.problems, re), `${text} → ${r.problems.join(" | ")}`);
  }
  // The only refund the bot promises: no expert in 48 hours (when asked), else the Refund Policy.
  assert.equal((await rulesOnly.checkText("If we can't assign an expert within 48 hours of your 20% advance, you get a full refund.", { ...ai(), kind: "answer" })).ok, true);
  assert.equal((await rulesOnly.checkText("For anything else, our Refund Policy applies.", ai())).ok, true);
  const oldPromise = await rulesOnly.checkText("If you don't like the design, you get the 20% back. Shall we go on?", ai());
  assert.equal(oldPromise.ok, false, "the old design refund is not a promise any more");
  assert.ok(has(oldPromise.problems, /48 hours/));
});

test("language mismatch, one question, length, known details", async () => {
  assert.ok(has((await rulesOnly.checkText("What should the website do for you most?", ai("hi"))).problems, /Hindi/));
  assert.ok(has((await rulesOnly.checkText("वेबसाइट से आपको सबसे ज़्यादा क्या चाहिए?", ai("en"))).problems, /English/));
  assert.ok(has((await rulesOnly.checkText("Aapko website se sabse zyada kya chahiye bhai?", ai("en"))).problems, /English/));
  assert.ok(has((await rulesOnly.checkText("What should your website do for you, mostly orders or enquiries?", ai("hinglish"))).problems, /Hinglish/));
  assert.equal((await rulesOnly.checkText("Website se sabse zyada kya chahiye?", ai("hinglish"))).ok, true);
  assert.equal((await rulesOnly.checkText("वेबसाइट से आपको सबसे ज़्यादा क्या चाहिए?", ai("hi"))).ok, true);
  assert.ok(has((await rulesOnly.checkText("Who are your customers? And which look do you like?", ai())).problems, /one question/));
  assert.ok(has((await rulesOnly.checkText(`${"Great cafe. ".repeat(35)}Which look?`, ai())).problems, /Too long/));
  const brief = { businessName: "Brew Point", city: "Delhi", business: "restaurant", businessText: "cafe" };
  assert.ok(has((await rulesOnly.checkText("What's your business name?", ai("en", { brief }))).problems, /business name again/));
  assert.ok(has((await rulesOnly.checkText("Which city are you in?", ai("en", { brief }))).problems, /city again/));
});

test("fixed texts are pre-approved (rules only, no judge), AI text goes to the judge", async () => {
  const llm = fakeLlm({ ok: false, problems: ["Asks something the lead already said."] });
  const checker = createReplyChecker({ llm, settings, logger: quiet, judgeTimeoutMs: 100 });
  const fixed = await checker.checkText(getAnswer("about", "en")[2], { language: "en", kind: "free" });
  assert.equal(fixed.ok, true);
  assert.equal(llm.calls, 0);
  const proposal = await checker.checkText(getAnswer("proposal", "hinglish", { total: "₹18,000" }), { language: "hinglish" });
  assert.equal(proposal.ok, true);
  const judged = await checker.checkText("Lovely! Which look do you like for the cafe?", { language: "en", kind: "question", source: "ai" });
  assert.equal(judged.ok, false);
  assert.equal(judged.by, "judge");
  assert.match(judged.problems[0], /^Judge: Asks something/);
  assert.equal(llm.calls, 1);
  // Rules fail first → no judge call.
  await checker.checkText("What's your budget?", { language: "en", source: "ai" });
  assert.equal(llm.calls, 1);
  // Judge garbage / timeout → pass on rules.
  for (const broken of [fakeLlm("nope"), { complete: () => new Promise(() => {}) }]) {
    const c = createReplyChecker({ llm: broken, settings, logger: quiet, judgeTimeoutMs: 50 });
    assert.deepEqual(await c.checkText("Lovely! Which look do you like?", { language: "en", source: "ai" }), { ok: true, problems: [], by: "rules" });
  }
  // Admin switch flow.aiJudge = false turns the judge off.
  const off = fakeLlm({ ok: false, problems: ["x"] });
  const noJudge = createReplyChecker({ llm: off, settings: { flow: { aiJudge: false } }, logger: quiet });
  assert.equal((await noJudge.checkText("Lovely! Which look do you like?", { language: "en", source: "ai" })).ok, true);
  assert.equal(off.calls, 0);
});

test("guard regenerates once with the problems fed back, then falls back", async () => {
  const seen = [];
  const r1 = await rulesOnly.guard({
    generate: async (problems) => {
      seen.push(problems);
      return seen.length === 1 ? "What's your budget?" : "Who are your customers?";
    },
    fallback: "FALLBACK",
    ctx: { language: "en", kind: "question" },
  });
  assert.deepEqual(r1, { text: "Who are your customers?", by: "ai", problems: [] });
  assert.deepEqual(seen[0], []);
  assert.ok(seen[1].some((p) => /budget/i.test(p)));

  let calls = 0;
  const r2 = await rulesOnly.guard({ generate: async () => (calls += 1, "Our freelancer will call. Hurry!"), fallback: () => "FALLBACK", ctx: { language: "en" } });
  assert.equal(calls, 2);
  assert.equal(r2.by, "fallback");
  assert.equal(r2.text, "FALLBACK");
  assert.ok(r2.problems.some((p) => /freelancer/.test(p)));

  const r3 = await rulesOnly.guard({ generate: async () => null, fallback: "FALLBACK", ctx: { language: "en" } });
  assert.equal(r3.by, "fallback");
  const r4 = await rulesOnly.guard({ generate: async () => { throw new Error("x"); }, fallback: "FALLBACK", ctx: {} });
  assert.equal(r4.text, "FALLBACK");
  const r5 = await rulesOnly.guard({ generate: () => new Promise(() => {}), fallback: "FALLBACK", ctx: {}, attemptTimeoutMs: 30 });
  assert.equal(r5.by, "fallback");
});

test("checkMessage: Meta limits and button titles", async () => {
  const good = buildButtons({ body: getAnswer("pay_failed", "en"), buttons: [{ id: "ws_retrypay", title: "Try again" }, { id: "ws_talk", title: "Talk to an expert" }] });
  assert.equal((await rulesOnly.checkMessage(good, { language: "en" })).ok, true);
  const tooMany = { type: "interactive", interactive: { type: "button", body: { text: "Pick one" }, action: { buttons: [1, 2, 3, 4].map((n) => ({ type: "reply", reply: { id: `b${n}`, title: `Option ${n}` } })) } } };
  assert.ok(has((await rulesOnly.checkMessage(tooMany, { language: "en" })).problems, /4 buttons/));
  const longTitle = { type: "interactive", interactive: { type: "button", body: { text: "Pick one" }, action: { buttons: [{ type: "reply", reply: { id: "a", title: "Recommended ₹1,00,000" } }] } } };
  assert.ok(has((await rulesOnly.checkMessage(longTitle, { language: "en" })).problems, /21 characters; max 20/));
  const rows = Array.from({ length: 11 }, (_, i) => ({ id: `r${i}`, title: `Row ${i}` }));
  const list = { type: "interactive", interactive: { type: "list", body: { text: "Choose" }, action: { button: "Choose", sections: [{ title: "x", rows }] } } };
  assert.ok(has((await rulesOnly.checkMessage(list, { language: "en" })).problems, /11 list rows/));
  const freelancerButton = buildList({ body: "Choose", rows: [{ id: "a", title: "Hire a freelancer" }] });
  assert.equal((await rulesOnly.checkMessage(freelancerButton, { language: "en" })).ok, false);
  assert.equal((await rulesOnly.checkMessage({ type: "text", text: { body: "x".repeat(5000) } }, { language: "en" })).ok, false);
});

test("ruleProblems is exported for labels and never throws on odd input", () => {
  assert.deepEqual(ruleProblems("Talk to an expert", { label: true, ai: false }), []);
  assert.deepEqual(ruleProblems(null), ["Empty message."]);
});
