// The Test lab's in-memory world (Admin → AI PM Control → Test lab). A small fake Prisma client that is
// good enough for the REAL engine, chat reader, messenger and plan store, plus the sample project and
// people they run on. Everything lives in this object and is thrown away after the run: nothing here
// touches the database, and nobody real is in it (example.com addresses, made-up numbers).
//
//   createSandboxPrisma({ now })          → fake client: prisma.<model>.findMany/create/update/..., $transaction
//   seedSandboxProject(prisma, options)   → { project, client, expert, pm, proposal, conversation }
//   SANDBOX_PEOPLE                        → the sample client, expert and project manager
//
// Supported query features (what the AI PM code uses): where with equality, null, Dates, in, notIn, not,
// gt, gte, lt, lte, startsWith, endsWith, contains, has, AND, OR, NOT; orderBy (one or many keys),
// take, skip, top-level select; unique constraints (P2002) like the real schema.

// ------------------------------------------------------------------ people

/** Clearly made-up people. The ids say "sandbox" so a test row can never pass for a real one. */
export const SANDBOX_PEOPLE = Object.freeze({
  client: Object.freeze({ id: "sandbox_client", fullName: "Priya Sharma", email: "priya@example.com", phoneNumber: "+91 90000 00001", phone: null, role: "CLIENT" }),
  expert: Object.freeze({ id: "sandbox_expert", fullName: "Arjun Mehta", email: "arjun@example.com", phoneNumber: "+91 90000 00002", phone: null, role: "FREELANCER" }),
  pm: Object.freeze({ id: "sandbox_pm", fullName: "Catalance PM (sample)", email: "pm@example.com", phoneNumber: "+91 90000 00003", phone: null, role: "PROJECT_MANAGER" }),
});

export const SANDBOX_PROJECT_ID = "sandbox_project";

// ------------------------------------------------------------------ fake Prisma

// Values Prisma fills in when a row is created without them (schema.prisma defaults, nullable fields null).
const MODEL_DEFAULTS = {
  aiPmProject: () => ({
    status: "ACTIVE",
    settings: {},
    clientMessageMode: "DRAFT",
    freelancerMessageMode: "AUTO",
    takeoverById: null,
    takeoverAt: null,
    chatCursorAt: null,
    lastRunAt: null,
    lastDailyRunDate: null,
    endDate: null,
  }),
  aiPmPhase: () => ({
    status: "PENDING",
    revisionRounds: 0,
    weeklyTargets: [],
    approvalRequestedAt: null,
    clientApprovedAt: null,
    paymentStepStatus: "NONE",
    dueDate: null,
    sopPhaseId: null,
  }),
  aiPmTask: () => ({
    status: "TODO",
    waitingOn: "FREELANCER",
    isChangeRequest: false,
    revisionRound: null,
    carriedOverCount: 0,
    rejectionCount: 0,
    lastAssignedAt: null,
    verifiedAt: null,
    completedAt: null,
    clientApprovedAt: null,
    workLink: null,
    verification: null,
    verificationNote: null,
    lastStatusReply: null,
    lastStatusNote: null,
    sopTaskKey: null,
    sopStep: null,
    description: null,
    doneDefinition: null,
    sourceMessageId: null,
    dueDate: null,
    order: 0,
  }),
  aiPmMessageTag: () => ({ channel: "CHAT", answeredAt: null, needsAnswer: false, linkedTaskId: null, summary: null, confidence: null }),
  aiPmOutbox: () => ({ status: "QUEUED", channels: [], deliveries: [], subject: null, scheduledFor: null, sentAt: null, error: null, approvedById: null, dedupeKey: null }),
  aiPmEscalation: () => ({ status: "OPEN", pmDecision: null, pmInstruction: null, resolvedAt: null, resolvedById: null, triedSoFar: null, relatedTaskId: null, relatedPhaseId: null, sourceMessageId: null }),
  aiPmRunLog: () => ({ read: {}, changes: [], messages: [], escalations: [], finishedAt: null, error: null, trigger: null }),
  chatMessage: () => ({ deleted: false, attachment: null, readAt: null, role: "user" }),
  chatConversation: () => ({ projectTitle: null, createdById: null }),
};

const UNIQUE = {
  aiPmProject: [["projectId"]],
  aiPmSop: [["serviceKey"]],
  aiPmMessageTag: [["aiProjectId", "messageRef"]],
  aiPmOutbox: [["aiProjectId", "dedupeKey"]],
  aiPmEscalation: [["aiProjectId", "dedupeKey"]],
};

const ISO_RE = /^\d{4}-\d{2}-\d{2}T/;
const comparable = (value) => (value instanceof Date ? value.getTime() : typeof value === "string" && ISO_RE.test(value) ? new Date(value).getTime() : value);
const same = (a, b) => (a ?? null) === (b ?? null) || comparable(a) === comparable(b);
const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !(value instanceof Date) && !Array.isArray(value);

const OPERATORS = new Set(["equals", "in", "notIn", "not", "gt", "gte", "lt", "lte", "startsWith", "endsWith", "contains", "has", "mode"]);

