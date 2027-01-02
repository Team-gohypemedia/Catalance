import test from "node:test";
import assert from "node:assert/strict";

import { createAgent, parseBudgetInr, parseButtonId, isDraftComplete } from "../agent.js";
import { createSessionStore } from "../session-store.js";
import { createWhatsappSender } from "../whatsapp-sender.js";
import { verifyMagicLinkToken } from "../magic-link.js";

const SECRET = "s".repeat(40);
const CLIENT_PHONE = "919876543210";
const FREELANCER_PHONE = "919111111111";
const quiet = { info() {}, warn() {}, error() {} };

const makePlatform = (overrides = {}) => {
  const users = new Map([["fl_1", { id: "fl_1", fullName: "Asha Rao", email: "asha@x.in", role: "FREELANCER", roles: ["FREELANCER"], phone: FREELANCER_PHONE }]]);
  const projects = new Map();
  const proposals = new Map();
  const calls = [];
  const platform = {
    calls,
    users,
    projects,
    proposals,
    listServices: async () => [
      { id: "website_uiux", name: "Web Development" },
      { id: "app_development", name: "App Development (Android / iOS / Cross-Platform)" },
    ],
    findUserByPhone: async (phone) => [...users.values()].find((u) => u.phone === phone) || null,
    getUser: async (id) => users.get(id) || null,
    createWhatsappUser: async ({ phone, fullName, email, role }) => {
      calls.push(["createWhatsappUser", { phone, fullName, email, role }]);
      const user = { id: `u_${users.size + 1}`, fullName, email, role, roles: [role], phone };
      users.set(user.id, user);
      return { user, usedEmail: email };
    },
    generateProposalMarkdown: async ({ draft }) => ({ markdown: `# ${draft.title}\n\n## Overview\n${draft.description}`, aiGenerated: true }),
    createProjectFromDraft: async ({ user, draft, markdown }) => {
      calls.push(["createProjectFromDraft", { draft, markdown }]);
      const project = { id: `proj_${projects.size + 1}`, ownerId: user.id, title: draft.title, budget: draft.budget, status: "OPEN", description: draft.description, timeline: draft.timeline };
      projects.set(project.id, project);
      return project;
    },
    updateProjectFromDraft: async ({ projectId, draft }) => {
      calls.push(["updateProjectFromDraft", { projectId, draft }]);
      Object.assign(projects.get(projectId), { budget: draft.budget, timeline: draft.timeline });
      return { id: projectId };
    },
    getProject: async (id) => projects.get(id) || null,
    matchFreelancers: async () => [
      { id: "fl_1", name: "Asha Rao", title: "Full-stack developer", score: 92, skills: ["React", "Node"], rating: 4.8, experience: "5 years", rate: 1500, bio: "Builds shops.", reason: "" },
      { id: "fl_2", name: "Studio Nine", title: "Agency", score: 85, skills: ["Shopify"], rating: null, experience: "", rate: null, bio: "", reason: "" },
    ],
    findFreelancerMarketplaceId: async () => "mk_1",
    sendProposalToFreelancer: async ({ user, projectId, freelancerId }) => {
      calls.push(["sendProposalToFreelancer", { userId: user.id, projectId, freelancerId }]);
      const proposal = { id: `prop_${proposals.size + 1}`, projectId, freelancerId, status: "PENDING", amount: 30000 };
      proposals.set(proposal.id, proposal);
      return { proposal, project: projects.get(projectId) };
    },
    getProposalDetails: async (id) => {
      const proposal = proposals.get(id);
      if (!proposal) return null;
      const project = projects.get(proposal.projectId);
      const owner = users.get(project.ownerId);
      const freelancer = users.get(proposal.freelancerId);
      return {
        ...proposal,
        freelancer: { id: freelancer.id, fullName: freelancer.fullName, phoneNumber: freelancer.phone },
        project: { ...project, owner: { id: owner.id, fullName: owner.fullName, phoneNumber: owner.phone } },
      };
    },
    updateProposalStatusAs: async ({ proposalId, status, rejectionReasonKey }) => {
      calls.push(["updateProposalStatusAs", { proposalId, status, rejectionReasonKey }]);
      const proposal = proposals.get(proposalId);
      proposal.status = status === "ACCEPTED" ? "QUOTED" : status;
      return proposal;
    },
    listClientProjects: async (userId) => [...projects.values()].filter((p) => p.ownerId === userId).map((p) => ({ ...p, _count: { proposals: 0 } })),
    listProjectProposals: async () => [],
    listFreelancerProposals: async (userId) =>
      [...proposals.values()].filter((p) => p.freelancerId === userId).map((p) => ({ ...p, project: { id: p.projectId, title: projects.get(p.projectId).title, owner: { fullName: "Client" } } })),
    hasRecentAdminReply: async () => false,
    notifyAdminsOfHandoff: async () => 1,
    ...overrides,
  };
  return platform;
};

const setup = ({ llm = null, platform = makePlatform() } = {}) => {
  const store = createSessionStore({ forceMemory: true, logger: quiet });
  const sender = createWhatsappSender({ dryRun: true, logger: quiet });
  const agent = createAgent({ platform, store, sender, llm, frontendUrl: "https://catalance.test", jwtSecret: SECRET, logger: quiet });
  const say = async (phone, text, buttonId = null) => {
    const before = sender.outbox.length;
    const result = await agent.handleMessage({ phone, text, buttonId, senderName: "Ravi Kumar" });
    return { result, out: sender.outbox.slice(before) };
  };
  return { agent, store, sender, platform, say };
};

