// Round 8 (P2): Admin → Approvals → "Bulk review" (senior's final fix list, section 7: "760 experts are waiting
// for approval and only 7 are approved. Add bulk review: filter by service, profile score and KYC, then approve
// many at once").
//
//   listBulkCandidates(db, { service, minScore, kyc, onlyComplete, search })
//     → { rows, total, pendingTotal, services: [{ key, label, count }], truncated, filters }
//     The "Account pending" list (admin-review.js approvalListWhere), each row with its profile score (the same
//     0-100 % the expert profile reminders use: utils/freelancer-profile-completion.js) and its services.
//   bulkApproveExperts(db, { userIds, actorId, notify }) → { approved, alreadyApproved, notComplete, skipped, failed, counts }
//     At most 200 per request. Each expert goes through the SAME approveExpertAccount as the single Approve
//     (a complete profile is still needed; nobody else is touched). The "Account Activated" notices are sent
//     one after another in the background (notification → email queue in lib/email-service.js), so a big
//     batch never sends a burst of emails and the request returns at once.

import { calculateFreelancerProfileCompletion } from "../../utils/freelancer-profile-completion.js";
import { canonicalServiceKey } from "../../lib/service-aliases.js";
import { APPROVAL_ROW_SELECT, approvalListWhere, approvalSearchWhere, approveExpertAccount, presentApprovalRow } from "./admin-review.js";
import { profileRulesSetting } from "./profile-completeness.js";

export const MAX_BULK_APPROVE = 200;
export const MAX_CANDIDATES = 2000;
export const MAX_ROWS_SHOWN = 500;
export const KYC_FILTERS = Object.freeze(["any", "PENDING", "APPROVED", "REJECTED"]);
export const NOTICE_GAP_MS = 250;

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const asArray = (value) => (Array.isArray(value) ? value : []);
const text = (value) => String(value ?? "").trim();
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

const CANDIDATE_SELECT = Object.freeze({
  ...APPROVAL_ROW_SELECT,
  avatar: true,
  freelancerProfile: {
    select: {
      ...(APPROVAL_ROW_SELECT.freelancerProfile?.select || {}),
      workExperience: true,
      deliveryPolicyAccepted: true,
      communicationPolicyAccepted: true,
    },
  },
});

/** The expert's profile score, 0-100 (the same % as the profile reminders). */
export const profileScoreOf = (user = {}) => {
  const skillRows = Number(user?._count?.freelancerSkills) || 0;
  try {
    return calculateFreelancerProfileCompletion({
      avatar: user.avatar,
      freelancerProfile: isPlainObject(user.freelancerProfile) ? user.freelancerProfile : {},
      freelancerSkills: skillRows > 0 ? [{ count: skillRows }] : [],
    }).percent;
  } catch {
    return 0;
  }
};

/** The expert's services as one key each (service-aliases.js): profile services and service details. */
export const expertServiceKeys = (user = {}) => {
  const profile = isPlainObject(user.freelancerProfile) ? user.freelancerProfile : {};
  const keys = new Set();
  for (const value of asArray(profile.services)) {
    const key = canonicalServiceKey(value);
    if (key) keys.add(key);
  }
  for (const value of Object.keys(isPlainObject(profile.serviceDetails) ? profile.serviceDetails : {})) {
    const key = canonicalServiceKey(value);
    if (key) keys.add(key);
  }
  return [...keys];
};

/** "web_development" → "Web development". */
export const serviceLabel = (key) => {
  const words = text(key).replace(/_/g, " ");
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "";
};

/** The filters, cleaned. */
export const checkBulkFilters = ({ service = "", minScore = 0, kyc = "any", onlyComplete = true, search = "" } = {}) => {
  const score = Number(minScore);
  const kycValue = KYC_FILTERS.includes(String(kyc || "").toUpperCase()) ? String(kyc).toUpperCase() : "any";
  return {
    service: canonicalServiceKey(service),
    minScore: Number.isFinite(score) ? Math.max(0, Math.min(100, Math.round(score))) : 0,
    kyc: kycValue === "ANY" ? "any" : kycValue,
    onlyComplete: onlyComplete !== false && onlyComplete !== "false" && onlyComplete !== "0",
    search: text(search).slice(0, 80),
  };
};

