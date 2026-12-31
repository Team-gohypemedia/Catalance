// The engine with AI PM Control training (brain): getBrain wiring, the catalog texts the engine owns,
// the Rules settings, each person's language, working hours, the scheduler hours and the approval
// re-compose fix. In-memory fakes only (copied from engine.test.mjs): no database, no network.
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { createAiPmEngine } from "../engine.js";
import { createMessenger } from "../messenger.js";
import { createAiPmRouter } from "../router.js";
import { AI_PM_SCHEDULES, startAiPmScheduler } from "../scheduler.js";
import { atIst, isWorkingHours, nextOpening, resolveWorkHours, workingHoursBetween } from "../clock.js";
import { evaluateEscalations, expertSilence, fourthRevisionEscalation, overdueAnswerEscalation } from "../escalations.js";
import { validateContent } from "../brain/content.js";
import { resolveAiPmSettings } from "../brain/settings.js";
import { errorHandler } from "../../../middlewares/error-handler.js";
import { createFakePrisma as createMessengerPrisma, quietLogger, seedProject } from "./messenger-fakes.mjs";
import { getSopFromTitle } from "../../../../../src/shared/data/sopTemplates.js";

// Round 3: tasks go to their lead role (SOP assignedRole, else phase 1 = client, phase 4 = PM). These tests are
// about the expert's daily work, so the projects' agreed step list (the website steps) marks every step as the expert's.
const expertLedSop = (title) => {
  const sop = getSopFromTitle(title);
  return { ...sop, tasks: sop.tasks.map((task) => ({ ...task, assignedRole: "FREELANCER" })) };
};

const quiet = { log() {}, info() {}, warn() {}, error() {} };

// ---------------------------------------------------------------------------------------------
// In-memory Prisma fake (same as engine.test.mjs)
// ---------------------------------------------------------------------------------------------
const MODEL_DEFAULTS = {
  aiPmProject: () => ({ status: "ACTIVE", settings: {}, clientMessageMode: "DRAFT", freelancerMessageMode: "AUTO", takeoverById: null, takeoverAt: null, chatCursorAt: null, lastRunAt: null, lastDailyRunDate: null }),
  aiPmPhase: () => ({ status: "PENDING", revisionRounds: 0, weeklyTargets: [], approvalRequestedAt: null, clientApprovedAt: null, paymentStepStatus: "NONE", dueDate: null }),
  aiPmTask: () => ({ status: "TODO", waitingOn: "FREELANCER", isChangeRequest: false, revisionRound: null, carriedOverCount: 0, rejectionCount: 0, lastAssignedAt: null, verifiedAt: null, workLink: null, sopTaskKey: null, dueDate: null, order: 0 }),
  aiPmMessageTag: () => ({ answeredAt: null, needsAnswer: false, linkedTaskId: null }),
  aiPmOutbox: () => ({ status: "QUEUED", channels: [], deliveries: [] }),
  aiPmEscalation: () => ({ status: "OPEN", pmDecision: null, pmInstruction: null, resolvedAt: null }),
  aiPmRunLog: () => ({ read: {}, changes: [], messages: [], escalations: [], finishedAt: null, error: null }),
  project: () => ({ verifiedTasks: [], completedTasks: [], customSop: null, status: "IN_PROGRESS", spent: 0 }),
  proposal: () => ({}),
  user: () => ({}),
};
const UNIQUE = {
  aiPmProject: [["projectId"]],
  aiPmMessageTag: [["aiProjectId", "messageRef"]],
  aiPmOutbox: [["aiProjectId", "dedupeKey"]],
  aiPmEscalation: [["aiProjectId", "dedupeKey"]],
};

const cmp = (a) => (a instanceof Date ? a.getTime() : typeof a === "string" && /^\d{4}-\d{2}-\d{2}T/.test(a) ? new Date(a).getTime() : a);
const matches = (row, where = {}) =>
  Object.entries(where).every(([key, cond]) => {
    const value = row[key];
    if (cond && typeof cond === "object" && !(cond instanceof Date) && !Array.isArray(cond)) {
      if ("in" in cond && !cond.in.includes(value)) return false;
      if ("not" in cond && value === cond.not) return false;
      if ("gt" in cond && !(value != null && cmp(value) > cmp(cond.gt))) return false;
      if ("gte" in cond && !(value != null && cmp(value) >= cmp(cond.gte))) return false;
      if ("lt" in cond && !(value != null && cmp(value) < cmp(cond.lt))) return false;
      if ("lte" in cond && !(value != null && cmp(value) <= cmp(cond.lte))) return false;
      if ("startsWith" in cond && !String(value || "").startsWith(cond.startsWith)) return false;
      return true;
    }
    return (value ?? null) === (cond ?? null) || cmp(value) === cmp(cond);
  });
const pick = (row, select) => {
  if (!row) return null;
  const copy = structuredClone(row);
  if (!select) return copy;
  return Object.fromEntries(Object.keys(select).filter((key) => select[key]).map((key) => [key, copy[key]]));
};

const createFakePrisma = (clock) => {
  const tables = {};
  let seq = 0;
  const model = (name) => {
    tables[name] = tables[name] || [];
    const rows = tables[name];
    const sortRows = (list, orderBy) => {
      const orders = Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : [];
      return [...list].sort((a, b) => {
        for (const order of orders) {
          const [key, dir] = Object.entries(order)[0];
          const x = cmp(a[key]);
          const y = cmp(b[key]);
          if (x === y) continue;
          return (x > y ? 1 : -1) * (dir === "desc" ? -1 : 1);
        }
        return 0;
      });
    };
    const checkUnique = (row, selfId) => {
      for (const fields of UNIQUE[name] || []) {
        if (fields.some((f) => row[f] == null)) continue;
        if (rows.some((other) => other.id !== selfId && fields.every((f) => other[f] === row[f]))) {
          throw Object.assign(new Error(`Unique constraint failed on ${name}`), { code: "P2002" });
        }
      }
    };
    return {
      rows,
      findUnique: async ({ where, select } = {}) => pick(rows.find((row) => matches(row, where)), select),
      findFirst: async ({ where, select, orderBy } = {}) => pick(sortRows(rows.filter((row) => matches(row, where)), orderBy)[0], select),
      findMany: async ({ where, select, orderBy, take } = {}) => {
        let list = sortRows(rows.filter((row) => matches(row, where)), orderBy);
        if (take) list = list.slice(0, take);
        return list.map((row) => pick(row, select));
      },
      count: async ({ where } = {}) => rows.filter((row) => matches(row, where)).length,
      create: async ({ data, select }) => {
        const row = { id: `${name}_${++seq}`, createdAt: clock(), updatedAt: clock(), ...(MODEL_DEFAULTS[name]?.() || {}), ...structuredClone(data) };
        checkUnique(row);
        rows.push(row);
        return pick(row, select);
      },
      update: async ({ where, data, select }) => {
        const row = rows.find((item) => matches(item, where));
        if (!row) throw Object.assign(new Error(`${name} not found`), { code: "P2025" });
        const next = { ...row, ...structuredClone(data), updatedAt: clock() };
        checkUnique(next, row.id);
        Object.assign(row, next);
        return pick(row, select);
      },
      delete: async ({ where }) => {
        const index = rows.findIndex((item) => matches(item, where));
        const [row] = rows.splice(index, 1);
        return row;
      },
    };
  };
  const names = ["aiPmProject", "aiPmPhase", "aiPmTask", "aiPmMessageTag", "aiPmOutbox", "aiPmEscalation", "aiPmRunLog", "project", "proposal", "user"];
  const prisma = Object.fromEntries(names.map((name) => [name, model(name)]));
  prisma.$transaction = async (fn) => (typeof fn === "function" ? fn(prisma) : Promise.all(fn));
  return prisma;
};

