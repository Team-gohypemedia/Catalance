// Admin API of WhatsApp bot training, mounted (lazily) at /api/whatsapp-agent/brain/admin.
// Admins only: the same requireAuth + requireAdmin as routes/admin.routes.js.
//
//   GET  /            → { data: { available, draft, live, versions, ai, limits } }
//   PUT  /draft       { content, expectedUpdatedAt? }     → { data: { draft } }
//   POST /publish     { content?, note? }                 → { data: { live } }
//   POST /rollback    { version }                         → { data: { live } }
//   POST /teach       { request, content }                → { data: { content, changes, summary, errors } }
//   POST /test        { messages, content? | useLive }    → { data: { reply } }
//
// teach and test take the editor's content from the request, so they work on unsaved edits and
// even before the migration is applied. Errors: { message, errors?, code? } with 400/404/409/502/503.

import express, { Router } from "express";
import { LIMITS, emptyContent } from "./content.js";
import { getBrainStore } from "./store.js";
import { previewReply, teachBrain } from "./teach.js";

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

export const createBrainAdminRouter = ({
  getStore = getBrainStore,
  getLlm = defaultGetLlm,
  auth = defaultAuth,
  trainingModel = String(process.env.WHATSAPP_BOT_TRAINING_MODEL || "").trim() || null,
} = {}) => {
  const router = Router();
  router.use(express.json({ limit: "2mb" }));
  for (const middleware of auth) router.use(middleware);

  router.get(
    "/",
    asyncRoute(async (_req, res) => {
      const store = await getStore();
      const ai = Boolean(await getLlm());
      try {
        const state = await store.getState();
        return res.json({ data: { available: true, ...state, ai, limits: LIMITS } });
      } catch (error) {
        if (error?.code !== "TRAINING_UNAVAILABLE") throw error;
        // The page still opens: editing, the AI helper and the test chat work; saving says why not.
        return res.json({
          data: { available: false, message: error.message, draft: null, live: null, versions: [], ai, limits: LIMITS },
        });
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

  router.post(
    "/teach",
    asyncRoute(async (req, res) => {
      const result = await teachBrain({
        llm: await getLlm(),
        content: req.body?.content ?? emptyContent(),
        request: req.body?.request,
        model: trainingModel,
      });
      res.json({ data: result });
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
      });
      res.json({ data: result });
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
