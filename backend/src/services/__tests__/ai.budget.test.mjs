import test from "node:test";
import assert from "node:assert/strict";

process.env.NODE_ENV = "test";
process.env.OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || "test-key";
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "postgresql://localhost:5432/catalance_test";
process.env.JWT_SECRET =
  process.env.JWT_SECRET || "12345678901234567890123456789012";
process.env.PASSWORD_PEPPER =
  process.env.PASSWORD_PEPPER || "1234567890abcdef";

const { __testables } = await import("../ai.service.js");
const {
  CLIENT_BUDGET_CHIP_LABELS,
  matchClientBudgetChip,
  parseClientBudgetAmount,
} = await import("../../utils/client-chat-launch.js");
const {
  buildBudgetOverrideMessage,
  buildInternalSystemPrompt,
  buildUserInputGuardMessage,
  convertBudgetAmount,
  isInternalAiTask,
  normalizeChatRole,
  parseFlexibleBudgetFromText,
  resolveChatRequestProfile,
} = __testables;

const SERVICE_NAME = "Web Development";
const BUDGET_QUESTION = "What is your budget for this project?";

const assistant = (content) => ({ role: "assistant", content });
const user = (content) => ({ role: "user", content });

const runBudgetOverride = (conversationHistory) =>
  buildBudgetOverrideMessage({
    conversationHistory,
    messages: [],
    selectedServiceName: SERVICE_NAME
  });

test("acknowledges when budget meets minimum and does not re-ask", () => {
  const history = [assistant(BUDGET_QUESTION), user("INR 15000")];
  const acknowledgement = runBudgetOverride(history);

  assert.ok(acknowledgement);
  assert.match(
    acknowledgement,
    /budget is noted|budget noted|budget confirmed/i
  );
  assert.doesNotMatch(acknowledgement, /below|increase/i);

  const followUp = runBudgetOverride([
    ...history,
    assistant(acknowledgement),
    user("We also need analytics integration.")
  ]);
  assert.equal(followUp, null);
});

