// WS-D: HTTP routes of the Payments card and the SOP editor's payment note. Mounted lazily by
// routes/index.js BEFORE the AI PM router (which strips every money field from its answers: these routes
// are for staff and show the amounts on purpose).
//
// Staff (ADMIN / SUBADMIN, or the project's manager / AI PM human project manager):
//   GET  /api/ai-pm/projects/:projectId/payments                      the tracker (tracker.js)
//   POST /api/ai-pm/projects/:projectId/payments/send                 { sequence } send or resend the link
//   POST /api/ai-pm/projects/:projectId/payments/links/:linkId/cancel cancel an open link
//   POST /api/ai-pm/projects/:projectId/payments/months/:periodNumber/send  round 4 (F): a month's link
// Staff (ADMIN / SUBADMIN / PROJECT_MANAGER):
//   GET  /api/ai-pm/payments/plans/:serviceKey                        the payment plan of a service (SOP editor)
//
// Actions (POST) are refused while AI_PM_ENABLED is off, like the AI PM router. Importing this file loads
// no env or DB: the real dependencies are loaded on first use.

import { Router } from "express";
import { AppError } from "../../../utils/app-error.js";
import { asyncHandler } from "../../../utils/async-handler.js";
import { isAiPmEnabled } from "../constants.js";
import { describePaymentPlan, paymentPartLabel } from "../../projects/service-payment-plan.js";
import { PaymentLinkError, PAYMENT_LINK_ERROR, loadProjectForPlan, planForProject } from "./installment-links.js";
import { buildPaymentTracker } from "./tracker.js";
import { formatRupees, installmentAmounts } from "./payment-points.js";
import { serviceKindOf } from "../brain/messages-payments.js";
import { NO_GST_KEY, noGstVars } from "../brain/messages.js"; // round 8 (P1): "No GST: export of services"
// Round 4 (F): the months of a monthly service on the Payments card.
import { OPEN_PERIOD_STATUSES, PERIOD_STATUS, periodAmounts, readProjectBilling } from "../../projects/monthly-billing/billing-periods.js";
import { createBillingPeriodStore } from "../../projects/monthly-billing/period-store.js";
import { longDate } from "../billing/monthly-billing.js";
import { pmManagesProject } from "../pm-access.js"; // round 7 (lead)

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const SERVICE_KEY_PATTERN = /^[a-z0-9_]{2,60}$/;
const ADMIN_ROLES = ["ADMIN", "SUBADMIN"];
const STAFF_ROLES = [...ADMIN_ROLES, "PROJECT_MANAGER"];

const ensureId = (value, label) => {
  const text = String(value ?? "").trim();
  if (!ID_PATTERN.test(text)) throw new AppError(`Invalid ${label}`, 400);
  return text;
};
const userIdOf = (req) => req.user?.id || req.user?.sub || null;

const LINK_ERROR_STATUS = {
  [PAYMENT_LINK_ERROR.NOT_DUE]: 409,
  [PAYMENT_LINK_ERROR.FIRST_PAYMENT]: 409,
  [PAYMENT_LINK_ERROR.NOT_OPEN]: 409,
  [PAYMENT_LINK_ERROR.NOT_FOUND]: 404,
  [PAYMENT_LINK_ERROR.PROJECT_NOT_FOUND]: 404,
  [PAYMENT_LINK_ERROR.RAZORPAY_ERROR]: 502,
  [PAYMENT_LINK_ERROR.NO_TABLE]: 503,
};
const asAppError = (error) => {
  if (error instanceof PaymentLinkError) return new AppError(error.message, LINK_ERROR_STATUS[error.code] || 400);
  if (error?.statusCode && !(error instanceof AppError)) return new AppError(error.message, error.statusCode);
  return error;
};

