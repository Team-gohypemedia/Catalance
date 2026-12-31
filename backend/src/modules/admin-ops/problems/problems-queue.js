// Admin → Problems (round 4, E2): one list of everything that needs a person, newest problem first.
//
// Sources (each row: source, type, project, age, owner, the actions it offers):
//   ai_pm_decision    open AI PM decisions (AiPmEscalation OPEN)            close (bulk), open the AI PM page
//   admin_escalation  admin escalations raised by project managers (OPEN / IN_PROGRESS)  resolve (bulk)
//   dispute           disputes not resolved (Admin → Disputes)                open disputes
//   wa_no_accept      WhatsApp "No expert accepted" alerts (lead events no_accept_24h / no_accept_refund on a
//                     lead not hired yet, last 14 days)                       change expert, WhatsApp inbox, dismiss
//   refund_request    WhatsApp 20% prepayments waiting for a refund (REFUND_PENDING)   refund (existing route)
//   payout_request    payout requests waiting (PENDING)                       approve / reject (existing route)
//   stuck_project     running projects not run by the AI whose health is STUCK (project-health.js)
//                                                                            message, change expert, dismiss
// Deleted projects, projects of test accounts and AI PM test projects are left out (exclusions.js); payout
// requests of test accounts too. "Dismiss" (rows with no status of their own) is kept in
// whatsapp_bot_settings key "problems_queue_dismissed"; a stuck project shows again when it gets stuck again.

import { ESCALATION_STATUS, ESCALATION_TYPE } from "../../ai-pm/constants.js";
import { HEALTH_STATUS, RUNNING_PROJECT_STATUSES, loadProjectHealth } from "../../projects/project-health.js";
import { excludedProjectIds, testUserIds } from "../exclusions.js";

export const PROBLEM_SOURCES = Object.freeze({
  AI_PM_DECISION: "ai_pm_decision",
  ADMIN_ESCALATION: "admin_escalation",
  DISPUTE: "dispute",
  WA_NO_ACCEPT: "wa_no_accept",
  REFUND_REQUEST: "refund_request",
  PAYOUT_REQUEST: "payout_request",
  STUCK_PROJECT: "stuck_project",
});
export const SOURCE_LABELS = Object.freeze({
  ai_pm_decision: "AI PM decision",
  admin_escalation: "Escalation",
  dispute: "Dispute",
  wa_no_accept: "No expert accepted",
  refund_request: "Refund request",
  payout_request: "Payout request",
  stuck_project: "Stuck project",
});
export const DISMISSED_KEY = "problems_queue_dismissed";
const DISMISSABLE = new Set(["wa_no_accept", "stuck_project"]);
const MAX_ROWS_PER_SOURCE = 300;
const NO_ACCEPT_DAYS = 14;
const MAX_DISMISSED = 1000;

const HOUR = 3600 * 1000;
const iso = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};
const words = (value) => String(value || "").toLowerCase().replace(/_/g, " ");
const clip = (value, max = 220) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};
const DECISION_WORDS = Object.freeze({
  [ESCALATION_TYPE.FREELANCER_SILENT]: "Expert silent",
  [ESCALATION_TYPE.WORK_SLIPPING]: "Work slipping",
  [ESCALATION_TYPE.CLIENT_SILENT]: "Client silent",
  [ESCALATION_TYPE.SCOPE_CHANGE]: "Scope change",
  [ESCALATION_TYPE.QUALITY]: "Quality",
  [ESCALATION_TYPE.MONEY]: "Money",
  [ESCALATION_TYPE.REFUND_REQUEST]: "Refund request",
  [ESCALATION_TYPE.PAYMENT_OVERDUE]: "Payment overdue",
  [ESCALATION_TYPE.PHASE_READY]: "Part ready to confirm",
  [ESCALATION_TYPE.EXPERT_TAKEOVER]: "Expert silent 72 hours",
});

export const problemKey = (source, id) => `${source}:${id}`;

