// Regressions found by the end-to-end run against a real database (Dec 2026). Each test names the
// failure it guards against.
import test from "node:test";
import assert from "node:assert/strict";

import { createAgent, titleFromMarkdown, RESTART_RE } from "../agent.js";
import { parseAnswer, normalizeQuestion } from "../question-flow.js";
import { createSessionStore } from "../session-store.js";
import { createWhatsappSender } from "../whatsapp-sender.js";
import { shouldAwaitAgentTurn, __testables } from "../index.js";
import { shouldAwaitWebhookWork } from "../config.js";

const SECRET = "s".repeat(40);
const CLIENT_PHONE = "919876543210";
const quiet = { info() {}, warn() {}, error() {} };

const WEBSITE_FLOW = {
  name: "Web Development",
  questions: [
    { slug: "requirements", text: "What are your requirements?", type: "input" },
    { slug: "site_type", text: "What type of website do you need?", type: "single_option", options: [{ label: "E-commerce store" }, { label: "Business website" }] },
    { slug: "budget", text: "What is your budget?", type: "input" },
    { slug: "launch", text: "When would you like to launch?", type: "single_option", options: [{ label: "Within 2 weeks" }, { label: "Within a month" }] },
  ],
};
const BRANDING_FLOW = {
  name: "Branding Kit",
  questions: [{ slug: "brand_stage", text: "At what stage is your brand?", type: "single_option", options: [{ label: "New brand" }, { label: "Rebranding" }] }],
};

const makePlatform = (overrides = {}) => {
  const users = new Map();
  const proposals = new Map();
  const projects = new Map();
  const calls = [];
  return {
    calls,
    users,
    proposals,
    projects,
    listServices: async () => [
      { id: "website_uiux", name: "Web Development" },
      { id: "branding", name: "Branding Kit" },
    ],
    getServiceFlow: async (key) => (key === "website_uiux" ? WEBSITE_FLOW : key === "branding" ? BRANDING_FLOW : null),
    findUserByPhone: async (phone) => [...users.values()].find((u) => u.phone === phone) || null,
    getUser: async (id) => users.get(id) || null,
    addUserRole: async (id, role) => {
      const user = users.get(id);
      user.roles = [...new Set([...(user.roles || []), role])];
      return user;
    },
    createWhatsappUser: async ({ phone, fullName, email, role }) => {
      calls.push(["createWhatsappUser", { phone, fullName, email, role }]);
      const user = { id: `u_${users.size + 1}`, fullName, email, role, roles: [role], phone };
      users.set(user.id, user);
      return { user, usedEmail: email };
    },
    listFreelancerProposals: async (userId) =>
      [...proposals.values()].filter((p) => p.freelancerId === userId).map((p) => ({ ...p, project: { id: p.projectId, title: "Cafe website", owner: { fullName: "Client" } } })),
    listClientProjects: async () => [],
    hasRecentAdminReply: async () => false,
    notifyAdminsOfHandoff: async () => 1,
    ...overrides,
  };
};

const setup = ({ llm = null, platform = makePlatform() } = {}) => {
  const store = createSessionStore({ forceMemory: true, logger: quiet });
  const sender = createWhatsappSender({ dryRun: true, logger: quiet });
  const agent = createAgent({ platform, store, sender, llm, frontendUrl: "https://catalance.test", jwtSecret: SECRET, logger: quiet });
  const say = async (phone, text, buttonId = null, senderName = "Ravi Kumar") => {
    const before = sender.outbox.length;
    const result = await agent.handleMessage({ phone, text, buttonId, senderName });
    return { result, out: sender.outbox.slice(before) };
  };
  return { agent, store, sender, platform, say };
};

const addClient = (platform, extra = {}) =>
  platform.users.set("c_1", { id: "c_1", fullName: "Ravi Kumar", email: "r@x.in", role: "CLIENT", roles: ["CLIENT"], phone: CLIENT_PHONE, ...extra });
const buttonIds = (entry) => (entry?.message.interactive?.action?.buttons || []).map((b) => b.reply.id);
const allText = (out) => out.map((entry) => entry.text || "").join("\n");

