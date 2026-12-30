// Failed delivery log (WS-A): every AI PM message that did not fully go out (FAILED or PARTIAL, any
// role), with who it was for, the channels and the reasons in plain words. Read-only; the retry itself is
// messenger.retry. Phone numbers only appear masked (as the messenger stored them).

import { OUTBOX_STATUS } from "./constants.js";
import { plainRowReasons } from "./contacts.js";

export const FAILED_STATUSES = Object.freeze([OUTBOX_STATUS.FAILED, OUTBOX_STATUS.PARTIAL]);
const ROLES = new Set(["PM", "CLIENT", "FREELANCER"]);
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_LIMIT = 300;

const clip = (value, max) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

/** Query filters from the request → { role, statuses, days, limit } (unknown values are ignored). */
export const parseLogFilters = (query = {}) => {
  const role = String(query.role || "").toUpperCase();
  const rawStatus = String(query.status || "").toUpperCase();
  const statuses = rawStatus
    ? rawStatus
        .split(",")
        .map((value) => value.trim())
        .filter((value) => FAILED_STATUSES.includes(value))
    : [...FAILED_STATUSES];
  const days = Number(query.days);
  const limit = Number(query.limit);
  return {
    role: ROLES.has(role) ? role : null,
    statuses: statuses.length ? statuses : [...FAILED_STATUSES],
    days: Number.isFinite(days) && days > 0 ? Math.min(days, 365) : null,
    limit: Number.isFinite(limit) && limit > 0 ? Math.min(Math.floor(limit), MAX_LIMIT) : 100,
  };
};

/**
 * @param {object} options
 * @param {object} options.prisma
 * @param {string[]|null} options.aiProjectIds  null = every project (admins); [] = none
 * → { rows: [...], total, counts: { failed, partial, pmAlerts } }
 */
export const listFailedDeliveries = async ({ prisma, aiProjectIds = null, role = null, statuses = FAILED_STATUSES, days = null, limit = 100, now = new Date() } = {}) => {
  if (Array.isArray(aiProjectIds) && !aiProjectIds.length) return { rows: [], total: 0, counts: { failed: 0, partial: 0, pmAlerts: 0 } };
  const where = {
    status: { in: [...statuses] },
    ...(role ? { toRole: role } : {}),
    ...(Array.isArray(aiProjectIds) ? { aiProjectId: { in: aiProjectIds } } : {}),
    ...(days ? { createdAt: { gte: new Date(new Date(now).getTime() - days * DAY_MS) } } : {}),
  };
  const rows = await prisma.aiPmOutbox.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(1, Number(limit) || 100), MAX_LIMIT),
    select: { id: true, aiProjectId: true, kind: true, toRole: true, toUserId: true, channels: true, status: true, deliveries: true, error: true, subject: true, body: true, createdAt: true, sentAt: true, updatedAt: true },
  });
  const total = typeof prisma.aiPmOutbox.count === "function" ? await prisma.aiPmOutbox.count({ where }).catch(() => rows.length) : rows.length;

  const aiIds = [...new Set(rows.map((row) => row.aiProjectId))];
  const aiProjects = aiIds.length ? await prisma.aiPmProject.findMany({ where: { id: { in: aiIds } }, select: { id: true, projectId: true, status: true } }) : [];
  const aiById = new Map((aiProjects || []).map((row) => [row.id, row]));
  const projectIds = [...new Set((aiProjects || []).map((row) => row.projectId).filter(Boolean))];
  const projects = projectIds.length ? await prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, title: true } }) : [];
  const titleOf = new Map((projects || []).map((row) => [row.id, row.title]));
  const userIds = [...new Set(rows.map((row) => row.toUserId).filter(Boolean))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } }) : [];
  const nameOf = new Map((users || []).map((user) => [user.id, user.fullName || null]));

  const out = rows.map((row) => {
    const ai = aiById.get(row.aiProjectId) || null;
    const name = nameOf.get(row.toUserId) || null;
    const deliveries = (Array.isArray(row.deliveries) ? row.deliveries : []).filter(Boolean);
    return {
      id: row.id,
      aiProjectId: row.aiProjectId,
      projectId: ai?.projectId || null,
      projectTitle: titleOf.get(ai?.projectId) || "Project",
      aiStatus: ai?.status || null,
      kind: row.kind,
      toRole: row.toRole,
      toName: name,
      channels: Array.isArray(row.channels) ? row.channels : [],
      status: row.status,
      subject: row.subject ? clip(row.subject, 160) : null,
      preview: clip(row.body, 220),
      createdAt: row.createdAt,
      sentAt: row.sentAt,
      updatedAt: row.updatedAt,
      reasons: plainRowReasons(row, { name }),
      deliveries: deliveries.map((delivery) => ({
        channel: delivery.channel || null,
        ok: Boolean(delivery.ok),
        to: delivery.to || null,
        name: delivery.recipient?.name || (delivery.recipient?.team ? "Catalance team" : name),
        team: Boolean(delivery.recipient?.team),
        mode: delivery.mode || null,
        retry: Boolean(delivery.retry),
      })),
    };
  });
  return {
    rows: out,
    total,
    counts: {
      failed: out.filter((row) => row.status === OUTBOX_STATUS.FAILED).length,
      partial: out.filter((row) => row.status === OUTBOX_STATUS.PARTIAL).length,
      pmAlerts: out.filter((row) => row.toRole === "PM").length,
    },
  };
};
