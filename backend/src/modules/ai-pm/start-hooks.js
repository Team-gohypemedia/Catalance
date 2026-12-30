// Starts the AI project manager when the client pays, and brings the expert in when they are hired (WS-E).
// Registered once by the AI PM scheduler (scheduler.js, only when AI_PM_ENABLED=true at server start).
//
//   website first installment, manual payment, WhatsApp 20% applied at hire
//       → services/project-payment-success.service.js registerProjectPaymentSuccessHook (installment 1)
//   WhatsApp 20% paid before any expert is hired
//       → whatsapp-agent/sales/payments.js getPrepaymentService().onPaid
//   an expert is hired (proposal accepted, website or WhatsApp)
//       → services/proposal-events.service.js registerProposalEventHook("ai-pm-expert-joins")
//
// Every hook returns at once and runs the AI work in the background, so a payment or a hire is never slowed
// down or broken by the AI PM. Errors are only logged.

const upper = (value) => String(value ?? "").trim().toUpperCase();

export const AI_PM_EXPERT_HOOK_NAME = "ai-pm-expert-joins";

/**
 * Wires the hooks to `engine` (startAtPayment, attachExpert). Each register function is optional.
 * Returns a function that removes them (tests).
 */
export const registerAiPmStartHooks = ({ engine, registerPaymentHook = null, onPrepaymentPaid = null, registerProposalHook = null, logger = console } = {}) => {
  const offs = [];
  const background = (label, work) =>
    Promise.resolve()
      .then(work)
      .catch((error) => logger.error?.(`[AI PM] ${label} failed:`, error?.message || error));
  const keep = (off) => {
    if (typeof off === "function") offs.push(off);
  };

  if (typeof registerPaymentHook === "function" && typeof engine?.startAtPayment === "function") {
    keep(
      registerPaymentHook(async ({ projectId, installmentSequence } = {}) => {
        if (!projectId || Number(installmentSequence || 1) !== 1) return;
        void background("start at payment", () => engine.startAtPayment(String(projectId), { source: "payment_success", installment: 1 }));
      })
    );
  }

  if (typeof onPrepaymentPaid === "function" && typeof engine?.startAtPayment === "function") {
    keep(
      onPrepaymentPaid(async ({ prepayment } = {}) => {
        const projectId = prepayment?.projectId;
        const installment = Number(prepayment?.installment || 1);
        if (!projectId || installment > 1) return;
        void background("start at the WhatsApp payment", () =>
          engine.startAtPayment(String(projectId), { source: "whatsapp", paidAt: prepayment?.paidAt || null, installment })
        );
      })
    );
  }

  if (typeof registerProposalHook === "function" && typeof engine?.attachExpert === "function") {
    keep(
      registerProposalHook(AI_PM_EXPERT_HOOK_NAME, async (event = {}) => {
        if (event?.type !== "proposal.status_changed" || upper(event.toStatus) !== "ACCEPTED") return;
        if (!event.projectId || !event.freelancerId) return;
        void background("expert joins", () =>
          engine.attachExpert(String(event.projectId), String(event.freelancerId), { mode: "hire", trigger: "proposal_accepted" })
        );
      })
    );
  }

  return () => {
    for (const off of offs.splice(0)) {
      try {
        off();
      } catch {
        // already removed
      }
    }
  };
};

/** The production wiring (lazy imports, so loading this file has no side effects). Never throws. */
export const registerRealAiPmStartHooks = async (engine, { logger = console } = {}) => {
  const load = (path) =>
    import(path).catch((error) => {
      logger.warn?.(`[AI PM] ${path} not loaded; that start hook is off:`, error?.message || error);
      return null;
    });
  const [paymentSuccess, proposalEvents, sales] = await Promise.all([
    load("../../services/project-payment-success.service.js"),
    load("../../services/proposal-events.service.js"),
    load("../whatsapp-agent/sales/payments.js"),
  ]);
  let prepayments = null;
  try {
    prepayments = sales?.getPrepaymentService?.() || null;
  } catch (error) {
    logger.warn?.("[AI PM] WhatsApp payments not available; the WhatsApp start hook is off:", error?.message || error);
  }
  return registerAiPmStartHooks({
    engine,
    registerPaymentHook: paymentSuccess?.registerProjectPaymentSuccessHook || null,
    onPrepaymentPaid: prepayments?.onPaid || null,
    registerProposalHook: proposalEvents?.registerProposalEventHook || null,
    logger,
  });
};
