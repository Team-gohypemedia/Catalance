// Catalance WhatsApp AI agent: state machine + LLM tool loop.
//
// Everything external is injected (platform, store, sender, llm) so the flow is unit-testable and the
// simulator can run it in dry-run mode. Button ids are namespaced "wa_" so they never collide with
// the old bot's "btn_"/"step2_"/"final_" ids.

import { buildButtons, buildCtaUrl, buildList, buildText, clamp, formatInr } from "./whatsapp-payloads.js";
import { buildMagicLinkUrl, signMagicLinkToken } from "./magic-link.js";
import { CLIENT_TOOLS, FREELANCER_TOOLS, parseToolCall } from "./tools.js";
import { MAX_MATCHES, digitsOnly } from "./config.js";
import { baseAgentLines, buildBrainSection, toWhatsappText } from "./brain/prompt.js";
import {
  BUDGET_HINT_RE,
  BUSINESS_NAME_HINT_RE,
  TIMELINE_HINT_RE,
  composeDescription,
  findBudgetEntry,
  findEntry,
  findTimelineEntry,
  firstOpenIndex,
  flowAnswerValues,
  flowEntries,
  guessServiceFromText,
  hasBranching,
  isPersonNameQuestion,
  isSideQuestion,
  isSkipText,
  looksLikeProjectRequest,
  matchOptionIndexes,
  nextOpenIndex,
  normalizeQuestions,
  parseAnswer,
  renderQuestion,
} from "./question-flow.js";

const HISTORY_LIMIT = 12;
const MAX_TOOL_ROUNDS = 4;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const GREETING_RE = /^(hi+|hello+|hey+|hii+|helo|start|menu|main menu|namaste|good (morning|afternoon|evening))[\s!.]*$/i;
const MENU_RE = /^(menu|main menu|cancel|stop|exit)[\s!.]*$/i;
// "start over" mid-questionnaire must restart, not be saved as the answer to the current question.
// Replies that are never a person's name (whole message only, so "Han Solo" or "Hari" still pass).
const NOT_A_NAME_RE = /^(yes|yeah|yep|yup|ok|okay|sure|no|nope|haan|done|confirm|proceed|thanks|thank you|i'?m a freelancer|hire talent|hire an expert|get hired|find work|use)[\s!.]*$/i;
export const RESTART_RE = /^(start over|start again|restart|reset|new project|create new project|start a new project)[\s!.]*$/i;
const HUMAN_RE = /^(agent|human|talk to (a )?(human|person|team)|talk to us|support|contact team|call me)[\s!.]*$/i;
const AFFIRM_RE =
  /^(yes|yeah|yep|yup|ok|okay|sure|go ahead|go on|create( it| the proposal)?|confirm(ed)?|done|proceed|haan|han|ha|theek hai|thik hai|perfect|looks good|sounds good|all good)\b/i;
const WIZARD_STEPS = new Set(["wiz_service", "wiz_description", "wiz_budget", "wiz_timeline", "edit"]);
// "create new proposal", "post a project", "start a new project", "new proposal"
const CREATE_PROJECT_RE =
  /\b(create|make|start|post|write|draft|submit|add)\s+(a\s+|an\s+|my\s+|the\s+|one\s+)?(new\s+)?(proposal|project|brief|requirement|job)s?\b|\bnew\s+(proposal|project)s?\b/i;
const SEND_PROPOSAL_RE = /\bsend\s+(a\s+|an\s+|my\s+|the\s+)?(new\s+)?proposals?\b/i;
const HIRE_RE = /\b(hire|hiring)\b/i;
const NEED_RE = /\b(i|we)\s+(need|want|require|am looking for|are looking for)\b/i;
// One-word mode switches for people who are both a client and a freelancer.
const TO_CLIENT_RE = /^(hire|hire talent|hire someone|hire a freelancer|hire an expert|hire expert|hire experts|client|client mode|hiring mode|switch to client|switch to hiring)[\s!.]*$/i;
const TO_FREELANCER_RE = /^(freelancer|freelancer mode|freelance mode|switch to freelancer|switch to freelancing|my invites|invites|expert|expert mode|switch to expert|get hired|find work|find projects|my work|job offers|my job offers)[\s!.]*$/i;
// What the webhook passes for media without a caption: "[AUDIO message]", "[Image]", "[STICKER message]".
const MEDIA_PLACEHOLDER_RE = /^\[(image|interactive reply|[a-z_]+ message)\]$/i;
const DASHBOARD_RE = /^(dashboard|open dashboard|my dashboard|website|open website|my account|open my account|login|log in)[\s!.]*$/i;
const FREELANCER_PROPOSALS_RE = /^(show |see |view |check |list )?(my )?(proposals?|invites?|invitations?|project invites?|project invitations?|job offers?|offers?)[\s!.?]*$/i;
// Button actions that only make sense in one mode; tapping one switches to that mode.
const FREELANCER_ACTIONS = new Set(["fprops", "view", "acc", "dec", "decr"]);
const CLIENT_ACTIONS = new Set(["newseed", "qtext", "new", "projects", "proj", "svc", "svcp", "qa", "qskip", "qedit", "qre", "bud", "tl", "gen", "edit", "find", "back", "fl", "prof", "send"]);

/** True while the client is answering questions; short replies there are answers, not commands. */
const inForm = (turn) => turn.session.mode === "client" && (turn.session.step === "q_flow" || WIZARD_STEPS.has(turn.session.step));

const hasRole = (user, role) => [user?.role, ...(user?.roles || [])].some((entry) => String(entry || "").toUpperCase() === role);

export const DECLINE_REASONS = Object.freeze([
  { key: "budget_not_fit", title: "Budget too low", description: "Budget does not fit the project scope" },
  { key: "timeline_unrealistic", title: "Timeline too short", description: "Timeline is not realistic" },
  { key: "scope_unclear", title: "Scope unclear", description: "Project requirements are unclear" },
  { key: "skill_mismatch", title: "Not my skill", description: "Project is outside my current expertise" },
  { key: "workload_capacity", title: "No capacity now", description: "I do not have capacity right now" },
]);

const BUDGET_PRESETS = { b1: 25000, b2: 75000, b3: 150000 };
const TIMELINE_PRESETS = { t1: "2 weeks", t2: "1 month", t3: "2-3 months" };
// Most-asked first. Services not listed here follow in catalog order, so new ones still show.
const PREFERRED_SERVICE_ORDER = [
  "website_uiux", "app_dev", "app_development", "ai_automation", "seo", "paid_advertising_performance",
  "social_media_marketing_organic", "branding", "creative_design", "video_services", "software_development", "whatsapp_chatbot",
];
// A WhatsApp list holds 10 rows. With more services than that, pages of 9 plus a "More services" row.
const SERVICE_PAGE_SIZE = 9;
const MORE_SERVICES_RE = /^(more|more services|other|others|other services|show all|all services|next)[\s!.]*$/i;

/** "CRM & ERP Integrated Solutions" → "CRM & ERP Integrated" (list titles are 24 characters at most). */
const shortServiceTitle = (name) => {
  const base = String(name || "").replace(/\s*\(.*\)\s*$/, "").trim();
  if (base.length <= 24) return base;
  const cut = base.slice(0, 24);
  const atWord = cut.slice(0, cut.lastIndexOf(" ")).replace(/[\s&,/-]+$/, "");
  return atWord.length >= 10 ? atWord : cut;
};

/** "50k" → 50000, "1.5 lakh" → 150000, "₹75,000" → 75000, "2 cr" → 20000000. */
export const parseBudgetInr = (text) => {
  const value = String(text || "").toLowerCase().replace(/,/g, "");
  const match = value.match(/(\d+(?:\.\d+)?)\s*(k|thousand|l|lac|lakh|lakhs|lacs|cr|crore|crores)?\b/);
  if (!match) return null;
  const number = Number(match[1]);
  const unit = match[2] || "";
  const multiplier = /^k|thousand/.test(unit) ? 1000 : /^l/.test(unit) ? 100000 : /^cr/.test(unit) ? 10000000 : 1;
  const amount = Math.round(number * multiplier);
  return amount >= 500 ? amount : null;
};

export const parseButtonId = (id) => {
  const raw = String(id || "").trim();
  if (!raw.startsWith("wa_")) return null;
  const [action, ...args] = raw.slice(3).split(":");
  return { action, args };
};

const firstName = (name) => String(name || "").trim().split(/\s+/)[0] || "there";

const stripMarkdown = (markdown) =>
  String(markdown || "")
    .replace(/^#+\s*/gm, "")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const extractJson = (text) => {
  const source = String(text || "");
  const start = source.indexOf("{");
  const end = source.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(source.slice(start, end + 1));
  } catch {
    return null;
  }
};

const GENERIC_TITLE_RE = /^(project\s+)?proposal$|^untitled|^new project$/i;

