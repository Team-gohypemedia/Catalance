/**
 * Subadmin payment choice: "Pay with Razorpay" or "Mark as received" (no payment
 * taken). The backend enforces the role again (POST /projects/:id/payments/manual);
 * this only decides whether to ask.
 *
 * choosePaymentMethod() opens <PaymentMethodChooser /> (mounted once in main.jsx)
 * and resolves with "razorpay", "manual" or null (closed).
 */

export const MANUAL_PAYMENT_ROLES = Object.freeze(["SUBADMIN", "ADMIN"]);

export const canPayWithoutRazorpay = (user = null) => {
  if (!user || typeof user !== "object") return false;
  const roles = [user.role, ...(Array.isArray(user.roles) ? user.roles : [])].map((role) =>
    String(role || "").trim().toUpperCase(),
  );
  return roles.some((role) => MANUAL_PAYMENT_ROLES.includes(role));
};

let currentRequest = null;
let mountedHosts = 0;
let nextRequestId = 1;
const listeners = new Set();

const emit = () => {
  listeners.forEach((listener) => listener());
};

export const subscribePaymentMethodChoice = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const getPaymentMethodChoiceRequest = () => currentRequest;

/** Called by the chooser component so we know a dialog can be shown. */
export const registerPaymentMethodChooserHost = () => {
  mountedHosts += 1;
  return () => {
    mountedHosts = Math.max(0, mountedHosts - 1);
  };
};

export const resolvePaymentMethodChoice = (choice) => {
  const request = currentRequest;
  if (!request) return;
  currentRequest = null;
  emit();
  request.resolve(choice === "razorpay" || choice === "manual" ? choice : null);
};

/**
 * Asks which way to pay. `details` (optional): { projectTitle, installment }
 * where installment is the payment plan's due installment ({ label, amount, percentage, sequence }).
 */
export const choosePaymentMethod = (details = {}) => {
  // No dialog on screen (should not happen): keep the normal Razorpay flow.
  if (mountedHosts === 0) return Promise.resolve("razorpay");

  if (currentRequest) {
    currentRequest.resolve(null);
  }

  return new Promise((resolve) => {
    currentRequest = { id: nextRequestId++, details: details || {}, resolve };
    emit();
  });
};
