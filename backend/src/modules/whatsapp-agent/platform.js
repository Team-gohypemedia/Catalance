// Adapter between the WhatsApp agent and the existing Catalance backend. Everything the agent does
// to real data goes through here, and wherever possible through the existing controllers/services
// (invoked in-process) so the website and WhatsApp follow identical rules.

import crypto from "crypto";
import jwt from "jsonwebtoken";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { invokeController } from "./invoke-controller.js";
import { digitsOnly, lastTenDigits, ADMIN_PAUSE_MS, PHONE_ONLY_EMAIL_DOMAIN } from "./config.js";
import { salesKeyFor } from "./pricing-answers.js";
import { looksLikeRealName } from "./sales/language.js";
import { resolveServicePaymentPlan } from "../projects/service-plan-lookup.js";
import { isProjectGstExempt, projectPlanForWords, withGstSnapshot } from "../projects/project-payment-plan.js"; // round 8 (B4): GST decision
import { cleanSoldTime } from "../projects/sold-time.js"; // round 5 (P4)
import { getServiceWordsStore } from "./service-words.js"; // round 6 (R4): "Words clients use"

export const FALLBACK_SERVICES = Object.freeze([
  { id: "website_uiux", name: "Web Development" },
  { id: "app_development", name: "App Development (Android / iOS / Cross-Platform)" },
  { id: "software_development", name: "Software Development (Web / SaaS / Custom Systems)" },
  { id: "ai_automation", name: "AI Automation" },
  { id: "whatsapp_chatbot", name: "WhatsApp Chatbot" },
  { id: "voice_agent", name: "Voice Agent" },
  { id: "branding", name: "Branding Kit" },
  { id: "creative_design", name: "Creative & Design" },
  { id: "seo", name: "SEO (Search Engine Optimisation)" },
  { id: "social_media_marketing_organic", name: "Social Media Marketing (Organic)" },
  { id: "paid_advertising_performance", name: "Paid Advertising" },
  { id: "lead_generation", name: "Lead Generation" },
  { id: "video_services", name: "Video Services" },
  { id: "writing_content", name: "Writing & Content" },
  { id: "crm_erp_integrated_solutions", name: "CRM & ERP Integrated Solutions" },
]);

const normalizeRole = (value) => String(value || "").trim().toUpperCase();

const toAgentUser = (user) =>
  user
    ? {
        id: user.id,
        fullName: user.fullName || "",
        email: user.email || "",
        role: normalizeRole(user.role),
        roles: Array.isArray(user.roles) ? user.roles.map(normalizeRole) : [],
        status: user.status,
        phone: user.phoneNumber || user.phone || "",
      }
    : null;

// Same ranking idea as user.service.js scorePhoneLoginCandidate: exact digits first, then the
// last-10-digit match; verified and recently updated accounts win ties.
const scoreCandidate = (candidateDigits, phoneDigits) => {
  if (!candidateDigits) return -1;
  const local = phoneDigits.slice(-10);
  if (candidateDigits === phoneDigits) return 400;
  if (candidateDigits === local) return 350;
  return candidateDigits.slice(-10) === local ? 300 : -1;
};

// Users type their number in any format ("+91 97000 00040", "097000-00040", "9700000040"), so
// match on digits only: a plain `contains` on the stored text misses numbers with spaces or dashes.
const PHONE_DIGITS_SQL_LIMIT = 20;

export const findUserIdsByPhoneDigits = async (local) => {
  const rows = await prisma.$queryRaw`
    SELECT "id" FROM "User"
    WHERE right(regexp_replace(coalesce("phoneNumber", ''), '[^0-9]', '', 'g'), 10) = ${local}
       OR right(regexp_replace(coalesce("phone", ''), '[^0-9]', '', 'g'), 10) = ${local}
    LIMIT ${PHONE_DIGITS_SQL_LIMIT}
  `;
  return (Array.isArray(rows) ? rows : []).map((row) => row.id).filter(Boolean);
};

