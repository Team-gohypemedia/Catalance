// WhatsApp sales flow: switch, wiring of parts A–E, and the background jobs (Part F).
//
// Everything here is lazy and defensive: with WHATSAPP_SALES_FLOW_ENABLED unset nothing is imported
// and nothing runs; a missing or broken part never crashes the boot or the agent (it is logged and
// the agent keeps its old behaviour).

import { ENV } from "./constants.js";

const RETRY_AFTER_MS = 60 * 1000;
const TICK_MS = 5 * 60 * 1000; // follow-ups, reminders, no-accept checks
const POLL_MS = 20 * 1000; // open pay links (D throttles per link itself)

const lastTenDigits = (value) => String(value || "").replace(/\D/g, "").slice(-10);

export const parseSalesAllowlist = (raw = "") =>
  String(raw || "")
    .split(/[,;\n]+/)
    .map((entry) => lastTenDigits(entry))
    .filter((entry) => entry.length === 10);

/** The master switch only (no phone check). */
export const isSalesFlowSwitchOn = (source = process.env) => String(source?.[ENV.ENABLED] || "").trim().toLowerCase() === "true";

/** WHATSAPP_SALES_FLOW_ENABLED=true and (no WHATSAPP_SALES_FLOW_ALLOWLIST, or the phone is on it: last 10 digits). */
export const isSalesFlowEnabled = (phone, source = process.env) => {
  if (!isSalesFlowSwitchOn(source)) return false;
  const allowlist = parseSalesAllowlist(source?.[ENV.ALLOWLIST]);
  if (!allowlist.length) return true;
  const sender = lastTenDigits(phone);
  return sender.length === 10 && allowlist.includes(sender);
};

/** For GET /status: { enabled, allowlistSize } (no secrets). */
export const salesFlowStatus = (source = process.env) => ({
  enabled: isSalesFlowSwitchOn(source),
  allowlistSize: parseSalesAllowlist(source?.[ENV.ALLOWLIST]).length,
});

// ------------------------------------------------------------------ parts
// name → path. Required parts: without them the sales flow stays off (old agent behaviour).
const PART_PATHS = Object.freeze({
  leadStore: "./lead-store.js",
  settings: "./settings.js",
  pricing: "./pricing.js",
  answers: "./answers.js",
  language: "./language.js",
  validate: "./validate.js",
  understand: "./understand.js",
  planner: "./planner.js",
  checker: "./checker.js",
  responder: "./responder.js",
  inspiration: "./inspiration.js",
  payments: "./payments.js",
  metaEvents: "./meta-events.js",
  experts: "./experts.js",
  handoff: "./handoff.js",
  acceptance: "./acceptance.js",
  followups: "./followups.js",
  flow: "./sales-flow.js",
});
export const REQUIRED_PARTS = Object.freeze(["leadStore", "settings", "pricing", "understand", "planner", "checker", "flow"]);

const defaultImporter = (name) => import(PART_PATHS[name]);

// round 4 (C2): the AI PM's start at payment (idempotent: the AI PM's own payment hook may have started it
// already), then the end of that run (its welcome + document request). Off when the AI PM is off.
const waitForAiPmIntroDefault = async ({ projectId }) => {
  const aiPm = await import("../../ai-pm/index.js");
  if (!aiPm.isAiPmEnabled()) return { skipped: "ai_pm_off" };
  const engine = aiPm.getAiPm();
  if (typeof engine?.startAtPayment !== "function") return { skipped: "no_engine" };
  const result = await engine.startAtPayment(String(projectId), { source: "whatsapp", installment: 1 });
  if (typeof engine.whenIdle === "function") await engine.whenIdle(String(projectId));
  return result;
};

// Hot-path timeouts (ms): understand/planner/responder LLM calls, the judge, and B's guard loop.
export const HOT = Object.freeze({ llmTimeoutMs: 4000, judgeTimeoutMs: 2500, guardBudgetMs: 6000, guardAttemptMs: 4000 });

