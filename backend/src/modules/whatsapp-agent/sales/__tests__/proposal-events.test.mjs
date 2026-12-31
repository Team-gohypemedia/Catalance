// Part E: proposal events (hooks) + the additive emits in proposal.controller.js and
// proposal-auto-send.service.js, incl. keepPrivate. No DB, no .env: lib/prisma.js, notification-util,
// open-to-work and the matcher are replaced in-process (module.registerHooks) by fakes, so the REAL
// controller/service code runs against an in-memory fake prisma. When git has the pre-change commit,
// the responses are compared with the original files (byte-for-byte with no hooks registered).
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as nodeModule from "node:module";

import {
  __resetProposalEventHooks,
  emitProposalEvent,
  hasProposalEventHooks,
  registerProposalEventHook,
} from "../../../../services/proposal-events.service.js";

const BASELINE_COMMIT = "ee16b266"; // before Part E's edits
const srcUrl = new URL("../../../../", import.meta.url); // backend/src/
const repoRoot = fileURLToPath(new URL("../../", srcUrl));

// ------------------------------------------------------------------ pure hook behaviour
test("events: no hooks = immediate no-op", async () => {
  __resetProposalEventHooks();
  assert.equal(hasProposalEventHooks(), false);
  const started = Date.now();
  await emitProposalEvent({ type: "proposal.created", proposalId: "p1" });
  assert.ok(Date.now() - started < 50);
});

test("events: hooks run in parallel, get a frozen event with `at`, same name replaces", async () => {
  __resetProposalEventHooks();
  const seen = [];
  registerProposalEventHook("a", async (event) => {
    await new Promise((r) => setTimeout(r, 200));
    seen.push(["a-old", event.proposalId]);
  });
  registerProposalEventHook("a", async (event) => {
    await new Promise((r) => setTimeout(r, 200));
    seen.push(["a", event.proposalId, Object.isFrozen(event), event.at instanceof Date]);
  });
  registerProposalEventHook("b", async () => {
    await new Promise((r) => setTimeout(r, 200));
    seen.push(["b"]);
  });
  const started = Date.now();
  await emitProposalEvent({ type: "proposal.status_changed", proposalId: "p2" });
  assert.ok(Date.now() - started < 350, "parallel (~200 ms), not 400 ms serial");
  assert.deepEqual(seen.sort(), [["a", "p2", true, true], ["b"]]);
  __resetProposalEventHooks();
});

test("events: a throwing hook is logged and swallowed; the others still run", async () => {
  __resetProposalEventHooks();
  const errors = [];
  const originalError = console.error;
  console.error = (...args) => errors.push(args.join(" "));
  let ran = false;
  try {
    registerProposalEventHook("sync-throw", () => {
      throw new Error("boom");
    });
    registerProposalEventHook("async-throw", async () => {
      throw new Error("bang");
    });
    registerProposalEventHook("ok", async () => {
      ran = true;
    });
    await emitProposalEvent({ type: "proposal.created" }); // must not reject
  } finally {
    console.error = originalError;
    __resetProposalEventHooks();
  }
  assert.equal(ran, true);
  assert.equal(errors.filter((line) => /boom|bang/.test(line)).length, 2);
});

test("events: a slow hook is waited for at most the timeout", async () => {
  __resetProposalEventHooks();
  const originalWarn = console.warn;
  console.warn = () => {};
  let finished = false;
  try {
    registerProposalEventHook("slow", () => new Promise((r) => setTimeout(() => r((finished = true)), 400)));
    const started = Date.now();
    await emitProposalEvent({ type: "proposal.created" }, { timeoutMs: 60 });
    const waited = Date.now() - started;
    assert.ok(waited >= 55 && waited < 300, `waited ${waited} ms`);
    assert.equal(finished, false, "the slow hook keeps running in the background");
  } finally {
    console.warn = originalWarn;
    __resetProposalEventHooks();
  }
});

