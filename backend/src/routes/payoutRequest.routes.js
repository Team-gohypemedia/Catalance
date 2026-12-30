import { Router } from "express";
import { requireAuth } from "../middlewares/require-auth.js";
import {
  getFreelancerPaymentDetails,
  updateFreelancerPaymentDetails,
  createPayoutRequest,
  getMyPayoutRequests,
  getMyPayoutEarnings,
  getAdminPayoutRequests,
  updateAdminPayoutRequestStatus
} from "../controllers/payoutRequest.controller.js";

const router = Router();

// Freelancer routes
router.get("/details", requireAuth, getFreelancerPaymentDetails);
router.put("/details", requireAuth, updateFreelancerPaymentDetails);
router.post("/request", requireAuth, createPayoutRequest);
router.get("/request/my", requireAuth, getMyPayoutRequests);
// What is payable now, part by part (payouts are tied to the client's approvals). WS-F4
router.get("/earnings", requireAuth, getMyPayoutEarnings);

// Admin routes
router.get("/admin/payout-requests", requireAuth, getAdminPayoutRequests);
router.patch("/admin/payout-requests/:id/status", requireAuth, updateAdminPayoutRequestStatus);

export const payoutRequestRouter = router;
