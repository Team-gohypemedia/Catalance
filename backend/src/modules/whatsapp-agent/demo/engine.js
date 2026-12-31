// Conversation engine for the catalance.in/try demo (stateless: state in, state out).
//
//   runTurn({ text, interactive, state }) -> { replies, state }
//
// Routing per turn:
//   1. button / list taps (ids "cat_…")           -> deterministic guided flow
//   2. greetings                                  -> deterministic welcome
//   3. typed answer to an in-progress form step   -> deterministic guided flow
//   4. any other text                             -> LLM with tool calling (OpenRouter)
//   5. no key / LLM error / timeout               -> deterministic guided flow, then knowledge base, then menu
//
// Sample freelancers only; nothing here touches the Catalance database.

import { createLlmClient } from "../llm.js";
import * as cards from "./cards.js";
import {
  SERVICES,
  SERVICE_KEYS,
  createProposalRecord,
  detectService,
  extractAmounts,
  freelancerView,
  getSampleFreelancer,
  hydrateProposal,
  looksLikeProjectRequest,
  money,
  normalizeServiceKey,
  parseTimelineWeeks,
  pickBudget,
  pickFeatures,
  pickTimeline,
  proposalView,
  rankFreelancers,
  simulateFreelancerReply,
  stripMeta,
} from "./core.js";
import { KNOWLEDGE, searchKnowledge } from "./knowledge.js";
import { finalizeState, findProposal, pushHistory, sanitizeState } from "./state.js";

const { btn } = cards;
const MAX_LLM_ROUNDS = 3;
const GREETING_RE = /^(hi+|hello+|hey+|hii+|helo|namaste|namaskar|hola|start|menu|restart|good\s+(morning|afternoon|evening))\b[\s!.?]*$/i;

export const WELCOME_TEXT =
  "Hi! I'm *Cata*, Catalance's AI hiring assistant (demo) 👋\n" +
  "Tell me what you want to build — a website, app, AI bot, design, SEO or marketing. I'll turn it into a proposal, " +
  "show you matching freelancers and send it to the one you pick, right here in chat.\n\n" +
  "_Demo: freelancer profiles are samples and their replies are simulated._";

// ------------------------------------------------------------------ actions (shared by taps and LLM tools)

const viewOf = (record) => {
  const p = hydrateProposal(record);
  return { ...p, sentTo: p.sentTo.map((s) => ({ ...s, name: getSampleFreelancer(s.freelancerId)?.name || s.freelancerId })) };
};

const note = (ctx, kind, data) => {
  ctx.events[kind] = data;
  ctx.events.lastKind = kind;
};

const createProposal = (ctx, input) => {
  const service = normalizeServiceKey(input.service);
  if (!service) return { ok: false, error: "INVALID_SERVICE", message: `service must be one of: ${SERVICE_KEYS.join(", ")}` };
  const summary = String(input.summary || "").trim();
  if (summary.length < 8) return { ok: false, error: "MISSING_SUMMARY", message: "Ask the client to describe the project in a line or two first." };
  const budget = Number(input.budget);
  if (!Number.isFinite(budget) || budget < 5000 || budget > 1e9) return { ok: false, error: "MISSING_BUDGET", message: "Ask the client for a budget in INR (at least ₹5,000)." };
  const weeks = Number(input.timelineWeeks);
  if (!Number.isFinite(weeks) || weeks < 1 || weeks > 104) return { ok: false, error: "MISSING_TIMELINE", message: "Ask the client for a timeline (1-104 weeks)." };
  const record = createProposalRecord({ ...input, service, summary, budget, timelineWeeks: Math.round(weeks) }, ctx.now);
  ctx.state.proposals.push(record);
  ctx.state.activeProposalId = record.id;
  ctx.state.flow = null;
  const view = viewOf(record);
  note(ctx, "proposal", view);
  return { ok: true, card_shown: "proposal", proposal: proposalView(view) };
};

