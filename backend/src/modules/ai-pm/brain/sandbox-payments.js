// WS-D: payments in the Test lab (Admin → AI PM Control → Test lab).
//
// A made-up Razorpay (no network, no money) behind the REAL payment link service
// (payments/installment-links.js) and the REAL recordProjectInstallmentPayment, both on the sandbox
// database. "Client pays" pays the open link at the made-up Razorpay and sends its webhook, signed with a
// Test lab secret, through the real signature check: the same path a real payment takes.
//
//   preparePaymentPlan(world, { projectId, proposalId, serviceKey, serviceName })
//       the sample project gets a price (₹50,000), its service's default payment plan (Admin → Services)
//       and the first payment already made (the AI PM starts after it)
//   createSandboxPayments({ world, now, projectId, logger })
//       → { service, razorpay, pay(engine, aiProjectId) }  service = the engine's deps.payments
//   createSandboxRazorpay({ now })   the made-up Razorpay client (paymentLink.create/fetch/cancel, payments.fetch)

import { createHmac } from "node:crypto";
import { createInstallmentLinkService, loadProjectForPlan, planForProject, PAYMENT_LINK_STATUS } from "../payments/installment-links.js";
import { recordProjectInstallmentPayment } from "../../../services/project-installment-payment.service.js";
import { recordProjectExtraPayment } from "../payments/extra-links.js"; // round 5 (P5)
import { formatRupees, installmentAmounts } from "../payments/payment-points.js";
import { clonePaymentPlan, defaultPaymentPlanFor } from "../../projects/service-payment-plan.js";

export const SANDBOX_PROJECT_AMOUNT = 50000;
export const SANDBOX_REVIEWS_URL = "https://example.com/catalance-reviews";
const SANDBOX_WEBHOOK_SECRET = "test_lab_webhook_secret";
const SANDBOX_FRONTEND_URL = "https://catalance.in";

const quiet = { info() {}, warn() {}, error() {}, log() {}, debug() {} };
const view = (value) => structuredClone(value);

/** A made-up Razorpay client: links and payments live in this object only. */
export const createSandboxRazorpay = ({ now = () => Date.now() } = {}) => {
  const links = new Map();
  const payments = new Map();
  let linkCount = 0;
  let paymentCount = 0;
  const notFound = () => Object.assign(new Error("The id provided does not exist"), { statusCode: 400, error: { description: "The id provided does not exist" } });
  return {
    links,
    paymentRecords: payments, // the made-up payments by id (payments.fetch reads them)
    paymentLink: {
      create: async (payload = {}) => {
        linkCount += 1;
        const id = `plink_testlab_${linkCount}`;
        const link = {
          id,
          short_url: `https://rzp.io/i/testlab${linkCount}`,
          status: "created",
          amount: payload.amount,
          amount_paid: 0,
          currency: payload.currency || "INR",
          reference_id: payload.reference_id,
          description: payload.description,
          notes: { ...(payload.notes || {}) },
          expire_by: payload.expire_by,
          payments: [],
          created_at: Math.floor(Number(now()) / 1000),
        };
        links.set(id, link);
        return view(link);
      },
      fetch: async (id) => {
        const link = links.get(id);
        if (!link) throw notFound();
        return view(link);
      },
      cancel: async (id) => {
        const link = links.get(id);
        if (!link) throw notFound();
        if (link.status !== "created") throw Object.assign(new Error(`The payment link is ${link.status}`), { error: { description: `The payment link is ${link.status}` } });
        link.status = "cancelled";
        return view(link);
      },
    },
    payments: {
      fetch: async (id) => {
        const payment = payments.get(id);
        if (!payment) throw notFound();
        return view(payment);
      },
    },
    /** The client pays the whole link (Test lab only). → { link, payment } or null when it is not open. */
    payLink: (id) => {
      const link = links.get(id);
      if (!link || link.status !== "created") return null;
      paymentCount += 1;
      const payment = { id: `pay_testlab_${paymentCount}`, entity: "payment", status: "captured", amount: link.amount, currency: "INR", method: "upi", notes: { ...link.notes } };
      payments.set(payment.id, payment);
      link.status = "paid";
      link.amount_paid = link.amount;
      link.payments = [{ payment_id: payment.id, amount: link.amount, status: "captured", method: "upi" }];
      return { link: view(link), payment: view(payment) };
    },
  };
};

