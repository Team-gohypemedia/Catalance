import { asyncHandler } from "../utils/async-handler.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import {
  GST_RATE,
  attachProjectPaymentPlan,
  gstFor,
  readProjectGstSnapshot, // round 8 (B4)
  readProjectPlanSnapshot,
  resolveProjectPaymentPlan,
  withGstSnapshot, // round 8 (B4)
} from "../modules/projects/project-payment-plan.js";
import { paymentPlanSnapshotFor } from "../modules/projects/service-plan-lookup.js";
import { keepCommissionSnapshot, withCommissionSnapshot } from "../modules/projects/commission.js";
import { currentCommissionPercent } from "../modules/projects/commission-setting.js";
import {
  QUOTE_PRICING_PLAN_VERSION,
  isProjectPaidOrActivated,
  presentProjectPricingForViewer,
  resolveFreelancerPayFromClientPrice,
} from "../modules/projects/project-pricing.js";
import {
  PROJECT_STATUS as AI_PM_STATUS,
  RUN_KIND as AI_PM_RUN_KIND,
  isAiPmEnabled,
} from "../modules/ai-pm/constants.js";
import { announcePmProjectUpdate } from "./pm.module.controller.js";
import {
  CLIENT_CREATABLE_PROJECT_STATUSES,
  buildDraftProjectDedupWhere,
  resolveClientProjectStatusUpdateError,
} from "../modules/projects/project-lifecycle.js";
import {
  canRecordPaymentWithoutRazorpay,
  resolveInstallmentPaymentUpdate,
} from "../modules/projects/manual-payment.js";
import {
  autoSendProjectToTopMatches,
  sendProjectToSelectedFreelancers,
} from "../services/proposal-auto-send.service.js";
import { sendNotificationToUser } from "../lib/notification-util.js";
import { notifyAiPmExpertChanged } from "../lib/ai-pm-expert-hook.js"; // WS-E
import { env } from "../config/env.js";
import { getRazorpayClient, hasRazorpayCredentials } from "../lib/razorpay.js";
import {
  buildPhaseOrderMap,
  isCompletedPhaseLockedAfterAdvance,
  isTaskPhaseLockedByPayment,
} from "../../../src/shared/lib/project-verification-gates.js";
import { markFreelancerVerifiedAfterProjectCompletion } from "../lib/freelancer-verification.js";
import { syncFreelancerOpenToWorkStatus } from "../lib/freelancer-open-to-work.js";
import {
  buildProjectProposalJson,
  PROJECT_PROPOSAL_FIELD_KEYS,
  PROJECT_PROPOSAL_LIST_FIELDS,
  PROJECT_PROPOSAL_TEXT_FIELDS,
  extractProjectProposalFields,
  mergeProposalStructureDefinitions,
  resolveProjectAgencyProposalFlag,
} from "../../../src/shared/lib/project-proposal-fields.js";
import { generateFreelancerMatchingJson, generateProjectSopJson } from "../services/ai.service.js";
import { runWithAiContext } from "../lib/ai-usage-context.js";
import { archiveCompletedProject } from "../services/completed-projects.service.js";
import {
  findLeastLoadedActiveProjectManager,
  findBudgetBandProjectManager,
  isProjectManagerEligibleForProject,
} from "../services/project-manager-assignment.service.js";
import { handleProjectPaymentSucceeded } from "../services/project-payment-success.service.js";
import { MANAGER_CHANGE_SOURCE, applyManagerChange } from "../modules/projects/pm-handover.js";
import { recordProjectInstallmentPayment } from "../services/project-installment-payment.service.js";
// Registers the Meta CAPI "Purchase" payment-success hook.
import "../services/meta-purchase-tracking.service.js";
import { buildPurchaseTrackingInfo } from "../lib/meta-capi.js";
import crypto from "crypto";

const MAX_INT = 2147483647; // PostgreSQL INT4 upper bound

const normalizeAmount = (value) => {
  if (value === undefined || value === null) return 0;
  if (typeof value === "number") {
    const parsed = Math.round(value);
    if (parsed < 0) return 0;
    return parsed > MAX_INT ? MAX_INT : parsed;
  }

  if (typeof value === "string") {
    // Strip currency, commas, and pull the first number if a range is provided.
    const sanitized = value
      .replace(/[â‚¹,$\s]/g, "")
      .replace(/[â€“â€”]/g, "-");

    const rangePart = sanitized.includes("-")
      ? sanitized.split("-")[0]
      : sanitized;

    const parsed = Number(rangePart);
    if (!Number.isNaN(parsed)) {
      const rounded = Math.round(parsed);
      if (rounded < 0) return 0;
      return rounded > MAX_INT ? MAX_INT : rounded;
    }
  }

  return 0;
};

const normalizeTaskIdArray = (value) => {
  if (Array.isArray(value)) {
    return value.map((item) => String(item || "").trim()).filter(Boolean);
  }

  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item || "").trim()).filter(Boolean);
      }
    } catch {
      return [];
    }
  }

  return [];
};

const normalizeBudget = (value) => {
  if (value === undefined || value === null) return null;
  if (typeof value === "number") {
    const parsed = Math.round(value);
    if (parsed < 0) return 0;
    return parsed > MAX_INT ? MAX_INT : parsed;
  }

  if (typeof value === "string") {
    // Strip currency symbols, commas, and pull the first number if a range is provided.
    const sanitized = value
      .replace(/[–—]/g, "-")
      .replace(/[^\d.-]/g, "");

    const rangePart = sanitized.includes("-")
      ? sanitized.split("-")[0]
      : sanitized;

    const parsed = Number(rangePart);
    if (!Number.isNaN(parsed)) {
      const rounded = Math.round(parsed);
      if (rounded < 0) return 0;
      return rounded > MAX_INT ? MAX_INT : rounded;
    }
  }

  return null;
};

const extractAvatarUrl = (value) => {
  if (!value) return "";

  if (typeof value === "string") {
    const url = value.trim();
    if (!url || url.startsWith("blob:")) return "";
    return url;
  }

  if (typeof value === "object") {
    return extractAvatarUrl(
      value.uploadedUrl || value.url || value.src || value.value || ""
    );
  }

  return "";
};

