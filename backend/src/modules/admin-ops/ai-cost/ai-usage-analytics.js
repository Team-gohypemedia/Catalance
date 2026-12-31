// AI usage analytics (round 5, P7; Admin → AI Usage). Every query is a count, group or one page of rows:
// the usage table is never loaded into memory. Rows saved with cost 0 count with a cost recalculated from
// their tokens, in every total and table alike (the database is not changed).

import { Prisma } from "@prisma/client";

import { AI_FEATURES } from "../../../services/ai-feature-keys.js";
import { displayCostOfRow, estimateCostInr } from "./ai-cost.js";

export const EXPORT_MAX_ROWS = 50000;
const EXPORT_BATCH = 1000;
const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Filter and table value for "no value saved". */
export const NONE_KEY = "none";

export const BREAKDOWN_DIMENSIONS = Object.freeze({
  feature: "featureKey",
  model: "model",
  project: "projectId",
  user: "userId",
  guest: "guestSessionId",
});

const clampInteger = (value, { min, max, fallback }) => {
  const number = Number.parseInt(value, 10);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};
const text = (value, maxLength = 1024) => {
  const normalized = String(value ?? "").trim();
  return !normalized || normalized.toUpperCase() === "ALL" ? null : normalized.slice(0, maxLength);
};
/** The UTC instant a "YYYY-MM-DD" day starts in India, or null. */
const istDayStart = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || "").trim())) return null;
  const time = new Date(`${String(value).trim()}T00:00:00.000Z`).getTime();
  return Number.isFinite(time) ? new Date(time - IST_OFFSET_MS) : null;
};

/** The page's filters from the query string. from/to (India days) win over the "last N days" preset. */
export const readAiUsageFilters = (query = {}, now = new Date()) => {
  const days = clampInteger(query.days, { min: 1, max: 365, fallback: 30 });
  const from = istDayStart(query.from);
  const to = istDayStart(query.to);
  const visitor = text(query.visitorType, 32)?.toLowerCase() || null;
  const status = text(query.status, 16)?.toLowerCase() || null;
  const mode = text(query.mode, 16)?.toLowerCase() || null;
  return {
    days,
    since: from || new Date((to ? to.getTime() + DAY_MS : now.getTime()) - days * DAY_MS),
    until: to ? new Date(to.getTime() + DAY_MS) : null,
    visitorType: ["authenticated", "guest", "system"].includes(visitor) ? visitor : null,
    pagePath: text(query.pagePath),
    featureKey: text(query.featureKey, 191),
    model: text(query.model, 191),
    status: status === "ok" || status === "error" ? status : null,
    projectId: text(query.projectId, 191),
    userId: text(query.userId, 191),
    guestSessionId: text(query.guestSessionId, 191),
    mode: mode === "live" || mode === "test" ? mode : null,
  };
};

const EXACT_FIELDS = Object.freeze(["pagePath", "featureKey", "model", "projectId", "userId", "guestSessionId"]);

/** Prisma where clause of the filters. */
export const buildAiUsageWhere = (filters) => {
  const where = { createdAt: { gte: filters.since, ...(filters.until ? { lt: filters.until } : {}) } };
  for (const field of EXACT_FIELDS) {
    if (filters[field]) where[field] = filters[field] === NONE_KEY ? null : filters[field];
  }
  const and = [];
  if (filters.visitorType) {
    and.push({ visitorType: { equals: filters.visitorType, mode: "insensitive" } });
    // "System" is a background call: no user (and no guest) behind it.
    if (filters.visitorType === "system") and.push({ userId: null });
  }
  if (filters.status === "ok") and.push({ responseStatus: "success" });
  if (filters.status === "error") and.push({ responseStatus: { not: "success" } });
  if (filters.mode) and.push({ isTest: filters.mode === "test" });
  if (and.length) where.AND = and;
  return where;
};

const column = (name) => Prisma.raw(`"${name}"`); // names come from the fixed lists above only