const findFreelancers = (ctx, { proposalId = null, limit = 5 } = {}) => {
  const record = findProposal(ctx.state, proposalId);
  if (!record) return { ok: false, error: "NO_PROPOSAL", message: "There is no proposal in this chat yet - create one first." };
  const proposal = viewOf(record);
  const matches = rankFreelancers(proposal, { limit });
  ctx.state.activeProposalId = record.id;
  ctx.state.lastSearch = { proposalId: record.id, freelancerIds: matches.map((m) => m.freelancer.id) };
  note(ctx, "freelancers", { proposal, matches });
  return {
    ok: true,
    card_shown: "freelancer_list",
    proposal_id: record.id,
    matches: matches.map((m) => freelancerView(m.freelancer, { match_score: m.score, why: m.reasons.join("; ") })),
    note: "Sample (fictional) profiles for the demo.",
  };
};

const matchFor = (ctx, freelancerId) => {
  const search = ctx.state.lastSearch;
  if (!search || !search.freelancerIds.includes(freelancerId)) return null;
  const record = findProposal(ctx.state, search.proposalId);
  if (!record) return null;
  const proposal = viewOf(record);
  return { proposal, match: rankFreelancers(proposal, { limit: 10 }).find((r) => r.freelancer.id === freelancerId) || null };
};

const NOT_IN_SEARCH = {
  ok: false,
  error: "NOT_IN_LAST_SEARCH",
  message: "That freelancer is not in the latest matches. Use only freelancer_id values returned by find_freelancers.",
};

const showFreelancer = (ctx, freelancerId, kind = "card") => {
  const f = getSampleFreelancer(freelancerId);
  const found = f ? matchFor(ctx, f.id) : null;
  if (!f || !found) return NOT_IN_SEARCH;
  note(ctx, kind === "profile" ? "profile" : "card", { freelancer: f, match: found.match, proposal: found.proposal });
  return { ok: true, card_shown: kind === "profile" ? "freelancer_profile" : "freelancer_card", freelancer: freelancerView(f) };
};

const sendProposal = (ctx, { freelancerId, proposalId = null }) => {
  const record = findProposal(ctx.state, proposalId);
  if (!record) return { ok: false, error: "NO_PROPOSAL", message: "There is no proposal in this chat yet - create one first." };
  const search = ctx.state.lastSearch;
  const f = getSampleFreelancer(freelancerId);
  if (!f || !search || search.proposalId !== record.id || !search.freelancerIds.includes(f.id)) return NOT_IN_SEARCH;
  const existing = record.sentTo.find((s) => s.freelancerId === f.id);
  if (existing) {
    const proposal = viewOf(record);
    note(ctx, "sent", { proposal, freelancer: f, entry: existing, alreadySent: true });
    return { ok: false, error: "ALREADY_SENT", message: `Already sent to ${f.name} (${existing.status}).` };
  }
  const proposalBefore = viewOf(record);
  const reply = simulateFreelancerReply(f, proposalBefore, ctx.now);
  const entry = { freelancerId: f.id, status: reply.status, sentAt: ctx.now.toISOString() };
  record.sentTo.push(entry);
  const proposal = viewOf(record);
  note(ctx, "sent", { proposal, freelancer: f, entry, reply });
  return {
    ok: true,
    card_shown: "sent_confirmation",
    proposal_id: record.id,
    sent_to: f.name,
    delivery: "notified (simulated for the demo)",
    simulated_reply: { status: reply.status, message: reply.message },
  };
};

const getMine = (ctx) => {
  const proposals = ctx.state.proposals.map(viewOf);
  note(ctx, "mine", { proposals, activeProposalId: ctx.state.activeProposalId });
  return { ok: true, card_shown: "proposal_list", proposals: proposals.map(proposalView) };
};

// ------------------------------------------------------------------ guided (deterministic) flow

const reply = (text, buttons = null) => ({ text, buttons });

const startForm = (ctx, draft = {}, intro = "") => nextStep(ctx, draft, intro);

