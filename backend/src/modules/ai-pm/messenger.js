// Queues, drafts, sends and logs every AI PM message through AiPmOutbox. See CONTRACTS.md "C".
//
// enqueue decides the status of a new message:
//   project PAUSED / STOPPED                 -> nothing created ({ skipped: "paused" })
//   takeoverById set (client / expert only)  -> nothing created ({ skipped: "takeover" })
//   guard refuses it                         -> BLOCKED (logged, never sent)
//   client/freelancer message in DRAFT mode  -> DRAFT (a human presses send)
//   client/freelancer outside working hours  -> QUEUED with scheduledFor = next opening
//   otherwise                                -> sent now: SENT (all channels ok) / PARTIAL / FAILED
// PM escalations have no working hours and no draft mode but still pass the guard; they go out grouped
// per project (round 3, below), or at once when pmAlertGrouping is false.
// dedupeKey is unique per AI project: a second enqueue with the same key returns the first row.
// Working hours: 9 to 21 IST unless the caller passes `workHours: { startHour, endHour }` to enqueue /
// flushDue (the engine passes the hours set in AI PM Control → Rules).
//
// WS-A (alerts and operations):
//   - PM rows are addressed when they are SENT (also on retry): the project's current project manager,
//     else the AI's human PM (unless that was only the admin fallback), else the Rules "Default project
//     manager", else the admin fallback (contacts.js). WhatsApp/email go to that person, else to the Rules
//     team numbers/emails (also when the message to the person fails); "Also send every alert to the
//     team" copies the team. Each delivery records who it went to, with a masked number.
//   - Test projects (test-projects.js): nothing is created or sent to their client or expert
//     ({ skipped: "test_project" }); alerts to the team still go.
//   - FIXED_TEXT_KINDS (fixed, admin-edited texts) are sent even when client messages are in draft
//     mode; MONEY_OK_KINDS may name payments (guard option allowMoney).
//   - retry(outboxId): sends the failed channels of a FAILED / PARTIAL row again (any role).
//
// Round 3 (alerts to the project manager):
//   - A takeover stops messages to the client and the expert only; alerts to the PM still go.
//   - PM alerts are grouped per project (option pmAlertGrouping, on by default): a new PM row is QUEUED
//     for gatherMs (2 minutes) so the rest of the same run can join it, and at most one PM message per
//     project goes out per windowMs (10 minutes). Urgent or money items wait only gatherMs, never the
//     window. flushPmAlerts (a timer per project, every minute from the scheduler, and flushDue) sends every queued PM row
//     of a project as ONE WhatsApp and ONE email listing each item; each row keeps its own record and
//     gets the shared deliveries (marked `group: { leaderId, size }`). A single item keeps its own text.
//     retry on a row of a group retries the group's failed rows together, as one message again.
//   - The PM's in-app notice is one per project: an earlier unread AI PM notice about the same project
//     is replaced by one that lists the earlier items and the new ones.

import { AI_PM_SENDER_NAME, CHANNEL, MESSAGE_MODE, OUTBOX_STATUS, PROJECT_STATUS } from "./constants.js";
import { isWorkingHours, nextOpening } from "./clock.js";
import { checkOutgoing } from "./guard.js";
import { buildText, clamp } from "../whatsapp-agent/whatsapp-payloads.js";
import { ALERT_USER_SELECT, PM_SOURCE, alertContactsOf, alertTargets, maskEmail, maskPhone, resolvePmPerson } from "./contacts.js";
import { withAlertEmail } from "../../lib/alert-email.js"; // round 8 (P2)

// Shared contract (see the AI PM fix-plan brief): fixed-text kinds are admin texts, sent even in DRAFT
// client mode; MONEY_OK_KINDS may contain payment words (checkOutgoing allowMoney).
export const FIXED_TEXT_KINDS = new Set([
  "HOLDING",
  "CHANGE_CONFIRM",
  "INPUT_REQUEST",
  "INPUT_CHASE",
  "PAYMENT_REQUEST",
  "PAYMENT_REMINDER",
  "HANDOVER",
  "THANKS",
  "DELAY_NOTICE",
  "EXPERT_NOTICE",
  "PM_REPLY", // WS-C: a project manager's own words from a decision card (a person wrote them)
  "MONEY_ANSWER", // round 5 (P5): the answer to a payment question, built by code from the payment plan
  "EXTRA_WORK", // round 5 (P5): the quote, link and notes of paid extra work (price table amounts)
  "EXPERT_OFFER", // round 5 (P3): the offer of a new expert (Rules switch, off by default) and the invite
  "POLICY_WARNING", // round 8 (P1): the warning after an attempt to pay or talk outside Catalance (project chat only)
]);
// round 8 (P1): POLICY_WARNING says "keep payments on Catalance" (payment words only; contact and payment details stay blocked).
export const MONEY_OK_KINDS = new Set(["HOLDING", "PAYMENT_REQUEST", "PAYMENT_REMINDER", "HANDOVER", "PM_REPLY", "MONEY_ANSWER", "EXTRA_WORK", "POLICY_WARNING"]);

/** Guard options for a message of this kind to this role. */
export const guardOptionsFor = (kind, role) => (MONEY_OK_KINDS.has(String(kind || "")) ? { role, allowMoney: true } : { role });

export const DEFAULT_CHANNELS = Object.freeze({
  FREELANCER: Object.freeze([CHANNEL.CHAT, CHANNEL.WHATSAPP, CHANNEL.EMAIL]),
  CLIENT: Object.freeze([CHANNEL.CHAT, CHANNEL.WHATSAPP, CHANNEL.EMAIL]),
  PM: Object.freeze([CHANNEL.WHATSAPP, CHANNEL.EMAIL]),
});

const ROLES = new Set(["FREELANCER", "CLIENT", "PM"]);
const USER_SELECT = { id: true, fullName: true, email: true, phoneNumber: true, phone: true };
const WINDOW_CLOSED_CODE = 131047;

const text = (value) => String(value ?? "").trim();
const digits = (value) => String(value ?? "").replace(/\D/g, "");
/** WhatsApp number with country code: a 10-digit Indian number (or 0 + 10 digits) gets 91 in front. */
export const whatsappNumber = (value) => {
  const d = digits(value);
  if (d.length === 10) return `91${d}`;
  if (d.length === 11 && d.startsWith("0")) return `91${d.slice(1)}`;
  return d;
};

// ------------------------------------------------------------------ shared helpers (also used by the bridge)

/** Same shape as lib/chat-conversation.js serializeChatMessage (kept here so tests need no DB). */
export const serializeChatMessage = (message = {}) => ({
  id: message.id,
  conversationId: message.conversationId,
  content: message.content,
  role: message.role,
  senderId: message.senderId,
  senderRole: message.senderRole,
  senderName: message.senderName,
  readAt: message.readAt ?? null,
  attachment: message.attachment ?? null,
  deleted: Boolean(message.deleted),
  createdAt: message.createdAt instanceof Date ? message.createdAt.toISOString() : message.createdAt,
});

/**
 * Canonical project chat key, same rule as pm.module.controller getCanonicalProjectChatServiceKey:
 * CHAT:<projectId>:<ownerId>:<freelancerId>, or project:<projectId> when the freelancer is unknown.
 */
export const projectChatServiceKey = ({ projectId, ownerId, freelancerId }) => {
  const p = text(projectId);
  const o = text(ownerId);
  const f = text(freelancerId);
  if (p && o && f) return `CHAT:${p}:${o}:${f}`;
  return p ? `project:${p}` : "";
};

/**
 * Finds the project's chat conversation (canonical key first, then any CHAT:<projectId>: conversation),
 * creating the canonical one when none exists, exactly like sendPmProjectMessage.
 */