const text = (value, insensitive) => (insensitive ? String(value ?? "").toLowerCase() : String(value ?? ""));

const matchCondition = (value, cond) => {
  if (cond === undefined) return true;
  if (!isPlainObject(cond)) return same(value, cond);
  const keys = Object.keys(cond);
  if (!keys.every((key) => OPERATORS.has(key))) return JSON.stringify(value ?? null) === JSON.stringify(cond); // a JSON value
  const insensitive = cond.mode === "insensitive";
  if ("equals" in cond && !same(value, cond.equals)) return false;
  if ("in" in cond && !(cond.in || []).some((item) => same(value, item))) return false;
  if ("notIn" in cond && (cond.notIn || []).some((item) => same(value, item))) return false;
  if ("not" in cond && (isPlainObject(cond.not) ? matchCondition(value, cond.not) : same(value, cond.not))) return false;
  if ("gt" in cond && !(value != null && comparable(value) > comparable(cond.gt))) return false;
  if ("gte" in cond && !(value != null && comparable(value) >= comparable(cond.gte))) return false;
  if ("lt" in cond && !(value != null && comparable(value) < comparable(cond.lt))) return false;
  if ("lte" in cond && !(value != null && comparable(value) <= comparable(cond.lte))) return false;
  if ("startsWith" in cond && !text(value, insensitive).startsWith(text(cond.startsWith, insensitive))) return false;
  if ("endsWith" in cond && !text(value, insensitive).endsWith(text(cond.endsWith, insensitive))) return false;
  if ("contains" in cond && !text(value, insensitive).includes(text(cond.contains, insensitive))) return false;
  if ("has" in cond && !(Array.isArray(value) && value.some((item) => same(item, cond.has)))) return false;
  return true;
};

export const matchesWhere = (row, where = {}) =>
  Object.entries(where || {}).every(([key, cond]) => {
    if (key === "AND") return (Array.isArray(cond) ? cond : [cond]).every((sub) => matchesWhere(row, sub));
    if (key === "OR") return (Array.isArray(cond) ? cond : [cond]).some((sub) => matchesWhere(row, sub));
    if (key === "NOT") return !(Array.isArray(cond) ? cond : [cond]).some((sub) => matchesWhere(row, sub));
    return matchCondition(row[key], cond);
  });

const sortRows = (list, orderBy) => {
  const orders = (Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []).flatMap((order) => Object.entries(order || {}));
  if (!orders.length) return [...list];
  return [...list].sort((a, b) => {
    for (const [key, rawDir] of orders) {
      const dir = typeof rawDir === "object" ? rawDir?.sort : rawDir;
      const x = comparable(a[key]);
      const y = comparable(b[key]);
      if (x === y || (x == null && y == null)) continue;
      if (x == null) return 1; // nulls last, like Postgres ascending
      if (y == null) return -1;
      return (x > y ? 1 : -1) * (dir === "desc" ? -1 : 1);
    }
    return 0;
  });
};

const copy = (value) => (value === undefined ? undefined : structuredClone(value));

const pick = (row, select) => {
  if (!row) return null;
  const out = copy(row);
  if (!select) return out;
  return Object.fromEntries(Object.keys(select).filter((key) => select[key]).map((key) => [key, out[key] ?? null]));
};

const uniqueError = (name, fields) =>
  Object.assign(new Error(`Unique constraint failed on the fields: (${fields.join(",")}) in ${name}`), { code: "P2002" });
const notFoundError = (name) => Object.assign(new Error(`No ${name} record found.`), { code: "P2025" });

/**
 * A fresh fake Prisma client. Any model name works (an unknown one is simply an empty table), so code
 * that touches a table this file did not plan for still stays in memory instead of failing.
 */
