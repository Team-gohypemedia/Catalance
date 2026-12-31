// Real wiring of the AI project manager (CONTRACTS.md section D). Everything here is the production
// dependency graph; tests build the engine with fakes through createAiPmEngine instead.

import { prisma } from "../../lib/prisma.js";
import { sendEmail } from "../../lib/email-service.js";
import { sendWhatsappNotification } from "../../lib/whatsapp.js";
import { getIo, sendSocketNotification } from "../../lib/socket-manager.js";
import { createLlmClient } from "../whatsapp-agent/llm.js";
import { createWhatsappSender } from "../whatsapp-agent/whatsapp-sender.js";

import * as sopModule from "./sop-library.js";
import * as planModule from "./plan-builder.js";
import { createChatReader } from "./chat-reader.js";
import { createVerifier } from "./verifier.js";
import { createComposer } from "./composer.js";
import { createMessenger } from "./messenger.js";
import { createAiPmEngine } from "./engine.js";
import { isAiPmEnabled } from "./constants.js";
import { getLiveAiPmBrain } from "./brain/store.js";
// WS-A: alerts and operations (live Rules for the messenger, test projects, ops checks, model picker).
import { resolveAiPmSettings } from "./brain/settings.js";
import { isTestProject, listTestProjectIds } from "./test-projects.js";
import { createAiPmOps, withOps } from "./ops-alerts.js";
import { withLiveModel } from "./model-picker.js";
import { getPriceTable, getRealInstallmentLinkService, getReviewsUrl } from "./payments/real-service.js"; // WS-D (round 5 P5: getPriceTable)
import { registerAiPmPaymentHook } from "./payments/payment-hook.js"; // WS-D
import { resolveFrontendUrl } from "../whatsapp-agent/config.js";
import { expertOfferInteractive } from "./expert-replacement.js"; // round 5 (P3)

export { isAiPmEnabled };
export { createAiPmEngine };

let instance = null;

// The 24-hour customer-service window, with a margin so a message is never sent just as it closes.
const WHATSAPP_WINDOW_MS = 23.5 * 60 * 60 * 1000;

// WS-A: the published Rules with defaults filled in (the store caches 30 s). Never throws.
const liveRules = async () => {
  try {
    return resolveAiPmSettings((await getLiveAiPmBrain())?.settings);
  } catch {
    return resolveAiPmSettings(null);
  }
};

