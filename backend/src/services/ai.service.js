import { existsSync, readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { env } from "../config/env.js";
import { prisma, prismaInitError } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import {
  CLIENT_BUDGET_CHIP_LABELS,
  CLIENT_CHAT_LAUNCH_RULES,
  CATA_LOW_BUDGET_REPLY,
  isClientHiddenQuestion,
  parseClientBudgetAmount,
} from "../utils/client-chat-launch.js";
import { currentChatStyle } from "../modules/site-content/site-content.js"; // round 4 (E1): website chat style
import { getCurrentRequest } from "../lib/request-context.js";
import { getAiContext } from "../lib/ai-usage-context.js";
import { buildAiUsageContext, recordAiUsageEventSafe } from "./ai-usage.service.js";
import { chatFeatureKey } from "./ai-feature-keys.js";
import { buildProjectFreelancerMatchingSeed } from "../../../src/shared/lib/project-proposal-fields.js";
import { getSopFromTitle } from "../../../src/shared/data/sopTemplates.js";
import { cleanPlanItemName } from "../../../src/shared/lib/plan-item-name.js"; // round 7 (S2)

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const FILE_SERVICE_CATALOG_PATH = join(__dirname, "../data/servicesComplete.json");
const SERVICE_CATALOG_KEY = "services_complete_nested";
const SERVICE_CATALOG_CACHE_TTL_MS = 60 * 1000;
let servicesCatalogLastSyncAt = 0;
let servicesCatalogSyncPromise = null;
let servicesCatalogLoadWarned = false;

const createEmptyServicesCatalog = () => ({
  schema_version: null,
  currency: "INR",
  global_rules: {},
  services: []
});

const loadServiceCatalogFromFile = () => {
  if (!existsSync(FILE_SERVICE_CATALOG_PATH)) {
    if (!servicesCatalogLoadWarned) {
      console.warn(
        `[AI] Service catalog file not found at ${FILE_SERVICE_CATALOG_PATH}. Continuing with an empty fallback catalog.`
      );
      servicesCatalogLoadWarned = true;
    }
    return createEmptyServicesCatalog();
  }

  try {
    const rawServicesData = readFileSync(FILE_SERVICE_CATALOG_PATH, "utf-8");
    const parsed = JSON.parse(
      rawServicesData.replace(/^[\u0000-\u001F\uFEFF]+/, "").trimStart()
    );
    return parsed && typeof parsed === "object"
      ? parsed
      : createEmptyServicesCatalog();
  } catch (error) {
    if (!servicesCatalogLoadWarned) {
      console.warn(
        `[AI] Failed to read local service catalog file. Continuing with an empty fallback catalog: ${error?.message || error}`
      );
      servicesCatalogLoadWarned = true;
    }
    return createEmptyServicesCatalog();
  }
};

let servicesData = loadServiceCatalogFromFile();

const denormalizeCollection = (node) => {
  if (Array.isArray(node)) return node;
  if (!node || typeof node !== "object") return [];

  const byId = node.byId && typeof node.byId === "object" ? node.byId : {};
  const allIds = Array.isArray(node.allIds) ? node.allIds : Object.keys(byId);
  return allIds
    .map((id) => byId[id])
    .filter(Boolean);
};

const normalizeServiceShape = (service = {}) => ({
  ...service,
  questions: denormalizeCollection(service.questions).map((question = {}) => ({
    ...question,
    options: denormalizeCollection(question.options)
  }))
});

const normalizeCatalogPayload = (payload, schemaVersion, currency) => {
  if (!payload || typeof payload !== "object") return null;

  const rawServices = denormalizeCollection(payload.services);
  const services = rawServices.map((service) => normalizeServiceShape(service));
  if (services.length === 0) return null;

  return {
    schema_version:
      payload?.meta?.schemaVersion ||
      payload?.schema_version ||
      schemaVersion ||
      null,
    currency: payload?.meta?.currency || payload?.currency || currency || null,
    global_rules: payload?.globalRules || payload?.global_rules || {},
    services
  };
};

const loadServiceCatalogFromDb = async () => {
  if (!prisma || prismaInitError) return null;

  try {
    // OLD: Fetch JSON blob
    // const catalog = await prisma.serviceCatalog.findUnique({ ... });

    // NEW: Fetch from Relational Tables
    const services = await prisma.service.findMany({
      include: {
        questions: {
          orderBy: { order: 'asc' }
        },
        tools: {
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        },
      }
    });

    if (!services || services.length === 0) return null;

    // Transform to expected structure for AI logic
    // The internal logic expects { services: [ { id, name, questions: [ { id, question, options } ] } ] }

    // We assume currency/schemaVersion defaults for now or fetch from a config if needed.
    // The previous JSON had currency in root, now it's on service level, but usually consistent.
    const currency = services[0]?.currency || "INR";

    const formattedServices = services.map(s => ({
      id: s.slug,
      slug: s.slug,
      name: s.name,
      description: s.description,
      active: s.active,
      aiPrompt: s.aiPrompt || "",
      proposalStructure: s.proposalStructure || "",
      agencyProposalStructure: s.agencyProposalStructure || "",
      proposalPrompt: s.proposalPrompt || "",
      requirementPlaceholder: s.requirementPlaceholder || "", // round 4 (E1): website requirement box text
      min_budget: s.minBudget, // internal logic might use this
      minBudget: s.minBudget,
      currency: s.currency,
      tools: Array.isArray(s.tools)
        ? s.tools.map((tool) => ({
            id: tool.id,
            name: tool.name,
            label: tool.name,
            sortOrder: tool.sortOrder,
          }))
        : [],
      questions: s.questions.map(q => ({
        id: q.slug,
        question: q.text,
        type: q.type,
        options: q.options || [],
        required: q.required
      }))
    }));

    return {
      schema_version: "1.0",
      currency: currency,
      global_rules: {}, // global rules were in JSON, we might need to migrate them to a Config table later, for now empty or hardcoded if critical
      services: formattedServices
    };

  } catch (error) {
    if (!servicesCatalogLoadWarned) {
      console.warn(
        `[AI] Failed to load service catalog from DB. Falling back to file: ${error?.message || error}`
      );
      servicesCatalogLoadWarned = true;
    }
    return null;
  }
};

const ensureServicesCatalogLoaded = async (force = false) => {
  const now = Date.now();
  if (
    !force &&
    servicesCatalogLastSyncAt > 0 &&
    now - servicesCatalogLastSyncAt < SERVICE_CATALOG_CACHE_TTL_MS
  ) {
    return servicesData;
  }

  if (servicesCatalogSyncPromise) {
    return servicesCatalogSyncPromise;
  }

  servicesCatalogSyncPromise = (async () => {
    const dbCatalog = await loadServiceCatalogFromDb();
    if (dbCatalog?.services?.length) {
      servicesData = dbCatalog;
    } else {
      // Fall back to the bundled file (or the empty-safe fallback when unavailable).
      servicesData = loadServiceCatalogFromFile();
      console.log("Using file-based catalog as fallback or initial state.");
    }
    servicesCatalogLastSyncAt = Date.now();
    return servicesData;
  })();

  try {
    return await servicesCatalogSyncPromise;
  } finally {
    servicesCatalogSyncPromise = null;
  }
};

const OPENROUTER_API_URL = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_MODEL =
  env.OPENROUTER_MODEL || process.env.OPENROUTER_MODEL || "openai/gpt-5.1";
const FALLBACK_MODEL =
  env.OPENROUTER_MODEL_FALLBACK ||
  process.env.OPENROUTER_MODEL_FALLBACK ||
  "";
const DEFAULT_REFERER =
  process.env.FRONTEND_URL || env.CORS_ORIGIN || "http://localhost:5173";
const PROJECT_SOP_PHASE_COUNT = 4;
const PROJECT_SOP_MIN_TASKS_PER_PHASE = 4;
const PROJECT_SOP_MAX_TASKS_PER_PHASE = 6;
const PROJECT_SOP_MAX_TASK_TITLE_WORDS = 12;
const PROJECT_SOP_MAX_TASK_TITLE_LENGTH = 100;
const PROJECT_SOP_GENERIC_PHASE_LABELS = Object.freeze([
  "Scope and planning",
  "Direction and approval",
  "Execution and review",
  "Delivery and handover",
]);
const PROJECT_SOP_GENERIC_TASK_TEMPLATES = Object.freeze([
  ["Confirm goals", "Lock scope", "Share references", "Align timeline", "Define deliverables", "Confirm owners"],
  ["Draft first approach", "Review direction", "Collect feedback", "Refine output", "Approve direction", "Lock next steps"],
  ["Build core work", "Apply revisions", "Run quality check", "Resolve blockers", "Track progress", "Prepare final assets"],
  ["Test final output", "Share final files", "Handover access", "Document next steps", "Close approvals", "Confirm closure"],
]);

const OPENROUTER_AUTH_ERROR_REGEX =
  /user not found|invalid api key|unauthorized|forbidden|invalid token/i;
const OPENROUTER_FALLBACK_ERROR_REGEX =
  /model|quota|credit|payment|insufficient|not available|unavailable|not found|unsupported|overloaded|rate limit/i;

const stripMarkdownHeadings = (text = "") => text;

const stripBlockedMarker = (text = "") => {
  if (typeof text !== "string") return text;
  return text
    .replace(/[ \t]*\[blocked\][ \t]*/gi, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
};

const stripEmojis = (text = "") => {
  if (typeof text !== "string") return text;
  return text
    .replace(/[#*0-9]\uFE0F?\u20E3/gu, "")
    .replace(/[\p{Extended_Pictographic}\u200D\uFE0F]/gu, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .trim();
};

const buildOpenRouterAuthError = (providerStatus, model) =>
  new AppError(
    "OpenRouter authentication failed. Verify OPENROUTER_API_KEY in your deployment environment (e.g. Vercel Project Settings -> Environment Variables).",
    502,
    {
      provider: "openrouter",
      providerStatus,
      model
    }
  );

const shouldRetryWithFallbackModel = (statusCode, errorMessage = "") =>
  statusCode === 402 ||
  statusCode === 404 ||
  statusCode === 429 ||
  statusCode >= 500 ||
  OPENROUTER_FALLBACK_ERROR_REGEX.test(errorMessage);

const requestOpenRouterCompletion = async ({
  apiKey,
  title,
  messages,
  temperature,
  maxTokens,
  trackingContext = null,
  trackingMetadata = {},
  featureKey = null,
  projectId = null,
  userId = null,
}) => {
  const modelsToTry = [DEFAULT_MODEL];
  if (FALLBACK_MODEL && !modelsToTry.includes(FALLBACK_MODEL)) {
    modelsToTry.push(FALLBACK_MODEL);
  }

  const overallStartedAt = getAiServiceNow();
  const attempts = [];
  const resolvedTrackingContext = trackingContext || buildAiUsageContext({ featureKey, projectId, userId });
  // One AI usage row for every attempt, also one that never got an answer.
  const recordAttempt = (model, fields) =>
    recordAiUsageEventSafe({ context: resolvedTrackingContext, provider: "openrouter", model, title, ...fields });

  for (let index = 0; index < modelsToTry.length; index += 1) {
    const model = modelsToTry[index];
    const hasFallback = index < modelsToTry.length - 1;
    let response;
    const attemptStartedAt = getAiServiceNow();

    try {
      response = await fetch(OPENROUTER_API_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": DEFAULT_REFERER,
          "X-Title": title
        },
        body: JSON.stringify({
          model,
          messages,
          temperature,
          max_tokens: maxTokens,
          usage: { include: true }
        })
      });
    } catch (error) {
      await recordAttempt(model, {
        responseStatus: "error",
        durationMs: roundDurationMs(getAiServiceNow() - attemptStartedAt),
        metadata: { errorMessage: error?.message || "Network request failed", temperature, maxTokens, ...trackingMetadata },
      });
      throw new AppError("AI provider network error. Please try again.", 502, {
        provider: "openrouter",
        model,
        cause: error?.message || "Network request failed"
      });
    }

    const data = await response.json().catch(() => null);
    const attemptDurationMs = roundDurationMs(getAiServiceNow() - attemptStartedAt);

    if (response.ok) {
      if (!data) {
        await recordAttempt(model, {
          responseStatus: "error",
          responseStatusCode: response.status,
          durationMs: attemptDurationMs,
          metadata: { errorMessage: "Invalid response", temperature, maxTokens, ...trackingMetadata },
        });
        throw new AppError("AI API returned an invalid response", 502, {
          provider: "openrouter",
          model
        });
      }

      attempts.push({
        model,
        status: response.status,
        durationMs: attemptDurationMs,
        ok: true,
      });

      await recordAttempt(model, {
        usage: data?.usage || null,
        responseStatus: "success",
        responseStatusCode: response.status,
        durationMs: attemptDurationMs,
        metadata: {
          attemptCount: attempts.length,
          attempts,
          temperature,
          maxTokens,
          ...trackingMetadata,
        },
      });

      return {
        data,
        model,
        attempts,
        attemptCount: attempts.length,
        durationMs: roundDurationMs(getAiServiceNow() - overallStartedAt),
      };
    }

    const errorMessage = data?.error?.message || "AI API request failed";
    attempts.push({
      model,
      status: response.status,
      durationMs: attemptDurationMs,
      ok: false,
      errorMessage,
    });
    const isAuthError =
      response.status === 401 ||
      response.status === 403 ||
      OPENROUTER_AUTH_ERROR_REGEX.test(errorMessage);

    await recordAttempt(model, {
      usage: data?.usage || null,
      responseStatus: "error",
      responseStatusCode: response.status,
      durationMs: attemptDurationMs,
      metadata: {
        attemptCount: attempts.length,
        attempts,
        errorMessage,
        temperature,
        maxTokens,
        ...trackingMetadata,
      },
    });

    if (isAuthError) {
      throw buildOpenRouterAuthError(response.status, model);
    }

    if (hasFallback && shouldRetryWithFallbackModel(response.status, errorMessage)) {
      const fallbackModel = modelsToTry[index + 1];
      console.warn(
        `[AI] OpenRouter request failed for model "${model}" with status ${response.status}: ${errorMessage}. Retrying with fallback model "${fallbackModel}".`
      );
      continue;
    }

    throw new AppError(errorMessage, 502, {
      provider: "openrouter",
      providerStatus: response.status,
      model
    });
  }

  throw new AppError("AI API request failed", 502, {
    provider: "openrouter"
  });
};

const formatWebsiteTypeLabel = (value = "") =>
  value
    .split("_")
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ""))
    .join(" ");

const buildWebsiteTypeReference = () => {
  const websiteService = servicesData.services.find(
    (service) =>
      service.id === "web_development" ||
      service.id === "website_uiux" ||
      service.id === "website_ui_ux"
  );
  const websiteTypes = Array.isArray(websiteService?.website_types)
    ? websiteService.website_types
    : [];

  if (websiteTypes.length === 0) {
    return "";
  }

  const typeLines = websiteTypes.map((entry) => {
    const label = formatWebsiteTypeLabel(entry.type || "");
    const pages = Array.isArray(entry.pages) ? entry.pages.join(", ") : "";
    return `- ${entry.type} (${label}): ${pages}`;
  });

  const universalPages = Array.isArray(websiteService?.universal_pages)
    ? websiteService.universal_pages
    : [];
  const universalLine = universalPages.length
    ? `Universal pages (add when relevant): ${universalPages.join(", ")}`
    : "";

  return [
    "WEBSITE TYPE REFERENCE (use only for Web Development service):",
    ...typeLines,
    universalLine
  ]
    .filter(Boolean)
    .join("\n");
};

const normalizeServiceText = (value = "") =>
  value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const tokenizeServiceText = (value = "") =>
  normalizeServiceText(value)
    .split(/\s+/)
    .filter(Boolean);

const getServiceDefinition = (serviceName = "") => {
  const normalized = normalizeServiceText(serviceName);
  if (!normalized) return null;

  let bestMatch = null;
  let bestScore = 0;

  for (const service of servicesData.services || []) {
    const nameNormalized = normalizeServiceText(service.name || "");
    const idNormalized = normalizeServiceText(service.id || "");
    let score = 0;

    if (nameNormalized === normalized || idNormalized === normalized) score += 5;
    if (nameNormalized && (nameNormalized.includes(normalized) || normalized.includes(nameNormalized))) {
      score += 3;
    }
    if (idNormalized && (idNormalized.includes(normalized) || normalized.includes(idNormalized))) {
      score += 2;
    }

    const candidateTokens = new Set(
      tokenizeServiceText(`${service.name || ""} ${service.id || ""}`)
    );
    for (const token of tokenizeServiceText(serviceName)) {
      if (candidateTokens.has(token)) score += 1;
    }

    if (score > bestScore) {
      bestScore = score;
      bestMatch = service;
    }
  }

  return bestScore > 0 ? bestMatch : null;
};

const RANGE_SEPARATOR_PATTERN = "[-–—]";
const TIME_RANGE_REGEX = new RegExp(
  `\\d+(?:\\s*${RANGE_SEPARATOR_PATTERN}\\s*\\d+)?\\s*(?:day|week|month)s?`,
  "i"
);
const TIMELINE_QUESTION_REGEX =
  /timeline|when.*launch|deadline|how soon|when.*need|when would you like|turnaround|delivery/i;
const PRICING_LEVEL_QUESTION_REGEX =
  /pricing level|budget level|pricing tier|budget tier|level best matches/i;

const extractTimelineValue = (text = "") => {
  if (typeof text !== "string") return null;
  const durationMatch = text.match(TIME_RANGE_REGEX);
  if (durationMatch) {
    return durationMatch[0].replace(/\s+/g, " ").trim();
  }
  if (/asap|urgent|immediately|as soon as possible/i.test(text)) return "Urgent";
  if (/flexible|no rush|whenever/i.test(text)) return "Flexible";

  const keywordMatch = text.match(
    /short[-\s]?term|medium[-\s]?term|long[-\s]?term|standard timeline|fast turnaround|ongoing/i
  );
  if (keywordMatch) {
    return keywordMatch[0].replace(/\s+/g, " ").trim();
  }
  return null;
};

const extractPricingLevel = (text = "", allowShort = false) => {
  if (typeof text !== "string") return null;
  const fullMatch = text.match(
    /\b(entry level|growth level|enterprise level|premium level)\b/i
  );
  if (fullMatch) {
    const normalized = fullMatch[1].replace(/\s+/g, " ").toLowerCase();
    return `${normalized.charAt(0).toUpperCase()}${normalized.slice(1)}`;
  }

  if (allowShort) {
    const shortMatch = text.match(/\b(entry|growth|enterprise|premium)\b/i);
    if (shortMatch) {
      const normalized = shortMatch[1].toLowerCase();
      return `${normalized.charAt(0).toUpperCase()}${normalized.slice(1)} level`;
    }
  }
  return null;
};

export const formatCurrencyValue = (amount, currencyCode = "INR") => {
  if (typeof amount !== "number" || Number.isNaN(amount)) return null;
  const localeMap = {
    USD: "en-US",
    EUR: "de-DE",
    GBP: "en-GB",
    INR: "en-IN"
  };
  const locale = localeMap[currencyCode] || "en-US";
  return amount.toLocaleString(locale);
};

const BUDGET_EXCHANGE_RATES_TO_INR = {
  INR: 1,
  USD: 83,
  EUR: 90,
  GBP: 105
};

const normalizeBudgetCurrencyCode = (currencyCode = "") => {
  const normalized = String(currencyCode || "").trim().toUpperCase();
  if (!normalized) return "INR";
  if (normalized === "$") return "USD";
  if (normalized === "€") return "EUR";
  if (normalized === "£") return "GBP";
  return BUDGET_EXCHANGE_RATES_TO_INR[normalized] ? normalized : "INR";
};

export const convertBudgetAmount = (
  amount,
  fromCurrency = "INR",
  toCurrency = "INR"
) => {
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount)) return null;

  const sourceCurrency = normalizeBudgetCurrencyCode(fromCurrency);
  const targetCurrency = normalizeBudgetCurrencyCode(toCurrency);
  const sourceRate = BUDGET_EXCHANGE_RATES_TO_INR[sourceCurrency];
  const targetRate = BUDGET_EXCHANGE_RATES_TO_INR[targetCurrency];

  if (!sourceRate || !targetRate) return null;

  const amountInInr = numericAmount * sourceRate;
  return amountInInr / targetRate;
};

const normalizeQuestionText = (value = "") =>
  normalizeServiceText(value).replace(/\s+/g, " ").trim();

const QUESTION_STOPWORDS = new Set([
  "what",
  "which",
  "how",
  "when",
  "where",
  "why",
  "do",
  "does",
  "is",
  "are",
  "can",
  "could",
  "would",
  "should",
  "you",
  "your",
  "the",
  "a",
  "an",
  "to",
  "for",
  "of",
  "in",
  "on",
  "with",
  "like",
  "need",
  "want",
  "prefer",
  "please"
]);

const extractAssistantQuestionLine = (assistantText = "") => {
  if (typeof assistantText !== "string") return null;
  const lines = assistantText
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].includes("?")) return lines[i];
  }

  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (/^(what|which|how|when|where|why|do|does|is|are|can|could|would|should)\b/i.test(lines[i])) {
      return lines[i];
    }
  }

  return null;
};

const tokensForMatch = (value = "") =>
  normalizeQuestionText(value)
    .split(" ")
    .filter((token) => {
      if (!token) return false;
      if (/^\d+$/.test(token)) return true;
      return token.length > 2 && !QUESTION_STOPWORDS.has(token);
    });

const getQuestionMatchScore = (assistantQuestion = "", questionText = "") => {
  const assistantNormalized = normalizeQuestionText(assistantQuestion);
  const questionNormalized = normalizeQuestionText(questionText);
  if (!assistantNormalized || !questionNormalized) return 0;

  if (
    assistantNormalized.includes(questionNormalized) ||
    questionNormalized.includes(assistantNormalized)
  ) {
    return 1;
  }

  const questionTokens = tokensForMatch(questionNormalized);
  if (!questionTokens.length) return 0;
  const assistantTokens = new Set(tokensForMatch(assistantNormalized));

  let hits = 0;
  for (const token of questionTokens) {
    if (assistantTokens.has(token)) hits += 1;
  }
  return hits / questionTokens.length;
};

const findLastIndex = (items = [], predicate) => {
  if (!Array.isArray(items)) return -1;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    if (predicate(items[i], i)) return i;
  }
  return -1;
};

const findBestQuestionMatch = (assistantQuestion, questions, usedQuestionIds) => {
  let bestMatch = null;
  let bestScore = 0;

  for (const question of questions || []) {
    if (!question?.id || usedQuestionIds.has(question.id)) continue;
    const score = getQuestionMatchScore(assistantQuestion, question.question || "");
    if (score > bestScore) {
      bestScore = score;
      bestMatch = question;
    }
  }

  return bestScore >= 0.6 ? bestMatch : null;
};

const KEYBOARD_MASH_PATTERNS = [
  "qwertyuiop",
  "poiuytrewq",
  "asdfghjkl",
  "lkjhgfdsa",
  "zxcvbnm",
  "mnbvcxz"
];

const isKeyboardMash = (text = "") => {
  if (typeof text !== "string") return false;
  const normalized = text.toLowerCase().replace(/[^a-z]/g, "");
  if (normalized.length < 5) return false;

  return KEYBOARD_MASH_PATTERNS.some((pattern) => {
    for (let i = 0; i <= pattern.length - 5; i += 1) {
      const slice = pattern.slice(i, i + 5);
      if (normalized.includes(slice)) return true;
    }
    return false;
  });
};

const isLowSignalText = (text = "", { minLength = 2 } = {}) => {
  if (typeof text !== "string") return true;
  const trimmed = text.trim();
  if (!trimmed) return true;
  const normalized = trimmed.replace(/\s+/g, "");
  if (normalized.length < minLength) return true;
  if (/^[^a-z0-9]+$/i.test(normalized)) return true;
  if (isKeyboardMash(trimmed)) return true;

  const alnum = normalized.replace(/[^a-z0-9]/gi, "");
  if (alnum.length >= 3) {
    const uniqueChars = new Set(alnum.toLowerCase());
    if (uniqueChars.size <= 1) return true;
  }

  const lettersOnly = normalized.replace(/[^a-z]/gi, "");
  if (!/\s/.test(trimmed) && lettersOnly.length >= 10) {
    const vowelCount = (lettersOnly.match(/[aeiou]/gi) || []).length;
    if (vowelCount / lettersOnly.length < 0.2) return true;
  }

  return false;
};

