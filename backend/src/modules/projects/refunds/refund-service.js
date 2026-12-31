// Refunds from the project page (WS-F1). An ADMIN or the project's own PROJECT_MANAGER refunds a client payment,
// in full or in part, with a reason the client sees. The AI project manager never refunds (it only raises a
// REFUND_REQUEST decision that links here with ?refund=1).
//
// Records: table project_refunds (model ProjectRefund), one row per refund, plus an EngagementAdminAuditLog entry per
// step (PROJECT_REFUND_REQUESTED / _PROCESSED / _FAILED / _SPENT_LOWERED).
//
// Statuses: CREATING → PENDING → PROCESSED | FAILED (CREATING → PROCESSED | FAILED directly when Razorpay answers so).
// CREATING holds a per-payment lock (lockKey "<source>:<paymentRef>", unique), so only one refund of a payment talks
// to Razorpay at a time. A Razorpay answer that was lost (timeout, 5xx) is found again by the refund's receipt /
// notes.project_refund_id; with no trace after STALE_LOCK_MS the row is FAILED (nothing was refunded).
// Idempotency: the dialog sends an idempotencyKey (unique). The same key again returns the same refund, never a second one.
//
// Effects when a refund is PROCESSED (each once, safe to repeat):
//   - the client is told (in-app + email + WhatsApp template, through sendNotificationToUser): amount, reason, 5 to 7
//     working days;
//   - Project.spent goes down ONLY when the payment is now refunded in full and was counted in spent (website payment,
//     or a WhatsApp 20% applied at the hire): by that payment's base share, so its installment shows as due again.
//     A partial refund keeps Project.spent (a goodwill refund): the plan marks an installment paid only when spent
//     covers it in full, so lowering spent by a part would ask the client for the whole installment again.
//     Guarded by spentKey (unique per payment): never twice.
//   - expert payouts (Payment, PayoutRequest) and the project status are never changed.
// WhatsApp 20% payments not applied yet (PAID / MISMATCH / REFUND_PENDING) go through the WhatsApp flow's own
// approveRefund (full only), so that flow keeps its statuses (→ REFUNDED) exactly as today.
//
// Round 6 (R1): every payment says why it can't be refunded (Razorpay's 180-day window, not found under this server's
// keys, already refunded...), Razorpay's refusals are put in those words, the panel shows the key mode (test / live,
// never the key), and a payment Razorpay no longer refunds (older than 180 days) can be recorded as refunded by bank
// transfer (method BANK_TRANSFER: nothing goes through Razorpay; same effects as a Razorpay refund once PROCESSED).
//
// Importing this file loads no env/DB: everything comes in through createProjectRefundService().

import razorpayUtils from "razorpay/dist/utils/razorpay-utils.js";
import { z } from "zod";
import { listProjectPayments, PAYMENT_SOURCES, razorpayLookupDetail } from "./payment-sources.js";
import { isPayoutRequestPayment } from "../project-payout-plan.js";
import {
  REASON_MAX_LENGTH,
  REASON_MIN_LENGTH,
  RECHECK_PENDING_MS,
  REFUND_MODE,
  REFUND_SOURCE,
  REFUND_STATUS,
  SOURCE_LABELS,
  STALE_LOCK_MS,
  buildActorFailureNotice,
  buildClientRefundNotice,
  checkRefundAmount,
  computeRefundablePaise,
  describeRazorpayError,
  isDefiniteRazorpayRejection,
  isFinalStatus,
  ledgerRefundedPaise,
  mapRazorpayRefundStatus,
  notesOf,
  parseRupeesToPaise,
  paymentKeyOf,
  processedRefundedPaise,
  refundReceipt,
} from "./refund-math.js";
import { KEY_MODE_LABELS, MIN_REFUND_PAISE, classifyRazorpayRefundError, isTooOldRazorpayText } from "./refund-math.js"; // round 6 (R1)

const { validateWebhookSignature } = razorpayUtils;
const S = REFUND_STATUS;
const NO_EXPERT_REFUND_HOURS = 48;
const HOUR = 60 * 60 * 1000;

export class RefundError extends Error {
  constructor(code, message, status = 400) {
    super(message || code);
    this.name = "RefundError";
    this.code = code;
    this.status = status;
  }
}

const upper = (value) => String(value || "").trim().toUpperCase();
const mergeNotes = (row, patch) => ({ ...notesOf(row), ...patch });

export const REFUND_ROLES = Object.freeze({ ADMIN: "ADMIN", PROJECT_MANAGER: "PROJECT_MANAGER" });

/** ADMIN, or a PROJECT_MANAGER who is this project's manager; both ACTIVE. Anyone else: null. */
export const resolveRefundRole = ({ actor, project }) => {
  if (!actor?.id || upper(actor.status) !== "ACTIVE") return null;
  if (upper(actor.role) === REFUND_ROLES.ADMIN) return REFUND_ROLES.ADMIN;
  const roles = new Set([upper(actor.role), ...(Array.isArray(actor.roles) ? actor.roles.map(upper) : [])]);
  if (roles.has(REFUND_ROLES.PROJECT_MANAGER) && project?.managerId && String(project.managerId) === String(actor.id)) {
    return REFUND_ROLES.PROJECT_MANAGER;
  }
  return null;
};

const refundInputSchema = z.object({
  paymentKey: z.string().trim().min(3).max(200),
  full: z.boolean().optional().default(false),
  amount: z.union([z.number(), z.string()]).optional().nullable(),
  reason: z.string().trim().min(REASON_MIN_LENGTH).max(REASON_MAX_LENGTH),
  idempotencyKey: z.string().trim().regex(/^[A-Za-z0-9_-]{8,80}$/),
  // round 6 (R1): BANK_TRANSFER records a refund the team already sent by bank (only for a payment past Razorpay's
  // 180-day window), with the bank's reference (UTR).
  method: z.enum([REFUND_MODE.RAZORPAY, REFUND_MODE.BANK_TRANSFER]).optional().default(REFUND_MODE.RAZORPAY),
  bankReference: z.string().trim().max(80).optional().nullable(),
});

const BANK_REFERENCE = /^[A-Za-z0-9][A-Za-z0-9 /_-]{3,59}$/;

