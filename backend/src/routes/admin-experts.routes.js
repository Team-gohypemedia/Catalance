// Admin API for expert review and expert rules (round 4, C1).
// Mounted at /api/admin/experts behind requireAuth + requireAdmin (admin.routes.js).
// Screens: Admin → Approvals (AdminApprovals.jsx), Admin → Freelancer onboarding (reject dialog, profile
// check) and Admin → Expert rules (AdminExpertRules.jsx).
//
//   GET  /approvals?tab=account|kyc|rejected|all&page&limit&search → { data: { rows, pagination, counts, tab, rules } }
//   GET  /:userId/review                     → { data: review }   (profile, skills, work samples, ID, states, profile check)
//   POST /:userId/approve                    → { data: { row } }  (400 { message, details: { code: "PROFILE_INCOMPLETE", missing } })
//   POST /:userId/reject   { reason, message? } → { data: { row } }
//   POST /:userId/kyc      { action: "approve"|"reject"|"reset", note? } → { data: { row } }
//   GET  /profile-rules                      → { data: { rules, defaults, saved, updatedAt, history } }
//   PUT  /profile-rules    { rules }         → same shape          POST /profile-rules/restore { versionId }
//   GET  /matching-rules                     → { data: { rules, defaults, saved, updatedAt, factors, history } }
//   PUT  /matching-rules   { rules }         → same shape          POST /matching-rules/restore { versionId }
//   GET  /matching-rules/shown?limit&projectId → { data: { events: [{ id, leadId, leadName, projectId, createdAt, source, mode, experts }] } }
//   GET  /internal-team                      → { data: { ids, experts: [{ id, fullName, email, status }], history } }
//   POST /internal-team    { userId? | email?, on } → same shape   POST /internal-team/restore { versionId }

import { Router } from "express";
import {
  approveExpertAccount,
  getExpertReview,
  listApprovals,
  rejectExpertAccount,
  reviewExpertKyc,
} from "../modules/experts/admin-review.js";
import { DEFAULT_PROFILE_RULES, profileRulesSetting } from "../modules/experts/profile-completeness.js";
import {
  DEFAULT_MATCHING_RULES,
  MATCHING_FACTORS,
  MAX_SHOWN,
  matchingRulesSetting,
} from "../modules/whatsapp-agent/sales/matching-rules.js";
import {
  listInternalExpertIds,
  listInternalTeamVersions,
  restoreInternalTeamVersion,
  setInternalExpert,
} from "../modules/experts/internal-team.js";