test("accepts a below-minimum budget once with the smaller-offer reply (no upsell)", () => {
  const history = [assistant(BUDGET_QUESTION), user("INR 5000")];
  const reply = runBudgetOverride(history);

  assert.ok(reply);
  assert.match(reply, /No problem\. Let's start with what fits your budget\./);
  assert.doesNotMatch(reply, /below the standard minimum|increase your budget|at least/i);

  const followUp = runBudgetOverride([
    ...history,
    assistant(reply),
    user("Timeline is about 2 months.")
  ]);
  assert.equal(followUp, null);
});

test("does not loop when the user repeats a low budget or says they cannot increase", () => {
  const history = [assistant(BUDGET_QUESTION), user("INR 5000")];
  const reply = runBudgetOverride(history);
  assert.ok(reply);

  assert.equal(
    runBudgetOverride([...history, assistant(reply), user("I can't increase the budget.")]),
    null
  );
  assert.equal(
    runBudgetOverride([...history, assistant(reply), user("INR 5000")]),
    null
  );
});

test("input guard does not force re-entry when user says cannot increase", () => {
  const guardMessage = buildUserInputGuardMessage({
    conversationHistory: [
      assistant(
        "The amount you provided is below the standard minimum requirement. Could you increase your budget to at least INR 10000?"
      )
    ],
    messages: [user("I cannot increase it.")],
    selectedServiceName: SERVICE_NAME
  });

  assert.equal(guardMessage, null);
});

test("parses western and Indian budget units and converts USD to INR", () => {
  assert.deepEqual(parseFlexibleBudgetFromText("USD 1,000"), {
    amount: 1000,
    currency: "USD",
  });
  assert.deepEqual(parseFlexibleBudgetFromText("2 crore"), {
    amount: 20000000,
    currency: "INR",
  });
  assert.deepEqual(parseFlexibleBudgetFromText("1.5 million"), {
    amount: 1500000,
    currency: "INR",
  });
  assert.equal(convertBudgetAmount(1000, "USD", "INR"), 83000);
});

test("treats foreign-currency budget replies against INR minimums", () => {
  const history = [assistant(BUDGET_QUESTION), user("USD 50")];
  const reply = runBudgetOverride(history);

  // USD 50 is ~INR 4,150: below minimum, so it gets the smaller-offer reply in INR.
  assert.ok(reply);
  assert.match(reply, /start with what fits your budget/i);
  assert.match(reply, /₹|Rs\.|INR|â‚¹/i);
});

test("budget chips save the top of the chosen band", () => {
  assert.deepEqual(parseFlexibleBudgetFromText("Under ₹25k"), { amount: 25000, currency: "INR" });
  assert.deepEqual(parseFlexibleBudgetFromText("₹25k–50k"), { amount: 50000, currency: "INR" });
  assert.deepEqual(parseFlexibleBudgetFromText("₹25k-50k"), { amount: 50000, currency: "INR" });
  assert.deepEqual(parseFlexibleBudgetFromText("₹50k–1L"), { amount: 100000, currency: "INR" });
  assert.deepEqual(parseFlexibleBudgetFromText("₹1L+"), { amount: 100000, currency: "INR" });
  assert.deepEqual(parseFlexibleBudgetFromText("₹1L+ around 3 lakh"), { amount: 300000, currency: "INR" });
  assert.deepEqual(parseClientBudgetAmount("₹1L+, we can do 2.5 lakh"), { amount: 250000, currency: "INR" });
  assert.equal(CLIENT_BUDGET_CHIP_LABELS.length, 4);
  for (const label of CLIENT_BUDGET_CHIP_LABELS) {
    assert.ok(matchClientBudgetChip(label), `chip ${label} should match`);
  }
});

test("never reads ages, counts or durations as a budget", () => {
  for (const text of [
    "I'm 25",
    "I am 25",
    "5 pages",
    "10 products",
    "3 years",
    "we have 5 kids",
    "about 200 customers a day",
    "main 25 saal ka hoon",
    "need it in 2 weeks",
    "launch in 2025",
  ]) {
    assert.equal(parseFlexibleBudgetFromText(text), null, `"${text}" must not parse as a budget`);
  }

  assert.deepEqual(parseFlexibleBudgetFromText("I'm 25 and my budget is 40k"), { amount: 40000, currency: "INR" });
  assert.deepEqual(parseFlexibleBudgetFromText("5 pages, budget 30000"), { amount: 30000, currency: "INR" });
  assert.deepEqual(parseFlexibleBudgetFromText("10 products under Rs 20,000"), { amount: 20000, currency: "INR" });
  assert.deepEqual(parseFlexibleBudgetFromText("50000"), { amount: 50000, currency: "INR" });
});

test("age or count replies to the budget question do not trigger a budget reply", () => {
  assert.equal(runBudgetOverride([assistant(BUDGET_QUESTION), user("I'm 25")]), null);
  assert.equal(runBudgetOverride([assistant(BUDGET_QUESTION), user("5 pages")]), null);
});

test("input guard does not hijack non-budget option questions into budget fallback", () => {
  const guardMessage = buildUserInputGuardMessage({
    conversationHistory: [
      assistant([
        "Nice, that’s a very complete ecommerce feature set for gohype.",
        "Which of these design directions fits best?",
        "",
        "1. Clean, modern, and minimal",
        "2. Bold and vibrant, high-impact visuals",
        "3. Sleek and tech-focused",
      ].join("\n"))
    ],
    messages: [user("Clean, modern, and minimal")],
    selectedServiceName: SERVICE_NAME
  });

  assert.equal(guardMessage, null);
});

test("internal AI tasks use the lightweight request profile", () => {
  const validatorProfile = resolveChatRequestProfile("system_validator");
  const writerProfile = resolveChatRequestProfile("system_question_writer");
  const defaultProfile = resolveChatRequestProfile("Web Development");

  assert.equal(validatorProfile.skipConversationGuards, true);
  assert.equal(writerProfile.skipConversationGuards, true);
  assert.ok(validatorProfile.maxTokens < defaultProfile.maxTokens);
  assert.ok(writerProfile.maxTokens < defaultProfile.maxTokens);
  assert.ok(validatorProfile.temperature < defaultProfile.temperature);
});

test("internal AI task detection preserves system-role instructions", () => {
  assert.equal(isInternalAiTask("system_extractor"), true);
  assert.equal(isInternalAiTask("Web Development"), false);
  assert.equal(normalizeChatRole("system"), "system");
  assert.equal(normalizeChatRole("assistant"), "assistant");
  assert.equal(normalizeChatRole("user"), "user");
  assert.match(buildInternalSystemPrompt("system_question_writer"), /writing engine/i);
});