const FREELANCER_UNSPLASH_PROFILE_QUERIES = Object.freeze([
  "indian,professional,portrait,headshot",
  "indian,developer,portrait,studio",
  "indian,designer,portrait,office",
  "indian,marketer,portrait,creative",
  "indian,freelancer,portrait,workspace",
  "india,entrepreneur,portrait,natural-light",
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

const PROJECT_PROPOSAL_LIST_FIELD_SET = new Set(PROJECT_PROPOSAL_LIST_FIELDS);
const PROJECT_PROPOSAL_TEXT_FIELD_SET = new Set(PROJECT_PROPOSAL_TEXT_FIELDS);

const normalizeProjectProposalText = (value) => {
  if (value === undefined) return undefined;
  if (value === null) return null;

  const normalized = String(value || "").trim();
  return normalized || null;
};

const normalizeProjectProposalList = (value) => {
  if (value === undefined) return undefined;
  if (value === null) return [];

  if (Array.isArray(value)) {
    return value.map((item) => String(item || "").trim()).filter(Boolean);
  }

  if (typeof value === "string") {
    return value
      .split(/\r?\n|;|,(?=\s*[A-Za-z0-9])/)
      .map((item) => String(item || "").trim())
      .filter(Boolean);
  }

  return [];
};

const hasOwnField = (value, key) =>
  Boolean(value) && Object.prototype.hasOwnProperty.call(value, key);

const normalizeServiceLookupValue = (value = "") =>
  String(value || "")
    .toLowerCase()
    .replace(/[_/\\-]+/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const uniqueTextValues = (values = []) => {
  const seen = new Set();
  const result = [];

  values.forEach((value) => {
    const normalized = String(value || "").trim();
    if (!normalized) return;
    const key = normalized.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(normalized);
  });

  return result;
};

const extractProjectSelectedServiceLookupCandidates = (payload = {}) => {
  const proposalContext =
    payload?.proposalContext && typeof payload.proposalContext === "object" && !Array.isArray(payload.proposalContext)
      ? payload.proposalContext
      : {};
  const directCandidates = [];

  [
    proposalContext?.selectedServiceIds,
    proposalContext?.selectedServiceNames,
    proposalContext?.serviceIds,
    proposalContext?.serviceNames,
  ].forEach((value) => {
    if (Array.isArray(value)) {
      directCandidates.push(...value);
    }
  });

  if (Array.isArray(proposalContext?.selectedServices)) {
    proposalContext.selectedServices.forEach((service) => {
      if (typeof service === "string") {
        directCandidates.push(service);
        return;
      }

      if (service && typeof service === "object") {
        directCandidates.push(
          service.id,
          service.slug,
          service.name,
          service.serviceId,
          service.serviceName,
        );
      }
    });
  }

  return uniqueTextValues(directCandidates);
};

const splitCombinedServiceLookupValue = (value = "") => {
  const normalizedValue = String(value || "").trim();
  if (!normalizedValue) return [];

  const commaSeparatedValues = normalizedValue
    .split(/\s*,\s*/)
    .map((entry) => String(entry || "").trim())
    .filter(Boolean);

  return commaSeparatedValues.length > 1 ? commaSeparatedValues : [normalizedValue];
};

const collectProjectServiceLookupCandidates = ({
  input = {},
  fallback = null,
} = {}) => {
  const lookupCandidates = uniqueTextValues([
    input?.serviceKey,
    input?.serviceType,
    input?.service,
    input?.serviceName,
    input?.category,
    fallback?.serviceKey,
    fallback?.serviceType,
    fallback?.service,
    fallback?.serviceName,
    fallback?.category,
    ...extractProjectSelectedServiceLookupCandidates(input),
    ...extractProjectSelectedServiceLookupCandidates(fallback),
  ]);
  return uniqueTextValues(
    lookupCandidates.flatMap((candidate) => splitCombinedServiceLookupValue(candidate)),
  );
};

const resolveProjectServiceDefinitions = async ({
  input = {},
  fallback = null,
} = {}) => {
  const lookupCandidates = collectProjectServiceLookupCandidates({
    input,
    fallback,
  });
  if (lookupCandidates.length === 0) return null;

  const services = await prisma.service.findMany({
    select: {
      slug: true,
      name: true,
      internalProposalStructure: true,
      proposalStructure: true,
    },
  });
  if (!Array.isArray(services) || services.length === 0) return null;

  const matchedServices = [];
  const matchedServiceSlugs = new Set();

  for (const candidate of lookupCandidates) {
    const normalizedCandidate = normalizeServiceLookupValue(candidate);
    if (!normalizedCandidate) continue;

    const match = services.find((service) => {
      const normalizedSlug = normalizeServiceLookupValue(service?.slug);
      const normalizedName = normalizeServiceLookupValue(service?.name);
      return (
        normalizedSlug === normalizedCandidate
        || normalizedName === normalizedCandidate
      );
    });

    if (match && !matchedServiceSlugs.has(match.slug)) {
      matchedServiceSlugs.add(match.slug);
      matchedServices.push(match);
    }
  }

  return matchedServices;
};

const resolveProjectProposalStructure = async ({
  input = {},
  fallback = null,
} = {}) => {
  const serviceDefinitions = await resolveProjectServiceDefinitions({
    input,
    fallback,
  });

  return {
    serviceDefinitions,
    proposalStructure: mergeProposalStructureDefinitions(
      (serviceDefinitions || []).map(
        (serviceDefinition) =>
          serviceDefinition?.internalProposalStructure
          || serviceDefinition?.proposalStructure
          || "",
      ),
    ),
  };
};

const buildProjectProposalData = (input = {}, { fallback = null, preserveFallback = false } = {}) => {
  const mergedPayload = fallback ? { ...fallback, ...input } : input;
  const extractedFields = extractProjectProposalFields(mergedPayload);
  const proposalData = {};

  PROJECT_PROPOSAL_TEXT_FIELDS.forEach((field) => {
    if (hasOwnField(input, field)) {
      proposalData[field] = normalizeProjectProposalText(input[field]);
      return;
    }

    if (hasOwnField(extractedFields, field)) {
      proposalData[field] = normalizeProjectProposalText(extractedFields[field]);
      return;
    }

    if (preserveFallback && fallback && hasOwnField(fallback, field)) {
      proposalData[field] = normalizeProjectProposalText(fallback[field]);
    }
  });

  PROJECT_PROPOSAL_LIST_FIELDS.forEach((field) => {
    if (hasOwnField(input, field)) {
      proposalData[field] = normalizeProjectProposalList(input[field]);
      return;
    }

    if (hasOwnField(extractedFields, field)) {
      proposalData[field] = normalizeProjectProposalList(extractedFields[field]);
      return;
    }

    if (preserveFallback && fallback && hasOwnField(fallback, field)) {
      proposalData[field] = normalizeProjectProposalList(fallback[field]);
    }
  });

  if (hasOwnField(input, "proposalContent")) {
    proposalData.proposalContent = normalizeProjectProposalText(input.proposalContent);
  } else if (hasOwnField(extractedFields, "proposalContent")) {
    proposalData.proposalContent = normalizeProjectProposalText(extractedFields.proposalContent);
  } else if (preserveFallback && fallback && hasOwnField(fallback, "proposalContent")) {
    proposalData.proposalContent = normalizeProjectProposalText(fallback.proposalContent);
  }

  if (hasOwnField(input, "serviceKey")) {
    proposalData.serviceKey = normalizeProjectProposalText(input.serviceKey);
  } else if (hasOwnField(extractedFields, "serviceKey")) {
    proposalData.serviceKey = normalizeProjectProposalText(extractedFields.serviceKey);
  } else if (preserveFallback && fallback && hasOwnField(fallback, "serviceKey")) {
    proposalData.serviceKey = normalizeProjectProposalText(fallback.serviceKey);
  }

  const proposalJson = buildProjectProposalJson(mergedPayload);
  if (proposalJson) {
    proposalData.proposalJson = proposalJson;
  } else if (preserveFallback && fallback && hasOwnField(fallback, "proposalJson")) {
    proposalData.proposalJson = fallback.proposalJson;
  }

  // Remove fields that are parsed for proposal context but do not exist on the Project model
  delete proposalData.techStack;
  delete proposalData.platformRequirements;

  return proposalData;
};

const hasMeaningfulValue = (value) => {
  if (value === null || value === undefined) return false;
  if (Array.isArray(value)) return value.some((entry) => hasMeaningfulValue(entry));
  if (typeof value === "object") return Object.values(value).some((entry) => hasMeaningfulValue(entry));
  if (typeof value === "number") return Number.isFinite(value);
  return String(value).trim().length > 0;
};

const sortComparableValue = (value) => {
  if (Array.isArray(value)) {
    return value.map((entry) => sortComparableValue(entry));
  }

  if (value && typeof value === "object") {
    return Object.keys(value)
      .sort()
      .reduce((acc, key) => {
        acc[key] = sortComparableValue(value[key]);
        return acc;
      }, {});
  }

  return value;
};

const areComparableValuesEqual = (left, right) =>
  JSON.stringify(sortComparableValue(left)) === JSON.stringify(sortComparableValue(right));

const normalizeComparableProjectFieldValue = (key, value) => {
  if (key === "budget") {
    return normalizeBudget(value);
  }

  if (
    PROJECT_PROPOSAL_TEXT_FIELD_SET.has(key)
    || ["title", "description", "proposalContent", "serviceKey", "serviceType"].includes(key)
  ) {
    return normalizeProjectProposalText(value);
  }

  if (PROJECT_PROPOSAL_LIST_FIELD_SET.has(key)) {
    return normalizeProjectProposalList(value);
  }

  return value ?? null;
};

const hasNormalizedProjectFieldChange = ({ existing = null, updates = {}, key }) => {
  if (!hasOwnField(updates, key)) {
    return false;
  }

  const nextValue = normalizeComparableProjectFieldValue(key, updates[key]);
  const currentValue = normalizeComparableProjectFieldValue(key, existing?.[key]);
  return !areComparableValuesEqual(nextValue, currentValue);
};

const hasProjectProposalPayloadChanges = ({ existing = null, updates = {} } = {}) => {
  const hasProposalInputs =
    hasOwnField(updates, "description")
    || hasOwnField(updates, "proposalContent")
    || hasOwnField(updates, "serviceKey")
    || hasOwnField(updates, "proposalContext")
    || PROJECT_PROPOSAL_FIELD_KEYS.some((field) => hasOwnField(updates, field));

  if (!hasProposalInputs) {
    return false;
  }

  const currentProposalData = buildProjectProposalData(
    {},
    { fallback: existing, preserveFallback: true },
  );
  const nextProposalData = buildProjectProposalData(
    updates,
    { fallback: existing, preserveFallback: true },
  );
  const nextAgencyFlag = resolveProjectAgencyProposalFlag({
    payload: updates,
    fallback: existing,
  });

  const proposalFieldsChanged = PROJECT_PROPOSAL_FIELD_KEYS.some((field) => {
    const currentValue = normalizeComparableProjectFieldValue(
      field,
      currentProposalData[field],
    );
    const nextValue = normalizeComparableProjectFieldValue(
      field,
      nextProposalData[field],
    );
    return !areComparableValuesEqual(nextValue, currentValue);
  });

  return proposalFieldsChanged || nextAgencyFlag !== Boolean(existing?.isAgencyProposal);
};

const buildProjectFreelancerMatchingContext = ({
  input = {},
  proposalData = null,
  fallback = null,
} = {}) => {
  const baseProposalData =
    proposalData && typeof proposalData === "object" ? proposalData : {};
  const mergedPayload = fallback
    ? { ...fallback, ...input, ...baseProposalData }
    : { ...input, ...baseProposalData };
  const budgetSource = hasOwnField(input, "budget")
    ? input.budget
    : hasOwnField(baseProposalData, "budget")
      ? baseProposalData.budget
      : fallback?.budget;

  return {
    ...mergedPayload,
    title: normalizeProjectProposalText(mergedPayload.title),
    description: normalizeProjectProposalText(
      mergedPayload.description
      || baseProposalData.projectOverview
      || baseProposalData.proposalContent
      || fallback?.description
      || "",
    ),
    budget: normalizeBudget(budgetSource),
    proposalContent: normalizeProjectProposalText(
      baseProposalData.proposalContent
      || mergedPayload.proposalContent
      || fallback?.proposalContent
      || "",
    ),
    proposalJson:
      baseProposalData.proposalJson
      || mergedPayload.proposalJson
      || buildProjectProposalJson(mergedPayload),
    serviceKey: normalizeProjectProposalText(mergedPayload.serviceKey),
    serviceType: normalizeProjectProposalText(
      baseProposalData.serviceType
      || mergedPayload.serviceType
      || mergedPayload.serviceName
      || mergedPayload.service
      || "",
    ),
  };
};

const hasFreelancerMatchingSource = (context = {}) =>
  hasMeaningfulValue(context?.title)
  || hasMeaningfulValue(context?.description)
  || hasMeaningfulValue(context?.proposalContent)
  || hasMeaningfulValue(context?.serviceKey)
  || hasMeaningfulValue(context?.serviceType)
  || PROJECT_PROPOSAL_FIELD_KEYS.some((field) => hasMeaningfulValue(context?.[field]))
  || hasMeaningfulValue(context?.proposalJson);

const buildProjectFreelancerMatchingData = async (
  input = {},
  { fallback = null, proposalData = null, preserveFallback = false } = {},
) => {
  const matchingContext = buildProjectFreelancerMatchingContext({
    input,
    proposalData,
    fallback,
  });

  if (!hasFreelancerMatchingSource(matchingContext)) {
    return preserveFallback && fallback && hasOwnField(fallback, "freelancerMatchingJson")
      ? { freelancerMatchingJson: fallback.freelancerMatchingJson }
      : {};
  }

  const freelancerMatchingJson = await generateFreelancerMatchingJson(
    matchingContext,
    [],
    matchingContext.serviceType || "",
    "",
  );

  if (freelancerMatchingJson) {
    return { freelancerMatchingJson };
  }

  return preserveFallback && fallback && hasOwnField(fallback, "freelancerMatchingJson")
    ? { freelancerMatchingJson: fallback.freelancerMatchingJson }
    : {};
};

const buildProjectSopGenerationContext = ({
  input = {},
  proposalData = null,
  fallback = null,
  proposalStructure = "",
} = {}) => {
  const matchingContext = buildProjectFreelancerMatchingContext({
    input,
    proposalData,
    fallback,
  });

  return {
    ...matchingContext,
    category: normalizeProjectProposalText(
      input?.category || fallback?.category || "",
    ),
    proposalStructure: normalizeProjectProposalText(
      proposalStructure || input?.proposalStructure || fallback?.proposalStructure || "",
    ),
    selectedServiceNames: input?.selectedServiceNames || fallback?.selectedServiceNames || [],
    selectedServiceIds: input?.selectedServiceIds || fallback?.selectedServiceIds || [],
  };
};

const shouldRegenerateProjectSop = ({
  existing = null,
  hasRelevantProjectChanges = false,
} = {}) => {
  if (!hasRelevantProjectChanges) {
    return false;
  }

  const existingCustomSop =
    typeof existing?.customSop === "string"
      ? safeJsonParse(existing.customSop, null)
      : existing?.customSop && typeof existing.customSop === "object"
        ? existing.customSop
        : null;
  const hasTrackedTaskProgress =
    normalizeTaskIdArray(existing?.completedTasks).length > 0 ||
    normalizeTaskIdArray(existing?.verifiedTasks).length > 0;

  if (hasTrackedTaskProgress) {
    return false;
  }

  if (!existingCustomSop) {
    return true;
  }

  return String(existingCustomSop?._meta?.source || "").toLowerCase() === "ai";
};

const flattenFreelancerProfile = (freelancer = null) => {
  if (!freelancer || typeof freelancer !== "object") return freelancer;
  const profile =
    freelancer.freelancerProfile && typeof freelancer.freelancerProfile === "object"
      ? freelancer.freelancerProfile
      : {};
  const profileDetails =
    profile.profileDetails && typeof profile.profileDetails === "object"
      ? profile.profileDetails
      : {};
  const profilePhotoAvatar = extractAvatarUrl(profile.profilePhoto);
  const identityAvatar = extractAvatarUrl(profileDetails?.identity?.profilePhoto);
  const resolvedAvatar =
    freelancer.avatar ||
    profilePhotoAvatar ||
    identityAvatar ||
    buildFreelancerUnsplashAvatarUrl(freelancer);
  const hasProfileDetails = Object.keys(profileDetails).length > 0;

  return {
    ...freelancer,
    avatar: resolvedAvatar,
    profileDetails: hasProfileDetails ? profileDetails : undefined,
  };
};

const getProjectFreelancerReviewServiceId = (projectId) =>
  `project:${projectId}`;

const formatProjectFreelancerReview = (review) => {
  if (!review || typeof review !== "object") return null;

  return {
    id: review.id,
    rating: Number(review.rating || 0),
    comment: review.comment || "",
    clientId: review.clientId || null,
    clientName: review.clientName || "Client",
    createdAt: review.createdAt,
  };
};

const hydrateProjectForResponse = (project) => {
  if (!project || typeof project !== "object") return project;
  const safeProject = { ...project };
  delete safeProject.internalReviews;
  delete safeProject.freelancerMatchingJson;

  if (typeof safeProject.customSop === "string") {
    try {
      safeProject.customSop = JSON.parse(safeProject.customSop);
    } catch (e) {
      safeProject.customSop = null;
    }
  }

  return attachProjectPaymentPlan({
    ...safeProject,
    proposals: Array.isArray(safeProject.proposals)
      ? safeProject.proposals.map((proposal) => ({
        ...proposal,
        freelancer: flattenFreelancerProfile(proposal.freelancer),
      }))
      : [],
  });
};

const PROJECT_MANAGER_SELECT = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
  phoneNumber: true,
  avatar: true,
  status: true,
  role: true,
};

const PROJECT_RESPONSE_INCLUDE = {
  owner: {
    select: { id: true, fullName: true, email: true },
  },
  proposals: {
    include: {
      freelancer: {
        select: {
          id: true,
          fullName: true,
          email: true,
          avatar: true,
          freelancerProfile: {
            select: {
              profilePhoto: true,
                  serviceDetails: true,
            },
          },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  },
  manager: {
    select: PROJECT_MANAGER_SELECT,
  },
  disputes: {
    select: { id: true, status: true },
  },
  _count: {
    select: { proposals: true },
  },
};

const MAX_FREELANCER_CHANGE_REQUESTS = 2;
const MAX_PM_DIRECT_REASSIGNMENTS = 2;
const PM_REASSIGNMENT_APPROVAL_SOURCE = "PM_FREELANCER_REASSIGNMENT_APPROVAL";

const getProjectForResponse = (projectId, tx = prisma) =>
  tx.project.findUnique({
    where: { id: projectId },
    include: PROJECT_RESPONSE_INCLUDE,
  });

const canTreatAsIdempotentCompletionRequest = (existingStatus = "", updates = {}) => {
  const normalizedStatus = String(existingStatus || "").toUpperCase();
  const updateKeys = Object.keys(updates || {});
  if (normalizedStatus !== "COMPLETED" || updateKeys.length !== 1) {
    return false;
  }

  return (
    updateKeys[0] === "status" &&
    String(updates?.status || "").toUpperCase() === "COMPLETED"
  );
};

const assertProjectCanBeCompleted = ({
  project = null,
  actorId = "",
  actorRole = "",
} = {}) => {
  if (!project) {
    throw new AppError("Project not found", 404);
  }

  const normalizedActorRole = String(actorRole || "").toUpperCase();
  const isAdmin = normalizedActorRole === "ADMIN";
  const isOwner = String(project.ownerId || "") === String(actorId || "");

  if (!isOwner && !isAdmin) {
    throw new AppError("Only the project owner can complete this project.", 403);
  }

  const completionPlan = resolveProjectPaymentPlan(project);
  const completionPhases = Array.isArray(completionPlan?.phases)
    ? completionPlan.phases
    : [];
  const allPhasesComplete =
    completionPhases.length > 0 &&
    completionPhases.every((phase) => Boolean(phase?.isComplete));

  if (!allPhasesComplete) {
    throw new AppError(
      "All project phases must be verified before marking the project as completed.",
      400,
    );
  }
};

const applyProjectCompletionSideEffects = async ({
  projectId = "",
  acceptedFreelancerId = "",
} = {}) => {
  const normalizedProjectId = String(projectId || "").trim();
  if (!normalizedProjectId) {
    throw new AppError("Project ID is required for completion.", 400);
  }

  await archiveCompletedProject({
    projectId: normalizedProjectId,
  });

  const normalizedFreelancerId = String(acceptedFreelancerId || "").trim();
  if (!normalizedFreelancerId) {
    return;
  }

  try {
    const verified = await markFreelancerVerifiedAfterProjectCompletion(
      normalizedFreelancerId,
    );
    if (verified) {
      console.log(
        `[Verification] Marked freelancer ${normalizedFreelancerId} as verified after project ${normalizedProjectId} completion.`,
      );
    }
  } catch (verificationError) {
    console.error(
      `[Verification] Failed to mark freelancer ${normalizedFreelancerId} as verified after project ${normalizedProjectId} completion:`,
      verificationError,
    );
  }

  await syncFreelancerOpenToWorkStatus(normalizedFreelancerId).catch(() => null);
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

const safeJsonParse = (value, fallback = {}) => {
  if (!value || typeof value !== "string") return fallback;

  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
};

const resolveLatestAssignmentProposal = (project = {}) => {
  const proposals = Array.isArray(project?.proposals) ? project.proposals : [];

  return (
    proposals.find((proposal) => proposal?.status === "ACCEPTED") ||
    proposals.find((proposal) => proposal?.status === "REPLACED") ||
    proposals.find((proposal) => proposal?.status === "REJECTED") ||
    proposals[0] ||
    null
  );
};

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

const buildFreelancerChangeRequestRecord = ({
  reason,
  requestCount,
  requestedById,
  managerId,
  previousFreelancer,
}) => ({
  id: crypto.randomUUID(),
  status: "PENDING",
  requestNumber: requestCount + 1,
  reason,
  requestedById,
  managerId: managerId || null,
  previousFreelancerId: previousFreelancer?.id || null,
  previousFreelancerName: previousFreelancer?.fullName || null,
  requestedAt: new Date().toISOString(),
  resolvedAt: null,
  resolvedById: null,
  replacementFreelancerId: null,
  replacementFreelancerName: null,
});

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

export const createProject = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  const { title, description, budget, status, proposal } = req.body;
  const creator = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  });
  const creatorRole = String(creator?.role || "").toUpperCase();
  const isStaffCreator = ["ADMIN", "SUBADMIN", "PROJECT_MANAGER"].includes(creatorRole);
  const requestedProjectStatus = String(status || "DRAFT").toUpperCase();
  // Clients can only create proposals (DRAFT/OPEN). A project becomes active
  // (IN_PROGRESS) only after the first payment is verified.
  const normalizedProjectStatus =
    isStaffCreator || CLIENT_CREATABLE_PROJECT_STATUSES.has(requestedProjectStatus)
      ? requestedProjectStatus
      : "DRAFT";
  const hasInlineProposal = Boolean(proposal?.coverLetter);

  // Idempotency: saving the same proposal twice (double click, re-save from the
  // chat, draft sync) reuses the existing unpaid draft instead of creating a
  // duplicate project.
  if (!hasInlineProposal) {
    const dedupWhere = buildDraftProjectDedupWhere({ ownerId: userId, title, description });
    const existingDraft = dedupWhere
      ? await prisma.project.findFirst({
        where: { ...dedupWhere, deletedAt: null }, // round 4 (D): a deleted draft is never reused
        orderBy: { createdAt: "desc" },
      })
      : null;

    if (existingDraft) {
      return res.status(200).json({
        data: {
          project: presentProjectPricingForViewer(hydrateProjectForResponse(existingDraft), {
            viewerId: userId,
            viewerRole: creatorRole,
          }),
          proposal: null,
          reused: true,
        },
      });
    }
  }

  const shouldGenerateProjectArtifactsInline =
    normalizedProjectStatus !== "DRAFT";
  const { proposalStructure: resolvedInternalProposalStructure } =
    shouldGenerateProjectArtifactsInline
      ? await resolveProjectProposalStructure({
        input: req.body,
      })
      : { proposalStructure: "" };
  const proposalPayload = resolvedInternalProposalStructure
    ? {
      ...req.body,
      proposalStructure: resolvedInternalProposalStructure,
    }
    : req.body;
  const structuredProposalData = buildProjectProposalData(proposalPayload);
  const isAgencyProposal = resolveProjectAgencyProposalFlag({
    payload: req.body,
  });
  // Project Managers are assigned when the first payment succeeds
  // (see services/project-payment-success.service.js), not at creation.
  const [
    freelancerMatchingData,
    generatedProjectSop,
  ] = shouldGenerateProjectArtifactsInline
    ? await Promise.all([
      buildProjectFreelancerMatchingData(req.body, {
        proposalData: structuredProposalData,
      }),
      generateProjectSopJson(
        buildProjectSopGenerationContext({
          input: proposalPayload,
          proposalData: structuredProposalData,
          proposalStructure: resolvedInternalProposalStructure,
        }),
      ),
    ])
    : [{}, null];

  // The service's payment plan (Admin → Services) is copied onto the new project, so later admin
  // edits never change its payments. Null only on a Prisma client without the column.
  // The commission (Admin → Payout Requests) is copied onto the plan copy too (commission.js), so a
  // later change of the setting never changes this project.
  const paymentPlanSnapshot = withCommissionSnapshot(await paymentPlanSnapshotFor({
    prisma,
    serviceId: req.body?.proposalContext?.serviceId || req.body?.proposalContext?.selectedServiceIds?.[0] || null,
    serviceSlug: structuredProposalData.serviceKey || req.body?.serviceKey || null,
    serviceName: structuredProposalData.serviceType || req.body?.serviceType || req.body?.proposalContext?.serviceName || null,
  }), await currentCommissionPercent());

  const project = await prisma.project.create({
    data: {
      title,
      description,
      budget: normalizeBudget(budget),
      ...structuredProposalData,
      ...freelancerMatchingData,
      isAgencyProposal,
      customSop: generatedProjectSop,
      status: normalizedProjectStatus,
      progress: 0,
      ownerId: userId,
      managerId: null,
      // New client projects use quote pricing (client price = 2x quote).
      // Staff direct assignments keep the legacy amounts they set.
      ...(hasInlineProposal ? {} : { paymentPlanVersion: QUOTE_PRICING_PLAN_VERSION }),
      ...(paymentPlanSnapshot ? { paymentPlan: paymentPlanSnapshot } : {}),
    },
  });

  let createdProposal = null;

  if (proposal?.coverLetter) {
    const freelancerId = proposal.freelancerId || userId;

    createdProposal = await prisma.proposal.create({
      data: {
        coverLetter: proposal.coverLetter,
        amount: normalizeAmount(proposal.amount),
        status: proposal.status || "PENDING",
        freelancerId,
        projectId: project.id,
      },
    });
  }

  if (
    createdProposal?.status === "ACCEPTED" &&
    String(project.status || status || "").toUpperCase() !== "DRAFT"
  ) {
    await syncFreelancerOpenToWorkStatus(createdProposal.freelancerId).catch(() => null);
  }

  res.status(201).json({
    data: {
      project: presentProjectPricingForViewer(hydrateProjectForResponse(project), {
        viewerId: userId,
        viewerRole: creatorRole,
      }),
      proposal: createdProposal,
    },
  });
});

/**
 * Sends the client's proposal to the top matched freelancers (max 5).
 * Replaces the old manual "send to freelancers" step. Idempotent.
 */
export const autoSendProjectProposal = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id } = req.params;

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  const result = await autoSendProjectToTopMatches({ projectId: id, ownerId: userId });
  res.json({ data: result });
});