export const findUserByPhone = async (phone) => {
  const phoneDigits = digitsOnly(phone);
  const local = lastTenDigits(phoneDigits);
  if (local.length < 10) return null;
  const ids = await findUserIdsByPhoneDigits(local);
  if (!ids.length) return null;
  const candidates = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, fullName: true, email: true, role: true, roles: true, status: true, phoneNumber: true, phone: true, isVerified: true, updatedAt: true },
    take: PHONE_DIGITS_SQL_LIMIT,
  });
  const ranked = candidates
    .map((candidate) => ({
      candidate,
      score: Math.max(
        scoreCandidate(digitsOnly(candidate.phoneNumber), phoneDigits),
        scoreCandidate(digitsOnly(candidate.phone), phoneDigits)
      ),
    }))
    .filter((entry) => entry.score >= 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(Boolean(b.candidate.isVerified)) - Number(Boolean(a.candidate.isVerified)) ||
        new Date(b.candidate.updatedAt).getTime() - new Date(a.candidate.updatedAt).getTime()
    );
  return toAgentUser(ranked[0]?.candidate || null);
};

export const getUser = async (userId) =>
  toAgentUser(
    await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, fullName: true, email: true, role: true, roles: true, status: true, phoneNumber: true, phone: true },
    })
  );

export const isEmailTaken = async (email) =>
  Boolean(await prisma.user.findUnique({ where: { email: String(email).toLowerCase().trim() }, select: { id: true } }));

/**
 * Creates the account the same way phone sign-up does (user.service.js createOrUpdatePhoneOnlyUser):
 * random password, CLIENT → ACTIVE, FREELANCER → PENDING_APPROVAL, onboardingComplete false.
 * The number is already proven by WhatsApp itself, so the account is marked verified (the website
 * marks it verified after the WhatsApp OTP for the same reason).
 */
export const createWhatsappUser = async ({ phone, fullName, email, role }) => {
  const { hashPassword } = await import("../users/password.utils.js");
  const normalizedPhone = digitsOnly(phone).replace(/^0+/, "");
  const normalizedRole = normalizeRole(role) === "FREELANCER" ? "FREELANCER" : "CLIENT";
  const syntheticEmail = `phone-${normalizedPhone}@${PHONE_ONLY_EMAIL_DOMAIN}`;
  const cleanEmail = email ? String(email).toLowerCase().trim() : "";
  const useRealEmail = cleanEmail && !(await isEmailTaken(cleanEmail));

  const existing = await prisma.user.findUnique({ where: { email: syntheticEmail } });
  if (existing) {
    const updated = await prisma.user.update({
      where: { id: existing.id },
      data: {
        fullName: fullName || existing.fullName,
        phoneNumber: normalizedPhone,
        phone: normalizedPhone,
        isVerified: true,
        ...(useRealEmail ? { email: cleanEmail } : {}),
        roles: Array.from(new Set([...(existing.roles || []).map(normalizeRole), normalizedRole])),
      },
    });
    return { user: toAgentUser(updated), usedEmail: useRealEmail ? cleanEmail : null };
  }

  const created = await prisma.user.create({
    data: {
      email: useRealEmail ? cleanEmail : syntheticEmail,
      fullName: String(fullName || "WhatsApp User").slice(0, 120),
      passwordHash: await hashPassword(crypto.randomBytes(24).toString("hex")),
      phoneNumber: normalizedPhone,
      phone: normalizedPhone,
      role: normalizedRole,
      roles: [normalizedRole],
      status: normalizedRole === "FREELANCER" ? "PENDING_APPROVAL" : "ACTIVE",
      onboardingComplete: false,
      isVerified: true,
    },
  });
  return { user: toAgentUser(created), usedEmail: useRealEmail ? cleanEmail : null };
};

/**
 * Puts the client's real email on a WhatsApp-made account (asked after their first proposal).
 * Only replaces the placeholder email; an email used by another account is refused.
 * → { ok: true, user } | { ok: false, reason: "taken" | "has_email" | "not_found" }
 */
