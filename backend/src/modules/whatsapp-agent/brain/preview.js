// "Try the whole bot" in Admin → WhatsApp Bot Control: runs the REAL agent (agent.js) with the
// admin's unsaved messages, settings and training, against a sandbox.
//
// Real: the service list, each service's questions (Admin → Service Questions), the budget parser
// and the AI, so the same chat gets the same messages as live WhatsApp up to the payment link (the
// same summary, card, options and texts, and the same "no dashes, no emojis" step in the sender).
// Always the Bot Control flow, whatever "Start a project runs on" says. The proposal page document
// is a short template (it is not a chat message). Sandboxed: accounts, projects, proposals and experts live only in the preview state
// the page sends back with every message (sample experts, fake ids). Nothing is written to the
// database, nobody is messaged on WhatsApp, the team gets no alert, and website links are signed
// with a throwaway key so they cannot sign anyone in.
//
//   runPreviewTurn({ basePlatform, llm, content, persona, state, text, buttonId, getPriceTable, getChangeRounds })
//     → { messages: [{ message, text }], state, session: { mode, step } }
//
// The proposal shows its two options and the payment step exactly as on WhatsApp; picking an option
// shows the payment message and "(Preview) The 20% payment link is sent here." instead of a real link.

import crypto from "crypto";
import { createAgent } from "../agent.js";
import { createEmptySession, createSessionStore } from "../session-store.js";
import { createWhatsappSender } from "../whatsapp-sender.js";

export const PREVIEW_PHONE = "910000000000";
export const PERSONAS = Object.freeze(["new", "client", "expert"]);

const quiet = { info() {}, warn() {}, error() {}, log() {} };
const MAX_ITEMS = 50;

const PERSONA_USERS = {
  client: { id: "preview_client", fullName: "Test Client", role: "CLIENT", roles: ["CLIENT"] },
  expert: { id: "preview_expert", fullName: "Test Expert", role: "FREELANCER", roles: ["FREELANCER"] },
};

// Clearly invented people, so a preview can never be mistaken for real Catalance experts.
const SAMPLE_EXPERTS = [
  { id: "sample_expert_1", name: "Sample Expert A", title: "Full-stack developer (sample)", score: 92, skills: ["React", "Node.js", "Shopify"], rating: 4.8, experience: "6 years", rate: 1500, bio: "A sample profile for the admin preview.", reason: "Has built similar projects", profileRole: null },
  { id: "sample_expert_2", name: "Sample Studio B", title: "Design and web agency (sample)", score: 86, skills: ["UI design", "WordPress", "Branding"], rating: 4.6, experience: "9 years", rate: null, bio: "A sample agency for the admin preview.", reason: "", profileRole: "agency" },
  { id: "sample_expert_3", name: "Sample Expert C", title: "Mobile app developer (sample)", score: 78, skills: ["Flutter", "Firebase"], rating: null, experience: "3 years", rate: 1200, bio: "", reason: "", profileRole: null },
];

const clone = (value) => JSON.parse(JSON.stringify(value));
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** A fresh sandbox for the persona: a new number, a signed-up client, or an expert with one job offer. */
export const initialPreviewState = (persona = "client") => {
  const who = PERSONAS.includes(persona) ? persona : "client";
  const user = PERSONA_USERS[who] ? { ...PERSONA_USERS[who], phone: PREVIEW_PHONE, email: null } : null;
  const sandbox = { user, projects: [], proposals: [], counter: 0 };
  if (who === "expert") {
    sandbox.projects.push({
      id: "preview_offer_project",
      ownerId: "preview_owner",
      ownerName: "Sample Client",
      title: "Bakery store (sample)",
      description: "A sample job offer so you can try the expert side: a small online store with payments and delivery slots.",
      budget: 60000,
      timeline: "1 month",
      status: "OPEN",
      serviceType: "Web Development",
    });
    sandbox.proposals.push({ id: "preview_offer", projectId: "preview_offer_project", freelancerId: user.id, status: "PENDING", amount: 48000 });
  }
  const session = createEmptySession(PREVIEW_PHONE);
  if (user) {
    session.userId = user.id;
    session.mode = who === "expert" ? "freelancer" : "client";
  }
  return { v: 1, persona: who, session, sandbox };
};

