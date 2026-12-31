import jwt from "jsonwebtoken";
import crypto from "crypto";
import { Prisma, prisma } from "../../lib/prisma.js";
import { AppError } from "../../utils/app-error.js";
import { extractBioText } from "../../utils/bio-utils.js";
import {
  normalizeSkills,
  extractSkillsFromProfileDetails
} from "../../utils/skill-utils.js";
import { env } from "../../config/env.js";
import { ensureResendClient } from "../../lib/resend.js";
import { sendEmail } from "../../lib/email-service.js";
import { sendWhatsappOtp } from "../../lib/whatsapp.js";
import {
  claimOtpSuccess,
  createOtpLockedError,
  getOtpLockState,
  verifyOtpWithLock
} from "../../lib/otp-attempt-lock.js";
import { hashPassword, verifyPassword, verifyLegacyPassword } from "./password.utils.js";
import {
  generatePasswordResetEmail,
  generatePasswordResetTextEmail
} from "../../lib/email-templates/password-reset.template.js";
import { syncFreelancerProfileDetailsProjection } from "./freelancer-profile-details.service.js";
import {
  buildFreelancerProfileDetailsObject,
  mergeFreelancerProfileDetailsWithMarketplace
} from "./freelancer-profile-details.mapper.js";
import { FREELANCER_PROFILE_WITH_PROFILE_DETAILS_SELECT } from "./freelancer-profile.select.js";
import { normalizeUsernameCandidate } from "./user.schema.js";
import {
  buildCanonicalProfileDetails,
  buildFreelancerSkillRows,
  buildPrimaryServiceSnapshot,
} from "./freelancer-service-details.js";

const OTP_TTL_MINUTES = 15;
const OTP_EMAIL_RETRY_ATTEMPTS = 2;
const PASSWORD_RESET_EMAIL_RETRY_ATTEMPTS = 2;
const WHATSAPP_OTP_GENERIC_MESSAGE =
  "If this phone number can receive WhatsApp messages, an OTP has been sent.";
const WHATSAPP_OTP_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour window
const WHATSAPP_OTP_MAX_REQUESTS_PER_WINDOW = 5;
const WHATSAPP_OTP_MAX_VERIFY_ATTEMPTS_PER_WINDOW = 8;
const PHONE_ONLY_EMAIL_DOMAIN = "phone.catalance.local";
const EMAIL_SIGNIN_DEFAULT_ROLE = "CLIENT";
const UPDATE_USER_PROFILE_TRANSACTION_MAX_WAIT_MS = 10_000;
const UPDATE_USER_PROFILE_TRANSACTION_TIMEOUT_MS = 20_000;
const whatsappOtpRequestAttempts = new Map();
const whatsappOtpVerifyAttempts = new Map();
const marketplaceSupportsServiceDetails = (() => {
  try {
    const models = Prisma?.dmmf?.datamodel?.models || [];
    const marketplaceModel = models.find((model) => model.name === "Marketplace");
    return Boolean(
      marketplaceModel?.fields?.some((field) => field?.name === "serviceDetails")
    );
  } catch {
    return false;
  }
})();
const marketplaceSupportsServiceKey = (() => {
  try {
    const models = Prisma?.dmmf?.datamodel?.models || [];
    const marketplaceModel = models.find((model) => model.name === "Marketplace");
    return Boolean(
      marketplaceModel?.fields?.some((field) => field?.name === "serviceKey")
    );
  } catch {
    return false;
  }
})();
const supportsFreelancerProfileModel = (() => {
  try {
    const models = Prisma?.dmmf?.datamodel?.models || [];
    return models.some((model) => model?.name === "FreelancerProfile");
  } catch {
    return false;
  }
})();
const USER_SAFE_SCALAR_SELECT = Object.freeze({
  id: true,
  email: true,
  fullName: true,
  phoneNumber: true,
  passwordHash: true,
  role: true,
  roles: true,
  status: true,
  resetPasswordToken: true,
  resetPasswordExpires: true,
  fcmToken: true,
  otpCode: true,
  otpExpires: true,
  onboardingComplete: true,
  isVerified: true,
  suspendedAt: true,
  phone: true,
  avatar: true,
  createdAt: true,
  updatedAt: true
});

const withFreelancerProfileDetailsSelection = (selection = true) => {
  if (selection === true) {
    return {
      select: {
        ...FREELANCER_PROFILE_WITH_PROFILE_DETAILS_SELECT
      }
    };
  }

  if (!selection || typeof selection !== "object") {
    return selection;
  }

  if (selection.select && typeof selection.select === "object") {
    return {
      ...selection,
      select: {
        ...FREELANCER_PROFILE_WITH_PROFILE_DETAILS_SELECT,
        ...selection.select
      }
    };
  }

  if (selection.include && typeof selection.include === "object") {
    const { include, ...restSelection } = selection;

    return {
      ...restSelection,
      select: {
        ...FREELANCER_PROFILE_WITH_PROFILE_DETAILS_SELECT,
        ...include
      }
    };
  }

  return {
    ...selection,
    select: {
      ...FREELANCER_PROFILE_WITH_PROFILE_DETAILS_SELECT
    }
  };
};

const withFreelancerProfileInclude = (query = {}) => {
  if (!supportsFreelancerProfileModel) return query;
  if (query?.select) {
    if (Object.prototype.hasOwnProperty.call(query.select, "freelancerProfile")) {
      return {
        ...query,
        select: {
          ...query.select,
          freelancerProfile: withFreelancerProfileDetailsSelection(
            query.select.freelancerProfile
          )
        }
      };
    }

    return {
      ...query,
      select: {
        ...query.select,
        freelancerProfile: withFreelancerProfileDetailsSelection(true)
      }
    };
  }

  const include = query?.include && typeof query.include === "object" ? query.include : {};
  const rest = { ...query };
  delete rest.include;

  return {
    ...rest,
    select: {
      ...USER_SAFE_SCALAR_SELECT,
      ...include,
      freelancerProfile:
        withFreelancerProfileDetailsSelection(
          include.freelancerProfile === undefined ? true : include.freelancerProfile
        )
    }
  };
};

const FREELANCER_PROFILE_FIELD_KEYS = new Set([
  "professionalBio",
  "companyName",
  "openToWork",
  "rating",
  "reviewCount",
  "experienceYears",
  "workExperience",
  "services",
  "resume",
  "serviceTitle",
  "serviceCategory",
  "serviceExperience",
  "serviceDescription",
  "deliveryTimeline",
  "startingPrice",
  "serviceKeywords",
  "serviceMedia",
  "acceptInProgressProjects",
  "socialMediaLinks",
  "coverImage"
]);

const pickFreelancerProfileUpdates = (updates = {}) =>
  Object.entries(updates).reduce((acc, [key, value]) => {
    if (FREELANCER_PROFILE_FIELD_KEYS.has(key)) {
      acc[key] = value;
    }
    return acc;
  }, {});

const resolveFreelancerProfileDetails = (user = null) => {
  if (!user || typeof user !== "object") return {};

  const relatedProfileDetails = buildFreelancerProfileDetailsObject(
    user?.freelancerProfile || user?.freelancerProfileDetails
  );
  if (Object.keys(relatedProfileDetails).length) {
    return mergeFreelancerProfileDetailsWithMarketplace(
      relatedProfileDetails,
      user?.marketplace
    );
  }

  const legacyProfileDetails = user?.profileDetails;
  if (
    legacyProfileDetails &&
    typeof legacyProfileDetails === "object" &&
    !Array.isArray(legacyProfileDetails)
  ) {
    return mergeFreelancerProfileDetailsWithMarketplace(
      legacyProfileDetails,
      user?.marketplace
    );
  }

  return mergeFreelancerProfileDetailsWithMarketplace({}, user?.marketplace);
};

const resolveFreelancerProfileRecord = (user = null) => {
  if (!user || typeof user !== "object") {
    return {
      services: [],
      workExperience: [],
      reviewCount: 0,
      rating: 0,
      experienceYears: 0,
      openToWork: true,
      serviceTitle: null,
      serviceCategory: null,
      serviceExperience: null,
      serviceDescription: null,
      deliveryTimeline: null,
      startingPrice: null,
      serviceKeywords: [],
      serviceMedia: [],
      profileDetails: {}
    };
  }

  const relation =
    user.freelancerProfile && typeof user.freelancerProfile === "object"
      ? user.freelancerProfile
      : {};
  const read = (key) =>
    relation[key] !== undefined ? relation[key] : user[key];

  const services = Array.isArray(read("services")) ? read("services") : [];
  const workExperienceRaw = read("workExperience");
  const workExperience = Array.isArray(workExperienceRaw) ? workExperienceRaw : [];
  const reviewCountRaw = read("reviewCount");
  const experienceYearsRaw = read("experienceYears");

  return {
    professionalBio: read("professionalBio") ?? null,
    companyName: read("companyName") ?? null,
    openToWork:
      typeof read("openToWork") === "boolean"
        ? read("openToWork")
        : true,
    customProjectLimit: read("customProjectLimit") ?? null,
    isVerified: read("isVerified") ?? false,
    rating: read("rating") ?? 0,
    reviewCount: Number.isFinite(Number(reviewCountRaw)) ? Number(reviewCountRaw) : 0,
    experienceYears: Number.isFinite(Number(experienceYearsRaw))
      ? Number(experienceYearsRaw)
      : 0,
    workExperience,
    services,
    resume: read("resume") ?? null,
    serviceTitle: read("serviceTitle") ?? null,
    serviceCategory: read("serviceCategory") ?? null,
    serviceExperience: read("serviceExperience") ?? null,
    serviceDescription: read("serviceDescription") ?? null,
    deliveryTimeline: read("deliveryTimeline") ?? null,
    startingPrice: read("startingPrice") ?? null,
    serviceKeywords: Array.isArray(read("serviceKeywords"))
      ? normalizeStringList(read("serviceKeywords"), { max: 5 })
      : [],
    serviceMedia: normalizeServiceMedia(read("serviceMedia"), { max: 3 }),
    profileDetails: resolveFreelancerProfileDetails(user)
  };
};

const upsertFreelancerProfile = async ({ tx = prisma, userId, updates = {} }) => {
  if (!supportsFreelancerProfileModel || !userId) return;

  const profileUpdates = pickFreelancerProfileUpdates(updates);
  if (!Object.keys(profileUpdates).length) return;

  try {
    await tx.freelancerProfile.upsert({
      where: { userId },
      update: profileUpdates,
      create: { userId, ...profileUpdates }
    });
  } catch (error) {
    console.warn(
      `[FreelancerProfile] Unable to upsert profile for user ${userId}:`,
      error?.message || error
    );
    throw error;
  }
};

const syncFreelancerProfileDetails = async ({
  tx = prisma,
  userId,
  profileDetails,
  portfolioProjects = [],
  services = []
}) =>
  syncFreelancerProfileDetailsProjection({
    tx,
    userId,
    profileDetails,
    portfolioProjects,
    services
  });

const normalizeRoleValue = (value) =>
  typeof value === "string" ? value.toUpperCase() : null;

const normalizeLoginPhoneDigits = (value) =>
  String(value || "").replace(/\D/g, "");

const normalizePhoneForAccountUniqueness = (value) =>
  normalizeLoginPhoneDigits(value).replace(/^0+/, "");

const buildPhoneOnlyEmail = (normalizedPhone) =>
  `phone-${normalizeLoginPhoneDigits(normalizedPhone)}@${PHONE_ONLY_EMAIL_DOMAIN}`;

const isPhoneOnlyEmail = (value = "") =>
  String(value || "").toLowerCase().endsWith(`@${PHONE_ONLY_EMAIL_DOMAIN}`);

const buildEmailSigninFullName = (email = "") => {
  const localPart = String(email || "").split("@")[0] || "";
  const readableName = localPart
    .replace(/[._+-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!readableName) {
    return "Catalance User";
  }

  return readableName
    .split(" ")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
    .slice(0, 120);
};

const requiresEmailAccountOnboarding = (user = null) => {
  if (!user) return false;

  const primaryRole = normalizeRoleValue(user.role);
  const roles = Array.isArray(user.roles)
    ? user.roles.map((entry) => normalizeRoleValue(entry)).filter(Boolean)
    : [];
  const hasPrivilegedRole =
    ["ADMIN", "PROJECT_MANAGER"].includes(primaryRole) ||
    roles.some((entry) => ["ADMIN", "PROJECT_MANAGER"].includes(entry));

  if (hasPrivilegedRole) {
    return false;
  }

  const fullName = String(user.fullName || "").trim();
  const phoneDigits = normalizeLoginPhoneDigits(user.phoneNumber || user.phone);

  return !fullName || phoneDigits.length < 6;
};

const scorePhoneLoginCandidate = ({
  candidateDigits = "",
  phoneDigits = "",
  localDigits = "",
}) => {
  if (!candidateDigits || !phoneDigits) return -1;
  if (candidateDigits === phoneDigits) return 400;
  if (localDigits && candidateDigits === localDigits) return 350;
  if (candidateDigits.endsWith(phoneDigits)) return 300;
  if (phoneDigits.endsWith(candidateDigits)) return 250;
  if (localDigits && candidateDigits.endsWith(localDigits)) return 200;
  if (localDigits && localDigits.endsWith(candidateDigits)) return 150;
  if (candidateDigits.includes(phoneDigits)) return 100;
  if (phoneDigits.includes(candidateDigits)) return 50;
  return -1;
};

const findUserByLoginPhone = async (identifier) => {
  const phoneDigits = normalizeLoginPhoneDigits(identifier);
  if (!phoneDigits) return null;
  const localDigits = phoneDigits.length > 10 ? phoneDigits.slice(-10) : phoneDigits;
  const lookupDigits = Array.from(
    new Set([
      phoneDigits,
      phoneDigits.length > 10 ? phoneDigits.slice(-10) : ""
    ].filter(Boolean))
  );

  const candidates = await prisma.user.findMany(
    withFreelancerProfileInclude({
      where: {
        OR: lookupDigits.flatMap((digits) => [
          { phoneNumber: { contains: digits } },
          { phone: { contains: digits } }
        ])
      }
    })
  );

  const rankedCandidates = candidates
    .map((candidate) => {
      const candidateDigits = normalizeLoginPhoneDigits(
        candidate?.phoneNumber || candidate?.phone || ""
      );
      const score = scorePhoneLoginCandidate({
        candidateDigits,
        phoneDigits,
        localDigits,
      });
      return {
        candidate,
        candidateDigits,
        score,
      };
    })
    .filter((entry) => entry.score >= 0)
    .sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score;
      if (Number(Boolean(right.candidate?.isVerified)) !== Number(Boolean(left.candidate?.isVerified))) {
        return Number(Boolean(right.candidate?.isVerified)) - Number(Boolean(left.candidate?.isVerified));
      }
      const rightUpdatedAt = new Date(
        right.candidate?.updatedAt || right.candidate?.createdAt || 0
      ).getTime();
      const leftUpdatedAt = new Date(
        left.candidate?.updatedAt || left.candidate?.createdAt || 0
      ).getTime();
      return rightUpdatedAt - leftUpdatedAt;
    });

  if (process.env.NODE_ENV !== "production") {
    console.info("[Auth][Phone Lookup]", {
      identifier,
      phoneDigits,
      localDigits,
      candidateCount: rankedCandidates.length,
      candidates: rankedCandidates.map(({ candidate, candidateDigits, score }) => ({
        id: candidate?.id || null,
        phoneDigits: candidateDigits || null,
        score,
        isVerified: Boolean(candidate?.isVerified),
        role: candidate?.role || null,
      })),
      selectedUserId: rankedCandidates[0]?.candidate?.id || null,
    });
  }

  return rankedCandidates[0]?.candidate || null;
};

const getWhatsappOtpTtlMinutes = () => {
  const configuredTtl = Number(env.WHATSAPP_OTP_TTL_MINUTES);
  return Number.isFinite(configuredTtl) && configuredTtl > 0
    ? Math.min(Math.round(configuredTtl), 60)
    : OTP_TTL_MINUTES;
};

const normalizeWhatsappPhone = ({ countryCode, phoneNumber }) => {
  const countryDigits = normalizeLoginPhoneDigits(countryCode);
  const phoneDigits = normalizeLoginPhoneDigits(phoneNumber).replace(/^0+/, "");

  if (!countryDigits) {
    throw new AppError("Country code is required", 400);
  }

  if (phoneDigits.length < 6) {
    throw new AppError("Enter a valid phone number to continue.", 400);
  }

  const normalizedPhone = phoneDigits.startsWith(countryDigits)
    ? phoneDigits
    : `${countryDigits}${phoneDigits}`;

  if (normalizedPhone.length < 8 || normalizedPhone.length > 15) {
    throw new AppError("Enter a valid phone number to continue.", 400);
  }

  return normalizedPhone;
};

const consumeOtpRateLimit = ({ store, key, maxAttempts, message, enforceCooldown = true }) => {
  const now = Date.now();
  const attempts = (store.get(key) || []).filter(
    (timestamp) => now - timestamp < WHATSAPP_OTP_RATE_LIMIT_WINDOW_MS
  );

  if (attempts.length >= maxAttempts) {
    throw new AppError(message, 429);
  }

  if (enforceCooldown) {
    const lastAttempt = attempts[attempts.length - 1];
    // Use 58 seconds to provide a 2-second grace period for network latency and clock drift
    if (lastAttempt && now - lastAttempt < 58 * 1000) {
      throw new AppError("Please wait 1 minute before requesting another OTP.", 429);
    }
  }

  attempts.push(now);
  store.set(key, attempts);
};

const buildWhatsappOtpRateLimitKey = ({ phone, requestIp }) =>
  `${phone}:${String(requestIp || "unknown").trim() || "unknown"}`;

// Refuse to issue a new OTP while the account is locked after 5 wrong codes
// (otherwise requesting a fresh code would bypass the lock).
const assertOtpNotLocked = (user) => {
  if (!user) return;
  const lockState = getOtpLockState(user);
  if (lockState.locked) {
    throw createOtpLockedError(AppError, lockState);
  }
};

