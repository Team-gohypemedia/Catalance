// WS-D: approvals and payment points inside the AI project manager engine.
//
// After the client approves a part:
//   - Rules "Project manager confirms each approval" off (default): the approval completes the part in
//     Catalance at once (the same markSopTasksVerified as the PM's Confirm), so the next installment of the
//     project's payment plan becomes due. On: as before, a PHASE_READY decision waits for the PM.
//   - The next part starts at once when no unpaid installment stands before it; otherwise it waits
//     (AWAITING_PAYMENT: no tasks go to the expert, who is told in neutral words that it starts soon) and the
//     client gets the payment link (PAYMENT_REQUEST) with the amount from the plan, by chat, WhatsApp and
//     email. One reminder each working morning (PAYMENT_REMINDER), up to Rules paymentReminderDays, then a
//     PAYMENT_OVERDUE decision for the PM.
//   - When the installment is paid (the link webhook, a link check, or a website payment seen in
//     Project.spent on any run) the client is thanked, the part starts and the expert gets its tasks.
//   - The last part approved and everything paid: the HANDOVER message, then the AI project is DELIVERED.
//
// Money never reaches the AI: amounts are computed here from the payment plan and put into fixed texts
// (Messages → Payment links). The engine's ctx.project stays scope only; the full project row is read
// here into ctx.money, which no prompt ever sees.

import { ESCALATION_TYPE, OUTBOX_KIND, OUTBOX_STATUS, PAYMENT_STEP, PHASE_STATUS, PROJECT_STATUS, RUN_KIND, SENDER_ROLE, TASK_STATUS } from "../constants.js";
import { istDateKey, isWorkingDay, isWorkingHours } from "../clock.js";
import { shortDate } from "../escalations.js";
import { fillPlaceholders, hasOverride, noGstVars, noGstWords } from "../brain/messages.js"; // round 8 (P1): noGst*
import { PAYMENT_LOCAL_TEXTS, serviceKindOf } from "../brain/messages-payments.js";
import { gstFor, resolveProjectPaymentPlan } from "../../projects/project-payment-plan.js";
import { buildPhaseOrderMap, getPhaseOrder } from "../../../../../src/shared/lib/project-verification-gates.js";
// Round 5 (P5): a paid extra part has its own payment, so the plan's installments never hold or wait for it.
import { isExtraPhase } from "./extra-links.js";

const MAX_MANUAL_LOG = 20;
const SENT_STATUSES = [OUTBOX_STATUS.SENT, OUTBOX_STATUS.PARTIAL];

export const formatRupees = (value) => `₹${Math.round(Number(value) || 0).toLocaleString("en-IN")}`;

/** Amounts of one installment: base (plan), GST 18% (same rounding as the website), total. */
export const installmentAmounts = (installment) => {
  const base = Math.round(Number(installment?.amount ?? installment?.baseAmount) || 0);
  const gst = gstFor(base, installment?.gstRate); // round 8 (B4): the project's rate (0 for an export project)
  return { base, gst, total: base + gst };
};

/** The unpaid installment that stands before a part with this order (1-based), or null. */
export const unpaidInstallmentBefore = (plan, order) => {
  if (!plan || !Array.isArray(plan.installments) || !Number.isFinite(order)) return null;
  return (
    plan.installments.find(
      (item) => !item.isPaid && Number(item.dueAfterCompletedPhases) >= 1 && Number(item.dueAfterCompletedPhases) < order
    ) || null
  );
};

/** The installment the AI PM may ask for now (never the first one: that is paid before the work starts). */
export const askableInstallment = (plan) => {
  const due = plan?.nextDueInstallment || null;
  if (!due || Number(due.sequence) <= 1 || Number(due.dueAfterCompletedPhases) < 1) return null;
  return due;
};

const firstName = (person) => String(person?.fullName || person?.name || "").replace(/\s+/g, " ").trim().split(" ")[0] || "there";
const quoted = (name) => `"${String(name || "").replace(/\s+/g, " ").trim()}"`;
const asId = (value) => String(value ?? "");