/** The checker with guard() capped to the hot-path budget (B's modules call guard with their own, longer, defaults). */
export const withGuardBudget = (checker) => ({
  ...checker,
  guard: (options = {}) =>
    checker.guard({
      ...options,
      timeBudgetMs: Math.min(Number(options.timeBudgetMs) || HOT.guardBudgetMs, HOT.guardBudgetMs),
      attemptTimeoutMs: Math.min(Number(options.attemptTimeoutMs) || HOT.guardAttemptMs, HOT.guardAttemptMs),
    }),
});

const loadParts = async (importer, logger) => {
  const names = Object.keys(PART_PATHS);
  const loaded = await Promise.all(
    names.map(async (name) => {
      try {
        return [name, await importer(name)];
      } catch (error) {
        logger.warn?.(`[WhatsApp Sales] part "${name}" unavailable: ${error?.message || error}`);
        return [name, null];
      }
    })
  );
  return Object.fromEntries(loaded);
};

const make = (logger, label, build) => {
  try {
    return build() || null;
  } catch (error) {
    logger.warn?.(`[WhatsApp Sales] ${label} not created: ${error?.message || error}`);
    return null;
  }
};

/**
 * The payment plan for {plan} and "20% advance" (never throws):
 *   a project → the plan it is billed by (projects/project-payment-plan.js projectPlanForWords): its
 *     own copy (Project.paymentPlan, made from its service), or the V1 plan for a project made before
 *     plans were copied; null when this server's Prisma client has no such column yet (run prisma generate);
 *   no project yet → the service's plan (Admin → Services → Payment plan), else the default for it
 *     (projects/service-plan-lookup.js resolveServicePaymentPlan).
 */
export const createPlanResolver = ({ prisma, logger = console } = {}) => async ({ projectId = null, salesKey = null, serviceName = null } = {}) => {
  if (projectId) {
    try {
      const row = await prisma.project.findUnique({ where: { id: String(projectId) }, select: { paymentPlan: true, paymentPlanVersion: true } });
      if (row) {
        // The project code's own reading (projects/project-payment-plan.js), else the plain shape.
        const plans = await import("../../projects/project-payment-plan.js").catch(() => null);
        if (typeof plans?.projectPlanForWords === "function") return plans.projectPlanForWords(row) || null;
        return row.paymentPlan && Array.isArray(row.paymentPlan.parts) ? row.paymentPlan : null;
      }
    } catch {
      return null;
    }
  }
  try {
    const lookup = await import("../../projects/service-plan-lookup.js");
    if (typeof lookup.resolveServicePaymentPlan !== "function") return null;
    return (await lookup.resolveServicePaymentPlan({ prisma, salesKey: salesKey || null, serviceName: serviceName || null })) || null;
  } catch (error) {
    logger.warn?.("[WhatsApp Sales] service payment plan unavailable:", error?.message || error);
    return null;
  }
};

/**
 * Builds the sales runtime from the parts. Returns null when a required part is missing.
 * Injectable for tests: importer(name) → module, plus prisma/platform/llm/sender/notifyTemplate.
 */
