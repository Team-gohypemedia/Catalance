// Round 4 (C1): the approval gate on the REAL paths that invite, hire and pay an expert:
// POST /proposals (createProposal), PATCH /proposals/:id/status ACCEPTED (updateProposalStatus),
// "Find freelancers" / WhatsApp sends (sendProjectToSelectedFreelancers), the "Get quotes" ranking,
// and POST payout request (createPayoutRequest). Pending experts are blocked, approved experts are
// allowed, an already accepted (running) proposal is unaffected.
// No DB: lib/prisma.js, notification-util, open-to-work and the matcher are replaced in-process
// (module.registerHooks) so the real controller / service code runs on an in-memory fake prisma.
import test from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

const srcHref = new URL("../../../", import.meta.url).href; // backend/src/
const STUBS = {
  "lib/prisma.js": `
    export const prisma = new Proxy({}, { get: (_t, key) => globalThis.__c1FakePrisma?.[key] });
    export const Prisma = { PrismaClientKnownRequestError: class extends Error {}, TransactionIsolationLevel: { Serializable: "Serializable" } };`,
  "lib/notification-util.js": `export const sendNotificationToUser = async () => true;`,
  "lib/freelancer-open-to-work.js": `export const syncFreelancerOpenToWorkStatus = async () => null; export const collectActiveProjectCounts = async () => new Map(); export const OPEN_TO_WORK_MIN_ACTIVE_PROJECT_COUNT = 5;`,
  "services/proposal-matching.service.js": `
    export const matchFreelancersForProposal = async () => ({ results: globalThis.__c1Ranked || [] });
    export const enrichMatchedFreelancersWithAi = async () => [];
    export const matchFreelancersForProposalPayload = async () => ({ results: [] });`,
};
const canHook = typeof nodeModule.registerHooks === "function";
if (canHook) {
  nodeModule.registerHooks({
    load(url, context, nextLoad) {
      if (url.startsWith(srcHref)) {
        const rel = url.slice(srcHref.length);
        if (STUBS[rel]) return { format: "module", source: STUBS[rel], shortCircuit: true };
      }
      return nextLoad(url, context);
    },
  });
}

const NOW = new Date("2026-12-31T06:30:00.000Z");
const clone = (value) => structuredClone(value);
const pick = (row, select) => (select ? Object.fromEntries(Object.keys(select).filter((k) => select[k] === true).map((k) => [k, row?.[k]])) : clone(row));
const matchWhere = (row, where = {}) =>
  Object.entries(where).every(([key, cond]) => {
    if (key === "OR") return cond.some((sub) => matchWhere(row, sub));
    if (key === "AND") return cond.every((sub) => matchWhere(row, sub));
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      if ("in" in cond) return cond.in.includes(row[key]);
      if ("has" in cond) return (row[key] || []).includes(cond.has);
      if ("not" in cond) return row[key] !== cond.not;
      return true;
    }
    return row[key] === cond;
  });

