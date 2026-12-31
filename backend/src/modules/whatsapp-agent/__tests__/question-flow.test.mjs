import test from "node:test";
import assert from "node:assert/strict";

import {
  findBudgetEntry,
  findTimelineEntry,
  guessServiceFromText,
  isPersonNameQuestion,
  isSkipText,
  looksLikeProjectRequest,
  matchesLogicRule,
  nextOpenIndex,
  normalizeQuestions,
  parseAnswer,
  renderQuestion,
  resolveNextIndex,
} from "../question-flow.js";
import { buildFallbackProposalMarkdown, buildProposalContext } from "../platform.js";

const SERVICES = [
  { id: "website_uiux", name: "Web Development" },
  { id: "app_development", name: "App Development (Android / iOS / Cross-Platform)" },
  { id: "software_development", name: "Software Development (Web / SaaS / Custom Systems)" },
  { id: "ai_automation", name: "AI Automation" },
  { id: "whatsapp_chatbot", name: "WhatsApp Chatbot" },
  { id: "seo", name: "SEO (Search Engine Optimisation)" },
  { id: "social_media_marketing_organic", name: "Social Media Marketing (Organic)" },
  { id: "paid_advertising_performance", name: "Paid Advertising" },
  { id: "branding", name: "Branding Kit" },
];

test("questions from the admin tables are normalised", () => {
  const [single, multi, input, emptyOptions] = normalizeQuestions([
    { slug: "type", text: "Type?", type: "single_option", options: [{ label: "A", value: "a" }, "B", { label: "B" }, ""] },
    { slug: "feat", text: "Features?", type: "multi_select", options: '["X","Y"]', required: false },
    { slug: "goal", text: "Goal?", type: "textarea" },
    { slug: "odd", text: "Odd?", type: "single_option", options: [] },
    { slug: "", text: "no slug" },
  ]);
  assert.deepEqual(single.options, [{ label: "A", value: "a" }, { label: "B", value: "B" }]);
  assert.equal(multi.type, "multi_option");
  assert.equal(multi.required, false);
  assert.equal(input.type, "input");
  assert.equal(emptyOptions.type, "input", "an option question without options is asked as free text");
});

test("real questionnaire shapes: admin numbering, name question, budget and timeline by slug", () => {
  const questions = normalizeQuestions([
    { slug: "name", text: "Q1. What’s your name?", type: "input" },
    { slug: "brand_name", text: "Q2. What's your company or brand name?", type: "input" },
    { slug: "tools_details", text: "Q6A. Which tools or software need to be connected?", type: "input" },
    { slug: "content_volume", text: "Q10. How much content do you need?", type: "input" },
    { slug: "video_duration", text: "Q8. What is the expected duration of the video?", type: "input" },
  ]);
  assert.deepEqual(questions.map((q) => q.text.slice(0, 12)), ["What’s your ", "What's your ", "Which tools ", "How much con", "What is the "]);
  assert.deepEqual(questions.map(isPersonNameQuestion), [true, false, false, false, false]);

  const entries = [
    { slug: "content_volume", question: "How much content do you need?", answer: "10 blogs" },
    { slug: "video_duration", question: "What is the expected duration of the video?", answer: "60 seconds" },
    { slug: "estimated_budget", question: "What is your estimated budget for this project?", answer: "40k" },
    { slug: "timeline", question: "When would you like this project to begin?", answer: "Within 2 weeks" },
  ];
  assert.equal(findBudgetEntry(entries).slug, "estimated_budget");
  assert.equal(findTimelineEntry(entries).slug, "timeline");
  assert.equal(findBudgetEntry(entries.slice(0, 2)), undefined, "no budget question answered");
});

