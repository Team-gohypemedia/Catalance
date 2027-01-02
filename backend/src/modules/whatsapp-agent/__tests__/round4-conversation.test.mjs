// Round 4 (agent A): the bot conversation rules from the senior's 31 Dec document.
//   1.2 never ask what the client said / the same question twice · 1.3 never the budget, never
//   "anything else?" · 1.4 the price range in the first reply · 1.6 the timeline from the price table
//   · 1.7 one language per chat · 1.9 the short summary (summary.js) · 1.13 no self-pause
//   · 1.14 a client signs up as an expert · 4.8 the saved-test fields.
// Made-up data only (example.com, 9XXXXXXXXX-style numbers).

import test from "node:test";
import assert from "node:assert/strict";

import { createAgent, knownClientName, looksAutomated } from "../agent.js";
import { anythingElseIn, budgetAskIn, isBudgetAsk, repeatedQuestion, sameQuestion, LOCKED_QUESTION_RULES } from "../question-guard.js";
import { chatLanguage, requestedLanguage } from "../chat-language.js";
import { MAX_SUMMARY_LINES, localTimeline, shortSummaryLines, summaryFeatures } from "../summary.js";
import { createSessionStore } from "../session-store.js";
import { createWhatsappSender } from "../whatsapp-sender.js";
import { validateContent, validateTests } from "../brain/content.js";
import { DEFAULT_PRICE_TABLE } from "../pricing-answers.js";
import { createTexts } from "../brain/messages.js";
import { TEST_CHECKS } from "../brain/test-chats.js";

const quiet = { info() {}, warn() {}, error() {}, log() {} };
const PHONE = "919800000001";
const bodyOf = (entry) => entry.message.interactive?.body?.text ?? entry.message.text?.body ?? "";
const buttonIds = (entry) => (entry.message.interactive?.action?.buttons || []).map((b) => b.reply.id);
const allText = (out) => out.map(bodyOf).join("\n---\n");
const SERVICES = [
  { id: "website_uiux", name: "Web Development" },
  { id: "seo", name: "SEO" },
];

const makePlatform = ({ user = null } = {}) => {
  const box = { user: user ? { ...user } : null, roles: [] };
  return {
    box,
    listServices: async () => SERVICES.map((service) => ({ ...service })),
    getServiceFlow: async () => null,
    findUserByPhone: async () => box.user,
    getUser: async () => box.user,
    createWhatsappUser: async ({ phone, fullName, role }) => {
      box.user = { id: "u_new", fullName, role, roles: [role], phone };
      return { user: box.user, usedEmail: null };
    },
    addUserRole: async (userId, role) => {
      box.roles.push(role);
      box.user = { ...box.user, roles: [...new Set([...(box.user.roles || []), role])] };
      return box.user;
    },
    setUserEmail: async ({ email }) => {
      box.user = { ...box.user, email };
      return { ok: true, user: box.user };
    },
    hasRecentAdminReply: async () => false,
    notifyAdminsOfHandoff: async () => 1,
    listClientProjects: async () => [],
    getProject: async () => null,
    generateProposalMarkdown: async ({ draft }) => ({ markdown: `# ${draft.title}` }),
    createProjectFromDraft: async ({ draft }) => ({ id: "proj_1", title: draft.title, status: "OPEN" }),
  };
};

const setup = ({ platform = makePlatform(), content = null } = {}) => {
  const store = createSessionStore({ forceMemory: true, logger: quiet });
  const sender = createWhatsappSender({ dryRun: true, logger: quiet });
  const live = content ? validateContent(content).value : null;
  const agent = createAgent({
    platform,
    store,
    sender,
    llm: null,
    frontendUrl: "https://catalance.test",
    jwtSecret: "s".repeat(40),
    logger: quiet,
    brain: { getLive: async () => live },
    getPriceTable: async () => DEFAULT_PRICE_TABLE,
  });
  const say = async (text, buttonId = null) => {
    const before = sender.outbox.length;
    await agent.handleMessage({ phone: PHONE, text, buttonId, senderName: "Test Client" });
    return sender.outbox.slice(before);
  };
  return { say, store, platform, session: () => store.load(PHONE) };
};

