// Admin API of Admin → AI PM Control, mounted (lazily) at /api/ai-pm/training by routes/index.js,
// BEFORE the AI PM router, so the AI_PM_ENABLED switch does not apply: admins train the AI PM while it
// is off. Admins only: the same requireAuth + requireAdmin as the WhatsApp bot training.
//
//   GET  /                  → { data: { available, message?, draft, live, versions, catalog, groups, samples,
//                                       settingsFields, settingsGroups, settingsDefaults, limits, services,
//                                       scenarios, lockedRules, status, trainingModel } }
//   PUT  /draft             { content, expectedUpdatedAt? }  → { data: { draft, warnings } }
//   DELETE /draft                                            → { data: { removed } }   (back to the live version)
//   POST /publish           { content?, note? }              → { data: { live } }
//   POST /rollback          { version }                      → { data: { live } }
//   GET  /versions/:version                                  → { data: { version } }
//   POST /check             { content, reviewed? }           → { data: { value, errors, warnings, stats, checklist } }
//   POST /teach             { request, content }             → { data: { content, changes, summary, errors } }
//   POST /starter           { content }                      → { data: { content, changes, skipped } }
//   POST /simulate          { content? | useLive, steps, serviceKey?, projectTitle?, useAi? }
//                                                            → { data: SimulationResult }   (simulator.js)
//     with scenarioId (a ready-made script, "Run all"): the service's own version of that script runs, and the
//     result carries `script` and `checks` (lab-checks.js). Round 6 (R2): every run (single scripts too) sells
//     the sample project at its service's price row time (the price table, read only) and a run that starts
//     with "pay" shows the Sales Bot's expert cards in the admin's Bot Control texts.
//   GET  /simulate/last       the last "Run all" summary → { data: summary | null }
//   PUT  /simulate/last       { startedAt, finishedAt, useAi, source, total, cancelled, results[] }
//   POST /alerts/test       { settings? }                    → { data: { results, person } }  (WS-A, sends a test alert)
//
// check, teach, starter and simulate take the editor's content from the request, so they work on
// unsaved edits and before the migration is applied. Errors: { message, errors?, code? } with
// 400/404/409/502/503. Nothing here sends a message (except the test alert) or writes anything but the training table; the
// real Prisma client is only read (counts, SOP list, the Test lab's plan).

import express, { Router } from "express";
import { LIMITS, contentStats, contentWarnings, emptyContent, validateContent } from "./content.js";
import { AI_PM_MESSAGE_GROUPS, SAMPLE_VARS, aiPmMessageCatalog } from "./messages.js";
import { AI_PM_SETTINGS_FIELDS, AI_PM_SETTINGS_GROUPS, DEFAULT_AI_PM_SETTINGS } from "./settings.js";
import { getAiPmBrainStore } from "./store.js";
import { teachAiPm } from "./teach.js";
import { withStarterContent } from "./starter-content.js";
import { evaluateLabRun } from "./lab-checks.js";
import { ESCALATION_STATUS, OUTBOX_STATUS, PROJECT_STATUS, isAiPmAutoStartEnabled, isAiPmEnabled } from "../constants.js";
import { resolveAgentModel, resolveLlmApiKey } from "../../whatsapp-agent/config.js";
// WS-A: Alert contacts (staff list, "Send test alert") and the AI writing model picker.
import { resolveAiPmSettings, validateAiPmSettings } from "./settings.js";
import { listAlertStaff, plainDeliveryReason } from "../contacts.js";
import { aiModelOptions, modelInUse, withModel } from "../model-picker.js";

const MAX_STEPS = 30;
const MAX_STEP_TEXT = 1000;
const SERVICE_KEY_RE = /^[a-z0-9_]{2,60}$/; // same rule as sop-library.js
const SCENARIO_ID_RE = /^[a-z0-9-]{2,60}$/;
// The last Test lab "Run all" (one key-value row, no table of its own).
export const LAB_LAST_RUN_KEY = "ai_pm_lab_last_run";
const MAX_RUN_ALL_RESULTS = 1000;

/** (rules) → (decision) → "ai" | "ai_tell" | "manager", from Rules "Who handles each event"; else null. */
const defaultHandling = async (rules) => {
  try {
    const { decideHandling } = await import("../event-handling.js");
    return (escalation) => decideHandling(rules, escalation).handling;
  } catch {
    return null;
  }
};

