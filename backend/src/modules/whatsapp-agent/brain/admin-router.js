// Admin API of the WhatsApp bot control page, mounted (lazily) at /api/whatsapp-agent/brain/admin.
// Admins only: the same requireAuth + requireAdmin as routes/admin.routes.js.
//
//   GET  /            → { data: { available, draft, live, versions, ai, limits, catalog, groups,
//                                 settingsDefaults, services, server } }
//   PUT  /draft       { content, expectedUpdatedAt? }     → { data: { draft } }
//   POST /publish     { content?, note? }                 → { data: { live } }
//   POST /rollback    { version }                         → { data: { live } }
//   GET  /checklist/:serviceId                            → { data: { service, items } }   (what the AI must
//                     find out for a service: its Service Questions plus the bot's own budget/timeline items)
//   POST /teach       { request, content }                → { data: { content, changes, summary, errors } }
//   POST /starter     { content }                         → { data: { content, changes, skipped } }   (adds
//                     Catalance's real payment, fee, process and contact facts that are missing; refunds:
//                     only the written 48-hour rule and a link to the website's Refund Policy page)
//   POST /test        { messages, content? | useLive }    → { data: { reply } }   (AI answer only)
//   POST /simulate    { content? | useLive, persona, state, text?, buttonId? }
//                     → { data: { messages, state, session, errors } }  (the whole bot, sandboxed: preview.js)
//
// teach, starter, test and simulate take the editor's content from the request, so they work on unsaved
// edits and even before the migration is applied. Errors: { message, errors?, code? } with
// 400/404/409/502/503.

import express, { Router } from "express";
import { LIMITS, emptyContent, validateContent } from "./content.js";
import { MESSAGE_GROUPS, messageCatalog } from "./messages.js";
import { DEFAULT_BOT_SETTINGS, resolveBotSettings } from "./settings.js";
import { describeChecklist } from "../interview.js";
import { normalizeQuestions } from "../question-flow.js";
import { getBrainStore } from "./store.js";
import { previewReply, teachBrain } from "./teach.js";
import { PERSONAS, initialPreviewState, runPreviewTurn } from "./preview.js";
import { withStarterContent } from "./starter-content.js";
import { isAgentEnabled, parseAllowlist, resolveAgentModel, resolveFrontendUrl } from "../config.js";
import { liveChangeRounds } from "../change-rounds.js";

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
  const { createLlmClient } = await import("../llm.js");
  return createLlmClient({ timeoutMs: 45000 });
};

const asyncRoute = (handler) => (req, res, next) => {
  Promise.resolve()
    .then(() => handler(req, res, next))
    .catch(next);
};

const userIdOf = (req) => req.user?.id || req.user?.userId || req.user?.sub || null;

const defaultGetPlatform = async () => import("../platform.js");

/** The Sales Bot's price table (read only; falls back to the built-in rows). */
const defaultGetPriceTable = async () => (await import("../sales/settings.js")).getSettingsStore().get("price_table");

/**
 * How the server routes numbers when Settings → Who gets the new bot says "as the server is set up",
 * and whether the Sales Bot (payment links) is on (Settings → Start a project runs on).
 */
const serverRollout = (env = process.env) => ({
  agentEnabled: isAgentEnabled(env),
  allowlistSize: parseAllowlist(env.WHATSAPP_AI_AGENT_ALLOWLIST).length,
  model: resolveAgentModel(env),
  salesFlowEnabled: String(env.WHATSAPP_SALES_FLOW_ENABLED || "").trim().toLowerCase() === "true",
});