// Verify a submitted OTP with DB-persisted failed-attempt counting.
// 5 wrong tries invalidate the code and lock verification for 15 minutes (429).
const consumeOtpAttemptOrThrow = async ({
  user,
  otp,
  invalidError,
  missingError = invalidError,
  expiredError = invalidError
}) => {
  const result = await verifyOtpWithLock({
    userDelegate: prisma.user,
    user,
    submittedOtp: otp
  });

  if (result.status === "valid") {
    const claimed = await claimOtpSuccess({ userDelegate: prisma.user, user });
    if (claimed) return;

    const fresh = await prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, otpCode: true, otpExpires: true }
    });
    const lockState = getOtpLockState(fresh || {});
    if (lockState.locked) throw createOtpLockedError(AppError, lockState);
    throw invalidError;
  }

  if (result.status === "locked") throw createOtpLockedError(AppError, result);
  if (result.status === "missing") throw missingError;
  if (result.status === "expired") throw expiredError;

  throw new AppError(invalidError.message, invalidError.statusCode, {
    code: "OTP_INVALID",
    remainingAttempts: result.remainingAttempts
  });
};

const maskLoginPhone = (value = "") => {
  const digits = String(value || "").replace(/\D/g, "");
  return digits ? `***${digits.slice(-4)}` : "unknown";
};

const maskLoginIdentifier = (value = "") => {
  const normalized = String(value || "").trim();
  if (!normalized) return "unknown";
  if (!normalized.includes("@")) return maskLoginPhone(normalized);

  const [localPart, domainPart = ""] = normalized.split("@");
  const visibleLocal =
    localPart.length <= 2
      ? `${localPart.slice(0, 1)}*`
      : `${localPart.slice(0, 2)}***`;

  return `${visibleLocal}@${domainPart}`;
};

const createOrUpdatePhoneOnlyUser = async ({ normalizedPhone, role, otpCode, otpExpires }) => {
  const normalizedRole = normalizeRoleValue(role) || "CLIENT";
  const syntheticEmail = buildPhoneOnlyEmail(normalizedPhone);
  const existingUser = await prisma.user.findUnique(
    withFreelancerProfileInclude({
      where: { email: syntheticEmail }
    })
  );

  if (existingUser) {
    return prisma.user.update(
      withFreelancerProfileInclude({
        where: { id: existingUser.id },
        data: {
          phoneNumber: normalizedPhone,
          phone: normalizedPhone,
          role: normalizeRoleValue(existingUser.role) || normalizedRole,
          roles: Array.from(
            new Set([
              ...(Array.isArray(existingUser.roles)
                ? existingUser.roles.map((entry) => normalizeRoleValue(entry)).filter(Boolean)
                : []),
              normalizedRole
            ])
          ),
          otpCode,
          otpExpires,
          isVerified: false
        }
      })
    );
  }

  const randomPassword = crypto.randomBytes(24).toString("hex");

  return prisma.user.create(
    withFreelancerProfileInclude({
      data: {
        email: syntheticEmail,
        fullName: "WhatsApp User",
        passwordHash: await hashUserPassword(randomPassword),
        phoneNumber: normalizedPhone,
        phone: normalizedPhone,
        role: normalizedRole,
        roles: [normalizedRole],
        status: normalizedRole === "FREELANCER" ? "PENDING_APPROVAL" : "ACTIVE",
        onboardingComplete: false,
        isVerified: false,
        otpCode,
        otpExpires
      }
    })
  );
};

const resolveActiveUserRole = (user, role) => {
  const requestedRole = normalizeRoleValue(role);
  const roles = Array.isArray(user?.roles)
    ? user.roles.map((entry) => normalizeRoleValue(entry)).filter(Boolean)
    : [];

  return requestedRole && roles.includes(requestedRole)
    ? requestedRole
    : normalizeRoleValue(user?.role) || "FREELANCER";
};

const hasRole = (user, role) => {
  const targetRole = normalizeRoleValue(role);
  if (!targetRole) return false;

  const primaryRole = normalizeRoleValue(user?.role);
  if (primaryRole === targetRole) return true;

  const roles = Array.isArray(user?.roles)
    ? user.roles.map((entry) => normalizeRoleValue(entry)).filter(Boolean)
    : [];

  return roles.includes(targetRole);
};

const normalizeOnboardingRoleValue = (value) => {
  const normalizedRole = normalizeRoleValue(value);
  return normalizedRole === "CLIENT" || normalizedRole === "FREELANCER"
    ? normalizedRole
    : null;
};

const normalizeGoogleAuthMode = (value) => {
  const normalized = typeof value === "string" ? value.toLowerCase().trim() : "";
  return normalized === "signup" ? "signup" : "login";
};

const parseBooleanFilter = (value) => {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return undefined;

  const normalized = value.trim().toLowerCase();
  if (["true", "1", "yes"].includes(normalized)) return true;
  if (["false", "0", "no"].includes(normalized)) return false;

  return undefined;
};

const normalizeSkillTokenForFilter = (value = "") =>
  String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9#+.]/g, "");

const collectStringValuesForFilter = (value) => {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) {
    return value.flatMap((entry) => collectStringValuesForFilter(entry));
  }
  if (typeof value === "object") {
    return Object.values(value).flatMap((entry) => collectStringValuesForFilter(entry));
  }
  if (typeof value === "string" || typeof value === "number") {
    return [String(value)];
  }
  return [];
};

const splitSkillValuesForFilter = (value = "") =>
  String(value || "")
    .split(/,|\/|\||\+|;|&|\band\b/gi)
    .map((entry) => entry.trim())
    .filter(Boolean);

const parseRequiredSkillFilter = (value) => {
  const tokens = new Set();

  collectStringValuesForFilter(value).forEach((entry) => {
    splitSkillValuesForFilter(entry).forEach((part) => {
      const normalized = normalizeSkillTokenForFilter(part);
      if (normalized) tokens.add(normalized);
    });
  });

  return Array.from(tokens);
};

const collectFreelancerSkillTokensForFilter = (freelancer = {}) => {
  const tokenSet = new Set();
  const profile = resolveFreelancerProfileRecord(freelancer);
  const candidates = collectStringValuesForFilter([
    freelancer?.skills,
    freelancer?.services,
    freelancer?.profileDetails,
    freelancer?.freelancerProjects,
    freelancer?.freelancerProfile,
    profile?.skills,
    profile?.services,
    profile?.profileDetails,
    profile?.portfolioProjects,
    profile?.workExperience
  ]);

  candidates.forEach((entry) => {
    splitSkillValuesForFilter(entry).forEach((part) => {
      const normalized = normalizeSkillTokenForFilter(part);
      if (normalized) tokenSet.add(normalized);
    });
  });

  return tokenSet;
};

const freelancerMatchesRequiredSkills = (requiredSkillTokens = [], freelancer = {}) => {
  if (!requiredSkillTokens.length) return true;

  const freelancerSkillTokens = collectFreelancerSkillTokensForFilter(freelancer);
  if (!freelancerSkillTokens.size) return false;

  for (const requiredSkill of requiredSkillTokens) {
    if (freelancerSkillTokens.has(requiredSkill)) return true;

    for (const freelancerSkill of freelancerSkillTokens) {
      if (!freelancerSkill || !requiredSkill) continue;
      if (freelancerSkill.length < 3 || requiredSkill.length < 3) continue;
      if (
        freelancerSkill.includes(requiredSkill) ||
        requiredSkill.includes(freelancerSkill)
      ) {
        return true;
      }
    }
  }

  return false;
};

const normalizeProjectLink = (value = "") => {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  return `https://${raw}`;
};

const normalizePortfolioProjects = (projects) => {
  if (!Array.isArray(projects)) return [];

  const projectMap = new Map();

  projects.forEach((entry, index) => {
    const project =
      entry && typeof entry === "object" ? entry : { title: String(entry || "") };
    const title = String(project.title || "").trim();
    const link = normalizeProjectLink(project.link || project.projectLink || project.url || "");
    const readme = normalizeProjectLink(
      project.readme || project.readmeUrl || project.readmeLink || ""
    );
    const image = extractAvatarUrl(
      project.image ||
      project.coverImage ||
      project.fileUrl ||
      project?.file?.url ||
      ""
    );

    if (!title && !link && !readme) return;

    const dedupKey = title
      ? `title:${title.toLowerCase()}`
      : link
        ? `link:${link.toLowerCase()}`
      : readme
        ? `readme:${readme.toLowerCase()}`
      : `index:${index}`;
    if (projectMap.has(dedupKey)) return;

    projectMap.set(dedupKey, {
      ...project,
      title: title || "Project",
      link,
      projectLink: link,
      readme,
      image
    });
  });

  return Array.from(projectMap.values()).slice(0, 24);
};

const normalizePortfolioProjectServiceKeys = (value = []) =>
  Array.from(
    new Set(
      (Array.isArray(value) ? value : [value])
        .map((entry) => String(entry || "").trim())
        .filter(Boolean)
    )
  );

const normalizePortfolioProjectCaseStudy = (
  project = {},
  { serviceKey = "", fallbackId = "" } = {}
) => {
  const source = isPlainObject(project) ? project : {};
  const serviceKeys = normalizePortfolioProjectServiceKeys([
    ...(Array.isArray(source.serviceKeys) ? source.serviceKeys : []),
    source.serviceKey,
    serviceKey
  ]);
  const projectLink = normalizeProjectLink(
    source.projectLink || source.link || source.url || ""
  );
  const image = extractAvatarUrl(
    source.image ||
      source.coverImage ||
      source.fileUrl ||
      source?.file?.url ||
      ""
  );

  return {
    ...cloneJsonValue(source),
    id: String(source.id || source.caseStudyId || fallbackId || "").trim() || null,
    title: String(source.title || source.projectTitle || "").trim(),
    description: String(source.description || source.summary || source.goal || "").trim(),
    projectLink,
    link: projectLink,
    projectFile: source.projectFile ?? source.file ?? null,
    image,
    role: String(source.role || "").trim(),
    timeline: String(source.timeline || "").trim(),
    budget: String(source.budget || "").trim(),
    pricingUnit: String(source.pricingUnit || "").trim(),
    pricingQuantity: source.pricingQuantity || null,
    niche: String(source.niche || "").trim(),
    serviceKeys,
    serviceKey: serviceKeys[0] || String(source.serviceKey || serviceKey || "").trim()
  };
};

const mergePortfolioProjectCaseStudies = (
  existingCaseStudies = [],
  nextCaseStudies = [],
  { serviceKey = "" } = {}
) => {
  const caseStudyMap = new Map();

  const upsert = (entry, index) => {
    const normalized = normalizePortfolioProjectCaseStudy(entry, {
      fallbackId: `case-study-${index + 1}`,
      serviceKey
    });
    const dedupKey = normalized.title
      ? `title:${normalized.title.toLowerCase()}`
      : normalized.projectLink
        ? `link:${normalized.projectLink.toLowerCase()}`
        : normalized.id
          ? `id:${normalized.id.toLowerCase()}`
          : "";

    if (!dedupKey) return;

    const current = caseStudyMap.get(dedupKey);
    if (!current) {
      caseStudyMap.set(dedupKey, normalized);
      return;
    }

    const mergedServiceKeys = normalizePortfolioProjectServiceKeys([
      ...(Array.isArray(current.serviceKeys) ? current.serviceKeys : []),
      ...(Array.isArray(normalized.serviceKeys) ? normalized.serviceKeys : []),
      current.serviceKey,
      normalized.serviceKey,
      serviceKey
    ]);

    caseStudyMap.set(dedupKey, {
      ...current,
      ...normalized,
      title: normalized.title || current.title || "Project",
      description: normalized.description || current.description || null,
      projectLink: normalized.projectLink || current.projectLink || current.link || "",
      link: normalized.projectLink || current.link || normalized.link || "",
      projectFile: normalized.projectFile ?? current.projectFile ?? null,
      image: normalized.image || current.image || "",
      role: normalized.role || current.role || null,
      timeline: normalized.timeline || current.timeline || null,
      budget: normalized.budget || current.budget || null,
      pricingUnit: normalized.pricingUnit || current.pricingUnit || null,
      pricingQuantity: normalized.pricingQuantity ?? current.pricingQuantity ?? null,
      niche: normalized.niche || current.niche || null,
      serviceKeys: mergedServiceKeys,
      serviceKey: mergedServiceKeys[0] || current.serviceKey || normalized.serviceKey || serviceKey || ""
    });
  };

  (Array.isArray(existingCaseStudies) ? existingCaseStudies : []).forEach(upsert);
  (Array.isArray(nextCaseStudies) ? nextCaseStudies : []).forEach((entry, index) =>
    upsert(entry, (Array.isArray(existingCaseStudies) ? existingCaseStudies.length : 0) + index)
  );

  return Array.from(caseStudyMap.values());
};

const mergePortfolioProjectsIntoServiceDetails = ({
  profileDetails = {},
  portfolioProjects = []
} = {}) => {
  const nextProfileDetails = cloneJsonValue(
    isPlainObject(profileDetails) ? profileDetails : {}
  );
  const rawServiceDetails = isPlainObject(nextProfileDetails.serviceDetails)
    ? nextProfileDetails.serviceDetails
    : {};
  const nextServiceDetails = cloneJsonValue(rawServiceDetails);
  const serviceKeySet = new Set(
    normalizeStringList(nextProfileDetails.services, { max: 120 })
  );

  (Array.isArray(portfolioProjects) ? portfolioProjects : []).forEach((project, index) => {
    const normalizedProject = normalizePortfolioProjectCaseStudy(project, {
      fallbackId: `case-study-${index + 1}`
    });
    const projectServiceKeys = normalizePortfolioProjectServiceKeys([
      ...(Array.isArray(normalizedProject.serviceKeys)
        ? normalizedProject.serviceKeys
        : []),
      normalizedProject.serviceKey
    ]);

    if (!projectServiceKeys.length) {
      return;
    }

    projectServiceKeys.forEach((serviceKey) => {
      if (!serviceKey) return;
      serviceKeySet.add(serviceKey);

      const currentDetail =
        nextServiceDetails?.[serviceKey] && isPlainObject(nextServiceDetails[serviceKey])
          ? nextServiceDetails[serviceKey]
          : {};
      const mergedCaseStudies = mergePortfolioProjectCaseStudies(
        currentDetail.caseStudies,
        [normalizedProject],
        { serviceKey }
      );

      nextServiceDetails[serviceKey] = {
        ...currentDetail,
        caseStudies: mergedCaseStudies,
        caseStudy: mergedCaseStudies[0] || null
      };
    });
  });

  if (serviceKeySet.size) {
    nextProfileDetails.services = Array.from(serviceKeySet);
  }

  nextProfileDetails.serviceDetails = nextServiceDetails;
  return nextProfileDetails;
};

const normalizeSocialMediaLinks = (links) => {
  const entries = Array.isArray(links)
    ? links
    : links && typeof links === "object"
      ? Object.entries(links).map(([platform, url]) => ({ platform, url }))
      : [];
  const linkMap = new Map();

  entries.forEach((entry, index) => {
    const normalizedEntry =
      entry && typeof entry === "object"
        ? entry
        : { platform: "", url: String(entry || "") };
    const platform = String(
      normalizedEntry.platform ||
        normalizedEntry.name ||
        normalizedEntry.type ||
        ""
    ).trim();
    const url = String(
      normalizedEntry.url ||
        normalizedEntry.link ||
        normalizedEntry.href ||
        ""
    ).trim();

    if (!platform && !url) return;

    const dedupKey = `${platform.toLowerCase()}:${url.toLowerCase() || index}`;
    if (linkMap.has(dedupKey)) return;

    linkMap.set(dedupKey, {
      platform,
      url
    });
  });

  return Array.from(linkMap.values()).slice(0, 24);
};

const normalizeServiceMedia = (media, { max = 3 } = {}) => {
  if (!Array.isArray(media)) return [];

  const mediaMap = new Map();
  let imageCount = 0;
  let videoCount = 0;

  media.forEach((entry, index) => {
    const item =
      entry && typeof entry === "object" ? entry : { url: String(entry || "") };
    const url = extractAvatarUrl(item);
    if (!url) return;

    const mimeType = String(
      item.mimeType || item.type || item.contentType || ""
    )
      .trim()
      .toLowerCase();
    const explicitKind = String(item.kind || "").trim().toLowerCase();
    const kind =
      explicitKind === "video" || mimeType.startsWith("video/")
        ? "video"
        : "image";

    if (kind === "image" && imageCount >= 2) return;
    if (kind === "video" && videoCount >= 1) return;

    const dedupKey =
      String(item.key || "").trim() ||
      `${kind}:${url.toLowerCase()}:${String(item.name || "").trim().toLowerCase()}:${index}`;
    if (mediaMap.has(dedupKey)) return;

    mediaMap.set(dedupKey, {
      url,
      key: normalizeOptionalText(item.key),
      name: normalizeOptionalText(item.name) || `${kind}-${index + 1}`,
      kind,
      mimeType: mimeType || (kind === "video" ? "video/mp4" : "image/jpeg"),
      size:
        Number.isFinite(Number(item.size)) && Number(item.size) > 0
          ? Number(item.size)
          : null
    });

    if (kind === "image") {
      imageCount += 1;
    } else {
      videoCount += 1;
    }
  });

  return Array.from(mediaMap.values()).slice(0, max);
};

const buildLocationFromIdentity = (identity = {}) => {
  if (!identity || typeof identity !== "object") return "";

  const city = String(identity.city || identity.state || "").trim();
  const country = String(identity.country || "").trim();
  const directLocation = String(identity.location || "").trim();
  if (directLocation) return directLocation;
  return [city, country].filter(Boolean).join(", ");
};

const buildJobTitleFromIdentity = (identity = {}) => {
  if (!identity || typeof identity !== "object") return "";
  return String(identity.professionalTitle || "").trim();
};

const extractAvatarUrl = (value) => {
  if (!value) return null;

  if (typeof value === "string") {
    const url = value.trim();
    if (!url || url.startsWith("blob:")) return null;
    return url;
  }

  if (typeof value === "object") {
    return extractAvatarUrl(
      value.uploadedUrl || value.url || value.src || value.value || null
    );
  }

  return null;
};