const buildDeps = () => {
  const logger = console;
  const now = () => new Date();
  // WS-A: the AI writing model picked in AI PM Control → Rules (published); "" = the server default.
  const llm = withLiveModel(createLlmClient({ logger, featureKey: "ai_pm" }), async () => (await liveRules()).aiModel);
  const whatsappDryRun = String(process.env.AI_PM_WHATSAPP_DRY_RUN || "").trim().toLowerCase() === "true";
  const waSender = createWhatsappSender({
    prisma,
    dryRun: whatsappDryRun,
    logger,
  });

  // In-app only (bell + socket). sendNotificationToUser would also email/WhatsApp the person, which
  // would duplicate the messenger's own deliveries.
  const notifyUser = async (userId, { type = "ai_pm", title = "Catalance", message = "", data = {} } = {}) => {
    if (!userId) return null;
    try {
      // A project manager's own words while the AI may not write (taken over, paused): the person also
      // gets them on WhatsApp and email, like any message a manager types in the project chat.
      if (data?.fromPerson) {
        const { sendNotificationToUser } = await import("../../lib/notification-util.js");
        await sendNotificationToUser(userId, { type, title, message, data });
        return null;
      }
      const row = await prisma.notification.create({
        data: { userId, type, title: String(title).slice(0, 300), message: String(message || ""), data: { ...(data || {}), inAppOnly: true } },
      });
      sendSocketNotification(userId, { id: row.id, type, title: row.title, message: row.message, data: row.data, read: false });
      return row;
    } catch (error) {
      logger.warn?.("[AI PM] in-app notification failed:", error?.message || error);
      return null;
    }
  };

  const emitChat = async (conversationId, serializedMessage) => {
    const io = getIo();
    if (io && conversationId) io.to(conversationId).emit("chat:message", serializedMessage);
  };

  const createPlanStore = planModule.createPlanStore || sopModule.createPlanStore;
  const buildPlan = planModule.buildPlan || sopModule.buildPlan;

  return {
    prisma,
    llm,
    now,
    logger,
    // The published training (Admin → AI PM Control), read once per run; null without training or
    // without the table, and then the AI PM behaves exactly as before. Also gives the scheduler and the
    // messenger's working hours their Rules (engine.getRules).
    getBrain: getLiveAiPmBrain,
    sopLibrary: sopModule.createSopLibrary({ prisma, logger }),
    buildPlan,
    planStore: createPlanStore({ prisma, logger, now }),
    chatReader: createChatReader({ prisma, llm, logger }),
    verifier: createVerifier({ fetchImpl: globalThis.fetch, llm, logger, now }),
    composer: createComposer({ llm, logger }),
    messenger: createMessenger({
      prisma,
      now,
      logger,
      sendWhatsapp: (phoneDigits, messageObject) => waSender.send(phoneDigits, messageObject),
      sendWhatsappTemplate: ({ to, userName, title, message, link }) =>
        sendWhatsappNotification({ to, userName, title, message, link }).catch((error) => ({
          delivered: false,
          reason: error?.message || "template_failed",
        })),
      // Did this person write to the business number in the last 24 hours? (the webhook stores every
      // incoming message in whatsapp_messages). Matches with or without the 91 in front.
      // Off in a dry run: there the plain send only logs, and the template would really go out.
      hasOpenWindow: whatsappDryRun ? null : async (phoneDigits) => {
        if (typeof prisma.whatsAppMessage?.findFirst !== "function") return true;
        const last10 = String(phoneDigits || "").slice(-10);
        if (last10.length !== 10) return false;
        const row = await prisma.whatsAppMessage.findFirst({
          where: {
            fromPhone: { in: [...new Set([String(phoneDigits), `91${last10}`, last10])] },
            direction: "INBOUND",
            createdAt: { gte: new Date(Date.now() - WHATSAPP_WINDOW_MS) },
          },
          select: { id: true },
        });
        return Boolean(row);
      },
      sendEmail: (payload) => sendEmail(payload).then(Boolean).catch(() => false),
      notifyUser,
      emitChat,
      // WS-A: PM alert contacts are read from the live Rules at send time; test projects never reach
      // their client or expert.
      getRules: liveRules,
      isTestProject: (projectId) => isTestProject({ prisma, projectId }),
      interactiveFor: expertOfferInteractive, // round 5 (P3): the buttons of the offer of a new expert
    }),
    notifyUser,
    // Round 5 (P3): the offer of a new expert when the expert is silent (Rules switch, off by default): the next
    // matched expert (the WhatsApp Sales Bot's matching) and the change on the client's request (system actor).
    frontendUrl: resolveFrontendUrl(),
    findExpertCandidates: async ({ projectId, excludeIds = [], limit = 3 }) => {
      const { createExpertFinder } = await import("../whatsapp-agent/sales/experts.js");
      return createExpertFinder({ prisma, frontendUrl: resolveFrontendUrl(), logger }).top({ projectId, excludeIds, limit, source: "ai_pm_offer" });
    },
    changeExpertForClient: async ({ projectId, freelancerId, reason }) => {
      const [{ createExpertChangeService }, { sendNotificationToUser }, { syncFreelancerOpenToWorkStatus }] = await Promise.all([
        import("../projects/project-expert-change.js"),
        import("../../lib/notification-util.js"),
        import("../../lib/freelancer-open-to-work.js"),
      ]);
      const service = createExpertChangeService({
        prisma,
        notifyUser: sendNotificationToUser,
        syncOpenToWork: (id) => (id ? syncFreelancerOpenToWorkStatus(id) : null),
        onExpertChanged: null, // the engine welcomes the new expert itself (expert-replacement.js)
      });
      return service.changeExpert({ projectId, freelancerId, reason, system: true });
    },
    // WS-A: test projects are never started by "Start the AI on all" or auto-start.
    listTestProjectIds: () => listTestProjectIds({ prisma }),
    emitChat, // WS-C: a project manager's reply posted in the project chat shows up at once
    // WS-D: payment points. Razorpay links for the next installment (table project_payment_links; the
    // client's project page with the website Pay button until the migration runs), the Client reviews
    // link for the handover (WhatsApp Sales Bot → Links) and the client's project page.
    payments: () => getRealInstallmentLinkService(),
    getReviewsUrl,
    projectPageUrl: (projectId) => `${resolveFrontendUrl()}/client/project/${encodeURIComponent(String(projectId || ""))}`,
    // Round 4 (C2): the PM dashboard page of the project, added to every escalation alert.
    pmPageUrl: (projectId) => (projectId ? `${resolveFrontendUrl()}/project-manager/projects/${encodeURIComponent(String(projectId))}` : null),
    // Round 5 (P5): the client's Payments page (paid parts, open links, "Download invoice") and the price table
    // (WhatsApp Sales Bot → Price table) for paid extra work.
    paymentsPageUrl: () => `${resolveFrontendUrl()}/client/payments`,
    getPriceTable,
  };
};