/** Only the known fields of a "Run all" summary, cut to size. */
export const cleanRunAll = (input) => {
  const body = isMap(input) ? input : {};
  const text = (value, max = 200) => String(value ?? "").slice(0, max);
  const results = (Array.isArray(body.results) ? body.results : []).slice(0, MAX_RUN_ALL_RESULTS).filter(isMap).map((row) => ({
    serviceKey: text(row.serviceKey, 60),
    serviceName: text(row.serviceName, 120),
    scenarioId: text(row.scenarioId, 60),
    title: text(row.title, 120),
    passed: row.passed === true,
    failures: (Array.isArray(row.failures) ? row.failures : []).slice(0, 10).map((item) => text(item, 300)),
  }));
  return {
    startedAt: text(body.startedAt, 40),
    finishedAt: text(body.finishedAt, 40),
    useAi: body.useAi === true,
    source: body.source === "live" ? "live" : "draft",
    total: Math.max(results.length, Math.min(Number(body.total) || 0, 100000)),
    cancelled: body.cancelled === true,
    results,
  };
};

/** What training can never change (enforced in code: engine.js, composer.js, guard.js, constants.js). */
export const LOCKED_RULES = Object.freeze([
  "The AI project manager never approves a part of the work itself. The client's approval completes a part, unless Rules say a Catalance project manager must confirm each approval.",
  "At each payment point it sends the client the Catalance payment link for that part, with the fixed texts in Messages and the amount from the project's payment plan. When the client asks, it answers what is paid, what is due next and when, and the amount with GST, from that same plan (Rules, The AI answers payment questions). It never discusses discounts, price changes or refunds: those always go to the Catalance team.",
  "It never releases a payment, and never changes the scope, the price, a deadline or the expert by itself. It changes the expert or adds paid extra work only after the client taps yes, and only when the team switched that on in Rules (off by default).",
  "It never promises a change of scope, price, deadline or expert.",
  "Who hears about each event is set in Rules, Who handles each event. Refunds, disputes and requests for a person always reach a Catalance project manager.",
  "Every message it writes passes the safety check before it is sent.",
  "Messages to clients start as drafts that a Catalance project manager sends, unless you change that rule.",
  "Working days (Monday to Saturday) and the time zone (India time) are fixed.",
]);

let authPromise = null;
const loadAuth = () => {
  if (!authPromise) {
    authPromise = Promise.all([import("../../../middlewares/require-auth.js"), import("../../../middleware/admin.middleware.js")])
      .then(([authModule, adminModule]) => [authModule.requireAuth, adminModule.requireAdmin])
      .catch((error) => {
        authPromise = null;
        throw error;
      });
  }
  return authPromise;
};

const defaultAuth = [
  (req, res, next) => loadAuth().then(([requireAuth]) => requireAuth(req, res, next), next),
  (req, res, next) => loadAuth().then(([, requireAdmin]) => requireAdmin(req, res, next), next),
];

const defaultGetLlm = async () => {
  const { createLlmClient } = await import("../../whatsapp-agent/llm.js");
  return createLlmClient({ timeoutMs: 45000, featureKey: "ai_pm_test_lab", isTest: true });
};

const defaultGetPrisma = async () => (await import("../../../lib/prisma.js")).prisma;

const defaultSimulate = async (options) => {
  const { runAiPmSimulation } = await import("./simulator.js");
  if (typeof runAiPmSimulation !== "function") throw Object.assign(new Error("simulator missing"), { simulatorMissing: true });
  return runAiPmSimulation(options);
};

// Round 6 (R2): the WhatsApp Bot Control texts (the Sales Bot's "Experts after payment" messages), read only.
const defaultGetBotTexts = async (logger) => {
  const { createLiveBotReaders } = await import("../../whatsapp-agent/sales/bot-texts.js");
  return createLiveBotReaders({ logger }).getBotTexts("en");
};

const defaultGetScenarios = async () => {
  const { SIMULATION_SCENARIOS } = await import("./simulator.js");
  return SIMULATION_SCENARIOS;
};