const FREELANCER_UNSPLASH_PROFILE_QUERIES = Object.freeze([
  "indian,professional,portrait,headshot",
  "indian,developer,portrait,studio",
  "indian,designer,portrait,office",
  "indian,marketer,portrait,creative",
  "indian,freelancer,portrait,workspace",
  "india,entrepreneur,portrait,natural-light"
]);

const hashStringToPositiveInt = (value = "") => {
  const input = String(value || "");
  if (!input) return 1;
  let hash = 0;
  for (let index = 0; index < input.length; index += 1) {
    hash = (hash << 5) - hash + input.charCodeAt(index);
    hash |= 0;
  }
  return Math.abs(hash) || 1;
};

const buildFreelancerUnsplashAvatarUrl = (user = {}) => {
  const seedSource =
    user?.id || user?.email || user?.fullName || user?.phoneNumber || "freelancer";
  const seed = hashStringToPositiveInt(seedSource);
  const query =
    FREELANCER_UNSPLASH_PROFILE_QUERIES[
      seed % FREELANCER_UNSPLASH_PROFILE_QUERIES.length
    ];
  const sig = (seed % 9000) + 1;
  return `https://source.unsplash.com/640x640/?${encodeURIComponent(query)}&sig=${sig}`;
};

const USERNAME_REGEX = /^[a-z0-9]{3,20}$/;

const LEGACY_FREELANCER_SERVICE_KEY_MAP = {
  website_uiux: "web_development",
  website_ui_ux: "web_development",
  website_ui_ux_design_2d_3d: "web_development",
  website_ui_ux_design: "web_development",
  "web-development": "web_development"
};

const normalizeLegacyFreelancerServiceKey = (value = "") => {
  const canonical = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");

  if (!canonical) return "";
  return LEGACY_FREELANCER_SERVICE_KEY_MAP[canonical] || canonical;
};

const normalizeUsername = (value = "") =>
  String(value || "")
    .trim()
    .toLowerCase();

const isPlainObject = (value) =>
  value && typeof value === "object" && !Array.isArray(value);

const cloneJsonValue = (value) => {
  if (Array.isArray(value)) {
    return value.map((entry) => cloneJsonValue(entry));
  }

  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, cloneJsonValue(entry)])
    );
  }

  return value;
};

const mergeProfileDetailsPatch = (baseValue = {}, patchValue = {}) => {
  const base = isPlainObject(baseValue) ? cloneJsonValue(baseValue) : {};
  if (!isPlainObject(patchValue)) return base;

  Object.entries(patchValue).forEach(([key, value]) => {
    if (isPlainObject(value) && isPlainObject(base[key])) {
      base[key] = mergeProfileDetailsPatch(base[key], value);
      return;
    }

    base[key] = cloneJsonValue(value);
  });

  return base;
};

const profileDetailsPatchHasAny = (patch = {}, keys = []) =>
  isPlainObject(patch) &&
  keys.some((key) => Object.prototype.hasOwnProperty.call(patch, key));

const normalizeFreelancerProfileDetails = (profileDetails) => {
  if (!profileDetails || typeof profileDetails !== "object") return {};

  const nextProfileDetails = { ...profileDetails };
  if (!nextProfileDetails.identity || typeof nextProfileDetails.identity !== "object") {
    return nextProfileDetails;
  }

  const nextIdentity = { ...nextProfileDetails.identity };
  if (Object.prototype.hasOwnProperty.call(nextIdentity, "username")) {
    const normalizedUsername = normalizeUsername(nextIdentity.username);
    if (normalizedUsername && !USERNAME_REGEX.test(normalizedUsername)) {
      throw new AppError(
        "Username must be 3-20 characters and contain only lowercase letters and numbers.",
        400
      );
    }
    nextIdentity.username = normalizedUsername;
  }

  nextProfileDetails.identity = nextIdentity;

  if (Array.isArray(nextProfileDetails.services)) {
    nextProfileDetails.services = normalizeStringList(
      nextProfileDetails.services.map((serviceKey) =>
        normalizeLegacyFreelancerServiceKey(serviceKey)
      ),
      { max: 64 }
    );
  }

  if (
    nextProfileDetails.serviceDetails &&
    typeof nextProfileDetails.serviceDetails === "object"
  ) {
    const nextServiceDetails = {};
    Object.entries(nextProfileDetails.serviceDetails).forEach(([serviceKey, detail]) => {
      const normalizedKey = normalizeLegacyFreelancerServiceKey(serviceKey);
      if (!normalizedKey) return;

      if (!Object.prototype.hasOwnProperty.call(nextServiceDetails, normalizedKey)) {
        nextServiceDetails[normalizedKey] = detail;
        return;
      }

      if (
        detail &&
        typeof detail === "object" &&
        Object.keys(detail).length &&
        (!nextServiceDetails[normalizedKey] ||
          !Object.keys(nextServiceDetails[normalizedKey]).length)
      ) {
        nextServiceDetails[normalizedKey] = detail;
      }
    });
    nextProfileDetails.serviceDetails = nextServiceDetails;
  }

  return nextProfileDetails;
};

const normalizeLabel = (value = "") =>
  String(value || "")
    .replace(/[_/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const toTitleCaseLabel = (value = "") =>
  normalizeLabel(value)
    .split(" ")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");

const EXPERIENCE_VALUE_LABELS = {
  less_than_1: "Less than 1 year",
  "1_3": "1-3 years",
  "3_5": "3-5 years",
  "5_plus": "5+ years"
};

const normalizeOnboardingValueLabel = (value = "") => {
  const raw = String(value || "").trim();
  if (!raw) return "";

  const canonical = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  if (EXPERIENCE_VALUE_LABELS[canonical]) {
    return EXPERIENCE_VALUE_LABELS[canonical];
  }

  return normalizeLabel(raw);
};

const normalizeOnboardingWorkExperienceTitle = (value = "") => {
  const raw = String(value || "").trim();
  if (!raw) return "";

  const onboardingMatch = raw.match(/^(.*?)[^a-z0-9]+onboarding$/i);
  if (!onboardingMatch) return raw;

  const baseRaw = String(onboardingMatch[1] || "").trim();
  const canonical = baseRaw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const normalizedTitle = getMarketplaceServiceTitle(canonical || baseRaw);

  return `${normalizedTitle} - Onboarding`;
};

const normalizeStringList = (value, { max = 32 } = {}) => {
  if (!Array.isArray(value)) return [];

  return Array.from(
    new Set(
      value
        .map((entry) => String(entry || "").trim())
        .filter(Boolean)
    )
  ).slice(0, max);
};

const normalizeOptionalProjectUrl = (value = "") => {
  const raw = String(value || "").trim();
  if (!raw || raw.startsWith("blob:")) return null;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^[a-z]+:\/\//i.test(raw)) return raw;
  if (raw.startsWith("/")) return raw;
  return `https://${raw}`;
};

const normalizeBudgetValue = (value) => {
  if (value === null || value === undefined || value === "") return null;

  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }

  const raw = String(value).trim().toLowerCase();
  if (!raw) return null;

  let multiplier = 1;
  let numericPart = raw;
  if (raw.endsWith("k")) {
    multiplier = 1000;
    numericPart = raw.slice(0, -1);
  } else if (raw.endsWith("m")) {
    multiplier = 1000000;
    numericPart = raw.slice(0, -1);
  }

  const normalized = numericPart.replace(/[^0-9.]+/g, "");
  if (!normalized) return null;

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.round(parsed * multiplier);
};

const TECH_GROUP_KEY_REGEX = /(tech_stack|tools|platforms|technology|tech)/i;

const normalizeOptionalText = (value) => {
  const normalized = String(value ?? "").trim();
  return normalized || null;
};

const phoneAccountKeysMatch = (left, right) => {
  const leftDigits = normalizePhoneForAccountUniqueness(left);
  const rightDigits = normalizePhoneForAccountUniqueness(right);
  if (!leftDigits || !rightDigits) return false;
  if (leftDigits === rightDigits) return true;

  const leftLocal = leftDigits.length >= 10 ? leftDigits.slice(-10) : leftDigits;
  const rightLocal = rightDigits.length >= 10 ? rightDigits.slice(-10) : rightDigits;
  return leftLocal.length >= 10 && leftLocal === rightLocal;
};

const assertPhoneNumberAvailableForUser = async ({
  tx = prisma,
  userId,
  phoneNumber,
  message = "This mobile number is already registered."
}) => {
  const phoneDigits = normalizePhoneForAccountUniqueness(phoneNumber);
  if (!phoneDigits) return;

  const localDigits = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : phoneDigits;
  const lookupDigits = Array.from(new Set([phoneDigits, localDigits].filter(Boolean)));
  const candidates = await tx.user.findMany({
    where: {
      id: { not: userId },
      OR: lookupDigits.flatMap((digits) => [
        { phoneNumber: { contains: digits } },
        { phone: { contains: digits } }
      ])
    },
    select: {
      id: true,
      phoneNumber: true,
      phone: true
    }
  });

  const duplicate = candidates.some((candidate) =>
    phoneAccountKeysMatch(candidate.phoneNumber, phoneDigits) ||
    phoneAccountKeysMatch(candidate.phone, phoneDigits)
  );

  if (duplicate) {
    throw new AppError(message, 409);
  }
};
const normalizeOptionalEmail = (value) => {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (!normalized) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw new AppError("Enter a valid email address.", 400);
  }
  return normalized;
};

const normalizeAcceptInProgressProjectsLabel = (value) => {
  const parsed = parseBooleanFilter(value);
  if (parsed === true) return "yes";
  if (parsed === false) return "no";

  return normalizeOptionalText(value);
};

const loadMarketplaceHierarchySnapshot = async (tx = prisma) => {
  const [serviceRows, subCategoryRows, toolRows] = await Promise.all([
    tx.marketplaceFilterService.findMany({
      select: {
        id: true,
        name: true,
      },
    }),
    tx.marketplaceFilterSubCategory.findMany({
      select: {
        id: true,
        serviceId: true,
        name: true,
      },
    }),
    tx.marketplaceFilterTool.findMany({
      select: {
        id: true,
        subCategoryId: true,
        name: true,
      },
    }),
  ]);

  return {
    serviceRows,
    subCategoryRows,
    toolRows,
  };
};

const parseCommaSeparatedValues = (value = "") =>
  String(value || "")
    .split(/[,\n]/)
    .map((entry) => String(entry || "").trim())
    .filter(Boolean);

const removeOtherOption = (values = []) =>
  values.filter((entry) => String(entry || "").trim().toLowerCase() !== "other");

const collectGroupValues = (groupMap = {}, keyPattern = null) => {
  if (!groupMap || typeof groupMap !== "object") return [];

  const values = [];
  Object.entries(groupMap).forEach(([groupKey, rawValue]) => {
    if (keyPattern && !keyPattern.test(groupKey)) return;

    if (Array.isArray(rawValue)) {
      values.push(...rawValue);
      return;
    }

    if (typeof rawValue === "string") {
      values.push(...parseCommaSeparatedValues(rawValue));
    }
  });

  return values;
};

const extractLanguagesFromIdentity = (identity = {}) => {
  const selected = Array.isArray(identity?.languages) ? identity.languages : [];
  const withoutOther = removeOtherOption(selected);
  const otherLanguage = normalizeOptionalText(identity?.otherLanguage);

  return normalizeStringList(
    otherLanguage ? [...withoutOther, otherLanguage] : withoutOther,
    { max: 24 }
  );
};

const extractIndustriesOrNiches = (profileDetails = {}) => {
  const selected = Array.isArray(profileDetails?.globalIndustryFocus)
    ? profileDetails.globalIndustryFocus
    : [];
  const withoutOther = removeOtherOption(selected);
  const otherIndustry = normalizeOptionalText(profileDetails?.globalIndustryOther);

  return normalizeStringList(
    otherIndustry ? [...withoutOther, otherIndustry] : withoutOther,
    { max: 80 }
  );
};

const extractServiceSpecializations = (detail = {}) => {
  const groupSelections = collectGroupValues(detail?.groups);
  const groupOtherSelections = collectGroupValues(detail?.groupOther);
  const nicheSelections = Array.isArray(detail?.niches) ? detail.niches : [];
  const otherNiche = normalizeOptionalText(detail?.otherNiche);

  return normalizeStringList(
    [
      ...removeOtherOption(groupSelections),
      ...groupOtherSelections,
      ...removeOtherOption(nicheSelections),
      ...(otherNiche ? [otherNiche] : [])
    ],
    { max: 120 }
  );
};

const extractServiceTechnologies = (detail = {}) => {
  const techFromGroups = collectGroupValues(detail?.groups, TECH_GROUP_KEY_REGEX);
  const techFromGroupOther = collectGroupValues(
    detail?.groupOther,
    TECH_GROUP_KEY_REGEX
  );
  const techFromCaseStudy = Array.isArray(detail?.caseStudy?.techStack)
    ? detail.caseStudy.techStack
    : [];
  const techFromCaseStudyOther = parseCommaSeparatedValues(
    detail?.caseStudy?.techStackOther
  );
  const techFromProjects = Array.isArray(detail?.projects)
    ? detail.projects.flatMap((project) =>
        Array.isArray(project?.techStack) ? project.techStack : []
      )
    : [];

  return normalizeStringList(
    [
      ...removeOtherOption(techFromGroups),
      ...techFromGroupOther,
      ...removeOtherOption(techFromCaseStudy),
      ...techFromCaseStudyOther,
      ...removeOtherOption(techFromProjects)
    ],
    { max: 120 }
  );
};

const buildFreelancerProjectOnboardingSnapshot = ({
  profileDetails = {},
  detail = {}
} = {}) => {
  const identity =
    profileDetails?.identity && typeof profileDetails.identity === "object"
      ? profileDetails.identity
      : {};

  return {
    professionalTitle: normalizeOptionalText(identity?.professionalTitle),
    languages: extractLanguagesFromIdentity(identity),
    industriesOrNiches: extractIndustriesOrNiches(profileDetails),
    yearsOfExperienceInService: normalizeOptionalText(detail?.experienceYears),
    serviceSpecializations: extractServiceSpecializations(detail),
    activeTechnologies: extractServiceTechnologies(detail),
    averageProjectPriceRange: normalizeOptionalText(
      detail?.averageProjectPrice || detail?.averagePrice
    ),
    deliveryTime: normalizeOptionalText(
      detail?.deliveryTime || detail?.deliveryDays || detail?.caseStudy?.timeline
    ),
    acceptInProgressProjects: normalizeAcceptInProgressProjectsLabel(
      profileDetails?.acceptInProgressProjects
    )
  };
};

const normalizeFreelancerProjectEntries = ({
  entries,
  serviceKey = null,
  serviceName = null,
  sharedFields = {},
  startSortOrder = 0
}) => {
  const projectMap = new Map();
  let sortOrder = startSortOrder;

  (Array.isArray(entries) ? entries : []).forEach((entry, index) => {
    const project =
      entry && typeof entry === "object" ? entry : { title: String(entry || "") };
    const title = String(project.title || "").trim();
    const description = String(project.description || "").trim() || null;
    const link = normalizeOptionalProjectUrl(
      project.projectLink ||
      project.link ||
      project.url ||
      project.projectUrl ||
      project.website ||
      project.liveUrl ||
      project.demoUrl ||
      ""
    );
    const readme = normalizeOptionalProjectUrl(
      project.readme || project.readmeUrl || project.readmeLink || ""
    );
    const fileName = String(project?.file?.name || project.fileName || "").trim() || null;
    const fileUrl = normalizeOptionalProjectUrl(
      project?.file?.url ||
      project.fileUrl ||
      project.image ||
      project.imageUrl ||
      project.thumbnail ||
      project.coverImage ||
      project.previewImage ||
      ""
    );
    const role = String(project.role || "").trim() || null;
    const timeline = String(project.timeline || "").trim() || null;
    const budget = normalizeBudgetValue(project.budget);
    const tags = normalizeStringList(project.tags, { max: 24 });
    const techStack = normalizeStringList(project.techStack, { max: 40 });

    if (!title && !description && !link && !readme && !tags.length && !techStack.length) {
      return;
    }

    const resolvedTitle =
      title || `${serviceName || "Portfolio"} Project ${index + 1}`;
    const dedupKey = title
      ? `title:${title.toLowerCase()}`
      : link
        ? `link:${link.toLowerCase()}`
      : readme
        ? `readme:${readme.toLowerCase()}`
      : `${String(serviceKey || "general").toLowerCase()}:${resolvedTitle.toLowerCase()}:${index}`;

    if (projectMap.has(dedupKey)) {
      return;
    }

    projectMap.set(dedupKey, {
      serviceKey: serviceKey || null,
      serviceName: serviceName || null,
      ...sharedFields,
      title: resolvedTitle,
      description,
      link,
      projectLink: link,
      readme,
      fileName,
      fileUrl,
      role,
      timeline,
      budget,
      tags,
      techStack,
      sortOrder
    });

    sortOrder += 1;
  });

  return {
    projects: Array.from(projectMap.values()),
    nextSortOrder: sortOrder
  };
};

const extractFreelancerProjectsFromProfileDetails = (profileDetails = {}) => {
  const serviceDetails =
    profileDetails && typeof profileDetails === "object"
      ? profileDetails.serviceDetails
      : null;

  if (!serviceDetails || typeof serviceDetails !== "object") {
    return [];
  }

  const projects = [];
  let sortOrder = 0;

  Object.entries(serviceDetails).forEach(([serviceKey, detail]) => {
    const entries = Array.isArray(detail?.caseStudies)
      ? detail.caseStudies
      : Array.isArray(detail?.projects)
        ? detail.projects
        : detail?.caseStudy && typeof detail.caseStudy === "object"
          ? [detail.caseStudy]
          : [];
    if (!entries.length) return;

    const normalizedServiceKey = String(serviceKey || "").trim() || null;
    const serviceName = getMarketplaceServiceTitle(normalizedServiceKey || "") || null;
    const sharedFields = buildFreelancerProjectOnboardingSnapshot({
      profileDetails,
      detail
    });
    const normalized = normalizeFreelancerProjectEntries({
      entries,
      serviceKey: normalizedServiceKey,
      serviceName,
      sharedFields,
      startSortOrder: sortOrder
    });

    projects.push(...normalized.projects);
    sortOrder = normalized.nextSortOrder;
  });

  return projects.slice(0, 80);
};

