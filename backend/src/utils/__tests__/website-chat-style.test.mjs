// Website chat (Cata) style, round 4 (E1): requirement first, brand name after it, max questions,
// short replies. The question order is also checked through the guest controller's own helpers.
import test from "node:test";
import assert from "node:assert/strict";

import {
  CATA_BRIEF_OPENING_MESSAGE,
  buildReplyLinesRule,
  compactReplyLines,
  countClientAnswers,
  isBriefStartSession,
  isCataStyleSession,
  isRequirementFirstSession,
  newSessionStyleState,
  orderRequirementFirst,
  reachedQuestionLimit,
  replyWordLimit,
} from "../website-chat-style.js";
import { CATA_OPENING_MESSAGE, CLIENT_CHAT_LAUNCH_RULES } from "../client-chat-launch.js";
import { normalizeSiteContent, refreshChatStyle, resetChatStyleCache } from "../../modules/site-content/site-content.js";

const { __testables } = await import("../../controllers/guest.controller.js");
const { prepareClientFacingQuestions, prepareRequirementFirstQuestions, buildQuestionReplyLengthPolicy, buildServiceAwareOpeningMessage } = __testables;

const websiteQuestions = [
  { slug: "client_name", text: "What is your name?" },
  { slug: "company_name", text: "What is your company or brand name?" },
  { slug: "website_type", text: "What type of website do you need?", type: "single option", options: [{ label: "Shop" }, { label: "Portfolio" }] },
  { slug: "requirement", text: "Briefly describe what you want to build.", type: "input" },
  { slug: "frontend_framework", text: "Which frontend framework do you prefer?", type: "single option" },
  { slug: "project_budget", text: "What is your budget for this project?", type: "input" },
  { slug: "timeline", text: "When do you want to launch?" },
];

test("Cata introduces itself as Cata", () => {
  assert.match(CATA_OPENING_MESSAGE, /^Hi! I'm Cata\./);
  assert.match(CATA_BRIEF_OPENING_MESSAGE, /^Hi! I'm Cata\./);
  assert.doesNotMatch(CATA_BRIEF_OPENING_MESSAGE, /\?/, "the brief opening asks nothing: Cata reads the brief first");
  assert.match(CLIENT_CHAT_LAUNCH_RULES, /you are Cata/i);
  assert.match(CLIENT_CHAT_LAUNCH_RULES, /requirement first/i);
  assert.match(buildServiceAwareOpeningMessage({ name: "Web" }, { slug: "requirement", text: "Briefly describe what you want to build." }), /^Hi! I'm Cata\. .*Briefly describe/);
});

test("requirement-first order: requirement, then business name, then person name, then the rest; tech questions dropped", () => {
  const { questions, applied } = prepareRequirementFirstQuestions(websiteQuestions);
  assert.equal(applied, true);
  assert.deepEqual(questions.map((question) => question.slug), ["requirement", "company_name", "client_name", "website_type", "project_budget", "timeline"]);
  assert.equal(questions.find((question) => question.slug === "project_budget").type, "single option");
  assert.deepEqual(prepareClientFacingQuestions(websiteQuestions, { requirementFirst: true }).map((question) => question.slug), questions.map((question) => question.slug));
});

test("old chats keep the old order (business name first)", () => {
  assert.equal(prepareClientFacingQuestions(websiteQuestions)[0].slug, "company_name");
});

test("services with jump rules keep the old order", () => {
  const routed = websiteQuestions.map((question) => (question.slug === "website_type" ? { ...question, nextQuestionSlug: "timeline" } : question));
  const { questions, applied } = prepareRequirementFirstQuestions(routed);
  assert.equal(applied, false);
  assert.equal(questions[0].slug, "company_name");
});

test("orderRequirementFirst uses the first non-name question when no free-text one exists", () => {
  const { questions, applied } = orderRequirementFirst(
    [{ slug: "brand", type: "input" }, { slug: "stage", type: "single option", options: [{ label: "New" }] }],
    { identityTypeOf: (question) => (question.slug === "brand" ? "business_name" : "other") },
  );
  assert.equal(applied, true);
  assert.deepEqual(questions.map((question) => question.slug), ["stage", "brand"]);
});

test("session flags", () => {
  const uiState = newSessionStyleState({ requirementFirst: true, briefStart: true });
  const answers = { uiState };
  assert.equal(isCataStyleSession(answers), true);
  assert.equal(isRequirementFirstSession(answers), true);
  assert.equal(isBriefStartSession(answers), true);
  assert.deepEqual(newSessionStyleState(), { cataStyle: true });
  assert.equal(isCataStyleSession({}), false);
  assert.equal(isRequirementFirstSession(null), false);
});

test("max questions: the brief is not an answer; after 3 answers the proposal is written", () => {
  const user = { role: "user" };
  const bot = { role: "assistant" };
  // Website brief: hello, brief (now) → 0 answers.
  assert.equal(countClientAnswers({ priorMessages: [bot], briefStart: true }), 0);
  // hello, brief, Q1, a1, Q2, a2, Q3, (a3 now) → 3 answers.
  const history = [bot, user, bot, user, bot, user, bot];
  assert.equal(countClientAnswers({ priorMessages: history, briefStart: true }), 3);
  assert.equal(reachedQuestionLimit({ answeredCount: 3, maxQuestions: 3 }), true);
  assert.equal(reachedQuestionLimit({ answeredCount: 2, maxQuestions: 3 }), false);
  assert.equal(reachedQuestionLimit({ answeredCount: 9, maxQuestions: null }), false, "empty = no limit");
  // No brief: Q1 in the hello, (a1 now) → 1 answer.
  assert.equal(countClientAnswers({ priorMessages: [bot], briefStart: false }), 1);
});

test("reply length: the prompt rule follows the admin's lines; replies are compacted to them", () => {
  assert.match(buildReplyLinesRule(2), /at most 2 short lines/);
  assert.match(buildReplyLinesRule(1), /at most 1 short line \(/);
  assert.equal(replyWordLimit(2), 30);
  const long = "Great choice for a bakery!\nA site builds trust.\nMany shops sell online now.\nWhat's your business called?";
  assert.equal(compactReplyLines(long, 2), "Great choice for a bakery!\nWhat's your business called?");
  assert.equal(compactReplyLines("Got it.\nWhich pages do you need?", 2), "Got it.\nWhich pages do you need?", "fits: unchanged");
  assert.equal(
    compactReplyLines("Nice.\nIt helps.\nPick one?\n1. Shop\n2. Portfolio", 2),
    "Nice.\nPick one?\n1. Shop\n2. Portfolio",
    "option lines are kept",
  );
});

test("the guest chat's reply-length policy reads the website chat style", async () => {
  resetChatStyleCache();
  assert.equal(buildQuestionReplyLengthPolicy({ question: {} }).wordLimit, 30, "default 2 lines");
  await refreshChatStyle({ force: true, read: async () => normalizeSiteContent({ chat: { replyLines: 3 } }) });
  const policy = buildQuestionReplyLengthPolicy({ question: {}, isOpeningIntakeQuestion: true });
  assert.equal(policy.wordLimit, 45);
  assert.match(policy.ruleText, /at most 3 short lines/);
  resetChatStyleCache();
});