// ------------------------------------------------------------------ 1.3 the locked question rules
test("1.3 budget questions are caught in English, Hinglish and Hindi; a monthly ad spend is allowed", () => {
  for (const text of [
    "What is your budget for this?",
    "How much are you planning to spend on the website?",
    "Aap kitna invest karna chahenge?",
    "Aapka budget kitna hai?",
    "आपका बजट क्या है?",
    "Nice. How much can you afford to pay?",
  ]) assert.ok(isBudgetAsk(text), text);
  for (const text of ["How much content do you need?", "Kitne din mein chahiye?", "How much do you want to spend on Google ads each month?", "Ads pe mahine ka kitna kharch karenge?", "How many pages?"]) {
    assert.equal(budgetAskIn(text), "", text);
  }
  assert.equal(budgetAskIn("Great, a bakery! What is your budget?"), "What is your budget?");
  assert.deepEqual(LOCKED_QUESTION_RULES.map((rule) => rule.id), ["no_budget", "no_anything_else", "no_repeat"]);
});

test("1.3 'anything else?' in its usual forms", () => {
  for (const text of ["Anything else you'd like to add?", "Is there anything else?", "Kuch aur batana chahenge?", "Any other details you'd like to share?", "If not, reply No and I'll prepare your proposal."]) {
    assert.ok(anythingElseIn(text), text);
  }
  for (const text of ["What else does your shop sell?", "Which pages do you need?", "Do you have a logo?"]) assert.equal(anythingElseIn(text), "", text);
});

test("1.2 the same question in other words is the same question; different ones are not", () => {
  assert.ok(sameQuestion("What is your business called?", "And what is your business called?"));
  assert.ok(sameQuestion("Which pages do you need on the website?", "Which pages do you need for your website?"));
  assert.equal(sameQuestion("What is your business called?", "Which city are you in?"), false);
  assert.equal(repeatedQuestion("Nice! Which pages do you need?", ["What is your bakery called?", "Which pages do you need?"]), "Which pages do you need?");
  assert.equal(repeatedQuestion("Do you have a logo?", ["Which pages do you need?"]), "");
});

// ------------------------------------------------------------------ 1.7 the chat's language
// round 8 (B1): the 31 Dec "one language per chat" lock is replaced (senior's 2 Jan list 3.6): a whole
// message clearly in another language switches the chat; short words never do; an ask still switches.
test("1.7 (round 8) the chat follows a whole message in another language; short words and asks as before", () => {
  let state = { lang: "en" };
  const step = (text) => {
    const next = chatLanguage({ state, text });
    state = { lang: next.lang, langLocked: next.locked, ...(next.asked ? { langAsked: true } : {}) };
    return next.lang;
  };
  assert.equal(step("ok"), "en", "nothing clear yet");
  assert.equal(state.langLocked, false);
  assert.equal(step("Mujhe apni bakery ke liye website banwani hai"), "hinglish");
  assert.equal(state.langLocked, true);
  assert.equal(step("ok"), "hinglish", "a short ok never switches");
  assert.equal(step("50000"), "hinglish", "a number never switches");
  assert.equal(step("I need online orders and a menu page"), "en", "a whole English message switches the chat");
  assert.equal(step("Haan theek hai, kab tak ho jayega?"), "hinglish", "a whole Hinglish message switches it back");
  assert.equal(step("English please"), "en");
  assert.equal(step("Haan theek hai, kab tak ho jayega?"), "en", "an asked language holds");
  assert.equal(step("Hindi mein baat karo"), "hinglish", "a Roman-script ask → Hinglish");
  assert.equal(requestedLanguage("हिंदी में बात करें"), "hi");
  assert.equal(requestedLanguage("website hindi mein chahiye, english wali nahi"), null, "about the project, not the chat");
});

