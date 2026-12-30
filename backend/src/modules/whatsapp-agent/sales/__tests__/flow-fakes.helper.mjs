// Fakes for the sales-flow tests (Part F). No DB, no WhatsApp, no LLM, no Razorpay.

import { createAgent } from "../../agent.js";
import { createSessionStore } from "../../session-store.js";
import { createWhatsappSender } from "../../whatsapp-sender.js";
import { createMemoryLeadStore } from "../lead-store.js";
import { createMemorySettingsStore } from "../settings.js";
import { createSalesFlow } from "../sales-flow.js";
import * as pricing from "../pricing.js";
import * as answers from "../answers.js";
import * as language from "../language.js";
import * as validate from "../validate.js";

export const SECRET = "s".repeat(40);
export const PHONE = "919876543210";
export const quiet = { info() {}, warn() {}, error() {} };

export const buttonIds = (entry) => (entry?.message?.interactive?.action?.buttons || []).map((b) => b.reply.id);
export const buttonTitles = (entry) => (entry?.message?.interactive?.action?.buttons || []).map((b) => b.reply.title);
export const rowIds = (entry) => (entry?.message?.interactive?.action?.sections || []).flatMap((s) => s.rows.map((r) => r.id));
export const bodyOf = (entry) => entry?.message?.interactive?.body?.text || entry?.message?.text?.body || "";
export const ctaUrl = (entry) => entry?.message?.interactive?.action?.parameters?.url || null;
export const ctaText = (entry) => entry?.message?.interactive?.action?.parameters?.display_text || null;
export const allText = (out) => out.map(bodyOf).join("\n---\n");

export const makePlatform = (overrides = {}) => {
  const users = new Map();
  const projects = new Map();
  const calls = [];
  const platform = {
    calls,
    users,
    projects,
    listServices: async () => [
      { id: "website_uiux", name: "Web Development" },
      { id: "app_development", name: "App Development (Android / iOS / Cross-Platform)" },
    ],
    findUserByPhone: async (phone) => [...users.values()].find((u) => u.phone === phone) || null,
    getUser: async (id) => users.get(id) || null,
    createWhatsappUser: async ({ phone, fullName, email, role }) => {
      calls.push(["createWhatsappUser", { phone, fullName, email, role }]);
      const user = { id: `u_${users.size + 1}`, fullName: fullName || "WhatsApp User", email, role, roles: [role], phone };
      users.set(user.id, user);
      return { user, usedEmail: email };
    },
    createProjectFromDraft: async ({ user, draft, markdown, status }) => {
      calls.push(["createProjectFromDraft", { draft, markdown, status }]);
      const project = { id: `proj_${projects.size + 1}`, ownerId: user.id, title: draft.title, budget: draft.budget, status: status || "OPEN", description: draft.description };
      projects.set(project.id, project);
      return project;
    },
    getProject: async (id) => projects.get(id) || null,
    listClientProjects: async (userId) => [...projects.values()].filter((p) => p.ownerId === userId).map((p) => ({ ...p, _count: { proposals: 0 } })),
    listProjectProposals: async () => [],
    hasRecentAdminReply: async () => false,
    notifyAdminsOfHandoff: async () => 1,
    ...overrides,
  };
  return platform;
};