export const createAdminExpertsRouter = ({
  getPrisma = async () => (await import("../lib/prisma.js")).prisma,
  notify = null, // (userId, payload) → Promise; null = sendNotificationToUser
  versions = undefined, // tests: { save, list, get }; undefined = setting-versions.js
} = {}) => {
  const router = Router();
  const userIdOf = (req) => req.user?.sub || req.user?.id || null;
  const versionOpts = versions ? { versions } : {};

  const run = (handler) => async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      const status = Number(error?.statusCode) || 500;
      if (status >= 500) console.error("[admin/experts]", error?.message || error);
      res.status(status).json({
        message: status >= 500 ? "Something went wrong. Please try again." : error.message,
        ...(error?.details ? { details: error.details } : {}),
        ...(error?.errors ? { errors: error.errors } : {}),
      });
    }
  };

  const historyOf = async (loader) => {
    try {
      return { history: await loader() };
    } catch (error) {
      return { history: [], historyError: error?.message || "History is not available." };
    }
  };

  // ---------------------------------------------------------------- settings (Save, History, Restore)
  const settingPayload = async (db, setting, extra = {}) => {
    const entry = await setting.read(db, { fresh: true });
    return {
      rules: entry.value,
      defaults: setting.defaults,
      saved: entry.saved,
      updatedAt: entry.updatedAt,
      ...extra,
      ...(await historyOf(() => setting.history({ limit: 20, ...versionOpts }))),
    };
  };

  const settingRoutes = (path, setting, extra = {}) => {
    router.get(path, run(async (_req, res) => {
      const db = await getPrisma();
      res.json({ data: await settingPayload(db, setting, extra) });
    }));
    router.put(path, run(async (req, res) => {
      const db = await getPrisma();
      await setting.save(db, req.body?.rules ?? req.body?.value, userIdOf(req), versionOpts);
      res.json({ data: await settingPayload(db, setting, extra) });
    }));
    router.post(`${path}/restore`, run(async (req, res) => {
      const db = await getPrisma();
      const versionId = String(req.body?.versionId || "").trim();
      if (!versionId) return res.status(400).json({ message: "Choose a saved copy." });
      await setting.restore(db, versionId, userIdOf(req), versionOpts);
      res.json({ data: await settingPayload(db, setting, extra) });
    }));
  };

  settingRoutes("/profile-rules", profileRulesSetting, { defaultsNote: DEFAULT_PROFILE_RULES });
  settingRoutes("/matching-rules", matchingRulesSetting, { factors: MATCHING_FACTORS, maxShown: MAX_SHOWN, defaultsNote: DEFAULT_MATCHING_RULES });

  // Why each expert was shown (lead events "experts_shown", written by sales/experts.js top()).
  router.get("/matching-rules/shown", run(async (req, res) => {
    const db = await getPrisma();
    const take = Math.max(1, Math.min(50, Number(req.query.limit) || 20));
    const projectId = String(req.query.projectId || "").trim();
    if (typeof db?.whatsAppLeadEvent?.findMany !== "function") return res.json({ data: { events: [] } });
    const rows = await db.whatsAppLeadEvent.findMany({
      where: { type: "experts_shown", ...(projectId ? { data: { path: ["projectId"], equals: projectId } } : {}) },
      orderBy: { createdAt: "desc" },
      take,
      select: { id: true, leadId: true, data: true, createdAt: true, lead: { select: { displayName: true, projectId: true } } },
    });
    res.json({
      data: {
        events: rows.map((row) => ({
          id: row.id,
          leadId: row.leadId,
          leadName: row.lead?.displayName || null,
          projectId: row.data?.projectId || row.lead?.projectId || null,
          createdAt: row.createdAt,
          source: row.data?.source || null,
          mode: row.data?.mode || null,
          experts: Array.isArray(row.data?.experts) ? row.data.experts : [],
        })),
      },
    });
  }));

  // ---------------------------------------------------------------- internal team
  const internalPayload = async (db) => {
    const ids = await listInternalExpertIds(db);
    const experts = ids.length
      ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true, email: true, status: true } })
      : [];
    const byId = new Map(experts.map((user) => [user.id, user]));
    return {
      ids,
      experts: ids.map((id) => byId.get(id) || { id, fullName: null, email: null, status: null }),
      ...(await historyOf(() => listInternalTeamVersions({ limit: 20, ...versionOpts }))),
    };
  };

  router.get("/internal-team", run(async (_req, res) => {
    const db = await getPrisma();
    res.json({ data: await internalPayload(db) });
  }));

  router.post("/internal-team", run(async (req, res) => {
    const db = await getPrisma();
    let id = String(req.body?.userId || "").trim();
    const email = String(req.body?.email || "").trim().toLowerCase();
    if (!id && email) {
      const user = await db.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true, role: true, roles: true } });
      if (!user) return res.status(404).json({ message: "No account with that email." });
      id = user.id;
    }
    if (!id) return res.status(400).json({ message: "Choose an expert (user id or email)." });
    if (req.body?.on !== false) {
      const user = await db.user.findUnique({ where: { id }, select: { id: true, role: true, roles: true } });
      const roles = Array.isArray(user?.roles) ? user.roles.map((role) => String(role).toUpperCase()) : [];
      if (!user || (String(user.role).toUpperCase() !== "FREELANCER" && !roles.includes("FREELANCER"))) {
        return res.status(400).json({ message: "Only expert accounts can be on the internal team." });
      }
    }
    await setInternalExpert(db, id, req.body?.on !== false, userIdOf(req), versionOpts);
    res.json({ data: await internalPayload(db) });
  }));

  router.post("/internal-team/restore", run(async (req, res) => {
    const db = await getPrisma();
    const versionId = String(req.body?.versionId || "").trim();
    if (!versionId) return res.status(400).json({ message: "Choose a saved copy." });
    await restoreInternalTeamVersion(db, versionId, userIdOf(req), versionOpts);
    res.json({ data: await internalPayload(db) });
  }));

  // ---------------------------------------------------------------- round 8 (P2): bulk review
  //   GET  /approvals/bulk?service&minScore&kyc&onlyComplete&search → { data: { rows, total, pendingTotal, services, filters } }
  //   POST /approvals/bulk-approve { userIds: [...] (at most 200) }  → { data: { approved, alreadyApproved, notComplete, skipped, failed, counts } }
  router.get("/approvals/bulk", run(async (req, res) => {
    const db = await getPrisma();
    const { listBulkCandidates } = await import("../modules/experts/bulk-approval.js");
    const q = req.query || {};
    res.json({ data: await listBulkCandidates(db, { service: q.service, minScore: q.minScore, kyc: q.kyc, onlyComplete: q.onlyComplete, search: q.search }) });
  }));

  router.post("/approvals/bulk-approve", run(async (req, res) => {
    const db = await getPrisma();
    const { bulkApproveExperts } = await import("../modules/experts/bulk-approval.js");
    const { noticesDone, ...result } = await bulkApproveExperts(db, { userIds: req.body?.userIds, actorId: userIdOf(req), notify });
    noticesDone?.catch?.(() => null);
    res.json({ data: result });
  }));

  // ---------------------------------------------------------------- approvals and KYC
  router.get("/approvals", run(async (req, res) => {
    const db = await getPrisma();
    const { tab, page, limit, search } = req.query || {};
    res.json({ data: await listApprovals(db, { tab: String(tab || "account"), page, limit, search: String(search || "") }) });
  }));

  router.get("/:userId/review", run(async (req, res) => {
    const db = await getPrisma();
    res.json({ data: await getExpertReview(db, req.params.userId) });
  }));

  router.post("/:userId/approve", run(async (req, res) => {
    const db = await getPrisma();
    res.json({ data: await approveExpertAccount(db, req.params.userId, { actorId: userIdOf(req), notify }) });
  }));

  router.post("/:userId/reject", run(async (req, res) => {
    const db = await getPrisma();
    res.json({
      data: await rejectExpertAccount(db, req.params.userId, { actorId: userIdOf(req), reason: req.body?.reason, message: req.body?.message, notify }),
    });
  }));

  router.post("/:userId/kyc", run(async (req, res) => {
    const db = await getPrisma();
    res.json({ data: await reviewExpertKyc(db, req.params.userId, { actorId: userIdOf(req), action: req.body?.action, note: req.body?.note, notify }) });
  }));

  return router;
};

export const adminExpertsRouter = createAdminExpertsRouter();
