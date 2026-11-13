/**
 * Meta "Purchase" (Conversions API) for verified project payments.
 *
 * Registered as a payment-success hook (see project-payment-success.service.js),
 * so it runs only after Razorpay signature + order/amount verification passed.
 * The browser mirrors the event with the same event id, which the verify
 * endpoint returns as `data.metaPurchase` (see buildPurchaseTrackingInfo).
 * Importing this module registers the hook once.
 */
import { prisma } from "../lib/prisma.js";
import { buildPurchaseTrackingInfo, isMetaCapiEnabled, trackMetaPurchase } from "../lib/meta-capi.js";
import { registerProjectPaymentSuccessHook } from "./project-payment-success.service.js";

export const metaPurchaseHook = async ({ projectId, paymentId, amount, currency, userId, req }) => {
  // Direct (non-Razorpay) payments have no paymentId: nothing verified to report.
  if (!paymentId || !isMetaCapiEnabled()) return;

  const purchase = buildPurchaseTrackingInfo({ paymentId, value: amount, currency: currency || "INR" });
  if (!purchase) return;

  let user = null;
  let projectTitle = null;
  try {
    const [userRecord, project] = await Promise.all([
      userId
        ? prisma.user.findUnique({
            where: { id: userId },
            select: { id: true, email: true, phone: true, phoneNumber: true }
          })
        : null,
      projectId
        ? prisma.project.findUnique({ where: { id: projectId }, select: { title: true } })
        : null
    ]);
    user = userRecord;
    projectTitle = project?.title || null;
  } catch {
    // matching data is optional
  }

  await trackMetaPurchase({
    req,
    purchase,
    projectId,
    projectTitle,
    user: user
      ? { email: user.email, phone: user.phoneNumber || user.phone, externalId: user.id }
      : { externalId: userId }
  });
};

const globalKey = "__catalanceMetaPurchaseHookRegistered__";
if (!globalThis[globalKey]) {
  globalThis[globalKey] = true;
  registerProjectPaymentSuccessHook(metaPurchaseHook);
}