/** "Find Freelancers": send the proposal to the freelancers the client chose. */
export const sendProjectToFreelancers = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id } = req.params;

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  const result = await sendProjectToSelectedFreelancers({
    projectId: id,
    ownerId: userId,
    freelancerIds: req.body?.freelancerIds,
  });
  res.json({ data: result });
});

export const listProjects = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  if (!prisma) {
    console.error("Prisma client is null in listProjects");
    throw new AppError("Database client not initialized", 500);
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    });

    let where = {};

    if (user?.role === "ADMIN" || user?.role === "SUBADMIN") {
      where = {};
    } else if (user?.role === "PROJECT_MANAGER") {
      where = { managerId: userId };
    } else if (user?.role === "FREELANCER") {
      where = {
        OR: [
          { ownerId: userId },
          { proposals: { some: { freelancerId: userId } } }
        ]
      };
    } else {
      where = { ownerId: userId };
    }

    const projects = await prisma.project.findMany({
      // round 4 (D): deleted / cancelled projects are hidden from every list (admin restores them in Admin → Projects)
      where: { ...where, deletedAt: null },
      include: {
        owner: {
          select: { id: true, fullName: true, email: true },
        },
        proposals: {
          include: {
            freelancer: {
              select: {
                id: true,
                fullName: true,
                email: true,
                avatar: true,
                freelancerProfile: {
                  select: {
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
          select: { id: true, status: true },
        },
        _count: {
          select: { proposals: true },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    const hydratedProjects = projects.map((project) =>
      presentProjectPricingForViewer(hydrateProjectForResponse(project), {
        viewerId: userId,
        viewerRole: user?.role,
      }),
    );
    res.json({ data: hydratedProjects });
  } catch (error) {
    console.error("Error listing projects:", error);
    throw new AppError(`Failed to fetch projects: ${error.message}`, 500);
  }
});

const PROJECT_READ_ANY_ROLES = new Set(["ADMIN", "SUBADMIN"]);

/** round 4 (D): only Admin / Subadmin may still open a deleted project (to restore it). */
export const canReadDeletedProject = (user) =>
  [user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])].some((role) =>
    PROJECT_READ_ANY_ROLES.has(String(role || "").trim().toUpperCase())
  );

/**
 * May this user read the project (GET /projects/:id)? `project` carries ownerId, managerId and all its
 * proposals; `user` the viewer's role and extra roles.
 * Callers in src/ (checked): the client's project page, notepad, staging and audit pages and the
 * payment helper (owner); the expert's notepad on their project page (accepted expert); Admin and
 * Subadmin screens; the AI PM and the PM portal use their own /ai-pm and /pm routes.
 */
export const canViewProject = (project, { userId, user } = {}) => {
  if (!project || !userId) return false;
  const viewerId = String(userId);
  const roles = [user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])].map((role) =>
    String(role || "").trim().toUpperCase()
  );
  if (roles.some((role) => PROJECT_READ_ANY_ROLES.has(role))) return true;
  if (String(project.ownerId || "") === viewerId) return true;
  if (String(project.managerId || "") === viewerId) return true;
  return (Array.isArray(project.proposals) ? project.proposals : []).some(
    (proposal) => String(proposal?.freelancerId || "") === viewerId
  );
};

export const getProject = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id } = req.params;

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  const userRolePromise = prisma.user.findUnique({
    where: { id: userId },
    select: { role: true, roles: true },
  });
  let project = await getProjectForResponse(id);
  const user = await userRolePromise;

  // Who may read a project: its client (owner), any expert with a proposal on it (any status, so
  // invites and pending quotes still open), its manager, and Admin / Subadmin. Everyone else gets the
  // same 404 as a missing project, so an id never confirms that a project exists.
  if (!project || !canViewProject(project, { userId, user })) {
    throw new AppError("Project not found", 404);
  }
  // round 4 (D): a deleted / cancelled project is gone for clients, experts and managers (same 404).
  if (project.deletedAt && !canReadDeletedProject(user)) {
    throw new AppError("Project not found", 404);
  }

  const hasActiveAssignedManager =
    project.manager?.role === "PROJECT_MANAGER" &&
    project.manager?.status === "ACTIVE";

  // PMs are assigned on payment (and reassigned when a PM is deactivated);
  // reading a project never assigns one. Hide an inactive manager.
  if (!hasActiveAssignedManager && project.manager) {
    project = {
      ...project,
      manager: null,
    };
  }

  const hydratedProject = presentProjectPricingForViewer(hydrateProjectForResponse(project), {
    viewerId: userId,
    viewerRole: user?.role,
  });
  let clientFreelancerReview = null;
  if (project.ownerId === userId) {
    const reviewRecord = await prisma.review.findFirst({
      where: {
        serviceId: getProjectFreelancerReviewServiceId(project.id),
        clientId: userId,
      },
      orderBy: { createdAt: "desc" },
    });

    clientFreelancerReview = formatProjectFreelancerReview(reviewRecord);
  }

  res.json({
    data: {
      ...hydratedProject,
      clientFreelancerReview,
    },
  });
});

export const deleteProject = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id } = req.params;

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  const [user, project] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    }),
    prisma.project.findUnique({
      where: { id },
      include: {
        proposals: {
          select: {
            id: true,
            status: true,
          },
        },
      },
    }),
  ]);

  if (!project) {
    throw new AppError("Project not found", 404);
  }

  const isAdmin = String(user?.role || "").toUpperCase() === "ADMIN";
  const isOwner = String(project.ownerId || "") === String(userId);

  if (!isAdmin && !isOwner) {
    throw new AppError("You do not have permission to delete this project", 403);
  }

  if (String(project.status || "").toUpperCase() !== "DRAFT") {
    throw new AppError("Only draft projects can be deleted.", 409);
  }

  if (Array.isArray(project.proposals) && project.proposals.length > 0) {
    throw new AppError("Cannot delete a draft project after proposals have been sent.", 409);
  }

  // WhatsApp sales flow: the first 20% of this draft may already be paid on WhatsApp (held until an
  // expert is hired or it is refunded), so it must not be deleted. Any failure here (module or table
  // missing) keeps the old behaviour.
  try {
    const { findProjectIdsWithHeldPrepayment } = await import("../modules/whatsapp-agent/sales/payments.js");
    const held = await findProjectIdsWithHeldPrepayment(prisma, [id]);
    if (held?.has?.(String(id))) {
      throw new AppError("This project has a payment started on WhatsApp, so it can't be deleted here. Please contact our team.", 409);
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
  }

  // round 4 (D): soft delete (never a hard delete): the draft is hidden at once and an admin can restore it
  // within 7 days in Admin → Projects → Deleted; after that it stays hidden (kept, never purged).
  if (project.deletedAt) {
    throw new AppError("Project not found", 404);
  }
  const { getProjectRemoval } = await import("../modules/projects/project-removal.js");
  const removal = await getProjectRemoval();
  await removal.removeProjects({
    projectIds: [id],
    actorId: userId,
    reason: isAdmin ? "Draft deleted by an admin." : "Draft deleted by the client.",
    kind: "DELETED",
  });

  res.json({
    data: {
      id,
      deleted: true,
    },
  });
});