/** The dialog's body → { paymentKey, full, amountPaise, reason, idempotencyKey } or a RefundError (400). */
export const parseRefundInput = (body = {}) => {
  const parsed = refundInputSchema.safeParse(body || {});
  if (!parsed.success) {
    const field = parsed.error.issues?.[0]?.path?.[0];
    if (field === "reason") throw new RefundError("BAD_REASON", `Write the reason (${REASON_MIN_LENGTH} to ${REASON_MAX_LENGTH} letters). The client sees it.`);
    if (field === "idempotencyKey") throw new RefundError("BAD_KEY", "Please reopen the refund window and try again.");
    throw new RefundError("BAD_INPUT", "Choose a payment and an amount.");
  }
  const { paymentKey, full, amount, reason, idempotencyKey, method } = parsed.data;
  const amountPaise = full ? null : parseRupeesToPaise(amount);
  if (!full && amountPaise === null) throw new RefundError("BAD_AMOUNT", "Enter the amount to refund in rupees (for example 2500 or 2500.50).");
  // The reason goes into the client's email as text: no tags.
  const cleanReason = reason.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
  if (cleanReason.length < REASON_MIN_LENGTH) throw new RefundError("BAD_REASON", `Write the reason (${REASON_MIN_LENGTH} to ${REASON_MAX_LENGTH} letters). The client sees it.`);
  let bankReference = null;
  if (method === REFUND_MODE.BANK_TRANSFER) {
    bankReference = String(parsed.data.bankReference || "").replace(/\s+/g, " ").trim();
    if (!BANK_REFERENCE.test(bankReference)) {
      throw new RefundError("BAD_REFERENCE", "Enter the bank transfer reference (UTR): 4 to 60 letters or numbers.");
    }
  }
  return { paymentKey, full: Boolean(full), amountPaise, reason: cleanReason, idempotencyKey, method, bankReference };
};

const isUniqueError = (error, field = null) =>
  error?.code === "P2002" && (!field || JSON.stringify(error?.meta?.target ?? "").includes(field));

const PROBLEM_TEXT = Object.freeze({
  razorpay_not_configured: "Razorpay is not set up on the server, so this payment can't be checked or refunded here.",
  razorpay_unavailable: "Razorpay could not be reached. Try again in a minute.",
  // round 6 (R1): the senior's words
  razorpay_not_found:
    "This payment is not found in the Razorpay account this server uses (test and live keys may be mixed, or it was paid on another account).",
  too_old: "Payment older than 180 days: Razorpay no longer refunds it. Refund it by bank transfer and record it here.",
  razorpay_refused: "Razorpay refused to show this payment, so it can't be refunded here. Razorpay's words are below.",
  razorpay_auth_failed: "Razorpay did not accept this server's Razorpay keys, so this payment can't be checked or refunded here. Check the Razorpay keys on the server.",
  not_captured: "Razorpay has not captured this payment yet, so it can't be refunded.",
  no_payment_id: "This WhatsApp payment has no Razorpay payment to refund.",
  unverified: "Razorpay does not show this project on the payment, so it can't be refunded here. Use the Razorpay dashboard.",
});
export const problemText = (problem, { keyMode = null } = {}) => {
  if (!problem) return null;
  const text = PROBLEM_TEXT[problem] || `Razorpay says this payment is ${String(problem).replace(/^payment_/, "").replace(/_/g, " ")}.`;
  // round 6 (R1): which keys this server uses (the mode only, never the key)
  const label = keyMode ? KEY_MODE_LABELS[keyMode] : null;
  return label && problem === "razorpay_not_found" ? `${text} This server uses ${label}.` : text;
};

// Round 6 (R1): why Razorpay refused a refund, in the same plain words (Razorpay's own words kept after them).
const REFUND_FAILURE_TEXT = Object.freeze({
  too_old: PROBLEM_TEXT.too_old,
  already_refunded: "Already fully refunded at Razorpay. Nothing more can be refunded on this payment.",
  over_refund: "Razorpay says this is more than what is left to refund on this payment. Refresh the page and try a smaller amount.",
});

/** A 4xx answer to payments.refund → { code, text } for the refund's failureReason (never a key). */
export const refundFailureText = (error, { keyMode = null } = {}) => {
  const code = classifyRazorpayRefundError(error);
  const words = razorpayLookupDetail(error) || razorpayLookupDetail({ error: { description: describeRazorpayError(error) } });
  const base = !code ? null : REFUND_FAILURE_TEXT[code] || problemText(code, { keyMode });
  const text = base ? `${base}${words ? ` (Razorpay said: ${words})` : ""}` : `Razorpay: ${words || "it did not refund this payment."}`;
  return { code, text: text.slice(0, 500) };
};

/** One line under a payment on the panel: why it can't be refunded now, or null when it can. */
const paymentStatusText = (payment, { keyMode = null } = {}) => {
  const amount = Number(payment?.amountPaise);
  if (payment?.inProgress) return "A refund of this payment is being processed.";
  if (payment?.prepaymentStatus === "REFUNDED" || (amount > 0 && Number(payment?.refundedPaise || 0) >= amount)) return "Already fully refunded.";
  if (payment?.problem) return problemText(payment.problem, { keyMode });
  const left = Number(payment?.refundablePaise || 0);
  if (left > 0 && left < MIN_REFUND_PAISE) return "Less than ₹1 left to refund.";
  return null;
};

const PREPAYMENT_REASON_TEXT = Object.freeze({
  not_refundable: "This WhatsApp payment can't be refunded from here any more. Refresh the page.",
  no_payment_id: PROBLEM_TEXT.no_payment_id,
  razorpay_not_configured: PROBLEM_TEXT.razorpay_not_configured,
  razorpay_error: "Razorpay could not refund this payment right now. Please try again.",
});

