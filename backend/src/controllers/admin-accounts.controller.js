// Admin → Users (round 4, D, item 4.12): delete (soft), test account flag, Open to Work switch, team member as
// expert, and merging duplicate accounts. Routes: backend/src/routes/admin.routes.js block "round 4 (D)".

import { asyncHandler } from "../utils/async-handler.js";

const actorIdOf = (req) => req.user?.sub || req.user?.id || null;

const deps = {
  getAccounts: async () => (await import("../modules/users/account-admin.js")).getAccountAdmin(),
};

export const __setAdminAccountsDepsForTests = (overrides = {}) => Object.assign(deps, overrides);

/** POST /api/admin/users/:userId/delete-account { reason } */
export const deleteUserAccount = asyncHandler(async (req, res) => {
  const service = await deps.getAccounts();
  res.json({ data: await service.deleteAccount({ userId: req.params.userId, actorId: actorIdOf(req), reason: req.body?.reason }) });
});

/** PATCH /api/admin/users/:userId/test-account { isTest } */
export const setUserTestAccount = asyncHandler(async (req, res) => {
  const service = await deps.getAccounts();
  res.json({ data: await service.setTestAccount({ userId: req.params.userId, actorId: actorIdOf(req), isTest: req.body?.isTest }) });
});

/** PATCH /api/admin/users/:userId/open-to-work { mode: "ON" | "OFF" | "AUTO" } */
export const setUserOpenToWork = asyncHandler(async (req, res) => {
  const service = await deps.getAccounts();
  res.json({ data: await service.setOpenToWork({ userId: req.params.userId, actorId: actorIdOf(req), mode: req.body?.mode }) });
});

/** POST /api/admin/team-experts { userId } | { fullName, email, phone }; { userId, on: false } takes one off the team */
export const addTeamExpertAccount = asyncHandler(async (req, res) => {
  const service = await deps.getAccounts();
  const body = req.body || {};
  const result = await service.addTeamExpert({
    actorId: actorIdOf(req),
    userId: body.userId || null,
    fullName: body.fullName,
    email: body.email,
    phone: body.phone,
    on: body.on !== false,
  });
  res.status(result.created ? 201 : 200).json({ data: result });
});

/** GET /api/admin/accounts/duplicates */
export const listDuplicateAccounts = asyncHandler(async (req, res) => {
  const service = await deps.getAccounts();
  res.json({ data: { groups: await service.findDuplicates({ limit: req.query?.limit }) } });
});

/** GET /api/admin/accounts/merge-preview?keepId=&mergeId= */
export const previewAccountMerge = asyncHandler(async (req, res) => {
  const service = await deps.getAccounts();
  res.json({ data: await service.previewMerge({ keepId: req.query?.keepId, mergeId: req.query?.mergeId }) });
});

/** POST /api/admin/accounts/merge { keepId, mergeId, reason } */
export const mergeUserAccounts = asyncHandler(async (req, res) => {
  const service = await deps.getAccounts();
  const body = req.body || {};
  res.json({ data: await service.mergeAccounts({ keepId: body.keepId, mergeId: body.mergeId, actorId: actorIdOf(req), reason: body.reason }) });
});