// WS-D: every recorded installment (website, payment link) lets the AI PM release the part that waited.
registerAiPmPaymentHook().catch((error) => console.warn("[AI PM] payment hook not registered:", error?.message || error));
// Round 4 (F): the first payment of a monthly project makes its month 2 (monthly billing).
import("../projects/monthly-billing/payment-hook.js")
  .then((module) => module.registerMonthlyBillingPaymentHook())
  .catch((error) => console.warn("[billing] payment hook not registered:", error?.message || error));

/** The process-wide engine (lazy). */
export const getAiPm = () => {
  if (!instance) {
    const deps = buildDeps();
    const engine = createAiPmEngine(deps);
    // WS-A: drafts waiting, past due, failed alerts, test projects and the PM follow-up run after the
    // engine's own sweep and daily run (ops-alerts.js).
    const ops = createAiPmOps({
      prisma,
      messenger: deps.messenger,
      getRules: liveRules,
      pauseProject: (aiProjectId) => engine.pause(aiProjectId, { userId: null }),
      getTestProjectIds: () => listTestProjectIds({ prisma }),
      notifyUser: deps.notifyUser, // round 5 (P2): the in-app notice of "AI and tell the manager"
      now: deps.now,
      logger: deps.logger,
    });
    instance = withOps(engine, ops);
  }
  return instance;
};

/** For tests or admin tools: replace the singleton (pass null to rebuild from real deps). */
export const setAiPmForTesting = (engine) => {
  instance = engine;
};

const projectIdFromService = (service) => {
  const parts = String(service || "").split(":");
  return parts[0] === "CHAT" && parts[1] ? parts[1] : null;
};

/**
 * Chat hook: a new message arrived in a project conversation. Fire-and-forget; the engine debounces
 * per project, so a burst of messages causes one read. Never throws.
 */
export const notifyAiPmChatMessage = (conversationId, messageId = null) => {
  if (!isAiPmEnabled() || !conversationId) return;
  void (async () => {
    const conversation = await prisma.chatConversation.findUnique({ where: { id: conversationId }, select: { service: true } });
    const projectId = projectIdFromService(conversation?.service);
    if (!projectId) return;
    const aiProject = await prisma.aiPmProject.findUnique({ where: { projectId }, select: { id: true, status: true } });
    if (!aiProject || aiProject.status !== "ACTIVE") return;
    await getAiPm().handleEvent(aiProject.id, { type: "chat_message", messageId });
  })().catch((error) => console.warn("[AI PM] chat event failed:", error?.message || error));
};

/** WhatsApp bridge hook: the bridge saved a claimed WhatsApp reply into the project chat. Never throws. */
export const notifyAiPmWhatsappReply = (aiProjectId, messageId = null) => {
  if (!isAiPmEnabled() || !aiProjectId) return;
  void Promise.resolve()
    .then(() => getAiPm().handleEvent(aiProjectId, { type: "whatsapp_reply", messageId }))
    .catch((error) => console.warn("[AI PM] WhatsApp event failed:", error?.message || error));
};
