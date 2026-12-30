import { Router } from "express";

import {
  getDashboardStats,
  getContactInquiries,
  getUsers,
  updateUserRole,
  updateUserStatus,
  updateUserVerification,
  getUserDetails,
  getProjects,
  getProjectDetails,
  getServices,
  upsertService,
  getServiceQuestions,
  upsertQuestion,
  reorderQuestions,
  deleteQuestion,
  importServiceQuestions,
  listServiceQuestionVersions,
  restoreServiceQuestionVersion,
  createProjectManager,
  updateProjectManager,
  updateProjectManagerProfile,
  updateProjectManagerNotification,
  markAllProjectManagerNotificationsRead,
  updateProjectManagerReport,
  createProjectManagerMeeting,
  updateProjectManagerMeeting,
  approveProjectManagerMilestone,
  finalizeProjectManagerHandover,
  getProjectManagerProjectDetails,
  getProjectManagerProjectMessages,
  sendProjectManagerProjectMessage,
  getFreelancerLimits,
  updateFreelancerLimit,
  getSeoTeamMembers,
  createSeoTeamMember,
  updateSeoTeamMember,
  deleteSeoTeamMember,
} from "../controllers/admin.controller.js";

import {
  cancelWhatsappPayLink,
  getWhatsappAnalytics,
  getWhatsappConversations,
  getWhatsappFunnel,
  getWhatsappLeadPanel,
  getWhatsappMessagesByPhone,
  handBackWhatsappChat,
  listWhatsappTakeovers,
  resendWhatsappPayLink,
  sendWhatsappReply,
  takeOverWhatsappChat,
} from "../controllers/adminWhatsapp.controller.js";

import {
  archiveFreelancerOnboardingSubmission,
  createFreelancerOnboardingSubmission,
  getFreelancerOnboardingSubmission,
  listFreelancerOnboardingSubmissions,
  updateFreelancerOnboardingStatus,
  updateFreelancerOnboardingSubmission,
} from "../controllers/adminFreelancerOnboarding.controller.js";

import {
  deleteAdminBlog,
  getAdminBlogById,
  getAdminBlogs,
  upsertAdminBlog,
} from "../controllers/blog.controller.js";

import {
  getServicesActivity,
  getServicesActivitySessionDetail,
} from "../controllers/adminServicesActivity.controller.js";

import { requireAuth } from "../middlewares/require-auth.js";
import { requireAdmin } from "../middleware/admin.middleware.js";
import { adminEngagementRouter } from "../modules/engagement/routes/adminEngagement.routes.js";
import { validateResource } from "../middlewares/validate-resource.js";

import {
  listFreelancerOnboardingSchema,
  onboardingStatusActionSchema,
  onboardingSubmissionIdParamsSchema,
  onboardingSubmissionWriteSchema,
} from "../modules/users/admin-freelancer-onboarding.schema.js";
import {
  getAdminFreelancerOnboardingContent,
  updateAdminFreelancerOnboardingContent,
} from "../controllers/freelancerOnboardingContent.controller.js";
import {
  listUserRequests,
  approveUserRequest,
  rejectUserRequest,
} from "../controllers/userRequest.controller.js";

import {
  getAdminMarketplaceFilters,
  createAdminService,
  updateAdminService,
  deleteAdminService,
  createAdminSubCategory,
  updateAdminSubCategory,
  deleteAdminSubCategory,
  createAdminTool,
  updateAdminTool,
  deleteAdminTool,
} from "../controllers/adminMarketplaceFilters.controller.js";
import {
  getAiUsageRecords,
  getAiUsageSummary,
} from "../controllers/adminAiUsage.controller.js";

const router = Router();

router.use(requireAuth, requireAdmin);
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store, max-age=0");
  res.set("Pragma", "no-cache");
  res.set("Expires", "0");
  next();
});

router.get("/stats", getDashboardStats);
router.get("/ai-usage/summary", getAiUsageSummary);
router.get("/ai-usage", getAiUsageRecords);
router.get("/contact-inquiries", getContactInquiries);
router.get(
  "/freelancer-onboarding",
  validateResource(listFreelancerOnboardingSchema),
  listFreelancerOnboardingSubmissions
);
router.post(
  "/freelancer-onboarding",
  validateResource(onboardingSubmissionWriteSchema),
  createFreelancerOnboardingSubmission
);
router.get(
  "/freelancer-onboarding/:submissionId",
  validateResource(onboardingSubmissionIdParamsSchema),
  getFreelancerOnboardingSubmission
);
router.put(
  "/freelancer-onboarding/:submissionId",
  validateResource(onboardingSubmissionWriteSchema),
  updateFreelancerOnboardingSubmission
);
router.patch(
  "/freelancer-onboarding/:submissionId/status",
  validateResource(onboardingStatusActionSchema),
  updateFreelancerOnboardingStatus
);
router.delete(
  "/freelancer-onboarding/:submissionId",
  validateResource(onboardingSubmissionIdParamsSchema),
  archiveFreelancerOnboardingSubmission
);
router.get("/users", getUsers);
router.get("/users/:userId", getUserDetails);
router.post("/project-managers", createProjectManager);
router.patch("/project-managers/:userId", updateProjectManager);
router.patch("/project-managers/:userId/profile", updateProjectManagerProfile);
router.patch("/project-managers/:userId/notifications/:notificationId", updateProjectManagerNotification);
router.post("/project-managers/:userId/notifications/mark-all-read", markAllProjectManagerNotificationsRead);
router.patch("/project-managers/:userId/reports/:reportId", updateProjectManagerReport);
router.post("/project-managers/:userId/meetings", createProjectManagerMeeting);
router.patch("/project-managers/:userId/meetings/:meetingId", updateProjectManagerMeeting);
router.post("/project-managers/:userId/projects/:projectId/milestone-approval", approveProjectManagerMilestone);
router.post("/project-managers/:userId/projects/:projectId/finalize-handover", finalizeProjectManagerHandover);
router.get("/project-managers/:userId/projects/:projectId/details", getProjectManagerProjectDetails);
router.get("/project-managers/:userId/projects/:projectId/messages", getProjectManagerProjectMessages);
router.post("/project-managers/:userId/projects/:projectId/messages", sendProjectManagerProjectMessage);
router.get("/projects", getProjects);
router.get("/projects/:projectId", getProjectDetails);
router.patch("/users/:userId/role", updateUserRole);
router.patch("/users/:userId/status", updateUserStatus);
router.patch("/users/:userId/verification", updateUserVerification);
router.get("/freelancer-limits", getFreelancerLimits);
router.put("/freelancer-limits/:userId", updateFreelancerLimit);