test("events: unregister function removes only its own hook", async () => {
  __resetProposalEventHooks();
  const off = registerProposalEventHook("x", () => {});
  assert.equal(hasProposalEventHooks(), true);
  off();
  assert.equal(hasProposalEventHooks(), false);
});

// ------------------------------------------------------------------ wiring: real controller/service on a fake prisma
const STUBS = {
  "lib/prisma.js": `
    export const prisma = new Proxy({}, { get: (_t, key) => globalThis.__partEFakePrisma?.[key] });
    export const Prisma = { PrismaClientKnownRequestError: class PrismaClientKnownRequestError extends Error {}, TransactionIsolationLevel: { Serializable: "Serializable" } };`,
  "lib/notification-util.js": `export const sendNotificationToUser = async (...args) => { (globalThis.__partENotifications ||= []).push(args[1]?.title); return true; };`,
  "lib/freelancer-open-to-work.js": `export const syncFreelancerOpenToWorkStatus = async () => null; export const collectActiveProjectCounts = async () => new Map(); export const OPEN_TO_WORK_MIN_ACTIVE_PROJECT_COUNT = 5;`,
  "services/proposal-matching.service.js": `export const matchFreelancersForProposal = async () => ({ results: [] }); export const enrichMatchedFreelancersWithAi = async () => []; export const matchFreelancersForProposalPayload = async () => ({ results: [] });`,
  // Channels used by the REAL notification-util (loaded as lib/notification-util.REAL.js below).
  "lib/socket-manager.js": `export const sendSocketNotification = () => { (globalThis.__partEChannels ||= []).push("socket"); return true; };`,
  "lib/email-service.js": `export const sendEmail = async () => { (globalThis.__partEChannels ||= []).push("email"); return true; };`,
  "lib/whatsapp.js": `export const sendWhatsappNotification = async (msg) => { (globalThis.__partEChannels ||= []).push("whatsapp"); return { delivered: true }; };`,
  "lib/firebase-admin.js": `export const sendPushNotification = async () => { (globalThis.__partEChannels ||= []).push("push"); return { success: true }; };`,
};
const BASELINE_FILES = {
  "controllers/proposal.controller.BASELINE.js": "backend/src/controllers/proposal.controller.js",
  "services/proposal-auto-send.service.BASELINE.js": "backend/src/services/proposal-auto-send.service.js",
};
const REAL_FILES = { "lib/notification-util.REAL.js": "lib/notification-util.js" }; // current working-tree file, own URL
const baselineSource = {};
for (const [virtual, path] of Object.entries(BASELINE_FILES)) {
  try {
    baselineSource[virtual] = execFileSync("git", ["show", `${BASELINE_COMMIT}:${path}`], { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    baselineSource[virtual] = null;
  }
}
const srcHref = srcUrl.href;
const canHook = typeof nodeModule.registerHooks === "function";
if (canHook) {
  nodeModule.registerHooks({
    resolve(specifier, context, nextResolve) {
      for (const virtual of [...Object.keys(BASELINE_FILES), ...Object.keys(REAL_FILES)]) {
        if (specifier.endsWith(virtual.split("/").pop())) return { url: new URL(virtual, srcHref).href, shortCircuit: true, format: "module" };
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url.startsWith(srcHref)) {
        const rel = url.slice(srcHref.length);
        if (STUBS[rel]) return { format: "module", source: STUBS[rel], shortCircuit: true };
        if (rel in baselineSource) return { format: "module", source: baselineSource[rel] || "export {};", shortCircuit: true };
        if (REAL_FILES[rel]) return { format: "module", source: readFileSync(fileURLToPath(new URL(REAL_FILES[rel], srcHref)), "utf8"), shortCircuit: true };
      }
      return nextLoad(url, context);
    },
  });
}

const FIXED = new Date("2026-12-23T06:30:00.000Z");
const clone = (value) => structuredClone(value);
const pick = (row, select) => (select ? Object.fromEntries(Object.keys(select).filter((k) => select[k] === true).map((k) => [k, row[k]])) : clone(row));
const matchWhere = (row, where = {}) =>
  Object.entries(where).every(([key, cond]) => {
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      if ("in" in cond) return cond.in.includes(row[key]);
      if ("not" in cond) return row[key] !== cond.not;
      return true;
    }
    return row[key] === cond;
  });

const makeDb = ({ siblings = [], prepayments = null } = {}) => {
  const projects = new Map([
    ["proj_1", { id: "proj_1", title: "Brew Point website", ownerId: "client_1", status: "DRAFT", spent: 0, budget: 18000, paymentPlanVersion: "v3", proposalContent: "Website for a cafe", description: "d" }],
  ]);
  const proposals = new Map([
    ["prop_q", { id: "prop_q", projectId: "proj_1", freelancerId: "exp_1", status: "PENDING", amount: 9000, coverLetter: "c", rejectionReason: null, rejectionReasonKey: null, createdAt: FIXED, updatedAt: FIXED }],
    ["prop_q2", { id: "prop_q2", projectId: "proj_1", freelancerId: "exp_2", status: "QUOTED", amount: 9000, coverLetter: "c", rejectionReason: null, rejectionReasonKey: null, createdAt: FIXED, updatedAt: FIXED }],
  ]);
  const users = new Map([
    ["client_1", { id: "client_1", fullName: "Priya Sharma", role: "CLIENT" }],
    ["exp_1", { id: "exp_1", fullName: "Rohit Verma", role: "FREELANCER", status: "ACTIVE", onboardingComplete: true }],
    ["exp_2", { id: "exp_2", fullName: "Asha Rao", role: "FREELANCER", status: "ACTIVE", onboardingComplete: true }],
    ["exp_3", { id: "exp_3", fullName: "Kiran Das", role: "FREELANCER", status: "ACTIVE", onboardingComplete: true }],
    ["exp_4", { id: "exp_4", fullName: "Meena Iyer", role: "FREELANCER", status: "ACTIVE", onboardingComplete: true }],
  ]);
  const calls = [];
  let seq = 0;
  const withRelations = (row, spec) => {
    const out = clone(row);
    if (spec?.project) out.project = spec.project === true ? clone(projects.get(row.projectId)) : pick(projects.get(row.projectId), spec.project.select);
    if (spec?.freelancer) out.freelancer = clone(users.get(row.freelancerId));
    return out;
  };
  const client = {
    proposal: {
      findUnique: async ({ where, include, select }) => (proposals.get(where.id) ? (select && !select.project ? pick(proposals.get(where.id), select) : withRelations(proposals.get(where.id), include || select)) : null),
      findFirst: async ({ where }) => clone([...proposals.values()].find((p) => matchWhere(p, where)) || null),
      findMany: async ({ where, select }) => [...proposals.values()].filter((p) => matchWhere(p, where)).map((p) => pick(p, select)),
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const p of proposals.values()) if (matchWhere(p, where)) (Object.assign(p, data), (count += 1));
        calls.push(["proposal.updateMany", data.status, count]);
        return { count };
      },
      deleteMany: async ({ where }) => {
        calls.push(["proposal.deleteMany", [...where.projectId.in]]);
        return { count: 0 };
      },
      update: async ({ where, data, include }) => {
        Object.assign(proposals.get(where.id), data, { updatedAt: FIXED });
        calls.push(["proposal.update", where.id, data.status]);
        return withRelations(proposals.get(where.id), include);
      },
      create: async ({ data, select }) => {
        seq += 1;
        const row = { id: `prop_new_${seq}`, createdAt: FIXED, updatedAt: FIXED, rejectionReason: null, rejectionReasonKey: null, followupGuidanceSent: false, budgetReminderSent: false, ...data };
        proposals.set(row.id, row);
        calls.push(["proposal.create", row.freelancerId, row.status, row.amount]);
        return pick(row, select);
      },
    },
    project: {
      findUnique: async ({ where, select, include }) => {
        const p = projects.get(where.id);
        if (!p) return null;
        const out = select ? pick(p, select) : clone(p);
        if (include?.proposals) out.proposals = [...proposals.values()].filter((x) => x.projectId === p.id).map((x) => ({ id: x.id, freelancerId: x.freelancerId, status: x.status }));
        return out;
      },
      findMany: async () => siblings.map((id) => ({ id })),
      update: async ({ where, data }) => {
        calls.push(["project.update", where.id, clone(data)]);
        Object.assign(projects.get(where.id), data);
        return clone(projects.get(where.id));
      },
      deleteMany: async ({ where }) => {
        calls.push(["project.deleteMany", [...where.id.in]]);
        return { count: where.id.in.length };
      },
    },
    ...(prepayments
      ? {
          whatsAppPrepayment: {
            findMany: async ({ where }) => {
              if (prepayments === "throw") throw new Error("relation whatsapp_prepayments does not exist");
              return prepayments.filter((p) => where.projectId.in.includes(p.projectId) && where.status.in.includes(p.status)).map((p) => ({ projectId: p.projectId }));
            },
          },
        }
      : {}),
    user: {
      findMany: async ({ where }) => where.id.in.filter((id) => users.has(id)).map((id) => ({ id })),
      // round 4 (C1): the approval gate reads the expert's status (all experts here are approved).
      findUnique: async ({ where, select }) => (users.has(where.id) ? pick({ roles: [], ...users.get(where.id) }, select) : null),
    },
    $queryRaw: async () => [{ locked: true }],
    $executeRaw: async () => 1,
    $transaction: async (fn) => fn(client),
  };
  return { client, projects, proposals, calls };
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
    };
    handler({ user: { ...user, sub: user.id }, params, body, headers: {} }, res, (error) => (error ? reject(error) : resolve({ status, body: null })));
  });