test("1.7 texts: the team's Hinglish text, else the built-in Hinglish, never the English edit in a Hinglish chat", () => {
  const own = { "price.first": "Most projects cost {range}.", "hinglish:summary.timeline": "Kab tak: {timeline}" };
  const hinglish = createTexts(own, "hinglish");
  assert.match(hinglish("price.first", { scenario: "Business website", range: "₹1 se ₹2", gst: 18, time: "2 hafte" }), /^Zyadatar/);
  assert.equal(hinglish("summary.timeline", { timeline: "2 hafte" }), "Kab tak: 2 hafte");
  assert.equal(createTexts(own, "en")("price.first", { range: "₹1 to ₹2" }), "Most projects cost ₹1 to ₹2.");
});

// ------------------------------------------------------------------ 1.9 the short summary
test("1.9 shortSummaryLines: at most 4 lines, every named feature, no copy of the first message, no 'Other details'", () => {
  const draft = {
    seed: "I need a website for my bakery in Pune, people should order cakes online",
    serviceName: "Web Development",
    features: ["Online ordering"],
    flow: {
      answers: {
        name: { q: "What's your name?", a: "Test Client" },
        pages: { q: "Which features do you need?", a: "Menu, Gallery and Contact form", multi: true },
        __extra: { q: "Other details", a: "Customers are mostly local", hidden: true },
        budget: { q: "What is your budget?", a: null, budgetSkip: true },
      },
    },
    timeline: "1 month",
    budget: 20000,
    budgetRecommended: false,
  };
  assert.deepEqual(summaryFeatures(draft), ["Online ordering", "Menu", "Gallery", "Contact form"]);
  const row = { low: 10000, high: 25000, time: "2 to 3 weeks" };
  const lines = shortSummaryLines({ state: draft, service: { name: "Web Development" }, row, language: "en" });
  assert.ok(lines.length <= MAX_SUMMARY_LINES);
  const text = lines.join("\n");
  for (const feature of ["Online ordering", "Menu", "Gallery", "Contact form"]) assert.match(text, new RegExp(feature));
  assert.doesNotMatch(text, /bakery in Pune|Other details|Customers are mostly local|Test Client/);
  assert.match(text, /1 month/);
  assert.match(text, /₹20,000/, "a budget the client named");
  // A recommended budget is not shown as theirs; the timeline falls back to the row's usual time, localised.
  const hinglish = shortSummaryLines({ state: { ...draft, timeline: "", budgetRecommended: true }, service: { name: "Web Development" }, row, language: "hinglish" }).join("\n");
  assert.match(hinglish, /2 se 3 hafte/);
  assert.doesNotMatch(hinglish, /₹20,000\b(?! se)/);
  assert.equal(localTimeline("2 to 3 weeks", "hi"), "2 से 3 हफ्ते");
});

test("1.9 the WhatsApp profile name is never the client's name", () => {
  assert.equal(knownClientName({ fullName: "WhatsApp User" }), "");
  assert.equal(knownClientName({ fullName: "Shop 24x7 🔥" }), "");
  assert.equal(knownClientName({ fullName: "Priya Shah" }), "Priya Shah");
});

// ------------------------------------------------------------------ 1.13 no self-pause
test("1.13 a client re-sending an answer to the bot's question is not a bot; a third copy still is", () => {
  const recent = [{ text: "We sell cakes and pastries" }];
  assert.equal(looksAutomated("We sell cakes and pastries", recent, { botAsked: true }), false);
  assert.equal(looksAutomated("We sell cakes and pastries", recent, { botAsked: false }), true);
  assert.equal(looksAutomated("We sell cakes and pastries", [...recent, { text: "We sell cakes and pastries" }], { botAsked: true }), true);
});