const extractFreelancerProjectsFromPortfolio = (portfolioProjects = []) => {
  const normalized = normalizeFreelancerProjectEntries({
    entries: portfolioProjects,
    startSortOrder: 0
  });
  return normalized.projects.slice(0, 80);
};

const deriveFreelancerProjects = ({
  profileDetails,
  portfolioProjects
}) => {
  const projectMap = new Map();

  const addProject = (project, index) => {
    const normalized =
      project && typeof project === "object"
        ? project
        : { title: String(project || "") };
    const title = String(normalized.title || "").trim();
    const link = normalizeOptionalProjectUrl(
      normalized.projectLink ||
      normalized.link ||
      normalized.url ||
      normalized.projectUrl ||
      normalized.website ||
      normalized.liveUrl ||
      normalized.demoUrl ||
      ""
    );
    const readme = normalizeOptionalProjectUrl(
      normalized.readme || normalized.readmeUrl || normalized.readmeLink || ""
    );
    const serviceKey = String(normalized.serviceKey || "").trim();
    const dedupKey = [
      serviceKey || "general",
      title ? `title:${title.toLowerCase()}` : link ? `link:${link.toLowerCase()}` : readme ? `readme:${readme.toLowerCase()}` : `index:${index}`
    ].join("|");

    if (!title && !link && !readme && !String(normalized.description || "").trim()) {
      return;
    }

    if (projectMap.has(dedupKey)) {
      return;
    }

    projectMap.set(dedupKey, {
      ...normalized,
      title: title || "Project",
      link,
      readme
    });
  };

  extractFreelancerProjectsFromProfileDetails(profileDetails).forEach(addProject);
  extractFreelancerProjectsFromPortfolio(portfolioProjects).forEach(addProject);

  return Array.from(projectMap.values()).slice(0, 80);
};

const normalizeMarketplaceServiceIdentifier = (value = "") =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

const MARKETPLACE_SERVICE_KEY_ALIASES = {
  website_uiux: "web_development",
  website_ui_ux: "web_development",
  website_ui_ux_design_2d_3d: "web_development",
  website_ui_ux_design: "web_development",
  web_development: "web_development",
  web_development_design_2d_3d: "web_development",
  web_development_design: "web_development",
  web_development_ui_ux: "web_development",
  web_development_uiux: "web_development",
  web_development_ui_ux_design: "web_development",
  web_development_ui_ux_design_2d_3d: "web_development",
  web_development_uiux_design_2d_3d: "web_development",
  web_development_uiux_design: "web_development",
  "web-development": "web_development"
};

const toMarketplaceStorageServiceKey = (serviceKey = "") =>
  resolveMarketplaceServiceKey(serviceKey);

const resolveMarketplaceServiceKey = (value = "") => {
  const raw = String(value || "").trim();
  if (!raw) return "";

  const canonical = normalizeMarketplaceServiceIdentifier(raw);
  if (!canonical) return "";

  const aliased = MARKETPLACE_SERVICE_KEY_ALIASES[canonical] || canonical;

  if (Object.prototype.hasOwnProperty.call(MARKETPLACE_SERVICE_META_BY_KEY, aliased)) {
    return aliased;
  }

  for (const [serviceKey, meta] of Object.entries(MARKETPLACE_SERVICE_META_BY_KEY)) {
    const titleCanonical = normalizeMarketplaceServiceIdentifier(meta?.title || "");
    if (titleCanonical && titleCanonical === aliased) {
      return serviceKey;
    }
  }

  return aliased;
};

const normalizeMarketplaceServiceKeys = (value, { max = 64 } = {}) =>
  normalizeStringList(
    Array.isArray(value) ? value.map((entry) => resolveMarketplaceServiceKey(entry)) : [],
    { max }
  );

const hasMeaningfulServiceDetailValue = (value) => {
  if (value === null || value === undefined) return false;

  if (typeof value === "string") {
    return String(value).trim().length > 0;
  }

  if (typeof value === "number") {
    return Number.isFinite(value);
  }

  if (typeof value === "boolean") {
    return value;
  }

  if (Array.isArray(value)) {
    return value.some((entry) => hasMeaningfulServiceDetailValue(entry));
  }

  if (typeof value === "object") {
    return Object.values(value).some((entry) =>
      hasMeaningfulServiceDetailValue(entry)
    );
  }

  return false;
};

const deriveMarketplaceServices = ({
  profileDetails,
  services
} = {}) => {
  const explicitServices = Array.isArray(services) ? services : [];
  const profileServices = Array.isArray(profileDetails?.services)
    ? profileDetails.services
    : [];
  const serviceDetailsEntries =
    profileDetails?.serviceDetails &&
    typeof profileDetails.serviceDetails === "object"
      ? Object.entries(profileDetails.serviceDetails)
      : [];
  const serviceDetailsKeys = serviceDetailsEntries
    .filter(([, detail]) => hasMeaningfulServiceDetailValue(detail))
    .map(([serviceKey]) => serviceKey);
  const preferredSources = [...explicitServices, ...profileServices];

  return normalizeMarketplaceServiceKeys(
    preferredSources.length ? preferredSources : serviceDetailsKeys,
    { max: 64 }
  );
};

const MARKETPLACE_SERVICE_META_BY_KEY = {
  branding: {
    title: "Branding",
    description: "Build logo, brand identity, and strategic messaging for consistent brand growth.",
    coverImage: "/assets/services/branding-cover.jpg"
  },
  web_development: {
    title: "Web Development",
    description: "Design and develop responsive, high-converting websites and landing pages.",
    coverImage: "/assets/services/web-development-cover.jpg"
  },
  seo: {
    title: "SEO",
    description: "Improve visibility with technical SEO, content optimization, and keyword strategy.",
    coverImage: "/assets/services/seo-cover.jpg"
  },
  social_media_marketing: {
    title: "Social Media Management",
    description: "Plan and execute social content, engagement, and platform growth campaigns.",
    coverImage: "/assets/services/social-media-cover.jpg"
  },
  paid_advertising: {
    title: "Performance Marketing / Paid Ads",
    description: "Run ROI-focused ad campaigns across major paid media platforms.",
    coverImage: "/assets/services/paid-ads-cover.jpg"
  },
  app_development: {
    title: "App Development",
    description: "Build scalable mobile apps with strong UX and reliable backend integrations.",
    coverImage: "/assets/services/app-development-cover.jpg"
  },
  software_development: {
    title: "Software Development",
    description: "Develop custom software, APIs, and systems tailored to business workflows.",
    coverImage: "/assets/services/software-development-cover.jpg"
  },
  lead_generation: {
    title: "Lead Generation",
    description: "Generate and qualify leads through outbound, funnels, and CRM workflows.",
    coverImage: "/assets/services/lead-generation-cover.jpg"
  },
  video_services: {
    title: "Video Services",
    description: "Produce and edit marketing, social, and branded video content.",
    coverImage: "/assets/services/video-services-cover.jpg"
  },
  writing_content: {
    title: "Writing & Content",
    description: "Create clear, conversion-driven content for web, blogs, and campaigns.",
    coverImage: "/assets/services/writing-content-cover.jpg"
  },
  customer_support: {
    title: "Customer Support Services",
    description: "Deliver multi-channel customer support with quality assurance and SLAs.",
    coverImage: "/assets/services/customer-support-cover.jpg"
  },
  influencer_marketing: {
    title: "Influencer Marketing",
    description: "Plan creator partnerships and campaigns to grow awareness and conversions.",
    coverImage: "/assets/services/influencer-marketing-cover.jpg"
  },
  ugc_marketing: {
    title: "UGC Marketing",
    description: "Create and scale authentic UGC assets for paid and organic channels.",
    coverImage: "/assets/services/ugc-marketing-cover.jpg"
  },
  ai_automation: {
    title: "AI Automation",
    description: "Automate business workflows using AI tools, agents, and integrations.",
    coverImage: "/assets/services/ai-automation-cover.jpg"
  },
  whatsapp_chatbot: {
    title: "WhatsApp Chatbot",
    description: "Build automated WhatsApp conversations for support, sales, and engagement.",
    coverImage: "/assets/services/whatsapp-chatbot-cover.jpg"
  },
  creative_design: {
    title: "Creative & Design",
    description: "Design social, brand, and marketing creatives aligned to business goals.",
    coverImage: "/assets/services/creative-design-cover.jpg"
  },
  "3d_modeling": {
    title: "3D Modeling",
    description: "Create high-quality 3D assets for products, environments, and visualization.",
    coverImage: "/assets/services/3d-modeling-cover.jpg"
  },
  cgi_videos: {
    title: "CGI Video Services",
    description: "Produce CGI animations and visual effects for product and brand storytelling.",
    coverImage: "/assets/services/cgi-videos-cover.jpg"
  },
  crm_erp: {
    title: "CRM & ERP Solutions",
    description: "Implement CRM/ERP systems with automation, reporting, and integrations.",
    coverImage: "/assets/services/crm-erp-cover.jpg"
  },
  voice_agent: {
    title: "Voice Agent / AI Calling",
    description: "Deploy AI voice agents for calls, support, and appointment workflows.",
    coverImage: "/assets/services/voice-agent-cover.jpg"
  }
};

const deriveMarketplaceServiceDetails = ({
  services = [],
  profileDetails = {}
} = {}) => {
  const onboardingServiceDetails =
    profileDetails?.serviceDetails && typeof profileDetails.serviceDetails === "object"
      ? profileDetails.serviceDetails
      : {};

  return normalizeMarketplaceServiceKeys(services, { max: 64 }).map((serviceKey) => {
    const meta = MARKETPLACE_SERVICE_META_BY_KEY[serviceKey];
    const detail =
      onboardingServiceDetails?.[serviceKey] &&
      typeof onboardingServiceDetails[serviceKey] === "object"
        ? onboardingServiceDetails[serviceKey]
        : {};
    const customDescription = String(
      detail?.serviceDescription || detail?.description || ""
    ).trim();
    const customCoverImage = extractAvatarUrl(detail?.coverImage);

    return {
      key: serviceKey,
      title: meta?.title || toTitleCaseLabel(serviceKey),
      description:
        customDescription ||
        meta?.description ||
        "Service information provided during onboarding.",
      coverImage:
        customCoverImage || meta?.coverImage || `/assets/services/${serviceKey}-cover.jpg`,
      deliveryTime: normalizeOptionalText(
        detail?.deliveryTime || detail?.deliveryDays || detail?.caseStudy?.timeline
      ),
      averageProjectPriceRange: normalizeOptionalText(
        detail?.averageProjectPrice || detail?.averagePrice
      ),
      pricingUnit: detail?.pricingUnit || "project",
      pricingQuantity: detail?.pricingQuantity || 1
    };
  });
};

const getMarketplaceServiceTitle = (serviceKey = "") => {
  const key = String(serviceKey || "").trim();
  if (!key) return "Service";
  return MARKETPLACE_SERVICE_META_BY_KEY[key]?.title || toTitleCaseLabel(key);
};