/** Scripted understand(): a few rules like B's, answers matched on the pending options. */
export const makeUnderstander = (script = {}) => {
  const calls = [];
  const understand = async ({ text, pending, stage, lead }) => {
    calls.push({ text, pending, stage, lead });
    const t = String(text || "").trim();
    const base = { trustKey: null, answer: null, fields: {}, language: /[\u0900-\u097F]/.test(t) ? "hi" : "en", question: null };
    if (script[t]) {
      const scripted = typeof script[t] === "function" ? script[t]({ pending, stage, lead }) : script[t];
      return { ...base, intent: "answer", ...scripted };
    }
    if (/^(hi|hello|नमस्ते)$/i.test(t)) return { ...base, intent: "greeting" };
    if (/how much|kitna|price/i.test(t)) return { ...base, intent: "price", fields: /website/i.test(t) ? { services: ["website"] } : {}, question: t };
    if (/less|discount|cheaper/i.test(t)) return { ...base, intent: "discount", fields: validate.extractBudget(t) ? { budget: validate.extractBudget(t) } : {} };
    if (/^later$/i.test(t)) return { ...base, intent: "later" };
    if (/busy/i.test(t)) return { ...base, intent: "busy" };
    if (/^stop$/i.test(t)) return { ...base, intent: "stop" };
    if (/talk to a person/i.test(t)) return { ...base, intent: "talk_to_human" };
    if (/freelancer/i.test(t)) return { ...base, intent: "freelancer" };
    if (/scam/i.test(t)) return { ...base, intent: "trust", trustKey: "trust.scam", question: t };
    if (/\?$/.test(t)) return { ...base, intent: "side_question", question: t };
    let optionIndex = null;
    if (pending) {
      const titles = (pending.options || []).map((o) => String(o.title).toLowerCase());
      optionIndex = titles.indexOf(t.toLowerCase());
      if (optionIndex === -1) optionIndex = /^\d$/.test(t) && titles[Number(t) - 1] ? Number(t) - 1 : null;
    }
    const gibberish = validate.isGibberish(t);
    const answer = pending ? { valid: !gibberish && (optionIndex !== null || t.split(/\s+/).length >= 2), value: t, optionIndex, reason: gibberish ? "gibberish" : null } : null;
    return { ...base, intent: gibberish ? "unclear" : "answer", answer };
  };
  return { calls, understand };
};

export const PLANNER_QUESTIONS = [
  { kind: "question", topic: "goal", text: "What should the website do for you most?", options: [{ title: "Get enquiries" }, { title: "Take orders" }, { title: "Show my work" }] },
  {
    kind: "recommendation",
    topic: "must_haves",
    text: "For a cafe, the most useful parts are a menu, WhatsApp orders and Google Maps. Shall I include these?",
    options: [{ title: "Yes, add these" }, { title: "Something else" }],
    items: ["menu", "WhatsApp orders", "Google Maps"],
  },
];

export const makePlanner = (questions = PLANNER_QUESTIONS) => {
  const calls = [];
  const next = async ({ brief, minQuestions, maxQuestions }) => {
    calls.push({ brief: structuredClone(brief), minQuestions, maxQuestions });
    const asked = new Set([...(brief.asked || []), ...Object.keys(brief.topics || {})]);
    const q = questions.find((entry) => !asked.has(entry.topic));
    if (!q || (brief.questionCount || 0) >= maxQuestions) return { done: true };
    return { done: false, by: "ai", checked: "checker", ...structuredClone(q) };
  };
  return { calls, next };
};

export const makeChecker = () => {
  const calls = [];
  return {
    calls,
    checkText: async () => ({ ok: true, problems: [], by: "rules" }),
    checkMessage: async (message, ctx) => {
      calls.push({ message, ctx });
      return { ok: true, problems: [], by: "rules" };
    },
    guard: async ({ generate, fallback }) => ({ text: (await generate?.([])) || fallback(), by: "ai", problems: [] }),
  };
};

export const makeResponder = () => {
  const calls = [];
  return {
    calls,
    describeOptions: async ({ options }) => {
      calls.push(["describeOptions", options?.rowId]);
      return { basic: "menu, WhatsApp, Google Maps", recommended: "all that + online orders" };
    },
    answerQuestion: async ({ question }) => {
      calls.push(["answerQuestion", question]);
      if (/refund policy for aliens/i.test(question)) return { text: "", handoff: true };
      return { text: "Most websites take 2 to 3 weeks.", handoff: false };
    },
  };
};

export const makeInspiration = ({ links = null } = {}) => {
  const calls = [];
  const list = links || [
    { url: "https://cafe-one.example", title: "Cafe One", line: "Warm cafe site with menu" },
    { url: "https://cafe-two.example", title: "Cafe Two", line: "Bold photos and WhatsApp orders" },
    { url: "https://cafe-three.example", title: "Cafe Three", line: "Clean and simple" },
  ];
  return {
    calls,
    prefetch: (input) => calls.push(["prefetch", input]),
    find: async (input) => {
      calls.push(["find", input]);
      return { links: list, source: list.length ? "web" : "none" };
    },
  };
};

