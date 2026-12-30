// Follow-ups, "I'm busy" reminders and the 24 h / 48 h no-acceptance rules (spec "Rules: Follow ups",
// "When experts reply", "Payment").
//
// planFollowUp (F applies it after every bot turn): at most `maxPerStage` (2) follow-ups per stage; the
// counter resets when the stage changes; a reply moves the timer (the plan is made again from the latest
// turn). Follow-up 1 comes 3–6 h after the last turn, follow-up 2 3–4 days after follow-up 1 (outside
// the 24 h window, so sendToLead uses the approved template). Never 21:00–9:00 IST: moved to 9:00+.
// No follow-ups when followUpsStopped ("later", "not interested", STOP) or at the stages sent (the 24 h
// / 48 h rules take over), hired, stopped.
//
// tick (F runs it every ~5 min) is safe on several servers at once: every row is claimed with an
// updateMany on the value it was read with before anything is sent. Small batches, indexed filters
// (nextFollowUpAt, remindAt; requestsSentAt has no index yet, the stage filter keeps that scan small).
//
// Templates (senior's doc control 9): a follow-up at stage options is "quiet after the price", at name /
// proposal "quiet after the proposal"; the payment reminder and an expert's acceptance have their own
// kind. sendToLead picks the admin's template for the kind (else followups.templateName, else the
// default). Payment reminder: a 20% link still open `followups.paymentReminderHours` (24) after it went
// out gets one reminder per project; paying, STOP, "later" or a new project stop it.
// Bot Control leads (brief.origin "bot_control", CONTRACTS.md I.1) get follow-ups from the price on,
// with the agent's own buttons ([Continue] wa_resume, [Talk to a human] wa_human) before the pay link.
// A chat the team has taken over gets nothing out of turn: sendToLead drops the message (see sales-flow).

import {
  FOLLOW_UP,
  NO_ACCEPT_REFUND_HOURS,
  NO_ACCEPT_UPDATE_HOURS,
  BTN,
  SETTING_KEYS,
  STAGES,
  ALL_SERVICES,
  buttonId,
  proposalPagePath,
} from "./constants.js";
import { isQuietHoursAt, istParts, loadAnswers } from "./handoff.js";
import { buildButtons, buildCtaUrl, buildText } from "../whatsapp-payloads.js";
import { adminTemplate, salesLabel, salesText } from "./bot-texts.js";
import { followUpKind } from "./wa-templates.js";
import { DEFAULT_PAYMENT_REMINDER_HOURS } from "./settings.js";
import { formatRupees } from "./pricing.js";

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const IST_OFFSET_MS = 330 * 60 * 1000;

export const FOLLOW_UP_STAGES = Object.freeze(["hello", "business", "understand", "inspiration", "options", "name", "proposal", "paid", "experts", "accepted"]);
const NO_FOLLOW_UP_STAGES = ["sent", "hired", "stopped"];
// A Bot Control lead's questions are the agent's: its follow-ups start once a price was shown.
const BOT_CONTROL_ORIGIN = "bot_control";
const BOT_CONTROL_FOLLOW_UP_STAGES = new Set(["options", "name", "proposal", "paid", "experts", "accepted"]);
const BEFORE_PAY_LINK_STAGES = new Set(["hello", "business", "understand", "inspiration", "options", "name"]);
const fromBotControl = (lead) => lead?.brief?.origin === BOT_CONTROL_ORIGIN;
// The agent's own buttons for a Bot Control lead before its pay link (the agent answers them).
export const BOT_CONTROL_BUTTONS = Object.freeze({ resume: "wa_resume", talk: "wa_human" });

const EN = {
  followup_1: "Hi! Your {service} plan is saved. Shall we continue?",
  followup_2: "Hi! Just checking in about your {service}. I'm here whenever you're ready.",
  reminder: "Hi! You asked me to remind you about your {service}. Shall we continue?",
  still_finding: "Still finding the best fit, I'll update you by tomorrow.",
  no_accept_refund: "No expert accepted your project within 48 hours, so your 20% is being refunded in full.",
};
const EN_LABELS = { continue: "Continue", talk: "Talk to a human" };
// STOP (brief.optOut) and another business's auto-reply bot (brief.bot) never get follow-ups or reminders.
const blocked = (lead) => Boolean(lead?.brief?.optOut || lead?.brief?.bot);
// Template titles (Bot Control → Messages → Follow-ups; built-in words in sales-messages.js).
const TITLE_KEYS = {
  followup: "sales.tpl_followup_title",
  reminder: "sales.tpl_reminder_title",
  update: "sales.tpl_update_title",
  refund: "sales.tpl_refund_title",
  payment: "sales.tpl_payment_title",
};

