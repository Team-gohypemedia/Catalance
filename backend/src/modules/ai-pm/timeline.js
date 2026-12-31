// Project timeline for the team (WS-A): one newest-first list of everything that happened on an AI
// project: messages the AI project manager sent (kind, to whom, status), the WhatsApp sales bot's
// messages and events on the project's lead, approvals, decisions raised and closed, pauses, takeovers,
// mode changes, change rounds and payment events, from AiPmOutbox, AiPmEscalation and AiPmRunLog.
// Read-only. Amounts in the bot's messages are hidden; phone numbers only appear masked.

const TYPES = Object.freeze(["message", "decision", "approval", "change", "control", "payment", "bot"]);
export const TIMELINE_TYPES = TYPES;
const MAX_EVENTS = 500;

const ROLE_WORDS = { CLIENT: "the client", FREELANCER: "the expert", PM: "the project manager" };
const STATUS_WORDS = {
  SENT: "sent",
  PARTIAL: "partly failed",
  FAILED: "failed",
  DRAFT: "draft, waiting for a person",
  QUEUED: "waiting for working hours",
  BLOCKED: "blocked by the safety check",
  DISCARDED: "discarded",
};
const KIND_WORDS = {
  KICKOFF: "Welcome",
  DAILY_TASKS: "Today's tasks",
  REMINDER: "Reminder",
  PROGRESS: "Daily update",
  APPROVAL_REQUEST: "Approval request",
  ESCALATION: "Alert",
  ANSWER: "Answer",
  ASK_LINK: "Ask for the link",
  NOTE: "Note",
  HOLDING: "Holding reply",
  CHANGE_CONFIRM: "Change confirmed",
  INPUT_REQUEST: "Request for client input",
  INPUT_CHASE: "Reminder for client input",
  PAYMENT_REQUEST: "Payment link",
  PAYMENT_REMINDER: "Payment reminder",
  HANDOVER: "Handover",
  THANKS: "Thank you",
  DELAY_NOTICE: "Delay notice",
  CHANGE_TASK: "Change for the expert",
  EXPERT_NOTICE: "New expert notice",
  PM_REPLY: "Project manager's reply",
  MONEY_ANSWER: "Payment answer", // round 5 (P5)
  EXTRA_WORK: "Extra work", // round 5 (P5)
};
const SKIP_WORDS = {
  paused: "the AI was paused",
  takeover: "a person had taken over the chat",
  test_project: "it is a test project",
  no_recipient: "nobody to send it to",
  blocked: "the safety check blocked it",
};
const CONTROL_WORDS = {
  pause: "AI paused",
  resume: "AI resumed",
  take_over: "A person took over the chat",
  hand_back: "Chat handed back to the AI",
  set_modes: "Message mode changed",
  mark_test: "Marked as a test project",
  unmark_test: "No longer a test project",
  retry_delivery: "A failed message was sent again",
};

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
/** Amounts in bot messages are not repeated here (the WhatsApp inbox has the full text). */
export const hideAmounts = (value) =>
  String(value ?? "")
    .replace(/(?:₹|\b(?:rs\.?|inr))\s*[\d,]+(?:\.\d+)?(?:\s*(?:lakh|lakhs|k)\b)?/gi, "₹…")
    .replace(/\b\d[\d,]*(?:\.\d+)?\s*(?:rupees?|\/-)/gi, "₹…");

const modeWords = (set = {}) =>
  [
    set.clientMessageMode ? `client messages: ${set.clientMessageMode === "AUTO" ? "automatic" : "draft"}` : null,
    set.freelancerMessageMode ? `expert messages: ${set.freelancerMessageMode === "AUTO" ? "automatic" : "draft"}` : null,
  ]
    .filter(Boolean)
    .join(", ");

/**
 * Pure: the events of one project, newest first.
 * @param {object} input { outbox, escalations, runLogs, botMessages, botEvents, names: Map<userId, name> }
 */
