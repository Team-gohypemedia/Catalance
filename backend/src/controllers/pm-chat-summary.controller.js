// GET /api/pm/projects/:id/chat-summary → { data: { lines: [string, string], source: "AI" | "FACTS", generatedAt } }
// The two lines at the top of a project chat (modules/projects/chat-summary.js). Only the project's PM or an
// active ADMIN may read it; it lives under /pm and is never sent to the client or the expert.

import { asyncHandler } from "../utils/async-handler.js";
import { AppError } from "../utils/app-error.js";
import { prisma } from "../lib/prisma.js";
import {
  SUMMARY_MESSAGE_COUNT,
  createChatSummaryService,
  summaryMessageText,
} from "../modules/projects/chat-summary.js";
import { labelProjectMessages, projectExpertIds } from "../modules/projects/chat-sender-labels.js";

const upper = (value) => String(value || "").trim().toUpperCase();

const isActiveAdmin = (user) =>
  upper(user?.status) === "ACTIVE" &&
  [user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])].map(upper).includes("ADMIN");

/** The project's facts from project-health.js (loaded on first use). null when it has no row for the project. */
const loadFactsFromHealth = async (db, projectId, now) => {
  let health;
  try {
    health = await import("../modules/projects/project-health.js");
  } catch (error) {
    if (error?.code === "ERR_MODULE_NOT_FOUND") throw new AppError("The chat summary is not available yet.", 503);
    throw error;
  }
  const rows = await health.loadProjectHealth(db, { projectIds: [projectId], all: true }, { now });
  const list = Array.isArray(rows) ? rows : [];
  return list.find((row) => String(row?.project?.id ?? "") === String(projectId)) || (list.length === 1 ? list[0] : null);
};

/**
 * The last messages of the project chat, oldest first, with who wrote them. Read only: the project chat
 * (CHAT:<projectId>:…, project:<projectId>), else the legacy client↔expert chat. Deleted messages are left out.
 */
const loadChatMessages = async (db, project) => {
  const projectId = String(project?.id || "");
  if (!projectId) return [];
  let conversations = await db.chatConversation.findMany({
    where: { OR: [{ service: { startsWith: `CHAT:${projectId}:` } }, { service: `project:${projectId}` }] },
    select: { id: true },
  });
  if (!conversations.length && project.ownerId) {
    const keys = projectExpertIds(project).map((expertId) => `CHAT:${project.ownerId}:${expertId}`);
    if (keys.length) {
      conversations = await db.chatConversation.findMany({ where: { service: { in: keys } }, select: { id: true } });
    }
  }
  if (!conversations.length) return [];

  const rows = await db.chatMessage.findMany({
    where: { conversationId: { in: conversations.map((conversation) => conversation.id) }, deleted: false },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: SUMMARY_MESSAGE_COUNT,
    select: { id: true, senderId: true, senderName: true, senderRole: true, content: true, attachment: true, createdAt: true },
  });
  const oldestFirst = [...rows].reverse();
  const senders = await labelProjectMessages(db, { project, messages: oldestFirst });
  return oldestFirst.map((message, index) => ({
    id: message.id,
    createdAt: message.createdAt,
    senderKind: senders[index].senderKind,
    senderLabel: senders[index].senderLabel,
    text:
      summaryMessageText(message.content) ||
      (message.attachment?.name ? `(sent a file: ${String(message.attachment.name).slice(0, 80)})` : "(sent a file)"),
  }));
};

/** The AI PM's model client: the same OpenRouter client and Rules model as ai-pm/index.js. null without a key. */
let llmPromise = null;
const loadAiPmLlm = () => {
  if (!llmPromise) {
    llmPromise = (async () => {
      const [{ createLlmClient }, { withLiveModel }, { getLiveAiPmBrain }, { resolveAiPmSettings }] = await Promise.all([
        import("../modules/whatsapp-agent/llm.js"),
        import("../modules/ai-pm/model-picker.js"),
        import("../modules/ai-pm/brain/store.js"),
        import("../modules/ai-pm/brain/settings.js"),
      ]);
      const client = createLlmClient({ logger: console, featureKey: "pm_summary" });
      if (!client) return null;
      return withLiveModel(client, async () => resolveAiPmSettings((await getLiveAiPmBrain())?.settings)?.aiModel);
    })().catch((error) => {
      console.warn("[PM chat summary] AI client not available:", error?.message || "error");
      return null;
    });
  }
  return llmPromise;
};

// Test seam: node:test swaps these for fakes. The app always uses the real ones.
const REAL_DEPS = Object.freeze({
  prisma,
  loadFacts: (db, projectId, now) => loadFactsFromHealth(db, projectId, now),
  getLlm: loadAiPmLlm,
  now: () => new Date(),
});
let deps = REAL_DEPS;
let service = null;
export const __setChatSummaryDepsForTests = (overrides = {}) => {
  deps = { ...REAL_DEPS, ...overrides };
  service = null;
};
export const __resetChatSummaryDepsForTests = () => {
  deps = REAL_DEPS;
  service = null;
};

// One service per process: it holds the cache (a new message or 6 hours makes a new AI sentence).
const getService = () => {
  if (!service) {
    service = createChatSummaryService({
      loadFacts: (projectId) => deps.loadFacts(deps.prisma, projectId, deps.now()),
      loadMessages: (projectId, context) => loadChatMessages(deps.prisma, context?.project),
      getLlm: () => deps.getLlm(),
      now: () => deps.now(),
    });
  }
  return service;
};

export const getPmChatSummary = asyncHandler(async (req, res) => {
  const userId = req.user?.id || req.user?.sub || null;
  if (!userId) throw new AppError("Authentication required", 401);
  const projectId = String(req.params?.id || "").trim();
  if (!projectId) throw new AppError("Project not found.", 404);

  const db = deps.prisma;
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      title: true,
      ownerId: true,
      managerId: true,
      proposals: {
        where: { status: { in: ["ACCEPTED", "REPLACED"] } },
        select: { freelancerId: true, status: true },
        orderBy: { createdAt: "desc" },
      },
    },
  });
  if (!project) throw new AppError("Project not found.", 404);

  if (String(project.managerId || "") !== String(userId)) {
    const user = await db.user.findUnique({ where: { id: String(userId) }, select: { role: true, roles: true, status: true } });
    if (!isActiveAdmin(user)) {
      throw new AppError("Only this project's manager or an admin can read its chat summary.", 403);
    }
  }

  const summary = await getService().getSummary(projectId, { project });
  if (!summary) throw new AppError("The chat summary is not available for this project yet.", 503);
  res.json({ data: summary });
});
