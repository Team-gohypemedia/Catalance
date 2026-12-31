// Operations checks of the AI project manager (WS-A). Run after the engine's own sweep and daily run
// (index.js composes them with withOps), one project at a time; one failing project never stops the rest.
//
// Every 15 minutes (sweep):
//   - the AI's human PM follows the project's current project manager (lists, access and alerts match);
//   - test projects stay paused (test-projects.js), with AiPmProject.settings.isTest mirrored;
//   - DRAFTS_WAITING: a client draft older than Rules draftAlertHours (default 2) → one decision per
//     project per day, with the count and the oldest one's age, and an alert to the PM (working hours only);
//     closed by itself once no draft is that old any more;
//   - ALERT_FAILED: a PM alert in the last 24 hours reached nobody → one open decision per project (no
//     message: the alert channel is what is broken); closed by itself when no such alert is left.
//     Round 3: also when an alert went out only partly because the project manager has no WhatsApp
//     number (PARTIAL, email worked) → at most one decision per project manager per IST day (dedupeKey
//     alert-no-phone:<userId>:<date>, on the project of the newest such alert); closed by itself once
//     the person has a WhatsApp number or no such alert is left in the last 7 days.
// Once a day at the daily run hour (daily):
//   - PROJECT_PAST_DUE: the AI still runs a project whose planned end (AiPmProject.endDate, or the last
//     part's due date when that is later) has passed → one decision a day while none is open, with an
//     alert (Rules pastDueAlerts, on by default); closed by itself when the date moves or the AI stops.
// Decisions are AiPmEscalation rows (types below, plain strings), each in the project's run log.

import { ESCALATION_STATUS, OUTBOX_STATUS, PROJECT_STATUS, RUN_KIND } from "./constants.js";
import { atIst, istDateKey, isWorkingHours } from "./clock.js";
import { checkOutgoing } from "./guard.js";
import { listTestProjectIds } from "./test-projects.js";
import { phoneOf, plainRowReasons } from "./contacts.js";
import { HANDLING, createEventGate, decideHandling, eventKeyForType, handledByAiData } from "./event-handling.js"; // round 5 (P2)

export const OPS_ESCALATION_TYPE = Object.freeze({
  DRAFTS_WAITING: "DRAFTS_WAITING",
  PROJECT_PAST_DUE: "PROJECT_PAST_DUE",
  ALERT_FAILED: "ALERT_FAILED",
});

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const ALERT_FAILED_RAISE_MS = DAY_MS;
const ALERT_FAILED_KEEP_MS = 7 * DAY_MS;
const AUTO_RESOLVED = "AUTO_RESOLVED";
const NO_PHONE_KEY = "alert-no-phone:";

/** The WhatsApp delivery of a PM alert that failed because the person has no number, or null. */
const noPhoneDelivery = (row) =>
  (Array.isArray(row?.deliveries) ? row.deliveries : []).find(
    (delivery) => delivery && delivery.ok === false && String(delivery.channel || "").toUpperCase() === "WHATSAPP" && String(delivery.error || "").includes("no_phone")
  ) || null;

/** A PM alert that went out only partly (email worked) because WhatsApp had no number. */
export const isNoPhonePartial = (row) => row?.status === OUTBOX_STATUS.PARTIAL && Boolean(noPhoneDelivery(row));

const noPhonePmOf = (row) => noPhoneDelivery(row)?.recipient?.userId || row?.toUserId || null;
const pmIdOfNoPhoneKey = (dedupeKey) => String(dedupeKey || "").slice(NO_PHONE_KEY.length).split(":")[0] || null;

const isUniqueViolation = (error) => error?.code === "P2002" || /unique constraint/i.test(String(error?.message || ""));
const asDate = (value) => (value ? new Date(value) : null);
const settingsOf = (row) => (row?.settings && typeof row.settings === "object" && !Array.isArray(row.settings) ? row.settings : {});
const plural = (count, word, many = `${word}s`) => `${count} ${count === 1 ? word : many}`;