export const updateProject = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id } = req.params;
  const { notificationMeta, ...updates } = req.body;

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  // Check existence and get current state
  const existing = await prisma.project.findUnique({
    where: { id },
    include: {
      proposals: true,
      owner: { select: { id: true, fullName: true } },
      manager: { select: PROJECT_MANAGER_SELECT },
    }
  });

  if (!existing) {
    throw new AppError("Project not found", 404);
  }
  // round 4 (D): a deleted / cancelled project can't be changed (admin restores it first in Admin → Projects).
  if (existing.deletedAt) {
    throw new AppError("This project is deleted. Restore it in Admin → Projects first.", 409);
  }

  // Allow owner OR accepted freelancer to update progress/tasks
  const isOwner = existing.ownerId === userId;
  const acceptedProposal = existing.proposals?.find(
    p => p.status === "ACCEPTED"
  );
  const isAcceptedFreelancer = acceptedProposal?.freelancerId === userId;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true }
  });
  const isAssignedPM = user?.role === "PROJECT_MANAGER" && existing.managerId === userId;
  const isAdmin = user?.role === "ADMIN";

  if (!isOwner && !isAcceptedFreelancer && !isAssignedPM && !isAdmin) {
    throw new AppError("Permission denied", 403);
  }

  const hasRequestedUpdates = Object.keys(updates || {}).length > 0;
  const existingStatus = String(existing.status || "").toUpperCase();

  if (
    !isAdmin &&
    existingStatus === "COMPLETED" &&
    hasRequestedUpdates &&
    !canTreatAsIdempotentCompletionRequest(existingStatus, updates)
  ) {
    throw new AppError(
      "This project has been completed and can no longer be changed.",
      400
    );
  }

  try {
    // Whitelist only fields that exist on the Prisma Project model
    const allowedFields = new Set([
      "title", "description", "budget", "status", "progress",
      "spent", "completedTasks", "verifiedTasks", "notes", "externalLink",
      ...PROJECT_PROPOSAL_FIELD_KEYS,
    ]);

    // Admins can manually set managerId
    if (isAdmin) {
      allowedFields.add("managerId");
    }

    const sanitizedUpdates = {};
    for (const [key, value] of Object.entries(updates)) {
      if (allowedFields.has(key)) {
        if (key === "budget") {
          sanitizedUpdates[key] = normalizeBudget(value);
          continue;
        }

        if (PROJECT_PROPOSAL_TEXT_FIELD_SET.has(key) || key === "proposalContent" || key === "serviceKey") {
          sanitizedUpdates[key] = normalizeProjectProposalText(value);
          continue;
        }

        if (PROJECT_PROPOSAL_LIST_FIELD_SET.has(key)) {
          sanitizedUpdates[key] = normalizeProjectProposalList(value);
          continue;
        }

        sanitizedUpdates[key] = value;
      }
    }

    // Payments are recorded only by the payment endpoints.
    if (!isAdmin) {
      delete sanitizedUpdates.spent;
    }
    // The expert never changes the price (they only see their own pay, not the client's budget).
    if (isAcceptedFreelancer && !isOwner && !isAdmin && !isAssignedPM) {
      delete sanitizedUpdates.budget;
    }

    if (Object.prototype.hasOwnProperty.call(sanitizedUpdates, "status")) {
      const nextStatus = String(sanitizedUpdates.status || "").toUpperCase();
      sanitizedUpdates.status = nextStatus;

      const statusUpdateError = resolveClientProjectStatusUpdateError({
        existing,
        nextStatus,
        isAdmin,
      });
      if (statusUpdateError) {
        throw new AppError(statusUpdateError, 400);
      }

      if (nextStatus === "COMPLETED") {
        assertProjectCanBeCompleted({
          project: {
            ...existing,
            ...sanitizedUpdates,
          },
          actorId: userId,
          actorRole: user?.role,
        });
      }
    }

    const shouldRefreshProposalFields = hasProjectProposalPayloadChanges({
      existing,
      updates,
    });

    const nextProjectStatus = String(
      sanitizedUpdates.status || existing.status || "DRAFT"
    ).toUpperCase();
    const shouldGenerateFreelancerMatchingForPublish =
      nextProjectStatus !== "DRAFT" && !hasMeaningfulValue(existing?.freelancerMatchingJson);
    const shouldGenerateProjectSopForPublish =
      nextProjectStatus !== "DRAFT" && !hasMeaningfulValue(existing?.customSop);

    const shouldRefreshFreelancerMatching =
      shouldRefreshProposalFields
      || hasNormalizedProjectFieldChange({ existing, updates, key: "title" })
      || hasNormalizedProjectFieldChange({ existing, updates, key: "budget" })
      || shouldGenerateFreelancerMatchingForPublish;
    const hasRelevantProjectSopChanges =
      shouldRefreshProposalFields
      || hasNormalizedProjectFieldChange({ existing, updates, key: "title" })
      || hasNormalizedProjectFieldChange({ existing, updates, key: "description" })
      || hasNormalizedProjectFieldChange({ existing, updates, key: "serviceType" })
      || hasNormalizedProjectFieldChange({ existing, updates, key: "serviceKey" })
      || hasOwnField(updates, "service")
      || hasOwnField(updates, "serviceName")
      || hasOwnField(updates, "category");
    const shouldRefreshProjectSop = shouldRegenerateProjectSop({
      existing,
      hasRelevantProjectChanges:
        hasRelevantProjectSopChanges || shouldGenerateProjectSopForPublish,
    });

    const resolvedProposalStructure =
      shouldRefreshProposalFields || shouldRefreshProjectSop
      ? await resolveProjectProposalStructure({
        input: updates,
        fallback: existing,
      })
      : null;
    const resolvedInternalProposalStructure =
      resolvedProposalStructure?.proposalStructure || "";

    if (shouldRefreshProposalFields) {
      const proposalPayload = resolvedInternalProposalStructure
        ? {
          ...updates,
          proposalStructure: resolvedInternalProposalStructure,
        }
        : updates;
      Object.assign(
        sanitizedUpdates,
        buildProjectProposalData(proposalPayload, {
          fallback: existing,
          preserveFallback: true,
        }),
      );
      sanitizedUpdates.isAgencyProposal = resolveProjectAgencyProposalFlag({
        payload: updates,
        fallback: existing,
      });
    }

    const hasActiveAssignedManager =
      existing.manager?.role === "PROJECT_MANAGER" &&
      existing.manager?.status === "ACTIVE";
    const shouldAssignProjectManager =
      !sanitizedUpdates.managerId &&
      nextProjectStatus !== "DRAFT" &&
      !hasActiveAssignedManager &&
      Number(existing.spent || 0) > 0;
    const updateContext = {
      ...updates,
      ...sanitizedUpdates,
    };
    const [refreshedFreelancerMatchingData, regeneratedProjectSop, assignedProjectManager] =
      await Promise.all([
        shouldRefreshFreelancerMatching
          ? runWithAiContext({ projectId: existing.id }, () => buildProjectFreelancerMatchingData(
            updateContext,
            {
              fallback: existing,
              proposalData: shouldRefreshProposalFields ? sanitizedUpdates : null,
              preserveFallback: true,
            },
          ))
          : Promise.resolve(null),
        shouldRefreshProjectSop
          ? runWithAiContext({ projectId: existing.id }, () => generateProjectSopJson(
            buildProjectSopGenerationContext({
              input: updateContext,
              proposalData: shouldRefreshProposalFields ? sanitizedUpdates : null,
              fallback: existing,
              proposalStructure: resolvedInternalProposalStructure,
            }),
          ))
          : Promise.resolve(undefined),
        shouldAssignProjectManager
          ? findBudgetBandProjectManager({
            project: {
              ...existing,
              ...sanitizedUpdates,
            },
            excludeManagerId: existing.managerId,
          }).then((selection) => selection.manager)
          : Promise.resolve(null),
      ]);
    let autoAssignedManagerId = null;

    if (refreshedFreelancerMatchingData) {
      Object.assign(sanitizedUpdates, refreshedFreelancerMatchingData);
    }

    if (regeneratedProjectSop !== undefined) {
      sanitizedUpdates.customSop = regeneratedProjectSop;
    }

    if (assignedProjectManager?.id) {
      autoAssignedManagerId = assignedProjectManager.id;
      sanitizedUpdates.managerId = assignedProjectManager.id;
    }

    if (Object.prototype.hasOwnProperty.call(sanitizedUpdates, "verifiedTasks")) {
      const currentPaymentPlan = resolveProjectPaymentPlan(existing);
      const nextProjectState = {
        ...existing,
        ...sanitizedUpdates,
      };
      const paymentPlan = resolveProjectPaymentPlan(nextProjectState);
      const currentCompletedTaskIds = normalizeTaskIdArray(
        existing?.completedTasks
      );
      const currentVerifiedTaskIds = new Set(
        normalizeTaskIdArray(existing?.verifiedTasks)
      );
      const currentVerifiedTaskIdList = Array.from(currentVerifiedTaskIds);
      const proposedVerifiedTaskIds = normalizeTaskIdArray(
        sanitizedUpdates.verifiedTasks
      );
      const currentPhaseOrderMap = buildPhaseOrderMap(
        currentPaymentPlan?.phases || []
      );
      const phaseOrderMap = buildPhaseOrderMap(paymentPlan?.phases || []);
      const lockedRemovedTaskId = currentVerifiedTaskIdList.find((taskId) => {
        if (proposedVerifiedTaskIds.includes(taskId)) {
          return false;
        }

        const taskPhaseId = String(taskId).split("-")[0];
        return isCompletedPhaseLockedAfterAdvance({
          phaseId: taskPhaseId,
          completedPhaseIds: currentPaymentPlan?.completedPhaseIds || [],
          phaseOrderMap: currentPhaseOrderMap,
          completedTaskIds: currentCompletedTaskIds,
          verifiedTaskIds: currentVerifiedTaskIdList,
        });
      });

      if (lockedRemovedTaskId) {
        throw new AppError(
          "Verified tasks from a completed phase cannot be changed once a later phase has started.",
          400
        );
      }

      const blockedTaskId = proposedVerifiedTaskIds.find((taskId) => {
        if (currentVerifiedTaskIds.has(taskId)) {
          return false;
        }

        const taskPhaseId = String(taskId).split("-")[0];
        return isTaskPhaseLockedByPayment({
          phaseId: taskPhaseId,
          phaseOrderMap,
          paymentPlan,
        });
      });

      if (blockedTaskId) {
        const installmentLabel =
          paymentPlan?.nextDueInstallment?.label || "the pending milestone payment";
        throw new AppError(
          `Complete ${installmentLabel} before verifying tasks in later phases.`,
          400
        );
      }
    }

    if (sanitizedUpdates.managerId && sanitizedUpdates.managerId !== autoAssignedManagerId) {
      // Admin manual assignment - enforce 10 cap
      const targetManager = await prisma.user.findUnique({
        where: { id: sanitizedUpdates.managerId },
        include: {
          managedProjects: { where: { status: { notIn: ["COMPLETED", "PAUSED", "DRAFT"] } } },
          managerProfile: { select: { profileDetails: true } },
        }
      });
      if (!targetManager || targetManager.role !== "PROJECT_MANAGER") {
        throw new AppError("Invalid Project Manager ID", 400);
      }
      if (String(targetManager.status || "").toUpperCase() !== "ACTIVE") {
        throw new AppError("Only active Project Managers can be assigned to projects.", 400);
      }
      if (
        !isProjectManagerEligibleForProject(targetManager, {
          ...existing,
          ...sanitizedUpdates,
        })
      ) {
        throw new AppError(
          "This Project Manager is not eligible for the selected service category.",
          400
        );
      }
      // Round 4 (C2): the admin setting "Max active projects per manager" (blank = no limit); an admin
      // can force past it with { forcePmCapacity: true }.
      const pmCapacity = await import("../modules/projects/pm-capacity.js");
      const pmCapacityLimit = await pmCapacity.getMaxActiveProjects(prisma);
      if (pmCapacity.isCountAtCapacity(targetManager.managedProjects.length, pmCapacityLimit) && req.body?.forcePmCapacity !== true) {
        throw new AppError(`This Project Manager has reached the maximum capacity of ${pmCapacityLimit} active projects.`, 403);
      }
    }

    // A new project (one that carries a copied payment plan) whose service changes before anything
    // is paid or any expert is hired takes the new service's plan. Projects without a copy (made
    // before service plans) and paid or hired projects never change.
    const serviceChanged =
      (hasOwnField(sanitizedUpdates, "serviceKey") && String(sanitizedUpdates.serviceKey || "") !== String(existing.serviceKey || ""))
      || (hasOwnField(sanitizedUpdates, "serviceType") && String(sanitizedUpdates.serviceType || "") !== String(existing.serviceType || ""));
    if (
      serviceChanged
      && readProjectPlanSnapshot(existing)
      && normalizeAmount(existing.spent) === 0
      && !acceptedProposal
    ) {
      const nextSnapshot = await paymentPlanSnapshotFor({
        prisma,
        serviceSlug: hasOwnField(sanitizedUpdates, "serviceKey") ? sanitizedUpdates.serviceKey : existing.serviceKey,
        serviceName: hasOwnField(sanitizedUpdates, "serviceType") ? sanitizedUpdates.serviceType : existing.serviceType,
      });
      // round 8 (B4): the project's GST decision (no GST: export of services) stays with the new plan copy.
      const keptGst = readProjectGstSnapshot(existing);
      if (nextSnapshot) sanitizedUpdates.paymentPlan = withGstSnapshot(keepCommissionSnapshot(nextSnapshot, existing), keptGst?.rate === 0 ? { exempt: true, reason: keptGst.reason } : null);
    }

    console.log("DEBUG: Attempting to update project", id, "with sanitized data:", JSON.stringify(sanitizedUpdates));
    const project = await prisma.project.update({
      where: { id },
      data: sanitizedUpdates
    });
    console.log("DEBUG: Update successful");

    if (
      isAdmin &&
      hasOwnField(sanitizedUpdates, "managerId") &&
      !(autoAssignedManagerId && sanitizedUpdates.managerId === autoAssignedManagerId) &&
      String(sanitizedUpdates.managerId || "") !== String(existing.managerId || "")
    ) {
      // The same path as "Assign human PM" (modules/projects/pm-handover.js): a manager-history entry, the
      // AI's alerts follow the new PM, and the client, the expert and the new PM are told (in the background).
      // Removing the manager is only recorded. Nothing here changes this response.
      await applyManagerChange({
        projectId: id,
        fromManagerId: existing.managerId || null,
        toManagerId: sanitizedUpdates.managerId || null,
        actorId: userId,
        reason: "Changed by an admin on the project page.",
        source: MANAGER_CHANGE_SOURCE.ADMIN,
        waitForNotices: false,
      }).catch((changeError) =>
        console.error("Failed to record the Project Manager change:", changeError?.message || changeError)
      );
    }

    if (String(sanitizedUpdates.status || "").toUpperCase() === "COMPLETED") {
      await applyProjectCompletionSideEffects({
        projectId: id,
        acceptedFreelancerId: acceptedProposal?.freelancerId,
      });
    } else if (
      Object.prototype.hasOwnProperty.call(sanitizedUpdates, "status") &&
      acceptedProposal?.freelancerId
    ) {
      await syncFreelancerOpenToWorkStatus(acceptedProposal.freelancerId).catch(() => null);
    }

    // Send notification based on notificationMeta
    if (notificationMeta?.type && notificationMeta?.taskName) {
      const taskName = notificationMeta.taskName;

      if (notificationMeta.type === "TASK_COMPLETED" && isAcceptedFreelancer) {
        // Freelancer completed a task -> notify client
        await sendNotificationToUser(existing.ownerId, {
          audience: "client",
          type: "task_completed",
          title: "Task Completed",
          message: `Freelancer marked "${taskName}" as completed. Please verify.`,
          data: { projectId: id, taskName }
        });
        console.log(`[Notification] Task completion notification sent to client ${existing.ownerId}`);
      } else if (notificationMeta.type === "TASK_VERIFIED" && isOwner) {
        // Client verified a task -> notify freelancer
        if (acceptedProposal?.freelancerId) {
          await sendNotificationToUser(acceptedProposal.freelancerId, {
            audience: "freelancer",
            type: "task_verified",
            title: "Task Verified",
            message: `Client verified "${taskName}".`,
            data: { projectId: id, taskName }
          });
          console.log(`[Notification] Task verification notification sent to freelancer ${acceptedProposal.freelancerId}`);
        }
      } else if (notificationMeta.type === "TASK_UNVERIFIED" && isOwner) {
        // Client un-verified a task -> notify freelancer
        if (acceptedProposal?.freelancerId) {
          await sendNotificationToUser(acceptedProposal.freelancerId, {
            audience: "freelancer",
            type: "task_unverified",
            title: "Task Un-verified",
            message: `Client removed verification for "${taskName}". Please review.`,
            data: { projectId: id, taskName }
          });
          console.log(`[Notification] Task un-verification notification sent to freelancer ${acceptedProposal.freelancerId}`);
        }
      }
    }

    // Viewer pricing: the client sees client prices only, the expert only their own pay (WS-F4).
    const hydratedProject = presentProjectPricingForViewer(hydrateProjectForResponse({
      ...project,
      proposals: Array.isArray(existing.proposals) ? existing.proposals : [],
    }), { viewerId: userId, viewerRole: user?.role });

    res.json({ data: hydratedProject });
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    console.error("Update project error:", error);
    console.error("Error code:", error.code);
    console.error("Error meta:", error.meta);
    throw new AppError(`Failed to update project: ${error.message}`, 500);
  }
});