/** Takes the state the page sent back; anything unusable starts a fresh sandbox. */
const readState = (raw, persona) => {
  if (!isObject(raw) || raw.v !== 1 || raw.persona !== persona || !isObject(raw.session) || !isObject(raw.sandbox)) return initialPreviewState(persona);
  const state = clone(raw);
  state.session.phone = PREVIEW_PHONE;
  state.session.state = isObject(state.session.state) ? state.session.state : {};
  const box = state.sandbox;
  box.user = isObject(box.user) ? { ...box.user, phone: PREVIEW_PHONE } : null;
  box.projects = (Array.isArray(box.projects) ? box.projects : []).filter(isObject).slice(-MAX_ITEMS);
  box.proposals = (Array.isArray(box.proposals) ? box.proposals : []).filter(isObject).slice(-MAX_ITEMS);
  box.counter = Number.isInteger(box.counter) ? box.counter : 0;
  return state;
};

const previewMarkdown = (draft = {}, clientName = "") =>
  [
    `# ${draft.title || "Your project"}`,
    "",
    "## Overview",
    String(draft.description || "").slice(0, 1500),
    "",
    `Client: ${clientName || "Test Client"}`,
    "",
    "_Preview: the real proposal is written by the AI when a customer does this on WhatsApp._",
  ].join("\n");

/** The platform the preview agent talks to: real reads, sandboxed everything else. */
export const createPreviewPlatform = ({ base, sandbox }) => {
  const box = sandbox;
  const nextId = (prefix) => {
    box.counter += 1;
    return `preview_${prefix}_${box.counter}`;
  };
  const userById = (id) => (box.user && box.user.id === id ? box.user : null);
  const projectById = (id) => box.projects.find((project) => project.id === id) || null;
  const expertById = (id) => SAMPLE_EXPERTS.find((expert) => expert.id === id) || null;
  const withOwner = (project) =>
    project && {
      ...project,
      owner: { id: project.ownerId, fullName: project.ownerName || userById(project.ownerId)?.fullName || "Client" }, // no phone: nobody else is messaged
    };
  const proposalDetails = (proposal) => {
    if (!proposal) return null;
    const project = projectById(proposal.projectId);
    const freelancer = expertById(proposal.freelancerId) || userById(proposal.freelancerId);
    return {
      ...proposal,
      freelancer: { id: proposal.freelancerId, fullName: freelancer?.name || freelancer?.fullName || "Expert" },
      project: withOwner(project) || { id: proposal.projectId, title: "Project", owner: { fullName: "Client" } },
    };
  };

  return {
    // real, read only
    listServices: () => base.listServices(),
    getServiceFlow: (key) => (typeof base.getServiceFlow === "function" ? base.getServiceFlow(key) : null),
    parseBudget: (text) => (typeof base.parseBudget === "function" ? base.parseBudget(text) : null),
    // The service's payment plan (Admin → Services), so the preview says the same {plan} as live.
    getServicePaymentPlan: (input) => (typeof base.getServicePaymentPlan === "function" ? base.getServicePaymentPlan(input) : null),
    getProjectPaymentPlan: async (id) => projectById(id)?.paymentPlan || null,

    // sandboxed
    findUserByPhone: async (phone) => (box.user && String(phone) === PREVIEW_PHONE ? box.user : null),
    getUser: async (id) => userById(id),
    createWhatsappUser: async ({ fullName, email, role }) => {
      box.user = { id: `preview_${String(role || "client").toLowerCase()}`, fullName, email: email || null, role, roles: [role], phone: PREVIEW_PHONE };
      return { user: box.user, usedEmail: email || null };
    },
    // The email asked after the first proposal: kept in the sandbox only.
    setUserEmail: async ({ userId, email }) => {
      const user = userById(userId);
      if (!user) return { ok: false, reason: "not_found" };
      if (user.email) return { ok: false, reason: "has_email" };
      user.email = String(email || "").toLowerCase().trim();
      return { ok: true, user };
    },
    addUserRole: async (userId, role) => {
      const user = userById(userId);
      if (!user) return null;
      user.roles = [...new Set([...(user.roles || []), role])];
      return user;
    },
    generateProposalMarkdown: async ({ draft, clientName }) => ({ markdown: previewMarkdown(draft, clientName), aiGenerated: false }),
    createProjectFromDraft: async ({ user, draft, status = "OPEN" }) => {
      const project = {
        id: nextId("project"),
        ownerId: user.id,
        title: draft.title,
        description: draft.description,
        budget: draft.budget,
        timeline: draft.timeline,
        status: status || "OPEN",
        serviceType: draft.serviceName || null,
        serviceKey: draft.serviceKey || null,
      };
      box.projects.push(project);
      return project;
    },
    updateProjectFromDraft: async ({ projectId, draft }) => {
      const project = projectById(projectId);
      if (project) Object.assign(project, { title: draft.title, description: draft.description, budget: draft.budget, timeline: draft.timeline });
      return { id: projectId };
    },
    // The option picked on the proposal card.
    setProjectBudget: async ({ projectId, amount }) => {
      const project = projectById(projectId);
      if (!project) return null;
      project.budget = Math.round(Number(amount)) || project.budget;
      return { id: project.id, budget: project.budget };
    },
    getProject: async (id) => withOwner(projectById(id)),
    matchFreelancers: async ({ limit = 10 } = {}) => clone(SAMPLE_EXPERTS).slice(0, limit),
    findFreelancerMarketplaceId: async () => null,
    sendProposalToFreelancer: async ({ projectId, freelancerId }) => {
      const project = projectById(projectId);
      const proposal = { id: nextId("proposal"), projectId, freelancerId, status: "PENDING", amount: Math.round(Number(project?.budget || 0) * 0.8) || null };
      box.proposals.push(proposal);
      return { proposal, project: withOwner(project) };
    },
    getProposalDetails: async (id) => proposalDetails(box.proposals.find((proposal) => proposal.id === id)),
    updateProposalStatusAs: async ({ proposalId, status }) => {
      const proposal = box.proposals.find((entry) => entry.id === proposalId);
      if (!proposal) throw Object.assign(new Error("That job offer is not in this preview."), { statusCode: 404 });
      proposal.status = status === "ACCEPTED" ? "QUOTED" : status;
      return { ...proposal };
    },
    listClientProjects: async (userId) =>
      box.projects
        .filter((project) => project.ownerId === userId)
        .map((project) => ({ ...project, _count: { proposals: box.proposals.filter((proposal) => proposal.projectId === project.id).length } })),
    listProjectProposals: async ({ projectId }) =>
      box.proposals.filter((proposal) => proposal.projectId === projectId).map((proposal) => ({ ...proposal, freelancer: { fullName: expertById(proposal.freelancerId)?.name || "Expert" } })),
    listFreelancerProposals: async (userId) =>
      box.proposals
        .filter((proposal) => proposal.freelancerId === userId)
        .map((proposal) => {
          const project = projectById(proposal.projectId);
          return { ...proposal, project: { id: proposal.projectId, title: project?.title || "Project", owner: { fullName: project?.ownerName || "Client" } } };
        }),
    hasRecentAdminReply: async () => false,
    notifyAdminsOfHandoff: async () => 0, // the team is not alerted from a preview
    notifyUserInApp: async () => false,
  };
};