export const createSalesRuntime = async ({
  prisma = null,
  platform = null,
  llm = null,
  sender = null,
  frontendUrl = "https://catalance.in",
  jwtSecret = null,
  notifyTemplate = null,
  notifyPm = null, // round 4 (C2): ({ managerId, projectId, title, message, link }) → tells a project manager
  importer = defaultImporter,
  logger = console,
  now = () => Date.now(),
  getBotTexts = null, // (lang) → Bot Control t (sales/bot-texts.js); default with prisma: the live training
  getBotSettings = null, // () → { expertsMaxShown }; default with prisma: the live training
} = {}) => {
  const parts = await loadParts(importer, logger);
  const missing = REQUIRED_PARTS.filter((name) => !parts[name]);
  if (missing.length) {
    logger.warn?.(`[WhatsApp Sales] sales flow off: missing ${missing.join(", ")}`);
    return null;
  }

  const leadStore = make(logger, "lead store", () => parts.leadStore.createPrismaLeadStore({ prisma }));
  const settings = make(logger, "settings", () => parts.settings.getSettingsStore());
  if (!leadStore || !settings) return null;
  let flowCfg = {};
  try {
    flowCfg = (await settings.get("flow")) || {};
  } catch {
    flowCfg = {};
  }

  // Admin → WhatsApp Bot Control: the "sales.*" Messages and Settings → Experts, read from the live training
  // (brain/store.js getLiveBrain + brain/messages.js createTexts; both never throw). Tests without prisma: built in.
  let botTexts = getBotTexts;
  let botSettings = getBotSettings;
  if ((!botTexts || !botSettings) && prisma) {
    try {
      const live = (await import("./bot-texts.js")).createLiveBotReaders({ logger });
      botTexts = botTexts || live.getBotTexts;
      botSettings = botSettings || live.getBotSettings;
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] Bot Control texts not wired:", error?.message || error);
    }
  }

  // Latency (spec: replies under 5 s, typing shown when slower): short LLM timeouts on the hot path.
  const checker = make(logger, "checker", () =>
    parts.checker.createReplyChecker({ llm, settings, logger, judge: flowCfg.aiJudge !== false, model: flowCfg.judgeModel || null, judgeTimeoutMs: HOT.judgeTimeoutMs })
  );
  const hotChecker = checker ? withGuardBudget(checker) : null;
  const understander = make(logger, "understander", () => parts.understand.createUnderstander({ llm, logger, timeoutMs: HOT.llmTimeoutMs }));
  const planner = make(logger, "planner", () =>
    parts.planner.createPlanner({ llm, logger, model: flowCfg.plannerModel || null, checker: hotChecker, timeoutMs: HOT.llmTimeoutMs })
  );
  if (!checker || !understander || !planner) return null;
  const responder = make(logger, "responder", () => parts.responder?.createResponder?.({ llm, checker: hotChecker, logger, timeoutMs: HOT.llmTimeoutMs }));
  const inspiration = make(logger, "inspiration", () => parts.inspiration?.createInspirationFinder?.({ llm, settings, checker: hotChecker, logger }));
  const payments = make(logger, "payments", () => parts.payments?.getPrepaymentService?.());
  const metaEvents = make(logger, "meta events", () => parts.metaEvents?.createMetaEvents?.({ leadStore, logger }));
  const notify = make(logger, "notify", () => parts.handoff?.createRealNotify?.({ logger })) || {};
  const handoff = make(logger, "handoff", () => parts.handoff?.createHandoff?.({ settings, leadStore, notify, frontendUrl, now, logger, getBotTexts: botTexts }));
  const experts = make(logger, "experts", () => parts.experts?.createExpertFinder?.({ prisma, platform, frontendUrl, logger }));

  // sendToLead is late-bound: acceptance and the scheduler need it before the flow exists.
  let boundSendToLead = null;
  const sendToLead = (lead, messages, options) => (boundSendToLead ? boundSendToLead(lead, messages, options) : Promise.resolve({ sent: false, via: "none" }));
  const acceptance = make(logger, "acceptance", () =>
    parts.acceptance?.createAcceptanceHandler?.({ prisma, leadStore, settings, sendToLead, platform, logger, now, getBotTexts: botTexts })
  );
  // round 4 (C2): the sales scheduler tells the project manager when no expert accepted (senior's doc 3.1).
  const tellPm =
    notifyPm ||
    (prisma
      ? async ({ managerId, projectId, title, message, link }) => {
          const { sendNotificationToUser } = await import("../../../lib/notification-util.js");
          return sendNotificationToUser(managerId, { type: "project", title, message, data: { projectId, link } });
        }
      : null);
  // round 5 (P3): "Let us choose": the scheduler sends the requests itself after the AI PM Rules' hours
  // (late-bound: the flow and the takeover check exist only below).
  let boundAutoChoose = null;
  let boundTakenOver = null;
  const liveAiPmBrain = async () => (await import("../../ai-pm/brain/store.js")).getLiveAiPmBrain();
  const scheduler = make(logger, "scheduler", () =>
    parts.followups?.createSalesScheduler?.({
      prisma,
      leadStore,
      settings,
      sendToLead,
      experts,
      handoff,
      payments,
      now,
      logger,
      getBotTexts: botTexts,
      notifyPm: tellPm,
      autoChoose: (lead) => (boundAutoChoose ? boundAutoChoose(lead) : Promise.resolve({ done: false, reason: "no_flow" })),
      isTakenOver: (phone) => (boundTakenOver ? boundTakenOver(phone) : false),
      getAiPmBrain: prisma ? liveAiPmBrain : null,
    })
  );

  let outSender = sender;
  if (!outSender) {
    try {
      const { createWhatsappSender } = await import("../whatsapp-sender.js");
      outSender = createWhatsappSender({ prisma });
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] sender unavailable:", error?.message || error);
    }
  }
  const template =
    notifyTemplate ||
    (async (args) => {
      const { sendWhatsappNotification } = await import("../../../lib/whatsapp.js");
      return sendWhatsappNotification(args);
    });

  // Admin controls 15 and 16 and {plan}: the takeover check, the funnel rows and the payment plan, on this
  // prisma (tests without prisma: none of them, so nothing is recorded and no chat is taken over).
  let recordFunnelStep = null;
  let isTakenOver = null;
  if (prisma) {
    try {
      const [{ createFunnelStore }, { createTakeoverStore }] = await Promise.all([import("../funnel.js"), import("../takeover.js")]);
      const funnel = createFunnelStore({ prisma, logger });
      const takeovers = createTakeoverStore({ prisma, logger });
      recordFunnelStep = (event) => funnel.record(event);
      isTakenOver = (phone) => takeovers.isTakenOver(phone);
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] funnel / takeover not wired:", error?.message || error);
    }
  }
  const resolvePaymentPlan = prisma ? createPlanResolver({ prisma, logger }) : null;

  const deps = {
    leadStore,
    settings,
    pricing: parts.pricing,
    answers: parts.answers,
    language: parts.language,
    validate: parts.validate,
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
    notifyTemplate: template,
    frontendUrl,
    jwtSecret,
    now,
    logger,
    // The AI PM's live training: "Change rounds included in each part" (lazy, so tests never load Prisma).
    getAiPmBrain: liveAiPmBrain,
    // Bot Control texts and settings outside a turn (in a turn the flow uses turn.t).
    getBotTexts: botTexts,
    getBotSettings: botSettings,
    // startFromProposal: a DRAFT/OPEN, unpaid project gets the chosen price as its budget (as saveProposal makes it).
    patchProject: prisma?.project?.updateMany
      ? ({ projectId, data }) =>
          prisma.project.updateMany({
            where: { id: projectId, spent: 0, status: { in: ["DRAFT", "OPEN"] } },
            data: { ...(Number(data?.budget) > 0 ? { budget: Math.round(Number(data.budget)) } : {}) },
          })
      : null,
    recordFunnelStep,
    isTakenOver,
    resolvePaymentPlan,
    // round 4 (C2): after the payment the AI PM's intro + document request go before the experts. Only with
    // a real prisma and the AI PM switched on (AI_PM_ENABLED); its own Rules (startAtPayment, test projects) apply.
    waitForAiPmIntro: prisma && String(process.env.AI_PM_ENABLED || "").trim().toLowerCase() === "true" ? waitForAiPmIntroDefault : null,
  };
  const createFlow = (overrides = {}) => parts.flow.createSalesFlow({ ...deps, sender: outSender, ...overrides });
  const flow = createFlow();
  boundSendToLead = flow.sendToLead;
  boundAutoChoose = typeof flow.autoChoose === "function" ? flow.autoChoose : null; // round 5 (P3)
  boundTakenOver = isTakenOver;
  if (handoff?.alertTeam && typeof payments?.setTeamAlert === "function") {
    try {
      payments.setTeamAlert((input) => handoff.alertTeam(input));
    } catch (error) {
      logger.warn?.("[WhatsApp Sales] payments team alert not wired:", error?.message || error);
    }
  }
  return { ...deps, sender: outSender, flow, createFlow, sendToLead: flow.sendToLead };
};

