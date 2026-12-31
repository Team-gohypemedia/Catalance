// Part B: answers.js (every key in 3 languages, label lengths, placeholders, no forbidden words).
import test from "node:test";
import assert from "node:assert/strict";

import {
  ANSWERS,
  EXTRA_ANSWER_KEYS,
  LABELS,
  QUESTION_BANK,
  REQUIRED_ANSWER_KEYS,
  REQUIRED_LABEL_KEYS,
  businessName,
  getAnswer,
  label,
  serviceName,
} from "../answers.js";
import { BUSINESS_KEYS, COVERAGE, SERVICE_KEYS } from "../constants.js";
import { isFixedText, ruleProblems } from "../checker.js";

const LANGS = ["en", "hi", "hinglish"];
const varsOf = (s) => [...String(s).matchAll(/\{([a-zA-Z_]+)\}/g)].map((m) => m[1]).sort();

test("every required and extra answer key exists in en, hi and hinglish", () => {
  for (const key of [...REQUIRED_ANSWER_KEYS, ...EXTRA_ANSWER_KEYS]) {
    for (const lang of LANGS) {
      const value = ANSWERS[key]?.[lang];
      assert.ok(value && (typeof value === "string" ? value.trim() : value.length), `${key}.${lang}`);
    }
  }
  assert.equal(ANSWERS.about.en.length, 3);
  for (const lang of LANGS) assert.equal(ANSWERS.about[lang].length, 3);
  assert.ok(ANSWERS.differentiators.en.length >= 5);
});

test("the same placeholders in all 3 languages ({a_service} counts as {service})", () => {
  const norm = (s) => varsOf(s).map((v) => (v === "a_service" ? "service" : v === "a_business" ? "business" : v));
  for (const [key, entry] of Object.entries(ANSWERS)) {
    if (Array.isArray(entry.en)) continue;
    assert.deepEqual(norm(entry.hi), norm(entry.en), `${key}.hi`);
    assert.deepEqual(norm(entry.hinglish), norm(entry.en), `${key}.hinglish`);
  }
});

test("spec words: English fixed texts are word for word", () => {
  assert.equal(getAnswer("hello"), "Hi! I'm from Catalance. How can I help you today?");
  assert.equal(getAnswer("hello", "hinglish"), "Namaste! Main Catalance se hoon. Bataiye, kis cheez mein madad karun?");
  assert.equal(getAnswer("hello_service", "en", { service: "website" }), "Hi! Looking for a website? What's your business?");
  // The business doc's 48 h promise only; the website's Refund Policy covers the rest.
  assert.equal(
    getAnswer("fixed.refund", "en", { link: "https://catalance.in/refund-policy" }),
    "If we can't assign an expert within 48 hours of your 20% advance, you get a full refund. For anything else, our Refund Policy applies: https://catalance.in/refund-policy"
  );
  assert.equal(getAnswer("fixed.refund"), getAnswer("fixed.refund", "en", { link: "https://catalance.in/refund-policy" }), "a default link");
  for (const lang of LANGS) {
    assert.doesNotMatch(getAnswer("proposal", lang, { total: "₹18,000" }), /design|डिज़ाइन/i, `proposal.${lang}: no design refund`);
    assert.match(getAnswer("proposal", lang, { total: "₹18,000" }), /48/, `proposal.${lang}: the 48 h line`);
  }
  assert.equal(getAnswer("trust.changes", "en", { rounds: "4" }), "4 rounds of changes in each phase, and 7 days of free bug fixes after launch.");
  // Round 4: "No limit" by default, so the built-in text has no number.
  assert.match(getAnswer("trust.changes"), /^Free changes in each phase until you approve it/);
  assert.equal(getAnswer("fixed.hours"), "Our team is available Mon to Sat, 9am to 9pm.");
  assert.equal(getAnswer("trust.improve_site"), "Yes. A redesign usually costs ₹8,000 to ₹30,000 depending on how much changes. Share the link and I'll suggest the best option.");
  assert.equal(getAnswer("price_range", "en", { services: "website", low: 5000, high: "₹1 lakh+" }), "Websites start at ₹5,000 and go up to ₹1 lakh+, depending on features and requirements.");
  assert.equal(getAnswer("price_from", "en", { services: "logo", low: 2000 }), "Logos start at ₹2,000.");
  assert.equal(
    getAnswer("talk_prefill", "en", { id: "AB12", business: "Brew Point", service: "website", amount: "18,000" }),
    "Hi, my Catalance proposal AB12: Brew Point website, ₹18,000. I'd like to talk to a person."
  );
  assert.equal(getAnswer("pay_button", "en", { amount: 4248 }), "Start for ₹4,248");
  assert.deepEqual(getAnswer("about", "en").length, 3);
  assert.equal(getAnswer("nope_unknown"), "");
});

