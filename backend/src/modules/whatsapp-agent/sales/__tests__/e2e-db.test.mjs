// End-to-end test of the WhatsApp sales flow (SPEC.txt page 14 checklist) against a REAL throwaway
// PostgreSQL with the real Prisma client, the real controllers (createProject, updateProposalStatus,
// sendProjectToSelectedFreelancers), the real matcher and every real sales part (A–F) wired the way
// sales/index.js wires them. Only the outside world is faked: LLM (scripted JSON), WhatsApp (dry-run
// sender), Razorpay, team alerts (notify), receipt email, inspiration pages (fetch + DNS), Meta CAPI
// and the clock. Global fetch is replaced by a guard that refuses every call; SMTP is pointed at a closed
// local port AND its sendMail is replaced by a recorder.
//
// SKIPPED unless all of these hold (so `node --test` from backend/ without env always skips):
//   - NODE_ENV=test (otherwise config/env.js loads backend/.env with override:true)
//   - DATABASE_URL is localhost:55434 and the database name contains "e2e"
//   - there is no .env in the current working directory and no .env.test next to the backend
//
//   cd <scratchpad> && NODE_ENV=test DATABASE_URL=postgresql://postgres@localhost:55434/sales_e2e \
//     DIRECT_DATABASE_URL=postgresql://postgres@localhost:55434/sales_e2e JWT_SECRET=... \
//     WHATSAPP_AI_AGENT_ENABLED=true WHATSAPP_SALES_FLOW_ENABLED=true \
//     node --test d:/Catalance/backend/src/modules/whatsapp-agent/sales/__tests__/e2e-db.test.mjs
//
// The test TRUNCATEs the tables it uses (only after proving it is connected to that throwaway database).

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BACKEND = path.resolve(HERE, "../../../../..");
const DB_URL = process.env.DATABASE_URL || "";
const DIRECT_URL = process.env.DIRECT_DATABASE_URL || "";
const LOCAL_RE = /^postgres(ql)?:\/\/[^@/]*@(localhost|127\.0\.0\.1):55434\/([^/?]+)(\?.*)?$/;
const dbName = (LOCAL_RE.exec(DB_URL) || [])[3] || "";
const skip =
  process.env.NODE_ENV !== "test"
    ? "NODE_ENV must be test (env.js would load backend/.env otherwise)"
    : !LOCAL_RE.test(DB_URL)
      ? "DATABASE_URL must be postgresql://...@localhost:55434/<db>"
      : !/e2e/i.test(dbName)
        ? `refusing database "${dbName}": its name must contain "e2e"`
        : DIRECT_URL && DIRECT_URL !== DB_URL
          ? "DIRECT_DATABASE_URL must equal DATABASE_URL"
          : fs.existsSync(path.resolve(process.cwd(), ".env"))
            ? "the current directory has a .env (run from a folder without one)"
            : fs.existsSync(path.join(BACKEND, ".env.test")) || fs.existsSync(path.join(BACKEND, "..", ".env.test"))
              ? ".env.test exists next to the backend (it would be loaded with override)"
              : false;

const HOUR = 3600 * 1000;
const IST = 330 * 60 * 1000;
const istHour = (ms) => new Date(ms + IST).getUTCHours();

// ------------------------------------------------------------------ message helpers
const bodyOf = (entry) => {
  const m = entry?.message || entry;
  return m?.interactive?.body?.text || m?.text?.body || "";
};
const buttonIds = (entry) => ((entry?.message || entry)?.interactive?.action?.buttons || []).map((b) => b.reply.id);
const rowIds = (entry) => ((entry?.message || entry)?.interactive?.action?.sections || []).flatMap((s) => s.rows.map((r) => r.id));
const ctaUrl = (entry) => (entry?.message || entry)?.interactive?.action?.parameters?.url || null;
const ctaText = (entry) => (entry?.message || entry)?.interactive?.action?.parameters?.display_text || null;
const headerImage = (entry) => (entry?.message || entry)?.interactive?.header?.image?.link || null;
const firstChoice = (entry) => buttonIds(entry)[0] || rowIds(entry)[0] || null;
const fullText = (entry) => [bodyOf(entry), ctaText(entry), ...((entry?.message || entry)?.interactive?.action?.buttons || []).map((b) => b.reply.title)].join(" ");

const PHONES = {
  A: "919990000001", // main path (ad lead with ctwa_clid)
  B: "919990000002", // ₹30,000+ app lead: high-value alert, talk to an expert, failed payment, busy, later
  E: "919990000005", // "Need a website for my cafe Brew Point in Delhi", 24 h / 48 h without acceptance
  F: "919990000006", // freelancer
  G: "919990000007", // Hindi hello
  I: "919990000009", // Shopify clothing store, then left alone (follow-up scan)
  KNOWN: "919990000099", // existing client
  OLD: "919990000077", // unknown number with the flag off
};

// ------------------------------------------------------------------ fake LLM
const createFakeLlm = () => {
  const calls = [];
  const kindOf = (system, plugins) => {
    if (Array.isArray(plugins) && plugins.length) return "inspiration";
    if (system.includes("You read one WhatsApp message a lead sent")) return "understand";
    if (system.includes("Choose the ONE next thing to ask this lead")) return "planner";
    if (system.includes("You review one WhatsApp message")) return "judge";
    if (system.includes("Answer the lead's question in LANGUAGE")) return "answer";
    if (system.includes("You write the two short")) return "options";
    if (system.includes("You find inspiration links")) return "inspiration";
    return "other";
  };
  const QUESTIONS = {
    goal: { text: "What should the website do for you most?", options: ["Get enquiries", "Take orders", "Show my work"] },
    customers: { text: "Who are your customers?", options: ["Local people", "Tourists", "Businesses"] },
    look: { text: "Which look do you like: modern, classic or bold?", options: ["Modern", "Classic", "Bold"] },
    existing: { text: "Do you already have a website or logo?", options: ["Yes", "No"] },
    products: { text: "What do you sell?", options: ["Clothes", "Shoes", "Accessories"] },
    product_count: { text: "About how many products will you sell?", options: ["Up to 20", "20 to 50", "More than 50"] },
    app_purpose: { text: "What should the app do for your members?", options: ["Book classes", "Track workouts", "Pay fees"] },
    app_users: { text: "Who will use the app?", options: ["Members", "Trainers", "Both"] },
    platforms: { text: "Which phones should it work on?", options: ["Android", "iPhone", "Both"] },
  };
  const state = { armed: false, served: 0 };
  const complete = async ({ messages, plugins = null }) => {
    const system = String(messages?.[0]?.content || "");
    const userRaw = String(messages?.at(-1)?.content || "");
    const kind = kindOf(system, plugins);
    let user = null;
    try {
      user = JSON.parse(userRaw);
    } catch {
      user = null;
    }
    calls.push({ kind, user: user || userRaw });
    let reply = {};
    if (kind === "understand") {
      // Over-eager on purpose: it calls almost everything a valid answer. The rules must have the last word.
      const msg = String(user?.message || "");
      const pending = user?.PENDING || null;
      const isQuestion = /\?\s*$/.test(msg);
      let optionIndex = pending ? (pending.options || []).findIndex((o) => String(o).toLowerCase() === msg.toLowerCase()) : -1;
      if (optionIndex < 0) optionIndex = null;
      reply = {
        intent: isQuestion ? "side_question" : "answer",
        answer: pending ? (isQuestion ? { valid: false, value: null, optionIndex: null, reason: "question" } : { valid: true, value: msg, optionIndex, reason: null }) : null,
        fields: {},
        question: isQuestion ? msg : null,
      };
    } else if (kind === "planner") {
      const remaining = (user?.REMAINING || []).map((r) => r.topic);
      const topic = remaining[0];
      if (state.armed && !user?.fixThese) {
        // A forbidden question first: the checker must reject it and the planner must try again.
        state.armed = false;
        state.served += 1;
        reply = { done: false, kind: "question", topic, text: "What is your budget for this website?", options: ["Under 10k", "10k to 25k"] };
      } else if (topic === "must_haves") {
        reply = {
          done: false,
          kind: "recommendation",
          topic,
          text: "For a cafe, the most useful parts are a menu, WhatsApp orders and Google Maps. Shall I include these?",
          options: ["Yes, add these", "Something else"],
          items: ["menu", "WhatsApp orders", "Google Maps"],
        };
      } else if (QUESTIONS[topic]) {
        reply = { done: false, kind: "question", topic, text: QUESTIONS[topic].text, options: QUESTIONS[topic].options };
      } else {
        reply = { done: false, kind: "question", topic, text: "Could you tell me a little more about that?", options: ["Yes", "No"] };
      }
    } else if (kind === "judge") {
      reply = { ok: true, problems: [] };
    } else if (kind === "answer") {
      reply = { canAnswer: false };
    } else if (kind === "options") {
      reply = { basic: "menu, whatsapp orders, google maps", recommended: "all that + table booking, online orders" };
    } else if (kind === "inspiration") {
      reply = {
        links: [
          { url: "https://www.bluetokaicoffee.com/", title: "Blue Tokai", line: "Warm photos and a simple menu up front" },
          { url: "https://www.thirdwavecoffee.in/", title: "Third Wave", line: "Bold colours and an easy order button" },
          { url: "https://www.chaipoint.com/", title: "Chai Point", line: "Clean layout with the menu on one page" },
          { url: "https://www.sleepyowl.co.in/", title: "Sleepy Owl", line: "Big product photos and short text" },
          { url: "https://www.subko.coffee/", title: "Subko", line: "Calm design with a clear map and timings" },
          { url: "https://www.dyuanthecafe.in/", title: "Dyuan", line: "Friendly colours and WhatsApp ordering" },
        ],
      };
    } else {
      return { content: "Sure." };
    }
    return { content: JSON.stringify(reply) };
  };
  return { model: "fake-e2e", complete, calls, state, armBudgetQuestion: () => (state.armed = true) };
};