/** The same filters as SQL (daily trend, latency and breakdown paging need SQL). */
export const buildAiUsageSql = (filters, { dimension = null } = {}) => {
  const conditions = [Prisma.sql`"createdAt" >= ${filters.since}`];
  if (filters.until) conditions.push(Prisma.sql`"createdAt" < ${filters.until}`);
  for (const field of EXACT_FIELDS) {
    if (!filters[field]) continue;
    conditions.push(filters[field] === NONE_KEY ? Prisma.sql`${column(field)} IS NULL` : Prisma.sql`${column(field)} = ${filters[field]}`);
  }
  if (filters.visitorType) conditions.push(Prisma.sql`LOWER("visitorType") = ${filters.visitorType}`);
  if (filters.visitorType === "system") conditions.push(Prisma.sql`"userId" IS NULL`);
  if (filters.status === "ok") conditions.push(Prisma.sql`"responseStatus" = 'success'`);
  if (filters.status === "error") conditions.push(Prisma.sql`"responseStatus" <> 'success'`);
  if (filters.mode) conditions.push(Prisma.sql`"isTest" = ${filters.mode === "test"}`);
  if (dimension === "guest") conditions.push(Prisma.sql`"userId" IS NULL`, Prisma.sql`LOWER("visitorType") <> 'system'`);
  // The user table lists signed in users only.
  if (dimension === "user") conditions.push(Prisma.sql`"userId" IS NOT NULL`);
  return Prisma.join(conditions, " AND ");
};

const num = (value) => Number(value || 0);
const round4 = (value) => Number(num(value).toFixed(4));
const SUMS = Object.freeze({ promptTokens: true, completionTokens: true, totalTokens: true, costInRupees: true });

/**
 * Totals per group with the shown cost: the saved cost, plus an estimate for the rows saved with 0.
 * by = [] gives one total. → Map(JSON key → { keys, calls, promptTokens, …, cost, recalculatedCost, lastUsedAt })
 */
export const groupWithCost = async (db, settings, where, by = []) => {
  const run = (groupBy, costInRupees) =>
    db.aIUsage.groupBy({ by: groupBy, where: { ...where, costInRupees }, _count: { _all: true }, _sum: SUMS, _max: { createdAt: true } });
  const [priced, unpriced] = await Promise.all([
    run(by.length ? by : ["model"], { gt: 0 }),
    run([...new Set([...by, "model"])], { lte: 0 }), // the estimate needs the model's rates
  ]);
  const groups = new Map();
  const add = (group, recalculated) => {
    const keys = Object.fromEntries(by.map((field) => [field, group[field] ?? null]));
    const id = JSON.stringify(Object.values(keys));
    if (!groups.has(id)) {
      groups.set(id, { keys, calls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, cost: 0, recalculatedCost: 0, lastUsedAt: null });
    }
    const item = groups.get(id);
    item.calls += num(group._count?._all);
    item.promptTokens += num(group._sum?.promptTokens);
    item.completionTokens += num(group._sum?.completionTokens);
    item.totalTokens += num(group._sum?.totalTokens);
    item.cost += num(group._sum?.costInRupees) + recalculated;
    item.recalculatedCost += recalculated;
    const last = group._max?.createdAt || null;
    if (last && (!item.lastUsedAt || new Date(last) > new Date(item.lastUsedAt))) item.lastUsedAt = last;
  };
  for (const group of priced || []) add(group, 0);
  for (const group of unpriced || []) {
    add(group, estimateCostInr({ model: group.model, promptTokens: num(group._sum?.promptTokens), completionTokens: num(group._sum?.completionTokens), settings }));
  }
  return groups;
};

const emptyTotals = { calls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, cost: 0, recalculatedCost: 0 };

const publicGroup = (item) => ({
  calls: item.calls,
  totalTokens: item.totalTokens,
  totalCostInRupees: round4(item.cost),
  lastUsedAt: item.lastUsedAt,
});

const topOf = (groups, field, limit) =>
  [...groups.values()]
    .filter((item) => item.keys[field] !== null)
    .sort((a, b) => b.calls - a.calls || new Date(b.lastUsedAt || 0) - new Date(a.lastUsedAt || 0))
    .slice(0, limit)
    .map((item) => ({ [field]: item.keys[field], ...publicGroup(item) }));