export const createProjectRefundService = ({
  prisma,
  razorpay = null,
  getPrepayments = null, // async () → the WhatsApp prepayment service ({ approveRefund })
  notifyUser = null, // (userId, notification) → sendNotificationToUser
  now = () => Date.now(),
  logger = console,
  webhookSecret = () => process.env.RAZORPAY_WEBHOOK_SECRET,
  sources = PAYMENT_SOURCES,
  keyMode = () => null, // round 6 (R1): () → "test" | "live" | "unknown" | null (from the key id; never the key)
} = {}) => {
  // No model = the server runs without the project_refunds migration / prisma generate yet.
  if (!prisma?.projectRefund) throw new RefundError("NOT_READY", "Refunds need the latest database update on the server.", 503);
  const table = prisma.projectRefund;
  const log = logger || console;
  const nowDate = () => new Date(now());
  const getWebhookSecret = () => String((typeof webhookSecret === "function" ? webhookSecret() : webhookSecret) || "").trim();
  const currentKeyMode = () => {
    try {
      const mode = typeof keyMode === "function" ? keyMode() : keyMode;
      return mode && KEY_MODE_LABELS[mode] ? mode : null;
    } catch {
      return null;
    }
  };

  // ---------------------------------------------------------------- reads
  const loadProject = (projectId) =>
    prisma.project.findUnique({
      where: { id: String(projectId) },
      select: {
        id: true,
        title: true,
        ownerId: true,
        managerId: true,
        spent: true,
        status: true,
        proposals: { select: { id: true, status: true, freelancerId: true } },
      },
    });

  const loadActor = (userId) =>
    userId
      ? prisma.user.findUnique({ where: { id: String(userId) }, select: { id: true, role: true, roles: true, status: true, fullName: true } })
      : null;

  const authorize = async ({ projectId, userId }) => {
    if (!userId) throw new RefundError("AUTH", "Please sign in again.", 401);
    const [actor, project] = await Promise.all([loadActor(userId), projectId ? loadProject(projectId) : null]);
    if (!project) throw new RefundError("NOT_FOUND", "Project not found.", 404);
    const role = resolveRefundRole({ actor, project });
    if (!role) throw new RefundError("FORBIDDEN", "Only an admin or this project's project manager can refund.", 403);
    return { actor, role, project };
  };

  const ledgerFor = (projectId) => table.findMany({ where: { projectId: String(projectId) }, orderBy: { createdAt: "desc" }, take: 200 });
  const rowsOfPayment = (row) => table.findMany({ where: { projectId: row.projectId, source: row.source, paymentRef: row.paymentRef } });

  const audit = async (action, row, { oldValue = null, newValue = {}, ownerId = null } = {}) => {
    if (typeof prisma.engagementAdminAuditLog?.create !== "function") return;
    try {
      await prisma.engagementAdminAuditLog.create({
        data: {
          adminId: row.requestedById || null,
          targetUserId: ownerId,
          action,
          entityType: "PROJECT",
          entityId: row.projectId,
          oldValue,
          newValue: {
            refundId: row.id,
            source: row.source,
            paymentRef: row.paymentRef,
            amountPaise: row.amountPaise,
            kind: row.kind,
            status: row.status,
            razorpayRefundId: row.razorpayRefundId || null,
            byRole: row.requestedByRole,
            ...newValue,
          },
          reason: String(row.reason || "").slice(0, 500),
        },
      });
    } catch (error) {
      log.warn?.(`[refunds] audit log ${action} failed:`, error?.message || error);
    }
  };

  const notify = async (userId, notification) => {
    if (!userId || typeof notifyUser !== "function") return false;
    try {
      await notifyUser(userId, notification);
      return true;
    } catch (error) {
      log.warn?.("[refunds] notification failed:", error?.message || error);
      return false;
    }
  };

  // ---------------------------------------------------------------- effects (each idempotent)
  /** Lower Project.spent by the payment's base share when this refund completed a full refund of a counted payment. */
  const applySpentEffect = async (row) => {
    const notes = notesOf(row);
    if (!notes.countedInSpent) return { applied: false, reason: "not_counted" };
    if (row.spentKey || row.spentAppliedAt) return { applied: false, reason: "already" };
    const key = paymentKeyOf(row);
    const siblings = await rowsOfPayment(row);
    if (siblings.some((sibling) => sibling.spentKey === key)) return { applied: false, reason: "already" };
    const processed = processedRefundedPaise(siblings.map((sibling) => (sibling.id === row.id ? { ...sibling, status: S.PROCESSED } : sibling)));
    const paymentTotal = Math.round(Number(notes.paymentAmountPaise || 0));
    if (!(paymentTotal > 0) || processed < paymentTotal) return { applied: false, reason: "partial" };

    let claim;
    try {
      claim = await table.updateMany({ where: { id: row.id, spentKey: null }, data: { spentKey: key } });
    } catch (error) {
      if (isUniqueError(error)) return { applied: false, reason: "already" };
      throw error;
    }
    if (!claim?.count) return { applied: false, reason: "already" };

    const base = Math.max(0, Math.round(Number(notes.paymentBaseAmount || 0)));
    let before = null;
    let delta = 0;
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const project = await prisma.project.findUnique({ where: { id: row.projectId }, select: { id: true, spent: true } });
        if (!project) break;
        const current = Math.max(0, Math.round(Number(project.spent || 0)));
        const take = Math.min(base, current);
        if (take <= 0) {
          before = current;
          break;
        }
        const updated = await prisma.project.updateMany({ where: { id: row.projectId, spent: current }, data: { spent: current - take } });
        if (updated?.count) {
          before = current;
          delta = take;
          break;
        }
      }
    } catch (error) {
      await table.updateMany({ where: { id: row.id, spentKey: key }, data: { spentKey: null } }).catch(() => null);
      throw error;
    }
    if (before === null) {
      // Project gone or spent kept changing: let a later check try again.
      await table.updateMany({ where: { id: row.id, spentKey: key }, data: { spentKey: null } }).catch(() => null);
      return { applied: false, reason: "busy" };
    }
    await table.updateMany({ where: { id: row.id }, data: { spentDelta: delta, spentAppliedAt: nowDate() } });
    await audit("PROJECT_REFUND_SPENT_LOWERED", { ...row, spentKey: key }, { oldValue: { spent: before }, newValue: { spent: before - delta, spentDelta: delta } });
    return { applied: delta > 0, delta, before };
  };

  const notifyClient = async (row, project) => {
    const claim = await table.updateMany({ where: { id: row.id, clientNotifiedAt: null }, data: { clientNotifiedAt: nowDate() } });
    if (!claim?.count || !project?.ownerId) return false;
    const notice = buildClientRefundNotice({ amountPaise: row.amountPaise, projectTitle: project.title, reason: row.reason, mode: notesOf(row).mode || null });
    return notify(project.ownerId, {
      audience: "client",
      type: "refund",
      title: notice.title,
      message: notice.message,
      data: { projectId: row.projectId, refundId: row.id, link: `client/project/${row.projectId}` },
    });
  };

  /** Everything a PROCESSED refund does, once. Marks notes.effectsDoneAt when all went through. */
  const runProcessedEffects = async (row) => {
    const project = await loadProject(row.projectId).catch(() => null);
    let spent = null;
    try {
      spent = await applySpentEffect(row);
    } catch (error) {
      log.error?.("[refunds] lowering the paid total failed (checked again later):", error?.message || error);
    }
    await notifyClient(row, project);
    const current = (await table.findUnique({ where: { id: row.id } })) || row;
    // Not done while the paid total could not be updated: the next check (page load, webhook) tries again.
    if (!spent || spent.reason === "busy") return current;
    const notes = mergeNotes(current, { effectsDoneAt: nowDate().toISOString() });
    await table.updateMany({ where: { id: row.id }, data: { notes } });
    return { ...current, notes };
  };

  const runFailedEffects = async (row, { notifyActor = true } = {}) => {
    const project = await loadProject(row.projectId).catch(() => null);
    await audit("PROJECT_REFUND_FAILED", row, { ownerId: project?.ownerId || null, newValue: { failureReason: row.failureReason || null } });
    if (!notifyActor) return;
    const notice = buildActorFailureNotice({ amountPaise: row.amountPaise, projectTitle: project?.title, failureReason: row.failureReason });
    await notify(row.requestedById, {
      type: "refund_failed",
      title: notice.title,
      message: notice.message,
      data: {
        projectId: row.projectId,
        refundId: row.id,
        link: row.requestedByRole === REFUND_ROLES.ADMIN ? `admin/projects/${row.projectId}?refund=1` : `project-manager/projects/${row.projectId}?refund=1`,
      },
    });
  };

  // ---------------------------------------------------------------- state changes (monotonic: PROCESSED is final)
  const markFailed = async (row, failureReason, { notifyActor = true, notesPatch = null } = {}) => {
    const data = { status: S.FAILED, failureReason: String(failureReason || "Not refunded").slice(0, 500), lockKey: null, lastCheckedAt: nowDate() };
    if (notesPatch) data.notes = mergeNotes(row, notesPatch); // round 6 (R1): e.g. { failureCode: "too_old" }
    const result = await table.updateMany({ where: { id: row.id, status: { in: [S.CREATING, S.PENDING] } }, data });
    if (!result?.count) return (await table.findUnique({ where: { id: row.id } })) || row;
    const fresh = { ...row, ...data };
    await runFailedEffects(fresh, { notifyActor });
    return fresh;
  };

  /** Apply what Razorpay says about our refund (from the create answer, a lookup or the webhook). */
  const applyRazorpayRefundState = async (row, entity, { via, notifyActor = true } = {}) => {
    if (!row || row.status === S.PROCESSED) return row;
    const next = mapRazorpayRefundStatus(entity?.status);
    const refundId = entity?.id ? String(entity.id) : row.razorpayRefundId || null;
    if (row.status === next && (row.razorpayRefundId || null) === refundId) {
      await table.updateMany({ where: { id: row.id }, data: { lastCheckedAt: nowDate() } }).catch(() => null);
      return row;
    }
    if (row.status === S.FAILED && next === S.FAILED) return row;
    const data = {
      status: next,
      razorpayRefundId: refundId,
      lockKey: null,
      lastCheckedAt: nowDate(),
      notes: mergeNotes(row, { razorpayStatus: entity?.status ? String(entity.status) : null, lastVia: via || null }),
    };
    if (next === S.PROCESSED) data.processedAt = nowDate();
    if (next === S.FAILED) data.failureReason = "Razorpay could not complete this refund. Nothing was refunded.";
    const result = await table.updateMany({ where: { id: row.id, status: row.status }, data });
    if (!result?.count) return (await table.findUnique({ where: { id: row.id } })) || row; // another caller moved it
    const fresh = { ...row, ...data };
    if (next === S.PROCESSED) {
      const project = await loadProject(row.projectId).catch(() => null);
      await audit("PROJECT_REFUND_PROCESSED", fresh, { ownerId: project?.ownerId || null, newValue: { via: via || null } });
      return runProcessedEffects(fresh);
    }
    if (next === S.FAILED) await runFailedEffects(fresh, { notifyActor });
    return fresh;
  };

  /** Our refund at Razorpay, by its receipt / notes. undefined = could not ask; null = Razorpay has none. */
  const findRazorpayRefundFor = async (row) => {
    if (!row.razorpayPaymentId || typeof razorpay?.payments?.fetchMultipleRefund !== "function") return undefined;
    try {
      const list = await razorpay.payments.fetchMultipleRefund(row.razorpayPaymentId, { count: 100 });
      const items = Array.isArray(list?.items) ? list.items : [];
      return items.find((item) => notesOf(item).project_refund_id === row.id || item?.receipt === refundReceipt(row.id)) || null;
    } catch (error) {
      log.warn?.("[refunds] Razorpay refund lookup failed:", describeRazorpayError(error));
      return undefined;
    }
  };

  const touch = (row, notesPatch = null) =>
    table
      .updateMany({ where: { id: row.id }, data: notesPatch ? { lastCheckedAt: nowDate(), notes: mergeNotes(row, notesPatch) } : { lastCheckedAt: nowDate() } })
      .catch(() => null);

  /** Bring one unfinished refund up to date (page load: light; "Check status": force). */
  const reconcileRow = async (row, { force = false } = {}) => {
    const sinceCheck = row.lastCheckedAt ? now() - new Date(row.lastCheckedAt).getTime() : Infinity;
    const age = now() - new Date(row.createdAt).getTime();
    const notes = notesOf(row);

    if (row.status === S.PROCESSED) {
      // Effects that did not finish (a crash between the status and the effects): run them again (idempotent).
      if (!notes.effectsDoneAt) return runProcessedEffects(row);
      return row;
    }
    if (row.status === S.FAILED) return row;

    if (row.status === S.PENDING) {
      if (!force && sinceCheck < RECHECK_PENDING_MS) return row;
      let refundId = row.razorpayRefundId;
      if (!refundId && notes.mode === REFUND_MODE.PREPAYMENT && typeof prisma.whatsAppPrepayment?.findUnique === "function") {
        const prepayment = await prisma.whatsAppPrepayment.findUnique({ where: { id: row.paymentRef } });
        refundId = prepayment?.refundId && !String(prepayment.refundId).startsWith("pending:") ? String(prepayment.refundId) : null;
      }
      if (!refundId || !row.razorpayPaymentId || typeof razorpay?.payments?.fetchRefund !== "function") {
        await touch(row);
        return row;
      }
      try {
        const entity = await razorpay.payments.fetchRefund(row.razorpayPaymentId, refundId);
        return applyRazorpayRefundState({ ...row }, { ...entity, id: entity?.id || refundId }, { via: "sync" });
      } catch (error) {
        log.warn?.("[refunds] Razorpay refund status check failed:", describeRazorpayError(error));
        await touch(row);
        return row;
      }
    }

    // CREATING: a call is running, or its answer was lost.
    const unknown = Boolean(notes.outcomeUnknown);
    if (!(age > STALE_LOCK_MS || (unknown && (force || sinceCheck >= RECHECK_PENDING_MS)))) return row;
    // Round 6 (R1): a bank transfer record is PROCESSED right after it is made; one left behind did not save.
    if (notes.mode === REFUND_MODE.BANK_TRANSFER) {
      if (age > STALE_LOCK_MS) return markFailed(row, "The bank transfer record did not finish saving. Nothing was recorded: record it again.", { notifyActor: false });
      await touch(row);
      return row;
    }
    if (notes.mode === REFUND_MODE.PREPAYMENT) {
      const prepayment =
        typeof prisma.whatsAppPrepayment?.findUnique === "function" ? await prisma.whatsAppPrepayment.findUnique({ where: { id: row.paymentRef } }) : null;
      if (prepayment?.status === "REFUNDED") {
        const refundId = prepayment.refundId && !String(prepayment.refundId).startsWith("pending:") ? String(prepayment.refundId) : null;
        return applyRazorpayRefundState(row, { id: refundId, status: notesOf(prepayment).refundStatus || "pending" }, { via: "sync" });
      }
      if (age > STALE_LOCK_MS) return markFailed(row, "The WhatsApp refund did not finish. Nothing was refunded; you can try again.");
      await touch(row);
      return row;
    }
    const found = await findRazorpayRefundFor(row);
    if (found) return applyRazorpayRefundState(row, found, { via: "sync" });
    if (found === null && age > STALE_LOCK_MS) return markFailed(row, "Razorpay has no record of this refund. Nothing was refunded; you can try again.");
    await touch(row);
    return row;
  };

  const reconcile = async (rows, options = {}) => {
    const out = [];
    for (const row of rows) {
      const needs = !isFinalStatus(row.status) || (row.status === S.PROCESSED && !notesOf(row).effectsDoneAt);
      if (!needs) {
        out.push(row);
        continue;
      }
      try {
        out.push((await reconcileRow(row, options)) || row);
      } catch (error) {
        log.warn?.("[refunds] refund check failed:", error?.message || error);
        out.push(row);
      }
    }
    return out;
  };

  // ---------------------------------------------------------------- payments + overview
  const buildPayments = async (project, rows) => {
    const payments = await listProjectPayments({ prisma, razorpay, project, sources, logger: log, now });
    return payments.map((listed) => {
      const ours = rows.filter((row) => paymentKeyOf(row) === listed.key);
      // Round 6 (R1): Razorpay already refused a refund of this payment as past its 180-day window: that is the reason
      // shown (whatever the lookup says now), so the team refunds it by bank transfer.
      const refusedAsTooOld = ours.some(
        (row) => row.status === S.FAILED && (notesOf(row).failureCode === "too_old" || isTooOldRazorpayText(row.failureReason))
      );
      const payment =
        refusedAsTooOld && listed.refundMode === REFUND_MODE.RAZORPAY && listed.razorpayStatus !== "refunded" && listed.problem !== "unverified"
          ? { ...listed, problem: "too_old" }
          : listed;
      const ledgerPaise = ledgerRefundedPaise(ours);
      const inProgress = ours.some((row) => row.status === S.CREATING);
      const refundablePaise =
        // An amount from our records (Razorpay could not be read) is never refundable here.
        payment.problem || payment.amountFromRecords || payment.amountPaise === null || payment.prepaymentStatus === "REFUNDED"
          ? 0
          : computeRefundablePaise({ amountPaise: payment.amountPaise, razorpayRefundedPaise: payment.razorpayRefundedPaise, ledgerPaise });
      const refundedPaise = Math.max(Math.round(Number(payment.razorpayRefundedPaise || 0)), ledgerPaise);
      // Round 6 (R1): what can still be recorded as refunded by bank transfer (only past Razorpay's window, amount known:
      // Razorpay's, or our record when Razorpay could not be read).
      const bankRefundablePaise =
        payment.problem === "too_old" && payment.refundMode === REFUND_MODE.RAZORPAY && payment.amountPaise !== null
          ? computeRefundablePaise({ amountPaise: payment.amountPaise, razorpayRefundedPaise: payment.razorpayRefundedPaise, ledgerPaise })
          : 0;
      return { ...payment, ledgerPaise, refundedPaise, refundablePaise, bankRefundablePaise, inProgress };
    });
  };

  const publicPayment = (payment) => ({
    key: payment.key,
    source: payment.source,
    sourceLabel: payment.sourceLabel || SOURCE_LABELS[payment.source] || payment.source,
    paymentRef: payment.paymentRef,
    razorpayPaymentId: payment.razorpayPaymentId || null,
    installment: payment.installment || null,
    paidAt: payment.paidAt || null,
    amountPaise: payment.amountPaise,
    // true: amountPaise is our own record (Razorpay could not confirm it), not Razorpay's.
    amountFromRecords: Boolean(payment.amountFromRecords),
    refundedPaise: payment.refundedPaise,
    ledgerRefundedPaise: payment.ledgerPaise || 0,
    refundablePaise: payment.refundablePaise,
    countedInSpent: Boolean(payment.countedInSpent),
    baseAmount: payment.baseAmount || 0,
    fullOnly: Boolean(payment.fullOnly),
    refundMode: payment.refundMode,
    refundRequested: Boolean(payment.refundRequested),
    prepaymentStatus: payment.prepaymentStatus || null,
    inProgress: Boolean(payment.inProgress),
    problem: payment.problem || null,
    problemText: problemText(payment.problem, { keyMode: currentKeyMode() }),
    // Razorpay's own short words (e.g. "The id provided does not exist"). Only ADMIN / this project's PM read this.
    problemDetail: payment.problemDetail || null,
    // round 6 (R1): the row's own line (why it can't be refunded now, or null), found under this server's keys,
    // and what can be recorded as refunded by bank transfer (a payment Razorpay no longer refunds).
    statusText: paymentStatusText(payment, { keyMode: currentKeyMode() }),
    foundAtRazorpay: Boolean(payment.foundAtRazorpay),
    bankRefundablePaise: payment.bankRefundablePaise || 0,
    canRecordBankRefund: Number(payment.bankRefundablePaise || 0) >= MIN_REFUND_PAISE && !payment.inProgress,
  });

  const publicRefund = (row, names) => ({
    id: row.id,
    source: row.source,
    sourceLabel: SOURCE_LABELS[row.source] || row.source,
    paymentRef: row.paymentRef,
    razorpayPaymentId: row.razorpayPaymentId || null,
    razorpayRefundId: row.razorpayRefundId || null,
    amountPaise: row.amountPaise,
    kind: row.kind,
    reason: row.reason,
    status: row.status,
    checking: row.status === S.CREATING && Boolean(notesOf(row).outcomeUnknown),
    requestedBy: { id: row.requestedById, name: names.get(String(row.requestedById)) || null, role: row.requestedByRole },
    createdAt: row.createdAt,
    processedAt: row.processedAt || null,
    failureReason: row.status === S.FAILED ? row.failureReason || null : null,
    spentDelta: row.spentDelta || 0,
    clientNotified: Boolean(row.clientNotifiedAt),
    outside: false,
    // round 6 (R1)
    method: notesOf(row).mode === REFUND_MODE.BANK_TRANSFER ? REFUND_MODE.BANK_TRANSFER : REFUND_MODE.RAZORPAY,
    bankReference: notesOf(row).mode === REFUND_MODE.BANK_TRANSFER ? notesOf(row).bankReference || null : null,
  });

  /** WhatsApp refunds made by the WhatsApp flow itself (Inbox or automatic): shown in the history too. */
  const outsideRefunds = (payments, rows) => {
    const known = new Set(rows.map((row) => row.razorpayRefundId).filter(Boolean));
    const ourPrepaymentRefs = new Set(rows.filter((row) => row.source === REFUND_SOURCE.WHATSAPP_PREPAYMENT && row.status !== S.FAILED).map((row) => row.paymentRef));
    return payments
      .filter((payment) => payment.outsideRefund && !ourPrepaymentRefs.has(payment.paymentRef))
      .filter((payment) => !payment.outsideRefund.razorpayRefundId || !known.has(payment.outsideRefund.razorpayRefundId))
      .map((payment) => ({
        id: `whatsapp:${payment.paymentRef}`,
        source: payment.source,
        sourceLabel: payment.sourceLabel,
        paymentRef: payment.paymentRef,
        razorpayPaymentId: payment.razorpayPaymentId || null,
        razorpayRefundId: payment.outsideRefund.razorpayRefundId,
        amountPaise: payment.amountPaise,
        kind: "FULL",
        reason: payment.outsideRefund.reason || "",
        status: S.PROCESSED,
        checking: false,
        requestedBy: {
          id: null,
          name: !payment.outsideRefund.by || payment.outsideRefund.by === "auto" ? "Automatic (WhatsApp flow)" : "Admin (WhatsApp Inbox)",
          role: null,
        },
        createdAt: payment.outsideRefund.at,
        processedAt: payment.outsideRefund.at,
        failureReason: null,
        spentDelta: 0,
        clientNotified: false,
        outside: true,
      }));
  };

  const expertPayouts = async (projectId) => {
    const sum = (rows, field) => (Array.isArray(rows) ? rows : []).reduce((total, row) => total + Math.max(0, Number(row?.[field] || 0)), 0);
    try {
      const [payments, payoutRequests] = await Promise.all([
        typeof prisma.payment?.findMany === "function"
          ? prisma.payment.findMany({ where: { projectId: String(projectId), status: "COMPLETED" }, select: { freelancerAmount: true, description: true } })
          : [],
        typeof prisma.payoutRequest?.findMany === "function"
          ? prisma.payoutRequest.findMany({ where: { projectId: String(projectId), status: "PAID" }, select: { amount: true } })
          : [],
      ]);
      // A request marked PAID also writes a COMPLETED Payment row: count it once (as the request).
      const direct = (Array.isArray(payments) ? payments : []).filter((payment) => !isPayoutRequestPayment(payment));
      return { payments: sum(direct, "freelancerAmount"), payoutRequests: sum(payoutRequests, "amount") };
    } catch (error) {
      log.warn?.("[refunds] payout lookup failed:", error?.message || error);
      return { payments: 0, payoutRequests: 0 };
    }
  };

  const buildOverview = async ({ project, role, rows }) => {
    const payments = await buildPayments(project, rows);
    const userIds = [...new Set(rows.map((row) => String(row.requestedById || "")).filter(Boolean))];
    const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } }) : [];
    const names = new Map(users.map((user) => [String(user.id), user.fullName || null]));
    const refunds = [...rows.map((row) => publicRefund(row, names)), ...outsideRefunds(payments, rows)].sort(
      (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    );
    const hasExpert = (project.proposals || []).some((proposal) => upper(proposal?.status) === "ACCEPTED");
    const paidPaise = payments.reduce((sum, payment) => sum + Math.max(0, Number(payment.amountPaise || 0)), 0);
    const fromRecordsPaise = payments
      .filter((payment) => payment.amountFromRecords)
      .reduce((sum, payment) => sum + Math.max(0, Number(payment.amountPaise || 0)), 0);
    const refundedPaise = refunds.filter((refund) => refund.status === S.PROCESSED).reduce((sum, refund) => sum + Number(refund.amountPaise || 0), 0);
    const inProgressPaise = refunds
      .filter((refund) => refund.status === S.CREATING || refund.status === S.PENDING)
      .reduce((sum, refund) => sum + Number(refund.amountPaise || 0), 0);
    const oldestHeld = payments.find((payment) => !payment.countedInSpent && payment.refundablePaise > 0 && payment.paidAt);
    // Round 6 (R1): read-only key check. The mode of RAZORPAY_API_KEY (never the key) against the payments: one Razorpay
    // found is of the same mode; one it says does not exist was most likely paid with the other keys (or account).
    const keyModeNow = currentKeyMode();
    const keyLabel = keyModeNow ? KEY_MODE_LABELS[keyModeNow] : "Not set up";
    const found = payments.filter((payment) => payment.foundAtRazorpay).length;
    const notFound = payments.filter((payment) => payment.problem === "razorpay_not_found" || payment.lookupProblem === "razorpay_not_found").length;
    const otherKeys = keyModeNow === "live" ? "test" : keyModeNow === "test" ? "live" : "other";
    const razorpayKeys = {
      mode: keyModeNow,
      label: keyLabel,
      paymentsFound: found,
      paymentsNotFound: notFound,
      note:
        notFound > 0
          ? `${notFound === 1 ? "1 payment is" : `${notFound} payments are`} not in the Razorpay account this server uses (${keyLabel}). A payment made while the site used ${otherKeys} keys, or on another Razorpay account, can't be found or refunded here.`
          : found > 0
            ? `Razorpay found ${found === 1 ? "this payment" : `all ${found} payments`} with these keys.`
            : null,
    };
    return {
      project: { id: project.id, title: project.title, spent: Number(project.spent || 0), status: project.status, hasExpert },
      role,
      canRefund: true,
      razorpayConfigured: typeof razorpay?.payments?.refund === "function",
      razorpayKeys,
      payments: payments.map(publicPayment),
      refunds,
      // fromRecordsPaise: the part of paidPaise that is our own record, not confirmed by Razorpay.
      totals: { paidPaise, refundedPaise, inProgressPaise, fromRecordsPaise },
      expertPayouts: await expertPayouts(project.id),
      hints: {
        // The doc's rule: no expert 48 hours after the 20% → full refund. Shown to the team; never automatic here.
        noExpertAfter48h: Boolean(!hasExpert && oldestHeld && now() - new Date(oldestHeld.paidAt).getTime() >= NO_EXPERT_REFUND_HOURS * HOUR),
      },
    };
  };

  const getOverview = async ({ projectId, userId, force = false }) => {
    const { role, project } = await authorize({ projectId, userId });
    await reconcile(await ledgerFor(project.id), { force });
    const fresh = (await loadProject(project.id)) || project;
    return buildOverview({ project: fresh, role, rows: await ledgerFor(project.id) });
  };

  // ---------------------------------------------------------------- create
  const runRazorpayRefund = async (row) => {
    if (typeof razorpay?.payments?.refund !== "function") return markFailed(row, PROBLEM_TEXT.razorpay_not_configured, { notifyActor: false });
    let entity;
    try {
      entity = await razorpay.payments.refund(row.razorpayPaymentId, {
        amount: row.amountPaise,
        speed: "normal",
        receipt: refundReceipt(row.id),
        notes: {
          project_id: String(row.projectId),
          project_refund_id: String(row.id),
          reason: String(row.reason || "").slice(0, 200),
          by_role: String(row.requestedByRole || ""),
        },
      });
    } catch (error) {
      if (isDefiniteRazorpayRejection(error)) {
        // Round 6 (R1): in plain words (180 days, not found under these keys, already refunded...), code kept on the row.
        const failure = refundFailureText(error, { keyMode: currentKeyMode() });
        return markFailed(row, failure.text, { notifyActor: false, notesPatch: failure.code ? { failureCode: failure.code } : null });
      }
      // The answer was lost: Razorpay may or may not have made it. Look once now; else "checking" (lock kept).
      const found = await findRazorpayRefundFor(row);
      if (found) return applyRazorpayRefundState(row, found, { via: "create_lookup", notifyActor: false });
      const patch = { outcomeUnknown: true, error: describeRazorpayError(error), errorAt: nowDate().toISOString() };
      await table.updateMany({ where: { id: row.id, status: S.CREATING }, data: { lastCheckedAt: nowDate(), notes: mergeNotes(row, patch) } });
      log.error?.("[refunds] Razorpay refund answer lost, checking later:", describeRazorpayError(error));
      return { ...row, notes: mergeNotes(row, patch) };
    }
    return applyRazorpayRefundState(row, entity, { via: "create", notifyActor: false });
  };

  const runPrepaymentRefund = async (row) => {
    let result;
    try {
      const service = typeof getPrepayments === "function" ? await getPrepayments() : null;
      if (typeof service?.approveRefund !== "function") return markFailed(row, "The WhatsApp payment service is not available.", { notifyActor: false });
      result = await service.approveRefund({ prepaymentId: row.paymentRef, adminId: row.requestedById, reason: row.reason });
    } catch (error) {
      const patch = { outcomeUnknown: true, error: String(error?.message || error).slice(0, 300), errorAt: nowDate().toISOString() };
      await table.updateMany({ where: { id: row.id, status: S.CREATING }, data: { lastCheckedAt: nowDate(), notes: mergeNotes(row, patch) } });
      log.error?.("[refunds] WhatsApp refund failed to answer, checking later:", error?.message || error);
      return { ...row, notes: mergeNotes(row, patch) };
    }
    if (result?.ok && result.status === "REFUNDED") {
      const prepayment = result.prepayment || {};
      const refundId = prepayment.refundId && !String(prepayment.refundId).startsWith("pending:") ? String(prepayment.refundId) : null;
      return applyRazorpayRefundState(row, { id: refundId, status: notesOf(prepayment).refundStatus || "pending" }, { via: "whatsapp_refund", notifyActor: false });
    }
    if (result?.reason === "in_progress") {
      const patch = { outcomeUnknown: true, error: "in_progress", errorAt: nowDate().toISOString() };
      await table.updateMany({ where: { id: row.id, status: S.CREATING }, data: { lastCheckedAt: nowDate(), notes: mergeNotes(row, patch) } });
      return { ...row, notes: mergeNotes(row, patch) };
    }
    return markFailed(row, PREPAYMENT_REASON_TEXT[result?.reason] || `Not refunded (${result?.reason || result?.status || "unknown"}).`, { notifyActor: false });
  };

  /** Round 6 (R1): a bank transfer the team already sent: PROCESSED now, then the same effects as a Razorpay refund. */
  const recordBankTransfer = async (row, project) => {
    const data = { status: S.PROCESSED, processedAt: nowDate(), lockKey: null, lastCheckedAt: nowDate() };
    const result = await table.updateMany({ where: { id: row.id, status: S.CREATING }, data });
    if (!result?.count) return (await table.findUnique({ where: { id: row.id } })) || row;
    const fresh = { ...row, ...data };
    await audit("PROJECT_REFUND_PROCESSED", fresh, {
      ownerId: project?.ownerId || null,
      newValue: { via: "bank_transfer", bankReference: notesOf(row).bankReference || null },
    });
    return runProcessedEffects(fresh);
  };

  /** What the dialog needs to say after Refund: status, amount and why it failed (never keys). */
  const summarize = (row) => ({
    id: row.id,
    status: row.status,
    amountPaise: row.amountPaise,
    kind: row.kind,
    checking: row.status === S.CREATING,
    failureReason: row.status === S.FAILED ? row.failureReason || null : null,
    spentDelta: row.spentDelta || 0,
    method: notesOf(row).mode === REFUND_MODE.BANK_TRANSFER ? REFUND_MODE.BANK_TRANSFER : REFUND_MODE.RAZORPAY, // round 6 (R1)
  });

  const createRefund = async ({ projectId, userId, input }) => {
    const parsed = parseRefundInput(input);
    const { actor, role, project } = await authorize({ projectId, userId });

    const existing = await table.findUnique({ where: { idempotencyKey: parsed.idempotencyKey } });
    if (existing) {
      if (existing.projectId !== project.id) throw new RefundError("KEY_USED", "Please reopen the refund window and try again.", 409);
      return { refund: summarize(existing), replay: true };
    }

    // Close stale locks first (a crashed call), then read the payments with what is already refunded.
    await reconcile((await ledgerFor(project.id)).filter((row) => row.status === S.CREATING));
    const rows = await ledgerFor(project.id);
    const payments = await buildPayments(project, rows);
    const payment = payments.find((entry) => entry.key === parsed.paymentKey);
    if (!payment) throw new RefundError("PAYMENT_NOT_FOUND", "This payment was not found on the project. Refresh the page.", 404);
    // Round 6 (R1): a bank transfer can be recorded only for a payment Razorpay no longer refunds (180 days).
    const bank = parsed.method === REFUND_MODE.BANK_TRANSFER;
    if (bank) {
      if (payment.problem !== "too_old" || payment.refundMode !== REFUND_MODE.RAZORPAY) {
        throw new RefundError(
          "BANK_NOT_ALLOWED",
          "A bank transfer can be recorded here only for a payment Razorpay no longer refunds (older than 180 days).",
          409
        );
      }
      if (payment.amountPaise === null) throw new RefundError("PAYMENT_PROBLEM", "The amount of this payment is not known, so a bank transfer can't be recorded here.", 409);
    } else if (payment.problem || payment.amountFromRecords) {
      throw new RefundError(
        "PAYMENT_PROBLEM",
        problemText(payment.problem, { keyMode: currentKeyMode() }) || "Razorpay could not confirm this payment, so it can't be refunded here.",
        409
      );
    }
    if (payment.inProgress) throw new RefundError("IN_PROGRESS", "Another refund of this payment is still being processed. Wait a minute and refresh.", 409);
    const check = checkRefundAmount({
      payment: bank ? { ...payment, refundablePaise: payment.bankRefundablePaise, fullOnly: false } : payment,
      full: parsed.full,
      amountPaise: parsed.amountPaise,
    });
    if (!check.ok) throw new RefundError(check.code, check.message, check.code === "BAD_AMOUNT" ? 400 : 409);

    let row;
    try {
      row = await table.create({
        data: {
          projectId: project.id,
          source: payment.source,
          paymentRef: payment.paymentRef,
          razorpayPaymentId: payment.razorpayPaymentId || null,
          amountPaise: check.amountPaise,
          kind: check.kind,
          reason: parsed.reason,
          status: S.CREATING,
          idempotencyKey: parsed.idempotencyKey,
          lockKey: payment.key,
          requestedById: actor.id,
          requestedByRole: role,
          notes: {
            mode: bank ? REFUND_MODE.BANK_TRANSFER : payment.refundMode,
            ...(bank ? { bankReference: parsed.bankReference } : {}), // round 6 (R1)
            countedInSpent: Boolean(payment.countedInSpent),
            paymentAmountPaise: payment.amountPaise,
            paymentBaseAmount: payment.baseAmount || 0,
            installment: payment.installment || null,
            spentAtRequest: Number(project.spent || 0),
          },
        },
      });
    } catch (error) {
      if (isUniqueError(error, "idempotencyKey")) {
        const again = await table.findUnique({ where: { idempotencyKey: parsed.idempotencyKey } });
        if (again && again.projectId === project.id) return { refund: summarize(again), replay: true };
      }
      if (isUniqueError(error)) throw new RefundError("IN_PROGRESS", "Another refund of this payment is being processed. Wait a minute and refresh.", 409);
      throw error;
    }

    // With the lock held: refunds that finished between the list and the lock still count.
    const siblings = await rowsOfPayment(row);
    const refundableNow = computeRefundablePaise({
      amountPaise: payment.amountPaise,
      razorpayRefundedPaise: payment.razorpayRefundedPaise,
      ledgerPaise: ledgerRefundedPaise(siblings, { excludeId: row.id }),
    });
    if (row.amountPaise > refundableNow) {
      await markFailed(row, "More than what is left to refund on this payment.", { notifyActor: false });
      throw new RefundError("OVER_REFUND", "More than what is left to refund on this payment. Refresh the page.", 409);
    }

    await audit("PROJECT_REFUND_REQUESTED", row, { ownerId: project.ownerId || null, oldValue: { spent: Number(project.spent || 0) } });
    const done = bank
      ? await recordBankTransfer(row, project)
      : payment.refundMode === REFUND_MODE.PREPAYMENT
        ? await runPrepaymentRefund(row)
        : await runRazorpayRefund(row);
    return { refund: summarize((await table.findUnique({ where: { id: row.id } })) || done), replay: false };
  };

  // ---------------------------------------------------------------- webhook (refund.created / refund.processed / refund.failed)
  const findRowForRefund = async (entity) => {
    const byRefund = entity?.id ? await table.findUnique({ where: { razorpayRefundId: String(entity.id) } }) : null;
    if (byRefund) return byRefund;
    const ourId = notesOf(entity).project_refund_id;
    if (!ourId) return null;
    const row = await table.findUnique({ where: { id: String(ourId) } });
    if (!row) return null;
    if (row.razorpayPaymentId && entity?.payment_id && String(row.razorpayPaymentId) !== String(entity.payment_id)) return null;
    return row;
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
    if (!event.startsWith("refund.")) return { ok: true, event, handled: false, reason: "ignored_event" };
    const entity = payload?.payload?.refund?.entity || null;
    if (!entity?.id) return { ok: true, event, handled: false, reason: "no_refund" };
    try {
      const row = await findRowForRefund(entity);
      if (!row) return { ok: true, event, handled: false, reason: "unknown_refund" };
      const status = event === "refund.processed" ? "processed" : event === "refund.failed" ? "failed" : entity.status;
      const fresh = await applyRazorpayRefundState(row, { ...entity, status }, { via: "webhook" });
      return { ok: true, event, handled: true, status: fresh?.status || row.status };
    } catch (error) {
      log.error?.("[refunds] webhook failed:", error?.message || error);
      return { ok: false, event, reason: "error" };
    }
  };

  return {
    getOverview,
    syncProject: ({ projectId, userId }) => getOverview({ projectId, userId, force: true }),
    createRefund,
    handleWebhook,
    // for tests / other modules
    reconcileRow,
    applyRazorpayRefundState,
  };
};

