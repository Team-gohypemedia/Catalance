// PM portal pages for one expert and one client (round 3, agent G; round 7, S3).
//
// GET /api/pm/experts/:id/work  -> { data: { expert, projects, lateTasks, avgReplyHours, replyCount, replyWindowDays, load } }
// GET /api/pm/experts/load?ids= -> { data: { [expertId]: { active, limit, over } } }  (Find experts cards)
// GET /api/pm/clients/:id       -> { data: { client, projects, pendingApprovals, payments } }
//
// Who sees what: ADMIN is the lead PM and sees every project; a PROJECT_MANAGER sees only the projects
// whose managerId is them (the same rule as the PM project endpoints, pm.module.controller.js
// ensureAssignedPm). The expert's load counts every active project (it is a warning about the expert, not
// about the viewer's projects).
//
// Project health comes from modules/projects/project-health.js (the numbers Home shows) and the load from
// lib/expert-load.js (the same limit as "open to work", which the admin sets per expert).
//
// round 7 (S3): the expert page also gets the expert's photo and services, and each project's part of the
// work plan, end date, tasks done and who manages it; the reply time is over the last 30 days. The client
// page gets the client's email and phone masked (ai-pm/contacts.js, as the portal masks them elsewhere),
// what is still to pay, the payment link of the payment due now and the next payment.

import { asyncHandler } from "../utils/async-handler.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import { resolveChatSenderKind, SENDER_KIND } from "../lib/chat-sender-kind.js";
import { CHAT_SIDE, isChatMessageVisibleToSide } from "../lib/chat-message-scope.js";
import { OPEN_TO_WORK_MIN_ACTIVE_PROJECT_COUNT } from "../lib/freelancer-open-to-work.js";
import { getExpertLoad } from "../lib/expert-load.js";
import { gstFor, resolveProjectPaymentPlan } from "../modules/projects/project-payment-plan.js";
import { loadProjectHealth, mergeTaskLists, projectSop } from "../modules/projects/project-health.js";
import { maskEmail, maskedPhoneOf } from "../modules/ai-pm/contacts.js";
import { istDateKey } from "../modules/ai-pm/clock.js";
import { getSopFromTitle } from "../../../src/shared/data/sopTemplates.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
// round 7 (S3): the expert's average reply time is over the last 30 days (was 60).
export const REPLY_WINDOW_DAYS = 30;
export const MIN_REPLIES = 3;
const MAX_PROJECTS = 200;
const MAX_MESSAGES = 5000;
const MAX_LATE_TASKS = 20;
const MAX_LOAD_IDS = 100;
const MAX_SERVICES = 5;
const TASK_TITLES_SHOWN = 3;

const normalizeText = (value) => String(value ?? "").trim();
const upper = (value) => normalizeText(value).toUpperCase();
const toTime = (value) => {
  if (value === null || value === undefined || value === "") return NaN;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(time) ? time : NaN;
};
const toIsoOrNull = (value) => {
  const time = toTime(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
};
const uniqueIds = (values) =>
  Array.from(new Set((Array.isArray(values) ? values : []).map((value) => normalizeText(value)).filter(Boolean)));

const roleList = (user) => [upper(user?.role), ...(Array.isArray(user?.roles) ? user.roles.map(upper) : [])];
const hasFreelancerRole = (user) => roleList(user).includes("FREELANCER");
const isActiveAdmin = (user) => upper(user?.status) === "ACTIVE" && roleList(user).includes("ADMIN");

// ------------------------------------------------------------------------------------------ load

const readLoad = (loads, id) => {
  const raw = loads instanceof Map ? loads.get(id) : loads?.[id];
  if (!raw || typeof raw !== "object") return null;
  const active = Number(raw.active);
  const limit = Number(raw.limit);
  if (!Number.isFinite(active)) return null;
  return {
    active,
    limit: Number.isFinite(limit) ? limit : OPEN_TO_WORK_MIN_ACTIVE_PROJECT_COUNT,
    over: typeof raw.over === "boolean" ? raw.over : Number.isFinite(limit) && active > limit,
  };
};

// Test seam: node:test swaps these for fakes. The app always uses the real ones.
const REAL_DEPS = Object.freeze({
  prisma,
  now: () => new Date(),
  loadProjectHealth,
  getExpertLoad,
});
let deps = REAL_DEPS;
export const __setPmPeopleDepsForTests = (overrides = {}) => {
  deps = { ...REAL_DEPS, ...overrides };
};
export const __resetPmPeopleDepsForTests = () => {
  deps = REAL_DEPS;
};

// ------------------------------------------------------------------------------------------ viewer

const loadViewer = async (db, req) => {
  const userId = normalizeText(req.user?.id || req.user?.sub);
  if (!userId) throw new AppError("Authentication required", 401);
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, roles: true, status: true },
  });
  return { id: userId, isLead: isActiveAdmin(user) };
};