export const setUserEmail = async ({ userId, email }) => {
  const cleanEmail = String(email || "").toLowerCase().trim();
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true } });
  if (!user) return { ok: false, reason: "not_found" };
  if (user.email === cleanEmail) return { ok: true, user: await getUser(userId) };
  if (user.email && !user.email.endsWith(`@${PHONE_ONLY_EMAIL_DOMAIN}`)) return { ok: false, reason: "has_email" };
  if (await isEmailTaken(cleanEmail)) return { ok: false, reason: "taken" };
  await prisma.user.update({ where: { id: userId }, data: { email: cleanEmail } });
  return { ok: true, user: await getUser(userId) };
};

/**
 * Adds a role to an existing account (a freelancer who starts hiring, a client who signs up as an
 * expert). Same rule as the website's phone sign-up for an existing user: the primary role stays, the
 * new one joins `roles`. A new expert waits for approval (status PENDING_APPROVAL, as on the website),
 * so they get no work until the team approves them; a suspended account stays suspended.
 */
export const addUserRole = async (userId, role) => {
  const normalizedRole = normalizeRole(role);
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, roles: true, status: true } });
  if (!user) return null;
  const roles = Array.isArray(user.roles) ? user.roles.map(normalizeRole) : [];
  if (normalizeRole(user.role) === normalizedRole || roles.includes(normalizedRole)) return getUser(userId);
  const data = { roles: Array.from(new Set([...roles, normalizeRole(user.role), normalizedRole].filter(Boolean))) };
  if (normalizedRole === "FREELANCER" && user.status !== "SUSPENDED") data.status = "PENDING_APPROVAL";
  const updated = await prisma.user.update({ where: { id: userId }, data });
  return toAgentUser(updated);
};

export const listServices = async () => {
  try {
    const { getAllServices } = await import("../../services/ai.service.js");
    const services = await getAllServices();
    const mapped = (services || [])
      .map((service) => ({
        id: String(service.id || service.key || "").trim(),
        name: String(service.name || "").trim(),
        description: String(service.description || "").replace(/\s+/g, " ").trim(),
      }))
      .filter((service) => service.id && service.name);
    // round 6 (R4): each service carries the team's "Words clients use" (Admin → Services) when saved.
    if (mapped.length) return await getServiceWordsStore().attach(mapped);
    return FALLBACK_SERVICES.slice();
  } catch {
    return FALLBACK_SERVICES.slice();
  }
};

/**
 * The service's admin-managed questionnaire and proposal settings (Admin → Service Questions /
 * Services), read from the same tables the website's guest chat uses. Null when the service has no
 * row (for example the file-based fallback catalog).
 */
export const getServiceFlow = async (serviceKey) => {
  const key = String(serviceKey || "").trim();
  if (!key) return null;
  const service = await prisma.service.findFirst({
    where: { OR: [{ slug: key }, { id: key }] },
    include: { questions: { orderBy: { order: "asc" } } },
  });
  if (!service) return null;
  return {
    id: service.slug,
    name: service.name,
    minBudget: service.minBudget || 0,
    aiPrompt: service.aiPrompt || "",
    aiGlossary: service.aiGlossary || "",
    proposalStructure: service.proposalStructure || "",
    proposalPrompt: service.proposalPrompt || "",
    questions: (service.questions || []).map((question) => ({
      slug: question.slug,
      text: question.text,
      type: question.type,
      options: question.options,
      required: question.required,
      logic: question.logic,
      nextQuestionSlug: question.nextQuestionSlug,
      subtitle: question.subtitle,
    })),
  };
};

/** Budget in INR from an answer, with the website's parser ("₹25k to ₹1L" → 25000, "1.5 lakh" → 150000). */
export const parseBudget = async (text) => {
  try {
    const { parseFlexibleBudgetFromText } = await import("../../services/ai.service.js");
    const parsed = parseFlexibleBudgetFromText(String(text || ""));
    const currency = String(parsed?.currency || "INR").toUpperCase();
    return parsed?.amount && currency === "INR" ? Math.round(Number(parsed.amount)) : null;
  } catch {
    return null;
  }
};

const withTimeout = (promise, ms, label) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)),
  ]);

