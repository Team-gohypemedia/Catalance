// Accounts in admin (round 4, D, item 4.12).
//
//   deleteAccount      admin delete = soft delete: the account is suspended and its personal details are hidden
//                      (name, email, phones, photo, sign-in tokens replaced). Projects, proposals, payments, payouts
//                      and refunds are never touched (unlike the self-delete path in user.service.js). The details as
//                      they were are kept in the audit row (EngagementAdminAuditLog ACCOUNT_DELETED) for records.
//   setTestAccount     User.isTest: the account's projects, payments and leads are left out of every number.
//   setOpenToWork      FreelancerProfile.openToWorkOverride: ON / OFF / null (automatic, the old rule).
//   addTeamExpert      a team member as an expert: a new FREELANCER account, or the FREELANCER role added to an
//                      existing account; then marked internal (experts/internal-team.js setInternalExpert).
//   findDuplicates     accounts that share an email (any case) or a phone number (User.phone / User.phoneNumber,
//                      compared on the last 10 digits).
//   previewMerge /     what moves from the duplicate to the account that stays, then the move itself in ONE
//   mergeAccounts      transaction: projects, proposals, chats, payments, payouts, notifications and the rest; the
//                      duplicate is suspended. Logged (who, when, what moved) as ACCOUNTS_MERGED.

import crypto from "crypto";
import { AppError } from "../../utils/app-error.js";

export const ACCOUNT_AUDIT_ACTION = Object.freeze({
  DELETED: "ACCOUNT_DELETED",
  TEST_FLAG: "ACCOUNT_TEST_FLAG",
  OPEN_TO_WORK: "EXPERT_OPEN_TO_WORK_OVERRIDE",
  TEAM_EXPERT: "TEAM_EXPERT_ADDED",
  MERGED: "ACCOUNTS_MERGED",
});
export const DELETED_EMAIL_DOMAIN = "deleted.catalance.local";
export const DELETED_ACCOUNT_NAME = "Deleted account";
export const OPEN_TO_WORK_MODES = Object.freeze({ ON: "ON", OFF: "OFF", AUTO: "AUTO" });

/**
 * Every user reference the merge moves: [model, field, label]. Unique-constrained ones are moved row by row
 * (conflicts stay on the duplicate) by `special` below.
 */
export const MERGE_MOVES = Object.freeze([
  ["project", "ownerId", "Projects as client"],
  ["project", "managerId", "Projects as manager"],
  ["project", "closureVerifiedById", "Project closures verified"],
  ["proposal", "freelancerId", "Proposals"],
  ["chatConversation", "createdById", "Chats started"],
  ["chatMessage", "senderId", "Chat messages"],
  ["dispute", "raisedById", "Disputes raised"],
  ["dispute", "managerId", "Disputes managed"],
  ["internalFreelancerReview", "freelancerId", "Internal reviews (about)"],
  ["internalFreelancerReview", "managerId", "Internal reviews (written)"],
  ["adminEscalation", "raisedById", "Escalations"],
  ["profileUpdateRequest", "userId", "Profile update requests"],
  ["profileUpdateRequest", "reviewedById", "Profile updates reviewed"],
  ["milestoneApproval", "managerId", "Milestone approvals"],
  ["notification", "userId", "Notifications"],
  ["appointment", "bookedById", "Appointments booked"],
  ["appointment", "managerId", "Appointments managed"],
  ["payoutRequest", "freelancerId", "Payout requests"],
  ["userRequest", "userId", "Category / skill requests"],
  ["userRequest", "reviewedById", "Requests reviewed"],
  ["clientActivityEvent", "userId", "Website activity"],
  ["aIUsage", "userId", "AI usage records"],
  ["freelancerProject", "freelancerId", "Portfolio projects"],
  ["review", "clientId", "Reviews written"],
  ["aiPmProject", "clientId", "AI PM projects (client)"],
  ["aiPmProject", "freelancerId", "AI PM projects (expert)"],
  ["aiPmProject", "humanPmId", "AI PM projects (manager)"],
  ["whatsAppAgentSession", "userId", "WhatsApp chats"],
  ["whatsAppLead", "userId", "WhatsApp leads"],
  ["whatsAppPrepayment", "userId", "WhatsApp payments"],
]);
const SPECIAL_MOVES = Object.freeze([
  ["payment", "Payments (expert payouts)"],
  ["marketplace", "Marketplace listings"],
  ["freelancerSkill", "Skills"],
]);

