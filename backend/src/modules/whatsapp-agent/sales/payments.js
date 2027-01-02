// WhatsApp sales flow, part D: the first 20% (+18% GST) paid from WhatsApp BEFORE an expert is hired.
// Contract: CONTRACTS.md "D". Data: model WhatsAppPrepayment (prisma/schema.prisma).
//
// Why a separate record: on the website the expert is hired first and the client pays after (expert accepts, or the
// client hires an older QUOTED expert → ACCEPTED → AWAITING_PAYMENT → Pay & Start → IN_PROGRESS). Many existing rules
// key off Project.spent > 0 (invites stop, the post-hire step is skipped, ...), so the WhatsApp prepayment never
// touches Project.spent until the hire. At hire (`applyOnHire`, triggered by `onProposalEvent` when a proposal moves
// to ACCEPTED) it is applied through the same steps as the website's verifyUpfrontPayment success path.
//
// Statuses: CREATED → PAID → APPLIED; CREATED → EXPIRED | CANCELLED | FAILED (FAILED may still turn PAID later);
// PAID | MISMATCH → REFUND_PENDING → REFUNDED; PAID → MISMATCH (amount/plan check failed at hire, team alerted).
//
// Callback URL rule (see resolveCallbackUrl): WHATSAPP_SALES_CALLBACK_BASE_URL, else the first FRONTEND_URL
// (default https://catalance.in), + "/api" (both deployments serve the backend under <site>/api: the VPS proxies /api,
// catalance.org's vercel.json rewrites /api/* to the backend, and the website's api-client uses same-origin /api)
// + "/whatsapp-agent/sales/pay/callback".
//
// Importing this file has no side effects and loads no env/DB: real dependencies are loaded lazily in getPrepaymentService().

import crypto from "crypto";
import razorpayUtils from "razorpay/dist/utils/razorpay-utils.js";
import { getAcceptedProposal, normalizeProjectAmount, readProjectGstRate, resolveProjectPaymentPlan } from "../../projects/project-payment-plan.js";
import {
  QUOTE_PRICING_PLAN_VERSION,
  resolveClientPriceForProposal,
  resolveFreelancerPayFromClientPrice,
  resolveProposalAmountFromClientPrice,
  usesQuotePricing,
} from "../../projects/project-pricing.js";
import { ENV, GST_RATE, INSTALLMENTS, SETTING_KEYS } from "./constants.js";
import { buildReceiptEmail } from "./receipt.js";
import { resolveFrontendUrl } from "../config.js";

const { validatePaymentVerification, validateWebhookSignature } = razorpayUtils;

// ------------------------------------------------------------------ constants
export const PREPAYMENT_STATUS = Object.freeze({
  CREATED: "CREATED",
  PAID: "PAID",
  APPLIED: "APPLIED",
  EXPIRED: "EXPIRED",
  CANCELLED: "CANCELLED",
  FAILED: "FAILED",
  MISMATCH: "MISMATCH",
  REFUND_PENDING: "REFUND_PENDING",
  REFUNDED: "REFUNDED",
});
const S = PREPAYMENT_STATUS;

/** Statuses where money is held (or a live pay link exists) for the project: never delete such a project. */
export const PREPAYMENT_HOLD_STATUSES = Object.freeze([S.CREATED, S.PAID, S.MISMATCH, S.REFUND_PENDING]);
const MONEY_HELD_STATUSES = Object.freeze([S.PAID, S.APPLIED, S.MISMATCH, S.REFUND_PENDING]);
const PAID_LIKE_STATUSES = Object.freeze([S.PAID, S.APPLIED, S.REFUND_PENDING, S.REFUNDED, S.MISMATCH]);
const OPEN_OR_CLOSED_STATUSES = Object.freeze([S.CREATED, S.FAILED, S.EXPIRED, S.CANCELLED]);

export const SALES_PAY_MOUNT_PATH = "/api/whatsapp-agent/sales/pay";
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_LINK_TTL_MS = 7 * DAY_MS;
const DEFAULT_POLL_WINDOW_MS = DAY_MS;
const DEFAULT_FAIL_GRACE_MS = 5 * 60 * 1000;
const STALE_REFUND_LOCK_MS = 2 * 60 * 1000;
const SYNTHETIC_EMAIL_PATTERN = /@(phone\.)?catalance\.(local|internal|invalid)$/i; // platform.js createWhatsappUser + meta-capi-payload
const PLACEHOLDER_EMAILS = new Set(["void@razorpay.com"]);

export class PrepaymentError extends Error {
  constructor(code, message, details = undefined) {
    super(message || code);
    this.name = "PrepaymentError";
    this.code = code;
    this.details = details;
  }
}

// ------------------------------------------------------------------ small helpers
const digits = (value) => String(value || "").replace(/\D/g, "");
const upper = (value) => String(value || "").trim().toUpperCase();
const isPlainObject = (value) => value && typeof value === "object" && !Array.isArray(value);
const notesOf = (row) => (isPlainObject(row?.notes) ? row.notes : {});
const mergeNotes = (row, patch) => ({ ...notesOf(row), ...patch });
export const toPaise = (rupees) => Math.round(Number(rupees || 0) * 100);

export const isSyntheticEmail = (email) => {
  const value = String(email || "").trim().toLowerCase();
  return !value || SYNTHETIC_EMAIL_PATTERN.test(value);
};

