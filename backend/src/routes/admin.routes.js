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
  exportAiUsage,
  getAiUsageBreakdown,
  getAiUsageOptions,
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
router.get("/ai-usage/breakdown", getAiUsageBreakdown);
router.get("/ai-usage/options", getAiUsageOptions);
router.get("/ai-usage/export", exportAiUsage);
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
// round 6 (R3): Admin → Freelancers, filtered / sorted / paged on the server (was 1000 full profiles to the browser)
import { getFreelancerDirectoryHandler } from "../controllers/admin-freelancers.controller.js";
router.get("/freelancers/directory", getFreelancerDirectoryHandler);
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
// round 4 (D): projects and accounts in admin. Before GET /projects/:projectId so /projects/expert-options is not
// read as a project id. Delete / cancel (single and bulk, reason, 7-day restore), create a project (internal or
// not), bulk change of project manager, voided (test) payments; accounts: delete (soft), test flag, Open to Work
// switch, team member as expert, duplicates and merge.
import {
  bulkChangeProjectManager,
  createAdminProject,
  getAdminProjectPayments,
  listAdminProjectExpertOptions,
  removeAdminProjects,
  restoreAdminProject,
  undoAdminProjectPaymentVoid,
  voidAdminProjectPayment,
} from "../controllers/admin-projects.controller.js";
import {
  addTeamExpertAccount,
  deleteUserAccount,
  listDuplicateAccounts,
  mergeUserAccounts,
  previewAccountMerge,
  setUserOpenToWork,
  setUserTestAccount,
} from "../controllers/admin-accounts.controller.js";
router.get("/projects/expert-options", listAdminProjectExpertOptions);
router.post("/projects", createAdminProject);
router.post("/projects/remove", removeAdminProjects);
router.post("/projects/bulk-manager", bulkChangeProjectManager);
router.post("/projects/:projectId/restore", restoreAdminProject);
router.get("/projects/:projectId/payments", getAdminProjectPayments);
router.post("/projects/:projectId/payments/void", voidAdminProjectPayment);
router.post("/projects/:projectId/payments/voids/:voidId/undo", undoAdminProjectPaymentVoid);
router.post("/users/:userId/delete-account", deleteUserAccount);
router.patch("/users/:userId/test-account", setUserTestAccount);
router.patch("/users/:userId/open-to-work", setUserOpenToWork);
router.post("/team-experts", addTeamExpertAccount);
router.get("/accounts/duplicates", listDuplicateAccounts);
router.get("/accounts/merge-preview", previewAccountMerge);
router.post("/accounts/merge", mergeUserAccounts);
// round 8 (P2): bulk "Shift end date" on Admin → Projects, and a team member's login and alert email.
import { bulkShiftProjectDates } from "../controllers/admin-projects.controller.js";
import { getAdminUserEmails, updateAdminUserEmails } from "../controllers/admin-user-emails.controller.js";
router.post("/projects/bulk-shift-dates", bulkShiftProjectDates);
router.get("/users/:userId/emails", getAdminUserEmails);
router.patch("/users/:userId/emails", updateAdminUserEmails);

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

// round 4 (C2): "Project manager per service" + "Max active projects per manager" (Save, History, Restore).
import { adminPmSettingsRouter } from "./admin-pm-settings.routes.js";
router.use("/pm-settings", adminPmSettingsRouter);

// round 6 (R4): Admin → Services → "Words clients use" for the WhatsApp bot (Save, History, Restore).
import { adminServiceWordsRouter } from "./admin-service-words.routes.js";
router.use("/service-words", adminServiceWordsRouter);

// round 4 (E1): "Website content" (hero texts, projects-delivered badge, testimonials, website chat style): Save, History, Restore.
import { adminSiteContentRouter } from "./site-content.routes.js";
router.use("/site-content", adminSiteContentRouter);

// round 4 (C1): expert review (approve / reject with reason, KYC), "Profile needed before approval",
// "Expert matching rules" (+ why each expert was shown) and the internal team: Save, History, Restore.
import { adminExpertsRouter } from "./admin-experts.routes.js";
router.use("/experts", adminExpertsRouter);

// round 4 (B2): WhatsApp Inbox leads and test numbers: archive / restore a chat, reset a test number, void a 20% record.
import {
  archiveWhatsappChat,
  listArchivedWhatsappChats,
  resetWhatsappNumber,
  voidWhatsappPrepayment
} from "../controllers/adminWhatsappLeads.controller.js";
router.get("/whatsapp/archived", listArchivedWhatsappChats);
router.post("/whatsapp/conversations/:phone/archive", archiveWhatsappChat);
router.post("/whatsapp/conversations/:phone/reset", resetWhatsappNumber);
router.post("/whatsapp/conversations/:phone/payments/:prepaymentId/void", voidWhatsappPrepayment);

// round 4 (E2): Emails (on/off, words, merged repeats, test), AI cost and budget, contact inquiry status /
// reply / settings, the Problems queue, the project timeline. Routes listed in admin-ops.routes.js.
import { adminOpsRouter } from "./admin-ops.routes.js";
router.use(adminOpsRouter);

// round 8 (P3): email health (Admin → Emails → Sent and failed), expert profile reminders (Admin → Expert rules)
// and the WhatsApp spend settings (Admin → WhatsApp Analytics). Routes listed in admin-health.routes.js.
import { adminHealthRouter } from "./admin-health.routes.js";
router.use(adminHealthRouter);

// round 8 (W2): Admin → Blogs and SEO → Page titles (Save, History, Restore).
import { adminPageSeoRouter } from "./page-seo.routes.js";
router.use("/page-seo", adminPageSeoRouter);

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



