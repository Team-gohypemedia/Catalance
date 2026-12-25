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
import { getStoredUser } from "@/shared/lib/auth-storage";
import {
  canPayWithoutRazorpay,
  choosePaymentMethod,
} from "@/shared/lib/payment-method-choice";

// The server decides who may skip Razorpay (role from the database, so a stale
// or "active role" session cannot hide it) and says what is due.
// Returns null when the backend does not have this endpoint yet.
const loadPaymentOptions = async (authFetch, projectId) => {
  try {
    const response = await authFetch(`/projects/${projectId}/payments/options`, {
      suppressToast: true,
    });
    if (!response.ok) return null;
    const payload = await response.json().catch(() => null);
    const data = payload?.data;
    if (!data || typeof data.canRecordWithoutRazorpay !== "boolean") return null;
    return {
      canRecordWithoutRazorpay: data.canRecordWithoutRazorpay,
      details: { projectTitle: data.projectTitle || "", installment: data.installment || null },
    };
  } catch {
    return null;
  }
};

// What is due right now, to show in the subadmin choice dialog. Optional.
const loadDuePaymentDetails = async (authFetch, projectId) => {
  try {
    const response = await authFetch(`/projects/${projectId}`, { suppressToast: true });
    if (!response.ok) return {};
    const payload = await response.json().catch(() => null);
    const project = payload?.data || null;
    return {
      projectTitle: project?.title || "",
      installment: project?.paymentPlan?.nextDueInstallment || null,
    };
  } catch {
    return {};
  }
};

// Subadmin "Without Razorpay": the backend records the due installment as received.
const recordPaymentWithoutRazorpay = async ({ authFetch, projectId, installment }) => {
  const response = await authFetch(`/projects/${projectId}/payments/manual`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(
      installment?.sequence ? { installmentSequence: installment.sequence } : {},
    ),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(payload?.message || "Could not mark the payment as received.");
  }
  showAssignedManagerAfterPayment(payload?.data);
  return payload?.data || payload;
};

export const processProjectInstallmentPayment = async ({
  authFetch,
  projectId,
  prefill,
  description,
  user,
}) => {
  if (typeof authFetch !== "function") {
    throw new Error("authFetch is required to process the payment.");
  }

  if (!projectId) {
    throw new Error("Project reference is missing for this payment.");
  }

  // Subadmins choose: Razorpay, or mark as received without taking a payment.
  // The server answers from the database; the saved session is only a fallback
  // for an older backend without /payments/options.
  const options = await loadPaymentOptions(authFetch, projectId);
  const offerChoice = options
    ? options.canRecordWithoutRazorpay
    : canPayWithoutRazorpay(user || getStoredUser());
  if (offerChoice) {
    const details = options?.details || (await loadDuePaymentDetails(authFetch, projectId));
    const method = await choosePaymentMethod(details);
    if (!method) {
      throw new Error("Payment cancelled.");
    }
    if (method === "manual") {
      return recordPaymentWithoutRazorpay({
        authFetch,
        projectId,
        installment: details.installment,
      });
    }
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