const buttonIds = (entry) => (entry.message.interactive?.action?.buttons || []).map((b) => b.reply.id);
const rowIds = (entry) => (entry.message.interactive?.action?.sections || []).flatMap((s) => s.rows.map((r) => r.id));

test("helpers", () => {
  assert.equal(parseBudgetInr("around 50k"), 50000);
  assert.equal(parseBudgetInr("1.5 lakh"), 150000);
  assert.equal(parseBudgetInr("₹75,000"), 75000);
  assert.equal(parseBudgetInr("2 cr"), 20000000);
  assert.equal(parseBudgetInr("no idea"), null);
  assert.deepEqual(parseButtonId("wa_decr:p1:scope_unclear"), { action: "decr", args: ["p1", "scope_unclear"] });
  assert.equal(parseButtonId("btn_menu"), null);
  assert.equal(isDraftComplete({ serviceKey: "x", description: "a long description", budget: 1, timeline: "1 month" }), true);
});

test("unknown number: a greeting gets the welcome; a client is signed up with the WhatsApp name, nothing asked", async () => {
  const { say, platform, store } = setup();
  let { out } = await say(CLIENT_PHONE, "hi");
  assert.deepEqual(buttonIds(out[0]), ["wa_role:client", "wa_role:freelancer"]);
  ({ out } = await say(CLIENT_PHONE, "", "wa_role:client"));
  // Help first: the profile name is used and the email waits until after the first proposal.
  assert.deepEqual(platform.calls.find((c) => c[0] === "createWhatsappUser")[1], { phone: CLIENT_PHONE, fullName: "Ravi Kumar", email: null, role: "CLIENT" });
  assert.deepEqual(buttonIds(out[0]), ["wa_new", "wa_projects", "wa_human"]);
  assert.equal(out.length, 1);
  const session = await store.load(CLIENT_PHONE);
  assert.equal(session.mode, "client");
  assert.ok(session.userId);
});

test("unknown number without a WhatsApp name: a client is asked the name once, never the email", async () => {
  const { agent, sender, platform } = setup();
  const say = async (text, buttonId = null) => {
    const before = sender.outbox.length;
    await agent.handleMessage({ phone: CLIENT_PHONE, text, buttonId, senderName: null });
    return sender.outbox.slice(before);
  };
  await say("hi");
  let out = await say("", "wa_role:client");
  assert.match(out[0].text, /full name/);
  out = await say("Ravi Kumar");
  assert.deepEqual(platform.calls.find((c) => c[0] === "createWhatsappUser")[1], { phone: CLIENT_PHONE, fullName: "Ravi Kumar", email: null, role: "CLIENT" });
  assert.deepEqual(buttonIds(out[0]), ["wa_new", "wa_projects", "wa_human"]);
});

test("new freelancer gets a magic link to complete the profile", async () => {
  const { say } = setup();
  await say("919222222222", "hello");
  await say("919222222222", "", "wa_role:freelancer");
  await say("919222222222", "Meera Iyer");
  const { out } = await say("919222222222", "", "wa_skip_email");
  const cta = out.find((entry) => entry.message.interactive?.type === "cta_url");
  const url = new URL(cta.message.interactive.action.parameters.url);
  assert.equal(url.pathname, "/wa/continue");
  assert.equal(verifyMagicLinkToken(url.searchParams.get("token"), { jwtSecret: SECRET }).redirectTo, "/freelancer/onboarding");
});