const nextStep = (ctx, draft, intro = "") => {
  const lead = intro ? `${intro}\n\n` : "";
  if (!draft.service) {
    ctx.state.flow = { step: "service", draft };
    note(ctx, "services", true);
    return reply(`${lead}What do you need help with? Tap *Choose service* 👇`);
  }
  if (!draft.summary) {
    ctx.state.flow = { step: "summary", draft };
    const example = {
      website: 'e.g. "An online store for handmade jewellery with Razorpay checkout and order tracking"',
      mobile_app: 'e.g. "A fitness app with workout plans, progress tracking and reminders"',
      ai_automation: 'e.g. "A WhatsApp bot that answers customer FAQs and books appointments"',
      ui_ux: 'e.g. "Redesign our SaaS dashboard to make reports easier to find"',
      seo: 'e.g. "Rank our clinic website for local searches in Pune"',
      digital_marketing: 'e.g. "Instagram and Meta ads to get leads for our interior design studio"',
      branding: 'e.g. "Logo, colours and packaging for a new tea brand"',
    }[draft.service];
    return reply(`${lead}*${SERVICES[draft.service].label}* 👍\nDescribe the project in a line or two — what should it do?\n_${example}_`);
  }
  if (!draft.budget) {
    ctx.state.flow = { step: "budget", draft };
    return reply(`${lead}Got it ✅ What's your budget for this? Tap an option or type an amount (e.g. ₹1.5 lakh).`, [
      btn("cat_bud_40000", "Under ₹50k"),
      btn("cat_bud_150000", "₹50k – ₹2 lakh"),
      btn("cat_bud_400000", "₹2 lakh+"),
    ]);
  }
  if (!draft.timelineWeeks) {
    ctx.state.flow = { step: "timeline", draft };
    return reply(`${lead}And when do you need it delivered?`, [btn("cat_tl_4", "2–4 weeks"), btn("cat_tl_8", "1–2 months"), btn("cat_tl_12", "3+ months")]);
  }
  const out = createProposal(ctx, draft);
  if (!out.ok) {
    ctx.state.flow = null;
    return reply("Sorry, I couldn't create the proposal just now. Want to try again?", [btn("cat_create", "Try again"), btn("cat_team", "Talk to a human")]);
  }
  return reply("Here's your proposal ✨");
};

const prefillFromText = (text) => {
  const draft = {};
  const service = detectService(text);
  if (service) draft.service = service;
  const budget = pickBudget(text);
  if (budget) draft.budget = budget;
  const weeks = parseTimelineWeeks(text);
  if (weeks) draft.timelineWeeks = weeks;
  if (service && text.split(/\s+/).filter(Boolean).length >= 5) {
    draft.summary = stripMeta(text) || text;
    const features = pickFeatures(text);
    if (features.length) draft.features = features;
  }
  return draft;
};