// WS-A: the real messenger's test alert (the same delivery code as real alerts).
const defaultSendAlertTest = async (options) => {
  const { getAiPm } = await import("../index.js");
  const messenger = getAiPm()?.messenger;
  if (typeof messenger?.sendAlertTest !== "function") throw Object.assign(new Error("The alert test is not available on this server yet."), { statusCode: 503 });
  return messenger.sendAlertTest(options);
};
const ALERT_TEST_GAP_MS = 30000;

/** WS-A: Rules fields as the page needs them: the staff list for `user` fields, the server model in the model list. */
export const decorateSettingsFields = (fields, { staff = [], serverModel = "" } = {}) =>
  fields.map((field) => {
    if (field.type === "user") return { ...field, options: staff };
    if (field.type === "model") return { ...field, options: aiModelOptions(serverModel) };
    return field;
  });

/** WS-A: one test alert delivery in plain words, with the number or email masked. */
export const plainAlertTestResult = (delivery = {}) => {
  const channel = delivery.channel === "EMAIL" ? "Email" : delivery.channel === "WHATSAPP" ? "WhatsApp" : String(delivery.channel || "Message");
  const who = delivery.recipient?.name || (delivery.recipient?.team ? "team" : "");
  const to = [who, delivery.to].filter(Boolean).join(" ");
  if (delivery.ok) {
    const how = delivery.mode === "template" ? " (as a template, because they have not written to the business number in the last 24 hours)" : "";
    return { channel: delivery.channel || null, ok: true, to: delivery.to || null, text: `${channel}: sent to ${to || "the contact"}${how}.` };
  }
  return {
    channel: delivery.channel || null,
    ok: false,
    to: delivery.to || null,
    text: `${channel}: not sent${to ? ` to ${to}` : ""}. ${plainDeliveryReason(delivery, { name: delivery.recipient?.name || "" })}`.trim(),
  };
};

const asyncRoute = (handler) => (req, res, next) => {
  Promise.resolve()
    .then(() => handler(req, res, next))
    .catch(next);
};

const httpError = (statusCode, message, extra = {}) => Object.assign(new Error(message), { statusCode, ...extra });

const userIdOf = (req) => req.user?.id || req.user?.userId || req.user?.sub || null;

const isMap = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Null instead of an error: the status counts never stop the page from opening. */
const safely = async (work) => {
  try {
    const value = await work();
    return value ?? null;
  } catch {
    return null;
  }
};

/**
 * Test lab steps from the browser: at most 30, chat text at most 1000 characters, only the fields a
 * step has (action, actor, text). Steps stay in place (a bad one becomes null) so the simulator's own
 * "step 3 was skipped" warnings point at the right step. → { steps, warnings }
 */
export const cleanSteps = (input) => {
  const list = Array.isArray(input) ? input : [];
  const warnings = [];
  if (list.length > MAX_STEPS) warnings.push(`Only the first ${MAX_STEPS} steps were run (the script has ${list.length}).`);
  const steps = list.slice(0, MAX_STEPS).map((step, index) => {
    if (!isMap(step)) return null;
    const clean = {};
    if (step.action !== undefined && step.action !== null) clean.action = String(step.action).slice(0, 40);
    if (step.actor !== undefined && step.actor !== null) clean.actor = String(step.actor).slice(0, 40);
    if (step.text !== undefined && step.text !== null) {
      const text = String(step.text);
      if (text.length > MAX_STEP_TEXT) warnings.push(`Step ${index + 1}: the text was cut to ${MAX_STEP_TEXT} characters.`);
      clean.text = text.slice(0, MAX_STEP_TEXT);
    }
    return clean;
  });
  return { steps, warnings };
};

/**
 * The setup checklist on the overview. `reviewed`: what only the browser knows ({ messages, rules,
 * lab }: the admin looked at those tabs or ran the Test lab). The lab item is never done on the server.
 */