const questionAnswerEntries = (draft = {}) =>
  Object.entries(draft.flow?.answers || {}).map(([slug, entry]) => ({
    slug,
    question: String(entry?.q || slug),
    answer: entry?.a === null || entry?.a === undefined ? null : String(entry.a),
  }));

export const buildFallbackProposalMarkdown = (draft = {}, clientName = "") => {
  const features = (draft.features || []).map((feature) => `- ${feature}`).join("\n");
  const answered = questionAnswerEntries(draft).filter((entry) => entry.answer);
  return [
    `# ${draft.title || "Project Proposal"}`,
    "",
    `**Client Name:** ${clientName || "Client"}`,
    draft.businessName ? `**Business Name:** ${draft.businessName}` : null,
    `**Service Type:** ${draft.serviceName || draft.serviceKey || "Not specified"}`,
    "",
    "## Project Overview",
    draft.seed || draft.description || "",
    answered.length ? "" : null,
    answered.length ? "## Requirements" : null,
    answered.length ? answered.map((entry) => `- **${entry.question}** ${entry.answer}`).join("\n") : null,
    "",
    "## Features / Deliverables Included",
    features || "- To be finalised with the freelancer",
    "",
    "## Budget",
    draft.budget ? `INR ${Number(draft.budget).toLocaleString("en-IN")}` : "To be discussed",
    "",
    "## Timeline",
    draft.timeline || "To be discussed",
  ]
    .filter((line) => line !== null)
    .join("\n");
};

/** Same instruction text the website's guest chat passes to the proposal writer (aiPrompt + glossary). */
const buildServiceInstructions = (service) =>
  [String(service?.aiPrompt || "").trim(), service?.aiGlossary ? `AI Glossary / Meaning Map:\n${String(service.aiGlossary).trim()}` : ""]
    .filter(Boolean)
    .join("\n\n");

/**
 * Reuses the website's AI proposal writer with the same inputs as the guest chat (questionnaire
 * answers, service instructions, admin proposal template). Falls back to a structured template on
 * error/timeout so the client always gets a proposal.
 */
export const generateProposalMarkdown = async ({ draft, clientName: rawClientName, chatHistory = [], service = null }) => {
  // A WhatsApp profile name ("WhatsApp User", "Shop 24x7", emojis) is never written as the Client Name.
  const clientName = looksLikeRealName(rawClientName) && !/^whatsapp\s+user$/i.test(String(rawClientName).trim()) ? rawClientName : "";
  const proposalContext = buildProposalContext(draft, clientName);
  try {
    const { generateProposalMarkdown: generate } = await import("../../services/ai.service.js");
    const markdown = await withTimeout(
      generate(proposalContext, chatHistory, service?.name || draft.serviceName || "", buildServiceInstructions(service), {
        proposalStructure: service?.proposalStructure || "",
        proposalPrompt: service?.proposalPrompt || "",
      }),
      Number(process.env.WHATSAPP_AI_AGENT_PROPOSAL_TIMEOUT_MS) || 35000,
      "Proposal generation"
    );
    const text = typeof markdown === "string" ? markdown : markdown?.markdown || markdown?.content || "";
    if (text.trim()) return { markdown: text.trim(), aiGenerated: true };
  } catch (error) {
    console.warn("[WhatsApp Agent] Using template proposal:", error?.message || error);
  }
  return { markdown: buildFallbackProposalMarkdown(draft, clientName), aiGenerated: false };
};