export const resolveProjectConversation = async ({ prisma, aiProject, project, createdById = null }) => {
  const projectId = project?.id || aiProject?.projectId;
  const serviceKey = projectChatServiceKey({
    projectId,
    ownerId: project?.ownerId || aiProject?.clientId,
    freelancerId: aiProject?.freelancerId,
  });
  if (!serviceKey) return null;
  let conversation = await prisma.chatConversation.findFirst({ where: { service: serviceKey }, orderBy: { updatedAt: "desc" } });
  if (!conversation && projectId) {
    conversation = await prisma.chatConversation.findFirst({
      where: { service: { startsWith: `CHAT:${projectId}:` } },
      orderBy: { updatedAt: "desc" },
    });
  }
  if (!conversation) {
    conversation = await prisma.chatConversation.create({
      data: { service: serviceKey, projectTitle: project?.title || null, createdById: createdById || null },
    });
  }
  return conversation;
};

/** Website path (no host) of the project page for each audience; used by the WhatsApp template button. */
export const projectPagePath = (role, projectId) => {
  if (!projectId) return "dashboard";
  if (role === "CLIENT") return `client/project/${projectId}`;
  if (role === "FREELANCER") return `freelancer/project/${projectId}`;
  return `project-manager/projects/${projectId}`;
};

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const linkify = (escaped) =>
  escaped.replace(/\bhttps?:\/\/[^\s<>"']+/gi, (url) => {
    const trimmed = url.replace(/[.,;:!?)]+$/, "");
    const rest = url.slice(trimmed.length);
    return `<a href="${trimmed}">${trimmed}</a>${rest}`;
  });

/** Plain body -> simple, escaped HTML: paragraphs, numbered lines as <ol>, "- " lines as <ul>. */
export const bodyToHtml = (body) => {
  const lines = String(body ?? "").replace(/\r/g, "").split("\n");
  const out = [];
  let list = null;
  const closeList = () => {
    if (!list) return;
    out.push(`<${list.tag}>${list.items.map((item) => `<li>${item}</li>`).join("")}</${list.tag}>`);
    list = null;
  };
  for (const raw of lines) {
    const line = raw.trim();
    const numbered = line.match(/^\d+\.\s+(.*)$/);
    const bullet = line.match(/^[-•]\s+(.*)$/);
    if (numbered || bullet) {
      const tag = numbered ? "ol" : "ul";
      if (list && list.tag !== tag) closeList();
      if (!list) list = { tag, items: [] };
      list.items.push(linkify(escapeHtml((numbered || bullet)[1])));
      continue;
    }
    closeList();
    if (line) out.push(`<p>${linkify(escapeHtml(line))}</p>`);
  }
  closeList();
  return out.join("\n");
};

/**
 * One line for the WhatsApp template parameter (Meta refuses new lines and long space runs there).
 * Round 5 (P1): a text that must be shortened never loses a link: the links (the pay link comes first in a
 * morning message) then go in front, whole, and the words after them are shortened instead.
 */