const upsertMarketplaceEntry = async ({
  tx = prisma,
  freelancerId,
  services = [],
  profileDetails = {}
} = {}) => {
  if (!freelancerId) return;
  const normalizedServiceKeys = normalizeMarketplaceServiceKeys(services, { max: 64 });
  const marketplaceServices = [];
  const seenStorageKeys = new Set();

  normalizedServiceKeys.forEach((canonicalKey) => {
    const serviceKey = toMarketplaceStorageServiceKey(canonicalKey);
    if (!serviceKey || seenStorageKeys.has(serviceKey)) return;
    seenStorageKeys.add(serviceKey);
    marketplaceServices.push({
      canonicalKey,
      serviceKey,
      serviceTitle: getMarketplaceServiceTitle(canonicalKey)
    });
  });
  const serviceDetails = deriveMarketplaceServiceDetails({
    services: normalizedServiceKeys,
    profileDetails
  });
  const serviceDetailsByKey = new Map(
    serviceDetails
      .filter((detail) => detail && typeof detail === "object")
      .map((detail) => [String(detail.key || "").trim(), detail])
      .filter(([key]) => Boolean(key))
  );

  const executeUpsert = async ({ includeServiceDetails, includeServiceKey }, txClient) => {
      if (!marketplaceServices.length) {
        await txClient.marketplace.deleteMany({
          where: { freelancerId }
        });
        return;
      }

      if (includeServiceKey) {
        await txClient.marketplace.deleteMany({
          where: {
            freelancerId,
            serviceKey: {
              notIn: marketplaceServices.map((entry) => entry.serviceKey)
            }
          }
        });
      } else {
        const legacyTitles = normalizeStringList(
          marketplaceServices.map((entry) => entry.serviceTitle),
          { max: 64 }
        );
        await txClient.marketplace.deleteMany({
          where: {
            freelancerId,
            service: {
              notIn: legacyTitles
            }
          }
        });
      }

      for (const marketplaceService of marketplaceServices) {
        const { canonicalKey, serviceKey, serviceTitle } = marketplaceService;
        const detail = serviceDetailsByKey.get(canonicalKey) || {
          key: serviceKey,
          title: serviceTitle
        };
        const detailWithStorageKey = {
          ...detail,
          key: serviceKey
        };
        const createData = {
          freelancerId,
          service: serviceTitle,
          isFeatured: false
        };
        const updateData = {
          service: serviceTitle
        };

        if (includeServiceKey) {
          createData.serviceKey = serviceKey;
          updateData.serviceKey = serviceKey;
        }

        if (includeServiceDetails) {
          createData.serviceDetails = detailWithStorageKey;
          updateData.serviceDetails = detailWithStorageKey;
        }

        console.log("Upserting marketplace with details:", detailWithStorageKey);

        if (includeServiceKey) {
          await txClient.marketplace.upsert({
            where: {
              freelancerId_serviceKey: {
                freelancerId,
                serviceKey
              }
            },
            create: createData,
            update: updateData
          });
        } else {
          await txClient.marketplace.upsert({
            where: {
              freelancerId_service: {
                freelancerId,
                service: serviceTitle
              }
            },
            create: createData,
            update: updateData
          });
        }
      }
  };

  const runUpsert = async ({ includeServiceDetails, includeServiceKey }) => {
    if (tx === prisma) {
      return prisma.$transaction(async (transactionClient) =>
        executeUpsert({ includeServiceDetails, includeServiceKey }, transactionClient)
      );
    }

    return executeUpsert({ includeServiceDetails, includeServiceKey }, tx);
  };

  if (marketplaceSupportsServiceDetails && marketplaceSupportsServiceKey) {
    try {
      await runUpsert({ includeServiceDetails: true, includeServiceKey: true });
      return;
    } catch (error) {
      const message = String(error?.message || "");
      const shouldRetryWithoutServiceDetails =
        (error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2022") ||
        message.includes("Unknown argument `serviceDetails`") ||
        message.includes("serviceDetails");

      if (!shouldRetryWithoutServiceDetails) {
        throw error;
      }
    }
  }

  if (marketplaceSupportsServiceKey) {
    await runUpsert({ includeServiceDetails: false, includeServiceKey: true });
    return;
  }

  if (marketplaceSupportsServiceDetails) {
    try {
      await runUpsert({ includeServiceDetails: true, includeServiceKey: false });
      return;
    } catch (error) {
      const message = String(error?.message || "");
      const shouldRetryWithoutServiceDetails =
        (error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2022") ||
        message.includes("Unknown argument `serviceDetails`") ||
        message.includes("serviceDetails");

      if (!shouldRetryWithoutServiceDetails) {
        throw error;
      }
    }
  }

  await runUpsert({ includeServiceDetails: false, includeServiceKey: false });
};

const toFreelancerProjectCreateRow = (freelancerId, project = {}) => {
  const link = normalizeOptionalProjectUrl(
    project.link || project.projectLink || project.url || ""
  );
  const readme = normalizeOptionalProjectUrl(
    project.readme || project.readmeUrl || project.readmeLink || ""
  );

  return {
    freelancerId,
    serviceKey: project.serviceKey || null,
    serviceName: project.serviceName || null,
    professionalTitle: project.professionalTitle || null,
    languages: Array.isArray(project.languages) ? project.languages : [],
    industriesOrNiches: Array.isArray(project.industriesOrNiches) ? project.industriesOrNiches : [],
    yearsOfExperienceInService: project.yearsOfExperienceInService || null,
    serviceSpecializations: Array.isArray(project.serviceSpecializations) ? project.serviceSpecializations : [],
    activeTechnologies: Array.isArray(project.activeTechnologies) ? project.activeTechnologies : [],
    averageProjectPriceRange: project.averageProjectPriceRange || null,
    projectComplexityLevel: project.projectComplexityLevel || null,
    acceptInProgressProjects: project.acceptInProgressProjects || null,
    title: String(project.title || "Project").trim() || "Project",
    description: project.description || null,
    link,
    readme,
    fileName: project.fileName || null,
    fileUrl: project.fileUrl || null,
    role: project.role || null,
    timeline: project.timeline || project.deliveryTime || null,
    budget: normalizeBudgetValue(project.budget),
    tags: Array.isArray(project.tags) ? project.tags : [],
    techStack: Array.isArray(project.techStack) ? project.techStack : [],
    sortOrder: Number.isInteger(project.sortOrder) ? project.sortOrder : 0
  };
};

const replaceFreelancerProjects = async (freelancerId, projects = [], tx = prisma) => {
  if (!freelancerId) return;

  const rows = Array.isArray(projects) ? projects : [];
  const executeReplace = async (txClient) => {
    await txClient.freelancerProject.deleteMany({
      where: { freelancerId }
    });

    if (!rows.length) {
      return;
    }

    await txClient.freelancerProject.createMany({
      data: rows.map((project) => toFreelancerProjectCreateRow(freelancerId, project))
    });
  };

  if (tx === prisma) {
    await prisma.$transaction(async (transactionClient) => {
      await executeReplace(transactionClient);
    });
    return;
  }

  await executeReplace(tx);
};

const normalizeWorkExperienceEntries = (value) => {
  const entries = Array.isArray(value) ? value : [];

  return entries
    .map((entry) => {
      if (typeof entry === "string") {
        const title = entry.trim();
        return title ? { title, period: "", description: "" } : null;
      }

      if (!entry || typeof entry !== "object") return null;
      const title = normalizeOnboardingWorkExperienceTitle(entry.title);
      const period = normalizeOnboardingValueLabel(entry.period);
      const description = String(entry.description || "").trim();
      const country = String(entry.country || "").trim();
      const state = String(entry.state || entry.region || "").trim();
      const location = String(
        entry.location || [state, country].filter(Boolean).join(", ")
      ).trim();
      const locationType = String(entry.locationType || entry.workplaceType || "").trim();
      const employmentType = String(entry.employmentType || entry.type || "").trim();
      const companyWebsite = String(entry.companyWebsite || entry.website || "").trim();
      const linkedinUrl = String(entry.linkedinUrl || entry.linkedin || "").trim();

      if (
        !title &&
        !period &&
        !description &&
        !location &&
        !country &&
        !state &&
        !locationType &&
        !employmentType &&
        !companyWebsite &&
        !linkedinUrl
      ) return null;
      return {
        title,
        period,
        description,
        location,
        country,
        state,
        locationType,
        employmentType,
        companyWebsite,
        linkedinUrl
      };
    })
    .filter(Boolean);
};

const buildWorkExperienceFromProfileDetails = (profileDetails = {}) => {
  const explicit = normalizeWorkExperienceEntries(profileDetails?.workExperience);
  return explicit;
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const buildOtpEmailContent = ({
  otpCode,
  isResend = false,
  purpose = "verification"
}) => {
  const isSignin = purpose === "signin";
  const subject = isSignin
    ? isResend
      ? "Your New Catalance Sign-In Code"
      : "Your Catalance Sign-In Code"
    : isResend
      ? "Your New Verification Code - Catalance"
      : "Verify Your Email - Catalance";
  const codeLabel = isSignin
    ? "sign-in code"
    : `${isResend ? "new " : ""}verification code`;

  return {
    subject,
    html: `<p>Your ${codeLabel} is: <strong>${otpCode}</strong></p><p>This code expires in ${OTP_TTL_MINUTES} minutes.</p>`
  };
};

const sendOtpEmail = async ({
  email,
  otpCode,
  isResend = false,
  purpose = "verification"
}) => {
  const { subject, html } = buildOtpEmailContent({
    otpCode,
    isResend,
    purpose
  });

  let delivered = false;
  let lastError = null;

  for (let attempt = 1; attempt <= OTP_EMAIL_RETRY_ATTEMPTS; attempt += 1) {
    try {
      delivered = await sendEmail({
        to: email,
        subject,
        html,
        rawHtml: true,
        emailKey: "account.otp" // round 4 (E2): locked, never grouped
      });
      if (delivered) {
        console.log(`[OTP Email] Sent to ${email}. Subject: ${subject}`);
        return { delivered: true };
      }
    } catch (error) {
      lastError = error;
      console.error(
        `[OTP Email] Attempt ${attempt}/${OTP_EMAIL_RETRY_ATTEMPTS} failed:`,
        error?.message || error
      );
    }
    if (attempt < OTP_EMAIL_RETRY_ATTEMPTS) {
      await wait(400);
    }
  }

  if (env.NODE_ENV !== "production") {
    console.warn(`[OTP Email] Email delivery failed or not configured.`);
    console.log(`[DEV] OTP for ${email}: ${otpCode}`);
    return { delivered: false, reason: "dev_fallback" };
  }

  throw new AppError(
    "We could not deliver the verification code email. Please try again in a moment.",
    502,
    {
      provider: "smtp",
      reason: "delivery_failed",
      cause: lastError?.message || "unknown_error"
    }
  );
};

const ensureUserRoles = async (user, requestedRole) => {
  if (!user) return user;

  const baseRole = normalizeRoleValue(user.role) || "FREELANCER";
  const requested = normalizeRoleValue(requestedRole);
  const existingRoles = Array.isArray(user.roles)
    ? user.roles.map((role) => normalizeRoleValue(role)).filter(Boolean)
    : [];
  const roles = existingRoles.length ? existingRoles : [baseRole];
  const updates = {};

  if (!roles.includes(baseRole)) {
    roles.push(baseRole);
  }

  if (requested && !roles.includes(requested)) {
    roles.push(requested);
    if (requested === "FREELANCER") {
      updates.status = "PENDING_APPROVAL";
      updates.onboardingComplete = false;
    }
  }

  const uniqueRoles = Array.from(new Set(roles));
  const needsRoleUpdate =
    !existingRoles.length ||
    uniqueRoles.length !== existingRoles.length ||
    uniqueRoles.some((entry) => !existingRoles.includes(entry));
  if (needsRoleUpdate) {
    updates.roles = uniqueRoles;
  }

  if (Object.keys(updates).length === 0) {
    return user;
  }

  return prisma.user.update(
    withFreelancerProfileInclude({
      where: { id: user.id },
      data: updates
    })
  );
};

const sendPasswordResetEmail = async ({ email, resetUrl }) => {
  const hasResendConfig = Boolean(env.RESEND_API_KEY);

  if (!hasResendConfig) {
    const message =
      "Email service is not configured (missing RESEND_API_KEY).";

    if (env.NODE_ENV === "production") {
      throw new AppError(message, 500, {
        provider: "resend",
        reason: "missing_config"
      });
    }

    console.warn(`[Password Reset Email] ${message}`);
    console.log(`[DEV] Reset URL for ${email}: ${resetUrl}`);
    return { delivered: false, reason: "missing_config" };
  }

  const resend = ensureResendClient();
  const fromCandidates = [];
  const configuredFrom = String(env.RESEND_FROM_EMAIL || "").trim();
  const fallbackFrom = "Catalance <onboarding@resend.dev>";
  if (configuredFrom) {
    fromCandidates.push(configuredFrom);
  }
  if (!fromCandidates.includes(fallbackFrom)) {
    fromCandidates.push(fallbackFrom);
  }

  let lastError = null;

  for (const fromAddress of fromCandidates) {
    for (
      let attempt = 1;
      attempt <= PASSWORD_RESET_EMAIL_RETRY_ATTEMPTS;
      attempt += 1
    ) {
      try {
        const result = await resend.emails.send({
          from: fromAddress,
          to: email,
          subject: "Reset Your Password - Catalance",
          html: generatePasswordResetEmail(resetUrl, email),
          text: generatePasswordResetTextEmail(resetUrl, email)
        });

        if (result?.error) {
          throw new Error(
            typeof result.error === "string"
              ? result.error
              : result.error?.message || JSON.stringify(result.error)
          );
        }

        console.log(
          `[Password Reset Email] Sent to ${email}. ID: ${result?.data?.id || "n/a"}. From: ${fromAddress}`
        );
        return { delivered: true, id: result?.data?.id || null, from: fromAddress };
      } catch (error) {
        lastError = error;
        console.error(
          `[Password Reset Email] Attempt ${attempt}/${PASSWORD_RESET_EMAIL_RETRY_ATTEMPTS} failed. From: ${fromAddress}.`,
          error?.message || error
        );
        if (attempt < PASSWORD_RESET_EMAIL_RETRY_ATTEMPTS) {
          await wait(400);
        }
      }
    }
  }

  throw new AppError(
    "We could not deliver the password reset email. Please try again in a moment.",
    502,
    {
      provider: "resend",
      reason: "delivery_failed",
      cause: lastError?.message || "unknown_error"
    }
  );
};

export const listUsers = async (filters = {}) => {
  const onboardingComplete = parseBooleanFilter(filters.onboardingComplete);
  const normalizedRoleFilter = normalizeRoleValue(filters.role);
  const requiredSkillTokens = parseRequiredSkillFilter(filters.requiredSkills);
  const normalizedServiceKeys = normalizeMarketplaceServiceKeys(
    Array.isArray(filters.serviceKeys)
      ? filters.serviceKeys
      : filters.serviceKeys
        ? [filters.serviceKeys]
        : [],
    { max: 64 },
  );
  const where = {
    ...(filters.status && filters.status !== "ALL" ? { status: filters.status } : filters.status === "ALL" ? {} : {})
  };

  if (normalizedRoleFilter) {
    where.OR = [
      { role: normalizedRoleFilter },
      { roles: { has: normalizedRoleFilter } }
    ];
  }

  const andConditions = Array.isArray(where.AND) ? [...where.AND] : [];

  // Do not restrict to users with non-null freelancerProfile so all registered freelancers are returned

  if (normalizedServiceKeys.length > 0) {
    andConditions.push({
      OR: [
        {
          marketplace: {
            some: {
              serviceKey: { in: normalizedServiceKeys }
            }
          }
        },
        {
          freelancerProfile: {
            is: {
              services: { hasSome: normalizedServiceKeys }
            }
          }
        }
      ]
    });
  }

  if (andConditions.length > 0) {
    where.AND = andConditions;
  }

  if (onboardingComplete !== undefined) {
    where.onboardingComplete = onboardingComplete;
  }

  const includeFreelancerProjects =
    !normalizedRoleFilter || normalizedRoleFilter === "FREELANCER";

  const include = includeFreelancerProjects
    ? {
        freelancerProjects: {
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }]
        }
      }
    : undefined;

  let users = await prisma.user.findMany(
    withFreelancerProfileInclude({
      where,
      include,
      orderBy: {
        createdAt: "desc"
      }
    })
  );

  if (requiredSkillTokens.length > 0) {
    users = users.filter((user) =>
      freelancerMatchesRequiredSkills(requiredSkillTokens, user),
    );
  }

  return users.map(sanitizeUser);
};

// GET /users/username-available: is this username free among freelancers? It compares the same values
// the onboarding screens used to compare on the full user list (profileDetails.identity.username, then
// profileDetails.username, as sanitizeUser builds them), normalised on both sides, so it ignores case.
// It returns only true or false: no user data leaves this function.
export const isFreelancerUsernameAvailable = async (
  { username, excludeUserId = null } = {},
  { db = prisma } = {}
) => {
  const wanted = normalizeUsernameCandidate(username);
  if (wanted.length < 3) return false;

  const where = {
    user: { is: { OR: [{ role: "FREELANCER" }, { roles: { has: "FREELANCER" } }] } },
    ...(excludeUserId ? { userId: { not: String(excludeUserId) } } : {})
  };

  // The username column wins whenever it is set (buildFreelancerProfileDetailsObject).
  const rows = await db.freelancerProfile.findMany({
    where,
    select: { userId: true, username: true }
  });
  if (
    rows.some((row) => {
      const stored = String(row?.username ?? "").trim();
      return stored && normalizeUsernameCandidate(stored) === wanted;
    })
  ) {
    return false;
  }

  // Older profiles keep the username only inside serviceDetails.__profileDetails.
  const legacyRows = await db.freelancerProfile.findMany({
    where: { ...where, OR: [{ username: null }, { username: "" }] },
    select: { userId: true, username: true, serviceDetails: true }
  });
  return !legacyRows.some((row) => {
    const details = buildFreelancerProfileDetailsObject(row);
    const stored = details?.identity?.username || details?.username || "";
    return normalizeUsernameCandidate(stored) === wanted;
  });
};

export const updateUserProfile = async (userId, updates) => {
  const allowedUpdates = [
    "fullName",
    "username",
    "email",
    "phone",
    "phoneNumber",
    "location",
    "city",
    "state",
    "country",
    "languages",
    "professionalBio",
    "avatar",
    "profileDetails",
    "profileDetailsPatch",
    "onboardingRole",
    "onboardingComplete",
    "services",
    "companyName",
    "openToWork",
    "experienceYears",
    "workExperience",
    "resume",
    "serviceTitle",
    "serviceCategory",
    "serviceExperience",
    "serviceDescription",
    "deliveryTimeline",
    "startingPrice",
    "serviceKeywords",
    "serviceMedia",
    "acceptInProgressProjects",
    "socialMediaLinks",
    "coverImage",
    "portfolioProjects"
  ];
  const cleanUpdates = {};

  Object.keys(updates).forEach(key => {
    if (allowedUpdates.includes(key)) {
      // Sanitize bio to plain text even if JSON/object slips in.
      if (key === "bio" || key === "professionalBio") {
        cleanUpdates[key] = extractBioText(updates[key]);
      } else if (key === "email") {
        const normalizedEmail = normalizeOptionalEmail(updates[key]);
        if (normalizedEmail) {
          cleanUpdates.email = normalizedEmail;
        }
      } else if (key === "phone" || key === "phoneNumber") {
        cleanUpdates.phoneNumber = normalizeOptionalText(updates[key]);
      } else if (key === "location") {
        const normalizedLocation = normalizeOptionalText(updates[key]);
        cleanUpdates.location = normalizedLocation;
        if (normalizedLocation && !cleanUpdates.city && !cleanUpdates.country) {
          const parts = normalizedLocation.split(",").map((s) => s.trim()).filter(Boolean);
          if (parts.length >= 2) {
            cleanUpdates.city = parts[0];
            cleanUpdates.country = parts[parts.length - 1];
          } else if (parts.length === 1) {
            cleanUpdates.country = parts[0];
          }
        }
      } else if (key === "city" || key === "state") {
        cleanUpdates.city = normalizeOptionalText(updates[key]);
      } else if (key === "country") {
        cleanUpdates.country = normalizeOptionalText(updates[key]);
      } else if (key === "languages") {
        cleanUpdates.languages = normalizeStringList(updates[key], { max: 20 });
      } else if (key === "serviceKeywords") {
        cleanUpdates[key] = normalizeStringList(updates[key], { max: 5 });
      } else if (key === "serviceMedia") {
        cleanUpdates[key] = normalizeServiceMedia(updates[key], { max: 3 });
      } else if (key === "avatar") {
        cleanUpdates[key] = extractAvatarUrl(updates[key]);
      } else if (key === "coverImage") {
        cleanUpdates[key] = extractAvatarUrl(updates[key]);
      } else if (key === "profileDetails") {
        cleanUpdates[key] = normalizeFreelancerProfileDetails(updates[key]);
      } else if (key === "profileDetailsPatch") {
        cleanUpdates[key] = normalizeFreelancerProfileDetails(updates[key]);
      } else if (key === "onboardingRole") {
        const normalizedRole = normalizeOnboardingRoleValue(updates[key]);
        if (normalizedRole) {
          cleanUpdates[key] = normalizedRole;
        }
      } else if (key === "services") {
        cleanUpdates[key] = normalizeMarketplaceServiceKeys(updates[key], {
          max: 64
        });
      } else if (key === "portfolioProjects") {
        cleanUpdates[key] = normalizePortfolioProjects(updates[key]);
      } else if (key === "socialMediaLinks") {
        cleanUpdates[key] = normalizeSocialMediaLinks(updates[key]);
      } else if (key === "openToWork" || key === "acceptInProgressProjects") {
        const parsedBoolean = parseBooleanFilter(updates[key]);
        if (parsedBoolean !== undefined) {
          cleanUpdates[key] = parsedBoolean;
        }
      } else if (key === "experienceYears") {
        const parsedExperienceYears = Number(updates[key]);
        cleanUpdates[key] =
          Number.isFinite(parsedExperienceYears) && parsedExperienceYears >= 0
            ? Math.round(parsedExperienceYears)
            : 0;
      } else if (key === "workExperience") {
        cleanUpdates[key] = normalizeWorkExperienceEntries(updates[key]);
      } else if (
        key === "companyName" ||
        key === "resume" ||
        key === "serviceTitle" ||
        key === "serviceCategory" ||
        key === "serviceExperience" ||
        key === "deliveryTimeline" ||
        key === "startingPrice"
      ) {
        const normalizedValue = normalizeOptionalText(updates[key]);
        cleanUpdates[key] = normalizedValue;
      } else if (key === "serviceDescription") {
        cleanUpdates[key] = normalizeOptionalText(updates[key]);
      } else {
        cleanUpdates[key] = updates[key];
      }
    }
  });

  if (cleanUpdates.profileDetails) {
    if (
      !Object.prototype.hasOwnProperty.call(cleanUpdates, "professionalBio") &&
      Object.prototype.hasOwnProperty.call(
        cleanUpdates.profileDetails,
        "professionalBio"
      )
    ) {
      cleanUpdates.professionalBio = extractBioText(
        cleanUpdates.profileDetails.professionalBio
      );
    }

    if (!Object.prototype.hasOwnProperty.call(cleanUpdates, "services")) {
      cleanUpdates.services = deriveMarketplaceServices({
        profileDetails: cleanUpdates.profileDetails
      });
    }
  }

  const hasProfileDetailsPatch = Object.prototype.hasOwnProperty.call(
    cleanUpdates,
    "profileDetailsPatch"
  );
  const profileDetailsPatch = hasProfileDetailsPatch
    ? cleanUpdates.profileDetailsPatch
    : undefined;
  if (hasProfileDetailsPatch) {
    delete cleanUpdates.profileDetailsPatch;

    if (
      !Object.prototype.hasOwnProperty.call(cleanUpdates, "professionalBio") &&
      Object.prototype.hasOwnProperty.call(profileDetailsPatch, "professionalBio")
    ) {
      cleanUpdates.professionalBio = extractBioText(
        profileDetailsPatch.professionalBio
      );
    }
  }

  const hasPortfolioProjectsUpdate = Object.prototype.hasOwnProperty.call(
    cleanUpdates,
    "portfolioProjects"
  );
  const resolvedPortfolioProjectsUpdate = hasPortfolioProjectsUpdate
    ? cleanUpdates.portfolioProjects
    : undefined;
  if (hasPortfolioProjectsUpdate) {
    delete cleanUpdates.portfolioProjects;
  }

  const selectedOnboardingRole = cleanUpdates.onboardingRole || null;
  if (selectedOnboardingRole) {
    delete cleanUpdates.onboardingRole;
  }

  if (
    !Object.prototype.hasOwnProperty.call(cleanUpdates, "avatar") &&
    cleanUpdates.profileDetails?.identity
  ) {
    const derivedAvatar = extractAvatarUrl(
      cleanUpdates.profileDetails.identity.profilePhoto
    );
    if (derivedAvatar) {
      cleanUpdates.avatar = derivedAvatar;
    }
  }

  if (
    !cleanUpdates.resume &&
    cleanUpdates.profileDetails
  ) {
    const derivedResume =
      cleanUpdates.profileDetails.resume ||
      cleanUpdates.profileDetails.identity?.resume ||
      cleanUpdates.profileDetails.onboardingDraft?.basicProfileForm?.resumeUrl ||
      (typeof cleanUpdates.profileDetails.onboardingDraft?.basicProfileForm?.resume === "string"
        ? cleanUpdates.profileDetails.onboardingDraft.basicProfileForm.resume
        : cleanUpdates.profileDetails.onboardingDraft?.basicProfileForm?.resume?.url);
    if (derivedResume && typeof derivedResume === "string") {
      cleanUpdates.resume = derivedResume.trim();
    }
  }

  const userUpdateKeys = new Set([
    "fullName",
    "email",
    "phoneNumber",
    "avatar",
    "onboardingComplete"
  ]);

  const userUpdates = {};
  const freelancerProfileUpdates = {};
  Object.entries(cleanUpdates).forEach(([key, value]) => {
    if (key === "phoneNumber") {
      userUpdates.phoneNumber = value;
      userUpdates.phone = value;
      return;
    }
    if (userUpdateKeys.has(key)) {
      userUpdates[key] = value;
      return;
    }
    freelancerProfileUpdates[key] = value;
  });

  if (freelancerProfileUpdates.state) {
    if (!freelancerProfileUpdates.city) {
      freelancerProfileUpdates.city = freelancerProfileUpdates.state;
    }
    delete freelancerProfileUpdates.state;
  }
  if (freelancerProfileUpdates.location) {
    delete freelancerProfileUpdates.location;
  }

  const hasProfileDetailsUpdate = Object.prototype.hasOwnProperty.call(
    freelancerProfileUpdates,
    "profileDetails"
  );

  let updatedUser = null;

  try {
    updatedUser = await prisma.$transaction(async (tx) => {
    let user = await tx.user.findUnique(
      withFreelancerProfileInclude({
        where: { id: userId }
      })
    );

    if (!user) {
      throw new AppError("User not found", 404);
    }


    if (Object.prototype.hasOwnProperty.call(userUpdates, "phoneNumber")) {
      await assertPhoneNumberAvailableForUser({
        tx,
        userId: user.id,
        phoneNumber: userUpdates.phoneNumber
      });
    }

    const roleUpdates = {};
    if (selectedOnboardingRole) {
      const currentPrimaryRole = normalizeRoleValue(user.role);
      const currentRoles = Array.isArray(user.roles)
        ? user.roles.map((entry) => normalizeRoleValue(entry)).filter(Boolean)
        : [];
      const hasPrivilegedRole =
        ["ADMIN", "PROJECT_MANAGER"].includes(currentPrimaryRole) ||
        currentRoles.some((entry) => ["ADMIN", "PROJECT_MANAGER"].includes(entry));

      if (!hasPrivilegedRole) {
        const nextRoles = isPhoneOnlyEmail(user.email)
          ? [selectedOnboardingRole]
          : Array.from(
              new Set([
                ...currentRoles,
                ...(currentPrimaryRole ? [currentPrimaryRole] : []),
                selectedOnboardingRole
              ])
            );

        roleUpdates.role = selectedOnboardingRole;
        roleUpdates.roles = nextRoles;

        if (selectedOnboardingRole === "FREELANCER") {
          roleUpdates.status = "PENDING_APPROVAL";
          roleUpdates.onboardingComplete = false;
        } else if (user.status !== "SUSPENDED") {
          roleUpdates.status = "ACTIVE";
        }
      }
    }

    const mergedUserUpdates = {
      ...userUpdates,
      ...roleUpdates
    };

    if (Object.keys(mergedUserUpdates).length) {
      user = await tx.user.update(
        withFreelancerProfileInclude({
          where: { id: userId },
          data: mergedUserUpdates
        })
      );
    }

    const existingFreelancerProfile = resolveFreelancerProfileRecord(user);
    const nextFreelancerProfileUpdates = { ...freelancerProfileUpdates };
    let resolvedProfileDetails = normalizeFreelancerProfileDetails(existingFreelancerProfile.profileDetails);
    if (hasProfileDetailsUpdate) {
      resolvedProfileDetails = mergeProfileDetailsPatch(
        resolvedProfileDetails,
        nextFreelancerProfileUpdates.profileDetails
      );
      nextFreelancerProfileUpdates.profileDetails = resolvedProfileDetails;
    }
    const shouldApplyProfileDetailsPatch =
      hasProfileDetailsPatch && isPlainObject(profileDetailsPatch);
    if (shouldApplyProfileDetailsPatch) {
      resolvedProfileDetails = mergeProfileDetailsPatch(
        resolvedProfileDetails,
        profileDetailsPatch
      );
      nextFreelancerProfileUpdates.profileDetails = resolvedProfileDetails;
    }

    let resolvedServices = Object.prototype.hasOwnProperty.call(
      nextFreelancerProfileUpdates,
      "services"
    )
      ? nextFreelancerProfileUpdates.services
      : existingFreelancerProfile.services;
    const hasServicesUpdate = Object.prototype.hasOwnProperty.call(
      nextFreelancerProfileUpdates,
      "services"
    );
    const hasAnyProfileDetailsUpdate =
      hasProfileDetailsUpdate || shouldApplyProfileDetailsPatch;
    const profileDetailsPatchTouchesMarketplace =
      shouldApplyProfileDetailsPatch &&
      profileDetailsPatchHasAny(profileDetailsPatch, ["services", "serviceDetails"]);
    const profileDetailsPatchTouchesProjects =
      profileDetailsPatchTouchesMarketplace ||
      (shouldApplyProfileDetailsPatch &&
        profileDetailsPatchHasAny(profileDetailsPatch, ["portfolioProjects"]));
    const profileDetailsPatchTouchesSkills =
      profileDetailsPatchTouchesMarketplace ||
      (shouldApplyProfileDetailsPatch &&
        profileDetailsPatchHasAny(profileDetailsPatch, ["skills", "skillLevels"]));
    const shouldSyncFreelancerProfileDetails =
      hasAnyProfileDetailsUpdate || hasServicesUpdate;

    let marketplaceHierarchy = null;
    if (hasProfileDetailsUpdate || profileDetailsPatchTouchesMarketplace) {
      marketplaceHierarchy = await loadMarketplaceHierarchySnapshot(tx);
      const canonicalProfileDetails = buildCanonicalProfileDetails({
        profileDetails: resolvedProfileDetails,
        serviceRows: marketplaceHierarchy.serviceRows,
        toolRows: marketplaceHierarchy.toolRows
      });

      nextFreelancerProfileUpdates.profileDetails = canonicalProfileDetails;
      resolvedProfileDetails = canonicalProfileDetails;
      nextFreelancerProfileUpdates.services = Array.isArray(canonicalProfileDetails.services)
        ? canonicalProfileDetails.services
        : [];
      resolvedServices = nextFreelancerProfileUpdates.services;

      const primarySnapshot = buildPrimaryServiceSnapshot({
        profileDetails: canonicalProfileDetails,
        subCategoryRows: marketplaceHierarchy.subCategoryRows,
        existingValues: existingFreelancerProfile
      });

      Object.assign(nextFreelancerProfileUpdates, primarySnapshot);
    }

    const resolvedPortfolioProjects = hasPortfolioProjectsUpdate
      ? resolvedPortfolioProjectsUpdate
      : normalizePortfolioProjects(resolvedProfileDetails?.portfolioProjects);

    if (hasPortfolioProjectsUpdate && resolvedPortfolioProjects.length) {
      resolvedProfileDetails = mergePortfolioProjectsIntoServiceDetails({
        profileDetails: resolvedProfileDetails,
        portfolioProjects: resolvedPortfolioProjects
      });
      nextFreelancerProfileUpdates.profileDetails = resolvedProfileDetails;
      resolvedServices = Array.isArray(resolvedProfileDetails.services)
        ? resolvedProfileDetails.services
        : resolvedServices;
      if (Array.isArray(resolvedServices) && resolvedServices.length) {
        nextFreelancerProfileUpdates.services = resolvedServices;
      }
    }

    if (Object.keys(nextFreelancerProfileUpdates).length) {
      await upsertFreelancerProfile({
        tx,
        userId: user.id,
        updates: nextFreelancerProfileUpdates
      });
    }

    if (shouldSyncFreelancerProfileDetails) {
      await syncFreelancerProfileDetails({
        tx,
        userId: user.id,
        profileDetails: resolvedProfileDetails,
        portfolioProjects: resolvedPortfolioProjects,
        services: resolvedServices
      });
    }

    const profileServiceDetails =
      resolvedProfileDetails?.serviceDetails &&
      typeof resolvedProfileDetails.serviceDetails === "object"
        ? resolvedProfileDetails.serviceDetails
        : null;
    const profileServiceCount = profileServiceDetails
      ? Object.keys(profileServiceDetails).length
      : 0;
    const profileRoleSignal = String(resolvedProfileDetails?.role || "")
      .trim()
      .toLowerCase();
    const hasFreelancerIntent =
      profileServiceCount > 0 ||
      (Array.isArray(resolvedServices) && resolvedServices.length > 0) ||
      ["freelancer", "individual", "agency", "part_time", "part-time"].includes(
        profileRoleSignal
      );

    if (hasFreelancerIntent && !hasRole(user, "FREELANCER")) {
      const currentRoles = Array.isArray(user.roles)
        ? user.roles.map((entry) => normalizeRoleValue(entry)).filter(Boolean)
        : [];
      const nextRoles = Array.from(new Set([...currentRoles, "FREELANCER"]));

      user = await tx.user.update(
        withFreelancerProfileInclude({
          where: { id: user.id },
          data: {
            roles: nextRoles,
            status: "PENDING_APPROVAL"
          }
        })
      );
    }

    const isFreelancerUser = hasRole(user, "FREELANCER");

    const shouldSyncFreelancerProjects =
      isFreelancerUser &&
      (hasProfileDetailsUpdate ||
        profileDetailsPatchTouchesProjects ||
        hasPortfolioProjectsUpdate);

    if (shouldSyncFreelancerProjects) {
      const normalizedProjects = deriveFreelancerProjects({
        profileDetails: resolvedProfileDetails,
        portfolioProjects: resolvedPortfolioProjects
      });

      await replaceFreelancerProjects(user.id, normalizedProjects, tx);
    }

    const shouldSyncMarketplace =
      isFreelancerUser &&
      (hasProfileDetailsUpdate ||
        profileDetailsPatchTouchesMarketplace ||
        hasServicesUpdate ||
        Object.prototype.hasOwnProperty.call(userUpdates, "onboardingComplete"));

    if (shouldSyncMarketplace) {
      const marketplaceServices = deriveMarketplaceServices({
        profileDetails: resolvedProfileDetails,
        services: resolvedServices
      });
      await upsertMarketplaceEntry({
        tx,
        freelancerId: user.id,
        services: marketplaceServices,
        profileDetails: resolvedProfileDetails
      });
    }

    const shouldSyncFreelancerSkills =
      hasProfileDetailsUpdate ||
      profileDetailsPatchTouchesSkills ||
      hasServicesUpdate;

    if (shouldSyncFreelancerSkills) {
      if (!marketplaceHierarchy) {
        marketplaceHierarchy = await loadMarketplaceHierarchySnapshot(tx);
      }

      const freelancerSkillRows = buildFreelancerSkillRows({
        userId: user.id,
        profileDetails: resolvedProfileDetails,
        serviceRows: marketplaceHierarchy.serviceRows,
        toolRows: marketplaceHierarchy.toolRows
      });

      await tx.freelancerSkill.deleteMany({
        where: { userId: user.id }
      });

      if (freelancerSkillRows.length > 0) {
        await tx.freelancerSkill.createMany({
          data: freelancerSkillRows,
          skipDuplicates: true
        });
      }
    }

    return tx.user.findUnique(
      withFreelancerProfileInclude({
        where: { id: user.id }
      })
    );
    }, {
      maxWait: UPDATE_USER_PROFILE_TRANSACTION_MAX_WAIT_MS,
      timeout: UPDATE_USER_PROFILE_TRANSACTION_TIMEOUT_MS
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new AppError("This email is already in use.", 409);
    }

    throw error;
  }

  return sanitizeUser(updatedUser);
};

export const createUser = async (payload) => {
  const user = await createUserRecord(payload);
  return sanitizeUser(user);
};

export const registerUser = async (payload) => {
  const normalizedEmail = String(payload.email || "").toLowerCase().trim();
  const normalizedRole = normalizeRoleValue(payload.role) || "FREELANCER";
  const otpCode = crypto.randomInt(100000, 999999).toString();
  const otpExpires = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);
  let reusedPendingUser = false;

  const buildPendingRoles = (currentRoles = []) => {
    const normalizedCurrentRoles = Array.isArray(currentRoles)
      ? currentRoles.map((entry) => normalizeRoleValue(entry)).filter(Boolean)
      : [];
    const nextRoles = Array.from(new Set([...normalizedCurrentRoles, normalizedRole]));
    return nextRoles.length ? nextRoles : [normalizedRole];
  };

  const refreshPendingUser = async (pendingUser) =>
    prisma.user.update(
      withFreelancerProfileInclude({
        where: { id: pendingUser.id },
        data: {
          fullName:
            String(payload.fullName || pendingUser.fullName || "").trim() ||
            pendingUser.fullName,
          passwordHash: await hashUserPassword(payload.password),
          role: normalizedRole,
          roles: buildPendingRoles(pendingUser.roles),
          status: normalizedRole === "FREELANCER" ? "PENDING_APPROVAL" : "ACTIVE",
          onboardingComplete: payload.onboardingComplete === true,
          otpCode,
          otpExpires,
          isVerified: false
        }
      })
    );

  let user = await prisma.user.findUnique(
    withFreelancerProfileInclude({
      where: { email: normalizedEmail }
    })
  );

  if (user) {
    if (user.isVerified) {
      throw new AppError("A user with that email already exists", 409);
    }

    assertOtpNotLocked(user);
    reusedPendingUser = true;
    user = await refreshPendingUser(user);
  } else {
    try {
      user = await createUserRecord({
        ...payload,
        email: normalizedEmail,
        role: normalizedRole,
        otpCode,
        otpExpires
      });
    } catch (error) {
      const isDuplicateConflict = error instanceof AppError && error.statusCode === 409;
      if (!isDuplicateConflict) {
        throw error;
      }

      // A concurrent signup likely created the row first. Recover if it's still pending.
      const existingPendingUser = await prisma.user.findUnique(
        withFreelancerProfileInclude({
          where: { email: normalizedEmail }
        })
      );

      if (!existingPendingUser || existingPendingUser.isVerified) {
        throw error;
      }

      reusedPendingUser = true;
      user = await refreshPendingUser(existingPendingUser);
    }
  }
  let otpEmail;
  try {
    otpEmail = await sendOtpEmail({ email: user.email, otpCode });
  } catch (error) {
    throw new AppError(
      `${error?.message || "Unable to send verification code."} Your account is ${reusedPendingUser ? "still" : "now"} pending verification. Please use Resend Code and try again in a moment.`,
      error?.statusCode || 502,
      error?.details
    );
  }

  return {
    message: otpEmail?.delivered
      ? reusedPendingUser
        ? "Account found. A fresh verification code has been sent to your email."
        : "Verification code sent to your email"
      : reusedPendingUser
        ? "Account found. In development mode, use the OTP printed in backend logs."
        : "Account created. In development mode, use the OTP printed in backend logs.",
    email: user.email,
    userId: user.id,
    emailDelivery: otpEmail?.delivered ? "sent" : "not_sent"
  };
};

export const verifyUserOtp = async ({ email, otp }) => {
  const normalizedEmail = String(email || "").toLowerCase().trim();
  const user = await prisma.user.findUnique(
    withFreelancerProfileInclude({
      where: { email: normalizedEmail }
    })
  );

  if (!user) {
    throw new AppError("User not found", 404);
  }

  if (user.isVerified) {
    // Security: never issue a session for an already-verified account without
    // a valid code (previously any caller knowing the email got a token).
    throw new AppError("This email is already verified. Please sign in.", 400);
  }

  await consumeOtpAttemptOrThrow({
    user,
    otp,
    invalidError: new AppError("Invalid verification code", 400),
    missingError: new AppError("Invalid verification request", 400),
    expiredError: new AppError("Verification code expired", 400)
  });

  // Verify user
  const updatedUser = await prisma.user.update(
    withFreelancerProfileInclude({
      where: { id: user.id },
      data: {
        isVerified: true,
        otpCode: null,
        otpExpires: null
      }
    })
  );

  // Send welcome email now that they are verified
  await maybeSendWelcomeEmail(updatedUser);

  return {
    user: sanitizeUser(updatedUser),
    accessToken: issueAccessToken(updatedUser)
  };
};

export const resendOtp = async (email) => {
  const normalizedEmail = String(email || "").toLowerCase().trim();
  const user = await prisma.user.findUnique(
    withFreelancerProfileInclude({
      where: { email: normalizedEmail }
    })
  );

  if (!user) {
    throw new AppError("User not found", 404);
  }

  if (user.isVerified) {
    throw new AppError("Email is already verified", 400);
  }

  assertOtpNotLocked(user);

  // Generate new OTP
  const otpCode = crypto.randomInt(100000, 999999).toString();
  const otpExpires = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);

  // Update user with new OTP
  await prisma.user.update({
    where: { id: user.id },
    data: {
      otpCode,
      otpExpires
    }
  });

  const otpEmail = await sendOtpEmail({
    email: user.email,
    otpCode,
    isResend: true
  });

  return {
    message: otpEmail?.delivered
      ? "New verification code sent to your email"
      : "In development mode, use the OTP printed in backend logs.",
    emailDelivery: otpEmail?.delivered ? "sent" : "not_sent"
  };
};