// round 4 (D): deleted / cancelled projects are left out
const projectScopeFor = (viewer) => (viewer.isLead ? { deletedAt: null } : { managerId: viewer.id, deletedAt: null });

// ------------------------------------------------------------------------------------------ health

const STATUS_ORDER = Object.freeze({ STUCK: 0, LATE: 1, ON_TRACK: 2, PAUSED: 3, FINISHED: 4 });
const RAW_ORDER = Object.freeze({ IN_PROGRESS: 2, AWAITING_PAYMENT: 2, OPEN: 2, PAUSED: 3, DRAFT: 4, COMPLETED: 5 });

const loadHealthByProject = async (db, viewer, projectIds, now) => {
  const byId = new Map();
  if (!projectIds.length) return byId;
  const scope = viewer.isLead ? { projectIds, all: true } : { projectIds, managerId: viewer.id };
  const rows = await deps.loadProjectHealth(db, scope, { now });
  const wanted = new Set(projectIds);
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = normalizeText(row?.project?.id ?? row?.projectId);
    // Only this page's projects, whatever else the loader returns.
    if (id && wanted.has(id) && row?.health) byId.set(id, row.health);
  }
  return byId;
};

const countOf = (value) => Math.max(0, Math.floor(Number(value) || 0));

/** The health fields the two pages show (round 7: also the end date, tasks done and who manages it). */
const shortHealth = (health) =>
  health
    ? {
        status: health.status || null,
        reason: health.reason || "",
        waitingOn: health.waitingOn || "NONE",
        daysWaiting: Number(health.daysWaiting) || 0,
        progressPercent: Number.isFinite(Number(health.progressPercent)) ? Number(health.progressPercent) : null,
        // round 7 (S3): the same numbers and names as the Home line.
        tasks: health.tasks
          ? { total: countOf(health.tasks.total), done: countOf(health.tasks.done), late: countOf(health.tasks.late) }
          : null,
        endDate: toIsoOrNull(health.endDate),
        managedBy: health.managedBy
          ? {
              mode: upper(health.managedBy.mode) === "AI" ? "AI" : "HUMAN",
              pmId: normalizeText(health.managedBy.pmId) || null,
              pmName: normalizeText(health.managedBy.pmName) || null,
            }
          : null,
      }
    : null;

/** Stuck first, then late, on track, paused and finished; then the longest wait first. */
export const sortProjectRows = (rows) =>
  [...rows].sort((left, right) => {
    const leftOrder = left.health ? STATUS_ORDER[left.health.status] ?? 5 : RAW_ORDER[upper(left.rawStatus)] ?? 5;
    const rightOrder = right.health ? STATUS_ORDER[right.health.status] ?? 5 : RAW_ORDER[upper(right.rawStatus)] ?? 5;
    if (leftOrder !== rightOrder) return leftOrder - rightOrder;
    return (right.health?.daysWaiting || 0) - (left.health?.daysWaiting || 0);
  });

/** The expert's late tasks (tasks led by the client or the PM are left out), oldest due date first. */
export const collectLateTasks = (projects, healthById) =>
  projects
    .flatMap((project) => {
      const health = healthById.get(project.id);
      const late = Array.isArray(health?.lateTasks) ? health.lateTasks : [];
      return late
        .filter((task) => !task?.role || upper(task.role) === "EXPERT")
        .map((task) => ({
          projectId: project.id,
          projectTitle: project.title || "Project",
          title: normalizeText(task?.title) || "Task",
          dueDate: toIsoOrNull(task?.dueDate),
        }));
    })
    .sort((left, right) => (toTime(left.dueDate) || Infinity) - (toTime(right.dueDate) || Infinity))
    .slice(0, MAX_LATE_TASKS);

