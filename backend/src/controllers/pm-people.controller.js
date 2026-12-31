// PM portal pages for one expert and one client (round 3, agent G).
//
// GET /api/pm/experts/:id/work  -> { data: { expert, projects, lateTasks, avgReplyHours, load } }
// GET /api/pm/experts/load?ids= -> { data: { [expertId]: { active, limit, over } } }  (Find experts cards)
// GET /api/pm/clients/:id       -> { data: { client, projects, pendingApprovals, payments } }
//
// Who sees what: ADMIN is the lead PM and sees every project; a PROJECT_MANAGER sees only the projects
// whose managerId is them. The expert's load counts every active project (it is a warning about the
// expert, not about the viewer's projects).
//
// Project health comes from modules/projects/project-health.js and the load from lib/expert-load.js
// (agent B, built in parallel). Both are imported on first use. Until expert-load.js exists, the load is
// counted here with the rule and limits of lib/freelancer-open-to-work.js. Until project-health.js
// exists, health is null and the late task list is empty.

import { asyncHandler } from "../utils/async-handler.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import { resolveChatSenderKind, SENDER_KIND } from "../lib/chat-sender-kind.js";
import { CHAT_SIDE, isChatMessageVisibleToSide } from "../lib/chat-message-scope.js";
import {
  NON_ACTIVE_PROJECT_STATUSES,
  OPEN_TO_WORK_MIN_ACTIVE_PROJECT_COUNT,
} from "../lib/freelancer-open-to-work.js";
import { gstFor, resolveProjectPaymentPlan } from "../modules/projects/project-payment-plan.js";
import { istDateKey } from "../modules/ai-pm/clock.js";
import { getSopFromTitle } from "../../../src/shared/data/sopTemplates.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
export const REPLY_WINDOW_DAYS = 60;
export const MIN_REPLIES = 3;
const MAX_PROJECTS = 200;
const MAX_MESSAGES = 5000;
const MAX_LATE_TASKS = 20;
const MAX_LOAD_IDS = 100;
const TASK_TITLES_SHOWN = 3;

// A file this controller imports on first use is missing (another agent has not added it yet).
const isOwnImportMissing = (error) =>
  error?.code === "ERR_MODULE_NOT_FOUND" && String(error?.message || "").includes("pm-people.controller");

const importOptional = async (load) => {
  try {
    return await load();
  } catch (error) {
    if (isOwnImportMissing(error)) return null;
    throw error;
  }
};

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

/**
 * The load of each expert: { active, limit, over } with over = more active projects than the limit.
 * Same rule as lib/freelancer-open-to-work.js: a project is active when its status is not COMPLETED,
 * PAUSED or DRAFT and the expert's proposal on it is ACCEPTED; the limit is the profile's
 * customProjectLimit, else OPEN_TO_WORK_MIN_ACTIVE_PROJECT_COUNT (5).
 */
export const countExpertLoadLocally = async (db, expertIds) => {
  const ids = uniqueIds(expertIds);
  const loads = new Map();
  if (!ids.length) return loads;
  const [projects, profiles] = await Promise.all([
    db.project.findMany({
      where: {
        status: { notIn: NON_ACTIVE_PROJECT_STATUSES },
        proposals: { some: { status: "ACCEPTED", freelancerId: { in: ids } } },
      },
      select: {
        proposals: { where: { status: "ACCEPTED", freelancerId: { in: ids } }, select: { freelancerId: true } },
      },
    }),
    db.freelancerProfile.findMany({
      where: { userId: { in: ids } },
      select: { userId: true, customProjectLimit: true },
    }),
  ]);
  const counts = new Map();
  for (const project of projects || []) {
    for (const freelancerId of uniqueIds((project?.proposals || []).map((row) => row?.freelancerId))) {
      counts.set(freelancerId, (counts.get(freelancerId) || 0) + 1);
    }
  }
  const limits = new Map((profiles || []).map((row) => [normalizeText(row?.userId), row?.customProjectLimit]));
  for (const id of ids) {
    const custom = limits.get(id);
    // Same as the open-to-work rule: customProjectLimit ?? 5.
    const limit = custom === null || custom === undefined || !Number.isFinite(Number(custom))
      ? OPEN_TO_WORK_MIN_ACTIVE_PROJECT_COUNT
      : Number(custom);
    const active = counts.get(id) || 0;
    loads.set(id, { active, limit, over: active > limit });
  }
  return loads;
};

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
  // null when project-health.js is not there yet.
  loadProjectHealth: async (db, scope, options) => {
    const health = await importOptional(() => import("../modules/projects/project-health.js"));
    if (typeof health?.loadProjectHealth !== "function") return null;
    return health.loadProjectHealth(db, scope, options);
  },
  getExpertLoad: async (db, expertIds) => {
    const shared = await importOptional(() => import("../lib/expert-load.js"));
    if (typeof shared?.getExpertLoad === "function") return shared.getExpertLoad(db, expertIds);
    return countExpertLoadLocally(db, expertIds);
  },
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