/** proposalContext in the shape the website's guest chat builds (guest.controller.js), plus WhatsApp extras. */
export const buildProposalContext = (draft = {}, clientName = "") => {
  const entries = questionAnswerEntries(draft);
  const byQuestionText = {};
  const bySlug = {};
  for (const entry of entries) {
    if (!entry.answer) continue;
    byQuestionText[entry.question] = entry.answer;
    bySlug[entry.slug] = entry.answer;
  }
  const questionnaireAnswers = entries.length
    ? byQuestionText
    : {
        "Service Type": draft.serviceName || draft.serviceKey || "",
        "Project Description": draft.description || "",
        "Key Features": (draft.features || []).join(", "),
        Budget: draft.budget ? `INR ${draft.budget}` : "",
        Timeline: draft.timeline || "",
      };
  return {
    source: "whatsapp_agent",
    serviceId: draft.serviceKey || undefined,
    serviceName: draft.serviceName || undefined,
    selectedServiceIds: draft.serviceKey ? [draft.serviceKey] : [],
    clientName: clientName || undefined,
    businessName: draft.businessName || undefined,
    budget: draft.budget ? String(draft.budget) : undefined,
    timeline: draft.timeline || undefined,
    // Round 5 (P4): the price row's time sold (projects/sold-time.js), kept as proposalJson.contextSnapshot.soldTime.
    soldTime: cleanSoldTime(draft.soldTime) || undefined,
    projectSummary: draft.seed || undefined,
    questionnaireAnswers,
    ...(entries.length
      ? {
          questionnaireAnswersBySlug: bySlug,
          serviceQuestionAnswers: entries.map((entry) => ({ slug: entry.slug, question: entry.question, answer: entry.answer })),
          capturedFields: Object.entries(byQuestionText).map(([question, answer]) => ({ question, answer })),
        }
      : {}),
  };
};

const summarize = (draft) => {
  const text = String(draft.description || "").trim();
  return text.length >= 4 ? text : `${draft.title || "Project"}: ${draft.serviceName || "new project"}`;
};

/**
 * Same payload shape the website's DraftedProposals / ClientProposalDataContext sends to POST /projects.
 * `status` is optional ("OPEN" as before); the WhatsApp sales flow saves its proposals as "DRAFT".
 */
export const buildProjectPayload = ({ draft, markdown, clientName, status = "OPEN" }) => {
  const payload = {
    title: String(draft.title || `${draft.serviceName || "New"} project`).slice(0, 160),
    description: summarize(draft),
    proposalContent: markdown,
    // Never an invented timeline: a service that needs none (Bot Control → Questions) says so.
    timeline: draft.timeline || "To be discussed",
    serviceKey: draft.serviceKey || undefined,
    serviceType: draft.serviceName || undefined,
    status: status || "OPEN",
    proposalContext: buildProposalContext(draft, clientName),
  };
  if (Number(draft.budget) > 0) payload.budget = Math.round(Number(draft.budget));
  if (draft.businessName) payload.businessName = draft.businessName;
  if (clientName) payload.clientName = clientName;
  if (Array.isArray(draft.features) && draft.features.length) payload.featuresDeliverables = draft.features.slice(0, 20);
  return payload;
};

export const createProjectFromDraft = async ({ user, draft, markdown, status = "OPEN" }) => {
  const [{ createProject }, { createProjectSchema }] = await Promise.all([
    import("../../controllers/project.controller.js"),
    import("../projects/project.schema.js"),
  ]);
  const body = buildProjectPayload({ draft, markdown, clientName: user.fullName, status });
  const { body: response } = await invokeController(createProject, {
    user: { id: user.id, role: user.role, email: user.email },
    body,
    schema: createProjectSchema,
  });
  const project = response?.data?.project;
  if (!project?.id) throw new Error("Project was not created");
  // createProject copies the service's payment plan onto the project (Project.paymentPlan).
  return project;
};

// ---------------------------------------------------------------- payment plans ({plan})
// The service's payment plan (Admin → Services → Payment plan) through projects/service-plan-lookup.js,
// and a project's own copy through projects/project-payment-plan.js. Never throw: the bot then says
// the default plan.

/** The service's payment plan ({ parts }; the default one when none is saved), or null on a failure. */
export const getServicePaymentPlan = async ({ serviceKey = null, serviceName = null } = {}) => {
  try {
    const key = String(serviceKey || "").trim() || null;
    return (
      (await resolveServicePaymentPlan({
        prisma,
        serviceSlug: key,
        serviceName: String(serviceName || "").trim() || null,
        salesKey: salesKeyFor(key) || null,
      })) || null
    );
  } catch {
    return null;
  }
};

