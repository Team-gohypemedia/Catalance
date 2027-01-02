// Round 4 (F): monthly billing inside the AI project manager (social media, SEO and ads billed by the month).
//
// The money rules live in ../../projects/monthly-billing (periods, recording a paid month). This file is the
// AI PM's side, run by the engine for one project (engine.runBilling, the hourly billing job, and right
// after a month is paid):
//   - month 1 started and no next month yet: month 2 is made (30 days after the first payment)
//   - `linkDaysBefore` days before a month: the client gets the link for the full monthly fee + GST
//     (Messages → Monthly services → "month.request"), by chat, WhatsApp and email
//   - `reminderAfterDays` after the link, still unpaid and before the start day: ONE reminder
//   - the start day came, still unpaid: the client is told the month starts after the payment
//     ("month.overdue") and the project manager gets a decision; no new month tasks
//   - paid: a thank-you when paid early ("month.paid"); on the start day (or at once when paid late) the
//     month's plan is added to the AI PM (the SOP's phases for 30 days, "Month N: ..."), the client and the
//     expert are told ("month.started", "month.expert_started"), and a delivered AI project runs again
//   - every part of the month approved: the month's work is checked (the expert's share becomes payable)
//   - the project deleted or completed: open months are cancelled (their open link too); paused: it waits
//
// Money never reaches the AI: amounts come from the month's row and go into fixed texts only.

import { ESCALATION_TYPE, OUTBOX_KIND, PHASE_STATUS, PROJECT_STATUS, SENDER_ROLE, TASK_STATUS } from "../constants.js";
import { fillPlaceholders, hasOverride, noGstVars, noGstWords } from "../brain/messages.js"; // round 8 (P1): noGst*
import { BILLING_LOCAL_TEXTS } from "../brain/messages-billing.js";
import { serviceKindOf } from "../brain/messages-payments.js";
import { waitingOnForRole, withLeadRoles } from "../task-roles.js";
import { resolveProjectPaymentPlan, rowGstRate } from "../../projects/project-payment-plan.js"; // round 8 (B4): rowGstRate
import {
  OPEN_PERIOD_STATUSES,
  PERIOD_DAYS,
  PERIOD_STATUS,
  billingStopOf,
  monthStartOf,
  nextPeriodStep,
  periodAmounts,
  readProjectBilling,
} from "../../projects/monthly-billing/billing-periods.js";
import { createBillingPeriodStore } from "../../projects/monthly-billing/period-store.js";
import { ensureFirstRenewal, loadBillingProject, monthlyFeeOf } from "../../projects/monthly-billing/billing-service.js";

const SENT_STATUSES = ["SENT", "PARTIAL"];
const DAY_MS = 24 * 60 * 60 * 1000;
const SCOPE_SELECT = Object.freeze({
  id: true,
  title: true,
  description: true,
  timeline: true,
  duration: true,
  featuresDeliverables: true,
  serviceType: true,
  serviceKey: true,
  customSop: true,
});

export const formatRupees = (value) => `₹${Math.round(Number(value) || 0).toLocaleString("en-IN")}`;
/** "Monday 1 February" in IST. */
export const longDate = (value) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" }).formatToParts(date).map((part) => [part.type, part.value])
  );
  return `${parts.weekday} ${parts.day} ${parts.month}`;
};
const firstName = (person) => String(person?.fullName || person?.name || "").replace(/\s+/g, " ").trim().split(" ")[0] || "there";
const notesOf = (row) => (row?.notes && typeof row.notes === "object" && !Array.isArray(row.notes) ? row.notes : {});
const statusOf = (result) => result?.status || result?.outbox?.status || null;

