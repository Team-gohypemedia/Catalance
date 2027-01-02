
import { asyncHandler } from "../utils/async-handler.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import { listUsers } from "../modules/users/user.service.js";
import { sendNotificationToUser } from "../lib/notification-util.js";
import { createChatContactPrivacy } from "../lib/chat-contact-privacy.js";
import { sendEmail } from "../lib/email-service.js";
import { env } from "../config/env.js";
import { syncFreelancerOpenToWorkStatus } from "../lib/freelancer-open-to-work.js";
import { notifyAiPmExpertChanged } from "../lib/ai-pm-expert-hook.js"; // WS-E
import {
  resolveUserProfileDetails,
  extractWorkExperienceFromProfileDetails,
  extractPortfolioProjectsFromProfileDetails,
  buildFreelancerUnsplashAvatarUrl,
} from "./profile.controller.js";
import { getSopFromTitle } from "../../../src/shared/data/sopTemplates.js";
import { gstFor, resolveProjectPaymentPlan } from "../modules/projects/project-payment-plan.js";
import { paymentPlanSnapshotFor } from "../modules/projects/service-plan-lookup.js";
import { withCommissionSnapshot } from "../modules/projects/commission.js";
import { currentCommissionPercent } from "../modules/projects/commission-setting.js";
import {
  resolveProposalAmountFromClientPrice,
  toClientPrice,
  toFreelancerQuote,
  usesQuotePricing,
} from "../modules/projects/project-pricing.js";
import { partAmountsFromPlan, resolveProjectPayoutPlan } from "../modules/projects/project-payout-plan.js"; // round 7 (S2): partAmountsFromPlan
import { cleanPlanItemName } from "../../../src/shared/lib/plan-item-name.js"; // round 7 (S2)
import { stripUserSecrets } from "../modules/projects/freelancer-view.js";
import { describeLimit, getMaxActiveProjects, isCountAtCapacity } from "../modules/projects/pm-capacity.js";
import { loadChatStats, loadProjectHealth, resolveViewerScope, scopeWhere } from "../modules/projects/project-health.js";
import { noReplyParty } from "../../../src/shared/lib/project-attention.js"; // round 7 (S1)
import { atIst, istDateKey, istParts } from "../modules/ai-pm/clock.js";
import { APPROVED_FREELANCER_WHERE, isApprovedExpert } from "../modules/experts/approval.js";
import {
  SENDER_KIND,
  chatPeople,
  describeChatSender,
  labelProjectMessages,
  loadChatUsers,
  projectExpertIds,
} from "../modules/projects/chat-sender-labels.js"; // chat: who wrote each message
import {
  buildPhaseOrderMap,
  isTaskPhaseLockedByPayment,
} from "../../../src/shared/lib/project-verification-gates.js";

// Test seam: node:test swaps these for fakes (__setPmModuleDepsForTests). The app always uses the real ones.
const REAL_DEPS = Object.freeze({
  prisma,
  sendNotificationToUser,
  sendEmail,
  listUsers,
  currentCommissionPercent,
  paymentPlanSnapshotFor,
  syncFreelancerOpenToWorkStatus,
  // AI PM payment links (project_payment_links): list and cancel open links. Loaded on first use.
  getInstallmentLinks: async () =>
    (await import("../modules/ai-pm/payments/real-service.js")).getRealInstallmentLinkService(),
  now: () => new Date(),
  loadHealth: loadProjectHealth, // round 7 (S1): the chat list's "No reply" reads the project health
});
let deps = REAL_DEPS;
export const __setPmModuleDepsForTests = (overrides = {}) => {
  deps = { ...REAL_DEPS, ...overrides };
};
export const __resetPmModuleDepsForTests = () => {
  deps = REAL_DEPS;
};

const PM_ROLE = "PROJECT_MANAGER";
// Project cards on the dashboard Overview (the Projects page lists them all). The max active projects per
// manager is the admin setting in modules/projects/pm-capacity.js (getMaxActiveProjects).
const DASHBOARD_PROJECT_CARDS = 10;
const NON_ACTIVE_PROJECT_STATUSES = ["COMPLETED", "PAUSED"];
const MEETING_SCOPES = ["CLIENT", "FREELANCER", "BOTH"];
const MEETING_PLATFORMS = ["ZOOM", "GOOGLE_MEET", "INTERNAL"];
const REPORT_CATEGORIES = [
  "Freelancer misconduct",
  "Client disputes",
  "Project delays",
  "Communication problems",
];
const REPORT_SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];
const MAX_PM_DIRECT_REASSIGNMENTS = 2;
const PM_REASSIGNMENT_APPROVAL_SOURCE = "PM_FREELANCER_REASSIGNMENT_APPROVAL";
const MESSAGE_SCOPES = ["CLIENT", "FREELANCER", "BOTH"];
const MESSAGE_SCOPE_PREFIX = /^\[SCOPE:(\w+)\]\s*/i;
const PM_USER_PICKER_ROLES = ["CLIENT", "FREELANCER", "PROJECT_MANAGER"];
// What a client or expert reads for each platform (never "internal"). A meeting may carry its own
// platformLabel (e.g. "Phone call", "Other"), which wins.
const MEETING_PLATFORM_LABELS = Object.freeze({
  ZOOM: "Zoom",
  GOOGLE_MEET: "Google Meet",
  INTERNAL: "Call",
});
const MAX_PLATFORM_LABEL_LENGTH = 40;
const IST_TIME_ZONE = "Asia/Kolkata";

// An approved expert: the same rule as Admin → Freelancer onboarding "Approved"
// (adminFreelancerOnboarding.controller.js resolveSubmissionStatus: onboarding done and account ACTIVE;
// the approve action sets exactly these). PENDING_APPROVAL experts are not approved yet.
// Round 4: the one shared rule lives in modules/experts/approval.js.
const APPROVED_EXPERT_WHERE = APPROVED_FREELANCER_WHERE;

const normalizeText = (value) => String(value || "").trim();
const asObject = (value) =>
  value && typeof value === "object" && !Array.isArray(value) ? value : {};
const asArray = (value) => (Array.isArray(value) ? value : []);
const parseCsv = (value) =>
  String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
const safeJsonParse = (value, fallback = {}) => {
  if (!value || typeof value !== "string") return fallback;

  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
};

const toFiniteNumberOrNull = (value) => {
  if (value === null || value === undefined || value === "") return null;

  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? value : null;
  }

  if (typeof value !== "string") {
    return null;
  }

  const raw = normalizeText(value);
  if (!raw) return null;

  const lower = raw.toLowerCase();
  if (
    /less|under|over|year|years|yrs|experience|beginner|intermediate|advanced|not\s*set|n\/a/.test(
      lower
    )
  ) {
    return null;
  }

  if (/^\d+_\d+$/.test(lower) || /^\d+\+(_\w+)?$/.test(lower)) {
    return null;
  }

  const compactNumeric = raw.replace(/[, ]+/g, "");
  if (/^\d+(\.\d+)?$/.test(compactNumeric)) {
    const parsed = Number(compactNumeric);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }

  const hasHourlyContext = /\/\s*hr|per\s*hour|hourly/.test(lower);
  const hasCurrencyContext = /inr|usd|eur|gbp|₹|\$|€|£/.test(lower);
  if (!hasHourlyContext && !hasCurrencyContext) return null;

  if (!hasHourlyContext && /-| to /.test(lower)) {
    return null;
  }

  const firstNumber = raw.match(/\d[\d,]*(?:\.\d+)?/);
  if (!firstNumber) return null;
  const parsed = Number(firstNumber[0].replace(/,/g, ""));
  if (Number.isFinite(parsed) && parsed > 0) return parsed;

  return null;
};

const resolveHourlyRateFromProfileDetails = (profileDetails = {}) => {
  const pricing = profileDetails?.pricing && typeof profileDetails.pricing === "object"
    ? profileDetails.pricing
    : {};

  const directCandidates = [
    pricing.hourlyRate,
    pricing.ratePerHour,
    profileDetails?.hourlyRate,
    profileDetails?.ratePerHour,
    pricing?.baseHourlyRate,
  ];

  for (const candidate of directCandidates) {
    const parsed = toFiniteNumberOrNull(candidate);
    if (parsed) return parsed;
  }

  const serviceDetails =
    profileDetails?.serviceDetails && typeof profileDetails.serviceDetails === "object"
      ? Object.values(profileDetails.serviceDetails)
      : [];

  for (const detail of serviceDetails) {
    const candidates = [
      detail?.hourlyRate,
      detail?.ratePerHour,
      detail?.baseRate,
      detail?.baseHourlyRate,
    ];
    for (const candidate of candidates) {
      const parsed = toFiniteNumberOrNull(candidate);
      if (parsed) return parsed;
    }
  }

  return null;
};

const resolveLocationFromProfile = (user = {}, profileDetails = {}) => {
  const directLocation = normalizeText(user?.location || user?.freelancerProfile?.location || "");
  if (directLocation) return directLocation;

  const city = normalizeText(profileDetails?.identity?.city || "");
  const country = normalizeText(profileDetails?.identity?.country || "");
  const parts = [city, country].filter(Boolean);
  return parts.join(", ");
};

const resolveLanguagesFromProfileDetails = (profileDetails = {}, fallback = []) => {
  const primary = Array.isArray(profileDetails?.identity?.languages)
    ? profileDetails.identity.languages
    : [];
  const secondary = Array.isArray(fallback) ? fallback : [];

  return Array.from(
    new Set(
      [...primary, ...secondary]
        .map((item) => normalizeText(item))
        .filter(Boolean)
    )
  );
};

const resolveTimeCommitmentFromProfileDetails = (profileDetails = {}) => {
  const availability =
    profileDetails?.availability && typeof profileDetails.availability === "object"
      ? profileDetails.availability
      : {};

  return normalizeText(
    availability.hoursPerWeek ||
      availability.workingSchedule ||
      availability.startTimeline ||
      ""
  );
};

const resolveAvailabilityLabel = ({ openToWork, profileDetails = {} }) => {
  if (!openToWork) return "Busy";

  const timeline = normalizeText(profileDetails?.availability?.startTimeline || "");
  if (timeline) return `Available - ${timeline}`;

  return "Available";
};

const normalizePortfolioEntry = (entry, index = 0) => {
  if (typeof entry === "string") {
    const link = normalizeText(entry);
    if (!link) return null;
    return {
      title: `Project ${index + 1}`,
      link,
      image: "",
      summary: "",
    };
  }

  if (!entry || typeof entry !== "object") return null;

  const title = normalizeText(
    entry.title || entry.name || entry.serviceName || entry.professionalTitle
  );
  const link = normalizeText(
    entry.link || entry.url || entry.fileUrl || entry.website || entry.portfolio
  );
  const image = normalizeText(entry.image || entry.thumbnail || entry.coverImage);
  const summary = normalizeText(entry.summary || entry.description || entry.readme);

  if (!title && !link && !summary) return null;

  return {
    title: title || `Project ${index + 1}`,
    link,
    image,
    summary,
  };
};

const mergePortfolioEntries = (...sources) => {
  const dedupe = new Map();

  sources.forEach((source) => {
    asArray(source).forEach((entry, index) => {
      const normalized = normalizePortfolioEntry(entry, index);
      if (!normalized) return;
      const dedupeKey = `${normalized.link.toLowerCase()}::${normalized.title.toLowerCase()}`;
      if (!dedupe.has(dedupeKey)) dedupe.set(dedupeKey, normalized);
    });
  });

  return Array.from(dedupe.values());
};

const isMarketplaceReadyFreelancer = (user = {}) => {
  const skills = asArray(user?.skills);
  const services = asArray(user?.services);
  const portfolioProjects = asArray(user?.portfolioProjects);
  const freelancerProjects = asArray(user?.freelancerProjects);
  const profileDetails = asObject(user?.profileDetails);

  const hasEssentialIdentity = Boolean(
    normalizeText(user?.id) &&
      normalizeText(user?.fullName || user?.name) &&
      normalizeText(user?.email)
  );
  const hasFreelancerContent = Boolean(
    normalizeText(user?.bio) ||
      normalizeText(user?.jobTitle) ||
      normalizeText(user?.portfolio) ||
      skills.length ||
      services.length ||
      portfolioProjects.length ||
      freelancerProjects.length ||
      Object.keys(profileDetails).length
  );

  return hasEssentialIdentity && hasFreelancerContent;
};

const hasFreelancerRole = (user = {}) => {
  const primaryRole = normalizeText(user?.role).toUpperCase();
  if (primaryRole === "FREELANCER") return true;

  const additionalRoles = Array.isArray(user?.roles)
    ? user.roles.map((role) => normalizeText(role).toUpperCase()).filter(Boolean)
    : [];
  return additionalRoles.includes("FREELANCER");
};

const toIsoOrNull = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

// Appointment.date (a @db.Date) with startHour/endHour is an India-time (IST) block of whole hours:
// the PM's availability slots, the booking screens and the client and expert dashboards all read the
// hours as IST. So days and hours are worked out in IST here, whatever the server's time zone is.

/** The @db.Date value (UTC midnight) of the IST calendar day of `value`. */
const startOfDay = (value = new Date()) => new Date(`${istDateKey(value)}T00:00:00.000Z`);

/** The last moment of that day, for `date: { lte }` filters on a @db.Date column. */
const endOfDay = (value = new Date()) => new Date(startOfDay(value).getTime() + DAY_MS - 1);

/** "YYYY-MM-DD" of a stored @db.Date value (Prisma returns it as UTC midnight). */
const storedDayKey = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
};

/**
 * The whole-hour IST block that holds startsAt..endsAt, as Appointment stores it: the start is
 * rounded down and the end rounded up (at most 24, the end of that day).
 * 2027-01-05T04:30Z..05:30Z (10:00-11:00 IST) → { dayKey: "2027-01-05", startHour: 10, endHour: 11 }.
 */
export const toIstHourBlock = (startsAt, endsAt) => {
  const dayKey = istDateKey(startsAt);
  const dayStart = atIst(dayKey, 0).getTime();
  const startHour = istParts(startsAt).hour;
  const endHour = Math.min(
    24,
    Math.max(startHour + 1, Math.ceil((endsAt.getTime() - dayStart) / HOUR_MS))
  );
  return { date: new Date(`${dayKey}T00:00:00.000Z`), dayKey, startHour, endHour };
};

/** "10 am", "12 pm" or "12 am" for an IST hour of the day (0-24). */
const formatIstHour = (hour) => {
  const value = ((Number(hour) % 24) + 24) % 24;
  const display = value % 12 === 0 ? 12 : value % 12;
  return `${display} ${value < 12 ? "am" : "pm"}`;
};

/**
 * The stored hour block, for the API response: `rounded` is true when the time picked had minutes
 * (or did not end on the hour), so screens that read only startHour/endHour show the whole hours.
 */
export const describeCalendarBlock = (block, startsAt, endsAt) => {
  const blockStartsAt = atIst(block.dayKey, block.startHour);
  const blockEndsAt = atIst(block.dayKey, block.endHour);
  return {
    date: block.dayKey,
    startHour: block.startHour,
    endHour: block.endHour,
    startsAt: blockStartsAt.toISOString(),
    endsAt: blockEndsAt.toISOString(),
    timeZone: IST_TIME_ZONE,
    label: `${formatIstHour(block.startHour)} to ${formatIstHour(block.endHour)} IST`,
    rounded:
      blockStartsAt.getTime() !== startsAt.getTime() || blockEndsAt.getTime() !== endsAt.getTime(),
  };
};

const getRequestUserId = (req) => req.user?.id || req.user?.sub || null;

const clampInteger = (value, fallback, min, max) => {
  const numeric = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, numeric));
};

const upperList = (values) =>
  (Array.isArray(values) ? values : []).map((entry) => normalizeText(entry).toUpperCase()).filter(Boolean);

/** Same rule as APPROVED_EXPERT_WHERE, for a user row already loaded. */
const isApprovedExpertRecord = (user = {}) => hasFreelancerRole(user) && isApprovedExpert(user);

/** An active admin (primary role or extra role), the same roles requirePm lets in as ADMIN. */
const isActiveAdminRecord = (user = {}) =>
  normalizeText(user?.status).toUpperCase() === "ACTIVE" &&
  [normalizeText(user?.role).toUpperCase(), ...upperList(user?.roles)].includes("ADMIN");

const isActiveAdminUser = async (userId) => {
  if (!userId) return false;
  const user = await deps.prisma.user.findUnique({
    where: { id: String(userId) },
    select: { role: true, roles: true, status: true },
  });
  return isActiveAdminRecord(user);
};

/**
 * An optional meeting link: null when none was given, the URL when it is a valid http/https
 * address, else an AppError 400 (the PM typed something that is not a link).
 */
export const parseOptionalMeetingLink = (value) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new AppError("meetingLink must be an http or https link.", 400);
  const raw = value.trim();
  if (!raw) return null;
  let url = null;
  try {
    url = raw.length <= 2048 ? new URL(raw) : null;
  } catch {
    url = null;
  }
  if (!url || !["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password) {
    throw new AppError("meetingLink must be an http or https link.", 400);
  }
  return url.href;
};

/** An optional platform label: trimmed, at most 40 characters; null when none; 400 when not text or too long. */
export const parseOptionalPlatformLabel = (value) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new AppError("platformLabel must be text.", 400);
  const label = value.replace(/\s+/g, " ").trim();
  if (!label) return null;
  if (label.length > MAX_PLATFORM_LABEL_LENGTH) {
    throw new AppError(`platformLabel can be at most ${MAX_PLATFORM_LABEL_LENGTH} characters.`, 400);
  }
  return label;
};

const resolveMeetingPlatformLabel = (platform, platformLabel = null) =>
  normalizeText(platformLabel) ||
  MEETING_PLATFORM_LABELS[normalizeText(platform).toUpperCase()] ||
  MEETING_PLATFORM_LABELS.INTERNAL;

/** "Mon 5 Jan, 3:00 pm IST" (India time, whatever the server's time zone is). */
export const formatIstDateTime = (value) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: IST_TIME_ZONE,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(date);
  const part = (type) => parts.find((entry) => entry.type === type)?.value || "";
  return `${part("weekday")} ${part("day")} ${part("month")}, ${part("hour")}:${part("minute")} ${part("dayPeriod").toLowerCase()} IST`;
};

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);

/** "ra***@example.com", for logs. */
export const maskEmailAddress = (email) => {
  const [local = "", domain = ""] = String(email || "").split("@");
  if (!local || !domain) return "(no address)";
  return `${local.slice(0, 2)}***@${domain}`;
};

const normalizeMessageScope = (value) => {
  const raw = normalizeText(value).toUpperCase();
  if (!raw) return null;
  if (raw === "ALL" || raw === "EVERYONE") return "BOTH";
  if (raw === "EXPERT") return "FREELANCER";
  return MESSAGE_SCOPES.includes(raw) ? raw : "INVALID";
};

/**
 * Reads who a PM message is for. The project chats hide messages by a text prefix
 * (client chat hides "[SCOPE:FREELANCER]", expert chat hides "[SCOPE:CLIENT]"; ChatArea.jsx and
 * FreelancerChat.jsx), so a scope is always stored as that prefix. A scope may come as the prefix
 * or as body.scope; both must agree. Returns { scope, body, stored }; scope is BOTH when none given.
 * allowEmptyBody: a message that carries a file may have no text; a scoped one still stores the
 * prefix ("[SCOPE:CLIENT]"), so the other party's chat hides the file too.
 */
export const resolveScopedPmMessage = ({ content, scope, allowEmptyBody = false } = {}) => {
  const text = normalizeText(content);
  const match = text.match(MESSAGE_SCOPE_PREFIX);
  const prefixScope = match ? normalizeMessageScope(match[1]) : null;
  const bodyScope = normalizeMessageScope(scope);

  if (prefixScope === "INVALID" || bodyScope === "INVALID") {
    throw new AppError("scope must be CLIENT, FREELANCER or BOTH.", 400);
  }
  if (prefixScope && bodyScope && prefixScope !== bodyScope) {
    throw new AppError("The message scope and the scope field do not match.", 400);
  }

  const body = match ? text.slice(match[0].length).trim() : text;
  if (!body && !allowEmptyBody) throw new AppError("Message content is required.", 400);

  const finalScope = prefixScope || bodyScope || null;
  const prefix = finalScope ? `[SCOPE:${finalScope}]` : "";
  return {
    scope: finalScope || "BOTH",
    body,
    stored: [prefix, body].filter(Boolean).join(" "),
  };
};

// ------------------------------------------------------------------ files in PM chat messages
// A file the PM attaches must be one this app stored: POST /upload/chat (upload.controller.js
// uploadChatFile) answers { url: `${API_URL or this host}/api/images/chat/<uuid><ext>`, name, size, type }.
// Stored on ChatMessage.attachment as { name, size, type, url }, the same shape the client and expert
// chats send (FreelancerChat.jsx / useConversationSession.js), so their chat screens show it.
const CHAT_FILE_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\.[A-Za-z0-9_-]{1,16})?$/i;
const CHAT_FILE_PATH = "/api/images/chat/";
const MAX_CHAT_FILE_BYTES = 25 * 1024 * 1024; // the /upload/chat limit
const MAX_ATTACHMENT_NAME_LENGTH = 255;
const MIME_TYPE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,63}\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,99}$/;

/**
 * Where a chat upload's URL starts, built the same way uploadChatFile builds it: API_URL when set
 * (then only that), else this request's host (http or https).
 */
export const chatUploadUrlPrefixes = ({ apiUrl = process.env.API_URL, host = "" } = {}) => {
  const base = normalizeText(apiUrl);
  if (base) return [`${base}${CHAT_FILE_PATH}`];
  const requestHost = normalizeText(host);
  return requestHost ? [`http://${requestHost}${CHAT_FILE_PATH}`, `https://${requestHost}${CHAT_FILE_PATH}`] : [];
};

/**
 * The attachment of a PM message: null when none was sent, else { name, size, type, url } for a file
 * from this app's own chat upload. Anything else is an AppError 400.
 */
