// Inbound WhatsApp replies from a project's freelancer or client. See CONTRACTS.md "C".
//
// The WhatsApp agent calls claimInbound BEFORE its normal handling (only when AI_PM_ENABLED=true).
// A message is claimed when the sender is the freelancer or client of an ACTIVE AiPmProject AND either
// the AI PM sent them a DAILY_TASKS / REMINDER / ASK_LINK / APPROVAL_REQUEST on WhatsApp in the last
// 18 hours, or the tapped button id starts with "aipm_".
// Taken over by a person (takeoverById, also while paused): every message the person TYPES is claimed, so
// it lands in the project chat for the manager and never reaches the Sales Bot. No automatic reply is
// sent (a person answers) and the manager who took over is told. Taps on other bots' buttons pass on.
// Claimed text is saved into that project's chat as a ChatMessage from the sender, prefixed
// "[via WhatsApp] ", so the chat reader stays the single source of what people said.
// With 2+ matching projects the most recent outbound one wins; when that is still unclear the person
// gets up to 3 "aipm_pick:<aiProjectId>" buttons and the text waits (30 min) for their pick.
//
// claimInbound never throws: on any error it returns { claimed: false } so the agent carries on as today.
//
// round 8 (B1), senior's 2 Jan list 2.2: createLiveProjectDesk is for a number whose user owns a LIVE project
// or is the hired expert on one (paid or in progress; never a DRAFT / OPEN proposal nobody paid for; an AI PM
// project counts while the AI PM is active, paused or taken over). The agent (agent.js claimForLiveProject)
// checks it before any sales reply:
//   find({ userId })                        → [entry] newest first (role CLIENT | FREELANCER, manager, AI PM state)
//   post({ project, userId, senderName, text }) → { chatMessageId, conversationId }: "[via WhatsApp] ..." in
//                                              the project chat, like claimInbound
//   alertManager({ project, fromName, text, kind, inChat }) → { ok, to }: an email to the project's manager
//     (Project.managerId, else the AI PM's person, else an admin: contacts.js resolvePmPerson), Admin → Emails
//     key "pm.whatsapp_message" (repeats about the same project are merged by the email gate).
// It never throws: find returns [] and the others { ok: false } on any error.

import { OUTBOX_KIND, OUTBOX_STATUS, PROJECT_STATUS, CHANNEL } from "./constants.js";
import { bodyToHtml, projectPagePath, resolveProjectConversation, serializeChatMessage } from "./messenger.js";
import { emailOf, maskEmail, resolvePmPerson } from "./contacts.js"; // round 8 (B1)
import { resolveAlertEmail } from "../../lib/alert-email.js"; // round 8 (P2): team alert emails
import { detectLanguage } from "./composer.js";
import { clamp, LIMITS } from "../whatsapp-agent/whatsapp-payloads.js";

export const AIPM_BUTTON_PREFIX = "aipm_";
export const AIPM_PICK_PREFIX = "aipm_pick:";
export const VIA_WHATSAPP_PREFIX = "[via WhatsApp] ";