const quiet = async (fn) => {
  const original = console.log;
  console.log = () => {};
  try {
    return await fn();
  } finally {
    console.log = original;
  }
};

const loadModules = async () => {
  const controller = await import(new URL("controllers/proposal.controller.js", srcHref).href);
  const autoSend = await import(new URL("services/proposal-auto-send.service.js", srcHref).href);
  const baseController = baselineSource["controllers/proposal.controller.BASELINE.js"] ? await import(new URL("controllers/proposal.controller.BASELINE.js", srcHref).href) : null;
  const baseAutoSend = baselineSource["services/proposal-auto-send.service.BASELINE.js"] ? await import(new URL("services/proposal-auto-send.service.BASELINE.js", srcHref).href) : null;
  return { controller, autoSend, baseController, baseAutoSend };
};

const SCENARIOS = [
  { name: "client invites an expert (createProposal)", fn: "createProposal", user: { id: "client_1", role: "CLIENT" }, body: { projectId: "proj_1", freelancerId: "exp_3", amount: 18000, coverLetter: "hi" } },
  // Changed on purpose after the baseline (the expert accepting now hires them, it no longer sends a quote),
  // so the no-hooks baseline comparison skips it; see "expert accepting hires them" below.
  { name: "expert accepts the invite → ACCEPTED (hired)", fn: "updateProposalStatus", user: { id: "exp_1", role: "FREELANCER" }, params: { id: "prop_q" }, body: { status: "ACCEPTED" }, changedSinceBaseline: true },
  { name: "client hires a quoted expert → ACCEPTED", fn: "updateProposalStatus", user: { id: "client_1", role: "CLIENT" }, params: { id: "prop_q2" }, body: { status: "ACCEPTED" } },
  // The expert's response changed on purpose after the baseline (WS-F4: experts see only their own pay, never
  // the client's budget or payments), so only the DB writes are compared for it; see the freelancer view check.
  { name: "expert declines with a reason", fn: "updateProposalStatus", user: { id: "exp_1", role: "FREELANCER" }, params: { id: "prop_q" }, body: { status: "REJECTED", rejectionReasonKey: "custom", rejectionReason: "Too busy" }, responseChangedSinceBaseline: true },
];