export const parsePmChatAttachment = (value, { prefixes = [] } = {}) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) throw new AppError("attachment must be an object.", 400);

  const rawUrl = typeof value.url === "string" ? value.url.trim() : "";
  const prefix = prefixes.find((entry) => rawUrl.toLowerCase().startsWith(entry.toLowerCase()));
  let url = null;
  try {
    url = rawUrl && rawUrl.length <= 2048 ? new URL(rawUrl) : null;
  } catch {
    url = null;
  }
  const key = prefix ? rawUrl.slice(prefix.length) : "";
  if (
    !prefix ||
    !url ||
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !CHAT_FILE_KEY.test(key)
  ) {
    throw new AppError("The file must be uploaded through the chat upload first.", 400);
  }

  const name = (typeof value.name === "string" ? value.name : "").replace(/[\r\n\t]+/g, " ").trim();
  if (name.length > MAX_ATTACHMENT_NAME_LENGTH) {
    throw new AppError(`The file name can be at most ${MAX_ATTACHMENT_NAME_LENGTH} characters.`, 400);
  }

  const rawType = value.mimeType ?? value.type;
  const type = typeof rawType === "string" ? rawType.trim().toLowerCase() : "";
  if (type && !MIME_TYPE_PATTERN.test(type)) throw new AppError("mimeType is not a valid file type.", 400);

  let size = null;
  if (value.size !== undefined && value.size !== null && value.size !== "") {
    size = Number(value.size);
    if (!Number.isInteger(size) || size < 0 || size > MAX_CHAT_FILE_BYTES) {
      throw new AppError("size must be the file size in bytes (at most 25 MB).", 400);
    }
  }

  return {
    name: name || key,
    ...(size !== null ? { size } : {}),
    ...(type ? { type } : {}),
    url: rawUrl,
  };
};

/** Who gets told about a PM message or meeting: CLIENT → the client, FREELANCER → the expert, BOTH → both. */
const scopeIncludesClient = (scope) => scope === "CLIENT" || scope === "BOTH";
const scopeIncludesFreelancer = (scope) => scope === "FREELANCER" || scope === "BOTH";

const parseDescriptionMeta = (description = "") => {
  try {
    const parsed = JSON.parse(description);
    if (parsed && typeof parsed === "object") {
      return {
        participantScope: String(parsed.participantScope || "BOTH").toUpperCase(),
        platform: String(parsed.platform || "INTERNAL").toUpperCase(),
        platformLabel:
          typeof parsed.platformLabel === "string"
            ? normalizeText(parsed.platformLabel).slice(0, MAX_PLATFORM_LABEL_LENGTH) || null
            : null,
        notes: normalizeText(parsed.notes || ""),
        meetingType: normalizeText(parsed.meetingType || "PM_MEETING"),
      };
    }
  } catch {
    // Ignore and fallback.
  }

  return {
    participantScope: "BOTH",
    platform: "INTERNAL",
    platformLabel: null,
    notes: normalizeText(description),
    meetingType: "PM_MEETING",
  };
};

/** The exact start and end the PM picked, kept in the meeting's metadata JSON (minutes included). */
const readExactMeetingTimes = (description) => {
  if (typeof description !== "string" || !description.trim().startsWith("{")) return null;
  try {
    const parsed = JSON.parse(description);
    if (!parsed?.startsAt || !parsed?.endsAt) return null;
    const startsAt = new Date(parsed.startsAt);
    const endsAt = new Date(parsed.endsAt);
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) return null;
    return { startsAt, endsAt };
  } catch {
    return null;
  }
};

/**
 * The metadata JSON with the new exact times, or null when the description is not metadata JSON
 * (e.g. an appointment a client booked, whose description is plain text and is left alone).
 */
const withExactMeetingTimes = (description, startsAt, endsAt) => {
  if (typeof description !== "string" || !description.trim().startsWith("{")) return null;
  try {
    const parsed = JSON.parse(description);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return JSON.stringify({ ...parsed, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() });
  } catch {
    return null;
  }
};

/**
 * When a meeting starts and ends. The stored IST hour block, or the exact minutes the PM picked when
 * they still fit that block (another screen that moves the meeting changes only the hours).
 */
export const getMeetingWindow = (meeting) => {
  const dayKey = storedDayKey(meeting?.date);
  if (!dayKey) return { startsAt: new Date(Number.NaN), endsAt: new Date(Number.NaN) };
  const startHour = Number(meeting.startHour || 0);
  const endHour = Number(meeting.endHour || 0);

  const exact = readExactMeetingTimes(meeting.description);
  if (exact) {
    const block = toIstHourBlock(exact.startsAt, exact.endsAt);
    if (block.dayKey === dayKey && block.startHour === startHour && block.endHour === endHour) {
      return exact;
    }
  }
  return { startsAt: atIst(dayKey, startHour), endsAt: atIst(dayKey, endHour) };
};

const getRelativeMeetingFlags = (startsAt) => {
  const now = new Date();
  const diffMinutes = Math.round((startsAt.getTime() - now.getTime()) / 60000);
  const valid = !Number.isNaN(startsAt.getTime());
  const dayKey = valid ? istDateKey(startsAt) : null;

  return {
    // Today and tomorrow in India time.
    isToday: valid && dayKey === istDateKey(now),
    isTomorrow: valid && dayKey === istDateKey(new Date(now.getTime() + DAY_MS)),
    isInThirtyMinutes: diffMinutes >= 0 && diffMinutes <= 30,
  };
};

const getAcceptedProposal = (project) => {
  const proposals = Array.isArray(project?.proposals) ? project.proposals : [];
  return (
    proposals.find((proposal) => proposal?.status === "ACCEPTED") ||
    proposals.find((proposal) => proposal?.status === "REPLACED") ||
    proposals[0] ||
    null
  );
};

const getProjectChatFreelancerIds = (project = {}) =>
  Array.from(
    new Set(
      asArray(project?.proposals)
        .map((proposal) => normalizeText(proposal?.freelancerId))
        .filter(Boolean)
    )
  );

const getCanonicalProjectChatServiceKey = (project = {}) => {
  const projectId = normalizeText(project?.id);
  const ownerId = normalizeText(project?.ownerId);
  const activeProposal = getAcceptedProposal(project);
  const freelancerId = normalizeText(activeProposal?.freelancerId);

  if (projectId && ownerId && freelancerId) {
    return `CHAT:${projectId}:${ownerId}:${freelancerId}`;
  }

  return projectId ? `project:${projectId}` : "";
};

const compareProjectChatConversations = (left = {}, right = {}) => {
  const leftMessageCount = Number(left?._count?.messages || 0);
  const rightMessageCount = Number(right?._count?.messages || 0);

  if (leftMessageCount !== rightMessageCount) {
    return rightMessageCount - leftMessageCount;
  }

  const leftLastMessageAt = left?.messages?.[0]?.createdAt
    ? new Date(left.messages[0].createdAt).getTime()
    : 0;
  const rightLastMessageAt = right?.messages?.[0]?.createdAt
    ? new Date(right.messages[0].createdAt).getTime()
    : 0;

  if (leftLastMessageAt !== rightLastMessageAt) {
    return rightLastMessageAt - leftLastMessageAt;
  }

  return new Date(right?.updatedAt || 0).getTime() - new Date(left?.updatedAt || 0).getTime();
};

const listProjectScopedChatConversations = async (projectId) => {
  const normalizedProjectId = normalizeText(projectId);
  if (!normalizedProjectId) return [];

  const conversations = await prisma.chatConversation.findMany({
    where: {
      OR: [
        { service: { startsWith: `CHAT:${normalizedProjectId}:` } },
        { service: `project:${normalizedProjectId}` },
      ],
    },
    include: {
      messages: { orderBy: { createdAt: "desc" }, take: 1 },
      _count: { select: { messages: true } },
    },
    orderBy: { updatedAt: "desc" },
  });

  return conversations.sort(compareProjectChatConversations);
};

const findLegacyProjectConversation = async (project = {}) => {
  const ownerId = normalizeText(project?.ownerId);
  const legacyKeys = ownerId
    ? getProjectChatFreelancerIds(project).map(
        (freelancerId) => `CHAT:${ownerId}:${freelancerId}`
      )
    : [];

  if (!legacyKeys.length) return null;

  const conversations = await prisma.chatConversation.findMany({
    where: {
      service: { in: legacyKeys },
    },
    include: {
      messages: { orderBy: { createdAt: "desc" }, take: 1 },
      _count: { select: { messages: true } },
    },
    orderBy: { updatedAt: "desc" },
  });

  const [bestConversation] = conversations.sort(compareProjectChatConversations);
  return bestConversation || null;
};

const resolvePmProjectChatConversations = async (project = {}) => {
  const projectId = normalizeText(project?.id);
  if (!projectId) return [];

  const scopedConversations = await listProjectScopedChatConversations(projectId);
  if (scopedConversations.length) {
    return scopedConversations;
  }

  const legacyConversation = await findLegacyProjectConversation(project);
  if (!legacyConversation) {
    return [];
  }

  const canonicalServiceKey = getCanonicalProjectChatServiceKey(project);
  if (!canonicalServiceKey || canonicalServiceKey === legacyConversation.service) {
    return [legacyConversation];
  }

  const migratedConversation = await prisma.chatConversation.update({
    where: { id: legacyConversation.id },
    data: {
      service: canonicalServiceKey,
      projectTitle: project?.title || legacyConversation.projectTitle || "Project Chat",
    },
    include: {
      messages: { orderBy: { createdAt: "desc" }, take: 1 },
      _count: { select: { messages: true } },
    },
  });

  return [migratedConversation];
};

const getFreelancerChangeRequests = (project = {}) =>
  Array.isArray(project?.freelancerChangeRequests)
    ? project.freelancerChangeRequests
    : [];

const getLatestPendingFreelancerChangeRequest = (project = {}) =>
  [...getFreelancerChangeRequests(project)]
    .reverse()
    .find(
      (request) => String(request?.status || "").toUpperCase() === "PENDING"
    ) || null;

const resolveFreelancerChangeRequestsAfterAssignment = ({
  requests = [],
  resolverId,
  replacementFreelancer,
}) => {
  let resolved = false;

  return requests.map((request) => {
    if (
      resolved ||
      String(request?.status || "").toUpperCase() !== "PENDING"
    ) {
      return request;
    }

    resolved = true;

    return {
      ...request,
      status: "RESOLVED",
      resolvedAt: new Date().toISOString(),
      resolvedById: resolverId,
      replacementFreelancerId: replacementFreelancer?.id || null,
      replacementFreelancerName: replacementFreelancer?.fullName || null,
    };
  });
};

const buildFreelancerAssignmentHistory = (project = {}) => {
  const proposals = Array.isArray(project?.proposals) ? project.proposals : [];

  return proposals
    .filter((proposal) => {
      const status = String(proposal?.status || "").toUpperCase();
      return (
        (status === "ACCEPTED" || status === "REPLACED") &&
        proposal?.freelancer
      );
    })
    .map((proposal) => {
      const status = String(proposal?.status || "").toUpperCase();
      const startedAt = toIsoOrNull(proposal.createdAt);
      const replacedAt =
        status === "REPLACED" ? toIsoOrNull(proposal.updatedAt) : null;

      return {
        proposalId: proposal.id,
        freelancerId: proposal.freelancer.id,
        freelancerName: proposal.freelancer.fullName || "Freelancer",
        freelancerAvatar: proposal.freelancer.avatar || null,
        status: status === "ACCEPTED" ? "CURRENT" : "REPLACED",
        startedAt,
        endedAt: replacedAt,
      };
    })
    .filter((entry) => entry.startedAt)
    .sort((left, right) => new Date(right.startedAt) - new Date(left.startedAt));
};

const toTaskKeySet = (value) => {
  if (Array.isArray(value)) {
    return new Set(value.map((item) => String(item || "").trim()).filter(Boolean));
  }

  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) {
        return new Set(parsed.map((item) => String(item || "").trim()).filter(Boolean));
      }
    } catch {
      return new Set();
    }
  }

  return new Set();
};

const hasFirstTaskCompletion = (project) => {
  const sop = getSopFromTitle(project?.title || "");
  const firstTask = Array.isArray(sop?.tasks) ? sop.tasks[0] : null;
  if (!firstTask) return false;

  const taskKey = `${firstTask.phase}-${firstTask.id}`;
  return toTaskKeySet(project?.completedTasks).has(taskKey);
};

const getApprovedPhaseSet = (project = {}) =>
  new Set(
    (Array.isArray(project?.milestoneApprovals) ? project.milestoneApprovals : [])
      .map((item) => Number(item?.phase))
      .filter(Number.isFinite)
  );

const countCompletedLifecyclePhases = (project = {}) => {
  const approved = getApprovedPhaseSet(project);
  const phase1Done =
    hasFirstTaskCompletion(project) ||
    approved.has(2) ||
    approved.has(3) ||
    approved.has(4);

  return [phase1Done, approved.has(2), approved.has(3), approved.has(4)].filter(Boolean).length;
};

const isProjectOperationallyCompleted = (project = {}) =>
  countCompletedLifecyclePhases(project) >= 4;

const countPmFreelancerReassignments = (project = {}) => {
  const proposals = Array.isArray(project?.proposals) ? project.proposals : [];

  return proposals.filter((proposal) => {
    if (String(proposal?.status || "").toUpperCase() !== "REPLACED") return false;

    const reasonKey = String(proposal?.rejectionReasonKey || "").toLowerCase();
    return (
      reasonKey === "project_manager_reassignment" ||
      reasonKey === "project_manager_reassignment_admin_approved"
    );
  }).length;
};

const findOpenPmReassignmentApprovalRequest = async (projectId) =>
  prisma.adminEscalation.findFirst({
    where: {
      projectId,
      status: "OPEN",
      notes: {
        contains: `"source":"${PM_REASSIGNMENT_APPROVAL_SOURCE}"`,
      },
    },
    orderBy: { createdAt: "desc" },
  });

const notifyAdminsAboutPmReassignmentApproval = async ({
  projectId,
  projectTitle,
  requestedByName,
  freelancerName,
}) => {
  const admins = await prisma.user.findMany({
    where: { role: "ADMIN", status: "ACTIVE" },
    select: { id: true },
  });

  await Promise.all(
    admins.map((admin) =>
      sendNotificationToUser(admin.id, {
        type: "admin_approval_required",
        title: "Freelancer reassignment approval required",
        message: `${requestedByName} requested Admin approval to assign ${freelancerName} on "${projectTitle}".`,
        data: { projectId },
      }).catch(() => null)
    )
  );
};

const mapProjectStatusForPm = (project) => {
  const hasIssue = Array.isArray(project?.disputes)
    ? project.disputes.some((entry) => String(entry.status || "").toUpperCase() !== "RESOLVED")
    : false;

  if (hasIssue) return { label: "Issue Raised", color: "red" };

  const status = String(project?.status || "").toUpperCase();
  if (status === "DRAFT") return { label: "Proposal", color: "gray" };
  if (isProjectOperationallyCompleted(project)) {
    return { label: "Completed", color: "green" };
  }
  if (status === "IN_PROGRESS" || countCompletedLifecyclePhases(project) > 0) {
    return { label: "In Progress", color: "indigo" };
  }
  if (status === "OPEN" || status === "AWAITING_PAYMENT" || status === "COMPLETED") {
    return { label: "Started", color: "blue" };
  }

  return { label: "Started", color: "blue" };
};

const buildMilestonesForProject = (project) => {
  const approved = new Set(
    (Array.isArray(project?.milestoneApprovals) ? project.milestoneApprovals : []).map((item) => Number(item.phase))
  );
  const firstTaskCompleted = hasFirstTaskCompletion(project);
  const phase1Done = firstTaskCompleted || approved.has(2) || approved.has(3) || approved.has(4);

  let phaseRows = [];
  if (project?.customSop?.phases && Array.isArray(project.customSop.phases) && project.customSop.phases.length > 0) {
    phaseRows = project.customSop.phases.map((p, index) => ({
      phase: Number(p.id) || (index + 1),
      title: cleanPlanItemName(p.name) || `Phase ${index + 1}`, // round 7 (S2): no status word on the name
    }));
  } else {
    phaseRows = [
      { phase: 1, title: "Kickoff & UI Design" },
      { phase: 2, title: "Core Development" },
      { phase: 3, title: "Integration & Testing" },
      { phase: 4, title: "Launch & Documentation" },
    ];
  }

  // Round 7 (S2): what each part is worth comes from the project's payment plan (partAmountsFromPlan: the
  // payment tracker's installments on the part whose approval pays them out). It was the SOP phase's
  // "progress" (0 in every saved work plan, so every part showed "Worth ₹0"). null = not known yet.
  let planParts = null;
  try {
    planParts = partAmountsFromPlan(resolveProjectPaymentPlan(project), phaseRows.length);
  } catch {
    planParts = null;
  }

  return phaseRows.map((entry, index) => {
    const amount = planParts ? planParts[index].amount : null;
    const isApproved = entry.phase === 1 ? phase1Done : approved.has(entry.phase);

    let status = "Locked";
    let eligibleForApproval = false;

    if (entry.phase === 1) {
      status = phase1Done ? "Completed" : "Pending";
    } else if (isApproved) {
      status = "Approved";
    } else if (
      (entry.phase === 2 && phase1Done) ||
      (entry.phase === 3 && approved.has(2)) ||
      (entry.phase === 4 && approved.has(3))
    ) {
      status = "Pending Approval";
      eligibleForApproval = true;
    }

    return {
      phase: entry.phase,
      title: entry.title,
      percentage: planParts ? planParts[index].percentage : null,
      amount,
      status,
      eligibleForApproval,
      validationNotes:
        entry.phase === 1
          ? firstTaskCompleted
            ? "First task completed by freelancer. Phase 2 can move to PM approval."
            : "Waiting for freelancer to complete first task."
          : eligibleForApproval
            ? "Ready for Project Manager approval."
            : "Waiting for previous phase completion.",
    };
  });
};

// The project's own Project Manager may open and act on it; an active ADMIN may open and act on any
// project. Every other check of the calling handler still applies.
const ensureAssignedPm = async ({ projectId, pmId }) => {
  const project = await deps.prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, managerId: true, ownerId: true, title: true },
  });

  if (!project) {
    throw new AppError("Project not found.", 404);
  }

  if (String(project.managerId || "") !== String(pmId) && !(await isActiveAdminUser(pmId))) {
    throw new AppError("Only assigned Project Manager can access this project.", 403);
  }

  return project;
};

const serializeMeeting = (meeting) => {
  const { startsAt, endsAt } = getMeetingWindow(meeting);
  const meta = parseDescriptionMeta(meeting.description || "");
  const relative = getRelativeMeetingFlags(startsAt);

  const freelancer = getAcceptedProposal(meeting?.project)?.freelancer;
  const participants = [
    { name: "You", role: "PM", avatar: null, initials: "PM" }
  ];
  
  if (meta.participantScope === "CLIENT" || meta.participantScope === "BOTH") {
    if (meeting?.project?.owner) {
        participants.push({
            name: meeting.project.owner.fullName,
            role: "Client",
            avatar: null,
            initials: meeting.project.owner.fullName.split(" ").map(n => n[0]).join("").toUpperCase().slice(0, 2)
        });
    }
  }
  
  if (meta.participantScope === "FREELANCER" || meta.participantScope === "BOTH") {
    if (freelancer) {
        participants.push({
            name: freelancer.fullName,
            role: "Freelancer",
            avatar: freelancer.avatar,
            initials: freelancer.fullName.split(" ").map(n => n[0]).join("").toUpperCase().slice(0, 2)
        });
    }
  }

  return {
    id: meeting.id,
    title: meeting.title,
    projectId: meeting.projectId,
    projectName: meeting?.project?.title || "General",
    participants,
    participantScope: meta.participantScope,
    platform: meta.platform,
    platformLabel: resolveMeetingPlatformLabel(meta.platform, meta.platformLabel),
    notes: meta.notes,
    meetingType: meta.meetingType,
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    meetingLink: meeting.meetingLink || null,
    status: meeting.status,
    ...relative,
  };
};

