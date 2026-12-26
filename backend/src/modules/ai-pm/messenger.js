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

import { AI_PM_SENDER_NAME, CHANNEL, MESSAGE_MODE, OUTBOX_STATUS, PROJECT_STATUS } from "./constants.js";
import { isWorkingHours, nextOpening } from "./clock.js";
import { checkOutgoing } from "./guard.js";
import { buildText, clamp } from "../whatsapp-agent/whatsapp-payloads.js";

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
} = {}) => {
  const inFlight = new Set();

  const loadAiProject = async (aiProjectOrId) => {
    const id = typeof aiProjectOrId === "string" ? aiProjectOrId : aiProjectOrId?.id;
    if (!id) return null;
    const fresh = await prisma.aiPmProject.findUnique({ where: { id } }).catch(() => null);
    return fresh || (typeof aiProjectOrId === "object" ? aiProjectOrId : null);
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

  const deliver = async (row, aiProject) => {
    if (inFlight.has(row.id)) return row;
    inFlight.add(row.id);
    try {
      const project = await loadProject(aiProject.projectId);
      const userId = row.toUserId || recipientId(aiProject, row.toRole, null);
      const user = userId ? await prisma.user.findUnique({ where: { id: userId }, select: USER_SELECT }).catch(() => null) : null;
      const channels = Array.isArray(row.channels) && row.channels.length ? row.channels : DEFAULT_CHANNELS[row.toRole] || [];
      const deliveries = [];
      for (const channel of channels) {
        let result;
        try {
          if (channel === CHANNEL.CHAT) result = await sendChat({ row, aiProject, project, user });
          else if (channel === CHANNEL.WHATSAPP) result = await sendWhatsappChannel({ row, aiProject, project, user });
          else if (channel === CHANNEL.EMAIL) result = await sendEmailChannel({ row, project, user });
          else result = { channel, ok: false, error: "unknown_channel" };
        } catch (error) {
          result = { channel, ok: false, error: error?.message || "send_failed" };
        }
        deliveries.push(result);
      }
      if (!deliveries.length) deliveries.push({ channel: null, ok: false, error: "no_channels" });

      // The human PM also gets an in-app notification for escalations and other PM messages.
      if (row.toRole === "PM" && notifyUser && user?.id) {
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
          sentAt: status === OUTBOX_STATUS.FAILED ? null : now(),
          error: errors.length ? errors.join(" | ") : null,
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

    if (dedupeKey) {
      const existing = await findByDedupe(aiProject.id, dedupeKey);
      if (existing) return { outbox: existing, status: existing.status, duplicate: true };
    }

    const guardRole = role === "PM" ? "PM" : role;
    const subjectCheck = subject ? checkOutgoing(subject, { role: guardRole }) : { ok: true, reasons: [], text: null };
    const bodyCheck = checkOutgoing(body, { role: guardRole });
    const reasons = [...new Set([...subjectCheck.reasons, ...bodyCheck.reasons])];
    const finalChannels = Array.isArray(channels) && channels.length ? [...new Set(channels.map((c) => String(c).toUpperCase()))] : [...DEFAULT_CHANNELS[role]];
    const at = now();

    let status;
    let scheduledFor = null;
    if (reasons.length) status = OUTBOX_STATUS.BLOCKED;
    else if (role === "CLIENT" && aiProject.clientMessageMode === MESSAGE_MODE.DRAFT) status = OUTBOX_STATUS.DRAFT;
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

    const newBody = body === undefined || body === null ? row.body : String(body);
    const check = checkOutgoing(fullText(row.subject, newBody), { role: row.toRole });
    if (!check.ok) return { ok: false, error: "blocked", reasons: check.reasons };
    const bodyText = row.toRole === "PM" ? newBody.trim() : checkOutgoing(newBody, { role: row.toRole }).text;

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
        const check = checkOutgoing(fullText(row.subject, row.body), { role: row.toRole });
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

  return { enqueue, sendDraft, discard, flushDue, sendTest };
};

export const __testables = { statusFromDeliveries, templateLine, escapeHtml, blockedReason };