export const createBrainAdminRouter = ({
  getStore = getBrainStore,
  getLlm = defaultGetLlm,
  getPlatform = defaultGetPlatform,
  getPriceTable = defaultGetPriceTable,
  auth = defaultAuth,
  trainingModel = String(process.env.WHATSAPP_BOT_TRAINING_MODEL || "").trim() || null,
  frontendUrl = null,
  // The AI PM's "Change rounds included in each part", promised on the preview's proposal card.
  getChangeRounds = () => liveChangeRounds(),
} = {}) => {
  const router = Router();
  router.use(express.json({ limit: "2mb" }));
  for (const middleware of auth) router.use(middleware);

  const listServices = async () => {
    try {
      const platform = await getPlatform();
      const list = await platform.listServices();
      return (Array.isArray(list) ? list : []).map((service) => ({ id: service.id, name: service.name, description: service.description || "" }));
    } catch {
      return [];
    }
  };

  router.get(
    "/",
    asyncRoute(async (_req, res) => {
      const store = await getStore();
      const [ai, services] = await Promise.all([getLlm().then(Boolean), listServices()]);
      const extra = {
        ai,
        limits: LIMITS,
        catalog: messageCatalog(),
        groups: MESSAGE_GROUPS,
        settingsDefaults: DEFAULT_BOT_SETTINGS,
        services,
        server: serverRollout(),
      };
      try {
        const state = await store.getState();
        return res.json({ data: { available: true, ...state, ...extra } });
      } catch (error) {
        if (error?.code !== "TRAINING_UNAVAILABLE") throw error;
        // The page still opens: editing, the AI helper and the previews work; saving says why not.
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
      res.json({ data: { draft } });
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
    "/checklist/:serviceId",
    asyncRoute(async (req, res) => {
      const serviceId = String(req.params.serviceId || "");
      const services = await listServices();
      const service = services.find((entry) => entry.id === serviceId);
      if (!service) return res.status(404).json({ message: "That service was not found." });
      const platform = await getPlatform();
      const flow = typeof platform.getServiceFlow === "function" ? await platform.getServiceFlow(serviceId).catch(() => null) : null;
      // Timeline buttons as the editor has them (the page sends its unsaved settings). The budget is
      // never asked, so it has no buttons.
      let settings = DEFAULT_BOT_SETTINGS;
      if (typeof req.query.settings === "string") {
        try {
          settings = resolveBotSettings(JSON.parse(req.query.settings));
        } catch {
          settings = DEFAULT_BOT_SETTINGS;
        }
      }
      const items = describeChecklist(normalizeQuestions(flow?.questions), { timelineOptions: settings.timelineOptions });
      return res.json({ data: { service, items } });
    })
  );

  router.post(
    "/teach",
    asyncRoute(async (req, res) => {
      const [llm, services] = await Promise.all([getLlm(), listServices()]);
      const result = await teachBrain({
        llm,
        content: req.body?.content ?? emptyContent(),
        request: req.body?.request,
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
      res.json({ data: withStarterContent(req.body?.content ?? emptyContent(), { frontendUrl: frontendUrl || resolveFrontendUrl() }) });
    })
  );

  router.post(
    "/test",
    asyncRoute(async (req, res) => {
      let content = req.body?.content ?? null;
      if (req.body?.useLive) {
        const store = await getStore();
        content = (await store.getLive()) || emptyContent();
      }
      const result = await previewReply({
        llm: await getLlm(),
        content: content || emptyContent(),
        messages: req.body?.messages,
        mode: req.body?.mode === "freelancer" ? "freelancer" : "client",
        priceTable: await Promise.resolve(getPriceTable?.()).catch(() => null),
        frontendUrl: frontendUrl || resolveFrontendUrl(),
      });
      res.json({ data: result });
    })
  );

  router.post(
    "/simulate",
    asyncRoute(async (req, res) => {
      const persona = PERSONAS.includes(req.body?.persona) ? req.body.persona : "client";
      let content;
      if (req.body?.useLive) {
        const store = await getStore();
        content = (await store.getLive()) || null;
      } else {
        // The editor's content as the bot would get it once saved (limits applied); problems are
        // shown, not refused, so a half-finished edit can still be tried.
        const checked = validateContent(req.body?.content ?? emptyContent());
        content = checked.value;
        res.locals.previewErrors = checked.errors;
      }
      const text = String(req.body?.text ?? "");
      const buttonId = req.body?.buttonId ? String(req.body.buttonId) : null;
      // No message yet: a fresh sandbox, then the bot's answer to "hi" (what a customer sees first).
      const state = req.body?.state || initialPreviewState(persona);
      const [basePlatform, llm] = await Promise.all([getPlatform(), getLlm()]);
      const result = await runPreviewTurn({
        basePlatform,
        llm,
        content,
        persona,
        state,
        text: (text || buttonId) ? text : "hi",
        buttonId,
        frontendUrl: frontendUrl || resolveFrontendUrl(),
        getPriceTable,
        getChangeRounds,
      });
      res.json({ data: { ...result, errors: res.locals.previewErrors || [] } });
    })
  );

  router.use((error, _req, res, _next) => {
    const status = Number(error?.statusCode || error?.status || 500);
    if (status >= 500 && status !== 502 && status !== 503) {
      console.error("[WhatsApp Bot Training] Request failed:", error);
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

export const brainAdminRouter = createBrainAdminRouter();