// GET /pm/dashboard/summary. The lead PM (an admin) sees every project (?managerId= narrows it to one
// PM); a project manager sees their own. Progress and open issues (unresolved disputes + open AI
// decisions) come from the shared project health (modules/projects/project-health.js), so the Overview,
// the projects list and the AI page show the same numbers.
export const getPmDashboardSummary = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);
  const db = deps.prisma;
  const now = deps.now();
  const scope = await resolveViewerScope(db, userId, req.query?.managerId);
  const activeWhere = { ...scopeWhere(scope), status: { notIn: NON_ACTIVE_PROJECT_STATUSES } };

  const projects = await db.project.findMany({
    where: activeWhere,
    include: {
      owner: { select: { id: true, fullName: true, email: true } },
      proposals: {
        where: { status: { in: ["ACCEPTED", "REPLACED"] } },
        include: {
          freelancer: {
            select: {
              id: true,
              fullName: true,
              email: true,
              avatar: true,
              freelancerProfile: {
                select: {
                  rating: true,
                  reviewCount: true,
                  openToWork: true,
                },
              },
            },
          },
        },
        orderBy: { createdAt: "desc" },
      },
      disputes: { select: { id: true, status: true } },
      milestoneApprovals: { select: { phase: true } },
    },
    orderBy: { updatedAt: "desc" },
    take: DASHBOARD_PROJECT_CARDS,
  });

  const meetings = await db.appointment.findMany({
    where: {
      ...(scope.all ? {} : { managerId: scope.managerId }),
      date: { gte: startOfDay(now) },
      status: { in: ["PENDING", "APPROVED"] },
    },
    include: {
      bookedBy: { select: { id: true, fullName: true, role: true } },
      project: {
        select: {
          id: true,
          title: true,
          owner: { select: { fullName: true } },
          proposals: {
            where: { status: { in: ["ACCEPTED", "REPLACED"] } },
            include: { freelancer: { select: { id: true, fullName: true, avatar: true } } },
            orderBy: { createdAt: "desc" },
            take: 1,
          },
        },
      },
    },
    orderBy: [{ date: "asc" }, { startHour: "asc" }],
    take: 12,
  });

  // Every project in scope (any status), so the open issues match the AI page's open decisions.
  const healthEntries = await loadProjectHealth(db, scope.all ? { all: true } : { managerId: scope.managerId }, { now });
  const healthById = new Map(healthEntries.map((entry) => [String(entry.project.id), entry]));
  const chat = await loadChatStats(
    db,
    projects.map((project) => healthById.get(String(project.id))).filter(Boolean),
    { viewerId: userId, withLast: true }
  );
  const noIssues = { disputes: 0, decisions: 0, total: 0 };

  const cardRows = projects.map((project) => {
    const activeProposal = getAcceptedProposal(project);
    const health = healthById.get(String(project.id))?.health || null;
    const chatRow = chat.get(String(project.id)) || { unread: 0, total: 0, last: null };
    const latestMessage = chatRow.last;
    const openIssues = health?.openIssues || noIssues;

    const freelancer = activeProposal?.freelancer;
    const mappedStatus = mapProjectStatusForPm(project);

    const nextMeeting = meetings.find((meeting) => String(meeting.projectId || "") === String(project.id));
    const nextMeetingWindow = nextMeeting ? getMeetingWindow(nextMeeting) : null;

    return {
      unreadMessages: chatRow.unread,
      card: {
        id: project.id,
        projectName: project.title,
        clientName: project?.owner?.fullName || "Unknown Client",
        assignedFreelancer: freelancer?.fullName || "Unassigned",
        freelancerAvatar: freelancer?.avatar || null,
        status: mappedStatus.label,
        statusColor: mappedStatus.color,
        totalMessages: chatRow.total,
        unreadMessages: chatRow.unread,
        lastMessageSender:
          String(latestMessage?.senderRole || "").toUpperCase() === PM_ROLE
            ? "Project Manager"
            : latestMessage?.senderName || latestMessage?.senderRole || null,
        lastActivityTime: toIsoOrNull(latestMessage?.createdAt || project.updatedAt),
        // Done tasks out of all tasks (the merged SOP + AI list), the same number as the project page.
        milestoneProgress: health?.progressPercent ?? 0,
        upcomingMeeting: nextMeetingWindow ? nextMeetingWindow.startsAt.toISOString() : null,
        urgentMeeting: nextMeetingWindow ? getRelativeMeetingFlags(nextMeetingWindow.startsAt).isInThirtyMinutes : false,
        hasIssue: openIssues.total > 0,
        openIssues,
        health,
      },
    };
  });

  const cards = cardRows.map((entry) => entry.card);
  const totalUnread = cardRows.reduce(
    (sum, entry) => sum + Number(entry?.unreadMessages || 0),
    0
  );

  const activeCount = await db.project.count({ where: activeWhere });
  const capacityLimit = await getMaxActiveProjects(db);

  const issueTotals = healthEntries.reduce(
    (sum, entry) => ({
      disputes: sum.disputes + Number(entry.health?.openIssues?.disputes || 0),
      decisions: sum.decisions + Number(entry.health?.openIssues?.decisions || 0),
    }),
    { disputes: 0, decisions: 0 }
  );

  res.json({
    data: {
      stats: {
        activeProjects: activeCount,
        openIssues: issueTotals.disputes + issueTotals.decisions,
        openDisputes: issueTotals.disputes,
        decisionsWaiting: issueTotals.decisions,
        unreadMessages: totalUnread,
        upcomingMeetings: meetings.length,
      },
      projectCapacity: {
        used: activeCount,
        limit: capacityLimit,
        canTakeMore: !isCountAtCapacity(activeCount, capacityLimit),
      },
      projects: cards,
      upcomingMeetings: meetings.map((meeting) => serializeMeeting(meeting)),
      viewer: { isLead: Boolean(scope.isLead) },
    },
  });
});
export const getPmProjectDetails = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  const projectId = req.params?.id;
  if (!userId) throw new AppError("Authentication required", 401);

  await ensureAssignedPm({ projectId, pmId: userId });

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      owner: {
        select: {
          id: true,
          fullName: true,
          email: true,
          avatar: true,
          clientProfile: {
            select: { profileDetails: true },
          },
          // The client's profile page saves "Company name" here (profile.controller.js → companyName).
          freelancerProfile: {
            select: { companyName: true },
          },
        },
      },
      proposals: {
        where: { status: { in: ["ACCEPTED", "REPLACED"] } },
        include: {
          freelancer: {
            select: {
              id: true,
              fullName: true,
              email: true,
              avatar: true,
              createdAt: true,
              status: true,
              freelancerProfile: {
                select: {
                  rating: true,
                  reviewCount: true,
                  experienceYears: true,
                  openToWork: true,
                  serviceDetails: true,
                  profilePhoto: true,
                },
              },
            },
          },
        },
        orderBy: { createdAt: "desc" },
      },
      disputes: {
        include: { raisedBy: { select: { fullName: true, role: true } } },
        orderBy: { createdAt: "desc" },
      },
      appointments: {
        include: { bookedBy: { select: { id: true, fullName: true, role: true } } },
        orderBy: [{ date: "desc" }, { startHour: "desc" }],
      },
      milestoneApprovals: {
        include: { manager: { select: { fullName: true } } },
        orderBy: { createdAt: "asc" },
      },
      payments: {
        where: { status: { in: ["PENDING", "PROCESSING", "COMPLETED"] } },
        orderBy: { createdAt: "desc" },
      },
      tasks: { orderBy: { createdAt: "asc" } },
    },
  });

  if (!project) throw new AppError("Project not found.", 404);

  const activeProposal = getAcceptedProposal(project);
  const activeServiceKey =
    project?.ownerId && activeProposal?.freelancerId
      ? `CHAT:${project.id}:${project.ownerId}:${activeProposal.freelancerId}`
      : null;

  const conversation = (activeServiceKey
    ? await prisma.chatConversation.findFirst({
        where: { service: activeServiceKey },
        include: {
          messages: { orderBy: { createdAt: "desc" }, take: 1 },
          _count: { select: { messages: true } },
        },
        orderBy: { updatedAt: "desc" },
      })
    : null) ||
    (await prisma.chatConversation.findFirst({
      where: {
        OR: [{ service: { startsWith: `CHAT:${project.id}:` } }, { service: { contains: project.id } }],
      },
      include: {
        messages: { orderBy: { createdAt: "desc" }, take: 1 },
        _count: { select: { messages: true } },
      },
      orderBy: { updatedAt: "desc" },
    }));

  const unreadMessages = conversation?.id
    ? await prisma.chatMessage.count({
        where: {
          conversationId: conversation.id,
          readAt: null,
          NOT: [{ senderId: userId }, { senderRole: PM_ROLE }],
        },
      })
    : 0;

  const mappedStatus = mapProjectStatusForPm(project);
  const milestones = buildMilestonesForProject(project);
  const freelancer = activeProposal?.freelancer || null;
  const freelancerAssignmentHistory = buildFreelancerAssignmentHistory(project);
  const details = freelancer ? await resolveUserProfileDetails(freelancer) : {};
  const portfolioProjects = freelancer
    ? extractPortfolioProjectsFromProfileDetails(details || {})
    : [];
  // Real history: the expert's finished projects on Catalance (null when it cannot be read).
  const completedProjectsCount = freelancer
    ? await prisma.project
        .count({
          where: {
            status: "COMPLETED",
            proposals: { some: { freelancerId: freelancer.id, status: "ACCEPTED" } },
          },
        })
        .catch(() => null)
    : null;
  const clientProfileDetails = asObject(project?.owner?.clientProfile?.profileDetails);
  const clientCompany =
    normalizeText(project?.owner?.freelancerProfile?.companyName) ||
    normalizeText(clientProfileDetails.companyName) ||
    normalizeText(clientProfileDetails.businessName) ||
    normalizeText(project?.businessName) ||
    null;

  const logs = [
    ...project.disputes.map((item) => ({
      id: `dispute-${item.id}`,
      type: "Issue Raised",
      content: item.description,
      actor: item?.raisedBy?.fullName || "Unknown",
      createdAt: toIsoOrNull(item.createdAt),
    })),
    ...project.milestoneApprovals.map((item) => ({
      id: `milestone-${item.id}`,
      type: "Milestone Approval",
      content: `Phase ${item.phase} approved`,
      actor: item?.manager?.fullName || "Project Manager",
      createdAt: toIsoOrNull(item.createdAt),
    })),
    ...project.payments.map((item) => ({
      id: `payment-${item.id}`,
      type: "Payment",
      content: `INR ${Number(item.amount || 0).toLocaleString("en-IN")} (${item.status})`,
      actor: "System",
      createdAt: toIsoOrNull(item.createdAt),
    })),
  ]
    .filter((entry) => entry.createdAt)
    .sort((left, right) => new Date(right.createdAt) - new Date(left.createdAt));

  res.json({
    data: {
      project: {
        id: project.id,
        title: project.title,
        description: project.description,
        status: mappedStatus,
        budget: Number(project.budget || 0),
        progress: Number(project.progress || 0),
        completedTasks: typeof project.completedTasks === "string" ? (function(){ try { return JSON.parse(project.completedTasks); } catch { return []; } })() : (Array.isArray(project.completedTasks) ? project.completedTasks : []),
        verifiedTasks: typeof project.verifiedTasks === "string" ? (function(){ try { return JSON.parse(project.verifiedTasks); } catch { return []; } })() : (Array.isArray(project.verifiedTasks) ? project.verifiedTasks : []),
        customSop: typeof project.customSop === "string" ? JSON.parse(project.customSop) : (project.customSop || null),
        isSopApprovedByPM: Boolean(project.isSopApprovedByPM),
        createdAt: toIsoOrNull(project.createdAt),
        updatedAt: toIsoOrNull(project.updatedAt),
      },
      clientProfile: {
        id: project?.owner?.id,
        clientName: project?.owner?.fullName || "Unknown",
        email: project?.owner?.email || null,
        company: clientCompany,
        projectBrief: project.title,
        requirements: project.description,
        avatar: project?.owner?.avatar || null,
        budget: Number(project.budget || 0),
        communicationHistorySummary: {
          totalMessages: conversation?._count?.messages || 0,
          unreadMessages,
          lastMessageSender:
            conversation?.messages?.[0]?.senderRole === PM_ROLE
              ? "Project Manager"
              : conversation?.messages?.[0]?.senderName || conversation?.messages?.[0]?.senderRole || null,
          lastInteractionTime: toIsoOrNull(conversation?.messages?.[0]?.createdAt || project.updatedAt),
        },
        meetingHistorySummary: {
          totalMeetings: project.appointments.length,
          upcomingMeetings: project.appointments.filter((entry) => getMeetingWindow(entry).startsAt > new Date()).length,
        },
      },
      freelancerProfile: freelancer
        ? {
            id: freelancer.id,
            freelancerName: freelancer.fullName,
            avatar: freelancer.avatar,
            skills: Array.isArray(details?.skills) ? details.skills : [],
            rating: Number(freelancer.freelancerProfile?.rating || 0),
            reviewsCount: Number(freelancer.freelancerProfile?.reviewCount || 0),
            portfolio: details?.identity?.portfolioUrl || portfolioProjects[0]?.link || null,
            portfolioProjects,
            completedProjectsCount,
            pastProjectsSummary:
              completedProjectsCount === null
                ? null
                : completedProjectsCount === 0
                  ? "No completed projects on Catalance yet."
                  : `${completedProjectsCount} completed project${completedProjectsCount === 1 ? "" : "s"} on Catalance.`,
            platformActivity: freelancer.status || "ACTIVE",
            experienceYears: Number(freelancer.freelancerProfile?.experienceYears || 0),
          }
        : null,
      freelancerAssignmentHistory,
      milestones,
      handoverChecklist: {
        sourceCodeTransferred: Boolean(project.closureHandoverConfirmed),
        documentationFinalized: Boolean(project.closureDeliverablesConfirmed),
        credentialsShared: Boolean(project.closureReceiptConfirmed),
        finalFilesDelivered: Boolean(project.closureDeliverablesConfirmed),
        noPendingIssues: Boolean(project.closureNoIssuesConfirmed),
      },
      logs,
    },
  });
});

export const getPmUpcomingMeetings = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);

  const meetings = await prisma.appointment.findMany({
    where: {
      managerId: userId,
      date: { gte: startOfDay(new Date()) },
      status: { in: ["PENDING", "APPROVED"] },
    },
    include: {
      bookedBy: { select: { id: true, fullName: true, role: true } },
      project: {
        select: {
          id: true,
          title: true,
          owner: { select: { fullName: true } },
          proposals: {
            where: { status: { in: ["ACCEPTED", "REPLACED"] } },
            include: { freelancer: { select: { id: true, fullName: true, avatar: true } } },
            orderBy: { createdAt: "desc" },
            take: 1,
          },
        },
      },
    },
    orderBy: [{ date: "asc" }, { startHour: "asc" }],
    take: 20,
  });

  res.json({
    data: meetings.map((meeting) => serializeMeeting(meeting)),
  });
});

export const getPmProjectMessages = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  const projectId = req.params?.id;
  if (!userId) throw new AppError("Authentication required", 401);

  await ensureAssignedPm({ projectId, pmId: userId });

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      title: true,
      ownerId: true,
      managerId: true,
      proposals: {
        where: { status: { in: ["ACCEPTED", "REPLACED"] } },
        select: { freelancerId: true },
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!project) throw new AppError("Project not found.", 404);
  const conversations = await resolvePmProjectChatConversations(project);
  const conversationIds = conversations.map((conversation) => conversation.id);

  if (!conversationIds.length) {
    res.json({ data: { conversation: null, conversations: [], messages: [] } });
    return;
  }

  await prisma.chatMessage.updateMany({
    where: {
      conversationId: { in: conversationIds },
      readAt: null,
      NOT: [{ senderId: userId }, { senderRole: PM_ROLE }],
    },
    data: {
      readAt: new Date(),
    },
  });

  const latestConversation = [...conversations].sort(compareProjectChatConversations)[0] || null;
  const messages = await prisma.chatMessage.findMany({
    where: { conversationId: { in: conversationIds } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 1000,
  });
  // The PM sees the original text; mark what the client and the expert see as hidden.
  const hiddenMarks = await createChatContactPrivacy({ prisma }).staffMarks(messages);
  // Who wrote each message, by account id: "AI project manager", "Project manager (Asha)", "Client", "Expert".
  const senders = await labelProjectMessages(prisma, { project, messages });

  res.json({
    data: {
      conversation: latestConversation
        ? {
            id: latestConversation.id,
            service: latestConversation.service,
            projectTitle: latestConversation.projectTitle,
          }
        : null,
      conversations: conversations.map((conversation) => ({
        id: conversation.id,
        service: conversation.service,
        projectTitle: conversation.projectTitle,
      })),
      messages: messages.map((message, index) => ({
        id: message.id,
        conversationId: message.conversationId,
        content: message.content,
        // { name, size, type, url } of a file sent in the chat (by anyone), or null.
        attachment: message.deleted ? null : message.attachment || null,
        senderRole: message.senderRole,
        // AI | PM | CLIENT | EXPERT | STAFF | OTHER and the words to show for it.
        senderKind: senders[index].senderKind,
        senderLabel: senders[index].senderLabel,
        // Written by the person reading (the AI writes under the PM's account but is never "you").
        isMine: senders[index].senderKind !== SENDER_KIND.AI && String(message.senderId || "") === String(userId),
        createdAt: toIsoOrNull(message.createdAt),
        ...hiddenMarks[index],
      })),
    },
  });
});

/**
 * Posts one message as "Project Manager" in the project's chat (the conversation the client and the
 * expert chats read: CHAT:<projectId>:<clientId>:<expertId>). `project` needs id, title, ownerId and
 * its proposals (freelancerId, status). `attachment` ({ name, size, type, url }) is optional.
 */
const postPmProjectChatMessage = async ({ project, actorId, content, attachment = null }) => {
  const db = deps.prisma;
  const serviceKey = getCanonicalProjectChatServiceKey(project);

  let conversation = await db.chatConversation.findFirst({
    where: { service: serviceKey },
    orderBy: { updatedAt: "desc" },
  });

  if (!conversation) {
    conversation = await db.chatConversation.create({
      data: {
        service: serviceKey,
        projectTitle: project.title,
        createdById: actorId,
      },
    });
  }

  const message = await db.chatMessage.create({
    data: {
      conversationId: conversation.id,
      senderId: actorId,
      senderRole: PM_ROLE,
      senderName: "Project Manager",
      role: "user",
      content,
      ...(attachment ? { attachment } : {}),
    },
  });

  await db.chatConversation.update({
    where: { id: conversation.id },
    data: { updatedAt: new Date() },
  });

  return { conversation, message };
};