// ------------------------------------------------------------------------------------------ part of the plan

/**
 * round 7 (S3): the part of the work plan a project is on, read from the same merged task list as the
 * health (project-health.js mergeTaskLists: the SOP tasks with the AI's tasks when the AI runs it). It is the
 * first part, in plan order, with a task still open (not done, cancelled or on hold).
 * project: { title, customSop, completedTasks, verifiedTasks, aiPm?: { tasks, phases } }
 * -> { number, total, name, allDone } | null (no work plan, or a plan with no tasks)
 */
export const currentPartOf = (project = {}) => {
  const sop = projectSop(project);
  const phases = (Array.isArray(sop?.phases) ? sop.phases : []).filter(
    (phase) => phase && phase.id !== undefined && phase.id !== null
  );
  if (!phases.length) return null;
  const tasks = mergeTaskLists({
    sop,
    completedTasks: project.completedTasks,
    verifiedTasks: project.verifiedTasks,
    aiTasks: project.aiPm ? project.aiPm.tasks || [] : [],
    aiPhases: project.aiPm ? project.aiPm.phases || [] : [],
  }).filter((task) => !task.extra);
  if (!tasks.length) return null;
  const open = new Set(
    tasks.filter((task) => !task.done && !task.cancelled && !task.held).map((task) => normalizeText(task.phaseId))
  );
  const index = phases.findIndex((phase) => open.has(normalizeText(phase.id)));
  const at = index === -1 ? phases.length - 1 : index;
  const phase = phases[at];
  return {
    number: at + 1,
    total: phases.length,
    name: normalizeText(phase?.name || phase?.title) || `Part ${at + 1}`,
    allDone: index === -1,
  };
};

// ------------------------------------------------------------------------------------------ reply time

const PROMPT_KINDS = new Set([SENDER_KIND.CLIENT, SENDER_KIND.PM, SENDER_KIND.AI]);

/**
 * Average hours the expert takes to answer. threads: [{ people, messages }], where people is what
 * resolveChatSenderKind takes ({ ownerId, freelancerId, managerId, humanPmId }) and messages are
 * { senderId, senderName, content, createdAt }.
 * One reply = the expert's next message after a message from the client or the project manager (the AI
 * project manager included: it is the PM on an AI-run project); it is timed from the first message the
 * expert had not answered yet, so three quick client messages and one answer count once. Messages private
 * to the client ("[SCOPE:CLIENT]") are not something the expert could answer.
 * Waits the expert has not answered yet are not counted. -> { avgHours (1 decimal) | null, replies }
 */
export const computeAverageReplyHours = (threads, { minReplies = MIN_REPLIES } = {}) => {
  const samples = [];
  for (const thread of Array.isArray(threads) ? threads : []) {
    const messages = (Array.isArray(thread?.messages) ? thread.messages : [])
      .filter((message) => Number.isFinite(toTime(message?.createdAt)))
      .sort((left, right) => toTime(left.createdAt) - toTime(right.createdAt));
    let waitingSince = null;
    for (const message of messages) {
      const kind = resolveChatSenderKind(message, thread.people || {});
      const at = toTime(message.createdAt);
      if (kind === SENDER_KIND.EXPERT) {
        if (waitingSince !== null) samples.push((at - waitingSince) / HOUR_MS);
        waitingSince = null;
      } else if (PROMPT_KINDS.has(kind) && waitingSince === null && isChatMessageVisibleToSide(message, CHAT_SIDE.FREELANCER)) {
        waitingSince = at;
      }
    }
  }
  if (samples.length < minReplies) return { avgHours: null, replies: samples.length };
  const mean = samples.reduce((sum, hours) => sum + hours, 0) / samples.length;
  return { avgHours: Math.round(mean * 10) / 10, replies: samples.length };
};