const RECENT_HOURS = 18;
const PENDING_TTL_MS = 30 * 60 * 1000;
// Two projects whose last task message went out this close together are "still ambiguous".
const AMBIGUOUS_GAP_MS = 30 * 60 * 1000;
const CLAIMING_KINDS = [
  OUTBOX_KIND.DAILY_TASKS,
  OUTBOX_KIND.REMINDER,
  OUTBOX_KIND.ASK_LINK,
  OUTBOX_KIND.APPROVAL_REQUEST,
  // WS-B1: a reply to a holding reply, a change confirmation or a change sent to the expert belongs to the project.
  OUTBOX_KIND.HOLDING,
  OUTBOX_KIND.CHANGE_CONFIRM,
  OUTBOX_KIND.CHANGE_TASK,
  // Every other message the AI PM sends to a client or an expert on WhatsApp: a reply to it belongs to the project.
  OUTBOX_KIND.EXPERT_NOTICE, // WS-E
  OUTBOX_KIND.DELAY_NOTICE, // WS-C
  OUTBOX_KIND.PM_REPLY, // WS-C
  OUTBOX_KIND.INPUT_REQUEST, // WS-B2
  OUTBOX_KIND.INPUT_CHASE, // WS-B2
  OUTBOX_KIND.PAYMENT_REQUEST, // WS-D
  OUTBOX_KIND.PAYMENT_REMINDER, // WS-D
  OUTBOX_KIND.HANDOVER, // WS-D
  OUTBOX_KIND.THANKS, // WS-D
  OUTBOX_KIND.MONEY_ANSWER, // round 5 (P5)
  OUTBOX_KIND.EXTRA_WORK, // round 5 (P5): the client's YES to a quote comes back here
  OUTBOX_KIND.EXPERT_OFFER, // round 5 (P3): other replies to the offer of a new expert land in the project chat
].filter(Boolean); // kinds another workstream has not added yet are left out
const USER_SELECT = { id: true, fullName: true, phoneNumber: true, phone: true };

const digits = (value) => String(value ?? "").replace(/\D/g, "");
const clean = (value) => String(value ?? "").trim();
const timeOf = (value) => (value ? new Date(value).getTime() : 0);

const REPLIES = {
  en: {
    noted: (title) => `Got it, I've noted your update for ${title}.`,
    pick: "Which project is this update for?",
    gone: "That project is not taking updates here right now. Please write in the project chat on Catalance.",
    empty: (title) => `Please type your update for ${title} here.`,
  },
  hinglish: {
    noted: (title) => `Theek hai, ${title} ke liye aapka update note kar liya.`,
    pick: "Ye update kis project ke liye hai?",
    gone: "Is project ke updates abhi yahan nahi le rahe. Please Catalance par project chat mein likhein.",
    empty: (title) => `Please ${title} ke liye apna update yahan type karein.`,
  },
  hi: {
    noted: (title) => `ठीक है, ${title} के लिए आपका अपडेट नोट कर लिया।`,
    pick: "यह अपडेट किस प्रोजेक्ट के लिए है?",
    gone: "इस प्रोजेक्ट के अपडेट अभी यहाँ नहीं ले रहे। कृपया Catalance पर प्रोजेक्ट चैट में लिखें।",
    empty: (title) => `कृपया ${title} के लिए अपना अपडेट यहाँ लिखें।`,
  },
};

const sentOnWhatsapp = (row) => {
  const deliveries = Array.isArray(row?.deliveries) ? row.deliveries : [];
  if (!deliveries.length) return Array.isArray(row?.channels) && row.channels.includes(CHANNEL.WHATSAPP);
  return deliveries.some((d) => d && d.channel === CHANNEL.WHATSAPP && d.ok);
};

const mentionsTitle = (text, title) => {
  const haystack = clean(text).toLowerCase();
  const needle = clean(title).toLowerCase();
  return Boolean(haystack && needle && needle.length >= 3 && haystack.includes(needle));
};