/** A real, usable payer email from Razorpay (lowercased) or null. */
export const cleanPayerEmail = (email) => {
  const value = String(email || "").trim().toLowerCase();
  if (!value || value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return null;
  if (PLACEHOLDER_EMAILS.has(value) || SYNTHETIC_EMAIL_PATTERN.test(value)) return null;
  return value;
};

const toE164India = (phone) => {
  let value = digits(phone).replace(/^00/, "");
  if (value.length === 11 && value.startsWith("0")) value = value.slice(1);
  if (value.length === 10) value = `91${value}`;
  return value.length >= 11 && value.length <= 15 ? `+${value}` : null;
};

/** Razorpay reference_id: unique, ≤ 40 chars ("wsp_<last 10 of project id>_<time36><rand>"). */
export const buildReferenceId = ({ projectId, now = Date.now(), random = crypto.randomBytes } = {}) => {
  const tail = String(projectId || "x").replace(/[^A-Za-z0-9]/g, "").slice(-10) || "x";
  const rand = random(3).toString("hex");
  return `wsp_${tail}_${Number(now).toString(36)}${rand}`.slice(0, 40);
};

export const resolveCallbackUrl = (source = process.env) => {
  const override = String(source?.WHATSAPP_SALES_CALLBACK_BASE_URL || "").trim().replace(/\/+$/, "");
  if (/\/pay\/callback$/i.test(override)) return override;
  const base = override || resolveFrontendUrl(source);
  const apiBase = /\/api$/i.test(base) ? base : `${base}/api`;
  return `${apiBase}/whatsapp-agent/sales/pay/callback`;
};

/**
 * Installment 1 for `clientPrice` = exactly what project-payment-plan.js will charge after the hire.
 * The project is priced as it will be at hire: invites upgrade a project without live offers to quote pricing (v3),
 * like proposal-auto-send.service.js does. Returns the plan's numbers (and the plain 20% + GST for comparison).
 */
export const computeFirstInstallment = ({ project = {}, clientPrice }) => {
  const price = normalizeProjectAmount(clientPrice);
  const simpleBase = Math.round(price * INSTALLMENTS[0]);
  // round 8 (B4): the project's own GST decision (0 for an export project: a client outside India with
  // the admin's "No GST for clients outside India" on when the proposal was made); else 18% as before.
  const gstRate = project && typeof project === "object" ? readProjectGstRate(project) : GST_RATE;
  const simpleGst = Math.round(simpleBase * gstRate);
  const simple = { base: simpleBase, gst: simpleGst, total: simpleBase + simpleGst, percentage: Math.round(INSTALLMENTS[0] * 100) };

  let plan = null;
  try {
    const proposals = Array.isArray(project?.proposals) ? project.proposals : [];
    const hasLiveOffers = proposals.some((proposal) => ["PENDING", "QUOTED", "ACCEPTED"].includes(upper(proposal?.status)));
    const pricingProject = !usesQuotePricing(project) && !hasLiveOffers ? { ...project, paymentPlanVersion: QUOTE_PRICING_PLAN_VERSION } : { ...project };
    const preview = resolveProjectPaymentPlan({
      ...pricingProject,
      spent: 0,
      paymentStatus: null,
      isSubAdminAssignment: false,
      proposals: [{ id: "prepayment-preview", status: "ACCEPTED", amount: resolveProposalAmountFromClientPrice(pricingProject, price) }],
    });
    const first = preview?.installments?.[0];
    if (first && Number(first.sequence) === 1) {
      plan = {
        base: first.amount,
        gst: first.gstAmount,
        total: first.totalWithGst,
        percentage: first.percentage,
        planVersion: pricingProject.paymentPlanVersion || "v1",
        clientPrice: preview.totalAmount,
        gstRate: preview.gstRate, // round 8 (B4)
      };
    }
  } catch {
    plan = null;
  }

  const matches = Boolean(plan) && plan.base === simple.base && plan.gst === simple.gst && plan.total === simple.total;
  return { amounts: plan || simple, simple, plan, matches };
};

// ------------------------------------------------------------------ service
export const createPrepaymentService = ({
  prisma,
  razorpay = null,
  settings = null,
  leadStore = null,
  now = () => Date.now(),
  logger = console,
  callbackUrl = null,
  frontendUrl = null,
  keySecret = undefined, // Razorpay key secret for the callback signature (default: razorpay.key_secret)
  webhookSecret = undefined, // default: process.env.RAZORPAY_WEBHOOK_SECRET at call time
  sendEmail = null, // ({ to, subject, title, html, text }) → boolean (lib/email-service.js sendEmail)
  metaEvents = null, // { sendPurchase({ lead, prepayment }) }
  hire = {}, // { handleProjectPaymentSucceeded, syncFreelancerOpenToWorkStatus, notifyUser } (the website's own functions)
  alertTeam = null, // ({ lead, project, prepayment, subject, details }) → Promise
  listeners = null, // { paid: Set, failed: Set } (shared with the lazy singleton)
  linkTtlMs = DEFAULT_LINK_TTL_MS,
  pollWindowMs = DEFAULT_POLL_WINDOW_MS,
  failGraceMs = DEFAULT_FAIL_GRACE_MS,
  random = crypto.randomBytes,
  getBotTexts = null, // (lang) → Bot Control t (bot-texts.js): the receipt's words and payment plan; none = built in
} = {}) => {
  if (!prisma?.whatsAppPrepayment) throw new Error("createPrepaymentService needs a Prisma client with the whatsAppPrepayment model");
  const table = prisma.whatsAppPrepayment;
  const subs = listeners || { paid: new Set(), failed: new Set() };
  let teamAlert = alertTeam;
  const log = logger || console;
  const nowDate = () => new Date(now());
  const getKeySecret = () => (keySecret !== undefined ? keySecret : razorpay?.key_secret) || "";
  const getWebhookSecret = () =>
    String((webhookSecret !== undefined ? webhookSecret : process.env[ENV.RAZORPAY_WEBHOOK_SECRET]) || "").trim();

  const getSetting = async (key, fallback = {}) => {
    try {
      return (await settings?.get?.(key)) || fallback;
    } catch (error) {
      log.warn?.(`[sales/pay] settings ${key} unavailable:`, error?.message || error);
      return fallback;
    }
  };

  const findById = (id) => (id ? table.findUnique({ where: { id: String(id) } }) : null);

  const findLead = async (prepayment) => {
    if (!leadStore || !prepayment) return null;
    try {
      const leadId = notesOf(prepayment).leadId;
      return (
        (leadId ? await leadStore.getById(leadId) : null) ||
        (await leadStore.getByProjectId(prepayment.projectId)) ||
        (prepayment.phone ? await leadStore.get(prepayment.phone) : null) ||
        null
      );
    } catch (error) {
      log.warn?.("[sales/pay] lead lookup failed:", error?.message || error);
      return null;
    }
  };

  const addLeadEvent = async (lead, type, data = {}) => {
    if (!leadStore || !lead?.id) return;
    try {
      await leadStore.addEvent(lead.id, type, data);
    } catch (error) {
      log.warn?.(`[sales/pay] could not record ${type}:`, error?.message || error);
    }
  };

  const notifyTeam = async ({ prepayment, lead = null, project = null, subject, details }) => {
    log.error?.(`[sales/pay] ${subject}: ${details}`);
    if (typeof teamAlert !== "function") return;
    try {
      await teamAlert({ lead, project, prepayment, subject, details });
    } catch (error) {
      log.warn?.("[sales/pay] team alert failed:", error?.message || error);
    }
  };

  const emit = async (set, payload, label) => {
    for (const fn of [...set]) {
      try {
        await fn(payload);
      } catch (error) {
        log.error?.(`[sales/pay] ${label} listener failed:`, error?.message || error);
      }
    }
  };

  const describeRazorpayError = (error) =>
    String(error?.error?.description || error?.description || error?.message || error || "Razorpay error").slice(0, 300);

  // ---------------------------------------------------------------- state transitions (atomic, listeners fire once)
  const touch = async (prepayment) => {
    try {
      await table.updateMany({ where: { id: prepayment.id }, data: { lastCheckedAt: nowDate() } });
    } catch {
      // best effort
    }
  };

  const afterPaid = async (prepayment, { payment = null, via }) => {
    const lead = await findLead(prepayment);
    await addLeadEvent(lead, "prepayment_paid", { prepaymentId: prepayment.id, paymentId: prepayment.razorpayPaymentId, total: prepayment.totalAmount, via });
    // The chat confirmation first (spec: within 10 seconds), then the email/receipt/Meta work.
    await emit(subs.paid, { prepayment, lead }, "onPaid");

    let paymentEntity = payment;
    if (!paymentEntity && prepayment.razorpayPaymentId && razorpay?.payments?.fetch) {
      try {
        paymentEntity = await razorpay.payments.fetch(prepayment.razorpayPaymentId);
      } catch {
        paymentEntity = null;
      }
    }
    await Promise.allSettled([
      handlePayerEmailAndReceipt(prepayment, paymentEntity, lead),
      metaEvents?.sendPurchase ? metaEvents.sendPurchase({ lead, prepayment }) : null,
    ]);
  };

  const handlePayerEmailAndReceipt = async (prepayment, payment, lead) => {
    try {
      const payerEmail = cleanPayerEmail(payment?.email);
      const user = prepayment.userId
        ? await prisma.user.findUnique({ where: { id: prepayment.userId }, select: { id: true, email: true, fullName: true } })
        : null;

      let savedEmail = false;
      if (user && payerEmail && isSyntheticEmail(user.email)) {
        const taken = await prisma.user.findUnique({ where: { email: payerEmail }, select: { id: true } });
        if (!taken) {
          try {
            await prisma.user.update({ where: { id: user.id }, data: { email: payerEmail } });
            savedEmail = true;
          } catch (error) {
            log.warn?.("[sales/pay] could not save the payer email:", error?.code || error?.message || error);
          }
        }
      }

      const to = payerEmail || (user?.email && !isSyntheticEmail(user.email) ? user.email : null);
      if (!to || typeof sendEmail !== "function") {
        await addLeadEvent(lead, "receipt_skipped", { prepaymentId: prepayment.id, reason: to ? "no_sender" : "no_email", savedEmail });
        return;
      }
      const language = lead?.language || "en";
      // The project with the plan it is billed by (its copy, or none for an older project: the V1 plan).
      // A Prisma client without the paymentPlan column reads id and title only: billing then follows V1 too.
      const where = { id: prepayment.projectId };
      const [company, project, botT] = await Promise.all([
        getSetting(SETTING_KEYS.COMPANY, {}),
        Promise.resolve()
          .then(() => prisma.project.findUnique({ where, select: { id: true, title: true, paymentPlan: true, paymentPlanVersion: true } }))
          .catch(() => prisma.project.findUnique({ where, select: { id: true, title: true } }))
          .catch(() => null),
        Promise.resolve()
          .then(() => (typeof getBotTexts === "function" ? getBotTexts(language) : null))
          .catch(() => null),
      ]);
      const mail = buildReceiptEmail({
        prepayment,
        project,
        company,
        language,
        frontendUrl,
        name: lead?.displayName || user?.fullName || "",
        now,
        t: typeof botT === "function" ? botT : null,
        adSpendNote: Boolean(lead?.options?.adSpendNote),
        serviceKey: lead?.brief?.services?.[0] || null,
      });
      // Replies go to the admin's invoice email (Admin → Sales Bot → Company) when it is set.
      const replyTo = String(company?.invoiceFromEmail || "").trim();
      const sent = await sendEmail({ to, subject: mail.subject, title: mail.title, html: mail.html, text: mail.text, ...(replyTo ? { replyTo } : {}), emailKey: "client.payment_receipt" }); // round 4 (E2): locked
      await addLeadEvent(lead, "receipt_sent", { prepaymentId: prepayment.id, sent: Boolean(sent), savedEmail });
    } catch (error) {
      log.warn?.("[sales/pay] receipt failed:", error?.message || error);
    }
  };

  /**
   * → PAID. Only the caller that wins the update fires the side effects. Also from FAILED / EXPIRED / CANCELLED: the
   * caller has verified with Razorpay that the money arrived (e.g. the old link was paid while being replaced), and a
   * verified payment is never dropped.
   */
  const markPaid = async (prepayment, { paymentId, payment = null, via }) => {
    const at = nowDate();
    let result;
    try {
      result = await table.updateMany({
        where: { id: prepayment.id, status: { in: OPEN_OR_CLOSED_STATUSES } },
        data: { status: S.PAID, razorpayPaymentId: String(paymentId), paidAt: at, lastCheckedAt: at, notes: mergeNotes(prepayment, { paidVia: via }) },
      });
    } catch (error) {
      log.error?.("[sales/pay] could not mark paid:", error?.code || error?.message || error);
      return { fired: false, prepayment: await findById(prepayment.id) };
    }
    const fresh = await findById(prepayment.id);
    if (!result?.count) return { fired: false, prepayment: fresh };
    await afterPaid(fresh, { payment, via });
    return { fired: true, prepayment: fresh };
  };

  /** CREATED → EXPIRED | CANCELLED | FAILED. onFailed fires once, never for a link we replaced ourselves. */
  const markClosed = async (prepayment, status, { via, reason = null }) => {
    const result = await table.updateMany({
      where: { id: prepayment.id, status: S.CREATED },
      data: { status, lastCheckedAt: nowDate(), notes: mergeNotes(prepayment, { closedVia: via, ...(reason ? { closedReason: reason } : {}) }) },
    });
    const fresh = await findById(prepayment.id);
    if (!result?.count) return { changed: false, prepayment: fresh };
    const replacedByUs = Boolean(notesOf(fresh).superseded || notesOf(fresh).superseding);
    if (!replacedByUs) {
      const lead = await findLead(fresh);
      await addLeadEvent(lead, "prepayment_failed", { prepaymentId: fresh.id, status, via });
      await emit(subs.failed, { prepayment: fresh, lead }, "onFailed");
    }
    return { changed: true, prepayment: fresh };
  };

  const flagPaidCheckFailed = async (prepayment, reason, details = {}) => {
    if (notesOf(prepayment).paidCheckFailed) return;
    try {
      await table.updateMany({ where: { id: prepayment.id }, data: { notes: mergeNotes(prepayment, { paidCheckFailed: { reason, ...details, at: nowDate().toISOString() } }) } });
    } catch {
      // best effort
    }
    const lead = await findLead(prepayment);
    await notifyTeam({
      prepayment,
      lead,
      subject: "WhatsApp 20% payment failed the amount check",
      details: `Prepayment ${prepayment.id} (project ${prepayment.projectId}, link ${prepayment.paymentLinkId}): ${reason}. Expected ₹${prepayment.totalAmount}. Not marked as paid; please check in Razorpay.`,
    });
  };

  // ---------------------------------------------------------------- Razorpay verification
  /** Confirms with Razorpay that the link is paid with exactly totalAmount. Fetches what was not given. */
  const verifyPaid = async (prepayment, { link = null, payment = null, paymentId = null } = {}) => {
    const expected = toPaise(prepayment.totalAmount);
    const linkEntity = link || (await razorpay.paymentLink.fetch(prepayment.paymentLinkId));
    if (String(linkEntity?.status || "").toLowerCase() !== "paid") return { ok: false, reason: `link_${linkEntity?.status || "unknown"}` };
    if (linkEntity?.id && linkEntity.id !== prepayment.paymentLinkId) return { ok: false, reason: "link_mismatch" };
    if (Number(linkEntity.amount) !== expected || Number(linkEntity.amount_paid) !== expected) {
      return { ok: false, reason: "amount_mismatch", details: { expected, linkAmount: Number(linkEntity.amount), amountPaid: Number(linkEntity.amount_paid) } };
    }
    const linkPayments = Array.isArray(linkEntity.payments) ? linkEntity.payments.filter(Boolean) : [];
    const captured = linkPayments.find((entry) => ["captured", "authorized"].includes(String(entry.status || "").toLowerCase()));
    const resolvedPaymentId = String(paymentId || payment?.id || captured?.payment_id || "").trim();
    if (!resolvedPaymentId) return { ok: false, reason: "no_payment" };
    if (linkPayments.length && !linkPayments.some((entry) => entry.payment_id === resolvedPaymentId)) return { ok: false, reason: "payment_not_in_link" };
    const paymentEntity = payment && payment.id === resolvedPaymentId ? payment : await razorpay.payments.fetch(resolvedPaymentId);
    if (!["captured", "authorized"].includes(String(paymentEntity?.status || "").toLowerCase())) return { ok: false, reason: "payment_not_captured" };
    if (Number(paymentEntity.amount) !== expected || upper(paymentEntity.currency || "INR") !== "INR") {
      return { ok: false, reason: "amount_mismatch", details: { expected, paymentAmount: Number(paymentEntity.amount) } };
    }
    return { ok: true, paymentId: resolvedPaymentId, payment: paymentEntity, link: linkEntity };
  };

  const firstFailureAt = (prepayment, link) => {
    const times = [];
    const noted = Date.parse(notesOf(prepayment).failedAt || "");
    if (Number.isFinite(noted)) times.push(noted);
    for (const entry of Array.isArray(link?.payments) ? link.payments : []) {
      if (String(entry?.status || "").toLowerCase() === "failed") {
        const at = Number(entry.created_at) * 1000;
        times.push(Number.isFinite(at) && at > 0 ? at : now());
      }
    }
    return times.length ? Math.min(...times) : null;
  };

  /** One check of a link with Razorpay; applies the result. */
  const syncFromRazorpay = async (prepayment, { via, paymentIdHint = null } = {}) => {
    if (!razorpay?.paymentLink?.fetch) return { changed: false, status: prepayment.status, reason: "razorpay_not_configured" };
    const link = await razorpay.paymentLink.fetch(prepayment.paymentLinkId);
    const linkStatus = String(link?.status || "").toLowerCase();
    if (linkStatus === "paid") {
      const check = await verifyPaid(prepayment, { link, paymentId: paymentIdHint });
      if (!check.ok) {
        await flagPaidCheckFailed(prepayment, check.reason, check.details);
        return { changed: false, status: prepayment.status, reason: check.reason };
      }
      const result = await markPaid(prepayment, { paymentId: check.paymentId, payment: check.payment, via });
      return { changed: result.fired, status: result.prepayment?.status || S.PAID, prepayment: result.prepayment };
    }
    if (linkStatus === "expired" || linkStatus === "cancelled") {
      const result = await markClosed(prepayment, linkStatus === "expired" ? S.EXPIRED : S.CANCELLED, { via });
      return { changed: result.changed, status: result.prepayment?.status, prepayment: result.prepayment };
    }
    const failedAt = firstFailureAt(prepayment, link);
    if (prepayment.status === S.CREATED && failedAt && now() - failedAt >= failGraceMs) {
      const result = await markClosed(prepayment, S.FAILED, { via, reason: "payment_failed" });
      return { changed: result.changed, status: result.prepayment?.status, prepayment: result.prepayment };
    }
    await touch(prepayment);
    return { changed: false, status: prepayment.status };
  };

  // ---------------------------------------------------------------- createLink
  // paymentPlan: the plan copied onto the project from its service, so the 20% link charges its first part
  // (computeFirstInstallment → project-payment-plan.js). A Prisma client made before that column existed
  // refuses the field: the project is read again without it (the V1 plan, as before).
  const LINK_PROJECT_SELECT = Object.freeze({
    id: true,
    title: true,
    status: true,
    spent: true,
    ownerId: true,
    paymentPlanVersion: true,
    proposals: { select: { id: true, status: true } },
  });
  const loadProjectForLink = async (projectId) => {
    try {
      return await prisma.project.findUnique({ where: { id: projectId }, select: { ...LINK_PROJECT_SELECT, paymentPlan: true } });
    } catch (error) {
      if (/paymentPlan/i.test(String(error?.message || ""))) {
        try {
          return await prisma.project.findUnique({ where: { id: projectId }, select: LINK_PROJECT_SELECT });
        } catch (retryError) {
          log.warn?.("[sales/pay] project lookup failed:", retryError?.message || retryError);
          return null;
        }
      }
      log.warn?.("[sales/pay] project lookup failed:", error?.message || error);
      return null;
    }
  };

  const linkResult = (prepayment, extra = {}) => ({
    prepayment,
    shortUrl: prepayment.shortUrl,
    amounts: { base: prepayment.baseAmount, gst: prepayment.gstAmount, total: prepayment.totalAmount },
    ...extra,
  });

  const isLinkFresh = (prepayment) => {
    const expireBy = Number(notesOf(prepayment).expireBy) * 1000;
    const expiresAt = Number.isFinite(expireBy) && expireBy > 0 ? expireBy : new Date(prepayment.createdAt).getTime() + linkTtlMs;
    return expiresAt - now() > 60 * 60 * 1000; // more than an hour left
  };

  /** Cancels a link we are replacing (retry / new price). Marked first, so its "cancelled" never fires onFailed. */
  const supersede = async (old, reason) => {
    if (![S.CREATED, S.FAILED].includes(old.status)) return;
    await table.updateMany({ where: { id: old.id }, data: { notes: mergeNotes(old, { superseding: reason }) } });
    const marked = { ...old, notes: mergeNotes(old, { superseding: reason }) };
    try {
      await razorpay.paymentLink.cancel(old.paymentLinkId);
    } catch (error) {
      // Already paid / expired / cancelled at Razorpay: sync it, and never create a second link for a paid one.
      let sync = null;
      try {
        sync = await syncFromRazorpay(marked, { via: "supersede" });
      } catch {
        sync = null;
      }
      const current = (await findById(old.id)) || marked;
      if (PAID_LIKE_STATUSES.includes(current.status) || sync?.status === S.PAID) {
        throw new PrepaymentError("ALREADY_PAID", "This project is already paid", { prepaymentId: old.id });
      }
      log.warn?.("[sales/pay] could not cancel the old link:", describeRazorpayError(error));
    }
    await table.updateMany({
      where: { id: old.id, status: { in: [S.CREATED, S.FAILED] } },
      data: {
        status: old.status === S.FAILED ? S.FAILED : S.CANCELLED,
        notes: mergeNotes(marked, { superseded: reason, supersededAt: nowDate().toISOString() }),
      },
    });
  };

  const createLink = async ({ lead = null, user = null, project = null, clientPrice, retryOf = null } = {}) => {
    if (!razorpay?.paymentLink?.create) throw new PrepaymentError("RAZORPAY_NOT_CONFIGURED", "Razorpay is not configured");
    const projectId = String(project?.id || lead?.projectId || "").trim();
    if (!projectId) throw new PrepaymentError("INVALID_INPUT", "A project is required");
    const price = normalizeProjectAmount(clientPrice ?? lead?.amount);
    if (!(price > 0)) throw new PrepaymentError("INVALID_INPUT", "A positive client price is required");

    const dbProject = (await loadProjectForLink(projectId)) || (project ? { ...project, id: projectId } : null);
    if (!dbProject) throw new PrepaymentError("NOT_FOUND", "Project not found");
    if (normalizeProjectAmount(dbProject.spent) > 0) throw new PrepaymentError("ALREADY_PAID", "This project is already paid");
    if (getAcceptedProposal(dbProject)) throw new PrepaymentError("ALREADY_HIRED", "An expert is already hired: pay on the website");
    const userId = String(user?.id || lead?.userId || dbProject.ownerId || "").trim();
    if (!userId) throw new PrepaymentError("INVALID_INPUT", "A user is required");
    const phone = digits(lead?.phone || user?.phone || "");

    const check = computeFirstInstallment({ project: dbProject, clientPrice: price });
    if (!check.matches) {
      log.warn?.(`[sales/pay] 20% + GST differs from the payment plan for project ${projectId}; using the plan's numbers`, { simple: check.simple, plan: check.plan });
    }
    const amounts = check.amounts;
    // The admin's legal name (Admin → Sales Bot → Company) on the Razorpay page, else the brand.
    const legalName = String((await getSetting(SETTING_KEYS.COMPANY, {}))?.legalName || "").replace(/\s+/g, " ").trim().slice(0, 120);

    const existing = await table.findMany({ where: { projectId }, orderBy: { createdAt: "desc" } });
    if (existing.some((row) => MONEY_HELD_STATUSES.includes(row.status))) {
      throw new PrepaymentError("ALREADY_PAID", "This project is already paid");
    }

    let retryOfId = null;
    if (retryOf) {
      const oldId = String(typeof retryOf === "string" ? retryOf : retryOf?.id || "");
      const old = existing.find((row) => row.id === oldId) || (await findById(oldId));
      if (!old || old.projectId !== projectId) throw new PrepaymentError("RETRY_INVALID", "Unknown payment link to retry");
      if (old.retryOfId) throw new PrepaymentError("RETRY_LIMIT", "This payment was already retried once");
      const priorRetry = existing.find((row) => row.retryOfId === old.id) || (await table.findFirst({ where: { retryOfId: old.id } }));
      if (priorRetry) {
        // A double tap on "Try again" gets the same retry link back; anything else is a second retry.
        if (priorRetry.status === S.CREATED && priorRetry.totalAmount === amounts.total && isLinkFresh(priorRetry)) {
          return linkResult(priorRetry, { reused: true });
        }
        throw new PrepaymentError("RETRY_LIMIT", "This payment was already retried once");
      }
      await supersede(old, "retry");
      retryOfId = old.id;
    } else {
      const open = existing.filter((row) => row.status === S.CREATED);
      const reusable = open.find((row) => row.totalAmount === amounts.total && row.clientPrice === price && isLinkFresh(row));
      if (reusable) return linkResult(reusable, { reused: true });
      for (const row of open) await supersede(row, "replaced");
    }

    const referenceId = buildReferenceId({ projectId, now: now(), random });
    const expireBy = Math.floor(now() / 1000) + Math.round(linkTtlMs / 1000);
    const title = String(dbProject.title || project?.title || "your project").replace(/\s+/g, " ").trim().slice(0, 120) || "your project";
    const name = [user?.fullName, lead?.displayName].map((value) => String(value || "").trim()).find((value) => value && value !== "WhatsApp User");
    const contact = toE164India(phone);
    const realEmail = user?.email && !isSyntheticEmail(user.email) ? cleanPayerEmail(user.email) : null;
    const customer = {
      ...(name ? { name: name.slice(0, 80) } : {}),
      ...(contact ? { contact } : {}),
      ...(realEmail ? { email: realEmail } : {}), // no email → Razorpay asks for it on the payment page
    };

    const payload = {
      amount: toPaise(amounts.total),
      currency: "INR",
      accept_partial: false,
      reference_id: referenceId,
      description: `${legalName || "Catalance"}: ${amounts.percentage || 20}% to start ${title}`.slice(0, 2048),
      ...(Object.keys(customer).length ? { customer } : {}),
      notify: { sms: false, email: false }, // the chat sends the link
      reminder_enable: false,
      expire_by: expireBy,
      notes: {
        source: "whatsapp_sales",
        prepayment_ref: referenceId,
        project_id: projectId,
        lead_id: String(lead?.id || ""),
        user_id: userId,
        installment: "1",
        base_amount: String(amounts.base),
        gst_amount: String(amounts.gst),
        total_amount: String(amounts.total),
        ...(amounts.gst === 0 && amounts.base > 0 ? { gst_note: "no GST: export of services" } : {}), // round 8 (B4)
      },
      ...(callbackUrl ? { callback_url: callbackUrl, callback_method: "get" } : {}),
    };

    let link;
    try {
      link = await razorpay.paymentLink.create(payload);
    } catch (error) {
      throw new PrepaymentError("RAZORPAY_ERROR", describeRazorpayError(error));
    }
    if (!link?.id || !link?.short_url) throw new PrepaymentError("RAZORPAY_ERROR", "Razorpay did not return a payment link");

    let prepayment;
    try {
      prepayment = await table.create({
        data: {
          projectId,
          userId,
          phone,
          installment: 1,
          referenceId,
          paymentLinkId: link.id,
          shortUrl: link.short_url,
          clientPrice: price,
          baseAmount: amounts.base,
          gstAmount: amounts.gst,
          totalAmount: amounts.total,
          status: S.CREATED,
          retryOfId,
          notes: {
            leadId: lead?.id || null,
            expireBy,
            orderId: link.order_id || null,
            planVersion: check.plan?.planVersion || null,
            planMatchesSimple: check.matches,
            // round 8 (B4): a link made without GST (export of services) says so; the receipt reads it too.
            ...(amounts.gst === 0 && amounts.base > 0 ? { noGst: "export" } : {}),
          },
        },
      });
    } catch (error) {
      try {
        await razorpay.paymentLink.cancel(link.id);
      } catch {
        // nothing more to do; the link expires on its own
      }
      throw error;
    }
    await addLeadEvent(lead, "prepayment_link", { prepaymentId: prepayment.id, total: prepayment.totalAmount, retryOfId });
    return linkResult(prepayment);
  };

  // ---------------------------------------------------------------- callback / webhook / poll
  const confirmFromCallback = async (query = {}) => {
    const q = query || {};
    const pick = (key) => (Array.isArray(q[key]) ? q[key][0] : q[key]);
    const paymentId = String(pick("razorpay_payment_id") ?? "");
    const linkId = String(pick("razorpay_payment_link_id") ?? "");
    const referenceId = String(pick("razorpay_payment_link_reference_id") ?? "");
    const linkStatus = String(pick("razorpay_payment_link_status") ?? "");
    const signature = String(pick("razorpay_signature") ?? "");
    if (!linkId || !signature) return { ok: false, prepayment: null, status: "INVALID", lead: null };

    let valid = false;
    try {
      valid = validatePaymentVerification(
        { payment_link_id: linkId, payment_link_reference_id: referenceId, payment_link_status: linkStatus, payment_id: paymentId },
        signature,
        getKeySecret()
      );
    } catch {
      valid = false;
    }
    if (!valid) return { ok: false, prepayment: null, status: "BAD_SIGNATURE", lead: null };

    const prepayment = await table.findUnique({ where: { paymentLinkId: linkId } });
    if (!prepayment || (referenceId && prepayment.referenceId !== referenceId)) return { ok: false, prepayment: null, status: "UNKNOWN_LINK", lead: null };
    const lead = await findLead(prepayment);
    if (PAID_LIKE_STATUSES.includes(prepayment.status)) {
      return { ok: [S.PAID, S.APPLIED].includes(prepayment.status), prepayment, status: prepayment.status, lead };
    }

    try {
      if (linkStatus.toLowerCase() !== "paid") {
        const sync = await syncFromRazorpay(prepayment, { via: "callback" });
        const current = sync.prepayment || (await findById(prepayment.id));
        return { ok: [S.PAID, S.APPLIED].includes(current?.status), prepayment: current, status: current?.status, lead };
      }
      const check = await verifyPaid(prepayment, { paymentId });
      if (!check.ok) {
        await flagPaidCheckFailed(prepayment, check.reason, check.details);
        return { ok: false, prepayment, status: check.reason === "amount_mismatch" ? "AMOUNT_MISMATCH" : prepayment.status, lead };
      }
      const result = await markPaid(prepayment, { paymentId: check.paymentId, payment: check.payment, via: "callback" });
      const current = result.prepayment || prepayment;
      return { ok: [S.PAID, S.APPLIED].includes(current.status), prepayment: current, status: current.status, lead };
    } catch (error) {
      log.error?.("[sales/pay] callback check failed:", describeRazorpayError(error));
      return { ok: false, prepayment, status: "ERROR", lead };
    }
  };

  const findForWebhook = async ({ linkEntity = null, paymentEntity = null }) => {
    if (linkEntity?.id) {
      const byLink = await table.findUnique({ where: { paymentLinkId: String(linkEntity.id) } });
      if (byLink) return byLink;
    }
    const ref = String(linkEntity?.reference_id || paymentEntity?.notes?.prepayment_ref || "").trim();
    if (ref) {
      const byRef = await table.findUnique({ where: { referenceId: ref } });
      if (byRef) return byRef;
    }
    // payment.failed may carry neither: match the newest open link of this number with the same amount.
    const phone = digits(paymentEntity?.contact);
    if (phone && paymentEntity?.amount) {
      const candidates = await table.findMany({
        where: { status: S.CREATED, createdAt: { gte: new Date(now() - pollWindowMs) } },
        orderBy: { createdAt: "desc" },
        take: 20,
      });
      return candidates.find((row) => digits(row.phone).slice(-10) === phone.slice(-10) && toPaise(row.totalAmount) === Number(paymentEntity.amount)) || null;
    }
    return null;
  };

  const handleWebhook = async ({ rawBody, signature } = {}) => {
    const secret = getWebhookSecret();
    if (!secret) return { ok: false, reason: "disabled" };
    const body = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : String(rawBody ?? "");
    let valid = false;
    try {
      valid = Boolean(signature) && validateWebhookSignature(body, String(signature), secret);
    } catch {
      valid = false;
    }
    if (!valid) return { ok: false, reason: "bad_signature" };

    let payload;
    try {
      payload = JSON.parse(body);
    } catch {
      return { ok: false, reason: "bad_json" };
    }
    const event = String(payload?.event || "");
    const linkEntity = payload?.payload?.payment_link?.entity || null;
    const paymentEntity = payload?.payload?.payment?.entity || null;

    try {
      if (event === "payment_link.paid") {
        const prepayment = await findForWebhook({ linkEntity, paymentEntity });
        if (!prepayment) return { ok: true, event, handled: false, reason: "unknown_link" };
        if (PAID_LIKE_STATUSES.includes(prepayment.status)) return { ok: true, event, handled: true, status: prepayment.status };
        const check = await verifyPaid(prepayment, { link: linkEntity, payment: paymentEntity, paymentId: paymentEntity?.id });
        if (!check.ok) {
          await flagPaidCheckFailed(prepayment, check.reason, check.details);
          return { ok: true, event, handled: false, reason: check.reason };
        }
        const result = await markPaid(prepayment, { paymentId: check.paymentId, payment: check.payment, via: "webhook" });
        return { ok: true, event, handled: true, status: result.prepayment?.status, fired: result.fired };
      }
      if (event === "payment_link.expired" || event === "payment_link.cancelled") {
        const prepayment = await findForWebhook({ linkEntity });
        if (!prepayment) return { ok: true, event, handled: false, reason: "unknown_link" };
        const result = await markClosed(prepayment, event === "payment_link.expired" ? S.EXPIRED : S.CANCELLED, { via: "webhook" });
        return { ok: true, event, handled: true, status: result.prepayment?.status, fired: result.changed };
      }
      if (event === "payment.failed") {
        const prepayment = await findForWebhook({ paymentEntity });
        if (!prepayment) return { ok: true, event, handled: false, reason: "unknown_link" };
        // Not FAILED yet: the lead may retry on the same page. pollOpen marks FAILED after the grace time.
        if (prepayment.status === S.CREATED && !notesOf(prepayment).failedAt) {
          await table.updateMany({
            where: { id: prepayment.id, status: S.CREATED },
            data: { notes: mergeNotes(prepayment, { failedAt: nowDate().toISOString(), failedReason: String(paymentEntity?.error_description || paymentEntity?.error_code || "").slice(0, 200) }) },
          });
        }
        return { ok: true, event, handled: true, status: prepayment.status };
      }
      return { ok: true, event, handled: false, reason: "ignored_event" };
    } catch (error) {
      log.error?.("[sales/pay] webhook failed:", describeRazorpayError(error));
      return { ok: false, event, reason: "error" };
    }
  };

  // Young links are checked on every tick (~20 s), older ones less often (Razorpay rate limits, many open links).
  const isDueForCheck = (prepayment) => {
    if (!prepayment.lastCheckedAt) return true;
    const age = now() - new Date(prepayment.createdAt).getTime();
    const sinceCheck = now() - new Date(prepayment.lastCheckedAt).getTime();
    const interval = age < 30 * 60 * 1000 ? 10 * 1000 : age < 3 * 60 * 60 * 1000 ? 60 * 1000 : 5 * 60 * 1000;
    return sinceCheck >= interval;
  };

  const pollOpen = async ({ limit = 20 } = {}) => {
    if (!razorpay?.paymentLink?.fetch) return 0;
    let rows;
    try {
      rows = await table.findMany({
        where: { status: S.CREATED, createdAt: { gte: new Date(now() - pollWindowMs) } },
        orderBy: { createdAt: "desc" },
        take: Math.max(50, Number(limit) * 5 || 0),
      });
    } catch (error) {
      log.warn?.("[sales/pay] poll query failed:", error?.message || error);
      return 0;
    }
    const due = rows.filter(isDueForCheck).slice(0, Math.max(0, Number(limit) || 0));
    let changed = 0;
    for (const prepayment of due) {
      try {
        const result = await syncFromRazorpay(prepayment, { via: "poll" });
        if (result.changed) changed += 1;
      } catch (error) {
        log.warn?.(`[sales/pay] poll of ${prepayment.id} failed:`, describeRazorpayError(error));
        await touch(prepayment);
      }
    }
    return changed;
  };

  /** Admin "recheck": one Razorpay check now, whatever the age (any link not paid yet). */
  const recheck = async (prepaymentId) => {
    const prepayment = await findById(prepaymentId);
    if (!prepayment) return { ok: false, status: "NOT_FOUND", prepayment: null };
    if (!OPEN_OR_CLOSED_STATUSES.includes(prepayment.status)) return { ok: true, status: prepayment.status, prepayment, changed: false };
    const result = await syncFromRazorpay(prepayment, { via: "recheck" });
    const current = (await findById(prepayment.id)) || prepayment;
    return { ok: true, status: current.status, prepayment: current, changed: Boolean(result.changed), reason: result.reason || null };
  };

  // ---------------------------------------------------------------- applyOnHire
  const markMismatch = async (prepayment, { reason, details = {}, project = null, fromStatus = S.PAID }) => {
    const result = await table.updateMany({
      where: { id: prepayment.id, status: fromStatus },
      data: { status: S.MISMATCH, notes: mergeNotes(prepayment, { mismatch: { reason, ...details, at: nowDate().toISOString() } }) },
    });
    if (result?.count) {
      const lead = await findLead(prepayment);
      await addLeadEvent(lead, "prepayment_mismatch", { prepaymentId: prepayment.id, reason, ...details });
      await notifyTeam({
        prepayment,
        lead,
        project,
        subject: "WhatsApp 20% payment needs a manual check",
        details: `Prepayment ${prepayment.id} (₹${prepayment.totalAmount}, Razorpay ${prepayment.razorpayPaymentId}) for project ${prepayment.projectId} was NOT applied: ${reason}${
          Object.keys(details).length ? ` ${JSON.stringify(details)}` : ""
        }. Apply it by hand or refund it.`,
      });
    }
    return { applied: false, reason };
  };

  const applyOnHire = async ({ projectId, proposalId = null } = {}) => {
    if (!projectId) return { applied: false, reason: "missing_project" };
    const paid = await table.findMany({ where: { projectId: String(projectId), status: S.PAID }, orderBy: { paidAt: "asc" } });
    if (!paid.length) {
      const applied = await table.findFirst({ where: { projectId: String(projectId), status: S.APPLIED } });
      return { applied: false, reason: applied ? "already_applied" : "no_paid_prepayment" };
    }
    const prepayment = paid[0];
    for (const extra of paid.slice(1)) {
      await notifyTeam({
        prepayment: extra,
        subject: "Second WhatsApp 20% payment on one project",
        details: `Project ${projectId} has more than one paid WhatsApp prepayment; ${extra.id} (₹${extra.totalAmount}, Razorpay ${extra.razorpayPaymentId}) must be refunded.`,
      });
    }

    const project = await prisma.project.findUnique({
      where: { id: String(projectId) },
      include: { proposals: { where: { status: "ACCEPTED" }, include: { freelancer: { select: { id: true, fullName: true } } } } },
    });
    if (!project) return { applied: false, reason: "project_not_found" };
    const acceptedProposal = getAcceptedProposal(project);
    if (!acceptedProposal) return { applied: false, reason: "no_accepted_proposal" };
    if (proposalId && String(acceptedProposal.id) !== String(proposalId)) {
      log.warn?.(`[sales/pay] hire event for proposal ${proposalId}, accepted proposal is ${acceptedProposal.id}; applying to the accepted one`);
    }
    if (normalizeProjectAmount(project.spent) > 0) {
      return markMismatch(prepayment, { reason: "project_already_paid", details: { spent: project.spent }, project });
    }

    let paymentPlan = null;
    try {
      paymentPlan = resolveProjectPaymentPlan(project);
    } catch (error) {
      log.warn?.("[sales/pay] payment plan failed:", error?.message || error);
    }
    const installment = paymentPlan?.installments?.[0];
    if (!paymentPlan || !installment || Number(installment.sequence) !== 1 || installment.isPaid) {
      return markMismatch(prepayment, { reason: "no_first_installment", project });
    }
    if (installment.amount !== prepayment.baseAmount || installment.gstAmount !== prepayment.gstAmount || installment.totalWithGst !== prepayment.totalAmount) {
      return markMismatch(prepayment, {
        reason: "amount_mismatch",
        details: {
          expected: { base: installment.amount, gst: installment.gstAmount, total: installment.totalWithGst },
          paid: { base: prepayment.baseAmount, gst: prepayment.gstAmount, total: prepayment.totalAmount },
        },
        project,
      });
    }

    // Claim the prepayment first: only one caller applies it.
    const at = nowDate();
    const claim = await table.updateMany({
      where: { id: prepayment.id, status: S.PAID },
      data: { status: S.APPLIED, appliedAt: at, appliedProposalId: String(acceptedProposal.id) },
    });
    if (!claim?.count) return { applied: false, reason: "already_applied" };

    // Same project update as verifyUpfrontPayment for installment 1, plus the hire step's budget (client price), atomic.
    const baseAmount = installment.amount;
    const totalPaid = installment.totalWithGst;
    const nextSpentAmount = Math.min(paymentPlan.totalAmount, paymentPlan.paidAmount + installment.amount);
    const projectData = { spent: nextSpentAmount, status: "IN_PROGRESS" };
    if (usesQuotePricing(project)) projectData.budget = resolveClientPriceForProposal(project, acceptedProposal);
    let updated;
    try {
      updated = await prisma.project.updateMany({ where: { id: project.id, spent: 0 }, data: projectData });
    } catch (error) {
      await table.updateMany({ where: { id: prepayment.id, status: S.APPLIED }, data: { status: S.PAID, appliedAt: null, appliedProposalId: null } }).catch(() => null);
      log.error?.("[sales/pay] applying the prepayment failed:", error?.message || error);
      return { applied: false, reason: "error" };
    }
    if (!updated?.count) {
      return markMismatch({ ...prepayment, status: S.APPLIED }, { reason: "project_already_paid", project, fromStatus: S.APPLIED });
    }

    const freelancerId = acceptedProposal.freelancerId || null;
    if (freelancerId && typeof hire.syncFreelancerOpenToWorkStatus === "function") {
      await Promise.resolve(hire.syncFreelancerOpenToWorkStatus(freelancerId)).catch(() => null);
    }

    // Expert notification: same text and data as verifyUpfrontPayment (installment 1).
    if (freelancerId && typeof hire.notifyUser === "function") {
      // The expert's share of the installment on every project (a legacy project too: never the client amount).
      const freelancerShareAmount = resolveFreelancerPayFromClientPrice(baseAmount, project);
      try {
        await hire.notifyUser(freelancerId, {
          audience: "freelancer",
          type: "payment",
          title: "Client Payment Completed",
          message: `The client has paid for "${project.title}". The project is now active. Your share for this phase: ₹${freelancerShareAmount.toLocaleString()}.`,
          data: { projectId: project.id, paymentId: prepayment.razorpayPaymentId, installmentSequence: 1, freelancerAmount: freelancerShareAmount },
        });
      } catch (error) {
        log.error?.("[sales/pay] failed to notify the expert after the prepayment:", error?.message || error);
      }
    }

    // PM assignment (budget band, budget already set above), welcome messages, Meta Purchase (same payment id → dedupe).
    let assignment = { manager: null, assigned: false };
    if (typeof hire.handleProjectPaymentSucceeded === "function") {
      try {
        assignment =
          (await hire.handleProjectPaymentSucceeded({
            projectId: project.id,
            installmentSequence: 1,
            paymentId: prepayment.razorpayPaymentId,
            amount: totalPaid,
            userId: project.ownerId,
            req: null,
          })) || assignment;
      } catch (error) {
        log.error?.("[sales/pay] payment success hook failed:", error?.message || error);
      }
    }

    const fresh = (await findById(prepayment.id)) || { ...prepayment, status: S.APPLIED };
    const lead = await findLead(fresh);
    await addLeadEvent(lead, "prepayment_applied", { prepaymentId: fresh.id, proposalId: String(acceptedProposal.id), spent: nextSpentAmount });
    return { applied: true, reason: "applied", prepayment: fresh, assignedManager: assignment?.manager || null };
  };

  /**
   * E's proposal event: an expert was hired on a project with a PAID prepayment → apply it. A hire is the CLIENT
   * (project owner) choosing the expert, or the expert (FREELANCER) accepting the client's proposal.
   */
  const onProposalEvent = async (event = {}) => {
    try {
      if (event?.type !== "proposal.status_changed") return { handled: false, reason: "ignored_type" };
      if (upper(event.toStatus) !== "ACCEPTED") return { handled: false, reason: "ignored_status" };
      const role = upper(event.actorRole);
      const byOwner = Boolean(event.actorId && event.ownerId && String(event.actorId) === String(event.ownerId));
      if (!(role === "CLIENT" || role === "FREELANCER" || byOwner)) return { handled: false, reason: "not_client_hire" };
      if (!event.projectId) return { handled: false, reason: "missing_project" };
      const paid = await table.findFirst({ where: { projectId: String(event.projectId), status: S.PAID }, select: { id: true } });
      if (!paid) return { handled: false, reason: "no_paid_prepayment" };
      const result = await applyOnHire({ projectId: String(event.projectId), proposalId: event.proposalId || null });
      return { handled: true, ...result };
    } catch (error) {
      log.error?.("[sales/pay] proposal event failed:", error?.message || error);
      return { handled: false, reason: "error" };
    }
  };

  // ---------------------------------------------------------------- refunds
  const claimRefundPending = async (prepayment, reason) => {
    const result = await table.updateMany({
      where: { id: prepayment.id, status: { in: [S.PAID, S.MISMATCH] } },
      data: { status: S.REFUND_PENDING, refundRequestedAt: nowDate(), notes: mergeNotes(prepayment, { refundReason: String(reason || "").slice(0, 300), refundFrom: prepayment.status }) },
    });
    if (result?.count) {
      const lead = await findLead(prepayment);
      await addLeadEvent(lead, "refund_requested", { prepaymentId: prepayment.id, reason: String(reason || "").slice(0, 300) });
    }
    return findById(prepayment.id);
  };

  const findExistingRefund = async (prepayment) => {
    try {
      const list = await razorpay.payments.fetchMultipleRefund(prepayment.razorpayPaymentId, { count: 10 });
      const items = Array.isArray(list?.items) ? list.items : [];
      return items.find((item) => item?.id && ["processed", "pending", "created"].includes(String(item.status || "").toLowerCase())) || null;
    } catch {
      return null;
    }
  };

  const approveRefund = async ({ prepaymentId, adminId = null, reason = "" } = {}) => {
    let prepayment = await findById(prepaymentId);
    if (!prepayment) return { ok: false, status: "NOT_FOUND", prepayment: null };
    if (prepayment.status === S.REFUNDED) return { ok: true, status: S.REFUNDED, prepayment };
    if ([S.PAID, S.MISMATCH].includes(prepayment.status)) prepayment = (await claimRefundPending(prepayment, reason || "admin")) || prepayment;
    if (prepayment.status === S.REFUNDED) return { ok: true, status: S.REFUNDED, prepayment };
    if (prepayment.status !== S.REFUND_PENDING) return { ok: false, status: prepayment.status, prepayment, reason: "not_refundable" };
    if (!prepayment.razorpayPaymentId) return { ok: false, status: prepayment.status, prepayment, reason: "no_payment_id" };
    if (!razorpay?.payments?.refund) return { ok: false, status: prepayment.status, prepayment, reason: "razorpay_not_configured" };

    // Lock the Razorpay call with a placeholder refundId (only one caller refunds; a stale lock is taken over).
    const lockToken = `pending:${now()}`;
    let claim = await table.updateMany({ where: { id: prepayment.id, status: S.REFUND_PENDING, refundId: null }, data: { refundId: lockToken } });
    if (!claim?.count && String(prepayment.refundId || "").startsWith("pending:")) {
      const lockedAt = Number(String(prepayment.refundId).slice("pending:".length));
      if (Number.isFinite(lockedAt) && now() - lockedAt > STALE_REFUND_LOCK_MS) {
        claim = await table.updateMany({ where: { id: prepayment.id, status: S.REFUND_PENDING, refundId: prepayment.refundId }, data: { refundId: lockToken } });
      }
    }
    if (!claim?.count) {
      const current = await findById(prepayment.id);
      return { ok: current?.status === S.REFUNDED, status: current?.status, prepayment: current, reason: current?.status === S.REFUNDED ? null : "in_progress" };
    }

    let refund = null;
    try {
      refund = await razorpay.payments.refund(prepayment.razorpayPaymentId, {
        amount: toPaise(prepayment.totalAmount),
        speed: "normal",
        receipt: `wsr_${prepayment.id}`.slice(0, 40),
        notes: { prepayment_id: prepayment.id, project_id: prepayment.projectId, reason: String(notesOf(prepayment).refundReason || reason || "").slice(0, 200) },
      });
    } catch (error) {
      refund = await findExistingRefund(prepayment); // e.g. "already fully refunded" after a lost response
      if (!refund) {
        await table.updateMany({
          where: { id: prepayment.id, refundId: lockToken },
          data: { refundId: null, notes: mergeNotes(prepayment, { refundError: describeRazorpayError(error), refundErrorAt: nowDate().toISOString() }) },
        });
        log.error?.("[sales/pay] refund failed:", describeRazorpayError(error));
        return { ok: false, status: S.REFUND_PENDING, prepayment: await findById(prepayment.id), reason: "razorpay_error" };
      }
    }

    await table.updateMany({
      where: { id: prepayment.id, refundId: lockToken },
      data: {
        status: S.REFUNDED,
        refundId: String(refund?.id || lockToken),
        refundedAt: nowDate(),
        notes: mergeNotes(prepayment, { refundedBy: adminId || "auto", refundStatus: refund?.status || null }),
      },
    });
    const fresh = await findById(prepayment.id);
    const lead = await findLead(fresh);
    await addLeadEvent(lead, "refunded", { prepaymentId: fresh.id, refundId: fresh.refundId, by: adminId || "auto" });
    return { ok: fresh?.status === S.REFUNDED, status: fresh?.status, prepayment: fresh };
  };

  const requestRefund = async ({ prepaymentId, reason = "" } = {}) => {
    const prepayment = await findById(prepaymentId);
    if (!prepayment) return { ok: false, status: "NOT_FOUND", prepayment: null };
    if (prepayment.status === S.REFUNDED) return { ok: true, status: S.REFUNDED, prepayment };
    let current = prepayment;
    if (prepayment.status !== S.REFUND_PENDING) {
      if (![S.PAID, S.MISMATCH].includes(prepayment.status)) return { ok: false, status: prepayment.status, prepayment, reason: "not_refundable" };
      current = (await claimRefundPending(prepayment, reason)) || prepayment;
    }
    const refunds = await getSetting(SETTING_KEYS.REFUNDS, {});
    if (refunds?.autoRefundNoAccept === true && current.status === S.REFUND_PENDING) {
      return approveRefund({ prepaymentId: current.id, adminId: null, reason });
    }
    return { ok: [S.REFUND_PENDING, S.REFUNDED].includes(current.status), status: current.status, prepayment: current };
  };

  // ---------------------------------------------------------------- admin: Cancel link (WhatsApp Inbox)
  /**
   * An open link (CREATED, or FAILED, which may still be paid) is cancelled at Razorpay and marked CANCELLED with who
   * did it (notes.cancelledByAdmin, cancelledBy). Marked first, so Razorpay's "cancelled" never tells the client the
   * payment failed. A link Razorpay says is paid is marked paid instead (ALREADY_PAID); one it already closed keeps
   * Razorpay's status. Paid, applied and refunded links are never touched (NOT_OPEN).
   */
  const cancelLink = async ({ prepaymentId, adminId = null } = {}) => {
    const row = await findById(prepaymentId);
    if (!row) throw new PrepaymentError("NOT_FOUND", "Payment link not found");
    if (![S.CREATED, S.FAILED].includes(row.status)) {
      throw new PrepaymentError("NOT_OPEN", `This link is ${String(row.status).toLowerCase()}, so it can't be cancelled`, { status: row.status });
    }
    if (!razorpay?.paymentLink?.cancel) throw new PrepaymentError("RAZORPAY_NOT_CONFIGURED", "Razorpay is not configured");
    const mark = { superseding: "admin_cancel", cancelledByAdmin: true, cancelledBy: adminId || null, cancelRequestedAt: nowDate().toISOString() };
    await table.updateMany({ where: { id: row.id }, data: { notes: mergeNotes(row, mark) } });
    const marked = { ...row, notes: mergeNotes(row, mark) };
    try {
      await razorpay.paymentLink.cancel(row.paymentLinkId);
    } catch (error) {
      // Paid, expired or cancelled already at Razorpay: take its word (a payment is never dropped).
      let sync = null;
      try {
        sync = await syncFromRazorpay(marked, { via: "admin_cancel" });
      } catch {
        sync = null;
      }
      const current = (await findById(row.id)) || marked;
      if (PAID_LIKE_STATUSES.includes(current.status) || sync?.status === S.PAID) {
        throw new PrepaymentError("ALREADY_PAID", "This link was already paid", { prepaymentId: row.id });
      }
      if ([S.EXPIRED, S.CANCELLED].includes(current.status)) return { prepayment: current, status: current.status };
      // Still open: undo the mark, so a later expiry or failure is handled as usual.
      await table.updateMany({ where: { id: row.id, status: { in: [S.CREATED, S.FAILED] } }, data: { notes: notesOf(row) } });
      throw new PrepaymentError("RAZORPAY_ERROR", describeRazorpayError(error));
    }
    await table.updateMany({
      where: { id: row.id, status: { in: [S.CREATED, S.FAILED] } },
      data: { status: S.CANCELLED, notes: mergeNotes(marked, { superseded: "admin_cancel", supersededAt: nowDate().toISOString() }) },
    });
    const fresh = (await findById(row.id)) || { ...marked, status: S.CANCELLED };
    await addLeadEvent(await findLead(fresh), "prepayment_cancelled", { prepaymentId: row.id, projectId: row.projectId, by: adminId || null });
    return { prepayment: fresh, status: fresh.status };
  };

  // ---------------------------------------------------------------- reads / listeners
  const latestForProject = async (projectId) =>
    projectId ? (await table.findFirst({ where: { projectId: String(projectId) }, orderBy: { createdAt: "desc" } })) || null : null;

  const listPrepayments = async ({ status = null, limit = 50 } = {}) => {
    const statuses = String(status || "")
      .split(",")
      .map((value) => upper(value))
      .filter((value) => Object.values(S).includes(value));
    return table.findMany({
      where: statuses.length ? { status: { in: statuses } } : {},
      orderBy: { createdAt: "desc" },
      take: Math.min(200, Math.max(1, Number(limit) || 50)),
    });
  };

  const subscribe = (set) => (fn) => {
    if (typeof fn !== "function") return () => false;
    set.add(fn);
    return () => set.delete(fn);
  };

  return {
    createLink,
    confirmFromCallback,
    handleWebhook,
    pollOpen,
    onPaid: subscribe(subs.paid),
    onFailed: subscribe(subs.failed),
    applyOnHire,
    requestRefund,
    approveRefund,
    latestForProject,
    onProposalEvent,
    // additive helpers (admin routes, wiring)
    recheck,
    cancelLink,
    listPrepayments,
    setTeamAlert: (fn) => {
      teamAlert = typeof fn === "function" ? fn : null;
    },
  };
};

// ------------------------------------------------------------------ guard helper for other parts
/**
 * Project ids (of `projectIds`) that must not be deleted because a WhatsApp prepayment holds money or a live pay link
 * for them. For the sibling-project cleanup in proposal.controller.js and deleteProject (see the Part D report).
 */
export const findProjectIdsWithHeldPrepayment = async (prisma, projectIds = []) => {
  const ids = [...new Set((projectIds || []).map((id) => String(id)).filter(Boolean))];
  if (!ids.length || !prisma?.whatsAppPrepayment) return new Set();
  const rows = await prisma.whatsAppPrepayment.findMany({
    where: { projectId: { in: ids }, status: { in: [...PREPAYMENT_HOLD_STATUSES] } },
    select: { projectId: true },
  });
  return new Set(rows.map((row) => String(row.projectId)));
};

// ------------------------------------------------------------------ real singleton (lazy)
const METHOD_NAMES = [
  "createLink",
  "cancelLink",
  "confirmFromCallback",
  "handleWebhook",
  "applyOnHire",
  "requestRefund",
  "approveRefund",
  "latestForProject",
  "recheck",
  "listPrepayments",
];

let singleton = null;

/** Team alert used when F has not set one: F's handoff.alertTeam if the sales runtime is up, else all ADMIN users. */
const defaultTeamAlert = async ({ lead = null, project = null, prepayment = null, subject, details }) => {
  try {
    const sales = await import("./index.js");
    const handoff = sales?.getSalesRuntime?.()?.handoff;
    if (typeof handoff?.alertTeam === "function") {
      await handoff.alertTeam({ lead, project, subject, details });
      return;
    }
  } catch {
    // sales runtime not available: fall back to admin notifications
  }
  const [{ prisma }, { sendNotificationToUser }] = await Promise.all([import("../../../lib/prisma.js"), import("../../../lib/notification-util.js")]);
  const admins = await prisma.user.findMany({ where: { role: "ADMIN", status: "ACTIVE" }, select: { id: true } });
  await Promise.allSettled(
    admins.map((admin) =>
      sendNotificationToUser(admin.id, {
        type: "whatsapp_prepayment_alert",
        title: subject,
        message: details,
        data: { prepaymentId: prepayment?.id || null, projectId: prepayment?.projectId || project?.id || null },
      })
    )
  );
};

const loadRealService = async (listeners, state) => {
  const [{ prisma }, { getRazorpayClient }, { env }, settingsModule, { createPrismaLeadStore }, { createMetaEvents }, email, notifications, openToWork, paymentSuccess] =
    await Promise.all([
      import("../../../lib/prisma.js"),
      import("../../../lib/razorpay.js"),
      import("../../../config/env.js"),
      import("./settings.js").catch(() => null),
      import("./lead-store.js"),
      import("./meta-events.js"),
      import("../../../lib/email-service.js"),
      import("../../../lib/notification-util.js"),
      import("../../../lib/freelancer-open-to-work.js"),
      import("../../../services/project-payment-success.service.js"),
    ]);
  // The website registers its Meta "Purchase" payment-success hook on import (idempotent); make sure it is there.
  await import("../../../services/meta-purchase-tracking.service.js").catch(() => null);
  const leadStore = createPrismaLeadStore({ prisma });
  const { createLiveBotReaders } = await import("./bot-texts.js");
  const service = createPrepaymentService({
    prisma,
    razorpay: getRazorpayClient(),
    keySecret: env.RAZORPAY_API_SECRET || "",
    settings: settingsModule?.getSettingsStore ? settingsModule.getSettingsStore() : null,
    leadStore,
    callbackUrl: resolveCallbackUrl(),
    frontendUrl: resolveFrontendUrl(),
    sendEmail: email.sendEmail,
    metaEvents: createMetaEvents({ leadStore }),
    hire: {
      handleProjectPaymentSucceeded: paymentSuccess.handleProjectPaymentSucceeded,
      syncFreelancerOpenToWorkStatus: openToWork.syncFreelancerOpenToWorkStatus,
      notifyUser: notifications.sendNotificationToUser,
    },
    alertTeam: state.teamAlert || defaultTeamAlert,
    listeners,
    getBotTexts: createLiveBotReaders().getBotTexts,
  });
  return service;
};

/** Lazy singleton with the real Prisma client and the website's Razorpay client (lib/razorpay.js, same env keys). */
export const getPrepaymentService = () => {
  if (singleton) return singleton;
  const listeners = { paid: new Set(), failed: new Set() };
  const state = { teamAlert: null };
  let loading = null;
  const inner = () => {
    if (!loading) {
      loading = loadRealService(listeners, state).catch((error) => {
        loading = null;
        throw error;
      });
    }
    return loading;
  };
  const subscribe = (set) => (fn) => {
    if (typeof fn !== "function") return () => false;
    set.add(fn);
    return () => set.delete(fn);
  };
  const wrapper = {
    onPaid: subscribe(listeners.paid),
    onFailed: subscribe(listeners.failed),
    pollOpen: async (options) => {
      try {
        return await (await inner()).pollOpen(options);
      } catch (error) {
        console.warn("[sales/pay] poll skipped:", error?.message || error);
        return 0;
      }
    },
    onProposalEvent: async (event) => {
      try {
        return await (await inner()).onProposalEvent(event);
      } catch (error) {
        console.error("[sales/pay] proposal event skipped:", error?.message || error);
        return { handled: false, reason: "error" };
      }
    },
    setTeamAlert: (fn) => {
      state.teamAlert = typeof fn === "function" ? fn : null;
      if (loading) loading.then((service) => service.setTeamAlert(state.teamAlert || defaultTeamAlert)).catch(() => null);
    },
  };
  for (const name of METHOD_NAMES) wrapper[name] = async (...args) => (await inner())[name](...args);
  singleton = wrapper;
  return singleton;
};