const shortHealth = (health) =>
  health
    ? {
        status: health.status || null,
        reason: health.reason || "",
        waitingOn: health.waitingOn || "NONE",
        daysWaiting: Number(health.daysWaiting) || 0,
        progressPercent: Number.isFinite(Number(health.progressPercent)) ? Number(health.progressPercent) : null,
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

// ------------------------------------------------------------------------------------------ reply time

const PROMPT_KINDS = new Set([SENDER_KIND.CLIENT, SENDER_KIND.PM, SENDER_KIND.AI]);

/**
 * Average hours the expert takes to answer. threads: [{ people, messages }], where people is what
 * resolveChatSenderKind takes ({ ownerId, freelancerId, managerId, humanPmId }) and messages are
 * { senderId, senderName, content, createdAt }.
 * One reply = the expert's next message after a message from the client, the PM or the AI; it is timed
 * from the first message the expert had not answered yet, so three quick client messages and one answer
 * count once. Messages private to the client ("[SCOPE:CLIENT]") are not something the expert could answer.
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

export const getPmExpertWork = asyncHandler(async (req, res) => {
  const db = deps.prisma;
  const viewer = await loadViewer(db, req);
  const expertId = normalizeText(req.params?.id);
  if (!expertId) throw new AppError("Expert ID is required.", 400);

  const expert = await db.user.findUnique({
    where: { id: expertId },
    select: { id: true, fullName: true, role: true, roles: true },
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
      owner: { select: { id: true, fullName: true } },
      aiPm: { select: { humanPmId: true } },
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

  const rows = sortProjectRows(
    projects.map((project) => ({
      id: project.id,
      title: project.title || "Project",
      rawStatus: project.status || null,
      health: shortHealth(healthById.get(project.id)),
      // So the page can link to the client's page.
      client: project.owner ? { id: project.owner.id, name: project.owner.fullName || "Client" } : null,
    }))
  );

  res.json({
    data: {
      expert: { id: expert.id, name: expert.fullName || "Expert" },
      projects: rows,
      lateTasks: collectLateTasks(projects, healthById),
      avgReplyHours: computeAverageReplyHours(threads).avgHours,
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
 * Money from each project's payment plan (resolveProjectPaymentPlan), before GST with the GST beside it:
 * { paidTotal, paidGst, dueNow: [{ projectId, projectTitle, label, amount, gst }] }.
 * dueNow is the installment due now on each project, less what was already paid towards it.
 */
export const summarizeClientPayments = (projects, resolvePlan = resolveProjectPaymentPlan) => {
  let paidTotal = 0;
  let paidGst = 0;
  const dueNow = [];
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
    const installment = plan.nextDueInstallment;
    if (!installment) continue;
    const full = Number(installment.amount) || 0;
    const owed = Math.max(0, Math.min(full, (Number(installment.cumulativeAmount) || 0) - (Number(plan.paidAmount) || 0)));
    if (owed <= 0) continue;
    dueNow.push({
      projectId: project.id,
      projectTitle: project.title || "Project",
      label: normalizeText(installment.label) || "Payment",
      amount: owed,
      gst: owed === full && Number.isFinite(Number(installment.gstAmount)) ? Number(installment.gstAmount) : gstFor(owed),
    });
  }
  return { paidTotal, paidGst, dueNow };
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

  res.json({
    data: {
      client: { id: client.id, name: client.fullName || "Client", company: companyOf(client, projects) },
      projects: rows,
      pendingApprovals: sortBySince(
        openProjects.flatMap((project) => pendingApprovalsForProject(project, { meetings: meetings || [] }))
      ),
      payments: summarizeClientPayments(projects.filter((project) => upper(project.status) !== "DRAFT")),
    },
  });
});