const lazyRequireAuth = (req, res, next) => import("../../../middlewares/require-auth.js").then((m) => m.requireAuth(req, res, next)).catch(next);
const defaultPrisma = async () => (await import("../../../lib/prisma.js")).prisma;
const defaultLinks = async () => (await import("./real-service.js")).getRealInstallmentLinkService();
const defaultEngine = async () => (await import("../index.js")).getAiPm();
const defaultRules = async () => {
  const [{ getLiveAiPmBrain }, { resolveAiPmSettings }] = await Promise.all([import("../brain/store.js"), import("../brain/settings.js")]);
  return resolveAiPmSettings((await getLiveAiPmBrain())?.settings);
};
const defaultTexts = async () => {
  const [{ getLiveAiPmBrain }, { createAiPmTexts }] = await Promise.all([import("../brain/store.js"), import("../brain/messages.js")]);
  return createAiPmTexts((await getLiveAiPmBrain())?.messages);
};
// In-app + email/WhatsApp copy: used only when the AI PM is not running on the project.
const defaultNotifyClient = async (userId, payload) => (await import("../../../lib/notification-util.js")).sendNotificationToUser(userId, payload);
const defaultServicePlan = async ({ prisma, serviceKey }) =>
  (await import("../../projects/service-plan-lookup.js")).resolveServicePaymentPlanDetails({ prisma, serviceSlug: serviceKey, salesKey: serviceKey });