test("controller: with no hooks the responses and DB writes equal the original controller", { skip: !canHook && "module.registerHooks unavailable" }, async (t) => {
  __resetProposalEventHooks();
  const { controller, baseController } = await loadModules();
  if (!baseController) return t.skip(`git commit ${BASELINE_COMMIT} not available`);
  assert.ok(!baselineSource["controllers/proposal.controller.BASELINE.js"].includes("emitProposalEvent"), "baseline is the pre-change file");
  for (const scenario of SCENARIOS.filter((s) => !s.changedSinceBaseline)) {
    const run = async (mod) => {
      const db = makeDb();
      globalThis.__partEFakePrisma = db.client;
      const out = await quiet(() => invoke(mod[scenario.fn], scenario));
      return { out, calls: db.calls };
    };
    const before = await run(baseController);
    const after = await run(controller);
    if (scenario.responseChangedSinceBaseline) {
      assert.deepEqual(after.calls, before.calls, `${scenario.name}: DB writes`);
      assert.equal(after.out.status, before.out.status, `${scenario.name}: status`);
      const project = after.out.body?.data?.project;
      assert.equal(project?.freelancerView, true, `${scenario.name}: expert view`);
      assert.equal("spent" in (project || {}), false, `${scenario.name}: no client payments`);
      continue;
    }
    assert.deepEqual(after, before, scenario.name);
  }
});