// ---------------------------------------------------------------------------------------------
// World: two projects, fakes for parts A/B/C. Every composer call and enqueue is recorded.
// ---------------------------------------------------------------------------------------------
const MON = "2026-12-21"; // Monday
const TUE = "2026-12-22";
const WED = "2026-12-23";
const day = (key, hour = 10, minute = 0) => atIst(key, hour, minute);

const COMPOSER_METHODS = ["kickoff", "dailyTasks", "reminder", "progress", "approvalRequest", "askForLink", "answer", "escalation"];

const makeWorld = ({ start = day(MON, 9, 30), getBrain } = {}) => {
  let current = new Date(start);
  const clock = () => new Date(current);
  const prisma = createFakePrisma(clock);

  prisma.user.rows.push(
    { id: "client_1", fullName: "Riya Client", email: "riya@x.in", role: "CLIENT" },
    { id: "fl_1", fullName: "Asha Expert", email: "asha@x.in", role: "FREELANCER" },
    { id: "pm_1", fullName: "Pooja PM", email: "pooja@x.in", role: "PROJECT_MANAGER" },
    { id: "client_2", fullName: "Kabir Client", email: "kabir@x.in", role: "CLIENT" },
    { id: "fl_2", fullName: "Vikram Expert", email: "vikram@x.in", role: "FREELANCER" },
    { id: "admin_1", fullName: "Admin", email: "admin@x.in", role: "ADMIN", createdAt: new Date("2020-01-01") }
  );
  prisma.project.rows.push(
    { id: "p1", title: "Business website", description: "A 5 page website", ownerId: "client_1", managerId: "pm_1", featuresDeliverables: ["Home", "About"], proposalJson: { scope: "5 pages" }, verifiedTasks: [], completedTasks: [], customSop: expertLedSop("Business website"), status: "IN_PROGRESS" },
    { id: "p2", title: "Shop website", description: "Shop", ownerId: "client_2", managerId: null, featuresDeliverables: [], proposalJson: null, verifiedTasks: [], completedTasks: [], customSop: expertLedSop("Shop website"), status: "IN_PROGRESS" }
  );
  prisma.proposal.rows.push(
    { id: "prop_1", projectId: "p1", freelancerId: "fl_1", status: "ACCEPTED" },
    { id: "prop_2", projectId: "p2", freelancerId: "fl_2", status: "ACCEPTED" }
  );

  const sopLibrary = {
    resolveForProject: async () => ({
      source: "template",
      serviceKey: "website",
      phases: [
        { sopPhaseId: "1", name: "Onboarding", order: 1, steps: [1, 2, 3, 4].map((n) => ({ sopTaskKey: `1-w${n}`, sopTaskId: `w${n}`, title: `Step ${n}`, doneDefinition: `Step ${n} done`, typicalDays: 1 })) },
        { sopPhaseId: "2", name: "Build", order: 2, steps: [5, 6].map((n) => ({ sopTaskKey: `2-w${n}`, sopTaskId: `w${n}`, title: `Step ${n}`, doneDefinition: `Step ${n} done`, typicalDays: 2 })) },
      ],
    }),
  };
  const buildPlan = ({ project, sop, startDate }) => ({
    endDate: day("2027-01-30", 18),
    phases: sop.phases.map((phase, p) => ({
      sopPhaseId: phase.sopPhaseId,
      name: `${phase.name} (${project.title})`,
      order: phase.order,
      dueDate: day(p === 0 ? "2026-12-26" : "2027-01-15", 18),
      weeklyTargets: [],
      tasks: phase.steps.map((step, i) => ({
        sopTaskKey: step.sopTaskKey,
        sopStep: step.sopTaskId,
        title: `${step.title} for ${project.title}`,
        description: null,
        doneDefinition: step.doneDefinition,
        order: i + 1,
        dueDate: day(p === 0 ? "2026-12-24" : "2027-01-12", 18),
      })),
    })),
    startDate,
  });
  const planStore = {
    savePlan: async (aiProjectId, plan) => {
      for (const phase of plan.phases) {
        const row = await prisma.aiPmPhase.create({ data: { aiProjectId, sopPhaseId: phase.sopPhaseId, name: phase.name, order: phase.order, dueDate: phase.dueDate } });
        for (const task of phase.tasks) {
          await prisma.aiPmTask.create({ data: { aiProjectId, phaseId: row.id, sopTaskKey: task.sopTaskKey, sopStep: task.sopStep, title: task.title, doneDefinition: task.doneDefinition, order: task.order, dueDate: task.dueDate } });
        }
      }
    },
    applyEdit: async () => null,
    addTask: async (aiProjectId, phaseId, fields) => {
      // Like the real plan store: round numbers above 3 are refused.
      if (fields.revisionRound > 10) throw Object.assign(new Error("revision limit"), { code: "AIPM_REVISION_LIMIT" });
      const last = Math.max(0, ...prisma.aiPmTask.rows.filter((t) => t.aiProjectId === aiProjectId).map((t) => t.order || 0));
      return prisma.aiPmTask.create({ data: { aiProjectId, phaseId, ...fields, order: last + 1 } });
    },
  };

  const chat = [];
  let msgSeq = 0;
  const say = (projectId, senderId, content, tag = {}, at = clock()) => {
    const message = { id: `m${++msgSeq}`, projectId, senderId, content, createdAt: new Date(at), tag };
    chat.push(message);
    return message;
  };
  const chatReader = {
    loadNewMessages: async (aiProject, { since }) => {
      const ownerId = aiProject.project?.ownerId || aiProject.clientId;
      return chat
        .filter((m) => m.projectId === aiProject.projectId && (!since || m.createdAt > new Date(since)))
        .map((m) => ({
          id: m.id,
          conversationId: `conv_${m.projectId}`,
          senderId: m.senderId,
          senderRole: m.senderId === ownerId ? "CLIENT" : m.senderId === aiProject.freelancerId ? "FREELANCER" : "CATALANCE",
          content: m.content,
          createdAt: m.createdAt,
          channel: "CHAT",
        }));
    },
    tagMessages: async (aiProject, messages) =>
      messages.map((m) => {
        const tag = chat.find((c) => c.id === m.id)?.tag || {};
        return { messageId: m.id, type: "OTHER", linkedTaskId: null, summary: m.content, confidence: 0.9, needsAnswer: false, isOutsideScope: false, ...tag };
      }),
    parseStatusReply: (text, tasks) => {
      const out = [];
      const re = /(\d+)\s*(done|partly|not done)\s*(https?:\/\/\S+)?/gi;
      let match;
      while ((match = re.exec(text))) {
        const task = tasks.find((t) => t.index === Number(match[1]));
        if (!task) continue;
        const word = match[2].toLowerCase();
        out.push({ taskId: task.id, status: word === "done" ? "DONE" : word === "partly" ? "PARTLY_DONE" : "NOT_DONE", link: match[3] || null, note: null });
      }
      return out;
    },
  };
  const linkResults = new Map();
  const verifier = { verify: async ({ url }) => ({ result: linkResults.get(url) || "NOT_VERIFIED", note: "fake check", checkedAt: clock() }) };

  // The composer: `impl` can be changed by a test; every call (with its args) is recorded.
  const answerable = new Set();
  const impl = {
    kickoff: async ({ role, person, firstTasks }) => ({ subject: "Kickoff", body: `Hi ${person?.fullName}, kickoff (${role}). First: ${firstTasks.map((t) => t.title).join(", ")}` }),
    dailyTasks: async ({ project, tasks }) => ({ subject: "Today", body: `Today's tasks for ${project.title}:\n${tasks.map((t) => `${t.index}. ${t.title}`).join("\n")}` }),
    reminder: async ({ openTasks }) => ({ subject: "Reminder", body: `Reminder: ${openTasks.map((t) => t.title).join(", ")}` }),
    progress: async ({ moved, pendingFromClient }) => ({ subject: "Progress", body: `Update: ${moved.join(" ")} Pending: ${pendingFromClient.map((p) => p.name).join(", ")}` }),
    approvalRequest: async ({ item }) => ({ subject: "Please approve", body: `Please check ${item.name} ${item.link || ""}` }),
    askForLink: async ({ task }) => ({ subject: "Link please", body: `Please share the link for ${task.title}` }),
    // Like the real composer: no answer when Rules switch answers off, or when it is not in the sources.
    answer: async ({ question, brain }) =>
      brain?.settings?.answerQuestions === false || !answerable.has(question) ? null : { subject: null, body: `Answer to: ${question}` },
    escalation: async ({ project, escalation }) => ({ subject: escalation.title, body: `Project: ${project.title}\n${escalation.whatHappened}` }),
  };
  const composerCalls = [];
  const composer = Object.fromEntries(
    COMPOSER_METHODS.map((name) => [
      name,
      async (args) => {
        composerCalls.push({ fn: name, args });
        return impl[name](args);
      },
    ])
  );

  const enqueued = [];
  const flushArgs = [];
  const messenger = {
    enqueue: async (aiProject, args) => {
      enqueued.push(args);
      const { kind, toRole, toUserId, subject, body, channels, dedupeKey } = args;
      const fresh = await prisma.aiPmProject.findUnique({ where: { id: aiProject.id } });
      if (fresh.status === "PAUSED" || fresh.status === "STOPPED") return { skipped: "paused" };
      if (fresh.takeoverById) return { skipped: "takeover" };
      if (dedupeKey) {
        const dup = await prisma.aiPmOutbox.findFirst({ where: { aiProjectId: aiProject.id, dedupeKey } });
        if (dup) return { outbox: dup, status: dup.status, duplicate: true };
      }
      const draft = (toRole === "CLIENT" && fresh.clientMessageMode === "DRAFT") || (toRole === "FREELANCER" && fresh.freelancerMessageMode === "DRAFT");
      const row = await prisma.aiPmOutbox.create({ data: { aiProjectId: aiProject.id, kind, toRole, toUserId, subject, body, channels: channels || [], dedupeKey, status: draft ? "DRAFT" : "SENT", sentAt: draft ? null : clock() } });
      return { outbox: row, status: row.status };
    },
    sendDraft: async () => ({ ok: true }),
    discard: async () => ({ ok: true }),
    flushDue: async (args) => {
      flushArgs.push(args);
      return { sent: 0 };
    },
  };

  const engine = createAiPmEngine({ prisma, sopLibrary, buildPlan, planStore, chatReader, verifier, composer, messenger, logger: quiet, now: clock, debounceMs: 0, ...(getBrain ? { getBrain } : {}) });

  const outbox = (aiProjectId, filter = {}) => prisma.aiPmOutbox.rows.filter((row) => row.aiProjectId === aiProjectId && Object.entries(filter).every(([k, v]) => row[k] === v));
  const escalations = (aiProjectId, type) => prisma.aiPmEscalation.rows.filter((row) => row.aiProjectId === aiProjectId && (!type || row.type === type));
  const tasks = (aiProjectId) => prisma.aiPmTask.rows.filter((row) => row.aiProjectId === aiProjectId);
  const phases = (aiProjectId) => prisma.aiPmPhase.rows.filter((row) => row.aiProjectId === aiProjectId).sort((a, b) => a.order - b.order);
  const taskByKey = (aiProjectId, key) => tasks(aiProjectId).find((task) => task.sopTaskKey === key);
  const aiRow = (aiProjectId) => prisma.aiPmProject.rows.find((row) => row.id === aiProjectId);
  const calls = (fn) => composerCalls.filter((call) => call.fn === fn);
  const lastCall = (fn) => calls(fn).at(-1);
  const setTime = (value) => {
    current = new Date(value);
  };

  return { prisma, engine, clock, setTime, say, linkResults, impl, answerable, composerCalls, calls, lastCall, enqueued, flushArgs, outbox, escalations, tasks, phases, taskByKey, aiRow };
};

