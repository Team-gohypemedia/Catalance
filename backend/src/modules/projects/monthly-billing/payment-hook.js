// Round 4 (F): month 1 of a monthly project starts with its first payment (website, WhatsApp 20% applied at
// the hire, or "paid without Razorpay"): month 2 is made then, starting 30 days later. Fire-and-forget: the
// payment never waits for (or fails because of) this. One-time and old projects are left alone (their plan
// copy has no monthly billing). The hourly billing job makes the month too if this hook was missed.
//
// Importing this file loads no env or DB (tests use createMonthlyBillingPaymentHook with fakes).

const KEY = Symbol.for("catalance.monthlyBilling.paymentHook");

export const createMonthlyBillingPaymentHook = ({ ensureFirstRenewal, now = () => new Date(), logger = console } = {}) =>
  async ({ projectId, installmentSequence } = {}) => {
    if (!projectId || Number(installmentSequence) !== 1) return { skipped: "not_first_payment" };
    const startedAt = new Date(now());
    void Promise.resolve()
      .then(() => ensureFirstRenewal({ projectId, startedAt }))
      .catch((error) => logger.warn?.("[billing] the next month was not made after the first payment:", error?.message || error));
    return { scheduled: true };
  };

/** Registers the real hook once per process (ai-pm/index.js calls it). */
export const registerMonthlyBillingPaymentHook = async () => {
  if (globalThis[KEY]) return globalThis[KEY];
  const { registerProjectPaymentSuccessHook } = await import("../../../services/project-payment-success.service.js");
  if (globalThis[KEY]) return globalThis[KEY];
  const hook = createMonthlyBillingPaymentHook({
    ensureFirstRenewal: async ({ projectId, startedAt }) => {
      const [{ prisma }, { ensureFirstRenewal }] = await Promise.all([import("../../../lib/prisma.js"), import("./billing-service.js")]);
      return ensureFirstRenewal({ prisma, projectId, startedAt });
    },
  });
  globalThis[KEY] = registerProjectPaymentSuccessHook(hook);
  return globalThis[KEY];
};
