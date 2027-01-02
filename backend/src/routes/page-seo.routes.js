// round 8 (W2): page titles and descriptions (modules/seo/page-seo-settings.js).
// Public, mounted at /api/page-seo (no sign-in, cached):
//   GET  /         → { data: { pages: { key: { title?, description? } } } }
// Admin, mounted at /api/admin/page-seo behind requireAuth + requireAdmin (admin.routes.js):
//   GET  /         → { data: { pages, updatedAt, history } }
//   PUT  /         { pages, note? } → same
//   POST /restore  { versionId }    → same

import { Router } from "express";
import { getPageSeoStore } from "../modules/seo/page-seo-settings.js";

export const createPublicPageSeoRouter = ({ getStore = getPageSeoStore } = {}) => {
  const router = Router();
  router.get("/", async (_req, res) => {
    const value = await getStore().current(); // never throws
    res.set("Cache-Control", "public, max-age=60");
    res.json({ data: value });
  });
  return router;
};

export const createAdminPageSeoRouter = ({ getStore = getPageSeoStore } = {}) => {
  const router = Router();
  const userIdOf = (req) => req.user?.sub || req.user?.id || null;

  const handle = (work) => async (req, res) => {
    try {
      const store = getStore();
      await work(req, store);
      const [state, history] = await Promise.all([store.get(), store.history({ limit: 20 }).catch(() => [])]);
      res.json({ data: { pages: state.value.pages, updatedAt: state.updatedAt, history } });
    } catch (error) {
      const status = Number(error?.statusCode) || 500;
      if (status >= 500) console.error("[admin page titles]", error?.message || error);
      res.status(status).json({ message: status >= 500 ? "Could not load or save the page titles. Please try again." : error.message });
    }
  };

  router.get("/", handle(async () => {}));
  router.put("/", async (req, res) => {
    if (!req.body?.pages || typeof req.body.pages !== "object") return res.status(400).json({ message: "Nothing to save." });
    return handle((_req, store) => store.save({ pages: req.body.pages }, { userId: userIdOf(req), note: req.body.note }))(req, res);
  });
  router.post("/restore", handle((req, store) => store.restore(req.body?.versionId, { userId: userIdOf(req) })));
  return router;
};

export const publicPageSeoRouter = createPublicPageSeoRouter();
export const adminPageSeoRouter = createAdminPageSeoRouter();