/** Calls, tokens and cost per India day, oldest first, with the empty days filled. */
export const dailyTrend = async (db, settings, filters, now = new Date()) => {
  const rows = await db.$queryRaw(Prisma.sql`
    SELECT TO_CHAR("createdAt" + INTERVAL '330 minutes', 'YYYY-MM-DD') AS "day", "model", ("costInRupees" > 0) AS "priced",
      COUNT(*)::int AS "calls", COALESCE(SUM("promptTokens"), 0)::float8 AS "promptTokens",
      COALESCE(SUM("completionTokens"), 0)::float8 AS "completionTokens", COALESCE(SUM("totalTokens"), 0)::float8 AS "totalTokens",
      COALESCE(SUM("costInRupees"), 0)::float8 AS "cost", (COUNT(*) FILTER (WHERE "responseStatus" <> 'success'))::int AS "errors"
    FROM "AIUsage" WHERE ${buildAiUsageSql(filters)}
    GROUP BY 1, 2, 3 ORDER BY 1`);
  const days = new Map();
  const istDay = (time) => new Date(time + IST_OFFSET_MS).toISOString().slice(0, 10);
  const end = (filters.until ? filters.until.getTime() - 1 : now.getTime());
  for (let time = filters.since.getTime(), count = 0; count < 400; time += DAY_MS, count += 1) {
    const day = istDay(Math.min(time, end));
    days.set(day, { day, calls: 0, errors: 0, totalTokens: 0, cost: 0 });
    if (time >= end) break;
  }
  for (const row of rows || []) {
    if (!days.has(row.day)) days.set(row.day, { day: row.day, calls: 0, errors: 0, totalTokens: 0, cost: 0 });
    const item = days.get(row.day);
    item.calls += num(row.calls);
    item.errors += num(row.errors);
    item.totalTokens += num(row.totalTokens);
    item.cost += row.priced
      ? num(row.cost)
      : estimateCostInr({ model: row.model, promptTokens: num(row.promptTokens), completionTokens: num(row.completionTokens), settings });
  }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day)).map((item) => ({ ...item, cost: round4(item.cost) }));
};

const USER_SELECT = Object.freeze({ id: true, fullName: true, email: true, role: true });
const PROJECT_SELECT = Object.freeze({ id: true, title: true, clientName: true, owner: { select: { fullName: true, email: true } } });

const byId = async (model, ids, select) => {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (!wanted.length) return new Map();
  const rows = await model.findMany({ where: { id: { in: wanted } }, select });
  return new Map(rows.map((row) => [row.id, row]));
};
const projectLabel = (project) => ({
  title: project?.title || "Unknown project",
  clientName: project?.clientName || project?.owner?.fullName || project?.owner?.email || "",
});

/** The Overview tab: totals, error rate, latency, daily trend and the top lists. */
export const buildAiUsageSummary = async (db, settings, filters, { limit = 5, now = new Date() } = {}) => {
  const where = buildAiUsageWhere(filters);
  const sql = buildAiUsageSql(filters);
  const count = (extra) => db.aIUsage.count({ where: { AND: [where, extra] } });
  const [totalGroups, errorCalls, authenticatedCalls, systemCalls, testCalls, distinctRows, daily, pages, features, users, guests, recent] = await Promise.all([
    groupWithCost(db, settings, where),
    count({ responseStatus: { not: "success" } }),
    count({ userId: { not: null } }),
    count({ userId: null, visitorType: { equals: "system", mode: "insensitive" } }),
    count({ isTest: true }),
    db.$queryRaw(Prisma.sql`
      SELECT COUNT(DISTINCT "userId")::int AS "users",
        (COUNT(DISTINCT "guestSessionId") FILTER (WHERE "userId" IS NULL))::int AS "guests",
        AVG("durationMs")::float8 AS "avgMs",
        (PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY "durationMs"))::float8 AS "p95Ms"
      FROM "AIUsage" WHERE ${sql}`),
    dailyTrend(db, settings, filters, now),
    groupWithCost(db, settings, where, ["pagePath"]),
    groupWithCost(db, settings, where, ["featureKey"]),
    groupWithCost(db, settings, where, ["userId"]),
    groupWithCost(db, settings, { AND: [where, { userId: null }] }, ["guestSessionId"]),
    db.aIUsage.findMany({ where, orderBy: { createdAt: "desc" }, take: 10, select: { ...ROW_SELECT, user: { select: USER_SELECT } } }),
  ]);
  const totals = totalGroups.get("[]") || emptyTotals;
  const distinct = distinctRows?.[0] || {};
  const topUsers = topOf(users, "userId", limit);
  const userMap = await byId(db.user, topUsers.map((row) => row.userId), USER_SELECT);
  const ms = (value) => (value === null || value === undefined ? null : Math.round(Number(value)));
  return {
    window: { days: filters.days, since: filters.since, until: filters.until },
    overview: {
      totalCalls: totals.calls,
      authenticatedCalls,
      guestCalls: Math.max(0, totals.calls - authenticatedCalls - systemCalls),
      systemCalls,
      testCalls,
      errorCalls,
      errorRate: totals.calls ? Math.round((errorCalls / totals.calls) * 1000) / 10 : 0,
      avgDurationMs: ms(distinct.avgMs),
      p95DurationMs: ms(distinct.p95Ms),
      uniqueUsers: num(distinct.users),
      uniqueGuestSessions: num(distinct.guests),
      promptTokens: totals.promptTokens,
      completionTokens: totals.completionTokens,
      totalTokens: totals.totalTokens,
      totalCostInRupees: round4(totals.cost),
      recalculatedCostInRupees: round4(totals.recalculatedCost),
    },
    daily,
    topPages: topOf(pages, "pagePath", limit),
    topFeatures: topOf(features, "featureKey", limit).map((row) => ({ ...row, label: AI_FEATURES[row.featureKey] || row.featureKey })),
    topUsers: topUsers.map((row) => ({
      ...row,
      fullName: userMap.get(row.userId)?.fullName || "Unknown user",
      email: userMap.get(row.userId)?.email || "",
      role: userMap.get(row.userId)?.role || "",
    })),
    topGuests: topOf(guests, "guestSessionId", limit),
    recentUsage: recent.map((row) => publicRow(row, settings)),
  };
};

