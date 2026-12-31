// WS-D: the real installment link service (Prisma, the website's Razorpay client, the sales settings for the
// company name and the Client reviews link). Loaded by ai-pm/index.js, the payments router and, lazily, the
// Razorpay webhook route. Tests never import this file.

import { prisma } from "../../../lib/prisma.js";
import { getRazorpayClient } from "../../../lib/razorpay.js";
import { resolveFrontendUrl } from "../../whatsapp-agent/config.js";
import { recordProjectInstallmentPayment } from "../../../services/project-installment-payment.service.js";
import { createInstallmentLinkService } from "./installment-links.js";
import { registerAiPmPaymentHook } from "./payment-hook.js";

let singleton = null;

const salesSetting = async (key) => {
  try {
    const { getSettingsStore } = await import("../../whatsapp-agent/sales/settings.js");
    return (await getSettingsStore().get(key)) || {};
  } catch {
    return {};
  }
};

/** The Client reviews link (Admin → WhatsApp Sales Bot → Links), "" when not set. */
export const getReviewsUrl = async () => String((await salesSetting("links"))?.reviewsUrl || "").trim();

const getLegalName = async () => String((await salesSetting("company"))?.legalName || "").trim();

/** Round 5 (P5): the price table (Admin → WhatsApp Sales Bot → Price table), { gstRate, rows } or null. */
export const getPriceTable = async () => {
  const table = await salesSetting("price_table");
  return Array.isArray(table?.rows) ? table : null;
};

/** Admins get an in-app notification (and the usual email/WhatsApp copy) about a payment a person must check. */
const alertTeam = async ({ projectId = null, linkId = null, subject, details }) => {
  const { sendNotificationToUser } = await import("../../../lib/notification-util.js");
  const admins = await prisma.user.findMany({ where: { role: "ADMIN", status: "ACTIVE" }, select: { id: true } });
  await Promise.allSettled(
    admins.map((admin) =>
      sendNotificationToUser(admin.id, {
        type: "project_payment_alert",
        title: subject,
        message: details,
        data: { projectId, paymentLinkId: linkId },
      })
    )
  );
};

// Round 4 (F): after a month is paid the AI PM runs that project's billing (thanks, or starts the month).
// Fire-and-forget: the payment never waits for the AI PM.
const notifyAiPmPeriodPaid = async ({ projectId }) => {
  const { isAiPmEnabled } = await import("../constants.js");
  if (!isAiPmEnabled()) return;
  void Promise.resolve()
    .then(async () => {
      const aiProject = await prisma.aiPmProject.findUnique({ where: { projectId: String(projectId) }, select: { id: true } });
      if (!aiProject) return;
      const ai = (await import("../index.js")).getAiPm();
      await ai.runBilling?.(aiProject.id, { trigger: "period_paid" });
    })
    .catch((error) => console.warn("[billing] AI PM run after a month's payment failed:", error?.message || error));
};

// Round 5 (P5): after extra work is paid the AI PM adds its tasks and tells the client and the expert.
// Fire-and-forget: the payment never waits for the AI PM.
const notifyAiPmExtraPaid = async ({ projectId }) => {
  const { isAiPmEnabled } = await import("../constants.js");
  if (!isAiPmEnabled()) return;
  void Promise.resolve()
    .then(async () => {
      const aiProject = await prisma.aiPmProject.findUnique({ where: { projectId: String(projectId) }, select: { id: true } });
      if (!aiProject) return;
      const ai = (await import("../index.js")).getAiPm();
      await ai.runExtras?.(aiProject.id, { trigger: "extra_paid" });
    })
    .catch((error) => console.warn("[AI PM] AI PM run after an extra work payment failed:", error?.message || error));
};

export const getRealInstallmentLinkService = () => {
  if (singleton) return singleton;
  // Meta "Purchase" tracking and the AI PM payment hook run for link payments too (both register once).
  import("../../../services/meta-purchase-tracking.service.js").catch(() => null);
  registerAiPmPaymentHook().catch(() => null);
  singleton = createInstallmentLinkService({
    prisma,
    razorpay: getRazorpayClient(),
    webhookSecret: () => process.env.RAZORPAY_WEBHOOK_SECRET,
    frontendUrl: resolveFrontendUrl(),
    recordPayment: (args) => recordProjectInstallmentPayment({ prisma, guardConcurrent: true, ...args }),
    // Round 4 (F): a paid month link (monthly billing); the AI PM then thanks the client / starts the month.
    recordPeriodPayment: async (args) => {
      const { recordProjectPeriodPayment } = await import("../../projects/monthly-billing/billing-service.js");
      return recordProjectPeriodPayment({ prisma, ...args, deps: { onPeriodPaid: notifyAiPmPeriodPaid } });
    },
    // Round 5 (P5): a paid extra work link (the client said yes to a price from the price table).
    recordExtraPayment: async (args) => {
      const { recordProjectExtraPayment } = await import("./extra-links.js");
      return recordProjectExtraPayment({ prisma, ...args, deps: { onExtraPaid: notifyAiPmExtraPaid } });
    },
    alertTeam,
    getLegalName,
  });
  return singleton;
};
