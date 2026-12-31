// In-memory stand-in for the Prisma client, just enough for pm-handover.js and the admin change of project
// manager in project.controller.js: findUnique / findFirst / findMany / create / update / updateMany / count,
// where filters (equals, in, notIn, not, startsWith, gte/lte, OR / AND, relation filters), select / include of
// relations (with their own where / take), orderBy and take. No database.

const RELATIONS = {
  project: {
    owner: { model: "user", kind: "one", local: "ownerId", foreign: "id" },
    manager: { model: "user", kind: "one", local: "managerId", foreign: "id" },
    proposals: { model: "proposal", kind: "many", local: "id", foreign: "projectId" },
  },
  user: {
    managedProjects: { model: "project", kind: "many", local: "id", foreign: "managerId" },
  },
  aiPmProject: {
    project: { model: "project", kind: "one", local: "projectId", foreign: "id" },
  },
  aiPmEscalation: {
    aiProject: { model: "aiPmProject", kind: "one", local: "aiProjectId", foreign: "id" },
  },
};

const MODELS = [
  "user",
  "project",
  "proposal",
  "aiPmProject",
  "aiPmEscalation",
  "aiPmTask",
  "aiPmRunLog",
  "engagementAdminAuditLog",
  "chatConversation",
  "chatMessage",
  "notification",
];

const isPlainObject = (value) => value && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date);
const comparable = (value) => (value instanceof Date ? value.getTime() : value);
const OPERATORS = new Set(["equals", "in", "notIn", "not", "startsWith", "gte", "lte", "gt", "lt", "contains"]);

const matchValue = (value, condition) => {
  if (!isPlainObject(condition) || !Object.keys(condition).every((key) => OPERATORS.has(key))) {
    return comparable(value ?? null) === comparable(condition ?? null);
  }
  return Object.entries(condition).every(([op, arg]) => {
    switch (op) {
      case "equals":
        return comparable(value ?? null) === comparable(arg ?? null);
      case "in":
        return arg.map(comparable).includes(comparable(value));
      case "notIn":
        return !arg.map(comparable).includes(comparable(value));
      case "not":
        return !matchValue(value, arg);
      case "startsWith":
        return typeof value === "string" && value.startsWith(arg);
      case "contains":
        return typeof value === "string" && value.includes(arg);
      case "gte":
        return value != null && comparable(new Date(value)) >= comparable(new Date(arg));
      case "lte":
        return value != null && comparable(new Date(value)) <= comparable(new Date(arg));
      case "gt":
        return value != null && comparable(new Date(value)) > comparable(new Date(arg));
      case "lt":
        return value != null && comparable(new Date(value)) < comparable(new Date(arg));
      default:
        return false;
    }
  });
};

const sortRows = (rows, orderBy) => {
  const orders = (Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []).flatMap((entry) => Object.entries(entry));
  if (!orders.length) return rows;
  return [...rows].sort((left, right) => {
    for (const [field, direction] of orders) {
      const a = comparable(left[field] ?? null);
      const b = comparable(right[field] ?? null);
      if (a === b) continue;
      if (a === null) return 1;
      if (b === null) return -1;
      const result = a < b ? -1 : 1;
      return direction === "desc" ? -result : result;
    }
    return 0;
  });
};

export const createFakeDb = (seed = {}, { now = () => new Date("2026-12-31T06:30:00.000Z") } = {}) => {
  const tables = Object.fromEntries(MODELS.map((model) => [model, (seed[model] || []).map((row) => ({ ...row }))]));
  let sequence = 0;
  const nextId = (model) => `${model}_${++sequence}`;
  const calls = [];

  const related = (model, row, name) => {
    const relation = RELATIONS[model]?.[name];
    if (!relation) return undefined;
    const rows = tables[relation.model].filter((other) => other[relation.foreign] != null && other[relation.foreign] === row[relation.local]);
    return relation.kind === "one" ? rows[0] || null : rows;
  };

  const matches = (model, row, where = {}) =>
    Object.entries(where || {}).every(([key, condition]) => {
      if (condition === undefined) return true;
      if (key === "OR") return condition.some((part) => matches(model, row, part));
      if (key === "AND") return (Array.isArray(condition) ? condition : [condition]).every((part) => matches(model, row, part));
      if (key === "NOT") return !matches(model, row, condition);
      const relation = RELATIONS[model]?.[key];
      if (relation) {
        const value = related(model, row, key);
        if (relation.kind === "one") return value ? matches(relation.model, value, condition) : condition === null;
        if (condition.some) return value.some((other) => matches(relation.model, other, condition.some));
        return true;
      }
      return matchValue(row[key], condition);
    });

  const shape = (model, row, args = {}) => {
    if (!row) return null;
    const out = { ...row };
    const picks = { ...(args.include || {}), ...(args.select || {}) };
    for (const [key, pick] of Object.entries(picks)) {
      const relation = RELATIONS[model]?.[key];
      if (!relation || !pick) continue;
      const nested = isPlainObject(pick) ? pick : {};
      let value = related(model, row, key);
      if (relation.kind === "many") {
        value = sortRows(value.filter((other) => matches(relation.model, other, nested.where)), nested.orderBy);
        if (nested.take) value = value.slice(0, nested.take);
        out[key] = value.map((other) => shape(relation.model, other, nested));
      } else {
        out[key] = shape(relation.model, value, nested);
      }
    }
    return out;
  };

  const findMany = (model, args = {}) => {
    let rows = sortRows(tables[model].filter((row) => matches(model, row, args.where)), args.orderBy);
    if (args.take) rows = rows.slice(0, args.take);
    return rows.map((row) => shape(model, row, args));
  };

  const delegate = (model) => ({
    findUnique: async (args = {}) => {
      calls.push({ model, op: "findUnique", args });
      return findMany(model, { ...args, take: 1 })[0] || null;
    },
    findFirst: async (args = {}) => {
      calls.push({ model, op: "findFirst", args });
      return findMany(model, { ...args, take: 1 })[0] || null;
    },
    findMany: async (args = {}) => {
      calls.push({ model, op: "findMany", args });
      return findMany(model, args);
    },
    count: async (args = {}) => tables[model].filter((row) => matches(model, row, args.where)).length,
    create: async ({ data, ...args } = {}) => {
      calls.push({ model, op: "create", args: { data } });
      const at = now();
      const row = { id: nextId(model), createdAt: at, updatedAt: at, ...(model === "aiPmRunLog" ? { startedAt: at } : {}), ...data };
      tables[model].push(row);
      return shape(model, row, args);
    },
    update: async ({ where, data, ...args } = {}) => {
      calls.push({ model, op: "update", args: { where, data } });
      const row = tables[model].find((candidate) => matches(model, candidate, where));
      if (!row) throw Object.assign(new Error(`${model} not found`), { code: "P2025" });
      Object.assign(row, data, { updatedAt: now() });
      return shape(model, row, args);
    },
    updateMany: async ({ where, data } = {}) => {
      calls.push({ model, op: "updateMany", args: { where, data } });
      const rows = tables[model].filter((candidate) => matches(model, candidate, where));
      rows.forEach((row) => Object.assign(row, data, { updatedAt: now() }));
      return { count: rows.length };
    },
  });

  const db = Object.fromEntries(MODELS.map((model) => [model, delegate(model)]));
  db.$transaction = async (input) => (typeof input === "function" ? input(db) : Promise.all(input));
  db.tables = tables;
  db.calls = calls;
  return db;
};