test("no fixed text says freelancer, uses jargon, urgency or invented guarantees", () => {
  for (const [key, entry] of Object.entries(ANSWERS)) {
    for (const lang of LANGS) {
      const lines = Array.isArray(entry[lang]) ? entry[lang] : [entry[lang]];
      for (const line of lines) {
        assert.doesNotMatch(line, /freelanc|फ्रीलांस/i, `${key}.${lang}`);
        const problems = ruleProblems(line.replace(/\{[a-zA-Z_]+\}/g, "x"), { language: lang, ai: false, label: true }).filter((p) => !/expert(?:s)? (?:is |are )?paid|how experts are paid/i.test(p));
        assert.deepEqual(problems, [], `${key}.${lang}: ${line}`);
      }
    }
  }
});

test("button labels are ≤ 20 characters in all 3 languages (with long prices and names too)", () => {
  const samples = { price: "₹1,00,000", n: 3, name: "Venkataraman Subramanian" };
  for (const key of REQUIRED_LABEL_KEYS) {
    assert.ok(LABELS[key], `label ${key}`);
    for (const lang of LANGS) {
      const value = label(key, lang, samples);
      assert.ok(value.length > 0 && value.length <= 20, `${key}.${lang} = "${value}" (${value.length})`);
      const short = label(key, lang, { price: "₹12,000", n: 1, name: "Rohit" });
      assert.ok(short.length <= 20, `${key}.${lang} = "${short}"`);
    }
  }
  assert.equal(label("recommended", "en", { price: "₹18,000" }), "Recommended ₹18,000");
  // Too long for "Recommended ₹1,42,000" (21): the price stays on the button.
  assert.equal(label("recommended", "en", { price: "₹1,00,000" }), "Go with ₹1,00,000");
  assert.equal(label("recommended", "en", { price: "₹1,42,000" }), "Go with ₹1,42,000");
  assert.equal(label("talk", "en"), "Talk to a human");
  assert.equal(label("hire", "en", { name: "Rohit Sharma" }), "Hire Rohit Sharma");
  for (const lang of LANGS) {
    for (const amount of ["₹4,248", "₹1,23,456"]) assert.ok(getAnswer("pay_button", lang, { amount }).length <= 20, `pay_button.${lang}`);
  }
});

test("question bank: every coverage topic in 3 languages; buttons ≤ 20, list rows ≤ 24", () => {
  const topics = new Set(Object.values(COVERAGE).flat());
  for (const topic of topics) {
    for (const lang of LANGS) {
      const row = QUESTION_BANK[topic]?.[lang];
      assert.ok(row && row.text, `${topic}.${lang}`);
      const max = row.options.length <= 3 ? 20 : 24;
      assert.ok(row.options.length <= 10, `${topic}.${lang} options`);
      for (const option of row.options) assert.ok(option.length <= max, `${topic}.${lang} "${option}"`);
      assert.ok((row.text.match(/\?/g) || []).length <= 1, `${topic}.${lang} one question`);
    }
  }
});

test("serviceName / businessName / fixed text recognition", () => {
  assert.equal(serviceName("store", "en", { plural: true }), "online stores");
  assert.equal(serviceName("app", "en", { article: true }), "an app");
  assert.equal(serviceName("website", "hi"), "वेबसाइट");
  for (const key of SERVICE_KEYS) for (const lang of LANGS) assert.ok(serviceName(key, lang), `${key}.${lang}`);
  for (const key of BUSINESS_KEYS) for (const lang of LANGS) assert.ok(businessName(key, lang), `${key}.${lang}`);
  assert.equal(businessName("restaurant", "en", { title: true }), "Restaurant / Cafe");
  assert.equal(isFixedText(getAnswer("proposal", "hi", { total: "₹18,000" })), true);
  assert.equal(isFixedText(`${getAnswer("budget_reco", "en", { low: 12000, high: 22000 })}\n${getAnswer("fixed.refund")}`), true);
  assert.equal(isFixedText("For your cafe we can build a lovely site with a menu. Want that?"), false);
});