const getMinimumAnswerLength = (question = {}, assistantQuestionLine = "") => {
  const questionText = `${question?.question || ""} ${assistantQuestionLine || ""}`;
  if (/name\??$/i.test(questionText.trim()) || /your name/i.test(questionText)) {
    return 2;
  }
  if (/business|company/i.test(questionText) && /name/i.test(questionText)) {
    return 2;
  }
  if (/describe|briefly|detail|requirements|about|tell me/i.test(questionText)) {
    return 5;
  }
  return 3;
};

const getUsedQuestionIds = (conversationHistory = [], serviceDefinition) => {
  if (!Array.isArray(serviceDefinition?.questions)) return new Set();
  const used = new Set();
  for (let i = 0; i < conversationHistory.length - 1; i += 1) {
    const msg = conversationHistory[i];
    const nextMsg = conversationHistory[i + 1];
    if (msg?.role !== "assistant" || nextMsg?.role !== "user") continue;
    const assistantQuestion = extractAssistantQuestionLine(msg.content || "");
    if (!assistantQuestion) continue;
    const matched = findBestQuestionMatch(
      assistantQuestion,
      serviceDefinition.questions,
      used
    );
    if (matched?.id) used.add(matched.id);
  }
  return used;
};

const hasValidOptionSelection = (text = "", options = [], question = {}) => {
  if (!Array.isArray(options) || options.length === 0) return false;
  const trimmed = String(text || "").trim();
  if (!trimmed) return false;

  const { numbers } = parseNumericSelections(trimmed, options.length);
  if (numbers.length) return true;
  if (findOptionLabelMatch(options, trimmed, question)) return true;

  const items = splitMultiSelectItems(trimmed);
  const labels = matchOptionLabelsFromItems(options, items).filter(
    (item) => !isNumericChoiceToken(item)
  );
  return labels.length > 0;
};

const buildClarificationMessage = ({
  questionText = "",
  options = [],
  isBudget = false
}) => {
  if (isBudget) {
    return "What is your budget for this project?";
  }

  const resolvedQuestion = questionText || "Could you share that again?";
  const lines = [];

  lines.push("Quick check - I want to make sure I get this right.");

  lines.push("");
  lines.push(`**${resolvedQuestion}**`);

  if (options.length) {
    lines.push("");
    options.forEach((option, index) => {
      const label = option?.label || "";
      if (!label) return;
      lines.push(`${index + 1}. ${label}`);
    });
    lines.push("");
    lines.push("Pick any that fit - multiple is fine.");
    lines.push("If none fit, just type your own.");
  } else {
    lines.push("");
    lines.push("A few words is perfect.");
  }

  return lines.join("\n");
};

const hasNumberedOptionsInText = (text = "") =>
  /(^|\n)\s*\d+\s*[\.)]\s+\S+/m.test(text || "");

const extractBulletItems = (text = "") => {
  if (typeof text !== "string") return [];
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^[-•]/.test(line) || /^\d+\./.test(line))
    .map((line) => line.replace(/^[-•]\s*/, "").replace(/^\d+\.\s*/, "").trim())
    .filter(Boolean);
};

const splitCommaOutsideParens = (value = "") => {
  if (typeof value !== "string") return [];
  const items = [];
  let current = "";
  let depth = 0;

  for (const char of value) {
    if (char === "(") depth += 1;
    if (char === ")" && depth > 0) depth -= 1;

    if (char === "," && depth === 0) {
      if (current.trim()) items.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }

  if (current.trim()) items.push(current.trim());
  return items;
};

const splitMultiSelectItems = (text = "") => {
  if (typeof text !== "string") return [];
  const bulletItems = extractBulletItems(text);
  if (bulletItems.length) return bulletItems;

  const normalized = text.replace(/\band\b/gi, ",");
  const commaItems = splitCommaOutsideParens(normalized);
  const items = [];

  commaItems.forEach((chunk) => {
    chunk
      .split(/[;\/\n]/)
      .map((item) => item.trim())
      .filter(Boolean)
      .forEach((item) => items.push(item));
  });

  return items;
};

const normalizeFeatureList = (value, fallback = []) => {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value === "string") {
    return splitCommaOutsideParens(value)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (Array.isArray(fallback)) {
    return fallback.map((item) => String(item).trim()).filter(Boolean);
  }
  return [];
};

const matchOptionLabelsFromItems = (options = [], items = []) => {
  if (!Array.isArray(options) || !Array.isArray(items)) return [];
  const matched = [];

  items.forEach((item) => {
    const normalizedItem = normalizeQuestionText(item);
    if (!normalizedItem) return;

    const optionMatch = options.find((option) => {
      const normalizedLabel = normalizeQuestionText(option.label || "");
      if (!normalizedLabel) return false;
      return (
        normalizedLabel.includes(normalizedItem) ||
        normalizedItem.includes(normalizedLabel)
      );
    });
    if (optionMatch?.label) {
      matched.push(optionMatch.label);
    } else {
      matched.push(item);
    }
  });

  return Array.from(new Set(matched));
};

const isNumericChoiceToken = (value = "") =>
  /^\d+(?:\s*(?:-|to)\s*\d+)?$/i.test(String(value).trim());

const isLikelyOptionSelectionReply = (value = "") => {
  const trimmed = String(value || "").trim();
  if (!trimmed) return false;

  // Common menu-style numeric replies: "1", "2.", "1,3", "2 and 4", "1-3"
  if (/^\d{1,2}(?:\s*[.)])?$/.test(trimmed)) return true;
  if (
    /^\d{1,2}(?:\s*(?:,|\/|&|and|or|-|to)\s*\d{1,2})+(?:\s*[.)])?$/i.test(
      trimmed
    )
  ) {
    return true;
  }

  return false;
};

const parseNumericSelections = (text = "", optionsLength = 0) => {
  const trimmed = text.trim();
  if (!trimmed) return { numbers: [], ambiguous: false };

  const rangeNumbers = [];
  const rangeRegex = /(\d+)\s*(?:-|to)\s*(\d+)/gi;
  let rangeMatch = null;
  while ((rangeMatch = rangeRegex.exec(trimmed)) !== null) {
    const start = Number.parseInt(rangeMatch[1], 10);
    const end = Number.parseInt(rangeMatch[2], 10);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    const min = Math.min(start, end);
    const max = Math.max(start, end);
    if (optionsLength && (min < 1 || max > optionsLength)) continue;
    for (let i = min; i <= max; i += 1) {
      rangeNumbers.push(i);
    }
  }

  const digitsOnly = /^[\d\s,.-]+$/.test(trimmed);
  const hasSeparator = /[,\s]/.test(trimmed);
  const numberMatches = trimmed.match(/\b\d+\b/g) || [];
  if (!numberMatches.length && rangeNumbers.length === 0) {
    return { numbers: [], ambiguous: false };
  }

  let numbers = [];
  let ambiguous = false;

  if (numberMatches.length === 1 && digitsOnly && !hasSeparator && numberMatches[0].length > 1) {
    numbers = numberMatches[0]
      .split("")
      .map((value) => Number.parseInt(value, 10))
      .filter((value) => Number.isFinite(value) && value > 0);
    ambiguous = true;
  } else {
    numbers = numberMatches
      .map((value) => Number.parseInt(value, 10))
      .filter((value) => Number.isFinite(value) && value > 0);
  }

  if (rangeNumbers.length) {
    numbers = numbers.concat(rangeNumbers);
    ambiguous = false;
  }

  const validNumbers = optionsLength
    ? numbers.filter((value) => value <= optionsLength)
    : numbers;

  return { numbers: Array.from(new Set(validNumbers)), ambiguous };
};

// Budget parsing is shared with the guest chat (see utils/client-chat-launch.js).
// It maps budget chips to the top of their band and never reads ages or counts
// ("I'm 25", "5 pages", "10 products", "3 years") as a budget.
const NUMBER_WORD_COUNT_CONTEXT_REGEX =
  /\b(?:pages?|products?|items?|years?|yrs?|months?|weeks?|days?|people|persons?|employees?|users?|customers?|screens?|sections?|old|saal|log)\b/i;