// ------------------------------------------------------------------ singleton
let runtime = null;
let runtimePromise = null;
let lastFailureAt = 0;

const defaultRuntimeInput = async () => {
  const [{ prisma }, platform, { createLlmClient }, { resolveFrontendUrl }] = await Promise.all([
    import("../../../lib/prisma.js"),
    import("../platform.js"),
    import("../llm.js"),
    import("../config.js"),
  ]);
  return { prisma, platform, llm: createLlmClient({ featureKey: "whatsapp_sales_bot" }), frontendUrl: resolveFrontendUrl(), jwtSecret: platform.getJwtSecret() };
};

/** The shared runtime (created once; a failed build is retried after a minute). Never throws. */
export const loadSalesRuntime = async (input = null, { source = process.env, logger = console } = {}) => {
  if (!isSalesFlowSwitchOn(source)) return null;
  if (runtime) return runtime;
  if (runtimePromise) return runtimePromise;
  if (lastFailureAt && Date.now() - lastFailureAt < RETRY_AFTER_MS) return null;
  runtimePromise = (async () => {
    try {
      const base = input?.prisma && input?.platform ? input : { ...(await defaultRuntimeInput()), ...(input || {}) };
      const built = await createSalesRuntime({ logger, ...base });
      if (!built) lastFailureAt = Date.now();
      runtime = built;
      return built;
    } catch (error) {
      logger.error?.("[WhatsApp Sales] runtime failed:", error?.message || error);
      lastFailureAt = Date.now();
      return null;
    } finally {
      runtimePromise = null;
    }
  })();
  return runtimePromise;
};