/** Pure: shape one row. */
export const problemRow = ({ source, id, type, title, detail = "", projectId = null, projectTitle = null, ownerId = null, ownerName = null, createdAt, actions = [], link = null, extra = {} }, now = Date.now()) => {
  const created = createdAt ? new Date(createdAt).getTime() : null;
  return {
    key: problemKey(source, id),
    source,
    sourceLabel: SOURCE_LABELS[source] || source,
    id,
    type: type || SOURCE_LABELS[source] || source,
    title: clip(title, 160),
    detail: clip(detail),
    projectId,
    projectTitle,
    ownerId,
    ownerName,
    createdAt: iso(createdAt),
    ageHours: created ? Math.max(0, Math.floor((now - created) / HOUR)) : null,
    actions,
    link,
    dismissable: DISMISSABLE.has(source),
    ...extra,
  };
};

const safe = async (label, fn, errors) => {
  try {
    return await fn();
  } catch (error) {
    errors.push({ source: label, message: String(error?.message || error).slice(0, 200) });
    return [];
  }
};

/**
 * @param deps.db           Prisma client
 * @param deps.loadHealth   (db, scope) → health entries (default project-health.js loadProjectHealth)
 * @param deps.now          () → Date
 * → { rows, counts: { [source]: n, total }, errors: [{ source, message }] }
 */