test("answers: taps, numbers, option text and free text", () => {
  const [single, multi] = normalizeQuestions([
    { slug: "plan", text: "Plan?", type: "single_option", options: ["Basic plan", "Premium plan", "Custom"] },
    { slug: "feat", text: "Features?", type: "multi_option", options: ["Payments", "Booking", "Chat"] },
  ]);
  assert.deepEqual(parseAnswer(single, { optionIndex: "1" }), { ok: true, value: "Premium plan" });
  assert.deepEqual(parseAnswer(single, { optionIndex: 9 }), { ok: false });
  assert.deepEqual(parseAnswer(single, { text: "3" }), { ok: true, value: "Custom" });
  assert.deepEqual(parseAnswer(single, { text: "we want the premium plan" }), { ok: true, value: "Premium plan" });
  assert.deepEqual(parseAnswer(single, { text: "something else entirely" }), { ok: true, value: "something else entirely" });
  assert.deepEqual(parseAnswer(multi, { text: "1, 3" }), { ok: true, value: "Payments, Chat" });
  assert.deepEqual(parseAnswer(multi, { text: "booking and chat" }), { ok: true, value: "Booking, Chat" });
  assert.deepEqual(parseAnswer(multi, { text: "" }), { ok: false });
});

test("branching follows the admin's rules like the website", () => {
  const questions = normalizeQuestions([
    { slug: "kind", text: "Kind?", type: "single_option", options: [{ label: "Online shop", value: "shop" }, { label: "Blog", value: "blog" }],
      logic: [{ condition: "equals", value: "shop", nextQuestionSlug: "products" }, { condition: "contains", value: "blo", nextQuestionSlug: "topics" }], nextQuestionSlug: "pages" },
    { slug: "products", text: "Products?" },
    { slug: "topics", text: "Topics?" },
    { slug: "pages", text: "Pages?", logic: [{ field: "kind", condition: "not_equals", value: "shop", nextQuestionSlug: "budget" }] },
    { slug: "extra", text: "Extra?" },
    { slug: "budget", text: "Budget?" },
  ]);
  assert.equal(resolveNextIndex(questions, 0, { kind: "Online shop" }), 1);
  assert.equal(resolveNextIndex(questions, 0, { kind: "Blog" }), 2);
  assert.equal(resolveNextIndex(questions, 0, { kind: "Something else" }), 3, "no rule matched → default next question");
  assert.equal(resolveNextIndex(questions, 3, { kind: "Something else" }), 5, "rule reading another question's answer");
  assert.equal(resolveNextIndex(questions, 4, {}), 5);
  assert.equal(matchesLogicRule(questions[0], null, { condition: "equals", value: "shop" }), false);
  // Answered questions are passed through; the end of the list means done.
  assert.equal(nextOpenIndex(questions, 3, { kind: "x", pages: "3", budget: "1L" }), 6);
  // A logic loop through answered questions cannot trap the flow.
  const loop = normalizeQuestions([
    { slug: "a", text: "A?", nextQuestionSlug: "b" },
    { slug: "b", text: "B?", nextQuestionSlug: "a" },
    { slug: "c", text: "C?" },
  ]);
  assert.equal(nextOpenIndex(loop, 0, { a: "1", b: "2" }), 2);
});