export const createAiPmPaymentsRouters = ({
  getPrisma = defaultPrisma,
  getLinks = defaultLinks,
  getEngine = defaultEngine,
  getRules = defaultRules,
  getTexts = defaultTexts,
  notifyClient = defaultNotifyClient,
  getServicePlan = defaultServicePlan,
  requireAuth = lazyRequireAuth,
  env = process.env,
  now = () => new Date(),
} = {}) => {
  const projectRouter = Router({ mergeParams: true });
  const plansRouter = Router();

  const actionsOn = (req, res, next) => {
    if (isAiPmEnabled(env)) return next();
    return res.status(503).json({ message: "The AI project manager is switched off on this server (AI_PM_ENABLED)." });
  };

  const loadActor = async (prisma, req) => {
    const userId = userIdOf(req);
    if (!userId) throw new AppError("Authentication required", 401);
    const user = await prisma.user.findUnique({ where: { id: String(userId) }, select: { id: true, role: true, roles: true, status: true } });
    if (!user || String(user.status || "ACTIVE").toUpperCase() !== "ACTIVE") throw new AppError("Access denied.", 403);
    const roles = new Set([user.role, ...(Array.isArray(user.roles) ? user.roles : [])].map((role) => String(role || "").toUpperCase()).filter(Boolean));
    return { id: String(user.id), roles, isAdmin: ADMIN_ROLES.some((role) => roles.has(role)), isStaff: STAFF_ROLES.some((role) => roles.has(role)) };
  };

  /** The project, its AI PM row and the actor; not visible and missing look the same (404). */
  const loadForStaff = async (req) => {
    const prisma = await getPrisma();
    const actor = await loadActor(prisma, req);
    const projectId = ensureId(req.params.projectId, "project id");
    const project = await loadProjectForPlan(prisma, projectId);
    const aiProject = project ? await prisma.aiPmProject.findUnique({ where: { projectId } }) : null;
    const allowed =
      project &&
      actor.isStaff &&
      (actor.isAdmin || pmManagesProject(actor.id, { managerId: project.managerId, humanPmId: aiProject?.humanPmId })); // round 7 (lead)
    if (!allowed) throw new AppError("Project not found.", 404);
    return { prisma, actor, project, aiProject };
  };

  const linksService = async () => {
    try {
      return (await getLinks()) || null;
    } catch {
      return null;
    }
  };

  const trackerFor = async ({ prisma, project, aiProject = undefined }) => {
    const links = await linksService();
    const fresh = await loadProjectForPlan(prisma, project.id);
    const plan = planForProject(fresh || project);
    const row = aiProject === undefined ? await prisma.aiPmProject.findUnique({ where: { projectId: project.id } }) : aiProject;
    let reminderDays = 5;
    try {
      reminderDays = (await getRules())?.paymentReminderDays || 5;
    } catch {
      reminderDays = 5;
    }
    // Round 4 (F): a monthly project's months (null billing for every one-time project).
    const billing = readProjectBilling(fresh || project);
    const periodStore = billing ? createBillingPeriodStore({ prisma }) : null;
    const periods = periodStore ? await periodStore.listForProject(project.id) : [];
    return buildPaymentTracker({
      project: fresh || project,
      plan,
      links: links?.isAvailable?.() ? await links.listLinks(project.id) : [],
      aiProject: row,
      reminderDays,
      available: Boolean(links?.isAvailable?.()),
      razorpayReady: Boolean(links?.hasRazorpay?.()),
      now: now(),
      billing,
      periods,
      billingAvailable: Boolean(periodStore?.isAvailable?.()),
    });
  };

  projectRouter.get(
    "/",
    requireAuth,
    asyncHandler(async (req, res) => {
      const access = await loadForStaff(req);
      res.json({ data: await trackerFor(access) });
    })
  );

  projectRouter.post(
    "/send",
    requireAuth,
    actionsOn,
    asyncHandler(async (req, res) => {
      const { prisma, actor, project, aiProject } = await loadForStaff(req);
      const raw = req.body?.sequence;
      const sequence = raw === undefined || raw === null || raw === "" ? null : Number(raw);
      if (sequence !== null && (!Number.isInteger(sequence) || sequence < 1 || sequence > 10)) throw new AppError("Invalid payment number.", 400);
      try {
        // The AI PM runs this project: it sends the fixed text by chat, WhatsApp and email and keeps the reminders.
        if (aiProject && aiProject.status === "ACTIVE" && !aiProject.takeoverById) {
          const result = await (await getEngine()).sendPaymentLink(aiProject.id, { sequence, userId: actor.id });
          if (result?.skipped && result.skipped !== "blocked") throw new AppError(`The link was not sent (${result.skipped}).`, 409);
          return res.json({
            data: {
              link: { id: result?.linkId || null, url: result?.url || null },
              reused: Boolean(result?.reused),
              message: { status: result?.status || null, via: "ai_pm", ...(result?.fallback ? { fallback: result.fallback } : {}) },
              tracker: await trackerFor({ prisma, project }),
            },
          });
        }
        // Otherwise: the link, and a notification to the client (in the app, with the usual email/WhatsApp copy).
        const links = await linksService();
        if (!links) throw new AppError("Payment links are not available right now.", 503);
        const created = await links.ensureLink({ projectId: project.id, sequence, createdById: actor.id });
        const t = await getTexts();
        const amounts = installmentAmounts(created.installment);
        const owner = await prisma.user.findUnique({ where: { id: String(project.ownerId || "") }, select: { id: true, fullName: true } });
        const message = t("pay.request_due", {
          name: String(owner?.fullName || "").trim().split(/\s+/)[0] || "there",
          label: t(`label.${serviceKindOf({ serviceKey: project.serviceKey, serviceType: project.serviceType, title: project.title }).kind}`),
          next: "the next part",
          percent: String(Number(created.installment?.percentage) || 0),
          amount: formatRupees(amounts.base),
          gst: formatRupees(amounts.gst),
          total: formatRupees(amounts.total),
          link: created.url,
          ...noGstVars(amounts, () => t(NO_GST_KEY)), // round 8 (P1)
        });
        await notifyClient(project.ownerId, {
          audience: "client",
          type: "payment",
          title: t("subject.payment", { title: project.title }),
          message,
          data: { projectId: project.id, paymentLinkId: created.link?.id || null, link: created.url },
        });
        if (created.link?.id && links.markSent) await links.markSent(created.link.id, { at: now() });
        return res.json({
          data: {
            link: { id: created.link?.id || null, url: created.url },
            reused: Boolean(created.reused),
            message: { status: "SENT", via: "notification", ...(created.fallback ? { fallback: created.fallback } : {}) },
            tracker: await trackerFor({ prisma, project }),
          },
        });
      } catch (error) {
        throw asAppError(error);
      }
    })
  );

  // Round 4 (F): Send / Resend the link of one month of a monthly service.
  //   POST /api/ai-pm/projects/:projectId/payments/months/:periodNumber/send   → { data: { link, reused, message, tracker } }
  projectRouter.post(
    "/months/:periodNumber/send",
    requireAuth,
    actionsOn,
    asyncHandler(async (req, res) => {
      const { prisma, actor, project, aiProject } = await loadForStaff(req);
      const periodNumber = Number(req.params.periodNumber);
      if (!Number.isInteger(periodNumber) || periodNumber < 2 || periodNumber > 1000) throw new AppError("Invalid month.", 400);
      const billing = readProjectBilling(project);
      if (!billing) throw new AppError("This project is not billed monthly.", 409);
      const periodStore = createBillingPeriodStore({ prisma });
      if (!periodStore.isAvailable()) throw new AppError("Monthly billing needs the latest database update.", 503);
      try {
        // The AI PM runs this project (or ran it to the end of a month): it sends the fixed text by chat, WhatsApp and email.
        if (aiProject && ["ACTIVE", "DELIVERED"].includes(aiProject.status) && !aiProject.takeoverById) {
          const result = await (await getEngine()).sendBillingLink(aiProject.id, { periodNumber, userId: actor.id });
          if (result?.skipped && result.skipped !== "blocked") throw new AppError(`The link was not sent (${result.skipped}).`, 409);
          return res.json({
            data: {
              link: { id: result?.linkId || null, url: result?.url || null },
              reused: Boolean(result?.reused),
              message: { status: result?.status || null, via: "ai_pm", ...(result?.fallback ? { fallback: result.fallback } : {}) },
              tracker: await trackerFor({ prisma, project }),
            },
          });
        }
        // Otherwise: the link, and a notification to the client (in the app, with the usual email/WhatsApp copy).
        const period = await periodStore.findByNumber(project.id, periodNumber);
        if (!period) throw new AppError("That month was not found. Please refresh the page.", 404);
        if (!OPEN_PERIOD_STATUSES.includes(period.status)) throw new AppError("This month is not open for payment.", 409);
        const monthOne = planForProject(project);
        if (monthOne && !monthOne.isFullyPaid) throw new AppError("Month 1 still has an unpaid payment. Please collect it first (Installments above).", 409);
        const links = await linksService();
        if (!links?.ensurePeriodLink) throw new AppError("Payment links are not available right now.", 503);
        const created = await links.ensurePeriodLink({ projectId: project.id, period, createdById: actor.id, projectTitle: project.title });
        const t = await getTexts();
        const { amount, gstAmount, totalAmount } = periodAmounts(period.amount, Number(period.amount) > 0 && Number(period.gstAmount) === 0 ? 0 : undefined); // round 8 (B4)
        const owner = await prisma.user.findUnique({ where: { id: String(project.ownerId || "") }, select: { id: true, fullName: true } });
        const message = t(period.status === PERIOD_STATUS.OVERDUE ? "month.overdue" : "month.request", {
          name: String(owner?.fullName || "").trim().split(/\s+/)[0] || "there",
          label: t(`label.${serviceKindOf({ serviceKey: project.serviceKey, serviceType: project.serviceType, title: project.title }).kind}`),
          starts: longDate(period.startsOn),
          ends: longDate(new Date(new Date(period.endsOn).getTime() - 24 * 60 * 60 * 1000)),
          amount: formatRupees(amount),
          gst: formatRupees(gstAmount),
          total: formatRupees(totalAmount),
          link: created.url,
          ...noGstVars({ base: amount, gst: gstAmount }, () => t(NO_GST_KEY)), // round 8 (P1)
        });
        await notifyClient(project.ownerId, {
          audience: "client",
          type: "payment",
          title: t("subject.month_payment", { title: project.title }),
          message,
          data: { projectId: project.id, paymentLinkId: created.link?.id || null, link: created.url, billingPeriod: periodNumber },
        });
        const sentAt = now();
        if (created.link?.id && links.markSent) await links.markSent(created.link.id, { at: sentAt });
        await periodStore.claim(
          period.id,
          { status: { in: [...OPEN_PERIOD_STATUSES] } },
          { linkSentAt: sentAt, ...(period.status === PERIOD_STATUS.OVERDUE ? {} : { status: PERIOD_STATUS.LINK_SENT }), ...(created.link?.id ? { paymentLinkId: created.link.id } : {}) }
        );
        return res.json({
          data: {
            link: { id: created.link?.id || null, url: created.url },
            reused: Boolean(created.reused),
            message: { status: "SENT", via: "notification", ...(created.fallback ? { fallback: created.fallback } : {}) },
            tracker: await trackerFor({ prisma, project }),
          },
        });
      } catch (error) {
        throw asAppError(error);
      }
    })
  );

  projectRouter.post(
    "/links/:linkId/cancel",
    requireAuth,
    actionsOn,
    asyncHandler(async (req, res) => {
      const { prisma, actor, project } = await loadForStaff(req);
      const linkId = ensureId(req.params.linkId, "link id");
      const links = await linksService();
      if (!links?.isAvailable?.()) throw new AppError("Payment links need the latest database update.", 503);
      try {
        const result = await links.cancelLink({ projectId: project.id, linkId, by: actor.id });
        // A paid link is recorded instead of cancelled; the AI PM then starts the next part.
        if (result?.paid && result?.result?.recorded) {
          const aiProject = await prisma.aiPmProject.findUnique({ where: { projectId: project.id } });
          if (aiProject?.status === "ACTIVE") (await getEngine()).checkPayments?.(aiProject.id, { trigger: "cancel_found_paid" })?.catch?.(() => null);
        }
        res.json({ data: { link: result?.link || null, paid: Boolean(result?.paid), tracker: await trackerFor({ prisma, project }) } });
      } catch (error) {
        throw asAppError(error);
      }
    })
  );

  plansRouter.get(
    "/plans/:serviceKey",
    requireAuth,
    asyncHandler(async (req, res) => {
      const prisma = await getPrisma();
      const actor = await loadActor(prisma, req);
      if (!actor.isStaff) throw new AppError("Access denied.", 403);
      const serviceKey = String(req.params.serviceKey || "").trim().toLowerCase();
      if (!SERVICE_KEY_PATTERN.test(serviceKey)) throw new AppError("Invalid service key", 400);
      const details = await getServicePlan({ prisma, serviceKey });
      const plan = details?.plan || { parts: [] };
      res.set("Cache-Control", "private, max-age=60");
      res.json({
        data: {
          serviceKey,
          service: details?.service ? { slug: details.service.slug || null, name: details.service.name || null } : null,
          isDefault: Boolean(details?.isDefault),
          summary: describePaymentPlan(plan),
          parts: (plan.parts || []).map((part) => ({
            percentage: Number(part.percentage) || 0,
            dueAfterCompletedPhases: Number(part.dueAfterCompletedPhases) || 0,
            label: paymentPartLabel(part, { language: "en" }),
          })),
        },
      });
    })
  );

  return { projectRouter, plansRouter };
};

let routers = null;
const real = () => {
  if (!routers) routers = createAiPmPaymentsRouters();
  return routers;
};
/** Mounted at /api/ai-pm/projects/:projectId/payments. */
export const aiPmProjectPaymentsRouter = (req, res, next) => real().projectRouter(req, res, next);
/** Mounted at /api/ai-pm/payments. */
export const aiPmPaymentPlansRouter = (req, res, next) => real().plansRouter(req, res, next);