const fill = (template, vars = {}) => String(template || "").replace(/\{(\w+)\}/g, (_, key) => (vars[key] ?? "") + "");
const toMs = (value) => (value ? new Date(value).getTime() : null);
const between = ([low, high], random) => low + (Math.max(high, low) - low) * random();

/** The next moment at or after `ms` that is outside 21:00–9:00 IST (9:00 + up to 30 min jitter). */
export const outOfQuietHours = (ms, random = Math.random) => {
  const date = new Date(ms);
  if (!isQuietHoursAt(date)) return date;
  const { hour, shifted } = istParts(date);
  const morning = new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate() + (hour >= 12 ? 1 : 0), 9, 0, 0));
  return new Date(morning.getTime() - IST_OFFSET_MS + Math.floor(random() * 30) * 60 * 1000);
};

export const createSalesScheduler = ({
  prisma,
  leadStore,
  settings = null,
  sendToLead,
  experts = null,
  handoff = null,
  payments = null,
  now = () => Date.now(),
  logger = console,
  random = Math.random,
  batchSize = 25,
  getBotTexts = null, // (lang) → Bot Control t (bot-texts.js): the admin's "sales.*" words; read once per tick
} = {}) => {
  const log = logger || console;
  let botT = null;
  const refreshTexts = async () => {
    try {
      botT = typeof getBotTexts === "function" ? (await getBotTexts("en")) || null : null;
    } catch {
      botT = null;
    }
  };
  const nowMs = () => (typeof now === "function" ? Number(now()) : Date.now());
  let followupCfg = {
    enabled: true,
    firstAfterHours: FOLLOW_UP.firstAfterHours,
    secondAfterDays: FOLLOW_UP.secondAfterDays,
    maxPerStage: FOLLOW_UP.maxPerStage,
    templateName: "",
    paymentReminderHours: DEFAULT_PAYMENT_REMINDER_HOURS,
  };
  let refundCfg = { autoRefundNoAccept: false, noAcceptUpdateHours: NO_ACCEPT_UPDATE_HOURS, noAcceptRefundHours: NO_ACCEPT_REFUND_HOURS };

  const refreshSettings = async () => {
    try {
      const [f, r] = await Promise.all([settings?.get?.(SETTING_KEYS.FOLLOWUPS), settings?.get?.(SETTING_KEYS.REFUNDS)]);
      if (f && typeof f === "object") followupCfg = { ...followupCfg, ...f };
      if (r && typeof r === "object") refundCfg = { ...refundCfg, ...r };
    } catch (error) {
      log.warn?.("[sales/followups] settings unavailable:", error?.message || error);
    }
  };
  void refreshSettings();

  const maxPerStage = () => Math.max(0, Number(followupCfg.maxPerStage ?? FOLLOW_UP.maxPerStage));
  const delayFor = (count) =>
    count === 0 ? between(followupCfg.firstAfterHours || FOLLOW_UP.firstAfterHours, random) * HOUR : between(followupCfg.secondAfterDays || FOLLOW_UP.secondAfterDays, random) * DAY;

  /** Patch for the lead after a bot turn: { followUpStage, followUpCount, nextFollowUpAt }. */
  const planFollowUp = (lead = {}, { now: at = nowMs() } = {}) => {
    const stage = lead.stage || STAGES.HELLO;
    const count = lead.followUpStage === stage ? Math.max(0, Number(lead.followUpCount) || 0) : 0;
    const patch = { followUpStage: stage, followUpCount: count, nextFollowUpAt: null };
    if (followupCfg.enabled === false || lead.followUpsStopped || blocked(lead) || !FOLLOW_UP_STAGES.includes(stage) || count >= maxPerStage()) return patch;
    if (fromBotControl(lead) && !BOT_CONTROL_FOLLOW_UP_STAGES.has(stage)) return patch;
    patch.nextFollowUpAt = outOfQuietHours(toMs(at) + delayFor(count), random);
    return patch;
  };

  const say = async (key, language, vars) => {
    if (adminTemplate(botT, `sales.${key}`) !== null) return salesText(botT, `sales.${key}`, language, vars);
    const answers = await loadAnswers();
    try {
      const value = answers?.getAnswer?.(key, language, vars);
      const textValue = Array.isArray(value) ? value.join("\n") : value;
      if (textValue && textValue !== key && !/\{\w+\}/.test(textValue)) return String(textValue);
    } catch {
      /* fall back */
    }
    return fill(EN[key], vars);
  };
  const label = async (key, language) => {
    if (adminTemplate(botT, `sales.btn_${key}`) !== null) return salesLabel(botT, `sales.btn_${key}`, language, {});
    const answers = await loadAnswers();
    try {
      const value = answers?.label?.(key, language, {});
      if (value && value !== key) return String(value);
    } catch {
      /* fall back */
    }
    return EN_LABELS[key];
  };
  const serviceOf = async (lead) => {
    const key = (lead.brief?.services || [])[0];
    const language = lead.language || "en";
    const answers = await loadAnswers();
    try {
      const value = answers?.serviceName?.(key, language);
      if (value) return String(value);
    } catch {
      /* fall back */
    }
    const svc = ALL_SERVICES.find((s) => s.key === key);
    if (!svc) return language === "hi" ? "प्रोजेक्ट" : "project";
    return language === "hi" ? svc.hi : language === "hinglish" ? svc.hinglish : svc.title.toLowerCase();
  };
  const titleOf = (kind, language) => salesText(botT, TITLE_KEYS[kind], language, {});

  // A Bot Control lead before its pay link: the agent's own buttons (it answers them); else the Sales Bot's.
  const continueMessage = async (lead, body) => {
    const agentButtons = fromBotControl(lead) && BEFORE_PAY_LINK_STAGES.has(lead.stage);
    return buildButtons({
      body,
      buttons: [
        { id: agentButtons ? BOT_CONTROL_BUTTONS.resume : buttonId(BTN.CONTINUE), title: await label("continue", lead.language || "en") },
        { id: agentButtons ? BOT_CONTROL_BUTTONS.talk : buttonId(BTN.TALK), title: await label("talk", lead.language || "en") },
      ],
    });
  };

  const send = async (lead, messages, template) => {
    try {
      const result = (await sendToLead(lead, messages, { template })) || { sent: false, via: "none" };
      if (!result.sent && result.reason) log.info?.(`[sales/followups] not sent (${result.reason}) to lead ${lead.id}`);
      return result;
    } catch (error) {
      log.error?.("[sales/followups] sending failed:", error?.message || error);
      return { sent: false, via: "none" };
    }
  };

  const claim = async (where, data) => {
    const result = await prisma.whatsAppLead.updateMany({ where, data });
    return Number(result?.count) === 1;
  };

  const hasOpenAcceptance = async (projectId) =>
    Boolean(projectId) && (await prisma.proposal.count({ where: { projectId, status: { in: ["QUOTED", "ACCEPTED"] } } })) > 0;

  // ------------------------------------------------------------------ follow-ups
  const runFollowUps = async (at) => {
    if (followupCfg.enabled === false || isQuietHoursAt(new Date(at))) return 0;
    const rows = await prisma.whatsAppLead.findMany({
      where: { nextFollowUpAt: { lte: new Date(at) }, followUpsStopped: false, stage: { notIn: NO_FOLLOW_UP_STAGES } },
      orderBy: { nextFollowUpAt: "asc" },
      take: batchSize,
    });
    let sent = 0;
    for (const lead of rows) {
      if (blocked(lead)) {
        await claim({ id: lead.id, nextFollowUpAt: lead.nextFollowUpAt }, { nextFollowUpAt: null, followUpsStopped: true });
        continue;
      }
      // The lead wrote after our last message and the flow has not answered/planned yet: stop here.
      const repliedSince = Boolean(toMs(lead.lastInboundAt) && toMs(lead.lastOutboundAt) && toMs(lead.lastInboundAt) > toMs(lead.lastOutboundAt));
      if (lead.followUpStage !== lead.stage) {
        // The stage changed without a new plan: plan again for the new stage (counter starts at 0).
        await claim({ id: lead.id, nextFollowUpAt: lead.nextFollowUpAt }, planFollowUp(lead, { now: at }));
        continue;
      }
      const count = Math.max(0, Number(lead.followUpCount) || 0);
      if (repliedSince || count >= maxPerStage() || !FOLLOW_UP_STAGES.includes(lead.stage)) {
        await claim({ id: lead.id, nextFollowUpAt: lead.nextFollowUpAt }, { nextFollowUpAt: null });
        continue;
      }
      if (!(await claim({ id: lead.id, nextFollowUpAt: lead.nextFollowUpAt }, { nextFollowUpAt: null }))) continue; // another server has it

      const language = lead.language || "en";
      const body = await say(count === 0 ? "followup_1" : "followup_2", language, { service: await serviceOf(lead) });
      // The admin's template for "quiet after the price / the proposal" (sendToLead falls back to
      // followups.templateName, then the default).
      const result = await send(lead, [await continueMessage(lead, body)], {
        title: titleOf("followup", language),
        message: body,
        link: lead.projectId ? proposalPagePath(lead.projectId) : null,
        kind: followUpKind(lead.stage),
      });
      if (!result.sent) {
        await leadStore.addEvent(lead.id, "followup_failed", { n: count + 1, stage: lead.stage, via: result.via || "none", ...(result.reason ? { reason: result.reason } : {}) });
        continue;
      }
      const nextCount = count + 1;
      const next = nextCount < maxPerStage() ? outOfQuietHours(at + delayFor(nextCount), random) : null;
      await prisma.whatsAppLead.updateMany({
        where: { id: lead.id, nextFollowUpAt: null },
        data: { followUpCount: nextCount, followUpStage: lead.stage, nextFollowUpAt: next },
      });
      await leadStore.addEvent(lead.id, "followup", { n: nextCount, stage: lead.stage, via: result.via });
      sent += 1;
    }
    return sent;
  };

  // ------------------------------------------------------------------ "I'm busy" reminders (exactly one)
  const runReminders = async (at) => {
    if (isQuietHoursAt(new Date(at))) return 0;
    const rows = await prisma.whatsAppLead.findMany({
      where: { remindAt: { lte: new Date(at) }, remindSentAt: null, followUpsStopped: false, stage: { notIn: ["stopped", "hired"] } },
      orderBy: { remindAt: "asc" },
      take: batchSize,
    });
    let sent = 0;
    for (const lead of rows) {
      if (!(await claim({ id: lead.id, remindAt: lead.remindAt, remindSentAt: null }, { remindSentAt: new Date(at) }))) continue;
      if (blocked(lead)) continue; // claimed above, so it is never sent
      const language = lead.language || "en";
      const body = await say("reminder", language, { service: await serviceOf(lead) });
      // The reminder they asked for: the default template (followups.templateName, else the env one).
      const result = await send(lead, [await continueMessage(lead, body)], {
        title: titleOf("reminder", language),
        message: body,
        link: lead.projectId ? proposalPagePath(lead.projectId) : null,
      });
      await leadStore.addEvent(lead.id, "reminder", { via: result.via || "none", sent: Boolean(result.sent), ...(result.reason ? { reason: result.reason } : {}) });
      if (result.sent) sent += 1;
    }
    return sent;
  };

  // ------------------------------------------------------------------ 24 h without an acceptance
  const ownerOf = async (lead) => {
    if (lead.userId) return { id: lead.userId };
    const project = await prisma.project.findUnique({ where: { id: lead.projectId }, select: { ownerId: true } });
    return project?.ownerId ? { id: project.ownerId } : null;
  };

  const runNoAccept24 = async (at) => {
    if (isQuietHoursAt(new Date(at))) return 0;
    const hours = Number(refundCfg.noAcceptUpdateHours) > 0 ? Number(refundCfg.noAcceptUpdateHours) : NO_ACCEPT_UPDATE_HOURS;
    const rows = await prisma.whatsAppLead.findMany({
      where: { stage: STAGES.SENT, noAcceptNotifiedAt: null, requestsSentAt: { lte: new Date(at - hours * HOUR) } },
      orderBy: { requestsSentAt: "asc" },
      take: batchSize,
    });
    let done = 0;
    for (const lead of rows) {
      if (!lead.projectId) continue;
      if (!(await claim({ id: lead.id, noAcceptNotifiedAt: null }, { noAcceptNotifiedAt: new Date(at) }))) continue;
      if ((await hasOpenAcceptance(lead.projectId)) || (await leadStore.hasEvent(lead.id, "no_accept_24h"))) continue;

      const language = lead.language || "en";
      const body = await say("still_finding", language, {});
      const result = await send(lead, [buildText(body)], { title: titleOf("update", language), message: body, link: proposalPagePath(lead.projectId) });

      let sentTo = [];
      let skipped = [];
      if (experts?.top && experts?.sendRequests) {
        try {
          const invited = await prisma.proposal.findMany({ where: { projectId: lead.projectId }, select: { freelancerId: true } });
          const cards = await experts.top({
            projectId: lead.projectId,
            service: (lead.brief?.services || [])[0] || null,
            business: lead.brief?.business || null,
            businessText: lead.brief?.businessText || null,
            amount: lead.amount,
            limit: 5,
            excludeIds: invited.map((p) => p.freelancerId),
          });
          const owner = await ownerOf(lead);
          if (cards.length && owner) {
            const outcome = await experts.sendRequests({ user: owner, projectId: lead.projectId, freelancerIds: cards.map((c) => c.freelancerId) });
            sentTo = outcome?.sent || [];
            skipped = outcome?.skipped || [];
          }
        } catch (error) {
          log.error?.("[sales/followups] next matches failed:", error?.message || error);
        }
      }
      await leadStore.addEvent(lead.id, "no_accept_24h", { via: result.via || "none", sent: sentTo, skipped });
      if (handoff?.alertTeam) {
        await handoff
          .alertTeam({
            lead,
            project: { id: lead.projectId },
            subject: `No expert accepted in ${hours} hours`,
            details: `Sent to ${sentTo.length} more expert(s)${skipped.length ? `; skipped ${skipped.length} (${[...new Set(skipped.map((s) => s.reason))].join(", ")})` : ""}.`,
          })
          .catch((error) => log.error?.("[sales/followups] team alert failed:", error?.message || error));
      }
      done += 1;
    }
    return done;
  };

  // ------------------------------------------------------------------ 48 h without an acceptance: refund
  const runNoAccept48 = async (at) => {
    if (isQuietHoursAt(new Date(at))) return 0;
    const hours = Number(refundCfg.noAcceptRefundHours) > 0 ? Number(refundCfg.noAcceptRefundHours) : NO_ACCEPT_REFUND_HOURS;
    const cutoff = at - hours * HOUR;
    const rows = await prisma.whatsAppLead.findMany({
      where: { stage: STAGES.SENT, requestsSentAt: { lte: new Date(cutoff), gte: new Date(cutoff - 7 * DAY) } },
      orderBy: { requestsSentAt: "desc" },
      take: batchSize,
    });
    let done = 0;
    for (const lead of rows) {
      if (!lead.projectId || (await leadStore.hasEvent(lead.id, "no_accept_refund"))) continue;
      if (await hasOpenAcceptance(lead.projectId)) continue;
      // Claim on the row version (any other change to the lead makes the other server skip it).
      if (!(await claim({ id: lead.id, updatedAt: lead.updatedAt }, { followUpsStopped: true, nextFollowUpAt: null }))) continue;
      await leadStore.addEvent(lead.id, "no_accept_refund", { at: new Date(at).toISOString() });

      let refund = null;
      try {
        const prepayment = payments?.latestForProject ? await payments.latestForProject(lead.projectId) : null;
        const status = String(prepayment?.status || "").toUpperCase();
        if (prepayment && status === "PAID") {
          refund = await payments.requestRefund({ prepaymentId: prepayment.id, reason: `No expert accepted within ${hours} hours` });
        } else if (prepayment && ["REFUND_PENDING", "REFUNDED"].includes(status)) {
          refund = prepayment;
        }
      } catch (error) {
        log.error?.("[sales/followups] refund request failed:", error?.message || error);
      }

      if (refund) {
        const language = lead.language || "en";
        const body = await say("no_accept_refund", language, {});
        const result = await send(lead, [buildText(body)], { title: titleOf("refund", language), message: body, link: proposalPagePath(lead.projectId) });
        await leadStore.addEvent(lead.id, "no_accept_refund_sent", { via: result.via || "none", refundStatus: refund?.status || null });
      }
      if (handoff?.alertTeam) {
        await handoff
          .alertTeam({
            lead,
            project: { id: lead.projectId },
            subject: `No expert accepted in ${hours} hours`,
            details: refund ? `20% refund requested (${refund?.status || "REFUND_PENDING"}).` : "No paid WhatsApp prepayment found: no refund requested, the lead was not told.",
          })
          .catch((error) => log.error?.("[sales/followups] team alert failed:", error?.message || error));
      }
      done += 1;
    }
    return done;
  };

  // ------------------------------------------------------------------ the 20% link still not paid
  // Once per project: a link (status CREATED) older than paymentReminderHours (0 = off) and at most 3
  // days past it, the project's lead still at "proposal" and quiet that long, Razorpay asked again
  // first (a paid link is never reminded). Not within an hour of another message to the lead.
  const paymentReminderHours = () => {
    const value = Number(followupCfg.paymentReminderHours ?? DEFAULT_PAYMENT_REMINDER_HOURS);
    return Number.isFinite(value) && value > 0 ? value : 0;
  };
  const remindedFor = async (lead, projectId) =>
    (await leadStore.listEvents(lead.id, { type: "payment_reminder", limit: 20 })).some((event) => event?.data?.projectId === projectId);

  const runPaymentReminders = async (at) => {
    const hours = paymentReminderHours();
    if (!hours || followupCfg.enabled === false || isQuietHoursAt(new Date(at)) || typeof prisma?.whatsAppPrepayment?.findMany !== "function") return 0;
    const cutoff = at - hours * HOUR;
    const rows = await prisma.whatsAppPrepayment.findMany({
      where: { status: "CREATED", createdAt: { lte: new Date(cutoff), gte: new Date(cutoff - 3 * DAY) } },
      orderBy: { createdAt: "desc" },
      take: batchSize,
      select: { id: true, projectId: true, status: true, shortUrl: true, totalAmount: true, createdAt: true },
    });
    const seen = new Set();
    let sent = 0;
    for (const row of rows) {
      if (!row?.projectId || !row.shortUrl || seen.has(row.projectId)) continue;
      seen.add(row.projectId); // the newest open link of the project
      const lead = await leadStore.getByProjectId(row.projectId);
      if (!lead || lead.stage !== STAGES.PROPOSAL || lead.projectId !== row.projectId || lead.followUpsStopped || blocked(lead)) continue;
      if (toMs(lead.lastInboundAt) > cutoff || toMs(lead.lastOutboundAt) > at - HOUR) continue; // talking, or just messaged
      if (await remindedFor(lead, row.projectId)) continue;
      let current = row;
      if (typeof payments?.recheck === "function") {
        try {
          const checked = await payments.recheck(row.id);
          if (checked?.prepayment) current = { ...row, ...checked.prepayment };
          if (checked?.status) current = { ...current, status: checked.status };
        } catch (error) {
          log.warn?.("[sales/followups] payment recheck failed:", error?.message || error);
          continue; // never remind a link that may be paid
        }
      }
      if (String(current.status || "").toUpperCase() !== "CREATED") continue;
      // Claim on the row version (onPaid, a reply or another server changes it first → skipped).
      if (!(await claim({ id: lead.id, updatedAt: lead.updatedAt }, { updatedAt: new Date(Math.max(at, (toMs(lead.updatedAt) || 0) + 1)) }))) continue;
      await leadStore.addEvent(lead.id, "payment_reminder", { projectId: row.projectId, prepaymentId: row.id });

      const language = lead.language || "en";
      const body = salesText(botT, "sales.payment_reminder", language, { service: await serviceOf(lead) });
      const amount = Number(current.totalAmount) > 0 ? formatRupees(current.totalAmount, language) : "";
      const button = amount ? salesLabel(botT, "sales.pay_button", language, { amount }) : await label("continue", language);
      const result = await send(lead, [buildCtaUrl({ body, displayText: button, url: current.shortUrl || row.shortUrl })], {
        title: titleOf("payment", language),
        message: body,
        link: proposalPagePath(row.projectId),
        kind: "payment_reminder",
      });
      await leadStore.addEvent(lead.id, "payment_reminder_sent", { projectId: row.projectId, via: result.via || "none", sent: Boolean(result.sent), ...(result.reason ? { reason: result.reason } : {}) });
      if (result.sent) sent += 1;
    }
    return sent;
  };

  let running = false;
  const tick = async () => {
    const result = { followUps: 0, reminders: 0, paymentReminders: 0, noAccept24: 0, noAccept48: 0 };
    if (running) return result;
    running = true;
    try {
      await refreshSettings();
      await refreshTexts();
      const at = nowMs();
      const steps = [
        ["followUps", runFollowUps],
        ["reminders", runReminders],
        ["paymentReminders", runPaymentReminders],
        ["noAccept24", runNoAccept24],
        ["noAccept48", runNoAccept48],
      ];
      for (const [key, step] of steps) {
        try {
          result[key] = await step(at);
        } catch (error) {
          log.error?.(`[sales/followups] ${key} failed:`, error?.message || error);
        }
      }
      return result;
    } finally {
      running = false;
    }
  };

  return { tick, planFollowUp };
};