test("'start over' in the middle of the questionnaire restarts instead of becoming the answer", async () => {
  const platform = makePlatform();
  addClient(platform);
  const { say, store } = setup({ platform });
  await say(CLIENT_PHONE, "", "wa_svc:website_uiux");
  const { out } = await say(CLIENT_PHONE, "start over");
  const session = await store.load(CLIENT_PHONE);
  assert.equal(session.step, "wiz_service", "back to choosing a service");
  assert.equal(session.draft.flow, undefined, "the old questionnaire is gone");
  assert.match(allText(out), /services/i);
  assert.ok(RESTART_RE.test("Restart!") && RESTART_RE.test("new project") && !RESTART_RE.test("restart my old website"));
});

test("an emoji-only reply is not saved as a questionnaire answer", async () => {
  const question = normalizeQuestion(WEBSITE_FLOW.questions[1]);
  assert.deepEqual(parseAnswer(question, { text: "👍🔥" }), { ok: false });
  assert.deepEqual(parseAnswer(question, { text: "..." }), { ok: false });
  assert.equal(parseAnswer(question, { text: "2" }).value, "Business website");

  const platform = makePlatform();
  addClient(platform);
  const { say, store } = setup({ platform });
  await say(CLIENT_PHONE, "", "wa_svc:website_uiux");
  const { out } = await say(CLIENT_PHONE, "👍");
  assert.match(allText(out), /Please pick an option or type your answer/);
  assert.deepEqual((await store.load(CLIENT_PHONE)).draft.flow.answers, {});
});

test("a request for a different service mid-questionnaire asks before treating it as an answer", async () => {
  const platform = makePlatform();
  addClient(platform);
  const { say, store } = setup({ platform });
  await say(CLIENT_PHONE, "", "wa_svc:website_uiux");
  let { out } = await say(CLIENT_PHONE, "I need a logo and brand identity for my new cafe");
  assert.deepEqual(buttonIds(out[0]), ["wa_newseed", "wa_qtext:0"]);
  assert.deepEqual((await store.load(CLIENT_PHONE)).draft.flow.answers, {}, "nothing saved yet");

  ({ out } = await say(CLIENT_PHONE, "", "wa_newseed"));
  const session = await store.load(CLIENT_PHONE);
  assert.equal(session.draft.serviceKey, "branding");
  assert.match(session.draft.seed, /logo and brand identity/);
  assert.match(allText(out), /Branding Kit/);
});

test("'Use as answer' keeps the typed text as the answer to the current question", async () => {
  const platform = makePlatform();
  addClient(platform);
  const { say, store } = setup({ platform });
  await say(CLIENT_PHONE, "", "wa_svc:website_uiux");
  await say(CLIENT_PHONE, "I need a logo shown on every page of my website");
  await say(CLIENT_PHONE, "", "wa_qtext:0");
  const { draft } = await store.load(CLIENT_PHONE);
  assert.equal(draft.serviceKey, "website_uiux");
  assert.match(draft.flow.answers.requirements.a, /logo shown on every page/);
});

test("onboarding: a greeting is not taken as the name, and a first-message project continues after sign-up", async () => {
  const platform = makePlatform();
  const { say, store } = setup({ platform });
  // No WhatsApp profile name: the need is clear, so no welcome; only the name is asked, once.
  let { out } = await say(CLIENT_PHONE, "I need a website for my bakery with online orders", null, null);
  assert.match(allText(out), /full name/i);
  assert.doesNotMatch(allText(out), /email/i);
  ({ out } = await say(CLIENT_PHONE, "hi", null, null));
  assert.match(allText(out), /full name/i);
  ({ out } = await say(CLIENT_PHONE, "yes", null, null));
  assert.match(allText(out), /full name/i);
  ({ out } = await say(CLIENT_PHONE, "Han Solo", null, null));
  assert.deepEqual(platform.calls.find((c) => c[0] === "createWhatsappUser")[1], { phone: CLIENT_PHONE, fullName: "Han Solo", email: null, role: "CLIENT" });
  const session = await store.load(CLIENT_PHONE);
  assert.equal(session.draft.serviceKey, "website_uiux", "the questionnaire started from the first message");
  assert.match(session.draft.seed, /bakery/);
  assert.match(allText(out), /Web Development/);
});

