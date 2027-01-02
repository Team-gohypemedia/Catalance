// Admin review of expert accounts (round 4, C1): Admin → Approvals and Admin → Freelancer onboarding.
//
//   Account: Approve (needs a complete profile: profile-completeness.js) / Reject (reason + message to the
//   expert). A rejected account is SUSPENDED as before, and FreelancerProfile.reviewStatus = "REJECTED"
//   with the reason, so admin shows "Rejected", not "Suspended". Nothing deletes it.
//   KYC: Approve / Reject (reason) in FreelancerProfile.kycStatus (PENDING | APPROVED | REJECTED), separate
//   from User.isVerified (which also means "code verified"). KYC is shown and recorded; it does not take
//   payouts away: "Payout eligible" = the account is approved (experts/approval.js).
//
//   listApprovals(db, { tab, page, limit, search })     → { rows, pagination, counts }
//   getExpertReview(db, userId)                         → the review panel (profile, skills, work samples, ID, states)
//   approveExpertAccount(db, userId, { actorId, notify })
//   rejectExpertAccount(db, userId, { actorId, reason, message, notify })
//   reviewExpertKyc(db, userId, { actorId, action, note, notify })
// Errors carry statusCode (400 / 404) and, for an incomplete profile, details.missing.

import { buildFreelancerProfileDetailsObject } from "../users/freelancer-profile-details.mapper.js";
import { expertApprovalState, isApprovedExpert } from "./approval.js";
import { checkExpertProfile, describeMissing, profileRulesSetting } from "./profile-completeness.js";

export const KYC_STATUSES = Object.freeze(["PENDING", "APPROVED", "REJECTED"]);
export const APPROVAL_TABS = Object.freeze(["account", "kyc", "rejected", "all"]);
const REASON_MIN = 3;
const REASON_MAX = 1000;

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const asObject = (value) => (isPlainObject(value) ? value : {});
const asArray = (value) => (Array.isArray(value) ? value : []);
const text = (value) => (typeof value === "string" ? value.trim() : "");
const upper = (value) => String(value ?? "").trim().toUpperCase();

const fail = (message, statusCode = 400, details = undefined) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (details) error.details = details;
  return error;
};

const defaultNotify = async (userId, payload) => {
  const { sendNotificationToUser } = await import("../../lib/notification-util.js");
  return sendNotificationToUser(userId, payload);
};

const EXPERT_ROLE_WHERE = Object.freeze({ OR: [{ role: "FREELANCER" }, { roles: { has: "FREELANCER" } }] });

const PROFILE_SELECT = Object.freeze({
  professionalBio: true,
  profileRole: true,
  services: true,
  serviceDetails: true,
  profilePhoto: true,
  username: true,
  city: true,
  country: true,
  languages: true,
  resume: true,
  isVerified: true,
  kycStatus: true,
  kycReviewedAt: true,
  kycReviewedById: true,
  kycNote: true,
  reviewStatus: true,
  reviewNote: true,
  reviewedAt: true,
  reviewedById: true,
});

const ROW_SELECT = Object.freeze({
  id: true,
  fullName: true,
  email: true,
  role: true,
  roles: true,
  status: true,
  onboardingComplete: true,
  isVerified: true,
  suspendedAt: true,
  createdAt: true,
  freelancerProfile: { select: PROFILE_SELECT },
  freelancerProjects: { select: { id: true, title: true, link: true, fileUrl: true, activeTechnologies: true, serviceSpecializations: true } },
  _count: { select: { freelancerSkills: true } },
});

/** Where the account stands for admin: APPROVED | PENDING | REJECTED | SUSPENDED. */
export const accountStateOf = (user = {}) => {
  const state = expertApprovalState(user);
  if (state === "SUSPENDED" && upper(user?.freelancerProfile?.reviewStatus) === "REJECTED") return "REJECTED";
  return state;
};

export const kycStateOf = (user = {}) => {
  const value = upper(user?.freelancerProfile?.kycStatus);
  return KYC_STATUSES.includes(value) ? value : "PENDING";
};

