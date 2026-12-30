// WS-D: every recorded project payment (website verify, AI PM payment link, WhatsApp prepayment) tells the
// AI project manager, which then releases the part that waited, thanks the client and hands over at the end.
// Fire-and-forget: the payment itself never waits for (or fails because of) the AI PM.

// Importing this file loads no env or DB (tests use createAiPmPaymentHook with fakes).

import { isAiPmEnabled } from "../constants.js";

const KEY = Symbol.for("catalance.aiPm.paymentHook");

/** The hook body, separate so tests can run it with fakes. */
export const createAiPmPaymentHook = ({ enabled = () => isAiPmEnabled(), findAiProject, checkPayments, logger = console } = {}) =>
  async ({ projectId, installmentSequence } = {}) => {
    if (!enabled() || !projectId) return { skipped: "off" };
    // The first payment starts the project (the AI PM is started by its own flow).
    if (Number(installmentSequence) <= 1) return { skipped: "first_payment" };
    void Promise.resolve()
      .then(async () => {
        const aiProject = await findAiProject(projectId);
        if (!aiProject || aiProject.status !== "ACTIVE") return;
        await checkPayments(aiProject.id, { trigger: `installment_${installmentSequence}`, mode: "paid" });
      })
      .catch((error) => logger.warn?.("[AI PM] payment check after a payment failed:", error?.message || error));
    return { scheduled: true };
  };

/** Registers the real hook once per process (index.js and real-service.js call it). */
export const registerAiPmPaymentHook = async () => {
  if (globalThis[KEY]) return globalThis[KEY];
  const { registerProjectPaymentSuccessHook } = await import("../../../services/project-payment-success.service.js");
  if (globalThis[KEY]) return globalThis[KEY];
  const hook = createAiPmPaymentHook({
    findAiProject: async (projectId) => {
      const { prisma } = await import("../../../lib/prisma.js");
      return prisma.aiPmProject.findUnique({ where: { projectId: String(projectId) }, select: { id: true, status: true } });
    },
    checkPayments: async (aiProjectId, options) => (await import("../index.js")).getAiPm().checkPayments(aiProjectId, options),
  });
  globalThis[KEY] = registerProjectPaymentSuccessHook(hook);
  return globalThis[KEY];
};