// Service Management Routes
router.get("/services", getServices);
router.post("/services", upsertService);
router.get("/services/:serviceId/questions", getServiceQuestions);
router.post("/services/:serviceId/questions", upsertQuestion);
router.post("/services/:serviceId/questions/reorder", reorderQuestions);
router.delete("/services/:serviceId/questions/:id", deleteQuestion);
router.post("/services/:serviceId/questions/import", importServiceQuestions);
// Undo for Service Questions: the copies kept before each change, and putting one back.
router.get("/services/:serviceId/questions/versions", listServiceQuestionVersions);
router.post("/services/:serviceId/questions/versions/:versionId/restore", restoreServiceQuestionVersion);
router.get("/freelancer-onboarding-content", getAdminFreelancerOnboardingContent);
router.put("/freelancer-onboarding-content", updateAdminFreelancerOnboardingContent);

router.get("/blogs", getAdminBlogs);
router.get("/blogs/:blogId", getAdminBlogById);
router.post("/blogs", upsertAdminBlog);
router.delete("/blogs/:blogId", deleteAdminBlog);

router.get("/seo-team", getSeoTeamMembers);
router.post("/seo-team", createSeoTeamMember);
router.patch("/seo-team/:userId", updateSeoTeamMember);
router.delete("/seo-team/:userId", deleteSeoTeamMember);

router.get("/user-requests", listUserRequests);
router.patch("/user-requests/:id/approve", approveUserRequest);
router.patch("/user-requests/:id/reject", rejectUserRequest);

router.use("/engagement", adminEngagementRouter);

// Marketplace Filters Management
router.get("/marketplace-filters", getAdminMarketplaceFilters);
router.post("/marketplace-filters/services", createAdminService);
router.put("/marketplace-filters/services/:id", updateAdminService);
router.delete("/marketplace-filters/services/:id", deleteAdminService);
router.post("/marketplace-filters/sub-categories", createAdminSubCategory);
router.put("/marketplace-filters/sub-categories/:id", updateAdminSubCategory);
router.delete("/marketplace-filters/sub-categories/:id", deleteAdminSubCategory);
router.post("/marketplace-filters/tools", createAdminTool);
router.put("/marketplace-filters/tools/:id", updateAdminTool);
router.delete("/marketplace-filters/tools/:id", deleteAdminTool);

// Services Activity & Drop-off Tracker Routes
router.get("/services-activity", getServicesActivity);
router.get("/services-activity/:sessionId", getServicesActivitySessionDetail);

// WhatsApp Inbox & Analytics Dashboard Routes
router.get("/whatsapp/conversations", getWhatsappConversations);
router.get("/whatsapp/conversations/:phone", getWhatsappMessagesByPhone);
router.get("/whatsapp/conversations/:phone/lead", getWhatsappLeadPanel);
// One proposal's payment link: send it again, or cancel it (never a paid one).
router.post("/whatsapp/conversations/:phone/payments/:prepaymentId/resend", resendWhatsappPayLink);
router.post("/whatsapp/conversations/:phone/payments/:prepaymentId/cancel", cancelWhatsappPayLink);
router.post("/whatsapp/send", sendWhatsappReply);
router.get("/whatsapp/analytics", getWhatsappAnalytics);
router.get("/whatsapp/funnel", getWhatsappFunnel);
// Take over a chat (the bot stays quiet for it) and hand it back.
router.get("/whatsapp/takeovers", listWhatsappTakeovers);
router.post("/whatsapp/takeovers", takeOverWhatsappChat);
router.delete("/whatsapp/takeovers/:phone", handBackWhatsappChat);

import {
  getAdminPayoutRequests,
  updateAdminPayoutRequestStatus
} from "../controllers/payoutRequest.controller.js";
import { adminCommissionRouter } from "./admin-commission.routes.js";

// Payout Requests Management
router.get("/payout-requests", getAdminPayoutRequests);
router.patch("/payout-requests/:id/status", updateAdminPayoutRequestStatus);

// Commission (the share Catalance keeps of each new project): Save, History, Restore. WS-F4
router.use("/commission", adminCommissionRouter);

// Manual trigger for testing Profile Completion Reminders
router.all("/trigger-profile-reminders", async (req, res) => {
  try {
    const { sendDailyFreelancerProfileReminders } = await import("../services/cron.service.js");
    const result = await sendDailyFreelancerProfileReminders();
    res.json({ success: true, message: "Profile completion reminder check executed successfully.", result });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

export default router;