export const buildChecklist = (content, { live = false, reviewed = {} } = {}) => {
  const value = content || emptyContent();
  const seen = isMap(reviewed) ? reviewed : {};
  const notes = value.notes || [];
  const hasProcessNote = notes.some((note) => /\b(how|process|works?|catalance)\b/i.test(note.title || ""));
  return [
    {
      id: "style",
      label: "Style written",
      done: Boolean(String(value.instructions || "").trim()),
      hint: "Tell the AI project manager how to write: tone, length, everyday words.",
      tab: "teach",
    },
    {
      id: "faqs",
      label: "At least 3 FAQs",
      done: (value.faqs || []).length >= 3,
      hint: "Answers to what clients and experts often ask. \"Add Catalance's facts\" adds a set to start from.",
      tab: "knowledge",
    },
    {
      id: "process",
      label: "A note on how Catalance works",
      done: hasProcessNote,
      hint: "A note that explains how projects run on Catalance and what the AI project manager does.",
      tab: "knowledge",
    },
    {
      id: "services",
      label: "Notes for at least one service",
      done: Object.keys(value.services || {}).length >= 1,
      hint: "Extra guidance for one kind of project, for example what matters most on a website.",
      tab: "knowledge",
    },
    {
      id: "messages",
      label: "Messages reviewed",
      done: Object.keys(value.messages || {}).length > 0 || Boolean(seen.messages),
      hint: "Read the fixed messages the AI project manager sends and reword any that do not sound like Catalance.",
      tab: "messages",
    },
    {
      id: "rules",
      label: "Rules reviewed",
      done: Object.keys(value.settings || {}).length > 0 || Boolean(seen.rules),
      hint: "Check the times, channels and when the AI calls a person.",
      tab: "rules",
    },
    {
      id: "lab",
      label: "Tested in the Test lab",
      done: false,
      hint: "Run a sample project with this training and read what the AI project manager would send.",
      tab: "lab",
    },
    {
      id: "published",
      label: "Published",
      done: Boolean(live),
      hint: "The AI project manager uses only the published training.",
      tab: "overview",
    },
  ];
};

