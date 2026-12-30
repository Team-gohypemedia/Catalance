// Admin API for the commission setting (modules/projects/commission-setting.js).
// Mounted at /api/admin/commission behind requireAuth + requireAdmin (admin.routes.js).
//
//   GET  /            → { data: { percent, defaultPercent, min, max, isDefault, updatedAt, history } }
//   PUT  /            { percent, note? } → same shape (new projects use the new percent)
//   POST /restore     { versionId }      → same shape

import { Router } from "express";
import {
  CommissionSettingError,
  getCommissionSettingStore,
} from "../modules/projects/commission-setting.js";

export const createAdminCommissionRouter = ({ getStore = getCommissionSettingStore } = {}) => {
  const router = Router();
  const userIdOf = (req) => req.user?.sub || req.user?.id || null;

  const respond = async (res, store) => {
    const [state, history] = await Promise.all([store.get(), store.history({ limit: 20 }).catch(() => [])]);
    res.json({ data: { ...state, history } });
  };

  const handle = (work) => async (req, res) => {
    try {
      await work(req, res);
    } catch (error) {
      if (error instanceof CommissionSettingError) {
        return res.status(error.statusCode || 400).json({ message: error.message });
      }
      console.error("[admin-commission]", error?.message || error);
      return res.status(500).json({ message: "Could not load or save the commission. Please try again." });
    }
  };

  router.get("/", handle(async (_req, res) => respond(res, getStore())));

  router.put(
    "/",
    handle(async (req, res) => {
      const store = getStore();
      await store.set(req.body?.percent, { userId: userIdOf(req), note: req.body?.note });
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

export const adminCommissionRouter = createAdminCommissionRouter();
