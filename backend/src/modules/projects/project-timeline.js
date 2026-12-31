// The project timeline for every project, with or without the AI (round 4, E2): the AI PM timeline
// (ai-pm/timeline.js: AI messages, decisions, approvals, change rounds, AI payment events, WhatsApp bot)
// plus what happens on any project: in-app chat messages, payments, payouts, refunds and payment links,
// proposals and the hire, project manager changes and expert changes (admin activity log).
// Shown on Admin → Projects → project ("Timeline") and on the PM portal's AI PM page.
// Read-only. Amounts in messages are hidden like the AI timeline; chat text is clipped.

import { TIMELINE_TYPES as AI_TYPES, hideAmounts } from "../ai-pm/timeline.js";
import { loadProjectConversations } from "./project-health.js";

export const PROJECT_TIMELINE_TYPES = Object.freeze([...AI_TYPES, "chat", "proposal", "people"]);
const MAX_EVENTS = 500;
const AUDIT_PM = "PROJECT_PM_ASSIGNED";
const AUDIT_EXPERT = "PROJECT_EXPERT_CHANGED";

const list = (value) => (Array.isArray(value) ? value : []);
const iso = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};
const clip = (value, max = 240) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};
const rupees = (value) => `Rs ${Math.round(Number(value) || 0).toLocaleString("en-IN")}`;
const lower = (value) => String(value ?? "").toLowerCase();
const ROLE_WORDS = { CLIENT: "client", FREELANCER: "expert", PROJECT_MANAGER: "project manager", ADMIN: "team", PM: "project manager" };

/**
 * Pure: the events that every project has, newest first.
 * @param input { chatMessages, payments, payouts, refunds, paymentLinks, prepayments, proposals, audits, names }
 */