const profileInputOf = (user = {}) => {
  const freelancerProfile = asObject(user.freelancerProfile);
  return {
    freelancerProfile,
    profileDetails: buildFreelancerProfileDetailsObject(freelancerProfile),
    freelancerProjects: asArray(user.freelancerProjects),
    skillRows: Number(user._count?.freelancerSkills) || 0,
  };
};

/** One row of Admin → Approvals. */
export const presentApprovalRow = (user = {}, rules) => {
  const profile = asObject(user.freelancerProfile);
  const check = checkExpertProfile(profileInputOf(user), rules);
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    role: user.role,
    status: user.status,
    onboardingComplete: user.onboardingComplete === true,
    codeVerified: user.isVerified === true,
    createdAt: user.createdAt,
    accountState: accountStateOf(user),
    reviewNote: profile.reviewNote || null,
    reviewedAt: profile.reviewedAt || null,
    kycStatus: kycStateOf(user),
    kycNote: profile.kycNote || null,
    kycReviewedAt: profile.kycReviewedAt || null,
    payoutEligible: isApprovedExpert(user),
    profileComplete: check.complete,
    profileMissing: check.missing,
    profileCounts: check.counts,
  };
};

const tabWhere = (tab) => {
  if (tab === "kyc") return { freelancerProfile: { is: { kycStatus: "PENDING" } }, status: { not: "SUSPENDED" } };
  if (tab === "rejected") return { status: "SUSPENDED", freelancerProfile: { is: { reviewStatus: "REJECTED" } } };
  if (tab === "all") return {};
  // Lead fix: an ACTIVE expert whose onboarding was never marked complete is not approved under the
  // shared rule (approval.js), so list it here too; otherwise it would lose new work without showing up.
  return { OR: [{ status: "PENDING_APPROVAL" }, { status: "ACTIVE", onboardingComplete: false }] };
};

const searchWhere = (search) => {
  const q = text(search).slice(0, 80);
  if (!q) return null;
  return { OR: [{ fullName: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }] };
};

export const listApprovals = async (db, { tab = "account", page = 1, limit = 12, search = "" } = {}) => {
  const activeTab = APPROVAL_TABS.includes(tab) ? tab : "account";
  const take = Math.max(1, Math.min(50, Number(limit) || 12));
  const current = Math.max(1, Number(page) || 1);
  const base = [EXPERT_ROLE_WHERE, { role: { not: "ADMIN" } }, { deletedAt: null }];
  const extra = searchWhere(search);
  const whereFor = (name) => ({ AND: [...base, tabWhere(name), ...(extra ? [extra] : [])] });
  const [total, users, account, kyc, rejected, rules] = await Promise.all([
    db.user.count({ where: whereFor(activeTab) }),
    db.user.findMany({ where: whereFor(activeTab), select: ROW_SELECT, orderBy: { createdAt: "desc" }, skip: (current - 1) * take, take }),
    db.user.count({ where: whereFor("account") }),
    db.user.count({ where: whereFor("kyc") }),
    db.user.count({ where: whereFor("rejected") }),
    profileRulesSetting.get(db),
  ]);
  return {
    rows: users.map((user) => presentApprovalRow(user, rules)),
    pagination: { page: current, limit: take, total, totalPages: Math.max(1, Math.ceil(total / take)) },
    counts: { account, kyc, rejected },
    tab: activeTab,
    rules,
  };
};

const loadExpert = async (db, userId, select = ROW_SELECT) => {
  const id = text(String(userId ?? ""));
  if (!id) throw fail("Choose an expert.", 400);
  const user = await db.user.findUnique({ where: { id }, select });
  if (!user) throw fail("Expert not found.", 404);
  const roles = asArray(user.roles).map(upper);
  if (upper(user.role) !== "FREELANCER" && !roles.includes("FREELANCER")) throw fail("This account is not an expert account.", 400);
  return user;
};