test("guided flow without LLM: draft → proposal → match → send → freelancer accepts → client notified", async () => {
  const { say, platform, store } = setup();
  platform.users.set("c_1", { id: "c_1", fullName: "Ravi Kumar", email: "r@x.in", role: "CLIENT", roles: ["CLIENT"], phone: CLIENT_PHONE });

  let { out } = await say(CLIENT_PHONE, "", "wa_new");
  assert.ok(rowIds(out[0]).includes("wa_svc:website_uiux"));
  ({ out } = await say(CLIENT_PHONE, "", "wa_svc:website_uiux"));
  assert.match(out[0].text, /Describe what you need/);
  ({ out } = await say(CLIENT_PHONE, "An online store for my bakery with cake ordering, payments, delivery slots"));
  // The budget is never asked: straight to the timeline.
  assert.deepEqual(buttonIds(out[0]), ["wa_tl:t1", "wa_tl:t2", "wa_tl:t3"]);
  ({ out } = await say(CLIENT_PHONE, "", "wa_tl:t2"));
  // Round 4 (B1): one price from the price table (online store, Shopify or WooCommerce) with [Accept ₹X].
  assert.deepEqual(buttonIds(out[0]), ["wa_accept:36000", "wa_new", "wa_human"]);
  assert.match(out[0].text, /Your price: \*₹36,000\* \+ 18% GST/);
  // The client's own budget: the one price never goes above it.
  ({ out } = await say(CLIENT_PHONE, "budget 20000"));
  assert.match(out[0].text, /Your price: \*₹20,000\* \+ 18% GST/);
  assert.deepEqual(buttonIds(out[0])[0], "wa_accept:20000");

  ({ out } = await say(CLIENT_PHONE, "", "wa_accept:20000"));
  assert.match(out[0].text, /Writing your proposal/);
  const created = platform.calls.find((c) => c[0] === "createProjectFromDraft")[1];
  assert.equal(created.draft.serviceKey, "website_uiux");
  assert.equal(created.draft.budget, 20000, "the accepted price");
  assert.equal(created.draft.timeline, "1 month");
  // The one price, saved for the website too; no payment step without the sales flow, so the card
  // offers the proposal, Edit and the team. No experts before the 20% payment.
  assert.match(created.markdown, /## Price\n\n### ₹20,000 \+ 18% GST/);
  assert.doesNotMatch(created.markdown, /Recommended|Smaller start/);
  assert.match(created.markdown, /20% to start, 40% after the design is approved and 40% before going live[\s\S]*within 48 hours, you get a full refund/);
  assert.match(out.map((entry) => entry.text).join("\n"), /Your price: \*₹20,000\* \+ 18% GST/);
  const card = out.find((entry) => buttonIds(entry).length);
  assert.deepEqual(buttonIds(card), ["wa_site:project:proj_1", "wa_edit:proj_1", "wa_human"]);
  assert.ok(!out.some((entry) => buttonIds(entry).some((id) => id.startsWith("wa_find"))));

  // A "Find experts" tap from an older card still works.
  ({ out } = await say(CLIENT_PHONE, "", "wa_find:proj_1"));
  assert.deepEqual(rowIds(out[0]), ["wa_fl:fl_1", "wa_fl:fl_2"]);

  ({ out } = await say(CLIENT_PHONE, "", "wa_fl:fl_1"));
  assert.deepEqual(buttonIds(out[0]), ["wa_send:fl_1", "wa_prof:fl_1", "wa_back"]);
  assert.match(out[0].text, /Asha Rao[\s\S]*92%/);

  // An id that was never in the match list is refused (no proposal sent).
  await say(CLIENT_PHONE, "", "wa_send:fl_999");
  assert.equal(platform.calls.filter((c) => c[0] === "sendProposalToFreelancer").length, 0);

  ({ out } = await say(CLIENT_PHONE, "", "wa_send:fl_1"));
  assert.deepEqual(platform.calls.find((c) => c[0] === "sendProposalToFreelancer")[1], { userId: "c_1", projectId: "proj_1", freelancerId: "fl_1" });
  assert.match(out[0].text, /sent to \*Asha Rao\*/);
  const invite = out.find((entry) => entry.to === FREELANCER_PHONE);
  assert.deepEqual(buttonIds(invite), ["wa_acc:prop_1", "wa_dec:prop_1", "wa_view:prop_1"]);

  // Freelancer taps Accept on their phone.
  ({ out } = await say(FREELANCER_PHONE, "Accept", "wa_acc:prop_1"));
  assert.deepEqual(platform.calls.find((c) => c[0] === "updateProposalStatusAs")[1], { proposalId: "prop_1", status: "ACCEPTED", rejectionReasonKey: undefined });
  assert.match(out[0].text, /quote/);
  const clientUpdate = out.find((entry) => entry.to === CLIENT_PHONE);
  assert.deepEqual(buttonIds(clientUpdate), ["wa_site:project:proj_1", "wa_proj:proj_1"]);
  assert.equal((await store.load(FREELANCER_PHONE)).mode, "freelancer");
});

test("freelancer decline asks for a reason and passes the reason key", async () => {
  const { say, platform } = setup();
  platform.users.set("c_1", { id: "c_1", fullName: "Ravi", email: "r@x.in", role: "CLIENT", roles: ["CLIENT"], phone: CLIENT_PHONE });
  platform.projects.set("proj_9", { id: "proj_9", ownerId: "c_1", title: "App", budget: 1, status: "OPEN" });
  platform.proposals.set("prop_9", { id: "prop_9", projectId: "proj_9", freelancerId: "fl_1", status: "PENDING", amount: 1000 });
  let { out } = await say(FREELANCER_PHONE, "", "wa_dec:prop_9");
  assert.ok(rowIds(out[0]).includes("wa_decr:prop_9:scope_unclear"));
  ({ out } = await say(FREELANCER_PHONE, "", "wa_decr:prop_9:scope_unclear"));
  assert.deepEqual(platform.calls.at(-1), ["updateProposalStatusAs", { proposalId: "prop_9", status: "REJECTED", rejectionReasonKey: "scope_unclear" }]);
  assert.deepEqual(buttonIds(out.find((e) => e.to === CLIENT_PHONE)), ["wa_find:proj_9", "wa_projects"]);
});

test("another user's proposal cannot be answered", async () => {
  const { say, platform } = setup();
  platform.users.set("c_1", { id: "c_1", fullName: "Ravi", email: "r@x.in", role: "CLIENT", roles: ["CLIENT"], phone: CLIENT_PHONE });
  platform.projects.set("proj_9", { id: "proj_9", ownerId: "c_1", title: "App", budget: 1, status: "OPEN" });
  platform.proposals.set("prop_9", { id: "prop_9", projectId: "proj_9", freelancerId: "fl_1", status: "PENDING", amount: 1000 });
  const { out } = await say(CLIENT_PHONE, "", "wa_acc:prop_9");
  assert.match(out[0].text, /couldn't find that proposal/);
  assert.equal(platform.calls.filter((c) => c[0] === "updateProposalStatusAs").length, 0);
});

test("admin reply pauses the agent", async () => {
  const { say } = setup({ platform: makePlatform({ hasRecentAdminReply: async () => true }) });
  const { result, out } = await say(CLIENT_PHONE, "hi");
  assert.equal(result.status, "paused");
  assert.equal(out.length, 0);
});

// The questionnaire an admin set for Web Development (Admin → Service Questions), with a branch:
// e-commerce sites are asked about products, everyone else about pages.
const WEBSITE_FLOW = {
  id: "website_uiux",
  name: "Web Development",
  aiPrompt: "Keep proposals practical.",
  aiGlossary: "",
  proposalStructure: "## Overview\n## Scope",
  proposalPrompt: "",
  questions: [
    {
      slug: "website_type",
      text: "What type of website do you need?",
      type: "single_option",
      options: [{ label: "E-commerce store", value: "ecommerce" }, { label: "Business website", value: "business" }, { label: "Portfolio", value: "portfolio" }],
      required: true,
      logic: [{ condition: "equals", value: "ecommerce", nextQuestionSlug: "product_count" }],
      nextQuestionSlug: "page_count",
    },
    { slug: "product_count", text: "How many products will you sell?", type: "input", required: true, nextQuestionSlug: "features" },
    { slug: "page_count", text: "How many pages do you need?", type: "input", required: true },
    { slug: "features", text: "Which features do you need?", type: "multi_option", options: ["Online payments", "Order tracking", "Blog", "Live chat"], required: false },
    { slug: "budget", text: "What is your budget?", type: "single_option", options: ["Under ₹25k", "₹25k – ₹1L", "Above ₹1L"], required: true },
    { slug: "timeline", text: "What is your timeline?", type: "input", required: true },
  ],
};

const withQuestionnaire = (overrides = {}) =>
  makePlatform({ getServiceFlow: async (key) => (key === "website_uiux" ? WEBSITE_FLOW : null), ...overrides });

const addClient = (platform) =>
  platform.users.set("c_1", { id: "c_1", fullName: "Ravi Kumar", email: "r@x.in", role: "CLIENT", roles: ["CLIENT"], phone: CLIENT_PHONE });

test("admin questionnaire: asked one by one with branching, review, change an answer, then proposal with the answers", async () => {
  const generated = [];
  const platform = withQuestionnaire({
    generateProposalMarkdown: async (args) => {
      generated.push(args);
      return { markdown: "# Online cake store for Ravi's bakery\n\n## Overview\nShop.", aiGenerated: true };
    },
  });
  addClient(platform);
  const { say, store } = setup({ platform });

  let { out } = await say(CLIENT_PHONE, "", "wa_new");
  assert.ok(rowIds(out[0]).includes("wa_svc:website_uiux"));

  ({ out } = await say(CLIENT_PHONE, "", "wa_svc:website_uiux"));
  assert.match(out[0].text, /Web Development[\s\S]*What type of website do you need\?/);
  assert.deepEqual(buttonIds(out[0]), ["wa_qa:0:0", "wa_qa:0:1", "wa_qa:0:2"]);

  // "E-commerce store" (value "ecommerce") follows the admin's branch to the products question.
  ({ out } = await say(CLIENT_PHONE, "E-commerce store", "wa_qa:0:0"));
  assert.match(out[0].text, /How many products will you sell\?/);

  ({ out } = await say(CLIENT_PHONE, "about 40 cakes"));
  assert.match(out[0].text, /Which features do you need\?[\s\S]*1\. Online payments[\s\S]*4\. Live chat/);
  // Round 4: an optional question says "type skip" (no Skip button), so the buttons stay for options.
  assert.deepEqual(buttonIds(out[0]), [], "optional question: no Skip button");
  assert.match(out[0].text, /Type \*skip\* if it doesn't apply/);

  // The admin's budget question is passed over (the budget is never asked): straight to the timeline.
  ({ out } = await say(CLIENT_PHONE, "1, 2"));
  assert.match(out[0].text, /What is your timeline\?/);
  assert.doesNotMatch(out[0].text, /budget/i);

  ({ out } = await say(CLIENT_PHONE, "6 weeks"));
  // Round 4 (B1): the short summary with the one price and [Accept ₹X] [Change answers] [Talk to a human].
  // round 8 (B3, 3.5): the card's first line is the project's name; the client's features are in "What's included".
  assert.match(out[0].text, /• Online payments\n• Order tracking/);
  assert.match(out[0].text, /Your price: \*₹36,000\* \+ 18% GST/, "a store: the price table's price");
  assert.doesNotMatch(out[0].text, /What is your budget/, "the passed-over budget question is not listed");
  assert.doesNotMatch(out[0].text, /How many pages/, "the other branch is never asked");
  assert.deepEqual(buttonIds(out[0]), ["wa_accept:36000", "wa_qedit", "wa_human"]);

  ({ out } = await say(CLIENT_PHONE, "", "wa_qedit"));
  assert.deepEqual(rowIds(out[0]), ["wa_qre:0", "wa_qre:1", "wa_qre:3", "wa_qre:5"]);
  ({ out } = await say(CLIENT_PHONE, "", "wa_qre:5"));
  assert.match(out[0].text, /new answer[\s\S]*What is your timeline\?/);
  ({ out } = await say(CLIENT_PHONE, "2 months"));
  assert.equal((await store.load(CLIENT_PHONE)).draft.timeline, "2 months", "the new answer is saved");
  // round 6 (R5): the price message shows only the chosen price row's time.
  assert.match(out[0].text, /Timeline: 2 to 3 weeks/);
  assert.doesNotMatch(out[0].text, /2 months/);

  ({ out } = await say(CLIENT_PHONE, "yes"));
  assert.match(out[0].text, /Writing your proposal/);
  const [{ draft, service, chatHistory }] = generated;
  assert.equal(service.proposalStructure, "## Overview\n## Scope", "the admin's proposal template is used");
  assert.equal(draft.budget, 36000);
  assert.equal(draft.budgetAccepted, true, "'yes' at the price is Accept");
  assert.equal(draft.timeline, "2 months");
  assert.ok(!chatHistory.some((entry) => entry.content === "What is your budget?"), "the proposal writer never sees the passed-over budget question");
  assert.equal(draft.flow.answers.features.a, "Online payments, Order tracking");
  assert.ok(chatHistory.some((entry) => entry.role === "assistant" && entry.content === "What type of website do you need?"));
  const created = platform.calls.find((c) => c[0] === "createProjectFromDraft")[1];
  // round 6 (R5): the title follows the rule (business name, else business type and service), never the
  // writer's heading; no name or type was given here, so it is the service.
  assert.equal(created.draft.title, "Web Development", "project title from the rule, not the writer's heading");
  assert.match(created.markdown, /^# Web Development$/m, "the proposal's heading says the same");
  assert.match(created.draft.description, /How many products will you sell\?: about 40 cakes/);
  assert.deepEqual(buttonIds(out.find((entry) => buttonIds(entry).length)), ["wa_site:project:proj_1", "wa_edit:proj_1", "wa_human"]);

  // And the rest of the journey: match → send.
  ({ out } = await say(CLIENT_PHONE, "", "wa_find:proj_1"));
  assert.deepEqual(rowIds(out[0]), ["wa_fl:fl_1", "wa_fl:fl_2"]);
  await say(CLIENT_PHONE, "", "wa_fl:fl_1");
  ({ out } = await say(CLIENT_PHONE, "", "wa_send:fl_1"));
  assert.match(out[0].text, /sent to \*Asha Rao\*/);
  assert.equal((await store.load(CLIENT_PHONE)).step, "proposal_ready");
});

test("questionnaire: required answers cannot be skipped, optional ones can, stale buttons are ignored", async () => {
  const platform = withQuestionnaire();
  addClient(platform);
  const { say } = setup({ platform });
  await say(CLIENT_PHONE, "", "wa_svc:website_uiux");

  let { out } = await say(CLIENT_PHONE, "skip");
  assert.match(out[0].text, /What type of website/, "'skip' on a required option question is not accepted as a skip");

  ({ out } = await say(CLIENT_PHONE, "2"));
  assert.match(out[0].text, /How many pages do you need\?/, "typed number picks Business website → default next question");

  ({ out } = await say(CLIENT_PHONE, "", "wa_qa:0:0"));
  assert.match(out[0].text, /earlier question[\s\S]*How many pages/);

  ({ out } = await say(CLIENT_PHONE, "", "wa_qskip:2"));
  assert.match(out[0].text, /needed for your proposal[\s\S]*How many pages/);

  ({ out } = await say(CLIENT_PHONE, "5 pages"));
  ({ out } = await say(CLIENT_PHONE, "skip"));
  assert.match(out[0].text, /What is your timeline\?/, "optional features question skipped by typing skip; the budget question is passed over");

  ({ out } = await say(CLIENT_PHONE, "what is the difference?"));
  assert.match(out[0].text, /type \*agent\*[\s\S]*What is your timeline\?/, "a side question is not taken as the answer");

  ({ out } = await say(CLIENT_PHONE, "hello"));
  assert.match(out[0].text, /Welcome back[\s\S]*What is your timeline\?/, "a greeting resumes the questionnaire");

  ({ out } = await say(CLIENT_PHONE, "menu"));
  assert.deepEqual(buttonIds(out[0]), ["wa_new", "wa_projects", "wa_human"]);
});

test("a plain project message starts that service's questionnaire without the LLM", async () => {
  const platform = withQuestionnaire();
  addClient(platform);
  const { say, store } = setup({ platform });
  const { out } = await say(CLIENT_PHONE, "I need an online store for my bakery");
  assert.match(out[0].text, /Web Development[\s\S]*What type of website do you need\?/);
  const session = await store.load(CLIENT_PHONE);
  assert.equal(session.step, "q_flow");
  assert.equal(session.draft.seed, "I need an online store for my bakery");
});

test("LLM prefill: details in the first message skip their questions; budgets are never guessed", async () => {
  const platform = withQuestionnaire();
  addClient(platform);
  const calls = [];
  const llm = {
    complete: async ({ messages }) => {
      calls.push(messages);
      return { content: JSON.stringify({ answers: { website_type: "E-commerce store", budget: "Above ₹1L", features: ["Online payments", "Teleport"] } }) };
    },
  };
  const { say, store } = setup({ llm, platform });
  const { out } = await say(CLIENT_PHONE, "I need an online store for my bakery with online payments");
  assert.equal(calls.length, 1, "only the prefill call; routing did not need the model");
  assert.match(out[0].text, /noted 2 details[\s\S]*How many products will you sell\?/);
  const { draft } = await store.load(CLIENT_PHONE);
  assert.equal(draft.flow.answers.website_type.a, "E-commerce store");
  assert.equal(draft.flow.answers.features.a, "Online payments", "unknown options are dropped");
  assert.equal(draft.flow.answers.budget, undefined, "the message named no amount, so no budget is recorded");
});

test("LLM answers a side question, then asks the same question again", async () => {
  const platform = withQuestionnaire();
  addClient(platform);
  const llm = { complete: async () => ({ content: "**An e-commerce store** lets customers buy and pay online." }) };
  const { say } = setup({ llm, platform });
  await say(CLIENT_PHONE, "", "wa_svc:website_uiux");
  const { out } = await say(CLIENT_PHONE, "what is an e-commerce store?");
  assert.equal(out[0].text, "*An e-commerce store* lets customers buy and pay online.");
  assert.match(out[1].text, /Back to the question[\s\S]*What type of website/);
});

test("the name question is filled from the account and budget/timeline come from their own questions", async () => {
  const SEO_FLOW = {
    id: "seo",
    name: "SEO",
    questions: [
      { slug: "name", text: "Q1. What's your name?", type: "input", required: true },
      { slug: "brand_name", text: "Q2. What's your company or brand name?", type: "input", required: true },
      { slug: "content_volume", text: "Q3. How much content do you need?", type: "input", required: true },
      { slug: "estimated_budget", text: "Q4. What is your estimated monthly budget?", type: "input", required: true },
      { slug: "timeline", text: "Q5. When would you like to start?", type: "single_option", options: ["Immediately", "Within 2 weeks", "Next month"], required: true },
    ],
  };
  const platform = makePlatform({
    listServices: async () => [{ id: "seo", name: "SEO (Search Engine Optimisation)" }],
    getServiceFlow: async (key) => (key === "seo" ? SEO_FLOW : null),
  });
  addClient(platform);
  const { say, store } = setup({ platform });

  let { out } = await say(CLIENT_PHONE, "", "wa_svc:seo");
  // No counter and no admin number (round 4); the price range sits on top of the first question.
  assert.match(out[0].text, /\n\nWhat's your company or brand name\?$/, "name is not asked, nor the budget; admin 'Q2.' prefix removed");
  assert.doesNotMatch(out[0].text, /\*1\/3\*|Q2\./);
  await say(CLIENT_PHONE, "Ravi's Bakery");
  ({ out } = await say(CLIENT_PHONE, "12 articles"));
  assert.match(out[0].text, /When would you like to start\?/, "the estimated_budget question is passed over");
  ({ out } = await say(CLIENT_PHONE, "", "wa_qa:4:1"));
  assert.match(out[0].text, /Your price: \*₹[\d,]+ a month\* \+ 18% GST/);
  const { draft } = await store.load(CLIENT_PHONE);
  assert.equal(draft.budgetRecommended, true, "never taken from 'How much content'");
  assert.equal(draft.budgetUnit, "month");
  assert.equal(draft.timeline, "Within 2 weeks");
  assert.equal(draft.businessName, "Ravi's Bakery");
  assert.equal(draft.title, "SEO for Ravi's Bakery", "named after the business, never the client's own name (and no dash)");
  assert.match(buttonIds(out[0])[0], /^wa_accept:\d+$/, "nothing else to ask: straight to the price");
});

test("without a business name the title is never the client's own (auto-filled) name", async () => {
  const FLOW = {
    id: "seo",
    name: "SEO",
    questions: [
      { slug: "name", text: "Q1. What's your name?", type: "input", required: true },
      { slug: "about", text: "Q2. Tell us about your project", type: "input", required: true },
    ],
  };
  const platform = makePlatform({ listServices: async () => [{ id: "seo", name: "SEO" }], getServiceFlow: async () => FLOW });
  platform.users.set("c_1", { id: "c_1", fullName: "Ravindra Nath Jha", email: "r@x.in", role: "CLIENT", roles: ["CLIENT"], phone: CLIENT_PHONE });
  const { say, store } = setup({ platform });
  await say(CLIENT_PHONE, "", "wa_svc:seo");
  await say(CLIENT_PHONE, "Rank my clinic on Google in Pune");
  const { draft } = await store.load(CLIENT_PHONE);
  // round 6 (R5): never the client's own sentence either: the business type and the service.
  assert.equal(draft.title, "Clinic: SEO");
});

test("a service without admin questions keeps the built-in steps", async () => {
  const platform = withQuestionnaire();
  addClient(platform);
  const { say } = setup({ platform });
  const { out } = await say(CLIENT_PHONE, "", "wa_svc:app_development");
  assert.match(out[0].text, /Describe what you need/);
});

test("LLM tool loop: start_project hands over to the questionnaire; invented freelancer ids rejected", async () => {
  const platform = withQuestionnaire();
  addClient(platform);
  const scripted = [
    { tool_calls: [{ id: "t1", function: { name: "start_project", arguments: JSON.stringify({ service_id: "website_uiux", summary: "Website so my clinic gets more patients" }) } }] },
    { content: "{}" }, // prefill finds nothing
    { tool_calls: [{ id: "t3", function: { name: "send_proposal_to_freelancer", arguments: JSON.stringify({ freelancer_id: "made_up" }) } }] },
    { content: "I can only send to freelancers from your match list." },
  ];
  const seen = [];
  const llm = { complete: async ({ messages }) => { seen.push(messages); return scripted.shift(); } };
  const { say, store } = setup({ llm, platform });

  let { out } = await say(CLIENT_PHONE, "can you help my clinic get more patients?");
  assert.match(seen[0][0].content, /website_uiux: Web Development/);
  assert.match(seen[0][0].content, /start_project/);
  assert.match(out[0].text, /What type of website do you need\?/, "the first thing the client sees is the admin's first question");
  assert.equal((await store.load(CLIENT_PHONE)).draft.seed, "Website so my clinic gets more patients");

  await say(CLIENT_PHONE, "menu");
  ({ out } = await say(CLIENT_PHONE, "send it to Bob"));
  const toolResult = JSON.parse(seen.at(-1).find((m) => m.role === "tool").content);
  assert.equal(toolResult.ok, false);
  assert.equal(platform.calls.filter((c) => c[0] === "sendProposalToFreelancer").length, 0);
  assert.match(out[0].text, /match list/);
});

test("LLM failure falls back to the guided flow", async () => {
  const platform = makePlatform();
  platform.users.set("c_1", { id: "c_1", fullName: "Ravi", email: "r@x.in", role: "CLIENT", roles: ["CLIENT"], phone: CLIENT_PHONE });
  const llm = { complete: async () => { throw new Error("down"); } };
  const { say } = setup({ llm, platform });
  const { out, result } = await say(CLIENT_PHONE, "I want a mobile app for my gym members to book classes");
  assert.equal(result.status, "handled");
  assert.ok(out.length >= 1);
});

test("website button issues a magic link for the right page", async () => {
  const { say, platform } = setup();
  platform.users.set("c_1", { id: "c_1", fullName: "Ravi", email: "r@x.in", role: "CLIENT", roles: ["CLIENT"], phone: CLIENT_PHONE });
  const { out } = await say(CLIENT_PHONE, "", "wa_site:proposals");
  const url = new URL(out[0].message.interactive.action.parameters.url);
  const payload = verifyMagicLinkToken(url.searchParams.get("token"), { jwtSecret: SECRET });
  assert.equal(payload.sub, "c_1");
  assert.equal(payload.redirectTo, "/client/proposal");
});

// ------------------------------------------------------------------ freelancer who hires
const withRoleSwitch = (overrides = {}) => {
  const platform = withQuestionnaire({
    addUserRole: async (userId, role) => {
      platform.calls.push(["addUserRole", { userId, role }]);
      const user = platform.users.get(userId);
      user.roles = [...new Set([...(user.roles || []), role])];
      return user;
    },
    ...overrides,
  });
  return platform;
};

test("a freelancer can hire from the same number: switch, questions, proposal, matches without themselves, switch back", async () => {
  const platform = withRoleSwitch();
  const llmCalls = [];
  const llm = { complete: async (args) => { llmCalls.push(args); return { content: "ok" }; } };
  const { say, store } = setup({ platform, llm });

  let { out } = await say(FREELANCER_PHONE, "hi");
  assert.deepEqual(buttonIds(out[0]), ["wa_fprops", "wa_hire", "wa_human"]);

  // What was typed on the real phone. Answered without the model.
  ({ out } = await say(FREELANCER_PHONE, "Create new proposal"));
  assert.match(out[0].text, /hire an expert for your own work/);
  assert.deepEqual(buttonIds(out[0]), ["wa_hire", "wa_fprops", "wa_menu"]);

  ({ out } = await say(FREELANCER_PHONE, "", "wa_hire"));
  assert.deepEqual(platform.calls.find((c) => c[0] === "addUserRole")[1], { userId: "fl_1", role: "CLIENT" });
  assert.match(out[0].text, /Hiring mode is on/);
  assert.ok(rowIds(out[1]).includes("wa_svc:website_uiux"));
  assert.equal((await store.load(FREELANCER_PHONE)).mode, "client");

  // Website links now open the client pages.
  ({ out } = await say(FREELANCER_PHONE, "", "wa_site:proposals"));
  const link = verifyMagicLinkToken(new URL(out[0].message.interactive.action.parameters.url).searchParams.get("token"), { jwtSecret: SECRET });
  assert.equal(link.role, "CLIENT");

  ({ out } = await say(FREELANCER_PHONE, "", "wa_svc:website_uiux"));
  assert.match(out[0].text, /What type of website do you need\?/);
  await say(FREELANCER_PHONE, "E-commerce store", "wa_qa:0:0");
  // A command word typed as an answer stays an answer.
  ({ out } = await say(FREELANCER_PHONE, "freelancer"));
  assert.match(out[0].text, /Which features do you need\?/);
  await say(FREELANCER_PHONE, "1, 2");
  await say(FREELANCER_PHONE, "₹25k – ₹1L", "wa_qa:4:1");
  ({ out } = await say(FREELANCER_PHONE, "6 weeks"));
  assert.deepEqual(buttonIds(out[0]).slice(1), ["wa_qedit", "wa_human"]);
  ({ out } = await say(FREELANCER_PHONE, "", buttonIds(out[0])[0]));
  assert.ok(platform.calls.some((c) => c[0] === "createProjectFromDraft"));

  ({ out } = await say(FREELANCER_PHONE, "", "wa_find:proj_1"));
  assert.deepEqual(rowIds(out[0]), ["wa_fl:fl_2"], "their own freelancer profile is not offered");
  await say(FREELANCER_PHONE, "", "wa_fl:fl_2");
  ({ out } = await say(FREELANCER_PHONE, "", "wa_send:fl_2"));
  assert.match(out[0].text, /sent to \*Studio Nine\*/);

  ({ out } = await say(FREELANCER_PHONE, "freelancer"));
  assert.match(out[0].text, /Get-hired mode is on/);
  assert.equal((await store.load(FREELANCER_PHONE)).mode, "freelancer");
  // The only model call: fitting the two options' lists to what the client asked for (sales/options-api.js).
  const chatCalls = llmCalls.filter((call) => !/Write the two short/.test(call.messages?.[0]?.content || ""));
  assert.equal(chatCalls.length, 0, "none of this needed the model");
});

test("a freelancer describing a project keeps the description; invites still work by text", async () => {
  const platform = withRoleSwitch();
  const llmCalls = [];
  const llm = { complete: async (args) => { llmCalls.push(args); return { content: "ok" }; } };
  const { say, store } = setup({ platform, llm });

  let { out } = await say(FREELANCER_PHONE, "my proposals");
  assert.match(out[0].text, /No open invites/);

  ({ out } = await say(FREELANCER_PHONE, "I need a website for my restaurant"));
  assert.deepEqual(buttonIds(out[0]), ["wa_hire", "wa_fprops", "wa_menu"]);
  ({ out } = await say(FREELANCER_PHONE, "", "wa_hire"));
  assert.match(out[1].text, /What type of website do you need\?/, "the service comes from what they typed");
  assert.equal((await store.load(FREELANCER_PHONE)).draft.seed, "I need a website for my restaurant");

  // Tapping an invite while hiring goes back to freelancer mode.
  await say(FREELANCER_PHONE, "", "wa_fprops");
  assert.equal((await store.load(FREELANCER_PHONE)).mode, "freelancer");
  // The only model call is the answer prefill from the description, never the chat (tool) loop.
  assert.equal(llmCalls.filter((call) => call.tools).length, 0);
});

test("a client typing 'create new proposal' gets the service list without the model", async () => {
  const platform = withQuestionnaire();
  addClient(platform);
  const llmCalls = [];
  const llm = { complete: async (args) => { llmCalls.push(args); return { content: "ok" }; } };
  const { say, store } = setup({ platform, llm });
  const { out } = await say(CLIENT_PHONE, "Create new proposal");
  assert.ok(rowIds(out[0]).includes("wa_svc:website_uiux"));
  assert.equal((await store.load(CLIENT_PHONE)).draft.seed, undefined, "the command is not used as the project description");
  assert.equal(llmCalls.length, 0);
});

test("all services are reachable: 9 per list plus a More services row", async () => {
  const twelve = [
    ["social_media_marketing_organic", "Social Media Marketing"], ["ai_automation", "AI Automation"], ["branding", "Branding Kit"],
    ["paid_advertising_performance", "Paid Advertising"], ["voice_agent", "Voice Agent"], ["writing_content", "Writing & Content"],
    ["crm_erp_integrated_solutions", "CRM & ERP Integrated Solutions"], ["website_uiux", "Website Development"], ["app_dev", "Mobile App Development"],
    ["seo", "SEO / GMB"], ["creative_design", "Creative & Design"], ["video_services", "Video Services"],
  ].map(([id, name]) => ({ id, name }));
  const platform = makePlatform({ listServices: async () => twelve });
  addClient(platform);
  const { say } = setup({ platform });
  const titles = (entry) => (entry.message.interactive?.action?.sections || []).flatMap((s) => s.rows.map((r) => r.title));

  let { out } = await say(CLIENT_PHONE, "", "wa_new");
  const first = rowIds(out[0]);
  assert.equal(first.length, 10);
  assert.equal(first.at(-1), "wa_svcp:1");
  assert.deepEqual(first.slice(0, 2), ["wa_svc:website_uiux", "wa_svc:app_dev"], "website and app come first");
  assert.match(out[0].text, /We offer 12 services/);

  ({ out } = await say(CLIENT_PHONE, "", "wa_svcp:1"));
  const second = rowIds(out[0]);
  assert.equal(second.at(-1), "wa_svcp:0");
  const shown = new Set([...first, ...second].filter((id) => id.startsWith("wa_svc:")));
  assert.equal(shown.size, 12, "every service appears on one of the two lists");
  assert.ok(titles(out[0]).includes("CRM & ERP Integrated"), "long names are cut at a word");
  assert.ok([...titles(out[0])].every((title) => title.length <= 24));

  // Typing "more" at the service step opens the second list too.
  await say(CLIENT_PHONE, "", "wa_new");
  ({ out } = await say(CLIENT_PHONE, "more"));
  assert.deepEqual(rowIds(out[0]), second);
});

test("a voice note during the questions is not saved as an answer", async () => {
  const platform = withQuestionnaire();
  addClient(platform);
  const { say, store } = setup({ platform });
  await say(CLIENT_PHONE, "", "wa_svc:website_uiux");
  const { out } = await say(CLIENT_PHONE, "[AUDIO message]");
  assert.match(out[0].text, /can't listen to voice notes[\s\S]*What type of website do you need\?/);
  const session = await store.load(CLIENT_PHONE);
  assert.equal(session.step, "q_flow");
  assert.deepEqual(Object.values(session.draft.flow.answers).filter((entry) => !entry.auto), []);
});