export const createSandboxPrisma = ({ now = () => new Date() } = {}) => {
  const tables = {};
  let sequence = 0;
  const clock = () => new Date(now());

  const model = (name) => {
    if (!tables[name]) tables[name] = [];
    const rows = tables[name];
    const find = (where) => rows.filter((row) => matchesWhere(row, where));
    const checkUnique = (row, selfId = null) => {
      for (const fields of UNIQUE[name] || []) {
        if (fields.some((field) => row[field] === null || row[field] === undefined)) continue;
        if (rows.some((other) => other.id !== selfId && fields.every((field) => same(other[field], row[field])))) throw uniqueError(name, fields);
      }
    };
    const insert = (data) => {
      const at = clock();
      const row = { id: `sbx_${name}_${++sequence}`, createdAt: at, updatedAt: at, ...(MODEL_DEFAULTS[name]?.() || {}), ...copy(data) };
      checkUnique(row);
      rows.push(row);
      return row;
    };
    const change = (row, data) => {
      const next = { ...row, ...copy(data), updatedAt: data?.updatedAt ? new Date(data.updatedAt) : clock() };
      // Prisma's atomic number operations ({ increment: 1 }) — not used today, kept honest if they appear.
      for (const [key, value] of Object.entries(data || {})) {
        if (isPlainObject(value) && ("increment" in value || "decrement" in value)) {
          next[key] = (Number(row[key]) || 0) + (Number(value.increment) || 0) - (Number(value.decrement) || 0);
        }
      }
      checkUnique(next, row.id);
      Object.assign(row, next);
      return row;
    };
    return {
      rows,
      findUnique: async ({ where, select } = {}) => pick(find(where)[0], select),
      findUniqueOrThrow: async ({ where, select } = {}) => {
        const row = find(where)[0];
        if (!row) throw notFoundError(name);
        return pick(row, select);
      },
      findFirst: async ({ where, select, orderBy, skip = 0 } = {}) => pick(sortRows(find(where), orderBy)[skip], select),
      findMany: async ({ where, select, orderBy, take, skip = 0 } = {}) => {
        let list = sortRows(find(where), orderBy).slice(skip);
        if (Number.isInteger(take) && take >= 0) list = list.slice(0, take);
        return list.map((row) => pick(row, select));
      },
      count: async ({ where } = {}) => find(where).length,
      create: async ({ data, select } = {}) => pick(insert(data), select),
      createMany: async ({ data = [] } = {}) => {
        for (const item of Array.isArray(data) ? data : [data]) insert(item);
        return { count: Array.isArray(data) ? data.length : 1 };
      },
      update: async ({ where, data, select } = {}) => {
        const row = find(where)[0];
        if (!row) throw notFoundError(name);
        return pick(change(row, data), select);
      },
      updateMany: async ({ where, data } = {}) => {
        const list = find(where);
        for (const row of list) change(row, data);
        return { count: list.length };
      },
      upsert: async ({ where, create, update, select } = {}) => {
        const row = find(where)[0];
        return pick(row ? change(row, update) : insert(create), select);
      },
      delete: async ({ where, select } = {}) => {
        const index = rows.findIndex((row) => matchesWhere(row, where));
        if (index < 0) throw notFoundError(name);
        const [row] = rows.splice(index, 1);
        return pick(row, select);
      },
      deleteMany: async ({ where } = {}) => {
        let count = 0;
        for (let i = rows.length - 1; i >= 0; i -= 1) {
          if (matchesWhere(rows[i], where)) {
            rows.splice(i, 1);
            count += 1;
          }
        }
        return { count };
      },
    };
  };

  const client = { tables };
  client.$transaction = async (work) => (typeof work === "function" ? work(proxy) : Promise.all(work));
  client.$connect = async () => {};
  client.$disconnect = async () => {};

  const proxy = new Proxy(client, {
    get(target, key) {
      if (key in target) return target[key];
      // Never a thenable (await prisma), never an internal ($queryRaw and friends are not offered).
      if (typeof key !== "string" || key === "then" || key.startsWith("$") || key.startsWith("_")) return undefined;
      target[key] = model(key);
      return target[key];
    },
  });
  return proxy;
};

// ------------------------------------------------------------------ the sample project

/**
 * Puts the sample project, its three people, the accepted proposal and the project chat into the fake
 * client. `customSop` ({ phases:[{id,name}], tasks:[{id,title,phase}] }) is the agreed step list, so the
 * plan follows the service chosen in the Test lab whatever the title says.
 * Round 6 (R2): `soldTime` (projects/sold-time.js shape) is kept with the proposal like a WhatsApp sale keeps it
 * (proposalJson.contextSnapshot.soldTime), so the plan fits it as it would on a real project.
 */
export const seedSandboxProject = async (
  prisma,
  { title, serviceKey = null, serviceName = null, description = "", deliverables = [], timeline = "6 weeks", customSop = null, hiredAt = new Date(), soldTime = null } = {}
) => {
  const { client, expert, pm } = SANDBOX_PEOPLE;
  for (const person of [client, expert, pm]) await prisma.user.create({ data: { ...person, roles: [person.role] } });
  const project = await prisma.project.create({
    data: {
      id: SANDBOX_PROJECT_ID,
      title,
      description,
      timeline,
      duration: null,
      featuresDeliverables: [...deliverables],
      primaryObjectives: [],
      projectOverview: null,
      serviceType: serviceName,
      serviceKey,
      proposalJson: { scope: description, deliverables: [...deliverables], ...(soldTime ? { contextSnapshot: { soldTime: { ...soldTime } } } : {}) },
      customSop,
      isSopApprovedByPM: Boolean(customSop),
      ownerId: client.id,
      managerId: pm.id,
      status: "IN_PROGRESS",
      externalLink: null,
      stagingUrl: null,
      verifiedTasks: [],
      completedTasks: [],
    },
  });
  // Hired the same morning: a new project (welcome messages), not one the AI joins half-way.
  const proposal = await prisma.proposal.create({
    data: { id: "sandbox_proposal", projectId: project.id, freelancerId: expert.id, status: "ACCEPTED", createdAt: new Date(hiredAt), updatedAt: new Date(hiredAt) },
  });
  const conversation = await prisma.chatConversation.create({
    data: { id: "sandbox_chat", service: `CHAT:${project.id}:${client.id}:${expert.id}`, projectTitle: title, createdById: client.id },
  });
  return { project, client, expert, pm, proposal, conversation };
};