export const buildProjectEvents = ({ chatMessages = [], payments = [], payouts = [], refunds = [], paymentLinks = [], prepayments = [], proposals = [], audits = [], names = new Map() } = {}) => {
  const events = [];
  const nameOf = (id) => (id && names.get(id)) || null;
  const push = (event) => {
    if (event?.at) events.push(event);
  };

  for (const row of list(chatMessages)) {
    if (row.deleted) continue;
    const who = row.senderName || nameOf(row.senderId) || (row.role === "assistant" ? "AI" : "Someone");
    const role = ROLE_WORDS[String(row.senderRole || "").toUpperCase()] || null;
    push({
      id: `chat:${row.id}`,
      at: iso(row.createdAt),
      type: "chat",
      title: `Chat message from ${who}${role ? ` (${role})` : ""}`,
      detail: clip(hideAmounts(row.content || (row.attachment ? `Attachment: ${row.attachment?.name || "file"}` : "")), 200),
      tone: "default",
    });
  }

  for (const row of list(proposals)) {
    const expert = row.freelancer?.fullName || nameOf(row.freelancerId) || "an expert";
    push({ id: `proposal:${row.id}`, at: iso(row.createdAt), type: "proposal", title: `Request sent to ${expert}`, detail: "", status: row.status, statusText: lower(row.status), tone: "default" });
    const status = String(row.status || "").toUpperCase();
    if (status !== "PENDING" && row.updatedAt && iso(row.updatedAt) !== iso(row.createdAt)) {
      const words = { ACCEPTED: `${expert} was hired`, REJECTED: `Request to ${expert} closed`, REPLACED: `${expert} was replaced` };
      push({
        id: `proposal-done:${row.id}`,
        at: iso(row.updatedAt),
        type: "proposal",
        title: words[status] || `Request to ${expert}: ${lower(status)}`,
        detail: "",
        status,
        statusText: lower(status),
        tone: status === "ACCEPTED" ? "success" : status === "REJECTED" ? "muted" : "default",
      });
    }
  }

  for (const row of list(payments)) {
    const expert = row.freelancer?.fullName || nameOf(row.freelancerId) || "the expert";
    const label = row.payoutLabel || (row.payoutSequence ? `Payment ${row.payoutSequence}` : "Payment");
    push({
      id: `pay:${row.id}`,
      at: iso(row.paidAt || row.createdAt),
      type: "payment",
      title: `${label}: ${lower(row.status)}`,
      detail: `${rupees(row.amount)} from the client; ${rupees(row.freelancerAmount)} for ${expert}.`,
      status: row.status,
      statusText: lower(row.status),
      tone: String(row.status).toUpperCase() === "FAILED" ? "danger" : String(row.status).toUpperCase() === "COMPLETED" ? "success" : "default",
    });
  }

  for (const row of list(paymentLinks)) {
    push({
      id: `link:${row.id}`,
      at: iso(row.paidAt || row.sentAt || row.createdAt),
      type: "payment",
      title: `Payment link ${row.label ? `"${clip(row.label, 60)}" ` : ""}${lower(row.status)}`,
      detail: `${rupees(row.totalAmount)} with GST (installment ${row.installment}).`,
      status: row.status,
      statusText: lower(row.status),
      tone: row.status === "PAID" ? "success" : ["FAILED", "EXPIRED"].includes(row.status) ? "warning" : "default",
    });
  }

  for (const row of list(prepayments)) {
    push({
      id: `prepay:${row.id}`,
      at: iso(row.refundedAt || row.paidAt || row.createdAt),
      type: "payment",
      title: `WhatsApp 20% payment: ${lower(row.status).replace(/_/g, " ")}`,
      detail: `${rupees(row.totalAmount)} with GST.`,
      status: row.status,
      statusText: lower(row.status).replace(/_/g, " "),
      tone: ["PAID", "APPLIED"].includes(row.status) ? "success" : ["REFUND_PENDING", "MISMATCH"].includes(row.status) ? "warning" : "default",
    });
  }

  for (const row of list(payouts)) {
    const expert = row.freelancer?.fullName || nameOf(row.freelancerId) || "The expert";
    push({
      id: `payout:${row.id}`,
      at: iso(row.processedAt || row.createdAt),
      type: "payment",
      title: row.processedAt ? `Payout ${lower(row.status)} for ${expert}` : `${expert} asked for a payout`,
      detail: rupees(row.amount),
      status: row.status,
      statusText: lower(row.status),
      tone: row.status === "PAID" ? "success" : row.status === "REJECTED" ? "muted" : "default",
    });
  }

  for (const row of list(refunds)) {
    push({
      id: `refund:${row.id}`,
      at: iso(row.processedAt || row.createdAt),
      type: "payment",
      title: `Refund to the client: ${lower(row.status)}`,
      detail: `${rupees((Number(row.amountPaise) || 0) / 100)} (${lower(row.kind)}). ${clip(row.reason, 160)}`,
      actor: nameOf(row.requestedById),
      status: row.status,
      statusText: lower(row.status),
      tone: row.status === "FAILED" ? "danger" : row.status === "PROCESSED" ? "success" : "warning",
    });
  }

  for (const row of list(audits)) {
    const oldValue = row.oldValue && typeof row.oldValue === "object" ? row.oldValue : {};
    const newValue = row.newValue && typeof row.newValue === "object" ? row.newValue : {};
    const actor = nameOf(row.adminId) || newValue.byName || null;
    if (row.action === AUDIT_PM) {
      push({
        id: `audit:${row.id}`,
        at: iso(row.createdAt),
        type: "people",
        title: `Project manager: ${oldValue.managerName || "none"} → ${newValue.managerName || "none"}`,
        detail: clip(row.reason || ""),
        actor,
        tone: "info",
      });
    } else if (row.action === AUDIT_EXPERT) {
      push({
        id: `audit:${row.id}`,
        at: iso(row.createdAt),
        type: "people",
        title: `Expert changed: ${oldValue.freelancerName || "previous expert"} → ${newValue.freelancerName || "new expert"}`,
        detail: clip(row.reason || ""),
        actor,
        tone: "info",
      });
    } else {
      push({
        id: `audit:${row.id}`,
        at: iso(row.createdAt),
        type: "control",
        title: String(row.action || "Change").replace(/^PROJECT_/, "").replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase()),
        detail: clip(row.reason || ""),
        actor,
        tone: "default",
      });
    }
  }

  events.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return events;
};

