// HTTP side of "Change the expert" (WS-E). Rules and side effects: modules/projects/project-expert-change.js.
//   GET  /api/projects/:id/change-freelancer/candidates?search=   active experts to choose from
//   POST /api/projects/:id/change-freelancer { freelancerId, reason }
//        200 { data: { changed: true, ... } }, or 202 { data: { approvalRequired: true, ... } } when a project
//        manager is past the direct limit and an admin must approve.

import { asyncHandler } from "../utils/async-handler.js";
import { prisma } from "../lib/prisma.js";
import { sendNotificationToUser } from "../lib/notification-util.js";
import { syncFreelancerOpenToWorkStatus } from "../lib/freelancer-open-to-work.js";
import { notifyAiPmExpertChanged } from "../lib/ai-pm-expert-hook.js";
import { createExpertChangeService } from "../modules/projects/project-expert-change.js";

let service = null;
const getService = () => {
  if (!service) {
    service = createExpertChangeService({
      prisma,
      notifyUser: sendNotificationToUser,
      syncOpenToWork: (freelancerId) => (freelancerId ? syncFreelancerOpenToWorkStatus(freelancerId) : null),
      onExpertChanged: notifyAiPmExpertChanged,
    });
  }
  return service;
};

export const listExpertChangeCandidates = asyncHandler(async (req, res) => {
  const data = await getService().listCandidates({
    projectId: req.params.id,
    actorId: req.user?.sub,
    search: typeof req.query?.search === "string" ? req.query.search : "",
  });
  res.json({ data });
});

export const changeProjectExpert = asyncHandler(async (req, res) => {
  const data = await getService().changeExpert({
    projectId: req.params.id,
    actorId: req.user?.sub,
    freelancerId: req.body?.freelancerId,
    reason: req.body?.reason,
  });
  if (data?.approvalRequired) {
    res.status(202).json({ data, message: data.message });
    return;
  }
  res.json({ data, message: data?.message || "The expert was changed." });
});