const oneSpace = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const idOf = (value) => {
  const text = String(value ?? "").trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(text) ? text : "";
};
export const phoneKey = (value) => {
  const digits = String(value ?? "").replace(/\D+/g, "");
  return digits.length >= 10 ? digits.slice(-10) : "";
};
export const emailKey = (value) => String(value ?? "").trim().toLowerCase();
const isPlaceholderEmail = (email) => /@(phone\.catalance\.local|deleted\.catalance\.local)$/i.test(String(email || ""));
const rolesOf = (user) => [...new Set([user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])].map((role) => String(role || "").toUpperCase()).filter(Boolean))];

/** Groups of accounts that share an email or a phone. `users`: [{ id, email, phone, phoneNumber, ... }]. */
export const groupDuplicateAccounts = (users = []) => {
  const parent = new Map();
  const find = (id) => {
    while (parent.get(id) !== id) {
      parent.set(id, parent.get(parent.get(id)));
      id = parent.get(id);
    }
    return id;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  const reasons = new Map();
  const byKey = new Map();
  for (const user of users || []) {
    if (!user?.id) continue;
    parent.set(user.id, user.id);
    const keys = [];
    const email = emailKey(user.email);
    if (email && !isPlaceholderEmail(email)) keys.push(`email:${email}`);
    for (const phone of new Set([phoneKey(user.phone), phoneKey(user.phoneNumber)])) if (phone) keys.push(`phone:${phone}`);
    for (const key of keys) {
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(user.id);
    }
  }
  for (const [key, ids] of byKey) {
    if (ids.length < 2) continue;
    for (const id of ids.slice(1)) union(ids[0], id);
    for (const id of ids) {
      if (!reasons.has(id)) reasons.set(id, new Set());
      reasons.get(id).add(key.startsWith("email:") ? "same email" : "same phone");
    }
  }
  const groups = new Map();
  for (const user of users || []) {
    if (!user?.id || !reasons.has(user.id)) continue;
    const root = find(user.id);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(user);
  }
  return [...groups.values()]
    .filter((members) => members.length > 1)
    .map((members) => ({
      matchedBy: [...new Set(members.flatMap((member) => [...(reasons.get(member.id) || [])]))],
      accounts: [...members].sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0)),
    }));
};

/** Masks an email or phone for screens and logs: "ra***@example.com", "******3210". */
export const maskEmail = (email) => {
  const text = String(email || "");
  const at = text.indexOf("@");
  if (at < 1) return text ? "***" : "";
  return `${text.slice(0, Math.min(2, at))}***${text.slice(at)}`;
};
export const maskPhone = (phone) => {
  const digits = String(phone || "").replace(/\D+/g, "");
  return digits ? `${"*".repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}` : "";
};

const defaults = {
  setInternalExpert: async (db, id, on, by) => (await import("../experts/internal-team.js")).setInternalExpert(db, id, on, by),
  isInternalExpert: async (db, id) => (await import("../experts/internal-team.js")).isInternalExpert(db, id),
  reassignFromManager: async (managerId) =>
    (await import("../../services/project-manager-assignment.service.js")).reassignProjectsFromProjectManager({ managerId }),
  syncOpenToWork: async (userId) => (await import("../../lib/freelancer-open-to-work.js")).syncFreelancerOpenToWorkStatus(userId),
  hashPassword: async (value) => (await import("./password.utils.js")).hashPassword(value),
};