export const parseProjectTimelineTypes = (raw) =>
  String(raw || "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter((value) => PROJECT_TIMELINE_TYPES.includes(value));

export const filterProjectTimeline = (events, { types = null, limit = 200 } = {}) => {
  const wanted = Array.isArray(types) && types.length ? new Set(types.filter((type) => PROJECT_TIMELINE_TYPES.includes(type))) : null;
  const filtered = wanted ? events.filter((event) => wanted.has(event.type)) : events;
  return filtered.slice(0, Math.min(Math.max(1, Number(limit) || 200), MAX_EVENTS));
};

const safely = async (fn, fallback = []) => {
  try {
    return (await fn()) ?? fallback;
  } catch {
    return fallback;
  }
};

/** The AI part (empty for a project without the AI). Same reads as ai-pm/timeline.js loadTimeline. */
const loadAiEvents = async (db, aiProject) => {
  if (!aiProject?.id || typeof db.aiPmOutbox?.findMany !== "function") return [];
  const { loadTimeline } = await import("../ai-pm/timeline.js");
  const result = await loadTimeline({ prisma: db, aiProject, limit: MAX_EVENTS });
  return list(result?.events);
};

/**
 * One project's whole timeline. → { events, counts: { [type]: n }, total, hasAi }
 * @param input { prisma, projectId, aiProject? (preloaded), types?, limit? }
 */
export const loadProjectTimeline = async ({ prisma: db, projectId, aiProject = undefined, types = null, limit = 200 } = {}) => {
  const id = String(projectId || "").trim();
  if (!id) return { events: [], counts: {}, total: 0, hasAi: false };
  const project = await db.project.findUnique({
    where: { id },
    select: { id: true, ownerId: true, proposals: { select: { id: true, status: true, freelancerId: true, createdAt: true, updatedAt: true, freelancer: { select: { fullName: true } } }, orderBy: { createdAt: "desc" }, take: 100 } },
  });
  if (!project) return null;

  const ai = aiProject !== undefined ? aiProject : await safely(() => db.aiPmProject?.findUnique?.({ where: { projectId: id }, select: { id: true, projectId: true, startDate: true } }), null);
  const conversations = await safely(async () => (await loadProjectConversations(db, [project])).get(id) || [], []);

  const [aiEvents, chatMessages, payments, payouts, refunds, paymentLinks, prepayments, audits] = await Promise.all([
    safely(() => loadAiEvents(db, ai)),
    conversations.length
      ? safely(() => db.chatMessage.findMany({ where: { conversationId: { in: conversations } }, orderBy: { createdAt: "desc" }, take: 200, select: { id: true, senderId: true, senderName: true, senderRole: true, role: true, content: true, attachment: true, deleted: true, createdAt: true } }))
      : [],
    safely(() => db.payment.findMany({ where: { projectId: id }, orderBy: { createdAt: "desc" }, take: 100, select: { id: true, amount: true, freelancerAmount: true, status: true, payoutLabel: true, payoutSequence: true, freelancerId: true, paidAt: true, createdAt: true, freelancer: { select: { fullName: true } } } })),
    safely(() => db.payoutRequest.findMany({ where: { projectId: id }, orderBy: { createdAt: "desc" }, take: 100, select: { id: true, amount: true, status: true, freelancerId: true, processedAt: true, createdAt: true, freelancer: { select: { fullName: true } } } })),
    typeof db.projectRefund?.findMany === "function"
      ? safely(() => db.projectRefund.findMany({ where: { projectId: id }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, amountPaise: true, kind: true, reason: true, status: true, requestedById: true, processedAt: true, createdAt: true } }))
      : [],
    typeof db.projectPaymentLink?.findMany === "function"
      ? safely(() => db.projectPaymentLink.findMany({ where: { projectId: id }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, installment: true, label: true, totalAmount: true, status: true, sentAt: true, paidAt: true, createdAt: true } }))
      : [],
    typeof db.whatsAppPrepayment?.findMany === "function"
      ? safely(() => db.whatsAppPrepayment.findMany({ where: { projectId: id }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, status: true, totalAmount: true, paidAt: true, refundedAt: true, createdAt: true } }))
      : [],
    typeof db.engagementAdminAuditLog?.findMany === "function"
      ? safely(() => db.engagementAdminAuditLog.findMany({ where: { entityType: "PROJECT", entityId: id }, orderBy: { createdAt: "desc" }, take: 100, select: { id: true, adminId: true, action: true, oldValue: true, newValue: true, reason: true, createdAt: true } }))
      : [],
  ]);

  const userIds = new Set();
  for (const row of chatMessages) if (row.senderId && !row.senderName) userIds.add(row.senderId);
  for (const row of refunds) if (row.requestedById) userIds.add(row.requestedById);
  for (const row of audits) if (row.adminId) userIds.add(row.adminId);
  const users = userIds.size ? await safely(() => db.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, fullName: true } })) : [];
  const names = new Map(users.map((user) => [user.id, user.fullName || null]));

  const projectEvents = buildProjectEvents({ chatMessages, payments, payouts, refunds, paymentLinks, prepayments, proposals: project.proposals, audits, names });
  // The AI timeline already lists the AI's own chat copies as messages: chat rows sent by the AI are left out.
  const all = [...aiEvents, ...(ai?.id ? projectEvents.filter((event) => !(event.type === "chat" && /from AI\b/.test(event.title))) : projectEvents)];
  all.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const counts = Object.fromEntries(PROJECT_TIMELINE_TYPES.map((type) => [type, 0]));
  for (const event of all) counts[event.type] = (counts[event.type] || 0) + 1;
  return { events: filterProjectTimeline(all, { types, limit }), counts, total: all.length, hasAi: Boolean(ai?.id) };
};