export const buildTimeline = ({ outbox = [], escalations = [], runLogs = [], botMessages = [], botEvents = [], names = new Map() } = {}) => {
  const events = [];
  const nameOf = (id) => (id && names.get(id)) || null;
  const push = (event) => {
    if (event?.at) events.push(event);
  };

  for (const row of list(outbox)) {
    const to = nameOf(row.toUserId);
    push({
      id: `out:${row.id}`,
      at: iso(row.sentAt || row.updatedAt || row.createdAt),
      type: "message",
      title: `${KIND_WORDS[row.kind] || row.kind || "Message"} to ${ROLE_WORDS[row.toRole] || "someone"}${to ? ` (${to})` : ""}`,
      detail: clip(row.subject ? `${row.subject}: ${row.body}` : row.body),
      status: row.status,
      statusText: STATUS_WORDS[row.status] || String(row.status || "").toLowerCase(),
      channels: list(row.channels),
      tone: row.status === "FAILED" || row.status === "BLOCKED" ? "danger" : row.status === "PARTIAL" ? "warning" : row.status === "DRAFT" ? "info" : "default",
      ref: { outboxId: row.id },
    });
  }

  for (const row of list(escalations)) {
    push({
      id: `esc:${row.id}`,
      at: iso(row.createdAt),
      type: "decision",
      title: `Decision raised: ${row.title}`,
      detail: clip(row.whatHappened),
      status: "OPEN",
      statusText: "raised",
      tone: "warning",
      ref: { escalationId: row.id, escalationType: row.type },
    });
    if (row.resolvedAt && row.status !== "OPEN") {
      const by = nameOf(row.resolvedById);
      push({
        id: `esc-done:${row.id}`,
        at: iso(row.resolvedAt),
        type: "decision",
        title: `Decision ${row.pmDecision === "AUTO_RESOLVED" ? "closed by itself" : String(row.status || "").toLowerCase()}: ${row.title}`,
        detail: clip(row.pmInstruction || ""),
        actor: by,
        status: row.status,
        statusText: String(row.status || "").toLowerCase(),
        tone: "default",
        ref: { escalationId: row.id, escalationType: row.type },
      });
    }
  }

  for (const log of list(runLogs)) {
    const fallbackAt = iso(log.finishedAt || log.startedAt);
    for (const [index, change] of list(log.changes).entries()) {
      if (!change || typeof change !== "object") continue;
      const at = iso(change.at) || fallbackAt;
      const id = `log:${log.id}:c${index}`;
      const actor = nameOf(change.by);
      const set = change.set && typeof change.set === "object" ? change.set : {};
      if (change.action && CONTROL_WORDS[change.action]) {
        const detail =
          change.action === "set_modes" ? modeWords(set) : change.action === "retry_delivery" && set.status ? `Now: ${STATUS_WORDS[set.status] || String(set.status).toLowerCase()}` : "";
        push({ id, at, type: "control", title: CONTROL_WORDS[change.action], detail, actor, tone: "default" });
        continue;
      }
      if (change.entity === "phase" && (change.action === "confirm_phase" || set.paymentStepStatus === "CONFIRMED")) {
        push({ id, at, type: "approval", title: `Part confirmed in Catalance${change.name ? `: ${change.name}` : ""}`, detail: change.error ? `Could not confirm: ${clip(change.error, 160)}` : "", actor, tone: change.error ? "danger" : "success" });
        continue;
      }
      if (change.entity === "phase" && set.status === "APPROVED") {
        push({ id, at, type: "approval", title: `Client approved ${change.name || "a part"}`, detail: clip(change.why || ""), actor, tone: "success" });
        continue;
      }
      if (change.entity === "task" && change.created && /change request/i.test(String(change.why || ""))) {
        push({ id, at, type: "change", title: `Change requested: ${clip(change.title || "", 160)}`, detail: clip(change.why || ""), actor, tone: "default" });
        continue;
      }
      // Payment points (payment links, reminders, paid): whatever the payment part of the AI PM logs.
      if (change.entity === "payment" || /payment/i.test(String(change.action || "")) || /\b(?:payment|paid)\b/i.test(String(change.why || ""))) {
        push({ id, at, type: "payment", title: clip(change.title || change.note || "Payment update", 160), detail: clip(hideAmounts(change.why || change.note || "")), actor, tone: "default" });
        continue;
      }
      if (change.entity === "project" && set.humanPmId) {
        push({ id, at, type: "control", title: "Alerts now go to the project's project manager", detail: nameOf(set.humanPmId) || "", tone: "default" });
        continue;
      }
      if (change.entity === "project" && change.created) {
        push({ id, at, type: "control", title: "The AI started on this project", detail: clip(change.why || ""), actor, tone: "default" });
      }
    }
    // Messages the AI did not send (outbox rows cover the ones it did).
    for (const [index, message] of list(log.messages).entries()) {
      if (!message || typeof message !== "object" || !message.skipped || message.skipped === "empty" || message.duplicate) continue;
      push({
        id: `log:${log.id}:m${index}`,
        at: iso(message.at) || fallbackAt,
        type: "message",
        title: `${KIND_WORDS[message.kind] || message.kind || "Message"} to ${ROLE_WORDS[message.toRole] || "someone"} not sent`,
        detail: SKIP_WORDS[message.skipped] ? `Because ${SKIP_WORDS[message.skipped]}.` : `Reason: ${String(message.skipped).replace(/_/g, " ")}.`,
        status: "SKIPPED",
        statusText: "not sent",
        tone: "muted",
      });
    }
  }

  for (const row of list(botMessages)) {
    push({
      id: `bot:${row.id}`,
      at: iso(row.createdAt),
      type: "bot",
      title: "WhatsApp sales bot message to the client",
      detail: clip(hideAmounts(row.body)),
      status: row.status || null,
      statusText: row.status ? String(row.status).toLowerCase() : "",
      tone: "default",
    });
  }
  for (const row of list(botEvents)) {
    push({ id: `bot-event:${row.id}`, at: iso(row.createdAt), type: "bot", title: `Sales bot: ${String(row.type || "event").replace(/_/g, " ")}`, detail: "", tone: "default" });
  }

  events.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return events;
};