export const loadProblems = async ({ db, loadHealth = loadProjectHealth, now = () => new Date(), sources = null } = {}) => {
  const at = now().getTime();
  const wanted = (source) => !Array.isArray(sources) || !sources.length || sources.includes(source);
  const errors = [];
  const rows = [];
  const dismissed = await loadDismissed(db);

  // ---- AI PM decisions
  if (wanted("ai_pm_decision") && typeof db.aiPmEscalation?.findMany === "function") {
    const list = await safe("ai_pm_decision", () =>
      db.aiPmEscalation.findMany({
        where: { status: ESCALATION_STATUS.OPEN },
        orderBy: { createdAt: "desc" },
        take: MAX_ROWS_PER_SOURCE,
        select: { id: true, type: true, title: true, whatHappened: true, decisionNeeded: true, createdAt: true, aiProject: { select: { projectId: true, humanPmId: true, project: { select: { title: true, managerId: true } } } } },
      }), errors);
    for (const row of list) {
      const projectId = row.aiProject?.projectId || null;
      rows.push(problemRow({
        source: "ai_pm_decision",
        id: row.id,
        type: DECISION_WORDS[row.type] || words(row.type) || "Decision",
        title: row.title,
        detail: row.decisionNeeded || row.whatHappened,
        projectId,
        projectTitle: row.aiProject?.project?.title || null,
        ownerId: row.aiProject?.project?.managerId || row.aiProject?.humanPmId || null,
        createdAt: row.createdAt,
        actions: ["resolve", "open_ai_pm", "message"],
        link: projectId ? `/admin/projects/${projectId}` : null,
        extra: { decisionType: row.type, bulk: row.type !== ESCALATION_TYPE.PHASE_READY },
      }, at));
    }
  }

  // ---- admin escalations
  if (wanted("admin_escalation") && typeof db.adminEscalation?.findMany === "function") {
    const list = await safe("admin_escalation", () =>
      db.adminEscalation.findMany({
        where: { status: { in: ["OPEN", "IN_PROGRESS"] } },
        orderBy: { createdAt: "desc" },
        take: MAX_ROWS_PER_SOURCE,
        select: { id: true, reason: true, description: true, status: true, createdAt: true, raisedById: true, projectId: true, project: { select: { title: true, managerId: true } }, raisedBy: { select: { fullName: true } } },
      }), errors);
    for (const row of list) {
      rows.push(problemRow({
        source: "admin_escalation",
        id: row.id,
        type: words(row.reason) || "Escalation",
        title: `${row.raisedBy?.fullName || "A project manager"} raised: ${words(row.reason) || "an escalation"}`,
        detail: row.description,
        projectId: row.projectId,
        projectTitle: row.project?.title || null,
        ownerId: row.project?.managerId || row.raisedById || null,
        createdAt: row.createdAt,
        actions: ["resolve", "message", "change_expert"],
        link: row.projectId ? `/admin/projects/${row.projectId}` : null,
        extra: { status: row.status, raisedById: row.raisedById, bulk: true },
      }, at));
    }
  }

  // ---- disputes
  if (wanted("dispute") && typeof db.dispute?.findMany === "function") {
    const list = await safe("dispute", () =>
      db.dispute.findMany({
        where: { status: { not: "RESOLVED" } },
        orderBy: { createdAt: "desc" },
        take: MAX_ROWS_PER_SOURCE,
        select: { id: true, description: true, status: true, createdAt: true, projectId: true, managerId: true, project: { select: { title: true, managerId: true } }, raisedBy: { select: { fullName: true } } },
      }), errors);
    for (const row of list) {
      rows.push(problemRow({
        source: "dispute",
        id: row.id,
        type: row.status === "IN_PROGRESS" ? "Dispute in progress" : "Dispute open",
        title: `Dispute raised by ${row.raisedBy?.fullName || "a user"}`,
        detail: row.description,
        projectId: row.projectId,
        projectTitle: row.project?.title || null,
        ownerId: row.managerId || row.project?.managerId || null,
        createdAt: row.createdAt,
        actions: ["open_disputes", "message"],
        link: "/admin/disputes",
      }, at));
    }
  }

  // ---- WhatsApp "No expert accepted"
  if (wanted("wa_no_accept") && typeof db.whatsAppLeadEvent?.findMany === "function") {
    const list = await safe("wa_no_accept", () =>
      db.whatsAppLeadEvent.findMany({
        where: { type: { in: ["no_accept_24h", "no_accept_refund"] }, createdAt: { gte: new Date(at - NO_ACCEPT_DAYS * 24 * HOUR) } },
        orderBy: { createdAt: "desc" },
        take: MAX_ROWS_PER_SOURCE,
        // round 6 (R2): WhatsAppLead has no `name` (it is displayName): selecting it made Prisma throw on every load.
        select: { id: true, type: true, data: true, createdAt: true, lead: { select: { id: true, phone: true, displayName: true, stage: true, projectId: true } } },
      }), errors);
    const seenLeads = new Set();
    const projectIds = [...new Set(list.map((row) => row.lead?.projectId).filter(Boolean))];
    const projects = projectIds.length
      ? await safe("wa_no_accept", () => db.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, title: true, managerId: true, status: true } }), errors)
      : [];
    const projectById = new Map(projects.map((project) => [project.id, project]));
    for (const row of list) {
      const lead = row.lead;
      if (!lead || seenLeads.has(lead.id)) continue;
      seenLeads.add(lead.id);
      if (String(lead.stage || "").toLowerCase() === "hired") continue;
      const project = lead.projectId ? projectById.get(lead.projectId) : null;
      if (project && ["IN_PROGRESS", "COMPLETED"].includes(String(project.status || "").toUpperCase())) continue;
      rows.push(problemRow({
        source: "wa_no_accept",
        id: row.id,
        type: row.type === "no_accept_refund" ? "No expert in 48 hours (refund)" : "No expert in 24 hours",
        title: `No expert accepted${lead.displayName ? ` for ${lead.displayName}` : ""}`,
        detail: row.type === "no_accept_refund" ? "The 20% refund was asked for (or no paid prepayment was found)." : `Sent to ${Array.isArray(row.data?.sent) ? row.data.sent.length : 0} more expert(s).`,
        projectId: lead.projectId || null,
        projectTitle: project?.title || null,
        ownerId: project?.managerId || null,
        createdAt: row.createdAt,
        actions: ["change_expert", "whatsapp", "dismiss"],
        link: lead.phone ? `/admin/whatsapp-inbox?phone=${encodeURIComponent(lead.phone)}` : null,
        extra: { leadId: lead.id, phone: lead.phone || null, bulk: true },
      }, at));
    }
  }

  // ---- WhatsApp prepayment refunds waiting
  if (wanted("refund_request") && typeof db.whatsAppPrepayment?.findMany === "function") {
    const list = await safe("refund_request", () =>
      db.whatsAppPrepayment.findMany({
        where: { status: "REFUND_PENDING" },
        orderBy: { createdAt: "desc" },
        take: MAX_ROWS_PER_SOURCE,
        select: { id: true, projectId: true, userId: true, phone: true, totalAmount: true, refundRequestedAt: true, createdAt: true },
      }), errors);
    const projectIds = [...new Set(list.map((row) => row.projectId).filter(Boolean))];
    const projects = projectIds.length ? await safe("refund_request", () => db.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, title: true, managerId: true } }), errors) : [];
    const projectById = new Map(projects.map((project) => [project.id, project]));
    for (const row of list) {
      const project = projectById.get(row.projectId) || null;
      rows.push(problemRow({
        source: "refund_request",
        id: row.id,
        type: "20% refund waiting",
        title: `Refund of the 20% payment waits for approval`,
        detail: `Rs ${Number(row.totalAmount || 0).toLocaleString("en-IN")} with GST.`,
        projectId: row.projectId,
        projectTitle: project?.title || null,
        ownerId: project?.managerId || null,
        createdAt: row.refundRequestedAt || row.createdAt,
        actions: ["refund", "message"],
        link: row.projectId ? `/admin/projects/${row.projectId}` : null,
        extra: { amount: row.totalAmount || 0, userId: row.userId },
      }, at));
    }
  }

  // ---- payout requests waiting
  if (wanted("payout_request") && typeof db.payoutRequest?.findMany === "function") {
    const list = await safe("payout_request", () =>
      db.payoutRequest.findMany({
        where: { status: "PENDING" },
        orderBy: { createdAt: "desc" },
        take: MAX_ROWS_PER_SOURCE,
        select: { id: true, amount: true, createdAt: true, freelancerId: true, projectId: true, freelancer: { select: { fullName: true } }, project: { select: { title: true, managerId: true } } },
      }), errors);
    const testers = await testUserIds(db, list.map((row) => row.freelancerId));
    for (const row of list) {
      if (testers.has(row.freelancerId)) continue;
      rows.push(problemRow({
        source: "payout_request",
        id: row.id,
        type: "Payout waiting",
        title: `${row.freelancer?.fullName || "An expert"} asked for a payout`,
        detail: `Rs ${Number(row.amount || 0).toLocaleString("en-IN")}`,
        projectId: row.projectId || null,
        projectTitle: row.project?.title || null,
        ownerId: row.project?.managerId || null,
        createdAt: row.createdAt,
        actions: ["approve_payout", "reject_payout"],
        link: "/admin/payout-requests",
        extra: { amount: row.amount || 0, freelancerId: row.freelancerId },
      }, at));
    }
  }

  // ---- stuck projects not run by the AI
  if (wanted("stuck_project") && typeof loadHealth === "function") {
    const entries = await safe("stuck_project", () => loadHealth(db, { all: true, statuses: [...RUNNING_PROJECT_STATUSES] }), errors);
    for (const entry of entries || []) {
      const health = entry?.health || {};
      if (health.status !== HEALTH_STATUS.STUCK || health.managedBy?.mode === "AI") continue;
      const project = entry.project || {};
      const since = health.waitingSince || project.updatedAt || null;
      rows.push(problemRow({
        source: "stuck_project",
        id: `${project.id}:${since ? String(since).slice(0, 10) : "x"}`,
        type: `Stuck: waiting on the ${words(health.waitingOn) || "team"}`,
        title: project.title || "A project",
        detail: health.reason,
        projectId: project.id,
        projectTitle: project.title || null,
        ownerId: project.managerId || health.managedBy?.pmId || null,
        ownerName: health.managedBy?.pmName || entry.manager?.name || null,
        createdAt: since,
        actions: ["message", "change_expert", "dismiss"],
        link: `/admin/projects/${project.id}`,
        extra: { waitingOn: health.waitingOn, daysWaiting: health.daysWaiting || 0, bulk: true },
      }, at));
    }
  }

  // ---- leave out deleted projects, test accounts and test projects; dismissed rows
  const excluded = await excludedProjectIds(db, rows.map((row) => row.projectId).filter(Boolean));
  let kept = rows.filter((row) => !(row.projectId && excluded.has(row.projectId)) && !dismissed.has(row.key));

  // Owner names in one query.
  const ownerIds = [...new Set(kept.filter((row) => row.ownerId && !row.ownerName).map((row) => row.ownerId))];
  if (ownerIds.length && typeof db.user?.findMany === "function") {
    const users = await safe("owners", () => db.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, fullName: true } }), errors);
    const names = new Map(users.map((user) => [user.id, user.fullName || null]));
    kept = kept.map((row) => (row.ownerId && !row.ownerName ? { ...row, ownerName: names.get(row.ownerId) || null } : row));
  }

  kept.sort((a, b) => (b.ageHours ?? -1) - (a.ageHours ?? -1));
  const counts = Object.fromEntries(Object.values(PROBLEM_SOURCES).map((source) => [source, 0]));
  for (const row of kept) counts[row.source] = (counts[row.source] || 0) + 1;
  counts.total = kept.length;
  return { rows: kept, counts, errors };
};