export const requestEmailSigninOtp = async ({ email, role }) => {
  const normalizedEmail = normalizeOptionalEmail(email);
  const normalizedRole =
    normalizeOnboardingRoleValue(role) || EMAIL_SIGNIN_DEFAULT_ROLE;
  const otpCode = crypto.randomInt(100000, 999999).toString();
  const otpExpires = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);

  let user = await prisma.user.findUnique(
    withFreelancerProfileInclude({
      where: { email: normalizedEmail }
    })
  );

  if (user) {
    assertOtpNotLocked(user);
    user = await prisma.user.update(
      withFreelancerProfileInclude({
        where: { id: user.id },
        data: {
          otpCode,
          otpExpires
        }
      })
    );
  } else {
    const randomPassword = crypto.randomBytes(24).toString("hex");

    user = await createUserRecord({
      email: normalizedEmail,
      fullName: buildEmailSigninFullName(normalizedEmail),
      password: randomPassword,
      role: normalizedRole,
      roles: [normalizedRole],
      otpCode,
      otpExpires,
      onboardingComplete: false
    });
  }

  const otpEmail = await sendOtpEmail({
    email: user.email,
    otpCode,
    purpose: "signin"
  });

  return {
    message: otpEmail?.delivered
      ? "Verification code sent to your email."
      : "In development mode, use the OTP printed in backend logs.",
    email: user.email,
    expiresInMinutes: OTP_TTL_MINUTES,
    emailDelivery: otpEmail?.delivered ? "sent" : "not_sent"
  };
};