/** The project id of a project chat key ("CHAT:<projectId>:<ownerId>:<expertId>" or "project:<projectId>"). */
const chatKeyParts = (service) => {
  const text = normalizeText(service);
  if (text.startsWith("project:")) return { projectId: text.slice("project:".length), expertId: null };
  const parts = text.split(":");
  if (parts[0] === "CHAT" && parts.length >= 4) return { projectId: parts[1], expertId: parts[3] || null };
  return { projectId: null, expertId: null };
};

const loadReplyThreads = async (db, projects, expertId, now) => {
  if (!projects.length) return [];
  const byId = new Map(projects.map((project) => [project.id, project]));
  const conversations = await db.chatConversation.findMany({
    where: {
      OR: projects.flatMap((project) => [
        { service: { startsWith: `CHAT:${project.id}:` } },
        { service: `project:${project.id}` },
      ]),
    },
    select: { id: true, service: true },
  });
  // A project chat with another expert (one who was replaced) is not this expert's chat.
  const mine = (conversations || []).filter((conversation) => {
    const { projectId, expertId: chatExpertId } = chatKeyParts(conversation.service);
    return byId.has(projectId) && (!chatExpertId || chatExpertId === expertId);
  });
  if (!mine.length) return [];
  const since = new Date(now.getTime() - REPLY_WINDOW_DAYS * DAY_MS);
  const rows = await db.chatMessage.findMany({
    where: { conversationId: { in: mine.map((conversation) => conversation.id) }, createdAt: { gte: since }, deleted: false },
    select: { conversationId: true, senderId: true, senderName: true, content: true, createdAt: true },
    orderBy: { createdAt: "desc" },
    take: MAX_MESSAGES,
  });
  const messagesByConversation = new Map();
  for (const row of rows || []) {
    const list = messagesByConversation.get(row.conversationId) || [];
    list.push(row);
    messagesByConversation.set(row.conversationId, list);
  }
  return mine.map((conversation) => {
    const project = byId.get(chatKeyParts(conversation.service).projectId);
    return {
      people: {
        ownerId: project.ownerId,
        freelancerId: expertId,
        managerId: project.managerId,
        humanPmId: project.aiPm?.humanPmId || null,
      },
      messages: messagesByConversation.get(conversation.id) || [],
    };
  });
};

// ------------------------------------------------------------------------------------------ expert page

// round 7 (S3): the AI task and part fields mergeTaskLists reads (the same as project-health.js loads).
const PLAN_AI_TASK_SELECT = Object.freeze({
  id: true,
  phaseId: true,
  sopTaskKey: true,
  isChangeRequest: true,
  title: true,
  order: true,
  status: true,
  waitingOn: true,
  dueDate: true,
  completedAt: true,
  verifiedAt: true,
  clientApprovedAt: true,
  createdAt: true,
  updatedAt: true,
});
const PLAN_AI_PHASE_SELECT = Object.freeze({ id: true, sopPhaseId: true, name: true, order: true, status: true, dueDate: true });