export const sendPmProjectMessage = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  const projectId = req.params?.id;

  if (!userId) throw new AppError("Authentication required", 401);
  const attachment = parsePmChatAttachment(req.body?.attachment, {
    prefixes: chatUploadUrlPrefixes({ host: req.get?.("host") || req.headers?.host || "" }),
  });
  const { scope, body, stored } = resolveScopedPmMessage({
    content: req.body?.content || req.body?.message,
    scope: req.body?.scope,
    allowEmptyBody: Boolean(attachment),
  });

  const project = await deps.prisma.project.findUnique({
    where: { id: projectId },
    include: {
      owner: { select: { id: true } },
      proposals: {
        where: { status: { in: ["ACCEPTED", "REPLACED"] } },
        select: { freelancerId: true, status: true },
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!project) throw new AppError("Project not found.", 404);
  if (String(project.managerId || "") !== String(userId) && !(await isActiveAdminUser(userId))) {
    throw new AppError("Only assigned Project Manager can send project messages.", 403);
  }

  const activeProposal = getAcceptedProposal(project);
  const freelancerId = normalizeText(activeProposal?.freelancerId);
  if (scope === "FREELANCER" && !freelancerId) {
    throw new AppError("This project has no expert yet, so an expert-only message cannot be sent.", 400);
  }

  const { conversation, message } = await postPmProjectChatMessage({
    project,
    actorId: userId,
    content: stored,
    attachment,
  });

  // A private message is only announced to the party it is for (in-app, email, push, socket and
  // WhatsApp all go through sendNotificationToUser), and the preview never shows the scope tag.
  const recipients = [
    scopeIncludesClient(scope) ? { id: normalizeText(project.ownerId), audience: "client" } : null,
    scopeIncludesFreelancer(scope) && freelancerId ? { id: freelancerId, audience: "freelancer" } : null,
  ].filter((entry) => entry?.id && String(entry.id) !== String(userId));
  const preview = body || `sent a file: ${attachment?.name || "file"}`;

  await Promise.all(
    recipients.map((recipient) =>
      deps.sendNotificationToUser(recipient.id, {
        type: "chat",
        audience: recipient.audience,
        title: "Project Manager message",
        // The client reads it on WhatsApp: the whole message, not a preview, and also while the
        // Sales Bot normally sends that client's updates (a person wrote it).
        message: `Project Manager: ${preview.slice(0, recipient.audience === "client" ? 900 : 120)}`,
        data: { projectId, conversationId: conversation.id, ...(recipient.audience === "client" ? { fromPerson: true } : {}) },
      }).catch(() => null)
    )
  );

  // The sender is the project's PM or an active admin (checked above): "Project manager" / "Catalance team".
  const sender = describeChatSender(
    message,
    chatPeople({
      ownerId: project.ownerId,
      managerId: project.managerId,
      expertIds: projectExpertIds(project),
      users: new Map([[String(userId), { name: "", staff: true, expert: false }]]),
    })
  );

  res.status(201).json({
    data: {
      id: message.id,
      content: message.content,
      attachment: message.attachment || attachment || null,
      scope,
      senderRole: message.senderRole,
      senderKind: sender.senderKind,
      senderLabel: sender.senderLabel,
      isMine: true,
      createdAt: toIsoOrNull(message.createdAt),
      conversationId: conversation.id,
    },
  });
});

/**
 * Tells the client and the hired expert about a project change: one message as "Project Manager" in
 * the project chat (both see it) and a notification to each, through the same helpers as
 * sendPmProjectMessage. Used by pause / resume (project.controller.js). Never throws: the change
 * itself is already saved. Returns { posted, conversationId, notified: { client, freelancer } }.
 */
export const announcePmProjectUpdate = async ({ projectId, actorId, title, text } = {}) => {
  const result = { posted: false, conversationId: null, notified: { client: false, freelancer: false } };
  try {
    const project = await deps.prisma.project.findUnique({
      where: { id: String(projectId || "") },
      select: {
        id: true,
        title: true,
        ownerId: true,
        proposals: {
          where: { status: { in: ["ACCEPTED", "REPLACED"] } },
          select: { freelancerId: true, status: true },
          orderBy: { createdAt: "desc" },
        },
      },
    });
    if (!project) return result;

    const { conversation } = await postPmProjectChatMessage({ project, actorId, content: text });
    result.posted = true;
    result.conversationId = conversation.id;

    // Only the hired expert is told (a replaced expert is no longer on the project).
    const hired = asArray(project.proposals).find((proposal) => normalizeText(proposal?.status).toUpperCase() === "ACCEPTED");
    const recipients = [
      { id: normalizeText(project.ownerId), audience: "client" },
      { id: normalizeText(hired?.freelancerId), audience: "freelancer" },
    ].filter((entry) => entry.id && entry.id !== String(actorId));

    await Promise.all(
      recipients.map(async (recipient) => {
        const sent = await deps
          .sendNotificationToUser(recipient.id, {
            type: "chat",
            audience: recipient.audience,
            title,
            message: `Project Manager: ${String(text || "").slice(0, 160)}`,
            data: { projectId: project.id, conversationId: conversation.id },
          })
          .catch(() => false);
        result.notified[recipient.audience] = sent !== false;
      })
    );
  } catch (error) {
    console.warn("[PM] Could not tell the client and the expert about the project change:", error?.message || error);
  }
  return result;
};

const CONVERSATION_FILTERS = ["active", "all", "no_reply", "needs_reply", "client_unhappy", "ai_needs_help", "unread"];
// The attention filters. Each has a count, over every project that is not finished (paused ones too).
// round 7 (S1): "no_reply" is Home's "No reply from the client / expert" (the project health's silent flag,
// src/shared/lib/project-attention.js noReplyParty); "needs_reply" is the old one: the client or the expert
// wrote last and waits for an answer from us.
const ATTENTION_FILTERS = ["no_reply", "needs_reply", "client_unhappy", "ai_needs_help", "unread"];
// The list is polled every 10 seconds and the silent flag moves in days: each viewer's answer is kept a minute.
const NO_REPLY_CACHE_MS = 60 * 1000;
const noReplyCaches = new WeakMap(); // loadHealth function -> Map(viewerId -> { at, ids, byProject })

/** round 7 (S1): Map(projectId -> { party: "CLIENT" | "EXPERT", days }) of the projects Home calls "No reply". */
const loadNoReply = async (db, viewerId, projectIds, nowMs) => {
  const loadHealth = deps.loadHealth;
  if (typeof loadHealth !== "function" || !projectIds.length) return new Map();
  if (!noReplyCaches.has(loadHealth)) noReplyCaches.set(loadHealth, new Map());
  const cache = noReplyCaches.get(loadHealth);
  const cached = cache.get(viewerId);
  if (cached && nowMs - cached.at < NO_REPLY_CACHE_MS && projectIds.every((id) => cached.ids.has(id))) return cached.byProject;
  const entries = await loadHealth(db, { projectIds }, { now: new Date(nowMs) });
  const byProject = new Map();
  for (const entry of asArray(entries)) {
    const party = noReplyParty(entry?.health);
    if (party) byProject.set(String(entry.project.id), { party, days: Math.max(0, Math.floor(Number(entry.health.silent?.days) || 0)) });
  }
  if (cache.size > 500) cache.clear();
  cache.set(viewerId, { at: nowMs, ids: new Set(projectIds), byProject });
  return byProject;
};
// Open AI decisions that mean "the client is unhappy": escalations.js qualityEscalation ("The client is
// unhappy with the quality…", "The client rejected … again").
const CLIENT_UNHAPPY_DECISION_TYPES = new Set(["QUALITY"]);
const MAX_CONVERSATION_PROJECTS = 1000;
const LAST_MESSAGE_PREVIEW_LENGTH = 500;

/** projectId of a project chat conversation key ("CHAT:<projectId>:<client>:<expert>" or "project:<projectId>"). */
const projectIdFromScopedService = (service = "", projectIds = new Set()) => {
  const value = String(service || "");
  if (value.startsWith("project:")) {
    const id = value.slice("project:".length);
    return projectIds.has(id) ? id : null;
  }
  const parts = value.split(":");
  return parts[0] === "CHAT" && projectIds.has(parts[1]) ? parts[1] : null;
};

const toPartyCard = (user) =>
  user?.id ? { id: user.id, fullName: user.fullName || null, avatar: user.avatar || null } : null;

/**
 * When the client or the expert started waiting for a reply, per project: their first message after the
 * last message from anyone else (the PM, the AI or the Catalance team). `entries` are the projects whose
 * latest message is from the client or the expert: [{ projectId, conversationIds, party: Set, latestAt }].
 * Two grouped reads for all of them. Returns Map(projectId → Date).
 */
const findReplyWaitingSince = async (db, entries = []) => {
  const result = new Map();
  if (!entries.length) return result;
  for (const entry of entries) result.set(entry.projectId, entry.latestAt);
  if (typeof db.chatMessage?.groupBy !== "function") return result;

  // A legacy client↔expert chat can belong to more than one project.
  const entriesByConversation = new Map();
  for (const entry of entries) {
    for (const conversationId of entry.conversationIds) {
      entriesByConversation.set(conversationId, [...(entriesByConversation.get(conversationId) || []), entry]);
    }
  }

  const lastBySender = await db.chatMessage.groupBy({
    by: ["conversationId", "senderId"],
    where: { conversationId: { in: [...entriesByConversation.keys()] } },
    _max: { createdAt: true },
  });
  const lastReplyAt = new Map();
  for (const row of asArray(lastBySender)) {
    const senderId = normalizeText(row?.senderId);
    const at = row?._max?.createdAt ? new Date(row._max.createdAt).getTime() : 0;
    if (!senderId || !at) continue;
    for (const entry of entriesByConversation.get(row.conversationId) || []) {
      if (entry.party.has(senderId)) continue;
      if (at > (lastReplyAt.get(entry.projectId) || 0)) lastReplyAt.set(entry.projectId, at);
    }
  }

  const firstWaiting = await db.chatMessage.groupBy({
    by: ["conversationId"],
    where: {
      OR: entries.map((entry) => ({
        conversationId: { in: entry.conversationIds },
        senderId: { in: [...entry.party] },
        ...(lastReplyAt.has(entry.projectId) ? { createdAt: { gt: new Date(lastReplyAt.get(entry.projectId)) } } : {}),
      })),
    },
    _min: { createdAt: true },
  });
  const earliest = new Map();
  for (const row of asArray(firstWaiting)) {
    const at = row?._min?.createdAt ? new Date(row._min.createdAt).getTime() : 0;
    if (!at) continue;
    for (const entry of entriesByConversation.get(row.conversationId) || []) {
      // Only a message after this project's last reply counts (the OR above is per project).
      if (lastReplyAt.has(entry.projectId) && at <= lastReplyAt.get(entry.projectId)) continue;
      if (!earliest.has(entry.projectId) || at < earliest.get(entry.projectId)) earliest.set(entry.projectId, at);
    }
  }
  for (const [projectId, at] of earliest) result.set(projectId, new Date(at));
  return result;
};

/**
 * GET /pm/conversations?filter=active|all|no_reply|needs_reply|client_unhappy|ai_needs_help|unread&q=&limit=
 * → { data: [row], counts: { no_reply, needs_reply, client_unhappy, ai_needs_help, unread } }
 * One row per project: an admin (the lead PM) sees every project, a project manager the projects they
 * manage. Newest activity first; "no_reply" puts the longest wait first. Uses the same chat
 * conversations as the PM message endpoints: the project chat (CHAT:<projectId>:…, project:<projectId>)
 * and, when a project has none, its legacy client↔expert chat (CHAT:<clientId>:<expertId>). Read only:
 * nothing is migrated or marked read here.
 * Each row: { projectId, title, status, client, freelancer, lastMessage: { content, senderRole,
 * senderKind, senderLabel, isMine, createdAt } | null, unreadCount, needsReply, waitingSince, noReply,
 * noReplyFrom, quietDays, clientUnhappy, aiNeedsHelp, updatedAt }.
 * The counts cover every project that is not finished and match the search.
 */
export const listPmConversations = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);

  const db = deps.prisma;
  const rawFilter = normalizeText(req.query?.filter).toLowerCase();
  if (rawFilter && !CONVERSATION_FILTERS.includes(rawFilter)) {
    throw new AppError(`filter must be one of: ${CONVERSATION_FILTERS.join(", ")}.`, 400);
  }
  const filter = rawFilter || "active";
  const q = normalizeText(req.query?.q).slice(0, 80);
  const limit = clampInteger(req.query?.limit, 100, 1, 200);
  // The lead PM is an admin: admins see every project's chat.
  const isLead = await isActiveAdminUser(userId);

  const where = {
    ...(isLead ? {} : { managerId: String(userId) }),
    deletedAt: null, // round 4 (D): deleted / cancelled projects are left out
    // Finished projects only for "All". Paused ones are always read: the attention counts include them.
    ...(filter === "all" ? {} : { status: { not: "COMPLETED" } }),
    ...(q
      ? {
          OR: [
            { title: { contains: q, mode: "insensitive" } },
            { owner: { fullName: { contains: q, mode: "insensitive" } } },
            {
              proposals: {
                some: {
                  status: { in: ["ACCEPTED", "REPLACED"] },
                  freelancer: { fullName: { contains: q, mode: "insensitive" } },
                },
              },
            },
          ],
        }
      : {}),
  };

  const projects = await db.project.findMany({
    where,
    select: {
      id: true,
      title: true,
      status: true,
      ownerId: true,
      managerId: true,
      updatedAt: true,
      owner: { select: { id: true, fullName: true, avatar: true } },
      proposals: {
        where: { status: { in: ["ACCEPTED", "REPLACED"] } },
        select: {
          id: true,
          status: true,
          freelancerId: true,
          freelancer: { select: { id: true, fullName: true, avatar: true } },
        },
        orderBy: { createdAt: "desc" },
      },
    },
    orderBy: { updatedAt: "desc" },
    take: MAX_CONVERSATION_PROJECTS,
  });

  const counts = Object.fromEntries(ATTENTION_FILTERS.map((key) => [key, 0]));
  if (!projects.length) {
    res.json({ data: [], counts });
    return;
  }

  const lastMessageSelect = {
    orderBy: { createdAt: "desc" },
    take: 1,
    select: { id: true, content: true, senderId: true, senderName: true, senderRole: true, createdAt: true },
  };
  const projectIds = new Set(projects.map((project) => String(project.id)));
  const conversationsByProject = new Map(projects.map((project) => [String(project.id), []]));

  const scopedConversations = await db.chatConversation.findMany({
    where: {
      OR: [
        ...[...projectIds].map((id) => ({ service: { startsWith: `CHAT:${id}:` } })),
        { service: { in: [...projectIds].map((id) => `project:${id}`) } },
      ],
    },
    select: { id: true, service: true, updatedAt: true, messages: lastMessageSelect },
  });
  for (const conversation of scopedConversations) {
    const projectId = projectIdFromScopedService(conversation.service, projectIds);
    if (projectId) conversationsByProject.get(projectId).push(conversation);
  }

  // Legacy client↔expert chats, only for projects without a project chat (as resolvePmProjectChatConversations).
  const legacyKeyToProjectIds = new Map();
  for (const project of projects) {
    const projectId = String(project.id);
    if (conversationsByProject.get(projectId).length || !project.ownerId) continue;
    for (const freelancerId of getProjectChatFreelancerIds(project)) {
      const key = `CHAT:${project.ownerId}:${freelancerId}`;
      legacyKeyToProjectIds.set(key, [...(legacyKeyToProjectIds.get(key) || []), projectId]);
    }
  }
  if (legacyKeyToProjectIds.size) {
    const legacyConversations = await db.chatConversation.findMany({
      where: { service: { in: [...legacyKeyToProjectIds.keys()] } },
      select: { id: true, service: true, updatedAt: true, messages: lastMessageSelect },
    });
    for (const conversation of legacyConversations) {
      for (const projectId of legacyKeyToProjectIds.get(conversation.service) || []) {
        conversationsByProject.get(projectId).push(conversation);
      }
    }
  }

  const conversationIds = [
    ...new Set([...conversationsByProject.values()].flat().map((conversation) => conversation.id)),
  ];
  const unreadRows = conversationIds.length
    ? await db.chatMessage.groupBy({
        by: ["conversationId"],
        where: {
          conversationId: { in: conversationIds },
          readAt: null,
          NOT: [{ senderId: String(userId) }, { senderRole: PM_ROLE }],
        },
        _count: { _all: true },
      })
    : [];
  const unreadByConversation = new Map(
    asArray(unreadRows).map((row) => [row.conversationId, Number(row?._count?._all || 0)])
  );

  // AI PM rows: the account the AI writes under (humanPmId) and the AI decisions still open.
  const aiRows =
    typeof db.aiPmProject?.findMany === "function"
      ? await db.aiPmProject
          .findMany({
            where: { projectId: { in: [...projectIds] } },
            select: { projectId: true, humanPmId: true, escalations: { where: { status: "OPEN" }, select: { type: true } } },
          })
          .catch(() => [])
      : [];
  const aiByProject = new Map(asArray(aiRows).map((row) => [String(row.projectId), row]));

  // Each project's latest message, and who wrote it (by account id, lib/chat-sender-kind.js).
  const partyOf = (project) => new Set([normalizeText(project.ownerId), ...projectExpertIds(project)].filter(Boolean));
  const latestByProject = new Map(
    projects.map((project) => [
      String(project.id),
      (conversationsByProject.get(String(project.id)) || [])
        .map((conversation) => conversation?.messages?.[0])
        .filter(Boolean)
        .sort((left, right) => new Date(right.createdAt) - new Date(left.createdAt))[0] || null,
    ])
  );
  const staffLookup = new Set();
  for (const project of projects) {
    const senderId = normalizeText(latestByProject.get(String(project.id))?.senderId);
    if (senderId && !partyOf(project).has(senderId)) staffLookup.add(senderId);
  }
  const chatUsers = await loadChatUsers(db, [...staffLookup]);
  const senderByProject = new Map(
    projects.map((project) => {
      const latest = latestByProject.get(String(project.id));
      const people = chatPeople({
        ownerId: project.ownerId,
        managerId: project.managerId,
        humanPmId: aiByProject.get(String(project.id))?.humanPmId || null,
        expertIds: projectExpertIds(project),
        users: chatUsers,
      });
      return [String(project.id), latest ? describeChatSender(latest, people) : null];
    })
  );

  // "No reply": the latest message is from the client or the expert, with no later PM or AI message.
  const isPartyKind = (kind) => kind === SENDER_KIND.CLIENT || kind === SENDER_KIND.EXPERT;
  const waitingSinceByProject = await findReplyWaitingSince(
    db,
    projects
      .filter((project) => isPartyKind(senderByProject.get(String(project.id))?.senderKind))
      .map((project) => ({
        projectId: String(project.id),
        conversationIds: (conversationsByProject.get(String(project.id)) || []).map((conversation) => conversation.id),
        party: partyOf(project),
        latestAt: new Date(latestByProject.get(String(project.id)).createdAt),
      }))
  );

  // round 7 (S1): "No reply" is Home's rule, read from the project health of the projects not finished.
  const noReplyByProject = await loadNoReply(
    db,
    String(userId),
    projects.filter((project) => normalizeText(project.status).toUpperCase() !== "COMPLETED").map((project) => String(project.id)),
    new Date(deps.now()).getTime()
  ).catch((error) => {
    console.warn("[PM] The project health for the chat list could not be read:", error?.message || error);
    return new Map();
  });

  const rows = projects.map((project) => {
    const projectId = String(project.id);
    const conversations = conversationsByProject.get(projectId) || [];
    const quiet = noReplyByProject.get(projectId) || null;
    const latest = latestByProject.get(projectId);
    const sender = senderByProject.get(projectId);
    const decisions = asArray(aiByProject.get(projectId)?.escalations);
    const needsReply = isPartyKind(sender?.senderKind);
    const lastMessageAt = latest?.createdAt ? new Date(latest.createdAt).getTime() : 0;
    const projectUpdatedAt = project.updatedAt ? new Date(project.updatedAt).getTime() : 0;
    const activityAt = Math.max(lastMessageAt, projectUpdatedAt);
    const waitingSince = needsReply ? toIsoOrNull(waitingSinceByProject.get(projectId) || latest.createdAt) : null;

    return {
      row: {
        projectId: project.id,
        title: project.title,
        status: project.status,
        client: toPartyCard(project.owner),
        freelancer: toPartyCard(getAcceptedProposal(project)?.freelancer),
        lastMessage: latest
          ? {
              content: String(latest.content || "").slice(0, LAST_MESSAGE_PREVIEW_LENGTH),
              senderRole: latest.senderRole || null,
              senderKind: sender.senderKind,
              senderLabel: sender.senderLabel,
              // Written by the person reading (the AI writes under the PM's account but is never "you").
              isMine: sender.senderKind !== SENDER_KIND.AI && normalizeText(latest.senderId) === String(userId),
              createdAt: toIsoOrNull(latest.createdAt),
            }
          : null,
        unreadCount: conversations.reduce(
          (sum, conversation) => sum + (unreadByConversation.get(conversation.id) || 0),
          0
        ),
        needsReply,
        waitingSince,
        noReply: Boolean(quiet),
        noReplyFrom: quiet?.party || null,
        quietDays: quiet?.days || 0,
        clientUnhappy: decisions.some((decision) => CLIENT_UNHAPPY_DECISION_TYPES.has(normalizeText(decision?.type).toUpperCase())),
        aiNeedsHelp: decisions.length > 0,
        updatedAt: activityAt ? new Date(activityAt).toISOString() : null,
      },
      activityAt,
      waitingAt: waitingSince ? new Date(waitingSince).getTime() : 0,
      quietDays: quiet?.days || 0,
    };
  });

  const statusOf = (row) => normalizeText(row.status).toUpperCase();
  const isOpen = (row) => statusOf(row) !== "COMPLETED";
  const attention = {
    no_reply: (row) => isOpen(row) && row.noReply,
    needs_reply: (row) => isOpen(row) && row.needsReply,
    client_unhappy: (row) => isOpen(row) && row.clientUnhappy,
    ai_needs_help: (row) => isOpen(row) && row.aiNeedsHelp,
    unread: (row) => isOpen(row) && row.unreadCount > 0,
  };
  for (const { row } of rows) {
    for (const key of ATTENTION_FILTERS) if (attention[key](row)) counts[key] += 1;
  }
  const matchesFilter =
    attention[filter] ||
    (filter === "active" ? (row) => !NON_ACTIVE_PROJECT_STATUSES.includes(statusOf(row)) : () => true);
  const visible = rows.filter((entry) => matchesFilter(entry.row));
  if (filter === "no_reply") {
    // round 7 (S1): the longest quiet first, like Home.
    visible.sort((left, right) => right.quietDays - left.quietDays || right.activityAt - left.activityAt);
  } else if (filter === "needs_reply") {
    visible.sort((left, right) => left.waitingAt - right.waitingAt);
  } else {
    visible.sort((left, right) => right.activityAt - left.activityAt);
  }

  res.json({ data: visible.slice(0, limit).map((entry) => entry.row), counts });
});

export const getPmProjectMilestones = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  const projectId = req.params?.id;
  if (!userId) throw new AppError("Authentication required", 401);

  await ensureAssignedPm({ projectId, pmId: userId });

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      milestoneApprovals: { select: { phase: true } },
      // round 7 (S2): what resolveProjectPaymentPlan reads, for each part's amount
      proposals: { where: { status: "ACCEPTED" }, select: { id: true, status: true, amount: true, coverLetter: true, freelancerId: true } },
    },
  });

  if (!project) throw new AppError("Project not found.", 404);

  res.json({
    data: {
      milestones: buildMilestonesForProject(project),
    },
  });
});
const detectMeetingConflictsCore = async ({ managerId, startsAt, endsAt, excludeMeetingId = null }) => {
  const db = deps.prisma;
  // The IST day and whole hours the meeting takes, as Appointment stores them.
  const { date: day, dayKey, startHour, endHour } = toIstHourBlock(startsAt, endsAt);

  const appointmentConflicts = await db.appointment.findMany({
    where: {
      managerId,
      date: day,
      status: { notIn: ["REJECTED", "CANCELLED"] },
      ...(excludeMeetingId ? { id: { not: excludeMeetingId } } : {}),
      NOT: [{ endHour: { lte: startHour } }, { startHour: { gte: endHour } }],
    },
    include: {
      project: { select: { id: true, title: true } },
      bookedBy: { select: { id: true, fullName: true, role: true } },
    },
    orderBy: { startHour: "asc" },
  });

  const disputeConflicts = await db.dispute.findMany({
    where: {
      managerId,
      status: { not: "RESOLVED" },
      meetingDate: {
        gte: startsAt,
        lt: endsAt,
      },
    },
    include: {
      project: { select: { id: true, title: true } },
    },
  });

  const availability = await db.managerAvailability.findMany({
    where: {
      managerId,
      date: day,
      isEnabled: true,
      isBooked: false,
    },
    orderBy: { startHour: "asc" },
    take: 12,
  });

  const ranges = appointmentConflicts.map((item) => ({ startHour: item.startHour, endHour: item.endHour }));
  const suggestedSlots = availability
    .filter((slot) => {
      const overlaps = ranges.some(
        (range) => !(Number(slot.endHour) <= Number(range.startHour) || Number(slot.startHour) >= Number(range.endHour))
      );
      return !overlaps;
    })
    .slice(0, 5)
    .map((slot) => ({
      // Availability hours are IST too.
      startsAt: atIst(dayKey, Number(slot.startHour)).toISOString(),
      endsAt: atIst(dayKey, Number(slot.endHour)).toISOString(),
    }));

  return {
    hasConflict: appointmentConflicts.length > 0 || disputeConflicts.length > 0,
    appointmentConflicts,
    disputeConflicts,
    suggestedSlots,
  };
};

const formatMeetingConflicts = (conflict) => [
  ...conflict.appointmentConflicts.map((item) => ({
    type: "MEETING",
    id: item.id,
    title: item.title,
    projectName: item?.project?.title || null,
    startHour: item.startHour,
    endHour: item.endHour,
  })),
  ...conflict.disputeConflicts.map((item) => ({
    type: "DISPUTE",
    id: item.id,
    title: "Dispute Session",
    projectName: item?.project?.title || null,
    meetingDate: toIsoOrNull(item.meetingDate),
  })),
];

const isForceFlag = (value) => value === true || normalizeText(value).toLowerCase() === "true";

/** 409 for a slot that clashes with the PM's calendar (unless the PM chose force). */
const sendMeetingConflict = (res, conflict, error) =>
  res.status(409).json({
    error,
    message: error,
    conflicts: formatMeetingConflicts(conflict),
    suggestedSlots: conflict.suggestedSlots,
  });

export const detectPmMeetingConflicts = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);

  const startsAt = new Date(req.body?.startsAt);
  const endsAt = new Date(req.body?.endsAt);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
    throw new AppError("Provide valid startsAt and endsAt values.", 400);
  }

  const conflict = await detectMeetingConflictsCore({
    managerId: userId,
    startsAt,
    endsAt,
  });

  res.json({
    data: {
      hasConflict: conflict.hasConflict,
      conflicts: formatMeetingConflicts(conflict),
      suggestedSlots: conflict.suggestedSlots,
    },
  });
});

const MEETING_PROJECT_SELECT = Object.freeze({
  id: true,
  title: true,
  ownerId: true,
  owner: { select: { fullName: true, email: true } },
  proposals: {
    where: { status: { in: ["ACCEPTED", "REPLACED"] } },
    include: { freelancer: { select: { id: true, fullName: true, avatar: true, email: true } } },
    orderBy: { createdAt: "desc" },
    take: 1,
  },
});