/** Sync access for other parts (payments' team alert, admin): the runtime once built, else null. */
export const getSalesRuntime = () => runtime;

/**
 * The flow for one agent turn (sender = the agent's sender, so dry runs and typing indicators use it).
 * null when the switch is off or the parts are not ready (the agent then behaves as before).
 */
export const buildSalesFlow = async ({ prisma = null, platform = null, sender = null, llm = null, frontendUrl, jwtSecret, store = null, source = process.env, logger = console } = {}) => {
  void store;
  if (!isSalesFlowSwitchOn(source)) return null;
  try {
    const input = prisma && platform ? { prisma, platform, llm, frontendUrl, jwtSecret } : null;
    const shared = await loadSalesRuntime(input, { source, logger });
    if (!shared) return null;
    return sender ? shared.createFlow({ sender }) : shared.flow;
  } catch (error) {
    logger.warn?.("[WhatsApp Sales] flow unavailable:", error?.message || error);
    return null;
  }
};

// ------------------------------------------------------------------ background jobs
const scheduler = { started: false, starting: null, timers: [], unsubscribe: [], hookNames: [], retries: 0, retryTimer: null, clear: null };

const unrefTimer = (timer) => {
  if (timer && typeof timer.unref === "function") timer.unref();
  return timer;
};

/**
 * Registers the proposal-event hooks (E acceptance, D prepayment), wires payments.onPaid/onFailed to
 * the flow and starts the intervals (scheduler.tick every 5 min, payments.pollOpen every 20 s, no
 * overlap). Idempotent; a no-op with the switch off; never throws.
 */