export const getPmExpertWork = asyncHandler(async (req, res) => {
  const db = deps.prisma;
  const viewer = await loadViewer(db, req);
  const expertId = normalizeText(req.params?.id);
  if (!expertId) throw new AppError("Expert ID is required.", 400);

  const expert = await db.user.findUnique({
    where: { id: expertId },
    select: {
      id: true,
      fullName: true,
      avatar: true,
      role: true,
      roles: true,
      freelancerProfile: { select: { services: true } },
    },
  });
  if (!expert || !hasFreelancerRole(expert)) throw new AppError("Expert not found.", 404);

  const now = deps.now();
  const projects = await db.project.findMany({
    where: { ...projectScopeFor(viewer), proposals: { some: { freelancerId: expertId, status: "ACCEPTED" } } },
    select: {
      id: true,
      title: true,
      status: true,
      ownerId: true,
      managerId: true,
      // round 7 (S3): the work plan, for the part each project is on.
      customSop: true,
      completedTasks: true,
      verifiedTasks: true,
      owner: { select: { id: true, fullName: true } },
      aiPm: {
        select: {
          humanPmId: true,
          tasks: { select: PLAN_AI_TASK_SELECT },
          phases: { select: PLAN_AI_PHASE_SELECT, orderBy: { order: "asc" } },
        },
      },
    },
    orderBy: { updatedAt: "desc" },
    take: MAX_PROJECTS,
  });
  const projectIds = projects.map((project) => project.id);

  const [healthById, threads, loads] = await Promise.all([
    loadHealthByProject(db, viewer, projectIds, now),
    loadReplyThreads(db, projects, expertId, now),
    deps.getExpertLoad(db, [expertId]),
  ]);

  const partOf = (project) => {
    try {
      return currentPartOf(project);
    } catch {
      return null; // a broken work plan on one project must not hide the page
    }
  };

  const rows = sortProjectRows(
    projects.map((project) => ({
      id: project.id,
      title: project.title || "Project",
      rawStatus: project.status || null,
      health: shortHealth(healthById.get(project.id)),
      part: partOf(project),
      // So the page can link to the client's page.
      client: project.owner ? { id: project.owner.id, name: project.owner.fullName || "Client" } : null,
    }))
  );
  const reply = computeAverageReplyHours(threads);

  res.json({
    data: {
      expert: {
        id: expert.id,
        name: expert.fullName || "Expert",
        avatar: normalizeText(expert.avatar) || null,
        services: uniqueIds(expert.freelancerProfile?.services).slice(0, MAX_SERVICES),
      },
      projects: rows,
      lateTasks: collectLateTasks(projects, healthById),
      avgReplyHours: reply.avgHours,
      replyCount: reply.replies,
      replyWindowDays: REPLY_WINDOW_DAYS,
      load: readLoad(loads, expertId) || { active: 0, limit: OPEN_TO_WORK_MIN_ACTIVE_PROJECT_COUNT, over: false },
    },
  });
});

/** Loads for the Find experts cards: ?ids=a,b,c (at most 100). A warning only; it never blocks an invite. */
export const getPmExpertLoads = asyncHandler(async (req, res) => {
  const db = deps.prisma;
  await loadViewer(db, req);
  const ids = uniqueIds(String(req.query?.ids || "").split(",")).slice(0, MAX_LOAD_IDS);
  const loads = ids.length ? await deps.getExpertLoad(db, ids) : new Map();
  const data = {};
  for (const id of ids) {
    const load = readLoad(loads, id);
    if (load) data[id] = load;
  }
  res.json({ data });
});

// ------------------------------------------------------------------------------------------ client page

const DONE_AI_TASK = new Set(["CLAIMED_DONE", "VERIFIED"]);
const CLOSED_AI_TASK = new Set(["APPROVED", "COMPLETED", "CANCELLED"]);

const parseJson = (value, fallback) => {
  if (typeof value !== "string") return value ?? fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};
const toKeySet = (value) => {
  const list = parseJson(value, []);
  return new Set((Array.isArray(list) ? list : []).map((item) => normalizeText(item)).filter(Boolean));
};
const readSopTasks = (project) => {
  const custom = parseJson(project?.customSop, null);
  const sop = custom && Array.isArray(custom.tasks) ? custom : getSopFromTitle(project?.title || "");
  return Array.isArray(sop?.tasks) ? sop.tasks : [];
};
const phaseOfKey = (key) => String(key).split("-")[0];