const startP1 = async (w, options = { userId: "pm_1" }) => (await w.engine.startProject("p1", options)).aiProjectId;

/** Training as the store serves it (validated). */
const trained = (input) => {
  const checked = validateContent(input);
  assert.deepEqual(checked.errors, [], "test training is valid");
  return checked.value;
};
const brainWith = (settings = {}, messages = {}) => {
  const brain = trained({ settings, messages });
  return { brain, getBrain: async () => brain };
};

// ---------------------------------------------------------------------------------------------
// getBrain wiring
// ---------------------------------------------------------------------------------------------

test("getBrain: the training reaches every composer call with the recipient's language, read once per run", async () => {
  const brain = trained({ instructions: "Write warmly and briefly.", faqs: [{ question: "Who checks the work?", answer: "A Catalance project manager." }] });
  let reads = 0;
  const w = makeWorld({
    getBrain: async () => {
      reads += 1;
      return brain;
    },
  });
  const id = await startP1(w);
  assert.equal(reads, 1, "startProject reads the training once");

  w.say("p1", "client_1", "refund please", { type: "MONEY" }, day(MON, 9, 50));
  w.setTime(day(MON, 10));
  reads = 0;
  await w.engine.runDaily(id);
  assert.equal(reads, 1, "one read per run");

  const used = new Set(w.composerCalls.map((call) => call.fn));
  for (const fn of ["kickoff", "dailyTasks", "progress", "escalation"]) assert.ok(used.has(fn), `${fn} was composed`);
  for (const call of w.composerCalls) {
    assert.equal(call.args.brain, brain, `${call.fn} got the training`);
    assert.equal(call.args.language, "en", `${call.fn}: language "en" by default`);
  }
  assert.deepEqual((await w.engine.getRules()).maxDailyTasks, 5);
});

test("getBrain: without it, or when it fails, the composer gets brain null and nothing breaks", async () => {
  const plain = makeWorld();
  await startP1(plain);
  assert.ok(plain.composerCalls.length >= 2);
  assert.ok(plain.composerCalls.every((call) => call.args.brain === null && call.args.language === "en"));

  const broken = makeWorld({
    getBrain: async () => {
      throw new Error("training table missing");
    },
  });
  const id = await startP1(broken);
  broken.setTime(day(MON, 10));
  const result = await broken.engine.runDaily(id);
  assert.equal(result.sent, true);
  assert.ok(broken.composerCalls.every((call) => call.args.brain === null));
  assert.equal(broken.outbox(id, { kind: "DAILY_TASKS" })[0].body.split("\n").length - 1, 4, "default Rules");
  assert.equal((await broken.engine.getRules()).dailyRunHour, 10);
});

test("the composer's language, AI wording flag and trace are kept in the run log", async () => {
  const w = makeWorld();
  const trace = { template: "Today's tasks", overrides: ["daily.intro"], style: true, polish: "template", polishRejected: null, knowledge: [] };
  w.impl.dailyTasks = async () => ({ subject: "Today", body: "1. Step", language: "en", polished: false, trace });
  const id = await startP1(w);
  w.setTime(day(MON, 10));
  await w.engine.runDaily(id);
  const log = w.prisma.aiPmRunLog.rows.find((row) => row.aiProjectId === id && row.kind === "DAILY");
  const entry = log.messages.find((item) => item.kind === "DAILY_TASKS");
  assert.deepEqual(entry.trace, trace);
  assert.equal(entry.polished, false);
  assert.equal(entry.language, "en");
  assert.ok(entry.outboxId);
});