export const createAccountAdmin = (deps = {}) => {
  const prisma = deps.prisma;
  const logger = deps.logger || console;
  const nowFn = typeof deps.now === "function" ? deps.now : () => new Date();
  const d = { ...defaults, ...deps };

  const audit = async (db, data) => {
    if (typeof db?.engagementAdminAuditLog?.create !== "function") return null;
    try {
      return await db.engagementAdminAuditLog.create({ data });
    } catch (error) {
      logger.warn?.("[accounts] audit log failed:", error?.message || error);
      return null;
    }
  };

  const loadUser = async (userId, select = null) => {
    const id = idOf(userId);
    const user = id
      ? await prisma.user.findUnique({
          where: { id },
          select: select || { id: true, fullName: true, email: true, phone: true, phoneNumber: true, role: true, roles: true, status: true, isTest: true, deletedAt: true, avatar: true },
        })
      : null;
    if (!user) throw new AppError("User not found", 404);
    return user;
  };

  // ---------------------------------------------------------------- delete (soft)
  const deleteAccount = async ({ userId, actorId, reason } = {}) => {
    if (!actorId) throw new AppError("Authentication required", 401);
    const user = await loadUser(userId);
    if (String(user.id) === String(actorId)) throw new AppError("You can't delete your own account here.", 400);
    if (rolesOf(user).includes("ADMIN")) throw new AppError("Admin accounts can't be deleted here. Change the role first.", 400);
    if (user.deletedAt) throw new AppError("This account is already deleted.", 409);
    const reasonText = oneSpace(reason).slice(0, 500);
    if (reasonText.length < 3) throw new AppError("Write why the account is deleted (a few words).", 400);
    const now = new Date(nowFn());
    const unusable = await d.hashPassword(crypto.randomBytes(24).toString("hex"));
    await prisma.user.update({
      where: { id: user.id },
      data: {
        status: "SUSPENDED",
        suspendedAt: now,
        deletedAt: now,
        fullName: DELETED_ACCOUNT_NAME,
        email: `deleted-${user.id}@${DELETED_EMAIL_DOMAIN}`,
        phone: null,
        phoneNumber: null,
        avatar: null,
        fcmToken: null,
        otpCode: null,
        otpExpires: null,
        resetPasswordToken: null,
        resetPasswordExpires: null,
        githubId: null,
        githubLogin: null,
        githubAccessToken: null,
        passwordHash: unusable,
      },
    });
    let reassigned = null;
    if (rolesOf(user).includes("PROJECT_MANAGER")) {
      try {
        reassigned = await d.reassignFromManager(user.id);
      } catch (error) {
        logger.warn?.("[accounts] project reassignment after delete failed:", error?.message || error);
      }
    }
    await audit(prisma, {
      adminId: String(actorId),
      targetUserId: user.id,
      action: ACCOUNT_AUDIT_ACTION.DELETED,
      entityType: "USER",
      entityId: user.id,
      // Kept for records (payments and projects stay linked to this account id): the name and masked contacts only.
      oldValue: { fullName: user.fullName, email: maskEmail(user.email), phone: maskPhone(user.phone || user.phoneNumber), role: user.role, status: user.status },
      newValue: { status: "SUSPENDED", deleted: true },
      reason: reasonText,
    });
    return { id: user.id, deleted: true, reassigned };
  };

  // ---------------------------------------------------------------- test account
  const setTestAccount = async ({ userId, actorId, isTest } = {}) => {
    if (!actorId) throw new AppError("Authentication required", 401);
    if (typeof isTest !== "boolean") throw new AppError("isTest must be true or false.", 400);
    const user = await loadUser(userId);
    if (Boolean(user.isTest) === isTest) return { id: user.id, isTest, changed: false };
    await prisma.user.update({ where: { id: user.id }, data: { isTest } });
    await audit(prisma, {
      adminId: String(actorId),
      targetUserId: user.id,
      action: ACCOUNT_AUDIT_ACTION.TEST_FLAG,
      entityType: "USER",
      entityId: user.id,
      oldValue: { isTest: Boolean(user.isTest) },
      newValue: { isTest },
      reason: null,
    });
    return { id: user.id, isTest, changed: true };
  };

  // ---------------------------------------------------------------- open to work
  const setOpenToWork = async ({ userId, actorId, mode } = {}) => {
    if (!actorId) throw new AppError("Authentication required", 401);
    const wanted = String(mode || "").toUpperCase();
    if (!Object.values(OPEN_TO_WORK_MODES).includes(wanted)) throw new AppError("Choose on, off or automatic.", 400);
    const user = await loadUser(userId);
    if (!rolesOf(user).includes("FREELANCER")) throw new AppError("Only an expert account has Open to Work.", 400);
    const override = wanted === OPEN_TO_WORK_MODES.AUTO ? null : wanted;
    const before = await prisma.freelancerProfile.findUnique({ where: { userId: user.id }, select: { openToWorkOverride: true, openToWork: true } });
    await prisma.freelancerProfile.upsert({
      where: { userId: user.id },
      update: { openToWorkOverride: override, ...(override ? { openToWork: override === "ON" } : {}) },
      create: { userId: user.id, openToWorkOverride: override, ...(override ? { openToWork: override === "ON" } : {}) },
    });
    let synced = null;
    try {
      synced = await d.syncOpenToWork(user.id);
    } catch (error) {
      logger.warn?.("[accounts] open-to-work sync failed:", error?.message || error);
    }
    await audit(prisma, {
      adminId: String(actorId),
      targetUserId: user.id,
      action: ACCOUNT_AUDIT_ACTION.OPEN_TO_WORK,
      entityType: "USER",
      entityId: user.id,
      oldValue: { override: before?.openToWorkOverride || null, openToWork: before?.openToWork ?? null },
      newValue: { override },
      reason: null,
    });
    return { id: user.id, mode: wanted, openToWork: synced?.openToWork ?? (override ? override === "ON" : null) };
  };

  // ---------------------------------------------------------------- team member as expert
  /**
   * { userId } adds the FREELANCER role to an existing account (its own role stays) and marks it internal;
   * { fullName, email, phone } creates a FREELANCER account first. { on: false } takes an expert off the team.
   */
  const addTeamExpert = async ({ actorId, userId = null, fullName, email, phone, on = true } = {}) => {
    if (!actorId) throw new AppError("Authentication required", 401);
    let user;
    let created = false;
    if (userId) {
      user = await loadUser(userId);
      if (user.deletedAt) throw new AppError("This account is deleted.", 400);
      if (on === false) {
        const result = await d.setInternalExpert(prisma, user.id, false, String(actorId));
        return { id: user.id, team: false, changed: Boolean(result?.changed) };
      }
      if (!rolesOf(user).includes("FREELANCER")) {
        const roles = [...new Set([...(Array.isArray(user.roles) ? user.roles : []), "FREELANCER"])];
        await prisma.user.update({ where: { id: user.id }, data: { roles } });
      }
    } else {
      const name = oneSpace(fullName).slice(0, 120);
      const mail = emailKey(email);
      if (name.length < 2) throw new AppError("Write the team member's name.", 400);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) throw new AppError("Write a valid email.", 400);
      const existing = await prisma.user.findFirst({ where: { email: { equals: mail, mode: "insensitive" } }, select: { id: true } });
      if (existing) throw new AppError("An account with this email already exists. Add that account instead.", 409);
      // Saved like sign-up does: digits with the country code (a bare 10-digit Indian mobile gets 91).
      const raw = String(phone || "").replace(/\D+/g, "").replace(/^0+/, "");
      const digits = /^[6-9]\d{9}$/.test(raw) ? `91${raw}` : raw;
      if (digits && (digits.length < 8 || digits.length > 15)) throw new AppError("Write a valid phone number (or leave it empty).", 400);
      user = await prisma.user.create({
        data: {
          fullName: name,
          email: mail,
          phoneNumber: digits || null,
          phone: digits || null,
          passwordHash: await d.hashPassword(crypto.randomBytes(24).toString("hex")),
          role: "FREELANCER",
          roles: ["FREELANCER"],
          status: "ACTIVE",
          onboardingComplete: true,
        },
        select: { id: true, fullName: true, email: true, role: true, roles: true, status: true },
      });
      created = true;
    }
    if (typeof prisma.freelancerProfile?.upsert === "function") {
      await prisma.freelancerProfile.upsert({ where: { userId: user.id }, update: {}, create: { userId: user.id } });
    }
    const result = await d.setInternalExpert(prisma, user.id, true, String(actorId));
    await audit(prisma, {
      adminId: String(actorId),
      targetUserId: user.id,
      action: ACCOUNT_AUDIT_ACTION.TEAM_EXPERT,
      entityType: "USER",
      entityId: user.id,
      oldValue: null,
      newValue: { created, team: true },
      reason: null,
    });
    return { id: user.id, created, team: true, changed: Boolean(result?.changed) || created };
  };

  // ---------------------------------------------------------------- duplicates and merge
  const findDuplicates = async ({ limit = 100 } = {}) => {
    const users = await prisma.user.findMany({
      where: { deletedAt: null },
      select: { id: true, fullName: true, email: true, phone: true, phoneNumber: true, role: true, roles: true, status: true, isTest: true, createdAt: true },
    });
    const groups = groupDuplicateAccounts(users || []).slice(0, Math.max(1, Math.min(Number(limit) || 100, 500)));
    return groups.map((group) => ({
      matchedBy: group.matchedBy,
      accounts: group.accounts.map((user) => ({
        id: user.id,
        fullName: user.fullName,
        email: isPlaceholderEmail(user.email) ? null : user.email,
        phone: user.phoneNumber || user.phone || null,
        role: user.role,
        roles: user.roles || [],
        status: user.status,
        isTest: Boolean(user.isTest),
        createdAt: user.createdAt,
      })),
    }));
  };

  const countMoves = async (db, mergeId) => {
    const rows = [];
    for (const [model, field, label] of MERGE_MOVES) {
      if (typeof db?.[model]?.count !== "function") continue;
      try {
        const count = await db[model].count({ where: { [field]: mergeId } });
        if (count) rows.push({ model, field, label, count });
      } catch (error) {
        logger.warn?.(`[accounts] count ${model}.${field} failed:`, error?.message || error);
      }
    }
    for (const [model, label] of SPECIAL_MOVES) {
      if (typeof db?.[model]?.count !== "function") continue;
      const field = model === "freelancerSkill" ? "userId" : "freelancerId";
      try {
        const count = await db[model].count({ where: { [field]: mergeId } });
        if (count) rows.push({ model, field, label, count });
      } catch (error) {
        logger.warn?.(`[accounts] count ${model} failed:`, error?.message || error);
      }
    }
    return rows;
  };

  const loadPair = async (keepId, mergeId) => {
    const keep = idOf(keepId);
    const merge = idOf(mergeId);
    if (!keep || !merge) throw new AppError("Choose the account that stays and the duplicate.", 400);
    if (keep === merge) throw new AppError("Choose two different accounts.", 400);
    const [keepUser, mergeUser] = await Promise.all([loadUser(keep), loadUser(merge)]);
    if (keepUser.deletedAt) throw new AppError("The account that stays is deleted. Choose another one.", 400);
    return { keepUser, mergeUser };
  };

  const describe = (user) => ({
    id: user.id,
    fullName: user.fullName,
    email: isPlaceholderEmail(user.email) ? null : user.email,
    phone: user.phoneNumber || user.phone || null,
    role: user.role,
    roles: user.roles || [],
    status: user.status,
  });

  const previewMerge = async ({ keepId, mergeId } = {}) => {
    const { keepUser, mergeUser } = await loadPair(keepId, mergeId);
    const moves = await countMoves(prisma, mergeUser.id);
    const addRoles = rolesOf(mergeUser).filter((role) => !rolesOf(keepUser).includes(role) && role !== "ADMIN");
    return {
      keep: describe(keepUser),
      merge: describe(mergeUser),
      moves,
      totalRecords: moves.reduce((sum, row) => sum + row.count, 0),
      addRoles,
      copyPhone: !keepUser.phoneNumber && !keepUser.phone && Boolean(mergeUser.phoneNumber || mergeUser.phone),
      afterMerge: "The duplicate is suspended and its phone numbers move to the account that stays. Profiles, points and availability slots stay on the duplicate.",
    };
  };

  /** Moves rows of a unique-constrained table one by one, leaving the ones that would clash on the duplicate. */
  const moveSpecial = async (tx, keepId, mergeId) => {
    const out = {};
    if (typeof tx.payment?.findMany === "function") {
      const [mine, theirs] = await Promise.all([
        tx.payment.findMany({ where: { freelancerId: keepId }, select: { projectId: true, payoutSequence: true } }),
        tx.payment.findMany({ where: { freelancerId: mergeId }, select: { id: true, projectId: true, payoutSequence: true } }),
      ]);
      const taken = new Set((mine || []).map((row) => `${row.projectId}:${row.payoutSequence ?? "null"}`));
      const movable = (theirs || []).filter((row) => row.payoutSequence == null || !taken.has(`${row.projectId}:${row.payoutSequence}`)).map((row) => row.id);
      if (movable.length) await tx.payment.updateMany({ where: { id: { in: movable } }, data: { freelancerId: keepId } });
      out.payment = { moved: movable.length, kept: (theirs || []).length - movable.length };
    }
    if (typeof tx.marketplace?.findMany === "function") {
      const [mine, theirs] = await Promise.all([
        tx.marketplace.findMany({ where: { freelancerId: keepId }, select: { serviceKey: true, service: true } }),
        tx.marketplace.findMany({ where: { freelancerId: mergeId }, select: { id: true, serviceKey: true, service: true } }),
      ]);
      const keys = new Set((mine || []).map((row) => row.serviceKey));
      const names = new Set((mine || []).map((row) => row.service));
      const movable = (theirs || []).filter((row) => !keys.has(row.serviceKey) && !names.has(row.service)).map((row) => row.id);
      if (movable.length) await tx.marketplace.updateMany({ where: { id: { in: movable } }, data: { freelancerId: keepId } });
      out.marketplace = { moved: movable.length, kept: (theirs || []).length - movable.length };
    }
    if (typeof tx.freelancerSkill?.findMany === "function") {
      const [mine, theirs] = await Promise.all([
        tx.freelancerSkill.findMany({ where: { userId: keepId }, select: { serviceId: true, subCategoryId: true, toolId: true } }),
        tx.freelancerSkill.findMany({ where: { userId: mergeId }, select: { id: true, serviceId: true, subCategoryId: true, toolId: true } }),
      ]);
      const taken = new Set((mine || []).map((row) => `${row.serviceId}:${row.subCategoryId}:${row.toolId}`));
      const movable = (theirs || []).filter((row) => !taken.has(`${row.serviceId}:${row.subCategoryId}:${row.toolId}`)).map((row) => row.id);
      if (movable.length) await tx.freelancerSkill.updateMany({ where: { id: { in: movable } }, data: { userId: keepId } });
      out.freelancerSkill = { moved: movable.length, kept: (theirs || []).length - movable.length };
    }
    return out;
  };

  const mergeAccounts = async ({ keepId, mergeId, actorId, reason } = {}) => {
    if (!actorId) throw new AppError("Authentication required", 401);
    const { keepUser, mergeUser } = await loadPair(keepId, mergeId);
    if (String(mergeUser.id) === String(actorId)) throw new AppError("You can't merge away your own account.", 400);
    if (rolesOf(mergeUser).includes("ADMIN")) throw new AppError("An admin account can't be merged away. Keep it, or change its role first.", 400);
    const reasonText = oneSpace(reason).slice(0, 500) || "Duplicate account (same email or phone).";
    const now = new Date(nowFn());

    const run = async (tx) => {
      const moved = {};
      for (const [model, field, label] of MERGE_MOVES) {
        if (typeof tx?.[model]?.updateMany !== "function") continue;
        const result = await tx[model].updateMany({ where: { [field]: mergeUser.id }, data: { [field]: keepUser.id } });
        if (result?.count) moved[`${model}.${field}`] = { label, count: result.count };
      }
      const special = await moveSpecial(tx, keepUser.id, mergeUser.id);
      const addRoles = rolesOf(mergeUser).filter((role) => !rolesOf(keepUser).includes(role) && role !== "ADMIN");
      const keepData = {};
      if (addRoles.length) keepData.roles = [...new Set([...(Array.isArray(keepUser.roles) ? keepUser.roles : []), ...addRoles])];
      if (!keepUser.phoneNumber && !keepUser.phone && (mergeUser.phoneNumber || mergeUser.phone)) {
        keepData.phoneNumber = mergeUser.phoneNumber || mergeUser.phone;
        keepData.phone = mergeUser.phone || mergeUser.phoneNumber;
      }
      if (Object.keys(keepData).length) await tx.user.update({ where: { id: keepUser.id }, data: keepData });
      await tx.user.update({
        where: { id: mergeUser.id },
        data: { status: "SUSPENDED", suspendedAt: now, phone: null, phoneNumber: null },
      });
      const entry = await audit(tx, {
        adminId: String(actorId),
        targetUserId: keepUser.id,
        action: ACCOUNT_AUDIT_ACTION.MERGED,
        entityType: "USER",
        entityId: mergeUser.id,
        oldValue: { merged: { id: mergeUser.id, fullName: mergeUser.fullName, email: mergeUser.email, phone: mergeUser.phoneNumber || mergeUser.phone || null, role: mergeUser.role, status: mergeUser.status } },
        newValue: { keepId: keepUser.id, moved, special, addRoles, copiedPhone: Boolean(keepData.phoneNumber), at: now.toISOString() },
        reason: reasonText,
      });
      return { moved, special, addRoles, auditId: entry?.id || null };
    };
    const result = typeof prisma.$transaction === "function" ? await prisma.$transaction((tx) => run(tx), { timeout: 60000, maxWait: 10000 }) : await run(prisma);
    return { keepId: keepUser.id, mergedId: mergeUser.id, ...result };
  };

  return { deleteAccount, setTestAccount, setOpenToWork, addTeamExpert, findDuplicates, previewMerge, mergeAccounts };
};

let instance = null;
export const getAccountAdmin = async () => {
  if (!instance) {
    const { prisma } = await import("../../lib/prisma.js");
    instance = createAccountAdmin({ prisma });
  }
  return instance;
};
export const setAccountAdminForTesting = (replacement) => {
  instance = replacement;
};