// ---- dismissed rows ----------------------------------------------------------------------------------------

export const loadDismissed = async (db) => {
  try {
    const row = await db.whatsAppBotSetting?.findUnique?.({ where: { key: DISMISSED_KEY } });
    const items = row?.value?.items && typeof row.value.items === "object" ? row.value.items : {};
    return new Map(Object.entries(items));
  } catch {
    return new Map();
  }
};

const saveDismissed = async (db, map) => {
  const entries = [...map.entries()].sort((a, b) => String(b[1]?.at || "").localeCompare(String(a[1]?.at || ""))).slice(0, MAX_DISMISSED);
  const value = { items: Object.fromEntries(entries) };
  await db.whatsAppBotSetting.upsert({ where: { key: DISMISSED_KEY }, create: { key: DISMISSED_KEY, value }, update: { value } });
};

/**
 * Bulk resolve. items: [{ source, id }]. AI PM decisions go through the AI PM engine's bulk close
 * (the same as AI PM Control); admin escalations are marked RESOLVED with the note; "No expert accepted"
 * alerts and stuck projects are dismissed. Other sources have their own page: skipped.
 * deps: { db, aiPm (engine with bulkResolveEscalations) | null, userId, note, now }
 * → { done: [key], skipped: [{ key, reason }] }
 */
