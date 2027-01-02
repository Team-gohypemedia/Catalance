// WS-D: Razorpay payment links for a project's next installment (table project_payment_links).
//
// One open link per project at a time. A link is created for the installment the payment plan says is due
// now, with the plan's amount plus 18% GST (the same numbers as the website's Pay button), and reused while
// it is open for the same installment and amount and has more than a day left. A paid link is checked with
// Razorpay (link paid, exact amount, payment captured) and then recorded exactly once through
// recordProjectInstallmentPayment, like a website payment. A second webhook, or a link paid after the
// website payment of the same part, never counts twice: the team is told and a person decides any refund.
//
// Importing this file loads no env, DB or Razorpay client: everything comes in through
// createInstallmentLinkService (real wiring: ./real-service.js).

import razorpayUtils from "razorpay/dist/utils/razorpay-utils.js";
import { gstFor, readProjectGstRate, resolveProjectPaymentPlan, rowGstRate } from "../../projects/project-payment-plan.js"; // round 8 (B4): per-project GST
import { INSTALLMENT_PAYMENT_ERROR } from "../../../services/project-installment-payment.service.js";
import { INSTALLMENT_LINK_SOURCE, INSTALLMENT_REFERENCE_PREFIX, buildInstallmentReferenceId } from "./link-reference.js";
// Round 4 (F): links for a month of a monthly service share this table (installment = 1000 + month).
import { isPeriodLink, periodAmounts, periodLinkInstallment } from "../../projects/monthly-billing/billing-periods.js";
// Round 5 (P5): links for extra work the client added (installment = 2000 + n, extra-links.js).
import { extraAmounts, extraLinkInstallment, extraNumberOfLink, isExtraLink } from "./extra-links.js";

const { validateWebhookSignature } = razorpayUtils;

export const PAYMENT_LINK_STATUS = Object.freeze({
  CREATED: "CREATED",
  PAID: "PAID",
  CANCELLED: "CANCELLED",
  EXPIRED: "EXPIRED",
  FAILED: "FAILED",
});
const S = PAYMENT_LINK_STATUS;

export const PAYMENT_LINK_ERROR = Object.freeze({
  NO_TABLE: "NO_TABLE",
  PROJECT_NOT_FOUND: "PROJECT_NOT_FOUND",
  NOT_DUE: "NOT_DUE",
  FIRST_PAYMENT: "FIRST_PAYMENT",
  NOT_FOUND: "NOT_FOUND",
  NOT_OPEN: "NOT_OPEN",
  RAZORPAY_ERROR: "RAZORPAY_ERROR",
});

export class PaymentLinkError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "PaymentLinkError";
    this.code = code;
    this.details = details;
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const LINK_LIFETIME_MS = 15 * DAY_MS;
export const REUSE_MIN_LEFT_MS = DAY_MS;
const CHECK_EVERY_MS = 10 * 60 * 1000; // an open link is checked with Razorpay at most every 10 minutes

const lower = (value) => String(value || "").trim().toLowerCase();
const toPaise = (rupees) => Math.round(Number(rupees || 0) * 100);
const digits = (value) => String(value || "").replace(/\D/g, "");
const notesOf = (row) => (row?.notes && typeof row.notes === "object" && !Array.isArray(row.notes) ? row.notes : {});
const mergeNotes = (row, patch) => ({ ...notesOf(row), ...patch });
/** A link of the plan's installments: not a month's link (round 4) and not an extra work link (round 5). */
const isPlanLink = (row) => !isPeriodLink(row) && !isExtraLink(row);

/** Prisma error for a table that is not created yet (the migration is not run) or a client without the model. */
export const isMissingTableError = (error) =>
  error?.code === "P2021" || (/does not exist/i.test(String(error?.message || "")) && /project_payment_links|ProjectPaymentLink/i.test(String(error?.message || "")));

/** The project as the website pays it: every column plus its accepted proposals. */
export const loadProjectForPlan = async (prisma, projectId) => {
  const project = await prisma.project.findUnique({ where: { id: String(projectId || "") } });
  if (!project) return null;
  if (Array.isArray(project.proposals)) return project;
  const proposals = await prisma.proposal.findMany({ where: { projectId: project.id, status: "ACCEPTED" } });
  return { ...project, proposals: Array.isArray(proposals) ? proposals : [] };
};

export const planForProject = (project) => {
  if (!project) return null;
  try {
    return resolveProjectPaymentPlan(project);
  } catch {
    return null;
  }
};

export const amountsOf = (installment) => {
  const base = Math.round(Number(installment?.amount) || 0);
  const gst = gstFor(base, installment?.gstRate); // round 8 (B4): the project's rate (0 for an export project)
  return { base, gst, total: base + gst };
};

const describeRazorpayError = (error) =>
  String(error?.error?.description || error?.description || error?.message || error || "Razorpay error").slice(0, 300);

const customerFor = ({ name, email, phone } = {}) => {
  const contactDigits = digits(phone);
  const contact = contactDigits.length === 10 ? `+91${contactDigits}` : contactDigits.length >= 11 ? `+${contactDigits}` : "";
  const realEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || "").trim()) ? String(email).trim() : "";
  const cleanName = String(name || "").replace(/\s+/g, " ").trim().slice(0, 80);
  return {
    ...(cleanName ? { name: cleanName } : {}),
    ...(contact ? { contact } : {}),
    ...(realEmail ? { email: realEmail } : {}),
  };
};