test("controller: emits proposal events with from/to status and actor role", { skip: !canHook && "module.registerHooks unavailable" }, async () => {
  __resetProposalEventHooks();
  const { controller } = await loadModules();
  const events = [];
  registerProposalEventHook("spy", (event) => events.push(event));
  try {
    for (const scenario of SCENARIOS.slice(0, 3)) {
      globalThis.__partEFakePrisma = makeDb().client;
      await quiet(() => invoke(controller[scenario.fn], scenario));
    }
    await new Promise((r) => setTimeout(r, 10)); // createProposal emits fire-and-forget
  } finally {
    __resetProposalEventHooks();
  }
  const brief = events.map((e) => [e.type, e.proposalId === undefined ? "?" : e.projectId, e.fromStatus, e.toStatus, e.actorRole, e.ownerId]);
  assert.deepEqual(brief, [
    ["proposal.created", "proj_1", null, "PENDING", "CLIENT", "client_1"],
    ["proposal.status_changed", "proj_1", "PENDING", "ACCEPTED", "FREELANCER", "client_1"],
    ["proposal.status_changed", "proj_1", "QUOTED", "ACCEPTED", "CLIENT", "client_1"],
  ]);
  assert.equal(events[1].freelancerId, "exp_1");
  assert.equal(events[2].actorId, "client_1");
  assert.ok(events.every((e) => e.at instanceof Date));
});

test("controller: the hire waits for hooks, and the response shows what a hook applied (prepayment)", { skip: !canHook && "module.registerHooks unavailable" }, async () => {
  __resetProposalEventHooks();
  const { controller } = await loadModules();
  const db = makeDb();
  globalThis.__partEFakePrisma = db.client;
  registerProposalEventHook("prepayment", async (event) => {
    if (event.toStatus !== "ACCEPTED" || event.actorRole !== "CLIENT") return;
    await new Promise((r) => setTimeout(r, 30));
    Object.assign(db.projects.get(event.projectId), { spent: 4248, status: "IN_PROGRESS" });
  });
  try {
    const { body } = await quiet(() => invoke(controller.updateProposalStatus, SCENARIOS[2]));
    assert.equal(body.data.status, "ACCEPTED");
    assert.equal(body.data.project.spent, 4248);
    assert.equal(body.data.project.status, "IN_PROGRESS");
    assert.equal(body.data.amount, 18000, "client still sees the client price");
  } finally {
    __resetProposalEventHooks();
  }
});