/** The meeting invite email (create) or "Meeting moved" email (reschedule). Meeting facts only. */
export const buildMeetingEmail = ({
  kind = "scheduled",
  title,
  projectTitle,
  startsAt,
  previousStartsAt = null,
  platform,
  platformLabel: customPlatformLabel = null,
  meetingLink = null,
}) => {
  const heading = kind === "moved" ? "Meeting moved" : "Meeting scheduled";
  const when = formatIstDateTime(startsAt);
  const was = previousStartsAt ? formatIstDateTime(previousStartsAt) : "";
  const platformLabel = resolveMeetingPlatformLabel(platform, customPlatformLabel);
  const linkText = meetingLink || "The link will be shared in the project chat.";
  const intro =
    kind === "moved"
      ? `Your project manager moved a meeting for "${projectTitle}".`
      : `Your project manager scheduled a meeting for "${projectTitle}".`;

  const lines = [
    intro,
    `Meeting: ${title}`,
    `${kind === "moved" ? "New time" : "When"}: ${when}`,
    ...(was ? [`Was: ${was}`] : []),
    `Platform: ${platformLabel}`,
    `Link: ${linkText}`,
  ];

  const linkHtml = meetingLink
    ? `<a href="${escapeHtml(meetingLink)}">${escapeHtml(meetingLink)}</a>`
    : escapeHtml(linkText);

  return {
    subject: `${heading}: ${title}`,
    title: heading,
    text: lines.join("\n"),
    html: `
      <p>${escapeHtml(intro)}</p>
      <p><strong>Meeting:</strong> ${escapeHtml(title)}<br />
      <strong>${kind === "moved" ? "New time" : "When"}:</strong> ${escapeHtml(when)}<br />
      ${was ? `<strong>Was:</strong> ${escapeHtml(was)}<br />` : ""}
      <strong>Platform:</strong> ${escapeHtml(platformLabel)}<br />
      <strong>Link:</strong> ${linkHtml}</p>
    `,
  };
};

/**
 * The chat message posted with a meeting. The client and expert chats turn a message that says a
 * meeting was "scheduled for <time>" with a "Join Meeting: <link>" into a meeting card, so the
 * wording keeps those words. The scope tag keeps it to the meeting's participants.
 */
const buildMeetingChatMessage = ({
  kind = "scheduled",
  scope,
  title,
  startsAt,
  platform,
  platformLabel: customPlatformLabel = null,
  meetingLink = null,
}) => {
  const when = formatIstDateTime(startsAt);
  const platformLabel = resolveMeetingPlatformLabel(platform, customPlatformLabel);
  const lead =
    kind === "moved"
      ? `Meeting moved: "${title}" is now scheduled for ${when}`
      : `A new meeting "${title}" has been scheduled for ${when}`;
  const linkPart = meetingLink
    ? `Join Meeting: ${meetingLink}`
    : "The meeting link will be shared here.";
  return `[SCOPE:${scope}] [Project Manager] ${lead}. Platform: ${platformLabel}. ${linkPart}`;
};

const countMeetingNotifications = async ({ userId, type, meetingId }) =>
  deps.prisma.notification.count({
    where: { userId, type, data: { path: ["meetingId"], equals: meetingId } },
  });

/** Sends the in-app notification; true only if a new notification row really exists afterwards. */
const sendMeetingInAppNotification = async ({ userId, type, payload, meetingId }) => {
  try {
    const before = await countMeetingNotifications({ userId, type, meetingId });
    // shouldEmail = false: the meeting email below is the one email (no second, generic one).
    await deps.sendNotificationToUser(userId, { ...payload, type }, false);
    const after = await countMeetingNotifications({ userId, type, meetingId });
    return after > before;
  } catch (error) {
    console.warn(`[PM meetings] in-app notification failed: ${error?.message || error}`);
    return false;
  }
};

const sendMeetingEmail = async ({ to, email, party }) => {
  if (!to) return false;
  try {
    const sent = await deps.sendEmail({ to, ...email, emailKey: "pm.meeting" }); // round 4 (E2): Admin → Emails
    if (!sent) console.warn(`[PM meetings] meeting email to the ${party} (${maskEmailAddress(to)}) was not sent.`);
    return sent === true;
  } catch (error) {
    console.warn(
      `[PM meetings] meeting email to the ${party} (${maskEmailAddress(to)}) failed: ${error?.message || error}`
    );
    return false;
  }
};

/**
 * Tells the meeting's participants (participantScope) about a new or moved meeting: in-app
 * notification, one email each, and one message in the project chat. Never throws: a failed step is
 * logged and reported as false. Returns { client, freelancer, email: { client, freelancer }, chatMessage }.
 */
const notifyMeetingParticipants = async ({
  meeting,
  kind = "scheduled",
  actorId,
  scope,
  platform,
  platformLabel = null,
  startsAt,
  previousStartsAt = null,
}) => {
  const project = meeting?.project || {};
  const freelancer = getAcceptedProposal(project)?.freelancer || null;
  const projectTitle = project.title || "your project";
  const title = meeting.title || "Project Sync";
  const meetingLink = meeting.meetingLink || null;
  const notified = {
    client: false,
    freelancer: false,
    email: { client: false, freelancer: false },
    chatMessage: false,
  };

  const parties = [
    scopeIncludesClient(scope) && project.ownerId
      ? { key: "client", id: project.ownerId, email: project?.owner?.email || null }
      : null,
    scopeIncludesFreelancer(scope) && freelancer?.id
      ? { key: "freelancer", id: freelancer.id, email: freelancer.email || null }
      : null,
  ].filter((party) => party && String(party.id) !== String(actorId));

  const when = formatIstDateTime(startsAt);
  const email = buildMeetingEmail({
    kind,
    title,
    projectTitle,
    startsAt,
    previousStartsAt,
    platform,
    platformLabel,
    meetingLink,
  });
  const type = kind === "moved" ? "meeting_rescheduled" : "meeting_scheduled";

  for (const party of parties) {
    notified[party.key] = await sendMeetingInAppNotification({
      userId: party.id,
      type,
      meetingId: meeting.id,
      payload: {
        audience: party.key,
        title: kind === "moved" ? "Meeting moved" : "Meeting scheduled",
        message: `${title} on ${when}`,
        data: { projectId: project.id || meeting.projectId, meetingId: meeting.id, startsAt: startsAt.toISOString() },
      },
    });
    notified.email[party.key] = await sendMeetingEmail({ to: party.email, email, party: party.key });
  }

  if (project.id) {
    try {
      await postPmProjectChatMessage({
        project,
        actorId,
        content: buildMeetingChatMessage({ kind, scope, title, startsAt, platform, platformLabel, meetingLink }),
      });
      notified.chatMessage = true;
    } catch (error) {
      console.error("[PM meetings] could not post the meeting message in the project chat:", error?.message || error);
    }
  }

  return notified;
};

export const listPmMeetings = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);

  const view = String(req.query?.view || "week").toLowerCase();
  const requestedFrom = req.query?.from ? new Date(req.query.from) : new Date();
  const from = Number.isNaN(requestedFrom.getTime()) ? new Date() : requestedFrom;

  // Days in India time (see startOfDay).
  let rangeStart = startOfDay(from);
  let rangeEnd = endOfDay(from);
  let dateFilter = { gte: rangeStart, lte: rangeEnd };

  if (view === "week") {
    rangeEnd = endOfDay(new Date(from.getTime() + 6 * DAY_MS));
  } else if (view === "month") {
    const { year, month } = istParts(from);
    rangeEnd = endOfDay(new Date(Date.UTC(year, month, 0)));
  } else if (view === "all") {
    dateFilter = null;
  }

  if (dateFilter) {
    dateFilter = { gte: rangeStart, lte: rangeEnd };
  }

  const meetings = await prisma.appointment.findMany({
    where: {
      managerId: userId,
      ...(dateFilter ? { date: dateFilter } : {}),
    },
    include: {
      bookedBy: { select: { id: true, fullName: true, role: true } },
      project: {
        select: {
          id: true,
          title: true,
          owner: { select: { fullName: true } },
          proposals: {
            where: { status: { in: ["ACCEPTED", "REPLACED"] } },
            include: { freelancer: { select: { id: true, fullName: true, avatar: true } } },
            orderBy: { createdAt: "desc" },
            take: 1,
          },
        },
      },
    },
    orderBy: [{ date: "asc" }, { startHour: "asc" }],
  });

  const serialized = meetings.map((meeting) => serializeMeeting(meeting));
  const blockedTimes = serialized
    .filter((meeting) => !["REJECTED", "CANCELLED"].includes(String(meeting.status || "")))
    .map((meeting) => ({
      meetingId: meeting.id,
      startsAt: meeting.startsAt,
      endsAt: meeting.endsAt,
    }));

  res.json({
    data: {
      view,
      // The first and last moment of the range, in India time.
      rangeStart: atIst(storedDayKey(rangeStart), 0).toISOString(),
      rangeEnd: new Date(atIst(storedDayKey(rangeEnd), 24).getTime() - 1).toISOString(),
      meetings: serialized,
      blockedTimes,
      upcoming: serialized.filter((item) => new Date(item.startsAt) >= new Date()).slice(0, 8),
    },
  });
});

export const createPmMeeting = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);

  const projectId = normalizeText(req.body?.projectId);
  const title = normalizeText(req.body?.title || "Project Sync");
  const participantScope = String(req.body?.participantScope || "BOTH").toUpperCase();
  const platform = String(req.body?.platform || "INTERNAL").toUpperCase();
  const notes = normalizeText(req.body?.notes);
  const startsAt = new Date(req.body?.startsAt);
  const endsAt = new Date(req.body?.endsAt);

  if (!projectId) throw new AppError("projectId is required.", 400);
  if (!MEETING_SCOPES.includes(participantScope)) {
    throw new AppError("participantScope must be CLIENT, FREELANCER, or BOTH.", 400);
  }
  if (!MEETING_PLATFORMS.includes(platform)) {
    throw new AppError("platform must be ZOOM, GOOGLE_MEET, or INTERNAL.", 400);
  }
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
    throw new AppError("Invalid startsAt or endsAt values.", 400);
  }
  // Only a link the PM really gave is kept (never a made-up one); none → null.
  const meetingLink = parseOptionalMeetingLink(req.body?.meetingLink);
  // e.g. "Phone call" or "Other" (sent with platform INTERNAL); shown instead of the platform name.
  const platformLabel = parseOptionalPlatformLabel(req.body?.platformLabel);

  await ensureAssignedPm({ projectId, pmId: userId });

  const conflicts = await detectMeetingConflictsCore({ managerId: userId, startsAt, endsAt });
  if (conflicts.hasConflict && !isForceFlag(req.body?.force)) {
    sendMeetingConflict(res, conflicts, "This time clashes with another meeting in your calendar.");
    return;
  }

  // Appointment keeps an IST day and whole hours; the exact minutes go in the metadata.
  const block = toIstHourBlock(startsAt, endsAt);
  const { date, startHour, endHour } = block;

  const metadata = JSON.stringify({
    participantScope,
    platform,
    ...(platformLabel ? { platformLabel } : {}),
    notes,
    meetingType: "PM_MEETING",
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
  });

  const meeting = await deps.prisma.appointment.create({
    data: {
      title,
      description: metadata,
      date,
      startHour,
      endHour,
      status: "APPROVED",
      meetingLink,
      bookedById: userId,
      managerId: userId,
      projectId,
    },
    include: {
      bookedBy: { select: { id: true, fullName: true, role: true } },
      project: { select: MEETING_PROJECT_SELECT },
    },
  });

  const notified = await notifyMeetingParticipants({
    meeting,
    kind: "scheduled",
    actorId: userId,
    scope: participantScope,
    platform,
    platformLabel,
    startsAt,
  });

  const calendarBlock = describeCalendarBlock(block, startsAt, endsAt);
  res.status(201).json({
    data: serializeMeeting(meeting),
    notified,
    calendarBlock,
    message: calendarBlock.rounded
      ? `Meeting scheduled. Screens that show whole hours will show ${calendarBlock.label}.`
      : "Meeting scheduled successfully.",
  });
});

export const reschedulePmMeeting = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  const meetingId = req.params?.id;
  if (!userId) throw new AppError("Authentication required", 401);

  const meeting = await deps.prisma.appointment.findUnique({
    where: { id: meetingId },
    select: { id: true, managerId: true, date: true, startHour: true, endHour: true, description: true },
  });
  if (!meeting) throw new AppError("Meeting not found.", 404);
  if (String(meeting.managerId || "") !== String(userId) && !(await isActiveAdminUser(userId))) {
    throw new AppError("Only assigned PM can reschedule this meeting.", 403);
  }

  const startsAt = new Date(req.body?.startsAt);
  const endsAt = new Date(req.body?.endsAt);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
    throw new AppError("Invalid startsAt or endsAt values.", 400);
  }

  // Checked against the calendar of the meeting's host (an admin moving a PM's meeting checks the PM's).
  const conflicts = await detectMeetingConflictsCore({
    managerId: meeting.managerId || userId,
    startsAt,
    endsAt,
    excludeMeetingId: meetingId,
  });
  if (conflicts.hasConflict && !isForceFlag(req.body?.force)) {
    sendMeetingConflict(res, conflicts, "The new time clashes with another meeting in the calendar.");
    return;
  }

  const previousStartsAt = getMeetingWindow(meeting).startsAt;
  // The IST day and whole hours; the exact minutes go in the metadata when the meeting has it.
  const block = toIstHourBlock(startsAt, endsAt);
  const { date, startHour, endHour } = block;
  const description = withExactMeetingTimes(meeting.description, startsAt, endsAt);

  const updated = await deps.prisma.appointment.update({
    where: { id: meetingId },
    data: {
      date,
      startHour,
      endHour,
      ...(description !== null ? { description } : {}),
      updatedAt: new Date(),
    },
    include: {
      bookedBy: { select: { id: true, fullName: true, role: true } },
      project: { select: MEETING_PROJECT_SELECT },
    },
  });

  const meta = parseDescriptionMeta(updated.description || "");
  const notified = await notifyMeetingParticipants({
    meeting: updated,
    kind: "moved",
    actorId: userId,
    scope: MEETING_SCOPES.includes(meta.participantScope) ? meta.participantScope : "BOTH",
    platform: meta.platform,
    platformLabel: meta.platformLabel,
    startsAt,
    previousStartsAt: Number.isNaN(previousStartsAt.getTime()) ? null : previousStartsAt,
  });

  const calendarBlock = describeCalendarBlock(block, startsAt, endsAt);
  res.json({
    data: serializeMeeting(updated),
    notified,
    calendarBlock,
    message: calendarBlock.rounded
      ? `Meeting moved. Screens that show whole hours will show ${calendarBlock.label}.`
      : "Meeting rescheduled successfully.",
  });
});
export const getPmFreelancerDetails = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  const targetId = req.params?.id;
  if (!userId) throw new AppError("Authentication required", 401);
  if (!targetId) throw new AppError("Freelancer ID is required.", 400);

  const freelancer = await prisma.user.findUnique({
    where: { id: targetId },
    include: {
      freelancerProfile: true,
      marketplace: true,
      freelancerProjects: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
      },
      subjectInternalReviews: {
        include: { manager: { select: { fullName: true } } },
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!freelancer || !hasFreelancerRole(freelancer)) {
    throw new AppError("Freelancer not found.", 404);
  }

  const details = await resolveUserProfileDetails(freelancer);
  const hourlyRate = resolveHourlyRateFromProfileDetails(details);
  const location = resolveLocationFromProfile(freelancer, details);
  const languages = resolveLanguagesFromProfileDetails(
    details,
    freelancer?.freelancerProfile?.languages
  );
  const timeCommitment = resolveTimeCommitmentFromProfileDetails(details);
  const profilePortfolio = asArray(freelancer?.freelancerProfile?.portfolioProjects);
  const detailsPortfolio = extractPortfolioProjectsFromProfileDetails(details);
  const profileServiceDetails = asObject(details?.serviceDetails);
  const serviceRows = Array.from(
    new Set(
      [
        ...asArray(freelancer?.freelancerProfile?.services),
        ...Object.keys(profileServiceDetails),
      ]
        .map((entry) => normalizeText(entry))
        .filter(Boolean),
    ),
  );
  const freelancerProjectRows = asArray(freelancer?.freelancerProjects).map((project, index) => ({
    title: normalizeText(project?.title || project?.serviceName || project?.professionalTitle) || `Project ${index + 1}`,
    link: normalizeText(project?.link || project?.fileUrl),
    image: "",
    summary: normalizeText(project?.description || project?.readme),
    serviceKey: normalizeText(project?.serviceKey),
    serviceName: normalizeText(project?.serviceName),
    activeTechnologies: asArray(project?.activeTechnologies),
  }));
  const portfolioRows = mergePortfolioEntries(
    detailsPortfolio,
    profilePortfolio,
    freelancerProjectRows
  );
  const profileDetails = asObject(details);

  res.json({
    data: {
      id: freelancer.id,
      name: freelancer.fullName,
      // Account (KYC) or profile verified, as in the client's freelancer search.
      isVerified: Boolean(freelancer.isVerified || freelancer.freelancerProfile?.isVerified),
      title:
        normalizeText(details?.identity?.professionalTitle || "") ||
        "Freelancer",
      location: location || null,
      avatar: freelancer.avatar || buildFreelancerUnsplashAvatarUrl(freelancer),
      rating: Number(freelancer.freelancerProfile?.rating || 0),
      reviewCount: Number(freelancer.freelancerProfile?.reviewCount || 0),
      bio:
        normalizeText(details?.professionalBio || "") ||
        "",
      skills: Array.isArray(details?.skills) ? details.skills : [],
      services: serviceRows,
      experienceYears: Number(freelancer.freelancerProfile?.experienceYears || 0),
      experience: extractWorkExperienceFromProfileDetails(details),
      portfolio: portfolioRows,
      profileDetails,
      freelancerProjects: freelancerProjectRows,
      testimonials: (Array.isArray(freelancer.subjectInternalReviews) ? freelancer.subjectInternalReviews : []).map(r => ({
        name: r.manager?.fullName || "PM",
        role: "Project Manager",
        text: r.notes,
        rating: r.rating,
        avatar: null
      })),
      hourlyRate,
      languages,
      timeCommitment: timeCommitment || null,
      availability: resolveAvailabilityLabel({
        openToWork: Boolean(freelancer.freelancerProfile?.openToWork),
        profileDetails: details,
      }),
    }
  });
});

const PM_USER_ROLE_WHERE = Object.freeze({
  CLIENT: { role: "CLIENT", status: "ACTIVE" },
  PROJECT_MANAGER: { role: PM_ROLE, status: "ACTIVE" },
  FREELANCER: APPROVED_EXPERT_WHERE,
});

/**
 * GET /pm/users?role=CLIENT|FREELANCER|PROJECT_MANAGER&q=&limit=
 * People a PM can pick in project setup: id, name, email, avatar and the role asked for. Never
 * phone numbers, passwords or tokens. FREELANCER = approved, active experts only.
 */
export const listPmUsers = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);

  const role = normalizeText(req.query?.role).toUpperCase();
  if (!PM_USER_PICKER_ROLES.includes(role)) {
    throw new AppError("role must be CLIENT, FREELANCER or PROJECT_MANAGER.", 400);
  }
  const q = normalizeText(req.query?.q).slice(0, 80);
  const limit = clampInteger(req.query?.limit, 20, 1, 50);

  const users = await deps.prisma.user.findMany({
    where: {
      AND: [
        PM_USER_ROLE_WHERE[role],
        ...(q
          ? [
              {
                OR: [
                  { fullName: { contains: q, mode: "insensitive" } },
                  { email: { contains: q, mode: "insensitive" } },
                ],
              },
            ]
          : []),
      ],
    },
    select: { id: true, fullName: true, email: true, avatar: true },
    orderBy: { fullName: "asc" },
    take: limit,
  });

  res.json({
    data: users.map((user) => ({
      id: user.id,
      fullName: user.fullName || null,
      email: user.email || null,
      avatar: user.avatar || null,
      role,
    })),
  });
});

