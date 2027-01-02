import { Router } from "express";
import { healthRouter } from "./health.route.js";
import { userRouter } from "./user.routes.js";
import { authRouter } from "./auth.routes.js";
import { profileRouter } from "./profile.route.js";
import { chatRouter } from "./chat.routes.js";
import { aiRouter } from "./ai.routes.js";
import { projectRouter } from "./project.routes.js";
import { proposalRouter } from "./proposal.routes.js";
import { disputeRouter } from "./dispute.routes.js";
import { appointmentRouter } from "./appointment.routes.js";
import adminRouter from "./admin.routes.js";
import notificationRouter from "./notification.routes.js";
import utilsRoutes from "./utils.routes.js";
import { uploadRouter } from "./upload.routes.js";
import { imageRouter } from "./image.routes.js";
import { paymentRouter } from "./payment.routes.js";
import guestRouter from "./guest.routes.js";
import { contactRouter } from "./contact.routes.js";
import { marketplaceRouter } from "./marketplace.routes.js";
import { matchingRouter } from "./matching.routes.js";
import pmRouter from "./pm.routes.js";
import blogRouter from "./blog.routes.js";
import { onboardingRouter } from "./onboarding.routes.js";
import { whatsappWebhookRouter } from "./whatsapp-webhook.routes.js";
import { whatsappAgentRouter } from "../modules/whatsapp-agent/router.js";
import { aiPmRouter } from "../modules/ai-pm/router.js";
import { userRequestRouter } from "./userRequest.routes.js";
import { payoutRequestRouter } from "./payoutRequest.routes.js";
import { freelancerEngagementRouter } from "../modules/engagement/routes/freelancerEngagement.routes.js";
import { githubRouter } from "./github.routes.js";
import { campusRouter } from "./campus.routes.js";
import { trackingRouter } from "./tracking.routes.js";
import { env } from "../config/env.js";
import devRouter from "./dev.routes.js";

export const apiRouter = Router();

/** A router imported on its first request. A failed import answers 503 and is retried next time. */
const lazyRouter = (load, label) => {
  let loading = null;
  return (req, res, next) => {
    if (!loading) {
      loading = Promise.resolve()
        .then(load)
        .then((router) => {
          if (typeof router !== "function") throw new Error(`${label} not found`);
          return router;
        })
        .catch((error) => {
          loading = null;
          throw error;
        });
    }
    loading.then(
      (router) => router(req, res, next),
      (error) => {
        console.error(`[API] ${label} unavailable:`, error?.message || error);
        if (!res.headersSent) res.status(503).json({ message: "This service is not available right now." });
      }
    );
  };
};

apiRouter.use("/health", healthRouter);
apiRouter.use("/users", userRouter);
apiRouter.use("/auth", authRouter);
apiRouter.use("/profile", profileRouter);
apiRouter.use("/chat", chatRouter);
apiRouter.use("/ai", aiRouter);
apiRouter.use("/projects", projectRouter);
apiRouter.use("/proposals", proposalRouter);
apiRouter.use("/disputes", disputeRouter);
apiRouter.use("/appointments", appointmentRouter);
apiRouter.use("/admin", adminRouter);
apiRouter.use("/notifications", notificationRouter);
apiRouter.use("/utils", utilsRoutes);
apiRouter.use("/upload", uploadRouter);
apiRouter.use("/images", imageRouter);
apiRouter.use("/payments", paymentRouter);
apiRouter.use("/payout-requests", payoutRequestRouter);
apiRouter.use("/guest", guestRouter);
apiRouter.use("/contact", contactRouter);
apiRouter.use("/marketplace", marketplaceRouter);
apiRouter.use("/onboarding", onboardingRouter);
apiRouter.use("/matching", matchingRouter);
apiRouter.use("/pm", pmRouter);
apiRouter.use("/blogs", blogRouter);
apiRouter.use("/webhooks/whatsapp", whatsappWebhookRouter);
apiRouter.use("/whatsapp-agent", whatsappAgentRouter);
// AI PM training (Admin → AI PM Control). Before "/ai-pm" so the AI PM router's AI_PM_ENABLED switch
// does not apply: admins train the AI PM while it is off. Admins only (requireAuth + requireAdmin).
apiRouter.use(
  "/ai-pm/training",
  lazyRouter(async () => (await import("../modules/ai-pm/brain/admin-router.js")).aiPmTrainingRouter, "AI PM training")
);
// AI PM payment points (WS-D): the Payments card and the SOP editor's plan note. Before "/ai-pm": the AI PM
// router strips every money field, and these staff routes show the amounts on purpose.
apiRouter.use(
  "/ai-pm/projects/:projectId/payments",
  lazyRouter(async () => (await import("../modules/ai-pm/payments/payments-router.js")).aiPmProjectPaymentsRouter, "AI PM payments")
);
apiRouter.use(
  "/ai-pm/payments",
  lazyRouter(async () => (await import("../modules/ai-pm/payments/payments-router.js")).aiPmPaymentPlansRouter, "AI PM payment plans")
);
apiRouter.use("/ai-pm", aiPmRouter);
apiRouter.use("/user-requests", userRequestRouter);
apiRouter.use("/engagement", freelancerEngagementRouter);
apiRouter.use("/github", githubRouter);
apiRouter.use("/campus", campusRouter);
apiRouter.use("/tracking", trackingRouter);
// round 4 (E1): homepage content (hero texts, projects-delivered badge, visible testimonials). Public, cached.
apiRouter.use(
  "/site-content",
  lazyRouter(async () => (await import("./site-content.routes.js")).publicSiteContentRouter, "Website content")
);

// round 8 (W2): page titles and descriptions. Public, cached.
apiRouter.use(
  "/page-seo",
  lazyRouter(async () => (await import("./page-seo.routes.js")).publicPageSeoRouter, "Page titles")
);

if (env.NODE_ENV !== "production") {
  apiRouter.use("/dev", devRouter);
}