export const listBulkCandidates = async (db, input = {}) => {
  const filters = checkBulkFilters(input);
  const rules = await profileRulesSetting.get(db);
  const users = await db.user.findMany({
    where: approvalListWhere("account", approvalSearchWhere(filters.search)),
    select: CANDIDATE_SELECT,
    orderBy: { createdAt: "asc" },
    take: MAX_CANDIDATES,
  });
  const candidates = asArray(users).map((user) => ({
    ...presentApprovalRow(user, rules),
    profileScore: profileScoreOf(user),
    services: expertServiceKeys(user),
  }));
  const counts = new Map();
  for (const row of candidates) for (const key of row.services) counts.set(key, (counts.get(key) || 0) + 1);
  const matches = candidates
    .filter((row) => filters.kyc === "any" || row.kycStatus === filters.kyc)
    .filter((row) => !filters.service || row.services.includes(filters.service))
    .filter((row) => row.profileScore >= filters.minScore)
    .filter((row) => !filters.onlyComplete || row.profileComplete)
    .sort((left, right) => right.profileScore - left.profileScore || new Date(left.createdAt || 0) - new Date(right.createdAt || 0));
  return {
    rows: matches.slice(0, MAX_ROWS_SHOWN).map((row) => ({ ...row, serviceLabels: row.services.map(serviceLabel) })),
    total: matches.length,
    pendingTotal: candidates.length,
    truncated: asArray(users).length >= MAX_CANDIDATES,
    services: [...counts.entries()].map(([key, count]) => ({ key, label: serviceLabel(key), count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    filters,
    maxPerRequest: MAX_BULK_APPROVE,
  };
};

const defaultNotify = async (userId, payload) => {
  const { sendNotificationToUser } = await import("../../lib/notification-util.js");
  return sendNotificationToUser(userId, payload);
};

/**
 * Notices one after another, in the background, with a short gap. push() returns at once (the approval
 * never waits for a mail server). done() resolves when every notice was tried.
 */
export const createNoticeQueue = ({ notify = null, gapMs = NOTICE_GAP_MS, logger = console } = {}) => {
  let chain = Promise.resolve();
  let queued = 0;
  const send = typeof notify === "function" ? notify : defaultNotify;
  const wait = (ms) => (ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve());
  const push = async (userId, payload) => {
    queued += 1;
    const first = queued === 1;
    chain = chain
      .then(() => (first ? null : wait(gapMs)))
      .then(() => send(userId, payload))
      .catch((error) => logger.warn?.("[experts/bulk] approval notice not sent:", error?.message || error));
    return true;
  };
  return { push, done: () => chain, get queued() { return queued; } };
};

export const bulkApproveExperts = async (db, { userIds = [], actorId = null, notify = null, gapMs = NOTICE_GAP_MS, logger = console } = {}) => {
  const ids = [...new Set(asArray(userIds).map((value) => text(value)).filter(Boolean))];
  if (!ids.length) throw fail("Choose at least one expert.");
  if (ids.length > MAX_BULK_APPROVE) throw fail(`Approve at most ${MAX_BULK_APPROVE} experts at a time.`);
  const queue = createNoticeQueue({ notify, gapMs, logger });
  const approved = [];
  const alreadyApproved = [];
  const notComplete = [];
  const skipped = [];
  const failed = [];
  for (const id of ids) {
    try {
      const result = await approveExpertAccount(db, id, { actorId, notify: queue.push });
      const row = { id, fullName: result?.row?.fullName || null };
      (result?.alreadyApproved ? alreadyApproved : approved).push(row);
    } catch (error) {
      const status = Number(error?.statusCode);
      if (error?.details?.code === "PROFILE_INCOMPLETE") notComplete.push({ id, reason: error.message });
      else if (status === 400 || status === 404) skipped.push({ id, reason: error.message });
      else {
        logger.warn?.(`[experts/bulk] ${id} not approved:`, error?.message || error);
        failed.push({ id, error: error?.message || "Could not approve." });
      }
    }
  }
  return {
    approved,
    alreadyApproved,
    notComplete,
    skipped,
    failed,
    counts: { approved: approved.length, alreadyApproved: alreadyApproved.length, notComplete: notComplete.length, skipped: skipped.length, failed: failed.length },
    noticesQueued: queue.queued,
    noticesDone: queue.done(),
  };
};