export const searchPmFreelancers = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);

  const search = normalizeText(req.query?.search).toLowerCase();
  const skills = parseCsv(req.query?.skills);
  const availability = normalizeText(req.query?.availability).toLowerCase();
  const minRating = Number(req.query?.rating || 0);
  const minExperience = Number(req.query?.projectExperience || 0);
  const sort = normalizeText(req.query?.sort).toLowerCase();

  const db = deps.prisma;
  // Approved experts only (APPROVED_EXPERT_WHERE): ACTIVE account and onboarding done.
  const users = await deps.listUsers({
    role: "FREELANCER",
    status: "ACTIVE",
    onboardingComplete: "true",
    requiredSkills: skills.join(","),
  });
  const marketplaceUsers = users.filter(
    (user) => isMarketplaceReadyFreelancer(user) && user?.status === "ACTIVE" && user?.onboardingComplete === true
  );

  const freelancerIds = marketplaceUsers.map((item) => item.id);
  const [reviews, verificationRows] = freelancerIds.length
    ? await Promise.all([
        db.internalFreelancerReview.findMany({
          where: { freelancerId: { in: freelancerIds } },
          include: { manager: { select: { fullName: true } } },
          orderBy: { createdAt: "desc" },
        }),
        // listUsers only keeps the profile's flag; the account (KYC) flag is read here.
        db.user.findMany({
          where: { id: { in: freelancerIds } },
          select: { id: true, isVerified: true },
        }),
      ])
    : [[], []];
  // Verified = account (KYC) or profile verified, the same rule as the client's freelancer search
  // (services/freelancer-search.service.js toFreelancerCard).
  const accountVerifiedIds = new Set(
    verificationRows.filter((row) => row?.isVerified === true).map((row) => String(row.id))
  );

  const latestReviewByFreelancer = new Map();
  for (const review of reviews) {
    if (!latestReviewByFreelancer.has(review.freelancerId)) {
      latestReviewByFreelancer.set(review.freelancerId, review);
    }
  }

  const freelancers = marketplaceUsers
    .filter((user) => {
      if (availability === "available" && !user.openToWork) return false;
      if (availability === "unavailable" && user.openToWork) return false;
      if (minRating > 0 && Number(user.rating || 0) < minRating) return false;
      if (minExperience > 0 && Number(user.experienceYears || 0) < minExperience) return false;

      if (search) {
        const pool = [
          user.fullName,
          user.jobTitle,
          user.bio,
          ...(Array.isArray(user.skills) ? user.skills : []),
        ]
          .join(" ")
          .toLowerCase();

        if (!pool.includes(search)) return false;
      }

      return true;
    })
    .map((user) => {
      const userSkills = Array.isArray(user.skills) ? user.skills : [];
      const profileDetails =
        user?.profileDetails && typeof user.profileDetails === "object"
          ? user.profileDetails
          : {};
      const profilePortfolio = asArray(user?.portfolioProjects);
      const freelancerProjectRows = asArray(user?.freelancerProjects);
      const hourlyRate = resolveHourlyRateFromProfileDetails(profileDetails);
      const languages = resolveLanguagesFromProfileDetails(
        profileDetails,
        user?.freelancerProfile?.languages
      );
      const matchedSkills = skills.filter((skill) =>
        userSkills.some((userSkill) => userSkill.toLowerCase().includes(skill.toLowerCase()))
      );
      const bestMatch =
        matchedSkills.length * 25 +
        Number(user.rating || 0) * 10 +
        Math.min(Number(user.reviewCount || 0), 40) +
        Math.min(Number(user.experienceYears || 0), 20) +
        (user.openToWork ? 10 : 0);

      const review = latestReviewByFreelancer.get(user.id);

      return {
        id: user.id,
        name: user.fullName,
        avatar: user.avatar || null,
        isVerified: Boolean(user.isVerified) || accountVerifiedIds.has(String(user.id)),
        title: user.jobTitle || "Freelancer",
        location: resolveLocationFromProfile(user, profileDetails) || null,
        hourlyRate,
        baseRate: hourlyRate,
        rating: Number(user.rating || 0),
        reviewsCount: Number(user.reviewCount || 0),
        skills: userSkills,
        bio: user.bio || "",
        languages,
        timeCommitment: resolveTimeCommitmentFromProfileDetails(profileDetails) || null,
        availability: resolveAvailabilityLabel({
          openToWork: Boolean(user.openToWork),
          profileDetails,
        }),
        projectExperience: Number(user.experienceYears || 0),
        portfolio: user.portfolio || null,
        profileDetails,
        portfolioProjects: profilePortfolio,
        freelancerProjects: freelancerProjectRows,
        bestMatch,
        internalReviewSnippet: review
          ? {
              rating: review.rating,
              notes: review.notes,
              by: review?.manager?.fullName || "PM",
              createdAt: toIsoOrNull(review.createdAt),
            }
          : null,
      };
    });

  freelancers.sort((left, right) => {
    if (sort === "best_match") return Number(right.bestMatch || 0) - Number(left.bestMatch || 0);
    return Number(right.rating || 0) - Number(left.rating || 0);
  });

  const pipeline = {
    activeInvites: await db.proposal.count({ where: { status: "PENDING", project: { managerId: userId } } }),
    unreadChats: await db.notification.count({ where: { userId, read: false, type: "chat" } }),
    activeInterviews: await db.appointment.count({
      where: {
        managerId: userId,
        status: { in: ["PENDING", "APPROVED"] },
        date: { gte: startOfDay(new Date()) },
      },
    }),
  };

  res.json({ data: { freelancers, pipeline } });
});

export const invitePmFreelancer = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);

  const freelancerId = normalizeText(req.params?.freelancerId);
  const projectId = normalizeText(req.body?.projectId);
  const message = normalizeText(req.body?.message || "Invitation from Project Manager.");

  if (!freelancerId || !projectId) {
    throw new AppError("freelancerId and projectId are required.", 400);
  }

  await ensureAssignedPm({ projectId, pmId: userId });

  const freelancer = await prisma.user.findUnique({
    where: { id: freelancerId },
    select: { id: true, role: true, fullName: true },
  });
  if (!freelancer || !hasFreelancerRole(freelancer)) {
    throw new AppError("Freelancer not found.", 404);
  }

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, title: true, budget: true, paymentPlanVersion: true, paymentPlan: true },
  });

  const existing = await prisma.proposal.findFirst({
    where: {
      projectId,
      freelancerId,
      status: { in: ["PENDING", "ACCEPTED"] },
    },
  });

  if (existing) {
    throw new AppError("This freelancer already has an active invite for this project.", 409);
  }

  const proposal = await prisma.proposal.create({
    data: {
      projectId,
      freelancerId,
      // The invite carries the expert's offer, never the client's budget (same as the website invites).
      amount: resolveProposalAmountFromClientPrice(project || {}, Number(project?.budget || 0)),
      coverLetter: message,
      status: "PENDING",
    },
  });

  await sendNotificationToUser(freelancerId, {
    type: "proposal",
    title: "Project invitation",
    message: `You have a new invite for "${project?.title || "project"}".`,
    data: { projectId, proposalId: proposal.id },
  }).catch(() => null);

  res.status(201).json({ data: proposal, message: "Freelancer invited." });
});

export const replacePmProjectFreelancer = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);

  const projectId = normalizeText(req.params?.id);
  const freelancerId = normalizeText(req.body?.freelancerId || req.body?.newFreelancerId);

  if (!projectId || !freelancerId) {
    throw new AppError("projectId and freelancerId are required.", 400);
  }

  await ensureAssignedPm({ projectId, pmId: userId });

  const freelancer = await prisma.user.findUnique({
    where: { id: freelancerId },
    select: { id: true, role: true, fullName: true },
  });
  if (!freelancer || !hasFreelancerRole(freelancer)) {
    throw new AppError("Freelancer not found.", 404);
  }

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      owner: {
        select: { id: true, fullName: true },
      },
      proposals: {
        where: { status: { in: ["ACCEPTED", "REPLACED"] } },
        include: {
          freelancer: {
            select: { id: true, fullName: true, email: true },
          },
        },
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!project) {
    throw new AppError("Project not found.", 404);
  }

  const currentAssignment = getAcceptedProposal(project);
  if (currentAssignment && String(currentAssignment.freelancerId || "") === String(freelancerId)) {
    throw new AppError("This freelancer is already assigned.", 400);
  }

  const directReassignmentCount = countPmFreelancerReassignments(project);
  const pendingApprovalRequest = await findOpenPmReassignmentApprovalRequest(projectId);
  if (directReassignmentCount >= MAX_PM_DIRECT_REASSIGNMENTS) {
    if (pendingApprovalRequest) {
      const pendingMeta = safeJsonParse(pendingApprovalRequest.notes, {});

      res.status(202).json({
        data: {
          approvalRequired: true,
          pendingApprovalId: pendingApprovalRequest.id,
          reassignmentCount: directReassignmentCount,
          maxDirectReassignments: MAX_PM_DIRECT_REASSIGNMENTS,
          requestedFreelancerId: pendingMeta.requestedFreelancerId || freelancer.id,
          requestedFreelancerName: pendingMeta.requestedFreelancerName || freelancer.fullName,
        },
        message: "Admin approval is already pending for an additional freelancer reassignment.",
      });
      return;
    }

    const approvalRequest = await prisma.adminEscalation.create({
      data: {
        projectId,
        raisedById: userId,
        reason: "Freelancer reassignment approval required",
        description: `Direct PM reassignment limit reached for "${project.title}". Approval requested to assign ${freelancer.fullName}.`,
        status: "OPEN",
        notes: JSON.stringify({
          source: PM_REASSIGNMENT_APPROVAL_SOURCE,
          requestedFreelancerId: freelancer.id,
          requestedFreelancerName: freelancer.fullName,
          previousFreelancerId: currentAssignment?.freelancerId || null,
          previousFreelancerName: currentAssignment?.freelancer?.fullName || null,
          directReassignmentCount,
          maxDirectReassignments: MAX_PM_DIRECT_REASSIGNMENTS,
          requestedAt: new Date().toISOString(),
        }),
      },
    });

    await notifyAdminsAboutPmReassignmentApproval({
      projectId,
      projectTitle: project.title,
      requestedByName: "Project Manager",
      freelancerName: freelancer.fullName,
    }).catch(() => null);

    res.status(202).json({
      data: {
        approvalRequired: true,
        pendingApprovalId: approvalRequest.id,
        reassignmentCount: directReassignmentCount,
        maxDirectReassignments: MAX_PM_DIRECT_REASSIGNMENTS,
        requestedFreelancerId: freelancer.id,
        requestedFreelancerName: freelancer.fullName,
      },
      message: "Direct reassignment limit reached. Approval request sent to Admin.",
    });
    return;
  }

  const currentRequests = getFreelancerChangeRequests(project);
  const hasPendingRequest = Boolean(getLatestPendingFreelancerChangeRequest(project));
  const replacementAmount = Number(currentAssignment?.amount || project?.budget || 0);
  const nextProjectStatus =
    project.status === "PAUSED"
      ? Number(project.spent || 0) > 0
        ? "IN_PROGRESS"
        : "OPEN"
      : project.status;

  await prisma.$transaction(async (tx) => {
    await tx.proposal.updateMany({
      where: { projectId, status: "ACCEPTED" },
      data: {
        status: "REPLACED",
        rejectionReason: "Reassigned by Project Manager to another freelancer.",
        rejectionReasonKey: "project_manager_reassignment",
      },
    });

    await tx.proposal.create({
      data: {
        projectId,
        freelancerId,
        amount: replacementAmount,
        coverLetter: hasPendingRequest
          ? "Reassigned by Project Manager after a client freelancer change request."
          : "Reassigned by Project Manager.",
        status: "ACCEPTED",
      },
    });

    await tx.project.update({
      where: { id: projectId },
      data: {
        status: nextProjectStatus,
        freelancerChangeRequests: resolveFreelancerChangeRequestsAfterAssignment({
          requests: currentRequests,
          resolverId: userId,
          replacementFreelancer: freelancer,
        }),
      },
    });
  });

  await Promise.allSettled([
    currentAssignment?.freelancerId
      ? syncFreelancerOpenToWorkStatus(currentAssignment.freelancerId)
      : Promise.resolve(null),
    syncFreelancerOpenToWorkStatus(freelancer.id),
  ]);
  notifyAiPmExpertChanged({ projectId, freelancerId: freelancer.id, userId, reason: "Replaced by the project manager." }); // WS-E

  if (project.ownerId) {
    await sendNotificationToUser(project.ownerId, {
      type: "freelancer_change_resolved",
      title: "Freelancer updated",
      message: `${freelancer.fullName} has been assigned to "${project.title}".`,
      data: {
        projectId,
        freelancerId: freelancer.id,
      },
    }).catch(() => null);
  }

  await sendNotificationToUser(freelancer.id, {
    type: "proposal",
    title: "You were assigned to a project",
    message: `You have been assigned to "${project.title}".`,
    data: {
      projectId,
      status: "ACCEPTED",
    },
  }).catch(() => null);

  if (
    currentAssignment?.freelancerId &&
    String(currentAssignment.freelancerId) !== String(freelancer.id)
  ) {
    await sendNotificationToUser(currentAssignment.freelancerId, {
      type: "proposal",
      title: "Project assignment updated",
      message: `You have been removed from "${project.title}".`,
      data: {
        projectId,
        status: "REPLACED",
      },
    }).catch(() => null);
  }

  res.json({
    data: {
      projectId,
      freelancerId,
      previousFreelancerId: currentAssignment?.freelancerId || null,
    },
    message: `${freelancer.fullName} is now assigned to this project.`,
  });
});

export const getPmProfileSummary = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);

  const [profile, pendingRequest] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      include: { managerProfile: true },
    }),
    prisma.profileUpdateRequest.findFirst({
      where: { userId, userRole: PM_ROLE, status: "PENDING" },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  if (!profile) throw new AppError("Profile not found.", 404);

  res.json({
    data: {
      // Never send the password hash, OTP or reset/push tokens back, even to the owner.
      profile: stripUserSecrets(profile),
      pendingRequest,
    },
  });
});

export const createPmReport = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);

  const category = normalizeText(req.body?.category);
  const projectId = normalizeText(req.body?.projectId);
  const description = normalizeText(req.body?.description);
  const severity = normalizeText(req.body?.severity || "MEDIUM").toUpperCase();
  const title = normalizeText(req.body?.title || category || "Incident report");
  const attachments = Array.isArray(req.body?.attachments) ? req.body.attachments : [];

  if (!REPORT_CATEGORIES.includes(category)) throw new AppError("Invalid report category.", 400);
  if (!REPORT_SEVERITIES.includes(severity)) throw new AppError("Invalid report severity.", 400);
  if (!projectId || !description) throw new AppError("projectId and description are required.", 400);

  await ensureAssignedPm({ projectId, pmId: userId });

  const report = await prisma.adminEscalation.create({
    data: {
      projectId,
      raisedById: userId,
      reason: title,
      description,
      status: "OPEN",
      notes: JSON.stringify({
        source: "PM_REPORT",
        category,
        severity,
        title,
        attachments,
      }),
    },
    include: { project: { select: { id: true, title: true } } },
  });

  res.status(201).json({ data: report, message: "Report submitted." });
});

export const listPmReports = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);

  const reports = await prisma.adminEscalation.findMany({
    where: {
      raisedById: userId,
      notes: { contains: '"source":"PM_REPORT"' },
    },
    include: { project: { select: { id: true, title: true } } },
    orderBy: { createdAt: "desc" },
  });

  res.json({ data: reports });
});

export const getPmReportDetails = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  const reportId = normalizeText(req.params?.id);
  if (!userId) throw new AppError("Authentication required", 401);

  const report = await prisma.adminEscalation.findUnique({
    where: { id: reportId },
    include: { project: { select: { id: true, title: true } } },
  });

  if (!report || String(report.raisedById || "") !== String(userId)) {
    throw new AppError("Report not found.", 404);
  }

  res.json({ data: report });
});
export const createPmProjectSetup = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);

  const step1 = req.body?.step1 || {};
  const step2 = req.body?.step2 || {};
  const step3 = req.body?.step3 || {};

  const db = deps.prisma;
  const projectName = normalizeText(step1.projectName || step1.title);
  const clientId = normalizeText(step1.clientId);
  const category = normalizeText(step1.category || "General");
  const serviceKey = normalizeText(step1.serviceKey || step1.serviceId);
  const description = normalizeText(step1.description || step1.brief);
  const visibility = normalizeText(step1.visibility || "private");

  const totalBudget = Number(step2.totalBudget || step2.budget || 0);
  const timeline = normalizeText(step2.timeline || step2.estimatedTimeline);
  // The setup form asks for months; store "6 months", not a bare "6", on the project.
  const projectTimeline = /^\d+(\.\d+)?$/.test(timeline) ? `${timeline} months` : timeline;
  const milestones = Array.isArray(step2.milestones) ? step2.milestones : [];

  const assignPmId = normalizeText(step3.assignPmId || userId) || userId;
  const freelancerId = normalizeText(step3.freelancerId);
  const shortlist = Array.isArray(step3.shortlistTalentIds)
    ? step3.shortlistTalentIds.map((entry) => normalizeText(entry)).filter(Boolean)
    : [];

  if (!projectName || !description || !clientId) {
    throw new AppError("projectName, description, and clientId are required.", 400);
  }
  if (!Number.isFinite(totalBudget) || totalBudget <= 0) {
    throw new AppError("Valid total budget is required.", 400);
  }

  const milestoneTotal = milestones.reduce((sum, row) => sum + Number(row?.percentage || 0), 0);
  if (milestones.length && Math.round(milestoneTotal) !== 100) {
    throw new AppError("Milestone breakdown must total 100%.", 400);
  }

  const client = await db.user.findUnique({ where: { id: clientId }, select: { id: true, role: true } });
  if (!client || client.role !== "CLIENT") {
    throw new AppError("Client not found or invalid role.", 400);
  }

  const assignedPm = await db.user.findUnique({
    where: { id: assignPmId },
    select: { id: true, role: true, status: true },
  });
  if (!assignedPm || assignedPm.role !== PM_ROLE || assignedPm.status !== "ACTIVE") {
    throw new AppError("Assigned PM must be an active Project Manager.", 400);
  }

  const activeCount = await db.project.count({
    where: {
      managerId: assignPmId,
      status: { notIn: NON_ACTIVE_PROJECT_STATUSES },
    },
  });

  const capacityLimit = await getMaxActiveProjects(db);
  if (isCountAtCapacity(activeCount, capacityLimit)) {
    throw new AppError(`Assigned PM already has maximum active projects (${describeLimit(capacityLimit)}).`, 403);
  }

  const setupMeta = {
    source: "PM_PROJECT_SETUP",
    category,
    visibility,
    timeline,
    milestones,
    teamAlignment: {
      meetingPreferences: step3.meetingPreferences || null,
      communicationSetup: step3.communicationSetup || null,
      shortlist,
    },
  };

  // The payment plan of the service picked as the category (Admin → Services), copied onto the
  // project so later admin edits never change it.
  // The commission (Admin → Payout Requests) is copied with it (commission.js).
  const paymentPlanSnapshot = withCommissionSnapshot(await deps.paymentPlanSnapshotFor({
    prisma: db,
    serviceSlug: serviceKey || category,
    serviceName: category,
  }), await deps.currentCommissionPercent());

  const expertSelect = { id: true, role: true, roles: true, status: true, onboardingComplete: true };

  const project = await db.$transaction(async (tx) => {
    const createdProject = await tx.project.create({
      data: {
        title: projectName,
        description,
        budget: Math.round(totalBudget),
        status: "OPEN",
        ownerId: clientId,
        managerId: assignPmId,
        notes: JSON.stringify(setupMeta),
        ...(category && category !== "General" ? { serviceType: category } : {}),
        ...(projectTimeline ? { timeline: projectTimeline.slice(0, 120) } : {}),
        // paymentPlanVersion is left at the DB default ("v1"), the same as a staff direct
        // assignment in createProject (project.controller.js): on such a project Proposal.amount is
        // the CLIENT price, and the expert's share is taken from it with the commission copied
        // above (project-pricing.js resolveFreelancerPayForProposal, project-payout-plan.js).
        ...(paymentPlanSnapshot ? { paymentPlan: paymentPlanSnapshot } : {}),
      },
      select: {
        id: true,
        title: true,
        budget: true,
        paymentPlanVersion: true,
        createdAt: true,
      },
    });
    // The amount to store for a client price of totalBudget on THIS project (the client price itself
    // on "v1"; the expert's quote if the project were quote-priced "v3").
    const proposalAmount = resolveProposalAmountFromClientPrice(
      { ...createdProject, paymentPlan: paymentPlanSnapshot || null },
      Math.round(totalBudget)
    );

    if (freelancerId) {
      const freelancer = await tx.user.findUnique({
        where: { id: freelancerId },
        select: expertSelect,
      });

      if (!freelancer || !isApprovedExpertRecord(freelancer)) {
        throw new AppError("The expert is not an approved, active expert.", 400);
      }

      await tx.proposal.create({
        data: {
          projectId: createdProject.id,
          freelancerId,
          amount: proposalAmount,
          coverLetter: "Assigned via PM project setup flow.",
          status: "ACCEPTED",
        },
      });
    }

    for (const shortlistedFreelancerId of Array.from(new Set(shortlist))) {
      if (!shortlistedFreelancerId || shortlistedFreelancerId === freelancerId) continue;

      const freelancer = await tx.user.findUnique({
        where: { id: shortlistedFreelancerId },
        select: expertSelect,
      });
      if (!freelancer || !isApprovedExpertRecord(freelancer)) continue;

      await tx.proposal.create({
        data: {
          projectId: createdProject.id,
          freelancerId: shortlistedFreelancerId,
          amount: proposalAmount,
          coverLetter: "Shortlisted via PM project setup flow.",
          status: "PENDING",
        },
      });
    }

    return createdProject;
  });

  if (freelancerId) {
    await deps.syncFreelancerOpenToWorkStatus(freelancerId).catch(() => null);
  }

  res.status(201).json({
    data: {
      projectId: project.id,
      projectName: project.title,
      budgetRange: project.budget,
      timeline,
      createdAt: toIsoOrNull(project.createdAt),
    },
    message: "Project published successfully.",
  });
});

export const getPmNotificationSnapshot = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);

  const [alerts, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
    prisma.notification.count({ where: { userId, read: false } }),
  ]);

  res.json({
    data: {
      unreadCount,
      recentAlerts: alerts,
    },
  });
});

export const updatePmProjectSop = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);

  const { id: projectId } = req.params;
  const { phases, tasks } = req.body;

  if (!projectId) throw new AppError("Project ID required", 400);

  const project = await ensureAssignedPm({ projectId, pmId: userId });

  // Save the custom SOP. Round 7 (S2): a status word stuck on a part or task name ("... In progress") is
  // taken off (src/shared/lib/plan-item-name.js), so it never reaches a message.
  const withCleanName = (item, field) =>
    item && typeof item === "object" && typeof item[field] === "string" ? { ...item, [field]: cleanPlanItemName(item[field]) || item[field] } : item;
  const customSop = {
    phases: Array.isArray(phases) ? phases.map((phase) => withCleanName(phase, "name")) : [],
    tasks: Array.isArray(tasks) ? tasks.map((task) => withCleanName(task, "title")) : [],
  };

  await prisma.project.update({
    where: { id: projectId },
    data: { customSop },
  });

  // Notify freelancer and client
  const fullProject = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      ownerId: true,
      title: true,
      proposals: {
        where: { status: { in: ["ACCEPTED", "REPLACED"] } },
        select: { 
          freelancerId: true,
          freelancer: {
            select: { email: true, fullName: true }
          }
        }
      }
    }
  });

  if (fullProject) {
    const notificationPromises = [];
    const message = `Project Manager has updated the SOP / timeline for "${fullProject.title}".`;

    // Client notification
    if (fullProject.ownerId) {
      notificationPromises.push(
        sendNotificationToUser(fullProject.ownerId, {
          type: "sop_updated",
          title: "Project SOP Updated",
          message,
          data: { projectId },
        }).catch(() => null)
      );
    }

    // Freelancer notification and email
    if (fullProject.proposals && fullProject.proposals.length > 0) {
      const activeProposal = fullProject.proposals[fullProject.proposals.length - 1];
      const activeFreelancerId = activeProposal.freelancerId;
      const freelancerEmail = activeProposal.freelancer?.email;
      const freelancerName = activeProposal.freelancer?.fullName || "Freelancer";

      if (activeFreelancerId) {
        notificationPromises.push(
          sendNotificationToUser(activeFreelancerId, {
            type: "sop_updated",
            title: "Project SOP Updated",
            message,
            data: { projectId },
          }).catch(() => null)
        );

        if (freelancerEmail) {
          notificationPromises.push(
            sendEmail({
              to: freelancerEmail,
              subject: `Project Timeline Updated: ${fullProject.title}`,
              emailKey: "expert.sop_updated", // round 4 (E2)
              title: "Project Timeline Updated",
              html: `
                <p>Hi ${freelancerName},</p>
                <p>The Project Manager has just updated the SOP and phase timelines for your project <strong>${fullProject.title}</strong>.</p>
                <p>Please log in to your dashboard to review the new deadlines and ensure you are aligned with the schedule.</p>
                <a href="${env.FRONTEND_URL || 'http://localhost:5173'}/freelancer/project/${projectId}" class="button">View Project Dashboard</a>
              `
            }).catch(() => null)
          );
        }
      }
    }

    await Promise.all(notificationPromises);
  }

  res.json({
    message: "Project SOP updated successfully",
    data: { customSop }
  });
});

