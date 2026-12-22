// In-memory fakes for the messenger / bridge tests. No database, no network.

const matchValue = (actual, cond) => {
  if (cond === undefined) return true;
  if (cond === null) return actual === null || actual === undefined;
  if (cond instanceof Date) return actual instanceof Date && actual.getTime() === cond.getTime();
  if (typeof cond === "object" && !Array.isArray(cond)) {
    if ("in" in cond && !cond.in.includes(actual)) return false;
    if ("gte" in cond && !(actual && new Date(actual).getTime() >= new Date(cond.gte).getTime())) return false;
    if ("lte" in cond && !(actual && new Date(actual).getTime() <= new Date(cond.lte).getTime())) return false;
    if ("startsWith" in cond && !String(actual ?? "").startsWith(cond.startsWith)) return false;
    if ("endsWith" in cond && !(actual && String(actual).endsWith(cond.endsWith))) return false;
    if ("contains" in cond && !String(actual ?? "").includes(cond.contains)) return false;
    if ("has" in cond && !(Array.isArray(actual) && actual.includes(cond.has))) return false;
    if ("not" in cond && matchValue(actual, cond.not)) return false;
    return true;
  }
  return actual === cond;
};

export const matchWhere = (row, where = {}) => {
  for (const [key, cond] of Object.entries(where || {})) {
    if (key === "OR") {
      if (!cond.some((sub) => matchWhere(row, sub))) return false;
    } else if (key === "AND") {
      if (!cond.every((sub) => matchWhere(row, sub))) return false;
    } else if (!matchValue(row[key], cond)) return false;
  }
  return true;
};

const sortRows = (rows, orderBy) => {
  const orders = Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : [];
  return [...rows].sort((a, b) => {
    for (const order of orders) {
      const [key, dir] = Object.entries(order)[0];
      const av = a[key] instanceof Date ? a[key].getTime() : a[key] ?? 0;
      const bv = b[key] instanceof Date ? b[key].getTime() : b[key] ?? 0;
      if (av < bv) return dir === "desc" ? 1 : -1;
      if (av > bv) return dir === "desc" ? -1 : 1;
    }
    return 0;
  });
};

const pick = (row, select) => {
  if (!row || !select) return row ? { ...row } : null;
  const out = {};
  for (const key of Object.keys(select)) if (select[key]) out[key] = row[key];
  return out;
};

let counter = 0;
const nextId = (prefix) => `${prefix}_${++counter}`;

const makeModel = (name, rows, { unique = [], clock } = {}) => ({
  rows,
  findUnique: async ({ where, select }) => pick(rows.find((r) => matchWhere(r, where)) || null, select),
  findFirst: async ({ where, orderBy, select } = {}) => pick(sortRows(rows.filter((r) => matchWhere(r, where)), orderBy)[0] || null, select),
  findMany: async ({ where, orderBy, take, select } = {}) => {
    const list = sortRows(rows.filter((r) => matchWhere(r, where)), orderBy);
    return (take ? list.slice(0, take) : list).map((r) => pick(r, select));
  },
  create: async ({ data }) => {
    for (const fields of unique) {
      if (fields.every((f) => data[f] !== null && data[f] !== undefined) && rows.some((r) => fields.every((f) => r[f] === data[f]))) {
        const error = new Error(`Unique constraint failed on the fields: (${fields.join(",")})`);
        error.code = "P2002";
        throw error;
      }
    }
    const at = clock ? clock() : new Date();
    const row = { id: nextId(name), createdAt: at, updatedAt: at, ...data };
    rows.push(row);
    return { ...row };
  },
  update: async ({ where, data }) => {
    const row = rows.find((r) => matchWhere(r, where));
    if (!row) throw Object.assign(new Error(`${name} not found`), { code: "P2025" });
    Object.assign(row, data, { updatedAt: clock ? clock() : new Date() });
    return { ...row };
  },
  updateMany: async ({ where, data }) => {
    const list = rows.filter((r) => matchWhere(r, where));
    for (const row of list) Object.assign(row, data);
    return { count: list.length };
  },
});

export const createFakePrisma = ({ clock } = {}) => {
  const tables = {
    aiPmProject: [],
    aiPmOutbox: [],
    project: [],
    user: [],
    chatConversation: [],
    chatMessage: [],
    whatsAppMessage: [],
  };
  return {
    tables,
    aiPmProject: makeModel("aip", tables.aiPmProject, { clock }),
    aiPmOutbox: makeModel("out", tables.aiPmOutbox, { unique: [["aiProjectId", "dedupeKey"]], clock }),
    project: makeModel("proj", tables.project, { clock }),
    user: makeModel("user", tables.user, { clock }),
    chatConversation: makeModel("conv", tables.chatConversation, { clock }),
    chatMessage: makeModel("msg", tables.chatMessage, { clock }),
    whatsAppMessage: makeModel("wa", tables.whatsAppMessage, { clock }),
  };
};

export const quietLogger = { info() {}, warn() {}, error() {}, log() {} };

/** Seeds one project with a client, an expert and a human PM. */
export const seedProject = (prisma, overrides = {}) => {
  const n = prisma.tables.project.length + 1;
  const client = { id: `client_${n}`, fullName: "Meera Shah", email: `meera${n}@example.com`, phoneNumber: `+91 98765 0000${n}`, phone: null };
  const freelancer = { id: `fl_${n}`, fullName: "Aman Verma", email: `aman${n}@example.com`, phoneNumber: null, phone: `91911111111${n}` };
  const pm = { id: `pm_${n}`, fullName: "Priya PM", email: `priya${n}@example.com`, phoneNumber: `91922222222${n}`, phone: null };
  prisma.tables.user.push(client, freelancer, pm);
  const project = { id: `p_${n}`, title: overrides.title || "Bloom Bakery website", ownerId: client.id, budget: 25000 };
  prisma.tables.project.push(project);
  const aiProject = {
    id: `ai_${n}`,
    projectId: project.id,
    status: "ACTIVE",
    freelancerId: freelancer.id,
    clientId: client.id,
    humanPmId: pm.id,
    clientMessageMode: "AUTO",
    freelancerMessageMode: "AUTO",
    takeoverById: null,
    ...overrides.aiProject,
  };
  prisma.tables.aiPmProject.push(aiProject);
  return { client, freelancer, pm, project, aiProject };
};