/** "3 hours", "1 day and 4 hours", "45 minutes". */
export const formatAge = (ms) => {
  const minutes = Math.max(0, Math.round(Number(ms) / 60000));
  if (minutes < 60) return plural(Math.max(1, minutes), "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return plural(hours, "hour");
  const days = Math.floor(hours / 24);
  const rest = hours - days * 24;
  return rest ? `${plural(days, "day")} and ${plural(rest, "hour")}` : plural(days, "day");
};

const dateText = (value) =>
  new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/** The planned end of an AI project: AiPmProject.endDate, or the latest part due date when later. */
export const plannedEnd = (aiProject, phases = []) => {
  let end = asDate(aiProject?.endDate);
  for (const phase of phases) {
    const due = asDate(phase?.dueDate);
    if (due && !Number.isNaN(due.getTime()) && (!end || due > end)) end = due;
  }
  return end && !Number.isNaN(end.getTime()) ? end : null;
};

/** True when the AI still runs the project and its planned end was before today (IST). */
export const isPastDue = (aiProject, phases, now) => {
  if (aiProject?.status !== PROJECT_STATUS.ACTIVE) return false;
  const end = plannedEnd(aiProject, phases);
  return Boolean(end) && end.getTime() < atIst(now, 0).getTime();
};

const groupBy = (rows, key) => {
  const map = new Map();
  for (const row of rows || []) {
    const value = row?.[key];
    if (!map.has(value)) map.set(value, []);
    map.get(value).push(row);
  }
  return map;
};

/**
 * @param {object} deps
 * @param {object} deps.prisma
 * @param {object} [deps.messenger]          messenger.enqueue sends the PM alert of a new decision
 * @param {() => Promise<object>} [deps.getRules]  live Rules (resolved settings)
 * @param {(aiProjectId: string) => Promise<any>} [deps.pauseProject]  engine.pause (run-logged, locked)
 * @param {() => Promise<string[]>} [deps.getTestProjectIds]
 */
export const createAiPmOps = ({ prisma, messenger = null, getRules = null, pauseProject = null, getTestProjectIds = null, notifyUser = null, now = () => new Date(), logger = console } = {}) => {
  const clock = () => new Date(now());
  // Round 5 (P2): the in-app notice of "AI and tell the manager" (Rules → Who handles each event).
  const eventGate = createEventGate({ prisma, notifyUser, logger });

  const readRules = async () => {
    try {
      return (typeof getRules === "function" ? await getRules() : null) || {};
    } catch (error) {
      logger.warn?.("[AI PM] ops: could not read the Rules:", error?.message || error);
      return {};
    }
  };

  const testIds = async () => {
    try {
      const ids = typeof getTestProjectIds === "function" ? await getTestProjectIds() : await listTestProjectIds({ prisma });
      return new Set(Array.isArray(ids) ? ids : []);
    } catch {
      return new Set();
    }
  };

  const runLog = async (aiProjectId, { trigger, changes = [], messages = [], escalations = [] }) => {
    const at = clock();
    try {
      await prisma.aiPmRunLog.create({
        data: { aiProjectId, kind: RUN_KIND.SWEEP, trigger, startedAt: at, finishedAt: at, read: {}, changes, messages, escalations },
      });
    } catch (error) {
      logger.warn?.("[AI PM] ops: could not write the run log:", error?.message || error);
    }
  };

  const loadProjects = async (statuses = [PROJECT_STATUS.ACTIVE, PROJECT_STATUS.PAUSED]) => {
    const aiProjects = await prisma.aiPmProject.findMany({
      where: { status: { in: statuses } },
      select: { id: true, projectId: true, status: true, humanPmId: true, endDate: true, settings: true, clientMessageMode: true },
    });
    const ids = [...new Set((aiProjects || []).map((row) => row.projectId).filter(Boolean))];
    const projects = ids.length ? await prisma.project.findMany({ where: { id: { in: ids } }, select: { id: true, title: true, managerId: true } }) : [];
    const byId = new Map((projects || []).map((project) => [project.id, project]));
    return (aiProjects || []).map((row) => ({ ...row, project: byId.get(row.projectId) || null }));
  };

  /**
   * A new decision (once per dedupeKey) with, when `alert`, a PM alert. → { row, created, handling }
   * Round 5 (P2): Rules → Who handles each event: "ai" writes the row closed (handled by the AI, no alert),
   * "ai_tell" keeps it open with one in-app notice (no WhatsApp, no email), "manager" as before.
   * `rules`: the resolved Rules when the caller has them (read here otherwise).
   */
  const raiseDecision = async (aiProject, spec, { alert = true, rules = null } = {}) => {
    const existing = await prisma.aiPmEscalation.findFirst({ where: { aiProjectId: aiProject.id, dedupeKey: spec.dedupeKey } });
    if (existing) return { row: existing, created: false };
    const inTable = Boolean(eventKeyForType(spec.type, { dedupeKey: spec.dedupeKey, eventKey: spec.eventKey }));
    const liveRules = rules || (inTable ? await readRules() : null);
    const gate = decideHandling(liveRules, spec);
    let row;
    try {
      row = await prisma.aiPmEscalation.create({
        data: {
          aiProjectId: aiProject.id,
          type: spec.type,
          title: spec.title,
          whatHappened: spec.whatHappened,
          triedSoFar: spec.triedSoFar || null,
          decisionNeeded: spec.decisionNeeded,
          dedupeKey: spec.dedupeKey,
          status: ESCALATION_STATUS.OPEN,
          ...(gate.handling === HANDLING.AI ? handledByAiData(clock(), gate) : {}),
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) return { row: await prisma.aiPmEscalation.findFirst({ where: { aiProjectId: aiProject.id, dedupeKey: spec.dedupeKey } }), created: false };
      throw error;
    }
    const at = clock().toISOString();
    const messages = [];
    const handled = gate.eventKey ? { event: gate.eventKey, handling: gate.handling } : {};
    if (gate.handling !== HANDLING.MANAGER) {
      if (gate.handling === HANDLING.AI_TELL) {
        const told = await eventGate.tellManager({ aiProject, project: aiProject.project || null, rules: liveRules, row });
        messages.push({ at, kind: "INFO_NOTICE", toRole: "PM", toUserId: told.userId, inApp: true, ...(told.notified ? {} : { skipped: "no_in_app_notice" }) });
      }
      await runLog(aiProject.id, {
        trigger: `ops:${spec.type.toLowerCase()}`,
        escalations: [{ at, id: row.id, type: spec.type, title: spec.title, dedupeKey: spec.dedupeKey, ...handled }],
        messages,
      });
      return { row, created: true, handling: gate.handling };
    }
    if (alert && messenger && typeof messenger.enqueue === "function") {
      const title = aiProject.project?.title || "a project";
      let subject = `[Catalance AI PM] ${spec.title}`;
      let body = [`Project: ${title}`, `What happened: ${spec.whatHappened}`, spec.triedSoFar ? `What the AI already tried: ${spec.triedSoFar}` : null, `Decision needed: ${spec.decisionNeeded}`]
        .filter(Boolean)
        .join("\n");
      // The PM must always be told: words the guard would block become a pointer to the dashboard.
      if (!checkOutgoing(`${subject}\n${body}`, { role: "PM" }).ok) {
        subject = `[Catalance AI PM] Needs your decision (${spec.type.toLowerCase().replace(/_/g, " ")})`;
        body = "The AI raised a decision. Please read it on the AI Project Manager page and decide the next step.";
      }
      try {
        const result = await messenger.enqueue(aiProject, { kind: "ESCALATION", toRole: "PM", subject, body, dedupeKey: `esc:${spec.dedupeKey}` });
        messages.push({ at, kind: "ESCALATION", toRole: "PM", outboxId: result?.outbox?.id || null, status: result?.status || result?.outbox?.status || null, ...(result?.skipped ? { skipped: result.skipped } : {}) });
      } catch (error) {
        logger.warn?.(`[AI PM] ops: alert for ${spec.type} failed:`, error?.message || error);
        messages.push({ at, kind: "ESCALATION", toRole: "PM", error: String(error?.message || error) });
      }
    }
    await runLog(aiProject.id, {
      trigger: `ops:${spec.type.toLowerCase()}`,
      escalations: [{ at, id: row.id, type: spec.type, title: spec.title, dedupeKey: spec.dedupeKey }],
      messages,
    });
    return { row, created: true };
  };

  const autoResolve = async (rows, why) => {
    let count = 0;
    for (const row of rows) {
      try {
        await prisma.aiPmEscalation.update({
          where: { id: row.id },
          data: { status: ESCALATION_STATUS.RESOLVED, pmDecision: AUTO_RESOLVED, pmInstruction: why, resolvedAt: clock() },
        });
        await runLog(row.aiProjectId, { trigger: `ops:${String(row.type || "").toLowerCase()}_closed`, changes: [{ at: clock().toISOString(), entity: "escalation", id: row.id, type: row.type, set: { status: ESCALATION_STATUS.RESOLVED }, why }] });
        count += 1;
      } catch (error) {
        logger.warn?.("[AI PM] ops: could not close a decision:", error?.message || error);
      }
    }
    return count;
  };

  const openOfType = async (type, aiProjectIds) =>
    aiProjectIds.length
      ? prisma.aiPmEscalation.findMany({
          where: { aiProjectId: { in: aiProjectIds }, type, status: ESCALATION_STATUS.OPEN },
          select: { id: true, aiProjectId: true, type: true, dedupeKey: true, createdAt: true },
        })
      : [];

  // ---------------------------------------------------------------- checks

  /** AiPmProject.humanPmId = Project.managerId whenever the project has a project manager. */
  const followProjectManagers = async (projects) => {
    let changed = 0;
    for (const aiProject of projects) {
      const managerId = aiProject.project?.managerId || null;
      if (!managerId || managerId === aiProject.humanPmId) continue;
      try {
        await prisma.aiPmProject.update({ where: { id: aiProject.id }, data: { humanPmId: managerId } });
        await runLog(aiProject.id, {
          trigger: "ops:follow_project_manager",
          changes: [{ at: clock().toISOString(), entity: "project", id: aiProject.id, set: { humanPmId: managerId }, why: "the project's project manager changed: alerts and access follow them" }],
        });
        aiProject.humanPmId = managerId;
        changed += 1;
      } catch (error) {
        logger.warn?.(`[AI PM] ops: could not update the human PM of ${aiProject.id}:`, error?.message || error);
      }
    }
    return changed;
  };

  /** Test projects: the AI stays paused and the flag is mirrored on the AI project. */
  const enforceTestProjects = async (projects, tests) => {
    let paused = 0;
    for (const aiProject of projects) {
      if (!tests.has(aiProject.projectId)) continue;
      try {
        if (aiProject.status === PROJECT_STATUS.ACTIVE) {
          if (typeof pauseProject === "function") await pauseProject(aiProject.id);
          else await prisma.aiPmProject.update({ where: { id: aiProject.id }, data: { status: PROJECT_STATUS.PAUSED } });
          aiProject.status = PROJECT_STATUS.PAUSED;
          paused += 1;
        }
        const fresh = await prisma.aiPmProject.findUnique({ where: { id: aiProject.id }, select: { settings: true } });
        const settings = settingsOf(fresh);
        if (settings.isTest !== true) await prisma.aiPmProject.update({ where: { id: aiProject.id }, data: { settings: { ...settings, isTest: true } } });
      } catch (error) {
        logger.warn?.(`[AI PM] ops: could not keep test project ${aiProject.id} paused:`, error?.message || error);
      }
    }
    return paused;
  };

  const checkDraftsWaiting = async (projects, tests, rules) => {
    const at = clock();
    const hours = Number.isFinite(Number(rules.draftAlertHours)) && Number(rules.draftAlertHours) > 0 ? Number(rules.draftAlertHours) : 2;
    const active = projects.filter((row) => row.status === PROJECT_STATUS.ACTIVE && !tests.has(row.projectId));
    const ids = active.map((row) => row.id);
    if (!ids.length) return { raised: 0, closed: 0 };
    const drafts = await prisma.aiPmOutbox.findMany({
      where: { aiProjectId: { in: ids }, status: OUTBOX_STATUS.DRAFT, toRole: "CLIENT" },
      select: { id: true, aiProjectId: true, createdAt: true },
    });
    const byProject = groupBy(drafts, "aiProjectId");
    const cutoff = at.getTime() - hours * HOUR_MS;
    const dateKey = istDateKey(at);
    const late = new Set();
    let raised = 0;
    const inHours = isWorkingHours(at, { startHour: rules.workStartHour, endHour: rules.workEndHour });
    for (const aiProject of active) {
      const rows = byProject.get(aiProject.id) || [];
      const old = rows.filter((row) => asDate(row.createdAt)?.getTime() <= cutoff);
      if (!old.length) continue;
      late.add(aiProject.id);
      if (!inHours) continue;
      const oldest = Math.min(...old.map((row) => asDate(row.createdAt).getTime()));
      const count = rows.length;
      try {
        const result = await raiseDecision(aiProject, {
          type: OPS_ESCALATION_TYPE.DRAFTS_WAITING,
          dedupeKey: `drafts-waiting:${dateKey}`,
          title: "Client messages are waiting for your check",
          whatHappened: `${plural(count, "client message")} ${count === 1 ? "is" : "are"} waiting as a draft. The oldest has waited ${formatAge(at.getTime() - oldest)}.`,
          triedSoFar: "The AI wrote them and kept them as drafts, because client messages on this project wait for a person's check.",
          decisionNeeded: "Open the project, check the drafts and press Send now, or switch client messages to automatic.",
        });
        if (result.created) raised += 1;
      } catch (error) {
        logger.warn?.(`[AI PM] ops: drafts check failed for ${aiProject.id}:`, error?.message || error);
      }
    }
    // Open decisions close once no draft is that old any more; an earlier day's one is replaced by today's.
    const open = (await openOfType(OPS_ESCALATION_TYPE.DRAFTS_WAITING, ids)) || [];
    const todayKey = `drafts-waiting:${dateKey}`;
    const todayOpen = new Set(open.filter((row) => row.dedupeKey === todayKey).map((row) => row.aiProjectId));
    let closed = await autoResolve(
      open.filter((row) => !late.has(row.aiProjectId)),
      "No client draft is waiting that long any more."
    );
    closed += await autoResolve(
      open.filter((row) => late.has(row.aiProjectId) && row.dedupeKey !== todayKey && todayOpen.has(row.aiProjectId)),
      "Replaced by today's reminder about the same drafts."
    );
    return { raised, closed };
  };

  const checkFailedAlerts = async (projects) => {
    const at = clock();
    const ids = projects.map((row) => row.id);
    if (!ids.length) return { raised: 0, closed: 0 };
    const all = await prisma.aiPmOutbox.findMany({
      where: { aiProjectId: { in: ids }, toRole: "PM", status: { in: [OUTBOX_STATUS.FAILED, OUTBOX_STATUS.PARTIAL] }, createdAt: { gte: new Date(at.getTime() - ALERT_FAILED_KEEP_MS) } },
      select: { id: true, aiProjectId: true, createdAt: true, deliveries: true, error: true, status: true, toRole: true, toUserId: true },
    });
    const rows = (all || []).filter((row) => row.status === OUTBOX_STATUS.FAILED);
    const byProject = groupBy(rows, "aiProjectId");
    const openAll = (await openOfType(OPS_ESCALATION_TYPE.ALERT_FAILED, ids)) || [];
    const open = openAll.filter((row) => !String(row.dedupeKey || "").startsWith(NO_PHONE_KEY));
    const openByProject = new Set((open || []).map((row) => row.aiProjectId));
    const dateKey = istDateKey(at);
    let raised = 0;
    for (const aiProject of projects) {
      const failed = byProject.get(aiProject.id) || [];
      const recent = failed.filter((row) => asDate(row.createdAt)?.getTime() >= at.getTime() - ALERT_FAILED_RAISE_MS);
      if (!recent.length || openByProject.has(aiProject.id)) continue;
      const reasons = [...new Set(recent.flatMap((row) => plainRowReasons(row)))].slice(0, 3);
      try {
        const result = await raiseDecision(
          aiProject,
          {
            type: OPS_ESCALATION_TYPE.ALERT_FAILED,
            dedupeKey: `alert-failed:${dateKey}`,
            title: "Alerts about this project reach nobody",
            whatHappened: `${plural(recent.length, "alert")} to the project manager could not be delivered on WhatsApp or email. ${reasons.join(" ")}`.trim(),
            triedSoFar: "The AI tried the project manager and the team contacts set in AI PM Control → Rules.",
            decisionNeeded: "Fix the contact details (the person's profile, or the team numbers in AI PM Control → Rules), then press Retry under Failed deliveries on the AI Project Manager page.",
          },
          { alert: false }
        );
        if (result.created) raised += 1;
      } catch (error) {
        logger.warn?.(`[AI PM] ops: failed-alert check failed for ${aiProject.id}:`, error?.message || error);
      }
    }
    let closed = await autoResolve(
      (open || []).filter((row) => !(byProject.get(row.aiProjectId) || []).length),
      "The alerts that failed were sent again or are older than 7 days."
    );
    const noPhone = await checkNoPhoneAlerts(projects, (all || []).filter(isNoPhonePartial), openAll.filter((row) => String(row.dedupeKey || "").startsWith(NO_PHONE_KEY)));
    raised += noPhone.raised;
    closed += noPhone.closed;
    return { raised, closed };
  };

  /** Does this person have a WhatsApp number now? null when it cannot be read. */
  const hasPhoneNow = async (userId) => {
    if (!userId || typeof prisma.user?.findUnique !== "function") return null;
    try {
      const user = await prisma.user.findUnique({ where: { id: userId }, select: { phoneNumber: true, phone: true } });
      return user ? Boolean(phoneOf(user)) : null;
    } catch {
      return null;
    }
  };

  /**
   * Round 3: PM alerts that reached the person by email only, because they have no WhatsApp number →
   * one ALERT_FAILED decision per project manager per IST day (no message: email already told them).
   */
  const checkNoPhoneAlerts = async (projects, partialRows, openRows) => {
    const at = clock();
    const dateKey = istDateKey(at);
    const byId = new Map(projects.map((row) => [row.id, row]));
    const recent = partialRows.filter((row) => asDate(row.createdAt)?.getTime() >= at.getTime() - ALERT_FAILED_RAISE_MS);
    const byPm = new Map();
    for (const row of recent) {
      const pmId = noPhonePmOf(row);
      if (!pmId) continue;
      if (!byPm.has(pmId)) byPm.set(pmId, []);
      byPm.get(pmId).push(row);
    }
    const phoneNow = new Map();
    const phoneOfPm = async (pmId) => {
      if (!phoneNow.has(pmId)) phoneNow.set(pmId, await hasPhoneNow(pmId));
      return phoneNow.get(pmId);
    };
    let raised = 0;
    for (const [pmId, list] of byPm) {
      try {
        if (openRows.some((row) => pmIdOfNoPhoneKey(row.dedupeKey) === pmId)) continue;
        const dedupeKey = `${NO_PHONE_KEY}${pmId}:${dateKey}`;
        if (await prisma.aiPmEscalation.findFirst({ where: { type: OPS_ESCALATION_TYPE.ALERT_FAILED, dedupeKey } })) continue;
        if ((await phoneOfPm(pmId)) === true) continue;
        const newest = [...list].sort((a, b) => asDate(b.createdAt).getTime() - asDate(a.createdAt).getTime())[0];
        const aiProject = byId.get(newest.aiProjectId);
        if (!aiProject) continue;
        const name = String(noPhoneDelivery(newest)?.recipient?.name || "").trim() || "The project manager";
        const projectCount = new Set(list.map((row) => row.aiProjectId)).size;
        const result = await raiseDecision(
          aiProject,
          {
            type: OPS_ESCALATION_TYPE.ALERT_FAILED,
            dedupeKey,
            title: "Alerts reach the project manager by email only",
            whatHappened: `${name} has no WhatsApp number, so ${plural(list.length, "alert")}${projectCount > 1 ? ` on ${projectCount} projects` : ""} went by email only in the last 24 hours.`,
            triedSoFar: "The AI sent the alerts by email. WhatsApp had no number to send to, and no team WhatsApp number is set in AI PM Control → Rules.",
            decisionNeeded: "Ask an admin to add the project manager's WhatsApp number (Admin → Project managers), or set a team WhatsApp number in AI PM Control → Rules.",
          },
          { alert: false }
        );
        if (result.created) raised += 1;
      } catch (error) {
        logger.warn?.("[AI PM] ops: no-WhatsApp check failed:", error?.message || error);
      }
    }
    // Closed once the person has a number, or no such alert of the project is left in the last 7 days.
    const left = new Set(partialRows.map((row) => row.aiProjectId));
    const toClose = [];
    for (const row of openRows) {
      const pmId = pmIdOfNoPhoneKey(row.dedupeKey);
      if (!left.has(row.aiProjectId) || (pmId && (await phoneOfPm(pmId)) === true)) toClose.push(row);
    }
    const closed = await autoResolve(toClose, "The project manager has a WhatsApp number now, or no alert went by email only in the last 7 days.");
    return { raised, closed };
  };

  const checkPastDue = async (projects, tests, rules) => {
    const at = clock();
    const ids = projects.map((row) => row.id);
    if (!ids.length) return { raised: 0, closed: 0 };
    const phases = await prisma.aiPmPhase.findMany({ where: { aiProjectId: { in: ids } }, select: { aiProjectId: true, dueDate: true } });
    const phasesByProject = groupBy(phases, "aiProjectId");
    const open = await openOfType(OPS_ESCALATION_TYPE.PROJECT_PAST_DUE, ids);
    const openByProject = new Set((open || []).map((row) => row.aiProjectId));
    const dateKey = istDateKey(at);
    const pastDue = new Set();
    let raised = 0;
    for (const aiProject of projects) {
      if (tests.has(aiProject.projectId)) continue;
      const list = phasesByProject.get(aiProject.id) || [];
      if (!isPastDue(aiProject, list, at)) continue;
      pastDue.add(aiProject.id);
      if (rules.pastDueAlerts === false || openByProject.has(aiProject.id)) continue;
      const end = plannedEnd(aiProject, list);
      try {
        const result = await raiseDecision(aiProject, {
          type: OPS_ESCALATION_TYPE.PROJECT_PAST_DUE,
          dedupeKey: `past-due:${dateKey}`,
          title: "The project is past its end date",
          whatHappened: `The planned end date was ${dateText(end)}. The AI is still running the project.`,
          triedSoFar: "The AI keeps sending the daily tasks and updates as usual.",
          decisionNeeded: "Agree a new date with the client and move the last part's due date, mark the work delivered, or pause the AI.",
        }, { rules }); // round 5 (P2): Who handles each event → "Project is past its end date"
        if (result.created) raised += 1;
      } catch (error) {
        logger.warn?.(`[AI PM] ops: past-due check failed for ${aiProject.id}:`, error?.message || error);
      }
    }
    const closed = await autoResolve(
      (open || []).filter((row) => !pastDue.has(row.aiProjectId)),
      "The project is no longer past its end date, or the AI is no longer running it."
    );
    return { raised, closed };
  };

  const step = async (summary, name, fn) => {
    try {
      summary[name] = await fn();
    } catch (error) {
      summary.errors = (summary.errors || 0) + 1;
      logger.error?.(`[AI PM] ops ${name} failed:`, error?.message || error);
    }
  };

  /** Every 15 minutes, after the engine's sweep. Never throws. */
  const sweep = async () => {
    const summary = {};
    let projects = [];
    try {
      projects = await loadProjects();
    } catch (error) {
      logger.error?.("[AI PM] ops: could not load the AI projects:", error?.message || error);
      return { errors: 1 };
    }
    const [rules, tests] = await Promise.all([readRules(), testIds()]);
    await step(summary, "followedProjectManager", () => followProjectManagers(projects));
    await step(summary, "testPaused", () => enforceTestProjects(projects, tests));
    await step(summary, "draftsWaiting", () => checkDraftsWaiting(projects, tests, rules));
    await step(summary, "alertFailed", () => checkFailedAlerts(projects));
    return summary;
  };

  /** Once a day at the daily run hour, after the engine's daily runs. Never throws. */
  const daily = async () => {
    const summary = {};
    let projects = [];
    try {
      projects = await loadProjects();
    } catch (error) {
      logger.error?.("[AI PM] ops: could not load the AI projects:", error?.message || error);
      return { errors: 1 };
    }
    const [rules, tests] = await Promise.all([readRules(), testIds()]);
    await step(summary, "pastDue", () => checkPastDue(projects, tests, rules));
    return summary;
  };

  return { sweep, daily, raiseDecision };
};

/**
 * The engine facade with the operations checks added after its own sweep and daily runs (the engine's
 * results are returned unchanged; the checks' summary is on sweep's result as `ops`).
 */
export const withOps = (engine, ops) => {
  if (!engine || !ops) return engine;
  return {
    ...engine,
    ops,
    sweep: async (...args) => {
      const summary = await engine.sweep(...args);
      try {
        const result = await ops.sweep();
        if (summary && typeof summary === "object") summary.ops = result;
      } catch (error) {
        console.error("[AI PM] ops sweep failed:", error?.message || error);
      }
      return summary;
    },
    runDailyAll: async (...args) => {
      const results = await engine.runDailyAll(...args);
      try {
        await ops.daily();
      } catch (error) {
        console.error("[AI PM] ops daily check failed:", error?.message || error);
      }
      return results;
    },
  };
};

/** Flags for the AI PM lists: { [aiProjectId]: { isTest, pastDue, failedAlerts } }. Never throws. */
export const loadOpsFlags = async ({ prisma, aiProjects = [], now = new Date(), testProjectIds = null }) => {
  const flags = {};
  const ids = aiProjects.map((row) => row.id);
  if (!ids.length) return flags;
  const tests = new Set(Array.isArray(testProjectIds) ? testProjectIds : await listTestProjectIds({ prisma }).catch(() => []));
  const [phases, failed] = await Promise.all([
    prisma.aiPmPhase.findMany({ where: { aiProjectId: { in: ids } }, select: { aiProjectId: true, dueDate: true } }).catch(() => []),
    prisma.aiPmOutbox
      .findMany({
        where: { aiProjectId: { in: ids }, toRole: "PM", status: { in: [OUTBOX_STATUS.FAILED, OUTBOX_STATUS.PARTIAL] }, createdAt: { gte: new Date(new Date(now).getTime() - ALERT_FAILED_KEEP_MS) } },
        select: { aiProjectId: true },
      })
      .catch(() => []),
  ]);
  const phasesByProject = groupBy(phases, "aiProjectId");
  const failedByProject = groupBy(failed, "aiProjectId");
  for (const row of aiProjects) {
    flags[row.id] = {
      isTest: tests.has(row.projectId) || settingsOf(row).isTest === true,
      pastDue: isPastDue(row, phasesByProject.get(row.id) || [], now),
      failedAlerts: (failedByProject.get(row.id) || []).length,
    };
  }
  return flags;
};

export const __testables = { groupBy, ALERT_FAILED_KEEP_MS, ALERT_FAILED_RAISE_MS };