test("controller: a failing hook never breaks the request", { skip: !canHook && "module.registerHooks unavailable" }, async () => {
  __resetProposalEventHooks();
  const { controller } = await loadModules();
  globalThis.__partEFakePrisma = makeDb().client;
  registerProposalEventHook("broken", () => {
    throw new Error("listener down");
  });
  const originalError = console.error;
  console.error = () => {};
  try {
    const { status, body } = await quiet(() => invoke(controller.updateProposalStatus, SCENARIOS[1]));
    assert.equal(status, 200);
    assert.equal(body.data.status, "ACCEPTED");
  } finally {
    console.error = originalError;
    __resetProposalEventHooks();
  }
});

test("controller: an expert accepting the client's proposal hires them (no quote step)", { skip: !canHook && "module.registerHooks unavailable" }, async () => {
  __resetProposalEventHooks();
  const { controller } = await loadModules();
  const db = makeDb();
  globalThis.__partEFakePrisma = db.client;
  globalThis.__partENotifications = [];
  const { status, body } = await quiet(() => invoke(controller.updateProposalStatus, SCENARIOS[1]));
  assert.equal(status, 200);
  assert.equal(body.data.status, "ACCEPTED");
  assert.equal(db.proposals.get("prop_q").status, "ACCEPTED");
  assert.equal(db.proposals.get("prop_q2").status, "REJECTED", "the other open quote is closed");
  assert.equal(db.proposals.get("prop_q2").rejectionReasonKey, "system_awarded_to_another");
  // The project waits for the client's first payment, priced at the client price (2x the v3 quote).
  assert.deepEqual(
    db.calls.filter((c) => c[0] === "project.update"),
    [["project.update", "proj_1", { status: "AWAITING_PAYMENT", budget: 18000 }]]
  );
  assert.ok(globalThis.__partENotifications.includes("Proposal Accepted"), "the client is told to pay and start (round 4: no emojis)");
  assert.ok(!globalThis.__partENotifications.includes("New quote received"));

  // Accepting again is a no-op.
  const callsBefore = db.calls.length;
  globalThis.__partENotifications = [];
  const again = await quiet(() => invoke(controller.updateProposalStatus, SCENARIOS[1]));
  assert.equal(again.body.data.status, "ACCEPTED");
  assert.equal(db.calls.length, callsBefore, "no new writes");
  assert.deepEqual(globalThis.__partENotifications, []);
});

test("controller: an expert cannot accept once another expert is hired", { skip: !canHook && "module.registerHooks unavailable" }, async () => {
  __resetProposalEventHooks();
  const { controller } = await loadModules();
  const db = makeDb();
  db.proposals.get("prop_q2").status = "ACCEPTED";
  globalThis.__partEFakePrisma = db.client;
  const originalError = console.error;
  console.error = () => {};
  try {
    await assert.rejects(
      quiet(() => invoke(controller.updateProposalStatus, SCENARIOS[1])),
      (error) => error.statusCode === 409
    );
  } finally {
    console.error = originalError;
  }
  assert.equal(db.proposals.get("prop_q").status, "PENDING");
});