export const verifyEmailSigninOtp = async ({ email, otp, role }) => {
  const normalizedEmail = normalizeOptionalEmail(email);
  const otpValue = String(otp || "").trim();
  const invalidCodeError = new AppError(
    "Invalid or expired verification code",
    400
  );

  const user = await prisma.user.findUnique(
    withFreelancerProfileInclude({
      where: { email: normalizedEmail }
    })
  );

  if (!user) {
    throw invalidCodeError;
  }

  await consumeOtpAttemptOrThrow({ user, otp: otpValue, invalidError: invalidCodeError });

  let updatedUser = await prisma.user.update(
    withFreelancerProfileInclude({
      where: { id: user.id },
      data: {
        isVerified: true,
        otpCode: null,
        otpExpires: null
      }
    })
  );

  if (!user.isVerified) {
    await maybeSendWelcomeEmail(updatedUser);
  }

  const requestedRole = normalizeOnboardingRoleValue(role);
  const primaryRole = normalizeRoleValue(updatedUser.role);
  const roles = Array.isArray(updatedUser.roles)
    ? updatedUser.roles.map((entry) => normalizeRoleValue(entry)).filter(Boolean)
    : [];
  const hasPrivilegedRole =
    ["ADMIN", "PROJECT_MANAGER"].includes(primaryRole) ||
    roles.some((entry) => ["ADMIN", "PROJECT_MANAGER"].includes(entry));

  if (requestedRole && !hasPrivilegedRole) {
    updatedUser = await ensureUserRoles(updatedUser, requestedRole);
  }

  const finalRole = resolveActiveUserRole(updatedUser, role);
  const sessionUser = sanitizeUser({ ...updatedUser, role: finalRole });

  return {
    user: sessionUser,
    accessToken: issueAccessToken(updatedUser, finalRole),
    requiresAccountOnboarding: requiresEmailAccountOnboarding(sessionUser)
  };
};

export const requestWhatsappOtp = async ({
  countryCode,
  phoneNumber,
  role,
  requestIp,
  currentUserId
}) => {
  const normalizedPhone = normalizeWhatsappPhone({ countryCode, phoneNumber });
  const ttlMinutes = getWhatsappOtpTtlMinutes();
  const rateLimitKey = buildWhatsappOtpRateLimitKey({
    phone: normalizedPhone,
    requestIp
  });

  consumeOtpRateLimit({
    store: whatsappOtpRequestAttempts,
    key: rateLimitKey,
    maxAttempts: WHATSAPP_OTP_MAX_REQUESTS_PER_WINDOW,
    message: "Too many OTP requests. Please try again later."
  });

  let user = await findUserByLoginPhone(normalizedPhone);

  const otpCode = crypto.randomInt(100000, 999999).toString();
  const otpExpires = new Date(Date.now() + ttlMinutes * 60 * 1000);

  if (currentUserId) {
    const currentUser = await prisma.user.findUnique(
      withFreelancerProfileInclude({
        where: { id: currentUserId }
      })
    );

    if (!currentUser) {
      throw new AppError("User not found", 404);
    }

    if (user && user.id !== currentUser.id) {
      throw new AppError("This login number is already registered.", 409);
    }

    user = currentUser;
    assertOtpNotLocked(user);
    await prisma.user.update({
      where: { id: user.id },
      data: {
        otpCode,
        otpExpires
      }
    });
  } else if (!user) {
    // New phone number - create a phone-only user with the requested role
    user = await createOrUpdatePhoneOnlyUser({
      normalizedPhone,
      role,
      otpCode,
      otpExpires
    });

    console.log(
      `[WhatsApp OTP] Created phone-only login user for ${maskLoginPhone(normalizedPhone)}.`
    );
  } else {
    // Existing user - save OTP and send (role resolution will happen during verification)
    assertOtpNotLocked(user);
    await prisma.user.update({
      where: { id: user.id },
      data: {
        otpCode,
        otpExpires
      }
    });
  }
  const whatsappResult = await sendWhatsappOtp({
    to: normalizedPhone,
    otpCode,
    expiresInMinutes: ttlMinutes
  });

  return {
    message: WHATSAPP_OTP_GENERIC_MESSAGE,
    phone: normalizedPhone,
    expiresInMinutes: ttlMinutes,
    whatsappDelivery: whatsappResult?.delivered ? "accepted" : "not_sent"
  };
};

export const verifyWhatsappOtp = async ({
  countryCode,
  phoneNumber,
  otp,
  role,
  requestIp,
  currentUserId
}) => {
  const normalizedPhone = normalizeWhatsappPhone({ countryCode, phoneNumber });
  const rateLimitKey = buildWhatsappOtpRateLimitKey({
    phone: normalizedPhone,
    requestIp
  });

  consumeOtpRateLimit({
    store: whatsappOtpVerifyAttempts,
    key: rateLimitKey,
    maxAttempts: WHATSAPP_OTP_MAX_VERIFY_ATTEMPTS_PER_WINDOW,
    message: "Too many OTP attempts. Please request a new code.",
    enforceCooldown: false
  });

  // Resolve user from phone for login, or from the active session during account onboarding.
  let user = null;
  if (currentUserId) {
    const existingPhoneUser = await findUserByLoginPhone(normalizedPhone);
    if (existingPhoneUser && existingPhoneUser.id !== currentUserId) {
      throw new AppError("This login number is already registered.", 409);
    }

    user = await prisma.user.findUnique(
      withFreelancerProfileInclude({
        where: { id: currentUserId }
      })
    );
  } else {
    user = await findUserByLoginPhone(normalizedPhone);
  }
  const invalidCodeError = new AppError("Invalid or expired verification code", 400);

  if (!user) {
    throw invalidCodeError;
  }

  await consumeOtpAttemptOrThrow({ user, otp, invalidError: invalidCodeError });

  const userFullName = String(user.fullName || "").trim();
  const shouldStartAccountOnboarding =
    isPhoneOnlyEmail(user.email) &&
    (!userFullName || userFullName === "WhatsApp User");

  let updatedUser = await prisma.user.update(
    withFreelancerProfileInclude({
      where: { id: user.id },
      data: {
        isVerified: true,
        otpCode: null,
        otpExpires: null,
        phoneNumber: user.phoneNumber || normalizedPhone,
        phone: user.phone || normalizedPhone
      }
    })
  );

  if (!user.isVerified && !isPhoneOnlyEmail(user.email)) {
    await maybeSendWelcomeEmail(updatedUser);
  }

  // Use the user's existing role as the authoritative source.
  // The frontend 'role' is only a hint to pick among existing roles.
  const finalRole = resolveActiveUserRole(updatedUser, role);
  const sessionUser = sanitizeUser({ ...updatedUser, role: finalRole });

  whatsappOtpVerifyAttempts.delete(rateLimitKey);

  return {
    user: sessionUser,
    accessToken: issueAccessToken(updatedUser, finalRole),
    requiresAccountOnboarding: shouldStartAccountOnboarding
  };
};

export const authenticateUser = async ({ email, identifier, password, role }) => {
  const rawIdentifier = String(identifier || email || "").trim();
  const normalizedEmail = rawIdentifier.toLowerCase();
  const requestedRole = normalizeRoleValue(role);
  const user = rawIdentifier.includes("@")
    ? await prisma.user.findUnique(
        withFreelancerProfileInclude({
          where: { email: normalizedEmail }
        })
      )
    : await findUserByLoginPhone(rawIdentifier);

  let isValid =
    user?.passwordHash && password
      ? await verifyPassword(password, user.passwordHash)
      : false;

  if (!isValid && user?.passwordHash && password) {
    const legacyValid = await verifyLegacyPassword(password, user.passwordHash);
    if (legacyValid) {
      isValid = true;
      await prisma.user.update({
        where: { id: user.id },
        data: {
          passwordHash: await hashPassword(password)
        }
      });
    }
  }

  if (!isValid) {
    console.warn("[Auth Login] Invalid credentials", {
      identifier: maskLoginIdentifier(rawIdentifier),
      requestedRole: requestedRole || null,
      userFound: Boolean(user),
    });
    throw new AppError("Invalid email, phone number, or password", 401);
  }

  if (!user.isVerified) {
    console.warn("[Auth Login] Blocked unverified account", {
      identifier: maskLoginIdentifier(rawIdentifier),
      userId: user.id,
      requestedRole: requestedRole || null,
      primaryRole: normalizeRoleValue(user.role),
      roles: Array.isArray(user.roles) ? user.roles : [],
    });
    // Resend OTP for unverified users
    const otpCode = crypto.randomInt(100000, 999999).toString();
    const otpExpires = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        otpCode,
        otpExpires
      }
    });

    const otpEmail = await sendOtpEmail({ email: user.email, otpCode });

    // Return special response indicating verification is needed
    return {
      requiresVerification: true,
      email: user.email,
      message: otpEmail?.delivered
        ? "Please verify your email. A new verification code has been sent."
        : "Please verify your email. In development mode, use the OTP printed in backend logs.",
      emailDelivery: otpEmail?.delivered ? "sent" : "not_sent"
    };
  }

  const updatedUser = await ensureUserRoles(user, role);
  const roles = Array.isArray(updatedUser?.roles)
    ? updatedUser.roles.map((entry) => normalizeRoleValue(entry)).filter(Boolean)
    : [];
  const activeRole = requestedRole && roles.includes(requestedRole)
    ? requestedRole
    : normalizeRoleValue(updatedUser?.role) || "FREELANCER";
  const sessionUser = sanitizeUser({ ...updatedUser, role: activeRole });

  console.log("[Auth Login] Role resolution", {
    identifier: maskLoginIdentifier(rawIdentifier),
    userId: updatedUser?.id || null,
    requestedRole: requestedRole || null,
    primaryRole: normalizeRoleValue(updatedUser?.role) || null,
    roles,
    activeRole,
    isVerified: Boolean(updatedUser?.isVerified),
    status: updatedUser?.status || null,
  });

  return {
    user: sessionUser,
    accessToken: issueAccessToken(updatedUser, activeRole)
  };
};

export const authenticateWithGoogle = async ({ token, role, mode }) => {
  const { verifyFirebaseToken } = await import("../../lib/firebase-admin.js");
  const normalizedRole = typeof role === "string" ? role.toUpperCase() : null;
  const requestedRole = ["CLIENT", "FREELANCER"].includes(normalizedRole)
    ? normalizedRole
    : null;
  const authMode = normalizeGoogleAuthMode(mode);

  // Verify token with Firebase
  const decodedToken = await verifyFirebaseToken(token);
  const { email, name, picture } = decodedToken;
  const googleAvatar = extractAvatarUrl(picture);

  if (!email) {
    throw new AppError("Google account does not have an email address", 400);
  }
  const normalizedEmail = String(email).toLowerCase().trim();

  // Check if user exists
  let user = await prisma.user.findUnique(
    withFreelancerProfileInclude({
      where: { email: normalizedEmail }
    })
  );

  if (!user) {
    if (authMode !== "signup") {
      throw new AppError(
        "No account found for this Google email. Please sign up first.",
        404
      );
    }

    // Create new user
    // Generate a random password since they use Google auth
    const randomPassword = crypto.randomBytes(16).toString("hex");
    const initialRole = requestedRole || "CLIENT";

    user = await prisma.user.create(
      withFreelancerProfileInclude({
        data: {
          email: normalizedEmail,
          fullName: name || email.split("@")[0],
          passwordHash: await hashUserPassword(randomPassword), // We still set a password to avoid null constraints if any
          role: initialRole, // Default to CLIENT if not specified in request
          roles: [initialRole],
          isVerified: true, // Google users are verified by definition
          avatar: googleAvatar,
          otpCode: null,
          otpExpires: null,
          status: initialRole === "FREELANCER" ? "PENDING_APPROVAL" : "ACTIVE"
        }
      })
    );

    await maybeSendWelcomeEmail(user);
  } else {
    // If user exists but is not verified, verify them since they used Google
    if (!user.isVerified) {
      user = await prisma.user.update(
        withFreelancerProfileInclude({
          where: { id: user.id },
          data: { isVerified: true }
        })
      );
    }

    const currentPrimaryRole = normalizeRoleValue(user.role);
    const allowRequestedRole =
      requestedRole &&
      !["ADMIN", "PROJECT_MANAGER"].includes(currentPrimaryRole || "");
    user = await ensureUserRoles(user, allowRequestedRole ? requestedRole : null);

    const currentProfileDetails = resolveFreelancerProfileDetails(user);
    const existingAvatar =
      extractAvatarUrl(user?.avatar) ||
      extractAvatarUrl(currentProfileDetails?.identity?.profilePhoto);
    if (googleAvatar && !existingAvatar) {
      user = await prisma.user.update(
        withFreelancerProfileInclude({
          where: { id: user.id },
          data: { avatar: googleAvatar }
        })
      );
    }
  }

  const roles = Array.isArray(user?.roles)
    ? user.roles.map((entry) => normalizeRoleValue(entry)).filter(Boolean)
    : [];
  const activeRole = requestedRole && roles.includes(requestedRole)
    ? requestedRole
    : normalizeRoleValue(user?.role) || "FREELANCER";
  const sessionUser = sanitizeUser({ ...user, role: activeRole });

  return {
    user: sessionUser,
    accessToken: issueAccessToken(user, activeRole)
  };
};

export const getUserById = async (id) => {
  const user = await prisma.user.findUnique(
    withFreelancerProfileInclude({
      where: { id },
      include: {
        marketplace: {
          select: {
            serviceKey: true,
            service: true,
            serviceDetails: true,
          },
        },
        freelancerProjects: {
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
          select: {
            serviceKey: true,
            serviceName: true,
            title: true,
            description: true,
            link: true,
            fileUrl: true,
            fileName: true,
            role: true,
            timeline: true,
            budget: true,
            tags: true,
            techStack: true,
            sortOrder: true,
          },
        },
      },
    })
  );

  if (!user) {
    throw new AppError("User not found", 404);
  }

  return sanitizeUser(user);
};

export const getUserByEmail = async (email) => {
  if (!email) return null;
  const user = await prisma.user.findUnique(
    withFreelancerProfileInclude({
      where: { email: String(email).trim().toLowerCase() },
      include: {
        marketplace: {
          select: {
            serviceKey: true,
            service: true,
            serviceDetails: true,
          },
        },
        freelancerProjects: {
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
          select: {
            serviceKey: true,
            serviceName: true,
            title: true,
            description: true,
            link: true,
            fileUrl: true,
            fileName: true,
            role: true,
            timeline: true,
            budget: true,
            tags: true,
            techStack: true,
            sortOrder: true,
          },
        },
      },
    })
  );

  if (!user) {
    return null;
  }

  return sanitizeUser(user);
};