export const makePayments = ({ failCreate = null } = {}) => {
  const calls = [];
  const rows = [];
  const subs = { paid: new Set(), failed: new Set() };
  return {
    calls,
    rows,
    subs,
    createLink: async ({ lead, project, clientPrice, retryOf = null }) => {
      calls.push(["createLink", { projectId: project?.id || lead?.projectId, clientPrice, retryOf }]);
      if (failCreate) {
        const error = new Error(failCreate);
        error.code = failCreate;
        throw error;
      }
      if (retryOf && rows.some((row) => row.retryOfId === retryOf)) {
        const error = new Error("retried");
        error.code = "RETRY_LIMIT";
        throw error;
      }
      const base = Math.round(clientPrice * 0.2);
      const gst = Math.round(base * 0.18);
      const prepayment = { id: `pp_${rows.length + 1}`, projectId: project?.id || lead?.projectId, status: "CREATED", retryOfId: retryOf, clientPrice };
      rows.push(prepayment);
      return { prepayment, shortUrl: `https://rzp.io/l/${prepayment.id}`, amounts: { base, gst, total: base + gst } };
    },
    latestForProject: async (projectId) => [...rows].reverse().find((row) => row.projectId === projectId) || null,
    onPaid: (fn) => {
      subs.paid.add(fn);
      return () => subs.paid.delete(fn);
    },
    onFailed: (fn) => {
      subs.failed.add(fn);
      return () => subs.failed.delete(fn);
    },
    pollOpen: async () => {
      calls.push(["pollOpen"]);
      return 0;
    },
    onProposalEvent: async (event) => calls.push(["onProposalEvent", event]),
    setTeamAlert: (fn) => calls.push(["setTeamAlert", typeof fn]),
  };
};

export const EXPERT_CARDS = [
  { freelancerId: "fl_1", name: "Asha Rao", photoUrl: "https://cdn.example/asha.jpg", rating: 4.8, reviewCount: 12, projectsDone: 9, links: [{ url: "https://asha.example/cafe", title: "Cafe site" }], deliveryTime: "2 weeks" },
  { freelancerId: "fl_2", name: "Studio Nine", photoUrl: null, rating: null, reviewCount: 0, projectsDone: 0, links: [], deliveryTime: null },
  { freelancerId: "fl_3", name: "Ravi Menon", photoUrl: null, rating: 4.5, reviewCount: 3, projectsDone: 2, links: [], deliveryTime: "3 weeks" },
  { freelancerId: "fl_4", name: "Neha Jain", photoUrl: null, rating: 5, reviewCount: 1, projectsDone: 1, links: [], deliveryTime: null },
];

export const makeExperts = ({ cards = EXPERT_CARDS } = {}) => {
  const calls = [];
  return {
    calls,
    top: async (input) => {
      calls.push(["top", input]);
      return cards.filter((c) => !(input.excludeIds || []).includes(c.freelancerId)).slice(0, input.limit || 5);
    },
    sendRequests: async ({ user, projectId, freelancerIds }) => {
      calls.push(["sendRequests", { userId: user?.id, projectId, freelancerIds }]);
      return { sent: freelancerIds.map((id, i) => ({ freelancerId: id, proposalId: `prop_${id}_${i}` })), skipped: [] };
    },
  };
};

export const makeHandoff = ({ outsideHours = false } = {}) => {
  const calls = [];
  return {
    calls,
    talkLink: async () => ({ url: "https://wa.me/918447788703?text=hi", text: "hi" }),
    talkToExpert: async ({ lead, reason }) => {
      calls.push(["talkToExpert", { leadId: lead?.id, reason }]);
      return { url: "https://wa.me/918447788703?text=Hi%20Catalance", outsideHours };
    },
    alertHighValue: async ({ amount }) => {
      calls.push(["alertHighValue", amount]);
      return amount >= 30000;
    },
    alertTeam: async ({ subject }) => calls.push(["alertTeam", subject]),
    isBusinessHours: () => !outsideHours,
  };
};

