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

test("unknown number goes through onboarding and becomes a client", async () => {
  const { say, platform, store } = setup();
  let { out } = await say(CLIENT_PHONE, "hi");
  assert.deepEqual(buttonIds(out[0]), ["wa_role:client", "wa_role:freelancer"]);
  ({ out } = await say(CLIENT_PHONE, "", "wa_role:client"));
  assert.deepEqual(buttonIds(out[0]), ["wa_name_ok"]);
  ({ out } = await say(CLIENT_PHONE, "", "wa_name_ok"));
  assert.deepEqual(buttonIds(out[0]), ["wa_skip_email"]);
  ({ out } = await say(CLIENT_PHONE, "not-an-email"));
  assert.match(out[0].text, /doesn't look like an email/);
  ({ out } = await say(CLIENT_PHONE, "ravi@example.com"));
  assert.deepEqual(platform.calls.find((c) => c[0] === "createWhatsappUser")[1], { phone: CLIENT_PHONE, fullName: "Ravi Kumar", email: "ravi@example.com", role: "CLIENT" });
  assert.deepEqual(buttonIds(out[0]), ["wa_new", "wa_projects", "wa_human"]);
  const session = await store.load(CLIENT_PHONE);
  assert.equal(session.mode, "client");
  assert.ok(session.userId);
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
  assert.deepEqual(buttonIds(out[0]), ["wa_bud:b1", "wa_bud:b2", "wa_bud:b3"]);
  ({ out } = await say(CLIENT_PHONE, "around 60k"));
  assert.deepEqual(buttonIds(out[0]), ["wa_tl:t1", "wa_tl:t2", "wa_tl:t3"]);
  ({ out } = await say(CLIENT_PHONE, "", "wa_tl:t2"));
  assert.equal(buttonIds(out[0])[0], "wa_gen");
  assert.match(out[0].text, /₹60,000/);

  ({ out } = await say(CLIENT_PHONE, "", "wa_gen"));
  assert.match(out[0].text, /Writing your proposal/);
  const created = platform.calls.find((c) => c[0] === "createProjectFromDraft")[1];
  assert.equal(created.draft.serviceKey, "website_uiux");
  assert.equal(created.draft.budget, 60000);
  assert.equal(created.draft.timeline, "1 month");
  assert.deepEqual(buttonIds(out[1]), ["wa_find:proj_1", "wa_edit:proj_1", "wa_site:project:proj_1"]);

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

test("LLM tool loop: draft via tools, review card, invented freelancer ids rejected", async () => {
  const platform = makePlatform();
  platform.users.set("c_1", { id: "c_1", fullName: "Ravi", email: "r@x.in", role: "CLIENT", roles: ["CLIENT"], phone: CLIENT_PHONE });
  const scripted = [
    { tool_calls: [{ id: "t1", function: { name: "update_project_draft", arguments: JSON.stringify({ service_id: "website_uiux", description: "Bakery store with online orders", budget_inr: 80000, timeline: "6 weeks" }) } }] },
    { tool_calls: [{ id: "t2", function: { name: "review_draft", arguments: "{}" } }] },
    { content: "Here's your draft." },
    { tool_calls: [{ id: "t3", function: { name: "send_proposal_to_freelancer", arguments: JSON.stringify({ freelancer_id: "made_up" }) } }] },
    { content: "I can only send to freelancers from your match list." },
  ];
  const seen = [];
  const llm = { complete: async ({ messages }) => { seen.push(messages); return scripted.shift(); } };
  const { say } = setup({ llm, platform });

  let { out } = await say(CLIENT_PHONE, "I need a website for my bakery where people can order cakes, budget 80k, 6 weeks");
  assert.equal(out[0].text, "Here's your draft.");
  assert.equal(buttonIds(out[1])[0], "wa_gen");
  assert.match(seen[0][0].content, /website_uiux: Web Development/);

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