// ---------------------------------------------------------------------------------------------
// Engine-owned sentences from the catalog
// ---------------------------------------------------------------------------------------------

const FACT_OVERRIDES = {
  "fact.task_approved": "Done and approved: {task}.",
  "fact.phase_approved": "Part approved: {phase}.",
  "fact.task_ready": "Ready to check: {task}.",
  "fact.change_added": "Change noted (round {round}/{max}).",
  "fact.phase_ongoing": "Still working on {phase}.",
  "fact.phase_checking": "Checking {phase} today.",
  "task.reason.link": "send the link",
  "task.reason.change": "client asked",
  "task.reason.carried": "from yesterday",
  "task.reason.behind": "late, do first",
};

/** Monday: a late task; Tuesday: a checked task, a "done" without link and a change; Wednesday: an approval. */
const factScenario = async (w) => {
  const id = await startP1(w);
  w.taskByKey(id, "1-w4").dueDate = day("2026-12-18", 18); // behind before the first run
  w.setTime(day(MON, 10));
  await w.engine.runDaily(id);
  const monday = { moved: w.lastCall("progress").args.moved, reasons: w.lastCall("dailyTasks").args.tasks.map((t) => [t.title, t.reason]) };

  w.linkResults.set("https://site.example/w1", "VERIFIED");
  // Monday's list: 1 = Step 4 (behind), 2 = Step 1, 3 = Step 2, 4 = Step 3.
  w.say("p1", "fl_1", "2 done https://site.example/w1 3 done", { type: "STATUS_REPLY" }, day(TUE, 9));
  w.say("p1", "client_1", "Please make the logo bigger", { type: "CHANGE_REQUEST", summary: "Make the logo bigger" }, day(TUE, 9, 5));
  w.setTime(day(TUE, 10));
  await w.engine.runDaily(id);
  const tuesday = { moved: w.lastCall("progress").args.moved, reasons: w.lastCall("dailyTasks").args.tasks.map((t) => [t.title, t.reason]) };

  w.say("p1", "client_1", "looks good, approved", { type: "APPROVAL", linkedTaskId: w.taskByKey(id, "1-w1").id }, day(WED, 9));
  w.setTime(day(WED, 10));
  await w.engine.runDaily(id);
  const wednesday = { moved: w.lastCall("progress").args.moved };
  return { id, monday, tuesday, wednesday };
};

/** All four tasks checked on Monday; the client approves the part on Tuesday morning. */
const phaseScenario = async (w) => {
  const id = await startP1(w);
  w.setTime(day(MON, 10));
  await w.engine.runDaily(id);
  for (let n = 1; n <= 4; n += 1) w.linkResults.set(`https://site.example/w${n}`, "VERIFIED");
  w.say("p1", "fl_1", "1 done https://site.example/w1 2 done https://site.example/w2 3 done https://site.example/w3 4 done https://site.example/w4", { type: "STATUS_REPLY" }, day(MON, 14));
  w.setTime(day(MON, 14, 1));
  await w.engine.handleEvent(id, {});
  w.say("p1", "client_1", "perfect, approved", { type: "APPROVAL" }, day(TUE, 9));
  w.setTime(day(TUE, 10));
  await w.engine.runDaily(id);
  return w.lastCall("progress").args.moved;
};

test("progress facts and task notes: exactly the built-in English without training", async () => {
  // Round 5 (P1): the task-by-task approvals of this story need Rules → Client approves "Each task".
  const { monday, tuesday, wednesday } = await factScenario(makeWorld({ getBrain: brainWith({ clientApproves: "per_task" }).getBrain }));
  // Round 3: Step 4 is past its due date, so the client is never told "work is going on" that day.
  assert.deepEqual(monday.moved, ['Our team is checking the work on "Onboarding (Business website)" today and will update you soon.']);
  assert.deepEqual(monday.reasons, [
    ["Step 4 for Business website", "this one is behind, please finish it first"],
    ["Step 1 for Business website", null],
    ["Step 2 for Business website", null],
    ["Step 3 for Business website", null],
  ]);
  // WS-B1: the change is confirmed to the client right away (CHANGE_CONFIRM), so the update does not
  // repeat it; the task keeps the client's own words. Round 5 (P1): the change is open on the whole part,
  // so Step 1 is not "ready for your review" any more (the update is built from the state now).
  assert.deepEqual(tuesday.moved, ['Our team is checking the work on "Onboarding (Business website)" today and will update you soon.']);
  assert.deepEqual(tuesday.reasons, [
    ["Change: Please make the logo bigger", "change asked by the client"],
    ["Step 2 for Business website", "please share the link to the work"],
    ["Step 3 for Business website", "carried over from yesterday"],
    ["Step 4 for Business website", "carried over from yesterday"],
  ]);
  assert.deepEqual(wednesday.moved, ['"Step 1 for Business website" is approved and done.']);

  const phaseMoved = await phaseScenario(makeWorld());
  assert.ok(phaseMoved.includes('"Onboarding (Business website)" is approved.'), JSON.stringify(phaseMoved));
});

test("progress facts and task notes: the team's wording from the training", async () => {
  const { getBrain } = brainWith({ clientApproves: "per_task" }, FACT_OVERRIDES);
  const { monday, tuesday, wednesday } = await factScenario(makeWorld({ getBrain }));
  assert.deepEqual(monday.moved, ["Checking Onboarding (Business website) today."]); // Round 3: Step 4 is late
  assert.deepEqual(monday.reasons[0], ["Step 4 for Business website", "late, do first"]);
  assert.deepEqual(tuesday.moved, ["Checking Onboarding (Business website) today."]); // WS-B1 + round 5: the open change holds Step 1
  assert.deepEqual(
    tuesday.reasons.map(([, reason]) => reason),
    ["client asked", "send the link", "from yesterday", "from yesterday"]
  );
  assert.deepEqual(wednesday.moved, ["Done and approved: Step 1 for Business website."]);

  const phaseMoved = await phaseScenario(makeWorld({ getBrain }));
  assert.ok(phaseMoved.includes("Part approved: Onboarding (Business website)."), JSON.stringify(phaseMoved));
});

// ---------------------------------------------------------------------------------------------
// Rules settings
// ---------------------------------------------------------------------------------------------

test("maxDailyTasks: the morning list and the first tasks follow Rules", async () => {
  const w = makeWorld(brainWith({ maxDailyTasks: 2 }));
  const id = await startP1(w);
  const kickoff = w.calls("kickoff").find((call) => call.args.role === "FREELANCER");
  assert.equal(kickoff.args.firstTasks.length, 2);
  w.setTime(day(MON, 10));
  await w.engine.runDaily(id);
  assert.equal(w.lastCall("dailyTasks").args.tasks.length, 2);
  assert.equal(w.aiRow(id).settings.lastDailyTasks.tasks.length, 2);
});

test("maxRevisionRounds 1: the second change request goes to a person, with the right words", async () => {
  const w = makeWorld(brainWith({ changeRoundsLimit: 1 }));
  const id = await startP1(w);
  w.say("p1", "client_1", "bigger logo", { type: "CHANGE_REQUEST", summary: "bigger logo" }, day(MON, 11));
  w.setTime(day(MON, 11, 1));
  await w.engine.handleEvent(id, {});
  assert.equal(w.phases(id)[0].revisionRounds, 1);
  assert.equal(w.tasks(id).filter((task) => task.isChangeRequest).length, 1);

  w.say("p1", "client_1", "and a new colour", { type: "CHANGE_REQUEST", summary: "a new colour" }, day(MON, 12));
  w.setTime(day(MON, 12, 1));
  await w.engine.handleEvent(id, {});
  assert.equal(w.tasks(id).filter((task) => task.isChangeRequest).length, 1, "no task for the extra request");
  const [esc] = w.escalations(id, "FOURTH_REVISION");
  assert.match(esc.title, /^2nd change request on "Onboarding \(Business website\)"/);
  assert.match(esc.whatHappened, /already had 1 change rounds \(1 is included\)/);

  const result = await w.engine.resolveEscalation(esc.id, { decision: "APPROVED", userId: "pm_1" });
  assert.ok(result.actions.includes("change_task_added"));
  const extra = w.tasks(id).filter((task) => task.isChangeRequest).at(-1);
  assert.match(extra.title, /^Extra change \(approved by Catalance\)/);
  assert.equal(extra.revisionRound, null);
});