/** One page of a full breakdown table (per feature, model, project, user or guest), biggest token use first. */
export const buildAiUsageBreakdown = async (db, settings, filters, { by = "feature", page = 1, limit = 25 } = {}) => {
  const dimension = Object.hasOwn(BREAKDOWN_DIMENSIONS, by) ? by : "feature";
  const field = BREAKDOWN_DIMENSIONS[dimension];
  const size = clampInteger(limit, { min: 10, max: 100, fallback: 25 });
  const current = clampInteger(page, { min: 1, max: 5000, fallback: 1 });
  const sql = buildAiUsageSql(filters, { dimension });
  const [rows, totalRows] = await Promise.all([
    db.$queryRaw(Prisma.sql`
      SELECT ${column(field)} AS "key", COUNT(*)::int AS "calls",
        (COUNT(*) FILTER (WHERE "responseStatus" <> 'success'))::int AS "errors",
        AVG("durationMs")::float8 AS "avgMs",
        (PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY "durationMs"))::float8 AS "p95Ms"
      FROM "AIUsage" WHERE ${sql}
      GROUP BY ${column(field)}
      ORDER BY SUM("totalTokens") DESC, COUNT(*) DESC, ${column(field)} ASC
      LIMIT ${size} OFFSET ${(current - 1) * size}`),
    db.$queryRaw(Prisma.sql`SELECT COUNT(*)::int AS "total" FROM (SELECT 1 FROM "AIUsage" WHERE ${sql} GROUP BY ${column(field)}) AS "groups"`),
  ]);

  const keys = (rows || []).map((row) => row.key);
  const named = keys.filter((key) => key !== null);
  const only = [...(named.length ? [{ [field]: { in: named } }] : []), ...(keys.includes(null) ? [{ [field]: null }] : [])];
  const scope = [buildAiUsageWhere(filters), { OR: only }];
  if (dimension === "guest") scope.push({ userId: null }, { NOT: { visitorType: { equals: "system", mode: "insensitive" } } });
  const groups = keys.length ? await groupWithCost(db, settings, { AND: scope }, [field]) : new Map();

  const users = dimension === "user" ? await byId(db.user, named, USER_SELECT) : new Map();
  const projects = dimension === "project" ? await byId(db.project, named, PROJECT_SELECT) : new Map();
  const describe = (key) => {
    if (key === null) return { label: dimension === "project" ? "Not linked to a project" : "Not recorded", detail: "" };
    if (dimension === "feature") return { label: AI_FEATURES[key] || key, detail: key };
    if (dimension === "user") return { label: users.get(key)?.fullName || "Unknown user", detail: users.get(key)?.email || key };
    if (dimension === "project") {
      const project = projectLabel(projects.get(key));
      return { label: project.title, detail: project.clientName ? `Client: ${project.clientName}` : key };
    }
    return { label: key, detail: "" };
  };

  const total = num(totalRows?.[0]?.total);
  return {
    by: dimension,
    page: current,
    limit: size,
    total,
    totalPages: Math.max(1, Math.ceil(total / size)),
    rows: (rows || []).map((row) => {
      const item = groups.get(JSON.stringify([row.key])) || emptyTotals;
      return {
        key: row.key ?? NONE_KEY,
        ...describe(row.key),
        calls: num(row.calls),
        errors: num(row.errors),
        errorRate: num(row.calls) ? Math.round((num(row.errors) / num(row.calls)) * 1000) / 10 : 0,
        avgDurationMs: row.avgMs === null || row.avgMs === undefined ? null : Math.round(Number(row.avgMs)),
        p95DurationMs: row.p95Ms === null || row.p95Ms === undefined ? null : Math.round(Number(row.p95Ms)),
        promptTokens: item.promptTokens,
        completionTokens: item.completionTokens,
        totalTokens: item.totalTokens,
        totalCostInRupees: round4(item.cost),
        lastUsedAt: item.lastUsedAt || null,
      };
    }),
  };
};

