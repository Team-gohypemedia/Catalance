// Follow-ups, "I'm busy" reminders and the 24 h / 48 h no-acceptance rules (spec "Rules: Follow ups",
// "When experts reply", "Payment").
//
// Round 4 (B2, senior's doc 1.12): ONE sequence of exactly 3 follow-ups per lead for its life
// (followups.sequence: each `afterHours` after the chat went quiet, default 6 / 42 / 84 h). planFollowUp
// (F applies it after every bot turn) marks the lead followUpStage "sequence" and followUpCount = the
// follow-ups it got in its life (never reset by a stage change or a new project): a reply cancels the
// pending one and later silence goes on with the ones left. Each has its own text (Bot Control → Messages
// sales.followup_1/2/3, in the chat's language: the session's stored language) and its own template
// (followups.templates.followup_1/2/3, else the older pick by stage). Each invites the client to start the
// project; at the payment link step it carries the pay button (no separate payment reminder any more).
// Never 21:00–9:00 IST: moved to 9:00+. No follow-ups when followUpsStopped ("later", "not interested",
// STOP) or at the stages sent (the 24 h / 48 h rules take over), hired, stopped.
// The older rule (at most 2 per stage, 3–6 h then 3–4 days) only finishes follow-ups planned before the
// sequence (a lead whose followUpStage is still a stage name); the lead's next turn moves it to the sequence.
//
// tick (F runs it every ~5 min) is safe on several servers at once: every row is claimed with an
// updateMany on the value it was read with before anything is sent. Small batches, indexed filters
// (nextFollowUpAt, remindAt; requestsSentAt has no index yet, the stage filter keeps that scan small).
//
// Templates (senior's doc control 9): follow-up n sends kind followup_n (fallbackKind: the older pick by
// stage, "quiet after the price / the proposal"); an expert's acceptance has its own kind. sendToLead picks
// the admin's template for the kind (else followups.templateName, else the default) and alerts the team
// when a picked template had to fall back to the default.
// Bot Control leads (brief.origin "bot_control", CONTRACTS.md I.1) get follow-ups from the price on,
// with the agent's own buttons ([Continue] wa_resume, [Talk to a human] wa_human) before the pay link.
// A chat the team has taken over gets nothing out of turn: sendToLead drops the message (see sales-flow).