export const createInstallmentLinkService = ({
  prisma,
  razorpay = null,
  webhookSecret = () => process.env.RAZORPAY_WEBHOOK_SECRET,
  frontendUrl = "https://catalance.in",
  now = () => Date.now(),
  logger = console,
  recordPayment,
  recordPeriodPayment = null, // round 4 (F): a paid month link (monthly-billing/billing-service.js)
  recordExtraPayment = null, // round 5 (P5): a paid extra work link (extra-links.js recordProjectExtraPayment)
  alertTeam = null,
  getLegalName = null,
  random,
} = {}) => {
  if (!prisma) throw new Error("createInstallmentLinkService needs prisma");
  let tableMissing = false;
  const lastChecked = new Map();
  const nowDate = () => new Date(now());
  const table = () => (tableMissing ? null : prisma.projectPaymentLink || null);
  const hasRazorpay = () => typeof razorpay?.paymentLink?.create === "function";
  const secretValue = () => String((typeof webhookSecret === "function" ? webhookSecret() : webhookSecret) || "").trim();

  const projectPageUrl = (projectId) => `${String(frontendUrl || "https://catalance.in").replace(/\/+$/, "")}/client/project/${encodeURIComponent(String(projectId || ""))}`;

  /** Runs a table query; a missing table (migration not run yet) turns the links off instead of failing. */
  const withTable = async (fn, fallback) => {
    const model = table();
    if (!model) return fallback;
    try {
      return await fn(model);
    } catch (error) {
      if (isMissingTableError(error)) {
        tableMissing = true;
        logger.warn?.("[AI PM] project_payment_links is not created yet: payment links use the project page until the migration runs.");
        return fallback;
      }
      throw error;
    }
  };

  const isAvailable = () => Boolean(table());

  const alert = async (subject, details, row = null) => {
    logger.error?.(`[AI PM] payment link: ${subject}: ${details}`);
    if (typeof alertTeam !== "function") return;
    try {
      await alertTeam({ projectId: row?.projectId || null, linkId: row?.id || null, subject, details });
    } catch (error) {
      logger.warn?.("[AI PM] payment link alert failed:", error?.message || error);
    }
  };

  const setNotes = async (row, patch) => {
    try {
      await withTable((model) => model.update({ where: { id: row.id }, data: { notes: mergeNotes(row, patch) } }), null);
    } catch (error) {
      logger.warn?.("[AI PM] payment link notes not saved:", error?.message || error);
    }
  };

  const listLinks = (projectId) =>
    withTable((model) => model.findMany({ where: { projectId: String(projectId) }, orderBy: { createdAt: "desc" }, take: 50 }), []);

  const openLinks = (projectId) =>
    withTable((model) => model.findMany({ where: { projectId: String(projectId), status: S.CREATED }, orderBy: { createdAt: "desc" } }), []);

  const markClosed = async (row, status, patch = {}) => {
    const result = await withTable(
      (model) =>
        model.updateMany({
          where: { id: row.id, status: S.CREATED },
          data: { status, notes: mergeNotes(row, { closedAt: nowDate().toISOString(), ...patch }) },
        }),
      { count: 0 }
    );
    return Number(result?.count) === 1;
  };

  /** Cancels a link at Razorpay. A link that turns out paid is reported (never cancelled). */
  const cancelAtRazorpay = async (row) => {
    if (!row?.razorpayLinkId || typeof razorpay?.paymentLink?.cancel !== "function") return { ok: true, local: true };
    try {
      await razorpay.paymentLink.cancel(row.razorpayLinkId);
      return { ok: true };
    } catch (error) {
      let link = null;
      try {
        link = await razorpay.paymentLink.fetch(row.razorpayLinkId);
      } catch {
        link = null;
      }
      const status = lower(link?.status);
      if (status === "cancelled" || status === "expired") return { ok: true, status };
      if (status === "paid") return { ok: false, paid: true, link };
      return { ok: false, error: describeRazorpayError(error) };
    }
  };

  // ---------------------------------------------------------------- paid: check, claim, record once
  const verifyPaid = async (row, { linkEntity = null, paymentEntity = null } = {}) => {
    const expected = toPaise(row.totalAmount);
    let link = linkEntity;
    if (!link && row.razorpayLinkId && typeof razorpay?.paymentLink?.fetch === "function") link = await razorpay.paymentLink.fetch(row.razorpayLinkId);
    if (!link) return { ok: false, reason: "no_link" };
    if (lower(link.status) !== "paid") return { ok: false, reason: `link_${lower(link.status) || "unknown"}` };
    if (row.razorpayLinkId && link.id && link.id !== row.razorpayLinkId) return { ok: false, reason: "link_mismatch" };
    if (link.reference_id && link.reference_id !== row.referenceId) return { ok: false, reason: "reference_mismatch" };
    if (Number(link.amount) !== expected || Number(link.amount_paid) !== expected) {
      return { ok: false, reason: "amount_mismatch", details: { expected, linkAmount: Number(link.amount), amountPaid: Number(link.amount_paid) } };
    }
    const linkPayments = Array.isArray(link.payments) ? link.payments.filter(Boolean) : [];
    const captured = linkPayments.find((entry) => ["captured", "authorized"].includes(lower(entry.status)));
    const paymentId = String(paymentEntity?.id || captured?.payment_id || "").trim();
    if (!paymentId) return { ok: false, reason: "no_payment" };
    if (linkPayments.length && !linkPayments.some((entry) => entry.payment_id === paymentId)) return { ok: false, reason: "payment_not_in_link" };
    let payment = paymentEntity && paymentEntity.id === paymentId ? paymentEntity : null;
    if (!payment && typeof razorpay?.payments?.fetch === "function") payment = await razorpay.payments.fetch(paymentId);
    if (!payment) return { ok: false, reason: "payment_unverified" };
    if (!["captured", "authorized"].includes(lower(payment.status))) return { ok: false, reason: "payment_not_captured" };
    if (Number(payment.amount) !== expected || String(payment.currency || "INR").toUpperCase() !== "INR") {
      return { ok: false, reason: "amount_mismatch", details: { expected, paymentAmount: Number(payment.amount) } };
    }
    return { ok: true, paymentId, amountPaise: expected };
  };

  const recordWithRetry = async (row, check) => {
    // Round 5 (P5): an extra work link is recorded on its own (never as an installment of the plan).
    if (isExtraLink(row)) {
      if (typeof recordExtraPayment !== "function") {
        return { ok: false, error: Object.assign(new Error("Extra work payments are not wired on this server"), { code: INSTALLMENT_PAYMENT_ERROR.NOT_FOUND }) };
      }
      try {
        return { ok: true, result: await recordExtraPayment({ linkRow: row, amountPaise: check.amountPaise, razorpayPaymentId: check.paymentId }) };
      } catch (error) {
        return { ok: false, error };
      }
    }
    // Round 4 (F): a month's link is recorded on its month (never as an installment of the plan).
    if (isPeriodLink(row)) {
      if (typeof recordPeriodPayment !== "function") {
        return { ok: false, error: Object.assign(new Error("Monthly billing is not wired on this server"), { code: INSTALLMENT_PAYMENT_ERROR.NOT_FOUND }) };
      }
      try {
        return { ok: true, result: await recordPeriodPayment({ linkRow: row, amountPaise: check.amountPaise, razorpayPaymentId: check.paymentId }) };
      } catch (error) {
        return { ok: false, error };
      }
    }
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return {
          ok: true,
          result: await recordPayment({
            projectId: row.projectId,
            expectedSequence: row.installment,
            amountPaise: check.amountPaise,
            razorpayPaymentId: check.paymentId,
            source: "ai_pm_link",
          }),
        };
      } catch (error) {
        lastError = error;
        if (error?.code !== INSTALLMENT_PAYMENT_ERROR.ALREADY_RECORDED) break;
      }
    }
    return { ok: false, error: lastError };
  };

  /** A link Razorpay says is paid: exactly once, Project.spent goes up and the payment hooks run. */
  const handlePaidLink = async (row, { linkEntity = null, paymentEntity = null, via = "webhook" } = {}) => {
    if (row.status === S.PAID) return { ok: true, handled: true, duplicate: true, status: S.PAID, linkId: row.id };
    let check;
    try {
      check = await verifyPaid(row, { linkEntity, paymentEntity });
    } catch (error) {
      logger.warn?.("[AI PM] payment link check failed:", describeRazorpayError(error));
      return { ok: false, reason: "check_failed" };
    }
    if (!check.ok) {
      await setNotes(row, { lastCheckFailed: { at: nowDate().toISOString(), reason: check.reason, details: check.details || null, via } });
      if (check.reason === "amount_mismatch" || check.reason === "reference_mismatch" || check.reason === "link_mismatch") {
        await alert("A payment link was paid but its check failed", `Link ${row.referenceId} (project ${row.projectId}, installment ${row.installment}): ${check.reason}. Nothing was recorded; please check it in Razorpay.`, row);
      }
      return { ok: true, handled: false, reason: check.reason };
    }

    const paidAt = nowDate();
    let claim;
    try {
      claim = await withTable(
        (model) =>
          model.updateMany({
            where: { id: row.id, status: { not: S.PAID } },
            data: { status: S.PAID, paidAt, razorpayPaymentId: check.paymentId, notes: mergeNotes(row, { recordState: "pending", paidVia: via }) },
          }),
        { count: 0 }
      );
    } catch (error) {
      if (error?.code === "P2002") return { ok: true, handled: true, duplicate: true, reason: "payment_already_used" };
      throw error;
    }
    if (Number(claim?.count) !== 1) return { ok: true, handled: true, duplicate: true, status: S.PAID, linkId: row.id };
    const claimed = { ...row, status: S.PAID, paidAt, razorpayPaymentId: check.paymentId, notes: mergeNotes(row, { recordState: "pending", paidVia: via }) };

    const recorded = await recordWithRetry(row, check);
    if (recorded.ok) {
      // Round 5 (P5): an extra keeps what its record wrote (counted in the revenue now, or waiting for the plan).
      const extraNotes = isExtraLink(row) && recorded.result?.notesPatch && typeof recorded.result.notesPatch === "object" ? recorded.result.notesPatch : {};
      await setNotes(claimed, { ...extraNotes, recordState: "recorded", recordedAt: nowDate().toISOString() });
      return { ok: true, handled: true, recorded: true, status: S.PAID, linkId: row.id, projectId: row.projectId, installment: row.installment };
    }
    const error = recorded.error;
    const code = error?.code || null;
    if ([INSTALLMENT_PAYMENT_ERROR.NOT_DUE, INSTALLMENT_PAYMENT_ERROR.WRONG_INSTALLMENT, INSTALLMENT_PAYMENT_ERROR.ALREADY_RECORDED].includes(code)) {
      await setNotes(claimed, { recordState: "duplicate", recordError: code });
      await alert(
        "A payment link was paid for a part that is already paid",
        `Link ${row.referenceId} (project ${row.projectId}, installment ${row.installment}) was paid, but that part was already paid, so nothing more was counted. A person must decide about a refund.`,
        row
      );
      return { ok: true, handled: true, recorded: false, duplicate: true, reason: code, linkId: row.id };
    }
    if (code === INSTALLMENT_PAYMENT_ERROR.AMOUNT_MISMATCH || code === INSTALLMENT_PAYMENT_ERROR.NOT_FOUND) {
      await setNotes(claimed, { recordState: code === INSTALLMENT_PAYMENT_ERROR.NOT_FOUND ? "project_missing" : "mismatch", recordError: code });
      await alert("A payment link was paid but could not be counted", `Link ${row.referenceId} (project ${row.projectId}, installment ${row.installment}): ${code}. Please record it by hand after checking.`, row);
      return { ok: true, handled: true, recorded: false, reason: code, linkId: row.id };
    }
    // Unexpected (database down): give the claim back so the next webhook or check records it.
    logger.error?.("[AI PM] payment link paid but not recorded yet:", error?.message || error);
    try {
      await withTable(
        (model) =>
          model.updateMany({
            where: { id: row.id, status: S.PAID, razorpayPaymentId: check.paymentId },
            data: { status: row.status, paidAt: null, razorpayPaymentId: null, notes: mergeNotes(row, { recordState: "error", lastError: String(error?.message || error).slice(0, 300) }) },
          }),
        null
      );
    } catch (revertError) {
      logger.error?.("[AI PM] could not give the payment link claim back:", revertError?.message || revertError);
    }
    return { ok: false, reason: "error" };
  };

  // ---------------------------------------------------------------- create / reuse
  const ensureLink = async ({ projectId, sequence = null, customer = {}, createdById = null } = {}, depth = 0) => {
    const project = await loadProjectForPlan(prisma, projectId);
    if (!project) throw new PaymentLinkError(PAYMENT_LINK_ERROR.PROJECT_NOT_FOUND, "Project not found");
    const plan = planForProject(project);
    const installment = plan?.nextDueInstallment || null;
    if (!installment) throw new PaymentLinkError(PAYMENT_LINK_ERROR.NOT_DUE, "No payment is due on this project right now.");
    if (Number(installment.sequence) <= 1) {
      throw new PaymentLinkError(PAYMENT_LINK_ERROR.FIRST_PAYMENT, "The first payment is made on the website or in WhatsApp before the work starts.");
    }
    if (sequence !== null && sequence !== undefined && Number(sequence) !== Number(installment.sequence)) {
      throw new PaymentLinkError(PAYMENT_LINK_ERROR.NOT_DUE, "That payment is not the one due now.", { dueSequence: installment.sequence });
    }
    const amounts = amountsOf(installment);
    const base = { installment, amounts, url: projectPageUrl(project.id), link: null, reused: false };
    if (!isAvailable()) return { ...base, fallback: "no_table" };
    if (!hasRazorpay()) return { ...base, fallback: "no_razorpay" };

    // Round 4 (F): a month's link is never replaced by an installment link. Round 5 (P5): nor an extra work link.
    const open = (await openLinks(project.id)).filter(isPlanLink);
    if (!isAvailable()) return { ...base, fallback: "no_table" }; // the table turned out to be missing
    const left = (row) => (row.expiresAt ? new Date(row.expiresAt).getTime() - now() : LINK_LIFETIME_MS);
    const reuse = open.find(
      (row) => Number(row.installment) === Number(installment.sequence) && Number(row.totalAmount) === amounts.total && row.shortUrl && left(row) > REUSE_MIN_LEFT_MS
    );
    if (reuse) return { ...base, link: reuse, url: reuse.shortUrl, reused: true };

    for (const row of open) {
      const cancelled = await cancelAtRazorpay(row);
      if (cancelled.paid) {
        await handlePaidLink(row, { linkEntity: cancelled.link, via: "replace_check" });
        if (depth < 1) return ensureLink({ projectId, sequence: null, customer, createdById }, depth + 1);
        throw new PaymentLinkError(PAYMENT_LINK_ERROR.NOT_DUE, "A payment was just made on this project. Please refresh.");
      }
      if (cancelled.ok) await markClosed(row, cancelled.status === "expired" ? S.EXPIRED : S.CANCELLED, { closeReason: "replaced" });
      else logger.warn?.(`[AI PM] could not cancel the old payment link ${row.referenceId}: ${cancelled.error}`);
    }

    const referenceId = buildInstallmentReferenceId({ projectId: project.id, sequence: installment.sequence, now: now(), ...(random ? { random } : {}) });
    let legalName = "";
    try {
      legalName = typeof getLegalName === "function" ? String((await getLegalName()) || "").trim() : "";
    } catch {
      legalName = "";
    }
    const expiresAt = new Date(now() + LINK_LIFETIME_MS);
    const who = customerFor(customer);
    const payload = {
      amount: toPaise(amounts.total),
      currency: "INR",
      accept_partial: false,
      reference_id: referenceId,
      description: `${legalName || "Catalance"}: ${installment.label || `payment ${installment.sequence}`} for ${project.title || "your project"}`.slice(0, 2048),
      ...(Object.keys(who).length ? { customer: who } : {}),
      notify: { sms: false, email: false }, // the AI PM sends the link itself
      reminder_enable: false,
      expire_by: Math.floor(expiresAt.getTime() / 1000),
      notes: {
        source: INSTALLMENT_LINK_SOURCE,
        installment_ref: referenceId,
        project_id: String(project.id),
        installment: String(installment.sequence),
        base_amount: String(amounts.base),
        gst_amount: String(amounts.gst),
        total_amount: String(amounts.total),
      },
      callback_url: projectPageUrl(project.id),
      callback_method: "get",
    };
    let link;
    try {
      link = await razorpay.paymentLink.create(payload);
    } catch (error) {
      throw new PaymentLinkError(PAYMENT_LINK_ERROR.RAZORPAY_ERROR, describeRazorpayError(error));
    }
    if (!link?.id || !link?.short_url) throw new PaymentLinkError(PAYMENT_LINK_ERROR.RAZORPAY_ERROR, "Razorpay did not return a payment link");

    let row;
    try {
      const model = table();
      if (!model) throw Object.assign(new Error("project_payment_links does not exist"), { code: "P2021" });
      row = await model.create({
        data: {
          projectId: String(project.id),
          installment: Number(installment.sequence),
          installmentKey: installment.key || null,
          label: installment.label ? String(installment.label).slice(0, 200) : null,
          percentage: Number.isFinite(Number(installment.percentage)) ? Math.round(Number(installment.percentage)) : null,
          baseAmount: amounts.base,
          gstAmount: amounts.gst,
          totalAmount: amounts.total,
          referenceId,
          razorpayLinkId: String(link.id),
          shortUrl: String(link.short_url),
          status: S.CREATED,
          expiresAt,
          createdById: createdById || null,
          notes: { createdBy: createdById ? "staff" : "ai_pm" },
        },
      });
    } catch (error) {
      try {
        await razorpay.paymentLink.cancel(link.id);
      } catch {
        // best effort: the link was never shared
      }
      if (isMissingTableError(error)) {
        tableMissing = true;
        return { ...base, fallback: "no_table" };
      }
      throw error;
    }
    return { ...base, link: row, url: row.shortUrl, reused: false };
  };

  // ---------------------------------------------------------------- round 4 (F): a month's link
  /**
   * The link for one month of a monthly service: the full monthly fee + 18% GST. Reused while open for the
   * same month and amount with more than a day left; an older open link of the same month is cancelled.
   * period = a ProjectBillingPeriod row. → { url, link, reused, fallback?, amounts }
   */
  const ensurePeriodLink = async ({ projectId, period, customer = {}, createdById = null, projectTitle = null } = {}) => {
    if (!period?.id || String(period.projectId) !== String(projectId)) throw new PaymentLinkError(PAYMENT_LINK_ERROR.NOT_FOUND, "That month was not found.");
    const amounts = periodAmounts(period.amount, rowGstRate(period)); // round 8 (B4): a month made without GST stays so
    const installment = periodLinkInstallment(period.periodNumber);
    const base = { amounts, url: projectPageUrl(projectId), link: null, reused: false };
    if (!isAvailable()) return { ...base, fallback: "no_table" };
    if (!hasRazorpay()) return { ...base, fallback: "no_razorpay" };
    const open = (await openLinks(projectId)).filter((row) => Number(row.installment) === installment);
    if (!isAvailable()) return { ...base, fallback: "no_table" };
    const left = (row) => (row.expiresAt ? new Date(row.expiresAt).getTime() - now() : LINK_LIFETIME_MS);
    const reuse = open.find((row) => Number(row.totalAmount) === amounts.totalAmount && row.shortUrl && left(row) > REUSE_MIN_LEFT_MS);
    if (reuse) return { ...base, link: reuse, url: reuse.shortUrl, reused: true };
    for (const row of open) {
      const cancelled = await cancelAtRazorpay(row);
      if (cancelled.paid) {
        await handlePaidLink(row, { linkEntity: cancelled.link, via: "replace_check" });
        throw new PaymentLinkError(PAYMENT_LINK_ERROR.NOT_DUE, "This month was just paid. Please refresh.");
      }
      if (cancelled.ok) await markClosed(row, cancelled.status === "expired" ? S.EXPIRED : S.CANCELLED, { closeReason: "replaced" });
      else logger.warn?.(`[billing] could not cancel the old month link ${row.referenceId}: ${cancelled.error}`);
    }
    const referenceId = buildInstallmentReferenceId({ projectId, sequence: installment, now: now(), ...(random ? { random } : {}) });
    let legalName = "";
    try {
      legalName = typeof getLegalName === "function" ? String((await getLegalName()) || "").trim() : "";
    } catch {
      legalName = "";
    }
    const label = `Month ${Number(period.periodNumber)}`;
    const expiresAt = new Date(now() + LINK_LIFETIME_MS);
    const who = customerFor(customer);
    let link;
    try {
      link = await razorpay.paymentLink.create({
        amount: toPaise(amounts.totalAmount),
        currency: "INR",
        accept_partial: false,
        reference_id: referenceId,
        description: `${legalName || "Catalance"}: ${label} for ${projectTitle || "your project"}`.slice(0, 2048),
        ...(Object.keys(who).length ? { customer: who } : {}),
        notify: { sms: false, email: false }, // the AI PM sends the link itself
        reminder_enable: false,
        expire_by: Math.floor(expiresAt.getTime() / 1000),
        notes: {
          source: INSTALLMENT_LINK_SOURCE,
          installment_ref: referenceId,
          project_id: String(projectId),
          installment: String(installment),
          billing_period: String(period.periodNumber),
          base_amount: String(amounts.amount),
          gst_amount: String(amounts.gstAmount),
          total_amount: String(amounts.totalAmount),
        },
        callback_url: projectPageUrl(projectId),
        callback_method: "get",
      });
    } catch (error) {
      throw new PaymentLinkError(PAYMENT_LINK_ERROR.RAZORPAY_ERROR, describeRazorpayError(error));
    }
    if (!link?.id || !link?.short_url) throw new PaymentLinkError(PAYMENT_LINK_ERROR.RAZORPAY_ERROR, "Razorpay did not return a payment link");
    let row;
    try {
      const model = table();
      if (!model) throw Object.assign(new Error("project_payment_links does not exist"), { code: "P2021" });
      row = await model.create({
        data: {
          projectId: String(projectId),
          installment,
          installmentKey: `month_${Number(period.periodNumber)}`,
          label,
          percentage: null,
          baseAmount: amounts.amount,
          gstAmount: amounts.gstAmount,
          totalAmount: amounts.totalAmount,
          referenceId,
          razorpayLinkId: String(link.id),
          shortUrl: String(link.short_url),
          status: S.CREATED,
          expiresAt,
          createdById: createdById || null,
          notes: { createdBy: createdById ? "staff" : "ai_pm", billingPeriodId: String(period.id), billingPeriod: Number(period.periodNumber) },
        },
      });
    } catch (error) {
      try {
        await razorpay.paymentLink.cancel(link.id);
      } catch {
        // best effort: the link was never shared
      }
      if (isMissingTableError(error)) {
        tableMissing = true;
        return { ...base, fallback: "no_table" };
      }
      throw error;
    }
    return { ...base, link: row, url: row.shortUrl, reused: false };
  };

  // ---------------------------------------------------------------- round 5 (P5): an extra work link
  /**
   * The link for extra work the client said yes to: the quoted price (from the price table, computed by code) + 18%
   * GST, installment 2000 + number. Reused while open for the same extra and amount with more than a day left; an
   * older open link of the same extra is cancelled. → { url, link, reused, fallback?, amounts, installment }
   */
  const ensureExtraLink = async ({ projectId, number, label, baseAmount, customer = {}, createdById = null, projectTitle = null, quoteId = null } = {}) => {
    let amounts = extraAmounts(baseAmount);
    if (!projectId || amounts.base <= 0) throw new PaymentLinkError(PAYMENT_LINK_ERROR.NOT_DUE, "This extra work has no price.");
    // round 8 (B4): extra work of a project billed without GST (export of services) has no GST either.
    try {
      const row = typeof prisma?.project?.findUnique === "function" ? await prisma.project.findUnique({ where: { id: String(projectId) }, select: { paymentPlan: true } }) : null;
      if (row) amounts = extraAmounts(baseAmount, readProjectGstRate(row));
    } catch {
      // the usual 18%
    }
    const installment = extraLinkInstallment(number);
    const extraNumber = extraNumberOfLink({ installment });
    const work = String(label || "extra work").replace(/\s+/g, " ").trim().slice(0, 150);
    const base = { amounts, installment, url: null, link: null, reused: false };
    if (!isAvailable()) return { ...base, fallback: "no_table" };
    if (!hasRazorpay()) return { ...base, fallback: "no_razorpay" };
    const open = (await openLinks(projectId)).filter((row) => Number(row.installment) === installment);
    if (!isAvailable()) return { ...base, fallback: "no_table" };
    const left = (row) => (row.expiresAt ? new Date(row.expiresAt).getTime() - now() : LINK_LIFETIME_MS);
    const reuse = open.find((row) => Number(row.totalAmount) === amounts.total && row.shortUrl && left(row) > REUSE_MIN_LEFT_MS);
    if (reuse) return { ...base, link: reuse, url: reuse.shortUrl, reused: true };
    for (const row of open) {
      const cancelled = await cancelAtRazorpay(row);
      if (cancelled.paid) {
        await handlePaidLink(row, { linkEntity: cancelled.link, via: "replace_check" });
        throw new PaymentLinkError(PAYMENT_LINK_ERROR.NOT_DUE, "This extra work was just paid. Please refresh.");
      }
      if (cancelled.ok) await markClosed(row, cancelled.status === "expired" ? S.EXPIRED : S.CANCELLED, { closeReason: "replaced" });
      else logger.warn?.(`[AI PM] could not cancel the old extra work link ${row.referenceId}: ${cancelled.error}`);
    }
    const referenceId = buildInstallmentReferenceId({ projectId, sequence: installment, now: now(), ...(random ? { random } : {}) });
    let legalName = "";
    try {
      legalName = typeof getLegalName === "function" ? String((await getLegalName()) || "").trim() : "";
    } catch {
      legalName = "";
    }
    const expiresAt = new Date(now() + LINK_LIFETIME_MS);
    const who = customerFor(customer);
    let link;
    try {
      link = await razorpay.paymentLink.create({
        amount: toPaise(amounts.total),
        currency: "INR",
        accept_partial: false,
        reference_id: referenceId,
        description: `${legalName || "Catalance"}: Extra: ${work} for ${projectTitle || "your project"}`.slice(0, 2048),
        ...(Object.keys(who).length ? { customer: who } : {}),
        notify: { sms: false, email: false }, // the AI PM sends the link itself
        reminder_enable: false,
        expire_by: Math.floor(expiresAt.getTime() / 1000),
        notes: {
          source: INSTALLMENT_LINK_SOURCE,
          installment_ref: referenceId,
          project_id: String(projectId),
          installment: String(installment),
          extra_work: work,
          base_amount: String(amounts.base),
          gst_amount: String(amounts.gst),
          total_amount: String(amounts.total),
        },
        callback_url: projectPageUrl(projectId),
        callback_method: "get",
      });
    } catch (error) {
      throw new PaymentLinkError(PAYMENT_LINK_ERROR.RAZORPAY_ERROR, describeRazorpayError(error));
    }
    if (!link?.id || !link?.short_url) throw new PaymentLinkError(PAYMENT_LINK_ERROR.RAZORPAY_ERROR, "Razorpay did not return a payment link");
    let row;
    try {
      const model = table();
      if (!model) throw Object.assign(new Error("project_payment_links does not exist"), { code: "P2021" });
      row = await model.create({
        data: {
          projectId: String(projectId),
          installment,
          installmentKey: `extra_${extraNumber}`,
          label: `Extra: ${work}`.slice(0, 200),
          percentage: null,
          baseAmount: amounts.base,
          gstAmount: amounts.gst,
          totalAmount: amounts.total,
          referenceId,
          razorpayLinkId: String(link.id),
          shortUrl: String(link.short_url),
          status: S.CREATED,
          expiresAt,
          createdById: createdById || null,
          notes: { createdBy: createdById ? "staff" : "ai_pm", extraQuoteId: quoteId ? String(quoteId) : null, extraNumber },
        },
      });
    } catch (error) {
      try {
        await razorpay.paymentLink.cancel(link.id);
      } catch {
        // best effort: the link was never shared
      }
      if (isMissingTableError(error)) {
        tableMissing = true;
        return { ...base, fallback: "no_table" };
      }
      throw error;
    }
    return { ...base, link: row, url: row.shortUrl, reused: false };
  };

  const markSent = async (linkId, { at = nowDate() } = {}) =>
    withTable(async (model) => {
      const row = await model.findUnique({ where: { id: String(linkId) } });
      if (!row || row.sentAt) return row;
      return model.update({ where: { id: row.id }, data: { sentAt: new Date(at) } });
    }, null);

  const cancelLink = async ({ projectId, linkId, by = null } = {}) => {
    const row = await withTable((model) => model.findUnique({ where: { id: String(linkId || "") } }), null);
    if (!row || (projectId && String(row.projectId) !== String(projectId))) throw new PaymentLinkError(PAYMENT_LINK_ERROR.NOT_FOUND, "Payment link not found.");
    if (row.status !== S.CREATED) throw new PaymentLinkError(PAYMENT_LINK_ERROR.NOT_OPEN, "This link is not open any more.");
    const cancelled = await cancelAtRazorpay(row);
    if (cancelled.paid) {
      const result = await handlePaidLink(row, { linkEntity: cancelled.link, via: "cancel_check" });
      return { paid: true, result, link: await withTable((model) => model.findUnique({ where: { id: row.id } }), row) };
    }
    if (!cancelled.ok) throw new PaymentLinkError(PAYMENT_LINK_ERROR.RAZORPAY_ERROR, `Razorpay could not cancel the link: ${cancelled.error}`);
    await markClosed(row, cancelled.status === "expired" ? S.EXPIRED : S.CANCELLED, { closeReason: "cancelled_by_staff", closedBy: by });
    return { paid: false, link: await withTable((model) => model.findUnique({ where: { id: row.id } }), row) };
  };

  /** Open links whose installment is already paid (the client paid on the website): cancelled. */
  const closeLinksPaidElsewhere = async (projectId, plan = undefined) => {
    // Round 4 (F): a monthly project's plan is fully paid after month 1; its month links stay open.
    // Round 5 (P5): extra work links are not part of the plan either: they stay open.
    const open = (await openLinks(projectId)).filter(isPlanLink);
    if (!open.length) return { closed: 0 };
    const resolvedPlan = plan === undefined ? planForProject(await loadProjectForPlan(prisma, projectId)) : plan;
    if (!resolvedPlan) return { closed: 0 };
    const paid = new Set((resolvedPlan.installments || []).filter((item) => item.isPaid).map((item) => Number(item.sequence)));
    if (resolvedPlan.isFullyPaid) for (const row of open) paid.add(Number(row.installment));
    let closed = 0;
    for (const row of open.filter((item) => paid.has(Number(item.installment)))) {
      const cancelled = await cancelAtRazorpay(row);
      if (cancelled.paid) {
        await handlePaidLink(row, { linkEntity: cancelled.link, via: "paid_elsewhere_check" });
        continue;
      }
      if (cancelled.ok && (await markClosed(row, S.CANCELLED, { closeReason: "paid_on_website" }))) closed += 1;
    }
    return { closed };
  };

  /** Asks Razorpay about the project's open links (the webhook may be off or late). */
  const syncOpenLinks = async (projectId, { force = false } = {}) => {
    const open = await openLinks(projectId);
    let recorded = 0;
    for (const row of open) {
      const expired = row.expiresAt && new Date(row.expiresAt).getTime() <= now();
      if (typeof razorpay?.paymentLink?.fetch !== "function" || !row.razorpayLinkId) {
        if (expired) await markClosed(row, S.EXPIRED, { closeReason: "expired" });
        continue;
      }
      const last = lastChecked.get(row.id) || 0;
      if (!force && now() - last < CHECK_EVERY_MS) continue;
      lastChecked.set(row.id, now());
      let link;
      try {
        link = await razorpay.paymentLink.fetch(row.razorpayLinkId);
      } catch (error) {
        logger.warn?.("[AI PM] payment link check failed:", describeRazorpayError(error));
        continue;
      }
      const status = lower(link?.status);
      if (status === "paid") {
        const result = await handlePaidLink(row, { linkEntity: link, via: "check" });
        if (result?.recorded) recorded += 1;
      } else if (status === "expired" || status === "cancelled") {
        await markClosed(row, status === "expired" ? S.EXPIRED : S.CANCELLED, { closeReason: `razorpay_${status}` });
      }
    }
    return { checked: open.length, recorded };
  };

  // ---------------------------------------------------------------- webhook
  const findForEvent = async ({ linkEntity = null, paymentEntity = null }) =>
    withTable(async (model) => {
      if (linkEntity?.id) {
        const byLink = await model.findUnique({ where: { razorpayLinkId: String(linkEntity.id) } });
        if (byLink) return byLink;
      }
      const reference = String(linkEntity?.reference_id || paymentEntity?.notes?.installment_ref || "").trim();
      if (reference.startsWith(INSTALLMENT_REFERENCE_PREFIX)) return model.findUnique({ where: { referenceId: reference } });
      return null;
    }, null);

  const handleEvent = async (payload) => {
    const event = String(payload?.event || "");
    const linkEntity = payload?.payload?.payment_link?.entity || null;
    const paymentEntity = payload?.payload?.payment?.entity || null;
    try {
      if (event === "payment_link.paid") {
        const row = await findForEvent({ linkEntity, paymentEntity });
        if (!row) return { ok: true, event, handled: false, reason: "unknown_link" };
        return { event, ...(await handlePaidLink(row, { linkEntity, paymentEntity, via: "webhook" })) };
      }
      if (event === "payment_link.expired" || event === "payment_link.cancelled") {
        const row = await findForEvent({ linkEntity });
        if (!row) return { ok: true, event, handled: false, reason: "unknown_link" };
        const changed = await markClosed(row, event === "payment_link.expired" ? S.EXPIRED : S.CANCELLED, { closeReason: `webhook_${event.split(".")[1]}` });
        return { ok: true, event, handled: true, changed };
      }
      if (event === "payment.failed") {
        const row = await findForEvent({ paymentEntity });
        if (!row) return { ok: true, event, handled: false, reason: "unknown_link" };
        if (row.status === S.CREATED) {
          await setNotes(row, { failedAt: nowDate().toISOString(), failedReason: String(paymentEntity?.error_description || paymentEntity?.error_code || "").slice(0, 200) });
        }
        return { ok: true, event, handled: true };
      }
      return { ok: true, event, handled: false, reason: "ignored_event" };
    } catch (error) {
      logger.error?.("[AI PM] payment link webhook failed:", describeRazorpayError(error));
      return { ok: false, event, reason: "error" };
    }
  };

  /** Same contract as the WhatsApp prepayment webhook: { ok, reason } (bad_signature, bad_json, disabled). */
  const handleWebhook = async ({ rawBody, signature } = {}) => {
    const secret = secretValue();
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
    return handleEvent(payload);
  };

  return {
    isAvailable,
    hasRazorpay,
    projectPageUrl,
    listLinks,
    openLinks,
    ensureLink,
    ensurePeriodLink, // round 4 (F)
    ensureExtraLink, // round 5 (P5)
    markSent,
    cancelLink,
    closeLinksPaidElsewhere,
    syncOpenLinks,
    handlePaidLink,
    handleEvent,
    handleWebhook,
  };
};