export const createMonthlyBilling = (api) => {
  const {
    prisma,
    getPayments = () => null,
    sopLibrary,
    buildPlan,
    logger = console,
    sendMessage,
    raiseEscalation,
    logChange,
    languageFor,
    updatePhase,
    projectPageUrl = (projectId) => `https://catalance.in/client/project/${encodeURIComponent(projectId)}`,
    store: givenStore = null,
  } = api;
  const store = givenStore || createBillingPeriodStore({ prisma, logger });

  const payments = () => {
    try {
      const service = getPayments();
      return service && typeof service === "object" ? service : null;
    } catch {
      return null;
    }
  };

  // ---------------- texts ----------------
  const textFor = (ctx, key, vars, toRole) => {
    const language = languageFor(ctx, toRole);
    const local = BILLING_LOCAL_TEXTS[key]?.[language];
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
  const send = (ctx, { kind, toRole, key, vars, subjectKey, dedupeKey }) =>
    sendMessage(ctx, {
      kind,
      toRole,
      toUserId: toRole === SENDER_ROLE.CLIENT ? ctx.client?.id : ctx.freelancer?.id,
      composed: { subject: subject(ctx, subjectKey), body: textFor(ctx, key, vars, toRole) },
      dedupeKey,
    });

  // ---------------- the money side (never on ctx.project) ----------------
  const loadMoney = async (ctx) => {
    const project = await loadBillingProject(prisma, ctx.aiProject.projectId);
    const billing = project ? readProjectBilling(project) : null;
    let plan = null;
    try {
      plan = project ? resolveProjectPaymentPlan(project) : null;
    } catch {
      plan = null;
    }
    return { project, billing, plan };
  };

  const moneyVars = (ctx, period, url) => {
    const { amount, gstAmount, totalAmount } = periodAmounts(period.amount, rowGstRate(period)); // round 8 (B4)
    return {
      name: firstName(ctx.client),
      label: clientLabel(ctx),
      starts: longDate(period.startsOn),
      ends: longDate(new Date(new Date(period.endsOn).getTime() - DAY_MS)),
      amount: formatRupees(amount),
      gst: formatRupees(gstAmount),
      total: formatRupees(totalAmount),
      link: url,
      // round 8 (P1): a project billed without GST says "No GST: export of services" instead of "+ ₹0 GST"
      ...noGstVars({ base: amount, gst: gstAmount }, () => noGstWords({ language: languageFor(ctx, SENDER_ROLE.CLIENT), overrides: ctx.brain?.messages, t: ctx.t })),
    };
  };

  const linkFor = async (ctx, period, { createdById = null } = {}) => {
    const projectId = ctx.aiProject.projectId;
    const service = payments();
    const fallbackUrl = service?.projectPageUrl?.(projectId) || projectPageUrl(projectId);
    if (!service?.ensurePeriodLink) return { url: fallbackUrl, linkId: null, fallback: "no_service" };
    try {
      const result = await service.ensurePeriodLink({
        projectId,
        period,
        projectTitle: ctx.project?.title || null,
        customer: { name: ctx.client?.fullName || "", email: ctx.client?.email || "", phone: ctx.client?.phoneNumber || ctx.client?.phone || "" },
        createdById,
      });
      return { url: result?.url || fallbackUrl, linkId: result?.link?.id || null, reused: Boolean(result?.reused), fallback: result?.fallback || null };
    } catch (error) {
      logger.warn?.("[billing] month link not created; the project page link is used:", error?.message || error);
      logChange(ctx, { entity: "billing", period: period.periodNumber, action: "link", error: String(error?.message || error).slice(0, 300) });
      return { url: fallbackUrl, linkId: null, fallback: "error" };
    }
  };

  const markLinkSent = async (linkId, at) => {
    const service = payments();
    if (!linkId || !service?.markSent) return;
    try {
      await service.markSent(linkId, { at });
    } catch (error) {
      logger.warn?.("[billing] could not mark the month link as sent:", error?.message || error);
    }
  };

  /** The monthly fee as it is now (a price change before the link applies to the coming month). */
  const refreshAmount = async (period, project) => {
    if (![PERIOD_STATUS.UPCOMING, PERIOD_STATUS.DUE].includes(period.status)) return period;
    const base = monthlyFeeOf(project);
    if (base <= 0 || base === Number(period.amount)) return period;
    const { amount, gstAmount } = periodAmounts(base, project); // round 8 (B4): the project's rate
    const updated = await store.update(period.id, { amount, gstAmount });
    return updated || { ...period, amount, gstAmount };
  };

  // ---------------- steps ----------------
  const sendLink = async (ctx, money, period, { manual = false, userId = null, key = "month.request" } = {}) => {
    const n = Number(period.periodNumber);
    // Month 1 is still not fully paid: the next month's link waits (a person may still send it).
    if (!manual && money.plan && !money.plan.isFullyPaid) {
      if (period.status === PERIOD_STATUS.UPCOMING) await store.claim(period.id, { status: PERIOD_STATUS.UPCOMING }, { status: PERIOD_STATUS.DUE });
      logChange(ctx, { entity: "billing", period: n, action: "link_waits", why: "month 1 is not fully paid yet" });
      return { skipped: "month_one_unpaid" };
    }
    const current = await refreshAmount(period, money.project);
    const link = await linkFor(ctx, current, { createdById: userId });
    const result = await send(ctx, {
      kind: OUTBOX_KIND.PAYMENT_REQUEST,
      toRole: SENDER_ROLE.CLIENT,
      key,
      vars: moneyVars(ctx, current, link.url),
      subjectKey: "subject.month_payment",
      dedupeKey: manual ? `month:manual:${n}:${ctx.now.getTime().toString(36)}` : `month:request:${n}`,
    });
    const sent = !result?.skipped;
    if (sent) {
      const data = {
        linkSentAt: current.linkSentAt && !manual ? current.linkSentAt : ctx.now,
        ...(current.status === PERIOD_STATUS.OVERDUE ? {} : { status: PERIOD_STATUS.LINK_SENT }),
        ...(link.linkId ? { paymentLinkId: link.linkId } : {}),
      };
      await store.claim(current.id, { status: { in: [...OPEN_PERIOD_STATUSES] } }, data);
      const outbox = result?.outbox || null;
      if (SENT_STATUSES.includes(statusOf(result))) await markLinkSent(link.linkId, outbox?.sentAt ? new Date(outbox.sentAt) : ctx.now);
    } else if (current.status === PERIOD_STATUS.UPCOMING) {
      await store.claim(current.id, { status: PERIOD_STATUS.UPCOMING }, { status: PERIOD_STATUS.DUE });
    }
    logChange(ctx, {
      entity: "billing",
      period: n,
      action: manual ? "month_link_sent_by_staff" : "month_link_sent",
      status: statusOf(result),
      ...(result?.skipped ? { skipped: result.skipped } : {}),
      ...(link.fallback ? { fallback: link.fallback } : {}),
    });
    return { result, link, sent };
  };

  const remind = async (ctx, money, period) => {
    const n = Number(period.periodNumber);
    const link = await linkFor(ctx, period);
    const result = await send(ctx, {
      kind: OUTBOX_KIND.PAYMENT_REMINDER,
      toRole: SENDER_ROLE.CLIENT,
      key: "month.reminder",
      vars: moneyVars(ctx, period, link.url),
      subjectKey: "subject.month_reminder",
      dedupeKey: `month:remind:${n}`,
    });
    if (!result?.skipped || result?.duplicate) {
      await store.claim(period.id, { remindedAt: null }, { remindedAt: ctx.now, ...(link.linkId ? { paymentLinkId: link.linkId } : {}) });
    }
    logChange(ctx, { entity: "billing", period: n, action: "month_reminder", status: statusOf(result), ...(result?.skipped ? { skipped: result.skipped } : {}) });
    return result;
  };

  const markOverdue = async (ctx, money, period) => {
    const n = Number(period.periodNumber);
    const current = await refreshAmount(period, money.project);
    // Month 1 still has an unpaid payment: no link for the next month; the project manager decides.
    const monthOneOpen = Boolean(money.plan && !money.plan.isFullyPaid);
    const link = monthOneOpen ? { url: null, linkId: null } : await linkFor(ctx, current);
    const result = monthOneOpen
      ? { skipped: "month_one_unpaid" }
      : await send(ctx, {
          kind: OUTBOX_KIND.PAYMENT_REMINDER,
          toRole: SENDER_ROLE.CLIENT,
          key: "month.overdue",
          vars: moneyVars(ctx, current, link.url),
          subjectKey: "subject.month_reminder",
          dedupeKey: `month:overdue:${n}`,
        });
    const sent = !result?.skipped;
    await store.claim(
      current.id,
      { status: { in: [...OPEN_PERIOD_STATUSES] } },
      {
        status: PERIOD_STATUS.OVERDUE,
        overdueAt: ctx.now,
        ...(sent && !current.linkSentAt ? { linkSentAt: ctx.now } : {}),
        ...(link.linkId ? { paymentLinkId: link.linkId } : {}),
      }
    );
    const sentOn = current.linkSentAt ? longDate(current.linkSentAt) : null;
    await raiseEscalation(ctx, {
      type: ESCALATION_TYPE.OTHER,
      dedupeKey: `month:overdue:${n}`,
      title: `The next month is not paid on ${ctx.project.title}`,
      whatHappened: monthOneOpen
        ? `Month ${n} was due to start on ${longDate(current.startsOn)}, but month 1 still has an unpaid payment, so no link for month ${n} was sent and the new month has not started.`
        : `Month ${n} was due to start on ${longDate(current.startsOn)}. ${sentOn ? `The client got the link on ${sentOn}${current.remindedAt ? " and one reminder" : ""}` : "No link reached the client before the start day"}, and it is still not paid, so the new month has not started.`,
      triedSoFar: sent
        ? "Told the client the new month starts as soon as it is paid, with the link."
        : monthOneOpen
          ? "Nothing was sent to the client about the next month."
          : `Could not message the client (${result?.skipped || "not sent"}).`,
      decisionNeeded: "Please call the client. You can resend the month's link from the project's Payments card.",
    });
    logChange(ctx, { entity: "billing", period: n, action: "month_overdue", status: statusOf(result), ...(result?.skipped ? { skipped: result.skipped } : {}) });
    return result;
  };

  const thankEarly = async (ctx, period) => {
    const n = Number(period.periodNumber);
    const result = await send(ctx, {
      kind: OUTBOX_KIND.THANKS,
      toRole: SENDER_ROLE.CLIENT,
      key: "month.paid",
      vars: { name: firstName(ctx.client), label: clientLabel(ctx), starts: longDate(period.startsOn) },
      subjectKey: "subject.thanks",
      dedupeKey: `month:paid:${n}`,
    });
    await store.update(period.id, { notes: { ...notesOf(period), thankedAt: ctx.now.toISOString() } });
    logChange(ctx, { entity: "billing", period: n, action: "month_paid_thanks", status: statusOf(result) });
    return result;
  };

  /** Adds the month's plan (the SOP's phases over 30 days) after the project's current phases. */
  const appendMonthPlan = async (ctx, n) => {
    const scope = await prisma.project.findUnique({ where: { id: ctx.aiProject.projectId }, select: SCOPE_SELECT });
    const monthScope = { ...(scope || ctx.project), timeline: `${PERIOD_DAYS} days`, duration: null, proposalJson: null };
    const sop = await sopLibrary.resolveForProject(monthScope);
    const plan = withLeadRoles(buildPlan({ project: monthScope, sop, startDate: ctx.now, now: ctx.now }), ctx.taskRoles);
    const phaseOffset = ctx.phases.reduce((max, phase) => Math.max(max, Number(phase.order) || 0), 0);
    const taskOffset = ctx.tasks.reduce((max, task) => Math.max(max, Number(task.order) || 0), 0);
    const saved = await prisma.$transaction(async (tx) => {
      const phases = [];
      const tasks = [];
      for (const phase of plan.phases || []) {
        const phaseRow = await tx.aiPmPhase.create({
          data: {
            aiProjectId: ctx.aiProject.id,
            sopPhaseId: null, // the month's work lives in the AI PM only (Project.verifiedTasks are month 1's)
            name: `Month ${n}: ${String(phase.name || "Phase")}`.slice(0, 190),
            order: phaseOffset + (Number(phase.order) || phases.length + 1),
            dueDate: phase.dueDate ? new Date(phase.dueDate) : null,
            status: PHASE_STATUS.PENDING,
            weeklyTargets: [],
          },
        });
        phases.push(phaseRow);
        for (const task of phase.tasks || []) {
          tasks.push(
            await tx.aiPmTask.create({
              data: {
                aiProjectId: ctx.aiProject.id,
                phaseId: phaseRow.id,
                sopTaskKey: null,
                sopStep: task.sopStep ?? null,
                title: String(task.title || "Task"),
                description: task.description ?? null,
                doneDefinition: task.doneDefinition ?? null,
                order: taskOffset + (Number(task.order) || tasks.length + 1),
                dueDate: task.dueDate ? new Date(task.dueDate) : null,
                status: TASK_STATUS.TODO,
                waitingOn: waitingOnForRole(task.leadRole) || "FREELANCER",
              },
            })
          );
        }
      }
      return { phases, tasks };
    });
    ctx.phases.push(...saved.phases);
    ctx.tasks.push(...saved.tasks);
    return { ...saved, endDate: plan.endDate ? new Date(plan.endDate) : null };
  };

  const startMonth = async (ctx, money, period) => {
    const n = Number(period.periodNumber);
    // Claimed first, so two runs never add the month twice.
    if (!(await store.claim(period.id, { aiPlanStartedAt: null, status: PERIOD_STATUS.PAID }, { aiPlanStartedAt: ctx.now }))) return { skipped: "already_started" };
    let added;
    try {
      added = await appendMonthPlan(ctx, n);
    } catch (error) {
      await store.claim(period.id, { aiPlanStartedAt: ctx.now }, { aiPlanStartedAt: null }).catch(() => null);
      throw error;
    }
    const first = added.phases[0] || null;
    if (first) await updatePhase(ctx, first, { status: PHASE_STATUS.IN_PROGRESS }, `month ${n} starts (paid)`);
    const data = { ...(added.endDate ? { endDate: added.endDate } : {}) };
    if (ctx.aiProject.status === PROJECT_STATUS.DELIVERED) data.status = PROJECT_STATUS.ACTIVE;
    if (Object.keys(data).length) {
      await prisma.aiPmProject.update({ where: { id: ctx.aiProject.id }, data });
      Object.assign(ctx.aiProject, data);
    }
    // The month's own handover at its end: the last one is kept in the history.
    const state = ctx.settings.payments && typeof ctx.settings.payments === "object" ? ctx.settings.payments : null;
    if (state?.handoverAt) {
      state.pastHandovers = [...(Array.isArray(state.pastHandovers) ? state.pastHandovers : []), state.handoverAt].slice(-24);
      delete state.handoverAt;
      delete state.stuckAt;
    }
    const phaseIds = added.phases.map((phase) => phase.id);
    ctx.settings.billing = { month: n, periodId: period.id, startedAt: ctx.now.toISOString(), phaseIds };
    await store.update(period.id, { notes: { ...notesOf(period), phaseIds, tasks: added.tasks.length } });
    logChange(ctx, { entity: "billing", period: n, action: "month_started", phases: phaseIds.length, tasks: added.tasks.length, ...(data.status ? { reopened: true } : {}) });

    const ends = longDate(new Date((added.endDate || new Date(ctx.now.getTime() + PERIOD_DAYS * DAY_MS)).getTime()));
    await send(ctx, {
      kind: OUTBOX_KIND.THANKS,
      toRole: SENDER_ROLE.CLIENT,
      key: "month.started",
      vars: { name: firstName(ctx.client), label: clientLabel(ctx), starts: longDate(ctx.now), ends },
      subjectKey: "subject.month_started",
      dedupeKey: `month:started:${n}:client`,
    });
    if (ctx.freelancer?.id) {
      await send(ctx, {
        kind: OUTBOX_KIND.NOTE,
        toRole: SENDER_ROLE.FREELANCER,
        key: "month.expert_started",
        vars: { name: firstName(ctx.freelancer), project: `the ${String(ctx.project?.title || "project").trim()}`, starts: longDate(ctx.now), ends },
        subjectKey: "subject.month_started",
        dedupeKey: `month:started:${n}:expert`,
      });
    }
    return { started: true, phases: phaseIds.length };
  };

  const checkWork = async (ctx, money, period) => {
    const phaseIds = Array.isArray(notesOf(period).phaseIds) ? notesOf(period).phaseIds : [];
    if (!phaseIds.length) return null;
    const phases = phaseIds.map((id) => ctx.phases.find((phase) => phase.id === id)).filter(Boolean);
    if (phases.length !== phaseIds.length || !phases.every((phase) => phase.status === PHASE_STATUS.APPROVED)) return null;
    await store.claim(period.id, { workCheckedAt: null }, { workCheckedAt: ctx.now });
    logChange(ctx, { entity: "billing", period: Number(period.periodNumber), action: "month_work_checked", why: "every part of the month is approved: the expert's share of it is payable" });
    return { checked: true };
  };

  const cancelOpen = async (ctx, periods, reason) => {
    const service = payments();
    let cancelled = 0;
    for (const period of periods.filter((item) => OPEN_PERIOD_STATUSES.includes(item.status))) {
      if (period.paymentLinkId && service?.cancelLink) {
        try {
          const result = await service.cancelLink({ projectId: ctx.aiProject.projectId, linkId: period.paymentLinkId, by: null });
          if (result?.paid) continue; // paid just now: it was recorded instead
        } catch (error) {
          logger.warn?.("[billing] could not cancel the month's link:", error?.message || error);
        }
      }
      if (await store.claim(period.id, { status: { in: [...OPEN_PERIOD_STATUSES] } }, { status: PERIOD_STATUS.CANCELLED, notes: { ...notesOf(period), cancelReason: reason, cancelledAt: ctx.now.toISOString() } })) {
        cancelled += 1;
        logChange(ctx, { entity: "billing", period: Number(period.periodNumber), action: "month_cancelled", why: `the project is ${reason}` });
      }
    }
    return cancelled;
  };

  // ---------------- one project ----------------
  /** Everything due on this project's months now. → { skipped? } | { steps: [...] } */
  const run = async (ctx) => {
    if (!store.isAvailable()) return { skipped: "no_table" };
    const money = await loadMoney(ctx);
    if (!money.project) return { skipped: "missing" };
    if (!money.billing) return { skipped: "one_time" };
    let periods = await store.listForProject(money.project.id);
    const stop = billingStopOf(money.project, ctx.aiProject);
    if (stop?.cancel) return { stopped: stop.reason, cancelled: await cancelOpen(ctx, periods, stop.reason) };
    if (stop) return { skipped: stop.reason };
    if (!periods.length) {
      const startedAt = ctx.settings?.paidAt || ctx.aiProject.startDate || ctx.now;
      const made = await ensureFirstRenewal({ prisma, projectId: money.project.id, startedAt: new Date(startedAt), store, logger });
      if (made?.created) logChange(ctx, { entity: "billing", period: 2, action: "month_made", startsOn: new Date(made.period.startsOn).toISOString() });
      periods = await store.listForProject(money.project.id);
    }
    const steps = [];
    for (const period of periods) {
      if (period.status === PERIOD_STATUS.PAID && !period.aiPlanStartedAt && !notesOf(period).thankedAt && ctx.now < new Date(monthStartOf(period))) {
        await thankEarly(ctx, period);
        steps.push({ period: period.periodNumber, step: "thanks" });
        continue;
      }
      const step = nextPeriodStep(period, money.billing, ctx.now);
      if (!step) continue;
      if (step === "send_link") await sendLink(ctx, money, period);
      else if (step === "remind") await remind(ctx, money, period);
      else if (step === "overdue") await markOverdue(ctx, money, period);
      else if (step === "start_month") await startMonth(ctx, money, period);
      else if (step === "check_work") await checkWork(ctx, money, period);
      steps.push({ period: period.periodNumber, step });
    }
    return { steps };
  };

  /** Staff pressed Send / Resend on a month in the Payments card. */
  const sendLinkNow = async (ctx, { periodNumber, userId = null } = {}) => {
    if (!store.isAvailable()) throw Object.assign(new Error("Monthly billing needs the latest database update."), { statusCode: 503 });
    const money = await loadMoney(ctx);
    if (!money.billing) throw Object.assign(new Error("This project is not billed monthly."), { statusCode: 409 });
    const period = await store.findByNumber(ctx.aiProject.projectId, periodNumber);
    if (!period) throw Object.assign(new Error("That month was not found. Please refresh the page."), { statusCode: 404 });
    if (!OPEN_PERIOD_STATUSES.includes(period.status)) throw Object.assign(new Error("This month is not open for payment."), { statusCode: 409 });
    // Month 1 first: a month's payment adds to Project.spent, which would make month 1's open part look paid.
    if (money.plan && !money.plan.isSubadminBypassed && !money.plan.isFullyPaid) {
      throw Object.assign(new Error("Month 1 still has an unpaid payment. Please collect it first (Installments above)."), { statusCode: 409 });
    }
    const key = period.status === PERIOD_STATUS.OVERDUE ? "month.overdue" : "month.request";
    const { result, link } = await sendLink(ctx, money, period, { manual: true, userId, key });
    return { periodNumber: Number(period.periodNumber), linkId: link.linkId, url: link.url, reused: Boolean(link.reused), fallback: link.fallback || null, status: statusOf(result), skipped: result?.skipped || null };
  };

  /** Catalance project ids the hourly billing job should run now. */
  const projectsToRun = async ({ findMonthlyProjectIds = null } = {}) => {
    if (!store.isAvailable()) return [];
    const ids = new Set((await store.listOpenWork()).map((row) => String(row.projectId)));
    if (typeof findMonthlyProjectIds === "function") {
      let monthly = [];
      try {
        monthly = (await findMonthlyProjectIds()) || [];
      } catch (error) {
        logger.warn?.("[billing] could not list the monthly projects:", error?.message || error);
      }
      for (const id of monthly) {
        if (ids.has(String(id))) continue;
        if (!(await store.listForProject(id)).length) ids.add(String(id));
      }
    }
    return [...ids];
  };

  return { run, sendLinkNow, projectsToRun, store, longDate };
};

/** Production lookup: projects in progress whose plan copy says monthly (Postgres JSON path). */
export const findMonthlyProjectIdsWith = (prisma) => async () => {
  const rows = await prisma.project.findMany({
    where: { status: "IN_PROGRESS", paymentPlan: { path: ["billing", "mode"], equals: "monthly" } },
    select: { id: true },
    take: 500,
  });
  return (rows || []).map((row) => row.id);
};