import {
  FOLLOW_UP,
  NO_ACCEPT_REFUND_HOURS,
  NO_ACCEPT_UPDATE_HOURS,
  ROUND2_EXPERTS,
  INTERNAL_ROUND_HOURS,
  PM_ALERT_HOURS,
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
import { followUpKind, followUpTemplateKind } from "./wa-templates.js";
import { DEFAULT_FOLLOWUP_SEQUENCE_HOURS, FOLLOWUP_STEPS } from "./settings.js";
import { formatPrice, formatRupees } from "./pricing.js";
import { isProjectGstExempt } from "../../../../../src/shared/lib/project-gst.js"; // round 8 (lead)
// round 5 (P3): AI PM Control → Rules → Starting a project → hours before the AI sends the requests itself.
import { resolveAiPmSettings } from "../../ai-pm/brain/settings.js";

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
// followUpStage of a lead on the one-sequence rule (round 4): followUpCount = the follow-ups of its life.
export const SEQUENCE_MARK = "sequence";
const onSequence = (lead) => lead?.followUpStage === SEQUENCE_MARK;
const CHAT_LANGS = new Set(["en", "hi", "hinglish"]);
/** The sequence's hours (each after the chat went quiet); a bad value falls back to the defaults. */
export const sequenceHoursOf = (followups) => {
  const list = Array.isArray(followups?.sequence) ? followups.sequence.map((step) => Number(step?.afterHours)) : [];
  const ok = list.length === FOLLOWUP_STEPS && list.every((hours, index) => Number.isFinite(hours) && hours > 0 && (index === 0 || hours > list[index - 1]));
  return ok ? list : [...DEFAULT_FOLLOWUP_SEQUENCE_HOURS];
};

const EN = {
  reminder: "Hi! You asked me to remind you about your {service}. Shall we continue?",
  still_finding: "Still finding the best fit, I'll update you by tomorrow.",
  no_accept_refund: "No expert accepted your project within {hours} hours, so your 20% is being refunded in full.",
};
// Round 4 (C2, senior's doc 3.1): the reason a round-1 expert sees on an invite freed at round 2.
export const INVITE_EXPIRED_KEY = "system_invite_expired";
export const inviteExpiredReason = (hours) =>
  `This invite expired: it was not answered within ${hours} hours, so the client's project was offered to other experts.`;
/**
 * Round 4 (C2): the hours of each step after the expert requests went out, kept inside the window
 * (round 2 < internal team < project manager < refund). 0 = the step is off (null).
 */
export const expertRoundHours = (cfg = {}) => {
  const positive = (value, fallback) => (Number(value) > 0 ? Number(value) : fallback);
  const round2 = positive(cfg.noAcceptUpdateHours, NO_ACCEPT_UPDATE_HOURS);
  const refund = positive(cfg.noAcceptRefundHours, NO_ACCEPT_REFUND_HOURS);
  const inside = (value, fallback) => {
    const number = Number(value ?? fallback);
    if (!Number.isFinite(number) || number <= 0) return null;
    return Math.min(Math.max(number, round2), Math.max(round2, refund - 1));
  };
  const round2Experts = Number.isInteger(Number(cfg.round2Experts)) ? Math.min(5, Math.max(0, Number(cfg.round2Experts))) : ROUND2_EXPERTS;
  return {
    round2,
    refund,
    round2Experts,
    expireUnanswered: cfg.expireUnansweredAtRound2 !== false,
    internal: inside(cfg.internalAfterHours, INTERNAL_ROUND_HOURS),
    pm: inside(cfg.pmAfterHours, PM_ALERT_HOURS),
  };
};
// ------------------------------------------------------------------ round 8 (B3): the quote a follow-up is about
// Senior's 2 Jan list 3.9: "When a lead has more than one quote, follow-ups should name the right one." Each
// follow-up names the title and price of ONE quote (the lead's proposal: its project, its open link's price; or,
// before the proposal, the Bot Control chat's price card), never a price of one with the title of another, and
// the follow-ups stop once that quote is paid or cancelled.
const upper = (value) => String(value ?? "").trim().toUpperCase();
const positive = (value) => (Number(value) > 0 ? Math.round(Number(value)) : 0);
const oneLine = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const MONEY_IN_LINK = new Set(["PAID", "APPLIED", "REFUND_PENDING", "REFUNDED", "MISMATCH"]);
const STARTED_PROJECT = new Set(["IN_PROGRESS", "COMPLETED"]);
// After the payment the follow-ups are about the next step (choosing experts), not about paying the quote.
const AFTER_PAYMENT_STAGES = new Set(["paid", "experts", "accepted"]);

/**
 * Whether a follow-up stops for its quote: a cancelled quote always; a paid one while the follow-up is still
 * about paying it (up to the proposal). After the payment the next step's follow-ups go on, without the quote.
 */
export const stopsForQuote = (stage, state) => state === "cancelled" || (state === "paid" && !AFTER_PAYMENT_STAGES.has(String(stage || "")));

/**
 * "paid" | "cancelled" | "open" for the quote's project and its payment links (newest first). Paid: money came
 * in on a link, or the project has started. Cancelled: the project is gone (null; undefined = not known), or
 * its newest link was voided or cancelled by the team. Anything unknown is "open" (the follow-up goes).
 */
export const quoteStateOf = ({ project = undefined, links = [] } = {}) => {
  const rows = Array.isArray(links) ? links.filter(Boolean) : [];
  if (rows.some((row) => MONEY_IN_LINK.has(upper(row.status))) || positive(project?.spent) > 0 || STARTED_PROJECT.has(upper(project?.status))) return "paid";
  if (project === null) return "cancelled";
  const latest = rows[0];
  if (latest && (upper(latest.status) === "VOID" || (upper(latest.status) === "CANCELLED" && latest.notes?.cancelledByAdmin))) return "cancelled";
  return "open";
};

/**
 * The quote a follow-up is about: { title, amount, unit, projectId } or null. With a proposal (lead.projectId):
 * that project's title and price (its open link's price, else the lead's, else the chat's offer for the same
 * project). Before a proposal, a Bot Control lead: the chat's price card (session draft.quote), only while the
 * chat is still on the lead's service. session = { state, draft } of the WhatsApp chat (or null).
 */
export const quoteOfLead = ({ lead = null, project = null, link = null, session = null } = {}) => {
  if (!lead) return null;
  const state = session?.state && typeof session.state === "object" ? session.state : {};
  const draft = session?.draft && typeof session.draft === "object" ? session.draft : {};
  if (lead.projectId) {
    const offer = state.offer && String(state.offer.projectId || "") === String(lead.projectId) ? state.offer : null;
    const amount = positive(link?.clientPrice) || positive(lead.amount) || positive(offer?.plan?.amount);
    const title = oneLine(project?.title) || (offer ? oneLine(draft.title) : "");
    const unit = (offer?.plan?.unit || lead.options?.unit) === "month" ? "month" : "one_time";
    return amount ? { title, amount, unit, projectId: String(lead.projectId), ...(isProjectGstExempt(project) ? { noGst: true } : {}) } : null; // round 8 (lead): noGst
  }
  if (!fromBotControl(lead)) return null;
  const quote = draft.quote && typeof draft.quote === "object" ? draft.quote : null;
  const amount = positive(quote?.amount);
  if (!amount) return null;
  // The chat moved on to another service than the one the lead follows: not this lead's quote.
  const followed = oneLine(lead.brief?.serviceTitle);
  if (followed && oneLine(draft.serviceName) && followed !== oneLine(draft.serviceName)) return null;
  return { title: oneLine(quote.title || draft.title), amount, unit: quote.unit === "month" ? "month" : "one_time", projectId: null };
};

/**
 * "Your quote: Website Development for Smile Studio Dental, ₹25,000 + GST." (Messages → sales.followup_quote);
 * "" without a quote or without its title (a quote is named by its title, never guessed from the service).
 */
export const followUpQuoteLine = (t, language, quote) => {
  const title = oneLine(quote?.title);
  if (!title || !positive(quote?.amount)) return "";
  const line = salesText(t, "sales.followup_quote", language, { title, price: formatPrice(quote.amount, quote.unit, language) });
  // round 8 (lead): a project billed without GST (export of services, B4) never reads "+ GST".
  const note = { hi: "GST नहीं: सेवाओं का निर्यात", hinglish: "GST nahi: export of services" }[language] || "no GST: export of services";
  return quote.noGst ? line.replace(/\s*\+\s*(?:\d+\s*%\s*)?GST/i, ` (${note})`) : line;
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
  // Round 4 (C2): ({ managerId, projectId, title, message, link }) → tells the project manager (in-app,
  // email, WhatsApp from their account). Default: none (sales/index.js wires sendNotificationToUser).
  notifyPm = null,
  // Round 4 (C2): (project) → the project manager's User.id when the project has none yet (Admin →
  // Project Managers → "Project manager per service"). Default: pm-per-service.js on this prisma.
  findServiceManager = null,
  // Round 4 (C2): () → the internal team experts' User ids. Default: experts/internal-team.js on this prisma.
  listInternalExperts = null,
  // round 5 (P3): (lead) → { done } (sales-flow autoChoose: the AI sends the requests itself); none = no step.
  autoChoose = null,
  // round 5 (P3): (phone) → boolean (takeover.js): a chat the team has taken over is never chosen for.
  isTakenOver = null,
  // round 5 (P3): () → the AI PM's live training content (its Rules hold autoChooseHours).
  getAiPmBrain = null,
} = {}) => {
  const log = logger || console;
  let botT = null;
  // The Bot Control texts per chat language for the follow-ups (read once per tick and language).
  const textsByLang = new Map();
  const refreshTexts = async () => {
    textsByLang.clear();
    try {
      botT = typeof getBotTexts === "function" ? (await getBotTexts("en")) || null : null;
    } catch {
      botT = null;
    }
  };
  const textsFor = async (language) => {
    if (language === "en" || typeof getBotTexts !== "function") return botT;
    if (!textsByLang.has(language)) {
      let t = null;
      try {
        t = (await getBotTexts(language)) || null;
      } catch {
        t = null;
      }
      textsByLang.set(language, t || botT);
    }
    return textsByLang.get(language);
  };
  const nowMs = () => (typeof now === "function" ? Number(now()) : Date.now());
  let followupCfg = {
    enabled: true,
    sequence: DEFAULT_FOLLOWUP_SEQUENCE_HOURS.map((afterHours) => ({ afterHours })),
    firstAfterHours: FOLLOW_UP.firstAfterHours,
    secondAfterDays: FOLLOW_UP.secondAfterDays,
    maxPerStage: FOLLOW_UP.maxPerStage,
    templateName: "",
  };
  let refundCfg = {
    autoRefundNoAccept: false,
    noAcceptUpdateHours: NO_ACCEPT_UPDATE_HOURS,
    noAcceptRefundHours: NO_ACCEPT_REFUND_HOURS,
    round2Experts: ROUND2_EXPERTS,
    expireUnansweredAtRound2: true,
    internalAfterHours: INTERNAL_ROUND_HOURS,
    pmAfterHours: PM_ALERT_HOURS,
  };

  const refreshSettings = async () => {
    try {
      const [f, r] = await Promise.all([settings?.get?.(SETTING_KEYS.FOLLOWUPS), settings?.get?.(SETTING_KEYS.REFUNDS)]);
      if (f && typeof f === "object") followupCfg = { ...followupCfg, ...f };
      if (r && typeof r === "object") refundCfg = { ...refundCfg, ...r };
    } catch (error) {
      log.warn?.("[sales/followups] settings unavailable:", error?.message || error);
    }
    // Round 4 (C2): the bot's "{hours} hours … full refund" answers say the admin's refund hours.
    try {
      (await loadAnswers())?.setLiveRefundHours?.(expertRoundHours(refundCfg).refund);
    } catch {
      /* the answers keep their last value */
    }
  };
  void refreshSettings();

  // The older rule (only for follow-ups planned before the sequence): at most maxPerStage per stage.
  const maxPerStage = () => Math.max(0, Number(followupCfg.maxPerStage ?? FOLLOW_UP.maxPerStage));
  const delayFor = (count) =>
    count === 0 ? between(followupCfg.firstAfterHours || FOLLOW_UP.firstAfterHours, random) * HOUR : between(followupCfg.secondAfterDays || FOLLOW_UP.secondAfterDays, random) * DAY;
  const sequenceHours = () => sequenceHoursOf(followupCfg);
  const sentInLife = (lead) => Math.max(0, Number(lead?.followUpCount) || 0);
  const eligibleStage = (lead, stage) => FOLLOW_UP_STAGES.includes(stage) && !(fromBotControl(lead) && !BOT_CONTROL_FOLLOW_UP_STAGES.has(stage));

  /**
   * Patch for the lead after a bot turn (the chat went quiet now): { followUpStage: "sequence",
   * followUpCount, nextFollowUpAt }. followUpCount is the follow-ups of the lead's life (a lead still on the
   * older rule brings the ones it got at this stage); the next one is due `afterHours` of its step from now.
   */
  const planFollowUp = (lead = {}, { now: at = nowMs() } = {}) => {
    const stage = lead.stage || STAGES.HELLO;
    const count = onSequence(lead) ? sentInLife(lead) : lead.followUpStage === stage ? Math.min(sentInLife(lead), FOLLOWUP_STEPS) : 0;
    const patch = { followUpStage: SEQUENCE_MARK, followUpCount: count, nextFollowUpAt: null };
    const hours = sequenceHours();
    if (followupCfg.enabled === false || lead.followUpsStopped || blocked(lead) || !eligibleStage(lead, stage) || count >= hours.length) return patch;
    patch.nextFollowUpAt = outOfQuietHours(toMs(at) + hours[count] * HOUR, random);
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
  /** round 8 (B3): the lead's WhatsApp chat ({ state, draft }), or null. Never throws. */
  const readSession = async (lead) => {
    try {
      if (!lead?.phone || typeof prisma?.whatsAppAgentSession?.findUnique !== "function") return null;
      const row = await prisma.whatsAppAgentSession.findUnique({ where: { phone: lead.phone }, select: { stateJson: true, draft: true } });
      if (!row) return null;
      return { state: row.stateJson && typeof row.stateJson === "object" ? row.stateJson : {}, draft: row.draft && typeof row.draft === "object" ? row.draft : null };
    } catch {
      return null;
    }
  };

  /** The chat's language: the one stored on the WhatsApp session (the chat's locked language), else the lead's. */
  const chatLanguage = async (lead, session = undefined) => {
    const stored = (session === undefined ? await readSession(lead) : session)?.state?.lang;
    if (CHAT_LANGS.has(stored)) return stored;
    return CHAT_LANGS.has(lead?.language) ? lead.language : "en";
  };

  /**
   * round 8 (B3, 3.9): what a follow-up is about: the chat, the lead's proposal (project) and its state ("paid",
   * "cancelled" or "open"). Without a proposal the quote is the chat's price card and is always "open".
   */
  const quoteContext = async (lead) => {
    const session = await readSession(lead);
    if (!lead?.projectId) return { state: "open", session, project: undefined };
    let project;
    let links = [];
    try {
      if (typeof prisma?.project?.findUnique === "function") {
        project = await prisma.project.findUnique({ where: { id: lead.projectId }, select: { id: true, title: true, status: true, spent: true, paymentPlan: true } }); // round 8 (lead): + paymentPlan (no GST for exports)
      }
    } catch {
      project = undefined; // not known: never a reason to stop
    }
    try {
      if (typeof prisma?.whatsAppPrepayment?.findMany === "function") {
        links = await prisma.whatsAppPrepayment.findMany({ where: { projectId: lead.projectId }, orderBy: { createdAt: "desc" }, take: 20, select: { status: true, notes: true } });
      }
    } catch {
      links = [];
    }
    return { state: quoteStateOf({ project, links }), session, project };
  };

  /** round 8 (B3): the quote was paid or cancelled: no follow-up about it (the pending one is already claimed); see stopsForQuote. */
  const stopForQuote = async (lead, about, n) => {
    if (!about || !stopsForQuote(lead.stage, about.state)) return false;
    await leadStore.addEvent(lead.id, "followup_stopped", { n, stage: lead.stage, reason: `quote_${about.state}`, projectId: lead.projectId || null });
    return true;
  };

  /**
   * The lead's open payment link at the payment link step ({ url, totalAmount }), else null. Razorpay is asked
   * first when it can be (a link that may be paid is never offered again).
   */
  const openPayLink = async (lead) => {
    if (lead?.stage !== STAGES.PROPOSAL || !lead.projectId || typeof prisma?.whatsAppPrepayment?.findFirst !== "function") return null;
    try {
      const row = await prisma.whatsAppPrepayment.findFirst({
        where: { projectId: lead.projectId, status: "CREATED" },
        orderBy: { createdAt: "desc" },
        select: { id: true, status: true, shortUrl: true, totalAmount: true, clientPrice: true }, // round 8 (B3): + clientPrice (the quote's price)
      });
      if (!row?.shortUrl) return null;
      let status = row.status;
      let url = row.shortUrl;
      if (typeof payments?.recheck === "function") {
        const checked = await payments.recheck(row.id);
        status = checked?.status || checked?.prepayment?.status || status;
        url = checked?.prepayment?.shortUrl || url;
      }
      return String(status || "").toUpperCase() === "CREATED" && url ? { url, totalAmount: Number(row.totalAmount) || 0, clientPrice: Number(row.clientPrice) || 0 } : null;
    } catch (error) {
      log.warn?.("[sales/followups] payment link check failed:", error?.message || error);
      return null;
    }
  };

  /** Follow-up n (1, 2, 3) of a lead: its own text in the chat's language, the pay button at the payment link step. */
  const sendSequenceFollowUp = async (lead, n, about = null) => {
    const language = await chatLanguage(lead, about ? about.session : undefined);
    const t = await textsFor(language);
    const view = { ...lead, language };
    const service = await serviceOf(view);
    const link = await openPayLink(lead);
    // round 8 (B3, 3.9): the quote this follow-up is about, by its title and price (the same quote as the pay button).
    const quoteLine = about?.state === "open" ? followUpQuoteLine(t, language, quoteOfLead({ lead, project: about.project, link, session: about.session })) : "";
    const body = [salesText(t, `sales.followup_${n}`, language, { service }), quoteLine].filter(Boolean).join("\n\n");
    const message = link
      ? buildCtaUrl({
          body,
          displayText: link.totalAmount > 0 ? salesLabel(t, "sales.pay_button", language, { amount: formatRupees(link.totalAmount, language) }) : await label("continue", language),
          url: link.url,
        })
      : await continueMessage(view, body);
    const result = await send(lead, [message], {
      title: salesText(t, TITLE_KEYS.followup, language, {}),
      message: body,
      link: lead.projectId ? proposalPagePath(lead.projectId) : null,
      kind: followUpTemplateKind(n),
      // No template picked for this follow-up number: the older pick by stage (quiet after the price / proposal).
      fallbackKind: followUpKind(lead.stage),
    });
    return { result, language, withPayLink: Boolean(link) };
  };

  // The older rule, only for follow-ups planned before the sequence existed (at most 2 per stage).
  const runOlderFollowUp = async (lead, at, repliedSince) => {
    if (lead.followUpStage !== lead.stage) {
      // The stage changed without a new plan: the lead moves to the sequence.
      await claim({ id: lead.id, nextFollowUpAt: lead.nextFollowUpAt }, planFollowUp(lead, { now: at }));
      return false;
    }
    const count = sentInLife(lead);
    if (repliedSince || count >= maxPerStage() || !FOLLOW_UP_STAGES.includes(lead.stage)) {
      await claim({ id: lead.id, nextFollowUpAt: lead.nextFollowUpAt }, { nextFollowUpAt: null });
      return false;
    }
    if (!(await claim({ id: lead.id, nextFollowUpAt: lead.nextFollowUpAt }, { nextFollowUpAt: null }))) return false; // another server has it
    // round 8 (B3, 3.9): the same rule for a follow-up planned before the sequence: it names its quote, and stops when it was paid or cancelled.
    const about = await quoteContext(lead);
    if (await stopForQuote(lead, about, count + 1)) return false;
    const language = lead.language || "en";
    const service = await serviceOf(lead);
    const quoteLine = about.state === "open" ? followUpQuoteLine(botT, language, quoteOfLead({ lead, project: about.project, session: about.session })) : "";
    const body = [salesText(botT, count === 0 ? "sales.followup_1" : "sales.followup_2", language, { service }), quoteLine].filter(Boolean).join("\n\n");
    const result = await send(lead, [await continueMessage(lead, body)], {
      title: titleOf("followup", language),
      message: body,
      link: lead.projectId ? proposalPagePath(lead.projectId) : null,
      kind: followUpKind(lead.stage),
    });
    if (!result.sent) {
      await leadStore.addEvent(lead.id, "followup_failed", { n: count + 1, stage: lead.stage, via: result.via || "none", rule: "older", ...(result.reason ? { reason: result.reason } : {}) });
      return false;
    }
    const nextCount = count + 1;
    const next = nextCount < maxPerStage() ? outOfQuietHours(at + delayFor(nextCount), random) : null;
    await prisma.whatsAppLead.updateMany({
      where: { id: lead.id, nextFollowUpAt: null },
      data: { followUpCount: nextCount, followUpStage: lead.stage, nextFollowUpAt: next },
    });
    await leadStore.addEvent(lead.id, "followup", { n: nextCount, stage: lead.stage, via: result.via, rule: "older" });
    return true;
  };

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
      // The lead wrote after our last message and the flow has not answered/planned yet: the pending one is
      // cancelled (the flow plans the next one after its answer, the count goes on).
      const repliedSince = Boolean(toMs(lead.lastInboundAt) && toMs(lead.lastOutboundAt) && toMs(lead.lastInboundAt) > toMs(lead.lastOutboundAt));
      if (!onSequence(lead)) {
        if (await runOlderFollowUp(lead, at, repliedSince)) sent += 1;
        continue;
      }
      const hours = sequenceHours();
      const count = sentInLife(lead);
      if (repliedSince || count >= hours.length || !eligibleStage(lead, lead.stage)) {
        await claim({ id: lead.id, nextFollowUpAt: lead.nextFollowUpAt }, { nextFollowUpAt: null });
        continue;
      }
      if (!(await claim({ id: lead.id, nextFollowUpAt: lead.nextFollowUpAt }, { nextFollowUpAt: null }))) continue; // another server has it

      const n = count + 1;
      // round 8 (B3, 3.9): a quote that was paid or cancelled gets no more follow-ups (the claim cleared the next one).
      const about = await quoteContext(lead);
      if (await stopForQuote(lead, about, n)) continue;
      const { result, language, withPayLink } = await sendSequenceFollowUp(lead, n, about);
      if (!result.sent) {
        await leadStore.addEvent(lead.id, "followup_failed", { n, stage: lead.stage, via: result.via || "none", rule: "sequence", ...(result.reason ? { reason: result.reason } : {}) });
        continue;
      }
      // Counted for the lead's life even if a reply came in meanwhile (the count never restarts).
      await prisma.whatsAppLead.updateMany({ where: { id: lead.id }, data: { followUpCount: n, followUpStage: SEQUENCE_MARK } });
      // The next one counts from the same quiet moment: its hours minus this one's, from now.
      const next = n < hours.length ? outOfQuietHours(at + Math.max(1, hours[n] - hours[count]) * HOUR, random) : null;
      if (next) await prisma.whatsAppLead.updateMany({ where: { id: lead.id, nextFollowUpAt: null }, data: { nextFollowUpAt: next } });
      await leadStore.addEvent(lead.id, "followup", { n, stage: lead.stage, via: result.via, rule: "sequence", language, ...(withPayLink ? { payLink: true } : {}) });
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

  // Round 4 (C2, senior's doc 3.1): round 2 = the next round2Experts experts (Admin → WhatsApp Bot →
  // Refunds → "Experts in round 2"; 0 = no round 2). The round-1 invites nobody answered expire first
  // ("Free unanswered round-1 invites at round 2"), so the 5-open-invites cap has room; the expert sees why.
  const expireUnanswered = async (projectId, hours) => {
    try {
      const result = await prisma.proposal.updateMany({
        where: { projectId, status: "PENDING" },
        data: { status: "REJECTED", rejectionReasonKey: INVITE_EXPIRED_KEY, rejectionReason: inviteExpiredReason(hours) },
      });
      return Number(result?.count) || 0;
    } catch (error) {
      log.error?.("[sales/followups] expiring the round-1 invites failed:", error?.message || error);
      return 0;
    }
  };

  const runNoAccept24 = async (at) => {
    if (isQuietHoursAt(new Date(at))) return 0;
    const rounds = expertRoundHours(refundCfg);
    const hours = rounds.round2;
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
      let expired = 0;
      if (experts?.top && experts?.sendRequests && rounds.round2Experts > 0) {
        try {
          if (rounds.expireUnanswered) expired = await expireUnanswered(lead.projectId, hours);
          const invited = await prisma.proposal.findMany({ where: { projectId: lead.projectId }, select: { freelancerId: true } });
          const cards = await experts.top({
            projectId: lead.projectId,
            service: (lead.brief?.services || [])[0] || null,
            business: lead.brief?.business || null,
            businessText: lead.brief?.businessText || null,
            amount: lead.amount,
            limit: rounds.round2Experts,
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
      await leadStore.addEvent(lead.id, "no_accept_24h", { via: result.via || "none", sent: sentTo, skipped, expired });
      if (handoff?.alertTeam) {
        await handoff
          .alertTeam({
            lead,
            project: { id: lead.projectId },
            subject: `No expert accepted in ${hours} hours`,
            details: `Sent to ${sentTo.length} more expert(s) in round 2${skipped.length ? `; skipped ${skipped.length} (${[...new Set(skipped.map((s) => s.reason))].join(", ")})` : ""}${expired ? `; ${expired} unanswered round-1 invite(s) expired` : ""}.`,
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
        const body = await say("no_accept_refund", language, { hours });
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

  // ------------------------------------------------------------------ round 4 (C2): internal team, then the PM
  // Senior's doc 3.1: after round 2, still no acceptance → an internal team member (Admin → Experts →
  // internal team) at internalAfterHours, then the project's manager is told at pmAfterHours (WhatsApp,
  // email and the dashboard via notifyPm, plus the team alert). Both before the refund; 0 = off. Each runs
  // once per lead (an event), claimed on the row version so two servers never both do it.
  const dueLeads = async (at, hours, refundHours) => {
    const rows = await prisma.whatsAppLead.findMany({
      where: { stage: STAGES.SENT, requestsSentAt: { lte: new Date(at - hours * HOUR), gt: new Date(at - refundHours * HOUR) } },
      orderBy: { requestsSentAt: "asc" },
      take: batchSize,
    });
    return rows.filter((lead) => lead.projectId);
  };
  const stepOpen = async (lead, event) =>
    !(await leadStore.hasEvent(lead.id, event)) &&
    !(await leadStore.hasEvent(lead.id, "no_accept_refund")) &&
    !(await hasOpenAcceptance(lead.projectId)) &&
    // The claim moves updatedAt on (never to the value it was read with).
    (await claim({ id: lead.id, updatedAt: lead.updatedAt }, { updatedAt: new Date(Math.max(nowMs(), toMs(lead.updatedAt) + 1)) }));

  const internalExpertIds = async () => {
    if (typeof listInternalExperts === "function") return (await listInternalExperts()) || [];
    const { listInternalExpertIds } = await import("../../experts/internal-team.js");
    return listInternalExpertIds(prisma);
  };
  const approvedOnly = async (ids) => {
    if (!ids.length || typeof prisma?.user?.findMany !== "function") return ids;
    const { APPROVED_FREELANCER_WHERE } = await import("../../experts/approval.js");
    const rows = await prisma.user.findMany({ where: { id: { in: ids }, ...APPROVED_FREELANCER_WHERE }, select: { id: true } });
    const ok = new Set(rows.map((row) => String(row.id)));
    return ids.filter((id) => ok.has(String(id)));
  };

  const runInternalRound = async (at) => {
    if (isQuietHoursAt(new Date(at))) return 0;
    const rounds = expertRoundHours(refundCfg);
    if (!rounds.internal || !experts?.sendRequests) return 0;
    let done = 0;
    for (const lead of await dueLeads(at, rounds.internal, rounds.refund)) {
      if (!(await stepOpen(lead, "internal_round"))) continue;
      let sent = [];
      let skipped = [];
      let reason = null;
      try {
        const invited = new Set((await prisma.proposal.findMany({ where: { projectId: lead.projectId }, select: { freelancerId: true } })).map((p) => String(p.freelancerId)));
        const candidates = await approvedOnly((await internalExpertIds()).filter((id) => !invited.has(String(id))));
        const owner = await ownerOf(lead);
        if (!candidates.length) reason = "no approved internal team expert left to invite";
        else if (!owner) reason = "no client account";
        else {
          const outcome = await experts.sendRequests({ user: owner, projectId: lead.projectId, freelancerIds: [candidates[0]] });
          sent = outcome?.sent || [];
          skipped = outcome?.skipped || [];
        }
      } catch (error) {
        reason = "error";
        log.error?.("[sales/followups] internal team step failed:", error?.message || error);
      }
      await leadStore.addEvent(lead.id, "internal_round", { sent, skipped, ...(reason ? { reason } : {}) });
      if (handoff?.alertTeam) {
        await handoff
          .alertTeam({
            lead,
            project: { id: lead.projectId },
            subject: `No expert accepted in ${rounds.internal} hours`,
            details: sent.length
              ? "Invited an internal team expert."
              : `No internal team expert invited (${reason || [...new Set(skipped.map((s) => s.reason))].join(", ") || "skipped"}).`,
          })
          .catch((error) => log.error?.("[sales/followups] team alert failed:", error?.message || error));
      }
      done += 1;
    }
    return done;
  };

  const managerOf = async (projectId) => {
    const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true, title: true, managerId: true, serviceKey: true, serviceType: true } });
    if (!project) return { project: null, managerId: null };
    if (project.managerId) return { project, managerId: project.managerId };
    try {
      if (typeof findServiceManager === "function") return { project, managerId: (await findServiceManager(project)) || null };
      const { findMappedManagerId } = await import("../../projects/pm-per-service.js");
      return { project, managerId: (await findMappedManagerId(prisma, project))?.managerId || null };
    } catch {
      return { project, managerId: null };
    }
  };

  const runPmAlert = async (at) => {
    const rounds = expertRoundHours(refundCfg);
    if (!rounds.pm) return 0;
    let done = 0;
    for (const lead of await dueLeads(at, rounds.pm, rounds.refund)) {
      if (!(await stepOpen(lead, "pm_told"))) continue;
      const { project, managerId } = await managerOf(lead.projectId);
      const left = Math.max(0, rounds.refund - rounds.pm);
      const title = "No expert has accepted yet";
      const message = `No expert has accepted "${project?.title || "a project"}" in ${rounds.pm} hours. The client's 20% is refunded in ${left} hour(s) unless an expert accepts. Please find an expert.`;
      let told = false;
      if (managerId && typeof notifyPm === "function") {
        try {
          told = (await notifyPm({ managerId, projectId: lead.projectId, title, message, link: `project-manager/projects/${lead.projectId}` })) !== false;
        } catch (error) {
          log.error?.("[sales/followups] telling the project manager failed:", error?.message || error);
        }
      }
      await leadStore.addEvent(lead.id, "pm_told", { managerId: managerId || null, told });
      if (handoff?.alertTeam) {
        await handoff
          .alertTeam({
            lead,
            project: { id: lead.projectId },
            subject: `No expert accepted in ${rounds.pm} hours`,
            details: managerId ? (told ? "The project manager was told." : "Telling the project manager failed.") : "The project has no project manager: please pick one.",
          })
          .catch((error) => log.error?.("[sales/followups] team alert failed:", error?.message || error));
      }
      done += 1;
    }
    return done;
  };

  // The 20% link still not paid: no separate reminder any more (round 4). A lead at the payment link step gets
  // the same 3 follow-ups, with the pay button (sendSequenceFollowUp).

  // round 5 (P3): "Let us choose": after the payment the client got the expert cards (brief.autoChoose.
  // offeredAt); when they sent no request within AI PM Control → Rules "The AI sends the requests itself
  // when the client has not chosen after" (default 12 hours, 0 = only on the client's tap), the AI sends
  // them (sales-flow autoChoose). Never 21:00–9:00 IST, never for a lead past this step, a chat the team
  // has taken over, STOP or a bot, or a project an expert already accepted. Claimed on updatedAt.
  const AUTO_CHOOSE_LOOKBACK = 14 * DAY;
  const autoChooseHours = async () => {
    try {
      const hours = Number(resolveAiPmSettings((typeof getAiPmBrain === "function" ? await getAiPmBrain() : null)?.settings).autoChooseHours);
      return Number.isInteger(hours) && hours >= 0 ? hours : 12;
    } catch {
      return 12;
    }
  };
  const takenOverNow = (phone) =>
    typeof isTakenOver === "function" && phone
      ? Promise.resolve()
          .then(() => isTakenOver(phone))
          .then(Boolean)
          .catch(() => true) // unknown: leave it to the team
      : Promise.resolve(false);
  const runAutoChoose = async (at) => {
    if (typeof autoChoose !== "function" || isQuietHoursAt(new Date(at))) return 0;
    const hours = await autoChooseHours();
    if (!hours) return 0;
    const rows = await prisma.whatsAppLead.findMany({
      where: { stage: { in: [STAGES.PAID, STAGES.EXPERTS] }, requestsSentAt: null, updatedAt: { gte: new Date(at - AUTO_CHOOSE_LOOKBACK) } },
      orderBy: { updatedAt: "asc" },
      take: batchSize * 4,
    });
    let done = 0;
    for (const lead of rows) {
      if (done >= batchSize) break;
      const offer = lead.brief?.autoChoose;
      const offeredAt = toMs(offer?.offeredAt);
      if (!lead.projectId || !offeredAt || offer?.doneAt || offeredAt + hours * HOUR > at) continue;
      if (blocked(lead) || (lead.brief?.sentIds || []).length) continue;
      if (await takenOverNow(lead.phone)) continue;
      if (await hasOpenAcceptance(lead.projectId)) continue;
      if (!(await claim({ id: lead.id, updatedAt: lead.updatedAt }, { updatedAt: new Date(Math.max(at, toMs(lead.updatedAt) + 1)) }))) continue;
      try {
        const outcome = await autoChoose(lead);
        if (outcome?.done) done += 1;
      } catch (error) {
        log.warn?.("[sales/followups] the AI's expert choice failed:", error?.message || error);
      }
    }
    return done;
  };

  let running = false;
  const tick = async () => {
    const result = { followUps: 0, reminders: 0, noAccept24: 0, internalRound: 0, pmTold: 0, noAccept48: 0, autoChoose: 0 };
    if (running) return result;
    running = true;
    try {
      await refreshSettings();
      await refreshTexts();
      const at = nowMs();
      const steps = [
        ["followUps", runFollowUps],
        ["reminders", runReminders],
        ["noAccept24", runNoAccept24],
        ["internalRound", runInternalRound],
        ["pmTold", runPmAlert],
        ["noAccept48", runNoAccept48],
        ["autoChoose", runAutoChoose], // round 5 (P3)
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