/** The plan a project is billed by ({ parts }): its copy, or the V1 plan for an older project; null on a failure. Never throws. */
export const getProjectPaymentPlan = async (projectId) => {
  if (!projectId) return null;
  try {
    const row = await prisma.project.findUnique({ where: { id: String(projectId) }, select: { paymentPlan: true, paymentPlanVersion: true } });
    return row ? projectPlanForWords(row) : null;
  } catch {
    return null;
  }
};

export const updateProjectFromDraft = async ({ user, projectId, draft, markdown }) => {
  const { updateProject } = await import("../../controllers/project.controller.js");
  const payload = buildProjectPayload({ draft, markdown, clientName: user.fullName });
  delete payload.status;
  const { body: response } = await invokeController(updateProject, {
    user: { id: user.id, role: user.role, email: user.email },
    params: { id: projectId },
    body: payload,
  });
  return response?.data?.project || response?.data || { id: projectId };
};

// round 8 (B4): a WhatsApp 20% in these states means money was taken: the project's GST never changes then.
const PREPAYMENT_MONEY_STATUSES = Object.freeze(["PAID", "APPLIED", "MISMATCH", "REFUND_PENDING", "REFUNDED"]);

/**
 * round 8 (B4): the GST decision of a new project, kept on its plan copy (Project.paymentPlan.gst,
 * src/shared/lib/project-gst.js): exempt = a client outside India while "No GST for clients outside India"
 * is on (export of services). Only while nothing is paid: the client's own DRAFT / OPEN project, spent 0,
 * no expert hired, no WhatsApp 20% taken. Every payment of the project then follows it (the first link,
 * installments, AI PM links). → { id, exempt } or null. Never throws.
 */
export const setProjectGstDecision = async ({ user, projectId, exempt = false, reason = "export" }) => {
  try {
    if (!user?.id || !projectId) return null;
    const id = String(projectId);
    const row = await prisma.project.findFirst({
      where: { id, ownerId: user.id, spent: 0, status: { in: ["DRAFT", "OPEN"] } },
      select: { id: true, paymentPlan: true, proposals: { where: { status: "ACCEPTED" }, select: { id: true } } },
    });
    if (!row || (Array.isArray(row.proposals) && row.proposals.length)) return null;
    const plan = row.paymentPlan;
    if (!plan || typeof plan !== "object" || Array.isArray(plan)) return null;
    const current = isProjectGstExempt({ paymentPlan: plan });
    if (current === Boolean(exempt)) return { id, exempt: current };
    if (typeof prisma.whatsAppPrepayment?.count === "function") {
      const paid = await prisma.whatsAppPrepayment.count({ where: { projectId: id, status: { in: [...PREPAYMENT_MONEY_STATUSES] } } });
      if (paid) return null;
    }
    const next = withGstSnapshot(plan, exempt ? { exempt: true, reason, at: new Date() } : null);
    const result = await prisma.project.updateMany({ where: { id, ownerId: user.id, spent: 0 }, data: { paymentPlan: next } });
    return result?.count ? { id, exempt: Boolean(exempt) } : null;
  } catch (error) {
    console.warn("[WhatsApp Agent] GST decision not saved:", error?.message || error);
    return null;
  }
};

/**
 * The price of the option the client picked on WhatsApp's proposal card becomes the budget of their
 * own project, only while nothing is paid (DRAFT or OPEN, spent 0). → { id, budget } or null.
 */
export const setProjectBudget = async ({ user, projectId, amount }) => {
  const budget = Math.round(Number(amount));
  if (!user?.id || !projectId || !(budget > 0)) return null;
  const result = await prisma.project.updateMany({
    where: { id: String(projectId), ownerId: user.id, status: { in: ["DRAFT", "OPEN"] }, spent: 0 },
    data: { budget },
  });
  return result?.count ? { id: String(projectId), budget } : null;
};

const pickNumber = (...values) => {
  for (const value of values) {
    const number = Number(value);
    if (Number.isFinite(number) && number > 0) return number;
  }
  return null;
};

const pickList = (...values) => {
  for (const value of values) {
    if (Array.isArray(value) && value.length) {
      return value.map((item) => (typeof item === "string" ? item : item?.name || item?.label || "")).filter(Boolean);
    }
    if (typeof value === "string" && value.trim()) return value.split(/[,|]/).map((item) => item.trim()).filter(Boolean);
  }
  return [];
};

