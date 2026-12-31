import { Router } from "express";
import { requireAuth } from "../middlewares/require-auth.js";
import { requirePm } from "../middleware/pm.middleware.js";
import {
  getDashboard,
  getAssignedProjects,
  updateProfileRequest,
  getActiveProfileUpdateRequest,
  createMilestoneApproval,
  getEscalations,
  submitEscalation,
  getInternalReviews,
  submitInternalReview,
  verifyProjectClosure,
} from "../controllers/pm.controller.js";
import {
  getPmDashboardSummary,
  getPmUpcomingMeetings,
  getPmProjectDetails,
  getPmProjectMessages,
  sendPmProjectMessage,
  listPmConversations,
  listPmUsers,
  getPmProjectMilestones,
  listPmMeetings,
  detectPmMeetingConflicts,
  createPmMeeting,
  reschedulePmMeeting,
  searchPmFreelancers,
  getPmFreelancerDetails,
  invitePmFreelancer,
  replacePmProjectFreelancer,
  getPmProfileSummary,
  createPmReport,
  listPmReports,
  getPmReportDetails,
  createPmProjectSetup,
  getPmNotificationSnapshot,
  updatePmProjectSop,
  approvePmProjectSop,
  holdPmProjectSop,
  holdPmProjectTask,
  approvePmProjectTask,
  editPmProject,
  previewPmProjectEdit,
  exportPmReport,
} from "../controllers/pm.module.controller.js";
import { getPmChatSummary } from "../controllers/pm-chat-summary.controller.js";
import { getPmClientPage, getPmExpertLoads, getPmExpertWork } from "../controllers/pm-people.controller.js";
import {
  listPmManagers,
  assignProjectPm,
  giveProjectBackToAi,
  getProjectManagerHistory,
} from "../controllers/pm-assign.controller.js";
import { getAlertSetup, updateWhatsapp } from "../controllers/pm-alert-setup.controller.js";
import { getPmHome, getPmProjectHealth } from "../controllers/pm-home.controller.js";

const pmRouter = Router();

pmRouter.use(requireAuth, requirePm);

pmRouter.get("/dashboard", getDashboard);
pmRouter.get("/dashboard/summary", getPmDashboardSummary);
pmRouter.get("/dashboard/upcoming-meetings", getPmUpcomingMeetings);
// The home screen (every project's health, counts and filters) and one project's health.
pmRouter.get("/home", getPmHome);
pmRouter.get("/projects/:id/health", getPmProjectHealth);
pmRouter.get("/projects", getAssignedProjects);
pmRouter.get("/projects/:id/details", getPmProjectDetails);
pmRouter.get("/projects/:id/messages", getPmProjectMessages);
pmRouter.post("/projects/:id/messages", sendPmProjectMessage);
// The two-line summary at the top of the chat (the project's PM or an admin only).
pmRouter.get("/projects/:id/chat-summary", getPmChatSummary);
pmRouter.get("/projects/:id/milestones", getPmProjectMilestones);
pmRouter.get("/conversations", listPmConversations);
pmRouter.get("/users", listPmUsers);
pmRouter.put("/projects/:id/sop", updatePmProjectSop);
pmRouter.post("/projects/:id/approve-sop", approvePmProjectSop);
pmRouter.post("/projects/:id/hold-sop", holdPmProjectSop);
pmRouter.post("/projects/:id/tasks/hold", holdPmProjectTask);
pmRouter.post("/projects/:id/tasks/approve", approvePmProjectTask);
// Edit title, description, timeline and price; the preview shows a new price's effect, saving nothing.
pmRouter.get("/projects/:id/edit-preview", previewPmProjectEdit);
pmRouter.patch("/projects/:id/edit", editPmProject);
// Assign a human PM (the AI hands the chat over), give it back to the AI, and who managed the project.
pmRouter.get("/managers", listPmManagers);
pmRouter.post("/projects/:id/assign-pm", assignProjectPm);
pmRouter.post("/projects/:id/give-back-to-ai", giveProjectBackToAi);
pmRouter.get("/projects/:id/manager-history", getProjectManagerHistory);

pmRouter.get("/meetings", listPmMeetings);
pmRouter.post("/meetings/conflicts", detectPmMeetingConflicts);
pmRouter.post("/meetings", createPmMeeting);
pmRouter.patch("/meetings/:id/reschedule", reschedulePmMeeting);

pmRouter.get("/freelancers", searchPmFreelancers);
pmRouter.get("/freelancers/:id", getPmFreelancerDetails);
pmRouter.post("/freelancers/:freelancerId/invite", invitePmFreelancer);
pmRouter.post("/projects/:id/replace-freelancer", replacePmProjectFreelancer);

// One expert's work (projects, late tasks, reply time, load), experts' loads for Find experts, one client's page.
pmRouter.get("/experts/load", getPmExpertLoads);
pmRouter.get("/experts/:id/work", getPmExpertWork);
pmRouter.get("/clients/:id", getPmClientPage);

// The viewer's own alert setup: is there a WhatsApp number for alerts (masked), and may they save one.
pmRouter.get("/me/alert-setup", getAlertSetup);
pmRouter.put("/me/whatsapp", updateWhatsapp);

pmRouter.get("/profile", getPmProfileSummary);
pmRouter.post("/profile-request", updateProfileRequest);
pmRouter.post("/profile-update-request", updateProfileRequest);
pmRouter.get("/profile-update-request/active", getActiveProfileUpdateRequest);

pmRouter.post("/projects/:id/milestone-approval", createMilestoneApproval);
pmRouter.post("/projects/:id/closure-verify", verifyProjectClosure);
pmRouter.post("/projects/:id/finalize-handover", verifyProjectClosure);
pmRouter.post("/projects/setup", createPmProjectSetup);

pmRouter.get("/escalations", getEscalations);
pmRouter.post("/projects/:id/escalate", submitEscalation);
pmRouter.post("/escalate", submitEscalation);

pmRouter.get("/reports", listPmReports);
pmRouter.post("/reports", createPmReport);
// CSV download (before /reports/:id, which would take "export" as an id).
pmRouter.get("/reports/export", exportPmReport);
pmRouter.get("/reports/:id", getPmReportDetails);

pmRouter.get("/reviews/:freelancerId", getInternalReviews);
pmRouter.post("/reviews", submitInternalReview);
pmRouter.post("/freelancers/:freelancerId/internal-review", submitInternalReview);

pmRouter.get("/notifications", getPmNotificationSnapshot);

export default pmRouter;
