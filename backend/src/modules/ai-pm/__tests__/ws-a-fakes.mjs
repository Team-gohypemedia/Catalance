// In-memory Prisma fake for the WS-A tests (ops checks, delivery log, timeline, routes). Any model name
// works; relations used by the AI PM routes are resolved (aiPmProject.project, <row>.aiProject,
// project.owner). No database.

const isPlainObject = (value) => value && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date);
const time = (value) => (value instanceof Date ? value.getTime() : typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? new Date(value).getTime() : value);

const UNIQUE = {
  aiPmProject: [["projectId"]],
  aiPmOutbox: [["aiProjectId", "dedupeKey"]],
  aiPmEscalation: [["aiProjectId", "dedupeKey"]],
  whatsAppBotSetting: [["key"]],
};

export const createWsAPrisma = ({ clock = () => new Date(), data = {} } = {}) => {
  const tables = {};
  let seq = 0;
  const rowsOf = (name) => {
    if (!tables[name]) tables[name] = [];
    return tables[name];
  };
  for (const [name, rows] of Object.entries(data)) rowsOf(name).push(...rows);

  const relate = (name, row) => {
    if (!row) return row;
    const out = { ...row };
    if (name === "aiPmProject") out.project = rowsOf("project").find((entry) => entry.id === row.projectId) || null;
    if (name === "project") out.owner = rowsOf("user").find((entry) => entry.id === row.ownerId) || null;
    if (name !== "aiPmProject" && "aiProjectId" in row) out.aiProject = relate("aiPmProject", rowsOf("aiPmProject").find((entry) => entry.id === row.aiProjectId) || null);
    return out;
  };

  const matchValue = (actual, cond) => {
    if (cond === undefined) return true;
    if (isPlainObject(cond)) {
      const ops = ["in", "gte", "gt", "lte", "lt", "not", "startsWith", "contains", "hasSome", "has", "equals"];
      if (!Object.keys(cond).some((key) => ops.includes(key))) return actual ? matches(actual, cond) : false;
      if ("in" in cond && !cond.in.includes(actual)) return false;
      if ("gte" in cond && !(actual != null && time(actual) >= time(cond.gte))) return false;
      if ("gt" in cond && !(actual != null && time(actual) > time(cond.gt))) return false;
      if ("lte" in cond && !(actual != null && time(actual) <= time(cond.lte))) return false;
      if ("lt" in cond && !(actual != null && time(actual) < time(cond.lt))) return false;
      if ("not" in cond && matchValue(actual, cond.not)) return false;
      if ("startsWith" in cond && !String(actual ?? "").startsWith(cond.startsWith)) return false;
      if ("contains" in cond && !String(actual ?? "").includes(cond.contains)) return false;
      if ("hasSome" in cond && !(Array.isArray(actual) && cond.hasSome.some((value) => actual.includes(value)))) return false;
      if ("has" in cond && !(Array.isArray(actual) && actual.includes(cond.has))) return false;
      if ("equals" in cond && actual !== cond.equals) return false;
      return true;
    }
    if (cond === null) return actual === null || actual === undefined;
    return time(actual) === time(cond);
  };

  const matches = (row, where = {}) =>
    Object.entries(where || {}).every(([key, cond]) => {
      if (key === "OR") return cond.some((part) => matches(row, part));
      if (key === "AND") return cond.every((part) => matches(row, part));
      return matchValue(row[key], cond);
    });

  const sortRows = (rows, orderBy) => {
    const orders = Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : [];
    return [...rows].sort((a, b) => {
      for (const order of orders) {
        const [key, dir] = Object.entries(order)[0];
        const av = time(a[key]) ?? 0;
        const bv = time(b[key]) ?? 0;
        if (av < bv) return dir === "desc" ? 1 : -1;
        if (av > bv) return dir === "desc" ? -1 : 1;
      }
      return 0;
    });
  };

  const pick = (row, select) => {
    if (!row) return null;
    if (!select) return { ...row };
    const out = {};
    for (const [key, value] of Object.entries(select)) {
      if (!value) continue;
      if (isPlainObject(value) && value.select && isPlainObject(row[key])) out[key] = pick(row[key], value.select);
      else out[key] = row[key];
    }
    return out;
  };

  const model = (name) => {
    const rows = rowsOf(name);
    const related = () => rows.map((row) => relate(name, row));
    const checkUnique = (data, except = null) => {
      for (const fields of UNIQUE[name] || []) {
        if (fields.every((field) => data[field] !== null && data[field] !== undefined) && rows.some((row) => row !== except && fields.every((field) => row[field] === data[field]))) {
          throw Object.assign(new Error(`Unique constraint failed on the fields: (${fields.join(",")})`), { code: "P2002" });
        }
      }
    };
    return {
      rows,
      findUnique: async ({ where, select } = {}) => pick(related().find((row) => matches(row, where)) || null, select),
      findFirst: async ({ where, orderBy, select } = {}) => pick(sortRows(related().filter((row) => matches(row, where)), orderBy)[0] || null, select),
      findMany: async ({ where, orderBy, take, select } = {}) => {
        const list = sortRows(related().filter((row) => matches(row, where)), orderBy);
        return (take ? list.slice(0, take) : list).map((row) => pick(row, select));
      },
      count: async ({ where } = {}) => related().filter((row) => matches(row, where)).length,
      create: async ({ data }) => {
        checkUnique(data);
        const at = clock();
        const row = { id: `${name}_${++seq}`, createdAt: at, updatedAt: at, ...data };
        rows.push(row);
        return { ...row };
      },
      update: async ({ where, data }) => {
        const row = rows.find((entry) => matches(relate(name, entry), where));
        if (!row) throw Object.assign(new Error(`${name} not found`), { code: "P2025" });
        Object.assign(row, data, { updatedAt: clock() });
        return { ...row };
      },
      updateMany: async ({ where, data }) => {
        const list = rows.filter((entry) => matches(relate(name, entry), where));
        for (const row of list) Object.assign(row, data);
        return { count: list.length };
      },
      upsert: async ({ where, create, update }) => {
        const row = rows.find((entry) => matches(entry, where));
        if (row) {
          Object.assign(row, update, { updatedAt: clock() });
          return { ...row };
        }
        const at = clock();
        const created = { id: `${name}_${++seq}`, createdAt: at, updatedAt: at, ...create };
        rows.push(created);
        return { ...created };
      },
      groupBy: async ({ by, where } = {}) => {
        const groups = new Map();
        for (const row of related().filter((entry) => matches(entry, where))) {
          const key = by.map((field) => row[field]).join("|");
          if (!groups.has(key)) groups.set(key, { ...Object.fromEntries(by.map((field) => [field, row[field]])), _count: { _all: 0 } });
          groups.get(key)._count._all += 1;
        }
        return [...groups.values()];
      },
    };
  };

  const models = {};
  return new Proxy(
    { tables },
    {
      get(target, prop) {
        if (prop in target) return target[prop];
        if (typeof prop !== "string" || prop === "then") return undefined;
        if (!models[prop]) models[prop] = model(prop);
        return models[prop];
      },
    }
  );
};

export const quiet = { info() {}, warn() {}, error() {}, log() {} };
