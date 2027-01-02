// round 8 (W3): the website chat's price card reads only the client's own words and budget answer.
import test from "node:test";
import assert from "node:assert/strict";

const { __testables } = await import("../guest.controller.js");
const { clientTextsForQuote, clientBudgetForQuote } = __testables;

test("the price is chosen from the client's words and answers, never the AI's or an Accept tap", () => {
  const started = "2027-01-02T10:00:00.000Z";
  const texts = clientTextsForQuote({
    messages: [
      { role: "user", content: "An old chat about an app", createdAt: "2027-01-01T10:00:00.000Z" },
      { role: "assistant", content: "A premium 3D website would suit you.", createdAt: "2027-01-02T10:00:01.000Z" },
      { role: "user", content: "Website for my bakery\n[[ATTACHMENT]]menu.pdf|https://example.test/menu.pdf|application/pdf|120", createdAt: "2027-01-02T10:00:02.000Z" },
      { role: "user", content: "Accept ₹20,000", createdAt: "2027-01-02T10:00:03.000Z" },
    ],
    answers: { uiState: { activeServiceStartedAt: started }, bySlug: { business_name: "Sweet Crumbs", features: ["Gallery", "Contact form"] } },
    extraText: "budget 15k",
  });
  assert.deepEqual(texts, ["Website for my bakery", "Sweet Crumbs", "Gallery", "Contact form", "budget 15k"]);
});

test("the budget answer sets the limit; '₹1L+' and no answer set none", () => {
  const questions = [
    { slug: "business_name", text: "What is your business called?" },
    { slug: "project_budget", text: "What is your budget?" },
  ];
  assert.equal(clientBudgetForQuote({ questions, answers: { bySlug: { project_budget: "Under ₹25k" } } }), 25000);
  assert.equal(clientBudgetForQuote({ questions, answers: { bySlug: { project_budget: "₹15,000" } } }), 15000);
  assert.equal(clientBudgetForQuote({ questions, answers: { bySlug: { project_budget: "₹1L+" } } }), null);
  assert.equal(clientBudgetForQuote({ questions, answers: { bySlug: {} } }), null);
  assert.equal(clientBudgetForQuote({ questions: questions.slice(0, 1), answers: { bySlug: { project_budget: "₹15,000" } } }), null);
});
