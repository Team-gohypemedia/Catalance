// Website content (round 4, E1): modules/site-content/site-content.js.
//
// Public, mounted at /api/site-content (no sign-in, no secrets; cached):
//   GET  /            → { data: { heroTitle, heroSubtitle, projectsDelivered: { show, count }, testimonials: [
//                          { id, name, role, text, photoUrl, rating } ] } }   (visible testimonials only)
// Admin, mounted at /api/admin/site-content behind requireAuth + requireAdmin (admin.routes.js):
//   GET  /            → { data: { value, defaults, limits, isDefault, updatedAt, deliveredCount, history } }
//   PUT  /            { value, note? } → same shape            (400 { message, errors } on bad input)
//   POST /restore     { versionId }    → same shape
//
// round 8 (W1): contact and business details, page switches and the five legal pages
// (modules/site-content/site-info.js + site-setting-store.js), each with Save, History and Restore.
// Public (same router, cached 60 s, public fields only):
//   GET  /site-info         → { data: { businessName, gstin, address, email, whatsappNumber, callNumber, hours,
//                                        marketplacePublic, campusPublic } }
//   GET  /legal/:slug       → { data: { slug, title, lastUpdated, sections: [{ heading, body }], custom,
//                                        business: { businessName, gstin, address, email } | null } }   (404 for other slugs)
//                             round 8 (lead): custom = the team saved the page (until then the website shows the
//                             old page); business is null while the business name is empty.
// Admin (same admin router):
//   GET  /settings/:name            → { data: { name, value, defaults, limits, isDefault, updatedAt, history } }
//   PUT  /settings/:name            { value, note? } → same shape       (400 { message, errors } on bad input)
//   POST /settings/:name/restore    { versionId }    → same shape
//   name = business | switches | legal-terms | legal-privacy | legal-refund | legal-fees | legal-security

import { Router } from "express";
import { SiteContentError, getSiteContentStore, toPublicSiteContent } from "../modules/site-content/site-content.js";
import { countDeliveredProjects } from "../modules/site-content/delivered-count.js";
// round 8 (W1)
import { isLegalPageSlug, toPublicLegalPage, toPublicSiteInfo } from "../modules/site-content/site-info.js";
import {
  SITE_SETTING_LIMITS,
  SiteSettingError,
  getSiteSettingStore,
  isSiteSettingName,
  legalSettingName,
} from "../modules/site-content/site-setting-store.js";

const PUBLIC_MAX_AGE_SECONDS = 60;

export const createPublicSiteContentRouter = ({
  getStore = getSiteContentStore,
  countDelivered = countDeliveredProjects,
  getSettingStore = getSiteSettingStore, // round 8 (W1)
} = {}) => {
  const router = Router();

  // round 8 (W1): contact details, page switches and legal pages. read() never throws; null = the defaults.
  const readSetting = async (name) => {
    try {
      return await getSettingStore(name).read();
    } catch {
      return null;
    }
  };

  const readLegalState = async (name) => {
    try {
      const store = getSettingStore(name);
      return typeof store.readState === "function" ? await store.readState() : null;
    } catch {
      return null;
    }
  };

  router.get("/site-info", async (_req, res) => {
    const [business, switches] = await Promise.all([readSetting("business"), readSetting("switches")]);
    res.set("Cache-Control", `public, max-age=${PUBLIC_MAX_AGE_SECONDS}`);
    res.json({ data: toPublicSiteInfo(business, switches) });
  });

  router.get("/legal/:slug", async (req, res) => {
    const slug = String(req.params.slug || "").trim().toLowerCase();
    if (!isLegalPageSlug(slug)) return res.status(404).json({ message: "That page does not exist." });
    // round 8 (lead): custom = the team saved this page; until then the website shows the old page.
    const [state, business] = await Promise.all([readLegalState(legalSettingName(slug)), readSetting("business")]);
    res.set("Cache-Control", `public, max-age=${PUBLIC_MAX_AGE_SECONDS}`);
    return res.json({ data: toPublicLegalPage(slug, state?.value ?? null, business, { custom: Boolean(state && !state.isDefault) }) });
  });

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

export const createAdminSiteContentRouter = ({
  getStore = getSiteContentStore,
  countDelivered = countDeliveredProjects,
  getSettingStore = getSiteSettingStore, // round 8 (W1)
} = {}) => {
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
      if (error instanceof SiteContentError || error instanceof SiteSettingError) {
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

  // round 8 (W1): contact and business details, page switches, legal pages.
  const settingStoreOf = (req) => {
    const name = String(req.params.name || "");
    if (!isSiteSettingName(name)) throw new SiteSettingError("That website setting does not exist.", 404);
    return { name, store: getSettingStore(name) };
  };

  const respondSetting = async (res, name, store) => {
    const [state, history] = await Promise.all([store.get(), store.history({ limit: 20 }).catch(() => [])]);
    res.set("Cache-Control", "no-store");
    res.json({ data: { name, ...state, limits: SITE_SETTING_LIMITS, history } });
  };

  router.get(
    "/settings/:name",
    handle(async (req, res) => {
      const { name, store } = settingStoreOf(req);
      await respondSetting(res, name, store);
    }),
  );

  router.put(
    "/settings/:name",
    handle(async (req, res) => {
      const { name, store } = settingStoreOf(req);
      await store.set(req.body?.value, { userId: userIdOf(req), note: req.body?.note });
      await respondSetting(res, name, store);
    }),
  );

  router.post(
    "/settings/:name/restore",
    handle(async (req, res) => {
      const { name, store } = settingStoreOf(req);
      await store.restore(req.body?.versionId, { userId: userIdOf(req) });
      await respondSetting(res, name, store);
    }),
  );

  return router;
};

export const publicSiteContentRouter = createPublicSiteContentRouter();
export const adminSiteContentRouter = createAdminSiteContentRouter();