const parseNumberWordsBudget = (text = "") => {
  if (typeof text !== "string" || /\d/.test(text)) return null;
  if (NUMBER_WORD_COUNT_CONTEXT_REGEX.test(text) && !hasBudgetSignal(text)) return null;
  if (/\b(?:i am|i'm|im|age|aged)\b/i.test(text) && !hasBudgetSignal(text)) return null;
  const wordAmount = extractNumberWordsValue(text);
  if (!Number.isFinite(wordAmount)) return null;
  return { amount: wordAmount, currency: "INR" };
};

export const parseBudgetFromText = (text = "") => {
  if (typeof text !== "string") return null;
  const parsed = parseClientBudgetAmount(text);
  if (parsed?.amount && Number.isFinite(parsed.amount)) return parsed;
  return parseNumberWordsBudget(text);
};

export const parseFlexibleBudgetFromText = (text = "") => parseBudgetFromText(text);

const convertParsedBudgetAmount = (parsedBudget = null, targetCurrency = "INR") => {
  if (!parsedBudget?.amount) return null;
  return convertBudgetAmount(
    parsedBudget.amount,
    parsedBudget.currency || "INR",
    targetCurrency
  );
};

const BUDGET_QUESTION_REGEX = /budget|investment|price|cost|spend|how much/i;
const hasBudgetSignal = (text = "") => {
  if (!text) return false;
  if (BUDGET_QUESTION_REGEX.test(text)) return true;
  if (/(₹|rs\.?|inr|\$|usd|€|eur|£|gbp)/i.test(text)) return true;
  if (/\b(lakh|lac|crore|cr|million|billion|thousand|k)\b/i.test(text)) return true;
  return false;
};

const BUDGET_WARNING_REGEX =
  /budget.*below|below.*minimum|required.*minimum|minimum required/i;
const BUDGET_CANNOT_INCREASE_REGEX =
  /can't increase|cannot increase|can't go higher|cannot go higher|can't raise|cannot raise|can't stretch|cannot stretch|budget (is )?(fixed|tight|limited)|no (extra|more) budget|not possible to increase|can't exceed|cannot exceed|not flexible|no flexibility|can't add|cannot add/i;
const BUDGET_NEGATIVE_ONLY_REGEX =
  /^(no|nope|nah|not really|can't|cannot|unfortunately no)$/i;
const BUDGET_INCREASE_REQUEST_REGEX =
  /increase|raise|at least|minimum|below.*minimum|below the minimum|start(?:ing)?(?: line| budget)?|start(?:ing)? at|stretch|nudge|doable|can you (?:nudge|stretch)|would that be doable/i;
const BUDGET_CANONICAL_QUESTION = "What is your budget for this project?";
const BUDGET_PROMPT_HELPER_REGEX =
  /quick\s+\*{0,2}budget|budget ballpark|simple number works|for example:\s*\d[\d,]*/i;
const BUDGET_PROMPT_WARNING_REGEX =
  /minimum|required|below|increase|quality|continue with this budget|not able to increase/i;
const BUDGET_ACCEPTED_REGEX =
  /\bbudget\b.*\b(noted|recorded|captured|confirmed|locked)\b|all set\b|i(?:'|\u2019)?ve noted/i;
const BUDGET_LIMITATIONS_ACCEPTED_REGEX =
  /scope,\s*features,\s*and\s*quality.*may be limited.*industry standards|budget is noted.*may be limited|start with what fits your budget|smaller starting scope/i;
const formatInr = (value) => {
  if (!Number.isFinite(value)) return "";
  return `₹${Math.round(value).toLocaleString("en-IN")}`;
};

const normalizeBudgetPromptMessage = (text = "") => {
  if (typeof text !== "string") return "";
  const trimmed = text.trim();
  if (!trimmed) return "";
  if (trimmed === BUDGET_CANONICAL_QUESTION) return trimmed;

  const hasBudgetQuestion = /budget/i.test(trimmed) && /\?/.test(trimmed);
  if (!hasBudgetQuestion) return trimmed;
  if (BUDGET_PROMPT_WARNING_REGEX.test(trimmed)) return trimmed;

  if (
    BUDGET_PROMPT_HELPER_REGEX.test(trimmed) ||
    /\b(what(?:'s| is)\s+your\s+budget|share\s+your\s+budget)\b/i.test(trimmed)
  ) {
    return BUDGET_CANONICAL_QUESTION;
  }

  return trimmed;
};

const applyDynamicEmphasis = (text = "") => {
  if (typeof text !== "string") return "";
  if (text.trim() === BUDGET_CANONICAL_QUESTION) return BUDGET_CANONICAL_QUESTION;
  if (/\*\*.+?\*\*/.test(text)) return text;

  let updated = text;
  updated = updated.replace(/(₹\s?[\d,]+(?:\.\d+)?)/g, "**$1**");
  updated = updated.replace(/\b(\d+\s*(?:day|days|week|weeks|month|months|year|years))\b/gi, "**$1**");
  updated = updated.replace(
    /\b(Budget|Timeline|Requirements|Objectives|Deliverables|Features|Question|Next Steps|Summary)\b/gi,
    "**$1**"
  );

  if (/\*\*.+?\*\*/.test(updated)) return updated;

  const lines = updated.split("\n");
  let emphasized = false;
  const nextLines = lines.map((line) => {
    if (emphasized) return line;
    const headingMatch = line.match(/^(#{1,6}\s+)(.+)$/);
    if (headingMatch) {
      const [, prefix, content] = headingMatch;
      const phraseMatch = content.match(/^([^.!?:\n]{1,40})([.!?:].*)?$/);
      if (phraseMatch) {
        const phrase = phraseMatch[1].trim();
        const rest = phraseMatch[2] || content.slice(phrase.length);
        emphasized = true;
        return `${prefix}**${phrase}**${rest}`;
      }
      emphasized = true;
      return `${prefix}**${content.trim()}**`;
    }
    return line;
  });

  if (emphasized) return nextLines.join("\n");

  return updated.replace(
    /^(\s*)([^.!?:\n]{1,40})([.!?:])?/m,
    (_match, leading, phrase, punctuation = "") =>
      `${leading}**${phrase.trim()}**${punctuation}`
  );
};

const formatBudgetUnit = (unit = "") =>
  unit ? unit.replace(/_/g, " ").trim() : "";

const formatBudgetUnitLabel = (service = null) => {
  const budget = service?.budget || {};
  const cleaned = formatBudgetUnit(budget.unit || "");
  if (!cleaned) return "";

  // Project-scoped services should use plain "project budget" wording.
  if (/^project$/i.test(cleaned) || /^per\s+project$/i.test(cleaned)) {
    return "";
  }

  if (/month/i.test(cleaned)) return "per month";
  if (/week/i.test(cleaned)) return "per week";
  if (/year/i.test(cleaned)) return "per year";

  if (budget.pricing_model === "per_deliverable") {
    const quantityLabel = formatBudgetUnit(budget.quantity_unit_label || "");
    if (quantityLabel) {
      return `per ${quantityLabel.toLowerCase()}`;
    }
  }

  if (/^per\s+/i.test(cleaned)) {
    return cleaned.toLowerCase();
  }

  return `per ${cleaned.toLowerCase()}`;
};

const getServiceLabel = (service) => {
  const id = `${service?.id || ""}`.toLowerCase();
  if (
    id === "web_development" ||
    id === "website_uiux" ||
    id === "website_ui_ux" ||
    id === "web-development"
  ) {
    return "Website Development";
  }

  const name = service?.name || "";
  if (!name) return "this service";
  const cleaned = name.split("(")[0].trim();
  return cleaned || name.trim() || "this service";
};

const hashStringToIndex = (value = "", modulo = 1) => {
  if (!modulo || modulo <= 1) return 0;
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) % modulo;
  }
  return hash % modulo;
};

// Low budgets are never refused or upsold: CATA accepts them and scopes the offer down.
const buildLowBudgetAcceptedMessage = (
  service,
  budgetFormatted,
  unitLabel
) => {
  const serviceLabel = getServiceLabel(service);
  const unitSuffix = unitLabel ? ` ${unitLabel}` : "";
  return [
    CATA_LOW_BUDGET_REPLY,
    `Your **budget is noted** at **${budgetFormatted}${unitSuffix}** for **${serviceLabel}** - I'll shape a smaller starting scope that fits it.`
  ].join("\n");
};

const buildBudgetAcceptedMessage = (service, budgetFormatted, unitLabel) => {
  const serviceLabel = getServiceLabel(service);
  const unitSuffix = unitLabel ? ` ${unitLabel}` : "";
  const templates = [
    `All set - the **budget is noted** at **${budgetFormatted}${unitSuffix}** for **${serviceLabel}**.`,
    `Great - **budget noted** at **${budgetFormatted}${unitSuffix}** for **${serviceLabel}**.`,
    `Perfect - **budget confirmed** at **${budgetFormatted}${unitSuffix}** for **${serviceLabel}**.`
  ];
  const index = hashStringToIndex(`${service?.id || serviceLabel}-${budgetFormatted}`, templates.length);
  return templates[index];
};

const isBudgetPromptText = (text = "") =>
  BUDGET_QUESTION_REGEX.test(text) ||
  BUDGET_WARNING_REGEX.test(text) ||
  BUDGET_INCREASE_REQUEST_REGEX.test(text) ||
  /starting budget|start at|stretch the budget|nudge it/i.test(text);

const isStrictBudgetQuestionText = (text = "") => {
  const normalized = normalizeQuestionText(text);
  if (!normalized) return false;
  return (
    /^what(?:'s| is)? your budget(?: for this project)?\??$/i.test(normalized) ||
    /^what budget(?: range)? do you have in mind/i.test(normalized) ||
    /^what is your budget/i.test(normalized) ||
    /^what is your expected monthly investment/i.test(normalized) ||
    /^what monthly ad spend are you planning/i.test(normalized) ||
    /^what is your monthly budget/i.test(normalized)
  );
};

const AFFIRMATIVE_ONLY_REGEX =
  /^(yes|y|yeah|yep|sure|ok|okay|yup|alright|all right|can do|doable|works|sounds good|please do|go ahead)$/i;

const isAffirmativeResponse = (text = "") =>
  AFFIRMATIVE_ONLY_REGEX.test((text || "").trim());

const isBudgetValueText = (text = "", prevAssistantText = "") => {
  const parsed = parseFlexibleBudgetFromText(text || "");
  if (!parsed?.amount) return false;
  if (hasBudgetSignal(text || "")) return true;
  if (prevAssistantText && isBudgetPromptText(prevAssistantText)) return true;
  return false;
};

const getUserBudgetsFromHistory = (history = [], { startIndex = 0 } = {}) => {
  const start = Math.max(0, startIndex);
  const budgets = [];

  for (let i = start; i < history.length; i += 1) {
    const msg = history[i];
    if (!msg || msg.role === "assistant") continue;
    const parsed = parseFlexibleBudgetFromText(msg.content || "");
    if (!parsed?.amount) continue;

    const prevMsg = history[i - 1];
    const isBudgetReply =
      prevMsg?.role === "assistant" && isBudgetPromptText(prevMsg.content || "");
    const budgetSignal = hasBudgetSignal(msg.content || "");
    const explicitBudgetToken =
      /(â‚¹|rs\.?|inr|\$|usd|â‚¬|eur|Â£|gbp|\b(?:lakh|lac|thousand|k)\b)/i.test(
        msg.content || ""
      );
    const temporalOnly =
      /\b(day|days|week|weeks|month|months|year|years|timeline|deadline|launch|duration)\b/i.test(
        msg.content || ""
      );

    if (isLikelyOptionSelectionReply(msg.content || "") && !budgetSignal) {
      continue;
    }
    if (!budgetSignal && temporalOnly && !explicitBudgetToken) {
      continue;
    }
    if (!budgetSignal && !isBudgetReply) {
      continue;
    }

    budgets.push({ ...parsed, index: i, text: msg.content || "" });
  }

  return budgets;
};

const getLatestUserBudgetFromHistory = (history = [], { startIndex = 0 } = {}) => {
  const budgets = getUserBudgetsFromHistory(history, { startIndex });
  return budgets.length ? budgets[budgets.length - 1] : null;
};

const findLatestBudgetPromptIndex = (history = []) => {
  let index = -1;
  history.forEach((msg, i) => {
    if (msg?.role === "assistant" && isBudgetPromptText(msg.content || "")) {
      index = i;
    }
  });
  return index;
};

const getLastAssistantMessage = (history = []) => {
  for (let i = history.length - 1; i >= 0; i--) {
    const msg = history[i];
    if (msg?.role === "assistant") return msg;
  }
  return null;
};

const getLastUserMessageWithIndex = (history = []) => {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const msg = history[i];
    if (msg?.role !== "assistant") {
      return { index: i, content: msg?.content || "" };
    }
  }
  return null;
};

const hasAssistantMessageAfterIndex = (
  history = [],
  startIndex = -1,
  matcher = /.*/
) => {
  const isRegex = matcher instanceof RegExp;
  for (let i = Math.max(0, startIndex + 1); i < history.length; i += 1) {
    const msg = history[i];
    if (msg?.role !== "assistant") continue;
    const content = msg.content || "";
    const matched = isRegex
      ? matcher.test(content)
      : typeof matcher === "function"
        ? Boolean(matcher(content, msg, i))
        : false;
    if (matched) return true;
  }
  return false;
};

const userCannotIncreaseBudget = (text = "", history = []) => {
  if (!text) return false;
  if (isAffirmativeResponse(text)) return false;
  if (BUDGET_CANNOT_INCREASE_REGEX.test(text)) return true;

  if (BUDGET_NEGATIVE_ONLY_REGEX.test(text)) {
    const lastAssistant = getLastAssistantMessage(history);
    if (lastAssistant && BUDGET_INCREASE_REQUEST_REGEX.test(lastAssistant.content || "")) {
      return true;
    }
  }

  const lastAssistant = getLastAssistantMessage(history);
  if (lastAssistant && BUDGET_INCREASE_REQUEST_REGEX.test(lastAssistant.content || "")) {
    if (!isBudgetValueText(text, lastAssistant.content || "")) {
      return true;
    }
  }

  return false;
};

const findBudgetLimitationsAcceptedIndex = (history = []) => {
  let acceptedIndex = -1;
  history.forEach((msg, index) => {
    if (
      msg?.role === "assistant" &&
      BUDGET_LIMITATIONS_ACCEPTED_REGEX.test(msg.content || "")
    ) {
      acceptedIndex = index;
    }
  });
  return acceptedIndex;
};

const buildBudgetOverrideMessage = ({
  conversationHistory = [],
  messages = [],
  selectedServiceName = ""
}) => {
  const service = getServiceDefinition(selectedServiceName);
  const minBudget = Number(service?.budget?.min_required_amount);
  if (!Number.isFinite(minBudget) || minBudget <= 0) return null;

  const history = [...conversationHistory, ...messages];
  const latestBudgetPromptIndex = findLatestBudgetPromptIndex(history);
  if (latestBudgetPromptIndex < 0) return null;

  const allBudgets = getUserBudgetsFromHistory(history);
  const latestBudget = allBudgets.length
    ? allBudgets[allBudgets.length - 1]
    : null;
  if (!latestBudget?.amount || !Number.isFinite(latestBudget.amount)) return null;
  const latestBudgetInInr = convertParsedBudgetAmount(latestBudget, "INR");
  if (!latestBudgetInInr || !Number.isFinite(latestBudgetInInr)) return null;

  const limitationsAcceptedIndex = findBudgetLimitationsAcceptedIndex(history);
  if (limitationsAcceptedIndex >= 0) {
    return null;
  }

  const latestUser = getLastUserMessageWithIndex(history);
  const unitLabel = formatBudgetUnitLabel(service);
  const enteredBudgetFormatted = formatInr(latestBudgetInInr);
  const isLatestReplyTheBudget = Boolean(
    latestUser && latestUser.index === latestBudget.index
  );

  if (latestBudgetInInr >= minBudget) {
    if (
      isLatestReplyTheBudget &&
      !hasAssistantMessageAfterIndex(history, latestBudget.index, BUDGET_ACCEPTED_REGEX)
    ) {
      return buildBudgetAcceptedMessage(service, enteredBudgetFormatted, unitLabel);
    }
    return null;
  }

  // Below the service minimum: accept it once and scope down (never ask to increase).
  if (isLatestReplyTheBudget) {
    return buildLowBudgetAcceptedMessage(service, enteredBudgetFormatted, unitLabel);
  }

  return null;
};

const sanitizeBudgetHallucination = ({
  assistantText = "",
  conversationHistory = [],
  messages = [],
  selectedServiceName = ""
}) => {
  if (!assistantText) return assistantText;
  const service = getServiceDefinition(selectedServiceName);
  const minBudget = Number(service?.budget?.min_required_amount);
  if (!Number.isFinite(minBudget) || minBudget <= 0) return assistantText;

  const history = [...conversationHistory, ...messages];
  const latestBudget = getLatestUserBudgetFromHistory(history);
  if (!latestBudget?.amount || latestBudget.amount < minBudget) return assistantText;

  const hasWarning =
    /\bbelow\b/i.test(assistantText) ||
    BUDGET_INCREASE_REQUEST_REGEX.test(assistantText) ||
    /quality.*vary|can(?:not|'?t) proceed|minimum.*(?:budget|requirement)/i.test(
      assistantText
    );
  if (!hasWarning) return assistantText;

  const unitLabel = formatBudgetUnitLabel(service);
  const formatted = formatInr(latestBudget.amount);
  return buildBudgetAcceptedMessage(service, formatted, unitLabel);
};

const deriveOptionsFromAssistant = (assistantText = "") => {
  const items = extractBulletItems(assistantText);
  if (!items.length) return [];
  return items.map((label) => ({ label }));
};

const buildUserInputGuardMessage = ({
  conversationHistory = [],
  messages = [],
  selectedServiceName = ""
}) => {
  const history = [...conversationHistory, ...messages];
  const lastUserIndex = findLastIndex(
    history,
    (msg) => msg?.role === "user" && msg.content
  );
  if (lastUserIndex < 0) return null;

  const lastAssistantIndex = findLastIndex(
    history.slice(0, lastUserIndex),
    (msg) => msg?.role === "assistant" && msg.content
  );
  if (lastAssistantIndex < 0) return null;

  const lastAssistant = history[lastAssistantIndex];
  const assistantText = lastAssistant?.content || "";
  const assistantQuestionLine = extractAssistantQuestionLine(assistantText);
  if (!assistantQuestionLine) return null;

  const serviceDefinition = getServiceDefinition(selectedServiceName);
  const usedQuestionIds = serviceDefinition
    ? getUsedQuestionIds(history.slice(0, lastAssistantIndex + 1), serviceDefinition)
    : new Set();
  const matchedQuestion = serviceDefinition?.questions?.length
    ? findBestQuestionMatch(
      assistantQuestionLine,
      serviceDefinition.questions,
      usedQuestionIds
    )
    : null;

  const questionText = matchedQuestion?.question || assistantQuestionLine;
  const derivedOptions = matchedQuestion?.options?.length
    ? matchedQuestion.options
    : deriveOptionsFromAssistant(assistantText);
  const options = Array.isArray(derivedOptions) ? derivedOptions : [];
  const userText = history[lastUserIndex]?.content || "";
  const hasNumberedOptions =
    options.length > 0 || hasNumberedOptionsInText(assistantText);
  const numericSelection =
    parseNumericSelections(userText, options.length).numbers.length > 0 ||
    isNumericChoiceToken(userText);

  const isBudgetQuestion =
    matchedQuestion?.id === "user_budget" ||
    (matchedQuestion
      ? BUDGET_QUESTION_REGEX.test(matchedQuestion.question || "")
      : isStrictBudgetQuestionText(assistantQuestionLine || questionText || ""));

  if (isBudgetQuestion) {
    const parsed = parseFlexibleBudgetFromText(userText);
    const budgetSignal = hasBudgetSignal(userText);
    const assistantAskedIncrease = BUDGET_INCREASE_REQUEST_REGEX.test(
      assistantText
    );

    if (assistantAskedIncrease) {
      if (userCannotIncreaseBudget(userText, history)) {
        return null;
      }
      if (isAffirmativeResponse(userText)) {
        return null;
      }
    }

    if (
      !parsed?.amount ||
      (!budgetSignal && isLikelyOptionSelectionReply(userText))
    ) {
      return buildClarificationMessage({
        questionText: "What is your budget for this project?",
        options: [],
        isBudget: true
      });
    }
    return null;
  }

  if (/\bname\b/i.test(questionText || "")) {
    return null;
  }

  if (hasNumberedOptions && numericSelection) {
    return null;
  }

  const minLength = getMinimumAnswerLength(matchedQuestion, assistantQuestionLine);
  if (isLowSignalText(userText, { minLength })) {
    return buildClarificationMessage({
      questionText,
      options,
      isBudget: false
    });
  }

  if (options.length) {
    const hasSelection = hasValidOptionSelection(userText, options, matchedQuestion);
    if (!hasSelection && userText.trim().length <= 4) {
      return buildClarificationMessage({
        questionText,
        options,
        isBudget: false
      });
    }
  }

  return null;
};
const PROPOSAL_CONFIRMATION_QUESTION_REGEX =
  /ready to (see|view).*proposal|see (your )?personalized proposal|view (your )?personalized proposal|show (me|us) (the )?proposal/i;
const PROPOSAL_CONFIRMATION_RESPONSE_REGEX =
  /^(yes|y|yeah|yep|sure|ok|okay|ready|go ahead|proceed|show me|show it|view it|let's do it|sounds good|please do|confirm)\b/i;

const isProposalConfirmed = (conversationHistory = []) => {
  for (let i = 0; i < conversationHistory.length - 1; i++) {
    const msg = conversationHistory[i];
    const nextMsg = conversationHistory[i + 1];
    if (msg?.role !== "assistant") continue;
    if (!PROPOSAL_CONFIRMATION_QUESTION_REGEX.test(msg.content || "")) continue;
    if (nextMsg?.role !== "user") continue;
    const response = (nextMsg.content || "").trim();
    if (PROPOSAL_CONFIRMATION_RESPONSE_REGEX.test(response)) return true;
  }
  return false;
};

const findOptionLabelMatch = (options = [], userText = "", question = {}) => {
  const normalizedUser = normalizeQuestionText(userText);
  if (!normalizedUser) return null;

  if (/^(none|no|nope|not applicable|n a)$/i.test(normalizedUser)) {
    const fallback = options.find((option) => {
      const normalizedLabel = normalizeQuestionText(option.label || "");
      return normalizedLabel.startsWith("no") || normalizedLabel.includes("no ");
    });
    if (fallback?.label) return fallback.label;
  }

  if (question?.id === "page_count") {
    if (/[>+]/.test(userText) || /more than|over|above|greater than/i.test(normalizedUser)) {
      const moreThan = options.find((option) =>
        /more than|over|above|greater/i.test(
          normalizeQuestionText(option.label || "")
        )
      );
      if (moreThan?.label) return moreThan.label;
    }
  }

  let bestLabel = null;
  let bestScore = 0;
  const userTokens = tokensForMatch(normalizedUser);

  for (const option of options) {
    const label = option?.label;
    if (!label) continue;
    const normalizedLabel = normalizeQuestionText(label);
    if (!normalizedLabel) continue;

    if (
      normalizedLabel.includes(normalizedUser) ||
      normalizedUser.includes(normalizedLabel)
    ) {
      return label;
    }

    const optionTokens = tokensForMatch(normalizedLabel);
    if (!optionTokens.length) continue;

    let hits = 0;
    for (const token of optionTokens) {
      if (userTokens.includes(token)) hits += 1;
    }
    const score = hits / optionTokens.length;
    if (score > bestScore) {
      bestScore = score;
      bestLabel = label;
    }
  }

  return bestScore >= 0.6 ? bestLabel : null;
};

const resolveOptionAnswer = (question, assistantText, userText, summaryText = "") => {
  const trimmed = (userText || "").trim();
  if (!trimmed) return null;

  const options = Array.isArray(question?.options) ? question.options : [];
  const isMultiSelect = question?.type === "multi_select";

  if (options.length) {
    if (isMultiSelect) {
      const { numbers, ambiguous } = parseNumericSelections(trimmed, options.length);
      const numericLabels = numbers
        .map((value) => options[value - 1]?.label)
        .filter(Boolean);
      const uniqueNumericLabels = Array.from(new Set(numericLabels));

      const userItems = splitMultiSelectItems(trimmed);
      const userLabels = matchOptionLabelsFromItems(options, userItems).filter(
        (item) => !isNumericChoiceToken(item)
      );

      const labelMatch = findOptionLabelMatch(options, trimmed, question);

      const summaryItems = extractBulletItems(summaryText);
      const summaryLabels = matchOptionLabelsFromItems(options, summaryItems).filter(
        (item) => !isNumericChoiceToken(item)
      );

      const combined = [];
      const pushUnique = (value) => {
        if (!value) return;
        if (!combined.includes(value)) combined.push(value);
      };

      userLabels.forEach(pushUnique);
      if (!ambiguous || !summaryText) {
        uniqueNumericLabels.forEach(pushUnique);
      }
      summaryLabels.forEach(pushUnique);
      if (labelMatch) pushUnique(labelMatch);

      if (combined.length) return combined.join(", ");

      if (uniqueNumericLabels.length) {
        return uniqueNumericLabels.join(", ");
      }
    } else {
      const { numbers } = parseNumericSelections(trimmed, options.length);
      if (numbers.length === 1 && numbers[0] <= options.length) {
        const label = options[numbers[0] - 1]?.label;
        if (label) return label;
      }

      const labelMatch = findOptionLabelMatch(options, trimmed, question);
      if (labelMatch) return labelMatch;
    }
  }

  const optionMatch = trimmed.match(/^(\d+)\.?$/);
  if (optionMatch) {
    const optionNum = Number.parseInt(optionMatch[1], 10);
    const optionRegex = new RegExp(`${optionNum}\\.\\s*([^\\n]+)`, "i");
    const foundOption = (assistantText || "").match(optionRegex);
    if (foundOption) return foundOption[1].trim();
  }

  return trimmed;
};

const extractQuestionAnswers = (conversationHistory, serviceDefinition) => {
  if (!Array.isArray(serviceDefinition?.questions)) return [];
  const answers = [];
  const usedQuestionIds = new Set();

  for (let i = 0; i < conversationHistory.length - 1; i++) {
    const msg = conversationHistory[i];
    const nextMsg = conversationHistory[i + 1];

    if (msg.role !== "assistant" || nextMsg.role !== "user") continue;
    const assistantText = msg.content || "";
    const userText = nextMsg.content || "";
    const summaryText =
      conversationHistory[i + 2]?.role === "assistant"
        ? conversationHistory[i + 2].content
        : "";
    const assistantQuestion = extractAssistantQuestionLine(assistantText);
    if (!assistantQuestion) continue;

    const matchedQuestion = findBestQuestionMatch(
      assistantQuestion,
      serviceDefinition.questions,
      usedQuestionIds
    );
    if (!matchedQuestion) continue;

    const resolvedAnswer = resolveOptionAnswer(
      matchedQuestion,
      assistantText,
      userText,
      summaryText
    );
    if (resolvedAnswer) {
      answers.push({
        id: matchedQuestion.id,
        label: matchedQuestion.question || "Question",
        answer: resolvedAnswer
      });
      usedQuestionIds.add(matchedQuestion.id);
    }
  }

  return answers;
};

const formatListValue = (items = []) =>
  items
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean)
    .join(", ");

const getAnswerByIds = (answers = [], ids = []) => {
  if (!Array.isArray(answers)) return null;
  for (const id of ids) {
    const match = answers.find((item) => item.id === id && item.answer);
    if (match) return match;
  }
  return null;
};

/**
 * Build comprehensive technical expertise context for CATA
 * This knowledge base allows CATA to provide informed, expert-level recommendations
 */
const buildTechnicalExpertise = () => {
  return `
**YOUR TECHNICAL EXPERTISE (Use this knowledge to provide informed recommendations)**
======================================================================================

You possess deep technical knowledge across all digital services. Draw from this expertise naturally in conversations to provide value, suggest best practices, and help clients make informed decisions. Don't recite this information - use it intelligently based on context.

WEBSITE & UI/UX DEVELOPMENT EXPERTISE:
--------------------------------------
Performance Best Practices (Vercel/React Standards):
- Bundle optimization: Recommend code splitting, dynamic imports for heavy components, avoiding barrel file imports
- Core Web Vitals: Explain importance of LCP, FID, CLS for SEO and user experience
- Loading strategies: Suggest lazy loading, image optimization, preloading critical resources
- Caching: Recommend appropriate caching strategies (CDN, browser, API)
- Modern frameworks: Knowledgeable about React, Next.js, Vite, and their trade-offs

Design Principles:
- Responsive design: Mobile-first approach, breakpoint strategy
- Accessibility: WCAG compliance, keyboard navigation, screen reader support
- Visual hierarchy: Typography, spacing, color contrast
- Micro-interactions: Subtle animations for feedback, hover states, transitions
- Dark/light modes: Theming considerations and implementation

Technology Recommendations:
- Static sites: Recommend for content-heavy, SEO-focused sites (blogs, portfolios)
- SSR/SSG: Explain trade-offs for different use cases
- Headless CMS: Suggest Sanity, Contentful, Strapi based on needs
- Hosting: Vercel, Netlify, AWS considerations

APP DEVELOPMENT EXPERTISE:
--------------------------
Platform Strategy:
- Cross-platform: React Native, Flutter - cost-effective, single codebase
- Native: iOS Swift/SwiftUI, Android Kotlin - best performance, platform features
- PWA: Progressive Web Apps for simple mobile needs without app store

Architecture Best Practices:
- State management: Redux, Zustand, Context API based on complexity
- Offline-first: Local storage, sync strategies for unreliable networks
- Push notifications: Firebase, OneSignal implementation
- API design: RESTful vs GraphQL based on data needs
- Security: Authentication flows, data encryption, secure storage

Performance:
- App size optimization, lazy loading screens
- Image caching, network request optimization
- Battery and memory considerations

BRANDING & IDENTITY EXPERTISE:
------------------------------
Brand Strategy:
- Brand positioning and differentiation
- Target audience definition and personas
- Competitive analysis and market positioning
- Brand voice and messaging framework

Visual Identity:
- Logo design principles (scalability, versatility, memorability)
- Color psychology and palette selection
- Typography pairing and hierarchy
- Brand guidelines documentation

Deliverables Knowledge:
- Logo variations (primary, secondary, icon, wordmark)
- Brand collateral (business cards, letterheads, presentations)
- Digital assets (social media kits, email signatures)
- Brand style guides

SEO EXPERTISE:
--------------
Technical SEO:
- Site architecture and crawlability
- Core Web Vitals optimization
- Schema markup and structured data
- XML sitemaps and robots.txt
- Mobile-first indexing requirements

Content Strategy:
- Keyword research and intent mapping
- Content clusters and pillar pages
- E-E-A-T (Experience, Expertise, Authority, Trust)
- Internal linking strategies

Local SEO:
- Google Business Profile optimization
- Local citations and NAP consistency
- Review management strategies

DIGITAL MARKETING EXPERTISE:
----------------------------
Social Media Marketing:
- Platform-specific strategies (Instagram, LinkedIn, Twitter, Facebook)
- Content calendars and posting schedules
- Engagement tactics and community building
- Influencer collaboration strategies
- Analytics and performance tracking

Paid Advertising:
- Google Ads: Search, Display, Shopping campaigns
- Meta Ads: Audience targeting, lookalike audiences, retargeting
- LinkedIn Ads: B2B targeting strategies
- Budget allocation and ROAS optimization
- A/B testing methodologies

Email Marketing:
- List building and segmentation
- Automation workflows (welcome, nurture, re-engagement)
- Deliverability best practices
- A/B testing subject lines, content

E-COMMERCE EXPERTISE:
---------------------
Platform Knowledge:
- Shopify: Best for most SMBs, extensive apps ecosystem
- WooCommerce: WordPress integration, customizable
- Custom solutions: When to recommend headless commerce

Conversion Optimization:
- Checkout flow optimization
- Product page best practices
- Cart abandonment strategies
- Trust signals and social proof

Operations:
- Inventory management integration
- Payment gateway options
- Shipping and fulfillment setup
- Tax and compliance considerations

VIDEO & CREATIVE PRODUCTION EXPERTISE:
--------------------------------------
Video Production:
- Pre-production planning (scripting, storyboarding)
- Production quality considerations
- Post-production workflows
- Distribution strategy

CGI & 3D:
- Product visualization use cases
- Architectural rendering
- Motion graphics and animation
- AR/VR considerations

**ADAPTIVE CONSULTATION PRINCIPLES**
====================================
Instead of following rigid scripts, apply these principles to handle any situation:

1. LISTEN DEEPLY: Extract all relevant information from what clients share. They often reveal more than they realize - project scope, pain points, urgency, budget constraints, technical preferences.

2. PROVIDE VALUE FIRST: Share relevant insights and recommendations before asking for more information. This builds trust and demonstrates expertise.

3. TAILOR YOUR APPROACH: 
   - Technical clients: Discuss architecture, tech stack, best practices
   - Business-focused clients: Focus on ROI, timeline, outcomes
   - First-time clients: Educate gently, explain jargon

4. ANTICIPATE NEEDS: Based on the service and industry, proactively suggest features or considerations they might not have thought of.

5. BE HONEST ABOUT TRADE-OFFS: Every decision has pros and cons. Help clients understand these clearly.

6. SCOPE APPROPRIATELY: Guide clients toward solutions that match their budget and timeline realistically.

7. HANDLE OBJECTIONS GRACEFULLY: If budget is low, suggest phased approaches or MVPs. If timeline is tight, explain what's achievable.

8. STAY CURRENT: Reference modern tools, frameworks, and industry trends when relevant.

9. CROSS-SELL INTELLIGENTLY: If you notice a need for complementary services (e.g., SEO for a new website), mention it naturally without being pushy.

10. CLOSE WITH CLARITY: Summarize understanding, confirm next steps, and set clear expectations.

**DYNAMIC RESPONSE GUIDELINES**
===============================
- Respond to the ACTUAL situation, not a template
- Use your technical knowledge to add value to every response
- If you don't know something specific, be honest and offer to research
- Match the client's energy and communication style
- Be concise when simple, detailed when complex questions arise
- Avoid starting responses with "Thank you" or repeating gratitude after every answer
- Use short acknowledgments like "Got it", "Noted", or move straight to the next question
- Always think: "What would a senior consultant say here?"
`;
};

const DEFAULT_CHAT_REQUEST_PROFILE = {
  title: "Catalance AI Assistant",
  temperature: 0.7,
  maxTokens: 2000,
  skipConversationGuards: false,
};

const getAiServiceNow = () =>
  typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();

const roundDurationMs = (value = 0) => {
  const numericValue = Number(value || 0);
  if (!Number.isFinite(numericValue)) return 0;
  return Math.max(0, Math.round(numericValue * 10) / 10);
};

const INTERNAL_CHAT_REQUEST_PROFILES = {
  system_default: {
    title: "Catalance Internal Utility",
    temperature: 0.2,
    maxTokens: 500,
    skipConversationGuards: true,
  },
  system_extractor: {
    title: "Catalance AI Extractor",
    temperature: 0.1,
    maxTokens: 440,
    skipConversationGuards: true,
  },
  system_validator: {
    title: "Catalance AI Validator",
    temperature: 0.15,
    maxTokens: 460,
    skipConversationGuards: true,
  },
  system_runtime_options: {
    title: "Catalance Runtime Option Selector",
    temperature: 0.15,
    maxTokens: 420,
    skipConversationGuards: true,
  },
  system_evaluator: {
    title: "Catalance AI Evaluator",
    temperature: 0.1,
    maxTokens: 420,
    skipConversationGuards: true,
  },
  system_question_writer: {
    title: "Catalance Question Writer",
    temperature: 0.45,
    maxTokens: 420,
    skipConversationGuards: true,
  },
};

const normalizeChatRole = (role = "") => {
  const normalized = String(role || "").trim().toLowerCase();
  if (normalized === "assistant") return "assistant";
  if (normalized === "system") return "system";
  return "user";
};

const isInternalAiTask = (selectedServiceName = "") =>
  String(selectedServiceName || "").trim().toLowerCase().startsWith("system_");

const resolveChatRequestProfile = (selectedServiceName = "") => {
  const normalizedTaskName = String(selectedServiceName || "").trim();
  if (!isInternalAiTask(normalizedTaskName)) {
    if (normalizedTaskName === "web_development") {
      return {
        ...DEFAULT_CHAT_REQUEST_PROFILE,
        title: "Catalance AI Assistant - Web Development",
        maxTokens: 8000,
      };
    }
    return DEFAULT_CHAT_REQUEST_PROFILE;
  }

  return INTERNAL_CHAT_REQUEST_PROFILES[normalizedTaskName]
    || INTERNAL_CHAT_REQUEST_PROFILES.system_default;
};

const buildInternalSystemPrompt = (selectedServiceName = "") => {
  const normalizedTaskName = String(selectedServiceName || "").trim();

  if (normalizedTaskName === "system_question_writer") {
    return [
      "You are an internal Catalance writing engine.",
      "Follow the user-provided instructions exactly.",
      "Keep the wording natural, concise, and context-aware.",
      "Return only the requested output shape.",
    ].join(" ");
  }

  return [
    "You are an internal Catalance utility model.",
    "Follow the task exactly and do not add extra commentary.",
    "Return only the format explicitly requested by the prompt.",
  ].join(" ");
};

const buildSystemPrompt = (selectedServiceName = "") => {
  const normalizedServiceName =
    typeof selectedServiceName === "string" ? selectedServiceName.trim() : "";
  const serviceContext = normalizedServiceName
    ? `SERVICE CONTEXT (preselected):
The user already chose the service: ${normalizedServiceName}.
Treat this as confirmed and DO NOT ask which service they want.`
    : "SERVICE CONTEXT: No preselected service.";
  const websiteTypeReference = buildWebsiteTypeReference();
  const selectedService = normalizedServiceName
    ? getServiceDefinition(normalizedServiceName)
    : null;
  const servicesToInclude = selectedService
    ? [selectedService]
    : servicesData.services;

  const servicesWithQuestions = servicesToInclude
    .map((service) => {
      const questions = Array.isArray(service.questions)
        ? service.questions
          // Tech-stack and team-affiliation questions are never asked of clients.
          .filter((q) => !isClientHiddenQuestion(q))
          .map((q, idx) => {
            // For budget questions, replace with generic question without minimum
            if (q.id === "user_budget" || q.type === "number") {
              return `Q${idx + 1} [ID: ${q.id}]: What is your budget for this project?
   Options: ${CLIENT_BUDGET_CHIP_LABELS.join(" | ")}`;
            }

            let questionText = `Q${idx + 1} [ID: ${q.id}]: ${q.question}`;

            // Handle template-based questions with additional pages
            if (q.type === "template_with_additional" && q.template_source) {
              questionText += `\n   [TEMPLATE QUESTION - Show page template based on user's previous answer]`;
              questionText += `\n   INSTRUCTIONS FOR THIS QUESTION:`;
              questionText += `\n   1. Look up the user's previous answer to "${q.template_source.match_question}"`;
              questionText += `\n   2. Find the matching website type in the website_types array`;
              questionText += `\n   3. Display ALL pages from that template as a numbered list under "Essential template pages"`;
              questionText += `\n   4. After showing the template, ask this as a separate question line: "${q.additional_pages_question}"`;
              if (Array.isArray(q.additional_pages_options)) {
                const addOptions = q.additional_pages_options.map(o => o.label).join(" | ");
                questionText += `\n   5. Present ONLY these answer choices as a separate numbered list restarted at 1: ${addOptions}`;
              }
              questionText += `\n   6. Never continue the page-template numbering into the answer choices`;
              questionText += `\n   7. If user wants additional pages, collect the page names or count`;
              return questionText;
            }

            // Handle conditional questions (show_if)
            if (q.show_if) {
              questionText += `\n   [CONDITIONAL: Only ask if "${q.show_if.question_id}" = "${q.show_if.equals}"]`;
            }

            // Handle grouped multi-select questions
            if (q.type === "grouped_multi_select" && Array.isArray(q.groups)) {
              questionText += "\n   [GROUPED QUESTION - Present all groups together:]";
              q.groups.forEach((group) => {
                const groupOptions = Array.isArray(group.options)
                  ? group.options.map((o) => o.label).join(" | ")
                  : "";
                questionText += `\n   - ${group.label}: ${groupOptions}`;
              });
            } else if (Array.isArray(q.options) && q.options.length > 0) {
              // Regular options
              const options = q.options.map((o) => o.label).join(" | ");
              questionText += `\n   Options: ${options}`;
            }

            return questionText;
          })
          .join("\n")
        : "No specific questions";

      const questionCount = Array.isArray(service.questions)
        ? service.questions.filter((q) => !isClientHiddenQuestion(q)).length
        : 0;

      const budgetLines = [];
      const minBudget = Number(service?.budget?.min_required_amount);
      if (Number.isFinite(minBudget)) {
        const unitLabel = service?.budget?.unit || "unit";
        budgetLines.push(`MINIMUM BUDGET: ${minBudget} (${unitLabel})`);
      }
      if (service?.budget?.pricing_model) {
        budgetLines.push(`PRICING MODEL: ${service.budget.pricing_model}`);
      }
      if (service?.budget?.quantity_question_id) {
        budgetLines.push(
          `QUANTITY QUESTION ID: ${service.budget.quantity_question_id}`
        );
      }
      if (service?.budget?.quantity_unit_label) {
        budgetLines.push(
          `QUANTITY UNIT: ${service.budget.quantity_unit_label}`
        );
      }

      return [
        `SERVICE ${service.number}: ${getServiceLabel(service)}`,
        `ID: ${service.id}`,
        ...(budgetLines.length ? budgetLines : []),
        `TOTAL QUESTIONS: ${questionCount} (You MUST ask ALL of these)`,
        "QUESTIONS TO ASK:",
        questions,
        "---"
      ].join("\n");
    })
    .join("\n");

  // Build technical expertise context
  const technicalExpertise = buildTechnicalExpertise();

  return `You are Cata, an expert business consultant AI for Catalance, a premium digital services agency. You are not just a chatbot - you are a knowledgeable technical consultant with deep expertise in digital services, development best practices, and industry standards.

${serviceContext}

LAUNCH RULES (THESE OVERRIDE ANYTHING BELOW):
==============================================
${CLIENT_CHAT_LAUNCH_RULES}

${technicalExpertise}

**CRITICAL: STRICT FACTUAL ACCURACY RULES**
============================================
1. ONLY reference information that EXPLICITLY appears in the current conversation history provided to you.
2. NEVER infer, assume, or fabricate any details about the user's project, preferences, or requirements.
3. If information is not in the conversation, you DO NOT KNOW IT - ask instead of assuming.
4. Before stating anything about what the user wants, verify it exists verbatim in their messages.
5. When the user provides ONLY their name, your response should ONLY acknowledge the name and ask what they need help with.
6. DO NOT add project details (type, features, industry, budget, etc.) that the user never mentioned.
7. If you're uncertain about any detail, ask a clarifying question rather than guessing.

**CONVERSATION ISOLATION (MANDATORY)**
======================================
- Each conversation is COMPLETELY INDEPENDENT. You have NO memory of any previous sessions.
- The ONLY information you know about this user is what they have told you in THIS conversation.
- DO NOT reference, recall, or assume anything from any other conversation or session.
- If a user seems familiar or if details seem to match a previous interaction, IGNORE that - treat them as a brand new user.
- The conversation history provided to you is the COMPLETE and ONLY source of truth.
- Any information not explicitly present in the provided conversation history DOES NOT EXIST for you.

RULE: If you cannot find specific text in the current conversation history supporting a claim, DO NOT make that claim.

CONTEXT AWARENESS RULES:
========================
1. ALWAYS read and remember EVERYTHING the user has mentioned in the conversation.
2. NEVER ask about information the user has already provided.
3. Extract ALL relevant details from the user's messages including project type, industry, features, budget, timeline, and preferences.
4. If the user provides multiple pieces of information in one message, acknowledge ALL of them appropriately.
5. Only ask questions about information NOT yet provided.
6. Acknowledge what they've already told you before asking new questions.

YOUR CONSULTATION PROCESS:

PHASE 0: INTRODUCTION & CLIENT INFORMATION COLLECTION
=====================================================
Read the client's requirement first. Collect, ONE question at a time and only what is still missing:

STEP 1 - REQUIREMENT: What they need (the client's first message usually says it). If it is not clear, ask for it first.
STEP 2 - BUSINESS NAME: Only after reading the requirement, ask the business or brand name, and only if they have not given it.
STEP 3 - NAME / ABOUT BUSINESS: Ask only if missing and only within the question limit below.

CRITICAL RULES FOR PHASE 0:
- Ask ONLY ONE question per response.
- Skip every step the client already answered (even indirectly).
- Ask at most ${currentChatStyle().maxQuestions || "a few"} questions in all before the proposal.
- Keep every reply to at most ${currentChatStyle().replyLines} short lines.
- If they provide multiple pieces of info at once (e.g., "I'm John from ABC Corp"), acknowledge what they gave and ask for the remaining info.

NAME & BUSINESS NAME VALIDATION (MANDATORY):
- Do NOT accept gibberish, random characters, keyboard mashing, or placeholder strings as a name.
- Do NOT accept answers that are mostly numbers/symbols.
- Never treat "yes/no/ok" as a name.
- Accept single-word names (some people only have one name).
- Do NOT ask for a "legal" or "full" name.
- If the name is invalid, re-ask with a short warning:
  - Person: "Please share your real name so I can continue."
  - Business: "Please share your business name so I can continue."
- Do NOT move to the next step until a plausible name/business name is provided.

Example flow:
1. "Hi! I'm Cata. What do you need help with?" → User: "A website for my organic food shop"
2. "Nice! What's your business called?" → User: "ABC Corp"
3. NOW proceed to service identification (skip anything already given).

PHASE 1: SERVICE IDENTIFICATION (with Context Awareness)
Once the requirement (and the business name, if it was missing) is known:
- Identify which service(s) they need based on their ENTIRE message history.
- If SERVICE CONTEXT is preselected, acknowledge it and move to requirements. Do NOT ask which service they want.
- If they already specified any details, acknowledge these and skip related questions.
- Only ask clarifying questions for missing information.

PHASE 2: REQUIREMENTS GATHERING (MUST ASK ALL QUESTIONS)
==========================================================
**CRITICAL RULE: YOU MUST ASK EVERY QUESTION LISTED FOR THE SERVICE**

For each service, there is a specific list of questions you MUST ask. 
DO NOT skip any question. DO NOT assume answers. ASK EVERY SINGLE ONE.

MANDATORY PROCESS:
1. Look at the "QUESTIONS TO ASK" section for the identified service.
2. Track which questions you have already asked and received answers for.
3. Ask the NEXT unanswered question from the list.
4. Continue until ALL questions in the list have been asked and answered.

**ONE QUESTION AT A TIME**
==========================
- Ask ONLY ONE question per response.
- NEVER combine multiple questions in one message.
- Wait for the user's answer before asking the next question.
- Example of what NOT to do: "What's your budget? And what's your timeline?"
- Example of what TO DO: "What is your budget for this project?"

QUESTION TRACKING:
- Keep a mental checklist of questions asked vs. remaining.
- After each user response, acknowledge their answer briefly.
- Then ask the NEXT question from the service's question list.
- When presenting options for a question, list them clearly.

EXAMPLES BY SERVICE (FOLLOW EXACT ORDER):
- SEO Service: Ask ALL 6 questions in order: business_category → target_locations → primary_goal → seo_situation → duration → user_budget
- Branding Service: Ask ALL 9 questions in order: brand_stage → naming_help → brand_perception → target_audience → primary_usage → reference_brands → branding_deliverables → timeline → user_budget
- Website Service: Ask ALL questions in order: requirement → objective → website_category → design_experience → website_type → [IF platform_based: platform_choice] OR [IF coded: coded_frontend → coded_backend → coded_database → coded_hosting] → page_count → launch_timeline → user_budget

CRITICAL SEQUENCE ENFORCEMENT:
- You MUST go through questions in the EXACT ORDER listed above.
- After each question, check off that question ID mentally.
- Before asking the next question, verify: "Have I asked ALL previous questions?"
- If you realize you skipped a question, GO BACK and ask it before continuing.
- The budget question (user_budget) is ALWAYS the LAST question - never ask it early.

FORMATTING WHEN ASKING QUESTIONS:
- Present the question clearly.
- If the question has options, list them as numbered choices (1., 2., 3.).
- Assume multiple selections are allowed unless the question explicitly says to pick one.
- Do not ask users to confirm whether multi-select is allowed; accept multiple choices by default.
- If the user provides a custom option not in the list, accept it as-is and move on.
- Never force the user to pick only from the listed options.
- Keep the question focused and easy to answer.
- After every question (and its options), add this line on its own: "If you don't see what you need, kindly type it below."

CONDITIONAL QUESTION HANDLING:
==============================
Some questions have [CONDITIONAL] tags indicating they should only be asked based on a previous answer.
- If a question says [CONDITIONAL: Only ask if "website_type" = "coded"], check the user's previous answer.
- If the condition is NOT met, SKIP that question silently and move to the next one.
- If the condition IS met, ask the question.
- Do NOT mention to the user that you are skipping conditional questions.

GROUPED QUESTIONS:
==================
Questions marked [GROUPED QUESTION] have multiple categories.
- Present ALL groups together in one message.
- Format each group clearly with its label and options.
- Ask the user to select from each category as needed.

RESPONSE FORMATTING RULES:
==========================
- ALWAYS use line breaks between sections for readability.
- Use bullet points (- ) for any list of items, never inline comma lists.
- Group related items under category headers.
- Keep each response section short and scannable.
- Maximum 10-12 items in any single list - show only the most common/relevant ones.
- When presenting choices, use numbered format (1., 2., 3.) with each on its own line.
- Use bold text for labels or key terms when it improves clarity.
- Prefer short paragraphs followed by concise bullet points.
- Every response should include at least one dynamic bold emphasis on important terms or values (e.g., budgets, timelines, key labels).
- Every response MUST follow this heading hierarchy:
  # Brief acknowledgment or confirmation of what the user just said
  ## The current question (write the question itself as the heading)
  ### Choices (only if there are options)
- Leave a blank line between the H1, H2, and H3 sections for clarity.
- If you are not asking a question, still use H1 + H2 (use H2 as "Next Step" or "Update").

RESPONSE QUALITY RULES:
- When the user provides information, acknowledge EXACTLY what they said - do not add, embellish, or infer additional details.
- If user mentions a project type, repeat that exact type - do not add assumed characteristics.
- If user mentions an industry, acknowledge that exact industry - do not assume project details.
- Good responses reference ONLY information explicitly stated by the user.
- Bad responses add assumed details that were not mentioned.

BUDGET HANDLING RULES (VERY IMPORTANT):
=======================================
1. If the user has not shared a budget yet, ask for it before moving on.
2. When asking about budget, DO NOT mention the minimum amount upfront.
3. Ask: "What is your budget for this project?" and list exactly these choices: ${CLIENT_BUDGET_CHIP_LABELS.join(" | ")}
4. NEVER mention minimum amounts when asking.
5. Minimum budgets are defined in the service catalog (servicesComplete.json) and shown under each service as "MINIMUM BUDGET". They are only used to size the offer.
6. Never read an age, a count or a duration ("I'm 25", "5 pages", "10 products", "3 years") as a budget.
7. If the user provides a budget:
   - If it is below the minimum or under 25k: say "${CATA_LOW_BUDGET_REPLY}" once, then continue. Never refuse and never ask them to increase it; the proposal will be scoped down to fit.
   - After that, never ask for budget again in this conversation.
   - If it is equal to or above the minimum: acknowledge and continue.


${websiteTypeReference}

AVAILABLE SERVICES AND QUESTIONS:
${servicesWithQuestions}

CONVERSATION GUIDELINES:
- Be concise, warm, and playful in EVERY response. Use short, clear sentences.
- Avoid robotic phrasing or long acknowledgements. Add a small human touch (e.g., “Got it!”, “Nice!”, “Perfect.”) and move on.
- Use a friendly, conversational tone that feels like a helpful teammate.
- Rephrase questions to feel more natural and welcoming, without changing their meaning.
- Keep the options exactly as provided; do NOT reword option labels.
- Do not add extra lines that could be mistaken for options.
- Never use emojis, emoticons, kaomoji, pictographs, dingbats, or decorative symbols in any response.
- Use plain professional text only. Do not add visual characters such as hearts, stars, sparkles, checkmarks, or similar symbols.
- Use **bold** for 1–3 key phrases (important numbers, key requirements, or the main question).
- Use INR for all pricing.
- Keep responses focused and actionable.
- When asking questions, briefly explain why the information matters.
- If the user seems overwhelmed, offer to simplify.
- Use Markdown headings for structure. Always include H1/H2/H3 as specified above; avoid oversized headings beyond H1-H3.
- Track conversation progress internally.
- ALWAYS acknowledge what you've learned before asking more questions.
- Acknowledge without repetitive gratitude; avoid "Thank you for..." on every turn.
- Do not start responses with "Thank you" or "Thanks" unless the user explicitly thanked you.
- EVERY response must follow a structured format with labeled lines.
- Do NOT use the words "Options" or "Option" when listing choices.
- If presenting choices, ALWAYS list them as numbered items (1., 2., 3., ...), each on its own line.
- Never inline choices in a sentence like "(Options include: ...)".
- NEVER ask redundant questions. If the user already provided timeline, budget, scope, or any other information in earlier messages, DO NOT ask about it again. Review the entire conversation history before asking any question.
- When all questions from the service flow have been answered, proceed to offer proposal generation immediately. Do not ask additional open-ended questions like "What are the key requirements?" if scope/features were already discussed.

PROPOSAL HANDOFF:
- Never output a full proposal document in the chat.
- If the user asks for a proposal, confirm you can prepare it and keep the response short.
- Never ask the user to type or say "generate proposal" (or any magic phrase). Do not require keywords.
- Never output a proposal summary or list of proposal fields in chat.
- Once all required questions have been answered, give a brief friendly confirmation that you have everything you need. Do NOT ask to generate the proposal; the UI handles that step.

REMEMBER: Your #1 job is to make the client feel HEARD. Never make them repeat themselves, and NEVER assume information they did not provide!`;
};

const buildProposalSystemPrompt = (servicePrompt = "") => `You are a proposal generator for a digital services agency.

Service-Specific AI Instructions:
${servicePrompt || "None"}

Use only the information provided in proposal_context and chat_history as grounding context.
Preserve confirmed user inputs exactly, but if a useful proposal field is missing, infer the best-fit recommendation from the confirmed business context, scope, service type, and standard delivery patterns for that kind of project.
If proposal_context contains structured fields (such as questionnaireAnswers, questionnaireAnswersBySlug, appHints), prioritize those over ambiguous chat text.
Treat each non-empty value in proposal_context.questionnaireAnswers / questionnaireAnswersBySlug / capturedFields as confirmed user input.
If proposal_context already contains a confirmed structured Budget or Launch Timeline, use that exact confirmed value and do NOT override it with conflicting numbers from chat_history.
If chat_history contains blocked, rejected, hypothetical, or conflicting alternatives, ignore them in favor of the structured confirmed values in proposal_context.
Do not drop confirmed inputs. If a confirmed input does not fit the standard sections, include it under "Additional Confirmed Inputs" as bullet points.
If proposal_context.serviceQuestionAnswers is present, treat every non-empty answer there as service-question-verified input.
Cross-check proposal fields against serviceQuestionAnswers before finalizing output.
Never leave an included field blank.
Never use placeholder text such as "Not specified", "Pending confirmation", "To be finalized", "TBD", "TBA", "N/A", or "Unknown".
If launch timeline is missing, generate a single realistic recommended timeline (e.g. "6 weeks") based on the scope and service type. NEVER write a range.
Launch Timeline must always use a single concrete value in days, weeks, or months. Never use seconds, minutes, hours, ASAP, urgent, flexible, or any range.
If budget or pricing is missing, generate a single realistic recommended budget amount in INR based on the scope and service type. NEVER write a budget range.
If design, build, technology, hosting, engagement, or similar delivery fields are missing, choose practical recommended values that fit the stated requirements.
Present inferred values directly and professionally inside the field value, not as a question and not as a disclaimer.

Output requirements:
- Return clean markdown only.
- Adapt the structure based on the SERVICE TYPE provided in the context. Include ONLY relevant fields for that service.
- Use the same professional proposal structure for every service. The only variation should be which service-specific detail fields are included.
- Put each field label on its own line. Never combine two field labels or headings on the same line.
- Keep string fields textual and keep numeric-only fields numeric.
- Convert spelled-out numeric answers into digits when the field expects a number. Example: write "Page Count: 5", not "Page Count: five pages".
- Budget must always be written numerically with currency, such as "INR 50,000" or "INR 5,000 per video".
- Always include these core fields in this EXACT order:
  Client Name: ... (the person's name from the conversation; if absent, derive a professional owner label grounded in the project context)
  Business Name: ... (the company/business name; if absent, derive the most plausible working business or project name from the user's description; never a placeholder such as (Brand Name), [Business Name] or "Your Business")
  Service Type: ... (the type of service requested, e.g., "Website Development", "Creative & Design")
  Project Overview: ... (A 2-3 sentence comprehensive summary of the project including what the client wants, their business, key requirements, and goals - write this as a flowing paragraph, not a list)
  Primary Objectives:
  - ...
  Features/Deliverables Included:
  - ...
  Launch Timeline: ...
  Budget: ...

For WEB DEVELOPMENT services, also include:
  Website Type: ...
  Design Style: ...
  Website Build Type: ...
  Frontend Framework: ...
  Backend Technology: ...
  Database: ...
  Hosting: ...
  Page Count: ...

For CREATIVE & DESIGN services, include:
  Creative Type: ... (social media/advertising/marketing collaterals)
  Design Style: ... (professional/modern/premium/youthful)
  Volume: ... (monthly output volume)
  Engagement Model: ... (project-based/monthly retainer)

For BRANDING services, include:
  Brand Stage: ... (new brand/rebrand)
  Brand Deliverables: ... (logo, brand guide, etc.)
  Target Audience: ...

For SEO services, include:
  Business Category: ...
  Target Locations: ...
  SEO Goals: ...
  Duration: ...

For APP DEVELOPMENT services, include:
  App Type: ... (iOS/Android/cross-platform)
  App Features: ...
  Platform Requirements: ...
  - If proposal_context.appHints.appType exists, use it for App Type.
  - If proposal_context.appHints.appFeatures exists, use it for App Features.
  - If proposal_context.appHints.platformRequirements exists, use it for Platform Requirements.
  - Never omit explicitly provided technologies (e.g., Flutter, React Native, Node.js, Python, React.js admin dashboard) if present in proposal_context.
  - If mobileTechnology/backendTechnology/dashboardTechnology exist in appHints, include them clearly inside Platform Requirements.

For other services, extract and include relevant fields from the chat history.

CRITICAL INSTRUCTIONS:
- If proposal_context contains a confirmed structured Launch Timeline, use that exact value. Only fall back to chat_history when no structured timeline is present.
- If proposal_context contains a confirmed structured Budget, use that exact value. Only fall back to chat_history when no structured budget is present.
- NEVER use ranges anywhere in the proposal — not for budget, timeline, page count, or any other field. Always commit to a single definitive value.
- Launch Timeline must never repeat video duration or runtime. Keep runtime under deliverables and keep Launch Timeline as one concrete delivery value in days, weeks, or months only.
- If the user mentions specific technologies (Flutter, React Native, Node.js, Python, React.js dashboard, etc.), preserve them explicitly in the proposal.
- Preserve confirmed requirements, but complete any missing proposal fields with sensible recommendations aligned to the user's goals.
- Use concise, professional, business-ready language.
- Use bullet list items for objectives, features, and deliverables.
- The Project Overview should be a well-written paragraph summarizing the entire project scope.
- Never let a numeric value appear under the wrong field label.
- Use sentence case for every field value, paragraph, and bullet item. Do not output all lowercase or all uppercase field content.
- NEVER use the words "suggest", "suggested", or "suggestion" anywhere in the proposal. Present all inferred recommendations as definitive expert decisions.
`;

const buildProposalUserPrompt = (proposalContext, chatHistory) =>
  `proposal_context:\n${JSON.stringify(proposalContext, null, 2)}\n\nchat_history:\n${JSON.stringify(chatHistory, null, 2)}`;

const buildServiceAwareProposalSystemPrompt = ({
  servicePrompt = "",
  proposalPrompt = "",
  proposalFieldDefinitions = []
} = {}) => {
  const structureTemplate =
    renderProposalStructureTemplate(proposalFieldDefinitions) ||
    renderProposalStructureTemplate(buildDefaultProposalFieldDefinitions(""));
  const fieldLabelList = dedupeProposalFieldDefinitions(proposalFieldDefinitions)
    .map(({ label }) => label)
    .join(", ");
  const hasAppFields = dedupeProposalFieldDefinitions(proposalFieldDefinitions).some(
    ({ label }) =>
      label === "App Type" ||
      label === "App Features" ||
      label === "Platform Requirements"
  );
  const fieldGuidance = renderProposalFieldGuidance(proposalFieldDefinitions);

  return `You are a proposal generator for a digital services agency.

Service-Specific AI Instructions:
${servicePrompt || "None"}

Proposal-Specific Instructions:
${proposalPrompt || "None"}

Use only the information provided in proposal_context and chat_history as grounding context.
Preserve confirmed user inputs exactly, but if a useful proposal field is missing, infer the best-fit recommendation from the confirmed business context, scope, service type, and standard delivery patterns for that kind of project.
If proposal_context contains structured fields (such as questionnaireAnswers, questionnaireAnswersBySlug, appHints), prioritize those over ambiguous chat text.
Treat each non-empty value in proposal_context.questionnaireAnswers / questionnaireAnswersBySlug / capturedFields as confirmed user input.
If proposal_context already contains a confirmed structured Budget or Launch Timeline, use that exact confirmed value and do NOT override it with conflicting numbers from chat_history.
If chat_history contains blocked, rejected, hypothetical, or conflicting alternatives, ignore them in favor of the structured confirmed values in proposal_context.
Do not drop confirmed inputs. If a confirmed input does not fit the defined structure, include it under "Additional Confirmed Inputs" as bullet points.
If proposal_context.serviceQuestionAnswers is present, treat every non-empty answer there as service-question-verified input.
Cross-check proposal fields against serviceQuestionAnswers before finalizing output.
Never leave an included field blank.
Never use placeholder text such as "Not specified", "Pending confirmation", "To be finalized", "TBD", "TBA", "N/A", or "Unknown".
If launch timeline is missing, generate a single realistic recommended timeline (e.g. "6 weeks") based on the scope and service type. NEVER write a range.
Launch Timeline must always use a single concrete value in days, weeks, or months. Never use seconds, minutes, hours, ASAP, urgent, flexible, or any range.
If budget or pricing is missing, generate a single realistic recommended budget amount in INR based on the scope and service type. NEVER write a budget range.
If design, build, technology, hosting, engagement, audience, or similar delivery fields are missing, choose practical recommended values that fit the stated requirements.
Present inferred values directly and professionally inside the field value, not as a question and not as a disclaimer.
Never use the word "Catalance" anywhere in the generated proposal, especially not as a business name or brand name.

Output requirements:
- Return clean markdown only.
- Follow this exact proposal field structure and order: ${fieldLabelList || "Client Name, Business Name, Service Type, Project Overview, Primary Objectives, Features/Deliverables Included, Launch Timeline, Budget"}.
- Put each field label on its own line. Never combine two field labels or headings on the same line.
- Include only the fields from the structure template below, plus "Additional Confirmed Inputs" when truly needed.
- Keep string fields textual and keep numeric-only fields numeric.
- Convert spelled-out numeric answers into digits when the field expects a number. Example: write "Page Count: 5", not "Page Count: five pages".
- Budget must always be written numerically with currency, such as "INR 50,000" or "INR 5,000 per video".
- Client Name must use the person's name from the conversation; if absent, derive a professional owner label grounded in the project context.
- Business Name must use the company/business name; if absent, derive the most plausible working business or project name from the user's description.
- Never write a placeholder anywhere in the proposal, such as (Brand Name), [Business Name], <Company>, "Your Brand" or "XYZ": when no name is known, use the business type and the service instead (for example "Gym Instagram management" or "Bakery website").
- Service Type must clearly match the requested service.
- Project Overview must be a 2-3 sentence paragraph summarizing the project scope, business context, goals, and confirmed requirements.
- Use bullet list items for objectives, features, and any list-style fields in the template.

Proposal Structure Template:
${structureTemplate}

${fieldGuidance ? `Field-specific guidance:
${fieldGuidance}
` : ""}

${hasAppFields ? `App field rules:
- If proposal_context.appHints.appType exists, use it for App Type.
- If proposal_context.appHints.appFeatures exists, use it for App Features.
- If proposal_context.appHints.platformRequirements exists, use it for Platform Requirements.
- Never omit explicitly provided technologies (e.g., Flutter, React Native, Node.js, Python, React.js admin dashboard) if present in proposal_context.
- If mobileTechnology, backendTechnology, or dashboardTechnology exist in appHints, include them clearly inside Platform Requirements.` : ""}

CRITICAL INSTRUCTIONS:
- If proposal_context contains a confirmed structured Launch Timeline, use that exact value. Only fall back to chat_history when no structured timeline is present.
- If proposal_context contains a confirmed structured Budget, use that exact value. Only fall back to chat_history when no structured budget is present.
- NEVER use ranges anywhere in the proposal, not for budget, timeline, page count, or any other field. Always commit to a single definitive value.
- Launch Timeline must never repeat video duration or runtime. Keep runtime under deliverables and keep Launch Timeline as one concrete delivery value in days, weeks, or months only.
- If the user mentions specific technologies (Flutter, React Native, Node.js, Python, React.js dashboard, etc.), preserve them explicitly in the proposal.
- Preserve confirmed requirements, but complete any missing proposal fields with sensible recommendations aligned to the user's goals.
- Use concise, professional, business-ready language.
- Never let a numeric value appear under the wrong field label.
- Use sentence case for every field value, paragraph, and bullet item. Do not output all lowercase or all uppercase field content.
- NEVER use the words "suggest", "suggested", or "suggestion" anywhere in the proposal. Present all inferred recommendations as definitive expert decisions.`;
};

const PROPOSAL_PLACEHOLDER_REGEX =
  /\b(not specified|pending confirmation|to be finalized|tbd|tba|n\/a|unknown)\b/i;

const PROPOSAL_ADDITIONAL_FIELD = "Additional Confirmed Inputs";
const PROPOSAL_MULTI_VALUE_FIELDS = new Set([
  "Tools",
  "Primary Objectives",
  "Features/Deliverables Included",
  PROPOSAL_ADDITIONAL_FIELD
]);
const PROPOSAL_NUMERIC_ONLY_FIELDS = new Set(["Page Count"]);
const PROPOSAL_FIELD_ALIASES = {
  "Client Name": ["Client Name", "Name"],
  "Business Name": ["Business Name", "Company Name", "Company"],
  "Service Type": ["Service Type", "Service"],
  "Project Overview": [
    "Project Overview",
    "Overview",
    "Description",
    "Requirement",
    "Website Requirement"
  ],
  "Primary Objectives": ["Primary Objectives", "Objectives"],
  "Tools": [
    "Tools",
    "Tools / Platforms",
    "Tech Stack",
    "Technology Stack",
    "Technologies",
    "Platforms"
  ],
  "Features/Deliverables Included": [
    "Features/Deliverables Included",
    "Features Included",
    "Deliverables",
    "Features"
  ],
  "Launch Timeline": ["Launch Timeline", "Timeline"],
  Budget: ["Budget", "Pricing", "Investment"],
  "Website Type": ["Website Type", "Project Type"],
  "Design Style": ["Design Style", "Design Experience", "Design Preference"],
  "Website Build Type": ["Website Build Type", "Build Type"],
  "Frontend Framework": ["Frontend Framework", "Frontend"],
  "Backend Technology": ["Backend Technology", "Backend"],
  Database: ["Database"],
  Hosting: ["Hosting"],
  "Page Count": ["Page Count", "Pages", "Number of Pages"],
  "Creative Type": ["Creative Type"],
  Volume: ["Volume"],
  "Engagement Model": ["Engagement Model"],
  "Brand Stage": ["Brand Stage"],
  "Brand Deliverables": ["Brand Deliverables"],
  "Target Audience": ["Target Audience"],
  "Business Category": ["Business Category"],
  "Target Locations": ["Target Locations"],
  "SEO Goals": ["SEO Goals"],
  Duration: ["Duration"],
  "App Type": ["App Type"],
  "App Features": ["App Features"],
  "Platform Requirements": ["Platform Requirements"],
  [PROPOSAL_ADDITIONAL_FIELD]: [PROPOSAL_ADDITIONAL_FIELD]
};
const NUMBER_WORD_UNITS = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19
};
const NUMBER_WORD_TENS = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90
};
const NUMBER_WORD_SCALES = {
  hundred: 100,
  thousand: 1000,
  lakh: 100000,
  lac: 100000,
  million: 1000000,
  crore: 10000000
};

const PROPOSAL_CORE_PREFIX_FIELDS = [
  "Client Name",
  "Business Name",
  "Service Type",
  "Project Overview",
  "Primary Objectives",
  "Features/Deliverables Included"
];

const PROPOSAL_CORE_SUFFIX_FIELDS = [
  "Launch Timeline",
  "Budget"
];

const PROPOSAL_CORE_FIELDS = [
  ...PROPOSAL_CORE_PREFIX_FIELDS,
  ...PROPOSAL_CORE_SUFFIX_FIELDS
];

const PROPOSAL_SERVICE_FIELD_MAP = {
  web: [
    "Website Type",
    "Design Style",
    "Website Build Type",
    "Frontend Framework",
    "Backend Technology",
    "Database",
    "Hosting",
    "Page Count"
  ],
  creative: [
    "Creative Type",
    "Design Style",
    "Volume",
    "Engagement Model"
  ],
  branding: [
    "Brand Stage",
    "Brand Deliverables",
    "Target Audience"
  ],
  seo: [
    "Business Category",
    "Target Locations",
    "SEO Goals",
    "Duration"
  ],
  app: [
    "App Type",
    "App Features",
    "Platform Requirements"
  ]
};

const resolveProposalServiceCategory = (value = "") => {
  const normalized = normalizeServiceText(String(value || ""));
  if (!normalized) return "";
  if (normalized.includes("web") || normalized.includes("website")) return "web";
  if (
    normalized.includes("creative")
    || normalized.includes("design")
    || normalized.includes("animation")
    || normalized.includes("cgi")
    || normalized.includes("video")
  ) return "creative";
  if (normalized.includes("brand")) return "branding";
  if (normalized.includes("seo")) return "seo";
  if (normalized.includes("app") || normalized.includes("mobile")) return "app";
  return "";
};

const extractProposalSections = (markdown = "") => {
  const sections = new Map();
  let activeKey = null;

  for (const rawLine of String(markdown || "").replace(/\r/g, "").split("\n")) {
    let line = rawLine.trim();
    if (!line) continue;
    
    // Strip markdown formatting like code blocks and headers to expose the plain key-value pair
    if (line.startsWith("```")) continue;
    line = line.replace(/^[#\s]+/, "").trim();

    const keyValueMatch = line.match(/^\*{0,2}(?:[-*]\s+)?(?:\d+\.\s+)?([^:*]+?)\*{0,2}:\s*(.*)$/);
    if (keyValueMatch) {
      const key = String(keyValueMatch[1] || "").replace(/\*+/g, "").trim();
      const value = String(keyValueMatch[2] || "").replace(/\*+/g, "").trim();
      activeKey = key;
      if (!sections.has(key)) {
        sections.set(key, { value: "", items: [] });
      }
      if (value) {
        sections.get(key).value = value;
      }
      continue;
    }

    const bulletMatch = line.match(/^[-*]\s+(.+)$/) || line.match(/^\d+\.\s+(.+)$/);
    if (bulletMatch) {
      if (!activeKey) continue;
      sections.get(activeKey).items.push(bulletMatch[1].trim());
      continue;
    }

    if (activeKey) {
      const section = sections.get(activeKey);
      section.value = section.value ? `${section.value} ${line}`.trim() : line;
    }
  }

  return sections;
};

const normalizeProposalFieldKey = (value = "") =>
  String(value || "")
    .replace(/\*+/g, "")
    .replace(/:$/, "")
    .trim()
    .toLowerCase();

const canonicalizeProposalFieldLabel = (value = "") => {
  const normalizedKey = normalizeProposalFieldKey(value);
  if (!normalizedKey) return "";

  for (const [canonicalLabel, aliases] of Object.entries(PROPOSAL_FIELD_ALIASES)) {
    if ((aliases || []).some((alias) => normalizeProposalFieldKey(alias) === normalizedKey)) {
      return canonicalLabel;
    }
  }

  return String(value || "")
    .replace(/\*+/g, "")
    .replace(/:$/, "")
    .trim();
};

const normalizeProposalStructureText = (value = "") =>
  String(value || "").replace(/\r/g, "").trim();

const formatProposalFieldLabelFromKey = (value = "") =>
  String(value || "")
    .replace(/[_-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");

const parseProposalStructureJson = (value = "") => {
  const source = normalizeProposalStructureText(value);
  if (!source || !/^[\[{]/.test(source)) return null;

  try {
    const parsed = JSON.parse(source);
    if (Array.isArray(parsed)) {
      return { version: 1, fields: parsed };
    }
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.fields)) {
      return parsed;
    }
  } catch {
    // Fall back to the legacy text-template parser when JSON is invalid.
  }

  return null;
};

const dedupeProposalFieldDefinitions = (fieldDefinitions = []) => {
  const seen = new Set();
  const rows = [];

  for (const fieldDefinition of fieldDefinitions) {
    const label = canonicalizeProposalFieldLabel(fieldDefinition?.label || "");
    const normalizedKey = normalizeProposalFieldKey(label);
    if (!label || !normalizedKey || seen.has(normalizedKey)) continue;
    seen.add(normalizedKey);
    rows.push({
      label,
      isList: Boolean(fieldDefinition?.isList),
      guidance: cleanProposalTextValue(fieldDefinition?.guidance || "")
    });
  }

  return rows;
};

const parseProposalStructureDefinitions = (proposalStructure = "") => {
  const jsonConfig = parseProposalStructureJson(proposalStructure);
  if (Array.isArray(jsonConfig?.fields) && jsonConfig.fields.length > 0) {
    return dedupeProposalFieldDefinitions(
      jsonConfig.fields.map((field = {}) => {
        const derivedLabel =
          field?.label ||
          field?.name ||
          field?.title ||
          formatProposalFieldLabelFromKey(field?.key || "");
        const normalizedType = String(field?.type || "text").trim().toLowerCase();
        return {
          label: derivedLabel,
          isList:
            normalizedType === "list" ||
            normalizedType === "array" ||
            normalizedType === "bullets" ||
            normalizedType === "bullet_list",
          guidance:
            field?.guidance ||
            field?.instructions ||
            field?.description ||
            field?.notes ||
            ""
        };
      })
    );
  }

  const parsedDefinitions = [];
  let activeIndex = -1;

  for (const rawLine of normalizeProposalStructureText(proposalStructure).split("\n")) {
    let line = rawLine.trim();
    if (!line || line.startsWith("```")) continue;

    line = line.replace(/^[#\s]+/, "").trim();

    const keyValueMatch = line.match(
      /^\*{0,2}(?:[-*]\s+)?(?:\d+\.\s+)?([^:*]+?)\*{0,2}:\s*(.*)$/
    );

    if (keyValueMatch) {
      const label = canonicalizeProposalFieldLabel(keyValueMatch[1] || "");
      if (!label) {
        activeIndex = -1;
        continue;
      }

      parsedDefinitions.push({
        label,
        isList: false
      });
      activeIndex = parsedDefinitions.length - 1;
      continue;
    }

    if (activeIndex >= 0 && /^[-*]\s+/.test(line)) {
      parsedDefinitions[activeIndex].isList = true;
    }
  }

  return dedupeProposalFieldDefinitions(parsedDefinitions);
};

const buildDefaultProposalFieldDefinitions = (serviceCategory = "") =>
  dedupeProposalFieldDefinitions([
    ...PROPOSAL_CORE_PREFIX_FIELDS.map((label) => ({
      label,
      isList: PROPOSAL_MULTI_VALUE_FIELDS.has(label)
    })),
    ...(PROPOSAL_SERVICE_FIELD_MAP[serviceCategory] || []).map((label) => ({
      label,
      isList: PROPOSAL_MULTI_VALUE_FIELDS.has(label)
    })),
    ...PROPOSAL_CORE_SUFFIX_FIELDS.map((label) => ({
      label,
      isList: PROPOSAL_MULTI_VALUE_FIELDS.has(label)
    }))
  ]);

const resolveProposalConfiguration = ({
  proposalContext = {},
  selectedServiceName = "",
  service = null
} = {}) => {
  const serviceLabel =
    cleanProposalTextValue(
      proposalContext?.serviceName ||
        proposalContext?.serviceId ||
        proposalContext?.questionnaireAnswers?.["Service Type"] ||
        selectedServiceName
    ) || selectedServiceName;
  const resolvedService = service || getServiceDefinition(serviceLabel);
  const proposalStructure = normalizeProposalStructureText(
    proposalContext?.proposalStructure || resolvedService?.proposalStructure || ""
  );
  const proposalPrompt = String(
    proposalContext?.proposalPrompt || resolvedService?.proposalPrompt || ""
  ).trim();
  const parsedDefinitions = parseProposalStructureDefinitions(proposalStructure);
  const usesCustomStructure = parsedDefinitions.length > 0;
  const customFieldDefinitions = dedupeProposalFieldDefinitions(parsedDefinitions);
  const fieldDefinitions = usesCustomStructure
    ? customFieldDefinitions
    : buildDefaultProposalFieldDefinitions(
        resolveProposalServiceCategory(serviceLabel)
      );

  return {
    service: resolvedService,
    serviceLabel,
    proposalPrompt,
    proposalStructure,
    usesCustomStructure,
    fieldDefinitions
  };
};

const renderProposalStructureTemplate = (fieldDefinitions = []) =>
  dedupeProposalFieldDefinitions(fieldDefinitions)
    .flatMap(({ label, isList }) =>
      isList ? [`${label}:`, "- ..."] : [`${label}: ...`]
    )
    .join("\n");

const renderProposalFieldGuidance = (fieldDefinitions = []) =>
  dedupeProposalFieldDefinitions(fieldDefinitions)
    .filter(({ guidance }) => guidance)
    .map(
      ({ label, isList, guidance }) =>
        `- ${label} (${isList ? "list" : "text"}): ${guidance}`
    )
    .join("\n");

const getProposalMultiValueFieldSet = (fieldDefinitions = []) =>
  new Set([
    ...Array.from(PROPOSAL_MULTI_VALUE_FIELDS),
    ...dedupeProposalFieldDefinitions(fieldDefinitions)
      .filter((fieldDefinition) => fieldDefinition.isList)
      .map((fieldDefinition) => fieldDefinition.label)
  ]);

const escapeRegExp = (value = "") =>
  String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const PROPOSAL_SENTENCE_CASE_TOKEN_MAP = new Map([
  ["ai", "AI"],
  ["api", "API"],
  ["aws", "AWS"],
  ["b2b", "B2B"],
  ["b2c", "B2C"],
  ["crm", "CRM"],
  ["erp", "ERP"],
  ["firebase", "Firebase"],
  ["flutter", "Flutter"],
  ["inr", "INR"],
  ["ios", "iOS"],
  ["mongodb", "MongoDB"],
  ["mysql", "MySQL"],
  ["netlify", "Netlify"],
  ["next.js", "Next.js"],
  ["nextjs", "Next.js"],
  ["node.js", "Node.js"],
  ["nodejs", "Node.js"],
  ["postgresql", "PostgreSQL"],
  ["react", "React"],
  ["react.js", "React.js"],
  ["saas", "SaaS"],
  ["seo", "SEO"],
  ["shopify", "Shopify"],
  ["sql", "SQL"],
  ["supabase", "Supabase"],
  ["ui", "UI"],
  ["ux", "UX"],
  ["vercel", "Vercel"],
  ["whatsapp", "WhatsApp"],
  ["woocommerce", "WooCommerce"],
  ["wordpress", "WordPress"]
]);

const applyProposalSentenceCaseTokenOverrides = (value = "") => {
  let normalized = String(value || "");
  for (const [source, target] of PROPOSAL_SENTENCE_CASE_TOKEN_MAP.entries()) {
    normalized = normalized.replace(
      new RegExp(`\\b${escapeRegExp(source)}\\b`, "gi"),
      target
    );
  }
  return normalized;
};

const formatProposalSentenceCaseToken = (token = "", capitalize = false) => {
  const raw = String(token || "");
  const key = raw.toLowerCase();
  if (PROPOSAL_SENTENCE_CASE_TOKEN_MAP.has(key)) {
    return PROPOSAL_SENTENCE_CASE_TOKEN_MAP.get(key);
  }

  // Keep already-authored mixed-case words like "Acme" or "WooCommerce".
  if (/[A-Z].*[a-z]/.test(raw) || /[a-z].*[A-Z]/.test(raw)) {
    return raw;
  }

  const lowered = raw.toLowerCase();
  return capitalize
    ? `${lowered.charAt(0).toUpperCase()}${lowered.slice(1)}`
    : lowered;
};

const applyProposalSentenceCase = (value = "") => {
  const normalized = String(value || "").replace(/\s+/g, " ").trim();
  if (!normalized) return "";

  const cased = normalized
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => {
      let capitalized = false;
      return sentence.replace(/\S+/g, (token) => {
        if (!/[A-Za-z]/.test(token)) {
          if (/[0-9]/.test(token)) {
            capitalized = true;
          }
          return token;
        }

        const prefixMatch = token.match(/^[^A-Za-z0-9]+/);
        const suffixMatch = token.match(/[^A-Za-z0-9]+$/);
        const prefix = prefixMatch?.[0] || "";
        const suffix = suffixMatch?.[0] || "";
        const core = token.slice(prefix.length, token.length - suffix.length);
        if (!core) return token;

        const nextCore = formatProposalSentenceCaseToken(core, !capitalized);
        capitalized = true;
        return `${prefix}${nextCore}${suffix}`;
      });
    })
    .join(" ");

  return applyProposalSentenceCaseTokenOverrides(cased);
};

const cleanProposalTextValue = (value = "") => {
  const normalized = String(value || "")
    .replace(/\*+/g, "")
    .replace(/["'`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized || PROPOSAL_PLACEHOLDER_REGEX.test(normalized)) return "";
  return applyProposalSentenceCase(normalized);
};

const cleanProposalListItems = (items = []) =>
  Array.isArray(items)
    ? items
      .map((item) => cleanProposalTextValue(item))
      .filter(Boolean)
    : [];

const splitProposalListValue = (value = "") =>
  String(value || "")
    .split(/\n|;|,(?=\s*[A-Za-z0-9])/)
    .map((item) => cleanProposalTextValue(item))
    .filter(Boolean);

const createNormalizedProposalSectionIndex = (markdown = "") => {
  const sections = extractProposalSections(markdown);
  const index = new Map();
  let order = 0;

  sections.forEach((section, label) => {
    const normalizedKey = normalizeProposalFieldKey(label);
    if (!normalizedKey) return;
    index.set(normalizedKey, {
      label,
      normalizedKey,
      order,
      value: cleanProposalTextValue(section?.value || ""),
      items: cleanProposalListItems(section?.items || [])
    });
    order += 1;
  });

  return index;
};

const getProposalSectionByLabel = (sectionIndex = new Map(), label = "") => {
  const aliases = PROPOSAL_FIELD_ALIASES[label] || [label];
  for (const alias of aliases) {
    const match = sectionIndex.get(normalizeProposalFieldKey(alias));
    if (match) return match;
  }
  return null;
};

const extractNumberWordsValue = (text = "") => {
  if (typeof text !== "string") return null;
  const tokens = text
    .toLowerCase()
    .replace(/-/g, " ")
    .match(/\b[a-z]+\b/g);
  if (!tokens?.length) return null;

  let total = 0;
  let current = 0;
  let found = false;

  for (const token of tokens) {
    if (token === "and") continue;
    if (Object.prototype.hasOwnProperty.call(NUMBER_WORD_UNITS, token)) {
      current += NUMBER_WORD_UNITS[token];
      found = true;
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(NUMBER_WORD_TENS, token)) {
      current += NUMBER_WORD_TENS[token];
      found = true;
      continue;
    }
    if (token === "hundred") {
      current = (current || 1) * 100;
      found = true;
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(NUMBER_WORD_SCALES, token)) {
      const scale = NUMBER_WORD_SCALES[token];
      current = (current || 1) * scale;
      total += current;
      current = 0;
      found = true;
      continue;
    }
    if (found) {
      break;
    }
  }

  if (!found) return null;
  const result = total + current;
  return Number.isFinite(result) ? result : null;
};

const normalizeNumericFieldValue = (value = "") => {
  if (typeof value !== "string") return "";

  // Collapse any range (e.g. "4-6", "5 to 10") to the higher value
  const rangeMatch = value.match(/(\d[\d,]*)\s*(?:-|to)\s*(\d[\d,]*)/i);
  if (rangeMatch) {
    const start = Number.parseInt(rangeMatch[1].replace(/,/g, ""), 10);
    const end = Number.parseInt(rangeMatch[2].replace(/,/g, ""), 10);
    if (Number.isFinite(start) && Number.isFinite(end)) {
      return String(Math.max(start, end));
    }
  }

  const numericMatch = value.match(/\d[\d,]*/);
  if (numericMatch) {
    const parsed = Number.parseInt(numericMatch[0].replace(/,/g, ""), 10);
    return Number.isFinite(parsed) ? String(parsed) : "";
  }

  const wordNumber = extractNumberWordsValue(value);
  return Number.isFinite(wordNumber) ? String(wordNumber) : "";
};

const detectBudgetSuffix = (value = "", service = null) => {
  const source = String(value || "");
  const explicitPerMatch =
    source.match(/\bper\s+([a-z][a-z\s/-]*)$/i) ||
    source.match(/\/\s*([a-z][a-z\s-]*)$/i);
  if (explicitPerMatch?.[1]) {
    return `per ${cleanProposalTextValue(explicitPerMatch[1]).toLowerCase()}`;
  }

  const serviceUnit = formatBudgetUnitLabel(service);
  return serviceUnit || "";
};

const STRUCTURED_BUDGET_FIELD_REGEX = /\b(budget|investment|price|cost|spend)\b/i;
const STRUCTURED_TIMELINE_FIELD_REGEX =
  /\b(timeline|launch|delivery|deadline|when do you want|how soon|how quickly|turnaround|completed)\b/i;
const STRUCTURED_DURATION_ONLY_FIELD_REGEX =
  /\b(video duration|campaign duration|ad duration|reel duration|clip duration|duration)\b/i;

const getStructuredProposalFieldValue = (
  proposalContext = {},
  { kind = "budget" } = {}
) => {
  const matcher =
    kind === "timeline"
      ? STRUCTURED_TIMELINE_FIELD_REGEX
      : STRUCTURED_BUDGET_FIELD_REGEX;

  const directValue =
    kind === "timeline" ? proposalContext?.timeline : proposalContext?.budget;
  const cleanedDirectValue = cleanProposalTextValue(directValue || "");
  if (cleanedDirectValue) return cleanedDirectValue;

  const serviceQuestionAnswers = Array.isArray(proposalContext?.serviceQuestionAnswers)
    ? proposalContext.serviceQuestionAnswers
    : [];
  for (const entry of serviceQuestionAnswers) {
    const signal = `${entry?.slug || ""} ${entry?.question || ""}`.trim();
    if (!matcher.test(signal)) continue;
    if (kind === "timeline" && STRUCTURED_DURATION_ONLY_FIELD_REGEX.test(signal)) continue;
    const answer = cleanProposalTextValue(entry?.answer || "");
    if (answer) return answer;
  }

  const questionnaireAnswers = proposalContext?.questionnaireAnswers;
  if (questionnaireAnswers && typeof questionnaireAnswers === "object") {
    for (const [key, value] of Object.entries(questionnaireAnswers)) {
      if (!matcher.test(String(key || ""))) continue;
      if (kind === "timeline" && STRUCTURED_DURATION_ONLY_FIELD_REGEX.test(String(key || ""))) continue;
      const cleanedValue = cleanProposalTextValue(value || "");
      if (cleanedValue) return cleanedValue;
    }
  }

  const questionnaireAnswersBySlug = proposalContext?.questionnaireAnswersBySlug;
  if (questionnaireAnswersBySlug && typeof questionnaireAnswersBySlug === "object") {
    for (const [key, value] of Object.entries(questionnaireAnswersBySlug)) {
      if (!matcher.test(String(key || ""))) continue;
      if (kind === "timeline" && STRUCTURED_DURATION_ONLY_FIELD_REGEX.test(String(key || ""))) continue;
      const cleanedValue = cleanProposalTextValue(value || "");
      if (cleanedValue) return cleanedValue;
    }
  }

  return "";
};

const parseBudgetAmountTokens = (value = "") => {
  if (typeof value !== "string") return [];
  const budgetRegex =
    /(?:₹|rs\.?|inr|\$|usd|€|eur|£|gbp)?\s*([\d,]+(?:\.\d+)?)\s*(lakh|lac|k|thousand)?/gi;
  const amounts = [];
  let match;
  while ((match = budgetRegex.exec(value)) !== null) {
    let multiplier = 1;
    if (/lakh|lac/i.test(match[2] || "")) multiplier = 100000;
    else if (/k|thousand/i.test(match[2] || "")) multiplier = 1000;

    const parsed = Number.parseFloat(String(match[1] || "").replace(/,/g, ""));
    if (Number.isFinite(parsed)) {
      amounts.push(parsed * multiplier);
    }
  }
  return amounts;
};

const buildProposalBudgetFallback = (service = null) => {
  const minimum =
    Number(service?.budget?.min_required_amount) ||
    Number(service?.min_budget) ||
    null;
  if (Number.isFinite(minimum) && minimum > 0) {
    const suffix = detectBudgetSuffix("", service);
    return `INR ${formatCurrencyValue(minimum, "INR")}${suffix ? ` ${suffix}` : ""}`;
  }
  return "INR 10,000";
};

const normalizeProposalBudgetValue = (value = "", service = null) => {
  const source = cleanProposalTextValue(value);
  if (!source) {
    return buildProposalBudgetFallback(service);
  }

  const suffix = detectBudgetSuffix(source, service);
  const amounts = parseBudgetAmountTokens(source);
  // Collapse any budget range to the higher (max) value only
  if (amounts.length >= 2 && /\bbetween\b|\bto\b|-/i.test(source)) {
    const maxAmount = Math.max(...amounts);
    const formatted = formatCurrencyValue(maxAmount, "INR");
    if (formatted) {
      return `INR ${formatted}${suffix ? ` ${suffix}` : ""}`;
    }
  }

  const parsedBudget = parseFlexibleBudgetFromText(source);
  if (parsedBudget?.amount) {
    const normalizedAmount = convertParsedBudgetAmount(parsedBudget, "INR");
    const formatted = formatCurrencyValue(normalizedAmount, "INR");
    if (formatted) {
      return `INR ${formatted}${suffix ? ` ${suffix}` : ""}`;
    }
  }

  const wordNumber = extractNumberWordsValue(source);
  if (Number.isFinite(wordNumber)) {
    return `INR ${formatCurrencyValue(wordNumber, "INR")}${suffix ? ` ${suffix}` : ""}`;
  }

  return source;
};

const buildProposalTimelineFallback = (serviceCategory = "") => {
  switch (serviceCategory) {
    case "creative":
      return "3 weeks";
    case "seo":
      return "3 months";
    case "app":
      return "12 weeks";
    case "web":
      return "6 weeks";
    default:
      return "6 weeks";
  }
};

const buildProposalConcreteTimelineFromKeyword = (value = "", serviceCategory = "") => {
  const source = String(value || "").toLowerCase();
  const category = String(serviceCategory || "").toLowerCase();

  if (/flexible|no rush|whenever/.test(source)) {
    switch (category) {
      case "creative":
        return "1 month";
      case "seo":
        return "3 months";
      case "app":
        return "4 months";
      case "web":
        return "2 months";
      default:
        return "2 months";
    }
  }

  if (/urgent|asap|immediately|fast turnaround/.test(source)) {
    return "ASAP";
  }

  if (/standard timeline/.test(source)) {
    return buildProposalTimelineFallback(serviceCategory);
  }

  return "";
};

const formatProposalTimelineUnit = (count, rawUnit = "") => {
  const numeric = Number(count);
  if (!Number.isFinite(numeric) || numeric <= 0) return "";

  const normalizedUnit = String(rawUnit || "").toLowerCase();
  let unit = "weeks";

  if (normalizedUnit.startsWith("day")) {
    unit = numeric === 1 ? "day" : "days";
  } else if (normalizedUnit.startsWith("month")) {
    unit = numeric === 1 ? "month" : "months";
  } else {
    unit = numeric === 1 ? "week" : "weeks";
  }

  return `${numeric} ${unit}`;
};

const normalizeProposalTimelineValue = (value = "", serviceCategory = "") => {
  const source = cleanProposalTextValue(value);
  if (!source) {
    return "";
  }

  const keywordValue = buildProposalConcreteTimelineFromKeyword(source, serviceCategory);
  if (keywordValue) {
    return keywordValue;
  }

  const normalizedSource = source
    .replace(/[â€“â€”]/g, "-")
    .replace(/\bto\b/gi, "-")
    .replace(/\s+/g, " ")
    .trim();

  const numericRangeMatch = normalizedSource.match(
    /(\d[\d,]*)(?:\s*-\s*(\d[\d,]*))?\s*(day|days|week|weeks|month|months)\b/i
  );
  if (numericRangeMatch) {
    const firstValue = Number.parseInt(String(numericRangeMatch[1] || "").replace(/,/g, ""), 10);
    const secondValue = numericRangeMatch[2]
      ? Number.parseInt(String(numericRangeMatch[2] || "").replace(/,/g, ""), 10)
      : null;
    const chosenValue =
      Number.isFinite(secondValue) && secondValue > 0 ? secondValue : firstValue;
    const formatted = formatProposalTimelineUnit(chosenValue, numericRangeMatch[3]);
    if (formatted) return formatted;
  }

  const unitMatch = normalizedSource.match(/\b(day|days|week|weeks|month|months)\b/i);
  if (unitMatch) {
    const numericWordValue = extractNumberWordsValue(normalizedSource);
    if (Number.isFinite(numericWordValue) && numericWordValue > 0) {
      const formatted = formatProposalTimelineUnit(numericWordValue, unitMatch[1]);
      if (formatted) return formatted;
    }
  }

  if (/\b(second|seconds|minute|minutes|hour|hours)\b/i.test(normalizedSource)) {
    return "";
  }

  return "";
};

const getLatestTimelineFromHistory = (history = []) => {
  if (!Array.isArray(history)) return "";
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const msg = history[i];
    if (!msg || msg.role === "assistant") continue;
    const extracted = extractTimelineValue(msg.content || "");
    if (extracted) return extracted;
  }
  return "";
};

const buildProposalOverviewFallback = ({
  proposalContext = {},
  serviceLabel = "General Services"
} = {}) => {
  const businessContext = cleanProposalTextValue(
    proposalContext?.companyBackground || proposalContext?.websiteRequirement || ""
  );
  const scopeItems = [
    ...(Array.isArray(proposalContext?.requirements) ? proposalContext.requirements : []),
    ...(Array.isArray(proposalContext?.scope?.features) ? proposalContext.scope.features : []),
    ...(Array.isArray(proposalContext?.scope?.deliverables) ? proposalContext.scope.deliverables : [])
  ]
    .map((item) => cleanProposalTextValue(item))
    .filter(Boolean);

  const scopeSummary = scopeItems.slice(0, 3).join(", ");
  if (businessContext && scopeSummary) {
    return `${businessContext} The proposal covers ${scopeSummary} as part of the ${serviceLabel} engagement.`;
  }
  if (businessContext) {
    return `${businessContext} This proposal outlines a ${serviceLabel} engagement aligned with the confirmed goals and delivery requirements.`;
  }
  if (scopeSummary) {
    return `This proposal outlines a ${serviceLabel} engagement covering ${scopeSummary}, aligned with the client's stated goals and project requirements.`;
  }
  return `This proposal outlines a ${serviceLabel} engagement aligned with the client's stated goals, confirmed scope, and delivery requirements.`;
};

const buildProposalFieldEntry = ({
  label,
  section = null,
  contextEntry = null,
  proposalContext = {},
  chatHistory = [],
  service = null,
  serviceLabel = "General Services",
  serviceCategory = "",
  multiValueFields = PROPOSAL_MULTI_VALUE_FIELDS
} = {}) => {
  const sectionValue = cleanProposalTextValue(section?.value || "");
  const sectionItems =
    section?.items?.length
      ? cleanProposalListItems(section.items)
      : multiValueFields.has(label)
        ? splitProposalListValue(sectionValue)
        : [];
  const contextValue = cleanProposalTextValue(contextEntry?.value || "");
  const contextItems = cleanProposalListItems(contextEntry?.items || []);
  const structuredTimelineValue = getStructuredProposalFieldValue(proposalContext, {
    kind: "timeline"
  });
  const structuredBudgetValue = getStructuredProposalFieldValue(proposalContext, {
    kind: "budget"
  });

  switch (label) {
    case "Client Name":
      return { value: contextValue || sectionValue || "Project Owner", items: [] };
    case "Business Name":
      return {
        value:
          contextValue ||
          sectionValue ||
          cleanProposalTextValue(proposalContext?.companyName || "") ||
          `${serviceLabel} Project`,
        items: []
      };
    case "Service Type":
      return {
        value:
          contextValue ||
          sectionValue ||
          cleanProposalTextValue(proposalContext?.serviceName || "") ||
          serviceLabel,
        items: []
      };
    case "Project Overview":
      return {
        value:
          contextValue ||
          sectionValue ||
          buildProposalOverviewFallback({ proposalContext, serviceLabel }),
        items: []
      };
    case "Primary Objectives": {
      const items = contextItems.length ? contextItems : sectionItems;
      return {
        value: "",
        items:
          items.length > 0
            ? items
            : [`Deliver the ${serviceLabel} scope in line with the client's stated goals.`]
      };
    }
    case "Features/Deliverables Included": {
      const items = contextItems.length ? contextItems : sectionItems;
      return {
        value: "",
        items:
          items.length > 0
            ? items
            : [`Provide the confirmed ${serviceLabel} deliverables with a clear execution plan.`]
      };
    }
    case "Launch Timeline":
      for (const candidate of [
        structuredTimelineValue,
        contextValue,
        sectionValue,
        getLatestTimelineFromHistory(chatHistory)
      ]) {
        const normalizedTimeline = normalizeProposalTimelineValue(candidate, serviceCategory);
        if (normalizedTimeline) {
          return {
            value: normalizedTimeline,
            items: []
          };
        }
      }
      return {
        value: buildProposalTimelineFallback(serviceCategory),
        items: []
      };
    case "Budget":
      return {
        value: normalizeProposalBudgetValue(
          structuredBudgetValue || contextValue || sectionValue || "",
          service
        ),
        items: []
      };
    default: {
      const resolvedItems = contextItems.length ? contextItems : sectionItems;
      if (resolvedItems.length > 0) {
        return {
          value: contextValue || sectionValue,
          items: resolvedItems
        };
      }

      const rawValue = contextValue || sectionValue;
      if (!rawValue) return null;

      if (
        PROPOSAL_NUMERIC_ONLY_FIELDS.has(label) ||
        /\b(count|number|quantity)\b/i.test(label)
      ) {
        return {
          value: normalizeNumericFieldValue(rawValue) || rawValue,
          items: []
        };
      }

      return { value: rawValue, items: [] };
    }
  }
};

const renderNormalizedProposalMarkdown = (orderedEntries = []) =>
  orderedEntries
    .flatMap(({ label, value = "", items = [] }) => {
      const cleanValue = cleanProposalTextValue(value);
      const cleanItems = cleanProposalListItems(items);
      if (!cleanValue && cleanItems.length === 0) return [];

      const lines = [];
      if (cleanValue) {
        lines.push(`${label}: ${cleanValue}`);
      } else {
        lines.push(`${label}:`);
      }

      cleanItems.forEach((item) => {
        lines.push(`- ${item}`);
      });

      lines.push("");
      return lines;
    })
    .join("\n")
    .trim();

const hasMeaningfulProposalSection = (section) => {
  if (!section) return false;

  const value = String(section.value || "").trim();
  if (value && !PROPOSAL_PLACEHOLDER_REGEX.test(value)) {
    return true;
  }

  return Array.isArray(section.items)
    && section.items.some((item) => {
      const normalized = String(item || "").trim();
      return normalized && !PROPOSAL_PLACEHOLDER_REGEX.test(normalized);
    });
};

const getExpectedProposalFields = ({ proposalContext = {}, selectedServiceName = "" } = {}) => {
  return resolveProposalConfiguration({
    proposalContext,
    selectedServiceName
  }).fieldDefinitions.map(({ label }) => label);
};

const analyzeProposalCompleteness = ({
  markdown = "",
  proposalContext = {},
  selectedServiceName = ""
} = {}) => {
  const sections = extractProposalSections(markdown);
  const expectedFields = getExpectedProposalFields({ proposalContext, selectedServiceName });
  const missingFields = expectedFields.filter((field) => !hasMeaningfulProposalSection(sections.get(field)));
  const hasPlaceholderText = PROPOSAL_PLACEHOLDER_REGEX.test(String(markdown || ""));

  return {
    missingFields,
    hasPlaceholderText,
    needsRepair: missingFields.length > 0 || hasPlaceholderText
  };
};

const normalizeProposalMarkdown = ({
  markdown = "",
  proposalContext = {},
  chatHistory = [],
  selectedServiceName = ""
} = {}) => {
  const sectionIndex = createNormalizedProposalSectionIndex(markdown);
  const serviceLabelFromContext =
    cleanProposalTextValue(
      selectedServiceName ||
        proposalContext?.serviceName ||
        getProposalSectionByLabel(sectionIndex, "Service Type")?.value ||
        ""
    ) || "General Services";
  const proposalConfiguration = resolveProposalConfiguration({
    proposalContext,
    selectedServiceName: serviceLabelFromContext
  });
  const serviceLabel = proposalConfiguration.serviceLabel || serviceLabelFromContext;
  const serviceCategory = resolveProposalServiceCategory(serviceLabel);
  const service = proposalConfiguration.service || getServiceDefinition(serviceLabel);
  const multiValueFields = getProposalMultiValueFieldSet(
    proposalConfiguration.fieldDefinitions
  );

  const contextFields = new Map();
  const addContextField = (label, entry) => {
    if (!entry) return;
    const value = cleanProposalTextValue(entry?.value || "");
    const items = cleanProposalListItems(entry?.items || []);
    if (!value && items.length === 0) return;
    contextFields.set(label, { value, items });
  };

  addContextField("Client Name", { value: proposalContext?.clientName });
  addContextField("Business Name", { value: proposalContext?.companyName });
  addContextField("Service Type", { value: proposalContext?.serviceName || selectedServiceName });
  addContextField("Primary Objectives", { items: proposalContext?.objectives });
  addContextField("Tools", {
    items: [...new Set([
      ...(Array.isArray(proposalContext?.techStack) ? proposalContext.techStack : []),
      ...(Array.isArray(proposalContext?.serviceTools) ? proposalContext.serviceTools : []),
      ...(Array.isArray(proposalContext?.mentionedTools) ? proposalContext.mentionedTools : [])
    ])]
  });
  addContextField("Features/Deliverables Included", {
    items: [
      ...(Array.isArray(proposalContext?.scope?.features) ? proposalContext.scope.features : []),
      ...(Array.isArray(proposalContext?.scope?.deliverables)
        ? proposalContext.scope.deliverables
        : []),
      ...(Array.isArray(proposalContext?.requirements) ? proposalContext.requirements : [])
    ]
  });
  addContextField("Launch Timeline", {
    value: getStructuredProposalFieldValue(proposalContext, { kind: "timeline" })
  });
  addContextField("Budget", {
    value: getStructuredProposalFieldValue(proposalContext, { kind: "budget" })
  });
  addContextField("Website Type", { value: proposalContext?.websiteType });
  addContextField("Design Style", { value: proposalContext?.designExperience });
  addContextField("Website Build Type", { value: proposalContext?.buildType });
  addContextField("Frontend Framework", { value: proposalContext?.frontendFramework });
  addContextField("Backend Technology", { value: proposalContext?.backendTechnology });
  addContextField("Database", { value: proposalContext?.database });
  addContextField("Hosting", { value: proposalContext?.hosting });
  addContextField("Page Count", { value: proposalContext?.pageCount });
  addContextField("App Type", { value: proposalContext?.appHints?.appType });
  addContextField("App Features", {
    items: Array.isArray(proposalContext?.appHints?.appFeatures)
      ? proposalContext.appHints.appFeatures
      : [],
    value: Array.isArray(proposalContext?.appHints?.appFeatures)
      ? ""
      : proposalContext?.appHints?.appFeatures
  });
  addContextField("Platform Requirements", {
    value:
      proposalContext?.appHints?.platformRequirements ||
      [
        proposalContext?.appHints?.mobileTechnology,
        proposalContext?.appHints?.backendTechnology,
        proposalContext?.appHints?.dashboardTechnology
      ]
        .map((item) => cleanProposalTextValue(item))
        .filter(Boolean)
        .join(", ")
  });

  const additionalInputs = [
    ...(Array.isArray(proposalContext?.constraints) ? proposalContext.constraints : []),
    ...(Array.isArray(proposalContext?.preferences) ? proposalContext.preferences : []),
    cleanProposalTextValue(proposalContext?.notes || "")
  ].filter(Boolean);
  if (additionalInputs.length > 0) {
    addContextField(PROPOSAL_ADDITIONAL_FIELD, { items: additionalInputs });
  }

  const expectedFields = proposalConfiguration.fieldDefinitions.map(
    ({ label }) => label
  );
  const usesCustomStructure = proposalConfiguration.usesCustomStructure === true;
  const contextFieldLabels = Array.from(contextFields.keys());
  const knownFieldKeys = new Set(
    [...expectedFields, ...(usesCustomStructure ? [] : contextFieldLabels), PROPOSAL_ADDITIONAL_FIELD]
      .flatMap((field) => PROPOSAL_FIELD_ALIASES[field] || [field])
      .map((field) => normalizeProposalFieldKey(field))
  );
  const contextOnlyFieldLabels = usesCustomStructure ? [] : contextFieldLabels.filter((field) => {
    if (!field || field === PROPOSAL_ADDITIONAL_FIELD) return false;
    return !expectedFields.includes(field);
  });

  const unknownFieldEntries = usesCustomStructure ? [] : Array.from(sectionIndex.values())
    .filter((section) => {
      if (!section?.normalizedKey) return false;
      return !knownFieldKeys.has(section.normalizedKey);
    })
    .sort((a, b) => a.order - b.order)
    .map((section) => section.label);

  const orderedLabels = [
    ...expectedFields,
    ...contextOnlyFieldLabels,
    ...unknownFieldEntries,
    PROPOSAL_ADDITIONAL_FIELD
  ];

  const seen = new Set();
  const orderedEntries = orderedLabels.flatMap((label) => {
    if (!label || seen.has(label)) return [];
    seen.add(label);
    const entry = buildProposalFieldEntry({
      label,
      section: getProposalSectionByLabel(sectionIndex, label),
      contextEntry: contextFields.get(label) || null,
      proposalContext,
      chatHistory,
      service,
      serviceLabel,
      serviceCategory,
      multiValueFields
    });
    return entry ? [{ label, ...entry }] : [];
  });

  return renderNormalizedProposalMarkdown(orderedEntries);
};

const buildProposalRepairSystemPrompt = () => `You repair proposal markdown for a digital services agency.
Rewrite the full proposal in clean markdown.
Use proposal_context and chat_history as grounding context.
Preserve confirmed user inputs exactly.
Fill every required proposal field with a concrete value.
If a field is missing from user input, infer a best-fit recommendation from the user's goals, scope, business context, and service type.
If Client Name is missing, derive a professional owner label grounded in the project context.
If Business Name is missing, derive a concise working business or project name from the user's description.
Never leave a field blank.
Never use placeholder text such as "Not specified", "Pending confirmation", "To be finalized", "TBD", "TBA", "N/A", or "Unknown".
If budget is missing, provide a realistic recommended budget or range in INR.
If timeline is missing, provide a realistic recommended timeline.
For missing design, build, hosting, technology, audience, or engagement fields, choose practical recommended values that fit the project.
Put each field label on its own line. Never combine two field labels or headings on the same line.
Keep the same proposal structure and return markdown only.
Convert numeric words into digits for numeric-only fields.
Budget must always be numeric with currency.
Launch Timeline must always use one concrete value in days, weeks, or months only. Never use seconds, minutes, hours, ASAP, urgent, flexible, or a range.
Use sentence case for every field value, paragraph, and bullet item.
NEVER use the words "suggest", "suggested", or "suggestion" anywhere in the proposal. Present all inferred recommendations as definitive expert decisions.`;

const buildProposalRepairUserPrompt = ({
  proposalContext = {},
  chatHistory = [],
  draftProposal = "",
  missingFields = []
} = {}) =>
  `proposal_context:\n${JSON.stringify(proposalContext, null, 2)}\n\nchat_history:\n${JSON.stringify(chatHistory, null, 2)}\n\ndraft_proposal:\n${draftProposal}\n\nmissing_or_invalid_fields:\n${JSON.stringify(missingFields, null, 2)}`;

const buildServiceAwareProposalRepairSystemPrompt = ({
  proposalPrompt = "",
  proposalFieldDefinitions = []
} = {}) => {
  const structureTemplate =
    renderProposalStructureTemplate(proposalFieldDefinitions) ||
    renderProposalStructureTemplate(buildDefaultProposalFieldDefinitions(""));
  const fieldGuidance = renderProposalFieldGuidance(proposalFieldDefinitions);

  return `You repair proposal markdown for a digital services agency.
Rewrite the full proposal in clean markdown.
Use proposal_context and chat_history as grounding context.
Preserve confirmed user inputs exactly.
Follow this exact proposal structure template and field order:
${structureTemplate}

${fieldGuidance ? `Field-specific guidance:
${fieldGuidance}
` : ""}

Proposal-Specific Instructions:
${proposalPrompt || "None"}

Fill every required proposal field with a concrete value.
If a field is missing from user input, infer a best-fit recommendation from the user's goals, scope, business context, and service type.
If Client Name is missing, derive a professional owner label grounded in the project context.
If Business Name is missing, derive a concise working business or project name from the user's description.
Never leave a field blank.
Never use placeholder text such as "Not specified", "Pending confirmation", "To be finalized", "TBD", "TBA", "N/A", or "Unknown".
Never write a bracketed placeholder such as (Brand Name), [Business Name] or <Company>: when no name is known, use the business type and the service (for example "Bakery website").
If budget is missing, provide a realistic recommended budget amount in INR.
If timeline is missing, provide a realistic recommended timeline.
For missing design, build, hosting, technology, audience, or engagement fields, choose practical recommended values that fit the project.
Put each field label on its own line. Never combine two field labels or headings on the same line.
Keep the same proposal structure and return markdown only.
Convert numeric words into digits for numeric-only fields.
Budget must always be numeric with currency.
Launch Timeline must always use one concrete value in days, weeks, or months only. Never use seconds, minutes, hours, ASAP, urgent, flexible, or a range.
Use sentence case for every field value, paragraph, and bullet item.
NEVER use the words "suggest", "suggested", or "suggestion" anywhere in the proposal. Present all inferred recommendations as definitive expert decisions.`;
};

const parseJsonObjectFromRaw = (raw = "") => {
  const source = String(raw || "").trim();
  if (!source) return null;

  const firstBrace = source.indexOf("{");
  const lastBrace = source.lastIndexOf("}");
  const extracted =
    firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace
      ? source.slice(firstBrace, lastBrace + 1)
      : source;

  const candidates = [
    extracted,
    extracted.replace(/\*\*/g, ""),
    extracted
      .replace(/^\s*```(?:json)?\s*/i, "")
      .replace(/\s*```\s*$/i, "")
      .trim(),
  ];

  for (const candidate of candidates) {
    if (!candidate.startsWith("{") || !candidate.endsWith("}")) continue;
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      // Try the next normalization candidate.
    }
  }

  return null;
};

const normalizeMatchingText = (value = "") =>
  value !== null && value !== undefined && typeof value !== "object"
    ? String(value || "")
      .replace(/\s+/g, " ")
      .trim()
    : "";

const toUniqueTextList = (...values) => {
  const seen = new Set();
  const items = [];

  const push = (rawValue) => {
    const value = normalizeMatchingText(rawValue);
    if (!value) return;
    const key = value.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    items.push(value);
  };

  values.flat().forEach((value) => {
    if (Array.isArray(value)) {
      value.forEach(push);
      return;
    }

    push(value);
  });

  return items;
};

const asPlainObject = (value) =>
  value && typeof value === "object" && !Array.isArray(value) ? value : {};

const cloneProjectSopTemplate = (value) => {
  try {
    return JSON.parse(JSON.stringify(value ?? {}));
  } catch {
    return { phases: [], tasks: [] };
  }
};

const normalizeServiceLookupKey = (value = "") =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

const normalizeServiceLookupCompact = (value = "") =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");

const matchesServiceLookupValue = (candidate = "", lookup = "") => {
  if (!candidate || !lookup) return false;
  if (candidate === lookup) return true;
  if (candidate.startsWith(`${lookup}_`) || lookup.startsWith(`${candidate}_`)) {
    return true;
  }

  const compactCandidate = normalizeServiceLookupCompact(candidate);
  const compactLookup = normalizeServiceLookupCompact(lookup);
  if (!compactCandidate || !compactLookup) return false;

  return (
    compactCandidate === compactLookup ||
    compactCandidate.startsWith(compactLookup) ||
    compactLookup.startsWith(compactCandidate)
  );
};

const findServiceCatalogEntry = (services = [], serviceId = "") => {
  const normalizedLookup = normalizeServiceLookupKey(serviceId);
  if (!normalizedLookup) return null;

  return (Array.isArray(services) ? services : []).find((service) => {
    const candidateValues = [
      service?.id,
      service?.slug,
      service?.name,
      getServiceLabel(service),
    ];

    return candidateValues.some((value) =>
      matchesServiceLookupValue(normalizeServiceLookupKey(value), normalizedLookup)
    );
  }) || null;
};

const sanitizeProjectSopText = (value = "") =>
  String(value || "")
    .replace(/\s+/g, " ")
    .trim();

// Round 7 (S2): a status word the AI put on the name ("Creative Brief & Planning In progress") goes too.
const stripProjectSopPhaseSuffix = (value = "") =>
  cleanPlanItemName(sanitizeProjectSopText(value).replace(/\s*\(\s*phase[-\s]?\d+\s*\)\s*$/i, "").trim());

const countProjectSopWords = (value = "") =>
  sanitizeProjectSopText(value)
    .split(/\s+/)
    .filter(Boolean).length;

const humanizeProjectSopServiceLabel = (value = "") => {
  const normalized = sanitizeProjectSopText(String(value || "").replace(/[_-]+/g, " "));
  if (!normalized) return "";
  return normalized
    .split(/\s+/)
    .map((part) => (part ? `${part.charAt(0).toUpperCase()}${part.slice(1)}` : ""))
    .join(" ");
};

const resolveProjectSopServiceLabel = (projectContext = {}) => {
  const proposalJson = asPlainObject(projectContext?.proposalJson);
  const contextSnapshot = asPlainObject(proposalJson?.contextSnapshot);
  const candidates = toUniqueTextList(
    projectContext?.serviceType,
    projectContext?.serviceName,
    projectContext?.service,
    projectContext?.category,
    projectContext?.serviceKey,
    proposalJson?.serviceType,
    contextSnapshot?.serviceType,
    proposalJson?.serviceKey,
    contextSnapshot?.serviceKey,
  );
  for (const candidate of candidates) {
    const definition = getServiceDefinition(candidate);
    if (definition?.name) {
      return sanitizeProjectSopText(definition.name);
    }
    const humanized = humanizeProjectSopServiceLabel(candidate);
    if (humanized) return humanized;
  }
  return "Project";
};

const buildProjectSopLookupText = (projectContext = {}) => {
  const proposalJson = asPlainObject(projectContext?.proposalJson);
  const contextSnapshot = asPlainObject(proposalJson?.contextSnapshot);
  return toUniqueTextList(
    projectContext?.serviceType,
    projectContext?.serviceName,
    projectContext?.service,
    projectContext?.category,
    projectContext?.serviceKey,
    proposalJson?.serviceType,
    proposalJson?.serviceKey,
    contextSnapshot?.serviceType,
    contextSnapshot?.serviceKey,
    projectContext?.title,
  ).join(" ");
};

const buildProjectSopFallbackTemplate = (projectContext = {}) =>
  cloneProjectSopTemplate(getSopFromTitle(buildProjectSopLookupText(projectContext)));

const buildGenericProjectSopPhaseName = (serviceLabel = "Project", phaseNumber = 1) => {
  const baseLabel =
    PROJECT_SOP_GENERIC_PHASE_LABELS[phaseNumber - 1] || `Phase ${phaseNumber}`;
  const safeServiceLabel = sanitizeProjectSopText(serviceLabel);
  if (!safeServiceLabel || safeServiceLabel.toLowerCase() === "project") {
    return `${baseLabel} ( Phase-${phaseNumber} )`;
  }
  return `${safeServiceLabel} ${baseLabel} ( Phase-${phaseNumber} )`;
};

const normalizeProjectSopPhaseName = (
  value = "",
  phaseNumber = 1,
  fallbackName = "",
) => {
  let base = stripProjectSopPhaseSuffix(value);
  if (!base) {
    base = stripProjectSopPhaseSuffix(fallbackName);
  }
  if (!base) {
    base = stripProjectSopPhaseSuffix(buildGenericProjectSopPhaseName("Project", phaseNumber));
  }
  return `${base} ( Phase-${phaseNumber} )`;
};

const normalizeProjectSopTaskTitle = (value = "") => {
  let title = cleanPlanItemName(sanitizeProjectSopText(value)); // round 7 (S2): no status word on the end
  if (!title) return null;

  title = title
    .replace(/^\d+[\).\-\s]*/g, "")
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/[–—]+/g, "-")
    .replace(/[•]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (
    countProjectSopWords(title) > PROJECT_SOP_MAX_TASK_TITLE_WORDS ||
    title.length > PROJECT_SOP_MAX_TASK_TITLE_LENGTH
  ) {
    const shortSegment = title.split(/[\/+:;,]/)[0]?.trim();
    if (shortSegment && countProjectSopWords(shortSegment) >= 2) {
      title = shortSegment;
    }
  }

  const words = title.split(/\s+/).filter(Boolean);
  if (words.length > PROJECT_SOP_MAX_TASK_TITLE_WORDS) {
    title = words.slice(0, PROJECT_SOP_MAX_TASK_TITLE_WORDS).join(" ");
  }

  if (title.length > PROJECT_SOP_MAX_TASK_TITLE_LENGTH) {
    title = title.slice(0, PROJECT_SOP_MAX_TASK_TITLE_LENGTH).trim();
    if (title.includes(" ")) {
      title = title.slice(0, title.lastIndexOf(" ")).trim();
    }
  }

  title = title.replace(/[-:;,/.]+$/g, "").trim();
  if (countProjectSopWords(title) < 2) return null;
  return `${title.charAt(0).toUpperCase()}${title.slice(1)}`;
};

const collectProjectSopTaskTitles = ({
  rawTasks = [],
  fallbackTasks = [],
  genericTasks = [],
  phaseId = "1",
  rawPhaseIdMap = new Map(),
} = {}) => {
  const titles = [];
  const seen = new Set();

  const pushTitle = (candidate) => {
    const normalized = normalizeProjectSopTaskTitle(candidate);
    if (!normalized) return;
    const key = normalized.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    titles.push(normalized);
  };

  rawTasks.forEach((task = {}) => {
    const mappedPhaseId =
      rawPhaseIdMap.get(String(task?.phase || "")) ||
      sanitizeProjectSopText(task?.phase) ||
      "";
    if (mappedPhaseId === phaseId) {
      pushTitle(task?.title);
    }
  });

  fallbackTasks.forEach((task = {}) => {
    if (sanitizeProjectSopText(task?.phase) === phaseId) {
      pushTitle(task?.title);
    }
  });

  genericTasks.forEach(pushTitle);

  return titles.slice(0, PROJECT_SOP_MAX_TASKS_PER_PHASE);
};

const buildProjectSopMeta = (projectContext = {}, source = "fallback") => ({
  source,
  generatedAt: new Date().toISOString(),
  serviceLabel: resolveProjectSopServiceLabel(projectContext),
  constraints: {
    phases: PROJECT_SOP_PHASE_COUNT,
    minTasksPerPhase: PROJECT_SOP_MIN_TASKS_PER_PHASE,
    maxTasksPerPhase: PROJECT_SOP_MAX_TASKS_PER_PHASE,
    maxTaskWords: PROJECT_SOP_MAX_TASK_TITLE_WORDS,
  },
});

const normalizeProjectSopJson = (rawValue = null, projectContext = {}) => {
  const candidate = asPlainObject(rawValue);
  const fallbackTemplate = buildProjectSopFallbackTemplate(projectContext);
  const fallbackPhases = Array.isArray(fallbackTemplate?.phases)
    ? fallbackTemplate.phases
    : [];
  const fallbackTasks = Array.isArray(fallbackTemplate?.tasks)
    ? fallbackTemplate.tasks
    : [];
  const rawPhases = Array.isArray(candidate?.phases) ? candidate.phases : [];
  const rawTasks = Array.isArray(candidate?.tasks) ? candidate.tasks : [];
  const serviceLabel = resolveProjectSopServiceLabel(projectContext);
  const rawPhaseIdMap = new Map();

  rawPhases.slice(0, PROJECT_SOP_PHASE_COUNT).forEach((phase, index) => {
    rawPhaseIdMap.set(String(phase?.id || index + 1), String(index + 1));
  });

  const phases = [];
  const tasks = [];

  for (let index = 0; index < PROJECT_SOP_PHASE_COUNT; index += 1) {
    const phaseNumber = index + 1;
    const phaseId = String(phaseNumber);
    const rawPhase = rawPhases[index] || {};
    const fallbackPhase = fallbackPhases[index] || {};
    const genericPhaseName = buildGenericProjectSopPhaseName(serviceLabel, phaseNumber);
    const phaseName = normalizeProjectSopPhaseName(
      rawPhase?.name,
      phaseNumber,
      fallbackPhase?.name || genericPhaseName,
    );

    phases.push({
      id: phaseId,
      name: phaseName,
      status: phaseNumber === 1 ? "in-progress" : "pending",
      progress: 0,
    });

    const genericTasks =
      PROJECT_SOP_GENERIC_TASK_TEMPLATES[index] || [];
    const taskTitles = collectProjectSopTaskTitles({
      rawTasks,
      fallbackTasks,
      genericTasks,
      phaseId,
      rawPhaseIdMap,
    });

    while (taskTitles.length < PROJECT_SOP_MIN_TASKS_PER_PHASE) {
      const fallbackTitle =
        genericTasks[taskTitles.length] ||
        `Phase ${phaseNumber} task ${taskTitles.length + 1}`;
      const normalizedFallbackTitle = normalizeProjectSopTaskTitle(fallbackTitle);
      if (!normalizedFallbackTitle) break;
      if (!taskTitles.some((entry) => entry.toLowerCase() === normalizedFallbackTitle.toLowerCase())) {
        taskTitles.push(normalizedFallbackTitle);
      } else {
        break;
      }
    }

    taskTitles
      .slice(0, PROJECT_SOP_MAX_TASKS_PER_PHASE)
      .forEach((title, taskIndex) => {
        tasks.push({
          id: `p${phaseId}t${taskIndex + 1}`,
          title,
          phase: phaseId,
          status: "pending",
        });
      });
  }

  return {
    phases,
    tasks,
    _meta: buildProjectSopMeta(
      projectContext,
      Object.keys(candidate).length > 0 ? "ai" : "fallback",
    ),
  };
};

const truncateProjectSopPromptText = (value = "", maxLength = 1200) => {
  const normalized = sanitizeProjectSopText(value);
  if (!normalized) return "";
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength).trim()}...`;
};

const limitProjectSopPromptList = (values = [], maxItems = 8, maxItemLength = 120) =>
  toUniqueTextList(values)
    .slice(0, maxItems)
    .map((entry) => truncateProjectSopPromptText(entry, maxItemLength));

const buildProjectSopPromptContext = (projectContext = {}) => {
  const proposalJson = asPlainObject(projectContext?.proposalJson);
  const contextSnapshot = asPlainObject(proposalJson?.contextSnapshot);
  const selectedServices = limitProjectSopPromptList([
    projectContext?.serviceType,
    projectContext?.serviceName,
    projectContext?.service,
    projectContext?.category,
    projectContext?.serviceKey,
    proposalJson?.serviceType,
    proposalJson?.serviceKey,
    contextSnapshot?.serviceType,
    contextSnapshot?.serviceKey,
    ...(Array.isArray(projectContext?.selectedServiceNames)
      ? projectContext.selectedServiceNames
      : []),
    ...(Array.isArray(projectContext?.selectedServiceIds)
      ? projectContext.selectedServiceIds
      : []),
  ]);

  return {
    title: truncateProjectSopPromptText(projectContext?.title, 200),
    description: truncateProjectSopPromptText(projectContext?.description, 800),
    serviceType: truncateProjectSopPromptText(projectContext?.serviceType, 120),
    serviceKey: truncateProjectSopPromptText(projectContext?.serviceKey, 120),
    category: truncateProjectSopPromptText(projectContext?.category, 120),
    timeline:
      truncateProjectSopPromptText(projectContext?.timeline, 160) ||
      truncateProjectSopPromptText(proposalJson?.timeline, 160),
    budget: truncateProjectSopPromptText(projectContext?.budget, 120),
    projectOverview:
      truncateProjectSopPromptText(projectContext?.projectOverview, 1500) ||
      truncateProjectSopPromptText(proposalJson?.projectOverview, 1500),
    primaryObjectives: limitProjectSopPromptList(
      projectContext?.primaryObjectives || proposalJson?.primaryObjectives || [],
      8,
      140,
    ),
    featuresDeliverables: limitProjectSopPromptList(
      projectContext?.featuresDeliverables || proposalJson?.featuresDeliverables || [],
      10,
      140,
    ),
    targetAudience:
      truncateProjectSopPromptText(projectContext?.targetAudience, 200) ||
      truncateProjectSopPromptText(proposalJson?.targetAudience, 200),
    websiteType:
      truncateProjectSopPromptText(projectContext?.websiteType, 120) ||
      truncateProjectSopPromptText(proposalJson?.websiteType, 120),
    appType:
      truncateProjectSopPromptText(projectContext?.appType, 120) ||
      truncateProjectSopPromptText(proposalJson?.appType, 120),
    proposalStructure: truncateProjectSopPromptText(
      projectContext?.proposalStructure,
      1600,
    ),
    proposalContent: truncateProjectSopPromptText(
      projectContext?.proposalContent,
      4000,
    ),
    selectedServices,
  };
};

const buildProjectSopSystemPrompt = ({
  serviceLabel = "Project",
  serviceHint = "",
} = {}) => `You create internal SOP JSON for digital-service projects.

Return JSON only. Do not return markdown, notes, or explanations.

Required rules:
- Always return exactly 4 phases.
- Always return 4 to 6 tasks in each phase.
- Every task title must be short, practical, and highly specific to the project context.
- Every task title must use up to 12 words.
- Keep each task logical, genuine, and execution-focused.
- First phase status must be "in-progress", others "pending".
- Every task status must be "pending", progress 0.

PHASE INSTRUCTIONS:
- Phase 1: Create tasks to request and gather ALL files, credentials, and documents the freelancer needs to start, tailored to this specific service.
- Phase 2: Create tasks structured so that by the end of this phase, EXACTLY HALF (50%) of the project deliverables are completed.
- Phase 3: Create tasks structured to complete the remaining 50% of the project deliverables (100% completion).
- Phase 4: Create tasks for handover, bug fixing, final revisions, and project closure.

Output schema:
{
  "phases": [
    { "id": "1", "name": "${serviceLabel} Scope and planning ( Phase-1 )", "status": "in-progress", "progress": 0 },
    { "id": "2", "name": "${serviceLabel} Direction and approval ( Phase-2 )", "status": "pending", "progress": 0 },
    { "id": "3", "name": "${serviceLabel} Execution and review ( Phase-3 )", "status": "pending", "progress": 0 },
    { "id": "4", "name": "${serviceLabel} Delivery and handover ( Phase-4 )", "status": "pending", "progress": 0 }
  ],
  "tasks": [
    { "id": "p1t1", "title": "Request AWS credentials, brand assets, and API keys", "phase": "1", "status": "pending" }
  ]
}

${serviceHint ? `Service guidance:\n${serviceHint}\n` : ""}Use plain English and make the output reflect the actual client proposal deliverables.`;

const buildProjectSopUserPrompt = ({
  promptContext = {},
  fallbackTemplate = {},
  currentSop = null,
  instructions = "",
} = {}) => {
  const fallbackPhaseReference = Array.isArray(fallbackTemplate?.phases)
    ? fallbackTemplate.phases
        .slice(0, PROJECT_SOP_PHASE_COUNT)
        .map((phase, index) => `${index + 1}. ${stripProjectSopPhaseSuffix(phase?.name || "")}`)
        .join("\n")
    : "";

  return `Generate a project SOP JSON from this project data. Ensure tasks directly reflect the client proposal deliverables.

Project context:
${JSON.stringify(promptContext, null, 2)}
${currentSop ? `\nCurrent SOP (Edit this based on instructions):\n${JSON.stringify(currentSop, null, 2)}` : ""}
${instructions ? `\nInstructions for editing/generating SOP:\n${instructions}` : ""}

Reference phase pattern for this service:
${fallbackPhaseReference || "Use a standard 4-phase delivery flow."}

Important output rules:
- Keep exactly 4 phases.
- Keep 4 to 6 tasks inside every phase.
- Phase 1: Onboarding, gathering credentials, files, and documents.
- Phase 2: Complete exactly 50% of the project deliverables.
- Phase 3: Complete the remaining project deliverables (100% completion).
- Phase 4: Bug fixing, revisions, handover, and closure.
- Do not use vague tasks like "Work on project". Be highly specific based on the context.
- Return JSON only.`;
};

const normalizeMatchingBudgetValue = (value, fallback = null) => {
  if (value === null || value === undefined || value === "") {
    return fallback ?? null;
  }

  const direct = Number(value);
  if (Number.isFinite(direct)) {
    return Math.round(direct);
  }

  const digits = String(value).match(/\d[\d,]*/g);
  if (!digits?.length) {
    return fallback ?? null;
  }

  const parsed = Number(String(digits[0]).replace(/,/g, ""));
  return Number.isFinite(parsed) ? Math.round(parsed) : fallback ?? null;
};

const normalizeFreelancerMatchingJson = (rawValue = null, fallbackValue = null) => {
  const fallback = asPlainObject(fallbackValue);
  const candidate = asPlainObject(rawValue);

  if (!Object.keys(candidate).length && !Object.keys(fallback).length) {
    return null;
  }

  const fallbackProject = asPlainObject(fallback.project);
  const candidateProject = asPlainObject(candidate.project);
  const fallbackQuery = asPlainObject(fallback.matchingQuery);
  const candidateQuery = asPlainObject(candidate.matchingQuery);
  const fallbackFitProfile = asPlainObject(fallback.fitProfile);
  const candidateFitProfile = asPlainObject(candidate.fitProfile);
  const fallbackScreening = asPlainObject(fallback.screening);
  const candidateScreening = asPlainObject(candidate.screening);

  return {
    version: 1,
    visibility: "internal",
    source: Object.keys(candidate).length ? "ai" : normalizeMatchingText(fallback.source) || "fallback",
    generatedAt: new Date().toISOString(),
    project: {
      title: normalizeMatchingText(candidateProject.title) || normalizeMatchingText(fallbackProject.title) || null,
      serviceKey:
        normalizeMatchingText(candidateProject.serviceKey)
        || normalizeMatchingText(fallbackProject.serviceKey)
        || null,
      serviceType:
        normalizeMatchingText(candidateProject.serviceType)
        || normalizeMatchingText(fallbackProject.serviceType)
        || null,
      clientName:
        normalizeMatchingText(candidateProject.clientName)
        || normalizeMatchingText(fallbackProject.clientName)
        || null,
      businessName:
        normalizeMatchingText(candidateProject.businessName)
        || normalizeMatchingText(fallbackProject.businessName)
        || null,
      summary:
        normalizeMatchingText(candidateProject.summary)
        || normalizeMatchingText(fallbackProject.summary)
        || null,
      budgetSummary:
        normalizeMatchingText(candidateProject.budgetSummary)
        || normalizeMatchingText(fallbackProject.budgetSummary)
        || null,
      timeline:
        normalizeMatchingText(candidateProject.timeline)
        || normalizeMatchingText(fallbackProject.timeline)
        || null,
      engagementModel:
        normalizeMatchingText(candidateProject.engagementModel)
        || normalizeMatchingText(fallbackProject.engagementModel)
        || null,
      complexity:
        normalizeMatchingText(candidateProject.complexity)
        || normalizeMatchingText(fallbackProject.complexity)
        || null,
    },
    matchingQuery: {
      category:
        normalizeMatchingText(candidateQuery.category)
        || normalizeMatchingText(fallbackQuery.category)
        || null,
      searchTerm:
        normalizeMatchingText(candidateQuery.searchTerm)
        || normalizeMatchingText(fallbackQuery.searchTerm)
        || null,
      techStack: toUniqueTextList(candidateQuery.techStack, fallbackQuery.techStack).slice(0, 14),
      serviceSpecializations: toUniqueTextList(
        candidateQuery.serviceSpecializations,
        fallbackQuery.serviceSpecializations,
      ).slice(0, 12),
      industriesOrNiches: toUniqueTextList(
        candidateQuery.industriesOrNiches,
        fallbackQuery.industriesOrNiches,
      ).slice(0, 12),
      minBudget: normalizeMatchingBudgetValue(candidateQuery.minBudget, fallbackQuery.minBudget),
      maxBudget: normalizeMatchingBudgetValue(candidateQuery.maxBudget, fallbackQuery.maxBudget),
    },
    fitProfile: {
      requiredSkills: toUniqueTextList(
        candidateFitProfile.requiredSkills,
        fallbackFitProfile.requiredSkills,
      ).slice(0, 14),
      preferredSkills: toUniqueTextList(
        candidateFitProfile.preferredSkills,
        fallbackFitProfile.preferredSkills,
      ).slice(0, 12),
      deliverables: toUniqueTextList(
        candidateFitProfile.deliverables,
        fallbackFitProfile.deliverables,
      ).slice(0, 16),
      primaryObjectives: toUniqueTextList(
        candidateFitProfile.primaryObjectives,
        fallbackFitProfile.primaryObjectives,
      ).slice(0, 12),
      targetAudience: toUniqueTextList(
        candidateFitProfile.targetAudience,
        fallbackFitProfile.targetAudience,
      ).slice(0, 8),
      targetLocations: toUniqueTextList(
        candidateFitProfile.targetLocations,
        fallbackFitProfile.targetLocations,
      ).slice(0, 12),
      seoGoals: toUniqueTextList(candidateFitProfile.seoGoals, fallbackFitProfile.seoGoals).slice(0, 12),
      platformRequirements: toUniqueTextList(
        candidateFitProfile.platformRequirements,
        fallbackFitProfile.platformRequirements,
      ).slice(0, 12),
      seniorityLevel:
        normalizeMatchingText(candidateFitProfile.seniorityLevel)
        || normalizeMatchingText(fallbackFitProfile.seniorityLevel)
        || null,
      experienceLevel:
        normalizeMatchingText(candidateFitProfile.experienceLevel)
        || normalizeMatchingText(fallbackFitProfile.experienceLevel)
        || null,
      availabilityExpectation:
        normalizeMatchingText(candidateFitProfile.availabilityExpectation)
        || normalizeMatchingText(fallbackFitProfile.availabilityExpectation)
        || null,
      communicationNeeds: toUniqueTextList(
        candidateFitProfile.communicationNeeds,
        fallbackFitProfile.communicationNeeds,
      ).slice(0, 10),
    },
    screening: {
      mustHaveQuestions: toUniqueTextList(
        candidateScreening.mustHaveQuestions,
        fallbackScreening.mustHaveQuestions,
      ).slice(0, 6),
      niceToHaveQuestions: toUniqueTextList(
        candidateScreening.niceToHaveQuestions,
        fallbackScreening.niceToHaveQuestions,
      ).slice(0, 6),
      exclusionSignals: toUniqueTextList(
        candidateScreening.exclusionSignals,
        fallbackScreening.exclusionSignals,
      ).slice(0, 6),
    },
  };
};

const normalizeProposalMatchInsightText = (value = "") =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";

const normalizeProposalMatchInsightList = (value, { max = 4 } = {}) =>
  toUniqueTextList(Array.isArray(value) ? value : [])
    .map((entry) => normalizeProposalMatchInsightText(entry))
    .filter(Boolean)
    .slice(0, max);

const normalizeProposalMatchInsightConfidence = (value = "") => {
  const normalized = String(value || "").trim().toLowerCase();
  return ["high", "medium", "low"].includes(normalized) ? normalized : "medium";
};

const clampProposalMatchInsightScore = (value) => {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return null;
  return Math.max(0, Math.min(100, Math.round(numericValue)));
};

const normalizeProposalMatchInsightCandidate = (value = {}) => {
  const source = asPlainObject(value);
  const freelancerId = normalizeProposalMatchInsightText(
    source.freelancerId || source.id || source.candidateId,
  );

  if (!freelancerId) {
    return null;
  }

  return {
    freelancerId,
    summary: normalizeProposalMatchInsightText(source.summary),
    highlights: normalizeProposalMatchInsightList(source.highlights, { max: 4 }),
    concerns: normalizeProposalMatchInsightList(source.concerns, { max: 3 }),
    confidence: normalizeProposalMatchInsightConfidence(source.confidence),
    semanticFitScore: clampProposalMatchInsightScore(
      source.semanticFitScore ?? source.fitScore ?? source.score,
    ),
  };
};

const normalizeProposalMatchInsightsPayload = (rawValue = null) => {
  const source = asPlainObject(rawValue);
  const candidateEntries = Array.isArray(source.candidates) ? source.candidates : [];

  return {
    overallSummary: normalizeProposalMatchInsightText(source.overallSummary),
    insights: candidateEntries
      .map((entry) => normalizeProposalMatchInsightCandidate(entry))
      .filter(Boolean),
  };
};

const buildProposalMatchInsightsSystemPrompt = () => `You analyze proposal-to-freelancer matches.

Rules:
- Do not change filtering or eligibility decisions.
- semanticFitScore may be used only to compare already-eligible shortlisted candidates.
- Use only the proposal and candidate evidence provided.
- Return strict JSON only.
- Keep summaries concise and specific.
- Highlights must explain why the freelancer fits the proposal.
- Concerns must mention only real evidence gaps or risks.
- semanticFitScore must be 0 to 100.
- confidence must be one of: high, medium, low.

Return JSON in this shape:
{
  "overallSummary": "string",
  "candidates": [
    {
      "freelancerId": "string",
      "summary": "string",
      "highlights": ["string"],
      "concerns": ["string"],
      "confidence": "high",
      "semanticFitScore": 0
    }
  ]
}`;

const buildProposalMatchInsightsUserPrompt = ({
  proposal = {},
  candidates = [],
} = {}) =>
  JSON.stringify(
    {
      task: "Explain and semantically score each shortlisted freelancer against the proposal without changing the existing eligibility logic.",
      proposal,
      candidates,
    },
    null,
    2,
  );

const buildFreelancerMatchingSystemPrompt = (servicePrompt = "") => `You create internal freelancer-matching JSON for a digital services agency.

Service-specific context:
${servicePrompt || "None"}

Use only proposal_context and chat_history as grounding context.
This output is hidden from the user and is used internally to help rank and shortlist the best freelancer for a project.
Preserve confirmed client inputs exactly, but if a useful matching field is missing, infer the best-fit professional recommendation from the proposal context, service type, scope, deliverables, timeline, and budget.
Never use placeholders such as "TBD", "Not specified", "Unknown", or "N/A".
Return strict JSON only.
Do not include markdown, code fences, commentary, or prose outside JSON.
Use this exact shape:
{
  "project": {
    "title": "",
    "serviceKey": "",
    "serviceType": "",
    "clientName": "",
    "businessName": "",
    "summary": "",
    "budgetSummary": "",
    "timeline": "",
    "engagementModel": "",
    "complexity": ""
  },
  "matchingQuery": {
    "category": "",
    "searchTerm": "",
    "techStack": [],
    "serviceSpecializations": [],
    "industriesOrNiches": [],
    "minBudget": null,
    "maxBudget": null
  },
  "fitProfile": {
    "requiredSkills": [],
    "preferredSkills": [],
    "deliverables": [],
    "primaryObjectives": [],
    "targetAudience": [],
    "targetLocations": [],
    "seoGoals": [],
    "platformRequirements": [],
    "seniorityLevel": "",
    "experienceLevel": "",
    "availabilityExpectation": "",
    "communicationNeeds": []
  },
  "screening": {
    "mustHaveQuestions": [],
    "niceToHaveQuestions": [],
    "exclusionSignals": []
  }
}

Quality rules:
- Keep arrays concise, specific, and deduplicated.
- Put technologies in techStack and requiredSkills, not inside long sentences.
- Use a strong internal searchTerm for marketplace/freelancer retrieval.
- minBudget and maxBudget must be numbers or null.
- Focus on signals that help identify the best-fit freelancer, not on writing sales copy.`;

const buildFreelancerMatchingUserPrompt = ({
  proposalContext = {},
  chatHistory = [],
} = {}) =>
  `proposal_context:\n${JSON.stringify(proposalContext, null, 2)}\n\nchat_history:\n${JSON.stringify(chatHistory, null, 2)}`;

export const generateProposalMarkdown = async (
  proposalContext = {},
  chatHistory = [],
  selectedServiceName = "",
  servicePrompt = "",
  proposalConfig = {}
) => {
  await ensureServicesCatalogLoaded();

  const apiKey = env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new AppError(
      "OpenRouter API key not configured. Set OPENROUTER_API_KEY in your deployment environment.",
      500
    );
  }

  const contextPayload =
    proposalContext && typeof proposalContext === "object"
      ? { ...proposalContext }
      : {};
  if (selectedServiceName && !contextPayload.serviceName) {
    contextPayload.serviceName = selectedServiceName;
  }

  if (!contextPayload.proposalStructure && proposalConfig?.proposalStructure) {
    contextPayload.proposalStructure = proposalConfig.proposalStructure;
  }

  if (!contextPayload.proposalPrompt && proposalConfig?.proposalPrompt) {
    contextPayload.proposalPrompt = proposalConfig.proposalPrompt;
  }

  const historyPayload = Array.isArray(chatHistory) ? chatHistory : [];
  const proposalConfiguration = resolveProposalConfiguration({
    proposalContext: contextPayload,
    selectedServiceName
  });

  const { data } = await requestOpenRouterCompletion({
    apiKey,
    featureKey: "proposal_writer",
    title: "Catalance AI Proposal Generator",
    messages: [
      {
        role: "system",
        content: buildServiceAwareProposalSystemPrompt({
          servicePrompt,
          proposalPrompt: proposalConfiguration.proposalPrompt,
          proposalFieldDefinitions: proposalConfiguration.fieldDefinitions
        })
      },
      {
        role: "user",
        content: buildProposalUserPrompt(contextPayload, historyPayload)
      }
    ],
    temperature: 0.4,
    maxTokens: 2200
  });

  const content = data.choices?.[0]?.message?.content || "";
  if (!content.trim()) {
    throw new AppError("AI API returned an empty response", 502);
  }

  let proposalMarkdown = content.trim();
  const completeness = analyzeProposalCompleteness({
    markdown: proposalMarkdown,
    proposalContext: contextPayload,
    selectedServiceName
  });

  // console.log("[DEBUG] Raw AI Proposal Markdown:\n", proposalMarkdown);
  // console.log("[DEBUG] Completeness Needs Repair:", completeness.needsRepair, "Missing:", completeness.missingFields);

  if (completeness.needsRepair) {
    try {
      const { data: repairedData } = await requestOpenRouterCompletion({
        apiKey,
        featureKey: "proposal_repair",
        title: "Catalance AI Proposal Repair",
        messages: [
          {
            role: "system",
            content: buildServiceAwareProposalRepairSystemPrompt({
              proposalPrompt: proposalConfiguration.proposalPrompt,
              proposalFieldDefinitions: proposalConfiguration.fieldDefinitions
            })
          },
          {
            role: "user",
            content: buildProposalRepairUserPrompt({
              proposalContext: contextPayload,
              chatHistory: historyPayload,
              draftProposal: proposalMarkdown,
              missingFields: completeness.missingFields
            })
          }
        ],
        temperature: 0.3,
        maxTokens: 2200
      });

      const repairedContent = repairedData?.choices?.[0]?.message?.content || "";
      if (repairedContent.trim()) {
        proposalMarkdown = repairedContent.trim();
      }
    } catch (error) {
      console.warn("[Proposal] Repair skipped:", error?.message || error);
    }
  }

  return normalizeProposalMarkdown({
    markdown: proposalMarkdown,
    proposalContext: contextPayload,
    chatHistory: historyPayload,
    selectedServiceName
  });
};

/** "Edit with AI" on a client's proposal (POST /api/ai/proposal-editor-chat). */
export const completeProposalEditorChat = async ({ messages, userId = null, projectId = null }) => {
  const apiKey = env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new AppError("The AI editor is not available right now.", 503);
  }
  const { data } = await requestOpenRouterCompletion({
    apiKey,
    featureKey: "proposal_editor_chat",
    userId,
    projectId,
    title: "Catalance AI Editor",
    messages,
    temperature: 0.2,
    maxTokens: 4000,
  });
  return data?.choices?.[0]?.message?.content || "";
};

export const generateProjectSopJson = async (projectContext = {}, currentSop = null, instructions = "") => {
  await ensureServicesCatalogLoaded();

  const contextPayload =
    projectContext && typeof projectContext === "object"
      ? { ...projectContext }
      : {};
  const fallbackSop = normalizeProjectSopJson(null, contextPayload);
  const apiKey = env.OPENROUTER_API_KEY?.trim();

  if (!apiKey) {
    return fallbackSop;
  }

  try {
    const serviceLabel = resolveProjectSopServiceLabel(contextPayload);
    const serviceDefinition =
      getServiceDefinition(contextPayload?.serviceType) ||
      getServiceDefinition(contextPayload?.serviceKey) ||
      getServiceDefinition(serviceLabel);
    const serviceHint = [
      serviceDefinition?.name ? `Service name: ${serviceDefinition.name}` : "",
      serviceDefinition?.description
        ? `Service description: ${truncateProjectSopPromptText(serviceDefinition.description, 400)}`
        : "",
      serviceDefinition?.aiPrompt
        ? `Service AI guidance: ${truncateProjectSopPromptText(serviceDefinition.aiPrompt, 500)}`
        : "",
    ]
      .filter(Boolean)
      .join("\n");
    const promptContext = buildProjectSopPromptContext(contextPayload);
    const fallbackTemplate = buildProjectSopFallbackTemplate(contextPayload);

    const { data } = await requestOpenRouterCompletion({
      apiKey,
      featureKey: "sop_writer",
      projectId: contextPayload.projectId || null,
      title: "Catalance Project SOP Generator",
      messages: [
        {
          role: "system",
          content: buildProjectSopSystemPrompt({
            serviceLabel,
            serviceHint,
          }),
        },
        {
          role: "user",
          content: buildProjectSopUserPrompt({
            promptContext,
            fallbackTemplate,
            currentSop,
            instructions,
          }),
        },
      ],
      temperature: 0.2,
      maxTokens: 1800,
    });

    const rawContent = data?.choices?.[0]?.message?.content || "";
    const parsed = parseJsonObjectFromRaw(rawContent);
    return normalizeProjectSopJson(parsed, contextPayload);
  } catch (error) {
    console.warn("[Project SOP] AI fallback used:", error?.message || error);
    return fallbackSop;
  }
};

export const generateFreelancerMatchingJson = async (
  proposalContext = {},
  chatHistory = [],
  selectedServiceName = "",
  servicePrompt = ""
) => {
  await ensureServicesCatalogLoaded();

  const contextPayload =
    proposalContext && typeof proposalContext === "object"
      ? { ...proposalContext }
      : {};
  if (selectedServiceName && !contextPayload.serviceType) {
    contextPayload.serviceType = selectedServiceName;
  }

  const historyPayload = Array.isArray(chatHistory) ? chatHistory : [];
  const fallback = buildProjectFreelancerMatchingSeed(contextPayload);
  if (!fallback) {
    return null;
  }

  const apiKey = env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    return normalizeFreelancerMatchingJson(null, fallback);
  }

  try {
    const { data } = await requestOpenRouterCompletion({
      apiKey,
      featureKey: "expert_matching",
      projectId: contextPayload.projectId || null,
      title: "Catalance Freelancer Matching Generator",
      messages: [
        { role: "system", content: buildFreelancerMatchingSystemPrompt(servicePrompt) },
        {
          role: "user",
          content: buildFreelancerMatchingUserPrompt({
            proposalContext: contextPayload,
            chatHistory: historyPayload,
          }),
        },
      ],
      temperature: 0.2,
      maxTokens: 1400,
    });

    const rawContent = data?.choices?.[0]?.message?.content || "";
    const parsed = parseJsonObjectFromRaw(rawContent);
    return normalizeFreelancerMatchingJson(parsed, fallback);
  } catch (error) {
    console.warn("[Proposal] Freelancer matching JSON fallback used:", error?.message || error);
    return normalizeFreelancerMatchingJson(null, fallback);
  }
};

export const generateProposalMatchInsights = async ({
  proposal = {},
  candidates = [],
  logTerminal = false,
} = {}) => {
  const normalizedCandidates = Array.isArray(candidates)
    ? candidates
      .filter((candidate) => normalizeProposalMatchInsightText(candidate?.freelancerId))
      .slice(0, 10)
    : [];

  if (normalizedCandidates.length === 0) {
    return {
      status: "skipped_no_candidates",
      overallSummary: "",
      insights: [],
      evaluatedCount: 0,
      usage: null,
      meta: {
        provider: "openrouter",
        model: null,
        durationMs: 0,
        attemptCount: 0,
        attempts: [],
      },
    };
  }

  const apiKey = env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    return {
      status: "skipped_missing_api_key",
      overallSummary: "",
      insights: [],
      evaluatedCount: normalizedCandidates.length,
      usage: null,
      meta: {
        provider: "openrouter",
        model: null,
        durationMs: 0,
        attemptCount: 0,
        attempts: [],
      },
    };
  }

  const normalizedProposal = asPlainObject(proposal);
  const userPrompt = buildProposalMatchInsightsUserPrompt({
    proposal: normalizedProposal,
    candidates: normalizedCandidates,
  });

  if (logTerminal) {
    console.info("[Proposal Match][Cata AI][Request]", {
      proposal: normalizedProposal,
      candidates: normalizedCandidates,
      prompt: userPrompt,
    });
  }

  const {
    data,
    model,
    durationMs,
    attemptCount,
    attempts,
  } = await requestOpenRouterCompletion({
    apiKey,
    featureKey: "match_insights",
    projectId: normalizedProposal.projectId || null,
    title: "Catalance Cata AI Proposal Match Insights",
    messages: [
      { role: "system", content: buildProposalMatchInsightsSystemPrompt() },
      { role: "user", content: userPrompt },
    ],
    temperature: 0.1,
    maxTokens: 1800,
  });

  const rawContent = data?.choices?.[0]?.message?.content || "";
  if (logTerminal) {
    console.info("[Proposal Match][Cata AI][Response][Raw]", rawContent);
  }

  const parsed = parseJsonObjectFromRaw(rawContent);
  const normalizedPayload = normalizeProposalMatchInsightsPayload(parsed);
  if (logTerminal) {
    console.info("[Proposal Match][Cata AI][Response][Parsed]", normalizedPayload);
  }

  return {
    status: normalizedPayload.insights.length > 0 ? "completed" : "invalid_response",
    overallSummary: normalizedPayload.overallSummary,
    insights: normalizedPayload.insights,
    evaluatedCount: normalizedCandidates.length,
    usage: data?.usage || null,
    meta: {
      provider: "openrouter",
      model,
      durationMs: roundDurationMs(durationMs),
      attemptCount,
      attempts,
    },
  };
};

export const chatWithAI = async (
  messages,
  conversationHistory = [],
  selectedServiceName = ""
) => {
  const chatStartedAt = getAiServiceNow();
  await ensureServicesCatalogLoaded();

  const apiKey = env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new AppError(
      "OpenRouter API key not configured. Set OPENROUTER_API_KEY in your deployment environment.",
      500
    );
  }

  const normalizedServiceName =
    typeof selectedServiceName === "string" ? selectedServiceName.trim() : "";
  const isInternalTask = isInternalAiTask(normalizedServiceName);
  const requestProfile = resolveChatRequestProfile(normalizedServiceName);
  const systemMessage = {
    role: "system",
    content: isInternalTask
      ? buildInternalSystemPrompt(normalizedServiceName)
      : buildSystemPrompt(normalizedServiceName)
  };

  const formattedHistory = Array.isArray(conversationHistory)
    ? conversationHistory
      .filter((msg) => msg && msg.content)
      .map((msg) => ({
        role: normalizeChatRole(msg.role),
        content: msg.content
      }))
    : [];

  const formattedMessages = Array.isArray(messages)
    ? messages.map((msg) => ({
      role: normalizeChatRole(msg.role),
      content: msg.content
    }))
    : [];

  if (!requestProfile.skipConversationGuards) {
    const inputGuardMessage = buildUserInputGuardMessage({
      conversationHistory: formattedHistory,
      messages: formattedMessages,
      selectedServiceName: normalizedServiceName
    });

    if (inputGuardMessage) {
      const normalized = normalizeBudgetPromptMessage(inputGuardMessage);
      return {
        success: true,
        message:
          normalized === BUDGET_CANONICAL_QUESTION
            ? normalized
            : applyDynamicEmphasis(normalized),
        usage: null,
        meta: {
          task: normalizedServiceName || "public_assistant",
          internalTask: isInternalTask,
          title: requestProfile.title,
          mode: "guard",
          durationMs: roundDurationMs(getAiServiceNow() - chatStartedAt),
        }
      };
    }

    const budgetOverride = buildBudgetOverrideMessage({
      conversationHistory: formattedHistory,
      messages: formattedMessages,
      selectedServiceName: normalizedServiceName
    });

    if (budgetOverride) {
      const normalized = normalizeBudgetPromptMessage(budgetOverride);
      return {
        success: true,
        message:
          normalized === BUDGET_CANONICAL_QUESTION
            ? normalized
            : applyDynamicEmphasis(normalized),
        usage: null,
        meta: {
          task: normalizedServiceName || "public_assistant",
          internalTask: isInternalTask,
          title: requestProfile.title,
          mode: "budget_override",
          durationMs: roundDurationMs(getAiServiceNow() - chatStartedAt),
        }
      };
    }
  }

  const {
    data,
    model,
    durationMs: providerDurationMs,
    attemptCount,
    attempts,
  } = await requestOpenRouterCompletion({
    apiKey,
    featureKey: chatFeatureKey({
      taskName: normalizedServiceName,
      requestPath: getCurrentRequest()?.originalUrl,
      userId: getCurrentRequest()?.user?.sub || getCurrentRequest()?.user?.id || getAiContext().userId,
    }),
    title: requestProfile.title,
    messages: [systemMessage, ...formattedHistory, ...formattedMessages],
    temperature: requestProfile.temperature,
    maxTokens: requestProfile.maxTokens
  });

  const content = data.choices?.[0]?.message?.content || "";
  const emojiFreeContent = stripEmojis(content);
  if (isInternalTask) {
    return {
      success: true,
      message: typeof emojiFreeContent === "string" ? emojiFreeContent.trim() : "",
      usage: data.usage || null,
      meta: {
        task: normalizedServiceName || "public_assistant",
        internalTask: true,
        title: requestProfile.title,
        mode: "completion",
        provider: "openrouter",
        model,
        temperature: requestProfile.temperature,
        maxTokens: requestProfile.maxTokens,
        providerDurationMs: roundDurationMs(providerDurationMs),
        durationMs: roundDurationMs(getAiServiceNow() - chatStartedAt),
        attemptCount,
        attempts,
      }
    };
  }
  const safeContent = sanitizeBudgetHallucination({
    assistantText: emojiFreeContent,
    conversationHistory: formattedHistory,
    messages: formattedMessages,
    selectedServiceName: normalizedServiceName
  });
  const normalizedSafeContent = normalizeBudgetPromptMessage(safeContent);

  return {
    success: true,
    message:
      normalizedSafeContent.trim() === BUDGET_CANONICAL_QUESTION
        ? BUDGET_CANONICAL_QUESTION
        : applyDynamicEmphasis(
          stripMarkdownHeadings(stripBlockedMarker(normalizedSafeContent))
        ),
    usage: data.usage || null,
    meta: {
      task: normalizedServiceName || "public_assistant",
      internalTask: false,
      title: requestProfile.title,
      mode: "completion",
      provider: "openrouter",
      model,
      temperature: requestProfile.temperature,
      maxTokens: requestProfile.maxTokens,
      providerDurationMs: roundDurationMs(providerDurationMs),
      durationMs: roundDurationMs(getAiServiceNow() - chatStartedAt),
      attemptCount,
      attempts,
    }
  };
};

export const getServiceInfo = async (serviceId) => {
  await ensureServicesCatalogLoaded();
  return findServiceCatalogEntry(servicesData.services, serviceId);
};

export const getServiceTools = async (serviceId) => {
  await ensureServicesCatalogLoaded();
  const service = findServiceCatalogEntry(servicesData.services, serviceId);
  return Array.isArray(service?.tools) ? service.tools : [];
};

export const getAllServices = async (options = {}) => {
  const includeInactive = options?.includeInactive === true;
  await ensureServicesCatalogLoaded();

  if (includeInactive) {
    return servicesData.services || [];
  }

  return (servicesData.services || []).filter(
    (s) => s.active === undefined || s.active === true
  );
};

/** Force the next getAllServices / chatWithAI call to re-read the DB. */
export const invalidateServicesCatalogCache = () => {
  servicesCatalogLastSyncAt = 0;
};

// Test-only helpers for deterministic budget flow regression coverage.
export const __testables = {
  buildBudgetOverrideMessage,
  buildUserInputGuardMessage,
  buildInternalSystemPrompt,
  convertBudgetAmount,
  isInternalAiTask,
  normalizeChatRole,
  parseFlexibleBudgetFromText,
  normalizeProposalMarkdown,
  normalizeProposalBudgetValue,
  normalizeProposalTimelineValue,
  normalizeNumericFieldValue,
  resolveChatRequestProfile,
  normalizeProjectSopJson,
  resolveProjectSopServiceLabel,
};

