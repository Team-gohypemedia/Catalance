// Admin API of Bot Control → Sales flow (round 4, B1), mounted (lazily) at /api/whatsapp-agent/sales-flow/admin.
// Admins only: the same requireAuth + requireAdmin as routes/admin.routes.js.
//
//   GET  /                      → { data: { flow, defaults, steps, builtIn } }
//        steps: [{ key, label, fields: { text?, button? } }] (each field: the Messages key it falls back to,
//        its {placeholders}, its limit); builtIn: { [messages key]: { en, hinglish } } (the bot's own texts)
//   PUT  /        { value }     → { data: { flow } }            (400 { message, errors: [sentences] })
//   GET  /versions              → { data: { versions: [{ id, note, createdById, createdAt }] } }
//   POST /versions/:id/restore  → { data: { flow, restoredFrom } }   (the current flow is kept first)
//   POST /reset                 → { data: { flow } }            (back to the built-in flow; a copy is kept first)

import express, { Router } from "express";
import { createTexts } from "./brain/messages.js";
import {
  DEFAULT_SALES_FLOW,
  SALES_FLOW_SCOPE,
  STEP_FIELDS,
  SalesFlowError,
  describeSalesFlowSteps,
  readSalesFlow,
  saveSalesFlow,
  validateSalesFlow,
} from "./sales-flow-settings.js";

let authPromise = null;
const loadAuth = () => {
  if (!authPromise) {
    authPromise = Promise.all([import("../../middlewares/require-auth.js"), import("../../middleware/admin.middleware.js")])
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

const defaultGetPrisma = async () => (await import("../../lib/prisma.js")).prisma;
const defaultVersions = {
  save: async (entry) => (await import("./setting-versions.js")).saveSettingVersion(entry),
  list: async (scope, options) => (await import("./setting-versions.js")).listSettingVersions(scope, options),
  get: async (id) => (await import("./setting-versions.js")).getSettingVersion(id),
};

const asyncRoute = (handler) => (req, res, next) => {
  Promise.resolve()
    .then(() => handler(req, res, next))
    .catch(next);
};

const userIdOf = (req) => req.user?.id || req.user?.userId || req.user?.sub || null;

/** The bot's own text of every field (English and Hinglish), shown greyed in the editor. */
export const builtInFlowTexts = () => {
  const en = createTexts({}, "en");
  const hinglish = createTexts({}, "hinglish");
  const out = {};
  for (const fields of Object.values(STEP_FIELDS)) {
    for (const spec of Object.values(fields)) out[spec.key] = { en: en(spec.key), hinglish: hinglish(spec.key) };
  }
  return out;
};

export const createSalesFlowRouter = ({ getPrisma = defaultGetPrisma, versions = defaultVersions, auth = defaultAuth } = {}) => {
  const router = Router();
  router.use(express.json({ limit: "256kb" }));
  for (const middleware of auth) router.use(middleware);
  const sendError = (res, status, message, errors = []) => res.status(status).json({ message, errors });

  router.get(
    "/",
    asyncRoute(async (_req, res) => {
      const flow = await readSalesFlow({ prisma: await getPrisma(), fresh: true });
      res.json({ data: { flow, defaults: DEFAULT_SALES_FLOW, steps: describeSalesFlowSteps(), builtIn: builtInFlowTexts() } });
    })
  );

  router.put(
    "/",
    asyncRoute(async (req, res) => {
      const value = req.body?.value;
      if (!value || typeof value !== "object" || Array.isArray(value)) return sendError(res, 400, "Send { value: { steps: [...] } }");
      try {
        const flow = await saveSalesFlow({ prisma: await getPrisma(), value, userId: userIdOf(req), versions });
        return res.json({ data: { flow } });
      } catch (error) {
        if (error instanceof SalesFlowError) return sendError(res, 400, "The sales flow was not saved", error.errors);
        throw error;
      }
    })
  );

  router.post(
    "/reset",
    asyncRoute(async (req, res) => {
      const flow = await saveSalesFlow({ prisma: await getPrisma(), value: DEFAULT_SALES_FLOW, userId: userIdOf(req), versions, note: "Before reset to the built-in flow" });
      return res.json({ data: { flow } });
    })
  );

  router.get(
    "/versions",
    asyncRoute(async (req, res) => {
      const requested = Number.parseInt(String(req.query.limit || ""), 10);
      try {
        const rows = await versions.list(SALES_FLOW_SCOPE, { limit: Number.isFinite(requested) && requested > 0 ? requested : 20 });
        const list = (Array.isArray(rows) ? rows : []).map(({ id, note, createdById, createdAt }) => ({ id, note: note || null, createdById: createdById || null, createdAt }));
        return res.json({ data: { versions: list } });
      } catch (error) {
        return sendError(res, 503, error?.message || "The sales flow history is not available.");
      }
    })
  );

  router.post(
    "/versions/:id/restore",
    asyncRoute(async (req, res) => {
      const id = String(req.params.id || "").trim();
      let version = null;
      try {
        version = id ? await versions.get(id) : null;
      } catch (error) {
        return sendError(res, 503, error?.message || "The sales flow history is not available.");
      }
      if (!version || version.scope !== SALES_FLOW_SCOPE) return sendError(res, 404, "That saved copy of the sales flow was not found.");
      const check = validateSalesFlow(version.value);
      if (!check.ok) return sendError(res, 400, "That saved copy can't be used any more", check.errors);
      const flow = await saveSalesFlow({ prisma: await getPrisma(), value: check.value, userId: userIdOf(req), versions, note: "Before restore" });
      return res.json({ data: { flow, restoredFrom: version.id } });
    })
  );

  return router;
};

export const salesFlowAdminRouter = createSalesFlowRouter();