export const makeAcceptance = (leadStore) => {
  const calls = [];
  return {
    calls,
    hire: async ({ lead, proposalId }) => {
      calls.push(["hire", proposalId]);
      await leadStore.update(lead.id, { stage: "hired" });
      return { ok: true, already: false, sent: true, proposalId };
    },
    onProposalEvent: async (event) => calls.push(["onProposalEvent", event]),
  };
};

export const makeScheduler = () => {
  const calls = [];
  return {
    calls,
    planFollowUp: (lead) => {
      calls.push(["planFollowUp", lead.stage]);
      return { followUpStage: lead.stage, followUpCount: 0, nextFollowUpAt: lead.followUpsStopped ? null : new Date(Date.UTC(2026, 11, 24, 6)) };
    },
    tick: async () => calls.push(["tick"]),
  };
};

/**
 * The agent with the sales flow wired like ../index.js does, everything faked except the pure
 * parts (pricing, answers, language, validate) and the memory lead/settings stores.
 */
/**
 * A new number's way into the sales flow since the Bot Control welcome: "hi" (or any greeting) gets
 * the Catalance welcome, "Hire an expert" opens the sales hello. Returns the tap's turn.
 */
export const startSales = async (s, text = "hi", options = {}) => {
  await s.say(text, null, options);
  return s.say("Hire an expert", "wa_role:client", options);
};

export const setupSales = ({
  enabled = true,
  isSalesFlowEnabled = null,
  settingsOverrides = {},
  understander = makeUnderstander(),
  planner = makePlanner(),
  inspiration = makeInspiration(),
  payments = makePayments(),
  experts = makeExperts(),
  handoff = makeHandoff(),
  platform = makePlatform(),
  now = () => Date.UTC(2026, 11, 23, 6, 30), // Wed 12:00 IST
  extraDeps = {},
  // Bot Control content ({ messages, settings }) for the agent: turn.t carries the admin's texts. The
  // Sales Bot keeps "Start a project" (engine "sales_bot") unless a test says otherwise.
  brain = null,
  engine = null,
} = {}) => {
  const store = createSessionStore({ forceMemory: true, logger: quiet });
  const sender = createWhatsappSender({ dryRun: true, logger: quiet });
  const leadStore = createMemoryLeadStore({ now });
  const settings = createMemorySettingsStore(settingsOverrides);
  const checker = makeChecker();
  const responder = makeResponder();
  const acceptance = makeAcceptance(leadStore);
  const scheduler = makeScheduler();
  const metaCalls = [];
  const metaEvents = { sendLeadSubmitted: async (input) => metaCalls.push(input) };
  const templates = [];
  const notifyTemplate = async (args) => {
    templates.push(args);
    return { delivered: true };
  };
  const salesFlow = createSalesFlow({
    leadStore,
    settings,
    pricing,
    answers,
    language,
    validate,
    understander,
    planner,
    checker,
    responder,
    inspiration,
    payments,
    metaEvents,
    experts,
    handoff,
    acceptance,
    scheduler,
    platform,
    sender,
    notifyTemplate,
    frontendUrl: "https://catalance.test",
    jwtSecret: SECRET,
    now,
    logger: quiet,
    ...extraDeps,
  });
  const agent = createAgent({
    platform,
    store,
    sender,
    llm: null,
    frontendUrl: "https://catalance.test",
    jwtSecret: SECRET,
    logger: quiet,
    now,
    ...(enabled ? { salesFlow, isSalesFlowEnabled: isSalesFlowEnabled || (() => true) } : {}),
    ...(brain ? { brain: { getLive: async () => brain }, engine: engine || "sales_bot" } : {}),
  });
  const say = async (text, buttonId = null, { phone = PHONE, senderName = "Ravi Kumar", referral = null, messageId = null } = {}) => {
    const before = sender.outbox.length;
    const result = await agent.handleMessage({ phone, text, buttonId, senderName, referral, messageId });
    return { result, out: sender.outbox.slice(before) };
  };
  const lead = (phone = PHONE) => leadStore.get(phone);
  return {
    agent, salesFlow, store, sender, leadStore, settings, platform, understander, planner, checker, responder,
    inspiration, payments, experts, handoff, acceptance, scheduler, metaCalls, templates, say, lead,
  };
};