test("rendering picks buttons, a list or numbered text within WhatsApp's limits", () => {
  const [short, long, many, multi, optionalInput] = normalizeQuestions([
    { slug: "s", text: "Pick?", type: "single_option", options: ["Yes", "No"] },
    { slug: "l", text: "Which one?", type: "single_option", options: ["A label far longer than twenty chars", "B"], required: false },
    { slug: "m", text: "City?", type: "single_option", options: Array.from({ length: 12 }, (_, i) => `City ${i + 1}`) },
    { slug: "f", text: "Features?", type: "multi_option", options: ["Payments", "Booking"] },
    { slug: "n", text: "Notes?", required: false },
  ]);
  const buttons = renderQuestion(short, { index: 0, number: 1, total: 5, intro: "Hello" });
  assert.equal(buttons.interactive.type, "button");
  // No question number or counter (round 4): the question as written.
  assert.match(buttons.interactive.body.text, /^Hello\n\nPick\?$/);
  assert.deepEqual(buttons.interactive.action.buttons.map((b) => b.reply.id), ["wa_qa:0:0", "wa_qa:0:1"]);

  const list = renderQuestion(long, { index: 1 });
  assert.equal(list.interactive.type, "list");
  const rows = list.interactive.action.sections[0].rows;
  assert.equal(rows[0].title.length <= 24, true);
  assert.equal(rows[0].description, "A label far longer than twenty chars");
  assert.equal(rows.at(-1).id, "wa_qskip:1");

  const text = renderQuestion(many, { index: 2 });
  assert.equal(text.type, "text");
  assert.match(text.text.body, /12\. City 12/);

  assert.match(renderQuestion(multi, { index: 3 }).text.body, /one or more numbers/);
  // Optional: "type skip" instead of a Skip button, so all 3 buttons are left for the options.
  const optional = renderQuestion(optionalInput, { index: 4 });
  assert.equal(optional.type, "text");
  assert.match(optional.text.body, /^Notes\?\n\n_Type \*skip\* if it doesn't apply\._$/);
  const three = renderQuestion(normalizeQuestions([{ slug: "o", text: "Size?", type: "single_option", options: ["Small", "Medium", "Large"], required: false }])[0], { index: 5 });
  assert.deepEqual(three.interactive.action.buttons.map((b) => b.reply.id), ["wa_qa:5:0", "wa_qa:5:1", "wa_qa:5:2"]);
  assert.match(three.interactive.body.text, /Type \*skip\*/);
  // "skip" in Hinglish and Hindi too.
  for (const word of ["skip", "chhodo", "rehne do", "skip karo", "छोड़ो"]) assert.equal(isSkipText(word), true, word);
  assert.equal(isSkipText("skip the blog page"), false);
});

test("service detection from what people actually type", () => {
  const guess = (text) => guessServiceFromText(text, SERVICES)?.id || null;
  assert.equal(guess("I need a website for my restaurant"), "website_uiux");
  assert.equal(guess("Need an e-commerce site with payments"), "website_uiux");
  assert.equal(guess("android app for my gym"), "app_development");
  assert.equal(guess("a web app dashboard for my team"), "software_development");
  assert.equal(guess("WhatsApp chatbot for orders"), "whatsapp_chatbot");
  assert.equal(guess("AI chatbot for my clinic"), "ai_automation");
  assert.equal(guess("instagram ads for my cafe"), "paid_advertising_performance");
  assert.equal(guess("grow my instagram"), "social_media_marketing_organic");
  assert.equal(guess("rank on google"), "seo");
  assert.equal(guess("new logo"), "branding");
  assert.equal(guess("what's the weather"), null);
  assert.equal(guess("download whatsapp"), null, "'app' inside 'whatsapp' is not a match");
  assert.equal(guess("video editing"), null, "only services in the catalog are returned");

  assert.equal(looksLikeProjectRequest("I need a website for my restaurant"), true);
  assert.equal(looksLikeProjectRequest("SEO"), true);
  assert.equal(looksLikeProjectRequest("can you build a website?"), true);
  assert.equal(looksLikeProjectRequest("what is SEO?"), false);
});

test("proposal context carries the questionnaire in the website's shape", () => {
  const draft = {
    serviceKey: "website_uiux",
    serviceName: "Web Development",
    seed: "Online store for my bakery",
    budget: 60000,
    timeline: "6 weeks",
    flow: {
      done: true,
      answers: {
        website_type: { q: "What type of website do you need?", a: "E-commerce store" },
        features: { q: "Which features do you need?", a: null },
      },
    },
  };
  const context = buildProposalContext(draft, "Ravi");
  assert.deepEqual(context.questionnaireAnswers, { "What type of website do you need?": "E-commerce store" });
  assert.deepEqual(context.questionnaireAnswersBySlug, { website_type: "E-commerce store" });
  assert.deepEqual(context.serviceQuestionAnswers, [
    { slug: "website_type", question: "What type of website do you need?", answer: "E-commerce store" },
    { slug: "features", question: "Which features do you need?", answer: null },
  ]);
  assert.equal(context.projectSummary, "Online store for my bakery");
  assert.match(buildFallbackProposalMarkdown(draft, "Ravi"), /## Requirements\n- \*\*What type of website do you need\?\*\* E-commerce store/);

  // Drafts from the built-in steps (no questionnaire) keep the old shape.
  assert.equal(buildProposalContext({ serviceName: "X", description: "Build it" }).questionnaireAnswers["Project Description"], "Build it");
});