export const resolveProblems = async ({ db, aiPm = null, items = [], userId = null, note = null, now = () => new Date() } = {}) => {
  const done = [];
  const skipped = [];
  const text = String(note || "").replace(/\s+/g, " ").trim().slice(0, 500) || null;
  const bySource = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    const source = String(item?.source || "");
    const id = String(item?.id || "").trim();
    if (!source || !id) continue;
    if (!bySource.has(source)) bySource.set(source, []);
    bySource.get(source).push(id);
  }

  const decisionIds = bySource.get("ai_pm_decision") || [];
  if (decisionIds.length) {
    if (!aiPm || typeof aiPm.bulkResolveEscalations !== "function") {
      for (const id of decisionIds) skipped.push({ key: problemKey("ai_pm_decision", id), reason: "ai_pm_off" });
    } else {
      const result = (await aiPm.bulkResolveEscalations(decisionIds, { note: text, userId })) || {};
      for (const entry of result.closed || []) done.push(problemKey("ai_pm_decision", typeof entry === "string" ? entry : entry?.id));
      for (const entry of result.skipped || []) skipped.push({ key: problemKey("ai_pm_decision", entry?.id), reason: entry?.reason || "skipped" });
    }
  }

  for (const id of bySource.get("admin_escalation") || []) {
    try {
      const row = await db.adminEscalation.findUnique({ where: { id }, select: { id: true, status: true, notes: true } });
      if (!row) {
        skipped.push({ key: problemKey("admin_escalation", id), reason: "not_found" });
        continue;
      }
      if (row.status === "RESOLVED") {
        skipped.push({ key: problemKey("admin_escalation", id), reason: "already_closed" });
        continue;
      }
      await db.adminEscalation.update({
        where: { id },
        data: { status: "RESOLVED", ...(text ? { notes: JSON.stringify({ source: "ADMIN_REVIEW", note: text, previous: row.notes || null }) } : {}) },
      });
      done.push(problemKey("admin_escalation", id));
    } catch (error) {
      skipped.push({ key: problemKey("admin_escalation", id), reason: String(error?.message || "failed").slice(0, 120) });
    }
  }

  const toDismiss = [...(bySource.get("wa_no_accept") || []).map((id) => problemKey("wa_no_accept", id)), ...(bySource.get("stuck_project") || []).map((id) => problemKey("stuck_project", id))];
  if (toDismiss.length) {
    const map = await loadDismissed(db);
    const at = now().toISOString();
    for (const key of toDismiss) map.set(key, { at, by: userId || null, note: text });
    try {
      await saveDismissed(db, map);
      done.push(...toDismiss);
    } catch (error) {
      for (const key of toDismiss) skipped.push({ key, reason: String(error?.message || "failed").slice(0, 120) });
    }
  }

  for (const [source, ids] of bySource) {
    if (["ai_pm_decision", "admin_escalation", "wa_no_accept", "stuck_project"].includes(source)) continue;
    for (const id of ids) skipped.push({ key: problemKey(source, id), reason: "use_its_page" });
  }
  return { done, skipped };
};