const listTitles = (titles, total) => {
  const shown = titles.slice(0, TASK_TITLES_SHOWN).map((title) => `"${title}"`);
  const more = total - shown.length;
  if (more > 0) return `${shown.join(", ")} and ${more} more`;
  if (shown.length <= 1) return shown.join("");
  return `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
};

const earliestIso = (values) => {
  const times = values.map(toTime).filter(Number.isFinite);
  return times.length ? new Date(Math.min(...times)).toISOString() : null;
};

/**
 * What one project waits for from the client, as [{ projectId, projectTitle, what, since }]:
 * - tasks the expert finished that the client has not checked (Project.completedTasks not in
 *   verifiedTasks, plus AI tasks the expert said are done or the AI checked, not yet approved by the
 *   client), as one row per project; a task of a phase that already waits for approval is left out;
 * - each AI phase waiting for the client's approval;
 * - meeting requests someone other than the client sent that are still waiting for an answer.
 * `since` is when the wait started when we know it, else null.
 */
export const pendingApprovalsForProject = (project, { meetings = [] } = {}) => {
  const projectId = project.id;
  const projectTitle = project.title || "Project";
  const items = [];
  const awaitingPhases = (project.aiPm?.phases || []).filter((phase) => upper(phase?.status || "AWAITING_APPROVAL") === "AWAITING_APPROVAL");
  const awaitingPhaseIds = new Set(awaitingPhases.map((phase) => phase.id));
  const awaitingSopPhases = new Set(awaitingPhases.map((phase) => normalizeText(phase.sopPhaseId)).filter(Boolean));

  // Same task rule as project-health.js mergeTaskLists: a task the PM put on hold waits on nobody,
  // and a change request is its own task even when it names an SOP task.
  const sopTasks = readSopTasks(project);
  const titleByKey = new Map(sopTasks.map((task) => [`${task?.phase}-${task?.id}`, normalizeText(task?.title) || "Task"]));
  const heldKeys = new Set(sopTasks.filter((task) => task?.isHeld).map((task) => `${task?.phase}-${task?.id}`));
  const verified = toKeySet(project.verifiedTasks);
  const waiting = new Map();
  for (const key of toKeySet(project.completedTasks)) {
    if (!verified.has(key) && titleByKey.has(key) && !heldKeys.has(key) && !awaitingSopPhases.has(phaseOfKey(key))) {
      waiting.set(key, { title: titleByKey.get(key), since: null });
    }
  }
  for (const task of project.aiPm?.tasks || []) {
    const sopKey = task?.isChangeRequest ? "" : normalizeText(task?.sopTaskKey);
    if (sopKey && heldKeys.has(sopKey)) continue;
    const key = sopKey || `ai:${task?.id}`;
    const status = upper(task?.status);
    if (awaitingPhaseIds.has(task?.phaseId) || CLOSED_AI_TASK.has(status) || task?.clientApprovedAt || verified.has(key)) {
      waiting.delete(key);
    } else if (DONE_AI_TASK.has(status)) {
      waiting.set(key, {
        title: normalizeText(task?.title) || titleByKey.get(key) || "Task",
        since: toIsoOrNull(task?.completedAt || task?.verifiedAt || task?.updatedAt),
      });
    }
  }
  if (waiting.size) {
    const list = [...waiting.values()];
    items.push({
      projectId,
      projectTitle,
      what:
        list.length === 1
          ? `Check the finished task ${listTitles(list.map((task) => task.title), 1)}`
          : `Check ${list.length} finished tasks: ${listTitles(list.map((task) => task.title), list.length)}`,
      since: earliestIso(list.map((task) => task.since)),
    });
  }

  for (const phase of [...awaitingPhases].sort((left, right) => (left.order || 0) - (right.order || 0))) {
    items.push({
      projectId,
      projectTitle,
      what: `Approve the finished phase "${normalizeText(phase.name) || `Phase ${phase.order || ""}`.trim()}"`,
      since: toIsoOrNull(phase.approvalRequestedAt || phase.updatedAt),
    });
  }

  for (const meeting of meetings) {
    if (normalizeText(meeting?.projectId) !== projectId) continue;
    items.push({
      projectId,
      projectTitle,
      what: `Answer the meeting request "${normalizeText(meeting?.title) || "Meeting"}"`,
      since: toIsoOrNull(meeting?.createdAt),
    });
  }
  return items;
};

/** Oldest wait first; waits with no known start go last. */
const sortBySince = (items) =>
  [...items].sort((left, right) => (toTime(left.since) || Infinity) - (toTime(right.since) || Infinity));

/**
 * Money from each project's payment plan (resolveProjectPaymentPlan, as the project page and the Payments
 * card read it), before GST with the GST beside it:
 * { paidTotal, paidGst, remainingTotal, dueNow: [{ projectId, projectTitle, sequence, label, amount, gst }],
 *   next: [{ projectId, projectTitle, sequence, label, amount, gst, afterParts }] }.
 * dueNow is the installment due now on each project, less what was already paid towards it. round 7 (S3):
 * next is the project's next payment when nothing is due on it yet; remainingTotal is what is still to pay.
 */
export const summarizeClientPayments = (projects, resolvePlan = resolveProjectPaymentPlan) => {
  let paidTotal = 0;
  let paidGst = 0;
  let remainingTotal = 0;
  const dueNow = [];
  const next = [];
  for (const project of projects) {
    let plan = null;
    try {
      plan = resolvePlan(project);
    } catch {
      plan = null; // a broken SOP or price on one project must not hide the rest
    }
    if (!plan) continue;
    paidTotal += Number(plan.paidAmount) || 0;
    paidGst += Number(plan.paidGstAmount) || 0;
    remainingTotal += Math.max(0, Number(plan.remainingAmount) || 0);
    const installment = plan.nextDueInstallment;
    const full = Number(installment?.amount) || 0;
    const owed = installment
      ? Math.max(0, Math.min(full, (Number(installment.cumulativeAmount) || 0) - (Number(plan.paidAmount) || 0)))
      : 0;
    if (installment && owed > 0) {
      dueNow.push({
        projectId: project.id,
        projectTitle: project.title || "Project",
        sequence: Number(installment.sequence) || null,
        label: normalizeText(installment.label) || "Payment",
        amount: owed,
        gst: owed === full && Number.isFinite(Number(installment.gstAmount)) ? Number(installment.gstAmount) : gstFor(owed, installment.gstRate), // round 8 (B4)
      });
      continue;
    }
    // round 7 (S3): nothing due on this project now; its next payment, if one is left.
    const upcoming = (Array.isArray(plan.installments) ? plan.installments : []).find(
      (row) => row && !row.isPaid && !row.isDue && Number(row.amount) > 0
    );
    if (!upcoming) continue;
    next.push({
      projectId: project.id,
      projectTitle: project.title || "Project",
      sequence: Number(upcoming.sequence) || null,
      label: normalizeText(upcoming.label) || "Payment",
      amount: Number(upcoming.amount) || 0,
      gst: Number.isFinite(Number(upcoming.gstAmount)) ? Number(upcoming.gstAmount) : gstFor(Number(upcoming.amount) || 0, upcoming.gstRate), // round 8 (B4)
      afterParts: countOf(upcoming.dueAfterCompletedPhases) || null,
    });
  }
  return { paidTotal, paidGst, remainingTotal, dueNow, next };
};

/**
 * round 7 (S3): the open payment link of each payment due now, the way the Payments card finds it
 * (ai-pm/payments/tracker.js: a CREATED link of that installment that has not expired, the newest first).
 * dueNow items get link: { url, sentAt, expiresAt } | null.
 */
export const attachPaymentLinks = (dueNow = [], links = [], now = new Date()) => {
  const nowMs = toTime(now);
  return dueNow.map((item) => {
    const open = (Array.isArray(links) ? links : [])
      .filter(
        (row) =>
          normalizeText(row?.projectId) === normalizeText(item.projectId) &&
          Number(row?.installment) === Number(item.sequence) &&
          upper(row?.status) === "CREATED" &&
          (!row?.expiresAt || toTime(row.expiresAt) > nowMs)
      )
      .sort((left, right) => (toTime(right.createdAt) || 0) - (toTime(left.createdAt) || 0))[0];
    return {
      ...item,
      link: open
        ? { url: normalizeText(open.shortUrl) || null, sentAt: toIsoOrNull(open.sentAt || open.createdAt), expiresAt: toIsoOrNull(open.expiresAt) }
        : null,
    };
  });
};

/** The open links of the payments due now, in one query. [] when the table is not there. */
const loadOpenPaymentLinks = async (db, dueNow) => {
  const projectIds = uniqueIds(dueNow.map((item) => item.projectId));
  if (!projectIds.length || typeof db.projectPaymentLink?.findMany !== "function") return [];
  try {
    return await db.projectPaymentLink.findMany({
      where: { projectId: { in: projectIds }, status: "CREATED" },
      select: { projectId: true, installment: true, status: true, shortUrl: true, sentAt: true, expiresAt: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    });
  } catch {
    return []; // the links are extra; the page still shows what is due
  }
};

const companyOf = (client, projects) => {
  const details = parseJson(client?.clientProfile?.profileDetails, {}) || {};
  return (
    normalizeText(client?.freelancerProfile?.companyName) ||
    normalizeText(details.companyName) ||
    normalizeText(details.businessName) ||
    normalizeText(projects.find((project) => normalizeText(project?.businessName))?.businessName) ||
    null
  );
};

// Start of today in India, as the @db.Date value Appointment.date stores.
const startOfIstDay = (now) => new Date(`${istDateKey(now)}T00:00:00.000Z`);

export const getPmClientPage = asyncHandler(async (req, res) => {
  const db = deps.prisma;
  const viewer = await loadViewer(db, req);
  const clientId = normalizeText(req.params?.id);
  if (!clientId) throw new AppError("Client ID is required.", 400);

  const client = await db.user.findUnique({
    where: { id: clientId },
    select: {
      id: true,
      fullName: true,
      avatar: true,
      // round 7 (S3): only sent masked.
      email: true,
      phone: true,
      phoneNumber: true,
      clientProfile: { select: { profileDetails: true } },
      freelancerProfile: { select: { companyName: true } },
    },
  });
  if (!client) throw new AppError("Client not found.", 404);

  const now = deps.now();
  const projects = await db.project.findMany({
    where: { ownerId: clientId, ...projectScopeFor(viewer) },
    include: {
      proposals: {
        where: { status: "ACCEPTED" },
        select: {
          id: true,
          status: true,
          amount: true,
          coverLetter: true,
          freelancerId: true,
          freelancer: { select: { id: true, fullName: true } },
        },
        orderBy: { createdAt: "desc" },
      },
      aiPm: {
        select: {
          phases: {
            where: { status: "AWAITING_APPROVAL" },
            select: { id: true, sopPhaseId: true, name: true, order: true, status: true, approvalRequestedAt: true, updatedAt: true },
          },
          tasks: {
            where: { status: { in: [...DONE_AI_TASK, ...CLOSED_AI_TASK] } },
            select: {
              id: true,
              phaseId: true,
              sopTaskKey: true,
              isChangeRequest: true,
              title: true,
              status: true,
              clientApprovedAt: true,
              completedAt: true,
              verifiedAt: true,
              updatedAt: true,
            },
          },
        },
      },
    },
    orderBy: { updatedAt: "desc" },
    take: MAX_PROJECTS,
  });
  // A PM who runs none of this client's projects has no page for them; the lead PM sees every client.
  if (!viewer.isLead && !projects.length) throw new AppError("Client not found.", 404);

  const projectIds = projects.map((project) => project.id);
  const openProjects = projects.filter((project) => !["COMPLETED", "DRAFT"].includes(upper(project.status)));
  const [healthById, meetings] = await Promise.all([
    loadHealthByProject(db, viewer, projectIds, now),
    openProjects.length
      ? db.appointment.findMany({
          where: {
            projectId: { in: openProjects.map((project) => project.id) },
            status: "PENDING",
            bookedById: { not: clientId },
            date: { gte: startOfIstDay(now) },
          },
          select: { id: true, title: true, projectId: true, createdAt: true },
          orderBy: { createdAt: "asc" },
        })
      : [],
  ]);

  const rows = sortProjectRows(
    projects.map((project) => {
      const expert = project.proposals?.[0]?.freelancer || null;
      return {
        id: project.id,
        title: project.title || "Project",
        rawStatus: project.status || null,
        health: shortHealth(healthById.get(project.id)),
        // So the page can link to the expert's page.
        expert: expert ? { id: expert.id, name: expert.fullName || "Expert" } : null,
      };
    })
  );

  const money = summarizeClientPayments(projects.filter((project) => upper(project.status) !== "DRAFT"));
  const links = await loadOpenPaymentLinks(db, money.dueNow);

  res.json({
    data: {
      client: {
        id: client.id,
        name: client.fullName || "Client",
        company: companyOf(client, projects),
        avatar: normalizeText(client.avatar) || null,
        // round 7 (S3): masked, as the portal shows contact details elsewhere ("r***@example.com", "91******9999").
        email: maskEmail(client.email) || null,
        phone: maskedPhoneOf(client) || null,
      },
      projects: rows,
      pendingApprovals: sortBySince(
        openProjects.flatMap((project) => pendingApprovalsForProject(project, { meetings: meetings || [] }))
      ),
      payments: { ...money, dueNow: attachPaymentLinks(money.dueNow, links, now) },
    },
  });
});