// ------------------------------------------------------------------ real singleton (lazy)
let singleton = null;

/** The service with the real Prisma client, the website's Razorpay client and the WhatsApp prepayment service. */
export const getProjectRefundService = async () => {
  if (singleton) return singleton;
  singleton = (async () => {
    const [{ prisma }, { getRazorpayClient }, { sendNotificationToUser }, { env }, { razorpayKeyMode }] = await Promise.all([
      import("../../../lib/prisma.js"),
      import("../../../lib/razorpay.js"),
      import("../../../lib/notification-util.js"),
      import("../../../config/env.js"),
      import("./refund-math.js"),
    ]);
    return createProjectRefundService({
      prisma,
      razorpay: getRazorpayClient(),
      // round 6 (R1): the mode of the key the Razorpay client uses (RAZORPAY_API_KEY), never the key itself
      keyMode: () => razorpayKeyMode(env.RAZORPAY_API_KEY),
      getPrepayments: async () => (await import("../../whatsapp-agent/sales/payments.js")).getPrepaymentService(),
      notifyUser: sendNotificationToUser,
    });
  })().catch((error) => {
    singleton = null;
    throw error;
  });
  return singleton;
};

/** For the Razorpay webhook route (whatsapp-agent/sales/payments-router.js): refund.* events of project refunds. */
export const handleProjectRefundWebhook = async (input) => (await getProjectRefundService()).handleWebhook(input);