const TEMPLATE_LINK = /https?:\/\/[^\s<>"]+/gi;
const templateLine = (body, max = 480) => {
  const line = String(body ?? "").replace(/\s*\n+\s*/g, " · ").replace(/\s{2,}/g, " ");
  const cut = clamp(line, max);
  const links = [...new Set(line.match(TEMPLATE_LINK) || [])];
  if (cut.length >= line.trim().length || !links.length || links.every((link) => cut.includes(link))) return cut;
  const rest = links.reduce((text, link) => text.split(link).join(" "), line).replace(/\s{2,}/g, " ").trim();
  return clamp(`${links.join(" ")} · ${rest}`, max);
};

const isUniqueViolation = (error) => error?.code === "P2002" || /unique constraint/i.test(String(error?.message || ""));

const statusFromDeliveries = (deliveries) => {
  const ok = deliveries.filter((d) => d.ok).length;
  if (deliveries.length && ok === deliveries.length) return OUTBOX_STATUS.SENT;
  if (ok > 0) return OUTBOX_STATUS.PARTIAL;
  return OUTBOX_STATUS.FAILED;
};

// A takeover silences the AI towards the client and the expert; the PM keeps getting alerts.
const blockedReason = (aiProject, role = null) => {
  if (!aiProject) return "missing";
  if (aiProject.status === PROJECT_STATUS.PAUSED || aiProject.status === PROJECT_STATUS.STOPPED) return "paused";
  if (aiProject.takeoverById && role !== "PM") return "takeover";
  return null;
};

// ------------------------------------------------------------------ PM alert grouping

export const PM_ALERT_GROUPING = Object.freeze({ gatherMs: 2 * 60 * 1000, windowMs: 10 * 60 * 1000 });
const PM_NOTICE_TYPE = "ai_pm";
const URGENT_WORDS = /\b(urgent|payments?|paid|refunds?|invoices?|money)\b|₹/i;

/** Round 5 (P2): a PM alert addressed to one chosen person (PERSON_ALERT with toUserId): sent at once, alone. */
export const isPinnedPmAlert = (row = {}) => String(row?.kind || "") === "PERSON_ALERT" && String(row?.toRole || "").toUpperCase() === "PM" && Boolean(row?.toUserId);

/** Urgent or money PM items never wait for the 10-minute window (only for the short gather). */
export const isUrgentPmAlert = ({ kind, subject, body, urgent } = {}) =>
  urgent === true || MONEY_OK_KINDS.has(String(kind || "")) || URGENT_WORDS.test(`${subject || ""}\n${body || ""}`);

/** The short name of one PM alert: its subject without the "[Catalance AI PM]" tag, else its first line. */
export const pmItemTitle = (row = {}) => {
  const subject = text(row.subject).replace(/^\[Catalance AI PM\]\s*/i, "");
  if (subject) return clamp(subject, 120);
  const line = String(row.body ?? "")
    .split("\n")
    .map((value) => value.trim())
    .find((value) => value && !/^project:/i.test(value));
  return clamp(line || "Needs your attention", 120);
};

const pmItemDetails = (row = {}) =>
  String(row.body ?? "")
    .replace(/\r/g, "")
    .split("\n")
    .map((value) => value.trim())
    .filter((value, index) => value && !(index === 0 && /^project:/i.test(value)));

/**
 * One message for several PM alerts about one project → { subject, body, whatsappTitle, whatsappBody }.
 * The email lists every item with its details; WhatsApp lists the item names.
 */
export const buildPmGroupMessage = (rows = [], projectTitle = "") => {
  const title = text(projectTitle) || "a project";
  const count = rows.length;
  const heading = `${count} things need you on ${title}`;
  const body = [
    `Project: ${title}`,
    `${count} things need your attention. Each one is also on the AI Project Manager page.`,
    ...rows.flatMap((row, index) => ["", `${index + 1}) ${pmItemTitle(row)}`, ...pmItemDetails(row)]),
  ].join("\n");
  const whatsappBody = [`Catalance AI PM: ${heading}`, ...rows.map((row, index) => `${index + 1}. ${pmItemTitle(row)}`), "Open the AI Project Manager page to decide each one."].join("\n");
  return { subject: `[Catalance AI PM] ${heading}`, body, whatsappTitle: heading, whatsappBody };
};

// ------------------------------------------------------------------ factory

export const createMessenger = ({
  prisma,
  now = () => new Date(),
  logger = console,
  sendWhatsapp = null,
  sendWhatsappTemplate = null,
  // async (phoneDigits) => true when this person sent the business number a WhatsApp message in the
  // last 24 hours (a plain message can reach them); without it every message tries the plain way first.
  hasOpenWindow = null,
  sendEmail = null,
  notifyUser = null,
  emitChat = null,
  // WS-A: async () => the live Rules (AI PM Control), for the alert contacts. Defaults: no team contacts.
  getRules = null,
  // WS-A: async (projectId) => true for a test project (test-projects.js). AiPmProject.settings.isTest
  // is honoured without it.
  isTestProject = null,
  // Round 3: { gatherMs, windowMs } groups PM alerts per project (see the header); false sends each PM
  // row at once, one message per row (the old behaviour).
  pmAlertGrouping = PM_ALERT_GROUPING,
  // Round 3: (fn, ms) => handle, for the in-process timer that sends a project's grouped alerts when
  // their wait is over (null: only flushPmAlerts / flushDue send them). Unref'd by default.
  setTimer = (fn, ms) => {
    const handle = setTimeout(fn, ms);
    handle?.unref?.();
    return handle;
  },
  clearTimer = (handle) => clearTimeout(handle),
  // Round 5 (P3): (row) => a WhatsApp message with buttons for this row, or null for plain text
  // (expert-replacement.js expertOfferInteractive: the offer of a new expert). Template fallback unchanged.
  interactiveFor = null,
} = {}) => {
  const inFlight = new Set();
  const whatsappMessageOf = (row) => {
    if (typeof interactiveFor === "function") {
      try {
        const message = interactiveFor(row);
        if (message && typeof message === "object") return message;
      } catch (error) {
        logger.warn?.("[AI PM] WhatsApp buttons not built; sending plain text:", error?.message || error);
      }
    }
    return buildText(row.whatsappBody || row.body);
  };
  const grouping =
    pmAlertGrouping && typeof pmAlertGrouping === "object"
      ? {
          gatherMs: Math.max(0, Number(pmAlertGrouping.gatherMs ?? PM_ALERT_GROUPING.gatherMs) || 0),
          windowMs: Math.max(0, Number(pmAlertGrouping.windowMs ?? PM_ALERT_GROUPING.windowMs) || 0),
        }
      : null;

  /** The live Rules, or null (alerts then use only the people on the project). Never throws. */
  const rulesNow = async () => {
    if (typeof getRules !== "function") return null;
    try {
      const rules = await getRules();
      return rules && typeof rules === "object" ? rules : null;
    } catch (error) {
      logger.warn?.("[AI PM] could not read the Rules for alert contacts:", error?.message || error);
      return null;
    }
  };

  /** A test project's client and expert never get anything. Never throws. */
  const isTest = async (aiProject) => {
    if (aiProject?.settings && typeof aiProject.settings === "object" && aiProject.settings.isTest === true) return true;
    if (typeof isTestProject !== "function" || !aiProject?.projectId) return false;
    try {
      return Boolean(await isTestProject(aiProject.projectId));
    } catch {
      return false;
    }
  };

  /** AiPmProject.humanPmId follows the project's current project manager, so lists and access match. */
  const followProjectManager = async (aiProject, resolved) => {
    if (resolved?.source !== PM_SOURCE.PROJECT_MANAGER || !resolved.user?.id || !aiProject?.id) return;
    if (aiProject.humanPmId === resolved.user.id) return;
    try {
      await prisma.aiPmProject.update({ where: { id: aiProject.id }, data: { humanPmId: resolved.user.id } });
      logger.info?.(`[AI PM] ${aiProject.id}: alerts and access now follow the project's project manager.`);
      aiProject.humanPmId = resolved.user.id;
    } catch (error) {
      logger.warn?.("[AI PM] could not update the human PM:", error?.message || error);
    }
  };

  const loadAiProject = async (aiProjectOrId) => {
    const id = typeof aiProjectOrId === "string" ? aiProjectOrId : aiProjectOrId?.id;
    if (!id) return null;
    const fresh = await prisma.aiPmProject.findUnique({ where: { id } }).catch(() => null);
    return fresh || (typeof aiProjectOrId === "object" ? aiProjectOrId : null);
  };

  /**
   * The project's own step and part names (written by the team in the SOP or by a person), for the guard:
   * their "payment" is work, not money talk. Change-request tasks are left out: they quote the client.
   */
  const trustedTermsFor = async (aiProjectId) => {
    if (!aiProjectId) return [];
    try {
      const [tasks, phases] = await Promise.all([
        typeof prisma.aiPmTask?.findMany === "function" ? prisma.aiPmTask.findMany({ where: { aiProjectId: String(aiProjectId) }, select: { title: true, isChangeRequest: true } }) : [],
        typeof prisma.aiPmPhase?.findMany === "function" ? prisma.aiPmPhase.findMany({ where: { aiProjectId: String(aiProjectId) }, select: { name: true } }) : [],
      ]);
      return [...(tasks || []).filter((task) => !task?.isChangeRequest).map((task) => task?.title), ...(phases || []).map((phase) => phase?.name)].filter(Boolean);
    } catch {
      return [];
    }
  };

  const loadProject = async (projectId) =>
    projectId ? prisma.project.findUnique({ where: { id: projectId }, select: { id: true, title: true, ownerId: true } }).catch(() => null) : null;

  /** Round 5 (P2): the chosen person of a PERSON_ALERT row → { user, source } or null. Never throws. */
  const pinnedPmPerson = async (row) => {
    if (!isPinnedPmAlert(row) || typeof prisma.user?.findUnique !== "function") return null;
    try {
      const user = await prisma.user.findUnique({ where: { id: row.toUserId }, select: ALERT_USER_SELECT });
      return user ? { user, source: PM_SOURCE.ROUTED } : null;
    } catch {
      return null;
    }
  };

  const recipientId = (aiProject, toRole, toUserId) => {
    if (toUserId) return toUserId;
    if (toRole === "FREELANCER") return aiProject.freelancerId || null;
    if (toRole === "CLIENT") return aiProject.clientId || null;
    return aiProject.humanPmId || null;
  };

  const fullText = (subject, body) => [text(subject), text(body)].filter(Boolean).join("\n");

  // ---------------------------------------------------------------- channels

  const sendChat = async ({ row, aiProject, project, user }) => {
    const conversation = await resolveProjectConversation({ prisma, aiProject, project, createdById: aiProject.humanPmId });
    if (!conversation) return { channel: CHANNEL.CHAT, ok: false, error: "no_conversation" };
    const message = await prisma.chatMessage.create({
      data: {
        conversationId: conversation.id,
        senderId: aiProject.humanPmId || null,
        senderName: AI_PM_SENDER_NAME,
        senderRole: "PROJECT_MANAGER",
        role: "user",
        content: row.body,
      },
    });
    await prisma.chatConversation.update({ where: { id: conversation.id }, data: { updatedAt: now() } }).catch(() => null);
    if (emitChat) {
      await Promise.resolve(emitChat(conversation.id, serializeChatMessage(message))).catch((error) =>
        logger.warn?.("[AI PM] Chat broadcast failed:", error?.message || error)
      );
    }
    if (notifyUser && user?.id) {
      await Promise.resolve(
        notifyUser(user.id, {
          type: "chat",
          title: "Project update",
          message: `${AI_PM_SENDER_NAME}: ${clamp(row.body, 120)}`,
          data: { projectId: aiProject.projectId, conversationId: conversation.id, aiPmOutboxId: row.id, inAppOnly: true },
        })
      ).catch(() => null);
    }
    return { channel: CHANNEL.CHAT, ok: true, id: message.id, conversationId: conversation.id };
  };

  const sendWhatsappChannel = async ({ row, aiProject, project, user }) => {
    const phone = whatsappNumber(user?.phoneNumber || user?.phone);
    if (!phone) return { channel: CHANNEL.WHATSAPP, ok: false, error: "no_phone" };
    // A plain message only reaches someone who wrote to the business number in the last 24 hours.
    // Meta accepts it anyway and reports the failure later (131047 in a status webhook), so without a
    // recent message from this person the approved template goes out directly.
    let windowOpen = true;
    if (hasOpenWindow) {
      try {
        windowOpen = Boolean(await hasOpenWindow(phone));
      } catch (error) {
        logger.warn?.("[AI PM] WhatsApp window check failed:", error?.message || error);
        windowOpen = true;
      }
    }
    let sessionError = windowOpen ? "not_configured" : "window_closed";
    let sessionCode = windowOpen ? null : WINDOW_CLOSED_CODE;
    if (sendWhatsapp && windowOpen) {
      try {
        const result = await sendWhatsapp(phone, whatsappMessageOf(row));
        if (result?.ok) return { channel: CHANNEL.WHATSAPP, ok: true, id: result.id || null, mode: "session" };
        sessionError = result?.error || "send_failed";
        sessionCode = result?.code ?? null;
      } catch (error) {
        sessionError = error?.message || "send_failed";
      }
    }
    // 131047 = 24-hour window closed; any other failure also falls back to the approved template.
    if (sendWhatsappTemplate) {
      try {
        const result = await sendWhatsappTemplate({
          to: phone,
          userName: user?.fullName || "there",
          title: clamp(row.whatsappTitle || row.subject || project?.title || "Project update", 60),
          message: templateLine(row.whatsappBody || row.body),
          link: projectPagePath(row.toRole, aiProject.projectId),
        });
        if (result?.delivered) {
          return { channel: CHANNEL.WHATSAPP, ok: true, id: result.messageId || result.id || null, mode: "template", fallbackFrom: sessionCode === WINDOW_CLOSED_CODE ? "window_closed" : sessionError };
        }
        return { channel: CHANNEL.WHATSAPP, ok: false, error: `${sessionError}; template: ${result?.reason || result?.error || "not delivered"}`, code: sessionCode };
      } catch (error) {
        return { channel: CHANNEL.WHATSAPP, ok: false, error: `${sessionError}; template: ${error?.message || "failed"}`, code: sessionCode };
      }
    }
    return { channel: CHANNEL.WHATSAPP, ok: false, error: sessionError, code: sessionCode };
  };

  const sendEmailChannel = async ({ row, project, user }) => {
    const to = text(user?.email);
    if (!to) return { channel: CHANNEL.EMAIL, ok: false, error: "no_email" };
    if (!sendEmail) return { channel: CHANNEL.EMAIL, ok: false, error: "not_configured" };
    try {
      const subject = clamp(row.subject || `Catalance: ${project?.title || "project update"}`, 150);
      const ok = await sendEmail({ to, subject, title: subject, html: bodyToHtml(row.body), text: row.body, emailKey: "ai_pm.message" }); // round 4 (E2)
      return ok ? { channel: CHANNEL.EMAIL, ok: true } : { channel: CHANNEL.EMAIL, ok: false, error: "not_sent" };
    } catch (error) {
      return { channel: CHANNEL.EMAIL, ok: false, error: error?.message || "send_failed" };
    }
  };

  /**
   * One channel (WhatsApp or email) of a PM alert: the person, else / also the team (contacts.js).
   * `skip`: target keys already reached on this channel (a retry). → [delivery]
   */
  const sendPmChannel = async ({ channel, row, aiProject, project, person: personIn, source, contacts, skip = new Set() }) => {
    // round 8 (P2): the manager's alert email (Admin → Project managers) when set, else the login email.
    const person = channel === CHANNEL.EMAIL && personIn ? await withAlertEmail(prisma, personIn) : personIn;
    const { primary, team, copyTeam } = alertTargets({ channel, person, source, contacts });
    const out = [];
    const sendTo = async (target, extra = {}) => {
      if (skip.has(target.key)) return { ok: true, skipped: true };
      const user =
        channel === CHANNEL.WHATSAPP
          ? { id: target.userId, fullName: target.team ? "team" : target.name, phoneNumber: target.address, phone: null }
          : { id: target.userId, fullName: target.name, email: target.address };
      let result;
      try {
        result = channel === CHANNEL.WHATSAPP ? await sendWhatsappChannel({ row, aiProject, project, user }) : await sendEmailChannel({ row, project, user });
      } catch (error) {
        result = { channel, ok: false, error: error?.message || "send_failed" };
      }
      const delivery = {
        ...result,
        to: target.masked,
        recipient: { userId: target.userId || null, name: target.name, source: target.source, team: target.team },
        ...extra,
      };
      out.push(delivery);
      return delivery;
    };
    if (primary) {
      const first = await sendTo(primary);
      if (copyTeam) for (const target of team) await sendTo(target, { copy: true });
      else if (!first.ok) for (const target of team) await sendTo(target, { fallback: true });
    } else if (team.length) {
      for (const target of team) await sendTo(target, { instead: channel === CHANNEL.WHATSAPP ? "no_phone" : "no_email" });
    } else {
      out.push({
        channel,
        ok: false,
        error: channel === CHANNEL.WHATSAPP ? "no_phone" : "no_email",
        recipient: person ? { userId: person.id, name: text(person.fullName) || null, source, team: false } : null,
      });
    }
    return out;
  };

  /** Keys of the targets an earlier attempt reached, per channel (so a retry never sends twice). */
  const reachedKeys = (deliveries) => {
    const map = new Map();
    for (const delivery of deliveries) {
      if (!delivery?.ok || !delivery.channel) continue;
      const key = delivery.recipient?.team ? `team:${delivery.to}` : delivery.recipient?.userId ? `user:${delivery.recipient.userId}` : null;
      if (!key) continue;
      if (!map.has(delivery.channel)) map.set(delivery.channel, new Set());
      map.get(delivery.channel).add(key);
    }
    return map;
  };

  const rowChannels = (row) => (Array.isArray(row.channels) && row.channels.length ? row.channels : DEFAULT_CHANNELS[row.toRole] || []);

  /**
   * Round 3: the PM's in-app notice, one per project. An earlier unread AI PM notice about this project
   * is deleted and its items are carried into the new one (the notification table has no in-place
   * update that also reaches the bell). Never throws.
   */
  const notifyPmInApp = async ({ user, aiProject, project, row, items = null }) => {
    const fresh = (items && items.length ? items : [row]).map((item) => ({ id: item.id || null, title: pmItemTitle(item) }));
    let earlier = [];
    if (typeof prisma.notification?.findMany === "function") {
      try {
        const unread = await prisma.notification.findMany({
          where: { userId: user.id, type: PM_NOTICE_TYPE, read: false },
          orderBy: { createdAt: "desc" },
          take: 50,
          select: { id: true, title: true, data: true },
        });
        const same = (unread || []).filter((notice) => notice?.data && typeof notice.data === "object" && notice.data.aiProjectId === aiProject.id);
        if (same.length) {
          earlier = [...same]
            .reverse()
            .flatMap((notice) => (Array.isArray(notice.data.items) ? notice.data.items : [{ id: notice.data.aiPmOutboxId || null, title: pmItemTitle({ subject: notice.title }) }]));
          await prisma.notification.deleteMany({ where: { id: { in: same.map((notice) => notice.id) } } });
        }
      } catch (error) {
        logger.warn?.("[AI PM] could not replace the earlier in-app notice:", error?.message || error);
        earlier = [];
      }
    }
    const seen = new Set();
    const merged = [];
    for (const item of [...earlier, ...fresh]) {
      const key = item?.id || item?.title;
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push({ id: item.id || null, title: clamp(text(item.title), 120) });
    }
    const single = merged.length <= 1;
    const projectTitle = text(project?.title) || "a project";
    const listed = merged.slice(-10);
    await Promise.resolve(
      notifyUser(user.id, {
        type: PM_NOTICE_TYPE,
        title: clamp(single ? row.subject || "AI project manager" : `${merged.length} things need you on ${projectTitle}`, 120),
        message: clamp(single ? row.body : listed.map((item, index) => `${index + 1}. ${item.title}`).join("\n"), 300),
        data: {
          projectId: aiProject.projectId,
          aiProjectId: aiProject.id,
          aiPmOutboxId: row.id,
          link: projectPagePath("PM", aiProject.projectId),
          items: merged.slice(-20),
          inAppOnly: true,
        },
      })
    ).catch(() => null);
  };

  /**
   * Sends one outbox row (or one grouped PM message) on its channels → { deliveries, user }. Writes
   * nothing to the outbox. `retry`: only the channels that failed are sent again; deliveries that
   * worked are kept. `items`: the outbox rows a grouped PM message stands for (for the in-app notice).
   */
  const dispatch = async (row, aiProject, { retry = false, items = null, project: preloaded = undefined } = {}) => {
    const project = preloaded === undefined ? await loadProject(aiProject.projectId) : preloaded;
    const channels = rowChannels(row);
    const previous = retry && Array.isArray(row.deliveries) ? row.deliveries.filter(Boolean) : [];
    const kept = previous.filter((delivery) => delivery.ok);
    const sendChannels = retry ? channels.filter((channel) => !kept.some((d) => d.channel === channel) || previous.some((d) => d.channel === channel && !d.ok)) : channels;
    const deliveries = [...kept];
    let user = null;
    if (row.toRole === "PM") {
      // Addressed now (WS-A): the current project manager, else the fallbacks, plus the team contacts.
      // Round 5 (P2): a PERSON_ALERT goes to the person it was addressed to (the manager of the project's
      // service first); only when that person cannot be read does it fall back to the usual order.
      const rules = await rulesNow();
      const pinned = await pinnedPmPerson(row);
      const resolved = pinned || (await resolvePmPerson({ prisma, aiProject, rules }));
      user = resolved.user;
      if (!pinned) await followProjectManager(aiProject, resolved);
      const contacts = alertContactsOf(rules);
      const skip = reachedKeys(previous);
      for (const channel of sendChannels) {
        try {
          if (channel === CHANNEL.WHATSAPP || channel === CHANNEL.EMAIL) {
            deliveries.push(...(await sendPmChannel({ channel, row, aiProject, project, person: user, source: resolved.source, contacts, skip: skip.get(channel) || new Set() })));
          } else if (channel === CHANNEL.CHAT) {
            deliveries.push(await sendChat({ row, aiProject, project, user }));
          } else {
            deliveries.push({ channel, ok: false, error: "unknown_channel" });
          }
        } catch (error) {
          deliveries.push({ channel, ok: false, error: error?.message || "send_failed" });
        }
      }
    } else {
      const userId = row.toUserId || recipientId(aiProject, row.toRole, null);
      user = userId ? await prisma.user.findUnique({ where: { id: userId }, select: USER_SELECT }).catch(() => null) : null;
      for (const channel of sendChannels) {
        let result;
        try {
          if (channel === CHANNEL.CHAT) result = await sendChat({ row, aiProject, project, user });
          else if (channel === CHANNEL.WHATSAPP) result = await sendWhatsappChannel({ row, aiProject, project, user });
          else if (channel === CHANNEL.EMAIL) result = await sendEmailChannel({ row, project, user });
          else result = { channel, ok: false, error: "unknown_channel" };
        } catch (error) {
          result = { channel, ok: false, error: error?.message || "send_failed" };
        }
        // Who it went to, masked (never the full number in the log).
        const phone = result?.channel === CHANNEL.WHATSAPP ? whatsappNumber(user?.phoneNumber || user?.phone) : "";
        if (phone) result = { ...result, to: maskPhone(phone) };
        else if (result?.channel === CHANNEL.EMAIL && user?.email) result = { ...result, to: maskEmail(user.email) };
        deliveries.push(retry ? { ...result, retry: true } : result);
      }
    }
    if (!deliveries.length) deliveries.push({ channel: null, ok: false, error: "no_channels" });

    // The human PM also gets an in-app notice, one per project (round 3).
    if (row.toRole === "PM" && notifyUser && user?.id && !retry) await notifyPmInApp({ user, aiProject, project, row, items });
    return { deliveries, user };
  };

  /** Writes the result of a send on one outbox row → the updated row. */
  const saveResult = async (row, { deliveries, user, retry = false }) => {
    const status = statusFromDeliveries(deliveries);
    const errors = deliveries.filter((d) => !d.ok).map((d) => `${d.channel || "none"}: ${d.error}`);
    const updated = await prisma.aiPmOutbox.update({
      where: { id: row.id },
      data: {
        status,
        deliveries,
        sentAt: status === OUTBOX_STATUS.FAILED ? (retry ? row.sentAt ?? null : null) : (retry && row.sentAt) || now(),
        error: errors.length ? errors.join(" | ") : null,
        // A PM alert records the person it was addressed to when it went out.
        ...(row.toRole === "PM" && user?.id && user.id !== row.toUserId ? { toUserId: user.id } : {}),
      },
    });
    if (status !== OUTBOX_STATUS.SENT) logger.warn?.(`[AI PM] Outbox ${row.id} ${status}: ${errors.join(" | ")}`);
    return updated;
  };

  const deliver = async (row, aiProject, { retry = false } = {}) => {
    if (inFlight.has(row.id)) return row;
    inFlight.add(row.id);
    try {
      return await saveResult(row, { ...(await dispatch(row, aiProject, { retry })), retry });
    } finally {
      inFlight.delete(row.id);
    }
  };

  /**
   * Round 3: several queued PM alerts of one project as ONE message (one WhatsApp, one email, one in-app
   * notice). Every row gets the same deliveries, marked with the group. One row keeps its own text.
   * → the updated rows
   */
  const deliverGroup = async (rows, aiProject) => {
    if (rows.length === 1) return [await deliver(rows[0], aiProject)];
    const ids = rows.map((row) => row.id);
    if (ids.some((id) => inFlight.has(id))) return rows;
    ids.forEach((id) => inFlight.add(id));
    try {
      const project = await loadProject(aiProject.projectId);
      const leader = rows[0];
      const message = buildPmGroupMessage(rows, project?.title);
      const channels = [...new Set(rows.flatMap((row) => rowChannels(row)))];
      const groupRow = { ...leader, ...message, channels };
      const { deliveries, user } = await dispatch(groupRow, aiProject, { items: rows, project });
      const marked = deliveries.map((delivery) => ({ ...delivery, group: { leaderId: leader.id, size: rows.length } }));
      const out = [];
      for (const row of rows) out.push(await saveResult(row, { deliveries: marked, user }));
      logger.info?.(`[AI PM] ${aiProject.id}: ${rows.length} alerts to the project manager sent as one message.`);
      return out;
    } finally {
      ids.forEach((id) => inFlight.delete(id));
    }
  };

  // One timer per project for its earliest queued PM alert. The scheduler's every-minute check is the
  // safety net (a restart loses timers); without the scheduler (AI_PM_ENABLED off, "Run now") the timer
  // is what sends them.
  const pmTimers = new Map();
  const armPmTimer = (aiProjectId, dueAt) => {
    if (typeof setTimer !== "function" || !aiProjectId || !dueAt) return;
    const due = new Date(dueAt).getTime();
    const current = pmTimers.get(aiProjectId);
    if (current && current.due <= due) return;
    if (current && typeof clearTimer === "function") clearTimer(current.handle);
    const delay = Math.max(0, due - new Date(now()).getTime()) + 1000;
    const handle = setTimer(() => {
      pmTimers.delete(aiProjectId);
      Promise.resolve(flushPmAlerts({ aiProjectId })).catch(() => null);
    }, delay);
    pmTimers.set(aiProjectId, { due, handle });
  };

  /** When a new PM alert of this project may go out (see the header). */
  const pmDueAt = async (aiProjectId, at, urgent) => {
    const gathered = new Date(at.getTime() + grouping.gatherMs);
    if (urgent || !grouping.windowMs) return gathered;
    let last = null;
    try {
      last = await prisma.aiPmOutbox.findFirst({
        where: { aiProjectId, toRole: "PM", status: { in: [OUTBOX_STATUS.SENT, OUTBOX_STATUS.PARTIAL] }, sentAt: { gte: new Date(at.getTime() - grouping.windowMs) } },
        orderBy: { sentAt: "desc" },
        select: { sentAt: true },
      });
    } catch {
      last = null;
    }
    const nextSlot = last?.sentAt ? new Date(new Date(last.sentAt).getTime() + grouping.windowMs) : null;
    return nextSlot && nextSlot.getTime() > gathered.getTime() ? nextSlot : gathered;
  };

  /**
   * Sends every queued PM alert of one AI project as one message (the guard runs again on each).
   * A paused or missing project keeps its rows queued. Adds to `summary`.
   */
  const sendPmGroup = async (aiProjectId, summary) => {
    const aiProject = await loadAiProject(aiProjectId);
    const rows = await prisma.aiPmOutbox.findMany({
      where: { aiProjectId, toRole: "PM", status: OUTBOX_STATUS.QUEUED },
      orderBy: [{ createdAt: "asc" }],
    });
    if (!rows?.length) return;
    if (blockedReason(aiProject, "PM")) {
      summary.skipped += rows.length;
      return;
    }
    const trusted = await trustedTermsFor(aiProjectId);
    const ready = [];
    for (const row of rows) {
      const check = checkOutgoing(fullText(row.subject, row.body), { ...guardOptionsFor(row.kind, "PM"), trusted });
      if (check.ok) {
        ready.push(row);
        continue;
      }
      await prisma.aiPmOutbox.update({ where: { id: row.id }, data: { status: OUTBOX_STATUS.BLOCKED, error: `Blocked by safety check: ${check.reasons.join(", ")}` } });
      summary.blocked += 1;
    }
    if (!ready.length) return;
    // Round 5 (P2): a PERSON_ALERT goes alone, to its person; the rest as one message.
    const sent = [];
    for (const row of ready.filter((item) => isPinnedPmAlert(item))) sent.push(await deliver(row, aiProject));
    const together = ready.filter((item) => !isPinnedPmAlert(item));
    if (together.length) sent.push(...(await deliverGroup(together, aiProject)));
    for (const row of sent) {
      if (row.status === OUTBOX_STATUS.SENT) summary.sent += 1;
      else if (row.status === OUTBOX_STATUS.PARTIAL) summary.partial += 1;
      else if (row.status === OUTBOX_STATUS.QUEUED) summary.skipped += 1;
      else summary.failed += 1;
    }
  };

  /** The group a PM alert went out in (its first row's id), or null. */
  const groupLeaderOf = (row) => (Array.isArray(row?.deliveries) ? row.deliveries : []).find((delivery) => delivery?.group?.leaderId)?.group.leaderId || null;

  /** The FAILED / PARTIAL rows of one sent group that still pass the guard, oldest first. */
  const failedGroupOf = async (found, leaderId, guardOptions) => {
    const rows = await prisma.aiPmOutbox.findMany({
      where: { aiProjectId: found.aiProjectId, toRole: "PM", status: { in: [OUTBOX_STATUS.FAILED, OUTBOX_STATUS.PARTIAL] } },
      orderBy: [{ createdAt: "asc" }],
    });
    return (rows || []).filter((row) => groupLeaderOf(row) === leaderId && !inFlight.has(row.id) && checkOutgoing(fullText(row.subject, row.body), guardOptions).ok);
  };

  /** Retries a group as one message: only the channels that failed, nobody twice. → the updated rows */
  const retryGroup = async (rows, aiProject, leaderId) => {
    const ids = rows.map((row) => row.id);
    ids.forEach((id) => inFlight.add(id));
    try {
      const project = await loadProject(aiProject.projectId);
      const channels = [...new Set(rows.flatMap((row) => rowChannels(row)))];
      const groupRow = { ...rows[0], ...buildPmGroupMessage(rows, project?.title), channels };
      const { deliveries, user } = await dispatch(groupRow, aiProject, { retry: true, project });
      const marked = deliveries.map((delivery) => (delivery.group ? delivery : { ...delivery, group: { leaderId, size: rows.length } }));
      const out = [];
      for (const row of rows) out.push(await saveResult(row, { deliveries: marked, user, retry: true }));
      return out;
    } finally {
      ids.forEach((id) => inFlight.delete(id));
    }
  };

  const findByDedupe = (aiProjectId, dedupeKey) => prisma.aiPmOutbox.findFirst({ where: { aiProjectId, dedupeKey } });

  // ---------------------------------------------------------------- public API

  /**
   * `urgent`: a PM alert that must not wait for the 10-minute window (money items count as urgent).
   * @returns {Promise<{ skipped?: "paused"|"takeover"|"missing", outbox?: object, status?: string, duplicate?: boolean, reasons?: string[], grouped?: boolean }>}
   */
  const enqueue = async (
    aiProjectInput,
    { kind, toRole, toUserId = null, subject = null, body, channels = null, dedupeKey = null, workHours = null, urgent = false } = {}
  ) => {
    const role = String(toRole || "").toUpperCase();
    if (!ROLES.has(role)) throw new Error(`AI PM messenger: unknown toRole "${toRole}"`);
    const aiProject = await loadAiProject(aiProjectInput);
    const skip = blockedReason(aiProject, role);
    if (skip) return { skipped: skip };
    // WS-A: a test project's client and expert never get a message (the run log says why).
    if (role !== "PM" && (await isTest(aiProject))) {
      logger.info?.(`[AI PM] ${kind} to ${role} not sent: ${aiProject.id} is a test project.`);
      return { skipped: "test_project" };
    }

    if (dedupeKey) {
      const existing = await findByDedupe(aiProject.id, dedupeKey);
      if (existing) return { outbox: existing, status: existing.status, duplicate: true };
    }

    const guardRole = role === "PM" ? "PM" : role;
    const guardOptions = { ...guardOptionsFor(kind, guardRole), trusted: await trustedTermsFor(aiProject.id) };
    const subjectCheck = subject ? checkOutgoing(subject, guardOptions) : { ok: true, reasons: [], text: null };
    const bodyCheck = checkOutgoing(body, guardOptions);
    const reasons = [...new Set([...subjectCheck.reasons, ...bodyCheck.reasons])];
    const finalChannels = Array.isArray(channels) && channels.length ? [...new Set(channels.map((c) => String(c).toUpperCase()))] : [...DEFAULT_CHANNELS[role]];
    const at = now();

    let status;
    let scheduledFor = null;
    if (reasons.length) status = OUTBOX_STATUS.BLOCKED;
    // Fixed admin texts (FIXED_TEXT_KINDS) go out even when client messages wait for a person's check.
    else if (role === "CLIENT" && aiProject.clientMessageMode === MESSAGE_MODE.DRAFT && !FIXED_TEXT_KINDS.has(String(kind || ""))) status = OUTBOX_STATUS.DRAFT;
    // Round 5 (P3): the invite to an offered expert is a fixed text to someone not on the project yet.
    else if (role === "FREELANCER" && aiProject.freelancerMessageMode === MESSAGE_MODE.DRAFT && String(kind || "") !== "EXPERT_OFFER") status = OUTBOX_STATUS.DRAFT;
    else if (role !== "PM" && !isWorkingHours(at, workHours)) {
      status = OUTBOX_STATUS.QUEUED;
      scheduledFor = nextOpening(at, workHours);
    } else if (role === "PM" && grouping && !isPinnedPmAlert({ kind, toRole: role, toUserId })) {
      // Round 3: waits a moment for the rest of the run, and for the project's 10-minute window.
      status = OUTBOX_STATUS.QUEUED;
      scheduledFor = await pmDueAt(aiProject.id, at, isUrgentPmAlert({ kind, subject, body, urgent }));
    } else {
      status = OUTBOX_STATUS.QUEUED;
      scheduledFor = at;
    }

    const data = {
      aiProjectId: aiProject.id,
      kind,
      toRole: role,
      toUserId: recipientId(aiProject, role, toUserId),
      channels: finalChannels,
      subject: reasons.length ? text(subject) || null : subjectCheck.text || null,
      body: reasons.length ? text(body) : bodyCheck.text,
      status,
      scheduledFor,
      dedupeKey: dedupeKey || null,
      error: reasons.length ? `Blocked by safety check: ${reasons.join(", ")}` : null,
    };

    let row;
    try {
      row = await prisma.aiPmOutbox.create({ data });
    } catch (error) {
      if (dedupeKey && isUniqueViolation(error)) {
        const existing = await findByDedupe(aiProject.id, dedupeKey);
        return { outbox: existing, status: existing?.status, duplicate: true };
      }
      throw error;
    }

    if (status === OUTBOX_STATUS.BLOCKED) {
      logger.warn?.(`[AI PM] Message ${row.id} (${kind} to ${role}) blocked: ${reasons.join(", ")}`);
      return { outbox: row, status, reasons };
    }
    const grouped = role === "PM" && Boolean(grouping) && !isPinnedPmAlert(row); // round 5 (P2): a PERSON_ALERT goes alone
    if (status === OUTBOX_STATUS.DRAFT || (scheduledFor && scheduledFor.getTime() > at.getTime())) {
      if (grouped) armPmTimer(aiProject.id, scheduledFor);
      return { outbox: row, status, ...(grouped ? { grouped } : {}) };
    }

    if (grouped) {
      // Due at once (no wait set): any other queued PM alert of the project goes with it.
      await sendPmGroup(aiProject.id, { sent: 0, partial: 0, failed: 0, skipped: 0, blocked: 0 });
      const fresh = (await prisma.aiPmOutbox.findUnique({ where: { id: row.id } }).catch(() => null)) || row;
      return { outbox: fresh, status: fresh.status, grouped };
    }
    const sent = await deliver(row, aiProject);
    return { outbox: sent, status: sent.status };
  };

  /** A human approves a draft (optionally edited). Guard runs again; then it is sent now. */
  const sendDraft = async (outboxId, { userId = null, body = undefined } = {}) => {
    const row = await prisma.aiPmOutbox.findUnique({ where: { id: outboxId } });
    if (!row) return { ok: false, error: "not_found" };
    if (row.status !== OUTBOX_STATUS.DRAFT) return { ok: false, error: "not_draft", status: row.status };
    const aiProject = await loadAiProject(row.aiProjectId);
    // Pause stops every message. A takeover does not stop a human pressing send on a draft.
    if (!aiProject) return { ok: false, error: "missing" };
    if (aiProject.status === PROJECT_STATUS.PAUSED || aiProject.status === PROJECT_STATUS.STOPPED) return { ok: false, skipped: "paused" };
    if (row.toRole !== "PM" && (await isTest(aiProject))) return { ok: false, error: "test_project" };

    const newBody = body === undefined || body === null ? row.body : String(body);
    const guardOptions = { ...guardOptionsFor(row.kind, row.toRole), trusted: await trustedTermsFor(row.aiProjectId) };
    const check = checkOutgoing(fullText(row.subject, newBody), guardOptions);
    if (!check.ok) return { ok: false, error: "blocked", reasons: check.reasons };
    const bodyText = row.toRole === "PM" ? newBody.trim() : checkOutgoing(newBody, guardOptions).text;

    const claimed = await prisma.aiPmOutbox.updateMany({
      where: { id: row.id, status: OUTBOX_STATUS.DRAFT },
      data: { status: OUTBOX_STATUS.QUEUED, body: bodyText, approvedById: userId || null, scheduledFor: now() },
    });
    if (!claimed?.count) return { ok: false, error: "not_draft" };
    const sent = await deliver({ ...row, body: bodyText, status: OUTBOX_STATUS.QUEUED, approvedById: userId || null }, aiProject);
    return { ok: sent.status !== OUTBOX_STATUS.FAILED, outbox: sent, status: sent.status };
  };

  const discard = async (outboxId, { userId = null } = {}) => {
    const row = await prisma.aiPmOutbox.findUnique({ where: { id: outboxId } });
    if (!row) return { ok: false, error: "not_found" };
    if (![OUTBOX_STATUS.DRAFT, OUTBOX_STATUS.QUEUED, OUTBOX_STATUS.BLOCKED].includes(row.status)) return { ok: false, error: "already_final", status: row.status };
    const updated = await prisma.aiPmOutbox.update({
      where: { id: row.id },
      data: { status: OUTBOX_STATUS.DISCARDED, approvedById: userId || null },
    });
    return { ok: true, outbox: updated };
  };

  /**
   * Sends QUEUED rows whose time has come. Rows of paused projects stay QUEUED; so do client and expert
   * rows of taken-over projects. Due PM alerts go out grouped per project (round 3).
   */
  const flushDue = async ({ limit = 100, workHours = null } = {}) => {
    const at = now();
    const rows = await prisma.aiPmOutbox.findMany({
      where: { status: OUTBOX_STATUS.QUEUED, OR: [{ scheduledFor: null }, { scheduledFor: { lte: at } }] },
      orderBy: [{ scheduledFor: "asc" }, { createdAt: "asc" }],
      take: limit,
    });
    const summary = { checked: rows.length, sent: 0, partial: 0, failed: 0, skipped: 0, blocked: 0 };
    const pmGroups = new Set();
    for (const row of rows) {
      if (grouping && row.toRole === "PM") {
        pmGroups.add(row.aiProjectId);
        continue;
      }
      try {
        // Fresh read per row: projects never share state, and a pause may have happened mid-flush.
        const aiProject = await loadAiProject(row.aiProjectId);
        if (blockedReason(aiProject, row.toRole)) {
          summary.skipped += 1;
          continue;
        }
        if (row.toRole !== "PM" && !isWorkingHours(at, workHours)) {
          summary.skipped += 1;
          continue;
        }
        // WS-A: queued messages of a project marked as a test after they were queued stay unsent.
        if (row.toRole !== "PM" && (await isTest(aiProject))) {
          summary.skipped += 1;
          continue;
        }
        const check = checkOutgoing(fullText(row.subject, row.body), { ...guardOptionsFor(row.kind, row.toRole), trusted: await trustedTermsFor(row.aiProjectId) });
        if (!check.ok) {
          await prisma.aiPmOutbox.update({ where: { id: row.id }, data: { status: OUTBOX_STATUS.BLOCKED, error: `Blocked by safety check: ${check.reasons.join(", ")}` } });
          summary.blocked += 1;
          continue;
        }
        const sent = await deliver(row, aiProject);
        if (sent.status === OUTBOX_STATUS.SENT) summary.sent += 1;
        else if (sent.status === OUTBOX_STATUS.PARTIAL) summary.partial += 1;
        else summary.failed += 1;
      } catch (error) {
        summary.failed += 1;
        logger.error?.(`[AI PM] Flushing outbox ${row.id} failed:`, error?.message || error);
      }
    }
    for (const aiProjectId of pmGroups) {
      try {
        await sendPmGroup(aiProjectId, summary);
      } catch (error) {
        summary.failed += 1;
        logger.error?.(`[AI PM] Flushing the alerts of ${aiProjectId} failed:`, error?.message || error);
      }
    }
    return summary;
  };

  /**
   * Round 3: sends the PM alerts whose time has come, one message per project with every queued item
   * (the scheduler calls it every minute; `aiProjectId` limits it to one project). Never throws.
   * → { projects, sent, partial, failed, skipped, blocked }
   */
  const flushPmAlerts = async ({ aiProjectId = null, limit = 200 } = {}) => {
    const summary = { projects: 0, sent: 0, partial: 0, failed: 0, skipped: 0, blocked: 0 };
    let due = [];
    try {
      due = await prisma.aiPmOutbox.findMany({
        where: { status: OUTBOX_STATUS.QUEUED, toRole: "PM", ...(aiProjectId ? { aiProjectId } : {}), OR: [{ scheduledFor: null }, { scheduledFor: { lte: now() } }] },
        orderBy: [{ scheduledFor: "asc" }, { createdAt: "asc" }],
        take: limit,
        select: { aiProjectId: true },
      });
    } catch (error) {
      logger.error?.("[AI PM] could not read the queued alerts:", error?.message || error);
      return summary;
    }
    for (const id of [...new Set((due || []).map((row) => row.aiProjectId).filter(Boolean))]) {
      summary.projects += 1;
      try {
        await sendPmGroup(id, summary);
      } catch (error) {
        summary.failed += 1;
        logger.error?.(`[AI PM] Sending the alerts of ${id} failed:`, error?.message || error);
      }
    }
    return summary;
  };

  /**
   * Self-test for an admin or project manager: one message to `user` by WhatsApp and by email through
   * the same channel code as real messages (24-hour window check, template fallback, 91 in front).
   * No outbox row, no project, no working-hours wait. Returns { deliveries: [{ channel, ok, mode?,
   * fallbackFrom?, error? }] }. Never throws.
   */
  const sendTest = async ({ user, subject = "Catalance AI project manager: test message", body = null } = {}) => {
    const row = {
      toRole: "PM",
      subject,
      body:
        text(body) ||
        `Hi ${text(user?.fullName).split(/\s+/)[0] || "there"}, this is a test from the Catalance AI project manager. If you can read this, messages reach you here.`,
    };
    const aiProject = { id: null, projectId: null };
    const deliveries = [];
    for (const channel of [CHANNEL.WHATSAPP, CHANNEL.EMAIL]) {
      try {
        deliveries.push(
          channel === CHANNEL.WHATSAPP
            ? await sendWhatsappChannel({ row, aiProject, project: null, user })
            : await sendEmailChannel({ row, project: null, user })
        );
      } catch (error) {
        deliveries.push({ channel, ok: false, error: error?.message || "send_failed" });
      }
    }
    return { deliveries };
  };

  /**
   * WS-A: sends a FAILED or PARTIAL message again (any role), now. PM alerts are addressed again (the
   * project manager may have changed or got a phone number); only the channels that failed are sent, so
   * nobody gets a copy twice. The guard runs again.
   * → { ok, outbox?, status?, error?: "not_found"|"not_failed"|"missing"|"test_project"|"blocked"|"busy", skipped?, reasons? }
   */
  const retry = async (outboxId, { userId = null, body = undefined } = {}) => {
    const found = await prisma.aiPmOutbox.findUnique({ where: { id: outboxId } });
    if (!found) return { ok: false, error: "not_found" };
    if (![OUTBOX_STATUS.FAILED, OUTBOX_STATUS.PARTIAL].includes(found.status)) return { ok: false, error: "not_failed", status: found.status };
    if (inFlight.has(found.id)) return { ok: false, error: "busy" };
    const aiProject = await loadAiProject(found.aiProjectId);
    if (!aiProject) return { ok: false, error: "missing" };
    if (aiProject.status === PROJECT_STATUS.PAUSED || aiProject.status === PROJECT_STATUS.STOPPED) return { ok: false, skipped: "paused" };
    if (found.toRole !== "PM" && (await isTest(aiProject))) return { ok: false, error: "test_project" };
    // An edited text is only taken while nothing went out yet (FAILED), so nobody gets two versions.
    const edited = body !== undefined && body !== null && String(body).trim() && found.status === OUTBOX_STATUS.FAILED ? String(body) : null;
    const guardOptions = { ...guardOptionsFor(found.kind, found.toRole), trusted: await trustedTermsFor(found.aiProjectId) };
    const check = checkOutgoing(fullText(found.subject, edited ?? found.body), guardOptions);
    if (!check.ok) return { ok: false, error: "blocked", reasons: check.reasons };
    let row = found;
    if (edited !== null) {
      const bodyText = found.toRole === "PM" ? edited.trim() : checkOutgoing(edited, guardOptions).text;
      row = await prisma.aiPmOutbox.update({ where: { id: found.id }, data: { body: bodyText, approvedById: userId || found.approvedById || null } });
    }
    // Round 3: a PM alert that went out in a group is retried with the rest of its group, as one message.
    const leaderId = edited === null && found.toRole === "PM" ? groupLeaderOf(found) : null;
    const group = leaderId ? await failedGroupOf(found, leaderId, guardOptions) : [];
    const sent = group.length > 1 ? (await retryGroup(group, aiProject, leaderId)).find((entry) => entry.id === row.id) || row : await deliver(row, aiProject, { retry: true });
    if (sent === row) return { ok: false, error: "busy" };
    logger.info?.(`[AI PM] Outbox ${row.id} retried${userId ? " by a person" : ""}: ${row.status} -> ${sent.status}`);
    return { ok: sent.status !== OUTBOX_STATUS.FAILED, outbox: sent, status: sent.status, previousStatus: row.status };
  };

  /**
   * WS-A: "Send test alert" (AI PM Control → Rules → Alert contacts): one test alert, through the same
   * delivery code as real alerts, to the default project manager and every team number and email of
   * `rules` (the draft's when given, else the live Rules). No outbox row, no project.
   * → { deliveries: [{ channel, ok, to, recipient, mode?, error? }], person: { id, name } | null }
   */
  const sendAlertTest = async ({ rules = null } = {}) => {
    const effective = rules || (await rulesNow());
    const contacts = alertContactsOf(effective);
    let person = null;
    if (contacts.defaultPmId) {
      person = await prisma.user.findUnique({ where: { id: contacts.defaultPmId }, select: ALERT_USER_SELECT }).catch(() => null);
    }
    const row = {
      toRole: "PM",
      subject: "Catalance AI project manager: test alert",
      body: "This is a test alert from the Catalance AI project manager. Alerts about projects reach you here.",
    };
    const aiProject = { id: null, projectId: null };
    const deliveries = [];
    for (const channel of [CHANNEL.WHATSAPP, CHANNEL.EMAIL]) {
      try {
        deliveries.push(
          ...(await sendPmChannel({ channel, row, aiProject, project: null, person, source: PM_SOURCE.DEFAULT_PM, contacts: { ...contacts, copyTeam: true } }))
        );
      } catch (error) {
        deliveries.push({ channel, ok: false, error: error?.message || "send_failed" });
      }
    }
    return { deliveries, person: person ? { id: person.id, name: text(person.fullName) || null } : null };
  };

  return { enqueue, sendDraft, discard, flushDue, flushPmAlerts, sendTest, retry, sendAlertTest };
};

export const __testables = { statusFromDeliveries, templateLine, escapeHtml, blockedReason, guardOptionsFor };