const createUserRecord = async (payload) => {
  try {
    const normalizedEmail = String(payload.email || "").toLowerCase().trim();
    const normalizedRole = (payload.role || "FREELANCER").toUpperCase();
    const normalizedFreelancerProfile = normalizeFreelancerProfileDetails(
      payload.freelancerProfile
    );
    const explicitAvatar = extractAvatarUrl(payload.avatar);
    const identityAvatar = extractAvatarUrl(
      normalizedFreelancerProfile?.identity?.profilePhoto
    );
    const resolvedAvatar = explicitAvatar || identityAvatar || null;
    const normalizedPortfolioProjects = normalizePortfolioProjects(
      payload.portfolioProjects
    );
    const normalizedServices = deriveMarketplaceServices({
      profileDetails: normalizedFreelancerProfile,
      services: payload.services
    });
    const normalizedWorkExperience = normalizeWorkExperienceEntries(
      payload.workExperience
    );
    const parsedExperienceYears = Number(payload.experienceYears);
    const normalizedExperienceYears =
      Number.isFinite(parsedExperienceYears) && parsedExperienceYears >= 0
        ? Math.round(parsedExperienceYears)
        : 0;
    const freelancerProfileData = {
      companyName: String(payload.companyName || "").trim() || null,
      professionalBio: extractBioText(payload.bio),
      experienceYears: normalizedExperienceYears,
      workExperience: normalizedWorkExperience,
      services: normalizedServices,
      resume: payload.resume || null
    };
    const hasFreelancerProfileData =
      normalizedRole === "FREELANCER" ||
      Object.keys(normalizedFreelancerProfile || {}).length > 0 ||
      freelancerProfileData.services.length > 0 ||
      freelancerProfileData.workExperience.length > 0;
    const roles = Array.isArray(payload.roles) && payload.roles.length
      ? Array.from(new Set(payload.roles.map((role) => String(role).toUpperCase())))
      : [normalizedRole];
    const user = await prisma.user.create(
      withFreelancerProfileInclude({
        data: {
          email: normalizedEmail,
          fullName: payload.fullName,
          passwordHash: await hashUserPassword(payload.password),
          role: normalizedRole,
          roles,
          otpCode: payload.otpCode,
          otpExpires: payload.otpExpires,
          isVerified: false,
          status: normalizedRole === "FREELANCER" ? "PENDING_APPROVAL" : "ACTIVE",
          onboardingComplete: payload.onboardingComplete === true,
          avatar: resolvedAvatar,
          freelancerProfile: hasFreelancerProfileData
            ? {
                create: freelancerProfileData
              }
            : undefined
        }
      })
    );

    if (hasFreelancerProfileData) {
      const profileDetailsForSync = mergePortfolioProjectsIntoServiceDetails({
        profileDetails: normalizedFreelancerProfile,
        portfolioProjects: normalizedPortfolioProjects
      });

      await syncFreelancerProfileDetails({
        userId: user.id,
        profileDetails: profileDetailsForSync,
        portfolioProjects: normalizedPortfolioProjects,
        services: normalizedServices
      });
    }

    const hydratedUser = await prisma.user.findUnique(
      withFreelancerProfileInclude({
        where: { id: user.id }
      })
    );

    if (normalizedRole === "FREELANCER") {
      const mergedProfileDetailsForProjects = mergePortfolioProjectsIntoServiceDetails({
        profileDetails: normalizedFreelancerProfile,
        portfolioProjects: normalizedPortfolioProjects
      });
      const normalizedProjects = deriveFreelancerProjects({
        profileDetails: mergedProfileDetailsForProjects,
        portfolioProjects: normalizedPortfolioProjects
      });
      await replaceFreelancerProjects(user.id, normalizedProjects);

      const marketplaceServices = deriveMarketplaceServices({
        profileDetails: mergedProfileDetailsForProjects,
        services: normalizedServices
      });
      await upsertMarketplaceEntry({
        freelancerId: user.id,
        services: marketplaceServices,
        profileDetails: mergedProfileDetailsForProjects
      });
    }

    // Don't send welcome email yet, wait for verification
    // await maybeSendWelcomeEmail(user);

    return hydratedUser || user;
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new AppError("A user with that email already exists", 409);
    }

    throw error;
  }
};

const hashUserPassword = async (password) => {
  if (!password) {
    throw new AppError("Password is required", 400);
  }

  return hashPassword(password);
};

const maybeSendWelcomeEmail = async (user) => {
  if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) {
    return;
  }

  try {
    const resend = ensureResendClient();
    await resend.emails.send({
      from: env.RESEND_FROM_EMAIL,
      to: user.email,
      subject: "Welcome to the Freelancer platform",
      html: `<p>Hi ${user.fullName},</p><p>Thanks for joining the platform as a ${user.role.toLowerCase()}!</p>`
    });
  } catch (emailError) {
    console.warn("Unable to send welcome email via Resend:", emailError);
  }
};

export const sanitizeUser = (user) => {
  if (!user) {
    return user;
  }

  // Strip secrets (password hash, OTP/reset tokens, OAuth tokens) from API output.
  /* eslint-disable no-unused-vars */
  const {
    passwordHash,
    freelancerProfile,
    otpCode,
    otpExpires,
    resetPasswordToken,
    resetPasswordExpires,
    githubAccessToken,
    ...safeUser
  } = user;
  /* eslint-enable no-unused-vars */
  const resolvedFreelancerProfile = resolveFreelancerProfileRecord({
    ...safeUser,
    freelancerProfile
  });
  const resolvedProfileDetails = resolvedFreelancerProfile.profileDetails;
  const identityAvatar = extractAvatarUrl(
    resolvedProfileDetails?.identity?.profilePhoto
  );
  const identityLocation = buildLocationFromIdentity(resolvedProfileDetails?.identity);
  const identityJobTitle = buildJobTitleFromIdentity(resolvedProfileDetails?.identity);
  const normalizedRole = normalizeRoleValue(safeUser.role) || "FREELANCER";
  const roles = Array.isArray(safeUser.roles)
    ? safeUser.roles.map((role) => normalizeRoleValue(role)).filter(Boolean)
    : [];
  const mergedRoles = roles.includes(normalizedRole)
    ? roles
    : [...roles, normalizedRole];
  const isFreelancerProfile =
    normalizedRole === "FREELANCER" || mergedRoles.includes("FREELANCER");
  const profileDerivedSkills = extractSkillsFromProfileDetails(
    resolvedProfileDetails,
    { strictTech: true, max: 120 }
  );
  const mergedSkills = normalizeSkills(profileDerivedSkills, {
    strictTech: true,
    max: 120
  });
  const profileSkillFallback = Array.isArray(resolvedProfileDetails?.skills)
    ? resolvedProfileDetails.skills
    : [];
  const fallbackSkills = normalizeSkills(
    profileSkillFallback,
    { strictTech: false, max: 120 }
  );
  const normalizedWorkExperience = normalizeWorkExperienceEntries(
    resolvedFreelancerProfile.workExperience
  );
  const profileDerivedWorkExperience = buildWorkExperienceFromProfileDetails(
    resolvedProfileDetails
  );
  const mergedWorkExperience = normalizedWorkExperience.length
    ? normalizedWorkExperience
    : profileDerivedWorkExperience;
  const resolvedServices = deriveMarketplaceServices({
    profileDetails: resolvedProfileDetails,
    services: resolvedFreelancerProfile.services
  });
  const candidatePortfolioProjects = [
    ...(Array.isArray(safeUser.portfolioProjects) ? safeUser.portfolioProjects : []),
    ...(Array.isArray(safeUser.freelancerProjects) ? safeUser.freelancerProjects : []),
    ...(Array.isArray(resolvedProfileDetails?.portfolioProjects) ? resolvedProfileDetails.portfolioProjects : []),
    ...(Array.isArray(resolvedFreelancerProfile?.portfolioProjects) ? resolvedFreelancerProfile.portfolioProjects : [])
  ];
  const normalizedPortfolioProjects = normalizePortfolioProjects(
    deriveFreelancerProjects({
      profileDetails: resolvedProfileDetails,
      portfolioProjects: candidatePortfolioProjects
    })
  );
  const resolvedAvatar = safeUser.avatar || identityAvatar || null;
  const freelancerAvatar =
    isFreelancerProfile && !resolvedAvatar
      ? buildFreelancerUnsplashAvatarUrl(safeUser)
      : resolvedAvatar;

  return {
    ...safeUser,
    username:
      resolvedFreelancerProfile.username ||
      normalizeOptionalText(resolvedProfileDetails?.identity?.username) ||
      safeUser.username ||
      null,
    bio:
      resolvedFreelancerProfile.professionalBio ||
      normalizeOptionalText(resolvedProfileDetails?.professionalBio) ||
      null,
    profileDetails: resolvedProfileDetails,
    skills: mergedSkills.length ? mergedSkills : fallbackSkills,
    avatar: freelancerAvatar,
    coverImage: resolvedFreelancerProfile.coverImage || resolvedProfileDetails?.identity?.coverImage || null,
    isVerified: Boolean(resolvedFreelancerProfile.isVerified),
    location: identityLocation || null,
    jobTitle: identityJobTitle || null,
    companyName: resolvedFreelancerProfile.companyName || null,
    openToWork: resolvedFreelancerProfile.openToWork,
    customProjectLimit: resolvedFreelancerProfile.customProjectLimit ?? null,
    rating: resolvedFreelancerProfile.rating ?? 0,
    reviewCount: resolvedFreelancerProfile.reviewCount ?? 0,
    experienceYears: resolvedFreelancerProfile.experienceYears ?? 0,
    services: resolvedServices,
    portfolio: normalizeOptionalText(resolvedProfileDetails?.identity?.portfolioUrl),
    linkedin: normalizeOptionalText(resolvedProfileDetails?.identity?.linkedinUrl),
    github: normalizeOptionalText(resolvedProfileDetails?.identity?.githubUrl),
    portfolioProjects: normalizedPortfolioProjects,
    resume: resolvedFreelancerProfile.resume || null,
    serviceTitle: resolvedFreelancerProfile.serviceTitle || null,
    serviceCategory: resolvedFreelancerProfile.serviceCategory || null,
    serviceExperience: resolvedFreelancerProfile.serviceExperience || null,

    serviceDescription: resolvedFreelancerProfile.serviceDescription || null,
    deliveryTimeline: resolvedFreelancerProfile.deliveryTimeline || null,
    startingPrice: resolvedFreelancerProfile.startingPrice || null,
    serviceKeywords: Array.isArray(resolvedFreelancerProfile.serviceKeywords)
      ? resolvedFreelancerProfile.serviceKeywords
      : [],
    serviceMedia: Array.isArray(resolvedFreelancerProfile.serviceMedia)
      ? resolvedFreelancerProfile.serviceMedia
      : [],
    headline: identityJobTitle || safeUser.headline || null,
    workExperience: mergedWorkExperience,
    roles: mergedRoles.length ? mergedRoles : [normalizedRole]
  };
};

const issueAccessToken = (user, activeRole) => {
  const tokenRole = normalizeRoleValue(activeRole) || normalizeRoleValue(user.role);
  return jwt.sign(
    {
      sub: user.id,
      role: tokenRole,
      email: user.email
    },
    env.JWT_SECRET,
    {
      expiresIn: env.JWT_EXPIRES_IN
    }
  );
};

/**
 * Request a password reset - generates token and sends email
 * @param {string} email - User's email address
 * @returns {Promise<{message: string}>}
 */
// Request a password reset
export const requestPasswordReset = async (email) => {
  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase().trim() },
    select: { id: true, email: true }
  });

  if (!user) {
    return { message: "If an account exists with that email, a password reset link has been sent." };
  }

  const resetToken = crypto.randomBytes(32).toString("hex");
  const resetTokenExpiry = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

  // Use raw query to bypass stale Prisma Client definitions
  await prisma.$executeRaw`
    UPDATE "User" 
    SET "resetPasswordToken" = ${resetToken}, 
        "resetPasswordExpires" = ${resetTokenExpiry},
        "updatedAt" = NOW()
    WHERE "id" = ${user.id}
  `;

  const defaultFrontendUrl =
    env.NODE_ENV === "production" ? "https://catalance.in" : "http://localhost:5173";
  const resetUrl = `${env.FRONTEND_URL || defaultFrontendUrl}/reset-password?token=${resetToken}`;
  const emailResult = await sendPasswordResetEmail({
    email: user.email,
    resetUrl
  });

  const response = {
    message: "If an account exists with that email, a password reset link has been sent."
  };

  if (env.NODE_ENV !== "production" && !emailResult?.delivered) {
    response.debugResetUrl = resetUrl;
  }

  return response;
};

export const verifyResetToken = async (token) => {
  if (!token) throw new AppError("Reset token is required", 400);

  // Raw query to find user by token
  const users = await prisma.$queryRaw`
    SELECT * FROM "User" 
    WHERE "resetPasswordToken" = ${token} 
    LIMIT 1
  `;
  const user = users[0];

  if (!user || !user.resetPasswordExpires) {
    return { valid: false };
  }

  const now = new Date();
  // Ensure expiry is a Date object (pg driver returns Date usually)
  const expiry = new Date(user.resetPasswordExpires);

  if (now > expiry) {
    return { valid: false };
  }

  return { valid: true, email: user.email };
};

export const resetPassword = async (token, newPassword) => {
  if (!token) throw new AppError("Reset token is required", 400);
  if (!newPassword || newPassword.length < 8) {
    throw new AppError("Password must be at least 8 characters long", 400);
  }

  const users = await prisma.$queryRaw`
    SELECT * FROM "User" 
    WHERE "resetPasswordToken" = ${token} 
    LIMIT 1
  `;
  const user = users[0];

  if (!user || !user.resetPasswordExpires) {
    throw new AppError("Invalid or expired reset token", 400);
  }

  const now = new Date();
  const expiry = new Date(user.resetPasswordExpires);

  if (now > expiry) {
    throw new AppError("Reset token has expired", 400);
  }

  const newPasswordHash = await hashPassword(newPassword);

  // Raw update to clear token and set password
  await prisma.$executeRaw`
    UPDATE "User"
    SET "passwordHash" = ${newPasswordHash},
        "resetPasswordToken" = NULL,
        "resetPasswordExpires" = NULL,
        "updatedAt" = NOW()
    WHERE "id" = ${user.id}
  `;

  return { message: "Password has been reset successfully" };
};

export const deleteUserService = async (targetId, targetEmail) => {
  // 1. Find all projects owned or managed by targetId
  let projectIds = [];
  try {
    const ownedProjects = await prisma.project.findMany({
      where: {
        OR: [{ ownerId: targetId }, { managerId: targetId }]
      },
      select: { id: true }
    });
    projectIds = ownedProjects.map(p => p.id);
  } catch (err) {
    console.error("Error finding projects:", err.message);
  }

  // 2. Delete milestones approvals related to these projects
  try {
    await prisma.milestoneApproval.deleteMany({
      where: {
        OR: [{ approverId: targetId }, { projectId: { in: projectIds } }]
      }
    });
  } catch (err) {}

  // 3. Delete project tasks
  try {
    await prisma.projectTask.deleteMany({
      where: { projectId: { in: projectIds } }
    });
  } catch (err) {}

  // 4. Delete disputes
  try {
    await prisma.dispute.deleteMany({
      where: {
        OR: [{ raisedById: targetId }, { managerId: targetId }, { projectId: { in: projectIds } }]
      }
    });
  } catch (err) {}

  // 5. Delete appointments
  try {
    await prisma.appointment.deleteMany({
      where: {
        OR: [{ bookedById: targetId }, { managerId: targetId }, { projectId: { in: projectIds } }]
      }
    });
  } catch (err) {}

  // 6. Delete payments
  try {
    await prisma.payment.deleteMany({
      where: {
        OR: [{ freelancerId: targetId }, { projectId: { in: projectIds } }]
      }
    });
  } catch (err) {}

  // 7. Delete proposals
  try {
    await prisma.proposal.deleteMany({
      where: {
        OR: [{ freelancerId: targetId }, { projectId: { in: projectIds } }]
      }
    });
  } catch (err) {}

  // 8. Delete completed projects
  try {
    await prisma.completedProject.deleteMany({
      where: {
        OR: [{ originalProjectId: { in: projectIds } }, { ownerId: targetId }, { managerId: targetId }]
      }
    });
  } catch (err) {}

  // 9. Delete internal reviews
  try {
    await prisma.internalFreelancerReview.deleteMany({
      where: {
        OR: [{ reviewerId: targetId }, { freelancerId: targetId }, { projectId: { in: projectIds } }]
      }
    });
  } catch (err) {}

  // 10. Delete admin escalations
  try {
    await prisma.adminEscalation.deleteMany({
      where: {
        OR: [{ raisedById: targetId }, { projectId: { in: projectIds } }]
      }
    });
  } catch (err) {}

  // 11. Delete projects themselves
  try {
    await prisma.project.deleteMany({
      where: { id: { in: projectIds } }
    });
  } catch (err) {}

  // 12. Delete chat messages and conversations
  try {
    await prisma.chatMessage.deleteMany({ where: { senderId: targetId } });
    await prisma.chatConversation.deleteMany({ where: { createdById: targetId } });
  } catch (err) {}

  // 13. Delete profile updates
  try {
    await prisma.profileUpdateRequest.deleteMany({
      where: { OR: [{ userId: targetId }, { reviewerId: targetId }] }
    });
  } catch (err) {}

  // 14. Delete notifications
  try {
    await prisma.notification.deleteMany({ where: { userId: targetId } });
  } catch (err) {}

  // 15. Delete marketplace entries
  try {
    await prisma.marketplace.deleteMany({ where: { freelancerId: targetId } });
  } catch (err) {}

  // 16. Delete freelancer projects
  try {
    await prisma.freelancerProject.deleteMany({ where: { freelancerId: targetId } });
  } catch (err) {}

  // 17. Delete freelancer skills
  try {
    await prisma.freelancerSkill.deleteMany({ where: { userId: targetId } });
  } catch (err) {}

  // 18. Delete manager availabilities
  try {
    await prisma.managerAvailability.deleteMany({ where: { managerId: targetId } });
  } catch (err) {}

  // 19. Delete engagement data
  try {
    await prisma.engagementAnswerSession.deleteMany({ where: { userId: targetId } });
    await prisma.pointsLedger.deleteMany({ where: { userId: targetId } });
    await prisma.engagementUserBadge.deleteMany({ where: { userId: targetId } });
    await prisma.engagementProcessReport.deleteMany({ where: { userId: targetId } });
    await prisma.engagementPersonalizedQuestion.deleteMany({ where: { userId: targetId } });
    await prisma.engagementProfile.deleteMany({ where: { userId: targetId } });
  } catch (err) {}

  // 20. Delete user profiles
  try {
    await prisma.freelancerProfile.deleteMany({ where: { userId: targetId } });
    await prisma.clientProfile.deleteMany({ where: { userId: targetId } });
    await prisma.managerProfile.deleteMany({ where: { userId: targetId } });
  } catch (err) {}

  // 21. Delete Firebase User
  try {
    const admin = (await import('firebase-admin')).default;
    let initialized = false;
    if (!admin.apps.length) {
      const serviceAccountStr = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
      if (serviceAccountStr) {
        admin.initializeApp({
          credential: admin.credential.cert(JSON.parse(serviceAccountStr)),
          projectId: process.env.FIREBASE_PROJECT_ID || 'catalance-4dc1b',
        });
      } else {
        admin.initializeApp({ projectId: process.env.FIREBASE_PROJECT_ID || 'catalance-4dc1b' });
      }
      initialized = true;
    }
    const userRecord = await admin.auth().getUserByEmail(targetEmail);
    if (userRecord) {
      await admin.auth().deleteUser(userRecord.uid);
      console.log('Successfully deleted user from Firebase:', userRecord.uid);
    }
  } catch (error) {
    if (error.code !== 'auth/user-not-found') {
      console.log('Error deleting from firebase:', error);
    }
  }

  // 22. Finally delete the user!
  await prisma.user.delete({ where: { id: targetId } });
};