export const approvePmProjectSop = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);

  const { id: projectId } = req.params;
  if (!projectId) throw new AppError("Project ID required", 400);

  const project = await ensureAssignedPm({ projectId, pmId: userId });

  await prisma.project.update({
    where: { id: projectId },
    data: { isSopApprovedByPM: true },
  });

  res.json({
    message: "Project SOP approved successfully",
    data: { isSopApprovedByPM: true }
  });
});

export const holdPmProjectSop = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);

  const { id: projectId } = req.params;
  if (!projectId) throw new AppError("Project ID required", 400);

  const project = await ensureAssignedPm({ projectId, pmId: userId });

  await prisma.project.update({
    where: { id: projectId },
    data: { isSopApprovedByPM: false },
  });

  res.json({
    message: "Project SOP held successfully",
    data: { isSopApprovedByPM: false }
  });
});

export const holdPmProjectTask = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);

  const { id: projectId } = req.params;
  const { taskId, phaseId, isHeld } = req.body;

  if (!projectId) throw new AppError("Project ID required", 400);
  if (!taskId) throw new AppError("Task ID required", 400);

  await ensureAssignedPm({ projectId, pmId: userId });

  const fullProject = await prisma.project.findUnique({
    where: { id: projectId },
    select: { customSop: true, title: true }
  });

  let customSop = typeof fullProject.customSop === "string" 
    ? JSON.parse(fullProject.customSop) 
    : (fullProject.customSop || null);

  if (!customSop) {
    customSop = getSopFromTitle(fullProject.title || "");
  }

  if (!customSop || !Array.isArray(customSop.tasks)) {
    throw new AppError("SOP not found or invalid", 404);
  }

  let taskFound = false;
  customSop.tasks = customSop.tasks.map(task => {
    if (String(task.id) === String(taskId) && String(task.phase) === String(phaseId)) {
      taskFound = true;
      return { ...task, isHeld: !!isHeld };
    }
    return task;
  });

  if (!taskFound) {
    throw new AppError("Task not found in SOP", 404);
  }

  await prisma.project.update({
    where: { id: projectId },
    data: { customSop },
  });

  res.json({
    message: `Task ${isHeld ? 'held' : 'unheld'} successfully`,
    data: { customSop }
  });
});

export const approvePmProjectTask = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);

  const { id: projectId } = req.params;
  const { taskId, phaseId } = req.body || {};

  if (!projectId) throw new AppError("Project ID required", 400);
  if (taskId === undefined || taskId === null || String(taskId).trim() === "") {
    throw new AppError("Task ID required", 400);
  }
  if (phaseId === undefined || phaseId === null || String(phaseId).trim() === "") {
    throw new AppError("Phase ID required", 400);
  }

  await ensureAssignedPm({ projectId, pmId: userId });

  const existing = await prisma.project.findUnique({
    where: { id: projectId },
    include: { proposals: true },
  });

  if (!existing) throw new AppError("Project not found.", 404);

  if (String(existing.status || "").toUpperCase() === "COMPLETED") {
    throw new AppError("This project has been completed and can no longer be changed.", 400);
  }

  let customSop = existing.customSop;
  if (typeof customSop === "string") {
    try {
      customSop = JSON.parse(customSop);
    } catch {
      customSop = null;
    }
  }
  if (!customSop) {
    customSop = getSopFromTitle(existing.title || "");
  }
  if (!customSop || !Array.isArray(customSop.tasks)) {
    throw new AppError("SOP not found or invalid", 404);
  }

  const targetTask = customSop.tasks.find(
    (task) => String(task.id) === String(taskId) && String(task.phase) === String(phaseId)
  );
  if (!targetTask) throw new AppError("Task not found in SOP", 404);
  if (targetTask.isHeld) throw new AppError("This task is on hold and cannot be approved.", 400);

  const taskKey = `${targetTask.phase}-${targetTask.id}`;
  const completedTaskIds = Array.from(toTaskKeySet(existing.completedTasks));
  const verifiedTaskIds = Array.from(toTaskKeySet(existing.verifiedTasks));

  if (verifiedTaskIds.includes(taskKey)) {
    throw new AppError("This task is already approved.", 400);
  }
  if (!completedTaskIds.includes(taskKey)) {
    throw new AppError("Only tasks submitted by the freelancer can be approved.", 400);
  }

  // Phase sequence lock (mirrors client verification rules): every active task
  // in earlier phases must already be verified.
  const phases = Array.isArray(customSop.phases) ? customSop.phases : [];
  const targetPhaseIndex = phases.findIndex((phase) => String(phase.id) === String(targetTask.phase));
  const verifiedSet = new Set(verifiedTaskIds);
  if (targetPhaseIndex > 0) {
    const earlierPhaseIds = new Set(phases.slice(0, targetPhaseIndex).map((phase) => String(phase.id)));
    const hasUnverifiedEarlierTask = customSop.tasks.some(
      (task) =>
        earlierPhaseIds.has(String(task.phase)) &&
        !task.isHeld &&
        !verifiedSet.has(`${task.phase}-${task.id}`)
    );
    if (hasUnverifiedEarlierTask) {
      throw new AppError("Complete the previous phase before approving tasks here.", 400);
    }
  }

  const nextVerifiedTaskIds = [...verifiedTaskIds, taskKey];

  // Payment lock (same rule as client verification in updateProject).
  const paymentPlan = resolveProjectPaymentPlan({
    ...existing,
    verifiedTasks: nextVerifiedTaskIds,
  });
  const phaseOrderMap = buildPhaseOrderMap(paymentPlan?.phases || []);
  if (
    isTaskPhaseLockedByPayment({
      phaseId: String(targetTask.phase),
      phaseOrderMap,
      paymentPlan,
    })
  ) {
    const installmentLabel =
      paymentPlan?.nextDueInstallment?.label || "the pending milestone payment";
    throw new AppError(
      `Complete ${installmentLabel} before verifying tasks in later phases.`,
      400
    );
  }

  const approvedAt = new Date().toISOString();
  const nextCustomSop = {
    ...customSop,
    tasks: customSop.tasks.map((task) =>
      task === targetTask
        ? { ...task, approvedByPm: true, approvedByPmAt: approvedAt }
        : task
    ),
  };

  const totalTasks = customSop.tasks.length;
  const nextVerifiedSet = new Set(nextVerifiedTaskIds);
  const verifiedCount = customSop.tasks.filter((task) =>
    nextVerifiedSet.has(`${task.phase}-${task.id}`)
  ).length;
  const progress = totalTasks > 0 ? Math.round((verifiedCount / totalTasks) * 100) : 0;

  const updated = await prisma.project.update({
    where: { id: projectId },
    data: {
      verifiedTasks: nextVerifiedTaskIds,
      progress,
      customSop: nextCustomSop,
    },
    select: { id: true, progress: true, completedTasks: true, verifiedTasks: true, customSop: true },
  });

  const taskName = targetTask.title || "Task";
  const acceptedProposal = (existing.proposals || []).find(
    (proposal) => String(proposal?.status || "").toUpperCase() === "ACCEPTED"
  );

  await Promise.all(
    [
      existing.ownerId
        ? sendNotificationToUser(existing.ownerId, {
          audience: "client",
          type: "task_verified",
          title: "Task Approved by Project Manager",
          message: `Your project manager approved "${taskName}".`,
          data: { projectId, taskName, taskKey },
        }).catch(() => null)
        : null,
      acceptedProposal?.freelancerId
        ? sendNotificationToUser(acceptedProposal.freelancerId, {
          audience: "freelancer",
          type: "task_verified",
          title: "Task Verified",
          message: `Project manager verified "${taskName}".`,
          data: { projectId, taskName, taskKey },
        }).catch(() => null)
        : null,
    ].filter(Boolean)
  );

  res.json({
    message: "Task approved successfully",
    data: updated,
  });
});

// ================================================================== PM edits details, deadline and price
// PATCH /api/pm/projects/:id/edit                  { title?, description?, timeline?, budget?, reason? }
// GET   /api/pm/projects/:id/edit-preview?budget=N what a new price would do; nothing is saved
// The project's own PM or an active ADMIN (ensureAssignedPm). Only these fields are written: no expert
// matching refresh and no SOP rewrite (the generic PATCH /projects/:id does those).
//
// Price = the client price before GST. The payment plan reads it from the hired expert's
// Proposal.amount first (project-payment-plan.js resolveProjectAmount), so both Project.budget and that
// proposal are rewritten: a v1 proposal holds the client price, a v3 (quote pricing) proposal the
// expert's quote at the project's commission (project-pricing.js resolveProposalAmountFromClientPrice).
// Payment, PayoutRequest and paid ProjectPaymentLink rows are never changed. An open payment link whose
// part gets a new amount is cancelled (AI PM links service) so the PM sends a fresh one.
// The plan splits the WHOLE price by percent and counts a part as paid when Project.spent covers it, so
// after a payment almost any new price would also change a part already paid (the client would be asked
// for it again, or what they paid over it would not count): such a change is refused (409).
// History: one EngagementAdminAuditLog row per edit (action PROJECT_DETAILS_EDITED, entityType PROJECT),
// the same audit table as manual payments, refunds and expert changes. Staff only.

const PROJECT_EDIT_AUDIT_ACTION = "PROJECT_DETAILS_EDITED";
const MIN_PROJECT_PRICE = 1000;
const MAX_PROJECT_PRICE = 2147483647; // PostgreSQL INT4
const PROJECT_TITLE_MIN = 3;
const PROJECT_TITLE_MAX = 120;
const PROJECT_DESCRIPTION_MAX = 5000;
const PROJECT_TIMELINE_MAX = 120;
const PROJECT_EDIT_REASON_MAX = 500;

const hasOwn = (value, key) => Boolean(value) && Object.prototype.hasOwnProperty.call(value, key);
const upperText = (value) => normalizeText(value).toUpperCase();
const formatRupees = (value) => `₹${Math.round(Number(value) || 0).toLocaleString("en-IN")}`;
const endSentence = (text) => (/[.!?]$/.test(text) ? text : `${text}.`);
const wholeRupees = (value) => Math.max(0, Math.round(Number(value) || 0));

/** "25000", 25000 or "₹25,000" → 25000. A fraction, a negative, text or less than ₹1,000 is an AppError 400. */
export const parseProjectPrice = (value) => {
  let amount = Number.NaN;
  if (typeof value === "number") {
    amount = value;
  } else if (typeof value === "string") {
    const cleaned = value.replace(/[₹,\s]/g, "").replace(/^(?:rs\.?|inr)/i, "");
    amount = /^\d{1,10}$/.test(cleaned) ? Number(cleaned) : Number.NaN;
  }
  if (!Number.isInteger(amount) || amount < 0 || amount > MAX_PROJECT_PRICE) {
    throw new AppError("The price must be a whole number of rupees, for example 25000.", 400);
  }
  if (amount < MIN_PROJECT_PRICE) {
    throw new AppError(`The price must be at least ${formatRupees(MIN_PROJECT_PRICE)} (before GST).`, 400);
  }
  return amount;
};

const readEditText = (body, key, { label, min = 0, max, nullable = false }) => {
  if (!hasOwn(body, key) || body[key] === undefined) return undefined;
  const raw = body[key];
  if (raw === null && nullable) return null;
  if (typeof raw !== "string") throw new AppError(`${label} must be text.`, 400);
  // Same as updateProject's normalizeProjectProposalText for the timeline: trimmed, empty = none.
  const text = raw.trim();
  if (!text && nullable) return null;
  if (text.length < min) {
    throw new AppError(min > 1 ? `${label} must be at least ${min} characters.` : `${label} can't be empty.`, 400);
  }
  if (text.length > max) throw new AppError(`${label} can be at most ${max} characters.`, 400);
  return text;
};

/** The fields of an edit request, checked. Fields that were not sent are undefined. */
export const readProjectEditInput = (body = {}) => {
  const source = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const reason = readEditText(source, "reason", { label: "The reason", max: PROJECT_EDIT_REASON_MAX, nullable: true });
  return {
    title: readEditText(source, "title", { label: "The title", min: PROJECT_TITLE_MIN, max: PROJECT_TITLE_MAX }),
    description: readEditText(source, "description", { label: "The description", min: 1, max: PROJECT_DESCRIPTION_MAX }),
    timeline: readEditText(source, "timeline", { label: "The timeline", max: PROJECT_TIMELINE_MAX, nullable: true }),
    budget:
      hasOwn(source, "budget") && source.budget !== undefined && source.budget !== null && source.budget !== ""
        ? parseProjectPrice(source.budget)
        : undefined,
    reason: reason || "",
  };
};

const findHiredProposal = (project) =>
  asArray(project?.proposals).find((proposal) => upperText(proposal?.status) === "ACCEPTED") || null;

const safePaymentPlan = (project) => {
  try {
    return resolveProjectPaymentPlan(project);
  } catch {
    return null;
  }
};

const presentInstallment = (installment) =>
  installment
    ? {
        sequence: installment.sequence,
        key: installment.key,
        label: installment.label,
        percentage: installment.percentage,
        amount: installment.amount,
        gstAmount: installment.gstAmount,
        totalWithGst: installment.totalWithGst,
        status: installment.status,
        isPaid: Boolean(installment.isPaid),
        isDue: Boolean(installment.isDue),
        dueLabel: installment.dueLabel || null,
      }
    : null;

/** The payment plan as the PM portal shows it (client amounts: the PM may see them). */
const presentPaymentPlanForPm = (plan) =>
  plan
    ? {
        totalAmount: plan.totalAmount,
        gstTotalAmount: plan.gstTotalAmount,
        totalAmountWithGst: plan.totalAmountWithGst,
        paidAmount: plan.paidAmount,
        remainingAmount: plan.remainingAmount,
        remainingTotalWithGst: plan.remainingTotalWithGst,
        isFullyPaid: Boolean(plan.isFullyPaid),
        isSubadminBypassed: Boolean(plan.isSubadminBypassed),
        installments: asArray(plan.installments).map(presentInstallment),
        nextDueInstallment: presentInstallment(plan.nextDueInstallment),
        nextUnpaidInstallment: presentInstallment(plan.nextUnpaidInstallment),
      }
    : null;

/** On a quote-priced project the client price is worked out from a whole-rupee quote: the prices nearest to `price` that work. */
const nearestQuotePrices = (project, price) => {
  const quote = toFreelancerQuote(price, project);
  const options = [-2, -1, 0, 1, 2]
    .map((step) => quote + step)
    .filter((value) => value > 0)
    .map((value) => toClientPrice(value, project));
  const below = options.filter((value) => value < price && value >= MIN_PROJECT_PRICE);
  const above = options.filter((value) => value > price);
  return [below.length ? Math.max(...below) : null, above.length ? Math.min(...above) : null].filter((value) => value !== null);
};

/**
 * What a new client price does to the project (pure: nothing is saved). `project` is the full row with
 * its proposals. Returns { hired, proposalAmount, nextProject, before, after }; an AppError when the
 * price can't be used.
 */
export const planProjectPriceChange = ({ project, price }) => {
  const paid = wholeRupees(project?.spent);
  if (price < paid) {
    throw new AppError(
      `The client has already paid ${formatRupees(paid)} (before GST) on this project, so the new price can't be lower than ${formatRupees(paid)}.`,
      400
    );
  }

  const hired = findHiredProposal(project);
  const before = safePaymentPlan(project);
  if (!hired) {
    // No expert hired yet: only the budget changes (open invites keep the offer they were sent with).
    return { hired: null, proposalAmount: null, nextProject: { ...project, budget: price }, before, after: null };
  }

  const proposalAmount = resolveProposalAmountFromClientPrice(project, price);
  const nextProject = {
    ...project,
    budget: price,
    proposals: asArray(project.proposals).map((proposal) =>
      proposal?.id === hired.id ? { ...proposal, amount: proposalAmount } : proposal
    ),
  };
  const after = safePaymentPlan(nextProject);
  if (!after || after.totalAmount !== price) {
    if (usesQuotePricing(project)) {
      const options = nearestQuotePrices(project, price);
      throw new AppError(
        `On this project the client price comes from the expert's quote, so ${formatRupees(price)} can't be used exactly.${
          options.length ? ` Try ${options.map(formatRupees).join(" or ")}.` : ""
        }`,
        400
      );
    }
    throw new AppError(`The payment plan could not use ${formatRupees(price)} as the price. Nothing was changed.`, 400);
  }

  // Parts already paid must stay exactly as paid, and every rupee paid must still count.
  if (paid > 0 && !after.isSubadminBypassed) {
    const beforeParts = asArray(before?.installments);
    const afterParts = asArray(after.installments);
    const coveredByPaidParts = afterParts.filter((part) => part.isPaid).reduce((sum, part) => sum + part.amount, 0);
    const lostPart = beforeParts.find(
      (part) => part.isPaid && !afterParts.find((next) => next.sequence === part.sequence)?.isPaid
    );
    if (lostPart || coveredByPaidParts !== Math.min(paid, price)) {
      const lostNow = lostPart ? afterParts.find((next) => next.sequence === lostPart.sequence) : null;
      const detail = lostPart
        ? `"${lostPart.label}" is paid (${formatRupees(lostPart.amount)}). At ${formatRupees(price)} it would become ${formatRupees(
            lostNow?.amount ?? 0
          )} and the client would be asked to pay it again.`
        : `The client paid ${formatRupees(paid)}. At ${formatRupees(price)} the paid parts come to ${formatRupees(
            coveredByPaidParts
          )}, so ${formatRupees(paid - coveredByPaidParts)} of what they paid would not count towards the next payment.`;
      throw new AppError(
        `The price can't be changed after a payment yet: the payment plan splits the whole price by percent. ${detail} Ask an admin to handle this price change.`,
        409
      );
    }
  }

  return { hired, proposalAmount, nextProject, before, after };
};

/** Open payment links (CREATED) whose part gets another amount (or is paid / gone) at the new plan. */
const linksChangedBy = (openLinks, after) =>
  asArray(openLinks)
    .map((row) => {
      const part = asArray(after?.installments).find((entry) => Number(entry.sequence) === Number(row.installment)) || null;
      const base = part ? wholeRupees(part.amount) : null;
      const newAmount = part ? { base, gst: gstFor(base, part.gstRate), total: base + gstFor(base, part.gstRate) } : null; // round 8 (B4)
      const changed =
        !part ||
        part.isPaid ||
        newAmount.base !== Number(row.baseAmount) ||
        newAmount.total !== Number(row.totalAmount);
      return changed
        ? {
            id: row.id,
            installment: Number(row.installment),
            label: row.label || part?.label || `Payment ${row.installment}`,
            shortUrl: row.shortUrl || null,
            oldAmount: { base: Number(row.baseAmount), gst: Number(row.gstAmount), total: Number(row.totalAmount) },
            newAmount,
          }
        : null;
    })
    .filter(Boolean);

const hasProcessedRefund = async (db, projectId) => {
  if (typeof db.projectRefund?.findFirst !== "function") return false;
  try {
    return Boolean(
      await db.projectRefund.findFirst({ where: { projectId: String(projectId), status: "PROCESSED" }, select: { id: true } })
    );
  } catch (error) {
    if (error?.code === "P2021") return false; // the refunds table is not created yet: no refund exists
    throw error;
  }
};

/** The hired expert's total share before and after (payout plan, at the project's commission). */
const expertShareChange = async ({ db, project, nextProject, hired }) => {
  if (!hired?.freelancerId) return null;
  const [payoutRequests, payments] = await Promise.all([
    typeof db.payoutRequest?.findMany === "function"
      ? db.payoutRequest.findMany({ where: { projectId: project.id, freelancerId: hired.freelancerId } })
      : [],
    typeof db.payment?.findMany === "function" ? db.payment.findMany({ where: { projectId: project.id } }) : [],
  ]);
  const options = { payoutRequests: asArray(payoutRequests), payments: asArray(payments), freelancerId: hired.freelancerId };
  const beforePlan = resolveProjectPayoutPlan(project, options);
  const afterPlan = resolveProjectPayoutPlan(nextProject, options);
  return {
    from: beforePlan?.freelancerTotalShare ?? null,
    to: afterPlan?.freelancerTotalShare ?? null,
    alreadyPaidOrRequested: afterPlan?.committedAmount ?? 0,
  };
};

const loadProjectForEdit = (db, projectId) =>
  db.project.findUnique({
    where: { id: projectId },
    include: { proposals: { orderBy: { createdAt: "desc" } } },
  });

const presentEditedProject = (project, plan) => ({
  id: project.id,
  title: project.title,
  description: project.description,
  timeline: project.timeline ?? null,
  budget: project.budget ?? null,
  clientPrice: plan?.totalAmount ?? project.budget ?? null,
  status: project.status,
  spent: project.spent ?? 0,
  paymentPlanVersion: project.paymentPlanVersion || "v1",
  updatedAt: toIsoOrNull(project.updatedAt),
});

/**
 * Everything an edit (or its preview) would do, checked, without saving anything:
 * { actor, project, changes, data, price, links, expertShare, cancellable }.
 */