export const createWhatsappBridge = ({ prisma, now = () => new Date(), logger = console, emitChat = null, notifyStaff = null } = {}) => {
  // phone -> { text, at, aiProjectIds }: text waiting for the person to pick a project.
  const pending = new Map();

  const prunePending = () => {
    const cutoff = now().getTime() - PENDING_TTL_MS;
    for (const [key, value] of pending) if (value.at < cutoff) pending.delete(key);
  };

  const findUser = async ({ phone, userId }) => {
    if (userId) {
      const user = await prisma.user.findUnique({ where: { id: userId }, select: USER_SELECT });
      if (user) return user;
    }
    const last10 = phone.slice(-10);
    if (last10.length < 10) return null;
    const exact = await prisma.user.findFirst({
      where: { OR: [{ phoneNumber: { endsWith: last10 } }, { phone: { endsWith: last10 } }] },
      select: USER_SELECT,
    });
    if (exact) return exact;
    // Numbers saved with spaces or dashes ("+91 98765 43210"): narrow by the last 4 digits, compare digits.
    const last4 = last10.slice(-4);
    const loose = await prisma.user.findMany({
      where: { OR: [{ phoneNumber: { endsWith: last4 } }, { phone: { endsWith: last4 } }] },
      select: USER_SELECT,
      take: 50,
    });
    return (loose || []).find((u) => digits(u.phoneNumber).endsWith(last10) || digits(u.phone).endsWith(last10)) || null;
  };

  const loadTitles = async (aiProjects) => {
    const ids = aiProjects.map((p) => p.projectId).filter(Boolean);
    const rows = ids.length
      ? await prisma.project.findMany({ where: { id: { in: ids } }, select: { id: true, title: true, ownerId: true } })
      : [];
    const byId = new Map(rows.map((row) => [row.id, row]));
    return aiProjects.map((ai) => ({ ai, project: byId.get(ai.projectId) || { id: ai.projectId, title: "your project", ownerId: ai.clientId } }));
  };

  /** Pending text for a pick button: memory first, then the last inbound WhatsApp text from this phone. */
  const pendingText = async (phone, pickTitle) => {
    prunePending();
    const saved = pending.get(phone);
    if (saved?.text) {
      pending.delete(phone);
      return saved.text;
    }
    if (!prisma.whatsAppMessage?.findMany) return "";
    const since = new Date(now().getTime() - PENDING_TTL_MS);
    const rows = await prisma.whatsAppMessage
      .findMany({ where: { fromPhone: phone, direction: "INBOUND", createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 5 })
      .catch(() => []);
    const match = (rows || []).find((row) => clean(row.body) && clean(row.body) !== clean(pickTitle) && !/^aipm_/i.test(clean(row.body)) && row.messageType !== "interactive" && row.messageType !== "button");
    return clean(match?.body);
  };

  const saveToChat = async ({ ai, project, user, senderName, content }) => {
    const conversation = await resolveProjectConversation({ prisma, aiProject: ai, project, createdById: user.id });
    if (!conversation) throw new Error("no_conversation");
    const message = await prisma.chatMessage.create({
      data: {
        conversationId: conversation.id,
        senderId: user.id,
        senderName: clean(user.fullName) || clean(senderName) || null,
        senderRole: ai.freelancerId === user.id ? "FREELANCER" : "CLIENT",
        role: "user",
        content: `${VIA_WHATSAPP_PREFIX}${content}`,
      },
    });
    await prisma.chatConversation.update({ where: { id: conversation.id }, data: { updatedAt: now() } }).catch(() => null);
    if (emitChat) {
      await Promise.resolve(emitChat(conversation.id, serializeChatMessage(message))).catch((error) =>
        logger.warn?.("[AI PM] Bridge chat broadcast failed:", error?.message || error)
      );
    }
    return message;
  };

  const claimInto = async ({ entry, user, senderName, content, language }) => {
    const replies = REPLIES[language] || REPLIES.en;
    const title = clean(entry.project?.title) || "your project";
    if (!clean(content)) return { claimed: true, aiProjectId: entry.ai.id, chatMessageId: null, reply: replies.empty(title) };
    const message = await saveToChat({ ai: entry.ai, project: entry.project, user, senderName, content: clean(content) });
    if (!entry.ai.takeoverById) return { claimed: true, aiProjectId: entry.ai.id, chatMessageId: message.id, reply: replies.noted(title) };
    if (notifyStaff) {
      await Promise.resolve(
        notifyStaff(entry.ai.takeoverById, {
          projectId: entry.ai.projectId,
          conversationId: message.conversationId,
          title,
          from: clean(user.fullName) || (entry.ai.freelancerId === user.id ? "The expert" : "The client"),
          text: clean(content),
        })
      ).catch((error) => logger.warn?.("[AI PM] Bridge could not tell the project manager:", error?.message || error));
    }
    return { claimed: true, aiProjectId: entry.ai.id, chatMessageId: message.id, reply: null };
  };

  /** When the manager last wrote in the project chat (else when they took over): picks between projects. */
  const humanChatAt = async (ai) => {
    let at = timeOf(ai.takeoverAt);
    try {
      const conversations = await prisma.chatConversation.findMany({ where: { service: { startsWith: `CHAT:${ai.projectId}:` } }, select: { id: true } });
      const ids = (conversations || []).map((row) => row.id);
      const last = ids.length
        ? await prisma.chatMessage.findFirst({
            where: { conversationId: { in: ids }, senderRole: { in: ["PROJECT_MANAGER", "ADMIN"] } },
            orderBy: { createdAt: "desc" },
            select: { createdAt: true },
          })
        : null;
      at = Math.max(at, timeOf(last?.createdAt));
    } catch (error) {
      logger.warn?.("[AI PM] Bridge could not read the taken over chat:", error?.message || error);
    }
    return at;
  };

  const claimInbound = async ({ phone, text, buttonId, senderName, userId = null } = {}) => {
    try {
      const cleanPhone = digits(phone);
      if (!cleanPhone) return { claimed: false };
      const button = clean(buttonId);
      const isAipmButton = button.startsWith(AIPM_BUTTON_PREFIX);

      const user = await findUser({ phone: cleanPhone, userId });
      if (!user) return { claimed: false };

      const mine = { OR: [{ freelancerId: user.id }, { clientId: user.id }] };
      const [aiProjects, takenOver] = await Promise.all([
        prisma.aiPmProject.findMany({ where: { status: PROJECT_STATUS.ACTIVE, takeoverById: null, ...mine } }),
        prisma.aiPmProject.findMany({ where: { status: { in: [PROJECT_STATUS.ACTIVE, PROJECT_STATUS.PAUSED] }, takeoverById: { not: null }, ...mine } }),
      ]);
      const humanChats = button && !isAipmButton ? [] : takenOver || [];
      const language = detectLanguage([text]);
      const replies = REPLIES[language] || REPLIES.en;

      if (button.startsWith(AIPM_PICK_PREFIX)) {
        const pickedId = button.slice(AIPM_PICK_PREFIX.length);
        const picked = [...(aiProjects || []), ...(takenOver || [])].find((p) => p.id === pickedId);
        if (!picked) {
          pending.delete(cleanPhone);
          return { claimed: true, aiProjectId: null, chatMessageId: null, reply: replies.gone };
        }
        const [entry] = await loadTitles([picked]);
        const content = await pendingText(cleanPhone, text);
        const pendingLanguage = content ? detectLanguage([content]) : language;
        return await claimInto({ entry, user, senderName, content, language: pendingLanguage });
      }

      if (!aiProjects?.length && !humanChats.length) return { claimed: false };

      // Which of these projects sent this person a task / approval message on WhatsApp recently?
      const since = new Date(now().getTime() - RECENT_HOURS * 60 * 60 * 1000);
      const outbound = await prisma.aiPmOutbox.findMany({
        where: {
          aiProjectId: { in: (aiProjects || []).map((p) => p.id) },
          toUserId: user.id,
          kind: { in: CLAIMING_KINDS },
          status: { in: [OUTBOX_STATUS.SENT, OUTBOX_STATUS.PARTIAL] },
          sentAt: { gte: since },
        },
        orderBy: { sentAt: "desc" },
      });
      const lastSent = new Map();
      for (const row of outbound || []) {
        if (!sentOnWhatsapp(row)) continue;
        const at = timeOf(row.sentAt);
        if (at < since.getTime()) continue;
        if (!lastSent.has(row.aiProjectId) || lastSent.get(row.aiProjectId) < at) lastSent.set(row.aiProjectId, at);
      }

      let candidates = (aiProjects || []).filter((p) => lastSent.has(p.id));
      for (const ai of humanChats) {
        lastSent.set(ai.id, await humanChatAt(ai));
        candidates.push(ai);
      }
      if (!candidates.length) {
        if (!isAipmButton) return { claimed: false };
        candidates = aiProjects;
      }
      candidates.sort((a, b) => (lastSent.get(b.id) || 0) - (lastSent.get(a.id) || 0));
      const entries = await loadTitles(candidates);

      let chosen = null;
      if (entries.length === 1) chosen = entries[0];
      if (!chosen) {
        const named = entries.filter((e) => mentionsTitle(text, e.project?.title));
        if (named.length === 1) chosen = named[0];
      }
      if (!chosen && entries.length > 1) {
        const first = lastSent.get(entries[0].ai.id) || 0;
        const second = lastSent.get(entries[1].ai.id) || 0;
        if (first && first - second >= AMBIGUOUS_GAP_MS) chosen = entries[0];
      }
      if (chosen) return await claimInto({ entry: chosen, user, senderName, content: text, language });

      // Still unclear: keep the text and ask which project it is for.
      prunePending();
      const options = entries.slice(0, LIMITS.REPLY_BUTTONS);
      pending.set(cleanPhone, { text: clean(text), at: now().getTime(), aiProjectIds: options.map((e) => e.ai.id) });
      return {
        claimed: true,
        aiProjectId: null,
        chatMessageId: null,
        reply: replies.pick,
        ask: options.map((e) => ({ id: `${AIPM_PICK_PREFIX}${e.ai.id}`, title: clamp(clean(e.project?.title) || "Project", LIMITS.REPLY_BUTTON_TITLE) })),
      };
    } catch (error) {
      logger.error?.("[AI PM] WhatsApp bridge failed; letting the agent handle the message:", error?.message || error);
      return { claimed: false, error: error?.message || String(error) };
    }
  };

  return { claimInbound, __pending: pending };
};

// ------------------------------------------------------------------ round 8 (B1): a number with a live project

/** Project statuses that are live on their own (project-health.js RUNNING_PROJECT_STATUSES). */
export const LIVE_PROJECT_STATUSES = Object.freeze(["IN_PROGRESS", "AWAITING_PAYMENT"]);
// Read, then checked with isLiveProject: PAUSED / OPEN / DRAFT count only with money in or an AI PM.
const MAYBE_LIVE_STATUSES = ["IN_PROGRESS", "AWAITING_PAYMENT", "PAUSED", "OPEN", "DRAFT"];
const AI_PM_LIVE = new Set([PROJECT_STATUS.ACTIVE, PROJECT_STATUS.PAUSED]);
export const LIVE_EMAIL_KEY = "pm.whatsapp_message";
const LIVE_PROJECT_SELECT = { id: true, title: true, status: true, spent: true, ownerId: true, managerId: true, deletedAt: true, updatedAt: true };
const LIVE_READ_LIMIT = 20;

/**
 * True for a real running project: in progress or waiting for the next part's payment, any project with
 * money in (a paused or open one too), or one the AI PM runs (ACTIVE or PAUSED, also taken over). Never a
 * deleted, completed or unpaid DRAFT / OPEN project.
 */
export const isLiveProject = (project, { aiPm = null } = {}) => {
  if (!project || project.deletedAt) return false;
  const status = String(project.status || "").toUpperCase();
  if (status === "COMPLETED") return false;
  if (aiPm && AI_PM_LIVE.has(String(aiPm.status || "").toUpperCase())) return true;
  if (LIVE_PROJECT_STATUSES.includes(status)) return true;
  return Number(project.spent) > 0;
};

export const createLiveProjectDesk = ({ prisma, now = () => new Date(), logger = console, emitChat = null, sendEmail = null, frontendUrl = "" } = {}) => {
  const site = clean(frontendUrl).replace(/\/+$/, "");

  /** The live projects of this user, as the client (owner) or the hired expert, newest first. */
  const find = async ({ userId } = {}) => {
    try {
      const id = clean(userId);
      if (!id) return [];
      const [owned, hired, aiRows] = await Promise.all([
        prisma.project.findMany({ where: { ownerId: id, status: { in: MAYBE_LIVE_STATUSES }, deletedAt: null }, select: LIVE_PROJECT_SELECT, orderBy: { updatedAt: "desc" }, take: LIVE_READ_LIMIT }),
        prisma.proposal?.findMany
          ? prisma.proposal.findMany({ where: { freelancerId: id, status: "ACCEPTED" }, select: { projectId: true }, orderBy: { updatedAt: "desc" }, take: LIVE_READ_LIMIT })
          : [],
        prisma.aiPmProject?.findMany
          ? prisma.aiPmProject.findMany({ where: { status: { in: [...AI_PM_LIVE] }, OR: [{ clientId: id }, { freelancerId: id }] } })
          : [],
      ]);
      const byId = new Map((owned || []).map((row) => [row.id, row]));
      const otherIds = [...new Set([...(hired || []).map((row) => row.projectId), ...(aiRows || []).map((row) => row.projectId)])].filter((pid) => pid && !byId.has(pid));
      if (otherIds.length) {
        const rows = await prisma.project.findMany({ where: { id: { in: otherIds }, deletedAt: null }, select: LIVE_PROJECT_SELECT });
        for (const row of rows || []) byId.set(row.id, row);
      }
      const aiByProject = new Map((aiRows || []).map((row) => [row.projectId, row]));
      const hiredIds = new Set((hired || []).map((row) => row.projectId));
      const live = [...byId.values()].filter((project) => {
        const aiPm = aiByProject.get(project.id) || null;
        if (!isLiveProject(project, { aiPm })) return false;
        // A project the user neither owns nor was hired on (an old AI PM row) is not theirs.
        return project.ownerId === id || hiredIds.has(project.id) || aiPm?.freelancerId === id;
      });
      if (!live.length) return [];
      // The hired expert of the client's projects (for the project chat's key).
      const ownedLive = live.filter((project) => project.ownerId === id && !aiByProject.get(project.id)?.freelancerId).map((project) => project.id);
      const experts = new Map();
      if (ownedLive.length && prisma.proposal?.findMany) {
        const rows = await prisma.proposal.findMany({ where: { projectId: { in: ownedLive }, status: "ACCEPTED" }, select: { projectId: true, freelancerId: true }, orderBy: { updatedAt: "desc" } });
        for (const row of rows || []) if (!experts.has(row.projectId)) experts.set(row.projectId, row.freelancerId);
      }
      return live
        .sort((a, b) => timeOf(b.updatedAt) - timeOf(a.updatedAt))
        .map((project) => {
          const aiPm = aiByProject.get(project.id) || null;
          const role = project.ownerId === id ? "CLIENT" : "FREELANCER";
          return {
            projectId: project.id,
            title: clean(project.title) || "your project",
            status: project.status || null,
            role,
            ownerId: project.ownerId || null,
            freelancerId: aiPm?.freelancerId || experts.get(project.id) || (role === "FREELANCER" ? id : null),
            managerId: project.managerId || null,
            aiProjectId: aiPm?.id || null,
            aiStatus: aiPm?.status || null,
            aiActive: Boolean(aiPm && aiPm.status === PROJECT_STATUS.ACTIVE && !aiPm.takeoverById),
            takenOver: Boolean(aiPm?.takeoverById),
          };
        });
    } catch (error) {
      logger.warn?.("[WhatsApp] Live projects not read; the bot carries on as usual:", error?.message || error);
      return [];
    }
  };

  /** Saves the text in the project chat as "[via WhatsApp] ..." from the client or the expert. */
  const post = async ({ project, userId, senderName = "", text = "" } = {}) => {
    const content = clean(text);
    if (!project?.projectId || !clean(userId) || !content) return null;
    try {
      const user = (await prisma.user.findUnique({ where: { id: clean(userId) }, select: USER_SELECT }).catch(() => null)) || { id: clean(userId) };
      const aiProject = { id: project.aiProjectId || null, projectId: project.projectId, clientId: project.ownerId, freelancerId: project.freelancerId };
      const conversation = await resolveProjectConversation({ prisma, aiProject, project: { id: project.projectId, ownerId: project.ownerId, title: project.title }, createdById: user.id });
      if (!conversation) return null;
      const message = await prisma.chatMessage.create({
        data: {
          conversationId: conversation.id,
          senderId: user.id,
          senderName: clean(user.fullName) || clean(senderName) || null,
          senderRole: project.role === "FREELANCER" ? "FREELANCER" : "CLIENT",
          role: "user",
          content: `${VIA_WHATSAPP_PREFIX}${content}`,
        },
      });
      await prisma.chatConversation.update({ where: { id: conversation.id }, data: { updatedAt: now() } }).catch(() => null);
      if (emitChat) {
        await Promise.resolve(emitChat(conversation.id, serializeChatMessage(message))).catch((error) =>
          logger.warn?.("[WhatsApp] Live project chat broadcast failed:", error?.message || error)
        );
      }
      return { chatMessageId: message.id, conversationId: conversation.id };
    } catch (error) {
      logger.warn?.("[WhatsApp] Message not saved in the project chat:", error?.message || error);
      return null;
    }
  };

  /** The email to the project's manager: "<name> wrote on WhatsApp about <project>" (or asked for a person). */
  const alertManager = async ({ project, fromName = "", text = "", kind = "message", inChat = false } = {}) => {
    if (!project?.projectId) return { ok: false, reason: "no_project" };
    if (typeof sendEmail !== "function") return { ok: false, reason: "not_configured" };
    try {
      const aiRow = project.aiProjectId && prisma.aiPmProject?.findUnique ? await prisma.aiPmProject.findUnique({ where: { id: project.aiProjectId } }).catch(() => null) : null;
      const { user: manager } = await resolvePmPerson({ prisma, aiProject: { projectId: project.projectId, humanPmId: aiRow?.humanPmId || null, settings: aiRow?.settings || {} } });
      const to = (await resolveAlertEmail(prisma, manager)) || emailOf(manager); // round 8 (P2): the manager's alert email when set
      if (!to) return { ok: false, reason: "no_email" };
      const who = project.role === "FREELANCER" ? "the expert" : "the client";
      const from = clean(fromName) || (project.role === "FREELANCER" ? "The expert" : "The client");
      const title = clean(project.title) || "the project";
      const link = site ? `${site}/${projectPagePath("PM", project.projectId)}` : "";
      const subject = kind === "human" ? `${from} asked for a person about ${title}` : `${from} wrote on WhatsApp about ${title}`;
      const body = [
        `Hi ${clean(manager?.fullName).split(/\s+/)[0] || "there"},`,
        "",
        kind === "human"
          ? `${from} (${who}) asked on WhatsApp to talk to a person about ${title}. Please reply to them soon.`
          : `${from} (${who}) wrote on WhatsApp about ${title}:`,
        ...(kind === "human" || !clean(text) ? [] : ["", `"${clamp(clean(text), 1500)}"`]),
        ...(kind === "human" ? [] : ["", inChat ? "The message is in the project chat. Please reply there." : "Please reply to them in the project chat."]),
        ...(link ? ["", `Open the project: ${link}`] : []),
      ].join("\n");
      const sent = await sendEmail({
        to,
        subject,
        title: subject,
        text: body,
        html: bodyToHtml(body),
        emailKey: LIVE_EMAIL_KEY,
        emailVars: { name: clean(manager?.fullName).split(/\s+/)[0] || "there", project: title, from, link },
        groupScope: project.projectId,
      });
      return { ok: sent !== false, to: maskEmail(to) };
    } catch (error) {
      logger.warn?.("[WhatsApp] The project manager was not emailed:", error?.message || error);
      return { ok: false, reason: error?.message || String(error) };
    }
  };

  return { find, post, alertManager };
};