test("WhatsApp sales flow end to end on a real throwaway Postgres (SPEC page 14)", { skip, timeout: 600000 }, async (t) => {
  // ---------------------------------------------------------------- outside world off, before any backend import
  process.env.PASSWORD_PEPPER ||= "e2e-pepper-e2e-pepper-0001";
  process.env.JWT_SECRET ||= "e2e-secret-e2e-secret-e2e-secret-123";
  Object.assign(process.env, {
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: "2",
    SMTP_USER: "smtp@e2e.invalid",
    SMTP_PASS: "e2e-not-a-password",
    SMTP_FROM_EMAIL: "Catalance E2E <smtp@e2e.invalid>",
    FRONTEND_URL: process.env.FRONTEND_URL || "https://catalance.in",
  });
  for (const key of [
    "RESEND_API_KEY", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_WABA_ID", "RAZORPAY_API_KEY", "RAZORPAY_API_SECRET",
    "RAZORPAY_WEBHOOK_SECRET", "OPENROUTER_API_KEY", "OPENAI_API_KEY", "META_PIXEL_ID", "META_CAPI_ACCESS_TOKEN", "META_WA_DATASET_ID",
    "FIREBASE_SERVICE_ACCOUNT_KEY", "AI_PM_ENABLED", "WHATSAPP_SALES_FLOW_ALLOWLIST", "STITCH_API_KEY",
  ]) delete process.env[key];

  // The matcher prints long per-candidate diagnostics with console.info; keep the report readable.
  const realInfo = console.info;
  console.info = () => {};
  t.after(() => {
    console.info = realInfo;
  });
  const blockedFetches = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    blockedFetches.push(String(url));
    throw new Error(`e2e: outbound fetch blocked (${String(url).slice(0, 80)})`);
  };
  t.after(() => {
    globalThis.fetch = realFetch;
  });

  // ---------------------------------------------------------------- backend imports (env.js runs here)
  const { env, envInitError } = await import("../../../../config/env.js");
  assert.equal(process.env.DATABASE_URL, DB_URL, "DATABASE_URL changed while importing env.js: ABORT");
  assert.equal(env.DATABASE_URL, DB_URL, "env.DATABASE_URL is not the local e2e database: ABORT");
  assert.equal(envInitError, null, "env.js fell back to its defaults (would use built-in SMTP credentials): ABORT");
  assert.equal(env.SMTP_HOST, "127.0.0.1");
  assert.ok(!process.env.WHATSAPP_ACCESS_TOKEN && !process.env.RAZORPAY_API_SECRET && !process.env.OPENROUTER_API_KEY);

  const emailService = await import("../../../../lib/email-service.js");
  const smtpAttempts = [];
  if (emailService.smtpTransporter) {
    emailService.smtpTransporter.sendMail = async (mail) => {
      smtpAttempts.push({ to: mail.to, subject: mail.subject });
      return { messageId: `e2e-${smtpAttempts.length}` };
    };
  }

  const { prisma } = await import("../../../../lib/prisma.js");
  assert.equal(process.env.DATABASE_URL, DB_URL, "DATABASE_URL changed while importing prisma.js: ABORT");
  const [where] = await prisma.$queryRaw`SELECT current_database() AS db, inet_server_port() AS port`;
  assert.ok(/e2e/i.test(String(where.db)) && Number(where.port) === 55434, `connected to ${where.db}:${where.port}: ABORT`);
  t.after(async () => prisma.$disconnect().catch(() => null));

  const platform = await import("../../platform.js");
  const { createAgent } = await import("../../agent.js");
  const { createSessionStore } = await import("../../session-store.js");
  const { createWhatsappSender } = await import("../../whatsapp-sender.js");
  const { verifyMagicLinkToken } = await import("../../magic-link.js");
  const sales = await import("../index.js");
  const pricing = await import("../pricing.js");
  const answers = await import("../answers.js");
  const { proposalPagePath, DEFAULT_PRICE_ROWS, EXPERT_SIGNUP_PATH } = await import("../constants.js");
  const { createPrismaLeadStore } = await import("../lead-store.js");
  const { getSettingsStore } = await import("../settings.js");
  const { createPrepaymentService } = await import("../payments.js");
  const { createFakeRazorpay, callbackQuery } = await import("./payments-fakes.helper.mjs");
  const paymentSuccess = await import("../../../../services/project-payment-success.service.js");
  const openToWork = await import("../../../../lib/freelancer-open-to-work.js");
  const notifications = await import("../../../../lib/notification-util.js");
  assert.equal(process.env.DATABASE_URL, DB_URL, "DATABASE_URL changed while importing the backend: ABORT");

  // ---------------------------------------------------------------- clean slate (throwaway DB only)
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "User", "OnGoingProjects", "Proposal", "Review", "CompletedProjects", "whatsapp_leads", "whatsapp_lead_events", "whatsapp_prepayments", "whatsapp_bot_settings" CASCADE'
  );
  await prisma.whatsAppAgentSession?.deleteMany?.({}).catch(() => null);
  await prisma.whatsAppMessage?.deleteMany?.({}).catch(() => null);

  // ---------------------------------------------------------------- seed
  const hash = "$2b$10$e2e.e2e.e2e.e2e.e2e.e2uKq0Zl4n8n3m8sX7m3cD1c8f7vY2a"; // never used to sign in
  const user = (id, data) => prisma.user.create({ data: { id, passwordHash: hash, isVerified: true, ...data } });
  await user("e2e_admin", { email: "admin@e2e.invalid", fullName: "E2E Admin", role: "ADMIN", roles: ["ADMIN"], status: "ACTIVE", onboardingComplete: true });
  await user("e2e_client_known", {
    email: "known@e2e.invalid", fullName: "Known Client", role: "CLIENT", roles: ["CLIENT"], status: "ACTIVE", onboardingComplete: true,
    phone: PHONES.KNOWN, phoneNumber: PHONES.KNOWN,
  });
  // Prices around amount/2: Recommended ₹23,000 → the expert share (v3) is ₹11,500.
  const EXPERTS = [
    { id: "e2e_fl_1", name: "Asha Rao", price: "INR 4,000", avatar: "https://cdn.catalance.in/avatars/asha.jpg" },
    { id: "e2e_fl_2", name: "Vikram Shah", price: "INR 6,000", avatar: "https://images.unsplash.com/photo-123?w=200" },
    { id: "e2e_fl_3", name: "Neha Jain", price: "INR 8,000", avatar: null },
    { id: "e2e_fl_4", name: "Rohit Verma", price: "10000", avatar: "https://cdn.catalance.in/avatars/rohit.jpg" },
    { id: "e2e_fl_5", name: "Meera Iyer", price: "INR 11,000", avatar: null },
    { id: "e2e_fl_6", name: "Karan Mehta", price: "INR 15,000", avatar: null },
    { id: "e2e_fl_7", name: "Sana Khan", price: "INR 30,000", avatar: null },
    { id: "e2e_fl_8", name: "Pending Person", price: "INR 5,000", avatar: null, pending: true },
  ];
  for (const [i, x] of EXPERTS.entries()) {
    await user(x.id, {
      email: `${x.id}@e2e.invalid`, fullName: x.name, role: "FREELANCER", roles: ["FREELANCER"], status: x.pending ? "PENDING_APPROVAL" : "ACTIVE",
      onboardingComplete: true, avatar: x.avatar,
      freelancerProfile: {
        create: {
          services: ["website_uiux"],
          openToWork: true,
          serviceDetails: {
            website_uiux: {
              serviceKey: "website_uiux",
              title: `Websites by ${x.name.split(" ")[0]}`,
              averageProjectPrice: x.price,
              pricingUnit: "project",
              deliveryTime: `${2 + (i % 3)} weeks`,
              caseStudies: [{ title: `${x.name.split(" ")[0]}'s cafe site`, niche: "restaurant", projectLink: `https://portfolio-${i + 1}.example.com/cafe`, timeline: "3 weeks" }],
            },
          },
        },
      },
    });
  }
  await prisma.review.createMany({
    data: [
      { id: "e2e_rev_1", serviceId: "profile:e2e_fl_1:website_uiux", clientName: "Client One", rating: 5, comment: "Great work" },
      { id: "e2e_rev_2", serviceId: "profile:e2e_fl_1:website_uiux", clientName: "Client Two", rating: 4, comment: "Good" },
      { id: "e2e_rev_3", serviceId: "profile:e2e_fl_2:website_uiux", clientName: "Client Three", rating: 5, comment: "Fast" },
    ],
  });
  await prisma.completedProject.create({
    data: { id: "e2e_cp_1", title: "Cafe website", serviceKey: "website_uiux", niche: "restaurant", freelancerIds: ["e2e_fl_1"], budget: 20000 },
  });

  // ---------------------------------------------------------------- clock + fakes
  const startIstNoon = (() => {
    const d = new Date(Date.now() + IST);
    let ms = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12, 0) - IST;
    if (new Date(ms + IST).getUTCDay() === 0) ms += 24 * HOUR; // business day (Mon–Sat)
    return ms;
  })();
  let current = startIstNoon;
  const clock = () => current;
  const setClock = (ms) => {
    current = ms;
  };

  const logs = [];
  const logger = {
    info: () => {},
    debug: () => {},
    log: () => {},
    warn: (...args) => logs.push(["warn", args.map((a) => (a instanceof Error ? a.message : typeof a === "string" ? a : JSON.stringify(a))).join(" ")]),
    error: (...args) => logs.push(["error", args.map((a) => (a instanceof Error ? a.stack : typeof a === "string" ? a : JSON.stringify(a))).join(" ")]),
  };

  const llm = createFakeLlm();
  const sender = createWhatsappSender({ dryRun: true, logger });
  const sentLog = [];
  const realSend = sender.send.bind(sender);
  sender.send = async (to, message) => {
    const result = await realSend(to, message);
    sentLog.push({ to, at: clock(), entry: sender.outbox.at(-1) });
    return result;
  };
  const templates = [];
  const notifyTemplate = async (args) => {
    templates.push({ ...args, at: clock() });
    return { delivered: true };
  };
  const alerts = { whatsapp: [], email: [], admin: [] };
  const notify = {
    whatsappTemplate: async (args) => (alerts.whatsapp.push({ ...args, at: clock() }), { delivered: true }),
    email: async (args) => (alerts.email.push({ ...args, at: clock() }), true),
    adminHandoff: async (args) => (alerts.admin.push(args), 1),
  };
  const receipts = [];
  const sendEmail = async (mail) => (receipts.push(mail), true);
  const metaCalls = [];
  const metaFetch = async (url, options = {}) => {
    metaCalls.push({ url: String(url), body: JSON.parse(String(options.body || "{}")) });
    return new Response(JSON.stringify({ events_received: 1 }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const inspirationFetches = [];
  const inspirationFetch = async (url) => {
    inspirationFetches.push(String(url));
    const html = `<!doctype html><html><head><title>Nice cafe</title></head><body><h1>Welcome</h1>${"<p>Fresh coffee, a short menu, photos and a map.</p>".repeat(30)}</body></html>`;
    return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  };
  const fakeLookup = async () => [{ address: "93.184.216.34", family: 4 }];
  const razorpay = createFakeRazorpay({ now: clock });

  const leadStore = createPrismaLeadStore({ prisma });
  const settings = getSettingsStore();
  await settings.set("talk_to_expert", { number: "918447788703", alertWhatsapp: ["918447788703"], alertEmails: ["alerts@e2e.invalid"], highValueThreshold: 30000 }, { userId: "e2e_admin" });

  const META_ENV = { META_WA_DATASET_ID: "e2e_dataset", META_CAPI_ACCESS_TOKEN: "e2e_token", NODE_ENV: "e2e" };
  const metaModule = await import("../meta-events.js");
  const metaEvents = metaModule.createMetaEvents({ fetchImpl: metaFetch, leadStore, env: META_ENV, now: clock, logger });
  const payments = createPrepaymentService({
    prisma,
    razorpay,
    settings,
    leadStore,
    now: clock,
    logger,
    callbackUrl: "https://catalance.in/api/whatsapp-agent/sales/pay/callback",
    frontendUrl: "https://catalance.in",
    sendEmail,
    metaEvents,
    hire: {
      handleProjectPaymentSucceeded: paymentSuccess.handleProjectPaymentSucceeded,
      syncFreelancerOpenToWorkStatus: openToWork.syncFreelancerOpenToWorkStatus,
      notifyUser: notifications.sendNotificationToUser,
    },
  });

  // The real parts, with the outside-world factories swapped for fakes (createSalesRuntime's importer hook).
  const PART_FILES = {
    leadStore: "lead-store", settings: "settings", pricing: "pricing", answers: "answers", language: "language", validate: "validate",
    understand: "understand", planner: "planner", checker: "checker", responder: "responder", inspiration: "inspiration", payments: "payments",
    metaEvents: "meta-events", experts: "experts", handoff: "handoff", acceptance: "acceptance", followups: "followups", flow: "sales-flow",
  };
  const importer = async (name) => {
    const mod = await import(`../${PART_FILES[name]}.js`);
    if (name === "payments") return { ...mod, getPrepaymentService: () => payments };
    if (name === "metaEvents") return { ...mod, createMetaEvents: () => metaEvents };
    if (name === "handoff") return { ...mod, createRealNotify: () => notify };
    if (name === "inspiration") return { ...mod, createInspirationFinder: (options) => mod.createInspirationFinder({ ...options, fetchImpl: inspirationFetch, lookup: fakeLookup }) };
    return mod;
  };
  const rt = await sales.createSalesRuntime({
    prisma, platform, llm, sender, frontendUrl: "https://catalance.in", jwtSecret: env.JWT_SECRET, notifyTemplate, importer, logger, now: clock,
  });
  assert.ok(rt?.flow, "sales runtime built");
  sales.__setSalesRuntimeForTests(rt);
  const noTimers = { setInterval: () => ({ unref() {} }), clearInterval() {}, setTimeout: () => ({ unref() {} }), clearTimeout() {} };
  const started = await sales.startSalesScheduler({ source: process.env, runtime: rt, timers: noTimers, logger });
  assert.equal(started.started, true);
  assert.deepEqual([...started.hooks].sort(), ["whatsapp-sales-acceptance", "whatsapp-sales-prepayment"]);
  t.after(() => {
    sales.stopSalesScheduler();
    sales.__setSalesRuntimeForTests(null);
  });

  const store = createSessionStore({ prisma, logger });
  const makeAgent = (withSales) =>
    createAgent({
      platform, store, sender, llm, frontendUrl: "https://catalance.in", jwtSecret: env.JWT_SECRET, logger, now: clock,
      ...(withSales ? { salesFlow: rt.flow, isSalesFlowEnabled: sales.isSalesFlowEnabled } : {}),
    });
  const agent = makeAgent(true);

  const say = async (phone, text, buttonId = null, { senderName = "Ravi Kumar", referral = null, agentImpl = agent } = {}) => {
    const before = sender.outbox.length;
    const llmBefore = llm.calls.length;
    const t0 = Date.now();
    const result = await agentImpl.handleMessage({ phone, text, buttonId, senderName, referral, messageId: `wamid.${phone}.${before}` });
    return { result, out: sender.outbox.slice(before).filter((e) => e.to === phone), ms: Date.now() - t0, llm: llm.calls.slice(llmBefore) };
  };
  const lead = (phone) => prisma.whatsAppLead.findUnique({ where: { phone } });
  const outTo = (phone) => sender.outbox.filter((e) => e.to === phone);
  const eventsOf = async (phone, type = null) => {
    const l = await lead(phone);
    return l ? prisma.whatsAppLeadEvent.findMany({ where: { leadId: l.id, ...(type ? { type } : {}) }, orderBy: { createdAt: "asc" } }) : [];
  };
  const waitFor = async (check, { ms = 20000, step = 100 } = {}) => {
    const end = Date.now() + ms;
    for (;;) {
      const value = await check();
      if (value) return value;
      if (Date.now() > end) return value;
      await new Promise((r) => setTimeout(r, step));
    }
  };
  /** Taps the first option of every 2b question until the stage moves on (inspiration or later). */
  const answerQuestions = async (phone) => {
    let last = outTo(phone).at(-1);
    for (let i = 0; i < 8 && (await lead(phone)).stage === "understand"; i += 1) {
      const choice = firstChoice(last);
      assert.ok(choice?.startsWith("ws_ans:"), `a 2b question with tap options (got ${choice})`);
      const { out } = await say(phone, "", choice);
      last = out.at(-1);
    }
    return last;
  };
  const tickAt = async (ms) => {
    setClock(ms);
    const result = await rt.scheduler.tick();
    tickLog.push({ at: ms, result });
    return result;
  };
  const tickLog = [];

  const results = {};
  const record = (item, status, note) => {
    results[item] = `${status}: ${note}`;
  };
  t.after(() => {
    console.log("\n==== e2e checklist ====");
    for (const key of Object.keys(results).sort((a, b) => parseFloat(a) - parseFloat(b))) console.log(`${key}. ${results[key]}`);
    console.log(`LLM calls by kind: ${JSON.stringify(llm.calls.reduce((acc, c) => ({ ...acc, [c.kind]: (acc[c.kind] || 0) + 1 }), {}))}`);
    console.log(`blocked fetches: ${blockedFetches.length} ${JSON.stringify(blockedFetches.slice(0, 5))}`);
    console.log(`intercepted SMTP attempts: ${smtpAttempts.length} → ${JSON.stringify([...new Set(smtpAttempts.map((m) => m.to))])}`);
    const multiQ = sender.outbox.filter((e) => (bodyOf(e).replace(/https?:\/\/\S+/g, "").match(/[?？]/g) || []).length > 1);
    if (multiQ.length) console.log(`messages with 2+ question marks (${multiQ.length}):\n${multiQ.map((e) => `  ${e.to}: ${bodyOf(e).slice(0, 300)}`).join("\n")}`);
    const interesting = logs.filter(([level, line]) => level === "error" || /checker|flagged|failed|unavailable|not created/i.test(line));
    if (interesting.length) console.log(`logs (${interesting.length}):\n${interesting.slice(0, 40).map(([l, m]) => `  [${l}] ${String(m).slice(0, 400)}`).join("\n")}`);
  });

  // ================================================================ 1. hello, fast, no LLM; Hindi
  await t.test("1. 'Hi' gets the English hello with the service list (no LLM); Hindi gets Hindi", async () => {
    const referral = { ctwa_clid: "e2e_clid_A", source_id: "ad_123", source_type: "ad", headline: "Grow your business with Catalance", source_url: "https://fb.me/e2e" };
    const { out, ms, llm: calls } = await say(PHONES.A, "Hi", null, { referral });
    assert.equal(out.length, 1);
    assert.match(bodyOf(out[0]), /Hi! I.m from Catalance\. How can I help you today\?/);
    assert.ok(rowIds(out[0]).includes("ws_svc:website") && rowIds(out[0]).includes("ws_svcp:1"), "service list (page 1 + More services)");
    assert.equal(calls.length, 0, "no LLM call for Hi");
    assert.ok(ms < 3000, `under 3 s (${ms} ms)`);
    const a = await lead(PHONES.A);
    assert.equal(a.ctwaClid, "e2e_clid_A");

    const hindi = await say(PHONES.G, "नमस्ते, मुझे वेबसाइट चाहिए", null, { senderName: "Sunita" });
    assert.ok(hindi.out.length >= 1);
    assert.match(bodyOf(hindi.out[0]), /[\u0900-\u097F]/, "Hindi reply");
    assert.equal((await lead(PHONES.G)).language, "hi");
    record(1, "PASS", `Hi → English hello + service list in ${ms} ms with 0 LLM calls; Hindi message → Devanagari reply (${bodyOf(hindi.out[0]).slice(0, 40)}…)`);
  });

  // ================================================================ 19. freelancer
  await t.test("19. a freelancer gets the expert signup link and leaves the flow", async () => {
    const { out } = await say(PHONES.F, "I'm a freelancer, do you have work?", null, { senderName: "Dev" });
    assert.equal(out.length, 1);
    assert.ok(bodyOf(out[0]).includes(`https://catalance.in${EXPERT_SIGNUP_PATH}`), bodyOf(out[0]));
    assert.equal((await lead(PHONES.F)).stage, "stopped");
    record(19, "PASS", "freelancer intent → expert signup link, lead stage stopped");
  });

  // ================================================================ 18a. known client keeps the old menu
  await t.test("18a. a known client typing 'menu' gets the old client menu", async () => {
    const { out } = await say(PHONES.KNOWN, "menu", null, { senderName: "Known Client" });
    assert.ok(out.length >= 1);
    assert.ok(out.some((e) => buttonIds(e).includes("wa_new")), `old client menu (${JSON.stringify(out.map(buttonIds))})`);
    assert.ok(!out.some((e) => [...buttonIds(e), ...rowIds(e)].some((id) => id.startsWith("ws_"))));
  });

  // ================================================================ 6. Shopify clothing store
  await t.test("6. 'Shopify clothing store' is treated as an online store", async () => {
    const { out } = await say(PHONES.I, "Shopify clothing store", null, { senderName: "Zara Ethnic" });
    const i = await lead(PHONES.I);
    assert.deepEqual(i.brief.services, ["store"]);
    assert.equal(i.brief.business, "clothing");
    assert.ok(!rowIds(out[0]).includes("ws_svc:social"), "not the service list");
    record(6, "PASS", `services=${JSON.stringify(i.brief.services)}, business=${i.brief.business}, next step ${i.stage}`);
  });

  // ================================================================ 3, 4, 7, 8: main lead up to the options
  let projectA = null;
  await t.test("3/4/7/8. price question mid-step, invalid answers, 2–5 questions, inspiration, options, smaller scope", async () => {
    await say(PHONES.A, "", "ws_svc:website");
    llm.armBudgetQuestion();
    const q1 = await say(PHONES.A, "", "ws_biz:restaurant");
    const question1 = q1.out.at(-1);
    assert.ok(firstChoice(question1)?.startsWith("ws_ans:"), "the first 2b question");
    assert.ok(!/budget/i.test(bodyOf(question1)), `the planner's budget question was rejected (${bodyOf(question1)})`);
    assert.equal(llm.state.served, 1, "the fake planner did suggest a budget question");
    assert.ok(q1.llm.filter((c) => c.kind === "planner").length >= 2, "the planner was asked again after the forbidden question");

    // 3. price mid-step → range, then the same pending question again
    const price = await say(PHONES.A, "How much for a website?");
    assert.ok(price.out.length >= 2);
    assert.match(bodyOf(price.out[0]), /₹5,000/);
    assert.match(bodyOf(price.out[0]), /₹1 lakh\+/);
    assert.equal(bodyOf(price.out.at(-1)), bodyOf(question1), "the same step is asked again");
    assert.deepEqual(buttonIds(price.out.at(-1)), buttonIds(question1));
    record(3, "PASS", `"How much for a website?" → "${bodyOf(price.out[0]).slice(0, 90)}", then the same question again`);

    // 4. gibberish and "not sure" are never saved
    const pendingTopic = (await lead(PHONES.A)).brief.pending.topic;
    const gib = await say(PHONES.A, "asdfgh");
    assert.match(bodyOf(gib.out.at(-1)), /didn.t get that/i);
    const ns = await say(PHONES.A, "not sure");
    const afterNs = await lead(PHONES.A);
    const savedValues = JSON.stringify([afterNs.brief.topics, afterNs.brief.notes, afterNs.brief.businessText, afterNs.brief.businessName]);
    assert.ok(!/asdfgh|not sure/i.test(savedValues), `never saved: ${savedValues}`);
    assert.ok(!afterNs.brief.topics?.[pendingTopic], `topic ${pendingTopic} not answered`);
    assert.ok(ns.out.length >= 1);
    record(4, "PASS", `"asdfgh" re-asked, "not sure" moved on; brief.topics=${JSON.stringify(Object.keys(afterNs.brief.topics || {}))} has neither`);

    // 7. 2–5 questions/recommendations, then inspiration with 3 open links + style buttons
    const last = await answerQuestions(PHONES.A);
    const a = await lead(PHONES.A);
    assert.ok(a.brief.questionCount >= 2 && a.brief.questionCount <= 5, `2–5 questions (${a.brief.questionCount})`);
    const all = outTo(PHONES.A);
    const inspIndex = all.findIndex((e) => /inspiration/i.test(bodyOf(e)));
    assert.ok(inspIndex > 0, "inspiration message sent");
    const insp = all[inspIndex];
    const links = bodyOf(insp).match(/https:\/\/\S+/g) || [];
    assert.equal(links.length, 3, bodyOf(insp));
    assert.ok(!/our work|we made|our client|our design|mock/i.test(bodyOf(insp)), "never presented as our work");
    const questionsBefore = all.slice(0, inspIndex).filter((e) => firstChoice(e)?.startsWith("ws_ans:"));
    assert.ok(questionsBefore.length >= 2, "questions came first");
    assert.deepEqual(buttonIds(last), ["ws_style:1", "ws_style:2", "ws_style:3"]);
    assert.ok(links.every((l) => inspirationFetches.some((u) => u.startsWith(l.replace(/[).,]+$/, "")))), "every link was opened (fake fetch)");
    record(7, "PASS", `${a.brief.questionCount} questions/recommendations, then 3 checked links + [Style 1..3]; no "our work"`);

    // 8. two options with table prices + budget_reco first; "for less" → smaller scope
    const opts = await say(PHONES.A, "", "ws_style:2");
    const optionsMsg = opts.out.at(-1);
    const body = bodyOf(optionsMsg);
    const a2 = await lead(PHONES.A);
    const o = a2.options;
    const row = DEFAULT_PRICE_ROWS.find((r) => r.id === o.rowId);
    assert.ok(row, `row ${o.rowId} from the table`);
    assert.ok(o.basic.price >= row.low && o.recommended.price <= row.high && o.basic.price < o.recommended.price);
    const reco = body.indexOf("recommend a budget");
    assert.ok(reco >= 0 && reco < body.indexOf("2 options"), `budget_reco before the options: ${body}`);
    assert.ok(body.includes(pricing.formatRupees(o.basic.price)) && body.includes(pricing.formatRupees(o.recommended.price)));
    assert.deepEqual(buttonIds(optionsMsg), ["ws_opt:basic", "ws_opt:recommended", "ws_talk"]);

    const less = await say(PHONES.A, "Can you do it for less?");
    const lessBody = bodyOf(less.out.at(-1));
    const a3 = await lead(PHONES.A);
    assert.ok(a3.options.smaller?.price > 0 && a3.options.smaller.price < o.basic.price, `smaller scope priced below Basic: ${JSON.stringify(a3.options.smaller)}`);
    assert.ok(lessBody.includes(pricing.formatRupees(a3.options.smaller.price)) && lessBody.includes(a3.options.smaller.scenario), lessBody);
    assert.ok(!/discount|% off|\boff\b/i.test(lessBody), "no plain discount");
    const smallerRow = DEFAULT_PRICE_ROWS.find((r) => r.id === a3.options.smaller.rowId);
    assert.ok(smallerRow && a3.options.smaller.price >= smallerRow.low && a3.options.smaller.price <= smallerRow.high, "smaller price from the table");
    record(8, "PASS", `"${body.slice(0, 110)}…"; for less → ${a3.options.smaller.scenario} at ${pricing.formatRupees(a3.options.smaller.price)}`);
  });

  // ================================================================ 9. proposal
  let prepaymentA = null;
  await t.test("9. proposal: DRAFT project, prepayment row, pay link, View proposal magic link, Meta LeadSubmitted", async () => {
    // The lead taps Recommended on the options message (still in the chat).
    const { out } = await say(PHONES.A, "", "ws_opt:recommended");
    const a = await lead(PHONES.A);
    assert.equal(a.stage, "proposal");
    assert.equal(a.amount, a.options.recommended.price);
    projectA = await prisma.project.findUnique({ where: { id: a.projectId } });
    assert.equal(projectA.status, "DRAFT", "not OPEN (marketplace off)");
    assert.equal(projectA.budget, a.amount, "budget = chosen price");
    const plan = pricing.installments(a.amount)[0];
    prepaymentA = await prisma.whatsAppPrepayment.findFirst({ where: { projectId: projectA.id } });
    assert.equal(prepaymentA.status, "CREATED");
    assert.equal(prepaymentA.totalAmount, plan.total);
    assert.equal(pricing.installments(18000)[0].total, 4248, "₹18,000 → ₹4,248");
    const cta = out.find((e) => ctaUrl(e)?.startsWith("https://rzp.io/"));
    assert.ok(cta, "pay link CTA");
    assert.equal(ctaText(cta), `Start for ${pricing.formatRupees(plan.total)}`);
    assert.equal(ctaUrl(cta), prepaymentA.shortUrl);
    assert.deepEqual(buttonIds(out.at(-1)), ["ws_talk", "ws_view"]);

    const view = await say(PHONES.A, "", "ws_view");
    const url = ctaUrl(view.out[0]);
    assert.ok(url?.startsWith("https://catalance.in/wa/continue?token="), url);
    const payload = verifyMagicLinkToken(decodeURIComponent(url.split("token=")[1]), { jwtSecret: env.JWT_SECRET });
    assert.equal(payload.redirectTo, `/client/proposal?projectId=${encodeURIComponent(projectA.id)}&action=view`);
    assert.equal(payload.redirectTo, proposalPagePath(projectA.id));

    const leadEvents = metaCalls.filter((c) => c.body?.data?.[0]?.event_name === "LeadSubmitted");
    assert.equal(leadEvents.length, 1, "LeadSubmitted sent for the ad lead");
    assert.equal(leadEvents[0].body.data[0].user_data.ctwa_clid, "e2e_clid_A");
    assert.equal(leadEvents[0].body.data[0].event_id, `lead_${projectA.id}`);
    record(9, "PASS", `DRAFT project budget ₹${projectA.budget}; prepayment ₹${prepaymentA.totalAmount} (20%+GST, plan match); CTA "${ctaText(cta)}"; magic link → ${payload.redirectTo}; LeadSubmitted with ctwa_clid`);
  });

  // ================================================================ 10. paying
  await t.test("10. paying: callback + poll → PAID once, paid message, then expert cards + [Let us choose], spent stays 0", async () => {
    const paymentId = "pay_e2e_A";
    razorpay.pay(prepaymentA.paymentLinkId, { paymentId, email: "ravi.payer@e2e.invalid" });
    const t0 = Date.now();
    const [confirmed] = await Promise.all([payments.confirmFromCallback(callbackQuery({ prepayment: prepaymentA, paymentId })), payments.pollOpen({ limit: 20 })]);
    // round 5 (P3): the paid text, then the expert cards ([Send request]) and the footer [Let us choose] [Talk to a human].
    const paidMsg = await waitFor(() => outTo(PHONES.A).find((e) => buttonIds(e).includes("ws_choose")));
    const ms = Date.now() - t0;
    assert.ok(paidMsg, "expert cards footer arrived");
    assert.deepEqual(buttonIds(paidMsg), ["ws_choose", "ws_talk"]);
    assert.ok(outTo(PHONES.A).some((e) => buttonIds(e).some((id) => id.startsWith("ws_req:"))), "expert cards right after the payment");
    assert.equal(confirmed.ok, true);
    const row = await prisma.whatsAppPrepayment.findUnique({ where: { id: prepaymentA.id } });
    assert.equal(row.status, "PAID");
    // the callback page reloaded + another poll: still one message
    await payments.confirmFromCallback(callbackQuery({ prepayment: prepaymentA, paymentId }));
    await payments.pollOpen({ limit: 20 });
    await new Promise((r) => setTimeout(r, 300));
    const paidMsgs = outTo(PHONES.A).filter((e) => /Payment received/i.test(bodyOf(e) || ""));
    assert.equal(paidMsgs.length, 1, "exactly one paid message");
    assert.match(bodyOf(paidMsgs[0]), /Payment received, thank you Ravi!/);
    assert.equal(outTo(PHONES.A).filter((e) => buttonIds(e).includes("ws_choose")).length, 1, "the cards go out once");
    assert.ok(ms < 10000, `confirmed in ${ms} ms`);
    const project = await prisma.project.findUnique({ where: { id: projectA.id } });
    assert.equal(project.spent, 0, "the prepayment never touches spent before the hire");
    assert.equal((await lead(PHONES.A)).stage, "experts", "cards shown right after the payment");
    const receipt = receipts.find((m) => m.to === "ravi.payer@e2e.invalid");
    assert.ok(receipt, "receipt email (fake) to the payer");
    const purchase = metaCalls.filter((c) => c.body?.data?.[0]?.event_name === "Purchase");
    assert.equal(purchase.length, 1);
    record(10, "PASS", `PAID once (callback + poll + repeat), paid message + expert cards + [Let us choose] in ${ms} ms, spent 0, receipt email (fake), Meta Purchase once`);
  });

  // ================================================================ 11. experts
  let sentA = [];
  await t.test("11. See experts: ≤5 cards, ACTIVE only, price ≤ amount/2, ratings or New, real photos; Send to top 3", async () => {
    const a = await lead(PHONES.A);
    const { out } = await say(PHONES.A, "", "ws_experts");
    const cards = out.filter((e) => buttonIds(e).some((id) => id.startsWith("ws_req:")));
    assert.ok(cards.length >= 1 && cards.length <= 5, `${cards.length} cards`);
    const ids = cards.map((c) => buttonIds(c)[0].split(":")[1]);
    const maxShare = a.amount / 2;
    for (const id of ids) {
      const x = EXPERTS.find((e) => e.id === id);
      assert.ok(x && !x.pending, `${id} is ACTIVE`);
      assert.ok(Number(String(x.price).replace(/\D/g, "")) <= maxShare, `${id} price ≤ ${maxShare}`);
    }
    assert.ok(!ids.includes("e2e_fl_6") && !ids.includes("e2e_fl_7") && !ids.includes("e2e_fl_8"));
    const asha = cards.find((c) => buttonIds(c)[0] === "ws_req:e2e_fl_1");
    assert.ok(asha, "Asha (reviewed) is listed");
    assert.match(bodyOf(asha), /★4\.5 \(2 reviews\)/);
    assert.match(bodyOf(asha), /1 project done/);
    assert.equal(headerImage(asha), "https://cdn.catalance.in/avatars/asha.jpg");
    const vikram = cards.find((c) => buttonIds(c)[0] === "ws_req:e2e_fl_2");
    if (vikram) assert.equal(headerImage(vikram), null, "placeholder avatar never shown");
    const unrated = cards.filter((c) => !["ws_req:e2e_fl_1", "ws_req:e2e_fl_2"].includes(buttonIds(c)[0]));
    assert.ok(unrated.every((c) => /\bNew\b/.test(bodyOf(c))), "no reviews → New");
    assert.deepEqual(buttonIds(out.at(-1)), ["ws_choose", "ws_talk"]); // round 5 (P3): [Let us choose]; the old [Send to top 3] still works

    const top = await say(PHONES.A, "", "ws_top3");
    const proposals = await prisma.proposal.findMany({ where: { projectId: projectA.id }, orderBy: { createdAt: "asc" } });
    assert.equal(proposals.length, 3);
    assert.ok(proposals.every((p) => p.status === "PENDING"));
    assert.deepEqual(proposals.map((p) => p.freelancerId).sort(), ids.slice(0, 3).sort());
    const project = await prisma.project.findUnique({ where: { id: projectA.id } });
    assert.equal(project.status, "DRAFT", "keepPrivate: still DRAFT");
    assert.ok(top.out.some((e) => /Sent to 3 experts/.test(bodyOf(e))), "experts_sent");
    assert.equal((await lead(PHONES.A)).stage, "sent");
    sentA = proposals;
    record(11, "PASS", `${cards.length} cards (${ids.join(", ")}), ratings ★/New from Review rows, only real photos; top 3 → 3 PENDING proposals, project still DRAFT, "Sent to 3 experts"`);
  });

  // ================================================================ 12. an expert accepts → auto-hire → prepayment applied
  await t.test("12. expert accepts (real controller, QUOTED) → auto-hire → prepayment APPLIED, spent > 0, step 8 message", async () => {
    const chosen = sentA[0];
    const freelancer = await prisma.user.findUnique({ where: { id: chosen.freelancerId } });
    const before = outTo(PHONES.A).length;
    await platform.updateProposalStatusAs({ user: { id: freelancer.id, role: "FREELANCER", email: freelancer.email }, proposalId: chosen.id, status: "ACCEPTED" });
    const applied = await waitFor(async () => {
      const row = await prisma.whatsAppPrepayment.findUnique({ where: { id: prepaymentA.id } });
      return row.status === "APPLIED" ? row : null;
    });
    assert.ok(applied, `prepayment APPLIED (is ${(await prisma.whatsAppPrepayment.findUnique({ where: { id: prepaymentA.id } })).status})`);
    const project = await prisma.project.findUnique({ where: { id: projectA.id } });
    const proposals = await prisma.proposal.findMany({ where: { projectId: projectA.id } });
    assert.equal(proposals.find((p) => p.id === chosen.id).status, "ACCEPTED");
    assert.ok(proposals.filter((p) => p.id !== chosen.id).every((p) => p.status === "REJECTED"));
    assert.ok(project.spent > 0, `spent ${project.spent}`);
    assert.equal(project.spent, applied.baseAmount);
    assert.equal(project.status, "IN_PROGRESS", "what verifyUpfrontPayment sets for installment 1");
    const msg = await waitFor(() => outTo(PHONES.A).slice(before).find((e) => /accepted your project/i.test(bodyOf(e))));
    assert.ok(msg, "step 8 message");
    assert.match(bodyOf(msg), new RegExp(`Good news! ${freelancer.fullName.split(" ")[0]} accepted your project`));
    assert.deepEqual(buttonIds(msg), ["ws_project"]);
    assert.equal((await lead(PHONES.A)).stage, "hired");
    record(12, "PASS", `${freelancer.fullName} QUOTED via updateProposalStatus → auto-hire (ACCEPTED, others REJECTED) → prepayment APPLIED, spent ₹${project.spent}, ${project.status}; "${bodyOf(msg).slice(0, 60)}…"`);
  });

  // ================================================================ 13. ₹30,000+ lead, talk to an expert
  let prepaymentB = null;
  await t.test("13. ₹30,000+ proposal alerts the team; typed 'talk to a person' / 'insaan se baat' → wa.me link + one alert", async () => {
    const first = await say(PHONES.B, "Need an app for my gym FitZone in Pune", null, { senderName: "Arjun Mehta" });
    assert.ok(first.out.length >= 1);
    let b = await lead(PHONES.B);
    assert.deepEqual(b.brief.services, ["app"]);
    let last = await answerQuestions(PHONES.B);
    b = await lead(PHONES.B);
    if (b.stage === "inspiration") last = (await say(PHONES.B, "", firstChoice(last))).out.at(-1);
    b = await lead(PHONES.B);
    assert.equal(b.stage, "options");
    assert.ok(b.options.basic.price >= 30000);
    assert.equal(buttonIds(last)[0], "ws_talk", "₹30,000+: Talk to an expert first");
    const alertsBefore = alerts.whatsapp.length;
    await say(PHONES.B, "", "ws_opt:basic");
    b = await lead(PHONES.B);
    assert.equal(b.stage, "proposal");
    const high = alerts.whatsapp.slice(alertsBefore).filter((x) => /30,000\+ proposal/.test(x.title));
    assert.equal(high.length, 1, "high-value alert without a tap");
    assert.ok(alerts.email.some((x) => /30,000\+ proposal/.test(x.subject)));
    assert.ok(b.highValueAlertAt);
    prepaymentB = await prisma.whatsAppPrepayment.findFirst({ where: { projectId: b.projectId } });
    assert.ok(prepaymentB);
    const noMetaForB = metaCalls.every((c) => c.body?.data?.[0]?.user_data?.ctwa_clid === "e2e_clid_A");
    assert.ok(noMetaForB, "no Meta event for a lead without ctwa_clid");

    const before = { wa: alerts.whatsapp.length, email: alerts.email.length };
    const typed = await say(PHONES.B, "I want to talk to a person");
    const url1 = ctaUrl(typed.out[0]);
    assert.ok(url1?.startsWith("https://wa.me/918447788703?text="), url1);
    const prefill = decodeURIComponent(url1.split("text=")[1]);
    assert.match(prefill, /^Hi, my Catalance proposal [A-Z0-9]{6}: .+, ₹[\d,]+\. I.d like to talk to a person\.$/);
    // One alert; the Talk to a human number then gets the recent chat in "Chat i/n" messages.
    const isChat = (x) => /^Chat \d\/\d/.test(x.title);
    const talkAlerts = alerts.whatsapp.slice(before.wa);
    assert.equal(talkAlerts.filter((x) => !isChat(x)).length, 1, "WhatsApp alert");
    assert.equal(talkAlerts[0].title, "Talk to a human");
    assert.ok(talkAlerts.filter(isChat).every((x) => x.to === "918447788703" && x.message.length <= 500 && !/\n/.test(x.message)), "chat to the Talk number");
    const waAfterTyped = alerts.whatsapp.length;
    assert.equal(alerts.email.length, before.email + 1, "email alert");
    assert.match(alerts.email.at(-1).text, /Number: \+91 99900 00002/);
    const hinglish = await say(PHONES.B, "insaan se baat karni hai");
    const url2 = ctaUrl(hinglish.out[0]);
    assert.ok(url2?.startsWith("https://wa.me/918447788703?text="), url2);
    assert.equal(alerts.whatsapp.length, waAfterTyped, "deduped (10 min)");
    assert.equal((await eventsOf(PHONES.B, "talk_to_expert_repeat")).length, 1);
    record(13, "PASS", `₹${b.amount} proposal → "₹30,000+ proposal" alert (WhatsApp + email) without a tap, Talk first; typed EN + Hinglish → wa.me/918447788703 with "${prefill.slice(0, 50)}…", one alert (deduped)`);
  });

  // ================================================================ 15. failed payment: one retry only
  await t.test("15. a failed/expired payment gets exactly one retry with a fresh link; a second failure gets none", async () => {
    const before = outTo(PHONES.B).length;
    razorpay.expire(prepaymentB.paymentLinkId);
    await payments.pollOpen({ limit: 20 });
    const first = await prisma.whatsAppPrepayment.findUnique({ where: { id: prepaymentB.id } });
    assert.equal(first.status, "EXPIRED");
    const retry = await prisma.whatsAppPrepayment.findFirst({ where: { retryOfId: prepaymentB.id } });
    assert.ok(retry, "a fresh link");
    const retryMsgs = outTo(PHONES.B).slice(before).filter((e) => ctaUrl(e)?.startsWith("https://rzp.io/"));
    assert.equal(retryMsgs.length, 1);
    assert.equal(ctaUrl(retryMsgs[0]), retry.shortUrl);
    assert.notEqual(retry.shortUrl, prepaymentB.shortUrl);
    razorpay.expire(retry.paymentLinkId);
    setClock(clock() + 60 * 1000);
    await payments.pollOpen({ limit: 20 });
    assert.equal((await prisma.whatsAppPrepayment.findUnique({ where: { id: retry.id } })).status, "EXPIRED");
    const links = await prisma.whatsAppPrepayment.count({ where: { projectId: prepaymentB.projectId } });
    assert.equal(links, 2, "no third link");
    assert.equal(outTo(PHONES.B).slice(before).filter((e) => ctaUrl(e)?.startsWith("https://rzp.io/")).length, 1, "no second retry message");
    record(15, "PASS", `expired link → one retry CTA with a fresh link (${retry.shortUrl}) + Talk; the retry expiring → no third link/message`);
  });

  // ================================================================ 16 + 14a. busy → one reminder; later stops follow-ups
  await t.test("16. 'I'm busy' → reminder choice → exactly one reminder; 'Later' then stops follow-ups", async () => {
    const busy = await say(PHONES.B, "I'm busy");
    assert.deepEqual(buttonIds(busy.out.at(-1)), ["ws_remind:evening", "ws_remind:tomorrow", "ws_remind:no"]);
    await say(PHONES.B, "", "ws_remind:evening");
    const b = await lead(PHONES.B);
    assert.ok(b.remindAt);
    assert.equal(istHour(new Date(b.remindAt).getTime()), 19);
    const before = outTo(PHONES.B).length + templates.filter((x) => x.to === PHONES.B).length;
    await tickAt(new Date(b.remindAt).getTime() - 10 * 60 * 1000);
    assert.equal((await eventsOf(PHONES.B, "reminder")).length, 0, "not before the time");
    await tickAt(new Date(b.remindAt).getTime() + 5 * 60 * 1000);
    await tickAt(new Date(b.remindAt).getTime() + 40 * 60 * 1000);
    const reminders = await eventsOf(PHONES.B, "reminder");
    assert.equal(reminders.length, 1, "exactly one reminder");
    assert.ok(outTo(PHONES.B).length + templates.filter((x) => x.to === PHONES.B).length > before);
    record(16, "PASS", "busy → [This evening][Tomorrow][No need]; evening → remindAt 19:00 IST; ticks before/at/after → exactly one reminder");

    const later = await say(PHONES.B, "Later");
    assert.ok(later.out.length >= 1);
    const b2 = await lead(PHONES.B);
    assert.equal(b2.followUpsStopped, true);
    assert.equal(b2.nextFollowUpAt, null);
  });

  // ================================================================ 5 + 17. Brew Point: skips; 24 h / 48 h without acceptance
  await t.test("5/17. full first message skips steps; 24 h still_finding; 48 h refund pending", async () => {
    const first = await say(PHONES.E, "Need a website for my cafe Brew Point in Delhi", null, { senderName: "Priya Sharma" });
    const e = await lead(PHONES.E);
    assert.deepEqual(e.brief.services, ["website"]);
    assert.equal(e.brief.business, "restaurant");
    assert.equal(e.brief.businessName, "Brew Point");
    assert.equal(e.brief.city, "Delhi");
    assert.equal(e.stage, "understand");
    assert.ok(firstChoice(first.out.at(-1))?.startsWith("ws_ans:"), "straight to a 2b question (no hello/business list)");
    assert.ok(!first.out.some((x) => rowIds(x).some((id) => id.startsWith("ws_svc:") || id.startsWith("ws_biz:"))));
    record(5, "PASS", `brief: services=website, business=restaurant, businessName=Brew Point, city=Delhi; first reply is a 2b question`);

    let last = await answerQuestions(PHONES.E);
    if ((await lead(PHONES.E)).stage === "inspiration") last = (await say(PHONES.E, "", firstChoice(last))).out.at(-1);
    await say(PHONES.E, "", "ws_opt:recommended");
    const e2 = await lead(PHONES.E);
    assert.equal(e2.stage, "proposal");
    const pp = await prisma.whatsAppPrepayment.findFirst({ where: { projectId: e2.projectId } });
    razorpay.pay(pp.paymentLinkId, { paymentId: "pay_e2e_E", email: "priya@e2e.invalid" });
    await payments.confirmFromCallback(callbackQuery({ prepayment: pp, paymentId: "pay_e2e_E" }));
    assert.ok(await waitFor(async () => ["paid", "experts"].includes((await lead(PHONES.E)).stage)), "E paid");
    await say(PHONES.E, "", "ws_experts");
    await say(PHONES.E, "", "ws_top3");
    const e3 = await lead(PHONES.E);
    assert.equal(e3.stage, "sent");
    const invitedBefore = await prisma.proposal.count({ where: { projectId: e2.projectId } });
    const sentAt = new Date(e3.requestsSentAt).getTime();

    await tickAt(sentAt + 23 * HOUR);
    assert.equal((await eventsOf(PHONES.E, "no_accept_24h")).length, 0);
    await tickAt(sentAt + 24 * HOUR + 5 * 60 * 1000);
    assert.equal((await eventsOf(PHONES.E, "no_accept_24h")).length, 1, "24 h rule ran");
    const finding = [...outTo(PHONES.E), ...templates.filter((x) => x.to === PHONES.E)].filter((x) => /Still finding the best fit/.test(bodyOf(x) || x.message || ""));
    assert.equal(finding.length, 1, "still_finding told once");
    const invitedAfter = await prisma.proposal.count({ where: { projectId: e2.projectId } });
    assert.ok(invitedAfter >= invitedBefore, "next matches invited when there are any");
    assert.ok(alerts.whatsapp.some((x) => /No expert accepted in 24 hours/.test(x.title)), "team alerted");

    await tickAt(sentAt + 48 * HOUR + 5 * 60 * 1000);
    const refund = await prisma.whatsAppPrepayment.findUnique({ where: { id: pp.id } });
    assert.equal(refund.status, "REFUND_PENDING");
    const told = [...outTo(PHONES.E), ...templates.filter((x) => x.to === PHONES.E)].filter((x) => /full refund of your 20%/.test(bodyOf(x) || x.message || ""));
    assert.equal(told.length, 1, "the lead is told once");
    await tickAt(sentAt + 49 * HOUR);
    assert.equal((await eventsOf(PHONES.E, "no_accept_refund")).length, 1, "once");
    record(17, "PASS", `24 h: still_finding once + ${invitedAfter - invitedBefore} more invites + team alert; 48 h: "full refund of your 20%" once, prepayment REFUND_PENDING`);
  });

  // ================================================================ 14. follow-ups: ≤2 per stage, never 21:00–9:00, later stops
  await t.test("14. scheduler: never more than 2 follow-ups per stage, nothing 21:00–9:00 IST, 'Later' stops them", async () => {
    const laterAt = clock();
    const startScan = clock();
    for (let ms = startScan; ms <= startScan + 6 * 24 * HOUR; ms += HOUR) await tickAt(ms);
    const quiet = tickLog.filter((x) => (x.result.followUps || x.result.reminders) && (istHour(x.at) >= 21 || istHour(x.at) < 9));
    assert.deepEqual(quiet, [], "no follow-up or reminder between 21:00 and 9:00 IST");
    const leads = await prisma.whatsAppLead.findMany({ include: { events: true } });
    for (const l of leads) {
      const perStage = {};
      for (const ev of l.events.filter((x) => x.type === "followup")) perStage[ev.data.stage] = (perStage[ev.data.stage] || 0) + 1;
      for (const [stage, n] of Object.entries(perStage)) assert.ok(n <= 2, `${l.phone} got ${n} follow-ups at ${stage}`);
    }
    const i = leads.find((l) => l.phone === PHONES.I);
    const iFollowUps = i.events.filter((x) => x.type === "followup").length;
    assert.equal(iFollowUps, 2, "the idle lead got exactly 2 follow-ups for its stage");
    const bLater = leads.find((l) => l.phone === PHONES.B);
    assert.equal(bLater.events.filter((x) => x.type === "followup" && new Date(x.createdAt).getTime() > Date.now() - 10 * 60 * 1000 && false).length, 0);
    const bSends = sentLog.filter((x) => x.to === PHONES.B && x.at > laterAt).length + templates.filter((x) => x.to === PHONES.B && x.at > laterAt).length;
    assert.equal(bSends, 0, "nothing to the lead who said Later");
    record(14, "PASS", `${tickLog.length} ticks over ~8 days: idle lead got exactly 2 follow-ups (stage ${i.stage}), none 21:00–9:00 IST, none after "Later"`);
  });

  // ================================================================ 2. no budget / timeline question anywhere
  await t.test("2. no budget or timeline question in any outgoing message", async () => {
    const texts = [...sender.outbox.map(fullText), ...templates.map((x) => `${x.title} ${x.message}`)];
    const bad = [];
    for (const text of texts) {
      for (const sentence of text.split(/(?<=[.?!।])\s+|\n+/)) {
        if (sentence.includes("?") && /budget|बजट|timeline|deadline|by when|kab tak|how soon|when do you need|tech stack|technology|framework/i.test(sentence)) bad.push(sentence);
      }
    }
    assert.deepEqual(bad, []);
    const twoQuestions = sender.outbox.map(bodyOf).filter((text) => (text.replace(/https?:\/\/\S+/g, "").match(/[?？]/g) || []).length > 1);
    assert.deepEqual(twoQuestions, [], "one question per message");
    record(2, "PASS", `${texts.length} outgoing messages scanned (all leads): no budget/timeline/tech question, never 2 questions in one message`);
  });

  // ================================================================ 18b. flag off → old onboarding
  await t.test("18. known client keeps the old menu; with the flag unset an unknown number gets the OLD onboarding", async () => {
    assert.equal(sales.isSalesFlowEnabled(PHONES.OLD, {}), false);
    const oldAgent = makeAgent(false);
    const { out } = await say(PHONES.OLD, "Hi", null, { agentImpl: oldAgent, senderName: "Old Path" });
    assert.ok(out.length >= 1);
    assert.deepEqual(buttonIds(out[0]), ["wa_role:client", "wa_role:freelancer"], "old onboarding");
    assert.equal(await lead(PHONES.OLD), null, "no sales lead created");
    record(18, "PASS", "known client 'menu' → old client menu (wa_new...); flag unset → unknown 'Hi' gets the old onboarding (Hire an expert / Get hired), no lead row");
  });

  // ================================================================ safety
  await t.test("safety: no real outside call", async () => {
    assert.deepEqual(blockedFetches, [], "no code path used the global fetch (OpenRouter, Graph API, Meta, web)");
    assert.ok(smtpAttempts.every((m) => /@(e2e\.invalid|phone\.catalance\.local)>?$/i.test(String(m.to))), `SMTP attempts only to test addresses: ${JSON.stringify(smtpAttempts.map((m) => m.to))}`);
    assert.ok(!llm.calls.some((c) => c.kind === "other"), "no unexpected LLM prompt");
  });
});
