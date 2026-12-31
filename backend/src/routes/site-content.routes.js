// Website content (round 4, E1): modules/site-content/site-content.js.
//
// Public, mounted at /api/site-content (no sign-in, no secrets; cached):
//   GET  /            → { data: { heroTitle, heroSubtitle, projectsDelivered: { show, count }, testimonials: [
//                          { id, name, role, text, photoUrl, rating } ] } }   (visible testimonials only)
// Admin, mounted at /api/admin/site-content behind requireAuth + requireAdmin (admin.routes.js):
//   GET  /            → { data: { value, defaults, limits, isDefault, updatedAt, deliveredCount, history } }
//   PUT  /            { value, note? } → same shape            (400 { message, errors } on bad input)
//   POST /restore     { versionId }    → same shape

import { Router } from "express";
import { SiteContentError, getSiteContentStore, toPublicSiteContent } from "../modules/site-content/site-content.js";
import { countDeliveredProjects } from "../modules/site-content/delivered-count.js";

const PUBLIC_MAX_AGE_SECONDS = 60;

export const createPublicSiteContentRouter = ({ getStore = getSiteContentStore, countDelivered = countDeliveredProjects } = {}) => {
  const router = Router();
  router.get("/", async (_req, res) => {
    let value = null;
    try {
      value = await getStore().read();
    } catch {
      value = null; // read() never throws; the defaults below are the last guard
    }
    let deliveredCount = null;
    if (value?.showProjectsDelivered) {
      try {
        deliveredCount = await countDelivered();
      } catch {
        deliveredCount = null;
      }
    }
    res.set("Cache-Control", `public, max-age=${PUBLIC_MAX_AGE_SECONDS}`);
    res.json({ data: toPublicSiteContent(value, { deliveredCount }) });
  });
  return router;
};

export const createAdminSiteContentRouter = ({ getStore = getSiteContentStore, countDelivered = countDeliveredProjects } = {}) => {
  const router = Router();
  const userIdOf = (req) => req.user?.sub || req.user?.id || null;

  const respond = async (res, store) => {
    const [state, history, deliveredCount] = await Promise.all([
      store.get(),
      store.history({ limit: 20 }).catch(() => []),
      Promise.resolve()
        .then(() => countDelivered())
        .catch(() => null),
    ]);
    res.set("Cache-Control", "no-store");
    res.json({ data: { ...state, deliveredCount: Number.isInteger(deliveredCount) ? deliveredCount : null, history } });
  };

  const handle = (work) => async (req, res) => {
    try {
      await work(req, res);
    } catch (error) {
      if (error instanceof SiteContentError) {
        return res.status(error.statusCode || 400).json({ message: error.message, errors: error.errors || [] });
      }
      console.error("[admin-site-content]", error?.message || error);
      return res.status(500).json({ message: "Could not load or save the website content. Please try again." });
    }
  };

  router.get("/", handle(async (_req, res) => respond(res, getStore())));

  router.put(
    "/",
    handle(async (req, res) => {
      const store = getStore();
      await store.set(req.body?.value, { userId: userIdOf(req), note: req.body?.note });
      await respond(res, store);
    }),
  );

  router.post(
    "/restore",
    handle(async (req, res) => {
      const store = getStore();
      await store.restore(req.body?.versionId, { userId: userIdOf(req) });
      await respond(res, store);
    }),
  );

  return router;
};

export const publicSiteContentRouter = createPublicSiteContentRouter();
export const adminSiteContentRouter = createAdminSiteContentRouter();