const sampleOf = (entry, source) => {
  if (!isPlainObject(entry)) return null;
  const link = text(entry.link || entry.projectLink || entry.url || entry.fileUrl || "");
  const title = text(entry.title || entry.name || "") || link || "Untitled";
  return { title: title.slice(0, 120), link: /^https?:\/\//i.test(link) ? link : null, source };
};

/** The review panel: profile, skills, work samples, ID details, account / KYC state and the profile check. */
export const getExpertReview = async (db, userId) => {
  const user = await loadExpert(db, userId, {
    ...ROW_SELECT,
    phone: true,
    phoneNumber: true,
    avatar: true,
    freelancerProjects: { select: { id: true, title: true, link: true, fileUrl: true, description: true, serviceName: true, activeTechnologies: true, serviceSpecializations: true } },
    freelancerSkills: { select: { tool: { select: { name: true } }, subCategory: { select: { name: true } } }, take: 50 },
  });
  const rules = await profileRulesSetting.get(db);
  const row = presentApprovalRow(user, rules);
  const details = buildFreelancerProfileDetailsObject(asObject(user.freelancerProfile));
  const identity = asObject(details.identity);
  const serviceDetails = asObject(details.serviceDetails);

  const skills = new Set();
  asArray(details.skills).forEach((s) => text(s) && skills.add(text(s)));
  Object.values(serviceDetails).forEach((detail) => asArray(detail?.skillsAndTechnologies).concat(asArray(detail?.skills)).forEach((s) => {
    const name = isPlainObject(s) ? text(s.name || s.label) : text(s);
    if (name) skills.add(name);
  }));
  asArray(user.freelancerSkills).forEach((row) => text(row?.tool?.name) && skills.add(text(row.tool.name)));

  const samples = [];
  asArray(user.freelancerProjects).forEach((p) => samples.push(sampleOf(p, "portfolio")));
  Object.entries(serviceDetails).forEach(([key, detail]) => {
    asArray(detail?.caseStudies).forEach((c) => samples.push(sampleOf(c, `case study (${key})`)));
    if (isPlainObject(detail?.caseStudy)) samples.push(sampleOf(detail.caseStudy, `case study (${key})`));
  });

  const httpsOrNull = (value) => (/^https:\/\//i.test(text(value)) ? text(value) : null);
  return {
    ...row,
    phone: user.phoneNumber || user.phone || null,
    profile: {
      role: details.role || user.freelancerProfile?.profileRole || null,
      bio: text(details.professionalBio) || text(user.freelancerProfile?.professionalBio) || "",
      services: asArray(details.services).length ? asArray(details.services) : asArray(user.freelancerProfile?.services),
      location: [identity.city || user.freelancerProfile?.city, identity.country || user.freelancerProfile?.country].filter(Boolean).join(", ") || null,
      languages: asArray(identity.languages).length ? asArray(identity.languages) : asArray(user.freelancerProfile?.languages),
    },
    skills: [...skills].slice(0, 60),
    workSamples: samples.filter(Boolean).slice(0, 30),
    identity: {
      fullName: user.fullName,
      username: identity.username || user.freelancerProfile?.username || null,
      photo: httpsOrNull(identity.profilePhoto) || httpsOrNull(user.freelancerProfile?.profilePhoto) || httpsOrNull(user.avatar),
      linkedinUrl: httpsOrNull(identity.linkedinUrl),
      githubUrl: httpsOrNull(identity.githubUrl),
      portfolioUrl: httpsOrNull(identity.portfolioUrl),
      resume: httpsOrNull(user.freelancerProfile?.resume),
      codeVerified: user.isVerified === true,
      // The onboarding does not collect an ID document today: the KYC review is of the details above.
      idDocument: null,
    },
  };
};

const reviewText = (value, label) => {
  const out = text(value);
  if (out.length < REASON_MIN) throw fail(`Please write the ${label} (a few words).`, 400);
  if (out.length > REASON_MAX) throw fail(`The ${label} can be at most ${REASON_MAX} characters.`, 400);
  return out;
};

const upsertProfile = (db, userId, data) =>
  db.freelancerProfile.upsert({ where: { userId }, update: data, create: { userId, ...data } });

const safeNotify = async (notify, userId, payload) => {
  try {
    await (notify || defaultNotify)(userId, payload);
  } catch (error) {
    console.error("[experts/admin-review] notification failed:", error?.message || error);
  }
};

/** Approve the account: needs a complete profile (the shared check). New approvals only. */
export const approveExpertAccount = async (db, userId, { actorId = null, notify = null, now = () => new Date() } = {}) => {
  const user = await loadExpert(db, userId);
  if (isApprovedExpert(user)) return { alreadyApproved: true, row: presentApprovalRow(user, await profileRulesSetting.get(db)) };
  const rules = await profileRulesSetting.get(db);
  const check = checkExpertProfile(profileInputOf(user), rules);
  if (!check.complete) throw fail(describeMissing(check), 400, { code: "PROFILE_INCOMPLETE", missing: check.missing, counts: check.counts });
  const at = new Date(now());
  await db.user.update({ where: { id: user.id }, data: { status: "ACTIVE", suspendedAt: null, onboardingComplete: true } });
  await upsertProfile(db, user.id, { isVerified: true, reviewStatus: "APPROVED", reviewNote: null, reviewedAt: at, reviewedById: actorId || null });
  await safeNotify(notify, user.id, {
    type: "system",
    title: "Account Activated",
    message: "Congratulations! Your expert profile has been approved. You can now get new projects and request payouts.",
    data: { status: "ACTIVE", module: "expert_review", action: "approve" },
  });
  const updated = await loadExpert(db, user.id);
  return { alreadyApproved: false, row: presentApprovalRow(updated, rules) };
};

/** Reject the account with a reason (+ an optional own message to the expert). */
export const rejectExpertAccount = async (db, userId, { actorId = null, reason, message = "", notify = null, now = () => new Date() } = {}) => {
  const why = reviewText(reason, "reason");
  const note = text(message).slice(0, REASON_MAX);
  const user = await loadExpert(db, userId);
  const at = new Date(now());
  await db.user.update({ where: { id: user.id }, data: { status: "SUSPENDED", suspendedAt: at } });
  await upsertProfile(db, user.id, { reviewStatus: "REJECTED", reviewNote: why, reviewedAt: at, reviewedById: actorId || null });
  await safeNotify(notify, user.id, {
    type: "system",
    title: "Expert profile not approved",
    message: note || `Your expert profile was not approved. Reason: ${why}. Please update your profile or contact Catalance support.`,
    data: { module: "expert_review", action: "reject" },
  });
  const updated = await loadExpert(db, user.id);
  return { row: presentApprovalRow(updated, await profileRulesSetting.get(db)) };
};

/** Approve or reject the KYC (reject needs a reason). Payout eligibility is not changed by KYC. */
export const reviewExpertKyc = async (db, userId, { actorId = null, action, note = "", notify = null, now = () => new Date() } = {}) => {
  const verb = String(action || "").toLowerCase();
  if (!["approve", "reject", "reset"].includes(verb)) throw fail('Send action "approve", "reject" or "reset".', 400);
  const user = await loadExpert(db, userId);
  const why = verb === "reject" ? reviewText(note, "reason") : text(note).slice(0, REASON_MAX) || null;
  const at = new Date(now());
  const kycStatus = verb === "approve" ? "APPROVED" : verb === "reject" ? "REJECTED" : "PENDING";
  await upsertProfile(db, user.id, { kycStatus, kycNote: why, kycReviewedAt: verb === "reset" ? null : at, kycReviewedById: verb === "reset" ? null : actorId || null });
  if (verb !== "reset") {
    await safeNotify(notify, user.id, {
      type: "system",
      title: verb === "approve" ? "KYC approved" : "KYC not approved",
      message: verb === "approve" ? "Your KYC details were approved." : `Your KYC details were not approved. Reason: ${why}. Please update them or contact Catalance support.`,
      data: { module: "expert_review", action: `kyc_${verb}` },
    });
  }
  const updated = await loadExpert(db, user.id);
  return { row: presentApprovalRow(updated, await profileRulesSetting.get(db)) };
};

// round 8 (P2): the same "Account pending" list and row data for the bulk review (modules/experts/bulk-approval.js).
export const APPROVAL_ROW_SELECT = ROW_SELECT;
export const approvalListWhere = (tab = "account", extra = null) => ({
  AND: [EXPERT_ROLE_WHERE, { role: { not: "ADMIN" } }, { deletedAt: null }, tabWhere(APPROVAL_TABS.includes(tab) ? tab : "account"), ...(extra ? [extra] : [])],
});
export const approvalSearchWhere = (search) => searchWhere(search);