/** One preview message through the real agent. Never touches real accounts or sends anything. */
export const runPreviewTurn = async ({
  basePlatform,
  llm = null,
  content = null,
  persona = "client",
  state = null,
  text = "",
  buttonId = null,
  frontendUrl = "https://catalance.in",
  getPriceTable = null,
  getChangeRounds = null,
  // round 4 (B1): Bot Control → Sales flow (async () => { steps }); absent → the built-in flow.
  getSalesFlow = null,
}) => {
  const who = PERSONAS.includes(persona) ? persona : "client";
  const current = readState(state, who);
  const store = createSessionStore({ forceMemory: true, logger: quiet });
  await store.save(current.session);
  const sender = createWhatsappSender({ dryRun: true, logger: quiet });
  const platform = createPreviewPlatform({ base: basePlatform, sandbox: current.sandbox });
  const agent = createAgent({
    platform,
    store,
    sender,
    llm,
    frontendUrl,
    jwtSecret: crypto.randomBytes(32).toString("hex"), // links in a preview can never sign anyone in
    logger: quiet,
    brain: { getLive: async () => content },
    getPriceTable, // the real price table (read only), so price answers match the live bot
    getChangeRounds, // the AI PM's change rounds, as promised live
    getSalesFlow, // the admin's Sales flow (the order of the steps), as live
    preview: true, // the options and the payment step are shown; no payment link is made
  });
  const result = await agent.handleMessage({
    phone: PREVIEW_PHONE,
    text: String(text || "").slice(0, 4000),
    buttonId: buttonId ? String(buttonId).slice(0, 256) : null,
    senderName: who === "new" ? "Test Visitor" : current.sandbox.user?.fullName || null,
  });
  const session = await store.load(PREVIEW_PHONE);
  return {
    status: result.status,
    messages: sender.outbox.filter((entry) => entry.to === PREVIEW_PHONE).map((entry) => ({ message: entry.message, text: entry.text })),
    state: { v: 1, persona: who, session, sandbox: current.sandbox },
    session: { mode: session.mode, step: session.step },
  };
};
