/**
 * "Paid without Razorpay": a subadmin (or admin) records the installment that is
 * due as received, without taking a payment. The project then moves on exactly
 * like after a Razorpay payment (first installment -> IN_PROGRESS).
 *
 * Used by POST /projects/:id/payments/manual (project.controller.js).
 */

import { isMonthlyBillingProject } from "./monthly-billing/billing-periods.js"; // round 4 (F)

export const MANUAL_PAYMENT_ROLES = Object.freeze(["SUBADMIN", "ADMIN"]);

const normalizeRole = (value) => String(value || "").trim().toUpperCase();

/** True when this user may mark a project payment as received without Razorpay. */
export const canRecordPaymentWithoutRazorpay = (user = null) => {
  if (!user || typeof user !== "object") return false;
  const roles = [user.role, ...(Array.isArray(user.roles) ? user.roles : [])].map(normalizeRole);
  return roles.some((role) => MANUAL_PAYMENT_ROLES.includes(role));
};

/**
 * What recording `installment` as paid changes on the project. Same rule as the
 * Razorpay verify handler: `spent` grows by the installment amount (GST is not
 * part of `spent`), the first installment starts the project, and the last one
 * completes it once all phases are done.
 */
export const resolveInstallmentPaymentUpdate = ({ project = {}, paymentPlan = {}, installment = {} } = {}) => {
  const totalAmount = Number(paymentPlan.totalAmount) || 0;
  const paidAmount = Number(paymentPlan.paidAmount) || 0;
  const amount = Number(installment.amount) || 0;
  const nextSpentAmount = Math.min(totalAmount, paidAmount + amount);
  const nextStatus =
    Number(installment.sequence) === 1
      ? "IN_PROGRESS"
      : nextSpentAmount >= totalAmount && Number(paymentPlan.completedPhaseCount) >= 4 && !isMonthlyBillingProject(project) // round 4 (F): monthly goes on
        ? "COMPLETED"
        : project.status;

  return { nextSpentAmount, nextStatus };
};