export const createAiPmTrainingRouter = ({
  getStore = getAiPmBrainStore,
  getLlm = defaultGetLlm,
  getPrisma = defaultGetPrisma,
  simulate = defaultSimulate,
  getScenarios = defaultGetScenarios,
  sendAlertTest = defaultSendAlertTest, // WS-A
  auth = defaultAuth,
  loadHandling = defaultHandling,
  getPriceTable = null, // round 6 (R2): () → the price table; default: the Sales Bot settings through getPrisma
  getBotTexts = null, // round 6 (R2): () → the Bot Control t, or null for the built-in texts
  trainingModel = String(process.env.AI_PM_TRAINING_MODEL || "").trim() || null,
  env = process.env,
  logger = console,
} = {}) => {
  const router = Router();
  router.use(express.json({ limit: "2mb" }));
  for (const middleware of auth) router.use(middleware);

  const prismaOrNull = () => safely(() => getPrisma());
  const llmOrNull = () => safely(() => getLlm());

  // Round 6 (R2): the Test lab reads the price table (Admin → WhatsApp Sales Bot → Price table) to sell the sample
  // project at its service's own time, through the same settings store as the Sales Bot (cached 30 seconds). Read only.
  let priceStore = null;
  const readPriceTable =
    typeof getPriceTable === "function"
      ? getPriceTable
      : async () => {
          if (!priceStore) {
            const { createSettingsStore } = await import("../../whatsapp-agent/sales/settings.js");
            priceStore = createSettingsStore({ getPrisma, logger });
          }
          const table = await priceStore.get("price_table");
          return Array.isArray(table?.rows) ? table : null;
        };
  const readBotTexts = () => safely(() => (typeof getBotTexts === "function" ? getBotTexts() : defaultGetBotTexts(logger)));

  /** Kinds of project for service notes: the active SOPs in the database, plus the built-in ones. */
  const listServices = async () => {
    const seen = new Map();
    const db = await prismaOrNull();
    const rows = await safely(() =>
      db?.aiPmSop?.findMany ? db.aiPmSop.findMany({ where: { active: true }, select: { serviceKey: true, name: true }, orderBy: { serviceKey: "asc" } }) : null
    );
    for (const row of Array.isArray(rows) ? rows : []) {
      if (row?.serviceKey && !seen.has(row.serviceKey)) seen.set(row.serviceKey, String(row.name || row.serviceKey));
    }
    const defaults = await safely(async () => (await import("../sop-library.js")).DEFAULT_SOP_CATALOG);
    for (const entry of Array.isArray(defaults) ? defaults : []) {
      if (entry?.serviceKey && !seen.has(entry.serviceKey)) seen.set(entry.serviceKey, String(entry.name || entry.serviceKey));
    }
    return [...seen].map(([key, name]) => ({ key, name }));
  };

  const listScenarios = async () => {
    const list = await safely(() => getScenarios());
    return Array.isArray(list) ? list : [];
  };

  const serverStatus = async () => {
    const db = await prismaOrNull();
    const count = (model, where) => safely(() => (db?.[model]?.count ? db[model].count(where ? { where } : undefined) : null));
    const [running, total, openEscalations, drafts] = await Promise.all([
      count("aiPmProject", { status: PROJECT_STATUS.ACTIVE }),
      count("aiPmProject"),
      count("aiPmEscalation", { status: ESCALATION_STATUS.OPEN }),
      count("aiPmOutbox", { status: OUTBOX_STATUS.DRAFT }),
    ]);
    let model = null;
    try {
      model = resolveAgentModel(env) || null;
    } catch {
      model = null;
    }
    return {
      enabled: isAiPmEnabled(env),
      llm: Boolean(resolveLlmApiKey(env)),
      model,
      dryRun: String(env.AI_PM_WHATSAPP_DRY_RUN || "").trim().toLowerCase() === "true",
      autoStart: isAiPmAutoStartEnabled(env),
      projects: { running, total },
      openEscalations,
      drafts,
    };
  };

  /** The live training, or null (never throws: no table, no live version). */
  const liveOrNull = async () => {
    const store = await safely(() => getStore());
    return store ? safely(() => store.getLive()) : null;
  };

  router.get(
    "/",
    asyncRoute(async (_req, res) => {
      const [services, scenarios, status] = await Promise.all([listServices(), listScenarios(), serverStatus()]);
      // WS-A: the staff list for "Default project manager" (names and has WhatsApp / email only, never
      // the numbers) and the model in use (published Rules, else the server default).
      const [staff, live] = await Promise.all([safely(async () => listAlertStaff({ prisma: await getPrisma() })), liveOrNull()]);
      status.modelInUse = modelInUse(resolveAiPmSettings(live?.settings), status.model) || null;
      status.modelSource = resolveAiPmSettings(live?.settings).aiModel ? "rules" : "server";
      const extra = {
        catalog: aiPmMessageCatalog(),
        groups: AI_PM_MESSAGE_GROUPS,
        samples: SAMPLE_VARS,
        settingsFields: decorateSettingsFields(AI_PM_SETTINGS_FIELDS, { staff: Array.isArray(staff) ? staff : [], serverModel: status.model || "" }),
        settingsGroups: AI_PM_SETTINGS_GROUPS,
        settingsDefaults: DEFAULT_AI_PM_SETTINGS,
        limits: LIMITS,
        services,
        scenarios,
        lockedRules: LOCKED_RULES,
        status,
        trainingModel,
      };
      try {
        const store = await getStore();
        const state = await store.getState();
        return res.json({ data: { available: true, ...state, ...extra } });
      } catch (error) {
        if (error?.code !== "TRAINING_UNAVAILABLE") throw error;
        // The page still opens: editing, the checks, the AI helper and the Test lab work; saving says why not.
        return res.json({ data: { available: false, message: error.message, draft: null, live: null, versions: [], ...extra } });
      }
    })
  );

  router.put(
    "/draft",
    asyncRoute(async (req, res) => {
      const store = await getStore();
      const draft = await store.saveDraft({
        content: req.body?.content ?? emptyContent(),
        userId: userIdOf(req),
        expectedUpdatedAt: req.body?.expectedUpdatedAt || null,
      });
      res.json({ data: { draft, warnings: contentWarnings(draft?.content) } });
    })
  );

  router.delete(
    "/draft",
    asyncRoute(async (_req, res) => {
      const store = await getStore();
      res.json({ data: await store.discardDraft() });
    })
  );

  router.post(
    "/publish",
    asyncRoute(async (req, res) => {
      const store = await getStore();
      const live = await store.publish({ content: req.body?.content || null, note: req.body?.note || null, userId: userIdOf(req) });
      res.json({ data: { live } });
    })
  );

  router.post(
    "/rollback",
    asyncRoute(async (req, res) => {
      const store = await getStore();
      const live = await store.rollback({ version: req.body?.version, userId: userIdOf(req) });
      res.json({ data: { live } });
    })
  );

  router.get(
    "/versions/:version",
    asyncRoute(async (req, res) => {
      const number = Number(req.params.version);
      if (!Number.isInteger(number) || number < 1) throw httpError(400, "Choose a version number.");
      const store = await getStore();
      const version = await store.getVersion(number);
      res.json({ data: { version } });
    })
  );

  // No database needed except to say whether something is published (false when it cannot be read).
  router.post(
    "/check",
    asyncRoute(async (req, res) => {
      const checked = validateContent(req.body?.content ?? emptyContent());
      const live = await liveOrNull();
      res.json({
        data: {
          value: checked.value,
          errors: checked.errors,
          warnings: contentWarnings(checked.value),
          stats: contentStats(checked.value),
          checklist: buildChecklist(checked.value, { live: Boolean(live), reviewed: req.body?.reviewed }),
        },
      });
    })
  );

  router.post(
    "/teach",
    asyncRoute(async (req, res) => {
      const [llm, services] = await Promise.all([llmOrNull(), listServices()]);
      const result = await teachAiPm({
        llm,
        request: req.body?.request,
        content: req.body?.content ?? emptyContent(),
        model: trainingModel,
        services,
      });
      res.json({ data: result });
    })
  );

  // Nothing is saved: the editor shows the result for the admin to check, then saves and publishes.
  router.post(
    "/starter",
    asyncRoute(async (req, res) => {
      res.json({ data: withStarterContent(req.body?.content ?? emptyContent()) });
    })
  );

  router.post(
    "/simulate",
    asyncRoute(async (req, res) => {
      const body = isMap(req.body) ? req.body : {};
      let content = null;
      let problems = [];
      if (body.useLive) {
        content = await liveOrNull();
      } else {
        // The editor's content as the engine would get it once saved (limits applied); problems are
        // shown, not refused, so a half-finished edit can still be tried.
        const checked = validateContent(body.content ?? emptyContent());
        content = checked.value;
        problems = checked.errors;
      }
      const { steps, warnings: stepWarnings } = cleanSteps(body.steps);
      const serviceKey = typeof body.serviceKey === "string" && SERVICE_KEY_RE.test(body.serviceKey.trim()) ? body.serviceKey.trim() : null;
      const projectTitle = typeof body.projectTitle === "string" && body.projectTitle.trim() ? body.projectTitle.trim().slice(0, 200) : null;
      // WS-A: the Test lab writes with the model of the training it runs with (draft or live Rules).
      const labModel = resolveAiPmSettings(content?.settings).aiModel;
      const llm = body.useAi ? withModel(await llmOrNull(), labModel) : null;
      const useAi = Boolean(body.useAi && llm);
      const prisma = await prismaOrNull();
      const scenarioId = typeof body.scenarioId === "string" && SCENARIO_ID_RE.test(body.scenarioId) ? body.scenarioId : null;
      // Round 6 (R2): no fixed sold time any more: the simulator sells at the service's price row time.
      const scripted = scenarioId ? { scenarioId } : {};

      let result;
      try {
        result = await simulate({ content, steps, serviceKey, projectTitle, useAi, llm: useAi ? llm : null, prisma, logger, getPriceTable: readPriceTable, getBotTexts: readBotTexts, ...scripted });
      } catch (error) {
        if (error?.simulatorMissing || error?.code === "ERR_MODULE_NOT_FOUND") {
          throw httpError(503, "The Test lab is not available on this server yet.", { code: "SIMULATOR_UNAVAILABLE" });
        }
        const status = Number(error?.statusCode || 0);
        if (status >= 400 && status < 500) throw error;
        logger.error?.("[AI PM Training] Test lab run failed:", error);
        throw httpError(502, "The Test lab could not finish this run. Try again, or try with fewer steps.");
      }
      const data = isMap(result) ? result : {};
      const warnings = [
        ...stepWarnings,
        ...(Array.isArray(data.warnings) ? data.warnings : []),
        ...problems.map((problem) => `Training: ${problem}`),
        ...(body.useAi && !useAi ? ["The AI wording was not used: no AI key is configured on this server."] : []),
        ...(body.useLive && !content ? ["Nothing is published yet, so the Test lab ran without training."] : []),
      ];
      let serverModel = "";
      try {
        serverModel = resolveAgentModel(env) || "";
      } catch {
        serverModel = "";
      }
      let checks = null;
      if (scenarioId) {
        const rules = resolveAiPmSettings(content?.settings);
        checks = evaluateLabRun(data, { scenarioId, serviceKey: data.project?.serviceKey || serviceKey, rules, handlingOf: await loadHandling(rules) });
      }
      res.json({ data: { ...data, warnings, ...(checks ? { checks } : {}), ...(useAi ? { model: modelInUse({ aiModel: labModel }, serverModel) } : {}) } });
    })
  );

  const settingTable = async () => {
    const table = (await prismaOrNull())?.whatsAppBotSetting;
    if (!table) throw httpError(503, "Run all results cannot be saved on this server.");
    return table;
  };
  router.get(
    "/simulate/last",
    asyncRoute(async (_req, res) => {
      const db = await prismaOrNull();
      const row = await safely(() => db?.whatsAppBotSetting?.findUnique({ where: { key: LAB_LAST_RUN_KEY } }));
      res.json({ data: row?.value ?? null });
    })
  );
  router.put(
    "/simulate/last",
    asyncRoute(async (req, res) => {
      const value = cleanRunAll(req.body);
      const updatedById = userIdOf(req) ? String(userIdOf(req)) : null;
      const table = await settingTable();
      await table.upsert({ where: { key: LAB_LAST_RUN_KEY }, create: { key: LAB_LAST_RUN_KEY, value, updatedById }, update: { value, updatedById } });
      res.json({ data: value });
    })
  );

  // WS-A: "Send test alert" (Rules → Alert contacts): one test alert to the default project manager and
  // every team number and email of the settings sent (the editor's, unsaved edits included), else the
  // live Rules. Once every 30 seconds per admin. → { data: { results: [{ channel, ok, to, text }], person } }
  const lastAlertTestAt = new Map();
  router.post(
    "/alerts/test",
    asyncRoute(async (req, res) => {
      const who = String(userIdOf(req) || "admin");
      const nowMs = Date.now();
      if (nowMs - (lastAlertTestAt.get(who) || 0) < ALERT_TEST_GAP_MS) throw httpError(429, "Please wait a few seconds before sending another test alert.");
      let rules;
      if (isMap(req.body?.settings)) {
        const checked = validateAiPmSettings(req.body.settings);
        const alertErrors = checked.errors.filter((error) => /^"(Default project manager|Team WhatsApp numbers|Team emails)"/.test(error));
        if (alertErrors.length) throw httpError(400, alertErrors[0], { errors: alertErrors });
        rules = resolveAiPmSettings(req.body.settings);
      } else {
        rules = resolveAiPmSettings((await liveOrNull())?.settings);
      }
      if (!rules.alertDefaultPmId && !rules.alertTeamPhones.length && !rules.alertTeamEmails.length) {
        throw httpError(400, "Choose a default project manager or add a team number or email first.");
      }
      lastAlertTestAt.set(who, nowMs);
      const result = await sendAlertTest({ rules });
      const deliveries = Array.isArray(result?.deliveries) ? result.deliveries : [];
      res.json({
        data: {
          person: result?.person || null,
          results: deliveries.map((delivery) => plainAlertTestResult(delivery)),
          whatsappDryRun: String(env.AI_PM_WHATSAPP_DRY_RUN || "").trim().toLowerCase() === "true",
        },
      });
    })
  );

  router.use((_req, res) => res.status(404).json({ message: "Not found." }));

  router.use((error, _req, res, _next) => {
    const status = Number(error?.statusCode || error?.status || 500);
    if (error?.type === "entity.parse.failed") return res.status(400).json({ message: "The request could not be read (it is not valid JSON)." });
    if (error?.type === "entity.too.large") return res.status(413).json({ message: "The training is too large to send (the limit is 2 MB)." });
    if (status >= 500 && status !== 502 && status !== 503) {
      logger.error?.("[AI PM Training] Request failed:", error);
      return res.status(500).json({ message: "Something went wrong. Please try again." });
    }
    return res.status(status).json({
      message: error.message,
      ...(Array.isArray(error.errors) ? { errors: error.errors } : {}),
      ...(error.code && typeof error.code === "string" && !/^P\d{4}$/.test(error.code) ? { code: error.code } : {}),
    });
  });

  return router;
};

export const aiPmTrainingRouter = createAiPmTrainingRouter();