const labeledValue = (source, labelPattern) => {
  const match = source.match(new RegExp(`^\\s*[-*]?\\s*\\*{0,2}(?:${labelPattern})\\*{0,2}\\s*:\\s*\\*{0,2}\\s*(.+)$`, "im"));
  return String(match?.[1] || "").replace(/[*_`#]/g, "").trim();
};

/**
 * The proposal's own title, like the website (proposal-utils resolveProposalProjectName): a
 * "Project Name/Title:" line, then the first "# " heading, then the "Business Name:" line.
 */
export const titleFromMarkdown = (markdown, { useBusinessName = true, exclude = [] } = {}) => {
  const source = String(markdown || "");
  const heading = String(source.match(/^#\s+(.+)$/m)?.[1] || "").replace(/[*_`#]/g, "").trim();
  const candidates = [labeledValue(source, "project\\s+(?:title|name)"), heading];
  if (useBusinessName) candidates.push(labeledValue(source, "business\\s+name"));
  // The proposal writer sometimes puts the client's own name as the heading ("# Ravi Kumar"); that
  // is never the project's title.
  const excluded = new Set(exclude.map((name) => String(name || "").trim().toLowerCase()).filter(Boolean));
  for (const title of candidates) {
    if (title.length >= 4 && !GENERIC_TITLE_RE.test(title) && !excluded.has(title.toLowerCase())) return clamp(title, 120);
  }
  return null;
};

const titleFromDescription = (description, serviceName) => {
  const sentence = String(description || "").split(/[.\n!?]/)[0].trim();
  const base = sentence.length >= 8 ? sentence : `${serviceName || "New"} project`;
  return clamp(base.charAt(0).toUpperCase() + base.slice(1), 80);
};

const errorMessage = (error) => {
  const status = Number(error?.statusCode || error?.status || 0);
  if (status && status < 500 && error?.message) return error.message;
  return "Something went wrong on our side. Please try again in a moment.";
};

export const isDraftComplete = (draft = {}) =>
  Boolean(draft.serviceKey && String(draft.description || "").trim().length >= 10 && Number(draft.budget) > 0 && draft.timeline);

export const missingDraftFields = (draft = {}) => {
  const missing = [];
  if (!draft.serviceKey) missing.push("service");
  if (String(draft.description || "").trim().length < 10) missing.push("description");
  if (!(Number(draft.budget) > 0)) missing.push("budget");
  if (!draft.timeline) missing.push("timeline");
  return missing;
};

export const createAgent = ({
  platform,
  store,
  sender,
  llm = null,
  frontendUrl,
  jwtSecret,
  now = () => Date.now(),
  logger = console,
  aiPmBridge = null,
  // WhatsApp sales flow (sales/): only passed when WHATSAPP_SALES_FLOW_ENABLED=true and its parts loaded.
  salesFlow = null,
  isSalesFlowEnabled = null,
  // Admin training (brain/): { getLive: async () => content | null }. Absent → the bot runs untrained.
  brain = null,
}) => {
  /** The team's training for this message ("" when there is none or it cannot be read). */
  const trainingFor = async (query, { maxKnowledgeChars = 6000 } = {}) => {
    if (!brain || typeof brain.getLive !== "function") return "";
    try {
      return buildBrainSection(await brain.getLive(), { query, maxKnowledgeChars });
    } catch (error) {
      logger.warn?.("[WhatsApp Agent] Training not applied:", error?.message || error);
      return "";
    }
  };

  // ---------------------------------------------------------------- helpers bound to a turn
  const makeTurn = async ({ phone, text, buttonId, senderName }) => {
    const session = await store.load(phone);
    session.state = session.state || {};
    const turn = {
      phone,
      text: String(text || "").trim(),
      buttonId: buttonId ? String(buttonId) : null,
      senderName: senderName || null,
      session,
      user: null,
      deferred: [],
      sentCount: 0,
    };
    turn.reply = async (message) => {
      turn.sentCount += 1;
      return sender.send(phone, message);
    };
    turn.defer = (message) => turn.deferred.push(message);
    turn.flush = async () => {
      const queued = turn.deferred.splice(0);
      for (const message of queued) await turn.reply(message);
    };
    return turn;
  };

  const remember = (session, role, content) => {
    const history = Array.isArray(session.state.history) ? session.state.history : [];
    history.push({ role, content: clamp(content, 1200) });
    session.state.history = history.slice(-HISTORY_LIMIT);
  };

  const services = async () => {
    const list = await platform.listServices();
    return list;
  };

  const findService = (list, value) => {
    const needle = String(value || "").trim().toLowerCase();
    if (!needle) return null;
    return (
      list.find((service) => service.id.toLowerCase() === needle) ||
      list.find((service) => service.name.toLowerCase() === needle) ||
      list.find((service) => service.name.toLowerCase().includes(needle) || needle.includes(service.id.replace(/_/g, " "))) ||
      null
    );
  };

  // ---------------------------------------------------------------- website links
  const PAGE_PATHS = {
    proposals: () => "/client/proposal",
    dashboard: (turn) => (turn.session.mode === "freelancer" ? "/freelancer" : "/client"),
    marketplace: () => "/marketplace",
    project: (_turn, project) =>
      project && !["OPEN", "DRAFT"].includes(String(project.status || "").toUpperCase()) ? `/client/project/${project.id}` : "/client/proposal",
    fproposals: () => "/freelancer/proposals/received",
    fproject: (_turn, project) => (project ? `/freelancer/project/${project.id}` : "/freelancer/proposals/accepted"),
    onboarding: () => "/freelancer/onboarding",
    profile: (turn) => (turn.session.mode === "freelancer" ? "/freelancer/profile" : "/client/profile"),
  };

  const sendWebsiteLink = async (turn, page, { projectId = null, body = null, displayText = "Open Catalance", defer = false } = {}) => {
    if (!turn.user) return;
    let project = null;
    if (projectId) project = await platform.getProject(projectId).catch(() => null);
    const pathFor = PAGE_PATHS[page] || PAGE_PATHS.dashboard;
    const redirectTo = pathFor(turn, project);
    // Sign in with the role the chat is in, so a freelancer who is hiring lands on the client pages.
    const role = turn.session.mode === "freelancer" ? "FREELANCER" : "CLIENT";
    const { token, jti } = signMagicLinkToken({ userId: turn.user.id, phone: turn.phone, redirectTo, jwtSecret, role });
    const issued = Array.isArray(turn.session.state.magic) ? turn.session.state.magic : [];
    issued.push({ jti, exp: now() + 15 * 60 * 1000, used: false });
    turn.session.state.magic = issued.filter((entry) => entry.exp > now()).slice(-10);
    const message = buildCtaUrl({
      body: body || "Tap below to continue on Catalance. You will be signed in automatically (link valid for 15 minutes).",
      displayText,
      url: buildMagicLinkUrl({ frontendUrl, token }),
    });
    if (defer) turn.defer(message);
    else await turn.reply(message);
  };

  // ---------------------------------------------------------------- menus
  const sendClientMenu = (turn, intro = null) =>
    turn.reply(
      buildButtons({
        body: intro || `Hi ${firstName(turn.user?.fullName)}! I'm the Catalance assistant. Just tell me what work you need done, or pick an option:`,
        buttons: [
          { id: "wa_new", title: "Start a project" },
          { id: "wa_projects", title: "My projects" },
          { id: "wa_human", title: "Talk to us" },
        ],
        footer: hasRole(turn.user, "FREELANCER") ? "Type job offers to see work sent to you" : "Catalance · Hire trusted experts",
      })
    );

  // Freelancers can hire too (same account, like the website's role switch): "Hire talent" starts
  // the client flow.
  const sendFreelancerMenu = (turn, intro = null) =>
    turn.reply(
      buildButtons({
        body:
          intro ||
          `Hi ${firstName(turn.user?.fullName)}! New job offers will come to you right here. Need someone for your own work? Tap *Hire an expert*.`,
        buttons: [
          { id: "wa_fprops", title: "My job offers" },
          { id: "wa_hire", title: "Hire an expert" },
          { id: "wa_human", title: "Talk to us" },
        ],
        footer: "Catalance · Get hired · Type website to open it",
      })
    );

  const sendMenu = (turn, intro) => (turn.session.mode === "freelancer" ? sendFreelancerMenu(turn, intro) : sendClientMenu(turn, intro));

  // ---------------------------------------------------------------- onboarding (unknown numbers)
  const startOnboarding = async (turn) => {
    turn.session.mode = "onboarding";
    turn.session.step = "onb_role";
    // Keep a first message that already describes the project ("I need a website for my cafe"), so
    // the questionnaire can start with it right after sign-up instead of asking again.
    const firstText = turn.buttonId ? "" : String(turn.text || "");
    const seed = firstText.length >= 15 && !GREETING_RE.test(firstText) && !MEDIA_PLACEHOLDER_RE.test(firstText) ? clamp(firstText, 4000) : null;
    turn.session.state.onboarding = { suggestedName: turn.senderName || null, ...(seed ? { seed } : {}) };
    await turn.reply(
      buildButtons({
        body:
          "Welcome to *Catalance*! We help you get work done by trusted experts: websites, apps, AI, design and marketing.\n\nWhat would you like to do?",
        buttons: [
          { id: "wa_role:client", title: "Hire an expert" },
          { id: "wa_role:freelancer", title: "Get hired" },
        ],
      })
    );
  };

  const askName = async (turn) => {
    turn.session.step = "onb_name";
    const suggested = turn.session.state.onboarding?.suggestedName;
    if (suggested) {
      await turn.reply(
        buildButtons({
          body: `Great. What's your full name? Tap below if it's *${clamp(suggested, 60)}*, or type your name.`,
          buttons: [{ id: "wa_name_ok", title: `Use ${suggested}` }],
        })
      );
    } else {
      await turn.reply(buildText("Great. What's your full name?"));
    }
  };

  const askEmail = async (turn) => {
    turn.session.step = "onb_email";
    await turn.reply(
      buildButtons({
        body: "Thanks! What's your email? We'll send your project updates and bills there.",
        buttons: [{ id: "wa_skip_email", title: "Skip for now" }],
      })
    );
  };

  const finishOnboarding = async (turn) => {
    const data = turn.session.state.onboarding || {};
    const seed = data.seed || null;
    const { user, usedEmail } = await platform.createWhatsappUser({
      phone: turn.phone,
      fullName: data.name,
      email: data.email,
      role: data.role,
    });
    turn.user = user;
    turn.session.userId = user.id;
    turn.session.mode = user.role === "FREELANCER" ? "freelancer" : "client";
    turn.session.step = null;
    delete turn.session.state.onboarding;
    const emailNote = data.email && !usedEmail ? "\n\n(That email already has a Catalance account, so I linked this one to your phone number. You can sign in with your phone on the website.)" : "";
    if (turn.session.mode === "freelancer") {
      await turn.reply(buildText(`Your Catalance account is ready, ${firstName(user.fullName)}. Now let's get you hired!${emailNote}`));
      await sendWebsiteLink(turn, "onboarding", {
        body: "Next, fill in your profile (your skills, past work and price) so clients can find you. Once it's approved, new job offers will come right here on WhatsApp.",
        displayText: "Fill my profile",
      });
    } else if (seed) {
      await turn.reply(buildText(`You're all set, ${firstName(user.fullName)}! Your Catalance account is ready.${emailNote}\n\nLet's turn your message into a proposal.`));
      await startNewProject(turn, seed);
    } else {
      await sendClientMenu(
        turn,
        `You're all set, ${firstName(user.fullName)}! Your Catalance account is ready.${emailNote}\n\nJust tell me what work you need (for example: "a website to sell cakes for my bakery") and I'll write your project details and find experts for you.`
      );
    }
  };

  const handleOnboarding = async (turn, parsed) => {
    const onboarding = (turn.session.state.onboarding = turn.session.state.onboarding || {});
    if (parsed?.action === "role") {
      onboarding.role = parsed.args[0] === "freelancer" ? "FREELANCER" : "CLIENT";
      return askName(turn);
    }
    if (parsed?.action === "name_ok" && onboarding.suggestedName) {
      onboarding.name = clamp(onboarding.suggestedName, 120);
      return askEmail(turn);
    }
    if (parsed?.action === "skip_email") {
      onboarding.email = null;
      return finishOnboarding(turn);
    }
    const step = turn.session.step;
    if (step === "onb_role") {
      const lower = turn.text.toLowerCase();
      if (/freelanc|work|job|developer|designer/.test(lower)) onboarding.role = "FREELANCER";
      else if (/hire|client|project|build|need/.test(lower)) onboarding.role = "CLIENT";
      if (onboarding.role) return askName(turn);
      return startOnboarding(turn);
    }
    if (step === "onb_name") {
      const name = turn.text.replace(/[^\p{L}\p{M}\s.'-]/gu, "").trim();
      const notAName =
        GREETING_RE.test(name) || NOT_A_NAME_RE.test(name) || TO_CLIENT_RE.test(name) || TO_FREELANCER_RE.test(name) || name.split(/\s+/).length > 6;
      if (name.length < 2 || notAName) return turn.reply(buildText("Please type your full name (for example: Priya Sharma)."));
      onboarding.name = clamp(name, 120);
      return askEmail(turn);
    }
    if (step === "onb_email") {
      const email = turn.text.toLowerCase().trim();
      if (!EMAIL_RE.test(email)) {
        return turn.reply(
          buildButtons({ body: "That doesn't look like an email. Please type it again, or skip.", buttons: [{ id: "wa_skip_email", title: "Skip for now" }] })
        );
      }
      onboarding.email = email;
      return finishOnboarding(turn);
    }
    return startOnboarding(turn);
  };

  // ---------------------------------------------------------------- client: drafting
  const draftSummary = (draft) =>
    [
      `*${draft.title || "Your project"}*`,
      `Service: ${draft.serviceName || "—"}`,
      `Budget: ${formatInr(draft.budget)}`,
      `Timeline: ${draft.timeline || "—"}`,
      draft.features?.length ? `Features: ${draft.features.slice(0, 6).join(", ")}` : null,
      "",
      clamp(draft.description || "", 500),
    ]
      .filter((line) => line !== null)
      .join("\n");

  const sendDraftReview = async (turn, { defer = false } = {}) => {
    const draft = turn.session.draft || {};
    const editing = Boolean(turn.session.state.editingProjectId);
    const entries = draft.flow?.done ? flowEntries(draft.flow) : [];
    if (entries.length) {
      // Answers to the admin questionnaire: full list as text, then the action buttons.
      const emit = defer ? turn.defer : turn.reply;
      const lines = [
        `*${draft.serviceName || "Your project"}*`,
        draft.seed ? clamp(draft.seed, 300) : null,
        "",
        ...entries.map((entry) => `• ${clamp(entry.question, 100)}\n   ${entry.answer === null ? "_Skipped_" : clamp(entry.answer, 220)}`),
        "",
        `Budget: ${formatInr(draft.budget)}`,
        `Timeline: ${draft.timeline || "—"}`,
      ].filter((line) => line !== null);
      await emit(buildText(`Here's what I have:\n\n${lines.join("\n")}`));
      await emit(
        buildButtons({
          body: `Shall I ${editing ? "update" : "create"} the proposal? I'll write it and save it to your Catalance account.`,
          buttons: [
            { id: "wa_gen", title: editing ? "Update proposal" : "Create proposal" },
            { id: "wa_qedit", title: "Change an answer" },
            { id: "wa_new", title: "Start over" },
          ],
        })
      );
      return;
    }
    const message = buildButtons({
      body: `Here's what I have:\n\n${draftSummary(draft)}\n\nShall I ${editing ? "update" : "create"} the proposal?`,
      buttons: [
        { id: "wa_gen", title: editing ? "Update proposal" : "Create proposal" },
        { id: "wa_new", title: "Start over" },
        { id: "wa_menu", title: "Menu" },
      ],
    });
    if (defer) turn.defer(message);
    else await turn.reply(message);
  };

  const askService = async (turn, body = null, { page = 0 } = {}) => {
    turn.session.step = "wiz_service";
    const list = await services();
    const ordered = [
      ...PREFERRED_SERVICE_ORDER.map((id) => list.find((service) => service.id === id)).filter(Boolean),
      ...list.filter((service) => !PREFERRED_SERVICE_ORDER.includes(service.id)),
    ];
    const pages = [];
    if (ordered.length <= 10) pages.push(ordered);
    else for (let i = 0; i < ordered.length; i += SERVICE_PAGE_SIZE) pages.push(ordered.slice(i, i + SERVICE_PAGE_SIZE));
    const index = Math.min(Math.max(0, Number.parseInt(page, 10) || 0), pages.length - 1);
    const rows = pages[index].map((service) => {
      const title = shortServiceTitle(service.name);
      // The admin's one-line description; the full name when the title had to be shortened.
      const description = service.description || (title !== service.name ? service.name : "");
      return { id: `wa_svc:${service.id}`, title, ...(description ? { description } : {}) };
    });
    if (pages.length > 1) {
      const next = (index + 1) % pages.length;
      rows.push(
        next === 0
          ? { id: "wa_svcp:0", title: "Back to top services", description: "Website, app, AI automation, SEO and more" }
          : { id: `wa_svcp:${next}`, title: "More services", description: pages[next].map((service) => shortServiceTitle(service.name)).join(", ") }
      );
    }
    const intro =
      index > 0
        ? "More services. Pick one, or just tell me what you need."
        : `We offer ${ordered.length} services. Pick one, or just tell me what you need (for example "I need a logo for my bakery").`;
    await turn.reply(
      buildList({
        body: body || intro,
        buttonText: index > 0 ? "More services" : "Choose service",
        sectionTitle: "Services",
        rows,
      })
    );
  };

  // ---------------------------------------------------------------- client: service questionnaire
  // The questions the Catalance team set per service (Admin → Service Questions) are asked one by
  // one, with the same branching as the website. Answers are handled deterministically (no LLM), so
  // the flow works the same with any model, or none.

  const loadServiceFlow = async (serviceKey) => {
    if (!serviceKey || typeof platform.getServiceFlow !== "function") return null;
    try {
      const flow = await platform.getServiceFlow(serviceKey);
      return flow ? { ...flow, questions: normalizeQuestions(flow.questions) } : null;
    } catch (error) {
      logger.warn?.("[WhatsApp Agent] Could not load service questions:", error?.message || error);
      return null;
    }
  };

  const parseBudget = async (text) => {
    if (typeof platform.parseBudget === "function") {
      const amount = Number(await platform.parseBudget(text).catch(() => null));
      if (amount > 0) return amount;
    }
    return parseBudgetInr(text);
  };

  const askFlowQuestion = (turn, flowDef, { intro = "", note = "" } = {}) => {
    const flow = turn.session.draft.flow;
    const branching = hasBranching(flowDef.questions);
    // Count only questions the client was asked (not ones filled in automatically).
    const answered = Object.entries(flow.answers || {});
    const answeredSlugs = answered.filter(([, entry]) => !entry?.auto).map(([slug]) => slug);
    const question = flowDef.questions[flow.index];
    const editPosition = flow.editing ? answeredSlugs.indexOf(question.slug) : -1;
    turn.session.step = "q_flow";
    return turn.reply(
      renderQuestion(question, {
        index: flow.index,
        number: editPosition >= 0 ? editPosition + 1 : answeredSlugs.length + 1,
        total: branching ? null : flowDef.questions.length - (answered.length - answeredSlugs.length),
        intro: [intro, note].filter(Boolean).join("\n\n"),
      })
    );
  };

  /** Fills answers the client already gave in their first message, like the website's extractor. */
  const prefillAnswers = async (turn, flowDef) => {
    const draft = turn.session.draft;
    const seed = String(draft.seed || "");
    if (!llm || seed.length < 15) return 0;
    let content = "";
    try {
      const message = await llm.complete({
        messages: [
          {
            role: "system",
            content:
              'You read a client\'s first message and fill in a questionnaire. Answer a question only when the message states the answer clearly; leave out everything else. Never guess budgets, dates or numbers. For single_option and multi_option questions use only the exact option texts given. Reply with JSON only: {"answers": {"<slug>": "<answer>"}} (a multi_option answer may be an array of option texts).',
          },
          {
            role: "user",
            content: JSON.stringify({
              service: flowDef.name,
              message: seed,
              questions: flowDef.questions.map((q) => ({ slug: q.slug, question: q.text, type: q.type, options: q.options.map((o) => o.label) })),
            }),
          },
        ],
        temperature: 0,
        maxTokens: 400,
      });
      content = String(message?.content || "");
    } catch (error) {
      logger.warn?.("[WhatsApp Agent] Answer prefill skipped:", error?.message || error);
      return 0;
    }
    const answers = extractJson(content)?.answers;
    if (!answers || typeof answers !== "object") return 0;
    const seedHasBudget = Boolean(await parseBudget(seed));
    const seedHasTimeline = /\d|asap|urgent|week|month|day|year/i.test(seed);
    let count = 0;
    for (const question of flowDef.questions) {
      let value = answers[question.slug];
      if (value === undefined || value === null) continue;
      value = (Array.isArray(value) ? value.map(String).join(", ") : String(value)).trim();
      if (!value || /^(unknown|not specified|not mentioned|n\/a|none|null)$/i.test(value)) continue;
      const signal = `${question.slug.replace(/_/g, " ")} ${question.text}`;
      if (BUDGET_HINT_RE.test(signal) && !seedHasBudget) continue;
      if (TIMELINE_HINT_RE.test(signal) && !seedHasTimeline) continue;
      if (question.type !== "input") {
        const indexes = matchOptionIndexes(question, value);
        if (!indexes.length) continue;
        value = (question.type === "single_option" ? indexes.slice(0, 1) : indexes).map((i) => question.options[i].label).join(", ");
      }
      draft.flow.answers[question.slug] = { q: clamp(question.text, 300), a: clamp(value, 1500), auto: true };
      count += 1;
    }
    return count;
  };

  const startServiceQuestions = async (turn, service) => {
    // Sales flow on for this number: the new flow instead of the old questionnaire (see salesTakeover).
    if (await salesTakeover(turn, turn.session.draft?.seed || service?.name || "")) return;
    const draft = (turn.session.draft = turn.session.draft || {});
    draft.serviceKey = service.id;
    draft.serviceName = service.name;
    delete draft.flow;
    const flowDef = await loadServiceFlow(service.id);
    if (!flowDef?.questions?.length) return askNextDraftField(turn); // no admin questions: built-in steps
    draft.flow = { serviceKey: service.id, index: 0, answers: {} };
    const fullName = String(turn.user?.fullName || "").trim();
    if (fullName && !/^whatsapp user$/i.test(fullName)) {
      for (const question of flowDef.questions.filter(isPersonNameQuestion)) {
        draft.flow.answers[question.slug] = { q: clamp(question.text, 300), a: clamp(fullName, 120), auto: true };
      }
    }
    const prefilled = await prefillAnswers(turn, flowDef);
    draft.flow.index = firstOpenIndex(flowDef.questions, flowAnswerValues(draft.flow));
    const intro = [
      `Great, let's plan your *${clamp(service.name, 60)}* project. I'll ask a few quick questions so I can find you the right experts.`,
      prefilled ? `I've already noted ${prefilled} detail${prefilled === 1 ? "" : "s"} from your message.` : null,
    ]
      .filter(Boolean)
      .join(" ");
    if (draft.flow.index >= flowDef.questions.length) {
      await turn.reply(buildText(intro));
      return finishServiceQuestions(turn, flowDef);
    }
    return askFlowQuestion(turn, flowDef, { intro });
  };

  /** Short model answer to a side question outside the questionnaire; null when unavailable. */
  const answerQuickQuestion = async (turn) => {
    if (!llm) return null;
    try {
      const training = await trainingFor(turn.text, { maxKnowledgeChars: 3000 });
      const message = await llm.complete({
        messages: [
          {
            role: "system",
            content: [
              "You are the Catalance assistant on WhatsApp. Catalance (catalance.in) helps people hire trusted experts and agencies; clients post their project, an expert accepts it and payment is made step by step through the website. Always say expert, never freelancer. Answer in at most 2 short sentences, simple everyday words, *bold* allowed, no headers. Never invent prices, dates, fees or guarantees (unless the Catalance team's knowledge below states them); otherwise say the team will confirm. Do not ask a question.",
              training,
            ]
              .filter(Boolean)
              .join("\n\n"),
          },
          { role: "user", content: turn.text },
        ],
        temperature: 0.3,
        maxTokens: 200,
      });
      const reply = toWhatsappText(message?.content);
      return reply ? clamp(reply, 600) : null;
    } catch (error) {
      logger.warn?.("[WhatsApp Agent] Side question not answered:", error?.message || error);
      return null;
    }
  };

  const answerSideQuestion = async (turn, flowDef, question) => {
    try {
      const training = await trainingFor(`${flowDef.name}\n${question.text}\n${turn.text}`, { maxKnowledgeChars: 3000 });
      const message = await llm.complete({
        messages: [
          {
            role: "system",
            content: [
              "You are the Catalance assistant on WhatsApp. Catalance (catalance.in) helps people hire trusted experts and agencies. Always say expert, never freelancer.",
              `The client is answering the questionnaire for a ${flowDef.name} project. Current question: "${question.text}"${
                question.options.length ? ` (options: ${question.options.map((o) => o.label).join(", ")})` : ""
              }.`,
              "Answer the client's question in at most 2 short sentences, simple everyday words, *bold* allowed, no headers. Never invent prices, dates or guarantees (unless the Catalance team's knowledge below states them). Do not ask a new question.",
              training ? `\n${training}` : "",
            ]
              .filter(Boolean)
              .join("\n"),
          },
          { role: "user", content: turn.text },
        ],
        temperature: 0.3,
        maxTokens: 220,
      });
      const reply = toWhatsappText(message?.content);
      if (reply) await turn.reply(buildText(clamp(reply, 800)));
    } catch (error) {
      logger.warn?.("[WhatsApp Agent] Side question not answered:", error?.message || error);
    }
    return askFlowQuestion(turn, flowDef, { note: "Back to the question:" });
  };

  const answerFlowQuestion = async (turn, { text = "", optionIndex = null, skip = false, questionIndex = null, confirmedAnswer = false } = {}) => {
    const draft = (turn.session.draft = turn.session.draft || {});
    const flow = draft.flow;
    if (!flow) return askNextDraftField(turn);
    const flowDef = await loadServiceFlow(flow.serviceKey);
    if (!flowDef?.questions?.length) {
      delete draft.flow;
      return askNextDraftField(turn);
    }
    const questions = flowDef.questions;
    if (flow.index >= questions.length) return finishServiceQuestions(turn, flowDef);
    if (questionIndex !== null && Number(questionIndex) !== flow.index) {
      return askFlowQuestion(turn, flowDef, { note: "That button was for an earlier question. Here's the current one:" });
    }
    const question = questions[flow.index];
    let value = null;
    if (skip || isSkipText(text)) {
      if (question.required) return askFlowQuestion(turn, flowDef, { note: "This one is needed for your proposal." });
    } else {
      if (optionIndex === null && isSideQuestion(text)) {
        // "What's the difference between X and Y?" is a question, not an answer (even if it names an option).
        if (llm) return answerSideQuestion(turn, flowDef, question);
        return askFlowQuestion(turn, flowDef, { note: "Please answer the question below. To ask our team something, type *agent*." });
      }
      if (optionIndex === null && !confirmedAnswer) {
        // "I need a logo for my cafe" in the middle of a website questionnaire is a new project, not
        // the answer to the current question: ask instead of silently saving it as an answer.
        const other = guessServiceFromText(text, await services().catch(() => []));
        if (other && other.id !== flow.serviceKey && text.length >= 15 && (NEED_RE.test(text) || CREATE_PROJECT_RE.test(text))) {
          turn.session.state.pendingSeed = clamp(text, 4000);
          turn.session.state.pendingServiceId = other.id;
          return turn.reply(
            buildButtons({
              body: `That sounds like a new *${clamp(other.name, 60)}* project. Start it instead, or use your message as the answer to: _${clamp(question.text, 200)}_`,
              buttons: [
                { id: "wa_newseed", title: "Start new project" },
                { id: `wa_qtext:${flow.index}`, title: "Use as answer" },
              ],
            })
          );
        }
      }
      const parsed = parseAnswer(question, { text, optionIndex });
      if (!parsed.ok) return askFlowQuestion(turn, flowDef, { note: "Please pick an option or type your answer." });
      value = parsed.value;
    }
    flow.answers[question.slug] = { q: clamp(question.text, 300), a: value };
    if (flow.editing) return finishServiceQuestions(turn, flowDef);
    flow.index = nextOpenIndex(questions, flow.index, flowAnswerValues(flow));
    if (flow.index >= questions.length) return finishServiceQuestions(turn, flowDef);
    return askFlowQuestion(turn, flowDef);
  };

  /** All questions answered: derive budget/timeline/description for the project, then review. */
  const finishServiceQuestions = async (turn, flowDef) => {
    const draft = turn.session.draft;
    const flow = draft.flow;
    flow.index = flowDef.questions.length;
    flow.done = true;
    flow.editing = false;
    const entries = flowEntries(flow);
    const budgetEntry = findBudgetEntry(entries);
    const budget = budgetEntry ? await parseBudget(budgetEntry.answer) : null;
    if (budget) draft.budget = budget;
    const timelineEntry = findTimelineEntry(entries);
    if (timelineEntry) draft.timeline = clamp(timelineEntry.answer, 60);
    const businessEntry = findEntry(entries, BUSINESS_NAME_HINT_RE);
    if (businessEntry) draft.businessName = clamp(businessEntry.answer, 120);
    draft.description = composeDescription(draft.seed, entries);
    const serviceLabel = String(draft.serviceName || flowDef.name || "").replace(/\s*\(.*\)\s*$/, "").trim();
    if (draft.businessName) {
      // Named after the business, like projects created on the website, plus the service.
      draft.title = clamp(serviceLabel ? `${draft.businessName} – ${serviceLabel}` : draft.businessName, 80);
    } else if (!draft.title) {
      // Never the client's own name (filled in from WhatsApp) or another automatic answer.
      const autoSlugs = new Set(Object.entries(flow.answers || {}).filter(([, entry]) => entry?.auto).map(([slug]) => slug));
      const firstLong = entries.find(
        (entry) =>
          entry.answer &&
          entry.answer.length >= 12 &&
          !autoSlugs.has(entry.slug) &&
          !isPersonNameQuestion({ type: "input", slug: entry.slug, text: entry.question })
      );
      draft.title = titleFromDescription(draft.seed || firstLong?.answer || "", serviceLabel);
    }
    turn.session.step = null;
    return askNextDraftField(turn); // asks budget/timeline only if no question covered them, then the review
  };

  const showAnswerEditList = async (turn) => {
    const draft = turn.session.draft || {};
    const flowDef = draft.flow ? await loadServiceFlow(draft.flow.serviceKey) : null;
    if (!flowDef?.questions?.length) return askNextDraftField(turn);
    const rows = flowEntries(draft.flow)
      .map((entry) => ({ entry, index: flowDef.questions.findIndex((question) => question.slug === entry.slug) }))
      .filter(({ index }) => index !== -1)
      .slice(0, 10)
      .map(({ entry, index }) => ({ id: `wa_qre:${index}`, title: entry.question, description: entry.answer === null ? "Skipped" : entry.answer }));
    if (!rows.length) return askNextDraftField(turn);
    return turn.reply(buildList({ body: "Which answer would you like to change?", buttonText: "Choose question", sectionTitle: "Your answers", rows }));
  };

  const startAnswerEdit = async (turn, index) => {
    const draft = turn.session.draft || {};
    const flowDef = draft.flow ? await loadServiceFlow(draft.flow.serviceKey) : null;
    const position = Number(index);
    if (!flowDef?.questions?.[position]) return askNextDraftField(turn);
    draft.flow.index = position;
    draft.flow.editing = true;
    draft.flow.done = false;
    return askFlowQuestion(turn, flowDef, { note: "Sure. Send your new answer:" });
  };

  const resumeServiceQuestions = async (turn, { intro = null } = {}) => {
    // Sales flow on for this number: the new flow instead of resuming the old questionnaire.
    if (await salesTakeover(turn, "")) return;
    const draft = turn.session.draft || {};
    const flowDef = draft.flow ? await loadServiceFlow(draft.flow.serviceKey) : null;
    if (!flowDef?.questions?.[draft.flow.index]) return sendMenu(turn);
    return askFlowQuestion(turn, flowDef, {
      intro: intro || `Welcome back! Let's continue your *${clamp(draft.serviceName || flowDef.name, 60)}* project. (Type *menu* to stop.)`,
    });
  };

  const askNextDraftField = async (turn) => {
    const draft = turn.session.draft || {};
    if (!draft.serviceKey) return askService(turn);
    if (draft.flow && !draft.flow.done) {
      const flowDef = await loadServiceFlow(draft.flow.serviceKey);
      if (flowDef?.questions?.length) {
        return draft.flow.index < flowDef.questions.length ? askFlowQuestion(turn, flowDef) : finishServiceQuestions(turn, flowDef);
      }
      delete draft.flow;
    }
    if (String(draft.description || "").trim().length < 10) {
      turn.session.step = "wiz_description";
      return turn.reply(buildText(`Got it: *${draft.serviceName}*. Describe what you need: goals, key features or pages, and anything you'd like to see.`));
    }
    if (!(Number(draft.budget) > 0)) {
      turn.session.step = "wiz_budget";
      return turn.reply(
        buildButtons({
          body: "What's your budget? Pick a range or type an amount (for example 60000 or 1.5 lakh).",
          buttons: [
            { id: "wa_bud:b1", title: "Under ₹25k" },
            { id: "wa_bud:b2", title: "₹25k – ₹1L" },
            { id: "wa_bud:b3", title: "Above ₹1L" },
          ],
        })
      );
    }
    if (!draft.timeline) {
      turn.session.step = "wiz_timeline";
      return turn.reply(
        buildButtons({
          body: "When do you need it delivered?",
          buttons: [
            { id: "wa_tl:t1", title: "2 weeks" },
            { id: "wa_tl:t2", title: "1 month" },
            { id: "wa_tl:t3", title: "2-3 months" },
          ],
        })
      );
    }
    turn.session.step = "draft_review";
    return sendDraftReview(turn);
  };

  /** New project: the service comes from serviceId, the client's words, or the service list. */
  const startNewProject = async (turn, seedText = "", { serviceId = null } = {}) => {
    // Sales flow on for this number: the new flow instead of the old questionnaire (see salesTakeover).
    if (!turn.salesTried && salesOn(turn.phone)) {
      let seed = String(seedText || "").trim();
      if (!seed && serviceId) seed = findService(await services().catch(() => []), serviceId)?.name || "";
      if (await salesTakeover(turn, seed)) return;
    }
    turn.session.draft = {};
    turn.session.state.editingProjectId = null;
    turn.session.state.lastMatches = [];
    const seed = clamp(seedText, 4000);
    if (seed.length >= 10) {
      turn.session.draft.seed = seed;
      turn.session.draft.description = seed;
      turn.session.draft.title = titleFromDescription(seed, "");
    }
    const list = await services().catch(() => []);
    const service = (serviceId && findService(list, serviceId)) || (turn.session.draft.seed ? guessServiceFromText(seed, list) : null);
    if (service) return startServiceQuestions(turn, service);
    return askService(turn, turn.session.draft.seed ? "Got it. Which service fits best? Pick one, or type it." : undefined);
  };

  // ---------------------------------------------------------------- client ↔ freelancer
  // One account can hire and freelance (the website keeps extra roles in user.roles). The chat is in
  // one mode at a time; a freelancer who wants to hire switches to client mode.

  const switchToClient = async (turn, { keepStep = false } = {}) => {
    if (!hasRole(turn.user, "CLIENT") && typeof platform.addUserRole === "function") {
      const updated = await platform.addUserRole(turn.user.id, "CLIENT").catch((error) => {
        logger.warn?.("[WhatsApp Agent] Could not add the client role:", error?.message || error);
        return null;
      });
      if (updated) turn.user = updated;
    }
    turn.session.mode = "client";
    if (!keepStep) turn.session.step = null;
  };

  const startHiring = async (turn, seedText = "") => {
    const wasFreelancer = turn.session.mode === "freelancer";
    await switchToClient(turn);
    if (wasFreelancer) {
      await turn.reply(
        buildText("Hiring mode is on. I'll ask about your project, write it up and help you send it to experts. Type *job offers* anytime to go back to work sent to you.")
      );
    }
    return startNewProject(turn, seedText);
  };

  const switchToFreelancer = async (turn) => {
    turn.session.mode = "freelancer";
    turn.session.step = null;
    return sendFreelancerMenu(turn, "Get-hired mode is on. Here are your options. Type *hire* anytime to post your own project.");
  };

  /** Freelancer text handled without the model. Returns true when handled. */
  const handleFreelancerText = async (turn) => {
    const text = turn.text;
    if (TO_CLIENT_RE.test(text)) {
      await startHiring(turn);
      return true;
    }
    if (FREELANCER_PROPOSALS_RE.test(text)) {
      await listFreelancerProposals(turn);
      return true;
    }
    const service = guessServiceFromText(text, await services().catch(() => []));
    const wantsToHire = CREATE_PROJECT_RE.test(text) || SEND_PROPOSAL_RE.test(text) || HIRE_RE.test(text) || Boolean(service && NEED_RE.test(text));
    if (!wantsToHire) return false;
    // Keep a real project description ("I need a website for my cafe") for the questionnaire.
    turn.session.state.pendingSeed = service && text.length >= 15 ? clamp(text, 4000) : null;
    await turn.reply(
      buildButtons({
        body:
          "Want to hire an expert for your own work? I'll ask a few quick questions, write up your project and help you send it to the right experts.",
        buttons: [
          { id: "wa_hire", title: "Yes, hire expert" },
          { id: "wa_fprops", title: "My job offers" },
          { id: "wa_menu", title: "Menu" },
        ],
      })
    );
    return true;
  };

  const generateAndSave = async (turn) => {
    const draft = turn.session.draft || {};
    if (draft.flow && !draft.flow.done) return { ok: false, error: "Some questions are still open." };
    const missing = missingDraftFields(draft);
    if (missing.length) {
      return { ok: false, error: `Missing: ${missing.join(", ")}` };
    }
    if (!draft.title) draft.title = titleFromDescription(draft.description, draft.serviceName);
    await turn.reply(buildText("Writing your proposal now. This can take up to a minute..."));
    const service = await loadServiceFlow(draft.serviceKey);
    const entries = flowEntries(draft.flow);
    // The proposal writer reads the conversation; give it the questionnaire as one.
    const chatHistory = entries.length
      ? [
          ...(draft.seed ? [{ role: "user", content: draft.seed }] : []),
          ...entries.flatMap((entry) => [
            { role: "assistant", content: entry.question },
            { role: "user", content: entry.answer ?? "Skipped" },
          ]),
        ]
      : (turn.session.state.history || []).map((entry) => ({ role: entry.role, content: entry.content }));
    const { markdown } = await platform.generateProposalMarkdown({ draft, clientName: turn.user.fullName, chatHistory, service });
    // The questionnaire's business name already gave a title ("Ravi's Bakery – SEO"): keep it unless
    // the proposal names the project itself.
    const heading = titleFromMarkdown(markdown, { useBusinessName: !draft.businessName, exclude: [turn.user.fullName] });
    if (heading) draft.title = heading;
    const editingId = turn.session.state.editingProjectId;
    const project = editingId
      ? await platform.updateProjectFromDraft({ user: turn.user, projectId: editingId, draft, markdown })
      : await platform.createProjectFromDraft({ user: turn.user, draft, markdown });
    const projectId = project?.id || editingId;
    turn.session.lastProjectId = projectId;
    turn.session.state.editingProjectId = null;
    turn.session.state.lastMatches = [];
    turn.session.step = "proposal_ready";
    const overview = clamp(stripMarkdown(markdown).split("\n").filter((line) => line.trim()).slice(1, 8).join("\n"), 420);
    turn.defer(
      buildButtons({
        header: editingId ? "Proposal updated" : "Proposal ready",
        body: `${draftSummary({ ...draft, description: "" }).trim()}\n\n${overview}\n\nIt's saved in your Catalance account. Next, I can find the right experts for you.`,
        buttons: [
          { id: `wa_find:${projectId}`, title: "Find experts" },
          { id: `wa_edit:${projectId}`, title: "Edit" },
          { id: `wa_site:project:${projectId}`, title: "Open website" },
        ],
      })
    );
    return { ok: true, project_id: projectId, title: draft.title, ui_sent: true };
  };

  // ---------------------------------------------------------------- client: freelancers
  const assertOwnProject = async (turn, projectId) => {
    const project = projectId ? await platform.getProject(projectId) : null;
    if (!project || project.ownerId !== turn.user.id) return null;
    return project;
  };

  const findFreelancers = async (turn, projectId, { defer = false } = {}) => {
    const project = await assertOwnProject(turn, projectId || turn.session.lastProjectId);
    if (!project) return { ok: false, error: "No project found. Create a proposal first." };
    // Someone who is also a freelancer must not be offered their own profile.
    const cards = (await platform.matchFreelancers({ projectId: project.id, limit: MAX_MATCHES + 1 }))
      .filter((card) => card.id !== turn.user.id)
      .slice(0, MAX_MATCHES);
    turn.session.lastProjectId = project.id;
    turn.session.state.lastMatches = cards;
    const emit = defer ? turn.defer : turn.reply;
    if (!cards.length) {
      await emit(
        buildButtons({
          body: `I couldn't find a strong match for *${clamp(project.title, 80)}* right now. Our team can hand-pick experts for you, or you can look on the website.`,
          buttons: [
            { id: "wa_human", title: "Ask the team" },
            { id: "wa_site:marketplace", title: "Browse website" },
            { id: "wa_menu", title: "Menu" },
          ],
        })
      );
      return { ok: true, count: 0, ui_sent: true };
    }
    await emit(
      buildList({
        header: "Top matches",
        body: `I found ${cards.length} freelancer${cards.length === 1 ? "" : "s"} for *${clamp(project.title, 80)}*. Tap one to see the profile and send your proposal.`,
        buttonText: "View experts",
        sectionTitle: "Best matches",
        footer: "Ranked by Catalance matching",
        rows: cards.map((card) => ({
          id: `wa_fl:${card.id}`,
          title: card.name,
          description: [card.score ? `${Math.round(card.score)}% match` : null, card.title || card.skills.slice(0, 3).join(", ")].filter(Boolean).join(" · "),
        })),
      })
    );
    return { ok: true, count: cards.length, freelancers: cards.map((card) => ({ id: card.id, name: card.name })), ui_sent: true };
  };

  const matchFromState = (turn, freelancerId) =>
    (turn.session.state.lastMatches || []).find((card) => card.id === String(freelancerId)) || null;

  const showFreelancer = async (turn, freelancerId, { defer = false } = {}) => {
    const card = matchFromState(turn, freelancerId);
    if (!card) return { ok: false, error: "That freelancer is not in the current match list. Use find_freelancers first." };
    const lines = [
      `*${card.name}*${card.profileRole === "agency" ? " (Agency)" : ""}`,
      card.title || null,
      [card.rating ? `Rating ${card.rating.toFixed ? card.rating.toFixed(1) : card.rating}/5` : null, card.experience ? `${card.experience} experience` : null]
        .filter(Boolean)
        .join(" · ") || null,
      card.score ? `Match: ${Math.round(card.score)}%` : null,
      card.skills.length ? `Skills: ${card.skills.join(", ")}` : null,
      card.rate ? `Rate: ${formatInr(card.rate)}` : null,
      card.reason ? `Why: ${card.reason}` : null,
      card.bio ? `\n${card.bio}` : null,
    ].filter(Boolean);
    const message = buildButtons({
      body: lines.join("\n"),
      buttons: [
        { id: `wa_send:${card.id}`, title: "Send proposal" },
        { id: `wa_prof:${card.id}`, title: "View profile" },
        { id: "wa_back", title: "Back to list" },
      ],
    });
    if (defer) turn.defer(message);
    else await turn.reply(message);
    return { ok: true, ui_sent: true };
  };

  const notifyFreelancerOfInvite = async (turn, proposalId) => {
    const details = await platform.getProposalDetails(proposalId).catch(() => null);
    const phone = digitsOnly(details?.freelancer?.phoneNumber || details?.freelancer?.phone);
    if (!details || !phone) return false;
    const project = details.project || {};
    const result = await sender.send(
      phone,
      buildButtons({
        header: "New project invite",
        body: [
          `Hi ${firstName(details.freelancer.fullName)}, ${project.owner?.fullName || "a client"} invited you to a project on Catalance.`,
          "",
          `*${clamp(project.title, 120)}*`,
          project.serviceType ? `Service: ${project.serviceType}` : null,
          `Your payout: ${formatInr(details.amount)}`,
          project.timeline ? `Timeline: ${project.timeline}` : null,
          "",
          clamp(project.description, 400),
        ]
          .filter((line) => line !== null)
          .join("\n"),
        buttons: [
          { id: `wa_acc:${details.id}`, title: "Accept" },
          { id: `wa_dec:${details.id}`, title: "Decline" },
          { id: `wa_view:${details.id}`, title: "View details" },
        ],
      })
    );
    // Outside the 24h window Meta rejects free-form messages; the existing in-app notification
    // (notification-util) has already sent the approved template message in that case.
    if (!result?.ok) logger.info?.(`[WhatsApp Agent] Interactive invite not delivered to freelancer (${result?.error}); template notification covers it.`);
    return Boolean(result?.ok);
  };

  const sendProposal = async (turn, freelancerId, { defer = false } = {}) => {
    const card = matchFromState(turn, freelancerId);
    if (!card) return { ok: false, error: "That freelancer is not in the current match list." };
    const projectId = turn.session.lastProjectId;
    if (!(await assertOwnProject(turn, projectId))) return { ok: false, error: "No project selected." };
    const emit = defer ? turn.defer : turn.reply;
    try {
      const { proposal } = await platform.sendProposalToFreelancer({ user: turn.user, projectId, freelancerId: card.id });
      await emit(
        buildButtons({
          body: `Done! Your proposal was sent to *${card.name}*. I'll message you here as soon as they respond.`,
          buttons: [
            { id: "wa_back", title: "Invite another" },
            { id: `wa_proj:${projectId}`, title: "Project status" },
            { id: "wa_menu", title: "Menu" },
          ],
        })
      );
      if (proposal?.id) await notifyFreelancerOfInvite(turn, proposal.id);
      return { ok: true, sent_to: card.name, ui_sent: true };
    } catch (error) {
      await emit(buildButtons({ body: errorMessage(error), buttons: [{ id: "wa_back", title: "Back to list" }, { id: "wa_menu", title: "Menu" }] }));
      return { ok: false, error: errorMessage(error), ui_sent: true };
    }
  };

  // ---------------------------------------------------------------- client: projects
  const listProjects = async (turn, { defer = false } = {}) => {
    const projects = await platform.listClientProjects(turn.user.id);
    const emit = defer ? turn.defer : turn.reply;
    if (!projects.length) {
      await emit(buildButtons({ body: "You don't have any projects yet. Want to start one?", buttons: [{ id: "wa_new", title: "Start a project" }, { id: "wa_menu", title: "Menu" }] }));
      return { ok: true, count: 0, ui_sent: true };
    }
    await emit(
      buildList({
        body: "Your projects. Tap one to see its status and proposals.",
        buttonText: "View projects",
        sectionTitle: "Projects",
        rows: projects.map((project) => ({
          id: `wa_proj:${project.id}`,
          title: project.title,
          description: [String(project.status || "").replace(/_/g, " ").toLowerCase(), `${project._count?.proposals || 0} proposals`, formatInr(project.budget)].join(" · "),
        })),
      })
    );
    return { ok: true, count: projects.length, projects: projects.map((p) => ({ id: p.id, title: p.title, status: p.status })), ui_sent: true };
  };

  const showProject = async (turn, projectId) => {
    const project = await assertOwnProject(turn, projectId);
    if (!project) return turn.reply(buildText("I couldn't find that project in your account."));
    turn.session.lastProjectId = project.id;
    const proposals = await platform.listProjectProposals({ userId: turn.user.id, projectId: project.id });
    const statusLines = proposals.slice(0, 8).map((proposal) => `- ${proposal.freelancer?.fullName || "Freelancer"}: ${String(proposal.status).toLowerCase()}`);
    return turn.reply(
      buildButtons({
        body: [
          `*${clamp(project.title, 120)}*`,
          `Status: ${String(project.status || "").replace(/_/g, " ").toLowerCase()}`,
          `Budget: ${formatInr(project.budget)}`,
          project.timeline ? `Timeline: ${project.timeline}` : null,
          "",
          statusLines.length ? `Proposals:\n${statusLines.join("\n")}` : "No proposals sent yet.",
        ]
          .filter((line) => line !== null)
          .join("\n"),
        buttons: [
          { id: `wa_find:${project.id}`, title: "Find experts" },
          { id: `wa_edit:${project.id}`, title: "Edit" },
          { id: `wa_site:project:${project.id}`, title: "Open website" },
        ],
      })
    );
  };

  const startEdit = async (turn, projectId) => {
    const project = await assertOwnProject(turn, projectId);
    if (!project) return turn.reply(buildText("I couldn't find that project in your account."));
    const draft = turn.session.draft && turn.session.lastProjectId === project.id ? turn.session.draft : {};
    turn.session.draft = {
      serviceKey: draft.serviceKey || project.serviceKey || null,
      serviceName: draft.serviceName || project.serviceType || null,
      title: draft.title || project.title,
      description: draft.description || project.description,
      features: draft.features || [],
      budget: draft.budget || project.budget || null,
      timeline: draft.timeline || project.timeline || null,
      businessName: draft.businessName || null,
      ...(draft.seed ? { seed: draft.seed } : {}),
      ...(draft.flow?.done ? { flow: draft.flow } : {}),
    };
    if (!turn.session.draft.serviceKey && turn.session.draft.serviceName) {
      const service = findService(await services(), turn.session.draft.serviceName);
      if (service) turn.session.draft.serviceKey = service.id;
    }
    turn.session.state.editingProjectId = project.id;
    turn.session.lastProjectId = project.id;
    turn.session.step = "edit";
    return turn.reply(
      buildButtons({
        body: `What would you like to change in *${clamp(project.title, 80)}*? For example: "budget 80000", "timeline 6 weeks" or "also add online payments".`,
        buttons: [{ id: "wa_menu", title: "Cancel" }],
      })
    );
  };

  // ---------------------------------------------------------------- freelancer actions
  const showProposalDetails = async (turn, proposalId) => {
    const details = await platform.getProposalDetails(proposalId);
    if (!details || details.freelancerId !== turn.user.id) return turn.reply(buildText("I couldn't find that proposal for your account."));
    const status = String(details.status || "").toUpperCase();
    const project = details.project || {};
    const body = [
      `*${clamp(project.title, 120)}*`,
      `Client: ${project.owner?.fullName || "Client"}`,
      project.serviceType ? `Service: ${project.serviceType}` : null,
      `Your payout: ${formatInr(details.amount)}`,
      project.timeline ? `Timeline: ${project.timeline}` : null,
      `Status: ${status.toLowerCase()}`,
      "",
      clamp(project.description, 700),
    ]
      .filter((line) => line !== null)
      .join("\n");
    const buttons =
      status === "PENDING"
        ? [
            { id: `wa_acc:${details.id}`, title: "Accept" },
            { id: `wa_dec:${details.id}`, title: "Decline" },
            { id: "wa_site:fproposals", title: "Open website" },
          ]
        : [
            { id: "wa_fprops", title: "My job offers" },
            { id: status === "ACCEPTED" ? `wa_site:fproject:${project.id}` : "wa_site:fproposals", title: "Open website" },
          ];
    return turn.reply(buildButtons({ body, buttons }));
  };

  const notifyClientOfResponse = async (details, status, freelancerName) => {
    const phone = digitsOnly(details?.project?.owner?.phoneNumber || details?.project?.owner?.phone);
    if (!phone) return;
    // A sales-flow project: the sales acceptance handler tells the client (no second message).
    if (salesFlow && typeof salesFlow.hasLeadForProject === "function" && details?.project?.id) {
      const hasLead = await Promise.resolve()
        .then(() => salesFlow.hasLeadForProject(details.project.id))
        .catch(() => false);
      if (hasLead) return;
    }
    const title = clamp(details.project.title, 100);
    const projectId = details.project.id;
    const message =
      status === "REJECTED"
        ? buildButtons({
            body: `${freelancerName} declined your proposal for *${title}*. Want me to show you other experts?`,
            buttons: [
              { id: `wa_find:${projectId}`, title: "Find experts" },
              { id: "wa_projects", title: "My projects" },
            ],
          })
        : buildButtons({
            body:
              status === "QUOTED"
                ? `Good news! ${freelancerName} accepted your proposal for *${title}* and sent a quote. Review it and hire on the website.`
                : `${freelancerName} accepted your proposal for *${title}*. Open the website to complete the next step.`,
            buttons: [
              { id: `wa_site:project:${projectId}`, title: "Review & hire" },
              { id: `wa_proj:${projectId}`, title: "Project status" },
            ],
          });
    // The controller already sent the in-app notification (and its WhatsApp template) to the client.
    const result = await sender.send(phone, message);
    if (!result?.ok) logger.info?.(`[WhatsApp Agent] Client update not delivered interactively (${result?.error}).`);
  };

  const respondToProposal = async (turn, proposalId, status, reasonKey = null) => {
    const details = await platform.getProposalDetails(proposalId);
    if (!details || details.freelancerId !== turn.user.id) return turn.reply(buildText("I couldn't find that proposal for your account."));
    try {
      const updated = await platform.updateProposalStatusAs({
        user: turn.user,
        proposalId,
        status,
        rejectionReasonKey: reasonKey || undefined,
      });
      const finalStatus = String(updated?.status || status).toUpperCase();
      if (finalStatus === "REJECTED") {
        await turn.reply(buildButtons({ body: "Declined. Thanks for letting the client know.", buttons: [{ id: "wa_fprops", title: "My job offers" }, { id: "wa_menu", title: "Menu" }] }));
      } else if (finalStatus === "QUOTED") {
        await turn.reply(
          buildButtons({
            body: `Accepted! Your quote of ${formatInr(details.amount)} for *${clamp(details.project?.title, 100)}* was sent to the client. I'll tell you here when they hire you.`,
            buttons: [{ id: "wa_fprops", title: "My job offers" }, { id: "wa_site:fproposals", title: "Open website" }],
          })
        );
      } else {
        await turn.reply(
          buildButtons({
            body: `You're on *${clamp(details.project?.title, 100)}*! The client has been notified.`,
            buttons: [{ id: `wa_site:fproject:${details.project?.id}`, title: "Open project" }, { id: "wa_fprops", title: "My job offers" }],
          })
        );
      }
      await notifyClientOfResponse(details, finalStatus, turn.user.fullName || "The freelancer");
    } catch (error) {
      await turn.reply(buildButtons({ body: errorMessage(error), buttons: [{ id: "wa_fprops", title: "My job offers" }, { id: "wa_menu", title: "Menu" }] }));
    }
  };

  const askDeclineReason = (turn, proposalId) =>
    turn.reply(
      buildList({
        body: "Sorry this one isn't a fit. Why are you declining? (It helps the client and our matching.)",
        buttonText: "Choose reason",
        sectionTitle: "Reasons",
        rows: DECLINE_REASONS.map((reason) => ({ id: `wa_decr:${proposalId}:${reason.key}`, title: reason.title, description: reason.description })),
      })
    );

  const listFreelancerProposals = async (turn, { defer = false } = {}) => {
    const proposals = await platform.listFreelancerProposals(turn.user.id);
    const emit = defer ? turn.defer : turn.reply;
    if (!proposals.length) {
      await emit(buildButtons({ body: "No open invites right now. I'll message you here as soon as a client invites you.", buttons: [{ id: "wa_site:fdash", title: "Open my account" }] }));
      return { ok: true, count: 0, ui_sent: true };
    }
    await emit(
      buildList({
        body: "Your proposals. Tap one for details.",
        buttonText: "View job offers",
        sectionTitle: "Proposals",
        rows: proposals.map((proposal) => ({
          id: `wa_view:${proposal.id}`,
          title: proposal.project?.title || "Project",
          description: [String(proposal.status).toLowerCase(), formatInr(proposal.amount), proposal.project?.owner?.fullName].filter(Boolean).join(" · "),
        })),
      })
    );
    return { ok: true, count: proposals.length, ui_sent: true };
  };

  // ---------------------------------------------------------------- handoff
  const handoff = async (turn, note = "", { defer = false } = {}) => {
    turn.session.state.handoffAt = now();
    await platform.notifyAdminsOfHandoff({ phone: turn.phone, name: turn.user?.fullName || turn.senderName, note }).catch(() => 0);
    const message = buildText("I've asked the Catalance team to join this chat. A team member will reply here shortly (Mon–Sat, 10am–7pm). You can keep typing your question meanwhile.");
    if (defer) turn.defer(message);
    else await turn.reply(message);
    return { ok: true, ui_sent: true };
  };

  // ---------------------------------------------------------------- buttons
  const SITE_PAGES = { proposals: "proposals", project: "project", marketplace: "marketplace", dashboard: "dashboard", cdash: "dashboard", fdash: "dashboard", fproposals: "fproposals", fproject: "fproject", onboarding: "onboarding", profile: "profile" };

  const handleButton = async (turn, parsed) => {
    const [arg0, arg1] = parsed.args;
    // A button belongs to one side; follow it (an invite tapped while hiring, a client
    // notification tapped in freelancer mode).
    if (FREELANCER_ACTIONS.has(parsed.action) && turn.session.mode !== "freelancer" && hasRole(turn.user, "FREELANCER")) {
      turn.session.mode = "freelancer";
    } else if (CLIENT_ACTIONS.has(parsed.action) && turn.session.mode !== "client") {
      await switchToClient(turn, { keepStep: true });
    }
    switch (parsed.action) {
      case "hire": {
        const seed = turn.session.state.pendingSeed || "";
        turn.session.state.pendingSeed = null;
        return startHiring(turn, seed);
      }
      case "menu":
        turn.session.step = null;
        return sendMenu(turn);
      case "human":
        return handoff(turn);
      case "site":
        return sendWebsiteLink(turn, SITE_PAGES[arg0] || "dashboard", { projectId: arg1 || null });
      // client
      case "new":
        return startNewProject(turn);
      case "newseed": {
        const seed = turn.session.state.pendingSeed || "";
        const serviceId = turn.session.state.pendingServiceId || null;
        turn.session.state.pendingSeed = null;
        turn.session.state.pendingServiceId = null;
        return startNewProject(turn, seed, { serviceId });
      }
      case "qtext": {
        const seed = turn.session.state.pendingSeed || "";
        turn.session.state.pendingSeed = null;
        turn.session.state.pendingServiceId = null;
        if (!seed) return resumeServiceQuestions(turn);
        return answerFlowQuestion(turn, { text: seed, questionIndex: arg0, confirmedAnswer: true });
      }
      case "projects":
        return listProjects(turn);
      case "proj":
        return showProject(turn, arg0);
      case "svc": {
        const service = findService(await services(), arg0);
        if (!service) return askService(turn);
        return startServiceQuestions(turn, service);
      }
      case "svcp":
        return askService(turn, null, { page: arg0 });
      case "qa":
        return answerFlowQuestion(turn, { questionIndex: arg0, optionIndex: arg1 ?? null });
      case "qskip":
        return answerFlowQuestion(turn, { questionIndex: arg0, skip: true });
      case "qedit":
        return showAnswerEditList(turn);
      case "qre":
        return startAnswerEdit(turn, arg0);
      case "bud":
        turn.session.draft = { ...(turn.session.draft || {}), budget: BUDGET_PRESETS[arg0] || null };
        return askNextDraftField(turn);
      case "tl":
        turn.session.draft = { ...(turn.session.draft || {}), timeline: TIMELINE_PRESETS[arg0] || null };
        return askNextDraftField(turn);
      case "gen": {
        const result = await generateAndSave(turn);
        if (!result.ok) return askNextDraftField(turn);
        return null;
      }
      case "edit":
        return startEdit(turn, arg0);
      case "find":
        return findFreelancers(turn, arg0).then((result) => (!result.ok ? turn.reply(buildText(result.error)) : null));
      case "back": {
        const cards = turn.session.state.lastMatches || [];
        if (!cards.length) return findFreelancers(turn, turn.session.lastProjectId).then((result) => (!result.ok ? sendMenu(turn) : null));
        return findFreelancers(turn, turn.session.lastProjectId);
      }
      case "fl":
        return showFreelancer(turn, arg0).then((result) =>
          !result.ok ? findFreelancers(turn, turn.session.lastProjectId).then((r) => (!r.ok ? sendMenu(turn) : null)) : null
        );
      case "prof": {
        const marketplaceId = await platform.findFreelancerMarketplaceId(arg0).catch(() => null);
        if (marketplaceId) {
          return turn.reply(
            buildCtaUrl({ body: "Here's the full profile with portfolio and reviews.", displayText: "View profile", url: `${frontendUrl}/marketplace/service/${marketplaceId}` })
          );
        }
        return sendWebsiteLink(turn, "proposals", { body: "See this freelancer's full profile alongside your proposal on Catalance.", displayText: "View profile" });
      }
      case "send":
        return sendProposal(turn, arg0);
      // freelancer
      case "fprops":
        return listFreelancerProposals(turn);
      case "view":
        return showProposalDetails(turn, arg0);
      case "acc":
        return respondToProposal(turn, arg0, "ACCEPTED");
      case "dec":
        return askDeclineReason(turn, arg0);
      case "decr":
        return respondToProposal(turn, arg0, "REJECTED", DECLINE_REASONS.some((r) => r.key === arg1) ? arg1 : "workload_capacity");
      default:
        return sendMenu(turn);
    }
  };

  // ---------------------------------------------------------------- LLM
  const buildSystemPrompt = async (turn) => {
    const isFreelancer = turn.session.mode === "freelancer";
    const lines = baseAgentLines({ userName: turn.user?.fullName, isFreelancer });
    if (isFreelancer) {
      lines.push("Help the expert see and respond to job offers (accepting/declining happens with the buttons on each invite), and open their dashboard on the website.");
      lines.push("Experts do not send proposals; clients do. If the expert wants to hire someone, post a project or create a proposal for their own project, tell them to type *hire* (it switches this chat to hiring).");
    } else {
      const catalog = (await services()).map((service) => `${service.id}: ${service.name}`).join("\n");
      lines.push(
        "Your job: help the client hire on Catalance. As soon as the client says what they want built or done, call start_project with the best service id and a short summary in their words. The app then asks the questionnaire the Catalance team set for that service, writes the proposal and saves it to their account. Never ask project questions (features, budget, timeline) yourself.",
        "After a proposal exists you can find_freelancers, show_freelancer and send_proposal_to_freelancer (only when the client clearly asks to send to that person). Use list_my_projects for status questions.",
        `Service catalog (id: name):\n${catalog}`,
        `Latest project id: ${turn.session.lastProjectId || "none"}${turn.session.state.editingProjectId ? " (client is editing this project)" : ""}`,
        `Current freelancer match list: ${JSON.stringify((turn.session.state.lastMatches || []).map((card) => ({ id: card.id, name: card.name, score: card.score })))}`
      );
      if (hasRole(turn.user, "FREELANCER")) {
        lines.push("This person is also an expert. For job offers they received as an expert, tell them to type *job offers*.");
      }
    }
    // The team's training goes last so its instructions read as the most specific guidance. The
    // last few user messages pick the knowledge ("and how long does it take?" follows the topic).
    const recentUser = (turn.session.state.history || []).filter((entry) => entry.role === "user").slice(-2).map((entry) => entry.content);
    const training = await trainingFor([...recentUser, turn.text].join("\n"));
    if (training) lines.push(training);
    return lines.join("\n\n");
  };

  const executeTool = async (turn, name, args) => {
    switch (name) {
      case "start_project": {
        const service = args.service_id ? findService(await services(), args.service_id) : null;
        turn.pendingStart = { serviceId: service?.id || null, summary: args.summary || "" };
        return { ok: true, ui_sent: true, note: "The questionnaire starts now; do not ask project questions." };
      }
      case "find_freelancers":
        return findFreelancers(turn, args.project_id, { defer: true });
      case "show_freelancer":
        return showFreelancer(turn, args.freelancer_id, { defer: true });
      case "send_proposal_to_freelancer":
        return sendProposal(turn, args.freelancer_id, { defer: true });
      case "list_my_projects":
        return listProjects(turn, { defer: true });
      case "list_received_proposals":
        return listFreelancerProposals(turn, { defer: true });
      case "open_website": {
        const page = turn.session.mode === "freelancer" && args.page === "proposals" ? "fproposals" : args.page;
        await sendWebsiteLink(turn, page, { projectId: args.page === "project" ? turn.session.lastProjectId : null, defer: true });
        return { ok: true, ui_sent: true };
      }
      case "talk_to_human":
        return handoff(turn, args.note, { defer: true });
      case "show_menu":
        return { ok: true, ui_sent: true, menu: true };
      default:
        return { ok: false, error: "Unknown tool" };
    }
  };

  const runLlm = async (turn) => {
    const tools = turn.session.mode === "freelancer" ? FREELANCER_TOOLS : CLIENT_TOOLS;
    const messages = [
      { role: "system", content: await buildSystemPrompt(turn) },
      ...(turn.session.state.history || []).map((entry) => ({ role: entry.role, content: entry.content })),
      { role: "user", content: turn.text },
    ];
    let finalText = "";
    let wantsMenu = false;
    for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
      const message = await llm.complete({ messages, tools });
      const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
      if (!calls.length) {
        finalText = String(message.content || "").trim();
        break;
      }
      messages.push({ role: "assistant", content: message.content || "", tool_calls: calls });
      for (const call of calls) {
        const parsed = parseToolCall(call, tools);
        let result;
        if (!parsed.ok) result = { ok: false, error: parsed.error };
        else {
          try {
            result = await executeTool(turn, parsed.name, parsed.args);
            if (result?.menu) wantsMenu = true;
          } catch (error) {
            logger.error?.(`[WhatsApp Agent] Tool ${parsed.name} failed:`, error?.message || error);
            result = { ok: false, error: errorMessage(error) };
          }
        }
        messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result).slice(0, 4000) });
      }
      if (turn.pendingStart) break; // the questionnaire takes over; no need for another model round
    }
    remember(turn.session, "user", turn.text);
    if (turn.pendingStart) {
      await turn.flush();
      const { serviceId, summary } = turn.pendingStart;
      const seed = String(summary || "").trim().length >= 10 ? summary : turn.text;
      await startNewProject(turn, seed, { serviceId });
      return;
    }
    if (finalText) {
      finalText = toWhatsappText(finalText);
      remember(turn.session, "assistant", finalText);
      // A plain answer with nothing to tap leaves people stuck ("How can I help?"): when no card
      // follows, attach the menu buttons to the answer itself.
      if (!turn.deferred.length && !inForm(turn) && finalText.length <= 1000) {
        await sendMenu(turn, finalText);
        return;
      }
      await turn.reply(buildText(finalText));
    }
    await turn.flush();
    if (wantsMenu) await sendMenu(turn);
    if (!turn.sentCount) await sendMenu(turn);
  };

  // ---------------------------------------------------------------- typed replies (deterministic)
  const handleWizardText = async (turn) => {
    const step = turn.session.step;
    const draft = (turn.session.draft = turn.session.draft || {});
    if (step === "wiz_service") {
      if (MORE_SERVICES_RE.test(turn.text)) return askService(turn, null, { page: 1 });
      if (isSideQuestion(turn.text)) {
        // "How do payments work?" while choosing a service: answer it, then back to the list.
        const answer = await answerQuickQuestion(turn);
        return askService(turn, answer ? `${answer}\n\nNow, which service do you need?` : undefined);
      }
      const list = await services();
      const service = findService(list, turn.text) || guessServiceFromText(turn.text, list);
      if (service) return startServiceQuestions(turn, service);
      return askService(turn, "I couldn't match that to a service. Please pick one from the list, or describe it in other words.");
    }
    if (step === "wiz_description") {
      draft.description = clamp(turn.text, 4000);
      const features = turn.text.split(/\n|;|,(?=\s*[a-z])/i).map((part) => part.replace(/^[-*•\d.)\s]+/, "").trim()).filter((part) => part.length > 3);
      if (features.length > 1) draft.features = features.slice(0, 12);
      draft.title = titleFromDescription(turn.text, draft.serviceName);
      return askNextDraftField(turn);
    }
    if (step === "wiz_budget") {
      const amount = await parseBudget(turn.text);
      if (amount) draft.budget = amount;
      return askNextDraftField(turn);
    }
    if (step === "wiz_timeline") {
      draft.timeline = clamp(turn.text, 60);
      return askNextDraftField(turn);
    }
    if (step === "edit") {
      const amount = /budget|₹|rs|inr|lakh|\dk\b/i.test(turn.text) ? await parseBudget(turn.text) : null;
      const timeline = turn.text.match(/(\d+\s*(?:-\s*\d+\s*)?(?:day|week|month)s?)/i);
      if (amount) draft.budget = amount;
      if (timeline) draft.timeline = timeline[1];
      if (!amount && !timeline) draft.description = clamp(`${draft.description || ""}\n\nUpdate: ${turn.text}`.trim(), 4000);
      turn.session.step = "draft_review";
      return sendDraftReview(turn);
    }
    return askNextDraftField(turn);
  };

  /**
   * Client text that must not depend on the model: answers to the questionnaire, wizard steps, the
   * review, and messages that clearly ask for a service ("I need a website for my cafe").
   * Returns true when handled.
   */
  const handleClientText = async (turn) => {
    const step = turn.session.step;
    if (step === "q_flow") {
      await answerFlowQuestion(turn, { text: turn.text });
      return true;
    }
    if (WIZARD_STEPS.has(step)) {
      await handleWizardText(turn);
      return true;
    }
    if (step === "draft_review") {
      if (AFFIRM_RE.test(turn.text) && turn.text.length <= 40) {
        const result = await generateAndSave(turn);
        if (!result.ok) await askNextDraftField(turn);
        return true;
      }
      if (/^(no|nope|nah|not now|wait)\b/i.test(turn.text)) {
        turn.session.step = "edit";
        await turn.reply(
          buildButtons({
            body: 'No problem. What would you like to change? Type it (for example "budget 80000"), or pick an option.',
            buttons: [
              ...(turn.session.draft?.flow?.done ? [{ id: "wa_qedit", title: "Change an answer" }] : []),
              { id: "wa_new", title: "Start over" },
              { id: "wa_menu", title: "Menu" },
            ],
          })
        );
        return true;
      }
      if (!isSideQuestion(turn.text)) {
        turn.session.step = "edit";
        await handleWizardText(turn);
        return true;
      }
      return false;
    }
    const service = guessServiceFromText(turn.text, await services().catch(() => []));
    if (CREATE_PROJECT_RE.test(turn.text) || /^hire\b/i.test(turn.text)) {
      // "create new proposal": start the questions. Keep the text only if it says what to build.
      await startNewProject(turn, service ? turn.text : "", { serviceId: service?.id || null });
      return true;
    }
    if (service && looksLikeProjectRequest(turn.text)) {
      await startNewProject(turn, turn.text, { serviceId: service.id });
      return true;
    }
    return false;
  };

  // ---------------------------------------------------------------- fallback (no LLM)
  const handleTextWithoutLlm = async (turn) => {
    if (turn.session.mode === "freelancer") return sendFreelancerMenu(turn);
    // A question ("how long does a website take?") must not start a project.
    if (isSideQuestion(turn.text) || /\?\s*$/.test(turn.text)) {
      return sendClientMenu(turn, "I can't look that up right now, but our team can answer it. Tap *Talk to team*, or start a project:");
    }
    if (turn.text.length >= 25) return startNewProject(turn, turn.text); // sounds like a project description
    return sendClientMenu(turn);
  };

  // ---------------------------------------------------------------- entry point
  const identify = async (turn) => {
    if (turn.session.userId) {
      turn.user = await platform.getUser(turn.session.userId).catch(() => null);
    }
    if (!turn.user) {
      turn.user = await platform.findUserByPhone(turn.phone);
      if (turn.user) turn.session.userId = turn.user.id;
    }
    if (turn.user && !["client", "freelancer"].includes(turn.session.mode)) {
      const roles = new Set([turn.user.role, ...(turn.user.roles || [])]);
      turn.session.mode = turn.user.role === "FREELANCER" || (!roles.has("CLIENT") && roles.has("FREELANCER")) ? "freelancer" : "client";
      turn.session.step = null;
    }
  };

  /**
   * AI project manager hook (optional, only wired when AI_PM_ENABLED=true): a known user's reply to
   * the AI PM's task / approval messages is saved into that project's chat instead of the normal flow.
   * Returns true when the bridge claimed the message. Any bridge error means "not claimed".
   */
  const claimForAiPm = async (turn) => {
    if (!turn.user || !aiPmBridge || typeof aiPmBridge.claimInbound !== "function") return false;
    let result;
    try {
      result = await aiPmBridge.claimInbound({ phone: turn.phone, text: turn.text, buttonId: turn.buttonId, senderName: turn.senderName, userId: turn.user.id });
    } catch (error) {
      logger.warn?.("[WhatsApp Agent] AI PM bridge failed, handling normally:", error?.message || error);
      return false;
    }
    if (!result?.claimed) return false;
    try {
      if (Array.isArray(result.ask) && result.ask.length) {
        await turn.reply(buildButtons({ body: result.reply || "Which project is this update for?", buttons: result.ask }));
      } else if (result.reply) {
        await turn.reply(buildText(result.reply));
      }
    } catch (error) {
      logger.warn?.("[WhatsApp Agent] AI PM reply failed:", error?.message || error);
    }
    if (result.aiProjectId && typeof aiPmBridge.onClaimed === "function") {
      Promise.resolve()
        .then(() => aiPmBridge.onClaimed(result.aiProjectId, result))
        .catch((error) => logger.warn?.("[WhatsApp Agent] AI PM event failed:", error?.message || error));
    }
    return true;
  };

  // ---------------------------------------------------------------- WhatsApp sales flow (sales/)
  const SALES_EXIT_RE = /^(menu|main menu|cancel|exit)[\s!.]*$/i;
  const MY_PROJECTS_RE = /^(my )?projects?[\s!.]*$/i;
  // A lead who already paid or has experts on it keeps that project; "Start a project" then uses the old flow.
  const SALES_LATE_STAGES = new Set(["paid", "experts", "sent", "accepted"]);

  const salesOn = (phone) => {
    if (!salesFlow || typeof salesFlow.handle !== "function") return false;
    try {
      return typeof isSalesFlowEnabled === "function" ? Boolean(isSalesFlowEnabled(phone)) : true;
    } catch {
      return false;
    }
  };

  // Buttons of the old project questionnaire (answer, skip, edit an answer, budget, timeline, more services).
  const OLD_FORM_ACTIONS = new Set(["qa", "qskip", "qtext", "qedit", "qre", "bud", "tl", "svcp"]);

  /**
   * With the sales flow on for this number, the new flow replaces the old project questionnaire:
   * every way into it (Start a project, Hire an expert, a picked service, "new project", a form left
   * half done, the AI's start_project) opens the sales flow instead. seedText = what the person already
   * said about the project, passed on so it isn't asked again. A lead who already paid keeps that
   * project and gets the old flow (as "Start a project" did before). Once per turn. Returns true when
   * the sales flow answered.
   */
  const salesTakeover = async (turn, seedText = "") => {
    if (turn.salesTried || !salesOn(turn.phone)) return false;
    turn.salesTried = true;
    const lead = await Promise.resolve()
      .then(() => (typeof salesFlow.getLead === "function" ? salesFlow.getLead(turn.phone) : null))
      .catch(() => null);
    if (lead && SALES_LATE_STAGES.has(lead.stage)) return false;
    const saved = { text: turn.text, buttonId: turn.buttonId };
    const seed = clamp(String(seedText || "").trim(), 4000);
    turn.text = seed;
    turn.buttonId = seed ? null : "wa_new";
    try {
      return Boolean(await salesFlow.handle(turn, { start: true }));
    } catch (error) {
      logger.warn?.("[WhatsApp Agent] Sales flow failed, using the normal flow:", error?.message || error);
      return turn.sentCount > 0;
    } finally {
      turn.text = saved.text;
      turn.buttonId = saved.buttonId;
    }
  };

  /**
   * Sends the turn to the sales flow when it is the sales flow's: unknown numbers (instead of
   * onboarding), ws_* buttons, a lead with an active stage, "Start a project", project-like text and
   * an old questionnaire left half done. Menus, "menu", My projects, Talk to us (without a lead),
   * expert mode, the website link and editing a saved proposal stay with the agent. Returns true when
   * the sales flow answered.
   */
  const routeToSales = async (turn, parsed, { referral = null, messageId = null } = {}) => {
    const run = async (extra = {}) => {
      try {
        return Boolean(await salesFlow.handle(turn, { referral, messageId, ...extra }));
      } catch (error) {
        logger.warn?.("[WhatsApp Agent] Sales flow failed, using the normal flow:", error?.message || error);
        return turn.sentCount > 0;
      }
    };
    if (/^ws_/.test(turn.buttonId || "")) return run();
    if (!turn.user) {
      // Unknown number: the sales flow instead of onboarding (an onboarding already under way finishes).
      if (turn.session.mode === "onboarding" || parsed) return false;
      return run();
    }
    if (turn.session.mode === "freelancer") return false;
    const lead = await Promise.resolve()
      .then(() => (typeof salesFlow.getLead === "function" ? salesFlow.getLead(turn.phone) : null))
      .catch(() => null);
    const active = Boolean(lead?.stage && lead.stage !== "hired" && lead.stage !== "stopped");
    if (parsed) {
      if (parsed.action === "new") return lead && SALES_LATE_STAGES.has(lead.stage) ? false : run({ start: true });
      if (parsed.action === "human" && active) return run();
      // A tap on an old questionnaire button (e.g. from earlier in the chat): the new flow instead.
      if (OLD_FORM_ACTIONS.has(parsed.action)) {
        if (active) return run();
        return salesTakeover(turn, parsed.action === "qtext" ? turn.session.state?.pendingSeed || "" : "");
      }
      return false;
    }
    const text = turn.text;
    if (!text || MEDIA_PLACEHOLDER_RE.test(text)) return active ? run() : false;
    if (inForm(turn)) {
      // An old questionnaire left half done: the new flow takes over with what was typed. Menu, My
      // projects and the like still go to the agent, and so does editing a saved proposal.
      if (turn.session.step === "edit" || SALES_EXIT_RE.test(text) || MY_PROJECTS_RE.test(text) || DASHBOARD_RE.test(text) || FREELANCER_PROPOSALS_RE.test(text)) return false;
      return salesTakeover(turn, text);
    }
    if (SALES_EXIT_RE.test(text) || MY_PROJECTS_RE.test(text) || DASHBOARD_RE.test(text) || FREELANCER_PROPOSALS_RE.test(text)) return false;
    if (TO_FREELANCER_RE.test(text) && hasRole(turn.user, "FREELANCER")) return false;
    if (active) return run();
    if (RESTART_RE.test(text) || CREATE_PROJECT_RE.test(text)) return run({ start: true });
    const service = guessServiceFromText(text, await services().catch(() => []));
    if (service && looksLikeProjectRequest(text)) return run({ start: true });
    return false;
  };

  /**
   * Handles one inbound WhatsApp message. Returns { status } where status is one of
   * "handled" | "paused" | "error".
   * referral (Click-to-WhatsApp ad) and messageId (typing indicator) are only used by the sales flow.
   */
  const handleMessage = async ({ phone, text, buttonId, senderName, referral = null, messageId = null }) => {
    const cleanPhone = digitsOnly(phone);
    if (!cleanPhone) return { status: "error", error: "invalid_phone" };
    if (await platform.hasRecentAdminReply(cleanPhone).catch(() => false)) {
      logger.info?.(`[WhatsApp Agent] Paused for ${cleanPhone}: recent admin reply.`);
      return { status: "paused" };
    }
    const turn = await makeTurn({ phone: cleanPhone, text, buttonId, senderName });
    try {
      await identify(turn);
      if (await claimForAiPm(turn)) {
        await store.save(turn.session);
        return { status: "handled", sent: turn.sentCount, aiPm: true };
      }
      const parsed = parseButtonId(turn.buttonId);

      if (salesOn(cleanPhone)) {
        if (await routeToSales(turn, parsed, { referral, messageId })) {
          await turn.flush();
          await store.save(turn.session);
          return { status: "handled", sent: turn.sentCount, sales: true };
        }
        if (typeof salesFlow.noteInbound === "function") await salesFlow.noteInbound(cleanPhone);
      }

      if (!turn.user) {
        if (turn.session.mode !== "onboarding") await startOnboarding(turn);
        else await handleOnboarding(turn, parsed);
      } else if (parsed) {
        await handleButton(turn, parsed);
      } else if (turn.buttonId && /^btn_menu$|^(btn|step2|final)_/.test(turn.buttonId)) {
        // A tap on an old-bot button from before the switch.
        await sendMenu(turn);
      } else if (!turn.text) {
        await sendMenu(turn);
      } else if (MEDIA_PLACEHOLDER_RE.test(turn.text)) {
        // A voice note, sticker or file without a caption: the webhook passes a placeholder such as
        // "[AUDIO message]". Never store that as an answer.
        const note = "I can't listen to voice notes or open files here yet. Please type your answer.";
        if (turn.session.mode === "client" && turn.session.step === "q_flow") await resumeServiceQuestions(turn, { intro: note });
        else await turn.reply(buildButtons({ body: `${note} Or pick an option:`, buttons: [{ id: "wa_menu", title: "Menu" }, { id: "wa_human", title: "Talk to team" }] }));
      } else if (RESTART_RE.test(turn.text) && turn.session.mode === "client") {
        await startNewProject(turn, "");
      } else if (MENU_RE.test(turn.text)) {
        turn.session.step = null;
        await sendMenu(turn);
      } else if (GREETING_RE.test(turn.text)) {
        if (turn.session.mode === "client" && turn.session.step === "q_flow" && !/^start/i.test(turn.text)) {
          await resumeServiceQuestions(turn);
        } else {
          turn.session.step = null;
          await sendMenu(turn);
        }
      } else if (HUMAN_RE.test(turn.text)) {
        await handoff(turn);
      } else if (!inForm(turn) && DASHBOARD_RE.test(turn.text)) {
        await sendWebsiteLink(turn, "dashboard");
      } else if (
        turn.session.mode === "client" &&
        TO_FREELANCER_RE.test(turn.text) &&
        hasRole(turn.user, "FREELANCER") &&
        // Mid-questionnaire a bare "freelancer" can be an answer; "freelancer mode" never is.
        (!inForm(turn) || turn.session.step !== "q_flow" || /mode|switch/i.test(turn.text))
      ) {
        if (FREELANCER_PROPOSALS_RE.test(turn.text) || /invite/i.test(turn.text)) {
          turn.session.mode = "freelancer";
          turn.session.step = null;
          await listFreelancerProposals(turn);
        } else {
          await switchToFreelancer(turn);
        }
      } else if (turn.session.mode === "freelancer" && (await handleFreelancerText(turn))) {
        // "hire", "create a proposal", "my invites": handled without the model.
      } else if (turn.session.mode === "client" && (await handleClientText(turn))) {
        // Questionnaire answers, wizard steps and clear project requests: handled without the model.
      } else if (llm) {
        try {
          await runLlm(turn);
        } catch (error) {
          logger.warn?.("[WhatsApp Agent] LLM unavailable, using guided flow:", error?.message || error);
          await turn.flush();
          if (!turn.sentCount) await handleTextWithoutLlm(turn);
        }
      } else {
        await handleTextWithoutLlm(turn);
      }
      await turn.flush();
      await store.save(turn.session);
      return { status: "handled", sent: turn.sentCount };
    } catch (error) {
      logger.error?.("[WhatsApp Agent] Failed to handle message:", error);
      await turn.flush().catch(() => null);
      await turn
        .reply(buildButtons({ body: `Sorry, ${errorMessage(error)} Type *menu* to start again.`, buttons: [{ id: "wa_menu", title: "Menu" }, { id: "wa_human", title: "Talk to team" }] }))
        .catch(() => null);
      await store.save(turn.session).catch(() => null);
      return { status: "error", error: error?.message || String(error) };
    }
  };

  return { handleMessage };
};