/** The sample project's money: a price, the service's default plan, the first payment made. */
export const preparePaymentPlan = async (world, { projectId, proposalId, serviceKey = null, serviceName = null } = {}) => {
  const plan = clonePaymentPlan(defaultPaymentPlanFor(serviceKey || "", serviceName || ""));
  await world.proposal.update({ where: { id: proposalId }, data: { amount: SANDBOX_PROJECT_AMOUNT } });
  await world.project.update({ where: { id: projectId }, data: { paymentPlan: plan, spent: 0 } });
  const resolved = planForProject(await loadProjectForPlan(world, projectId));
  const first = resolved?.installments?.[0];
  const spent = first && Number(first.dueAfterCompletedPhases) === 0 ? Number(first.amount) || 0 : 0;
  await world.project.update({ where: { id: projectId }, data: { spent } });
  return { plan, spent, totalAmount: resolved?.totalAmount ?? SANDBOX_PROJECT_AMOUNT };
};

export const createSandboxPayments = ({ world, now = () => new Date(), projectId, logger = quiet, onNotify = null } = {}) => {
  const razorpay = createSandboxRazorpay({ now: () => new Date(now()).getTime() });
  const alerts = [];
  let websitePayments = 0;
  const deps = {
    notifyUser: async () => {
      if (typeof onNotify === "function") onNotify();
      return null;
    },
    syncOpenToWork: async () => null,
    onPaymentSucceeded: async () => null, // the Test lab runs the AI PM's payment check itself, right after
  };
  const record = (options) => recordProjectInstallmentPayment({ prisma: world, ...options, guardConcurrent: true, deps });

  const service = createInstallmentLinkService({
    prisma: world,
    razorpay,
    webhookSecret: SANDBOX_WEBHOOK_SECRET,
    frontendUrl: SANDBOX_FRONTEND_URL,
    now: () => new Date(now()).getTime(),
    logger,
    recordPayment: record,
    // Round 5 (P5): a paid extra work link (2001 to 2999), recorded as production does (real-service.js).
    recordExtraPayment: (args) => recordProjectExtraPayment({ prisma: world, now, logger, ...args, deps: { notifyUser: deps.notifyUser } }),
    alertTeam: async (alert) => {
      alerts.push(alert);
    },
    getLegalName: async () => "Catalance",
  });

  const openLink = () =>
    (world.projectPaymentLink?.rows || [])
      .filter((row) => row.projectId === projectId && row.status === PAYMENT_LINK_STATUS.CREATED)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0] || null;

  /**
   * "Client pays": the open link is paid at the made-up Razorpay and its signed webhook goes through the
   * real check; with no open link the client pays the part due on the website (same record). Then the AI
   * PM's payment check runs, as the payment hook does in production.
   * → { changes?: string[], problem?: string }
   */
  const pay = async (engine, aiProjectId) => {
    const link = openLink();
    if (link) {
      const paid = razorpay.payLink(link.razorpayLinkId);
      if (!paid) return { problem: "The payment link could not be paid in the Test lab." };
      const rawBody = JSON.stringify({
        entity: "event",
        event: "payment_link.paid",
        payload: { payment_link: { entity: paid.link }, payment: { entity: paid.payment } },
        created_at: Math.floor(new Date(now()).getTime() / 1000),
      });
      const signature = createHmac("sha256", SANDBOX_WEBHOOK_SECRET).update(rawBody).digest("hex");
      const result = await service.handleWebhook({ rawBody, signature });
      if (!result?.recorded) return { problem: `The payment came in but was not counted (${String(result?.reason || "not recorded").replace(/_/g, " ")}).` };
      await engine.checkPayments(aiProjectId, { trigger: "test_lab" });
      return {
        changes: [`The client paid ${formatRupees(link.totalAmount)} (${link.label || `payment ${link.installment}`}, GST included) with the payment link. Test lab: a made-up Razorpay payment, no money moved.`],
      };
    }
    const plan = planForProject(await loadProjectForPlan(world, projectId));
    const due = plan?.nextDueInstallment || null;
    if (!due || Number(due.sequence) <= 1) return { problem: "No payment was due at this point." };
    websitePayments += 1;
    try {
      await record({ projectId, expectedSequence: due.sequence, razorpayPaymentId: `pay_testlab_web_${websitePayments}`, source: "website" });
    } catch (error) {
      return { problem: `The payment was not counted (${String(error?.code || error?.message || error).replace(/_/g, " ").toLowerCase()}).` };
    }
    await engine.checkPayments(aiProjectId, { trigger: "test_lab" });
    return {
      changes: [`No payment link was open, so the client paid ${formatRupees(installmentAmounts(due).total)} (${due.label || `payment ${due.sequence}`}, GST included) on the website. Test lab: no money moved.`],
    };
  };

  return { service, razorpay, alerts, pay };
};