/** Filter by type list ("message,decision") and cap. */
export const filterTimeline = (events, { types = null, limit = 200 } = {}) => {
  const wanted = Array.isArray(types) && types.length ? new Set(types.filter((type) => TYPES.includes(type))) : null;
  const filtered = wanted ? events.filter((event) => wanted.has(event.type)) : events;
  const max = Math.min(Math.max(1, Number(limit) || 200), MAX_EVENTS);
  return filtered.slice(0, max);
};

export const parseTimelineTypes = (raw) =>
  String(raw || "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter((value) => TYPES.includes(value));

/**
 * Loads one AI project's timeline. → { events, counts: { [type]: n }, total }
 * The sales bot part is best effort (the lead linked to the project; messages before the AI started,
 * so the AI PM's own WhatsApp copies are not listed twice).
 */
export const loadTimeline = async ({ prisma, aiProject, types = null, limit = 200 } = {}) => {
  const aiProjectId = aiProject.id;
  const [outbox, escalations, runLogs] = await Promise.all([
    prisma.aiPmOutbox.findMany({
      where: { aiProjectId },
      orderBy: { createdAt: "desc" },
      take: 400,
      select: { id: true, kind: true, toRole: true, toUserId: true, channels: true, subject: true, body: true, status: true, createdAt: true, sentAt: true, updatedAt: true },
    }),
    prisma.aiPmEscalation.findMany({
      where: { aiProjectId },
      orderBy: { createdAt: "desc" },
      take: 300,
      select: { id: true, type: true, title: true, whatHappened: true, status: true, pmDecision: true, pmInstruction: true, resolvedById: true, resolvedAt: true, createdAt: true },
    }),
    prisma.aiPmRunLog.findMany({
      where: { aiProjectId },
      orderBy: { startedAt: "desc" },
      take: 300,
      select: { id: true, kind: true, trigger: true, startedAt: true, finishedAt: true, changes: true, messages: true },
    }),
  ]);

  let botMessages = [];
  let botEvents = [];
  try {
    if (typeof prisma.whatsAppLead?.findFirst === "function" && aiProject.projectId) {
      const lead = await prisma.whatsAppLead.findFirst({ where: { projectId: aiProject.projectId }, select: { id: true, phone: true } });
      if (lead) {
        const startedAt = aiProject.startDate ? new Date(aiProject.startDate) : null;
        [botMessages, botEvents] = await Promise.all([
          typeof prisma.whatsAppMessage?.findMany === "function" && lead.phone
            ? prisma.whatsAppMessage.findMany({
                where: { toPhone: lead.phone, direction: "OUTBOUND", ...(startedAt ? { createdAt: { lt: startedAt } } : {}) },
                orderBy: { createdAt: "desc" },
                take: 60,
                select: { id: true, body: true, status: true, createdAt: true },
              })
            : [],
          typeof prisma.whatsAppLeadEvent?.findMany === "function"
            ? prisma.whatsAppLeadEvent.findMany({ where: { leadId: lead.id }, orderBy: { createdAt: "desc" }, take: 60, select: { id: true, type: true, createdAt: true } })
            : [],
        ]);
      }
    }
  } catch {
    botMessages = [];
    botEvents = [];
  }

  const userIds = new Set();
  for (const row of outbox || []) if (row.toUserId) userIds.add(row.toUserId);
  for (const row of escalations || []) if (row.resolvedById) userIds.add(row.resolvedById);
  for (const log of runLogs || []) {
    for (const change of list(log.changes)) {
      if (change?.by) userIds.add(change.by);
      if (change?.set?.humanPmId) userIds.add(change.set.humanPmId);
    }
  }
  const users = userIds.size ? await prisma.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, fullName: true } }) : [];
  const names = new Map((users || []).map((user) => [user.id, user.fullName || null]));

  const all = buildTimeline({ outbox, escalations, runLogs, botMessages, botEvents, names });
  const counts = Object.fromEntries(TYPES.map((type) => [type, 0]));
  for (const event of all) counts[event.type] = (counts[event.type] || 0) + 1;
  return { events: filterTimeline(all, { types, limit }), counts, total: all.length };
};
