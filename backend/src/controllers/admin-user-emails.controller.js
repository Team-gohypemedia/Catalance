// Round 8 (P2): Admin → Project managers (and Admin → Users → a team member) → "Login and alert email".
// Routes (admin.routes.js, block "round 8 (P2)", behind requireAuth + requireAdmin):
//   GET   /api/admin/users/:userId/emails                         → { data: { id, fullName, email, alertEmail, alertsGoTo, alertEmailReady } }
//   PATCH /api/admin/users/:userId/emails { email?, alertEmail? } → the same + { changed, notices }
// The rules live in modules/users/staff-emails.js.

import { asyncHandler } from "../utils/async-handler.js";
import { AppError } from "../utils/app-error.js";

const actorIdOf = (req) => req.user?.sub || req.user?.id || null;

const deps = {
  getService: async () => {
    const [{ prisma }, { createStaffEmails }] = await Promise.all([import("../lib/prisma.js"), import("../modules/users/staff-emails.js")]);
    return createStaffEmails({ prisma });
  },
};

/** For tests: swap the service. */
export const __setAdminUserEmailsDepsForTests = (overrides = {}) => Object.assign(deps, overrides);

const asAppError = (error) => {
  const status = Number(error?.statusCode);
  if (status >= 400 && status < 600 && !(error instanceof AppError)) return new AppError(error.message, status);
  return error;
};

export const getAdminUserEmails = asyncHandler(async (req, res) => {
  const service = await deps.getService();
  try {
    res.json({ data: await service.getEmails(req.params.userId) });
  } catch (error) {
    throw asAppError(error);
  }
});

export const updateAdminUserEmails = asyncHandler(async (req, res) => {
  const actorId = actorIdOf(req);
  if (!actorId) throw new AppError("Authentication required", 401);
  const body = req.body || {};
  const service = await deps.getService();
  try {
    const result = await service.updateEmails({
      userId: req.params.userId,
      actorId,
      ...(body.email !== undefined ? { email: body.email } : {}),
      ...(body.alertEmail !== undefined ? { alertEmail: body.alertEmail } : {}),
    });
    res.json({ data: result });
  } catch (error) {
    throw asAppError(error);
  }
});
