// Part B: language.js + validate.js (pure rules, no LLM, no network).
import test from "node:test";
import assert from "node:assert/strict";

import { detectLanguage, looksLikeRealName } from "../language.js";
import { extractBudget, extractDays, extractUrl, isGibberish, isNotSure, isQuestionLike, matchOption } from "../validate.js";

test("detectLanguage: English by default, Devanagari = hi, Roman Hindi = hinglish", () => {
  assert.equal(detectLanguage("Hi"), "en");
  assert.equal(detectLanguage("How much for a website?"), "en");
  assert.equal(detectLanguage("मुझे वेबसाइट चाहिए"), "hi");
  assert.equal(detectLanguage("मुझे website चाहिए"), "hi");
  for (const text of ["kitna lagega", "mujhe website chahiye", "website kitne ka hai", "kya aap logo bana sakte ho", "Cafe website, kitna kharcha aayega?"]) {
    assert.equal(detectLanguage(text), "hinglish", text);
  }
  // One short Hindi word never switches an English chat; in a Hinglish chat it keeps Hinglish.
  for (const text of ["haan", "nahi", "bhai", "ok ji", "Namaste"]) {
    assert.equal(detectLanguage(text), "en", text);
    assert.equal(detectLanguage(text, "hinglish"), "hinglish", text);
  }
});

test("detectLanguage: switches back, keeps the language for neutral replies", () => {
  assert.equal(detectLanguage("Need a website for my cafe", "hinglish"), "en");
  assert.equal(detectLanguage("I want a logo please", "hi"), "en");
  assert.equal(detectLanguage("haan theek hai", "hi"), "hinglish");
  assert.equal(detectLanguage("2", "hi"), "hi");
  assert.equal(detectLanguage("ok", "hinglish"), "hinglish");
  assert.equal(detectLanguage("Delhi", "hi"), "hi");
  assert.equal(detectLanguage("👍", "hinglish"), "hinglish");
  assert.equal(detectLanguage("", "hi"), "hi");
});

test("looksLikeRealName: real names yes, brand-like / decorated names no", () => {
  for (const name of ["Priya Sharma", "Rohit", "R. Sharma", "Dr. Anjali Mehta", "प्रिया शर्मा", "Siddharth"]) assert.equal(looksLikeRealName(name), true, name);
  for (const name of ["Gouravmoksh", "~ ✨", "Mr. Dev 007", "Brew Point Cafe", "GouravMoksh", "TechSoft", "", "Sharma Enterprises", "xyzzzz"]) {
    assert.equal(looksLikeRealName(name), false, name);
  }
});

test("isGibberish / isNotSure / isQuestionLike", () => {
  for (const text of ["asdfgh", "qwerty", "jkjkjk", "sdfsdf", "hjkgf", "aaaaaa", "🙂🙂", "...", "asdf jkl"]) assert.equal(isGibberish(text), true, text);
  for (const text of ["take orders", "modern", "2", "Brew Point", "SEO", "वेबसाइट चाहिए", "ok"]) assert.equal(isGibberish(text), false, text);
  for (const text of ["not sure", "Not sure!", "I don't know", "pata nahi", "nahi bas itna hi", "you decide", "anything", "kuch bhi", "पता नहीं", "idk"]) {
    assert.equal(isNotSure(text), true, text);
  }
  for (const text of ["take orders", "no", "modern look", "nothing fancy, a simple menu page with photos and prices for my customers"]) assert.equal(isNotSure(text), false, text);
  for (const text of ["what do you mean?", "kya ye safe hai", "how much", "क्या यह सुरक्षित है"]) assert.equal(isQuestionLike(text), true, text);
  assert.equal(isQuestionLike("take orders"), false);
});

test("extractBudget only takes volunteered amounts", () => {
  assert.equal(extractBudget("my budget is 15000"), 15000);
  assert.equal(extractBudget("can you do it for 8k"), 8000);
  assert.equal(extractBudget("₹5,000 only"), 5000);
  assert.equal(extractBudget("1.5 lakh"), 150000);
  assert.equal(extractBudget("10-15k"), 15000);
  assert.equal(extractBudget("15000rs"), 15000);
  assert.equal(extractBudget("5000 tak ho jayega?"), 5000);
  assert.equal(extractBudget("50 products"), null);
  assert.equal(extractBudget("in 3 weeks"), null);
  assert.equal(extractBudget("call 9876543210"), null);
  assert.equal(extractBudget("15000"), null);
});

test("extractDays / extractUrl", () => {
  assert.equal(extractDays("need it by tomorrow"), 1);
  assert.equal(extractDays("kal tak chahiye"), 1);
  assert.equal(extractDays("2 din mein"), 2);
  assert.equal(extractDays("within 3 weeks"), 21);
  assert.equal(extractDays("Can I get it in 2 or 3 days?"), 3);
  assert.equal(extractDays("10 posts a month"), null);
  assert.equal(extractDays("talk tomorrow"), null);
  assert.equal(extractUrl("my site is brewpoint.in, check it"), "https://brewpoint.in");
  assert.equal(extractUrl("https://www.example.com/menu."), "https://www.example.com/menu");
  assert.equal(extractUrl("mail me at a@b.com"), null);
});

test("matchOption: numbers, ordinals, yes/no, titles, overlapping words", () => {
  const goals = [{ title: "Get enquiries" }, { title: "Take orders" }, { title: "Show my work" }];
  assert.equal(matchOption("2", goals), 1);
  assert.equal(matchOption("second", goals), 1);
  assert.equal(matchOption("take orders", goals), 1);
  assert.equal(matchOption("I want orders mostly", goals), 1);
  assert.equal(matchOption("bookings", goals), null);
  assert.equal(matchOption("9", goals), null);
  const reco = [{ title: "Yes, add these" }, { title: "Something else" }];
  assert.equal(matchOption("haan", reco), 0);
  assert.equal(matchOption("👍", reco), 0);
  assert.equal(matchOption("no", reco), 1);
  assert.equal(matchOption("नहीं", [{ title: "हाँ" }, { title: "नहीं" }]), 1);
  assert.equal(matchOption("asdfgh", goals), null);
});
