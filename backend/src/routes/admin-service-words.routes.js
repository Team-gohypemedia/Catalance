// Admin API for "Words clients use" (round 6, R4): the words clients type for each service, which the
// WhatsApp bot uses to know the service ("I need an app for my gym" → Mobile App Development).
// Mounted at /api/admin/service-words behind requireAuth + requireAdmin (admin.routes.js).
// Screen: Admin → Services → a service → "Words clients use" (ServiceClientWordsCard.jsx).
//
//   GET  /                     → { data: { services: [{ slug, name, active, words, isDefault }] } }
//   GET  /:slug                → { data: { slug, name, words, builtIn, isDefault, updatedAt, history } }
//   PUT  /:slug                { words: [..] | "one per line", note? } → same shape (empty = the built-in words)
//   POST /:slug/restore        { versionId }                         → same shape
// history: [{ id, summary, note, createdById, createdAt }] (newest first; a copy is kept before every save).

import { Router } from "express";
import { SettingError } from "../modules/admin-ops/versioned-setting.js";
import { builtInServiceWords } from "../modules/whatsapp-agent/question-flow.js";
import { getServiceWordsStore } from "../modules/whatsapp-agent/service-words.js";

export const createAdminServiceWordsRouter = ({
  getStore = getServiceWordsStore,
  getPrisma = async () => (await import("../lib/prisma.js")).prisma,
} = {}) => {
  const router = Router();
  const userIdOf = (req) => req.user?.sub || req.user?.id || null;

  const handle = (work) => async (req, res) => {
    try {
      await work(req, res);
    } catch (error) {
      if (error instanceof SettingError) return res.status(error.statusCode || 400).json({ message: error.message });
      console.error("[admin-service-words]", error?.message || error);
      return res.status(500).json({ message: "Could not load or save the words clients use. Please try again." });
    }
  };

  /** The Admin → Services service by its slug (404 when there is none). */
  const serviceOf = async (slug) => {
    const value = String(slug ?? "").trim();
    const db = await getPrisma();
    const service = value ? await db.service.findUnique({ where: { slug: value }, select: { slug: true, name: true, active: true } }) : null;
    if (!service) throw new SettingError("That service was not found. Refresh Admin → Services and try again.", 404);
    return service;
  };

  const shape = (service, state) => ({ ...state, slug: service.slug, name: service.name, active: service.active !== false });

  router.get(
    "/",
    handle(async (_req, res) => {
      const db = await getPrisma();
      const services = await db.service.findMany({ select: { slug: true, name: true, active: true }, orderBy: { name: "asc" } });
      const saved = await getStore().savedMap();
      res.json({
        data: {
          services: (services || []).map((service) => ({
            slug: service.slug,
            name: service.name,
            active: service.active !== false,
            words: saved[service.slug] || builtInServiceWords({ id: service.slug, name: service.name }),
            isDefault: !saved[service.slug],
          })),
        },
      });
    }),
  );

  router.get(
    "/:slug",
    handle(async (req, res) => {
      const service = await serviceOf(req.params.slug);
      res.json({ data: shape(service, await getStore().forService({ id: service.slug, name: service.name })) });
    }),
  );

  router.put(
    "/:slug",
    handle(async (req, res) => {
      const service = await serviceOf(req.params.slug);
      const words = req.body?.words;
      if (words !== undefined && words !== null && !Array.isArray(words) && typeof words !== "string") {
        throw new SettingError("Send the words as a list, or as text with one word or phrase per line.");
      }
      const state = await getStore().save({ id: service.slug, name: service.name }, words ?? [], { userId: userIdOf(req), note: req.body?.note });
      res.json({ data: shape(service, state) });
    }),
  );

  router.post(
    "/:slug/restore",
    handle(async (req, res) => {
      const service = await serviceOf(req.params.slug);
      const state = await getStore().restore({ id: service.slug, name: service.name }, req.body?.versionId, { userId: userIdOf(req) });
      res.json({ data: shape(service, state) });
    }),
  );

  return router;
};

export const adminServiceWordsRouter = createAdminServiceWordsRouter();