/** Compact, WhatsApp-sized view of a matching result. */
export const toFreelancerCard = (result = {}) => {
  const details = result.profileDetails || result.freelancerProfile?.profileDetails || {};
  return {
    id: String(result.freelancerId || result.id || ""),
    name: String(result.name || result.fullName || "Freelancer").trim(),
    title: String(result.title || result.jobTitle || details.jobTitle || details.headline || "").trim(),
    score: pickNumber(result.matchPercent, result.matchScore, result.score),
    skills: pickList(result.matchedSkills, result.skills, details.skills).slice(0, 6),
    rating: pickNumber(result.rating, result.averageRating, details.rating),
    experience: String(result.experience || result.yearsOfExperience || details.experience || details.yearsOfExperience || "").trim(),
    rate: pickNumber(result.hourlyRate, details.hourlyRate, result.startingPrice, details.startingPrice),
    profileRole: result.profileRole || null,
    bio: String(result.bio || "").replace(/\s+/g, " ").trim().slice(0, 240),
    reason: Array.isArray(result.matchReasons) ? String(result.matchReasons[0] || "") : "",
  };
};

export const matchFreelancers = async ({ projectId, limit = 10 }) => {
  const { matchFreelancersForProposal } = await import("../../services/proposal-matching.service.js");
  const result = await matchFreelancersForProposal(projectId, { limit });
  return (result?.results || []).map(toFreelancerCard).filter((card) => card.id).slice(0, limit);
};

export const findFreelancerMarketplaceId = async (freelancerId) => {
  const row = await prisma.marketplace
    .findFirst({ where: { freelancerId }, orderBy: [{ isFeatured: "desc" }, { updatedAt: "desc" }], select: { id: true } })
    .catch(() => null);
  return row?.id || null;
};

export const getProject = (projectId) =>
  prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true, title: true, description: true, budget: true, timeline: true, status: true, ownerId: true,
      serviceType: true, serviceKey: true, proposalContent: true,
      owner: { select: { id: true, fullName: true, phoneNumber: true, phone: true } },
    },
  });

/**
 * Client → freelancer invite with the same service as the website's "Find Freelancers" (and Get
 * Quotes): quote pricing, at most 5 open invites, no duplicates, under a per-project lock.
 */
export const sendProposalToFreelancer = async ({ user, projectId, freelancerId }) => {
  const { sendProjectToSelectedFreelancers } = await import("../../services/proposal-auto-send.service.js");
  const project = await getProject(projectId);
  if (!project) {
    const error = new Error("Project not found");
    error.statusCode = 404;
    throw error;
  }
  const result = await sendProjectToSelectedFreelancers({ projectId, ownerId: user.id, freelancerIds: [freelancerId] });
  const sent = (result.sentProposals || []).find((entry) => String(entry.freelancerId) === String(freelancerId));
  if (!sent) {
    const error = new Error(
      result.alreadyHired
        ? "You already hired a freelancer for this project."
        : result.limitReached
          ? "This proposal is already with 5 freelancers, the most at one time. Wait for their replies, or ask our team for help."
          : "This freelancer already has your proposal, or can't take new work right now."
    );
    error.statusCode = 409;
    throw error;
  }
  return { proposal: { id: sent.id, freelancerId: sent.freelancerId, status: "PENDING" }, project };
};

/** Freelancer accept/decline through the existing updateProposalStatus controller. */
export const updateProposalStatusAs = async ({ user, proposalId, status, rejectionReasonKey, rejectionReason }) => {
  const { updateProposalStatus } = await import("../../controllers/proposal.controller.js");
  const { body: response } = await invokeController(updateProposalStatus, {
    user: { id: user.id, role: user.role, email: user.email },
    params: { id: proposalId },
    body: { status, rejectionReasonKey, rejectionReason },
  });
  return response?.data || null;
};