test("auto-send: keepPrivate keeps a DRAFT project DRAFT and emits proposal.created per invite", { skip: !canHook && "module.registerHooks unavailable" }, async () => {
  __resetProposalEventHooks();
  const { autoSend } = await loadModules();
  const db = makeDb();
  db.proposals.clear();
  globalThis.__partEFakePrisma = db.client;
  const events = [];
  registerProposalEventHook("spy", (event) => events.push(event));
  try {
    const result = await quiet(() => autoSend.sendProjectToSelectedFreelancers({ projectId: "proj_1", ownerId: "client_1", freelancerIds: ["exp_1", "exp_2"], keepPrivate: true }));
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(result.status, "DRAFT");
    assert.equal(db.projects.get("proj_1").status, "DRAFT");
    assert.equal(db.calls.filter((c) => c[0] === "project.update").length, 0);
    assert.deepEqual(result.sentFreelancerIds, ["exp_1", "exp_2"]);
    assert.deepEqual(db.calls.filter((c) => c[0] === "proposal.create").map((c) => c.slice(1)), [["exp_1", "PENDING", 9000], ["exp_2", "PENDING", 9000]]);
    assert.deepEqual(events.map((e) => [e.type, e.freelancerId, e.toStatus, e.actorRole]), [
      ["proposal.created", "exp_1", "PENDING", "CLIENT"],
      ["proposal.created", "exp_2", "PENDING", "CLIENT"],
    ]);
  } finally {
    __resetProposalEventHooks();
  }
});

test("auto-send: default (no keepPrivate) still opens the DRAFT project, same as the original", { skip: !canHook && "module.registerHooks unavailable" }, async () => {
  __resetProposalEventHooks();
  const { autoSend, baseAutoSend } = await loadModules();
  const run = async (mod) => {
    const db = makeDb();
    db.proposals.clear();
    globalThis.__partEFakePrisma = db.client;
    const result = await quiet(() => mod.sendProjectToSelectedFreelancers({ projectId: "proj_1", ownerId: "client_1", freelancerIds: ["exp_1", "exp_4"] }));
    return { result, calls: db.calls, status: db.projects.get("proj_1").status };
  };
  const after = await run(autoSend);
  assert.equal(after.result.status, "OPEN");
  assert.equal(after.status, "OPEN");
  if (baseAutoSend) assert.deepEqual(after, await run(baseAutoSend));
});

// ------------------------------------------------------------------ guard: sibling cleanup keeps projects with a WhatsApp prepayment
test("controller: the post-hire sibling cleanup never deletes a project holding a WhatsApp prepayment", { skip: !canHook && "module.registerHooks unavailable" }, async (t) => {
  __resetProposalEventHooks();
  const { controller, baseController } = await loadModules();
  const hire = SCENARIOS[2];
  const deletedWith = async (mod, options) => {
    const db = makeDb(options);
    globalThis.__partEFakePrisma = db.client;
    const originalError = console.error;
    console.error = () => {};
    try {
      await quiet(() => invoke(mod.updateProposalStatus, hire));
    } finally {
      console.error = originalError;
    }
    return db.calls.filter((c) => c[0].endsWith("deleteMany"));
  };
  const prepayments = [
    { projectId: "proj_paid", status: "PAID" },
    { projectId: "proj_link", status: "CREATED" },
    { projectId: "proj_old", status: "EXPIRED" },
  ];
  assert.deepEqual(await deletedWith(controller, { siblings: ["proj_paid", "proj_link", "proj_old"], prepayments }), [
    ["proposal.deleteMany", ["proj_old"]],
    ["project.deleteMany", ["proj_old"]],
  ]);
  assert.deepEqual(await deletedWith(controller, { siblings: ["proj_paid"], prepayments }), [], "all held: nothing deleted");
  // Check unavailable (no table / no model): exactly as before.
  const asBefore = [
    ["proposal.deleteMany", ["proj_a", "proj_b"]],
    ["project.deleteMany", ["proj_a", "proj_b"]],
  ];
  assert.deepEqual(await deletedWith(controller, { siblings: ["proj_a", "proj_b"], prepayments: "throw" }), asBefore);
  assert.deepEqual(await deletedWith(controller, { siblings: ["proj_a", "proj_b"] }), asBefore);
  if (!baseController) return t.skip(`git commit ${BASELINE_COMMIT} not available for the baseline comparison`);
  assert.deepEqual(await deletedWith(baseController, { siblings: ["proj_a", "proj_b"] }), asBefore, "the original deletes the same way");
});

