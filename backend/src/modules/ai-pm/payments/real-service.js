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
    alertTeam,
    getLegalName,
  });
  return singleton;
};
