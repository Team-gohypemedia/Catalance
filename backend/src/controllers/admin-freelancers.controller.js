// Admin → Freelancers (round 6, R3): GET /api/admin/freelancers/directory (requireAuth + requireAdmin,
// admin.routes.js). Query: tab, page, limit (number or ALL), search, status, profileStatus, working, completion,
// step, availability, service, sort. Answer: { users, pagination, stats, analytics }
// (modules/admin-ops/freelancers/freelancer-directory.js).
import { asyncHandler } from "../utils/async-handler.js";
import { getFreelancerDirectory } from "../modules/admin-ops/freelancers/freelancer-directory.js";

export const createFreelancerDirectoryHandler = ({ getDirectory = getFreelancerDirectory } = {}) =>
  asyncHandler(async (req, res) => {
    const data = await getDirectory().list(req.query || {});
    res.json({ data });
  });

export const getFreelancerDirectoryHandler = createFreelancerDirectoryHandler();
