// The PM home screen and one project's health (round 3 contracts):
//   GET /api/pm/home?status=STUCK|LATE|ON_TRACK|WAITING_FOR_ME&clientId=&expertId=&managerId=&managedBy=AI|<pmId>&q=
//     → { data: { counts, rows, filters, viewer } }
//   GET /api/pm/projects/:id/health
//     → { data: { health, problem, decisions, recentMessages, client, expert, manager } }
// Scope: an admin (the lead PM) sees every project (managerId narrows the list to one PM); a project
// manager sees only the projects whose managerId is them. A project outside the scope answers 404.
// The health itself comes from modules/projects/project-health.js, so every page shows the same numbers.
// round 7 (S1): WAITING_FOR_ME (the URL value is kept) is "Projects waiting for a decision": projects with an
// open AI decision (src/shared/lib/project-attention.js), the same count as the AI page and the Projects list.

import { asyncHandler } from "../utils/async-handler.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import { chatSenderLabel, resolveChatSenderKind } from "../lib/chat-sender-kind.js";
import { getExpertLoad } from "../lib/expert-load.js";
import { isWaitingForDecision } from "../../../src/shared/lib/project-attention.js"; // round 7 (S1)
import {
  RUNNING_PROJECT_STATUSES,
  canViewProject,
  compareHealth,
  describeProblem,
  loadChatStats,
  loadProjectHealth,
  resolveViewerScope,
} from "../modules/projects/project-health.js";

// Test seam: node:test swaps these for fakes. The app always uses the real ones.
const REAL_DEPS = Object.freeze({ prisma, now: () => new Date() });
let deps = REAL_DEPS;
export const __setPmHomeDepsForTests = (overrides = {}) => {
  deps = { ...REAL_DEPS, ...overrides };
};
export const __resetPmHomeDepsForTests = () => {
  deps = REAL_DEPS;
};

// The home lists running projects, then paused and finished ones. DRAFT / OPEN are proposals.
// Home lists every project (the checklist): ones still finding an expert (DRAFT, OPEN) too, as the old Overview did.
const HOME_PROJECT_STATUSES = Object.freeze(["DRAFT", "OPEN", ...RUNNING_PROJECT_STATUSES, "PAUSED", "COMPLETED"]);
const STATUS_FILTERS = new Set(["STUCK", "LATE", "ON_TRACK", "WAITING_FOR_ME"]);
const RECENT_MESSAGES = 5;
const SCOPE_PREFIX = /^\[SCOPE:\w+\]\s*/i;
const STAFF_ROLES = new Set(["PROJECT_MANAGER", "ADMIN"]);

const userIdOf = (req) => req.user?.id || req.user?.sub || null;
const text = (value) => String(value ?? "").trim();
const queryText = (value, max = 100) => text(Array.isArray(value) ? value[0] : value).slice(0, max);
const byName = (left, right) => String(left.name || "").localeCompare(String(right.name || ""));

/** The PM card of a row: the person in charge (the AI's human PM, else the project's PM) and the mode. */
const managerCard = (entry) => ({
  id: entry.health?.managedBy?.pmId || entry.manager?.id || null,
  name: entry.health?.managedBy?.pmName || entry.manager?.name || null,
  mode: entry.health?.managedBy?.mode || "HUMAN",
});

/** round 7 (S1): "Managed by" matches the line's column: "AI", or the project manager who runs it by hand. */
const matchesManagedBy = (entry, managedBy) => {
  if (!managedBy) return true;
  const card = managerCard(entry);
  if (managedBy.toUpperCase() === "AI") return card.mode === "AI";
  return card.mode !== "AI" && String(card.id || "") === managedBy;
};

const matchesSearch = (entry, q) => {
  if (!q) return true;
  const needle = q.toLowerCase();
  return [entry.project?.title, entry.client?.name, entry.expert?.name, entry.manager?.name, entry.health?.managedBy?.pmName]
    .filter(Boolean)
    .some((value) => String(value).toLowerCase().includes(needle));
};

/** Client / expert / PM / managed-by filters and the search box, applied in memory to the scoped entries. */
export const filterHomeEntries = (entries = [], { clientId = "", expertId = "", managerId = "", managedBy = "", q = "" } = {}) =>
  entries.filter(
    (entry) =>
      (!clientId || String(entry.client?.id || "") === clientId) &&
      (!expertId || String(entry.expert?.id || "") === expertId) &&
      (!managerId || String(entry.project?.managerId || "") === managerId) &&
      matchesManagedBy(entry, managedBy) &&
      matchesSearch(entry, q)
  );

/**
 * { stuck, late, onTrack, waitingForDecision, waitingForMe, total } over the entries (projects).
 * round 7 (S1): waitingForDecision = projects with an open AI decision; waitingForMe is the same number
 * under its old name, for a page that still reads it.
 */
export const countHomeEntries = (entries = []) => {
  const waitingForDecision = entries.filter((entry) => isWaitingForDecision(entry.health)).length;
  return {
    stuck: entries.filter((entry) => entry.health?.status === "STUCK").length,
    late: entries.filter((entry) => entry.health?.status === "LATE").length,
    onTrack: entries.filter((entry) => entry.health?.status === "ON_TRACK").length,
    waitingForDecision,
    waitingForMe: waitingForDecision,
    total: entries.length,
  };
};

