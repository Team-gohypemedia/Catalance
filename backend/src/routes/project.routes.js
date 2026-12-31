import { Router } from "express";
import {
  createProject,
  listProjects,
  getProject,
  updateProject,
  deleteProject,
  payUpfront,
  createProjectPaymentOrder,
  createUpfrontPaymentOrder,
  verifyProjectPayment,
  verifyUpfrontPayment,
  payProjectInstallment,
  recordProjectPaymentWithoutRazorpay,
  getProjectPaymentOptions,
  completeProject,
  requestFreelancerChange,
  submitProjectFreelancerReview,
  autoSendProjectProposal,
  sendProjectToFreelancers,
} from "../controllers/project.controller.js";
import { requireAuth } from "../middlewares/require-auth.js";
import { validateResource } from "../middlewares/validate-resource.js";
import { createProjectSchema } from "../modules/projects/project.schema.js";
import { projectRefundsRouter } from "../modules/projects/refunds/refund-router.js";
import { z } from "zod";

export const projectRouter = Router();

const sendToFreelancersSchema = z.object({
  params: z.object({ id: z.string().min(1) }),
  body: z.object({
    freelancerIds: z.array(z.string().trim().min(1).max(64)).min(1).max(5),
  }),
});

projectRouter.get("/", requireAuth, listProjects);
projectRouter.post("/", requireAuth, validateResource(createProjectSchema), createProject);
projectRouter.get("/:id", requireAuth, getProject);
projectRouter.patch("/:id", requireAuth, updateProject);
projectRouter.delete("/:id", requireAuth, deleteProject);
projectRouter.post("/:id/auto-send", requireAuth, autoSendProjectProposal);
projectRouter.post(
  "/:id/send-to-freelancers",
  requireAuth,
  validateResource(sendToFreelancersSchema),
  sendProjectToFreelancers,
);
projectRouter.post("/:id/complete", requireAuth, completeProject);
projectRouter.post("/:id/payments/order", requireAuth, createProjectPaymentOrder);
projectRouter.post("/:id/payments/verify", requireAuth, verifyProjectPayment);
projectRouter.post("/:id/payments/direct", requireAuth, payProjectInstallment);
// Asked before paying: may this viewer skip Razorpay (subadmin), and what is due.
projectRouter.get("/:id/payments/options", requireAuth, getProjectPaymentOptions);
// Subadmin only: mark the due installment as received without Razorpay.
projectRouter.post("/:id/payments/manual", requireAuth, recordProjectPaymentWithoutRazorpay);
// Refunds from the project page (admin or the project's PM): modules/projects/refunds/refund-router.js.
projectRouter.use("/:id/refunds", projectRefundsRouter);
projectRouter.post("/:id/pay-upfront/order", requireAuth, createUpfrontPaymentOrder);
projectRouter.post("/:id/pay-upfront/verify", requireAuth, verifyUpfrontPayment);
projectRouter.post("/:id/pay-upfront", requireAuth, payUpfront);
projectRouter.post("/:id/request-freelancer-change", requireAuth, requestFreelancerChange);
projectRouter.post("/:id/freelancer-review", requireAuth, submitProjectFreelancerReview);

// Project Manager Upgrade Routes
import {
    getKanbanTasks,
    createKanbanTask,
    updateKanbanTask,
    generateMicroTasks,
    releaseEscrow,
    pauseProject,
    resumeProject,
    removeFreelancer,
    reassignFreelancer
} from "../controllers/project.controller.js";

projectRouter.get("/:id/tasks", requireAuth, getKanbanTasks);
projectRouter.post("/:id/tasks", requireAuth, createKanbanTask);
projectRouter.patch("/:id/tasks/:taskId", requireAuth, updateKanbanTask);
projectRouter.post("/:id/tasks/generate", requireAuth, generateMicroTasks);

projectRouter.post("/:id/escrow/release", requireAuth, releaseEscrow);

// Admin or the project's PM: { reason? } (at most 300 characters); the client and the expert are told.
projectRouter.post("/:id/pause", requireAuth, pauseProject);
projectRouter.post("/:id/resume", requireAuth, resumeProject);
projectRouter.post("/:id/remove-freelancer", requireAuth, removeFreelancer);
projectRouter.post("/:id/reassign-freelancer", requireAuth, reassignFreelancer);

// WS-E: change the expert (same project, same chat, money split kept), Admin and the project's PM.
import { changeProjectExpert, listExpertChangeCandidates } from "../controllers/project-expert-change.controller.js";
projectRouter.get("/:id/change-freelancer/candidates", requireAuth, listExpertChangeCandidates);
projectRouter.post("/:id/change-freelancer", requireAuth, changeProjectExpert);