test("maxRevisionRounds 5: rounds 4 and 5 are included, the 6th goes to a person", async () => {
  const w = makeWorld(brainWith({ changeRoundsLimit: 5 }));
  const id = await startP1(w);
  for (let n = 1; n <= 6; n += 1) {
    w.say("p1", "client_1", `change ${n}`, { type: "CHANGE_REQUEST", summary: `change ${n}` }, day(MON, 10 + n));
    w.setTime(day(MON, 10 + n, 1));
    await w.engine.handleEvent(id, {});
  }
  const changes = w.tasks(id).filter((task) => task.isChangeRequest);
  assert.equal(changes.length, 5);
  assert.deepEqual(changes.map((task) => task.revisionRound), [1, 2, 3, 4, 5]);
  assert.equal(w.phases(id)[0].revisionRounds, 5);
  assert.equal(w.escalations(id, "UNCLEAR").length, 0, "no error while adding rounds 4 and 5");
  const [esc] = w.escalations(id, "FOURTH_REVISION");
  assert.match(esc.title, /^6th change request/);
  assert.match(esc.whatHappened, /\(5 are included\)/);
});

// Round 4: "No limit" (the default): every change goes to the expert, nothing is escalated for the count,
// and no message carries a round number.
test("no limit (default Rules): 6 change requests are 6 change tasks, no person is asked, no round numbers", async () => {
  const w = makeWorld(brainWith({}));
  const id = await startP1(w);
  for (let n = 1; n <= 6; n += 1) {
    w.say("p1", "client_1", `change ${n}`, { type: "CHANGE_REQUEST", summary: `change ${n}` }, day(MON, 10 + n));
    w.setTime(day(MON, 10 + n, 1));
    await w.engine.handleEvent(id, {});
  }
  const changes = w.tasks(id).filter((task) => task.isChangeRequest);
  assert.equal(changes.length, 6);
  assert.deepEqual(changes.map((task) => task.revisionRound), [1, 2, 3, 4, 5, 6]);
  assert.ok(changes.every((task) => /^Change: /.test(task.title)), "never an extra round");
  assert.equal(w.escalations(id, "FOURTH_REVISION").length, 0);
});

// WS-B1: with a limit, fourthRevisionEscalation's own default is 2 included rounds.
test("default Rules: the 3rd request, 2 included", () => {
  const spec = fourthRevisionEscalation({ projectTitle: "Site", message: { id: "m1", content: "x" }, phase: { id: "ph", name: "Design", revisionRounds: 2 } });
  assert.equal(spec.title, '3rd change request on "Design" (Site)');
  assert.match(spec.whatHappened, /already had 2 change rounds \(2 are included\)\.$/);
});

test("confidence: below the Rules value a message goes to a person", async () => {
  const sure = makeWorld();
  const id1 = await startP1(sure);
  sure.say("p1", "client_1", "ok fine", { type: "APPROVAL", confidence: 0.7 }, day(MON, 11));
  sure.setTime(day(MON, 11, 1));
  await sure.engine.handleEvent(id1, {});
  assert.equal(sure.escalations(id1, "UNCLEAR").length, 0, "0.7 is enough with the default 0.5");

  const careful = makeWorld(brainWith({ confidence: 0.8 }));
  const id2 = await startP1(careful);
  careful.say("p1", "client_1", "ok fine", { type: "APPROVAL", confidence: 0.7 }, day(MON, 11));
  careful.setTime(day(MON, 11, 1));
  await careful.engine.handleEvent(id2, {});
  const [esc] = careful.escalations(id2, "UNCLEAR");
  assert.match(esc.whatHappened, /not sure what this means/);
});

test("progressWhenNoNews off: no client update on a quiet day, an update when something moved", async () => {
  const quietDay = makeWorld(brainWith({ progressWhenNoNews: false }));
  const id = await startP1(quietDay);
  quietDay.setTime(day(MON, 10));
  await quietDay.engine.runDaily(id);
  assert.equal(quietDay.outbox(id, { kind: "PROGRESS" }).length, 0);
  assert.equal(quietDay.calls("progress").length, 0, "nothing composed");
  assert.equal(quietDay.outbox(id, { kind: "DAILY_TASKS" }).length, 1, "the expert still gets the tasks");
  const log = quietDay.prisma.aiPmRunLog.rows.find((row) => row.aiProjectId === id && row.kind === "DAILY");
  assert.ok(log.messages.some((entry) => entry.kind === "PROGRESS" && entry.skipped === "no_news"));

  quietDay.linkResults.set("https://site.example/w1", "VERIFIED");
  quietDay.say("p1", "fl_1", "1 done https://site.example/w1", { type: "STATUS_REPLY" }, day(TUE, 9));
  quietDay.setTime(day(TUE, 10));
  await quietDay.engine.runDaily(id);
  assert.equal(quietDay.outbox(id, { kind: "PROGRESS" }).length, 1, "news: the update goes out");

  const usual = makeWorld();
  const id2 = await startP1(usual);
  usual.setTime(day(MON, 10));
  await usual.engine.runDaily(id2);
  assert.equal(usual.outbox(id2, { kind: "PROGRESS" }).length, 1, "default: an update every day");
});

test("channels: Rules choose where experts and clients get messages; PM messages keep their own", async () => {
  const w = makeWorld(brainWith({ expertChannels: ["CHAT"], clientChannels: ["EMAIL", "WHATSAPP"] }));
  const id = await startP1(w);
  w.say("p1", "client_1", "refund please", { type: "MONEY" }, day(MON, 11));
  w.setTime(day(MON, 11, 1));
  await w.engine.handleEvent(id, {});
  assert.deepEqual(w.outbox(id, { kind: "KICKOFF", toRole: "FREELANCER" })[0].channels, ["CHAT"]);
  assert.deepEqual(w.outbox(id, { kind: "KICKOFF", toRole: "CLIENT" })[0].channels, ["WHATSAPP", "EMAIL"]);
  const pmCall = w.enqueued.find((args) => args.toRole === "PM");
  assert.ok(pmCall, "the PM was alerted");
  assert.equal(pmCall.channels, undefined, "PM channels are the messenger's");

  const usual = makeWorld();
  const id2 = await startP1(usual);
  assert.deepEqual(usual.outbox(id2, { kind: "KICKOFF", toRole: "FREELANCER" })[0].channels, ["CHAT", "WHATSAPP", "EMAIL"]);
  assert.deepEqual(usual.outbox(id2, { kind: "KICKOFF", toRole: "CLIENT" })[0].channels, ["CHAT", "WHATSAPP", "EMAIL"]);
});

