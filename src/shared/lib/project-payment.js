import { openRazorpayCheckout } from "@/shared/lib/razorpay-checkout";
import { showProjectManagerWelcome } from "@/components/features/client/ProjectManagerWelcomeCard";

// First installment assigns a PM; show their card straight away.
const showAssignedManagerAfterPayment = (data) => {
  if (Number(data?.installment?.sequence) === 1 && data?.assignedManager) {
    showProjectManagerWelcome(data.assignedManager);
  }
};
import {
  getMetaBrowserContext,
  trackPurchaseFromVerifyResponse,
} from "@/shared/lib/meta-tracking";

export const processProjectInstallmentPayment = async ({
  authFetch,
  projectId,
  prefill,
  description,
}) => {
  if (typeof authFetch !== "function") {
    throw new Error("authFetch is required to process the payment.");
  }

  if (!projectId) {
    throw new Error("Project reference is missing for this payment.");
  }

  const orderRes = await authFetch(`/projects/${projectId}/payments/order`, {
    method: "POST",
  });
  const orderPayload = await orderRes.json().catch(() => null);

  if (!orderRes.ok) {
    if (orderRes.status === 503) {
      const fallbackRes = await authFetch(`/projects/${projectId}/payments/direct`, {
        method: "POST",
      });
      const fallbackPayload = await fallbackRes.json().catch(() => null);
      if (!fallbackRes.ok) {
        throw new Error(fallbackPayload?.message || "Payment failed");
      }
      showAssignedManagerAfterPayment(fallbackPayload?.data);
      return fallbackPayload?.data || fallbackPayload;
    }

    throw new Error(orderPayload?.message || "Unable to initiate payment");
  }

  const orderData = orderPayload?.data || {};
  const installment = orderData.installment || orderData.paymentPlan?.nextDueInstallment || null;
  const totalAmountFormatted = Number(orderData.totalPayableAmount || orderData.amount || 0).toLocaleString();
  const paymentProof = await openRazorpayCheckout({
    key: orderData.key,
    amountPaise: orderData.amountPaise,
    currency: orderData.currency || "INR",
    orderId: orderData.orderId,
    description:
      description ||
      `${installment?.label || "Project payment"} - ₹${totalAmountFormatted} (incl. 18% GST) for ${
        orderData.projectTitle || "project"
      }`,
    prefill,
    notes: {
      projectId: orderData.projectId,
      installmentSequence: installment?.sequence,
      baseAmount: orderData.baseAmount,
      gstAmount: orderData.gstAmount,
    },
  });

  const verifyRes = await authFetch(`/projects/${projectId}/payments/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...paymentProof, ...getMetaBrowserContext() }),
  });
  const verifyPayload = await verifyRes.json().catch(() => null);

  if (!verifyRes.ok) {
    throw new Error(verifyPayload?.message || "Payment verification failed");
  }

  // Server already sent the CAPI Purchase; mirror it in the pixel (same event id) if loaded.
  trackPurchaseFromVerifyResponse(verifyPayload?.data);

  showAssignedManagerAfterPayment(verifyPayload?.data);

  return verifyPayload?.data || verifyPayload;
};