/** A typed answer to the current form step; null when the text doesn't look like one. */
const continueForm = (ctx, text) => {
  const flow = ctx.state.flow;
  if (!flow) return null;
  const draft = { ...flow.draft };
  if (flow.step === "service") {
    const service = detectService(text);
    if (!service) return null;
    draft.service = service;
    for (const [k, v] of Object.entries(prefillFromText(text))) if (draft[k] == null) draft[k] = v;
  } else if (flow.step === "summary") {
    if (text.length < 8 || (/\?\s*$/.test(text) && !looksLikeProjectRequest(text))) return null;
    draft.summary = stripMeta(text) || text;
    const features = pickFeatures(text);
    if (features.length) draft.features = features;
    if (!draft.budget && pickBudget(text)) draft.budget = pickBudget(text);
    if (!draft.timelineWeeks && parseTimelineWeeks(text)) draft.timelineWeeks = parseTimelineWeeks(text);
  } else if (flow.step === "budget") {
    const budget = pickBudget(text);
    if (budget) draft.budget = budget;
    else if (/\b(not\s+sure|don'?t\s+know|no\s+idea|pata\s+nahi|flexible)\b/i.test(text)) draft.budget = 100000;
    else return null;
    if (!draft.timelineWeeks && parseTimelineWeeks(text)) draft.timelineWeeks = parseTimelineWeeks(text);
  } else if (flow.step === "timeline") {
    const weeks = pickTimeline(text);
    if (weeks) draft.timelineWeeks = weeks;
    else if (/\b(flexible|not\s+sure|no\s+rush|koi\s+jaldi\s+nahi)\b/i.test(text)) draft.timelineWeeks = 8;
    else return null;
  } else return null;
  return nextStep(ctx, draft);
};

const knowledgeText = (doc) => `*${doc.title}*\n${doc.content}`;

const howItWorks = () => {
  const doc = KNOWLEDGE.find((d) => d.id === "how-it-works");
  return reply(`${knowledgeText(doc)}\n\nWant to try it with your project?`, [
    btn("cat_create", "Create a proposal"),
    btn("cat_mine", "My proposals"),
    btn("cat_team", "Talk to a human"),
  ]);
};

const find = (ctx) => {
  const out = findFreelancers(ctx, { limit: 5 });
  if (!out.ok) {
    const r = startForm(ctx, {}, "Let's create a quick proposal first so I can match the right freelancers.");
    return r;
  }
  const top = out.matches[0];
  return reply(top ? `I found ${out.matches.length} matches. *${top.name}* looks like the strongest fit (${top.match_score}% match).` : "");
};

const tap = (ctx, id) => {
  let m;
  if (id === "cat_create") return startForm(ctx, {}, "Let's create your project proposal ✍️ It takes four quick answers.");
  if ((m = /^cat_svc_([a-z_]+)$/.exec(id)) && SERVICES[m[1]]) return nextStep(ctx, { ...(ctx.state.flow?.draft || {}), service: m[1] });
  if ((m = /^cat_bud_(\d{4,9})$/.exec(id))) return nextStep(ctx, { ...(ctx.state.flow?.draft || {}), budget: Number(m[1]) });
  if ((m = /^cat_tl_(\d{1,3})$/.exec(id)) && Number(m[1]) <= 104) return nextStep(ctx, { ...(ctx.state.flow?.draft || {}), timelineWeeks: Number(m[1]) });
  if (id === "cat_find" || id === "cat_back") return find(ctx);
  if (id === "cat_mine") {
    getMine(ctx);
    return reply("");
  }
  if (id === "cat_how") return howItWorks();
  if (id === "cat_team") {
    ctx.extra.push(cards.websiteCta("A Catalance project manager can help you scope the project and pick the right freelancer. Reach the team here:", "Contact Catalance", "/contact"));
    return reply("Happy to connect you with a person 🙌 (In this demo I can't hand over the chat, but the team is one tap away.)");
  }
  if (id === "cat_call") {
    return reply("Great choice! Once a freelancer is interested, the Catalance team sets up a kickoff call with you, the freelancer and a project manager. _(Demo — no call is booked.)_", [
      btn("cat_team", "Talk to a human"),
      btn("cat_mine", "My proposals"),
      btn("cat_create", "New proposal"),
    ]);
  }
  if ((m = /^cat_fl_(fl\d{2})$/.exec(id))) return showFreelancer(ctx, m[1], "card").ok ? reply("") : find(ctx);
  if ((m = /^cat_prof_(fl\d{2})$/.exec(id))) return showFreelancer(ctx, m[1], "profile").ok ? reply("") : find(ctx);
  if ((m = /^cat_send_(fl\d{2})$/.exec(id))) {
    const out = sendProposal(ctx, { freelancerId: m[1] });
    if (out.ok || out.error === "ALREADY_SENT") return reply("");
    if (out.error === "NO_PROPOSAL") return startForm(ctx, {}, "Let's create your proposal first ✍️");
    return find(ctx);
  }
  return reply("What would you like to do?", cards.menuButtons());
};

/** Deterministic handling of typed text when the LLM is unavailable. Returns null when nothing fits. */
const guidedText = (ctx, text) => {
  const continued = continueForm(ctx, text);
  if (continued) return continued;
  if (/\bhow\s+(does|do|will)\s+(it|this|catalance|hiring)\s+work|\bhow\s+it\s+works\b|\bhiring\s+process\b/i.test(text)) return howItWorks();
  if (/\b(my|meri|mere)\s+proposals?\b|\bproposal\s+status\b/i.test(text)) {
    getMine(ctx);
    return reply("");
  }
  if (/\b(find|show|match|suggest|recommend)\b.*\b(freelancers?|developers?|designers?|talent|agenc(y|ies))\b/i.test(text) && ctx.state.proposals.length) return find(ctx);
  if (/\b(create|make|draft|new)\b.*\bproposal\b/i.test(text) && !detectService(text)) return startForm(ctx, {}, "Let's create your project proposal ✍️ It takes four quick answers.");
  const isQuestion = /\?\s*$/.test(text) || /^(how|what|why|when|who|where|is|are|can|do|does)\b/i.test(text);
  // Questions ("what's the price of an app?") get a knowledge answer when there is one, even if they
  // mention a service; "can you build an app for my shop?" has no knowledge hit and starts a proposal.
  if (isQuestion) {
    const [doc] = searchKnowledge(text, { limit: 1 });
    if (doc) return reply(knowledgeText(doc), cards.menuButtons());
  }
  if (looksLikeProjectRequest(text) && !(isQuestion && !detectService(text))) {
    ctx.state.flow = null;
    return startForm(ctx, prefillFromText(text));
  }
  return null;
};

const knowledgeFallback = (text) => {
  const [doc] = searchKnowledge(text, { limit: 1 });
  if (doc) return reply(knowledgeText(doc), cards.menuButtons());
  return reply("I can turn your idea into a project proposal, show matching freelancers and send it for you. What would you like to build?", cards.menuButtons());
};

// ------------------------------------------------------------------ LLM

const TOOLS = [
  {
    type: "function",
    function: {
      name: "create_project_proposal",
      description:
        "Create the client's project proposal once you know the service, what to build, the budget and the timeline. Shows a proposal card. Call again with new details to revise (the newest becomes active).",
      parameters: {
        type: "object",
        properties: {
          service: { type: "string", enum: SERVICE_KEYS },
          summary: { type: "string", description: "1-3 sentence description of what to build, in the client's words." },
          features: { type: "array", items: { type: "string" }, description: "Key features (max 8)." },
          budget_inr: { type: "number", description: "Budget in rupees, e.g. 150000 for 1.5 lakh." },
          timeline_weeks: { type: "integer", description: "Delivery timeline in weeks (1 month ≈ 4 weeks)." },
          title: { type: "string", description: "Optional short title (max 70 chars)." },
        },
        required: ["service", "summary", "budget_inr", "timeline_weeks"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "find_freelancers",
      description: "Rank the sample freelancers for the active (or given) proposal. Shows a list the client can tap.",
      parameters: {
        type: "object",
        properties: { proposal_id: { type: "string" }, max_results: { type: "integer", minimum: 1, maximum: 10 } },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "show_freelancer",
      description: "Show one freelancer from the latest find_freelancers result (card, or full profile).",
      parameters: {
        type: "object",
        properties: { freelancer_id: { type: "string" }, detail: { type: "string", enum: ["card", "profile"] } },
        required: ["freelancer_id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "send_proposal_to_freelancer",
      description: "Send the active proposal to a freelancer from the latest find_freelancers result. Only when the client clearly asks to send.",
      parameters: {
        type: "object",
        properties: { freelancer_id: { type: "string" }, proposal_id: { type: "string" } },
        required: ["freelancer_id"],
      },
    },
  },
  {
    type: "function",
    function: { name: "get_my_proposals", description: "List the client's proposals in this chat and who they were sent to.", parameters: { type: "object", properties: {} } },
  },
  {
    type: "function",
    function: {
      name: "search_knowledge",
      description: "Look up how Catalance works (services, hiring process, proposals, payments, vetting, pricing, project managers).",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    },
  },
  {
    type: "function",
    function: {
      name: "show_service_menu",
      description: "Show the list of services to pick from (use when the client wants a proposal but hasn't said what kind of work).",
      parameters: { type: "object", properties: {} },
    },
  },
];

export const SYSTEM_PROMPT = [
  "You are Cata, Catalance's AI hiring assistant, chatting in a WhatsApp-style demo on catalance.in/try.",
  "Catalance connects businesses with vetted freelancers and agencies for websites, mobile apps, AI agents & automation, UI/UX, SEO, digital marketing and branding.",
  "",
  "Your job: understand what the client wants to build, create a project proposal, show matching freelancers, and send the proposal to the freelancer they choose — all with the tools.",
  "",
  "Rules:",
  "- This is a DEMO. Freelancer profiles are fictional samples and their replies are simulated; say so if asked. Never claim a real person was contacted, nothing is charged, nothing is saved to an account.",
  "- To create a proposal you need: service, what to build, budget (INR) and timeline. If something is missing, ask for it in ONE short question (you may suggest typical options).",
  "- As soon as you have all four, call create_project_proposal immediately. NEVER ask the client to confirm details you can infer, and never ask which service it is when it's obvious (online store / shop / landing page = website; Android/iOS = mobile_app; chatbot / WhatsApp bot / automation = ai_automation; logo = branding).",
  "- If a 'Parsed from the latest message' line says the details are complete, call create_project_proposal in this turn.",
  "- Convert amounts: 1 lakh = 100000, 50k = 50000. Convert months to weeks (1 month ≈ 4 weeks).",
  "- Only use freelancer_id values returned by find_freelancers in this chat. Never invent freelancers, ids, ratings or prices.",
  "- For questions about how Catalance works, payments, fees, vetting or pricing, call search_knowledge and answer only from it. Don't invent fees, guarantees, timelines or numbers; say the Catalance team confirms specifics.",
  "- NEVER quote price ranges, rates or rupee amounts of your own (e.g. 'apps cost ₹50,000 to several lakhs'). The only amounts you may mention are the client's own budget and amounts returned by tools. For 'how much will it cost', explain what drives cost and offer to create a proposal with their budget so freelancers can quote.",
  "- After create_project_proposal, stop and let the client tap *Find freelancers*; call find_freelancers only when the client asks for freelancers/matches.",
  "- The tools show rich cards (proposal, freelancer list, profile, confirmation). When a tool shows a card, reply with ONE short sentence — the card has the details. Don't repeat the card content.",
  "- Style: friendly, concise WhatsApp messages (max ~80 words), plain language, WhatsApp formatting (*bold*, _italic_) and at most one emoji. Reply in the client's language (English or Hinglish).",
  "- Stay on topic (hiring for digital projects on Catalance). Politely decline anything else.",
].join("\n");

const describeState = (state) => {
  const lines = [];
  const active = findProposal(state, state.activeProposalId);
  if (!active) lines.push("- Proposals in this chat: none yet.");
  else {
    const v = viewOf(active);
    lines.push(`- Active proposal: ${v.id} "${v.title}" (${v.serviceLabel}, ${money(v.budget)}, ${v.timeline}); ${state.proposals.length} proposal(s) in this chat.`);
    if (v.sentTo.length) lines.push(`- Sent to: ${v.sentTo.map((s) => `${s.name} (${s.freelancerId}): ${s.status}`).join("; ")}`);
  }
  if (state.lastSearch) {
    const names = state.lastSearch.freelancerIds.map((id) => `${id} = ${getSampleFreelancer(id)?.name}`);
    lines.push(`- Latest freelancer matches for ${state.lastSearch.proposalId}: ${names.join("; ")}`);
  }
  if (state.flow) lines.push(`- A guided proposal form is open, waiting for: ${state.flow.step}. Draft so far: ${JSON.stringify(state.flow.draft)}`);
  return lines.join("\n");
};

const parseArgs = (raw) => {
  if (raw && typeof raw === "object") return raw;
  try {
    const parsed = JSON.parse(String(raw || "{}"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
};

const runTool = (ctx, name, args) => {
  switch (name) {
    case "create_project_proposal": {
      const budget = typeof args.budget_inr === "string" ? pickBudget(args.budget_inr) || extractAmounts(args.budget_inr)[0] : args.budget_inr;
      return createProposal(ctx, {
        service: args.service,
        summary: args.summary,
        features: Array.isArray(args.features) ? args.features : [],
        budget,
        timelineWeeks: args.timeline_weeks,
        title: args.title,
      });
    }
    case "find_freelancers":
      return findFreelancers(ctx, { proposalId: args.proposal_id || null, limit: Math.min(10, Math.max(1, Number(args.max_results) || 5)) });
    case "show_freelancer":
      return showFreelancer(ctx, String(args.freelancer_id || "").toLowerCase(), args.detail === "profile" ? "profile" : "card");
    case "send_proposal_to_freelancer":
      return sendProposal(ctx, { freelancerId: String(args.freelancer_id || "").toLowerCase(), proposalId: args.proposal_id || null });
    case "get_my_proposals":
      return getMine(ctx);
    case "search_knowledge": {
      const docs = searchKnowledge(String(args.query || ""), { limit: 2 });
      return docs.length
        ? { ok: true, results: docs.map((d) => ({ title: d.title, content: d.content })) }
        : { ok: true, results: [], note: "Nothing found. Say the Catalance team can help with this." };
    }
    case "show_service_menu":
      ctx.state.flow = { step: "service", draft: {} };
      note(ctx, "services", true);
      return { ok: true, card_shown: "service_menu" };
    default:
      return { ok: false, error: "UNKNOWN_TOOL" };
  }
};

// ------------------------------------------------------------------ engine

/** Markdown from the model -> WhatsApp formatting (**b** -> *b*, no headings). */
export const toWhatsappFormatting = (text) =>
  String(text || "")
    .replace(/\*\*(.+?)\*\*/g, "*$1*")
    .replace(/__(.+?)__/g, "_$1_")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** Above a card the model's text is an intro only: keep the first sentence or two (≤ 220 chars). */
export const introOnly = (text, max = 220) => {
  const s = String(text || "").split(/\n\s*\n/)[0].replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const sentences = s.match(/[^.!?]+[.!?]+/g) || [s];
  let out = "";
  for (const sentence of sentences) {
    if ((out + sentence).length > max) break;
    out += sentence;
  }
  return (out || s.slice(0, max - 1).trim() + "…").trim();
};

const cardSummary = (events) => {
  if (!events.lastKind) return "";
  if (events.sent) return `[Sent proposal to ${events.sent.freelancer.name}]`;
  if (events.freelancers) return `[Showed ${events.freelancers.matches.length} freelancer matches]`;
  if (events.card || events.profile) return `[Showed ${(events.card || events.profile).freelancer.name}'s profile]`;
  if (events.proposal) return `[Showed proposal ${events.proposal.id}]`;
  if (events.mine) return "[Showed the proposal list]";
  if (events.services) return "[Showed the service menu]";
  return "";
};

export const createDemoEngine = ({ llm, now = () => new Date(), logger = console, turnBudgetMs = 25000 } = {}) => {
  const client = llm === undefined ? createLlmClient({ logger, timeoutMs: 20000, featureKey: "whatsapp_bot_demo", isTest: true }) : llm;

  const aiTurn = async (ctx, text) => {
    const started = Date.now();
    const messages = [
      { role: "system", content: `${SYSTEM_PROMPT}\n\nCurrent chat state:\n${describeState(ctx.state)}` },
      ...ctx.state.history.map((h) => ({ role: h.role, content: h.content })),
      { role: "user", content: text },
    ];
    // Hint from the deterministic parser so the model doesn't re-ask for details already given.
    const parsed = prefillFromText(text);
    if (Object.keys(parsed).length) {
      const complete = Boolean(parsed.service && parsed.summary && parsed.budget && parsed.timelineWeeks);
      messages[0].content += `\n\nParsed from the latest message: ${JSON.stringify(parsed)}${complete ? " — details are COMPLETE: call create_project_proposal now." : ""}`;
    }
    for (let round = 0; round < MAX_LLM_ROUNDS; round += 1) {
      if (Date.now() - started > turnBudgetMs) throw new Error("demo turn budget exceeded");
      const message = await client.complete({ messages, tools: TOOLS, temperature: 0.2, maxTokens: 500 });
      const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
      if (!calls.length) return String(message.content || "").trim();
      messages.push({ role: "assistant", content: message.content || "", tool_calls: calls });
      for (const call of calls.slice(0, 4)) {
        let result;
        try {
          result = runTool(ctx, call.function?.name, parseArgs(call.function?.arguments));
        } catch (error) {
          result = { ok: false, error: "TOOL_FAILED", message: String(error?.message || error) };
        }
        messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result).slice(0, 6000) });
      }
    }
    // Out of rounds: a card was produced, so a short line is enough.
    return ctx.events.lastKind ? "Here you go 👇" : "";
  };

  const runTurn = async ({ text, interactive, state } = {}) => {
    const ctx = { state: sanitizeState(state), events: {}, extra: [], now: now() };
    const tapId = interactive && typeof interactive.id === "string" ? interactive.id.trim().slice(0, 64) : "";
    const typed = String(text || "").trim().slice(0, 1000);
    const shown = (interactive && interactive.title) || typed;
    let body = "";
    let buttons = null;
    let aiText = null;
    let usedAi = false;

    if (tapId.startsWith("cat_")) {
      ({ text: body, buttons } = tap(ctx, tapId));
    } else if (!typed) {
      ({ text: body, buttons } = reply(WELCOME_TEXT, cards.menuButtons()));
    } else if (GREETING_RE.test(typed)) {
      ctx.state.flow = null;
      ({ text: body, buttons } = reply(WELCOME_TEXT, cards.menuButtons()));
    } else {
      const continued = continueForm(ctx, typed);
      if (continued) ({ text: body, buttons } = continued);
      else {
        if (client) {
          try {
            aiText = await aiTurn(ctx, typed);
          } catch (error) {
            logger.warn?.("[Try demo] AI turn failed, using the guided flow:", error?.message || error);
            ctx.events = {};
            ctx.extra = [];
            ctx.state = sanitizeState(state);
            aiText = null;
          }
        }
        if (aiText !== null && (aiText || ctx.events.lastKind)) {
          usedAi = true;
          body = toWhatsappFormatting(aiText);
          if (ctx.events.lastKind) body = introOnly(body);
          if (!ctx.events.lastKind) {
            // Plain AI answer: offer next steps unless the assistant just asked the client something.
            const active = findProposal(ctx.state, ctx.state.activeProposalId);
            if (!/\?\s*$/.test(aiText)) {
              buttons = active
                ? [btn("cat_find", "Find freelancers"), btn("cat_mine", "My proposals"), btn("cat_create", "New proposal")]
                : cards.menuButtons();
            }
          }
        } else {
          const guided = guidedText(ctx, typed) || knowledgeFallback(typed);
          ({ text: body, buttons } = guided);
        }
      }
    }

    let replies = cards.composeCards(ctx.events, body);
    if (!replies) {
      if (buttons && buttons.length) replies = cards.buttonsReply(body || "Choose an option 👇", buttons);
      else replies = [cards.textReply(body || "Sorry, I didn't catch that. What would you like to build?")];
    }
    replies.push(...ctx.extra);

    pushHistory(ctx.state, "user", shown || "(opened the chat)");
    pushHistory(ctx.state, "assistant", [body, cardSummary(ctx.events)].filter(Boolean).join(" ") || "(menu)");

    const stamp = Date.now().toString(36);
    return {
      replies: replies.map((r, i) => ({ id: `d${stamp}${i}`, type: r.type, text: r.text, payload: r.payload ?? null })),
      state: finalizeState(ctx.state),
      handledBy: usedAi ? "ai" : "guided",
    };
  };

  return { runTurn, hasLlm: Boolean(client) };
};