test("newProjectClientMode: startProject and autoStart use it when no mode is given", async () => {
  const w = makeWorld(brainWith({ newProjectClientMode: "AUTO" }));
  const id = await startP1(w);
  assert.equal(w.aiRow(id).clientMessageMode, "AUTO");
  assert.equal(w.outbox(id, { kind: "KICKOFF", toRole: "CLIENT" })[0].status, "SENT");
  const auto = await w.engine.autoStart({ limit: 5 });
  assert.equal(auto.started, 1);
  assert.equal(w.prisma.aiPmProject.rows.find((row) => row.projectId === "p2").clientMessageMode, "AUTO");

  const explicit = makeWorld(brainWith({ newProjectClientMode: "AUTO" }));
  const id2 = await startP1(explicit, { userId: "pm_1", clientMessageMode: "DRAFT" });
  assert.equal(explicit.aiRow(id2).clientMessageMode, "DRAFT", "the caller's mode wins");
  await explicit.engine.autoStart({ limit: 5, clientMessageMode: "DRAFT" });
  assert.equal(explicit.prisma.aiPmProject.rows.find((row) => row.projectId === "p2").clientMessageMode, "DRAFT");
  await assert.rejects(() => explicit.engine.startProject("p2", { clientMessageMode: "LOUD" }), (error) => error.statusCode === 400);

  const usual = makeWorld();
  assert.equal(usual.aiRow(await startP1(usual)).clientMessageMode, "DRAFT", "default: drafts");
});