const makeDb = () => {
  const users = new Map([
    ["client_1", { id: "client_1", fullName: "Client Example", role: "CLIENT", roles: [], status: "ACTIVE", onboardingComplete: true }],
    ["exp_ok", { id: "exp_ok", fullName: "Approved Expert", role: "FREELANCER", roles: [], status: "ACTIVE", onboardingComplete: true }],
    ["exp_pending", { id: "exp_pending", fullName: "Pending Expert", role: "FREELANCER", roles: [], status: "PENDING_APPROVAL", onboardingComplete: true }],
    ["exp_half", { id: "exp_half", fullName: "Half Expert", role: "FREELANCER", roles: [], status: "ACTIVE", onboardingComplete: false }],
  ]);
  const projects = new Map([["proj_1", { id: "proj_1", title: "Cafe website", ownerId: "client_1", status: "DRAFT", spent: 0, budget: 18000, paymentPlanVersion: "v3", proposalContent: "Website for a cafe", description: "d" }]]);
  const proposals = new Map([
    ["prop_pending", { id: "prop_pending", projectId: "proj_1", freelancerId: "exp_pending", status: "QUOTED", amount: 9000, coverLetter: "c", createdAt: NOW, updatedAt: NOW }],
    ["prop_running", { id: "prop_running", projectId: "proj_1", freelancerId: "exp_pending", status: "ACCEPTED", amount: 9000, coverLetter: "c", createdAt: NOW, updatedAt: NOW }],
  ]);
  const created = [];
  let seq = 0;
  const client = {
    user: {
      findUnique: async ({ where, select }) => (users.has(where.id) ? pick(users.get(where.id), select) : null),
      findMany: async ({ where, select }) => [...users.values()].filter((u) => matchWhere(u, where)).map((u) => pick(u, select)),
    },
    project: {
      findUnique: async ({ where, select, include }) => {
        const p = projects.get(where.id);
        if (!p) return null;
        const out = select ? pick(p, select) : clone(p);
        if (include?.proposals) out.proposals = [...proposals.values()].filter((x) => x.projectId === p.id && x.id !== "prop_running").map((x) => ({ id: x.id, freelancerId: x.freelancerId, status: x.status }));
        return out;
      },
      update: async ({ where, data }) => Object.assign(projects.get(where.id), data),
    },
    proposal: {
      findUnique: async ({ where, include }) => {
        const row = proposals.get(where.id);
        if (!row) return null;
        const out = clone(row);
        if (include?.project) out.project = clone(projects.get(row.projectId));
        if (include?.freelancer) out.freelancer = clone(users.get(row.freelancerId));
        return out;
      },
      findFirst: async () => null,
      findMany: async ({ where }) => [...proposals.values()].filter((p) => matchWhere(p, where) && p.id !== "prop_running").map((p) => ({ id: p.id, freelancerId: p.freelancerId, status: p.status })),
      create: async ({ data }) => {
        seq += 1;
        const row = { id: `new_${seq}`, createdAt: NOW, updatedAt: NOW, ...data };
        created.push(row);
        return clone(row);
      },
    },
    freelancerProfile: { findUnique: async () => ({ paymentDetails: {} }) },
    $queryRaw: async () => [{ locked: true }],
    $executeRaw: async () => 1,
    $transaction: async (fn) => fn(client),
  };
  return { client, created };
};

const invoke = (handler, { user, params = {}, body = {} }) =>
  new Promise((resolve, reject) => {
    let status = 200;
    const res = {
      status(code) {
        status = code;
        return res;
      },
      json: (payload) => resolve({ status, body: JSON.parse(JSON.stringify(payload)) }),
      send: () => resolve({ status, body: null }),
    };
    Promise.resolve(handler({ user: { ...user, sub: user.id }, params, body, headers: {}, query: {} }, res, (error) => (error ? reject(error) : resolve({ status, body: null })))).catch(reject);
  });

const quiet = async (fn) => {
  const original = [console.log, console.info];
  console.log = () => {};
  console.info = () => {};
  try {
    return await fn();
  } finally {
    [console.log, console.info] = original;
  }
};

const load = async () => ({
  proposals: await import(new URL("controllers/proposal.controller.js", srcHref).href),
  autoSend: await import(new URL("services/proposal-auto-send.service.js", srcHref).href),
  payouts: await import(new URL("controllers/payoutRequest.controller.js", srcHref).href),
});

const skip = !canHook && "module.registerHooks unavailable";

test("POST /proposals: a client cannot invite a pending expert; an approved one is invited", { skip }, async () => {
  const { proposals } = await load();
  const db = makeDb();
  globalThis.__c1FakePrisma = db.client;
  const client = { id: "client_1", role: "CLIENT" };
  await assert.rejects(
    () => quiet(() => invoke(proposals.createProposal, { user: client, body: { projectId: "proj_1", freelancerId: "exp_pending", amount: 18000, coverLetter: "hi" } })),
    (error) => error.statusCode === 403 && error.details?.code === "EXPERT_NOT_APPROVED",
  );
  await assert.rejects(
    () => quiet(() => invoke(proposals.createProposal, { user: client, body: { projectId: "proj_1", freelancerId: "exp_half", amount: 18000, coverLetter: "hi" } })),
    (error) => error.statusCode === 403,
    "onboarding not finished counts as pending",
  );
  assert.equal(db.created.length, 0);
  const ok = await quiet(() => invoke(proposals.createProposal, { user: client, body: { projectId: "proj_1", freelancerId: "exp_ok", amount: 18000, coverLetter: "hi" } }));
  assert.ok(ok.status < 300, `approved expert invited (status ${ok.status})`);
  assert.deepEqual(db.created.map((row) => row.freelancerId), ["exp_ok"]);
});