test("help first: a new number's clear first message makes the account with the WhatsApp name and starts the questions", async () => {
  const platform = makePlatform();
  const { say, store } = setup({ platform });
  const { out } = await say(CLIENT_PHONE, "I need a website for my bakery with online orders");
  assert.deepEqual(platform.calls.find((c) => c[0] === "createWhatsappUser")[1], { phone: CLIENT_PHONE, fullName: "Ravi Kumar", email: null, role: "CLIENT" });
  assert.doesNotMatch(allText(out), /full name|email|Hire an expert/i, "nothing asked first, no welcome");
  assert.match(allText(out), /Web Development/);
  assert.equal((await store.load(CLIENT_PHONE)).step, "q_flow");
});

test("a plain model answer comes with menu buttons so the client is never stuck", async () => {
  const platform = makePlatform();
  addClient(platform);
  const llm = { complete: async () => ({ content: "Sorry, I didn't get that. How can I help?" }) };
  const { say } = setup({ platform, llm });
  const { out } = await say(CLIENT_PHONE, "asdfgh qwerty");
  assert.equal(out.length, 1);
  assert.match(out[0].text, /didn't get that/);
  assert.deepEqual(buttonIds(out[0]), ["wa_new", "wa_projects", "wa_human"]);
});

test("without the model, a question does not start a project", async () => {
  const platform = makePlatform();
  addClient(platform);
  const { say, store } = setup({ platform, llm: null });
  const { out } = await say(CLIENT_PHONE, "how long does a website take to build?");
  assert.notEqual((await store.load(CLIENT_PHONE)).step, "q_flow");
  assert.deepEqual(buttonIds(out[0]), ["wa_new", "wa_projects", "wa_human"]);
  assert.match(out[0].text, /Talk to a human/);
});

test("a question while choosing a service is answered, then the service list comes back", async () => {
  const platform = makePlatform();
  addClient(platform);
  const llm = { complete: async () => ({ content: "Payments are made in **milestones** through Catalance." }) };
  const { say, store } = setup({ platform, llm });
  await say(CLIENT_PHONE, "", "wa_new");
  const { out } = await say(CLIENT_PHONE, "how do payments work?");
  assert.match(out[0].text, /\*milestones\*[\s\S]*which service/i);
  assert.equal((await store.load(CLIENT_PHONE)).step, "wiz_service");
});

test("a freelancer who is hiring can type 'freelancer' or 'my invites' to get back", async () => {
  const platform = makePlatform();
  platform.users.set("f_1", { id: "f_1", fullName: "Asha Rao", email: "a@x.in", role: "FREELANCER", roles: ["FREELANCER", "CLIENT"], phone: "919111111111" });
  platform.proposals.set("p_1", { id: "p_1", projectId: "proj_1", freelancerId: "f_1", status: "PENDING", amount: 1000 });
  const { say, store } = setup({ platform });
  await say("919111111111", "hire");
  assert.equal((await store.load("919111111111")).step, "wiz_service");
  let { out } = await say("919111111111", "freelancer");
  assert.match(allText(out), /Get-hired mode is on/);
  await say("919111111111", "hire");
  ({ out } = await say("919111111111", "my invites"));
  const rows = (out.at(-1).message.interactive?.action?.sections || []).flatMap((s) => s.rows.map((r) => r.title));
  assert.ok(rows.some((title) => /Cafe website/.test(title)), `invites listed: ${rows.join(", ")}`);
  assert.equal((await store.load("919111111111")).mode, "freelancer");
});

test("project title follows the website: Project Name, heading, then Business Name", () => {
  assert.equal(titleFromMarkdown("Client Name: Karan\n\nBusiness Name: Karan’s Restaurant\n\nService Type: Web"), "Karan’s Restaurant");
  assert.equal(titleFromMarkdown("# Project Proposal\n\n**Project Title:** Cafe ordering app"), "Cafe ordering app");
  assert.equal(titleFromMarkdown("# Bakery shop\nBusiness Name: Ravi"), "Bakery shop");
  assert.equal(titleFromMarkdown("Business Name: Ravi's Bakery", { useBusinessName: false }), null);
  assert.equal(titleFromMarkdown("# Proposal"), null);
});

test("the client's own name is never the project title (Dec 19: a project titled 'Ravindra Nath Jha')", () => {
  const exclude = ["Ravindra Nath Jha"];
  assert.equal(titleFromMarkdown("# Ravindra Nath Jha\n\nBusiness Name: Pubesto", { useBusinessName: false, exclude }), null);
  assert.equal(titleFromMarkdown("# RAVINDRA NATH JHA\n\nBusiness Name: Pubesto", { exclude }), "Pubesto");
  assert.equal(titleFromMarkdown("**Project Name:** Ravindra Nath Jha\n# Pubesto store", { exclude }), "Pubesto store");
  assert.equal(titleFromMarkdown("# Pubesto online store", { exclude }), "Pubesto online store");
});

test("session store status is true before the first message when the table is missing", async () => {
  const missing = Object.assign(new Error("The table `public.whatsapp_agent_sessions` does not exist in the current database."), { code: "P2021" });
  const fail = async () => {
    throw missing;
  };
  const store = createSessionStore({ prisma: { whatsAppAgentSession: { findFirst: fail, findUnique: fail, upsert: fail } }, logger: { warn() {} } });
  assert.equal(store.kind, "prisma", "unknown until checked");
  assert.equal(await store.probe(), "memory");
  assert.equal(store.persistent, false);

  const ok = createSessionStore({ prisma: { whatsAppAgentSession: { findFirst: async () => null } } });
  assert.equal(await ok.probe(), "prisma");
});

test("webhook turn handling: background on the VPS, awaited on Vercel, one turn at a time per phone", async () => {
  assert.equal(shouldAwaitAgentTurn({}), false);
  assert.equal(shouldAwaitAgentTurn({ VERCEL: "1" }), true);
  assert.equal(shouldAwaitAgentTurn({ WHATSAPP_AI_AGENT_AWAIT_TURN: "true" }), true);
  // The webhook uses the same rule for the old bot and the staging forward (Dec 21: old-bot replies
  // left the frozen Vercel function 70-130 s late, only when another webhook woke it, or never).
  assert.equal(shouldAwaitWebhookWork({ VERCEL: "1" }), true);
  assert.equal(shouldAwaitWebhookWork({}), false);

  const { runInPhoneQueue, phoneQueues } = __testables;
  const order = [];
  const slow = runInPhoneQueue("+91 98765 43210", async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    order.push("first");
  });
  const fast = runInPhoneQueue("919876543210".slice(-12), async () => order.push("second"));
  const other = runInPhoneQueue("919000000000", async () => order.push("other phone"));
  await Promise.all([slow, fast, other]);
  assert.deepEqual(order, ["other phone", "first", "second"], "same phone waits; another phone does not");
  const failing = runInPhoneQueue("911111111111", async () => {
    throw new Error("boom");
  });
  await assert.rejects(failing);
  assert.equal(await runInPhoneQueue("911111111111", async () => "still runs"), "still runs");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(phoneQueues.size, 0, "queues are cleaned up");
});

test("questions about a service are answered, requests for one start a project (English + Hinglish)", async () => {
  const { looksLikeProjectRequest } = await import("../question-flow.js");
  for (const text of ["Can you build me a website?", "I need a website for my cafe", "website", "kya aap meri website bana sakte ho?", "mujhe website chahie"]) {
    assert.equal(looksLikeProjectRequest(text), true, text);
  }
  for (const text of ["how much does it cost to build a website?", "can you tell me how long a website takes to build?", "what is SEO?", "kya hai SEO?"]) {
    assert.equal(looksLikeProjectRequest(text), false, text);
  }
});
