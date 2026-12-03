/**
 * Payments & consent serializers (API_CONTRACT.md "Spec v1.0" → Payments & consent).
 * Never exposes provider secrets, signatures or the raw payment id to the client beyond what a receipt needs.
 */

export const ORDER_INCLUDE = {
  course: { select: { id: true, slug: true, title: true, level: true, serviceKey: true } },
  user: { select: { id: true, name: true, email: true, username: true } },
  batch: { select: { id: true, name: true, startDate: true, endDate: true } },
  checkout: { select: { id: true, providerPaymentId: true, offlineReference: true } },
};

/** Batch ref on orders and receipts (Learn & Earn): { id, name, startDate } or null. */
const batchRef = (b) => (b ? { id: b.id, name: b.name, startDate: b.startDate } : null);

const courseRef = (c) => (c ? { id: c.id, slug: c.slug ?? null, title: c.title, level: c.level ?? null, serviceKey: c.serviceKey ?? null } : null);
const userRef = (u) => (u ? { id: u.id, name: u.name, email: u.email, username: u.username ?? null } : null);

/** CourseOrder. `withUser` adds { id, name, email } (staff views only). */
export function orderOut(o, { withUser = false } = {}) {
  if (!o) return null;
  const out = {
    id: o.id,
    userId: o.userId,
    courseId: o.courseId,
    course: courseRef(o.course),
    amountINR: o.amountINR,
    gstPercent: o.gstPercent,
    gstINR: o.gstINR,
    totalINR: o.totalINR,
    currency: o.currency,
    status: o.status,
    provider: o.provider,
    offlineReference: o.offlineReference ?? null,
    receiptNo: o.receiptNo ?? null,
    paidAt: o.paidAt ?? null,
    refundINR: o.refundINR ?? null,
    refunds: Array.isArray(o.refunds) ? o.refunds.map(({ amountINR, reason, at }) => ({ amountINR, reason, at })) : [],
    refundReason: o.refundReason ?? null,
    refundedAt: o.refundedAt ?? null,
    failureReason: o.failureReason ?? null,
    batchId: o.batchId ?? null,
    batch: batchRef(o.batch),
    checkoutId: o.checkoutId ?? null,
    createdAt: o.createdAt,
  };
  if (withUser) out.user = userRef(o.user);
  return out;
}

export const consentOut = (c) => ({
  id: c.id,
  userId: c.userId,
  purpose: c.purpose,
  policyVersion: c.policyVersion,
  context: c.context,
  acceptedAt: c.acceptedAt,
  withdrawnAt: c.withdrawnAt ?? null,
});

/** Printable receipt. `issuer` comes from settings (support email). */
export function receiptOut(o, { supportEmail } = {}) {
  return {
    receiptNo: o.receiptNo,
    order: orderOut(o),
    course: courseRef(o.course),
    batch: o.batch ? { ...batchRef(o.batch), endDate: o.batch.endDate ?? null } : null,
    user: o.user ? { name: o.user.name, email: o.user.email } : null,
    issuedAt: o.paidAt || o.createdAt,
    issuer: { name: "Catalance Campus", email: supportEmail || null },
    paymentMethod: { RAZORPAY: "Online (Razorpay)", OFFLINE: "Bank transfer / UPI", DEMO: "Demo payment", FREE: "Free" }[o.provider] || o.provider,
    paymentRef:
      o.provider === "OFFLINE"
        ? o.offlineReference ?? o.checkout?.offlineReference ?? null
        : o.providerPaymentId ?? o.checkout?.providerPaymentId ?? null,
  };
}

/** CartCheckout: the group of orders paid together (one Razorpay payment or one offline reference). */
export function checkoutOut(c) {
  if (!c) return null;
  return {
    id: c.id,
    userId: c.userId,
    subtotalINR: c.subtotalINR,
    gstINR: c.gstINR,
    totalINR: c.totalINR,
    currency: c.currency,
    provider: c.provider,
    status: c.status,
    providerOrderId: c.providerOrderId ?? null,
    providerPaymentId: c.providerPaymentId ?? null,
    offlineReference: c.offlineReference ?? null,
    failureReason: c.failureReason ?? null,
    paidAt: c.paidAt ?? null,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}