export const ROW_SELECT = Object.freeze({
  id: true,
  userId: true,
  projectId: true,
  visitorType: true,
  provider: true,
  model: true,
  title: true,
  featureKey: true,
  requestPath: true,
  pagePath: true,
  pageUrl: true,
  routeKey: true,
  guestSessionId: true,
  guestIdentifier: true,
  responseStatus: true,
  responseStatusCode: true,
  durationMs: true,
  promptTokens: true,
  completionTokens: true,
  totalTokens: true,
  costInRupees: true,
  isTest: true,
  metadata: true,
  createdAt: true,
});

const SHOWN_METADATA = Object.freeze(["costSource", "source", "errorMessage", "attemptCount", "temperature", "maxTokens", "messageCount", "fileCount"]);
const stripQuery = (value) => (value ? String(value).split(/[?#]/)[0] : value);

/** A stored row as the admin sees it: shown cost, no query strings, metadata keys and a few plain values only. */
export const publicRow = (row, settings) => {
  const { cost, recalculated } = displayCostOfRow(row, settings);
  const metadata = row?.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata) ? row.metadata : {};
  return {
    ...row,
    requestPath: stripQuery(row.requestPath),
    pagePath: stripQuery(row.pagePath),
    pageUrl: stripQuery(row.pageUrl),
    costInRupees: round4(cost),
    costRecalculated: recalculated,
    metadataKeys: Object.keys(metadata),
    metadata: Object.fromEntries(
      SHOWN_METADATA.filter((key) => ["string", "number", "boolean"].includes(typeof metadata[key])).map((key) => [key, String(metadata[key]).slice(0, 300)]),
    ),
  };
};

/** One page of calls, newest first. */
export const buildAiUsageRecords = async (db, settings, filters, { page = 1, limit = 25 } = {}) => {
  const where = buildAiUsageWhere(filters);
  const current = clampInteger(page, { min: 1, max: 5000, fallback: 1 });
  const size = clampInteger(limit, { min: 10, max: 100, fallback: 25 });
  const [total, rows] = await Promise.all([
    db.aIUsage.count({ where }),
    db.aIUsage.findMany({
      where,
      skip: (current - 1) * size,
      take: size,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { ...ROW_SELECT, user: { select: USER_SELECT }, project: { select: PROJECT_SELECT } },
    }),
  ]);
  return {
    page: current,
    limit: size,
    total,
    totalPages: Math.max(1, Math.ceil(total / size)),
    window: { days: filters.days, since: filters.since, until: filters.until },
    usage: rows.map((row) => ({ ...publicRow(row, settings), project: row.project ? { id: row.project.id, ...projectLabel(row.project) } : null })),
  };
};

/** The values the filters offer: every known feature and the models, projects and users seen in the dates. */
export const buildAiUsageOptions = async (db, filters) => {
  const where = { createdAt: buildAiUsageWhere(filters).createdAt };
  const group = (field) =>
    db.aIUsage.groupBy({ by: [field], where: { ...where, [field]: { not: null } }, _count: { _all: true }, orderBy: { _count: { [field]: "desc" } }, take: 200 });
  const [features, models, projects, users] = await Promise.all(["featureKey", "model", "projectId", "userId"].map(group));
  const [projectMap, userMap] = await Promise.all([
    byId(db.project, projects.map((row) => row.projectId), PROJECT_SELECT),
    byId(db.user, users.map((row) => row.userId), USER_SELECT),
  ]);
  const featureKeys = [...new Set([...Object.keys(AI_FEATURES), ...features.map((row) => row.featureKey)])];
  return {
    features: featureKeys.map((key) => ({ value: key, label: AI_FEATURES[key] || key })),
    models: models.map((row) => ({ value: row.model, label: row.model })),
    projects: projects.map((row) => {
      const project = projectLabel(projectMap.get(row.projectId));
      return { value: row.projectId, label: project.clientName ? `${project.title} (${project.clientName})` : project.title };
    }),
    users: users.map((row) => ({ value: row.userId, label: userMap.get(row.userId)?.fullName || userMap.get(row.userId)?.email || row.userId })),
  };
};

// ---- CSV ----------------------------------------------------------------------------------------------

/** One CSV cell; a value a spreadsheet would run as a formula is kept as text. */
export const csvCell = (value) => {
  let cell = value === null || value === undefined ? "" : value instanceof Date ? value.toISOString() : String(value);
  if (typeof value !== "number" && /^[=+\-@\t\r]/.test(cell)) cell = `'${cell}`;
  return `"${cell.replace(/"/g, '""')}"`;
};

const CSV_COLUMNS = Object.freeze([
  ["Time (UTC)", (row) => row.createdAt],
  ["Feature", (row) => AI_FEATURES[row.featureKey] || row.featureKey],
  ["Feature key", (row) => row.featureKey],
  ["Title", (row) => row.title],
  ["Model", (row) => row.model],
  ["Provider", (row) => row.provider],
  ["Status", (row) => row.responseStatus],
  ["HTTP code", (row) => row.responseStatusCode],
  ["Duration ms", (row) => (row.durationMs === null ? "" : Math.round(row.durationMs))],
  ["Prompt tokens", (row) => row.promptTokens],
  ["Completion tokens", (row) => row.completionTokens],
  ["Total tokens", (row) => row.totalTokens],
  ["Cost INR", (row) => row.costInRupees],
  ["Cost recalculated", (row) => (row.costRecalculated ? "yes" : "no")],
  ["Cost source", (row) => row.metadata?.costSource],
  ["Test", (row) => (row.isTest ? "yes" : "no")],
  ["Visitor type", (row) => row.visitorType],
  ["User", (row) => row.user?.fullName],
  ["User email", (row) => row.user?.email],
  ["User id", (row) => row.userId],
  ["Project", (row) => row.project?.title],
  ["Client", (row) => row.project?.clientName || row.project?.owner?.fullName],
  ["Project id", (row) => row.projectId],
  ["Guest session", (row) => row.guestSessionId],
  ["Page", (row) => row.pagePath],
  ["Request path", (row) => row.requestPath],
  ["Error", (row) => row.metadata?.errorMessage],
  ["Id", (row) => row.id],
]);

export const csvHeader = () => CSV_COLUMNS.map(([name]) => csvCell(name)).join(",");
export const csvLine = (row) => CSV_COLUMNS.map(([, read]) => csvCell(read(row))).join(",");

/** Writes every filtered call (newest first, at most maxRows) with write(), one batch at a time. */
export const exportAiUsageCsv = async (db, settings, filters, write, { maxRows = EXPORT_MAX_ROWS, batch = EXPORT_BATCH } = {}) => {
  const where = buildAiUsageWhere(filters);
  await write(`${csvHeader()}\n`);
  let cursor = null;
  let written = 0;
  while (written < maxRows) {
    const take = Math.min(batch, maxRows - written);
    const rows = await db.aIUsage.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { ...ROW_SELECT, user: { select: USER_SELECT }, project: { select: PROJECT_SELECT } },
    });
    if (!rows.length) break;
    await write(`${rows.map((row) => csvLine(publicRow(row, settings))).join("\n")}\n`);
    written += rows.length;
    cursor = rows[rows.length - 1].id;
    if (rows.length < take) break;
  }
  return written;
};