// ------------------------------------------------------------------ guard: no generic WhatsApp template to a WhatsApp sales lead before the hire
const notifyWorld = ({ lead = { stage: "sent" }, ownerId = "client_1", leadThrows = false } = {}) => {
  globalThis.__partEChannels = [];
  globalThis.__partEFakePrisma = {
    user: { findUnique: async () => ({ email: "phone-919876543210@phone.catalance.local", fullName: "Priya", phoneNumber: "919876543210", phone: null }) },
    notification: { create: async ({ data }) => (globalThis.__partEChannels.push("db"), { id: "n1", createdAt: FIXED, ...data }) },
    project: { findUnique: async () => ({ ownerId }) },
    whatsAppLead: {
      findFirst: async () => {
        if (leadThrows) throw new Error("db down");
        return lead;
      },
    },
  };
};
const QUOTE_NOTE = { audience: "client", type: "proposal", title: "New quote received", message: "Rohit sent a quote.", data: { projectId: "proj_1", proposalId: "prop_q", status: "QUOTED" } };

test("notifications: with the sales flow on, a pre-hire WhatsApp sales lead gets no generic WhatsApp template (in-app, email, socket, push stay)", { skip: !canHook && "module.registerHooks unavailable" }, async () => {
  const { sendNotificationToUser } = await import(new URL("lib/notification-util.REAL.js", srcHref).href);
  const previous = process.env.WHATSAPP_SALES_FLOW_ENABLED;
  const originalWarn = console.warn;
  console.warn = () => {};
  const channelsFor = async (env, world, note = QUOTE_NOTE, recipient = "client_1") => {
    if (env === undefined) delete process.env.WHATSAPP_SALES_FLOW_ENABLED;
    else process.env.WHATSAPP_SALES_FLOW_ENABLED = env;
    notifyWorld(world);
    await quiet(() => sendNotificationToUser(recipient, note));
    return [...globalThis.__partEChannels].sort();
  };
  const ALL = ["db", "email", "push", "socket", "whatsapp"];
  const NO_WHATSAPP = ["db", "email", "push", "socket"];
  try {
    assert.deepEqual(await channelsFor(undefined, {}), ALL, "flag off: exactly as before");
    assert.deepEqual(await channelsFor("false", {}), ALL);
    assert.deepEqual(await channelsFor("true", { lead: { stage: "sent" } }), NO_WHATSAPP, "pre-hire lead: template skipped");
    assert.deepEqual(await channelsFor("true", { lead: { stage: "accepted" } }), NO_WHATSAPP);
    for (const title of ["Freelancer May Be Unavailable", "Consider Increasing Budget", "Proposal Expired"]) {
      assert.deepEqual(await channelsFor("true", {}, { audience: "client", type: "proposal_followup", title, message: "m", data: { projectId: "proj_1", proposalId: "p" } }), NO_WHATSAPP, title);
    }
    assert.deepEqual(await channelsFor("true", { lead: { stage: "hired" } }), ALL, "after the hire: as before");
    assert.deepEqual(await channelsFor("true", { lead: null }), ALL, "not a sales lead project");
    assert.deepEqual(await channelsFor("true", { ownerId: "client_1" }, QUOTE_NOTE, "exp_1"), ALL, "the expert (not the owner) still gets it");
    assert.deepEqual(await channelsFor("true", {}, { ...QUOTE_NOTE, data: { proposalId: "p" } }), ALL, "no projectId");
    assert.deepEqual(await channelsFor("true", { leadThrows: true }), ALL, "lookup error: send as before");
  } finally {
    console.warn = originalWarn;
    if (previous === undefined) delete process.env.WHATSAPP_SALES_FLOW_ENABLED;
    else process.env.WHATSAPP_SALES_FLOW_ENABLED = previous;
  }
});