export const completeProject = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id } = req.params;

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  const [project, user] = await Promise.all([
    prisma.project.findUnique({
      where: { id },
      include: {
        proposals: true,
      },
    }),
    prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    }),
  ]);

  if (!project) {
    throw new AppError("Project not found", 404);
  }

  const acceptedProposal = Array.isArray(project?.proposals)
    ? project.proposals.find((proposal) => proposal?.status === "ACCEPTED")
    : null;
  const currentStatus = String(project.status || "").toUpperCase();
  const normalizedActorRole = String(user?.role || "").toUpperCase();
  const isAdmin = normalizedActorRole === "ADMIN";
  const isOwner = String(project.ownerId || "") === String(userId || "");

  if (!isOwner && !isAdmin) {
    throw new AppError("Only the project owner can complete this project.", 403);
  }

  if (currentStatus !== "COMPLETED") {
    assertProjectCanBeCompleted({
      project,
      actorId: userId,
      actorRole: user?.role,
    });

    await prisma.project.update({
      where: { id },
      data: {
        status: "COMPLETED",
      },
    });
  }

  await applyProjectCompletionSideEffects({
    projectId: id,
    acceptedFreelancerId: acceptedProposal?.freelancerId,
  });

  const completedProject = await getProjectForResponse(id);

  res.json({
    data: presentProjectPricingForViewer(hydrateProjectForResponse(completedProject), {
      viewerId: userId,
      viewerRole: normalizedActorRole,
    }),
    message:
      currentStatus === "COMPLETED"
        ? "Project was already completed."
        : "Project marked as completed.",
  });
});

export const requestFreelancerChange = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id } = req.params;
  const reason = String(req.body?.reason || "").trim();

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  if (reason.length < 10) {
    throw new AppError(
      "Please provide a clear reason with at least 10 characters.",
      400
    );
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true },
  });

  if (!user || user.role !== "CLIENT") {
    throw new AppError("Only the client can request a freelancer change.", 403);
  }

  const project = await prisma.project.findUnique({
    where: { id },
    include: {
      manager: {
        select: PROJECT_MANAGER_SELECT,
      },
      proposals: {
        where: { status: "ACCEPTED" },
        include: {
          freelancer: {
            select: { id: true, fullName: true, email: true },
          },
        },
      },
    },
  });

  if (!project) {
    throw new AppError("Project not found", 404);
  }

  if (project.ownerId !== userId) {
    throw new AppError("Only the project owner can request this change.", 403);
  }

  const activeFreelancer = project.proposals[0]?.freelancer || null;
  if (!activeFreelancer) {
    throw new AppError("There is no assigned freelancer to replace yet.", 400);
  }

  const existingRequests = getFreelancerChangeRequests(project);
  if (getLatestPendingFreelancerChangeRequest(project)) {
    throw new AppError(
      "A freelancer change request is already pending for this project.",
      409
    );
  }

  const requestCount = Number(project.freelancerChangeCount || 0);
  if (requestCount >= MAX_FREELANCER_CHANGE_REQUESTS) {
    throw new AppError(
      `You have already used all ${MAX_FREELANCER_CHANGE_REQUESTS} freelancer change requests for this project.`,
      400
    );
  }

  let assignedManager = project.manager;
  if (
    !assignedManager ||
    assignedManager.role !== "PROJECT_MANAGER" ||
    assignedManager.status !== "ACTIVE"
  ) {
    assignedManager = await findLeastLoadedActiveProjectManager({
      project,
      excludeManagerId: project.managerId,
    });
  }

  if (!assignedManager?.id) {
    throw new AppError(
      "No active Project Manager is available right now. Please try again shortly.",
      503
    );
  }

  const nextRequest = buildFreelancerChangeRequestRecord({
    reason,
    requestCount,
    requestedById: userId,
    managerId: assignedManager.id,
    previousFreelancer: activeFreelancer,
  });

  await prisma.project.update({
    where: { id },
    data: {
      managerId: assignedManager.id,
      freelancerChangeCount: requestCount + 1,
      freelancerChangeRequests: [...existingRequests, nextRequest],
    },
  });

  try {
    await sendNotificationToUser(assignedManager.id, {
      type: "freelancer_change_request",
      title: "Freelancer change requested",
      message: `Client requested a freelancer change for "${project.title}".`,
      data: {
        projectId: id,
        requestId: nextRequest.id,
        requestNumber: nextRequest.requestNumber,
      },
    });
  } catch (notificationError) {
    console.error(
      "Failed to notify project manager about freelancer change request:",
      notificationError
    );
  }

  const updatedProject = await getProjectForResponse(id);

  res.status(201).json({
    data: presentProjectPricingForViewer(hydrateProjectForResponse(updatedProject), {
      viewerId: userId,
      viewerRole: user?.role,
    }),
    message: "Your freelancer change request has been sent to the Project Manager.",
  });
});

export const submitProjectFreelancerReview = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id } = req.params;
  const ratingValue = Number(req.body?.rating);
  const comment = String(req.body?.comment || "").trim();

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  if (!Number.isInteger(ratingValue) || ratingValue < 1 || ratingValue > 5) {
    throw new AppError("Rating must be an integer between 1 and 5.", 400);
  }

  if (comment.length < 5) {
    throw new AppError("Please add at least 5 characters in your review.", 400);
  }

  const project = await prisma.project.findUnique({
    where: { id },
    include: {
      owner: {
        select: { id: true, fullName: true },
      },
      proposals: {
        where: { status: "ACCEPTED" },
        include: {
          freelancer: {
            select: { id: true, fullName: true },
          },
        },
      },
    },
  });

  if (!project) {
    throw new AppError("Project not found", 404);
  }

  if (project.ownerId !== userId) {
    throw new AppError("Only the project owner can submit this review.", 403);
  }

  if (String(project.status || "").toUpperCase() !== "COMPLETED") {
    throw new AppError("You can review the freelancer after project completion.", 400);
  }

  const acceptedProposal = project.proposals?.[0] || null;
  if (!acceptedProposal?.freelancerId) {
    throw new AppError("No assigned freelancer found for this project.", 400);
  }

  const serviceId = getProjectFreelancerReviewServiceId(project.id);
  const existingReview = await prisma.review.findFirst({
    where: {
      serviceId,
      clientId: userId,
    },
    orderBy: { createdAt: "desc" },
  });

  let review;
  if (existingReview) {
    review = await prisma.review.update({
      where: { id: existingReview.id },
      data: {
        rating: ratingValue,
        comment,
      },
    });
  } else {
    review = await prisma.review.create({
      data: {
        serviceId,
        clientId: userId,
        clientName: project.owner?.fullName || "Client",
        rating: ratingValue,
        comment,
      },
    });
  }

  try {
    await sendNotificationToUser(acceptedProposal.freelancerId, {
      audience: "freelancer",
      type: "freelancer_review",
      title: "New Client Review",
      message: `Client reviewed your work for project "${project.title}".`,
      data: {
        projectId: project.id,
        rating: review.rating,
      },
    });
  } catch (notificationError) {
    console.error("Failed to notify freelancer about review:", notificationError);
  }

  const refreshedProject = await getProjectForResponse(id);
  const hydratedProject = presentProjectPricingForViewer(hydrateProjectForResponse(refreshedProject), {
    viewerId: userId,
  });

  res.status(existingReview ? 200 : 201).json({
    data: {
      review: formatProjectFreelancerReview(review),
      project: {
        ...hydratedProject,
        clientFreelancerReview: formatProjectFreelancerReview(review),
      },
    },
    message: existingReview
      ? "Freelancer review updated successfully."
      : "Thanks for reviewing your freelancer.",
  });
});

const getProjectForUpfrontPayment = async (projectId) => {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      proposals: {
        where: { status: "ACCEPTED" },
        include: { freelancer: true },
      },
    },
  });

  if (!project) {
    throw new AppError("Project not found", 404);
  }

  return project;
};

const assertProjectOwnerCanPay = (project, userId) => {
  // round 4 (D): no payments on a deleted / cancelled project
  if (project?.deletedAt) {
    throw new AppError("Project not found", 404);
  }
  if (project.ownerId !== userId) {
    throw new AppError("Only the project owner can make payments", 403);
  }
};

// "Initial 20% payment (₹11,800 incl. 18% GST) completed. "X" is now active.": the words follow
// the installment that was paid, so a project on its service's plan (any split) reads right.
const buildInstallmentPaidMessage = ({ installment, paymentPlan, totalWithGst, projectTitle, verb }) => {
  // round 8 (B4): a payment made without GST (export of services) says so.
  const rate = Number.isFinite(Number(installment?.gstRate)) ? Number(installment.gstRate) : GST_RATE;
  const amountText = rate === 0 ? `₹${Number(totalWithGst || 0).toLocaleString()}, no GST: export of services` : `₹${Number(totalWithGst || 0).toLocaleString()} incl. ${Math.round(rate * 100)}% GST`;
  const percentage = Number(installment?.percentage) || 0;
  const installments = Array.isArray(paymentPlan?.installments) ? paymentPlan.installments : [];
  const isFinal = installments.length > 1 && Number(installment?.sequence) === installments.length;
  if (Number(installment?.sequence) === 1) {
    return `Initial ${percentage}% payment (${amountText}) ${verb}. "${projectTitle}" is now active.`;
  }
  if (isFinal) {
    return `Final ${percentage}% payment (${amountText}) ${verb} for "${projectTitle}".`;
  }
  const phase = Number(installment?.dueAfterCompletedPhases) || 0;
  return `${percentage}% payment (${amountText}) ${verb}${phase > 0 ? ` after phase ${phase}` : ""} for "${projectTitle}".`;
};

const resolveDueInstallmentForPayment = (project) => {
  const paymentPlan = resolveProjectPaymentPlan(project, {
    requireAcceptedProposal: true,
  });
  const installment = paymentPlan?.nextDueInstallment;

  if (!installment) {
    throw new AppError("No client payment is due for this project right now", 400);
  }

  return {
    acceptedProposal: project.proposals?.[0],
    paymentPlan,
    installment,
  };
};

const buildRazorpaySignature = ({ orderId, paymentId }) =>
  crypto
    .createHmac("sha256", env.RAZORPAY_API_SECRET || "")
    .update(`${orderId}|${paymentId}`)
    .digest("hex");

export const createUpfrontPaymentOrder = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id } = req.params;

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  if (!hasRazorpayCredentials()) {
    throw new AppError(
      "Razorpay is not configured. Set RAZORPAY_API_KEY and RAZORPAY_API_SECRET on backend.",
      503
    );
  }

  const razorpay = getRazorpayClient();
  if (!razorpay) {
    throw new AppError("Unable to initialize Razorpay client", 503);
  }

  const project = await getProjectForUpfrontPayment(id);
  assertProjectOwnerCanPay(project, userId);
  const { acceptedProposal, paymentPlan, installment } =
    resolveDueInstallmentForPayment(project);

  const baseAmount = installment.amount;
  // round 8 (B4): the installment carries the project's GST rate (0 for an export project: no GST for a client outside India).
  const gstRate = Number.isFinite(Number(installment?.gstRate)) ? Number(installment.gstRate) : GST_RATE;
  const gstAmount = gstFor(baseAmount, gstRate);
  const totalPayableAmount = baseAmount + gstAmount;

  const receipt = `payment_${installment.sequence}_${id.slice(-8)}_${Date.now()}`.slice(0, 40);
  const order = await razorpay.orders.create({
    amount: totalPayableAmount * 100,
    currency: "INR",
    receipt,
    notes: {
      projectId: id,
      ownerId: userId,
      freelancerId: acceptedProposal.freelancerId,
      paymentType: installment.key,
      paymentSequence: String(installment.sequence),
      baseAmount: String(baseAmount),
      gstAmount: String(gstAmount),
      gstRate: String(gstRate),
      totalPayableAmount: String(totalPayableAmount),
    },
  });

  res.json({
    data: {
      key: env.RAZORPAY_API_KEY,
      orderId: order.id,
      baseAmount,
      gstRate,
      gstAmount,
      totalPayableAmount,
      amount: totalPayableAmount,
      amountPaise: order.amount,
      currency: order.currency,
      percentage: installment.percentage,
      installment: {
        ...installment,
        baseAmount,
        gstRate,
        gstAmount,
        totalWithGst: totalPayableAmount,
      },
      paymentPlan,
      projectId: id,
      projectTitle: project.title,
    },
  });
});