const analyseProjectEdit = async ({ projectId, userId, input, requireReason }) => {
  const db = deps.prisma;
  await ensureAssignedPm({ projectId, pmId: userId });
  const [actorRow, project] = await Promise.all([
    db.user.findUnique({ where: { id: String(userId) }, select: { id: true, fullName: true, role: true, roles: true, status: true } }),
    loadProjectForEdit(db, projectId),
  ]);
  if (!project) throw new AppError("Project not found.", 404);
  const actor = {
    id: String(userId),
    name: normalizeText(actorRow?.fullName) || "Project Manager",
    role: upperText(actorRow?.role) || PM_ROLE,
    isAdmin: isActiveAdminRecord(actorRow),
  };

  const changes = [];
  const data = {};
  const textField = (field, next, current) => {
    if (next === undefined) return;
    const from = current ?? null;
    if ((next ?? null) === from) return;
    changes.push({ field, from, to: next ?? null });
    data[field] = next;
  };
  textField("title", input.title, project.title);
  textField("description", input.description, project.description);
  textField("timeline", input.timeline, project.timeline);

  let price = null;
  const currentPlan = safePaymentPlan(project);
  const currentPrice = currentPlan?.totalAmount ?? (project.budget === null || project.budget === undefined ? null : wholeRupees(project.budget));
  if (input.budget !== undefined && input.budget !== currentPrice) {
    if (upperText(project.status) === "COMPLETED") {
      throw new AppError("This project is completed, so its price can't be changed.", 400);
    }
    if (!actor.isAdmin && (await hasProcessedRefund(db, project.id))) {
      throw new AppError("This project has a processed refund, so only an admin can change its price.", 403);
    }
    if (requireReason && !input.reason) {
      throw new AppError("Add a reason for the price change. The client sees it.", 400);
    }
    const planned = planProjectPriceChange({ project, price: input.budget });
    price = { from: currentPrice, to: input.budget, ...planned };
    changes.push({ field: "budget", from: currentPrice, to: input.budget });
    data.budget = input.budget;
  }

  // Open payment links whose amount changes (links exist only once an expert is hired).
  let links = [];
  let linkService = null;
  if (price?.hired) {
    try {
      linkService = await deps.getInstallmentLinks();
      links = linksChangedBy(linkService?.isAvailable?.() ? await linkService.openLinks(project.id) : [], price.after);
    } catch (error) {
      console.warn("[PM] Could not read the project's payment links:", error?.message || error);
      linkService = null;
      links = null; // unknown
    }
  }

  let expertShare = null;
  if (price?.hired) {
    expertShare = await expertShareChange({ db, project, nextProject: price.nextProject, hired: price.hired });
    if (expertShare && expertShare.to !== null && expertShare.alreadyPaidOrRequested > expertShare.to) {
      throw new AppError(
        `The expert has already been paid or has asked for ${formatRupees(expertShare.alreadyPaidOrRequested)} on this project, more than their share at the new price (${formatRupees(expertShare.to)}). Ask an admin to handle this price change.`,
        409
      );
    }
  }

  return { db, actor, project, changes, data, price, links, linkService, expertShare };
};

const editResponseMessage = ({ saved, changes, price, cancelledLinks }) => {
  if (!changes.length) return saved ? "Nothing changed." : "That is the current price: nothing would change.";
  const parts = [];
  if (price) {
    parts.push(
      saved
        ? `The price is now ${formatRupees(price.to)} (before GST).`
        : `The price would change from ${formatRupees(price.from ?? 0)} to ${formatRupees(price.to)} (before GST). Nothing is saved yet.`
    );
    if (!price.hired) parts.push("No expert is hired yet, so only the budget changes; open invites keep the offer they were sent with.");
    const count = asArray(cancelledLinks).length;
    if (count) {
      parts.push(
        saved
          ? `${count} open payment link${count === 1 ? " was" : "s were"} cancelled: send a fresh one when the payment is due.`
          : `${count} open payment link${count === 1 ? "" : "s"} would be cancelled.`
      );
    }
  } else if (saved) {
    parts.push("The project details are saved.");
  }
  return parts.join(" ");
};

/** GET /api/pm/projects/:id/edit-preview?budget=N: the edit response for a new price, with nothing saved. */
export const previewPmProjectEdit = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);
  const projectId = normalizeText(req.params?.id);
  const rawBudget = req.query?.budget;
  if (rawBudget === undefined || rawBudget === null || normalizeText(rawBudget) === "") {
    throw new AppError("Add the new price as ?budget=, for example ?budget=25000.", 400);
  }
  const input = { budget: parseProjectPrice(Array.isArray(rawBudget) ? rawBudget[0] : rawBudget), reason: "" };

  const { project, changes, price, links, expertShare } = await analyseProjectEdit({ projectId, userId, input, requireReason: false });
  const plan = price?.after ?? price?.before ?? safePaymentPlan(project);
  const cancelledLinks = links === null ? null : links.map((link) => ({ ...link, status: "WILL_CANCEL" }));

  res.json({
    data: presentEditedProject(project, safePaymentPlan(project)),
    preview: true,
    changes,
    paymentPlan: presentPaymentPlanForPm(plan),
    paymentPlanBefore: presentPaymentPlanForPm(price?.before ?? safePaymentPlan(project)),
    cancelledLinks,
    ...(links === null ? { linksUnknown: true } : {}),
    expertShare,
    message: editResponseMessage({ saved: false, changes, price, cancelledLinks }),
  });
});

/** PATCH /api/pm/projects/:id/edit */
export const editPmProject = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);
  const projectId = normalizeText(req.params?.id);
  const input = readProjectEditInput(req.body);

  const analysis = await analyseProjectEdit({ projectId, userId, input, requireReason: true });
  const { db, actor, project, changes, data, price, linkService, expertShare } = analysis;
  if (!changes.length) throw new AppError("Nothing to change: these are the current values.", 400);

  // 1. Cancel the open links whose amount changes, before the price moves. A link that turns out paid
  //    stops the change (the payment is recorded by the links service and the paid amount moves).
  const cancelledLinks = [];
  if (price) {
    if (price.hired && analysis.links === null) {
      throw new AppError("The project's payment links could not be checked, so the price was not changed. Try again in a minute.", 503);
    }
    for (const link of analysis.links || []) {
      let result;
      try {
        result = await linkService.cancelLink({ projectId: project.id, linkId: link.id, by: actor.id });
      } catch (error) {
        const done = cancelledLinks.length ? ` ${cancelledLinks.length} other link(s) were cancelled already.` : "";
        throw new AppError(
          `The open payment link for "${link.label}" could not be cancelled (${normalizeText(error?.message) || "Razorpay error"}), so the price was not changed.${done} Try again in a minute.`,
          502
        );
      }
      if (result?.paid) {
        throw new AppError(
          `The client has just paid the link for "${link.label}", so the price was not changed. Refresh to see the new paid amount.`,
          409
        );
      }
      cancelledLinks.push({ ...link, status: normalizeText(result?.link?.status) || "CANCELLED" });
    }
  }

  // 2. Save the fields, the hired proposal's amount and the history entry together.
  const reasonText = input.reason ? ` Reason: ${input.reason}` : "";
  const audit = {
    adminId: actor.id,
    targetUserId: project.ownerId || null,
    action: PROJECT_EDIT_AUDIT_ACTION,
    entityType: "PROJECT",
    entityId: project.id,
    oldValue: Object.fromEntries(changes.map((change) => [change.field, change.from])),
    newValue: {
      changes,
      byName: actor.name,
      byRole: actor.role,
      ...(price?.hired
        ? {
            proposalId: price.hired.id,
            proposalAmount: { from: price.hired.amount, to: price.proposalAmount },
            paymentPlanVersion: project.paymentPlanVersion || "v1",
          }
        : {}),
      ...(expertShare ? { expertShare: { from: expertShare.from, to: expertShare.to } } : {}),
      ...(cancelledLinks.length ? { cancelledLinkIds: cancelledLinks.map((link) => link.id) } : {}),
    },
    reason: `Edited by ${actor.name} (${actor.role}).${reasonText}`.slice(0, 2000),
  };

  await db.$transaction(async (tx) => {
    const updated = await tx.project.updateMany({
      // A payment recorded meanwhile changes spent: then nothing is saved.
      where: price ? { id: project.id, spent: project.spent ?? 0 } : { id: project.id },
      data,
    });
    if (Number(updated?.count) !== 1) {
      throw new AppError("A payment was recorded on this project just now, so nothing was changed. Refresh and try again.", 409);
    }
    if (price?.hired && price.proposalAmount !== price.hired.amount) {
      const moved = await tx.proposal.updateMany({
        where: { id: price.hired.id, projectId: project.id, status: "ACCEPTED", amount: price.hired.amount },
        data: { amount: price.proposalAmount },
      });
      if (Number(moved?.count) !== 1) {
        throw new AppError("The hired expert's proposal changed just now, so nothing was changed. Refresh and try again.", 409);
      }
    }
    if (typeof tx.engagementAdminAuditLog?.create === "function") {
      await tx.engagementAdminAuditLog.create({ data: audit });
    }
  });

  const saved = (await loadProjectForEdit(db, project.id)) || { ...price?.nextProject, ...project, ...data };
  const plan = safePaymentPlan(saved);

  // 3. Tell people about a new price: the client in the project chat (client-only), the expert only
  //    their own share, by notification (the project chat is shared, so no money goes there for them).
  if (price) {
    try {
      const due = plan?.nextDueInstallment || null;
      const clientText = endSentence(
        `The project price changed from ${formatRupees(price.from ?? 0)} to ${formatRupees(price.to)} (before GST). Reason: ${input.reason}`
      ) + (due ? ` Your next payment is now ${formatRupees(due.amount)} + GST.` : "");
      const chatProject = {
        ...saved,
        proposals: asArray(saved.proposals).filter((proposal) => ["ACCEPTED", "REPLACED"].includes(upperText(proposal?.status))),
      };
      const { conversation } = await postPmProjectChatMessage({
        project: chatProject,
        actorId: actor.id,
        content: `[SCOPE:CLIENT] ${clientText}`,
      });
      if (project.ownerId && String(project.ownerId) !== actor.id) {
        await deps
          .sendNotificationToUser(project.ownerId, {
            type: "chat",
            audience: "client",
            title: "Project price updated",
            message: `Project Manager: ${clientText}`.slice(0, 300),
            data: { projectId: project.id, conversationId: conversation.id },
          })
          .catch(() => null);
      }
      const expertId = normalizeText(price.hired?.freelancerId);
      if (expertId && expertShare && expertShare.from !== expertShare.to && expertShare.to !== null) {
        await deps
          .sendNotificationToUser(expertId, {
            type: "project_update",
            audience: "freelancer",
            title: "Your pay for this project changed",
            message: `Your total pay for "${saved.title}" is now ${formatRupees(expertShare.to)} (it was ${formatRupees(expertShare.from ?? 0)}).`,
            data: { projectId: project.id },
          })
          .catch(() => null);
      }
    } catch (error) {
      console.warn("[PM] The price changed, but the client or the expert could not be told:", error?.message || error);
    }
  }

  res.json({
    data: presentEditedProject(saved, plan),
    changes,
    paymentPlan: presentPaymentPlanForPm(plan),
    cancelledLinks,
    expertShare,
    message: editResponseMessage({ saved: true, changes, price, cancelledLinks }),
  });
});

// ================================================================== CSV exports
// GET /api/pm/reports/export?type=projects|payments|meetings&from=&to=
// The caller's own projects (managerId), for an ADMIN too. UTF-8 with a BOM (Excel shows ₹), at most
// 5,000 rows, no phone numbers or emails. from / to: "YYYY-MM-DD" (India days) or an ISO time.
// projects and payments: projects with activity in the range (made on or before `to`, last change on or
// after `from`); meetings: meetings on days in the range.

const EXPORT_TYPES = Object.freeze(["projects", "payments", "meetings"]);
const MAX_EXPORT_ROWS = 5000;
const CSV_FORMULA_START = /^(?:[\t\r]|\s*[=+\-@])/;

/** One CSV cell. Quotes, commas and line breaks are quoted; text Excel would run as a formula gets a leading '. */
export const toCsvCell = (value) => {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (CSV_FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** The whole file: BOM, header, rows, CRLF line ends. */
export const toCsv = (header, rows) =>
  `\uFEFF${[header, ...rows].map((row) => row.map(toCsvCell).join(",")).join("\r\n")}\r\n`;

const pad2 = (value) => String(value).padStart(2, "0");
const validDateOrNull = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};
const istDayText = (value) => {
  const date = validDateOrNull(value);
  return date ? istDateKey(date) : "";
};
const istTimeText = (value) => {
  const date = validDateOrNull(value);
  if (!date) return "";
  const { hour, minute } = istParts(date);
  return `${pad2(hour)}:${pad2(minute)}`;
};
const istDateTimeText = (value) => {
  const day = istDayText(value);
  return day ? `${day} ${istTimeText(value)}` : "";
};

const parseExportBoundary = (value, label, { endOfDay: isEnd = false } = {}) => {
  const text = normalizeText(Array.isArray(value) ? value[0] : value);
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const start = atIst(text, 0);
    if (Number.isNaN(start.getTime()) || istDateKey(start) !== text) {
      throw new AppError(`${label} must be a date like 2027-01-05.`, 400);
    }
    return isEnd ? new Date(start.getTime() + DAY_MS - 1) : start;
  }
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) throw new AppError(`${label} must be a date like 2027-01-05.`, 400);
  return date;
};

const PROJECT_STATUS_LABELS = Object.freeze({
  DRAFT: "Proposal",
  OPEN: "Open",
  AWAITING_PAYMENT: "Waiting for the first payment",
  IN_PROGRESS: "In progress",
  PAUSED: "Paused",
  COMPLETED: "Completed",
});
const INSTALLMENT_STATUS_LABELS = Object.freeze({ PAID: "Paid", DUE: "Due now", UPCOMING: "Later" });
const MEETING_STATUS_LABELS = Object.freeze({
  PENDING: "Waiting",
  APPROVED: "Confirmed",
  REJECTED: "Declined",
  CANCELLED: "Cancelled",
});

const EXPORT_PROJECT_SELECT = Object.freeze({
  id: true,
  title: true,
  status: true,
  budget: true,
  spent: true,
  budgetSummary: true,
  proposalJson: true,
  paymentPlanVersion: true,
  paymentPlan: true,
  customSop: true,
  verifiedTasks: true,
  createdAt: true,
  updatedAt: true,
  owner: { select: { fullName: true } },
  proposals: {
    where: { status: "ACCEPTED" },
    select: { id: true, status: true, amount: true, coverLetter: true, freelancerId: true, freelancer: { select: { fullName: true } } },
  },
});

const loadExportProjects = (db, { managerId, from, to }) =>
  db.project.findMany({
    where: {
      managerId,
      deletedAt: null, // round 4 (D)
      ...(to ? { createdAt: { lte: to } } : {}),
      ...(from ? { updatedAt: { gte: from } } : {}),
    },
    select: EXPORT_PROJECT_SELECT,
    orderBy: { updatedAt: "desc" },
    take: MAX_EXPORT_ROWS + 1,
  });

const nextPaymentText = (plan) => {
  const next = plan?.nextDueInstallment || plan?.nextUnpaidInstallment || null;
  if (!next) return "";
  return `${next.label}: ${formatRupees(next.amount)} + GST (${plan?.nextDueInstallment ? "due now" : "later"})`;
};

/**
 * When each paid part was paid, where the app recorded it: paid AI PM payment links, "paid without
 * Razorpay" audit entries and the expert's "Client Payment Completed" notice of a website payment.
 * Map "<projectId>:<sequence>" → Date (the latest). Missing sources are skipped.
 */
const collectInstallmentPaidDates = async (db, projects) => {
  const dates = new Map();
  const ids = projects.map((project) => project.id);
  if (!ids.length) return dates;
  const idSet = new Set(ids.map(String));
  const remember = (projectId, sequence, at) => {
    const date = validDateOrNull(at);
    const number = Number(sequence);
    if (!date || !Number.isInteger(number) || !idSet.has(String(projectId))) return;
    const key = `${projectId}:${number}`;
    const previous = dates.get(key);
    if (!previous || date > previous) dates.set(key, date);
  };
  const expertIds = Array.from(
    new Set(projects.flatMap((project) => asArray(project.proposals).map((proposal) => normalizeText(proposal?.freelancerId))).filter(Boolean))
  );

  const sources = [
    typeof db.projectPaymentLink?.findMany === "function"
      ? db.projectPaymentLink
          .findMany({ where: { projectId: { in: ids }, status: "PAID" }, select: { projectId: true, installment: true, paidAt: true } })
          .then((rows) => asArray(rows).forEach((row) => remember(row.projectId, row.installment, row.paidAt)))
      : null,
    typeof db.engagementAdminAuditLog?.findMany === "function"
      ? db.engagementAdminAuditLog
          .findMany({
            where: { entityType: "PROJECT", entityId: { in: ids }, action: "PROJECT_PAYMENT_MARKED_RECEIVED" },
            select: { entityId: true, newValue: true, createdAt: true },
          })
          .then((rows) => asArray(rows).forEach((row) => remember(row.entityId, asObject(row.newValue).installmentSequence, row.createdAt)))
      : null,
    expertIds.length && typeof db.notification?.findMany === "function"
      ? db.notification
          .findMany({
            where: { userId: { in: expertIds }, type: "payment" },
            select: { data: true, createdAt: true },
            orderBy: { createdAt: "desc" },
            take: 20000,
          })
          .then((rows) =>
            asArray(rows).forEach((row) => {
              const data = asObject(row.data);
              if (data.installmentSequence !== undefined) remember(data.projectId, data.installmentSequence, row.createdAt);
            })
          )
      : null,
  ].filter(Boolean);
  await Promise.all(sources.map((source) => source.catch(() => null)));
  return dates;
};

const buildProjectsExport = async (db, scope) => {
  const projects = await loadExportProjects(db, scope);
  const truncated = projects.length > MAX_EXPORT_ROWS;
  const rows = projects.slice(0, MAX_EXPORT_ROWS).map((project) => {
    const plan = safePaymentPlan(project);
    const hired = findHiredProposal(project);
    const price = plan?.totalAmount ?? wholeRupees(project.budget);
    const paid = plan?.paidAmount ?? Math.min(wholeRupees(project.spent), price);
    return [
      project.title,
      PROJECT_STATUS_LABELS[upperText(project.status)] || normalizeText(project.status),
      project.owner?.fullName || "",
      hired?.freelancer?.fullName || "",
      price,
      paid,
      plan?.remainingAmount ?? Math.max(0, price - paid),
      nextPaymentText(plan),
      istDayText(project.createdAt),
      istDateTimeText(project.updatedAt),
    ];
  });
  return {
    header: ["Project", "Status", "Client", "Expert", "Price (before GST)", "Paid", "Still to pay", "Next payment due", "Started", "Last activity"],
    rows,
    truncated,
  };
};

const buildPaymentsExport = async (db, scope) => {
  const projects = (await loadExportProjects(db, scope)).slice(0, MAX_EXPORT_ROWS);
  const paidDates = await collectInstallmentPaidDates(db, projects);
  const rows = [];
  let truncated = false;
  for (const project of projects) {
    const plan = safePaymentPlan(project);
    for (const installment of asArray(plan?.installments)) {
      if (rows.length >= MAX_EXPORT_ROWS) {
        truncated = true;
        break;
      }
      const paidOn = installment.isPaid ? paidDates.get(`${project.id}:${Number(installment.sequence)}`) : null;
      rows.push([
        project.title,
        installment.label,
        installment.percentage,
        installment.amount,
        installment.gstAmount,
        installment.totalWithGst,
        INSTALLMENT_STATUS_LABELS[installment.status] || installment.status,
        paidOn ? istDayText(paidOn) : "",
      ]);
    }
    if (truncated) break;
  }
  return {
    header: ["Project", "Installment", "Percent", "Amount", "GST", "Total", "Status", "Paid on"],
    rows,
    truncated,
  };
};

const buildMeetingsExport = async (db, { managerId, from, to }) => {
  const day = (value) => new Date(`${istDateKey(value)}T00:00:00.000Z`); // how Appointment.date is stored
  const dateFilter = from || to ? { date: { ...(from ? { gte: day(from) } : {}), ...(to ? { lte: day(to) } : {}) } } : {};
  const meetings = await db.appointment.findMany({
    where: { managerId, ...dateFilter },
    select: {
      id: true,
      title: true,
      description: true,
      date: true,
      startHour: true,
      endHour: true,
      meetingLink: true,
      status: true,
      project: { select: { title: true } },
    },
    orderBy: [{ date: "asc" }, { startHour: "asc" }],
    take: MAX_EXPORT_ROWS + 1,
  });
  const rows = meetings.slice(0, MAX_EXPORT_ROWS).map((meeting) => {
    const { startsAt, endsAt } = getMeetingWindow(meeting);
    const meta = parseDescriptionMeta(meeting.description || "");
    return [
      meeting.title,
      meeting.project?.title || "General",
      istDayText(startsAt),
      istTimeText(startsAt),
      istTimeText(endsAt),
      resolveMeetingPlatformLabel(meta.platform, meta.platformLabel),
      meeting.meetingLink || "",
      MEETING_STATUS_LABELS[upperText(meeting.status)] || normalizeText(meeting.status),
    ];
  });
  return {
    header: ["Title", "Project", "Date (IST)", "Start", "End", "Platform", "Link", "Status"],
    rows,
    truncated: meetings.length > MAX_EXPORT_ROWS,
  };
};

export const exportPmReport = asyncHandler(async (req, res) => {
  const userId = getRequestUserId(req);
  if (!userId) throw new AppError("Authentication required", 401);
  const type = normalizeText(Array.isArray(req.query?.type) ? req.query.type[0] : req.query?.type).toLowerCase() || "projects";
  if (!EXPORT_TYPES.includes(type)) throw new AppError("type must be projects, payments or meetings.", 400);
  const from = parseExportBoundary(req.query?.from, "from");
  const to = parseExportBoundary(req.query?.to, "to", { endOfDay: true });
  if (from && to && from > to) throw new AppError("from must be on or before to.", 400);

  const db = deps.prisma;
  const scope = { managerId: String(userId), from, to };
  const build = { projects: buildProjectsExport, payments: buildPaymentsExport, meetings: buildMeetingsExport }[type];
  const { header, rows, truncated } = await build(db, scope);

  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="catalance-${type}-${istDateKey(deps.now())}.csv"`);
  res.setHeader("Cache-Control", "private, no-store");
  if (truncated) res.setHeader("X-Export-Truncated", "true");
  res.status(200).send(toCsv(header, rows));
});