/** The filter lists: every client, expert and (for the lead) PM of the scoped projects, by name. */
export const buildHomeFilters = (entries = [], { isLead = false } = {}) => {
  const collect = (pick) => {
    const map = new Map();
    for (const entry of entries) {
      const person = pick(entry);
      if (person?.id && !map.has(String(person.id))) map.set(String(person.id), { id: String(person.id), name: person.name || null });
    }
    return [...map.values()].sort(byName);
  };
  // round 7 (S1): "Managed by": AI first, then every project manager who runs a project by hand.
  const byHand = collect((entry) => {
    const card = managerCard(entry);
    return card.mode === "AI" ? null : card;
  });
  return {
    clients: collect((entry) => entry.client),
    experts: collect((entry) => entry.expert),
    managers: isLead ? collect((entry) => entry.manager) : [],
    managedBy: [{ id: "AI", name: "AI" }, ...byHand],
  };
};

const statusMatches = (entry, status) => {
  if (!status) return true;
  if (status === "WAITING_FOR_ME") return isWaitingForDecision(entry.health);
  return entry.health?.status === status;
};

export const getPmHome = asyncHandler(async (req, res) => {
  const userId = userIdOf(req);
  if (!userId) throw new AppError("Authentication required", 401);
  const db = deps.prisma;
  const now = deps.now();
  const query = req.query || {};
  const scope = await resolveViewerScope(db, userId);
  const status = queryText(query.status, 30).toUpperCase();
  const filters = {
    clientId: queryText(query.clientId, 64),
    expertId: queryText(query.expertId, 64),
    managerId: scope.isLead ? queryText(query.managerId, 64) : "",
    managedBy: queryText(query.managedBy, 64),
    q: queryText(query.q, 100),
  };

  const scoped = await loadProjectHealth(
    db,
    { ...(scope.isLead ? { all: true } : { managerId: scope.managerId }), statuses: HOME_PROJECT_STATUSES },
    { now }
  );
  const filtered = filterHomeEntries(scoped, filters);
  const shown = filtered
    .filter((entry) => statusMatches(entry, STATUS_FILTERS.has(status) ? status : ""))
    .sort((left, right) => compareHealth(left.health, right.health));

  const expertIds = [...new Set(shown.map((entry) => entry.expert?.id).filter(Boolean))];
  const [chat, loads] = await Promise.all([
    loadChatStats(db, shown, { viewerId: scope.viewerId }),
    getExpertLoad(db, expertIds),
  ]);

  res.json({
    data: {
      counts: countHomeEntries(filtered),
      rows: shown.map((entry) => ({
        projectId: entry.project.id,
        title: entry.project.title,
        rawStatus: entry.project.status,
        client: entry.client,
        expert: entry.expert,
        manager: managerCard(entry),
        health: entry.health,
        unreadMessages: chat.get(entry.project.id)?.unread || 0,
        expertLoad: entry.expert?.id ? loads.get(entry.expert.id) || null : null,
      })),
      filters: buildHomeFilters(scoped, scope),
      viewer: { isLead: Boolean(scope.isLead) },
    },
  });
});

/** The last messages of the project chats, oldest first, each with who wrote it (by account id). */
export const loadRecentMessages = async (db, entry, limit = RECENT_MESSAGES) => {
  const conversationIds = Array.isArray(entry?.conversationIds) ? entry.conversationIds : [];
  if (!conversationIds.length) return [];
  const rows = await db.chatMessage.findMany({
    where: { conversationId: { in: conversationIds }, deleted: false },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: { id: true, createdAt: true, senderId: true, senderName: true, content: true, attachment: true },
  });
  const senderIds = [...new Set((rows || []).map((row) => row.senderId).filter(Boolean).map(String))];
  const users = senderIds.length
    ? await db.user.findMany({ where: { id: { in: senderIds } }, select: { id: true, fullName: true, role: true, roles: true } })
    : [];
  const names = new Map((users || []).map((user) => [String(user.id), user.fullName || ""]));
  const staffIds = (users || [])
    .filter((user) => [user.role, ...(Array.isArray(user.roles) ? user.roles : [])].some((role) => STAFF_ROLES.has(String(role || "").toUpperCase())))
    .map((user) => String(user.id));
  return (rows || [])
    .map((row) => {
      const senderKind = resolveChatSenderKind(row, { ...(entry.people || {}), staffIds });
      return {
        id: row.id,
        at: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt || null,
        senderKind,
        senderLabel: chatSenderLabel(senderKind, names.get(String(row.senderId || "")) || ""),
        text: text(row.content).replace(SCOPE_PREFIX, ""),
        attachment: row.attachment && typeof row.attachment === "object" ? row.attachment : null,
      };
    })
    .reverse();
};

const presentDecision = (row) => ({
  id: row.id,
  title: row.title,
  whatHappened: row.whatHappened,
  triedSoFar: row.triedSoFar || null,
  decisionNeeded: row.decisionNeeded,
  raisedAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt || null,
});

export const getPmProjectHealth = asyncHandler(async (req, res) => {
  const userId = userIdOf(req);
  if (!userId) throw new AppError("Authentication required", 401);
  const projectId = text(req.params?.id);
  if (!projectId || projectId.length > 64) throw new AppError("Project not found.", 404);
  const db = deps.prisma;
  const scope = await resolveViewerScope(db, userId);
  const [entry] = await loadProjectHealth(db, { projectIds: [projectId] }, { now: deps.now() });
  if (!entry || !canViewProject(scope, entry.project)) throw new AppError("Project not found.", 404);
  const recentMessages = await loadRecentMessages(db, entry);
  res.json({
    data: {
      project: { id: entry.project.id, title: entry.project.title || "", rawStatus: entry.project.status || null },
      health: entry.health,
      problem: describeProblem(entry.health),
      decisions: (entry.decisions || []).map(presentDecision),
      recentMessages,
      client: entry.client,
      expert: entry.expert,
      manager: managerCard(entry),
    },
  });
});