test("POST /proposals: a pending expert cannot send their own quote", { skip }, async () => {
  const { proposals } = await load();
  const db = makeDb();
  globalThis.__c1FakePrisma = db.client;
  await assert.rejects(
    () => quiet(() => invoke(proposals.createProposal, { user: { id: "exp_pending", role: "FREELANCER" }, body: { projectId: "proj_1", amount: 9000, coverLetter: "me" } })),
    (error) => error.statusCode === 403 && /still being reviewed/.test(error.message),
  );
});

test("PATCH /proposals/:id/status ACCEPTED: no NEW hire of a pending expert; a running (accepted) one stays", { skip }, async () => {
  const { proposals } = await load();
  const db = makeDb();
  globalThis.__c1FakePrisma = db.client;
  await assert.rejects(
    () => quiet(() => invoke(proposals.updateProposalStatus, { user: { id: "client_1", role: "CLIENT" }, params: { id: "prop_pending" }, body: { status: "ACCEPTED" } })),
    (error) => error.statusCode === 403 && error.details?.code === "EXPERT_NOT_APPROVED",
  );
  // the pending expert's already accepted project: accepting again is the idempotent "already hired" answer
  const running = await quiet(() => invoke(proposals.updateProposalStatus, { user: { id: "exp_pending", role: "FREELANCER" }, params: { id: "prop_running" }, body: { status: "ACCEPTED" } }));
  assert.equal(running.status, 200);
  assert.equal(running.body.data.status, "ACCEPTED");
});

test("Find freelancers / WhatsApp send and Get quotes: pending experts get no invite", { skip }, async () => {
  const { autoSend } = await load();
  const db = makeDb();
  globalThis.__c1FakePrisma = db.client;
  const manual = await quiet(() => autoSend.sendProjectToSelectedFreelancers({ projectId: "proj_1", ownerId: "client_1", freelancerIds: ["exp_pending", "exp_half", "exp_ok"] }));
  assert.deepEqual(manual.sentFreelancerIds, ["exp_ok"]);
  const db2 = makeDb();
  globalThis.__c1FakePrisma = db2.client;
  globalThis.__c1Ranked = [{ id: "exp_pending" }, { id: "exp_half" }, { id: "exp_ok" }];
  const auto = await quiet(() => autoSend.autoSendProjectToTopMatches({ projectId: "proj_1", ownerId: "client_1" }));
  assert.deepEqual(auto.sentFreelancerIds, ["exp_ok"]);
  globalThis.__c1Ranked = [];
});

test("POST payout request: pending experts cannot ask for a NEW payout; approved experts pass the gate", { skip }, async () => {
  const { payouts } = await load();
  const db = makeDb();
  globalThis.__c1FakePrisma = db.client;
  const blocked = await quiet(() => invoke(payouts.createPayoutRequest, { user: { id: "exp_pending" }, body: { amount: 1000 } }));
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.code, "EXPERT_NOT_APPROVED");
  const approved = await quiet(() => invoke(payouts.createPayoutRequest, { user: { id: "exp_ok" }, body: { amount: 1000 } }));
  assert.equal(approved.status, 400, "past the gate: the next check (payment details) answers");
  assert.match(approved.body.message, /payment details/);
});

test("POST payout request: an ACTIVE expert whose onboarding flag is unset still asks for money already earned", { skip }, async () => {
  const { payouts } = await load();
  const db = makeDb();
  globalThis.__c1FakePrisma = db.client;
  const half = await quiet(() => invoke(payouts.createPayoutRequest, { user: { id: "exp_half" }, body: { amount: 1000 } }));
  assert.equal(half.status, 400, "past the gate: the next check (payment details) answers");
  assert.match(half.body.message, /payment details/);
});