export const verifyUpfrontPayment = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id } = req.params;
  const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = req.body || {};

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  if (!hasRazorpayCredentials()) {
    throw new AppError("Razorpay is not configured on backend", 503);
  }

  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    throw new AppError("Missing Razorpay verification payload", 400);
  }

  const razorpay = getRazorpayClient();
  if (!razorpay) {
    throw new AppError("Unable to initialize Razorpay client", 503);
  }

  const project = await getProjectForUpfrontPayment(id);
  assertProjectOwnerCanPay(project, userId);
  const { acceptedProposal, paymentPlan, installment } =
    resolveDueInstallmentForPayment(project);

  const expectedSignature = buildRazorpaySignature({
    orderId: razorpayOrderId,
    paymentId: razorpayPaymentId,
  });

  if (expectedSignature !== razorpaySignature) {
    throw new AppError("Invalid Razorpay payment signature", 400);
  }

  const [orderDetails, paymentDetails] = await Promise.all([
    razorpay.orders.fetch(razorpayOrderId),
    razorpay.payments.fetch(razorpayPaymentId),
  ]);

  if (!orderDetails || !paymentDetails) {
    throw new AppError("Unable to validate payment details from Razorpay", 400);
  }

  if (String(paymentDetails.order_id || "") !== String(razorpayOrderId)) {
    throw new AppError("Payment does not belong to this Razorpay order", 400);
  }

  if (String(orderDetails?.notes?.projectId || "") !== String(id)) {
    throw new AppError("Razorpay order does not belong to this project", 400);
  }

  if (String(orderDetails?.notes?.paymentSequence || "") !== String(installment.sequence)) {
    throw new AppError("Razorpay order does not match the payment installment due", 400);
  }

  const baseAmount = installment.amount;
  // round 8 (B4): the installment carries the project's GST rate (0 for an export project: no GST for a client outside India).
  const gstRate = Number.isFinite(Number(installment?.gstRate)) ? Number(installment.gstRate) : GST_RATE;
  const gstAmount = gstFor(baseAmount, gstRate);
  const expectedTotalPaise = (baseAmount + gstAmount) * 100;
  const fallbackBasePaise = baseAmount * 100;

  const orderAmount = Number(orderDetails.amount || 0);
  if (orderAmount !== expectedTotalPaise && orderAmount !== fallbackBasePaise) {
    throw new AppError(gstRate === 0 ? "Paid amount does not match the required installment" : `Paid amount does not match the required installment + ${Math.round(gstRate * 100)}% GST`, 400);
  }

  if (!["authorized", "captured"].includes(String(paymentDetails.status || ""))) {
    throw new AppError("Payment is not completed yet. Please try again.", 400);
  }

  // Shared with AI PM payment links (services/project-installment-payment.service.js):
  // spent + status, open-to-work sync, freelancer notification, payment-success hooks.
  const {
    nextSpentAmount,
    nextStatus,
    updatedProjectRecord,
    projectManagerAssignment,
  } = await recordProjectInstallmentPayment({
    prisma,
    projectId: id,
    project,
    paymentPlan,
    installment,
    acceptedProposal,
    razorpayPaymentId,
    source: "website",
    userId,
    req,
    deps: {
      notifyUser: sendNotificationToUser,
      syncOpenToWork: syncFreelancerOpenToWorkStatus,
      onPaymentSucceeded: handleProjectPaymentSucceeded,
    },
  });

  const updatedProject = presentProjectPricingForViewer(hydrateProjectForResponse({
    ...project,
    ...updatedProjectRecord,
    spent: nextSpentAmount,
    status: nextStatus,
  }), { viewerId: userId, viewerRole: req.user?.role });

  const paymentMessage = buildInstallmentPaidMessage({
    installment,
    paymentPlan,
    totalWithGst: baseAmount + gstAmount,
    projectTitle: project.title,
    verb: "completed",
  });

  res.json({
    data: {
      assignedManager: projectManagerAssignment.manager,
      // Browser pixel mirrors the server-side CAPI Purchase with this event id.
      metaPurchase: buildPurchaseTrackingInfo({
        paymentId: razorpayPaymentId,
        value: baseAmount + gstAmount,
        currency: "INR",
      }),
      project: updatedProject,
      basePaymentAmount: baseAmount,
      gstRate,
      gstAmount,
      totalPaymentAmount: baseAmount + gstAmount,
      paymentAmount: baseAmount + gstAmount,
      installment: {
        ...installment,
        baseAmount,
        gstRate,
        gstAmount,
        totalWithGst: baseAmount + gstAmount,
      },
      paymentPlan: updatedProject.paymentPlan,
      message: paymentMessage,
      payment: {
        orderId: razorpayOrderId,
        paymentId: razorpayPaymentId,
        status: paymentDetails.status,
        baseAmount,
        gstAmount,
        totalPaid: baseAmount + gstAmount,
      },
    },
  });
});

export const payUpfront = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id } = req.params;

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }
  if (hasRazorpayCredentials()) {
    throw new AppError(
      "Direct payment is disabled when Razorpay is configured. Use the Razorpay checkout flow.",
      400
    );
  }

  const project = await getProjectForUpfrontPayment(id);
  assertProjectOwnerCanPay(project, userId);
  const { acceptedProposal, paymentPlan, installment } = resolveDueInstallmentForPayment(project);

  const baseAmount = installment.amount;
  // round 8 (B4): the installment carries the project's GST rate (0 for an export project: no GST for a client outside India).
  const gstRate = Number.isFinite(Number(installment?.gstRate)) ? Number(installment.gstRate) : GST_RATE;
  const gstAmount = gstFor(baseAmount, gstRate);
  const totalPayableAmount = baseAmount + gstAmount;

  const nextSpentAmount = Math.min(
    paymentPlan.totalAmount,
    paymentPlan.paidAmount + installment.amount
  );
  const nextStatus =
    installment.sequence === 1
      ? "IN_PROGRESS"
      : nextSpentAmount >= paymentPlan.totalAmount && paymentPlan.completedPhaseCount >= 4
        ? "COMPLETED"
        : project.status;

  const updatedProjectRecord = await prisma.project.update({
    where: { id },
    data: {
      spent: nextSpentAmount,
      status: nextStatus,
    },
  });

  if (acceptedProposal?.freelancerId) {
    await syncFreelancerOpenToWorkStatus(acceptedProposal.freelancerId).catch(() => null);
  }

  const updatedProject = presentProjectPricingForViewer(hydrateProjectForResponse({
    ...project,
    ...updatedProjectRecord,
    spent: nextSpentAmount,
    status: nextStatus,
  }), { viewerId: userId, viewerRole: req.user?.role });

  const message = buildInstallmentPaidMessage({
    installment,
    paymentPlan,
    totalWithGst: totalPayableAmount,
    projectTitle: project.title,
    verb: "processed",
  });

  // Payment-success side effects (see verifyUpfrontPayment). Never throws.
  const projectManagerAssignment = await handleProjectPaymentSucceeded({
    projectId: id,
    installmentSequence: installment.sequence,
    paymentId: null,
    amount: totalPayableAmount,
    userId,
    req,
  });

  res.json({
    data: {
      assignedManager: projectManagerAssignment.manager,
      project: updatedProject,
      basePaymentAmount: baseAmount,
      gstRate,
      gstAmount,
      totalPaymentAmount: totalPayableAmount,
      paymentAmount: totalPayableAmount,
      installment: {
        ...installment,
        baseAmount,
        gstRate,
        gstAmount,
        totalWithGst: totalPayableAmount,
      },
      paymentPlan: updatedProject.paymentPlan,
      message,
    },
  });
});

// What the Pay button needs before paying: whether this viewer may skip
// Razorpay (role read from the database, not the session) and what is due.
export const getProjectPaymentOptions = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id } = req.params;

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  const [actor, project] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { role: true, roles: true } }),
    getProjectForUpfrontPayment(id),
  ]);
  const canRecordWithoutRazorpay = canRecordPaymentWithoutRazorpay(actor);

  if (!canRecordWithoutRazorpay && project.ownerId !== userId) {
    throw new AppError("Only the project owner can make payments", 403);
  }

  let installment = null;
  try {
    const due = resolveProjectPaymentPlan(project, { requireAcceptedProposal: true })?.nextDueInstallment;
    installment = due
      ? { sequence: due.sequence, label: due.label, amount: due.amount, percentage: due.percentage }
      : null;
  } catch {
    installment = null;
  }

  res.json({
    data: {
      canRecordWithoutRazorpay,
      projectTitle: project.title || "",
      installment,
    },
  });
});

// Subadmin "paid without Razorpay": records the installment that is due as
// received (no money is taken) and runs the same steps as a real payment.
export const recordProjectPaymentWithoutRazorpay = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id } = req.params;

  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  // Role from the database, not the token, so a removed subadmin loses this at once.
  const actor = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, roles: true, fullName: true },
  });
  if (!canRecordPaymentWithoutRazorpay(actor)) {
    throw new AppError("Only a subadmin can mark a payment as received without Razorpay.", 403);
  }

  const project = await getProjectForUpfrontPayment(id);
  const { acceptedProposal, paymentPlan, installment } = resolveDueInstallmentForPayment(project);

  const alreadyRecordedError = () =>
    new AppError("This payment was already recorded. Refresh the page to see what is due now.", 409);

  // The dialog showed a specific installment; never record a different one.
  const expectedSequence = req.body?.installmentSequence;
  if (
    expectedSequence !== undefined &&
    expectedSequence !== null &&
    Number(expectedSequence) !== Number(installment.sequence)
  ) {
    throw alreadyRecordedError();
  }

  const baseAmount = installment.amount;
  // round 8 (B4): the installment carries the project's GST rate (0 for an export project: no GST for a client outside India).
  const gstRate = Number.isFinite(Number(installment?.gstRate)) ? Number(installment.gstRate) : GST_RATE;
  const gstAmount = gstFor(baseAmount, gstRate);
  const totalPayableAmount = baseAmount + gstAmount;
  const { nextSpentAmount, nextStatus } = resolveInstallmentPaymentUpdate({
    project,
    paymentPlan,
    installment,
  });

  // Only applies if nothing was paid in the meantime (double click, two tabs).
  const { count } = await prisma.project.updateMany({
    where: { id, spent: project.spent },
    data: { spent: nextSpentAmount, status: nextStatus },
  });
  if (!count) {
    throw alreadyRecordedError();
  }

  if (acceptedProposal?.freelancerId) {
    await syncFreelancerOpenToWorkStatus(acceptedProposal.freelancerId).catch(() => null);
  }

  prisma.engagementAdminAuditLog
    .create({
      data: {
        adminId: actor.id,
        targetUserId: project.ownerId || null,
        action: "PROJECT_PAYMENT_MARKED_RECEIVED",
        entityType: "PROJECT",
        entityId: id,
        oldValue: { spent: project.spent, status: project.status },
        newValue: {
          spent: nextSpentAmount,
          status: nextStatus,
          installmentSequence: installment.sequence,
          installmentLabel: installment.label || null,
          amount: baseAmount,
          gstAmount,
          method: "WITHOUT_RAZORPAY",
        },
        reason: `Marked as received without Razorpay by ${actor.fullName || actor.role} (${actor.role}).`,
      },
    })
    .catch((error) => {
      console.error("[Payments] Failed to write the manual payment audit log:", error?.message || error);
    });

  const updatedProject = presentProjectPricingForViewer(hydrateProjectForResponse({
    ...project,
    spent: nextSpentAmount,
    status: nextStatus,
  }), { viewerId: userId, viewerRole: actor.role });

  const message =
    installment.sequence === 1
      ? `${installment.label || "First payment"} (₹${baseAmount.toLocaleString()}) marked as received without Razorpay. "${project.title}" is now active.`
      : `${installment.label || "Payment"} (₹${baseAmount.toLocaleString()}) marked as received without Razorpay for "${project.title}".`;

  // Same freelancer message as a Razorpay payment (their share only).
  if (acceptedProposal?.freelancerId) {
    // The expert's share of this installment on every project (legacy ones too: never the client amount).
    const freelancerShareAmount = resolveFreelancerPayFromClientPrice(baseAmount, project);
    try {
      await sendNotificationToUser(acceptedProposal.freelancerId, {
        audience: "freelancer",
        type: "payment",
        title: "Client Payment Completed",
        message:
          installment.sequence === 1
            ? `The client has paid for "${project.title}". The project is now active. Your share for this phase: ₹${freelancerShareAmount.toLocaleString()}.`
            : `The client has paid the next installment for "${project.title}". Your share for this phase: ₹${freelancerShareAmount.toLocaleString()}.`,
        data: {
          projectId: id,
          installmentSequence: installment.sequence,
          freelancerAmount: freelancerShareAmount,
        },
      });
    } catch (notificationError) {
      console.error("Failed to notify freelancer after manual payment:", notificationError);
    }
  }

  // A subadmin recording it for someone else's project: tell the client.
  if (project.ownerId && project.ownerId !== userId) {
    try {
      await sendNotificationToUser(project.ownerId, {
        audience: "client",
        type: "payment",
        title: "Payment received",
        message: `${installment.label || "Your payment"} (₹${baseAmount.toLocaleString()}) for "${project.title}" has been marked as received.`,
        data: { projectId: id, installmentSequence: installment.sequence },
      });
    } catch (notificationError) {
      console.error("Failed to notify client after manual payment:", notificationError);
    }
  }

  // PM assignment + welcome messages. paymentId is null, so the Meta "Purchase"
  // hook skips it (no money was taken).
  const projectManagerAssignment = await handleProjectPaymentSucceeded({
    projectId: id,
    installmentSequence: installment.sequence,
    paymentId: null,
    amount: totalPayableAmount,
    userId: project.ownerId || userId,
    req,
  });

  res.json({
    data: {
      assignedManager: projectManagerAssignment.manager,
      project: updatedProject,
      paymentMethod: "WITHOUT_RAZORPAY",
      basePaymentAmount: baseAmount,
      gstRate,
      gstAmount,
      totalPaymentAmount: totalPayableAmount,
      paymentAmount: baseAmount,
      installment: {
        ...installment,
        baseAmount,
        gstRate,
        gstAmount,
        totalWithGst: totalPayableAmount,
      },
      paymentPlan: updatedProject.paymentPlan,
      message,
    },
  });
});