test("router: start and start-all use the Rules client mode when the request gives none", async () => {
  const calls = [];
  let rulesMode = "AUTO";
  const engine = {
    getRules: async () => ({ ...resolveAiPmSettings(null), newProjectClientMode: rulesMode }),
    startProject: async (...args) => {
      calls.push({ name: "startProject", args });
      return { ok: true };
    },
    listStartable: async () => [{ projectId: "p9", title: "Waiting" }],
    autoStart: async (options) => {
      calls.push({ name: "autoStart", args: [options] });
      return { started: 1, failed: 0, waiting: 0, results: [] };
    },
  };
  const users = [{ id: "pm1", role: "PROJECT_MANAGER", roles: [], status: "ACTIVE" }];
  const projects = [{ id: "p9", managerId: "pm1" }];
  const prisma = {
    user: { findUnique: async ({ where }) => users.find((user) => user.id === where.id) || null },
    project: { findUnique: async ({ where }) => projects.find((project) => project.id === where.id) || null },
    aiPmProject: { findUnique: async () => null },
  };
  const app = express();
  app.use(express.json());
  app.use(
    "/api/ai-pm",
    createAiPmRouter({
      prisma,
      getEngine: () => engine,
      getSopLibrary: () => ({}),
      authenticate: (req, _res, next) => {
        req.user = { id: "pm1", sub: "pm1" };
        next();
      },
      env: { AI_PM_ENABLED: "true" },
    })
  );
  app.use(errorHandler);
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  const base = `http://127.0.0.1:${server.address().port}/api/ai-pm`;
  const post = (path, body) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  try {
    assert.equal((await post("/projects/p9/start", {})).status, 201);
    assert.equal(calls.at(-1).args[1].clientMessageMode, "AUTO");
    assert.equal((await post("/projects/p9/start", { clientMessageMode: "DRAFT" })).status, 201);
    assert.equal(calls.at(-1).args[1].clientMessageMode, "DRAFT");

    assert.equal((await post("/start-all", {})).status, 202);
    await settle();
    assert.equal(calls.filter((call) => call.name === "autoStart").at(-1).args[0].clientMessageMode, "AUTO");
    rulesMode = "DRAFT";
    assert.equal((await post("/start-all", {})).status, 202);
    await settle();
    assert.equal(calls.filter((call) => call.name === "autoStart").at(-1).args[0].clientMessageMode, "DRAFT");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("answerQuestions off: the composer gives no answer and the question goes to a person as UNCLEAR", async () => {
  const w = makeWorld(brainWith({ answerQuestions: false }));
  const id = await startP1(w);
  w.answerable.add("Which pages are in the plan?");
  w.say("p1", "client_1", "Which pages are in the plan?", { type: "QUESTION", needsAnswer: true }, day(MON, 11));
  w.setTime(day(MON, 11, 1));
  await w.engine.handleEvent(id, {});
  assert.equal(w.outbox(id, { kind: "ANSWER" }).length, 0);
  const [esc] = w.escalations(id, "UNCLEAR");
  assert.ok(esc);
  assert.match(esc.dedupeKey, /^unclear:question:/);
});

test("escalation thresholds: Rules values change when the AI calls a person; defaults keep the old words", async () => {
  const late = makeWorld(brainWith({ taskLateDays: 1 }));
  const id = await startP1(late);
  late.setTime(day("2026-12-25", 19)); // tasks due 24th 18:00: one day late
  await late.engine.sweep();
  assert.ok(late.escalations(id, "WORK_SLIPPING").some((row) => row.dedupeKey.startsWith("late:")));

  const usual = makeWorld();
  const id2 = await startP1(usual);
  usual.setTime(day("2026-12-25", 19));
  await usual.engine.sweep();
  // WS-C: one late work decision per project (late:project:<id>) also covers a part that may miss its
  // date, so only the late tasks are checked here.
  assert.ok(!usual.escalations(id2, "WORK_SLIPPING").some((row) => /^Work is late on/.test(row.title)), "default: 2 working days");

  const sla = makeWorld(brainWith({ answerSlaWorkingHours: 1 }));
  const id3 = await startP1(sla);
  sla.say("p1", "client_1", "What is next?", { type: "QUESTION", needsAnswer: true }, day(MON, 11));
  sla.setTime(day(MON, 11, 1));
  await sla.engine.handleEvent(id3, {});
  sla.setTime(day(MON, 12, 5));
  await sla.engine.sweep();
  const overdue = sla.escalations(id3, "UNCLEAR").find((row) => row.dedupeKey.startsWith("answer-overdue:"));
  assert.ok(overdue, "1 working hour");
  assert.match(overdue.title, /not answered in 1 working hour on/);

  const phases = [{ id: "ph1", name: "Design", status: "AWAITING_APPROVAL", approvalRequestedAt: day(MON, 14), dueDate: day("2026-12-30", 18) }];
  const base = { aiProject: { startDate: day(MON, 9) }, project: { title: "Site" }, phases, tasks: [], settings: { lastReminderAt: day(MON, 17).toISOString() } };
  const defaults = evaluateEscalations({ ...base, now: day("2026-12-26", 15) });
  const silent = defaults.filter((spec) => spec.type === "CLIENT_SILENT");
  assert.deepEqual(silent.map((spec) => spec.dedupeKey.split(":")[3]), ["2wd", "5d"]);
  assert.match(silent[0].whatHappened, /\(2 working days\)/);
  assert.match(silent[1].whatHappened, /\(5 days\)/);
  // WS-C: the silent expert is a ladder in decisions.js (expertSilence), not an evaluateEscalations spec.
  assert.equal(defaults.filter((spec) => spec.type === "FREELANCER_SILENT").length, 0);

  const tuned = evaluateEscalations({
    ...base,
    now: day(WED, 17, 30),
    rules: { clientSilentWorkingDays: 1, clientSilentSecondDays: 2 },
  });
  const tunedSilent = tuned.filter((spec) => spec.type === "CLIENT_SILENT");
  assert.deepEqual(tunedSilent.map((spec) => spec.dedupeKey.split(":")[3]), ["1wd", "2d"]);
  assert.match(tunedSilent[0].whatHappened, /\(1 working day\)/);
  // The silent expert's hours come from Rules too (firm reminder, takeover).
  const since = { expertSilentSince: day(MON, 10).toISOString() };
  const tunedLadder = expertSilence({ settings: since, now: day(TUE, 10), rules: { expertFirmReminderHours: 24, expertTakeoverHours: 48 } });
  assert.equal(tunedLadder.firm, true);
  assert.equal(tunedLadder.takeover, false);
  assert.equal(expertSilence({ settings: since, now: day(TUE, 10) }).firm, false, "default: 48 hours");
  assert.equal(expertSilence({ settings: since, now: day(WED, 10) }).firm, true);
  assert.equal(overdueAnswerEscalation({ projectTitle: "Site", tag: { id: "t", senderRole: "CLIENT", summary: "x" } }).title, "Question not answered in 2 working hours on Site");
});

// ---------------------------------------------------------------------------------------------
// Each person's language
// ---------------------------------------------------------------------------------------------

test("language auto: each person's language is remembered from their messages and used for them only", async () => {
  const w = makeWorld(brainWith({ language: "auto" }));
  const id = await startP1(w);
  const question = "वेबसाइट कब तक तैयार होगी? मुझे होम पेज देखना है";
  w.answerable.add(question);
  w.say("p1", "client_1", question, { type: "QUESTION", needsAnswer: true }, day(MON, 11));
  w.say("p1", "fl_1", "bhai kal tak kar dunga, thoda time chahiye", { type: "OTHER" }, day(MON, 11, 2));
  w.say("p1", "client_1", "refund please", { type: "MONEY" }, day(MON, 11, 3));
  w.setTime(day(MON, 11, 5));
  await w.engine.handleEvent(id, {});

  assert.equal(w.lastCall("answer").args.language, "hi");
  assert.equal(w.lastCall("escalation").args.language, "en", "the Catalance team always gets English");
  assert.deepEqual(w.aiRow(id).settings.languages, { CLIENT: "hi", FREELANCER: "hinglish" }, "saved with the project settings");

  // A short "ok" says nothing about the language: it stays.
  w.say("p1", "fl_1", "ok", { type: "OTHER" }, day(MON, 12));
  w.setTime(day(MON, 12, 1));
  await w.engine.handleEvent(id, {});
  assert.equal(w.aiRow(id).settings.languages.FREELANCER, "hinglish");

  w.setTime(day(TUE, 10));
  await w.engine.runDaily(id);
  assert.equal(w.lastCall("dailyTasks").args.language, "hinglish");
  assert.equal(w.lastCall("progress").args.language, "hi");

  // A longer English message switches the expert back.
  w.say("p1", "fl_1", "Sure, I will finish the home page today", { type: "OTHER" }, day(TUE, 11));
  w.setTime(day(TUE, 11, 1));
  await w.engine.handleEvent(id, {});
  assert.equal(w.aiRow(id).settings.languages.FREELANCER, "en");
});

test("language en (default): always English, nothing remembered", async () => {
  const w = makeWorld();
  const id = await startP1(w);
  const question = "वेबसाइट कब तक तैयार होगी? मुझे होम पेज देखना है";
  w.answerable.add(question);
  w.say("p1", "client_1", question, { type: "QUESTION", needsAnswer: true }, day(MON, 11));
  w.setTime(day(MON, 11, 1));
  await w.engine.handleEvent(id, {});
  assert.equal(w.lastCall("answer").args.language, "en");
  assert.equal(w.aiRow(id).settings.languages, undefined);
});

// ---------------------------------------------------------------------------------------------
// Working hours
// ---------------------------------------------------------------------------------------------

test("clock helpers take optional hours; nonsense hours fall back to 9 to 21", () => {
  const tue2030 = day(TUE, 20, 30);
  assert.equal(isWorkingHours(tue2030), true);
  assert.equal(isWorkingHours(tue2030, { startHour: 9, endHour: 19 }), false);
  assert.equal(nextOpening(tue2030, { startHour: 10, endHour: 19 }).getTime(), day(WED, 10).getTime());
  assert.equal(nextOpening(day(TUE, 8)).getTime(), day(TUE, 9).getTime());
  assert.equal(workingHoursBetween(day(MON, 9), day(MON, 21), { startHour: 10, endHour: 19 }), 9);
  assert.deepEqual(resolveWorkHours({ startHour: 20, endHour: 10 }), { startHour: 9, endHour: 21 });
  assert.deepEqual(resolveWorkHours(undefined), { startHour: 9, endHour: 21 });
});

test("messenger: messages to people wait outside the given hours; flushDue respects them", async () => {
  let clock = day(TUE, 19, 30);
  const prisma = createMessengerPrisma({ clock: () => clock });
  const { aiProject } = seedProject(prisma);
  const sent = [];
  const messenger = createMessenger({
    prisma,
    now: () => clock,
    logger: quietLogger,
    sendWhatsapp: async () => ({ ok: true, id: "wamid" }),
    sendEmail: async (payload) => sent.push(payload) && true,
  });
  const hours = { startHour: 10, endHour: 19 };
  const held = await messenger.enqueue(aiProject, { kind: "NOTE", toRole: "FREELANCER", body: "Hi Aman, thanks.", dedupeKey: "a", workHours: hours });
  assert.equal(held.status, "QUEUED");
  assert.equal(prisma.tables.aiPmOutbox[0].scheduledFor.getTime(), day(WED, 10).getTime());
  const now = await messenger.enqueue(aiProject, { kind: "NOTE", toRole: "FREELANCER", body: "Hi Aman, thanks again.", dedupeKey: "b" });
  assert.equal(now.status, "SENT", "without hours: 9 to 21");
  // Round 3: a PM alert waits only the 2-minute gather (alerts are grouped per project), never the hours.
  const pm = await messenger.enqueue(aiProject, { kind: "ESCALATION", toRole: "PM", body: "Please check.", dedupeKey: "c", workHours: hours });
  assert.equal(pm.status, "QUEUED");
  clock = day(TUE, 19, 32);
  assert.equal((await messenger.flushPmAlerts()).sent, 1, "PM messages are never held for the working hours");

  clock = day(WED, 9, 30);
  prisma.tables.aiPmOutbox[0].scheduledFor = day(WED, 9); // planned for 9:00 before the hours changed
  assert.equal((await messenger.flushDue({ workHours: hours })).sent, 0, "still before 10:00");
  assert.equal(prisma.tables.aiPmOutbox[0].status, "QUEUED");
  clock = day(WED, 10, 1);
  assert.equal((await messenger.flushDue({ workHours: hours })).sent, 1);
});

test("engine: Rules working hours go to every enqueue and to the outbox flush", async () => {
  const w = makeWorld(brainWith({ workStartHour: 10, workEndHour: 19 }));
  await startP1(w);
  w.setTime(day(MON, 11));
  await w.engine.sweep();
  assert.ok(w.enqueued.length >= 2);
  assert.ok(w.enqueued.every((args) => args.workHours.startHour === 10 && args.workHours.endHour === 19));
  assert.deepEqual(w.flushArgs[0], { workHours: { startHour: 10, endHour: 19 } });

  const usual = makeWorld();
  await startP1(usual);
  await usual.engine.sweep();
  assert.ok(usual.enqueued.every((args) => args.workHours.startHour === 9 && args.workHours.endHour === 21));
  assert.deepEqual(usual.flushArgs[0], { workHours: { startHour: 9, endHour: 21 } });
});

// ---------------------------------------------------------------------------------------------
// Scheduler hours
// ---------------------------------------------------------------------------------------------

const fakeCron = () => {
  const jobs = [];
  return {
    jobs,
    schedule: (expression, fn, options) => {
      const job = { expression, fn, options, stop() {} };
      jobs.push(job);
      return job;
    },
  };
};

const startScheduler = async ({ rules = {}, env = {}, engineRules = null } = {}) => {
  let now = day(MON, 10);
  const cron = fakeCron();
  const calls = [];
  const logs = [];
  const record = (name) => async (...args) => {
    calls.push({ name, args });
    return name === "autoStart" ? { started: 0, failed: 0, waiting: 0, results: [] } : [];
  };
  const engine = { runDailyAll: record("runDailyAll"), runFollowUpAll: record("runFollowUpAll"), sweep: record("sweep"), autoStart: record("autoStart") };
  if (engineRules) engine.getRules = async () => ({ ...resolveAiPmSettings(null), ...engineRules });
  const handle = await startAiPmScheduler(engine, {
    cronImpl: cron,
    logger: { ...quiet, log: (message) => logs.push(message) },
    env,
    now: () => now,
    ...(engineRules ? {} : { getRules: async () => (rules instanceof Error ? Promise.reject(rules) : { ...resolveAiPmSettings(null), ...rules }) }),
  });
  const byName = (name) => cron.jobs.find((job) => job.options.name === name);
  const tick = async (name, at) => {
    now = at;
    await byName(name).fn();
  };
  const count = (name) => calls.filter((call) => call.name === name).length;
  return { handle, tick, count, calls, logs, cron };
};

test("scheduler: daily and follow-up tick every hour Mon–Sat and act only at the Rules hours, once a day", async () => {
  assert.equal(AI_PM_SCHEDULES.daily, "0 * * * 1-6");
  assert.equal(AI_PM_SCHEDULES.followUp, "0 * * * 1-6");
  const s = await startScheduler();
  try {
    assert.ok(s.cron.jobs.every((job) => job.options.timezone === "Asia/Kolkata"));
    assert.match(s.logs.join("\n"), /AI PM Control/);
    await s.tick("ai-pm-daily", day(MON, 9));
    assert.equal(s.count("runDailyAll"), 0);
    await s.tick("ai-pm-daily", new Date(day(MON, 10).getTime() - 50)); // the timer fires a moment early
    assert.equal(s.count("runDailyAll"), 1);
    await s.tick("ai-pm-daily", day(MON, 10, 0));
    assert.equal(s.count("runDailyAll"), 1, "never twice on one day");
    await s.tick("ai-pm-daily", day(MON, 11));
    assert.equal(s.count("runDailyAll"), 1);
    await s.tick("ai-pm-daily", day(TUE, 10));
    assert.equal(s.count("runDailyAll"), 2, "next day");
    assert.deepEqual(s.calls.find((call) => call.name === "runDailyAll").args[0], { trigger: "schedule" });

    // WS-C: the afternoon reminder's default hour is 15:00 (was 17:00).
    await s.tick("ai-pm-follow-up", day(MON, 14));
    assert.equal(s.count("runFollowUpAll"), 0);
    await s.tick("ai-pm-follow-up", day(MON, 15));
    assert.equal(s.count("runFollowUpAll"), 1);
    await s.tick("ai-pm-follow-up", day(MON, 15));
    assert.equal(s.count("runFollowUpAll"), 1);
  } finally {
    s.handle.stop();
  }
});

test("scheduler: hours changed in Rules apply without a restart; read errors use the defaults", async () => {
  {
    const s = await startScheduler({ rules: { dailyRunHour: 12, followupHour: 18 } });
    try {
      await s.tick("ai-pm-daily", day(MON, 10));
      assert.equal(s.count("runDailyAll"), 0);
      await s.tick("ai-pm-daily", day(MON, 12));
      assert.equal(s.count("runDailyAll"), 1);
      await s.tick("ai-pm-follow-up", day(MON, 17));
      await s.tick("ai-pm-follow-up", day(MON, 18));
      assert.equal(s.count("runFollowUpAll"), 1);
      assert.match(s.logs.join("\n"), /12:00/);
    } finally {
      s.handle.stop();
    }
  }
  {
    const s = await startScheduler({ engineRules: { dailyRunHour: 8 } }); // the engine's live Rules
    try {
      await s.tick("ai-pm-daily", day(MON, 8));
      assert.equal(s.count("runDailyAll"), 1);
    } finally {
      s.handle.stop();
    }
  }
  {
    const s = await startScheduler({ rules: new Error("db down") });
    try {
      await s.tick("ai-pm-daily", day(MON, 10));
      assert.equal(s.count("runDailyAll"), 1, "default 10:00");
    } finally {
      s.handle.stop();
    }
  }
});

test("scheduler auto-start: AI_PM_AUTO_START_CLIENT_MODE wins when set, else Rules newProjectClientMode", async () => {
  const on = { AI_PM_ENABLED: "true", AI_PM_AUTO_START: "true" };
  {
    const s = await startScheduler({ rules: { newProjectClientMode: "AUTO" }, env: on });
    try {
      await s.tick("ai-pm-auto-start", day(MON, 10, 7));
      assert.deepEqual(s.calls.find((call) => call.name === "autoStart").args[0], { limit: 5, clientMessageMode: "AUTO" });
    } finally {
      s.handle.stop();
    }
  }
  {
    const s = await startScheduler({ rules: { newProjectClientMode: "AUTO" }, env: { ...on, AI_PM_AUTO_START_CLIENT_MODE: "DRAFT" } });
    try {
      await s.tick("ai-pm-auto-start", day(MON, 10, 7));
      assert.deepEqual(s.calls.find((call) => call.name === "autoStart").args[0], { limit: 5, clientMessageMode: "DRAFT" });
    } finally {
      s.handle.stop();
    }
  }
});

test("runDaily: today's tasks already sent (a later step failed) means the day's run is done", async () => {
  const w = makeWorld();
  const id = await startP1(w);
  w.aiRow(id).settings = { ...w.aiRow(id).settings, lastDailyTasks: { dateKey: MON, sentAt: day(MON, 10).toISOString(), tasks: [] } };
  w.setTime(day(MON, 11));
  assert.deepEqual(await w.engine.runDaily(id), { skipped: "already_ran" });
  const forced = await w.engine.runDaily(id, { trigger: "manual", force: true });
  assert.ok(!forced.skipped);
});

// ---------------------------------------------------------------------------------------------
// The approval request is composed once, not on every sweep
// ---------------------------------------------------------------------------------------------

test("approval request for a ready part: composed once; later sweeps do not write it again", async () => {
  const w = makeWorld(); // client messages are drafts by default
  const id = await startP1(w);
  w.setTime(day(MON, 10));
  await w.engine.runDaily(id);
  for (let n = 1; n <= 4; n += 1) w.linkResults.set(`https://site.example/w${n}`, "VERIFIED");
  w.say("p1", "fl_1", "1 done https://site.example/w1 2 done https://site.example/w2 3 done https://site.example/w3 4 done https://site.example/w4", { type: "STATUS_REPLY" }, day(MON, 14));
  w.setTime(day(MON, 14, 1));
  await w.engine.handleEvent(id, {});
  const phase = w.phases(id)[0];
  assert.equal(phase.status, "AWAITING_APPROVAL");
  const phaseRequests = () => w.calls("approvalRequest").filter((call) => call.args.item.name === phase.name).length;
  assert.equal(phaseRequests(), 1);
  const [row] = w.outbox(id, { kind: "APPROVAL_REQUEST" });
  assert.equal(row.status, "DRAFT");

  for (const minute of [15, 30, 45]) {
    w.setTime(day(MON, 14, minute));
    await w.engine.sweep();
  }
  assert.equal(phaseRequests(), 1, "a draft waiting for a person is not composed again");
  assert.equal(w.outbox(id, { kind: "APPROVAL_REQUEST" }).length, 1);
  assert.equal(w.phases(id)[0].approvalRequestedAt, null, "the silence clock waits for the real send");

  // Queued for the morning, then flushed by the messenger: the clock starts at the send time, still
  // without composing again.
  row.status = "QUEUED";
  w.setTime(day(MON, 22));
  await w.engine.sweep();
  assert.equal(w.phases(id)[0].approvalRequestedAt, null);
  row.status = "SENT";
  row.sentAt = day(TUE, 9);
  w.setTime(day(TUE, 9, 15));
  await w.engine.sweep();
  assert.equal(new Date(w.phases(id)[0].approvalRequestedAt).getTime(), day(TUE, 9).getTime());
  assert.equal(phaseRequests(), 1);
});