export const getProposalDetails = (proposalId) =>
  prisma.proposal.findUnique({
    where: { id: proposalId },
    select: {
      id: true, status: true, amount: true, coverLetter: true, freelancerId: true, projectId: true, createdAt: true,
      freelancer: { select: { id: true, fullName: true, phoneNumber: true, phone: true } },
      project: {
        select: {
          id: true, title: true, description: true, budget: true, timeline: true, serviceType: true, status: true, ownerId: true,
          owner: { select: { id: true, fullName: true, phoneNumber: true, phone: true } },
        },
      },
    },
  });

export const listClientProjects = (userId) =>
  prisma.project.findMany({
    where: { ownerId: userId, deletedAt: null }, // round 4 (D): deleted projects are hidden
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { id: true, title: true, status: true, budget: true, createdAt: true, _count: { select: { proposals: true } } },
  });

export const listProjectProposals = ({ userId, projectId }) =>
  prisma.proposal.findMany({
    where: { projectId, project: { ownerId: userId } },
    orderBy: { updatedAt: "desc" },
    take: 15,
    select: { id: true, status: true, amount: true, freelancer: { select: { id: true, fullName: true } } },
  });

export const listFreelancerProposals = async (userId) => {
  const query = (statuses) =>
    prisma.proposal.findMany({
      where: { freelancerId: userId, status: { in: statuses } },
      orderBy: { updatedAt: "desc" },
      take: 10,
      select: { id: true, status: true, amount: true, project: { select: { id: true, title: true, owner: { select: { fullName: true } } } } },
    });
  try {
    return await query(["PENDING", "QUOTED", "ACCEPTED"]);
  } catch (error) {
    // A database without the add_proposal_quoted_status migration rejects the QUOTED value.
    if (!/QUOTED|ProposalStatus/i.test(String(error?.message || ""))) throw error;
    return query(["PENDING", "ACCEPTED"]);
  }
};

/**
 * Same pause rule as the existing bot: an admin reply in the last 10 minutes (or `pauseMs`, set in
 * Admin → WhatsApp Bot Control → Settings) silences automation.
 */
export const hasRecentAdminReply = async (phone, now = Date.now(), pauseMs = ADMIN_PAUSE_MS) => {
  const last = await prisma.whatsAppMessage
    .findFirst({
      where: { OR: [{ fromPhone: phone }, { toPhone: phone }], direction: "OUTBOUND", status: "ADMIN_SENT" },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    })
    .catch(() => null);
  const window = Number(pauseMs) > 0 ? Number(pauseMs) : ADMIN_PAUSE_MS;
  return Boolean(last && now - new Date(last.createdAt).getTime() < window);
};

export const notifyAdminsOfHandoff = async ({ phone, name, note }) => {
  const { sendNotificationToUser } = await import("../../lib/notification-util.js");
  const admins = await prisma.user
    .findMany({ where: { role: "ADMIN", status: "ACTIVE" }, select: { id: true }, take: 5 })
    .catch(() => []);
  await Promise.all(
    admins.map((admin) =>
      sendNotificationToUser(
        admin.id,
        {
          audience: "admin",
          type: "system",
          title: "WhatsApp user needs help",
          message: `${name || "A user"} (+${phone}) asked for a person on WhatsApp.${note ? ` Note: ${note}` : ""}`,
          data: { phone },
        },
        false
      ).catch(() => null)
    )
  );
  return admins.length;
};

export const notifyUserInApp = async (userId, notification) => {
  const { sendNotificationToUser } = await import("../../lib/notification-util.js");
  return sendNotificationToUser(userId, notification).catch(() => false);
};

// ---- website session (magic link exchange) ------------------------------------------------

/** Same claims/secret/expiry as user.service.js issueAccessToken. */
export const issueAccessToken = (user, activeRole) =>
  jwt.sign(
    { sub: user.id, role: normalizeRole(activeRole) || normalizeRole(user.role), email: user.email },
    env.JWT_SECRET,
    { expiresIn: env.JWT_EXPIRES_IN }
  );

export const getSessionUser = async (userId) => {
  const { getUserById } = await import("../users/user.service.js");
  return getUserById(userId); // sanitized, same shape the login endpoints return
};

export const getJwtSecret = () => env.JWT_SECRET;