export const createProjectPaymentOrder = createUpfrontPaymentOrder;
export const verifyProjectPayment = verifyUpfrontPayment;
export const payProjectInstallment = payUpfront;

// ==========================================
// PROJECT MANAGER UPGRADES
// ==========================================

// Helper: Check if user is Admin or Assigned PM
const requirePmOrAdmin = async (userId, projectId) => {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (user?.role === "ADMIN") return true;

  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new AppError("Project not found", 404);

  if (user?.role === "PROJECT_MANAGER" && project.managerId === userId) {
    return true;
  }

  throw new AppError("Access denied. Admin or Assigned PM only.", 403);
};

// --- Kanban Tasks ---

export const getKanbanTasks = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id } = req.params;
  if (!userId) throw new AppError("Authentication required", 401);

  // Only the project's people see its tasks: the client (owner), the accepted expert, the project's
  // manager, and Admin/Subadmin (the same people updateProject and listProjects let in).
  const [viewer, project] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { role: true } }),
    prisma.project.findUnique({
      where: { id },
      select: {
        id: true,
        ownerId: true,
        managerId: true,
        proposals: { where: { status: "ACCEPTED" }, select: { freelancerId: true } },
      },
    }),
  ]);
  if (!project) throw new AppError("Project not found", 404);
  const viewerRole = String(viewer?.role || "").toUpperCase();
  const canSeeTasks =
    viewerRole === "ADMIN" ||
    viewerRole === "SUBADMIN" ||
    String(project.ownerId || "") === String(userId) ||
    String(project.managerId || "") === String(userId) ||
    (project.proposals || []).some((proposal) => String(proposal.freelancerId || "") === String(userId));
  if (!canSeeTasks) throw new AppError("Access denied. You are not part of this project.", 403);

  const tasks = await prisma.projectTask.findMany({
    where: { projectId: id },
    orderBy: { createdAt: "asc" }
  });

  res.json({ data: tasks });
});

export const createKanbanTask = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id } = req.params;
  const { title, description, status, deadline } = req.body;
  if (!userId) throw new AppError("Authentication required", 401);
  await requirePmOrAdmin(userId, id);

  if (!title) throw new AppError("Task title is required", 400);

  const task = await prisma.projectTask.create({
    data: {
      title,
      description,
      status: status || "TO_DO",
      deadline: deadline ? new Date(deadline) : null,
      projectId: id
    }
  });

  res.status(201).json({ data: task });
});

export const updateKanbanTask = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id, taskId } = req.params;
  const { title, description, status, deadline } = req.body;
  if (!userId) throw new AppError("Authentication required", 401);
  await requirePmOrAdmin(userId, id);

  const task = await prisma.projectTask.update({
    where: { id: taskId, projectId: id },
    data: {
      ...(title && { title }),
      ...(description !== undefined && { description }),
      ...(status && { status }),
      ...(deadline !== undefined && { deadline: deadline ? new Date(deadline) : null })
    }
  });

  res.json({ data: task });
});

export const generateMicroTasks = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id } = req.params;
  if (!userId) throw new AppError("Authentication required", 401);
  await requirePmOrAdmin(userId, id);

  const project = await prisma.project.findUnique({ where: { id } });
  if (!project) throw new AppError("Project not found", 404);

  // Stub template-based generation based on project title/type
  let generatedTasks = [];
  const lowerTitle = project.title.toLowerCase();

  if (lowerTitle.includes("website") || lowerTitle.includes("app")) {
    generatedTasks = [
      { title: "Define technical requirements & stack", status: "TO_DO", deadline: null },
      { title: "Create initial UI/UX wireframes", status: "TO_DO", deadline: null },
      { title: "Setup repository and CI/CD pipelines", status: "TO_DO", deadline: null },
      { title: "Implement core backend API", status: "TO_DO", deadline: null }
    ];
  } else if (lowerTitle.includes("logo") || lowerTitle.includes("brand")) {
    generatedTasks = [
      { title: "Create moodboard and brand identity directions", status: "TO_DO", deadline: null },
      { title: "Draft 3 initial logo concepts", status: "TO_DO", deadline: null },
      { title: "Finalize logo typography and color palette", status: "TO_DO", deadline: null },
      { title: "Prepare brand guideline document", status: "TO_DO", deadline: null }
    ];
  } else {
    generatedTasks = [
      { title: "Kickoff meeting and requirement gathering", status: "TO_DO", deadline: null },
      { title: "Draft initial project milestone breakdown", status: "TO_DO", deadline: null },
      { title: "Submit first deliverable for review", status: "TO_DO", deadline: null }
    ];
  }

  res.json({ data: generatedTasks });
});

// --- Escrow Release ---

export const releaseEscrow = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id } = req.params;
  if (!userId) throw new AppError("Authentication required", 401);
  // Admin only: it marks a payment as paid (with a fixed 50% fee below) and no screen calls it.
  const actor = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (String(actor?.role || "").toUpperCase() !== "ADMIN") {
    throw new AppError("Access denied. Only an admin can release escrow.", 403);
  }

  const project = await prisma.project.findUnique({
    where: { id },
    include: {
      proposals: { where: { status: "ACCEPTED" } }
    }
  });

  if (!project) throw new AppError("Project not found", 404);
  const acceptedProposal = project.proposals[0];
  if (!acceptedProposal) throw new AppError("No accepted freelancer proposal found to release to", 400);

  const paymentPlan = resolveProjectPaymentPlan(project);
  if (!paymentPlan) throw new AppError("Could not resolve payment plan", 400);

  const nextInstallment = paymentPlan.nextUnpaidInstallment;
  if (!nextInstallment) {
    return res.json({ message: "No pending installments to release." });
  }

  const requiredPhase = nextInstallment.dueAfterCompletedPhases || 1; // Default to phase 1 if 0

  // Check for PM milestone approval explicitly for THIS exact phase
  const milestoneApproval = await prisma.milestoneApproval.findFirst({
    where: {
      projectId: id,
      phase: requiredPhase
    }
  });

  if (!milestoneApproval) {
    throw new AppError(`Project Manager must approve Phase ${requiredPhase} before these funds can be released.`, 403);
  }

  // Check existing payments to ensure idempotency
  const existingPayment = await prisma.payment.findFirst({
    where: { projectId: id, freelancerId: acceptedProposal.freelancerId }
  });

  if (existingPayment?.status === "COMPLETED") {
    return res.json({
      data: existingPayment,
      message: "Funds have already been released for this project."
    });
  }

  const amountToRelease = nextInstallment.amount;
  const platformFee = Math.round(amountToRelease * 0.5);
  const freelancerAmount = amountToRelease - platformFee;

  let payment;
  if (existingPayment && existingPayment.status === "PENDING") {
    // Update existing
    payment = await prisma.payment.update({
      where: { id: existingPayment.id },
      data: {
        status: "COMPLETED",
        paidAt: new Date()
      }
    });
  } else {
    // Create new
    payment = await prisma.payment.create({
      data: {
        amount: amountToRelease,
        platformFee,
        freelancerAmount,
        currency: "INR",
        status: "COMPLETED",
        paidAt: new Date(),
        description: "Escrow release for completed milestones",
        projectId: id,
        freelancerId: acceptedProposal.freelancerId,
        metadata: { installmentSequence: nextInstallment.sequence, phaseReleased: requiredPhase }
      }
    });
  }

  res.json({
    data: payment,
    message: "Escrow funds approved and released successfully."
  });
});

// --- Pause / resume the whole project (Admin or the project's PM) ---
// POST /projects/:id/pause { reason? } and POST /projects/:id/resume { reason? } → { data, message, aiPm, notified }.
// The status before the pause is kept in the project's audit trail (EngagementAdminAuditLog, action
// PROJECT_PAUSED, oldValue.status: the same table as manual payments, refunds and expert changes), and
// resume puts it back. Without that record: IN_PROGRESS when paid (or staff-activated), AWAITING_PAYMENT
// when an expert is hired but nothing is paid, else OPEN (project-lifecycle.js: only a payment makes a
// project IN_PROGRESS).
// A running AI PM (AiPmProject ACTIVE) is paused with the project, through the AI PM engine like
// AI PM Control's Pause (or, when the engine is off, the same status change and MANUAL run-log entry).
// Resume restarts it only when this pause paused it and nobody paused or resumed it by hand since.

const PROJECT_PAUSE_REASON_MAX = 300;
const PROJECT_PAUSED_AUDIT_ACTION = "PROJECT_PAUSED";
const PROJECT_RESUMED_AUDIT_ACTION = "PROJECT_RESUMED";
const RESUMABLE_PROJECT_STATUSES = new Set(["DRAFT", "OPEN", "AWAITING_PAYMENT", "IN_PROGRESS"]);

const readPauseReason = (body) => {
  const raw = body?.reason;
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") throw new AppError("The reason must be text.", 400);
  const reason = raw.replace(/\s+/g, " ").trim();
  if (reason.length > PROJECT_PAUSE_REASON_MAX) {
    throw new AppError(`The reason can be at most ${PROJECT_PAUSE_REASON_MAX} characters.`, 400);
  }
  return reason;
};

const asSentence = (text) => (/[.!?]$/.test(text) ? text : `${text}.`);
const toValidDate = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/** The status a paused project goes back to when no pause record says what it was. */
export const derivePausedProjectResumeStatus = (project = {}) => {
  if (isProjectPaidOrActivated(project)) return "IN_PROGRESS";
  const hired = (Array.isArray(project?.proposals) ? project.proposals : []).some(
    (proposal) => String(proposal?.status || "").toUpperCase() === "ACCEPTED"
  );
  return hired ? "AWAITING_PAYMENT" : "OPEN";
};

const writeProjectAuditEntry = async (data) => {
  if (typeof prisma.engagementAdminAuditLog?.create !== "function") return null;
  try {
    return await prisma.engagementAdminAuditLog.create({ data });
  } catch (error) {
    console.warn(`[Projects] Could not record ${data?.action} for ${data?.entityId}:`, error?.message || error);
    return null;
  }
};

/** The PROJECT_PAUSED entry of the current pause (null when the latest pause/resume entry is a resume). */
const findCurrentPauseRecord = async (projectId) => {
  if (typeof prisma.engagementAdminAuditLog?.findFirst !== "function") return null;
  try {
    const latest = await prisma.engagementAdminAuditLog.findFirst({
      where: {
        entityType: "PROJECT",
        entityId: String(projectId),
        action: { in: [PROJECT_PAUSED_AUDIT_ACTION, PROJECT_RESUMED_AUDIT_ACTION] },
      },
      orderBy: { createdAt: "desc" },
    });
    return latest?.action === PROJECT_PAUSED_AUDIT_ACTION ? latest : null;
  } catch (error) {
    console.warn("[Projects] Could not read the pause record:", error?.message || error);
    return null;
  }
};

/**
 * Pauses or resumes an AI PM project. Through the AI PM engine when it runs on this server (its lock and
 * run log, as AI PM Control's Pause / Resume); otherwise the same status change and MANUAL run-log entry
 * as the engine's manualChange. true when this call changed the status.
 */
const changeAiPmStatus = async ({ aiProjectId, action, userId }) => {
  const from = action === "pause" ? AI_PM_STATUS.ACTIVE : AI_PM_STATUS.PAUSED;
  const to = action === "pause" ? AI_PM_STATUS.PAUSED : AI_PM_STATUS.ACTIVE;
  if (isAiPmEnabled()) {
    try {
      const { getAiPm } = await import("../modules/ai-pm/index.js");
      const engine = getAiPm();
      if (typeof engine?.[action] === "function") {
        await engine[action](aiProjectId, { userId });
        return true;
      }
    } catch (error) {
      if (Number(error?.statusCode) === 400) return false; // no longer ACTIVE / PAUSED
      console.warn(`[Projects] AI PM ${action} through the engine failed; saving it directly:`, error?.message || error);
    }
  }
  const now = new Date();
  const result = await prisma.aiPmProject.updateMany({ where: { id: aiProjectId, status: from }, data: { status: to } });
  if (Number(result?.count) !== 1) return false;
  await prisma.aiPmRunLog
    .create({
      data: {
        aiProjectId,
        kind: AI_PM_RUN_KIND.MANUAL,
        trigger: `${action}${userId ? `:${userId}` : ""}`,
        startedAt: now,
        finishedAt: now,
        changes: [
          { at: now.toISOString(), entity: "project", id: aiProjectId, action, by: userId || null, set: { status: to }, via: `project_${action}` },
        ],
      },
    })
    .catch((error) => console.warn("[Projects] AI PM run log not written:", error?.message || error));
  return true;
};

const pauseAiPmWithProject = async ({ projectId, userId }) => {
  const none = { present: false, aiProjectId: null, paused: false, status: null, previousStatus: null, pausedAt: null };
  if (typeof prisma.aiPmProject?.findUnique !== "function") return none;
  try {
    const aiProject = await prisma.aiPmProject.findUnique({ where: { projectId }, select: { id: true, status: true } });
    if (!aiProject) return none;
    const base = { ...none, present: true, aiProjectId: aiProject.id, status: aiProject.status, previousStatus: aiProject.status };
    if (aiProject.status !== AI_PM_STATUS.ACTIVE) return base;
    const paused = await changeAiPmStatus({ aiProjectId: aiProject.id, action: "pause", userId });
    return paused ? { ...base, paused: true, status: AI_PM_STATUS.PAUSED, pausedAt: new Date().toISOString() } : base;
  } catch (error) {
    console.warn("[Projects] Could not pause the AI project manager:", error?.message || error);
    return none;
  }
};