export const startSalesScheduler = async ({
  source = process.env,
  runtime: given = null,
  registerHook = null,
  unregisterHook = null,
  timers = { setInterval, clearInterval, setTimeout, clearTimeout },
  logger = console,
} = {}) => {
  if (!isSalesFlowSwitchOn(source)) return { started: false, reason: "off" };
  if (scheduler.started) return { started: true, already: true };
  if (scheduler.starting) return scheduler.starting;
  scheduler.starting = (async () => {
    try {
      const rt = given || (await loadSalesRuntime(null, { source, logger }));
      if (!rt) {
        if (scheduler.retries < 5) {
          scheduler.retries += 1;
          scheduler.retryTimer = unrefTimer(
            timers.setTimeout(() => {
              scheduler.retryTimer = null;
              startSalesScheduler({ source, registerHook, unregisterHook, timers, logger }).catch(() => null);
            }, RETRY_AFTER_MS + 1000)
          );
        }
        return { started: false, reason: "runtime_unavailable" };
      }

      let register = registerHook;
      let unregister = unregisterHook;
      if (!register) {
        try {
          const events = await import("../../../services/proposal-events.service.js");
          register = events.registerProposalEventHook;
          unregister = unregister || events.unregisterProposalEventHook;
        } catch (error) {
          logger.warn?.("[WhatsApp Sales] proposal events unavailable:", error?.message || error);
        }
      }
      const hooks = [
        ["whatsapp-sales-acceptance", rt.acceptance?.onProposalEvent],
        ["whatsapp-sales-prepayment", rt.payments?.onProposalEvent],
      ];
      for (const [name, fn] of hooks) {
        if (typeof register !== "function" || typeof fn !== "function") continue;
        try {
          register(name, (event) => fn(event));
          scheduler.hookNames.push(name);
        } catch (error) {
          logger.warn?.(`[WhatsApp Sales] hook ${name} not registered:`, error?.message || error);
        }
      }

      const subscribe = (method, handler) => {
        if (typeof rt.payments?.[method] !== "function") return;
        try {
          const off = rt.payments[method]((event) =>
            Promise.resolve()
              .then(() => handler(event))
              .catch((error) => logger.error?.(`[WhatsApp Sales] ${method} handler failed:`, error?.message || error))
          );
          if (typeof off === "function") scheduler.unsubscribe.push(off);
        } catch (error) {
          logger.warn?.(`[WhatsApp Sales] payments.${method} not wired:`, error?.message || error);
        }
      };
      subscribe("onPaid", (event) => rt.flow.onPaid(event));
      subscribe("onFailed", (event) => rt.flow.onFailed(event));

      const every = (ms, label, job) => {
        if (typeof job !== "function") return;
        let running = false;
        const timer = timers.setInterval(async () => {
          if (running) return;
          running = true;
          try {
            await job();
          } catch (error) {
            logger.error?.(`[WhatsApp Sales] ${label} failed:`, error?.message || error);
          } finally {
            running = false;
          }
        }, ms);
        scheduler.timers.push(unrefTimer(timer));
      };
      every(TICK_MS, "scheduler tick", rt.scheduler?.tick ? () => rt.scheduler.tick() : null);
      every(POLL_MS, "pay link poll", rt.payments?.pollOpen ? () => rt.payments.pollOpen({ limit: 20 }) : null);

      scheduler.clear = (timer) => timers.clearInterval(timer);
      scheduler.unregister = unregister;
      scheduler.started = true;
      logger.info?.(`[WhatsApp Sales] scheduler started (hooks: ${scheduler.hookNames.join(", ") || "none"})`);
      return { started: true, hooks: [...scheduler.hookNames], intervals: scheduler.timers.length };
    } catch (error) {
      logger.error?.("[WhatsApp Sales] scheduler not started:", error?.message || error);
      return { started: false, reason: "error" };
    } finally {
      scheduler.starting = null;
    }
  })();
  return scheduler.starting;
};

/** Stops the jobs and unregisters the hooks (tests, hot reload). */
export const stopSalesScheduler = () => {
  for (const timer of scheduler.timers.splice(0)) {
    try {
      (scheduler.clear || clearInterval)(timer);
    } catch {
      // ignore
    }
  }
  for (const off of scheduler.unsubscribe.splice(0)) {
    try {
      off();
    } catch {
      // ignore
    }
  }
  for (const name of scheduler.hookNames.splice(0)) {
    try {
      scheduler.unregister?.(name);
    } catch {
      // ignore
    }
  }
  if (scheduler.retryTimer) clearTimeout(scheduler.retryTimer);
  Object.assign(scheduler, { started: false, starting: null, retries: 0, retryTimer: null, clear: null, unregister: null });
};

/** Test helper: replace or clear the shared runtime. */
export const __setSalesRuntimeForTests = (value = null) => {
  runtime = value;
  runtimePromise = null;
  lastFailureAt = 0;
};