// ------------------------------------------------------------------ 1.4 / 1.6 in a chat
test("1.4 the first reply carries the price range on top of the first question; 1.6 the timeline is never 'To be discussed'", async () => {
  const user = { id: "c1", fullName: "Test Client", email: "client@example.com", role: "CLIENT", roles: ["CLIENT"], phone: PHONE };
  const run = setup({ platform: makePlatform({ user }) });
  await run.say("", "wa_new");
  let out = await run.say("", "wa_svc:website_uiux");
  assert.equal(out.length, 1, "one message: the range and the first question");
  assert.match(bodyOf(out[0]), /^Most \*[^*]+\* projects cost ₹[\d,]+ to ₹[\d,]+ \+ 18% GST \(usual time: [^)]+\)\. Your exact price comes with your proposal\.\n\n/);
  out = await run.say("A website for my cafe with a menu and a contact page");
  assert.ok(out.some((entry) => buttonIds(entry).some((id) => id.startsWith("wa_tl:"))), "the timeline buttons");
  out = await run.say("not sure");
  const { draft } = await run.session();
  assert.equal(draft.timelineAsked, true);
  assert.ok(draft.timeline && !/to be discussed/i.test(draft.timeline), String(draft.timeline));
  assert.ok(!out.some((entry) => buttonIds(entry).some((id) => id.startsWith("wa_tl:"))), "never asked twice");
  assert.doesNotMatch(allText(out), /To be discussed/);
});

test("1.4 the switch turns the first-reply range off", async () => {
  const user = { id: "c1", fullName: "Test Client", email: "client@example.com", role: "CLIENT", roles: ["CLIENT"], phone: PHONE };
  const run = setup({ platform: makePlatform({ user }), content: { settings: { questions: { showPriceRange: false } } } });
  await run.say("", "wa_new");
  const out = await run.say("", "wa_svc:website_uiux");
  assert.doesNotMatch(allText(out), /₹/);
});

// ------------------------------------------------------------------ 1.14 a client becomes an expert
test("1.14 an existing client asks for work: email (if needed), then the expert role in the same chat", async () => {
  const platform = makePlatform({ user: { id: "c1", fullName: "Test Client", email: "", role: "CLIENT", roles: ["CLIENT"], phone: PHONE } });
  const run = setup({ platform });
  let out = await run.say("I want to work as an expert");
  assert.equal((await run.session()).step, "exp_email");
  assert.ok(buttonIds(out.at(-1)).includes("wa_skip_email"));
  out = await run.say("me@example.com");
  assert.deepEqual(platform.box.roles, ["FREELANCER"]);
  assert.equal((await run.session()).mode, "freelancer");
  assert.match(allText(out), /profile|onboarding/i);
});

test("1.14 the switch off: no sign-up in the chat; a client's project words are never taken for it", async () => {
  const user = { id: "c1", fullName: "Test Client", email: "client@example.com", role: "CLIENT", roles: ["CLIENT"], phone: PHONE };
  let run = setup({ platform: makePlatform({ user }), content: { settings: { signup: { clientToExpert: false } } } });
  await run.say("I want to work as an expert");
  assert.notEqual((await run.session()).step, "exp_email");
  run = setup({ platform: makePlatform({ user }) });
  await run.say("Mujhe website ka kaam chahiye");
  assert.notEqual((await run.session()).mode, "freelancer");
});

// ------------------------------------------------------------------ 4.8 saved tests
test("4.8 saved tests take an optional budget and language; the new checks are listed", () => {
  const base = { name: "Cafe", serviceId: "website_uiux", steps: [{ type: "text", text: "Cafe website" }] };
  let { value, errors } = validateTests([{ ...base, budget: "₹15,000", language: "hinglish" }]);
  assert.deepEqual(errors, []);
  assert.equal(value[0].budget, 15000);
  assert.equal(value[0].language, "hinglish");
  ({ value, errors } = validateTests([{ ...base, budget: "lots", language: "fr" }]));
  assert.equal(errors.length, 1);
  assert.equal(value[0].budget, undefined);
  assert.equal(value[0].language, undefined);
  const ids = TEST_CHECKS.map((check) => check.id);
  for (const id of ["asks_known", "asks_budget", "anything_else", "asks_timeline", "above_budget", "language_switch"]) assert.ok(ids.includes(id), id);
});
