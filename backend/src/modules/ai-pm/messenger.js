// Queues, drafts, sends and logs every AI PM message through AiPmOutbox. See CONTRACTS.md "C".
//
// enqueue decides the status of a new message:
//   project PAUSED / STOPPED                 -> nothing created ({ skipped: "paused" })
//   takeoverById set                         -> nothing created ({ skipped: "takeover" })
//   guard refuses it                         -> BLOCKED (logged, never sent)
//   client/freelancer message in DRAFT mode  -> DRAFT (a human presses send)
//   client/freelancer outside working hours  -> QUEUED with scheduledFor = next opening
//   otherwise                                -> sent now: SENT (all channels ok) / PARTIAL / FAILED
// PM escalations go now (no working hours, no draft mode) but still pass the guard.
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

import { AI_PM_SENDER_NAME, CHANNEL, MESSAGE_MODE, OUTBOX_STATUS, PROJECT_STATUS } from "./constants.js";
import { isWorkingHours, nextOpening } from "./clock.js";
import { checkOutgoing } from "./guard.js";
import { buildText, clamp } from "../whatsapp-agent/whatsapp-payloads.js";
import { ALERT_USER_SELECT, PM_SOURCE, alertContactsOf, alertTargets, maskEmail, maskPhone, resolvePmPerson } from "./contacts.js";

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
]);
export const MONEY_OK_KINDS = new Set(["HOLDING", "PAYMENT_REQUEST", "PAYMENT_REMINDER", "HANDOVER", "PM_REPLY"]);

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

/** One line for the WhatsApp template parameter (Meta refuses new lines and long space runs there). */
const templateLine = (body, max = 480) => clamp(String(body ?? "").replace(/\s*\n+\s*/g, " · ").replace(/\s{2,}/g, " "), max);

const isUniqueViolation = (error) => error?.code === "P2002" || /unique constraint/i.test(String(error?.message || ""));

const statusFromDeliveries = (deliveries) => {
  const ok = deliveries.filter((d) => d.ok).length;
  if (deliveries.length && ok === deliveries.length) return OUTBOX_STATUS.SENT;
  if (ok > 0) return OUTBOX_STATUS.PARTIAL;
  return OUTBOX_STATUS.FAILED;
};

const blockedReason = (aiProject) => {
  if (!aiProject) return "missing";
  if (aiProject.status === PROJECT_STATUS.PAUSED || aiProject.status === PROJECT_STATUS.STOPPED) return "paused";
  if (aiProject.takeoverById) return "takeover";
  return null;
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
} = {}) => {
  const inFlight = new Set();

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
        const result = await sendWhatsapp(phone, buildText(row.body));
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
          title: clamp(row.subject || project?.title || "Project update", 60),
          message: templateLine(row.body),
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
      const ok = await sendEmail({ to, subject, title: subject, html: bodyToHtml(row.body), text: row.body });
      return ok ? { channel: CHANNEL.EMAIL, ok: true } : { channel: CHANNEL.EMAIL, ok: false, error: "not_sent" };
    } catch (error) {
      return { channel: CHANNEL.EMAIL, ok: false, error: error?.message || "send_failed" };
    }
  };

  /**
   * One channel (WhatsApp or email) of a PM alert: the person, else / also the team (contacts.js).
   * `skip`: target keys already reached on this channel (a retry). → [delivery]
   */
  const sendPmChannel = async ({ channel, row, aiProject, project, person, source, contacts, skip = new Set() }) => {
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

  // `retry`: only the channels that failed are sent again; deliveries that worked are kept.
  const deliver = async (row, aiProject, { retry = false } = {}) => {
    if (inFlight.has(row.id)) return row;
    inFlight.add(row.id);
    try {
      const project = await loadProject(aiProject.projectId);
      const channels = rowChannels(row);
      const previous = retry && Array.isArray(row.deliveries) ? row.deliveries.filter(Boolean) : [];
      const kept = previous.filter((delivery) => delivery.ok);
      const sendChannels = retry ? channels.filter((channel) => !kept.some((d) => d.channel === channel) || previous.some((d) => d.channel === channel && !d.ok)) : channels;
      const deliveries = [...kept];
      let user = null;
      if (row.toRole === "PM") {
        // Addressed now (WS-A): the current project manager, else the fallbacks, plus the team contacts.
        const rules = await rulesNow();
        const resolved = await resolvePmPerson({ prisma, aiProject, rules });
        user = resolved.user;
        await followProjectManager(aiProject, resolved);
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

      // The human PM also gets an in-app notification for escalations and other PM messages.
      if (row.toRole === "PM" && notifyUser && user?.id && !retry) {
        await Promise.resolve(
          notifyUser(user.id, {
            type: "ai_pm",
            title: clamp(row.subject || "AI project manager", 120),
            message: clamp(row.body, 300),
            data: { projectId: aiProject.projectId, aiProjectId: aiProject.id, aiPmOutboxId: row.id, link: projectPagePath("PM", aiProject.projectId), inAppOnly: true },
          })
        ).catch(() => null);
      }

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
    } finally {
      inFlight.delete(row.id);
    }
  };

  const findByDedupe = (aiProjectId, dedupeKey) => prisma.aiPmOutbox.findFirst({ where: { aiProjectId, dedupeKey } });

  // ---------------------------------------------------------------- public API

  /**
   * @returns {Promise<{ skipped?: "paused"|"takeover"|"missing", outbox?: object, status?: string, duplicate?: boolean, reasons?: string[] }>}
   */
  const enqueue = async (
    aiProjectInput,
    { kind, toRole, toUserId = null, subject = null, body, channels = null, dedupeKey = null, workHours = null } = {}
  ) => {
    const role = String(toRole || "").toUpperCase();
    if (!ROLES.has(role)) throw new Error(`AI PM messenger: unknown toRole "${toRole}"`);
    const aiProject = await loadAiProject(aiProjectInput);
    const skip = blockedReason(aiProject);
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
    else if (role === "FREELANCER" && aiProject.freelancerMessageMode === MESSAGE_MODE.DRAFT) status = OUTBOX_STATUS.DRAFT;
    else if (role !== "PM" && !isWorkingHours(at, workHours)) {
      status = OUTBOX_STATUS.QUEUED;
      scheduledFor = nextOpening(at, workHours);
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
    if (status === OUTBOX_STATUS.DRAFT || (scheduledFor && scheduledFor.getTime() > at.getTime())) return { outbox: row, status };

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

  /** Sends QUEUED rows whose time has come. Rows of paused / taken-over projects stay QUEUED. */
  const flushDue = async ({ limit = 100, workHours = null } = {}) => {
    const at = now();
    const rows = await prisma.aiPmOutbox.findMany({
      where: { status: OUTBOX_STATUS.QUEUED, OR: [{ scheduledFor: null }, { scheduledFor: { lte: at } }] },
      orderBy: [{ scheduledFor: "asc" }, { createdAt: "asc" }],
      take: limit,
    });
    const summary = { checked: rows.length, sent: 0, partial: 0, failed: 0, skipped: 0, blocked: 0 };
    for (const row of rows) {
      try {
        // Fresh read per row: projects never share state, and a pause may have happened mid-flush.
        const aiProject = await loadAiProject(row.aiProjectId);
        if (blockedReason(aiProject)) {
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
    const sent = await deliver(row, aiProject, { retry: true });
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

  return { enqueue, sendDraft, discard, flushDue, sendTest, retry, sendAlertTest };
};

export const __testables = { statusFromDeliveries, templateLine, escapeHtml, blockedReason, guardOptionsFor };