export const createPaymentPoints = (api) => {
  const {
    prisma,
    getPayments = () => null,
    getReviewsUrl = async () => "",
    projectPageUrl = (projectId) => `https://catalance.in/client/project/${encodeURIComponent(projectId)}`,
    logger = console,
    updatePhase,
    sendMessage,
    raiseEscalation,
    logChange,
    languageFor,
    planToday,
    sendDailyTasks,
    markVerified,
    phaseReadySpec,
    onExtraApproved = null, // round 5 (P5): extras.js afterApproved (thanks, the payout note)
  } = api;

  // WS-F1: a refund that lowered Project.spent (a payment refunded in full) makes the plan look unpaid again.
  // The AI then never asks for money on that project (no link, reminder or hold): a person decides. Staff can
  // still press Send link on the Payments card.
  const hasSpentRefund = async (projectId) => {
    if (typeof prisma?.projectRefund?.findFirst !== "function") return false;
    try {
      const row = await prisma.projectRefund.findFirst({ where: { projectId, status: "PROCESSED", spentDelta: { gt: 0 } }, select: { id: true } });
      return Boolean(row);
    } catch (error) {
      logger.warn?.("[AI PM] could not check the project's refunds:", error?.message || error);
      return false;
    }
  };

  const stoppedByRefund = async (ctx) => {
    if (!(await hasSpentRefund(ctx.aiProject.projectId))) return false;
    if (!ctx.settings.paymentsStoppedByRefund) {
      ctx.settings.paymentsStoppedByRefund = (ctx.now || new Date()).toISOString();
      logChange(ctx, { entity: "payment", note: "A payment of this project was refunded in full: the AI no longer sends payment links or reminders here. A person decides." });
    }
    return true;
  };

  const payments = () => {
    try {
      const service = getPayments();
      return service && typeof service === "object" ? service : null;
    } catch {
      return null;
    }
  };

  // ---------------- state kept in AiPmProject.settings.payments (saved with the run) ----------------
  const stateOf = (ctx) => {
    const current = ctx.settings.payments && typeof ctx.settings.payments === "object" ? ctx.settings.payments : {};
    const state = {
      requests: { ...(current.requests || {}) },
      reminders: { ...(current.reminders || {}) },
      overdue: { ...(current.overdue || {}) },
      held: { ...(current.held || {}) },
      paidSeen: { ...(current.paidSeen || {}) },
      manual: Array.isArray(current.manual) ? [...current.manual] : [],
      ...(current.handoverAt ? { handoverAt: current.handoverAt } : {}),
      ...(current.stuckAt ? { stuckAt: current.stuckAt } : {}),
    };
    ctx.settings.payments = state;
    return state;
  };

  // ---------------- the money side of the project (never on ctx.project) ----------------
  const loadMoney = async (ctx) => {
    const projectId = ctx.aiProject.projectId;
    let project = null;
    let plan = null;
    try {
      project = await prisma.project.findUnique({ where: { id: projectId } });
      if (project) {
        const proposals = Array.isArray(project.proposals)
          ? project.proposals
          : await prisma.proposal.findMany({ where: { projectId, status: "ACCEPTED" } });
        plan = resolveProjectPaymentPlan({ ...project, proposals: proposals || [] });
      }
    } catch (error) {
      logger.warn?.("[AI PM] payment plan not read:", error?.message || error);
      plan = null;
    }
    ctx.money = { project, plan };
    return ctx.money;
  };

  const phaseOrderOf = (ctx, plan, phase) => {
    const mapped = phase?.sopPhaseId ? getPhaseOrder(phase.sopPhaseId, buildPhaseOrderMap(plan?.phases || [])) : null;
    if (Number.isFinite(mapped) && mapped > 0) return mapped;
    const index = ctx.phases.findIndex((item) => item.id === phase?.id);
    return index >= 0 ? index + 1 : Number(phase?.order) || 1;
  };

  const isHeldTask = (ctx, task) =>
    !task?.isChangeRequest && ctx.phases.find((phase) => phase.id === task?.phaseId)?.status === PHASE_STATUS.AWAITING_PAYMENT;

  /** Tasks the timing rules look at: none of a part that waits for the client's payment. */
  const tasksForEscalations = (ctx) => ctx.tasks.filter((task) => !isHeldTask(ctx, task));

  // ---------------- texts ----------------
  /** The team's wording, else the built-in English, else (client writes Hindi / Hinglish) the built-in local text. */
  const textFor = (ctx, key, vars, toRole) => {
    const language = languageFor(ctx, toRole);
    const local = PAYMENT_LOCAL_TEXTS[key]?.[language];
    if (language !== "en" && local && !hasOverride(ctx.brain?.messages, key)) return fillPlaceholders(local, vars);
    return ctx.t(key, vars);
  };

  const clientLabel = (ctx) => {
    const { kind, local } = serviceKindOf({ serviceKey: ctx.aiProject.serviceKey, serviceType: ctx.project?.serviceType, title: ctx.project?.title });
    const key = `label.${kind}`;
    const language = languageFor(ctx, SENDER_ROLE.CLIENT);
    if (language !== "en" && local?.[language] && !hasOverride(ctx.brain?.messages, key)) return local[language];
    return ctx.t(key);
  };

  const subject = (ctx, key) => ctx.t(key, { title: ctx.project?.title || "Your project" });

  // Round 5 (P1): `after(result)` runs once the message is written; in the morning run the payment text is
  // one part of the client's single morning message, so the counters are kept when that message goes out.
  const toClient = (ctx, { kind, key, vars, subjectKey, dedupeKey, after = null }) =>
    sendMessage(ctx, {
      kind,
      toRole: SENDER_ROLE.CLIENT,
      toUserId: ctx.client?.id,
      composed: { subject: subject(ctx, subjectKey), body: textFor(ctx, key, vars, SENDER_ROLE.CLIENT) },
      dedupeKey,
      ...(after ? { after } : {}),
    });

  const toExpert = (ctx, { key, vars, dedupeKey, kind = OUTBOX_KIND.NOTE }) =>
    sendMessage(ctx, {
      kind,
      toRole: SENDER_ROLE.FREELANCER,
      toUserId: ctx.freelancer?.id,
      composed: { subject: subject(ctx, kind === OUTBOX_KIND.HANDOVER ? "subject.handover" : "subject.thanks"), body: textFor(ctx, key, vars, SENDER_ROLE.FREELANCER) },
      dedupeKey,
    });

  const outboxRowOf = (result) => result?.outbox || (result?.id ? result : null);
  const statusOf = (result) => result?.status || result?.outbox?.status || null;
  const wasSent = (result) => !result?.skipped && SENT_STATUSES.includes(statusOf(result));

  // ---------------- the link ----------------
  const linkFor = async (ctx, installment, { createdById = null } = {}) => {
    const projectId = ctx.aiProject.projectId;
    const fallbackUrl = payments()?.projectPageUrl?.(projectId) || projectPageUrl(projectId);
    const service = payments();
    if (!service?.ensureLink) return { url: fallbackUrl, linkId: null, fallback: "no_service" };
    try {
      const result = await service.ensureLink({
        projectId,
        sequence: installment.sequence,
        customer: { name: ctx.client?.fullName || "", email: ctx.client?.email || "", phone: ctx.client?.phoneNumber || ctx.client?.phone || "" },
        createdById,
      });
      return { url: result?.url || fallbackUrl, linkId: result?.link?.id || null, reused: Boolean(result?.reused), fallback: result?.fallback || null };
    } catch (error) {
      logger.warn?.("[AI PM] payment link not created; the project page link is used:", error?.message || error);
      logChange(ctx, { entity: "payment", installment: installment.sequence, action: "link", error: String(error?.message || error).slice(0, 300) });
      return { url: fallbackUrl, linkId: null, fallback: "error" };
    }
  };

  const markLinkSent = async (linkId, at) => {
    const service = payments();
    if (!linkId || !service?.markSent) return;
    try {
      await service.markSent(linkId, { at });
    } catch (error) {
      logger.warn?.("[AI PM] could not mark the payment link as sent:", error?.message || error);
    }
  };

  const nextWords = (ctx, nextPhase) => (nextPhase ? quoted(nextPhase.name) : textFor(ctx, "pay.next_handover", {}, SENDER_ROLE.CLIENT));

  const moneyVars = (ctx, installment, url) => {
    const amounts = installmentAmounts(installment);
    return {
      name: firstName(ctx.client),
      label: clientLabel(ctx),
      percent: String(Number(installment.percentage) || 0),
      amount: formatRupees(amounts.base),
      gst: formatRupees(amounts.gst),
      total: formatRupees(amounts.total),
      link: url,
      // round 8 (P1): a project billed without GST says "No GST: export of services" instead of "+ ₹0 GST"
      ...noGstVars(amounts, () => noGstWords({ language: languageFor(ctx, SENDER_ROLE.CLIENT), overrides: ctx.brain?.messages, t: ctx.t })),
    };
  };

  /** The first part waiting behind this installment (what starts when it is paid), or null (the handover). */
  const partAfter = (ctx, plan, installment) =>
    ctx.phases.find((phase) => !isExtraPhase(phase) && phase.status !== PHASE_STATUS.APPROVED && phaseOrderOf(ctx, plan, phase) > Number(installment.dueAfterCompletedPhases)) || null;

  const requestPayment = async (ctx, plan, installment, { key, approvedPhase = null, dedupeKey = null, createdById = null, manual = false } = {}) => {
    const state = stateOf(ctx);
    const seq = asId(installment.sequence);
    const link = await linkFor(ctx, installment, { createdById });
    const vars = {
      ...moneyVars(ctx, installment, link.url),
      phase: approvedPhase ? quoted(approvedPhase.name) : "",
      next: nextWords(ctx, partAfter(ctx, plan, installment)),
    };
    const at = ctx.now.toISOString();
    // Kept once the message is written (now, or when the morning message goes out): the state is read again
    // then, because other payment steps of the same run replace it in the meantime (stateOf).
    let entry = null;
    const settle = async (result) => {
      const fresh = stateOf(ctx);
      const row = outboxRowOf(result);
      entry = {
        at,
        key,
        outboxId: row?.id || null,
        status: statusOf(result),
        linkId: link.linkId,
        url: link.url,
        ...(link.fallback ? { fallback: link.fallback } : {}),
        ...(result?.skipped ? { skipped: result.skipped } : {}),
        sentAt: wasSent(result) ? (row?.sentAt ? new Date(row.sentAt).toISOString() : at) : null,
      };
      if (fresh.requests[seq]?.pending) delete fresh.requests[seq];
      if (manual) {
        fresh.manual = [...fresh.manual, { at, sequence: installment.sequence, by: createdById, outboxId: entry.outboxId, status: entry.status }].slice(-MAX_MANUAL_LOG);
        // A person's send starts the reminder clock again when the first request never reached the client.
        if (!fresh.requests[seq] || !fresh.requests[seq].sentAt) fresh.requests[seq] = entry;
      } else if (!result?.skipped || result?.skipped === "blocked") {
        fresh.requests[seq] = entry;
      }
      if (entry.sentAt) await markLinkSent(link.linkId, entry.sentAt);
      logChange(ctx, {
        entity: "payment",
        installment: installment.sequence,
        action: manual ? "link_sent_by_staff" : "payment_link_sent",
        status: entry.status,
        ...(entry.skipped ? { skipped: entry.skipped } : {}),
        ...(link.fallback ? { fallback: link.fallback } : {}),
      });
    };
    const result = await toClient(ctx, {
      kind: OUTBOX_KIND.PAYMENT_REQUEST,
      key,
      vars,
      subjectKey: "subject.payment",
      dedupeKey: dedupeKey || `pay:request:${seq}`,
      after: settle,
    });
    if (!entry && !result?.deferred) await settle(result || {}); // a sender that does not run `after`
    // In the morning message: the link is on its way (the daily update may say the part waits for it).
    if (result?.deferred && !state.requests[seq] && !manual) {
      stateOf(ctx).requests[seq] = { at, key, pending: true, outboxId: null, status: null, linkId: link.linkId, url: link.url, sentAt: null };
    }
    return { result, link, entry: entry || { at, key, status: null, linkId: link.linkId, url: link.url, sentAt: null, pending: true } };
  };

  /** The request may be a draft or queued: it counts as sent (reminder clock) once the outbox row is sent. */
  const refreshSentAt = async (ctx, request) => {
    if (!request || request.sentAt) return request?.sentAt ? new Date(request.sentAt) : null;
    if (!request.outboxId) return null;
    const row = await prisma.aiPmOutbox.findUnique({ where: { id: request.outboxId } });
    if (row && SENT_STATUSES.includes(row.status)) {
      request.sentAt = (row.sentAt ? new Date(row.sentAt) : ctx.now).toISOString();
      request.status = row.status;
      await markLinkSent(request.linkId, request.sentAt);
      return new Date(request.sentAt);
    }
    if (row && row.status !== request.status) request.status = row.status;
    return null;
  };

  // ---------------- the next part ----------------
  /** Next-up tasks right away, unless the morning list will carry them anyway (or nobody can be messaged now). */
  const canSendTasksNow = (ctx) => {
    if (ctx.silent || ctx.run?.kind === RUN_KIND.DAILY) return false;
    if (!isWorkingDay(ctx.now)) return false;
    if (!isWorkingHours(ctx.now, { startHour: ctx.rules.workStartHour, endHour: ctx.rules.workEndHour })) return false;
    // Before today's morning run the morning list carries the new tasks (and a list sent now would make
    // the morning run think it already ran).
    const today = istDateKey(ctx.now);
    return ctx.aiProject.lastDailyRunDate === today || ctx.settings.lastDailyTasks?.dateKey === today;
  };

  const sendNextUpTasks = async (ctx, phase) => {
    if (!canSendTasksNow(ctx)) return { skipped: "morning_list" };
    const picked = planToday(ctx);
    if (!picked.length) return { skipped: "no_tasks" };
    return sendDailyTasks(ctx, picked, { dedupeKey: `nextup:${phase.id}` });
  };

  const startPart = async (ctx, phase, why) => {
    if (phase.status !== PHASE_STATUS.IN_PROGRESS) await updatePhase(ctx, phase, { status: PHASE_STATUS.IN_PROGRESS }, why);
  };

  const holdPart = async (ctx, phase, installment, why) => {
    const state = stateOf(ctx);
    if (phase.status !== PHASE_STATUS.AWAITING_PAYMENT) await updatePhase(ctx, phase, { status: PHASE_STATUS.AWAITING_PAYMENT }, why);
    state.held[phase.id] = { at: state.held[phase.id]?.at || ctx.now.toISOString(), sequence: installment?.sequence ?? null };
  };

  // ---------------- confirming an approval ----------------
  const confirmInCatalance = async (ctx, phase) => {
    const keys = ctx.tasks
      .filter((task) => task.phaseId === phase.id && task.sopTaskKey && !task.isChangeRequest && task.status !== TASK_STATUS.CANCELLED)
      .map((task) => task.sopTaskKey);
    try {
      const result = await markVerified({ projectId: ctx.aiProject.projectId, sopTaskKeys: keys, now: ctx.now });
      await updatePhase(ctx, phase, { paymentStepStatus: PAYMENT_STEP.CONFIRMED }, "the client's approval completes the part (Rules: no project manager confirmation)");
      logChange(ctx, { entity: "phase", id: phase.id, action: "confirmed_by_client_approval", verifiedTasksAdded: result?.added || [], unmatchedSopKeys: result?.unmatched || [] });
      if (Array.isArray(result?.unmatched) && result.unmatched.length) {
        await raiseEscalation(ctx, {
          type: ESCALATION_TYPE.OTHER,
          dedupeKey: `phase-unmatched:${phase.id}`,
          title: `Some tasks of "${phase.name}" need ticking in Catalance on ${ctx.project.title}`,
          whatHappened: `The client approved "${phase.name}" and the AI completed it in Catalance, but ${result.unmatched.length} task(s) are not in the project's SOP: ${result.unmatched.slice(0, 10).join(", ")}.`,
          triedSoFar: "Ticked every task that matches the SOP.",
          decisionNeeded: "Please check the project's SOP and tick the remaining work yourself if needed.",
          relatedPhaseId: phase.id,
        });
      }
      return { confirmed: true, result };
    } catch (error) {
      const reason = String(error?.message || error).slice(0, 300);
      logChange(ctx, { entity: "phase", id: phase.id, action: "confirm_failed", error: reason });
      await updatePhase(ctx, phase, { paymentStepStatus: PAYMENT_STEP.READY_FOR_PM }, "could not complete it in Catalance: a project manager confirms it");
      const spec = phaseReadySpec({ projectTitle: ctx.project.title, phase });
      await raiseEscalation(ctx, {
        ...spec,
        whatHappened: `${spec.whatHappened} The AI could not complete it in Catalance by itself: ${reason}`,
      });
      return { confirmed: false, reason };
    }
  };

  // ---------------- handover ----------------
  const allPartsDone = (ctx) =>
    ctx.phases.length > 0 && ctx.phases.every((phase) => phase.status === PHASE_STATUS.APPROVED && phase.paymentStepStatus === PAYMENT_STEP.CONFIRMED);

  /** Round 5 (P5): every part of the plan itself (not the paid extra parts) is approved and confirmed. */
  const corePartsDone = (ctx) => {
    const core = ctx.phases.filter((phase) => !isExtraPhase(phase));
    return core.length > 0 && core.every((phase) => phase.status === PHASE_STATUS.APPROVED && phase.paymentStepStatus === PAYMENT_STEP.CONFIRMED);
  };

  const isPaidInFull = (plan) => !plan || Boolean(plan.isFullyPaid) || Boolean(plan.isSubadminBypassed);

  const handoverLinks = (ctx) => {
    const lastPhase = ctx.phases[ctx.phases.length - 1];
    const ordered = [
      ...ctx.tasks.filter((task) => task.phaseId === lastPhase?.id),
      ...ctx.tasks.filter((task) => task.phaseId !== lastPhase?.id).reverse(),
    ];
    const links = [];
    for (const task of ordered) {
      if (task.status === TASK_STATUS.CANCELLED || !task.workLink) continue;
      const link = String(task.workLink).trim();
      if (link && !links.includes(link)) links.push(link);
      if (links.length >= 8) break;
    }
    return links;
  };

  const sendHandover = async (ctx) => {
    const state = stateOf(ctx);
    if (state.handoverAt || ctx.silent) return null;
    const links = handoverLinks(ctx);
    let reviewsUrl = "";
    try {
      reviewsUrl = String((await getReviewsUrl()) || "").trim();
    } catch {
      reviewsUrl = "";
    }
    const { kind } = serviceKindOf({ serviceKey: ctx.aiProject.serviceKey, serviceType: ctx.project?.serviceType, title: ctx.project?.title });
    const name = firstName(ctx.client);
    const parts = [
      textFor(ctx, "handover.intro", { name, label: clientLabel(ctx) }, SENDER_ROLE.CLIENT),
      links.length ? ctx.t("handover.files", { links: links.join("\n") }) : ctx.t("handover.files_none"),
      ctx.t("handover.guide"),
      ctx.t("handover.logins"), // round 5 (P1): where the logins are, never a password
      /^https?:\/\//i.test(reviewsUrl) ? ctx.t("handover.review", { link: reviewsUrl }) : "",
      // Round 5 (P1): Rules → "Offer another service at handover" (off unless switched on).
      ctx.rules?.handoverOffer === true ? ctx.t("handover.offer", { offer: ctx.t(`offer.${kind}`) }) : "",
    ].filter(Boolean);
    // Round 4 (F): a monthly project hands over each month's work once (month 2 on: its own key).
    const month = Number(ctx.settings?.billing?.month) || 0;
    const monthKey = month > 1 ? `:m${month}` : "";
    const result = await sendMessage(ctx, {
      kind: OUTBOX_KIND.HANDOVER,
      toRole: SENDER_ROLE.CLIENT,
      toUserId: ctx.client?.id,
      composed: { subject: subject(ctx, "subject.handover"), body: parts.join("\n\n") },
      dedupeKey: `handover:client${monthKey}`,
    });
    if (result?.skipped && result.skipped !== "blocked") return result;
    await toExpert(ctx, {
      kind: OUTBOX_KIND.HANDOVER,
      key: "handover.expert",
      vars: { name: firstName(ctx.freelancer), project: `the ${String(ctx.project?.title || "project").trim()}` },
      dedupeKey: `handover:expert${monthKey}`,
    });
    state.handoverAt = ctx.now.toISOString();
    if (!result?.skipped) {
      await prisma.aiPmProject.update({ where: { id: ctx.aiProject.id }, data: { status: PROJECT_STATUS.DELIVERED } });
      ctx.aiProject.status = PROJECT_STATUS.DELIVERED;
      logChange(ctx, { entity: "project", id: ctx.aiProject.id, set: { status: PROJECT_STATUS.DELIVERED }, why: "last part approved and everything paid: handover sent" });
    }
    return result;
  };

  const checkHandover = async (ctx, plan) => {
    const state = stateOf(ctx);
    if (state.handoverAt || !allPartsDone(ctx)) return null;
    if (isPaidInFull(plan)) return sendHandover(ctx);
    if (!askableInstallment(plan) && !state.stuckAt) {
      state.stuckAt = ctx.now.toISOString();
      await raiseEscalation(ctx, {
        type: ESCALATION_TYPE.OTHER,
        dedupeKey: "pay:stuck",
        title: `All parts are approved but the project is not fully paid on ${ctx.project.title}`,
        whatHappened: "Every part is approved and completed in Catalance, but the payment plan shows no installment due, so the AI cannot send a payment link or the handover.",
        triedSoFar: "Checked the project's payment plan.",
        decisionNeeded: "Please check the project's payments in Catalance and send the handover yourself when everything is settled.",
      });
    }
    return null;
  };

  // ---------------- after the client approves a part ----------------
  /**
   * Round 5 (P5): the client approved a paid extra part. It was paid before it started, so nothing is confirmed in
   * Catalance and no installment is asked; the handover follows when it was the last open part.
   */
  const afterExtraApproval = async (ctx, phase) => {
    await updatePhase(ctx, phase, { paymentStepStatus: PAYMENT_STEP.CONFIRMED }, "the client approved paid extra work (paid before it started)");
    if (typeof onExtraApproved === "function") await onExtraApproved(ctx, phase);
    const { plan } = await loadMoney(ctx);
    if (allPartsDone(ctx) && isPaidInFull(plan)) {
      await sendHandover(ctx);
      return { extra: true, handover: true };
    }
    return { extra: true };
  };

  const afterApproval = async (ctx, phase) => {
    if (isExtraPhase(phase)) return afterExtraApproval(ctx, phase); // round 5 (P5)
    const pmConfirms = ctx.rules?.pmConfirmsApproval === true;
    if (pmConfirms) {
      await raiseEscalation(ctx, phaseReadySpec({ projectTitle: ctx.project.title, phase }));
    } else {
      await confirmInCatalance(ctx, phase);
    }
    const { plan } = await loadMoney(ctx);
    const refunded = await stoppedByRefund(ctx); // WS-F1: no payment asks after a refund that lowered spent
    const name = firstName(ctx.client);
    const next = ctx.phases.find((item) => item.order > phase.order && item.status === PHASE_STATUS.PENDING) || null;

    if (next) {
      const blockedBy = refunded ? null : unpaidInstallmentBefore(plan, phaseOrderOf(ctx, plan, next));
      if (blockedBy) {
        await holdPart(ctx, next, blockedBy, "waits for the client's payment for the next part");
        await toExpert(ctx, { key: "thanks.expert_wait", vars: { name: firstName(ctx.freelancer), phase: quoted(phase.name), next: quoted(next.name) }, dedupeKey: `pay:wait:${next.id}` });
        const due = askableInstallment(plan);
        if (due && Number(due.dueAfterCompletedPhases) < phaseOrderOf(ctx, plan, next)) {
          await requestPayment(ctx, plan, due, { key: "pay.request", approvedPhase: phase });
        } else {
          await toClient(ctx, { kind: OUTBOX_KIND.THANKS, key: "thanks.soon", vars: { name, phase: quoted(phase.name) }, subjectKey: "subject.thanks", dedupeKey: `thanks:${phase.id}` });
        }
        return { next: next.id, waiting: true };
      }
      await startPart(ctx, next, "previous phase approved by the client");
      await toClient(ctx, { kind: OUTBOX_KIND.THANKS, key: "thanks.next", vars: { name, phase: quoted(phase.name), next: quoted(next.name) }, subjectKey: "subject.thanks", dedupeKey: `thanks:${phase.id}` });
      await toExpert(ctx, { key: "thanks.expert_next", vars: { name: firstName(ctx.freelancer), phase: quoted(phase.name), next: quoted(next.name) }, dedupeKey: `nextup:note:${next.id}` });
      await sendNextUpTasks(ctx, next);
      return { next: next.id, waiting: false };
    }

    const later = ctx.phases.some((item) => item.order > phase.order && item.status !== PHASE_STATUS.APPROVED && !isExtraPhase(item)); // round 5 (P5): not the extra parts
    if (later) {
      await toClient(ctx, { kind: OUTBOX_KIND.THANKS, key: "thanks.soon", vars: { name, phase: quoted(phase.name) }, subjectKey: "subject.thanks", dedupeKey: `thanks:${phase.id}` });
      return { next: null };
    }
    // The last part.
    if (allPartsDone(ctx) && isPaidInFull(plan)) {
      await sendHandover(ctx);
      return { handover: true };
    }
    const due = refunded ? null : askableInstallment(plan);
    if (due && corePartsDone(ctx)) { // round 5 (P5): a running extra part does not delay the final payment
      await requestPayment(ctx, plan, due, { key: "pay.request_final", approvedPhase: phase });
      return { finalPayment: due.sequence };
    }
    await toClient(ctx, { kind: OUTBOX_KIND.THANKS, key: "thanks.last", vars: { name, phase: quoted(phase.name) }, subjectKey: "subject.thanks", dedupeKey: `thanks:${phase.id}` });
    return { last: true };
  };

  // ---------------- every run: paid? due? remind? ----------------
  const hasOpenPaymentWork = (ctx) => {
    if (ctx.phases.some((phase) => phase.status === PHASE_STATUS.AWAITING_PAYMENT)) return true;
    const state = ctx.settings.payments || {};
    if (!state.handoverAt && allPartsDone(ctx)) return true;
    return Object.keys(state.requests || {}).some((seq) => !(state.paidSeen || {})[seq]);
  };

  const releaseParts = async (ctx, plan) => {
    const state = stateOf(ctx);
    for (const phase of ctx.phases) {
      if (phase.status !== PHASE_STATUS.AWAITING_PAYMENT || isExtraPhase(phase)) continue;
      if (unpaidInstallmentBefore(plan, phaseOrderOf(ctx, plan, phase))) continue;
      const held = state.held[phase.id] || null;
      await startPart(ctx, phase, held?.sequence ? `the client paid installment ${held.sequence}` : "nothing is waiting for payment any more");
      delete state.held[phase.id];
      await toClient(ctx, { kind: OUTBOX_KIND.THANKS, key: "thanks.paid", vars: { name: firstName(ctx.client), next: quoted(phase.name) }, subjectKey: "subject.thanks", dedupeKey: `pay:thanks:${phase.id}` });
      await toExpert(ctx, { key: "thanks.expert_go", vars: { name: firstName(ctx.freelancer), next: quoted(phase.name) }, dedupeKey: `pay:go:${phase.id}` });
      await sendNextUpTasks(ctx, phase);
    }
  };

  /** Running projects ("wait, all projects"): an installment already due holds the active part behind it. */
  const holdActiveParts = async (ctx, plan, due) => {
    if (!due) return [];
    const held = [];
    for (const phase of ctx.phases) {
      if (phase.status !== PHASE_STATUS.IN_PROGRESS || isExtraPhase(phase)) continue; // round 5 (P5): paid extra parts never wait
      if (phaseOrderOf(ctx, plan, phase) <= Number(due.dueAfterCompletedPhases)) continue;
      await holdPart(ctx, phase, due, `waits for the client's payment (installment ${due.sequence} is due)`);
      held.push(phase);
    }
    return held;
  };

  const notePaid = (ctx, plan) => {
    const state = stateOf(ctx);
    for (const installment of plan?.installments || []) {
      const seq = asId(installment.sequence);
      if (installment.isPaid && state.requests[seq] && !state.paidSeen[seq]) {
        state.paidSeen[seq] = ctx.now.toISOString();
        logChange(ctx, { entity: "payment", installment: installment.sequence, action: "paid" });
      }
    }
  };

  const remind = async (ctx, plan, due) => {
    const state = stateOf(ctx);
    const seq = asId(due.sequence);
    const request = state.requests[seq];
    if (!request) return null;
    const sentAt = await refreshSentAt(ctx, request);
    if (!sentAt) return null;
    const today = istDateKey(ctx.now);
    if (istDateKey(sentAt) === today) return null;
    const list = Array.isArray(state.reminders[seq]) ? [...state.reminders[seq]] : [];
    if (list.some((item) => item.dateKey === today)) return null;
    const max = Number(ctx.rules?.paymentReminderDays) || 5;
    if (list.length >= max) {
      if (state.overdue[seq]) return null;
      state.overdue[seq] = ctx.now.toISOString();
      const waiting = partAfter(ctx, plan, due);
      await raiseEscalation(ctx, {
        type: ESCALATION_TYPE.PAYMENT_OVERDUE,
        dedupeKey: `pay:overdue:${seq}`,
        title: `Client has not paid the next part on ${ctx.project.title}`,
        whatHappened: `The AI sent the link for "${due.label || `installment ${due.sequence}`}" on ${shortDate(sentAt)} and ${list.length} daily reminder(s). It is still not paid, so ${waiting ? `"${waiting.name}"` : "the handover"} has not started.`,
        triedSoFar: `Sent the link and ${list.length} reminder(s), one each working morning.`,
        decisionNeeded: "Please call the client. You can resend the link from the project's Payments card.",
        relatedPhaseId: waiting?.id || null,
      });
      return { overdue: true };
    }
    const link = await linkFor(ctx, due);
    const vars = { ...moneyVars(ctx, due, link.url), next: nextWords(ctx, partAfter(ctx, plan, due)) };
    const number = list.length + 1;
    // Counted once the message is written (in the morning run: when the one morning message goes out).
    let counted = false;
    const count = async (result) => {
      counted = true;
      if (result?.skipped && result.skipped !== "blocked") return;
      const fresh = stateOf(ctx);
      const current = Array.isArray(fresh.reminders[seq]) ? [...fresh.reminders[seq]] : [];
      if (current.some((item) => item.dateKey === today)) return;
      current.push({ at: ctx.now.toISOString(), dateKey: today, number, outboxId: outboxRowOf(result)?.id || null, status: statusOf(result) });
      fresh.reminders[seq] = current;
      logChange(ctx, { entity: "payment", installment: due.sequence, action: "reminder", number, status: statusOf(result) });
    };
    const result = await toClient(ctx, {
      kind: OUTBOX_KIND.PAYMENT_REMINDER,
      key: "pay.reminder",
      vars,
      subjectKey: "subject.payment_reminder",
      dedupeKey: `pay:remind:${seq}:${number}`,
      after: count,
    });
    if (!counted && !result?.deferred) await count(result || {}); // a sender that does not run `after`
    return result;
  };

  /**
   * mode: "daily" (morning run: request once, remind, hold running parts), "approval" (a part was just
   * confirmed), "paid" (a payment was recorded), "light" (follow-up, chat events and the 15-minute sweep:
   * only releases parts that were paid for and sends the handover).
   */
  const reconcile = async (ctx, { mode = "light", approvedPhase = null } = {}) => {
    if (ctx.silent) return { skipped: "takeover" };
    if (ctx.aiProject.status !== PROJECT_STATUS.ACTIVE) return { skipped: "not_active" };
    if (mode === "light" && !hasOpenPaymentWork(ctx)) return { skipped: "nothing_open" };
    const projectId = ctx.aiProject.projectId;
    if (await stoppedByRefund(ctx)) return { skipped: "refunded" };
    const service = payments();
    let { plan } = await loadMoney(ctx);
    // Links: a webhook may be missing (no secret) or late: check open links with Razorpay; close the ones
    // whose installment was paid on the website.
    if (service?.isAvailable?.()) {
      let changed = false;
      try {
        const synced = await service.syncOpenLinks?.(projectId);
        changed = Boolean(synced?.recorded);
      } catch (error) {
        logger.warn?.("[AI PM] payment link check failed:", error?.message || error);
      }
      if (changed) ({ plan } = await loadMoney(ctx));
      try {
        await service.closeLinksPaidElsewhere?.(projectId, plan);
      } catch (error) {
        logger.warn?.("[AI PM] could not close paid links:", error?.message || error);
      }
    }
    notePaid(ctx, plan);
    await releaseParts(ctx, plan);

    const state = stateOf(ctx);
    const due = askableInstallment(plan);
    if (due && mode !== "light") {
      const held = mode === "daily" || mode === "approval" ? await holdActiveParts(ctx, plan, due) : [];
      const seq = asId(due.sequence);
      const waiting = partAfter(ctx, plan, due);
      const isLast = !waiting;
      if (!state.requests[seq] && (waiting?.status === PHASE_STATUS.AWAITING_PAYMENT || isLast || held.length)) {
        const key = approvedPhase ? (isLast ? "pay.request_final" : "pay.request") : "pay.request_due";
        await requestPayment(ctx, plan, due, { key, approvedPhase });
      } else if (mode === "daily") {
        await remind(ctx, plan, due);
      }
      // The client's daily update says the part waits, once the link really went out (not refused by the guard).
      if (mode === "daily" && waiting?.status === PHASE_STATUS.AWAITING_PAYMENT && state.requests[seq] && state.requests[seq].status !== OUTBOX_STATUS.BLOCKED) {
        ctx.moved.push(ctx.t("pay.fact_waiting", { next: quoted(waiting.name) }));
      }
    }
    await checkHandover(ctx, plan);
    return { plan: Boolean(plan), due: due?.sequence ?? null };
  };

  /** The PM pressed Confirm (Rules on, or after a failed automatic confirm). */
  const afterPmConfirm = async (ctx, phaseId) => {
    const phase = ctx.phases.find((item) => item.id === phaseId);
    if (phase) phase.paymentStepStatus = PAYMENT_STEP.CONFIRMED;
    return reconcile(ctx, { mode: "approval", approvedPhase: phase || null });
  };

  /** Staff pressed "Send link" / "Resend link" on the Payments card. */
  const sendLinkNow = async (ctx, { sequence = null, userId = null } = {}) => {
    const { plan } = await loadMoney(ctx);
    const due = askableInstallment(plan);
    if (!due) throw Object.assign(new Error("No payment is due on this project right now."), { statusCode: 409 });
    if (sequence !== null && sequence !== undefined && Number(sequence) !== Number(due.sequence)) {
      throw Object.assign(new Error("That payment is not the one due now. Please refresh the page."), { statusCode: 409 });
    }
    await holdActiveParts(ctx, plan, due);
    const { result, link, entry } = await requestPayment(ctx, plan, due, {
      key: "pay.request_due",
      dedupeKey: `pay:manual:${due.sequence}:${ctx.now.getTime().toString(36)}`,
      createdById: userId,
      manual: true,
    });
    return { sequence: due.sequence, linkId: link.linkId, url: link.url, reused: Boolean(link.reused), fallback: link.fallback || null, status: entry.status, skipped: result?.skipped || null };
  };

  return {
    afterApproval,
    afterPmConfirm,
    reconcile,
    sendLinkNow,
    isHeldTask,
    tasksForEscalations,
    // for tests
    loadMoney,
    phaseOrderOf,
  };
};