const resumeAiPmAfterProjectPause = async ({ projectId, userId, pauseRecord }) => {
  const result = { present: false, aiProjectId: null, resumed: false, status: null, reason: null };
  if (typeof prisma.aiPmProject?.findUnique !== "function") return result;
  try {
    const aiProject = await prisma.aiPmProject.findUnique({ where: { projectId }, select: { id: true, status: true } });
    if (!aiProject) return result;
    Object.assign(result, { present: true, aiProjectId: aiProject.id, status: aiProject.status });
    const marker = pauseRecord?.newValue && typeof pauseRecord.newValue === "object" ? pauseRecord.newValue : {};
    if (!marker.aiPmPaused || String(marker.aiProjectId || "") !== String(aiProject.id)) {
      return { ...result, reason: "not_paused_by_project" };
    }
    if (aiProject.status !== AI_PM_STATUS.PAUSED) return { ...result, reason: "not_paused" };
    const since = toValidDate(marker.aiPmPausedAt) || toValidDate(pauseRecord?.createdAt);
    if (since && typeof prisma.aiPmRunLog?.findFirst === "function") {
      const byHand = await prisma.aiPmRunLog.findFirst({
        where: {
          aiProjectId: aiProject.id,
          kind: AI_PM_RUN_KIND.MANUAL,
          startedAt: { gt: since },
          OR: [{ trigger: { startsWith: "pause" } }, { trigger: { startsWith: "resume" } }],
        },
        select: { id: true },
      });
      if (byHand) return { ...result, reason: "changed_by_hand" };
    }
    const resumed = await changeAiPmStatus({ aiProjectId: aiProject.id, action: "resume", userId });
    return resumed ? { ...result, resumed: true, status: AI_PM_STATUS.ACTIVE } : { ...result, reason: "not_paused" };
  } catch (error) {
    console.warn("[Projects] Could not resume the AI project manager:", error?.message || error);
    return { ...result, reason: "error" };
  }
};

const loadProjectForPause = (id) =>
  prisma.project.findUnique({
    where: { id },
    include: {
      proposals: {
        where: { status: "ACCEPTED" },
        select: { freelancerId: true, status: true, coverLetter: true },
      },
    },
  });

export const pauseProject = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id } = req.params;
  if (!userId) throw new AppError("Authentication required", 401);
  await requirePmOrAdmin(userId, id);
  const reason = readPauseReason(req.body);

  const project = await loadProjectForPause(id);
  if (!project) throw new AppError("Project not found", 404);
  const previousStatus = String(project.status || "").toUpperCase();
  if (previousStatus === "PAUSED") throw new AppError("This project is already paused.", 400);
  if (previousStatus === "COMPLETED") throw new AppError("This project is completed, so it can't be paused.", 400);

  const changed = await prisma.project.updateMany({ where: { id, status: project.status }, data: { status: "PAUSED" } });
  if (Number(changed?.count) !== 1) {
    throw new AppError("The project's status changed just now. Refresh and try again.", 409);
  }
  const updated = await prisma.project.findUnique({ where: { id } });

  const pausedFreelancerId = project.proposals?.[0]?.freelancerId;
  if (pausedFreelancerId) {
    await syncFreelancerOpenToWorkStatus(pausedFreelancerId).catch(() => null);
  }

  const aiPm = await pauseAiPmWithProject({ projectId: id, userId });
  await writeProjectAuditEntry({
    adminId: userId,
    targetUserId: project.ownerId || null,
    action: PROJECT_PAUSED_AUDIT_ACTION,
    entityType: "PROJECT",
    entityId: id,
    oldValue: { status: previousStatus, aiPmStatus: aiPm.previousStatus },
    newValue: { status: "PAUSED", aiPmPaused: aiPm.paused, aiProjectId: aiPm.aiProjectId, aiPmPausedAt: aiPm.pausedAt },
    reason: reason ? `Paused. Reason: ${reason}` : "Paused.",
  });

  const notified = await announcePmProjectUpdate({
    projectId: id,
    actorId: userId,
    title: "Project paused",
    text: reason
      ? `This project is paused for now. Reason: ${asSentence(reason)} We'll let you know when it continues.`
      : "This project is paused for now. We'll let you know when it continues.",
  });

  res.json({
    data: updated,
    message: aiPm.paused ? "Project has been paused. The AI project manager is paused too." : "Project has been paused.",
    aiPm: { present: aiPm.present, paused: aiPm.paused, status: aiPm.status },
    notified,
  });
});

export const resumeProject = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id } = req.params;
  if (!userId) throw new AppError("Authentication required", 401);
  await requirePmOrAdmin(userId, id);
  const reason = readPauseReason(req.body);

  const project = await loadProjectForPause(id);
  if (!project) throw new AppError("Project not found", 404);
  if (String(project.status || "").toUpperCase() !== "PAUSED") {
    throw new AppError("This project is not paused, so there is nothing to resume.", 400);
  }

  const pauseRecord = await findCurrentPauseRecord(id);
  const recordedStatus = String(pauseRecord?.oldValue?.status || "").toUpperCase();
  const statusSource = RESUMABLE_PROJECT_STATUSES.has(recordedStatus) ? "recorded" : "derived";
  const nextStatus = statusSource === "recorded" ? recordedStatus : derivePausedProjectResumeStatus(project);

  const changed = await prisma.project.updateMany({ where: { id, status: "PAUSED" }, data: { status: nextStatus } });
  if (Number(changed?.count) !== 1) {
    throw new AppError("The project's status changed just now. Refresh and try again.", 409);
  }
  const updated = await prisma.project.findUnique({ where: { id } });

  const resumedFreelancerId = project.proposals?.[0]?.freelancerId;
  if (resumedFreelancerId) {
    await syncFreelancerOpenToWorkStatus(resumedFreelancerId).catch(() => null);
  }

  const aiPm = await resumeAiPmAfterProjectPause({ projectId: id, userId, pauseRecord });
  await writeProjectAuditEntry({
    adminId: userId,
    targetUserId: project.ownerId || null,
    action: PROJECT_RESUMED_AUDIT_ACTION,
    entityType: "PROJECT",
    entityId: id,
    oldValue: { status: "PAUSED" },
    newValue: { status: nextStatus, statusSource, aiPmResumed: aiPm.resumed, aiProjectId: aiPm.aiProjectId },
    reason: reason ? `Resumed. Reason: ${reason}` : "Resumed.",
  });

  const notified = await announcePmProjectUpdate({
    projectId: id,
    actorId: userId,
    title: "Project moving again",
    text: reason ? `This project is moving again. ${asSentence(reason)}` : "This project is moving again.",
  });

  const aiPmNote = aiPm.resumed
    ? " The AI project manager is running again."
    : aiPm.present && aiPm.status === AI_PM_STATUS.PAUSED
      ? " The AI project manager stays paused: resume it in AI PM Control."
      : "";
  res.json({
    data: updated,
    message: `Project has been resumed.${aiPmNote}`,
    status: { from: "PAUSED", to: nextStatus, source: statusSource },
    aiPm: { present: aiPm.present, resumed: aiPm.resumed, status: aiPm.status },
    notified,
  });
});

export const removeFreelancer = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id } = req.params;
  if (!userId) throw new AppError("Authentication required", 401);
  await requirePmOrAdmin(userId, id);

  // Find accepted proposal
  const project = await prisma.project.findUnique({
    where: { id },
    include: { proposals: { where: { status: "ACCEPTED" } } }
  });

  if (!project) throw new AppError("Project not found", 404);
  const acceptedProposal = project.proposals[0];
  if (!acceptedProposal) throw new AppError("No currently assigned freelancer found", 400);

  // Set proposal to REPLACED
  await prisma.proposal.update({
    where: { id: acceptedProposal.id },
    data: { status: "REPLACED" }
  });

  await syncFreelancerOpenToWorkStatus(acceptedProposal.freelancerId).catch(() => null);

  res.json({
    data: { projectId: id },
    message: "Freelancer removed. Project continuity preserved."
  });
});

export const reassignFreelancer = asyncHandler(async (req, res) => {
  const userId = req.user?.sub;
  const { id } = req.params;
  const newFreelancerId = String(req.body?.newFreelancerId || "").trim();
  const newFreelancerEmail = String(req.body?.newFreelancerEmail || "")
    .trim()
    .toLowerCase();
  if (!userId) throw new AppError("Authentication required", 401);
  await requirePmOrAdmin(userId, id);

  const actingUser = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, fullName: true },
  });

  if (!newFreelancerId && !newFreelancerEmail) {
    throw new AppError(
      "Replacement freelancer selection is required.",
      400
    );
  }

  const freelancer = newFreelancerId
    ? await prisma.user.findUnique({
      where: { id: newFreelancerId },
      select: { id: true, fullName: true, email: true, role: true },
    })
    : await prisma.user.findUnique({
      where: { email: newFreelancerEmail },
      select: { id: true, fullName: true, email: true, role: true },
    });

  if (!freelancer || freelancer.role !== "FREELANCER") {
    throw new AppError("Valid replacement freelancer not found.", 404);
  }

  const project = await prisma.project.findUnique({
    where: { id },
    include: {
      owner: {
        select: { id: true, fullName: true },
      },
      proposals: {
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
    throw new AppError("Project not found", 404);
  }

  const currentAssignment = resolveLatestAssignmentProposal(project);
  if (currentAssignment?.freelancerId === freelancer.id) {
    throw new AppError(
      "This freelancer is already assigned to the project.",
      400
    );
  }

  const directReassignmentCount = countPmFreelancerReassignments(project);
  const pendingApprovalRequest = await findOpenPmReassignmentApprovalRequest(id);
  if (
    actingUser?.role === "PROJECT_MANAGER" &&
    directReassignmentCount >= MAX_PM_DIRECT_REASSIGNMENTS
  ) {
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
        projectId: id,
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
      projectId: id,
      projectTitle: project.title,
      requestedByName: actingUser?.fullName || "Project Manager",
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

  const pendingApprovalMeta = safeJsonParse(pendingApprovalRequest?.notes, {});
  const resolvesPendingAdminApproval = Boolean(
    actingUser?.role === "ADMIN" &&
      pendingApprovalRequest &&
      (!pendingApprovalMeta.requestedFreelancerId ||
        String(pendingApprovalMeta.requestedFreelancerId) === String(freelancer.id))
  );

  const currentRequests = getFreelancerChangeRequests(project);
  const hasPendingRequest = Boolean(
    getLatestPendingFreelancerChangeRequest(project)
  );
  const replacementAmount = normalizeAmount(
    currentAssignment?.amount ?? project.budget ?? 0
  );
  const nextProjectStatus =
    project.status === "PAUSED"
      ? Number(project.spent || 0) > 0
        ? "IN_PROGRESS"
        : "OPEN"
      : project.status;

  await prisma.$transaction(async (tx) => {
    await tx.proposal.updateMany({
      where: {
        projectId: id,
        status: "ACCEPTED",
      },
      data: {
        status: "REPLACED",
        rejectionReason:
          "Reassigned by Project Manager to another freelancer.",
        rejectionReasonKey: resolvesPendingAdminApproval
          ? "project_manager_reassignment_admin_approved"
          : "project_manager_reassignment",
      },
    });

    await tx.proposal.create({
      data: {
        projectId: id,
        freelancerId: freelancer.id,
        amount: replacementAmount,
        coverLetter: hasPendingRequest
          ? "Reassigned by Project Manager after a client freelancer change request."
          : "Reassigned by Project Manager.",
        status: "ACCEPTED",
      },
    });

    await tx.project.update({
      where: { id },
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
  notifyAiPmExpertChanged({ projectId: id, freelancerId: freelancer.id, userId, reason: "Reassigned by the project manager." }); // WS-E

  try {
    await sendNotificationToUser(project.ownerId, {
      audience: "client",
      type: "freelancer_change_resolved",
      title: "Freelancer updated",
      message: `${freelancer.fullName} has been assigned to "${project.title}".`,
      data: {
        projectId: id,
        freelancerId: freelancer.id,
      },
    });
  } catch (notificationError) {
    console.error("Failed to notify client after reassignment:", notificationError);
  }

  try {
    await sendNotificationToUser(freelancer.id, {
      audience: "freelancer",
      type: "proposal",
      title: "You were assigned to a project",
      message: `You have been assigned to "${project.title}".`,
      data: {
        projectId: id,
        status: "ACCEPTED",
      },
    });
  } catch (notificationError) {
    console.error(
      "Failed to notify replacement freelancer after reassignment:",
      notificationError
    );
  }

  if (
    currentAssignment?.freelancerId &&
    currentAssignment.freelancerId !== freelancer.id
  ) {
    try {
      await sendNotificationToUser(currentAssignment.freelancerId, {
        audience: "freelancer",
        type: "proposal",
        title: "Project assignment updated",
        message: `You have been removed from "${project.title}".`,
        data: {
          projectId: id,
          status: "REPLACED",
        },
      });
    } catch (notificationError) {
      console.error(
        "Failed to notify previous freelancer after reassignment:",
        notificationError
      );
    }
  }

  if (resolvesPendingAdminApproval) {
    await prisma.adminEscalation.update({
      where: { id: pendingApprovalRequest.id },
      data: {
        status: "RESOLVED",
        notes: JSON.stringify({
          ...pendingApprovalMeta,
          approvedAt: new Date().toISOString(),
          approvedById: userId,
          approvedFreelancerId: freelancer.id,
          approvedFreelancerName: freelancer.fullName,
        }),
      },
    });

    await sendNotificationToUser(pendingApprovalRequest.raisedById, {
      audience: "client",
      type: "freelancer_change_resolved",
      title: "Admin approved reassignment",
      message: `${freelancer.fullName} has been approved and assigned to "${project.title}".`,
      data: {
        projectId: id,
        freelancerId: freelancer.id,
      },
    }).catch(() => null);
  }

  const updatedProject = await getProjectForResponse(id);

  res.json({
    data: hydrateProjectForResponse(updatedProject),
    message: `${freelancer.fullName} has been assigned to this project.`,
  });
});





