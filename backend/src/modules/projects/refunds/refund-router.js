// HTTP routes for refunds from the project page (WS-F1). Mounted in routes/project.routes.js at
// /api/projects/:id/refunds (mergeParams). Signed in; the service allows only an ADMIN or this project's PROJECT_MANAGER.
//
//   GET  /api/projects/:id/refunds         payments with what can still be refunded, refund history, totals
//   POST /api/projects/:id/refunds         { paymentKey, full, amount (rupees, when not full), reason, idempotencyKey }
//                                          → { refund: { id, status, ... }, overview }
//   POST /api/projects/:id/refunds/sync    ask Razorpay again about unfinished refunds → overview
//
// Never returns keys or secrets. Importing this file loads no env/DB (auth and the service load on first use).

import { Router } from "express";

const defaultGetService = async () => (await import("./refund-service.js")).getProjectRefundService();
const lazyRequireAuth = (req, res, next) =>
  import("../../../middlewares/require-auth.js").then((m) => m.requireAuth(req, res, next)).catch(next);

export const createProjectRefundsRouter = ({ getService = defaultGetService, requireAuth = lazyRequireAuth, logger = console } = {}) => {
  const router = Router({ mergeParams: true });
  const userIdOf = (req) => req.user?.sub || req.user?.id || null;

  const fail = (res, error) => {
    if (error?.name === "RefundError") return res.status(error.status || 400).json({ message: error.message, code: error.code });
    logger?.error?.("[refunds] request failed:", error?.message || error);
    return res.status(500).json({ message: "Something went wrong. Please try again." });
  };

  router.get("/", requireAuth, async (req, res) => {
    try {
      const data = await (await getService()).getOverview({ projectId: req.params.id, userId: userIdOf(req) });
      res.set("Cache-Control", "no-store");
      res.json({ data });
    } catch (error) {
      fail(res, error);
    }
  });

  router.post("/sync", requireAuth, async (req, res) => {
    try {
      const data = await (await getService()).syncProject({ projectId: req.params.id, userId: userIdOf(req) });
      res.set("Cache-Control", "no-store");
      res.json({ data });
    } catch (error) {
      fail(res, error);
    }
  });

  router.post("/", requireAuth, async (req, res) => {
    try {
      const service = await getService();
      const userId = userIdOf(req);
      const result = await service.createRefund({ projectId: req.params.id, userId, input: req.body || {} });
      let overview = null;
      try {
        overview = await service.getOverview({ projectId: req.params.id, userId });
      } catch (error) {
        logger?.warn?.("[refunds] overview after refund failed:", error?.message || error);
      }
      res.status(result.replay ? 200 : 201).json({ data: { refund: result.refund, replay: Boolean(result.replay), overview } });
    } catch (error) {
      fail(res, error);
    }
  });

  return router;
};

export const projectRefundsRouter = createProjectRefundsRouter();
