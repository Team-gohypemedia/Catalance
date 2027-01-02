// AI project manager engine (CONTRACTS.md section D). Runs the daily loop, the follow-up, chat events
// and the 15-minute sweep for each project, one project at a time, each with its own context.
// A human project manager stays in charge: the AI never approves a phase or releases a payment, never marks
// payment steps, never changes scope / price / deadline on its own, and never writes an amount. It changes the
// expert or adds paid extra work only after the client says yes, and only when the team switched that on.
// Round 5 (P5): it answers payment questions from the payment plan with fixed texts (money-answers.js) and adds
// paid extra work from the price table (extras.js). Round 5 (P3): it offers a matched expert when the expert is
// silent and changes the expert once the client tapped Switch and that expert accepted (expert-replacement.js).
// Every action of a run is appended to that run's AiPmRunLog with an ISO timestamp.
//
// Training (Admin → AI PM Control, brain/README.md): `deps.getBrain()` gives the published training
// (or null). Each run reads it once (loadContext → ctx.brain) and resolves the Rules
// (ctx.rules = resolveAiPmSettings(ctx.brain?.settings)). Every composer call gets `brain` and the
// recipient's `language`; the engine's own sentences (progress facts, task notes) come from the
// message catalog. Without training everything behaves exactly as before.

import {
  COMPLETED_TASK_STATUSES,
  ESCALATION_STATUS,
  ESCALATION_TYPE,
  MESSAGE_MODE,
  OPEN_TASK_STATUSES,
  OUTBOX_KIND,
  OUTBOX_STATUS,
  PAYMENT_STEP,
  PHASE_STATUS,
  PROJECT_STATUS,
  RUN_KIND,
  SENDER_ROLE,
  STATUS_REPLY,
  TAG_TYPE,
  TASK_STATUS,
  VERIFICATION,
  WAITING_ON,
} from "./constants.js";
import { addWorkingDays, atIst, istDateKey, isWorkingDay, workingHoursBetween } from "./clock.js";
import { createAiPmTexts, hasOverride } from "./brain/messages.js";
import { serviceNotesFor } from "./brain/runtime.js";
import { resolveAiPmSettings } from "./brain/settings.js";
import { detectLanguage } from "./composer.js";
import {
  blockerEscalation,
  couldNotOpenEscalation,
  evaluateEscalations,
  fourthRevisionEscalation,
  lateWorkSignals,
  moneyEscalation,
  overdueAnswerEscalation,
  parseInstruction,
  pastDueTasks,
  phaseReadyEscalation,
  qualityEscalation,
  safeQuote,
  scopeEscalation,
  unclearEscalation,
} from "./escalations.js";
import { checkOutgoing } from "./guard.js";
// WS-B1: holding replies, change confirmations, rework, open-change holds (client-replies.js)
import {
  HOLD,
  applyChangeRoundSwitch,
  askableParts,
  carryFacts,
  changeConfirm,
  changeForExpert,
  changeHoldsPhase,
  changeHoldsTask,
  changeTaskTitle,
  countSameFeedback,
  holdingLine,
  holdingReply,
  linkedOriginalsOf,
  refundEscalation,
  rememberChange,
  splitMessageParts,
  takeCarriedFacts,
  withHeld,
} from "./client-replies.js";
import { isApprovalText, isMoneyMessage, isRefundRequest, looksLikeRequest } from "./chat-reader.js";
import { createExpertFlow } from "./expert-flow.js"; // WS-E: kickoff at payment, the expert joins or changes
import { createExpertReplacement } from "./expert-replacement.js"; // round 5 (P3): the offer of a new expert
import { clientLabelKey, isWaitingForExpert } from "./expert-handoff.js"; // round 8 (P1): clientLabelKey for the policy warning
import { createDecisions } from "./decisions.js"; // WS-C
import { createClientInputs, saysSent } from "./client-inputs.js"; // WS-B2 (round 5 P1: saysSent)
import { applyProgressToPlan, progressFromProject } from "./plan-builder.js";
import { planFitFor, planFitRecord } from "./plan-fit.js"; // round 5 (P4)
import { getSopFromTitle } from "../../../../src/shared/data/sopTemplates.js";
import { resolveProjectPaymentPlan } from "../projects/project-payment-plan.js";
import { buildPhaseOrderMap, isTaskPhaseLockedByPayment } from "../../../../src/shared/lib/project-verification-gates.js";
import { createPaymentPoints } from "./payments/payment-points.js"; // WS-D
import { createMonthlyBilling, findMonthlyProjectIdsWith } from "./billing/monthly-billing.js"; // round 4 (F): monthly services
// Round 3: who leads each task (the SOP's assignedRole, else the shared default, today the expert) and one task list with Catalance.
import { LEAD_ROLE, leadRoleOfTask, leadRolesForProject, withLeadRoles } from "./task-roles.js";
import { aiTaskSyncPatch, taskKeySet } from "./task-sync.js";
import { hasChangeLimit, maxForTexts } from "./change-limit.js"; // round 4: 0 = no limit on change rounds
// Round 5 (P2): Rules → Who handles each event (the gate of every decision) and requests for a person.
import { HANDLING, createEventGate, decideHandling, handledByAiData } from "./event-handling.js";
import { createPersonRequests } from "./person-request.js";
import { createPolicyBreaches } from "./policy-breach.js"; // round 8 (P1, senior's 4.3): pay or talk outside Catalance
// Round 5 (P5): payment questions answered from the plan, and paid extra work from the price table.
import { ANSWERABLE_INTENTS, MONEY_INTENT, asksForNewWork, createMoneyAnswers, moneyPartsOf } from "./money-answers.js";
import { createExtras } from "./extras.js";

const DONE_TASK_STATUSES = [TASK_STATUS.VERIFIED, TASK_STATUS.APPROVED, TASK_STATUS.COMPLETED];
// Round 5 (P1): the built-in Hindi / Hinglish of Messages → "Client approves before the part is ready".
const EARLY_APPROVAL_LOCAL = Object.freeze({
  hi: "ठीक है। पूरा हिस्सा तैयार होने पर आपको उसकी एक ही मंज़ूरी भेजी जाएगी।",
  hinglish: "Noted. Poora part ready hone par aapko uske liye ek hi approval bheja jayega.",
});
const LANGUAGES = ["en", "hi", "hinglish"];
// A short English message ("ok", "1 done https://…") says nothing about how a person writes: their
// remembered language changes to English only from a message with at least this many words.
const MIN_WORDS_FOR_ENGLISH = 4;
const ADMIN_ROLES = ["ADMIN", "SUBADMIN"];
const MAX_PM_INSTRUCTIONS = 10;
// An expert hired longer ago than this means the AI joins a running project (a "joining" welcome).
const JOIN_AFTER_MS = 48 * 60 * 60 * 1000;
// A project that failed to start automatically is tried again after this long (not every 15 minutes).
const AUTO_START_RETRY_MS = 6 * 60 * 60 * 1000;
// Projects the AI can run: paid and in progress (AWAITING_PAYMENT waits until the client pays).
const STARTABLE_PROJECT_STATUSES = ["IN_PROGRESS"];

/** Only scope fields: never budget, spent, amount or budgetSummary. */
export const PROJECT_SCOPE_SELECT = Object.freeze({
  id: true,
  title: true,
  description: true,
  timeline: true,
  duration: true,
  featuresDeliverables: true,
  primaryObjectives: true,
  projectOverview: true,
  serviceType: true,
  serviceKey: true,
  proposalJson: true,
  customSop: true,
  isSopApprovedByPM: true,
  ownerId: true,
  managerId: true,
  status: true,
  externalLink: true,
  stagingUrl: true,
});

const USER_SELECT = Object.freeze({ id: true, fullName: true, email: true, phoneNumber: true, phone: true, role: true });

const MONEY_KEY_RE = /(budget|price|amount|cost|payout|margin|fee|rate|spent|payment|salary|commission|gst|invoice|total)/i;

/** Deep copy of a JSON value without any money-like keys (for proposal scope that reaches prompts). */
export const stripMoney = (value, depth = 0) => {
  if (depth > 6 || value === null || value === undefined) return value ?? null;
  if (Array.isArray(value)) return value.map((item) => stripMoney(item, depth + 1));
  if (typeof value === "object") {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (MONEY_KEY_RE.test(key)) continue;
      out[key] = stripMoney(item, depth + 1);
    }
    return out;
  }
  return value;
};

const httpError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode, status: statusCode });

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

const toKeyArray = (value) => {
  let list = value;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      list = [];
    }
  }
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map((item) => String(item || "").trim()).filter(Boolean))];
};

/** Composer output -> { subject, body } (+ language, polished, trace when the composer gives them). */
const normalizeComposed = (value) => {
  if (!value) return null;
  if (typeof value === "string") return value.trim() ? { subject: null, body: value } : null;
  if (typeof value === "object" && typeof value.body === "string" && value.body.trim()) {
    const out = { subject: value.subject || null, body: value.body };
    if (typeof value.language === "string") out.language = value.language;
    if (typeof value.polished === "boolean") out.polished = value.polished;
    if (value.trace && typeof value.trace === "object") out.trace = value.trace;
    return out;
  }
  return null;
};

/** Text of a chat message for language detection: no WhatsApp marker, no links. */
const languageSample = (text) =>
  String(text || "")
    .replace(/^\[via WhatsApp\]\s*/i, "")
    .replace(/\bhttps?:\/\/\S+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

const sortPhases = (phases) => [...phases].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
const sortTasks = (tasks, phases) => {
  const phaseOrder = new Map(phases.map((phase) => [phase.id, phase.order ?? 0]));
  return [...tasks].sort(
    (a, b) =>
      (phaseOrder.get(a.phaseId) ?? 0) - (phaseOrder.get(b.phaseId) ?? 0) ||
      (a.order ?? 0) - (b.order ?? 0) ||
      new Date(a.createdAt || 0) - new Date(b.createdAt || 0)
  );
};

const isP2002 = (error) => error?.code === "P2002";

// ---------------------------------------------------------------------------------------------
// Phase confirmation: same semantics as pm.module.controller approvePmProjectTask (verifiedTasks).
// ---------------------------------------------------------------------------------------------

/**
 * Adds SOP task keys to Project.verifiedTasks exactly like the PM "approve task" button does, for a
 * whole phase at once: keeps every existing entry, refuses when an earlier phase is not verified or the
 * payment plan locks the phase (never bypasses payment rules), marks the SOP tasks approvedByPm and
 * recomputes progress. Keys that are not in the project's SOP are returned as `unmatched`.
 */
export const markSopTasksVerified = async ({ prisma, projectId, sopTaskKeys, now = new Date() }) => {
  const existing = await prisma.project.findUnique({ where: { id: projectId } });
  if (!existing) throw httpError("Project not found.", 404);
  if (String(existing.status || "").toUpperCase() === "COMPLETED") {
    throw httpError("This project has been completed and can no longer be changed.", 400);
  }
  const proposals = await prisma.proposal.findMany({ where: { projectId } });

  let customSop = existing.customSop;
  if (typeof customSop === "string") {
    try {
      customSop = JSON.parse(customSop);
    } catch {
      customSop = null;
    }
  }
  if (!customSop) customSop = getSopFromTitle(existing.title || "");
  if (!customSop || !Array.isArray(customSop.tasks)) throw httpError("SOP not found or invalid", 404);

  const byKey = new Map(customSop.tasks.map((task) => [`${task.phase}-${task.id}`, task]));
  const wanted = [...new Set((sopTaskKeys || []).map((key) => String(key || "").trim()).filter(Boolean))];
  const matched = wanted.filter((key) => byKey.has(key) && !byKey.get(key).isHeld);
  const unmatched = wanted.filter((key) => !matched.includes(key));

  const verifiedTaskIds = toKeyArray(existing.verifiedTasks);
  const completedTaskIds = toKeyArray(existing.completedTasks);
  const toAdd = matched.filter((key) => !verifiedTaskIds.includes(key));
  if (!toAdd.length) return { added: [], alreadyVerified: matched, unmatched };

  // Phase sequence lock: every active task in earlier phases must already be verified.
  const phases = Array.isArray(customSop.phases) ? customSop.phases : [];
  const verifiedSet = new Set([...verifiedTaskIds, ...toAdd]);
  const targetPhaseIds = [...new Set(toAdd.map((key) => String(byKey.get(key).phase)))];
  const targetIndexes = targetPhaseIds.map((id) => phases.findIndex((phase) => String(phase.id) === id)).filter((i) => i >= 0);
  const firstIndex = targetIndexes.length ? Math.min(...targetIndexes) : -1;
  if (firstIndex > 0) {
    const earlier = new Set(phases.slice(0, firstIndex).map((phase) => String(phase.id)));
    const missing = customSop.tasks.some(
      (task) => earlier.has(String(task.phase)) && !task.isHeld && !verifiedSet.has(`${task.phase}-${task.id}`)
    );
    if (missing) throw httpError("Complete the previous phase before approving tasks here.", 400);
  }

  const nextVerifiedTaskIds = [...verifiedTaskIds, ...toAdd];

  // Payment lock (same rule as the PM button and client verification).
  const paymentPlan = resolveProjectPaymentPlan({ ...existing, proposals, verifiedTasks: nextVerifiedTaskIds });
  const phaseOrderMap = buildPhaseOrderMap(paymentPlan?.phases || []);
  for (const phaseId of targetPhaseIds) {
    if (isTaskPhaseLockedByPayment({ phaseId, phaseOrderMap, paymentPlan })) {
      const installmentLabel = paymentPlan?.nextDueInstallment?.label || "the pending milestone payment";
      throw httpError(`Complete ${installmentLabel} before verifying tasks in later phases.`, 400);
    }
  }

  const approvedAt = new Date(now).toISOString();
  const addSet = new Set(toAdd);
  const nextCustomSop = {
    ...customSop,
    tasks: customSop.tasks.map((task) =>
      addSet.has(`${task.phase}-${task.id}`) ? { ...task, approvedByPm: true, approvedByPmAt: approvedAt } : task
    ),
  };
  // The freelancer's work was checked by the AI and approved by the client: it counts as submitted.
  const nextCompletedTaskIds = [...completedTaskIds, ...toAdd.filter((key) => !completedTaskIds.includes(key))];
  const totalTasks = customSop.tasks.length;
  const nextVerifiedSet = new Set(nextVerifiedTaskIds);
  const verifiedCount = customSop.tasks.filter((task) => nextVerifiedSet.has(`${task.phase}-${task.id}`)).length;
  const progress = totalTasks > 0 ? Math.round((verifiedCount / totalTasks) * 100) : 0;

  await prisma.project.update({
    where: { id: projectId },
    data: { verifiedTasks: nextVerifiedTaskIds, completedTasks: nextCompletedTaskIds, progress, customSop: nextCustomSop },
    select: { id: true },
  });
  return { added: toAdd, alreadyVerified: matched.filter((key) => !addSet.has(key)), unmatched, progress };
};

// ---------------------------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------------------------

export const createAiPmEngine = (deps = {}) => {
  const {
    prisma,
    sopLibrary,
    buildPlan,
    planStore,
    chatReader,
    verifier,
    composer,
    messenger,
    logger = console,
    debounceMs = 4000,
  } = deps;
  const nowFn = deps.now || (() => new Date());
  const stamp = () => new Date(nowFn()).toISOString();
  // Round 5 (P2): the in-app notice of "AI and tell the manager" (Rules → Who handles each event).
  const eventGate = createEventGate({ prisma, notifyUser: typeof deps.notifyUser === "function" ? deps.notifyUser : null, logger });

  // ---------------- training (AI PM Control) ----------------
  const getBrain = typeof deps.getBrain === "function" ? deps.getBrain : async () => null;
  /** The published training or null. Never throws: training must never break a run. */
  const readBrain = async () => {
    try {
      const value = await getBrain();
      return value && typeof value === "object" && !Array.isArray(value) ? value : null;
    } catch (error) {
      logger.warn?.("[AI PM] training not loaded; running without it:", error?.message || error);
      return null;
    }
  };
  const rulesOf = (brain) => resolveAiPmSettings(brain?.settings);
  /** Every Rules setting with defaults filled in (AI PM Control → Rules), read now. */
  const getRules = async () => rulesOf(await readBrain());
  const workHoursOf = (rules) => ({ startHour: rules.workStartHour, endHour: rules.workEndHour });
  const newProjectClientMode = (rules) =>
    Object.values(MESSAGE_MODE).includes(rules?.newProjectClientMode) ? rules.newProjectClientMode : MESSAGE_MODE.DRAFT;

  // ---------------- locks (one run per project at a time) ----------------
  const locks = new Map();
  const withLock = (aiProjectId, fn) => {
    const previous = locks.get(aiProjectId) || Promise.resolve();
    const run = previous.catch(() => null).then(fn);
    const tail = run.catch(() => null);
    locks.set(aiProjectId, tail);
    tail.then(() => {
      if (locks.get(aiProjectId) === tail) locks.delete(aiProjectId);
    });
    return run;
  };

  // ---------------- context ----------------
  const loadUser = async (id) => (id ? prisma.user.findUnique({ where: { id }, select: USER_SELECT }) : null);

  // `brain`: the training already read by the caller in this operation (startProject); otherwise it is
  // read here, once per run.
  const loadContext = async (aiProjectOrId, { kind, trigger = null, lazyLog = false, brain } = {}) => {
    const aiProject =
      typeof aiProjectOrId === "string" ? await prisma.aiPmProject.findUnique({ where: { id: aiProjectOrId } }) : aiProjectOrId;
    if (!aiProject) throw httpError("AI project not found", 404);
    const liveBrain = brain !== undefined ? brain : await readBrain();
    const project = await prisma.project.findUnique({ where: { id: aiProject.projectId }, select: PROJECT_SCOPE_SELECT });
    const phases = sortPhases(await prisma.aiPmPhase.findMany({ where: { aiProjectId: aiProject.id } }));
    const tasks = sortTasks(await prisma.aiPmTask.findMany({ where: { aiProjectId: aiProject.id } }), phases);
    const [freelancer, client, pm] = await Promise.all([
      loadUser(aiProject.freelancerId),
      loadUser(aiProject.clientId || project?.ownerId),
      loadUser(aiProject.humanPmId),
    ]);
    const settings = clone(aiProject.settings && typeof aiProject.settings === "object" ? aiProject.settings : {}) || {};
    const scopeProject = project
      ? {
          id: project.id,
          title: project.title,
          description: project.description,
          timeline: project.timeline,
          duration: project.duration,
          featuresDeliverables: project.featuresDeliverables || [],
          primaryObjectives: project.primaryObjectives || [],
          projectOverview: project.projectOverview || null,
          serviceType: project.serviceType || null,
          serviceKey: aiProject.serviceKey || project.serviceKey || null, // WS-B2: names the project to the client
          proposalJson: stripMoney(project.proposalJson),
          ownerId: project.ownerId,
        }
      : { id: aiProject.projectId, title: "this project" };
    return {
      aiProject: { ...aiProject, project: { ownerId: project?.ownerId || aiProject.clientId } },
      project: scopeProject,
      freelancer,
      client,
      pm,
      phases,
      tasks,
      settings,
      brain: liveBrain,
      rules: rulesOf(liveBrain),
      t: createAiPmTexts(liveBrain?.messages),
      now: new Date(nowFn()),
      silent: Boolean(aiProject.takeoverById),
      // WS-B1: the daily update also tells what happened in chat events since the last one.
      moved: kind === RUN_KIND.DAILY ? takeCarriedFacts(settings) : [],
      lazyLog,
      cursor: aiProject.chatCursorAt ? new Date(aiProject.chatCursorAt) : null,
      run: { kind, trigger, read: {}, changes: [], messages: [], escalations: [] },
      runLogId: null,
      // WS-B2: what each SOP step needs from the client (client-inputs.js), by sopTaskKey.
      stepMeta: await clientInputs.loadMeta(aiProject, project, kind),
      // Round 3: who leads each SOP task (task-roles.js), by sopTaskKey: CLIENT, EXPERT or PM.
      taskRoles: rolesOfProject(project),
    };
  };

  /** Map(sopTaskKey → lead role) from the project's SOP; empty (never throws) when it cannot be read. */
  const rolesOfProject = (project) => {
    try {
      return project ? leadRolesForProject(project) : new Map();
    } catch (error) {
      logger.warn?.("[AI PM] could not read who leads each task:", error?.message || error);
      return new Map();
    }
  };

  const logChange = (ctx, change) => ctx.run.changes.push({ at: stamp(), ...change });

  const startLog = async (ctx) => {
    if (ctx.lazyLog) return;
    const row = await prisma.aiPmRunLog.create({
      data: { aiProjectId: ctx.aiProject.id, kind: ctx.run.kind, trigger: ctx.run.trigger, startedAt: ctx.now },
    });
    ctx.runLogId = row.id;
  };

  const hasActivity = (ctx) => ctx.run.changes.length || ctx.run.messages.length || ctx.run.escalations.length;

  const finishLog = async (ctx, error) => {
    const data = {
      read: ctx.run.read,
      changes: ctx.run.changes,
      messages: ctx.run.messages,
      escalations: ctx.run.escalations,
      finishedAt: new Date(nowFn()),
      error: error ? String(error?.message || error).slice(0, 2000) : null,
    };
    if (ctx.runLogId) {
      await prisma.aiPmRunLog.update({ where: { id: ctx.runLogId }, data });
    } else if (!ctx.lazyLog || hasActivity(ctx) || error) {
      const row = await prisma.aiPmRunLog.create({
        data: { aiProjectId: ctx.aiProject.id, kind: ctx.run.kind, trigger: ctx.run.trigger, startedAt: ctx.now, ...data },
      });
      ctx.runLogId = row.id;
    }
  };

  const persistState = async (ctx, extra = {}) => {
    const data = { settings: ctx.settings, lastRunAt: new Date(nowFn()), ...extra };
    if (ctx.cursor) data.chatCursorAt = ctx.cursor;
    const updated = await prisma.aiPmProject.update({ where: { id: ctx.aiProject.id }, data });
    Object.assign(ctx.aiProject, updated || data);
  };

  /** Runs `fn(ctx)` with a run log that always gets finishedAt, and saves cursor/settings even on error. */
  const runWithLog = async (ctx, fn, extraState = () => ({})) => {
    await startLog(ctx);
    let failure = null;
    let result;
    try {
      result = await fn(ctx);
      // WS-B1: "ready for your review" is not repeated (the update lists what waits for the client). Round 5 (P1):
      // the facts use the client's names of the tasks; "finished" (one approval per part) is kept for the update,
      // which drops it when the task is not finished any more (currentFacts).
      carryFacts(ctx, { skip: readyFactsOf(ctx, ctx.tasks, ["fact.task_ready"]) });
    } catch (error) {
      failure = error;
      logger.error?.(`[AI PM] ${ctx.run.kind} run failed for ${ctx.aiProject.id}:`, error?.message || error);
    }
    try {
      await persistState(ctx, failure ? {} : extraState());
    } catch (error) {
      logger.error?.("[AI PM] could not save project state:", error?.message || error);
      failure = failure || error;
    }
    try {
      await finishLog(ctx, failure);
    } catch (error) {
      logger.error?.("[AI PM] could not write the run log:", error?.message || error);
    }
    if (failure) throw failure;
    return { runLogId: ctx.runLogId, ...(result || {}) };
  };

  // ---------------- writes that keep the context in sync ----------------
  const updateTask = async (ctx, task, data, why) => {
    const updated = await prisma.aiPmTask.update({ where: { id: task.id }, data });
    Object.assign(task, updated || data);
    logChange(ctx, { entity: "task", id: task.id, title: task.title, set: data, why });
    return task;
  };

  const updatePhase = async (ctx, phase, data, why) => {
    const updated = await prisma.aiPmPhase.update({ where: { id: phase.id }, data });
    Object.assign(phase, updated || data);
    logChange(ctx, { entity: "phase", id: phase.id, name: phase.name, set: data, why });
    return phase;
  };

  // ---------------- messages ----------------
  /** Channels from Rules for clients and experts; PM messages keep the messenger's own channels. */
  const channelsFor = (ctx, toRole) => {
    if (toRole === SENDER_ROLE.FREELANCER && Array.isArray(ctx.rules?.expertChannels) && ctx.rules.expertChannels.length) return [...ctx.rules.expertChannels];
    if (toRole === SENDER_ROLE.CLIENT && Array.isArray(ctx.rules?.clientChannels) && ctx.rules.clientChannels.length) return [...ctx.rules.clientChannels];
    return null;
  };

  // ---------------- round 5 (P1): one morning message to the client ----------------
  // During the morning run (runDaily) the payment reminder / link and the request or reminder for files are
  // not sent one by one: sendMessage keeps them (with the caller's `after`, which records counters and dates
  // once the one message really went out) and flushMorning sends ONE message built from the state at that
  // moment: payment first (fixed text, never reworded, the pay link never cut), then the files, then the
  // work update. Rules "What the morning message includes" (morningIncludes) picks the parts merged.
  const MORNING_PART_OF = Object.freeze({
    [OUTBOX_KIND.PAYMENT_REMINDER]: "PAYMENT",
    [OUTBOX_KIND.PAYMENT_REQUEST]: "PAYMENT",
    [OUTBOX_KIND.INPUT_REQUEST]: "INPUTS",
    [OUTBOX_KIND.INPUT_CHASE]: "INPUTS",
  });
  const MORNING_DEFAULT_PARTS = Object.freeze(["INPUTS", "PAYMENT", "PROGRESS"]);
  const morningPartsOf = (rules) => new Set(Array.isArray(rules?.morningIncludes) && rules.morningIncludes.length ? rules.morningIncludes : MORNING_DEFAULT_PARTS);

  /**
   * Every message to a person goes through here. `after(result, { dedupeKey })` (optional) runs once the
   * message was written (or skipped); for a part of the morning message it runs when that one message is sent.
   */
  const sendMessage = async (ctx, spec) => {
    const part = ctx.morning && !ctx.morning.closed && spec?.toRole === SENDER_ROLE.CLIENT ? MORNING_PART_OF[spec.kind] : null;
    if (part && ctx.morning.include.has(part) && normalizeComposed(spec.composed)) {
      ctx.morning.parts.push({ part, kind: spec.kind, composed: normalizeComposed(spec.composed), dedupeKey: spec.dedupeKey || null, after: spec.after || null });
      return { deferred: "morning" };
    }
    const result = await deliver(ctx, spec);
    if (typeof spec?.after === "function") await spec.after(result || {}, { dedupeKey: spec.dedupeKey || null });
    return result;
  };

  const deliver = async (ctx, { kind, toRole, toUserId, composed, dedupeKey, channels }) => {
    const message = normalizeComposed(composed);
    const entry = { at: stamp(), kind, toRole, toUserId: toUserId || null, dedupeKey: dedupeKey || null };
    // How the composer wrote it (language, AI wording, which trained texts it used): kept in the run log.
    if (message?.language) entry.language = message.language;
    if (typeof message?.polished === "boolean") entry.polished = message.polished;
    if (message?.trace) entry.trace = message.trace;
    if (!message) {
      ctx.run.messages.push({ ...entry, skipped: "empty" });
      return { skipped: "empty" };
    }
    const status = ctx.aiProject.status;
    if (status === PROJECT_STATUS.PAUSED || status === PROJECT_STATUS.STOPPED) {
      ctx.run.messages.push({ ...entry, skipped: "paused" });
      return { skipped: "paused" };
    }
    // Round 3: a take-over stops the AI's messages to the client and the expert, never an alert to the PM.
    if (ctx.aiProject.takeoverById && toRole !== "PM") {
      ctx.run.messages.push({ ...entry, skipped: "takeover" });
      return { skipped: "takeover" };
    }
    if (!toUserId) {
      ctx.run.messages.push({ ...entry, skipped: "no_recipient" });
      return { skipped: "no_recipient" };
    }
    const useChannels = channels || channelsFor(ctx, toRole);
    const raw = await messenger.enqueue(ctx.aiProject, {
      kind,
      toRole,
      toUserId,
      subject: message.subject,
      body: message.body,
      ...(useChannels ? { channels: useChannels } : {}),
      dedupeKey,
      workHours: workHoursOf(ctx.rules),
    });
    // A message the safety guard refused never reached the person: treat it as not sent.
    const blocked = (raw?.status || raw?.outbox?.status) === "BLOCKED";
    const result = blocked ? { ...raw, skipped: "blocked" } : raw;
    ctx.run.messages.push({
      ...entry,
      outboxId: result?.outbox?.id || result?.id || null,
      status: result?.status || result?.outbox?.status || null,
      ...(result?.skipped ? { skipped: result.skipped } : {}),
      ...(result?.duplicate ? { duplicate: true } : {}),
    });
    if (blocked && !raw?.duplicate && toRole !== "PM") {
      const outboxId = raw?.outbox?.id || raw?.id || dedupeKey || kind;
      await raiseEscalation(ctx, {
        type: ESCALATION_TYPE.OTHER,
        dedupeKey: `blocked:${outboxId}`,
        title: `A message was stopped by the safety check on ${ctx.project.title}`,
        whatHappened: `The ${kind} message to the ${toRole === "CLIENT" ? "client" : "expert"} was not sent because the safety check refused it (${(raw?.reasons || []).join(", ") || "see the outbox"}).`,
        triedSoFar: "Nothing was sent. The message is kept in the outbox as BLOCKED.",
        decisionNeeded: "Please read it in the outbox and send the update yourself if it is fine.",
      });
    }
    return result || {};
  };

  /** The language to write to this recipient in: "en" unless Rules say "each person's language". */
  const languageFor = (ctx, toRole) => {
    if (ctx.rules?.language !== "auto") return "en";
    if (toRole !== SENDER_ROLE.CLIENT && toRole !== SENDER_ROLE.FREELANCER) return "en";
    const remembered = ctx.settings?.languages?.[toRole];
    return LANGUAGES.includes(remembered) ? remembered : "en";
  };

  /**
   * The one way the engine asks the composer for a message: every call gets the training (`brain`,
   * content or null) and the recipient's language. Composer errors mean "no message" (null).
   */
  const compose = async (ctx, fn, args, toRole) => {
    try {
      return normalizeComposed(
        await composer[fn]({ ...args, brain: ctx.brain || null, language: args?.language ?? languageFor(ctx, toRole) })
      );
    } catch (error) {
      logger.warn?.(`[AI PM] composer.${fn} failed:`, error?.message || error);
      return null;
    }
  };

  /** Remembers each person's language from their messages (only when Rules say "each person's language"). */
  const rememberLanguages = (ctx, messages) => {
    if (ctx.rules?.language !== "auto") return;
    for (const role of [SENDER_ROLE.CLIENT, SENDER_ROLE.FREELANCER]) {
      const texts = messages
        .filter((message) => message.senderRole === role)
        .slice(-5)
        .map((message) => languageSample(message.content))
        .filter(Boolean);
      if (!texts.length) continue;
      let detected;
      try {
        detected = detectLanguage(texts);
      } catch {
        continue;
      }
      if (!LANGUAGES.includes(detected)) continue;
      const words = texts.join(" ").split(/\s+/).filter((word) => /\p{L}/u.test(word));
      if (detected === "en" && words.length < MIN_WORDS_FOR_ENGLISH) continue;
      if (ctx.settings.languages?.[role] === detected) continue;
      // Kept in the project settings, so it is saved with them at the end of the run.
      ctx.settings.languages = { ...(ctx.settings.languages || {}), [role]: detected };
      logChange(ctx, { entity: "project", id: ctx.aiProject.id, set: { language: { [role]: detected } }, why: "the language of their recent messages" });
    }
  };

  // ---------------- escalations ----------------
  const raiseEscalation = async (ctx, spec) => {
    const aiProjectId = ctx.aiProject.id;
    const existing = await prisma.aiPmEscalation.findFirst({ where: { aiProjectId, dedupeKey: spec.dedupeKey } });
    if (existing) return null;
    // Round 5 (P2): Rules → Who handles each event. "ai": the row is written closed (handled by the AI)
    // and nobody is alerted; "ai_tell": open row + one in-app notice; "manager": open row + alert (as before).
    const gate = decideHandling(ctx.rules, spec);
    let row;
    try {
      row = await prisma.aiPmEscalation.create({
        data: {
          aiProjectId,
          type: spec.type,
          title: spec.title,
          whatHappened: spec.whatHappened,
          triedSoFar: spec.triedSoFar || null,
          decisionNeeded: spec.decisionNeeded,
          sourceMessageId: spec.sourceMessageId || null,
          relatedTaskId: spec.relatedTaskId || null,
          relatedPhaseId: spec.relatedPhaseId || null,
          status: ESCALATION_STATUS.OPEN,
          dedupeKey: spec.dedupeKey,
          ...(gate.handling === HANDLING.AI ? handledByAiData(ctx.now, gate) : {}),
        },
      });
    } catch (error) {
      if (isP2002(error)) return null;
      throw error;
    }
    ctx.run.escalations.push({
      at: stamp(),
      id: row.id,
      type: row.type,
      title: row.title,
      dedupeKey: row.dedupeKey,
      ...(gate.eventKey ? { event: gate.eventKey, handling: gate.handling, ...(gate.floored ? { floored: true } : {}) } : {}),
    });
    if (gate.handling === HANDLING.AI) {
      logChange(ctx, { entity: "escalation", id: row.id, type: row.type, set: { status: row.status }, why: `handled by the AI alone (Rules, Who handles each event: ${gate.eventKey})` });
      return row;
    }
    if (gate.handling === HANDLING.AI_TELL) {
      const told = await eventGate.tellManager({ aiProject: ctx.aiProject, project: ctx.project, rules: ctx.rules, row, userId: spec.alertUserId || null });
      ctx.run.messages.push({ at: stamp(), kind: "INFO_NOTICE", toRole: "PM", toUserId: told.userId, inApp: true, escalationId: row.id, ...(told.notified ? {} : { skipped: "no_in_app_notice" }) });
      return row;
    }
    let composed =
      (await compose(
        ctx,
        "escalation",
        {
          project: ctx.project,
          escalation: { title: spec.title, whatHappened: spec.whatHappened, triedSoFar: spec.triedSoFar, decisionNeeded: spec.decisionNeeded },
        },
        "PM"
      )) || {
        subject: `[Catalance AI PM] ${spec.title}`,
        body: [
          `Project: ${ctx.project.title}`,
          `What happened: ${spec.whatHappened}`,
          `What the AI already tried: ${spec.triedSoFar || "Nothing yet."}`,
          `Decision needed: ${spec.decisionNeeded}`,
        ].join("\n"),
      };
    // The PM must always be told. If quoted words would make the guard block the alert (for example a
    // client writing "budget" or a password), send a short alert that points to the dashboard instead.
    if (!checkOutgoing(`${composed.subject || ""}\n${composed.body}`, { role: "PM" }).ok) {
      const projectTitle = checkOutgoing(String(ctx.project.title || ""), { role: "PM" }).ok ? ctx.project.title : "a project";
      composed = {
        subject: `[Catalance AI PM] Needs your decision (${String(spec.type || "OTHER").toLowerCase().replace(/_/g, " ")})`,
        body: `Project: ${projectTitle}\nThe AI raised an escalation (${spec.type}). The details contain words that are not sent by WhatsApp or email; please read them in the AI PM dashboard and decide the next step.`,
      };
      logChange(ctx, { entity: "escalation", id: row.id, note: "alert text replaced: the original would be blocked by the safety check" });
    }
    // Round 4 (C2, senior's doc 3.4): the alert carries the project's page in the PM dashboard.
    const pmLink = typeof deps.pmPageUrl === "function" ? deps.pmPageUrl(ctx.project?.id || ctx.aiProject.projectId) : null;
    if (pmLink && !String(composed.body || "").includes(pmLink)) composed = { ...composed, body: `${composed.body}\nOpen the project: ${pmLink}` };
    await sendMessage(ctx, {
      // Round 5 (P2): a request for a person goes to the chosen manager (person-request.js), alone.
      kind: spec.alertUserId ? OUTBOX_KIND.PERSON_ALERT : OUTBOX_KIND.ESCALATION,
      toRole: "PM",
      toUserId: spec.alertUserId || ctx.aiProject.humanPmId,
      composed,
      dedupeKey: `esc:${spec.dedupeKey}`,
    });
    return row;
  };

  // ---------------- helpers on the plan ----------------
  const taskById = (ctx, id) => (id ? ctx.tasks.find((task) => task.id === id) || null : null);
  const phaseById = (ctx, id) => (id ? ctx.phases.find((phase) => phase.id === id) || null : null);
  const tasksOfPhase = (ctx, phase) => ctx.tasks.filter((task) => task.phaseId === phase.id && task.status !== TASK_STATUS.CANCELLED);

  const currentPhase = (ctx) =>
    ctx.phases.find((phase) => phase.status === PHASE_STATUS.AWAITING_APPROVAL) ||
    ctx.phases.find((phase) => phase.status === PHASE_STATUS.IN_PROGRESS) ||
    ctx.phases.find((phase) => phase.status === PHASE_STATUS.AWAITING_PAYMENT) ||
    ctx.phases.find((phase) => phase.status === PHASE_STATUS.PENDING) ||
    null;

  const personFor = (ctx, role) => (role === SENDER_ROLE.CLIENT ? ctx.client : role === SENDER_ROLE.FREELANCER ? ctx.freelancer : ctx.pm);

  // Round 3: each task goes to its lead (task-roles.js). An SOP task's role comes from the SOP; a client
  // change is the expert's; a task a project manager added has no role and goes by its waitingOn.
  // Round 5 (P4): with the SOP step meta, a step the client provides is the client's (never in an expert list).
  const roleOf = (ctx, task) => leadRoleOfTask(task, ctx?.taskRoles instanceof Map ? ctx.taskRoles : null, ctx?.stepMeta instanceof Map ? ctx.stepMeta : null);
  /** The expert's task: sent in the daily list and reminders, and counted for the silent expert. */
  const forExpert = (ctx, task) => {
    const role = roleOf(ctx, task);
    return role ? role === LEAD_ROLE.EXPERT : (task?.waitingOn || WAITING_ON.FREELANCER) === WAITING_ON.FREELANCER;
  };

  // WS-B2: files and access from the client (client-inputs.js), with the engine's own writes and messages.
  const clientInputs = createClientInputs({ prisma, sopLibrary, logger, updateTask, updatePhase, sendMessage, compose, raiseEscalation, logChange, taskById, phaseById, tasksOfPhase, leadOf: roleOf });
  // Round 5 (P2): requests for a person (deps.findMappedManager: tests; default pm-per-service.js).
  const personRequests = createPersonRequests({
    prisma,
    raiseEscalation: (...args) => raiseEscalation(...args),
    sendMessage: (...args) => sendMessage(...args),
    logChange,
    languageFor: (...args) => languageFor(...args),
    logger,
    ...(typeof deps.findMappedManager === "function" ? { findMapped: deps.findMappedManager } : {}),
  });
  // Round 8 (P1, senior's 4.3): attempts to take payment or contact off Catalance (Rules policyBreachCheck, on by default).
  const policyBreaches = createPolicyBreaches({
    prisma,
    raiseEscalation: (...args) => raiseEscalation(...args),
    sendMessage: (...args) => sendMessage(...args),
    logChange,
    languageFor: (...args) => languageFor(...args),
    labelFor: (ctx) => ctx.t(clientLabelKey(ctx.project)),
    logger,
  });

  // Round 5 (P1): Rules "Client approves": "per_phase" (default, running projects too) = one approval for a
  // whole part; "per_task" = the client approves each checked task (the behaviour before round 5).
  const perPhase = (ctx) => ctx?.rules?.clientApproves !== "per_task";

  const approvalItemForPhase = (ctx, phase) => {
    const phaseTasks = tasksOfPhase(ctx, phase);
    const links = phaseTasks.map((task) => task.workLink).filter(Boolean);
    // Round 5 (P1): every link of the part, one line each in the one approval request (not only the last link).
    const pieces = [];
    for (const task of phaseTasks) {
      const link = String(task.workLink || "").trim();
      if (link && !pieces.some((piece) => piece.link === link)) pieces.push({ name: clientInputs.nameOf(ctx, task), link });
    }
    return {
      name: phase.name,
      link: links[links.length - 1] || null,
      links,
      pieces,
      whatToCheck: phaseTasks.map((task) => `${clientInputs.nameOf(ctx, task)}${task.workLink ? ` (${task.workLink})` : ""}`).join("; "), // WS-B2: client labels
    };
  };

  const pendingFromClient = (ctx) => {
    const items = [];
    // WS-B1: nothing with an open client change is put to the client for approval.
    for (const phase of ctx.phases) {
      if (phase.status === PHASE_STATUS.AWAITING_APPROVAL && !changeHoldsPhase(ctx, phase)) items.push({ type: "phase", id: phase.id, ...approvalItemForPhase(ctx, phase) });
    }
    for (const task of ctx.tasks) {
      // Round 5 (P1): one approval per part: a checked task is never put to the client on its own.
      if (task.status === TASK_STATUS.VERIFIED && task.waitingOn === WAITING_ON.CLIENT && !perPhase(ctx)) {
        const phase = phaseById(ctx, task.phaseId);
        if (phase?.status === PHASE_STATUS.AWAITING_APPROVAL || changeHoldsTask(ctx, task)) continue;
        // WS-B2: the client label; the expert's "done means" and notes never reach the client.
        items.push({ type: "task", id: task.id, name: clientInputs.nameOf(ctx, task), link: task.workLink, whatToCheck: null });
      }
      if (task.waitingOn === WAITING_ON.CLIENT && task.status === TASK_STATUS.BLOCKED) {
        items.push({ type: "input", id: task.id, name: clientInputs.nameOf(ctx, task), link: null, whatToCheck: null });
      }
    }
    return items;
  };

  // ---------------- Round 3: one task list with Catalance (task-sync.js) ----------------
  /**
   * Before a daily run, afternoon run or sweep: Catalance's own record (Project.completedTasks /
   * verifiedTasks) and the SOP's lead roles are pulled into the AI PM's tasks. Verified in Catalance →
   * COMPLETED; marked done there → VERIFIED, waiting on the client to check it; a task not started waits
   * on its lead role. Only rows that change are written (each in the run log). Never throws.
   */
  const syncTasks = async (ctx) => {
    try {
      const record = await prisma.project.findUnique({
        where: { id: ctx.aiProject.projectId },
        select: { completedTasks: true, verifiedTasks: true, customSop: true, title: true },
      });
      if (!record) return;
      ctx.taskRoles = rolesOfProject(record);
      const completed = taskKeySet(record.completedTasks);
      const verified = taskKeySet(record.verifiedTasks);
      let changed = 0;
      for (const task of ctx.tasks) {
        const key = typeof task.sopTaskKey === "string" ? task.sopTaskKey.trim() : "";
        if (!key || task.isChangeRequest) continue;
        const patch = aiTaskSyncPatch(task, { role: roleOf(ctx, task), completed: completed.has(key), verified: verified.has(key), now: ctx.now });
        if (!patch) continue;
        await updateTask(ctx, task, patch.data, patch.why);
        changed += 1;
      }
      if (changed) ctx.run.read.taskSync = { changed };
    } catch (error) {
      logger.warn?.("[AI PM] could not match the tasks with Catalance:", error?.message || error);
      logChange(ctx, { entity: "task_sync", error: String(error?.message || error).slice(0, 300) });
    }
  };

  // ---------------- record updates ----------------
  const completeTask = async (ctx, task, why) => {
    await updateTask(
      ctx,
      task,
      { status: TASK_STATUS.COMPLETED, waitingOn: WAITING_ON.NONE, clientApprovedAt: ctx.now, completedAt: ctx.now },
      why
    );
    ctx.moved.push(ctx.t("fact.task_approved", { task: clientInputs.nameOf(ctx, task) })); // WS-B2: client label
    // WS-B1: the client approved the changed version, so the work it changed is done too.
    for (const original of linkedOriginalsOf(ctx, task)) await completeTask(ctx, original, "the client approved its changed version");
  };

  // WS-D: approvals and payment points (payments/payment-points.js). Functions defined further down are
  // reached through small wrappers, so they are only looked up when a run calls them.
  const paymentPoints = createPaymentPoints({
    prisma,
    getPayments: () => (typeof deps.payments === "function" ? deps.payments() : deps.payments || null),
    getReviewsUrl: typeof deps.getReviewsUrl === "function" ? deps.getReviewsUrl : undefined,
    projectPageUrl: typeof deps.projectPageUrl === "function" ? deps.projectPageUrl : undefined,
    logger,
    updatePhase: (...args) => updatePhase(...args),
    sendMessage: (...args) => sendMessage(...args),
    raiseEscalation: (...args) => raiseEscalation(...args),
    logChange: (...args) => logChange(...args),
    languageFor: (...args) => languageFor(...args),
    planToday: (...args) => planToday(...args),
    sendDailyTasks: (...args) => sendDailyTasks(...args),
    markVerified: (options) => markSopTasksVerified({ prisma, ...options }),
    phaseReadySpec: phaseReadyEscalation,
    onExtraApproved: (...args) => extras.afterApproved(...args), // round 5 (P5): the client approved a paid extra part
  });

  // Round 4 (F): monthly billing for social media, SEO and ads (billing/monthly-billing.js).
  const monthlyBilling = createMonthlyBilling({
    prisma,
    getPayments: () => (typeof deps.payments === "function" ? deps.payments() : deps.payments || null),
    projectPageUrl: typeof deps.projectPageUrl === "function" ? deps.projectPageUrl : undefined,
    sopLibrary,
    buildPlan,
    logger,
    sendMessage: (...args) => sendMessage(...args),
    raiseEscalation: (...args) => raiseEscalation(...args),
    logChange: (...args) => logChange(...args),
    languageFor: (...args) => languageFor(...args),
    updatePhase: (...args) => updatePhase(...args),
  });

  // Round 5 (P5): payment answers (money-answers.js) and paid extra work (extras.js).
  const getPaymentsService = () => (typeof deps.payments === "function" ? deps.payments() : deps.payments || null);
  const moneyAnswers = createMoneyAnswers({
    logger,
    getPayments: getPaymentsService,
    ...(typeof deps.paymentsPageUrl === "function" ? { paymentsPageUrl: deps.paymentsPageUrl } : {}),
    loadMoney: (ctx) => paymentPoints.loadMoney(ctx),
    billingStore: monthlyBilling.store || null,
    ...(typeof monthlyBilling.longDate === "function" ? { longDate: monthlyBilling.longDate } : {}),
    sendMessage: (...args) => sendMessage(...args),
    logChange: (...args) => logChange(...args),
    languageFor: (...args) => languageFor(...args),
  });
  const extras = createExtras({
    prisma,
    logger,
    getPayments: getPaymentsService,
    ...(typeof deps.getPriceTable === "function" ? { getPriceTable: deps.getPriceTable } : {}),
    sendMessage: (...args) => sendMessage(...args),
    raiseEscalation: (...args) => raiseEscalation(...args),
    sendHolding: (...args) => sendHolding(...args),
    logChange: (...args) => logChange(...args),
    languageFor: (...args) => languageFor(...args),
  });

  const approvePhase = async (ctx, phase, message) => {
    for (const task of tasksOfPhase(ctx, phase)) {
      if ([TASK_STATUS.VERIFIED, TASK_STATUS.APPROVED].includes(task.status)) await completeTask(ctx, task, "client approved the phase");
    }
    // Rules "Project manager confirms each approval" (off by default): when off, the approval itself
    // completes the part in Catalance (payment-points.js afterApproval) and no PHASE_READY decision is made.
    const pmConfirms = ctx.rules?.pmConfirmsApproval === true;
    await updatePhase(
      ctx,
      phase,
      { status: PHASE_STATUS.APPROVED, clientApprovedAt: ctx.now, paymentStepStatus: pmConfirms ? PAYMENT_STEP.READY_FOR_PM : PAYMENT_STEP.NONE },
      `client approved in chat (message ${message?.id || "-"})`
    );
    ctx.moved.push(ctx.t("fact.phase_approved", { phase: phase.name }));
    await paymentPoints.afterApproval(ctx, phase);
  };

  /** Phases whose tasks are all verified/completed go to AWAITING_APPROVAL and the client is asked. */
  const checkPhaseReadiness = async (ctx) => {
    for (const phase of ctx.phases) {
      if (phase.status === PHASE_STATUS.IN_PROGRESS) {
        const phaseTasks = tasksOfPhase(ctx, phase);
        if (phaseTasks.length && phaseTasks.every((task) => DONE_TASK_STATUSES.includes(task.status))) {
          await updatePhase(ctx, phase, { status: PHASE_STATUS.AWAITING_APPROVAL, approvalRequestedAt: null }, "all tasks checked");
        }
      }
      if (phase.status === PHASE_STATUS.AWAITING_APPROVAL && !phase.approvalRequestedAt && !ctx.silent && !changeHoldsPhase(ctx, phase)) {
        // WS-B1: rework uses no change round, so its rounds are counted apart (the reworked part is asked again).
        const reworks = Number(ctx.settings.reworkRounds?.[phase.id]) || 0;
        const dedupeKey = `approval:phase:${phase.id}:r${phase.revisionRounds || 0}${reworks ? `w${reworks}` : ""}`;
        // The request for this round may already be in the outbox: a draft waiting for a person, queued
        // for the morning, blocked, failed or discarded. Writing it again (an AI call on every 15-minute
        // sweep) would change nothing, because the messenger returns the first row for the same key. Only
        // a row that has been sent since (for example a queued request flushed in the morning) still
        // starts the client-silence clock.
        const existing = await prisma.aiPmOutbox.findFirst({ where: { aiProjectId: ctx.aiProject.id, dedupeKey } });
        if (existing) {
          if (existing.status === OUTBOX_STATUS.SENT || existing.status === OUTBOX_STATUS.PARTIAL) {
            const sentAt = existing.sentAt ? new Date(existing.sentAt) : ctx.now;
            await updatePhase(ctx, phase, { approvalRequestedAt: sentAt }, "approval request sent to the client");
          }
          continue;
        }
        const composed = await compose(ctx, "approvalRequest", { project: ctx.project, client: ctx.client, item: approvalItemForPhase(ctx, phase) }, SENDER_ROLE.CLIENT);
        const result = await sendMessage(ctx, {
          kind: OUTBOX_KIND.APPROVAL_REQUEST,
          toRole: SENDER_ROLE.CLIENT,
          toUserId: ctx.client?.id,
          composed,
          dedupeKey,
        });
        // The client-silence clock starts only when the request really reached the client. In DRAFT
        // mode it waits for a human to press send (the same dedupe key finds the row on later runs).
        const sentStatus = result?.outbox?.status || result?.status;
        if (!result?.skipped && (sentStatus === OUTBOX_STATUS.SENT || sentStatus === OUTBOX_STATUS.PARTIAL)) {
          const sentAt = result?.outbox?.sentAt ? new Date(result.outbox.sentAt) : ctx.now;
          await updatePhase(ctx, phase, { approvalRequestedAt: sentAt }, "approval request sent to the client");
        }
      }
    }
  };

  // ---------------- message handlers ----------------
  const statusListFor = (ctx) => {
    const sent = ctx.settings.lastDailyTasks?.tasks;
    if (Array.isArray(sent) && sent.length) {
      return sent.filter((item) => taskById(ctx, item.id)).map((item) => ({ id: item.id, index: item.index, title: taskById(ctx, item.id).title }));
    }
    return ctx.tasks
      .filter((task) => OPEN_TASK_STATUSES.includes(task.status) && forExpert(ctx, task))
      .slice(0, ctx.rules.maxDailyTasks)
      .map((task, i) => ({ id: task.id, index: i + 1, title: task.title }));
  };

  const askForLink = async (ctx, task, note) => {
    const composed = await compose(ctx, "askForLink", { project: ctx.project, freelancer: ctx.freelancer, task: { ...task, note: note || null } }, SENDER_ROLE.FREELANCER);
    await sendMessage(ctx, {
      kind: OUTBOX_KIND.ASK_LINK,
      toRole: SENDER_ROLE.FREELANCER,
      toUserId: ctx.freelancer?.id,
      composed,
      dedupeKey: `asklink:${task.id}:${istDateKey(ctx.now)}`,
    });
  };

  const handleStatusReply = async (ctx, message) => {
    const list = statusListFor(ctx);
    if (!list.length) return;
    let results = [];
    try {
      results = (await chatReader.parseStatusReply(message.content, list)) || [];
    } catch (error) {
      logger.warn?.("[AI PM] parseStatusReply failed:", error?.message || error);
    }
    const allowed = new Set(list.map((item) => item.id));
    results = results.filter((item) => item && allowed.has(item.taskId) && Object.values(STATUS_REPLY).includes(item.status));
    if (!results.length) return;
    ctx.settings.lastStatusReplyAt = new Date(message.createdAt).toISOString();
    const verifiedNow = [];

    for (const reply of results) {
      const task = taskById(ctx, reply.taskId);
      if (!task || [...DONE_TASK_STATUSES, TASK_STATUS.CANCELLED].includes(task.status)) continue;
      const note = reply.note ? String(reply.note).slice(0, 1000) : null;
      if (reply.status === STATUS_REPLY.DONE) {
        const link = reply.link ? String(reply.link).trim() : null;
        if (!link) {
          await updateTask(
            ctx,
            task,
            { status: TASK_STATUS.CLAIMED_DONE, waitingOn: WAITING_ON.FREELANCER, lastStatusReply: reply.status, lastStatusNote: note },
            "expert says done, no link"
          );
          await askForLink(ctx, task);
          continue;
        }
        let check;
        try {
          check = await verifier.verify({
            url: link,
            task: { title: task.title, description: task.description, doneDefinition: task.doneDefinition, projectId: ctx.aiProject.projectId },
            serviceNotes: serviceNotesFor(ctx.brain, ctx.aiProject.serviceKey),
          });
        } catch (error) {
          check = { result: VERIFICATION.COULD_NOT_OPEN, note: error?.message || "check failed" };
        }
        const result = Object.values(VERIFICATION).includes(check?.result) ? check.result : VERIFICATION.COULD_NOT_OPEN;
        const base = {
          lastStatusReply: reply.status,
          lastStatusNote: note,
          workLink: link,
          verification: result,
          verificationNote: check?.note ? String(check.note).slice(0, 1000) : null,
        };
        if (result === VERIFICATION.VERIFIED) {
          await updateTask(ctx, task, { ...base, status: TASK_STATUS.VERIFIED, waitingOn: WAITING_ON.CLIENT, verifiedAt: ctx.now }, "link opened, work seen");
          // WS-B2: client label. Round 5 (P1): with one approval per part the client checks it with its part.
          ctx.moved.push(ctx.t(perPhase(ctx) ? "fact.task_finished" : "fact.task_ready", { task: clientInputs.nameOf(ctx, task) }));
          verifiedNow.push(task);
        } else {
          await updateTask(ctx, task, { ...base, status: TASK_STATUS.CLAIMED_DONE, waitingOn: WAITING_ON.FREELANCER }, `link check: ${result}`);
          if (result === VERIFICATION.COULD_NOT_OPEN) {
            await raiseEscalation(ctx, couldNotOpenEscalation({ projectTitle: ctx.project.title, task, link, note: check?.note }));
          } else {
            await askForLink(ctx, task, check?.note || "The link did not show this work.");
          }
        }
      } else if (reply.status === STATUS_REPLY.PARTLY_DONE) {
        await updateTask(
          ctx,
          task,
          { status: TASK_STATUS.IN_PROGRESS, waitingOn: WAITING_ON.FREELANCER, lastStatusReply: reply.status, lastStatusNote: note },
          "expert says partly done"
        );
      } else {
        await updateTask(ctx, task, { lastStatusReply: reply.status, lastStatusNote: note }, "expert says not done");
        // WS-B2: "not done, waiting for the photos from the client": the client is asked directly.
        await clientInputs.onExpertWaiting(ctx, { task, text: note || message.content, tag: reply, message });
      }
    }

    // Ask the client to approve each newly checked item, unless its whole phase is now ready
    // (then one phase approval request goes out instead).
    // Round 5 (P1): with one approval per part (Rules, default) no task is asked on its own: the part's
    // request goes out from checkPhaseReadiness once every task of the part is checked.
    if (ctx.silent || perPhase(ctx)) return;
    for (const task of verifiedNow) {
      const phase = phaseById(ctx, task.phaseId);
      const phaseTasks = phase ? tasksOfPhase(ctx, phase) : [];
      if (phaseTasks.length && phaseTasks.every((item) => DONE_TASK_STATUSES.includes(item.status))) continue;
      if (changeHoldsTask(ctx, task)) continue; // WS-B1: a client change on it is still open
      const composed = await compose(
        ctx,
        "approvalRequest",
        {
          project: ctx.project,
          client: ctx.client,
          item: { name: clientInputs.nameOf(ctx, task), link: task.workLink, whatToCheck: null }, // WS-B2: no "done means" to the client
        },
        SENDER_ROLE.CLIENT
      );
      await sendMessage(ctx, {
        kind: OUTBOX_KIND.APPROVAL_REQUEST,
        toRole: SENDER_ROLE.CLIENT,
        toUserId: ctx.client?.id,
        composed,
        dedupeKey: `approval:task:${task.id}:${task.workLink}`,
      });
    }
  };

  /**
   * Round 5 (P1): the fixed reply to an approval that came before its part is ready ("You will get one
   * approval for the whole part when it is ready"). Nothing is approved. A fixed text (HOLDING kind), so
   * it goes out even when client messages are drafts; at most once per client message and once a day.
   */
  const sendEarlyApprovalReply = async (ctx, message) => {
    if (ctx.silent) return null;
    const today = istDateKey(ctx.now);
    if (ctx.settings.earlyApprovalReplyDate === today) {
      logChange(ctx, { entity: "approval", note: "approval before the part is ready: the reply was already sent today" });
      return { skipped: "early_reply_sent_today" };
    }
    const language = languageFor(ctx, SENDER_ROLE.CLIENT);
    const body = language !== "en" && !hasOverride(ctx.brain?.messages, "approval.early") && EARLY_APPROVAL_LOCAL[language] ? EARLY_APPROVAL_LOCAL[language] : ctx.t("approval.early");
    const result = await sendMessage(ctx, {
      kind: OUTBOX_KIND.HOLDING,
      toRole: SENDER_ROLE.CLIENT,
      toUserId: ctx.client?.id || message?.senderId || null,
      composed: { subject: ctx.t("subject.hold", { title: ctx.project?.title || "Your project" }), body },
      dedupeKey: `approval-early:${message?.id || today}`,
    });
    if (!result?.skipped) ctx.settings.earlyApprovalReplyDate = today;
    logChange(ctx, { entity: "approval", note: "the client approved before the part was ready: nothing approved, the fixed reply was sent" });
    return result;
  };

  /**
   * Round 5 (P1): one approval per part. Any approval while a part waits for it resolves to that part (the
   * linked task's part when several wait). Before a part is ready: the fixed reply, nothing changes, and
   * tasks already completed stay completed.
   */
  const approveForPhase = async (ctx, message, tag) => {
    const linked = taskById(ctx, tag?.linkedTaskId);
    const awaiting = ctx.phases.filter((phase) => phase.status === PHASE_STATUS.AWAITING_APPROVAL);
    const linkedPhase = linked ? awaiting.find((phase) => phase.id === linked.phaseId) || null : null;
    if (linkedPhase) return approvePhase(ctx, linkedPhase, message);
    if (awaiting.length === 1) return approvePhase(ctx, awaiting[0], message);
    if (awaiting.length > 1) {
      return raiseEscalation(
        ctx,
        unclearEscalation({ projectTitle: ctx.project.title, message, reason: "It is an approval, but more than one part waits for the client's approval and it is not clear which one it is for." })
      );
    }
    if (linked && linked.status === TASK_STATUS.COMPLETED) return null;
    // Work that is checked but whose part is not complete yet (or the task the client named).
    const open = ctx.phases.filter((phase) => [PHASE_STATUS.IN_PROGRESS, PHASE_STATUS.PENDING].includes(phase.status)).map((phase) => phase.id);
    const ready = ctx.tasks.some((task) => [TASK_STATUS.VERIFIED, TASK_STATUS.APPROVED].includes(task.status) && open.includes(task.phaseId));
    if (!linked && !ready) return null; // a friendly "looks good" with nothing to approve
    return sendEarlyApprovalReply(ctx, message);
  };

  const handleApproval = async (ctx, message, tag) => {
    if (perPhase(ctx)) return approveForPhase(ctx, message, tag); // round 5 (P1)
    const linked = taskById(ctx, tag.linkedTaskId);
    if (linked) {
      const phase = phaseById(ctx, linked.phaseId);
      if (phase?.status === PHASE_STATUS.AWAITING_APPROVAL) return approvePhase(ctx, phase, message);
      if ([TASK_STATUS.VERIFIED, TASK_STATUS.APPROVED].includes(linked.status)) return completeTask(ctx, linked, `client approved (message ${message.id})`);
      if (linked.status === TASK_STATUS.COMPLETED) return null;
      return raiseEscalation(
        ctx,
        unclearEscalation({
          projectTitle: ctx.project.title,
          message,
          reason: `It looks like an approval of "${linked.title}", but the AI has not checked that work yet.`,
        })
      );
    }
    const awaiting = ctx.phases.filter((phase) => phase.status === PHASE_STATUS.AWAITING_APPROVAL);
    if (awaiting.length === 1) return approvePhase(ctx, awaiting[0], message);
    const verified = ctx.tasks.filter((task) => task.status === TASK_STATUS.VERIFIED && task.waitingOn === WAITING_ON.CLIENT && !changeHoldsTask(ctx, task));
    if (awaiting.length === 0 && verified.length === 1) return completeTask(ctx, verified[0], `client approved (message ${message.id})`);
    if (awaiting.length === 0 && verified.length === 0) return null; // a friendly "looks good" with nothing to approve
    return raiseEscalation(
      ctx,
      unclearEscalation({ projectTitle: ctx.project.title, message, reason: "It is an approval, but it is not clear which item it is for." })
    );
  };

  // ---------------- WS-B1: holding replies, change confirmations, changes sent to the expert ----------------
  /**
   * The fixed holding reply ("our team will reply shortly") for a client message a person must decide
   * on. One per client message at most, and never the same kind again within Rules
   * holdingReplyGapMinutes. Sent even when client messages are drafts (messenger FIXED_TEXT_KINDS).
   */
  const sendHolding = async (ctx, message, kind, extra = {}) => {
    if (ctx.silent || message?.senderRole !== SENDER_ROLE.CLIENT || !ctx.rules.holdingReplies) return null;
    ctx.heldMessages = ctx.heldMessages || new Set();
    if (ctx.heldMessages.has(message.id)) return null;
    const toUserId = ctx.client?.id || message.senderId || null;
    const last = ctx.settings.holdingSentAt?.[kind];
    if (last && ctx.now - new Date(last) < (ctx.rules.holdingReplyGapMinutes || 60) * 60 * 1000) {
      ctx.run.messages.push({ at: stamp(), kind: OUTBOX_KIND.HOLDING, toRole: SENDER_ROLE.CLIENT, toUserId, hold: kind, skipped: "holding_sent_recently" });
      return { skipped: "holding_sent_recently" };
    }
    const composed = holdingReply({ kind, project: ctx.project, rules: ctx.rules, brain: ctx.brain, language: languageFor(ctx, SENDER_ROLE.CLIENT), ...extra });
    const result = await sendMessage(ctx, { kind: OUTBOX_KIND.HOLDING, toRole: SENDER_ROLE.CLIENT, toUserId, composed, dedupeKey: `hold:${message.id}` });
    if (!result?.skipped) {
      ctx.heldMessages.add(message.id);
      ctx.settings.holdingSentAt = { ...(ctx.settings.holdingSentAt || {}), [kind]: ctx.now.toISOString() };
    }
    return result;
  };

  /** "Noted. Your change was sent to the expert (change round 1 of 2)" right away, in the client's words. */
  const sendChangeConfirm = async (ctx, message, { round = null, words, rework = false }) => {
    if (ctx.silent || message?.senderRole !== SENDER_ROLE.CLIENT) return null;
    const composed = changeConfirm({ project: ctx.project, round, max: maxForTexts(ctx.rules.maxRevisionRounds), words, rework, brain: ctx.brain, language: languageFor(ctx, SENDER_ROLE.CLIENT) });
    return sendMessage(ctx, {
      kind: OUTBOX_KIND.CHANGE_CONFIRM,
      toRole: SENDER_ROLE.CLIENT,
      toUserId: ctx.client?.id || message.senderId || null,
      composed,
      dedupeKey: `change-confirm:${message.id}`,
    });
  };

  /**
   * The change goes to the expert right away (in working hours; otherwise at the next opening), with
   * the client's own words. It joins the last numbered task list, so "N done" finds it.
   */
  const sendChangeToExpert = async (ctx, task, { round, words, about, kind }) => {
    if (ctx.silent || !ctx.rules.sendChangesRightAway || !ctx.freelancer?.id || !task?.id) return null;
    const daily = ctx.settings.lastDailyTasks;
    let number = null;
    if (Array.isArray(daily?.tasks) && daily.tasks.length && !daily.tasks.some((item) => item.id === task.id)) {
      number = Math.max(0, ...daily.tasks.map((item) => Number(item.index) || 0)) + 1;
      ctx.settings.lastDailyTasks = { ...daily, tasks: [...daily.tasks, { id: task.id, index: number, title: task.title }] };
    }
    const composed = changeForExpert({
      project: ctx.project,
      freelancer: ctx.freelancer,
      round,
      max: maxForTexts(ctx.rules.maxRevisionRounds),
      words,
      about: about?.title || null,
      rework: kind === "REWORK",
      extra: kind === "EXTRA",
      number,
      brain: ctx.brain,
      language: languageFor(ctx, SENDER_ROLE.FREELANCER),
    });
    return sendMessage(ctx, { kind: OUTBOX_KIND.CHANGE_TASK, toRole: SENDER_ROLE.FREELANCER, toUserId: ctx.freelancer.id, composed, dedupeKey: `change:${task.id}` });
  };

  /** The work the client wants changed waits for the changed version (not asked for approval again). */
  const holdOriginal = async (ctx, about) => {
    if (about && about.status === TASK_STATUS.VERIFIED && about.waitingOn === WAITING_ON.CLIENT) {
      await updateTask(ctx, about, { waitingOn: WAITING_ON.FREELANCER }, "the client asked for a change; it waits for the changed version");
    }
  };

  // `kind`: "ROUND" (one of the included change rounds), "EXTRA" (approved by the PM past the
  // included rounds) or "REWORK" (work that missed the brief or earlier feedback: no round).
  // `about`: the task the change is about (null = the whole phase).
  const CHANGE_DUE_HOUR = 18;
  const addChangeTask = async (ctx, phase, { summary, content, messageId, round, kind = null, about = null }) => {
    const extra = round != null && hasChangeLimit(ctx.rules.maxRevisionRounds) && round > ctx.rules.maxRevisionRounds;
    const taskKind = kind === "REWORK" ? "REWORK" : extra ? "EXTRA" : "ROUND";
    // WS-B1: the client's exact words stay in the title (amounts, money words and secrets redacted).
    const title = changeTaskTitle({ summary, content, kind: taskKind });
    const fields = {
      title,
      description: safeQuote(content || summary || "", 1500) || null,
      isChangeRequest: true,
      // An extra round approved by the human PM and rework are stored without a round number.
      revisionRound: taskKind === "ROUND" ? round : null,
      sourceMessageId: messageId || null,
      status: TASK_STATUS.TODO,
      waitingOn: WAITING_ON.FREELANCER,
      order: 0,
      // A normal working deadline: the end of the next working day (6 pm India time), like the plan's tasks,
      // not "the same minute tomorrow" (which read as "by 10:20am today" in the next morning's list).
      dueDate: addWorkingDays(atIst(ctx.now, CHANGE_DUE_HOUR), 1),
    };
    const task = await planStore.addTask(ctx.aiProject.id, phase.id, fields);
    const row = task && task.id ? task : { id: null, aiProjectId: ctx.aiProject.id, phaseId: phase.id, ...fields };
    if (row.id) ctx.tasks.unshift(row);
    logChange(ctx, { entity: "task", id: row.id, title, created: true, why: taskKind === "REWORK" ? "client feedback: rework, no change round" : `client change request, round ${round}` });
    if (row.id) {
      rememberChange(ctx.settings, row, { of: about?.id || null, wholePhase: !about, kind: taskKind, messageId: messageId || null, at: ctx.now.toISOString() });
      await sendChangeToExpert(ctx, row, { round, words: content || summary, about, kind: taskKind });
    }
    return row;
  };

  /** The phase a client change belongs to and the task it is about (only a task of that phase). */
  const changeTarget = (ctx, tag) => {
    const linked = taskById(ctx, tag.linkedTaskId);
    let phase = linked ? phaseById(ctx, linked.phaseId) : null;
    if (!phase || phase.status === PHASE_STATUS.APPROVED) phase = currentPhase(ctx);
    const about = linked && phase && linked.phaseId === phase.id && linked.status !== TASK_STATUS.CANCELLED ? linked : null;
    return { linked, phase, about };
  };

  const handleChangeRequest = async (ctx, message, tag) => {
    const { linked, phase, about } = changeTarget(ctx, tag);
    if (!phase) {
      const held = await sendHolding(ctx, message, HOLD.UNKNOWN);
      return raiseEscalation(ctx, withHeld(unclearEscalation({ projectTitle: ctx.project.title, message, reason: "A change request, but no open phase." }), held));
    }
    if (linked) {
      await updateTask(ctx, linked, { rejectionCount: (linked.rejectionCount || 0) + 1 }, "client asked for changes");
      if (linked.rejectionCount >= ctx.rules.reworkRoundsBeforeAlert) {
        await raiseEscalation(ctx, qualityEscalation({ projectTitle: ctx.project.title, message, task: linked, reason: "rejected_twice" }));
      }
    }
    const rounds = phase.revisionRounds || 0;
    const maxRounds = ctx.rules.maxRevisionRounds;
    // Round 4: with "No limit" (0) every change goes to the expert; nothing is escalated for the count.
    const limited = hasChangeLimit(maxRounds);
    if (limited && rounds >= maxRounds) {
      const spec = fourthRevisionEscalation({ projectTitle: ctx.project.title, message, phase, summary: tag.summary, maxRounds });
      ctx.settings.pendingChangeRequests = {
        ...(ctx.settings.pendingChangeRequests || {}),
        [spec.dedupeKey]: { phaseId: phase.id, summary: tag.summary || null, content: String(message.content || "").slice(0, 1500), messageId: message.id },
      };
      // WS-B1: the client hears that a person checks the change past the included rounds.
      const held = await sendHolding(ctx, message, HOLD.OVER_LIMIT, { max: maxRounds });
      return raiseEscalation(ctx, withHeld(spec, held));
    }
    const round = rounds + 1;
    const patch = { revisionRounds: round };
    if (phase.status === PHASE_STATUS.AWAITING_APPROVAL) Object.assign(patch, { status: PHASE_STATUS.IN_PROGRESS, approvalRequestedAt: null });
    await updatePhase(ctx, phase, patch, limited ? `client change request (round ${round} of ${maxRounds})` : `client change request (change ${round}, no limit)`);
    await addChangeTask(ctx, phase, { summary: tag.summary, content: message.content, messageId: message.id, round, about });
    await holdOriginal(ctx, about);
    // WS-B1: the client is told right away; the daily update repeats it only when that did not go out.
    const confirm = await sendChangeConfirm(ctx, message, { round, words: message.content });
    if (!confirm || confirm.skipped) ctx.moved.push(ctx.t("fact.change_added", { round, max: maxForTexts(maxRounds) }));
  };

  /**
   * WS-B1: the work does not match the brief or earlier feedback → a rework task with the client's
   * words (no change round, never charged). The same feedback again (Rules reworkRoundsBeforeAlert
   * times) or that many rework rounds in the part → a person decides (Quality decision).
   */
  const handleQuality = async (ctx, message, tag) => {
    const { linked, phase, about } = changeTarget(ctx, tag);
    if (linked) await updateTask(ctx, linked, { rejectionCount: (linked.rejectionCount || 0) + 1 }, "client quality complaint");
    const limit = ctx.rules.reworkRoundsBeforeAlert;
    const same = phase ? countSameFeedback(ctx.settings, { phaseId: phase.id, taskId: about?.id || null, content: message.content, at: ctx.now.toISOString() }) : 0;
    const reworks = phase ? Number(ctx.settings.reworkRounds?.[phase.id]) || 0 : 0;
    if (!phase || same >= limit || reworks >= limit) {
      const held = await sendHolding(ctx, message, HOLD.UNKNOWN);
      const spec = qualityEscalation({ projectTitle: ctx.project.title, message, task: linked, reason: linked && linked.rejectionCount >= 2 ? "rejected_twice" : "complaint" });
      const why = !phase ? "" : same >= limit ? ` The client gave this feedback ${same} times.` : ` This part already had ${reworks} rework rounds.`;
      return raiseEscalation(ctx, withHeld({ ...spec, whatHappened: `${spec.whatHappened}${why}`, triedSoFar: "The AI did not add another rework task." }, held));
    }
    ctx.settings.reworkRounds = { ...(ctx.settings.reworkRounds || {}), [phase.id]: reworks + 1 };
    if (phase.status === PHASE_STATUS.AWAITING_APPROVAL) {
      await updatePhase(ctx, phase, { status: PHASE_STATUS.IN_PROGRESS, approvalRequestedAt: null }, "client feedback: rework (no change round)");
    }
    await addChangeTask(ctx, phase, { summary: tag.summary, content: message.content, messageId: message.id, round: null, kind: "REWORK", about });
    await holdOriginal(ctx, about);
    await sendChangeConfirm(ctx, message, { rework: true, words: message.content });
  };

  const PHASE_WORDS = { PENDING: "not started yet", IN_PROGRESS: "in progress", AWAITING_APPROVAL: "done and waiting for the client's approval", APPROVED: "approved by the client", AWAITING_PAYMENT: "starts soon" };
  const TASK_WORDS = {
    TODO: "not started yet",
    IN_PROGRESS: "in progress",
    CLAIMED_DONE: "reported done, being checked",
    VERIFIED: "checked, waiting for the client's review",
    APPROVED: "approved by the client",
    COMPLETED: "done and approved",
    BLOCKED: "on hold",
  };
  const WAITING_WORDS = { FREELANCER: "the expert", CLIENT: "the client", CATALANCE: "the Catalance team" };
  /** Plain facts the composer may answer from. Scope and status only: never money, dates or people changes. */
  const answerSources = (ctx) => {
    const facts = [];
    const deliverables = (ctx.project.featuresDeliverables || []).map((item) => String(item || "").trim()).filter(Boolean);
    if (deliverables.length) facts.push(`The agreed work includes: ${deliverables.slice(0, 15).join(", ")}.`);
    const phases = ctx.phases.map((phase) => `"${phase.name}" (${PHASE_WORDS[phase.status] || "in progress"})`);
    if (phases.length) facts.push(`The project has ${phases.length} phases in this order: ${phases.join(", ")}.`);
    const now = currentPhase(ctx);
    if (now) facts.push(`The current phase is "${now.name}".`);
    // Round 3: the same lateness the daily update uses, so "how is it going?" never hears "on track" while
    // a task is late (no dates: only that it is past its due date).
    const late = lateForClient(ctx);
    const lateIds = new Set(late.map((task) => task.id));
    if (late.length) {
      facts.push(`The work is behind the plan: ${late.length === 1 ? "1 task is" : `${late.length} tasks are`} past the due date and not done yet.`);
    }
    for (const task of ctx.tasks.filter((item) => item.status !== TASK_STATUS.CANCELLED).slice(0, 25)) {
      const waiting = task.status !== TASK_STATUS.COMPLETED && WAITING_WORDS[task.waitingOn] ? `, waiting on ${WAITING_WORDS[task.waitingOn]}` : "";
      facts.push(`Task "${task.title}": ${TASK_WORDS[task.status] || "in progress"}${waiting}${lateIds.has(task.id) ? ", late (past its due date)" : ""}.`);
    }
    // WS-B1: how Catalance works (true for every project), so "can I see it first?" gets an answer.
    facts.push("Before any part is final, the client is shown it here first to check it, and then approves it or asks for changes.");
    return facts;
  };

  // WS-B1: `parts` (the parts of the message that expect a reply) are answered in one reply; the parts
  // nobody could answer get the "let me check with the team" line and one decision. `decided`: a
  // person already has a decision about this message (money), so no second one is raised.
  const handleQuestion = async (ctx, message, tagRow, { parts = null, decided = false } = {}) => {
    if (ctx.silent) return; // a human has taken over: they answer
    const person = personFor(ctx, message.senderRole);
    const isClient = message.senderRole === SENDER_ROLE.CLIENT;
    const askParts = parts || askableParts(message.content);
    const answer = await compose(
      ctx,
      "answer",
      {
        project: ctx.project,
        person,
        question: parts?.length === 1 ? parts[0] : message.content,
        ...(askParts.length > 1 ? { parts: askParts } : {}),
        role: message.senderRole,
        // Picks the team's service notes. Kept out of `project` so the client label stays as it was.
        serviceKey: ctx.aiProject.serviceKey || null,
        context: {
          phases: ctx.phases.map((phase) => ({ name: phase.name, status: phase.status })),
          tasks: ctx.tasks.filter((task) => task.status !== TASK_STATUS.CANCELLED).map((task) => ({ title: task.title, status: task.status, waitingOn: task.waitingOn })),
          deliverables: ctx.project.featuresDeliverables || [],
          pmInstructions: (ctx.settings.pmInstructions || []).map((item) => item.instruction),
          role: message.senderRole,
          // composer.answer only answers from these plain facts (no money, no dates, no internal words).
          sources: answerSources(ctx),
          // Round 3: work is late (same rule as the daily update): the answer never says "on track".
          behind: workIsBehind(ctx),
        },
      },
      message.senderRole
    );
    // No answer (not in the sources, or Rules say the AI does not answer questions): a person replies.
    if (!answer) {
      if (decided) return null;
      const held = isClient ? await sendHolding(ctx, message, HOLD.UNKNOWN) : null;
      return raiseEscalation(
        ctx,
        withHeld(
          unclearEscalation({
            projectTitle: ctx.project.title,
            message,
            reason: "It is a question the AI cannot answer from the project details.",
            dedupeKey: `unclear:question:${message.id}`,
          }),
          held
        )
      );
    }
    const unanswered = Array.isArray(answer.trace?.unanswered) ? answer.trace.unanswered.filter(Boolean) : [];
    let composed = answer;
    let holdAfter = false;
    if (unanswered.length && isClient && !decided && ctx.rules.holdingReplies) {
      // A draft answer waits for a person: the "let me check" line then goes out on its own now.
      if (ctx.aiProject.clientMessageMode === MESSAGE_MODE.DRAFT) holdAfter = true;
      else composed = { ...answer, body: `${answer.body}\n\n${holdingLine(HOLD.UNKNOWN, { rules: ctx.rules, brain: ctx.brain, language: answer.language || languageFor(ctx, SENDER_ROLE.CLIENT) }).text}` };
    }
    const result = await sendMessage(ctx, {
      kind: OUTBOX_KIND.ANSWER,
      toRole: message.senderRole,
      toUserId: person?.id || message.senderId,
      composed,
      dedupeKey: `answer:${message.id}`,
    });
    if (!result?.skipped && tagRow?.id) {
      await prisma.aiPmMessageTag.update({ where: { id: tagRow.id }, data: { answeredAt: ctx.now } });
    }
    const held = holdAfter ? await sendHolding(ctx, message, HOLD.UNKNOWN) : null;
    if (unanswered.length && !decided) {
      const told = composed !== answer || Boolean(held && !held.skipped);
      await raiseEscalation(ctx, {
        ...unclearEscalation({
          projectTitle: ctx.project.title,
          message,
          reason: `The AI answered the rest, but could not answer: ${unanswered.map((part) => `"${safeQuote(part, 160)}"`).join("; ")}.`,
          dedupeKey: `unclear:question:${message.id}`,
        }),
        triedSoFar: told ? "Answered the other parts and told the client the team will check this one." : "Answered the other parts.",
      });
    }
    return null;
  };

  const handleBlocker = async (ctx, message, tag) => {
    const linked = taskById(ctx, tag.linkedTaskId);
    // WS-B2: waiting for the client → the client is asked directly with a date; a person only if it does not come.
    if (await clientInputs.onExpertWaiting(ctx, { task: linked, text: message.content, tag, message })) return;
    if (linked && OPEN_TASK_STATUSES.includes(linked.status)) {
      await updateTask(
        ctx,
        linked,
        { status: TASK_STATUS.BLOCKED, waitingOn: WAITING_ON.CATALANCE, lastStatusNote: String(tag.summary || message.content || "").slice(0, 1000) },
        "blocker reported"
      );
    }
    await raiseEscalation(ctx, blockerEscalation({ projectTitle: ctx.project.title, message, task: linked }));
  };

  const validateTag = (ctx, raw, message) => {
    const type = Object.values(TAG_TYPE).includes(raw?.type) ? raw.type : TAG_TYPE.OTHER;
    const linkedTaskId = raw?.linkedTaskId && taskById(ctx, raw.linkedTaskId) ? raw.linkedTaskId : null;
    const confidence = Number.isFinite(Number(raw?.confidence)) ? Math.max(0, Math.min(1, Number(raw.confidence))) : null;
    return {
      messageId: message.id,
      type,
      linkedTaskId,
      // Summaries may come from the LLM or quote the person: never keep amounts, money words or secrets
      // (they become task titles for the expert and are shown on the dashboard).
      summary: raw?.summary ? safeQuote(raw.summary, 500) : null,
      confidence,
      needsAnswer: type === TAG_TYPE.QUESTION ? raw?.needsAnswer !== false : Boolean(raw?.needsAnswer) && type !== TAG_TYPE.MONEY,
      // Tri-state: true / false, or null = "might be outside the proposal, nobody judged it" (the reader
      // returns null for scope candidates when no LLM is available). Unknown scope is never acted on.
      isOutsideScope: raw?.isOutsideScope === true ? true : raw?.isOutsideScope === null && type === TAG_TYPE.CHANGE_REQUEST ? null : false,
      // WS-B1 contract for WS-B2: the expert waits on the client (chat-reader waitingOnClientOf).
      ...(raw?.waitingOnClient === true ? { waitingOnClient: true, waitingFor: raw.waitingFor ? safeQuote(raw.waitingFor, 80) : null } : {}),
      // Round 8 (P1): the reader's AI read it as an attempt to pay or talk outside Catalance (the backup of policy-breach.js).
      ...(raw?.policyBreach && typeof raw.policyBreach === "object" ? { policyBreach: { how: "reader", confidence: Number(raw.policyBreach.confidence) || null } } : {}),
    };
  };

  /**
   * WS-B1: money (payment, price, discount, invoice) → holding reply hold.money and a Money decision;
   * a refund or cancel ask → hold.refund and a Refund request decision. Other questions in the same
   * message are still answered (never the money part).
   */
  const handleMoney = async (ctx, message) => {
    const isClient = message.senderRole === SENDER_ROLE.CLIENT;
    const refund = isClient && isRefundRequest(message.content);
    // Round 5 (P5): what the payment plan can answer is answered; a price for new work is quoted (extras on).
    if (isClient && !refund && !ctx.silent && (moneyAnswers.enabled(ctx) || extras.enabled(ctx))) {
      const handled = await answerMoney(ctx, message);
      if (handled) return handled.row || null;
    }
    const held = isClient ? await sendHolding(ctx, message, refund ? HOLD.REFUND : HOLD.MONEY) : null;
    const spec = refund
      ? refundEscalation({ projectTitle: ctx.project.title, message, held: Boolean(held && !held.skipped) })
      : withHeld(moneyEscalation({ projectTitle: ctx.project.title, message }), held);
    const row = await raiseEscalation(ctx, spec);
    if (isClient && !refund && ctx.rules.answerQuestions !== false) {
      const all = splitMessageParts(message.content);
      const others = all.filter((part) => !isMoneyMessage(part) && askableParts(part).length);
      if (others.length && others.length < all.length) await handleQuestion(ctx, message, null, { parts: others, decided: true });
    }
    return row;
  };

  /**
   * Round 5 (P5): a client's money message, part by part (money-answers.js). Status, next payment, amount, link
   * and invoice parts get one fixed answer from the payment plan (Rules "The AI answers payment questions"); a
   * price for new work is quoted from the price table (Rules "The AI prices extra work"). Everything else (a
   * discount, cancelling, other money talk, new work no price row fits) goes to a person as before: a holding
   * reply and a decision, gated by Rules → Who handles each event (no row fits: always a manager). → null when
   * the AI did nothing (handleMoney then works exactly as before), else { row }.
   */
  const answerMoney = async (ctx, message) => {
    const parts = moneyPartsOf(message.content);
    const moneyParts = parts.filter((part) => part.intent);
    if (!moneyParts.length) return null;
    const leftovers = [];
    let quoted = false;
    let quotedWhole = false; // the price went out for the whole message ("Can you also add a logo? What is the price?")
    for (const part of moneyParts.filter((item) => item.intent === MONEY_INTENT.EXTRA_PRICE)) {
      if (quotedWhole) break;
      const quote = extras.enabled(ctx) ? await extras.tryQuote(ctx, message, { text: part.part, wholeText: message.content }) : null;
      if (quote?.quoted) {
        quoted = true;
        quotedWhole = Boolean(quote.usedWhole);
        continue;
      }
      // No row fits new work the client asked for (or the row has no price for that version): a manager joins. A bare
      // price question ("how much is it?") that fits no row, or work the plan may already include, is handled like
      // any other money question (Who handles each event).
      const noRow = Boolean(quote) && (["no_premium", "no_price"].includes(quote.reason) || (quote.reason === "no_row" && (part.newWork || asksForNewWork(message.content))));
      leftovers.push({ ...part, noRow, maybeInPlan: quote?.reason === "maybe_in_plan" });
    }
    const answerable = moneyAnswers.enabled(ctx) ? moneyParts.filter((part) => ANSWERABLE_INTENTS.has(part.intent)) : [];
    leftovers.push(...moneyParts.filter((part) => part.intent !== MONEY_INTENT.EXTRA_PRICE && !answerable.includes(part)));
    const answered = answerable.length ? await moneyAnswers.answer(ctx, message, answerable) : null;
    if (answerable.length && !answered?.sent) leftovers.push(...answerable); // the plan could not answer: a person does
    // New work no price row fits: a manager joins (decision 1), even when nothing else was answered.
    const anyNoRow = leftovers.some((part) => part.noRow);
    const anyMaybeInPlan = leftovers.some((part) => part.maybeInPlan);
    if (!quoted && !answered?.sent && !anyNoRow && !anyMaybeInPlan) return null;
    let row = null;
    if (leftovers.length || answered?.claimedPaid) {
      const allNoRow = anyNoRow && leftovers.every((part) => part.noRow);
      const held = await sendHolding(ctx, message, allNoRow ? HOLD.NEW_REQUEST : HOLD.MONEY);
      const done = [answered?.sent ? "answered the payment status from the plan" : "", quoted ? "sent a price for the new work from the price table" : ""].filter(Boolean).join(" and ");
      const base = allNoRow ? scopeEscalation({ projectTitle: ctx.project.title, message }) : moneyEscalation({ projectTitle: ctx.project.title, message });
      const spec = withHeld(base, held);
      const notes = [
        anyNoRow ? "No row of the price table fits the new work the client asked for. Please reply with a price yourself, or add a fitting row in WhatsApp Sales Bot, Price table." : "",
        anyMaybeInPlan ? "The price table has a row for this work, but the approved plan may already include it, so the AI sent no price. Please check the plan and reply." : "",
        answered?.claimedPaid ? "The client says they paid, but the payment plan still shows the payment open: please check it." : "",
      ].filter(Boolean);
      row = await raiseEscalation(ctx, {
        ...spec,
        ...(anyNoRow ? { handling: HANDLING.MANAGER } : {}),
        ...(done ? { triedSoFar: `${spec.triedSoFar || ""} The AI ${done}; the rest is for a person.`.trim() } : {}),
        ...(notes.length ? { decisionNeeded: `${notes.join(" ")} ${spec.decisionNeeded || ""}`.trim() } : {}),
      });
    }
    if (ctx.rules.answerQuestions !== false && !quotedWhole) {
      const others = parts.filter((part) => !part.intent && askableParts(part.part).length).map((part) => part.part);
      if (others.length) await handleQuestion(ctx, message, null, { parts: others, decided: true });
    }
    return { row };
  };

  /** Round 5 (P5): a client message the reader did not tag MONEY that the payment plan or the price table can answer. */
  const readsAsMoney = (ctx, message, tag) => {
    if (message.senderRole !== SENDER_ROLE.CLIENT || ctx.silent) return false;
    const plainQuestion = [TAG_TYPE.QUESTION, TAG_TYPE.OTHER].includes(tag.type);
    const unsureChange = tag.type === TAG_TYPE.CHANGE_REQUEST && tag.isOutsideScope === null;
    if (!plainQuestion && !unsureChange) return false;
    const parts = moneyPartsOf(message.content);
    const priceAsk = extras.enabled(ctx) && parts.some((part) => part.intent === MONEY_INTENT.EXTRA_PRICE);
    const planAnswer = plainQuestion && moneyAnswers.enabled(ctx) && parts.some((part) => ANSWERABLE_INTENTS.has(part.intent));
    return priceAsk || planAnswer;
  };

  /** An approval tag that names other work waiting for the client (not the steps the client just sent). */
  const namesReadyWork = (ctx, tag, receivedInputs) => {
    if (tag.type !== TAG_TYPE.APPROVAL) return false;
    const linked = taskById(ctx, tag.linkedTaskId);
    if (!linked || receivedInputs.some((entry) => entry.taskId === linked.id)) return false;
    const phase = phaseById(ctx, linked.phaseId);
    return phase?.status === PHASE_STATUS.AWAITING_APPROVAL || [TASK_STATUS.VERIFIED, TASK_STATUS.APPROVED].includes(linked.status);
  };

  const handleMessage = async (ctx, message, tag, tagRow) => {
    const role = message.senderRole;
    const at = new Date(message.createdAt).toISOString();
    if (role === SENDER_ROLE.FREELANCER) ctx.settings.freelancerLastMessageAt = at;
    if (role === SENDER_ROLE.CLIENT) ctx.settings.clientLastMessageAt = at;
    if (role !== SENDER_ROLE.CLIENT && role !== SENDER_ROLE.FREELANCER) return; // Catalance staff: record only
    const receivedInputs = role === SENDER_ROLE.CLIENT ? (await clientInputs.onClientMessage(ctx, message)) || [] : []; // WS-B2: files the client sent

    // Round 8 (P1, senior's 4.3): "pay me directly on UPI", "no need to go through Catalance", "my number is": a
    // policy breach, before the request for a person and the money path (policy-breach.js). The writer is warned
    // in the project chat and the manager gets a decision. Nothing else of the message is acted on, except an
    // expert's status reply or a client's approval in the same message.
    const breach = policyBreaches.detect(ctx, message, tag);
    if (breach) {
      const handled = await policyBreaches.handle(ctx, message, breach);
      const keepsWork = (role === SENDER_ROLE.FREELANCER && tag.type === TAG_TYPE.STATUS_REPLY) || (role === SENDER_ROLE.CLIENT && tag.type === TAG_TYPE.APPROVAL);
      if (!keepsWork) return handled?.row || null;
    }

    // Round 5 (P2): "talk to a person", "call me", "manager se baat": a fixed reply and a decision for the
    // manager of the project's service (person-request.js). A message that is only the request stops here.
    const person = breach ? null : await personRequests.handle(ctx, message, tag);
    if (person?.stop) return person.row || null;

    // Round 5 (P5): the client's YES to a price for extra work, or the smaller / bigger version of it (extras.js).
    if (role === SENDER_ROLE.CLIENT) {
      const extra = await extras.onClientReply(ctx, message);
      if (extra?.stop) return null;
    }

    // WS-B1: the client always gets a short holding reply while a person decides (money, refunds,
    // something new, messages the AI cannot place); the AI itself still answers none of it.
    // Round 5 (P5): a payment question the reader took for a plain question (Hindi script, "kisht") is money too, so
    // the payment plan answers it; so is a price question for new work ("how much extra to add a logo?") when Rules
    // "The AI prices extra work" is on, also when the reader was not sure it is new work.
    if (!breach && (tag.type === TAG_TYPE.MONEY || readsAsMoney(ctx, message, tag))) return handleMoney(ctx, message);

    // The client said they sent what was asked (the expert is told, the client is thanked). The reader often
    // calls "I have sent everything" an approval: it approves nothing, unless it names work that is ready.
    if (receivedInputs.length && [TAG_TYPE.APPROVAL, TAG_TYPE.OTHER, TAG_TYPE.STATUS_REPLY].includes(tag.type) && !namesReadyWork(ctx, tag, receivedInputs)) return null;
    // Round 5 (P1): a fixed rule, whatever the reader or the AI says: "I have sent everything" (a message that
    // says it sent something, or a file) is never an approval unless the client's own words approve
    // ("Sent, looks good, approved" still approves). Also when nothing was asked for and when the AI linked it to ready work.
    if (role === SENDER_ROLE.CLIENT && tag.type === TAG_TYPE.APPROVAL && saysSent(message) && !isApprovalText(message.content)) {
      logChange(ctx, { entity: "message", id: message.id, note: "says something was sent: not read as an approval" });
      return null;
    }

    const lowConfidence = tag.confidence !== null && tag.confidence < ctx.rules.confidence;
    if (lowConfidence && ![TAG_TYPE.OTHER, TAG_TYPE.STATUS_REPLY].includes(tag.type)) {
      const held = role === SENDER_ROLE.CLIENT ? await sendHolding(ctx, message, HOLD.UNKNOWN) : null;
      return raiseEscalation(
        ctx,
        withHeld(unclearEscalation({ projectTitle: ctx.project.title, message, reason: `The AI is not sure what this means (it looked like ${tag.type}).` }), held)
      );
    }
    // WS-B1: a client message the AI could not place that asks for something (it used to be dropped).
    if (lowConfidence && tag.type === TAG_TYPE.OTHER && role === SENDER_ROLE.CLIENT && looksLikeRequest(message.content)) {
      const held = await sendHolding(ctx, message, HOLD.UNKNOWN);
      return raiseEscalation(
        ctx,
        withHeld(unclearEscalation({ projectTitle: ctx.project.title, message, reason: "The AI could not tell what the client wants.", dedupeKey: `unclear:other:${message.id}` }), held)
      );
    }

    if (tag.type === TAG_TYPE.SCOPE_CHANGE || (tag.isOutsideScope && role === SENDER_ROLE.CLIENT)) {
      // Round 5 (P5): Rules "The AI prices extra work" on: a price from the price table, else a manager joins.
      if (role === SENDER_ROLE.CLIENT && extras.enabled(ctx) && !ctx.silent) {
        const quote = await extras.tryQuote(ctx, message, { text: message.content, outsidePlan: tag.type === TAG_TYPE.SCOPE_CHANGE || tag.isOutsideScope === true });
        if (quote?.quoted) return null;
        const heldNoRow = await sendHolding(ctx, message, HOLD.NEW_REQUEST);
        const spec = withHeld(scopeEscalation({ projectTitle: ctx.project.title, message, summary: tag.summary }), heldNoRow);
        return raiseEscalation(ctx, {
          ...spec,
          handling: HANDLING.MANAGER, // the AI cannot price it: a manager joins
          decisionNeeded: `No row of the price table fits this request${quote?.reason === "no_premium" ? " in the bigger version the client asked for (the row has no Premium price)" : ""}. ${spec.decisionNeeded}`,
        });
      }
      const held = role === SENDER_ROLE.CLIENT ? await sendHolding(ctx, message, HOLD.NEW_REQUEST) : null;
      return raiseEscalation(ctx, withHeld(scopeEscalation({ projectTitle: ctx.project.title, message, summary: tag.summary }), held));
    }
    // A request for something new ("also add a blog section") that nobody could check against the
    // proposal: the human PM decides; no task, no revision round.
    if (tag.type === TAG_TYPE.CHANGE_REQUEST && tag.isOutsideScope === null && role === SENDER_ROLE.CLIENT) {
      const held = await sendHolding(ctx, message, HOLD.MAYBE_NEW);
      return raiseEscalation(ctx, withHeld(scopeEscalation({ projectTitle: ctx.project.title, message, summary: tag.summary, unsure: true }), held));
    }

    switch (tag.type) {
      case TAG_TYPE.STATUS_REPLY:
        if (role === SENDER_ROLE.FREELANCER) await handleStatusReply(ctx, message);
        return null;
      case TAG_TYPE.APPROVAL:
        if (role === SENDER_ROLE.CLIENT) await handleApproval(ctx, message, tag);
        return null;
      case TAG_TYPE.CHANGE_REQUEST:
        if (role === SENDER_ROLE.CLIENT) await handleChangeRequest(ctx, message, tag);
        return null;
      case TAG_TYPE.QUALITY:
        if (role === SENDER_ROLE.CLIENT) await handleQuality(ctx, message, tag);
        return null;
      case TAG_TYPE.QUESTION:
        await handleQuestion(ctx, message, tagRow);
        return null;
      case TAG_TYPE.BLOCKER:
        await handleBlocker(ctx, message, tag);
        return null;
      default:
        return null;
    }
  };

  /** Steps 1–4: read new chat since the cursor, tag and record it, act on each message in order. */
  const processInbox = async (ctx) => {
    const since = ctx.cursor || ctx.aiProject.startDate || ctx.aiProject.createdAt || null;
    const messages = (await chatReader.loadNewMessages(ctx.aiProject, { since })) || [];
    ctx.run.read.since = since ? new Date(since).toISOString() : null;
    ctx.run.read.newMessages = messages.length;
    if (!messages.length) return;
    // Before acting, so an answer in this run already uses the language the person just wrote in.
    rememberLanguages(ctx, messages);

    const refs = messages.map((message) => message.id);
    const already = await prisma.aiPmMessageTag.findMany({
      where: { aiProjectId: ctx.aiProject.id, messageRef: { in: refs } },
      select: { messageRef: true },
    });
    const done = new Set((already || []).map((row) => row.messageRef));
    const fresh = messages.filter((message) => !done.has(message.id));

    let rawTags = [];
    if (fresh.length) {
      const openTasks = ctx.tasks
        .filter((task) => ![TASK_STATUS.COMPLETED, TASK_STATUS.CANCELLED].includes(task.status))
        .map((task) => ({ id: task.id, title: task.title, status: task.status, phaseId: task.phaseId }));
      try {
        rawTags =
          (await chatReader.tagMessages(ctx.aiProject, fresh, {
            openTasks,
            phases: ctx.phases.map((phase) => ({ id: phase.id, name: phase.name, status: phase.status })),
            proposalScope: {
              title: ctx.project.title,
              description: ctx.project.description,
              featuresDeliverables: ctx.project.featuresDeliverables,
              proposal: ctx.project.proposalJson,
            },
          })) || [];
      } catch (error) {
        logger.warn?.("[AI PM] tagging failed:", error?.message || error);
        rawTags = [];
      }
    }
    const tagsById = new Map(rawTags.filter(Boolean).map((tag) => [tag.messageId, tag]));
    ctx.run.read.messages = [];

    for (const message of messages) {
      if (!done.has(message.id)) {
        const tag = validateTag(ctx, tagsById.get(message.id), message);
        ctx.run.read.messages.push({ id: message.id, senderRole: message.senderRole, type: tag.type, linkedTaskId: tag.linkedTaskId, at: new Date(message.createdAt).toISOString() });
        let tagRow = null;
        try {
          tagRow = await prisma.aiPmMessageTag.create({
            data: {
              aiProjectId: ctx.aiProject.id,
              channel: message.channel || "CHAT",
              messageRef: message.id,
              senderId: message.senderId || null,
              senderRole: message.senderRole,
              type: tag.type,
              linkedTaskId: tag.linkedTaskId,
              summary: tag.summary || safeQuote(message.content, 300),
              confidence: tag.confidence,
              needsAnswer: tag.needsAnswer && [SENDER_ROLE.CLIENT, SENDER_ROLE.FREELANCER].includes(message.senderRole),
              messageAt: new Date(message.createdAt),
            },
          });
        } catch (error) {
          if (!isP2002(error)) throw error;
          tagRow = null; // processed by a concurrent run
        }
        if (tagRow) {
          try {
            await handleMessage(ctx, message, tag, tagRow);
          } catch (error) {
            logger.error?.("[AI PM] could not handle message:", error?.message || error);
            logChange(ctx, { entity: "message", id: message.id, error: String(error?.message || error) });
            await raiseEscalation(
              ctx,
              unclearEscalation({
                projectTitle: ctx.project.title,
                message,
                reason: "The AI hit an error while handling this message.",
                dedupeKey: `error:${message.id}`,
              })
            ).catch(() => null);
          }
        }
      }
      const at = new Date(message.createdAt);
      if (!ctx.cursor || at > ctx.cursor) ctx.cursor = at;
    }
  };

  // ---------------- planning ----------------
  /**
   * Step 5: change requests, carried over, past due, next SOP step. At most Rules maxDailyTasks (5).
   * Round 3: only the tasks the expert leads (a client's task is asked from the client by client-inputs.js,
   * a project manager's task is sent to nobody).
   */
  const planToday = (ctx) => {
    const max = ctx.rules.maxDailyTasks;
    const dayStart = atIst(ctx.now, 0);
    const workable = (task) =>
      [TASK_STATUS.TODO, TASK_STATUS.IN_PROGRESS, TASK_STATUS.CLAIMED_DONE].includes(task.status) && forExpert(ctx, task) && !paymentPoints.isHeldTask(ctx, task);
    const activePhaseIds = new Set(
      ctx.phases.filter((phase) => [PHASE_STATUS.IN_PROGRESS, PHASE_STATUS.AWAITING_APPROVAL].includes(phase.status)).map((phase) => phase.id)
    );
    const yesterday = new Set((ctx.settings.lastDailyTasks?.tasks || []).map((item) => item.id));
    const picked = [];
    const add = (task, reason) => {
      if (picked.length >= max || picked.some((item) => item.task.id === task.id)) return;
      picked.push({ task, reason });
    };
    const notApprovedPhase = (task) => phaseById(ctx, task.phaseId)?.status !== PHASE_STATUS.APPROVED || task.isChangeRequest;

    ctx.tasks
      .filter((task) => task.isChangeRequest && workable(task))
      .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0))
      .forEach((task) => add(task, "change_request"));
    ctx.tasks.filter((task) => yesterday.has(task.id) && workable(task) && notApprovedPhase(task)).forEach((task) => add(task, "carried_over"));
    ctx.tasks
      .filter((task) => workable(task) && task.dueDate && new Date(task.dueDate) < dayStart && notApprovedPhase(task))
      .forEach((task) => add(task, "past_due"));
    ctx.tasks.filter((task) => workable(task) && activePhaseIds.has(task.phaseId)).forEach((task) => add(task, "next_step"));
    return picked;
  };

  const sendDailyTasks = async (ctx, picked, { dedupeKey = null } = {}) => {
    const dateKey = istDateKey(ctx.now);
    const yesterday = new Set((ctx.settings.lastDailyTasks?.tasks || []).map((item) => item.id));
    const list = picked.map(({ task, reason }, i) => ({
      id: task.id,
      index: i + 1,
      title: task.title,
      description: task.description || null,
      doneDefinition: task.doneDefinition || null,
      carriedOver: yesterday.has(task.id),
      isChangeRequest: Boolean(task.isChangeRequest),
      needsLink: task.status === TASK_STATUS.CLAIMED_DONE,
      dueDate: task.dueDate || null, // WS-B2: shown as "by Thursday" when Rules show due dates
      // Plain words the composer may show next to the task (never a deadline). Catalog texts
      // (AI PM Control → Messages), the built-in English ones without training.
      reason: task.status === TASK_STATUS.CLAIMED_DONE
        ? ctx.t("task.reason.link")
        : task.isChangeRequest
          ? ctx.t("task.reason.change")
          : yesterday.has(task.id)
            ? ctx.t("task.reason.carried")
            : reason === "past_due"
              ? ctx.t("task.reason.behind")
              : null,
      planReason: reason,
    }));
    const composed = await compose(
      ctx,
      "dailyTasks",
      {
        project: ctx.project,
        freelancer: ctx.freelancer,
        tasks: list.map(({ planReason: _planReason, ...item }) => item),
        now: ctx.now, // WS-B2: due dates in plain words, and what the client still has to send
        waiting: clientInputs.waitingForExpert(ctx),
      },
      SENDER_ROLE.FREELANCER
    );
    const result = await sendMessage(ctx, {
      kind: OUTBOX_KIND.DAILY_TASKS,
      toRole: SENDER_ROLE.FREELANCER,
      toUserId: ctx.freelancer?.id,
      composed,
      dedupeKey: dedupeKey || `daily:${dateKey}`,
    });
    if (result?.skipped) return result;
    for (const { task } of picked) {
      const data = { lastAssignedAt: ctx.now };
      if (yesterday.has(task.id)) data.carriedOverCount = (task.carriedOverCount || 0) + 1;
      if (task.status === TASK_STATUS.TODO) data.status = TASK_STATUS.IN_PROGRESS;
      await updateTask(ctx, task, data, "sent in today's tasks");
    }
    ctx.settings.lastDailyTasks = {
      dateKey,
      sentAt: ctx.now.toISOString(),
      outboxId: result?.outbox?.id || result?.id || null,
      tasks: list.map((item) => ({ id: item.id, index: item.index, title: item.title })),
      remindedAt: null,
    };
    ctx.run.read.todayTasks = ctx.settings.lastDailyTasks.tasks;
    return result;
  };

  /**
   * Work behind the plan, for what the client is told: the expert has not answered the tasks since an
   * earlier day, any open task is past its due date (even by a day, in a part not approved yet; not the
   * project manager's taskLateDays alert threshold), or a part will miss its date at the current pace.
   */
  const lateForClient = (ctx) => {
    try {
      return pastDueTasks({ phases: ctx.phases, tasks: ctx.tasks, now: ctx.now });
    } catch {
      return [];
    }
  };
  const workIsBehind = (ctx) => {
    const since = ctx.settings?.expertSilentSince;
    if (since && istDateKey(since) < istDateKey(ctx.now)) return true;
    if (lateForClient(ctx).length) return true;
    try {
      const late = lateWorkSignals({ aiProject: ctx.aiProject, phases: ctx.phases, tasks: ctx.tasks, now: ctx.now, rules: ctx.rules });
      return late.tasks.length > 0 || late.phases.length > 0;
    } catch {
      return false;
    }
  };

  // ---------------- round 5 (P1): "ready" facts from the state at send time ----------------
  /** Every "ready for your review" / "finished" fact these tasks can have (by the client's name and by the title). */
  const readyFactsOf = (ctx, tasks = ctx.tasks, keys = ["fact.task_ready", "fact.task_finished"]) => {
    const facts = [];
    for (const task of tasks) {
      for (const name of new Set([clientInputs.nameOf(ctx, task), task.title].filter(Boolean))) {
        for (const key of keys) facts.push(ctx.t(key, { task: name }));
      }
    }
    return facts;
  };
  /** Checked work that still waits for the client now: not done since, not changed back, no open change on it. */
  const isReadyNow = (ctx, task) =>
    [TASK_STATUS.VERIFIED, TASK_STATUS.APPROVED].includes(task.status) && !changeHoldsTask(ctx, task) && !changeHoldsPhase(ctx, phaseById(ctx, task.phaseId));
  /** The day's facts without a "ready" line for work that is not ready any more (a change request came after it). */
  const currentFacts = (ctx) => {
    const factText = (fact) => String(typeof fact === "string" ? fact : fact?.text || fact?.summary || "").trim();
    const fresh = new Set(readyFactsOf(ctx, ctx.tasks.filter((task) => isReadyNow(ctx, task))).map(factText));
    const stale = new Set(readyFactsOf(ctx, ctx.tasks.filter((task) => !isReadyNow(ctx, task))).map(factText).filter((fact) => !fresh.has(fact)));
    return ctx.moved.filter((fact) => !stale.has(factText(fact)));
  };

  /**
   * The client's work update for today, built from the current state → { composed, dedupeKey } or { skipped }.
   * Round 5 (P1): `inputsAsked` = the same morning message already asks for the files (then the update does not
   * say it again, and a day with nothing else to say needs no update).
   */
  const progressMessage = async (ctx, { inputsAsked = false } = {}) => {
    // WS-B2: what the client must send is said in plain words (waitingFor), and while anything waits for
    // the client or is on hold the update never says the work is going on as planned.
    const pending = pendingFromClient(ctx).filter((item) => item.type !== "input");
    const status = clientInputs.progressArgs(ctx);
    const moved = currentFacts(ctx).slice(0, 6);
    // Never "on track" while the expert has not answered since an earlier day or work is late: the AI
    // wording is told the work waits, and a day with no news says the team is checking the work.
    const behind = workIsBehind(ctx);
    if (!moved.length && !pending.length && (status.askedToday || inputsAsked)) {
      // The client was asked for the files this morning: that message says it all.
      ctx.run.messages.push({ at: stamp(), kind: OUTBOX_KIND.PROGRESS, toRole: SENDER_ROLE.CLIENT, toUserId: ctx.client?.id || null, skipped: "inputs_asked" });
      return { skipped: "inputs_asked" };
    }
    if (!moved.length && !pending.length && !status.blocked) {
      // Nothing moved and nothing waits for the client: Rules decide whether "work is going on" is sent.
      if (!ctx.rules.progressWhenNoNews) {
        ctx.run.messages.push({ at: stamp(), kind: OUTBOX_KIND.PROGRESS, toRole: SENDER_ROLE.CLIENT, toUserId: ctx.client?.id || null, skipped: "no_news" });
        return { skipped: "no_news" };
      }
      const inProgress = ctx.phases.find((phase) => phase.status === PHASE_STATUS.IN_PROGRESS);
      if (inProgress) moved.push(ctx.t(behind ? "fact.phase_checking" : "fact.phase_ongoing", { phase: inProgress.name }));
    }
    const composed = await compose(
      ctx,
      "progress",
      {
        project: ctx.project,
        client: ctx.client,
        moved,
        pendingFromClient: pending.map(({ name, link, whatToCheck, type }) => ({ name, link, whatToCheck, type })),
        waitingFor: inputsAsked ? [] : status.waitingFor,
        onHold: status.onHold,
        blocked: status.blocked || behind,
      },
      SENDER_ROLE.CLIENT
    );
    return { composed, dedupeKey: `progress:${istDateKey(ctx.now)}` };
  };

  const sendProgress = async (ctx, options = {}) => {
    const built = await progressMessage(ctx, options);
    if (built.skipped) return built;
    return sendMessage(ctx, { kind: OUTBOX_KIND.PROGRESS, toRole: SENDER_ROLE.CLIENT, toUserId: ctx.client?.id, composed: built.composed, dedupeKey: built.dedupeKey });
  };

  /** The outbox row written under this key for the project, or null (never throws). */
  const findOutboxByKey = async (ctx, dedupeKey) => {
    try {
      if (typeof prisma.aiPmOutbox?.findFirst !== "function") return null;
      return (await prisma.aiPmOutbox.findFirst({ where: { aiProjectId: ctx.aiProject.id, dedupeKey } })) || null;
    } catch {
      return null;
    }
  };

  /** Round 5 (P1): the morning run keeps the client's payment and files messages (sendMessage) until flushMorning. */
  const openMorning = (ctx) => {
    ctx.morning = { include: morningPartsOf(ctx.rules), parts: [], closed: false };
  };

  /**
   * Round 5 (P1): ONE client message for the morning: the payment part first (a fixed text, never reworded; a
   * WhatsApp template that must shorten the text keeps the pay link, messenger.js), then the files, then the
   * work update, each built from the state now. The kind is the first part's own (a payment or files kind is a
   * fixed text: it goes out even when client messages are drafts, and its money words pass the money check);
   * in draft mode the work update stays its own message, a draft for a person, as before. One part alone keeps
   * its own kind and key, exactly as before. Each kept part's `after` records its counters and dates.
   */
  const flushMorning = async (ctx, { progress = true } = {}) => {
    const morning = ctx.morning;
    if (!morning) return null;
    morning.closed = true;
    ctx.morning = null;
    const fixed = [...morning.parts.filter((item) => item.part === "PAYMENT"), ...morning.parts.filter((item) => item.part === "INPUTS")];
    const inputsAsked = fixed.some((item) => item.part === "INPUTS");
    const draftMode = ctx.aiProject.clientMessageMode === MESSAGE_MODE.DRAFT;
    const mergeProgress = progress && morning.include.has("PROGRESS") && (!fixed.length || !draftMode);
    const all = [...fixed];
    let alone = null;
    if (mergeProgress) {
      const built = await progressMessage(ctx, { inputsAsked });
      const composed = built.skipped ? null : normalizeComposed(built.composed);
      // The work update may be worded by the AI: it never rides on the money check of a fixed payment text.
      // One the plain check refuses goes on its own (then stopped and reported as usual).
      if (composed?.body && fixed.length && !checkOutgoing(`${composed.subject || ""}\n${composed.body}`, { role: SENDER_ROLE.CLIENT }).ok) alone = { composed, dedupeKey: built.dedupeKey };
      else if (!built.skipped) all.push({ part: "PROGRESS", kind: OUTBOX_KIND.PROGRESS, composed, dedupeKey: built.dedupeKey, after: null });
    }
    let parts = all.filter((item) => item.composed?.body);
    // A second run of the day: the work update already went out inside today's one morning message.
    if (parts.some((item) => item.part === "PROGRESS") && (await findOutboxByKey(ctx, `morning:${istDateKey(ctx.now)}`))) {
      parts = parts.filter((item) => item.part !== "PROGRESS");
      ctx.run.messages.push({ at: stamp(), kind: OUTBOX_KIND.PROGRESS, toRole: SENDER_ROLE.CLIENT, toUserId: ctx.client?.id || null, skipped: "sent_this_morning" });
    }
    if (parts.length > 1) {
      // A part already sent today under its own key (a second run of the day) is not sent again inside the merged one.
      const fresh = [];
      for (const item of parts) {
        const existing = item.dedupeKey ? await findOutboxByKey(ctx, item.dedupeKey) : null;
        if (!existing) fresh.push(item);
        else if (typeof item.after === "function") await item.after({ outbox: existing, duplicate: true }, { dedupeKey: item.dedupeKey });
      }
      parts = fresh;
    }
    let result = null;
    if (parts.length === 1) {
      const [only] = parts;
      result = await deliver(ctx, { kind: only.kind, toRole: SENDER_ROLE.CLIENT, toUserId: ctx.client?.id, composed: only.composed, dedupeKey: only.dedupeKey });
      if (typeof only.after === "function") await only.after(result || {}, { dedupeKey: only.dedupeKey });
    } else if (parts.length > 1) {
      const dedupeKey = `morning:${istDateKey(ctx.now)}`;
      result = await deliver(ctx, {
        kind: parts[0].kind,
        toRole: SENDER_ROLE.CLIENT,
        toUserId: ctx.client?.id,
        composed: { subject: parts[0].composed.subject || null, body: parts.map((item) => String(item.composed.body).trim()).join("\n\n"), language: parts.find((item) => item.composed.language)?.composed.language },
        dedupeKey,
      });
      const logged = ctx.run.messages[ctx.run.messages.length - 1];
      if (logged && logged.dedupeKey === dedupeKey) logged.parts = parts.map((item) => ({ part: item.part, kind: item.kind, dedupeKey: item.dedupeKey }));
      for (const item of parts) if (typeof item.after === "function") await item.after(result || {}, { dedupeKey });
    }
    // A part with no text (the composer failed) is logged as not sent, like a single message would be.
    for (const item of all) {
      if (item.composed?.body) continue;
      ctx.run.messages.push({ at: stamp(), kind: item.kind, toRole: SENDER_ROLE.CLIENT, toUserId: ctx.client?.id || null, dedupeKey: item.dedupeKey, skipped: "empty" });
      if (typeof item.after === "function") await item.after({ skipped: "empty" }, { dedupeKey: item.dedupeKey });
    }
    // The work update on its own: not merged (Rules), or a draft for a person while the fixed parts go out now.
    if (progress && !mergeProgress) await sendProgress(ctx, { inputsAsked });
    if (alone) await deliver(ctx, { kind: OUTBOX_KIND.PROGRESS, toRole: SENDER_ROLE.CLIENT, toUserId: ctx.client?.id, composed: alone.composed, dedupeKey: alone.dedupeKey });
    return result;
  };

  const runStateEscalations = async (ctx) => {
    // WS-E: no expert yet (paid before the hire): no expert or late-work checks, only the no-expert offer.
    if (isWaitingForExpert(ctx.aiProject)) return expertFlow.checkWaitingForExpert(ctx);
    const specs = evaluateEscalations({
      aiProject: ctx.aiProject,
      project: ctx.project,
      phases: ctx.phases,
      tasks: paymentPoints.tasksForEscalations(ctx), // not the tasks of a part that waits for the client's payment
      settings: ctx.settings,
      now: ctx.now,
      rules: ctx.rules, // thresholds from AI PM Control → Rules
    });
    for (const spec of specs) {
      // Round 5 (P1): with one approval per part a single checked task is never put to the client, so the
      // client cannot be "silent" on it (the part's own approval request has its rule).
      if (perPhase(ctx) && String(spec.dedupeKey || "").startsWith("client-silent:task:")) continue;
      await raiseEscalation(ctx, spec);
    }
    // WS-C: one late work decision per project, the silent expert ladder, decisions that close themselves.
    await decisions.checkTiming(ctx);
  };

  const checkOverdueAnswers = async (ctx) => {
    const rows = await prisma.aiPmMessageTag.findMany({ where: { aiProjectId: ctx.aiProject.id, needsAnswer: true, answeredAt: null } });
    const hours = ctx.rules.answerSlaWorkingHours;
    for (const tag of rows || []) {
      if (![SENDER_ROLE.CLIENT, SENDER_ROLE.FREELANCER].includes(tag.senderRole)) continue;
      if (workingHoursBetween(tag.messageAt, ctx.now, workHoursOf(ctx.rules)) >= hours) {
        await raiseEscalation(ctx, overdueAnswerEscalation({ projectTitle: ctx.project.title, tag, hours }));
      }
    }
  };

  // ---------------- public: runs ----------------
  /**
   * Starts the AI on a project. Without `clientMessageMode` the client messages follow Rules
   * (newProjectClientMode, DRAFT by default). The training is read once for the whole start.
   */
  const startProject = (projectId, options = {}) => startProjectWith(projectId, options, undefined);

  // `preloaded`: the training an operation over several projects (autoStart) already read.
  // WS-E: `allowNoExpert` (start at payment only) starts a paid project with no expert yet in "waiting for
  // expert" mode; `startedBy` / `paidAt` are kept in the settings (the 48-hour no-expert offer counts from paidAt).
  const startProjectWith = async (projectId, { userId = null, clientMessageMode, auto = false, allowNoExpert = false, startedBy = null, paidAt = null } = {}, preloaded) => {
    const given = clientMessageMode !== undefined && clientMessageMode !== null && clientMessageMode !== "";
    if (given && !Object.values(MESSAGE_MODE).includes(clientMessageMode)) throw httpError("Invalid clientMessageMode", 400);
    const brain = preloaded !== undefined ? preloaded : await readBrain();
    const clientMode = given ? clientMessageMode : newProjectClientMode(rulesOf(brain));
    return withLock(`project:${projectId}`, async () => {
      const exists = await prisma.aiPmProject.findUnique({ where: { projectId } });
      if (exists) throw httpError("The AI project manager is already running on this project.", 409);
      const project = await prisma.project.findUnique({ where: { id: projectId }, select: PROJECT_SCOPE_SELECT });
      if (!project) throw httpError("Project not found", 404);
      const proposal = await prisma.proposal.findFirst({
        where: { projectId, status: "ACCEPTED" },
        select: { id: true, freelancerId: true, createdAt: true, updatedAt: true },
      });
      if (!proposal?.freelancerId && !allowNoExpert) throw httpError("This project has no accepted proposal (no expert) yet.", 400);
      const waitingForExpert = !proposal?.freelancerId; // WS-E
      // Work already recorded in Catalance (an old project): only the task keys, never money.
      const recorded = await prisma.project.findUnique({
        where: { id: projectId },
        select: { verifiedTasks: true, completedTasks: true },
      });
      const progress = progressFromProject(recorded || {});

      let humanPmId = project.managerId || null;
      let humanPmFallback = false;
      if (!humanPmId) {
        const admin = await prisma.user.findFirst({ where: { role: "ADMIN" }, select: { id: true }, orderBy: { createdAt: "asc" } });
        humanPmId = admin?.id || null;
        humanPmFallback = true;
      }

      const now = new Date(nowFn());
      const scope = { ...project, proposalJson: stripMoney(project.proposalJson) };
      const sop = await sopLibrary.resolveForProject(scope);
      // Round 5 (P4): the plan fits the time we sold (Rules "Fit the plan to the proposal's time"; new plans only).
      const fit = await planFitFor({ prisma, project: scope, sop, rules: rulesOf(brain), getPriceTable: deps.getPriceTable, logger });
      // Round 3: each task waits on its lead role from the start (the project's SOP, like the project page).
      const plan = withLeadRoles(applyProgressToPlan(buildPlan({ project: scope, sop, startDate: now, now, progress, fit }), progress), rolesOfProject(project));
      const planFit = planFitRecord(fit, plan);
      const planTasks = (plan?.phases || []).flatMap((phase) => phase.tasks || []);
      const doneBefore = planTasks.filter((task) => task.status === TASK_STATUS.COMPLETED).length;
      const submittedBefore = planTasks.filter((task) => task.status === TASK_STATUS.CLAIMED_DONE).length;
      const hiredAt = proposal?.updatedAt || proposal?.createdAt || null;
      const joining =
        !waitingForExpert &&
        (doneBefore + submittedBefore > 0 || (hiredAt != null && now.getTime() - new Date(hiredAt).getTime() > JOIN_AFTER_MS));

      const aiProject = await prisma.aiPmProject.create({
        data: {
          projectId,
          status: PROJECT_STATUS.ACTIVE,
          serviceKey: sop?.serviceKey || null,
          sopSource: sop?.source || null,
          proposalRef: proposal?.id || null,
          freelancerId: proposal?.freelancerId || null,
          clientId: project.ownerId,
          humanPmId,
          startDate: now,
          endDate: plan?.endDate ? new Date(plan.endDate) : null,
          clientMessageMode: clientMode,
          freelancerMessageMode: MESSAGE_MODE.AUTO,
          chatCursorAt: now,
          settings: {
            humanPmFallback,
            startedById: userId || null,
            ...(auto ? { autoStarted: true } : {}),
            ...(joining ? { joinedRunningProject: true, recordedBefore: { done: doneBefore, submitted: submittedBefore } } : {}),
            ...(waitingForExpert ? { waitingForExpert: true } : {}),
            ...(startedBy ? { startedBy: String(startedBy) } : {}),
            ...(paidAt ? { paidAt: new Date(paidAt).toISOString() } : {}),
            ...(planFit ? { planFit } : {}), // round 5 (P4): how the plan got its length
          },
        },
      });

      try {
        await planStore.savePlan(aiProject.id, plan);
      } catch (error) {
        await prisma.aiPmProject.delete({ where: { id: aiProject.id } }).catch(() => null);
        throw error;
      }

      const ctx = await loadContext(aiProject.id, { kind: RUN_KIND.START, trigger: userId ? `user:${userId}` : "system", brain });
      return runWithLog(ctx, async () => {
        ctx.run.read = {
          sopSource: sop?.source || null,
          serviceKey: sop?.serviceKey || null,
          phases: ctx.phases.length,
          tasks: ctx.tasks.length,
          humanPmId,
          humanPmFallback,
          endDate: plan?.endDate ? new Date(plan.endDate).toISOString() : null,
          ...(planFit ? { planFit } : {}), // round 5 (P4)
          auto: Boolean(auto),
          joining,
          doneBefore,
          submittedBefore,
          waitingForExpert,
        };
        const why = humanPmFallback ? "no project manager on the project: an admin is the human PM" : auto ? "started automatically" : "started";
        logChange(ctx, { entity: "project", id: aiProject.id, created: true, by: userId || null, why });
        // The first phase not approved yet is where the work is (phase 1 for a new project).
        const first = ctx.phases.find((phase) => phase.status !== PHASE_STATUS.APPROVED) || null;
        if (first && first.status === PHASE_STATUS.PENDING) {
          await updatePhase(ctx, first, { status: PHASE_STATUS.IN_PROGRESS }, doneBefore ? "work continues here: earlier work was verified before the AI joined" : "first phase starts");
        }
        // "Next up" in the welcome: work not done yet. A step the expert already marked done (not
        // verified) is left out there; the daily check asks for its link. Only if nothing else is open.
        // Round 3: only the expert's own tasks (the client is asked for theirs in the client's welcome).
        const openTasks = first ? tasksOfPhase(ctx, first).filter((task) => !COMPLETED_TASK_STATUSES.includes(task.status) && forExpert(ctx, task)) : [];
        const notClaimed = openTasks.filter((task) => task.status !== TASK_STATUS.CLAIMED_DONE);
        const firstTasks = (notClaimed.length ? notClaimed : openTasks)
          .slice(0, ctx.rules.maxDailyTasks)
          .map((task) => ({ id: task.id, title: task.title }));
        const phasesForMessage = ctx.phases.map((phase) => ({ name: phase.name, dueDate: phase.dueDate, order: phase.order }));
        const currentPhase = first ? { name: first.name, order: ctx.phases.indexOf(first) + 1 } : null;
        for (const [person, role] of [
          [ctx.freelancer, SENDER_ROLE.FREELANCER],
          [ctx.client, SENDER_ROLE.CLIENT],
        ]) {
          if (waitingForExpert && role === SENDER_ROLE.FREELANCER) continue; // WS-E: the expert gets a welcome on hire
          const composed = await compose(
            ctx,
            "kickoff",
            {
              project: ctx.project,
              phases: phasesForMessage,
              firstTasks,
              person,
              role,
              joining,
              currentPhase,
              doneBefore: doneBefore > 0,
              ...(waitingForExpert ? { waitingForExpert: true } : {}), // WS-E: no expert yet
              // WS-B2: what the client must send first (with the date), and the tasks' due dates.
              ...(await clientInputs.kickoffArgs(ctx, { role, joining, firstTasks, phase: first })),
            },
            role
          );
          await sendMessage(ctx, {
            kind: OUTBOX_KIND.KICKOFF,
            toRole: role,
            toUserId: person?.id,
            composed: waitingForExpert ? await expertFlow.addWaitingLine(ctx, composed) : composed, // round 5 (P3): async
            dedupeKey: `kickoff:${role.toLowerCase()}`,
          });
        }
        return { aiProjectId: aiProject.id, phases: ctx.phases.length, tasks: ctx.tasks.length, humanPmId, humanPmFallback, joining, doneBefore, waitingForExpert };
      });
    });
  };

  // ---------------- public: projects the AI is not running yet ----------------

  /**
   * Paid projects in progress with a hired expert where the AI is not running yet (it never restarts a
   * project that was paused or stopped: those have a row). managerId limits it to one project manager.
   * Projects whose every step is already verified (progress 100) are left out: nothing to manage.
   * -> [{ projectId, title, clientName, expertName, managerId, progress, hiredAt }] (newest first)
   */
  const listStartable = async ({ managerId = null, limit = 500 } = {}) => {
    const projects = await prisma.project.findMany({
      where: { status: { in: STARTABLE_PROJECT_STATUSES }, ...(managerId ? { managerId } : {}) },
      select: { id: true, title: true, ownerId: true, managerId: true, progress: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
      take: Math.max(1, Math.min(Number(limit) || 500, 1000)),
    });
    const ids = (projects || []).map((project) => project.id);
    if (!ids.length) return [];
    const [running, accepted] = await Promise.all([
      prisma.aiPmProject.findMany({ where: { projectId: { in: ids } }, select: { projectId: true } }),
      prisma.proposal.findMany({
        where: { projectId: { in: ids }, status: "ACCEPTED" },
        select: { projectId: true, freelancerId: true, createdAt: true, updatedAt: true },
      }),
    ]);
    const runningIds = new Set((running || []).map((row) => row.projectId));
    const hired = new Map();
    for (const row of accepted || []) if (row.freelancerId && !hired.has(row.projectId)) hired.set(row.projectId, row);
    // WS-A: test projects (test-projects.js) are never started by "start all" or auto-start.
    const testIds = typeof deps.listTestProjectIds === "function" ? new Set(await Promise.resolve(deps.listTestProjectIds()).catch(() => [])) : null;
    const waiting = projects.filter(
      (project) => !runningIds.has(project.id) && hired.has(project.id) && !(Number(project.progress) >= 100) && !testIds?.has(project.id)
    );
    const userIds = [...new Set(waiting.flatMap((project) => [project.ownerId, hired.get(project.id).freelancerId]).filter(Boolean))];
    const people = userIds.length
      ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } })
      : [];
    const nameOf = new Map((people || []).map((user) => [user.id, user.fullName || null]));
    return waiting.map((project) => {
      const proposal = hired.get(project.id);
      return {
        projectId: project.id,
        title: project.title || "Untitled project",
        clientName: nameOf.get(project.ownerId) || null,
        expertName: nameOf.get(proposal.freelancerId) || null,
        managerId: project.managerId || null,
        progress: Number(project.progress) || 0,
        hiredAt: proposal.updatedAt || proposal.createdAt || null,
      };
    });
  };

  // Projects that failed to start automatically: projectId -> time of the failure (in memory).
  const autoStartFailures = new Map();

  /**
   * Starts the AI on waiting projects (listStartable), one at a time, at most `limit` tries per call.
   * Scheduled runs (no userId) skip a project that failed in the last 6 hours; a person pressing
   * "start all" (userId) tries every one. Never throws for one project.
   * Client messages: `clientMessageMode` when given, else Rules newProjectClientMode (DRAFT by default).
   * The training is read once for the whole call.
   * -> { started, failed, waiting, results: [{ projectId, title, started?, joining?, error? }] }
   */
  const autoStart = async ({ limit = 5, managerId = null, userId = null, clientMessageMode } = {}) => {
    const candidates = await listStartable({ managerId });
    if (!candidates.length) return { started: 0, failed: 0, waiting: 0, results: [] };
    const brain = await readBrain();
    const mode = Object.values(MESSAGE_MODE).includes(clientMessageMode) ? clientMessageMode : newProjectClientMode(rulesOf(brain));
    const nowMs = new Date(nowFn()).getTime();
    const max = Math.max(1, Number(limit) || 5);
    const results = [];
    for (const candidate of candidates) {
      if (results.length >= max) break;
      const failedAt = autoStartFailures.get(candidate.projectId);
      if (!userId && failedAt && nowMs - failedAt < AUTO_START_RETRY_MS) continue;
      try {
        const result = await startProjectWith(candidate.projectId, { userId, clientMessageMode: mode, auto: !userId }, brain);
        autoStartFailures.delete(candidate.projectId);
        results.push({ projectId: candidate.projectId, title: candidate.title, started: true, joining: Boolean(result?.joining), aiProjectId: result?.aiProjectId || null });
      } catch (error) {
        if (error?.statusCode === 409 || error?.code === "P2002") continue; // started meanwhile (another run)
        autoStartFailures.set(candidate.projectId, nowMs);
        logger.warn?.(`[AI PM] could not start the AI on project ${candidate.projectId}:`, error?.message || error);
        results.push({ projectId: candidate.projectId, title: candidate.title, started: false, error: String(error?.message || error) });
      }
    }
    const started = results.filter((item) => item.started).length;
    return { started, failed: results.length - started, waiting: Math.max(0, candidates.length - started), results };
  };

  const runDaily = (aiProjectId, { trigger = "schedule", force = false } = {}) =>
    withLock(aiProjectId, async () => {
      const now = new Date(nowFn());
      const aiProject = await prisma.aiPmProject.findUnique({ where: { id: aiProjectId } });
      if (!aiProject) throw httpError("AI project not found", 404);
      if (aiProject.status !== PROJECT_STATUS.ACTIVE) return { skipped: String(aiProject.status || "").toLowerCase() };
      // Scheduled runs never happen on Sunday; a manual forced run may (messenger still queues
      // outside working hours, so nothing reaches people before the next opening).
      if (!isWorkingDay(now) && !force) return { skipped: "not_working_day" };
      const dateKey = istDateKey(now);
      // Once per IST day. lastDailyRunDate is saved only when the run finishes; today's task list in the
      // settings (saved even when a later step failed) also means the day's run already happened, so a
      // second scheduled tick never sends or counts today's tasks twice.
      const sentToday = aiProject.settings?.lastDailyTasks?.dateKey === dateKey;
      if ((aiProject.lastDailyRunDate === dateKey || sentToday) && !force) return { skipped: "already_ran" };

      const ctx = await loadContext(aiProject, { kind: RUN_KIND.DAILY, trigger });
      return runWithLog(
        ctx,
        async () => {
          ctx.run.read.date = dateKey;
          ctx.run.read.takeover = ctx.silent;
          ctx.run.read.yesterdayTasks = ctx.settings.lastDailyTasks?.tasks || [];
          ctx.run.read.pmInstructions = (ctx.settings.pmInstructions || []).map((item) => item.instruction);
          await syncTasks(ctx); // Round 3: Catalance's done / verified tasks and the SOP's lead roles first
          await processInbox(ctx); // 1–4
          await checkPhaseReadiness(ctx);
          const waiting = isWaitingForExpert(ctx.aiProject); // WS-E: no expert yet: no tasks, no daily update
          // Round 5 (P1): the payment reminder, the files and the work update go to the client as ONE message.
          const morning = !ctx.silent && !waiting;
          if (morning) openMorning(ctx);
          let picked = [];
          let sent = null;
          let finished = false;
          try {
            if (!waiting) await paymentPoints.reconcile(ctx, { mode: "daily" }); // WS-D: paid? due? remind?
            if (!waiting) await extras.reconcile(ctx); // round 5 (P5): paid extra work joins the plan before today's tasks
            // WS-B2: ask, remind, move dates, alert. Not while the client waits for an expert (WS-E: quiet then;
            // the files were asked for in the first message and the reminders start once the expert joins).
            if (!ctx.silent && !waiting) await clientInputs.runDaily(ctx);
            picked = waiting ? [] : planToday(ctx); // 5
            ctx.run.read.planned = picked.map(({ task, reason }) => ({ id: task.id, title: task.title, reason }));
            if (!ctx.silent && picked.length) sent = await sendDailyTasks(ctx, picked); // 6
            finished = true;
          } finally {
            // 7: a step that failed still lets the payment reminder and files ask already built go out (no work update then).
            if (morning) await flushMorning(ctx, { progress: finished });
          }
          await runStateEscalations(ctx); // 9
          return { date: dateKey, planned: picked.length, sent: Boolean(sent && !sent.skipped) };
        },
        () => ({ lastDailyRunDate: dateKey })
      );
    });

  const runFollowUp = (aiProjectId, { trigger = "schedule" } = {}) =>
    withLock(aiProjectId, async () => {
      const now = new Date(nowFn());
      const aiProject = await prisma.aiPmProject.findUnique({ where: { id: aiProjectId } });
      if (!aiProject) throw httpError("AI project not found", 404);
      if (aiProject.status !== PROJECT_STATUS.ACTIVE) return { skipped: String(aiProject.status || "").toLowerCase() };
      if (!isWorkingDay(now)) return { skipped: "not_working_day" };
      const ctx = await loadContext(aiProject, { kind: RUN_KIND.FOLLOWUP, trigger });
      return runWithLog(ctx, async () => {
        const dateKey = istDateKey(ctx.now);
        await syncTasks(ctx); // Round 3: Catalance's done / verified tasks and the SOP's lead roles first
        await processInbox(ctx);
        await checkPhaseReadiness(ctx);
        await paymentPoints.reconcile(ctx, { mode: "light" }); // WS-D
        await extras.reconcile(ctx); // round 5 (P5)
        // Silence is judged against the previous reminder, before today's reminder goes out.
        await runStateEscalations(ctx);
        let reminded = false;
        const daily = ctx.settings.lastDailyTasks;
        if (!ctx.silent && daily?.dateKey === dateKey && !daily.remindedAt) {
          const replied = ctx.settings.lastStatusReplyAt && new Date(ctx.settings.lastStatusReplyAt) >= new Date(daily.sentAt);
          const openTasks = (daily.tasks || [])
            .map((item) => taskById(ctx, item.id))
            .filter((task) => task && OPEN_TASK_STATUSES.includes(task.status) && forExpert(ctx, task)) // Round 3: the expert's own tasks
            .map((task) => ({ id: task.id, title: task.title, dueDate: task.dueDate || null })); // WS-B2: due date
          if (!replied && openTasks.length) {
            const composed = await compose(ctx, "reminder", { project: ctx.project, freelancer: ctx.freelancer, openTasks, now: ctx.now }, SENDER_ROLE.FREELANCER);
            const result = await sendMessage(ctx, {
              kind: OUTBOX_KIND.REMINDER,
              toRole: SENDER_ROLE.FREELANCER,
              toUserId: ctx.freelancer?.id,
              composed,
              dedupeKey: `reminder:${dateKey}`,
            });
            if (!result?.skipped) {
              reminded = true;
              ctx.settings.lastDailyTasks = { ...daily, remindedAt: ctx.now.toISOString() };
              ctx.settings.lastReminderAt = ctx.now.toISOString();
              logChange(ctx, { entity: "project", id: ctx.aiProject.id, set: { remindedAt: ctx.now.toISOString() }, why: "no reply to today's tasks" });
            }
          }
        }
        if (!ctx.silent) {
          const dayStart = atIst(ctx.now, 0);
          const pending = pendingFromClient(ctx).filter((item) => {
            if (item.type === "phase") {
              const at = phaseById(ctx, item.id)?.approvalRequestedAt;
              return at && new Date(at) < dayStart;
            }
            if (item.type === "task") {
              const at = taskById(ctx, item.id)?.verifiedAt;
              return at && new Date(at) < dayStart;
            }
            return false;
          });
          if (pending.length) {
            const composed = await compose(
              ctx,
              "approvalRequest",
              {
                project: ctx.project,
                client: ctx.client,
                item: { name: pending.map((item) => item.name).join(", "), link: pending[0].link || null, whatToCheck: pending.map((item) => item.whatToCheck).join("; "), reminder: true },
              },
              SENDER_ROLE.CLIENT
            );
            await sendMessage(ctx, {
              kind: OUTBOX_KIND.REMINDER,
              toRole: SENDER_ROLE.CLIENT,
              toUserId: ctx.client?.id,
              composed,
              dedupeKey: `client-reminder:${dateKey}`,
            });
          }
        }
        return { reminded };
      });
    });

  const runEvent = (aiProjectId, event) =>
    withLock(aiProjectId, async () => {
      const aiProject = await prisma.aiPmProject.findUnique({ where: { id: aiProjectId } });
      if (!aiProject) return { skipped: "not_found" };
      if (aiProject.status !== PROJECT_STATUS.ACTIVE) return { skipped: String(aiProject.status || "").toLowerCase() };
      const ctx = await loadContext(aiProject, { kind: RUN_KIND.EVENT, trigger: `${event?.type || "event"}${event?.messageId ? `:${event.messageId}` : ""}`, lazyLog: true });
      return runWithLog(ctx, async () => {
        if (event?.type === "client_approval") return clientButtonApproval(ctx, event);
        await processInbox(ctx);
        await checkPhaseReadiness(ctx);
        await paymentPoints.reconcile(ctx, { mode: "light" }); // WS-D
        return { read: ctx.run.read.newMessages || 0 };
      });
    });

  /** The client pressed "approve" on the project page: same effect as an approval in chat. */
  const clientButtonApproval = async (ctx, { phaseId = null, taskId = null, userId = null } = {}) => {
    const clientId = ctx.aiProject.clientId || ctx.project.ownerId;
    ctx.run.read.clientApproval = { phaseId, taskId, userId };
    if (!userId || userId !== clientId) {
      logChange(ctx, { entity: "approval", refused: "not_the_client", by: userId || null });
      return { approved: false, reason: "not_the_client" };
    }
    const source = { id: `button:${userId}` };
    if (phaseId) {
      const phase = phaseById(ctx, phaseId);
      if (!phase || phase.status !== PHASE_STATUS.AWAITING_APPROVAL) return { approved: false, reason: "phase_not_awaiting_approval" };
      await approvePhase(ctx, phase, source);
      return { approved: true, phaseId };
    }
    const task = taskById(ctx, taskId);
    if (!task || task.status !== TASK_STATUS.VERIFIED) return { approved: false, reason: "task_not_verified" };
    const phase = phaseById(ctx, task.phaseId);
    if (phase?.status === PHASE_STATUS.AWAITING_APPROVAL) {
      await approvePhase(ctx, phase, source);
      return { approved: true, phaseId: phase.id };
    }
    // Round 5 (P1): one approval for the whole part (Rules → Client approves): a single task is never approved.
    if (perPhase(ctx)) {
      logChange(ctx, { entity: "approval", taskId: task.id, ignored: "the part is not ready for approval yet" });
      return { approved: false, reason: "phase_not_ready", message: ctx.t("approval.early") };
    }
    await completeTask(ctx, task, "client pressed approve");
    await checkPhaseReadiness(ctx);
    return { approved: true, taskId: task.id };
  };

  // Debounced per project: several messages in a burst cause one read.
  const pendingEvents = new Map();
  const handleEvent = (aiProjectId, event = {}) => {
    // Button approvals and "check now" run at once; chat / WhatsApp events are debounced.
    if (!debounceMs || event?.type === "client_approval" || event?.type === "manual_check") return runEvent(aiProjectId, event);
    let entry = pendingEvents.get(aiProjectId);
    if (!entry) {
      entry = {};
      entry.promise = new Promise((resolve, reject) => {
        entry.resolve = resolve;
        entry.reject = reject;
      });
      pendingEvents.set(aiProjectId, entry);
    } else {
      clearTimeout(entry.timer);
    }
    entry.event = event;
    entry.timer = setTimeout(() => {
      pendingEvents.delete(aiProjectId);
      runEvent(aiProjectId, entry.event).then(entry.resolve, entry.reject);
    }, debounceMs);
    entry.timer.unref?.();
    return entry.promise;
  };

  const sweepProject = (aiProjectId) =>
    withLock(aiProjectId, async () => {
      const aiProject = await prisma.aiPmProject.findUnique({ where: { id: aiProjectId } });
      if (!aiProject || aiProject.status !== PROJECT_STATUS.ACTIVE) return { skipped: true };
      const ctx = await loadContext(aiProject, { kind: RUN_KIND.SWEEP, trigger: "sweep", lazyLog: true });
      return runWithLog(ctx, async () => {
        // Round 3: the evening checks (silent expert, late work) run here: they see Catalance's record too.
        await syncTasks(ctx);
        await processInbox(ctx);
        await checkOverdueAnswers(ctx);
        await checkPhaseReadiness(ctx);
        await paymentPoints.reconcile(ctx, { mode: "light" }); // WS-D
        await extras.reconcile(ctx); // round 5 (P5): a paid extra link whose webhook was missed
        await runStateEscalations(ctx);
        return {};
      });
    });

  const sweep = async () => {
    const summary = { flushed: null, projects: 0, errors: 0 };
    try {
      // Held messages go out only inside the working hours set in Rules (read once per sweep).
      summary.flushed = await messenger.flushDue({ workHours: workHoursOf(await getRules()) });
    } catch (error) {
      logger.error?.("[AI PM] outbox flush failed:", error?.message || error);
    }
    const rows = await prisma.aiPmProject.findMany({ where: { status: PROJECT_STATUS.ACTIVE }, select: { id: true } });
    for (const row of rows || []) {
      try {
        await sweepProject(row.id);
        summary.projects += 1;
      } catch (error) {
        summary.errors += 1;
        logger.error?.(`[AI PM] sweep failed for ${row.id}:`, error?.message || error);
      }
    }
    return summary;
  };

  /** Runs `fn` for every ACTIVE project, one at a time; one failing project never stops the others. */
  const forEachActive = async (fn) => {
    const rows = await prisma.aiPmProject.findMany({ where: { status: PROJECT_STATUS.ACTIVE }, select: { id: true } });
    const results = [];
    for (const row of rows || []) {
      try {
        results.push({ id: row.id, result: await fn(row.id) });
      } catch (error) {
        logger.error?.(`[AI PM] run failed for ${row.id}:`, error?.message || error);
        results.push({ id: row.id, error: String(error?.message || error) });
      }
    }
    return results;
  };
  const runDailyAll = (options = {}) => forEachActive((id) => runDaily(id, options));
  const runFollowUpAll = (options = {}) => forEachActive((id) => runFollowUp(id, options));

  // ---------------- public: human PM controls ----------------
  const manualChange = (aiProjectId, { userId, action, check, data }) =>
    withLock(aiProjectId, async () => {
      const aiProject = await prisma.aiPmProject.findUnique({ where: { id: aiProjectId } });
      if (!aiProject) throw httpError("AI project not found", 404);
      if (check) check(aiProject);
      const now = new Date(nowFn());
      const updated = await prisma.aiPmProject.update({ where: { id: aiProjectId }, data });
      await prisma.aiPmRunLog.create({
        data: {
          aiProjectId,
          kind: RUN_KIND.MANUAL,
          trigger: `${action}${userId ? `:${userId}` : ""}`,
          startedAt: now,
          finishedAt: now,
          changes: [{ at: now.toISOString(), entity: "project", id: aiProjectId, action, by: userId || null, set: clone(data) }],
        },
      });
      return updated;
    });

  const pause = (aiProjectId, { userId } = {}) =>
    manualChange(aiProjectId, {
      userId,
      action: "pause",
      check: (row) => {
        if (row.status !== PROJECT_STATUS.ACTIVE) throw httpError("Only an active project can be paused.", 400);
      },
      data: { status: PROJECT_STATUS.PAUSED },
    });

  const resume = (aiProjectId, { userId } = {}) =>
    manualChange(aiProjectId, {
      userId,
      action: "resume",
      check: (row) => {
        if (row.status !== PROJECT_STATUS.PAUSED) throw httpError("Only a paused project can be resumed.", 400);
      },
      data: { status: PROJECT_STATUS.ACTIVE },
    });

  const takeOver = (aiProjectId, { userId } = {}) => {
    if (!userId) throw httpError("userId required", 400);
    return manualChange(aiProjectId, { userId, action: "take_over", data: { takeoverById: userId, takeoverAt: new Date(nowFn()) } });
  };

  const handBack = (aiProjectId, { userId } = {}) =>
    manualChange(aiProjectId, { userId, action: "hand_back", data: { takeoverById: null, takeoverAt: null } });

  const setModes = (aiProjectId, { clientMessageMode, freelancerMessageMode } = {}, { userId } = {}) => {
    const data = {};
    const modes = Object.values(MESSAGE_MODE);
    if (clientMessageMode !== undefined) {
      if (!modes.includes(clientMessageMode)) throw httpError("Invalid clientMessageMode", 400);
      data.clientMessageMode = clientMessageMode;
    }
    if (freelancerMessageMode !== undefined) {
      if (!modes.includes(freelancerMessageMode)) throw httpError("Invalid freelancerMessageMode", 400);
      data.freelancerMessageMode = freelancerMessageMode;
    }
    if (!Object.keys(data).length) throw httpError("Nothing to change", 400);
    return manualChange(aiProjectId, { userId, action: "set_modes", data });
  };

  const assertHumanPm = async (aiProject, userId) => {
    if (!userId) throw httpError("Authentication required", 401);
    if (userId === aiProject.humanPmId) return;
    const project = await prisma.project.findUnique({ where: { id: aiProject.projectId }, select: { id: true, managerId: true } });
    if (project?.managerId && project.managerId === userId) return;
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, roles: true } });
    const roles = [user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])].map((role) => String(role || "").toUpperCase());
    if (roles.some((role) => ADMIN_ROLES.includes(role))) return;
    throw httpError("Only the project's human project manager can do this.", 403);
  };

  const confirmPhasePaymentUnlocked = async (phaseId, { userId } = {}) => {
    const phase = await prisma.aiPmPhase.findUnique({ where: { id: phaseId } });
    if (!phase) throw httpError("Phase not found", 404);
    const aiProject = await prisma.aiPmProject.findUnique({ where: { id: phase.aiProjectId } });
    if (!aiProject) throw httpError("AI project not found", 404);
    await assertHumanPm(aiProject, userId);
    if (phase.status !== PHASE_STATUS.APPROVED) throw httpError("The client has not approved this phase yet.", 400);
    if (phase.paymentStepStatus === PAYMENT_STEP.CONFIRMED) return { alreadyConfirmed: true, phaseId };

    const tasks = await prisma.aiPmTask.findMany({ where: { phaseId } });
    const keys = (tasks || [])
      .filter((task) => task.sopTaskKey && !task.isChangeRequest && task.status !== TASK_STATUS.CANCELLED)
      .map((task) => task.sopTaskKey);
    const now = new Date(nowFn());
    const result = await markSopTasksVerified({ prisma, projectId: aiProject.projectId, sopTaskKeys: keys, now });
    await prisma.aiPmPhase.update({ where: { id: phaseId }, data: { paymentStepStatus: PAYMENT_STEP.CONFIRMED } });
    const ready = await prisma.aiPmEscalation.findFirst({ where: { aiProjectId: aiProject.id, dedupeKey: `phase-ready:${phaseId}` } });
    if (ready && ready.status === ESCALATION_STATUS.OPEN) {
      await prisma.aiPmEscalation.update({
        where: { id: ready.id },
        data: { status: ESCALATION_STATUS.RESOLVED, pmDecision: "CONFIRMED", resolvedById: userId, resolvedAt: now },
      });
    }
    await prisma.aiPmRunLog.create({
      data: {
        aiProjectId: aiProject.id,
        kind: RUN_KIND.PHASE,
        trigger: `confirm_phase:${userId}`,
        startedAt: now,
        finishedAt: new Date(nowFn()),
        changes: [
          {
            at: now.toISOString(),
            entity: "phase",
            id: phaseId,
            name: phase.name,
            by: userId,
            set: { paymentStepStatus: PAYMENT_STEP.CONFIRMED },
            verifiedTasksAdded: result.added,
            unmatchedSopKeys: result.unmatched,
          },
        ],
      },
    });
    return {
      phaseId,
      confirmed: true,
      added: result.added,
      alreadyVerified: result.alreadyVerified,
      unmatched: result.unmatched,
      needsManualVerification: result.unmatched.length > 0,
    };
  };

  const confirmPhasePayment = async (phaseId, options = {}) => {
    const phase = await prisma.aiPmPhase.findUnique({ where: { id: phaseId } });
    if (!phase) throw httpError("Phase not found", 404);
    return withLock(phase.aiProjectId, async () => {
      const result = await confirmPhasePaymentUnlocked(phaseId, options);
      // WS-D: the confirmed part may make the next payment due (link to the client) or finish the project.
      if (!result?.alreadyConfirmed) await afterConfirmRun(phase.aiProjectId, phaseId, options.userId);
      return result;
    });
  };

  const afterConfirmRun = async (aiProjectId, phaseId, userId) => {
    try {
      const ctx = await loadContext(aiProjectId, { kind: RUN_KIND.PHASE, trigger: `after_confirm:${userId || "-"}`, lazyLog: true });
      if (ctx.aiProject.status !== PROJECT_STATUS.ACTIVE) return;
      await runWithLog(ctx, () => paymentPoints.afterPmConfirm(ctx, phaseId));
    } catch (error) {
      logger.warn?.("[AI PM] payment step after the confirm failed:", error?.message || error);
    }
  };

  const resolveEscalation = async (escalationId, { decision, instruction = null, userId } = {}) => {
    const allowed = [ESCALATION_STATUS.APPROVED, ESCALATION_STATUS.REJECTED, ESCALATION_STATUS.RESOLVED];
    if (!allowed.includes(decision)) throw httpError("decision must be APPROVED, REJECTED or RESOLVED", 400);
    const escalation = await prisma.aiPmEscalation.findUnique({ where: { id: escalationId } });
    if (!escalation) throw httpError("Escalation not found", 404);
    if (escalation.status !== ESCALATION_STATUS.OPEN) throw httpError("This escalation is already closed.", 400);
    const aiProject = await prisma.aiPmProject.findUnique({ where: { id: escalation.aiProjectId } });
    if (!aiProject) throw httpError("AI project not found", 404);
    await assertHumanPm(aiProject, userId);
    const now = new Date(nowFn());
    const text = instruction ? String(instruction).slice(0, 2000) : null;
    const updated = await prisma.aiPmEscalation.update({
      where: { id: escalationId },
      data: { status: decision, pmDecision: decision, pmInstruction: text, resolvedById: userId, resolvedAt: now },
    });

    const actions = [];
    const wants = parseInstruction(text);
    if (wants.resume && aiProject.status === PROJECT_STATUS.PAUSED) {
      await resume(aiProject.id, { userId });
      actions.push("resumed");
    } else if (wants.pause && aiProject.status === PROJECT_STATUS.ACTIVE) {
      await pause(aiProject.id, { userId });
      actions.push("paused");
    }
    if (wants.handBack && aiProject.takeoverById) {
      await handBack(aiProject.id, { userId });
      actions.push("handed_back");
    }

    await withLock(aiProject.id, async () => {
      const ctx = await loadContext(aiProject.id, { kind: RUN_KIND.MANUAL, trigger: `resolve_escalation:${escalationId}` });
      await runWithLog(ctx, async () => {
        logChange(ctx, { entity: "escalation", id: escalationId, type: escalation.type, set: { status: decision }, instruction: text, by: userId });
        if (decision === ESCALATION_STATUS.APPROVED && escalation.type === ESCALATION_TYPE.PHASE_READY && escalation.relatedPhaseId) {
          try {
            const result = await confirmPhasePaymentUnlocked(escalation.relatedPhaseId, { userId });
            actions.push("phase_confirmed");
            logChange(ctx, { entity: "phase", id: escalation.relatedPhaseId, action: "confirm_phase", result });
            // WS-D: the confirmed part may make the next payment due or finish the project.
            if (!result?.alreadyConfirmed) {
              await paymentPoints.afterPmConfirm(ctx, escalation.relatedPhaseId).catch((error) => {
                logChange(ctx, { entity: "payment", action: "after_confirm", error: String(error?.message || error).slice(0, 300) });
              });
            }
          } catch (error) {
            actions.push(`phase_confirm_failed: ${error?.message || error}`);
            logChange(ctx, { entity: "phase", id: escalation.relatedPhaseId, action: "confirm_phase", error: String(error?.message || error) });
          }
        }
        if (decision === ESCALATION_STATUS.APPROVED && escalation.type === ESCALATION_TYPE.FOURTH_REVISION) {
          const pending = ctx.settings.pendingChangeRequests?.[escalation.dedupeKey];
          const phase = phaseById(ctx, pending?.phaseId || escalation.relatedPhaseId);
          if (phase && pending) {
            const round = (phase.revisionRounds || 0) + 1;
            const patch = { revisionRounds: round };
            if (phase.status === PHASE_STATUS.AWAITING_APPROVAL) Object.assign(patch, { status: PHASE_STATUS.IN_PROGRESS, approvalRequestedAt: null });
            await updatePhase(ctx, phase, patch, "extra change round approved by the human PM");
            await addChangeTask(ctx, phase, { summary: pending.summary, content: pending.content, messageId: pending.messageId, round });
            const rest = { ...(ctx.settings.pendingChangeRequests || {}) };
            delete rest[escalation.dedupeKey];
            ctx.settings.pendingChangeRequests = rest;
            actions.push("change_task_added");
          }
        } else if (escalation.type === ESCALATION_TYPE.FOURTH_REVISION && ctx.settings.pendingChangeRequests?.[escalation.dedupeKey]) {
          // WS-B1: decided without an extra round: the part is no longer held for that change.
          const rest = { ...ctx.settings.pendingChangeRequests };
          delete rest[escalation.dedupeKey];
          ctx.settings.pendingChangeRequests = rest;
        }
        if (text) {
          ctx.settings.pmInstructions = [
            ...(ctx.settings.pmInstructions || []),
            { at: now.toISOString(), escalationId, type: escalation.type, instruction: text },
          ].slice(-MAX_PM_INSTRUCTIONS);
        }
      });
    });
    return { escalation: updated, actions };
  };

  // ---------------- public: payment points (WS-D) ----------------
  /** A payment was recorded (link webhook, link check or the website): release the part, thank, hand over. */
  const checkPayments = (aiProjectId, { trigger = "payment", mode = "paid" } = {}) =>
    withLock(aiProjectId, async () => {
      const aiProject = await prisma.aiPmProject.findUnique({ where: { id: aiProjectId } });
      if (!aiProject) return { skipped: "not_found" };
      if (aiProject.status !== PROJECT_STATUS.ACTIVE) return { skipped: String(aiProject.status || "").toLowerCase() };
      const ctx = await loadContext(aiProject, { kind: RUN_KIND.EVENT, trigger: `payments:${trigger}`, lazyLog: true });
      return runWithLog(ctx, async () => {
        const result = await paymentPoints.reconcile(ctx, { mode: ["paid", "light", "daily"].includes(mode) ? mode : "paid" });
        await extras.reconcile(ctx); // round 5 (P5): the plan may be fully paid now: extras paid earlier count in revenue
        return result;
      });
    });

  // ---------------- public: paid extra work (round 5, P5) ----------------
  /** An extra work link was paid (webhook → extra-links.js): add the extra part and its tasks, tell both sides. */
  const runExtras = (aiProjectId, { trigger = "extra_paid" } = {}) =>
    withLock(aiProjectId, async () => {
      const aiProject = await prisma.aiPmProject.findUnique({ where: { id: aiProjectId } });
      if (!aiProject) return { skipped: "not_found" };
      if (aiProject.status !== PROJECT_STATUS.ACTIVE) return { skipped: String(aiProject.status || "").toLowerCase() };
      const ctx = await loadContext(aiProject, { kind: RUN_KIND.EVENT, trigger: `extras:${trigger}`, lazyLog: true });
      return runWithLog(ctx, () => extras.reconcile(ctx));
    });

  /** Staff pressed Send link / Resend link on the Payments card. */
  const sendPaymentLink = (aiProjectId, { sequence = null, userId = null } = {}) =>
    withLock(aiProjectId, async () => {
      const aiProject = await prisma.aiPmProject.findUnique({ where: { id: aiProjectId } });
      if (!aiProject) throw httpError("AI project not found", 404);
      const ctx = await loadContext(aiProject, { kind: RUN_KIND.MANUAL, trigger: `send_payment_link:${userId || "-"}` });
      return runWithLog(ctx, () => paymentPoints.sendLinkNow(ctx, { sequence, userId }));
    });

  // ---------------- public: monthly billing (round 4, F) ----------------
  /** The months of a monthly project: link, one reminder, overdue, start of the month's plan. Never on a paused AI. */
  const runBilling = (aiProjectId, { trigger = "schedule" } = {}) =>
    withLock(aiProjectId, async () => {
      const aiProject = await prisma.aiPmProject.findUnique({ where: { id: aiProjectId } });
      if (!aiProject) return { skipped: "not_found" };
      if (aiProject.status === PROJECT_STATUS.PAUSED || aiProject.status === PROJECT_STATUS.STOPPED) return { skipped: String(aiProject.status).toLowerCase() };
      const ctx = await loadContext(aiProject, { kind: RUN_KIND.EVENT, trigger: `billing:${trigger}`, lazyLog: true });
      return runWithLog(ctx, () => monthlyBilling.run(ctx));
    });

  /** Staff pressed Send / Resend on a month of the Payments card. */
  const sendBillingLink = (aiProjectId, { periodNumber, userId = null } = {}) =>
    withLock(aiProjectId, async () => {
      const aiProject = await prisma.aiPmProject.findUnique({ where: { id: aiProjectId } });
      if (!aiProject) throw httpError("AI project not found", 404);
      const ctx = await loadContext(aiProject, { kind: RUN_KIND.MANUAL, trigger: `send_month_link:${userId || "-"}` });
      return runWithLog(ctx, () => monthlyBilling.sendLinkNow(ctx, { periodNumber, userId }));
    });

  /** The hourly billing job: every project with a month to act on (one at a time, errors logged). */
  const runMonthlyBillingAll = async ({ trigger = "schedule" } = {}) => {
    const findMonthlyProjectIds = typeof deps.findMonthlyProjectIds === "function" ? deps.findMonthlyProjectIds : findMonthlyProjectIdsWith(prisma);
    const projectIds = await monthlyBilling.projectsToRun({ findMonthlyProjectIds });
    const results = [];
    for (const projectId of projectIds) {
      try {
        const aiProject = await prisma.aiPmProject.findUnique({ where: { projectId }, select: { id: true } });
        if (!aiProject) continue; // the AI does not run this project: the Payments card shows the month to send by hand
        results.push({ id: aiProject.id, result: await runBilling(aiProject.id, { trigger }) });
      } catch (error) {
        logger.error?.(`[AI PM] billing run failed for project ${projectId}:`, error?.message || error);
        results.push({ projectId, error: String(error?.message || error) });
      }
    }
    return results;
  };

  // ---------------- public: drafts and plan edits by the human PM ----------------
  const manualLog = async (aiProjectId, { userId, action, change, result }) => {
    const now = new Date(nowFn());
    await prisma.aiPmRunLog.create({
      data: {
        aiProjectId,
        kind: RUN_KIND.MANUAL,
        trigger: `${action}${userId ? `:${userId}` : ""}`,
        startedAt: now,
        finishedAt: now,
        changes: [{ at: now.toISOString(), action, by: userId || null, ...clone(change || {}) }],
        messages: result ? [{ at: now.toISOString(), action, ...clone(result) }] : [],
      },
    });
  };

  const outboxRow = async (outboxId) => {
    const row = await prisma.aiPmOutbox.findUnique({ where: { id: outboxId } });
    if (!row) throw httpError("Message not found", 404);
    return row;
  };

  const sendDraft = async (outboxId, { userId = null, body } = {}) => {
    const row = await outboxRow(outboxId);
    return withLock(row.aiProjectId, async () => {
      const result = await messenger.sendDraft(outboxId, { userId, ...(body !== undefined ? { body } : {}) });
      // A phase approval request that a human just sent starts the client-silence clock now.
      const sentStatus = result?.status || result?.outbox?.status;
      const phaseMatch = /^approval:phase:([^:]+):/.exec(String(row.dedupeKey || ""));
      if (row.kind === OUTBOX_KIND.APPROVAL_REQUEST && phaseMatch && (sentStatus === OUTBOX_STATUS.SENT || sentStatus === OUTBOX_STATUS.PARTIAL)) {
        const sentAt = result?.outbox?.sentAt ? new Date(result.outbox.sentAt) : new Date(nowFn());
        const phase = await prisma.aiPmPhase.findUnique({ where: { id: phaseMatch[1] } });
        if (phase && phase.aiProjectId === row.aiProjectId && phase.status === PHASE_STATUS.AWAITING_APPROVAL && !phase.approvalRequestedAt) {
          await prisma.aiPmPhase.update({ where: { id: phase.id }, data: { approvalRequestedAt: sentAt } });
        }
      }
      await manualLog(row.aiProjectId, {
        userId,
        action: "send_draft",
        change: { entity: "outbox", id: outboxId, kind: row.kind, toRole: row.toRole, edited: body !== undefined },
        result: { outboxId, ok: result?.ok ?? null, status: result?.status || result?.outbox?.status || null, error: result?.error || null },
      });
      return result;
    });
  };

  const discardDraft = async (outboxId, { userId = null } = {}) => {
    const row = await outboxRow(outboxId);
    return withLock(row.aiProjectId, async () => {
      const result = await messenger.discard(outboxId, { userId });
      await manualLog(row.aiProjectId, {
        userId,
        action: "discard_draft",
        change: { entity: "outbox", id: outboxId, kind: row.kind, toRole: row.toRole },
        result: { outboxId, ok: result?.ok ?? null, error: result?.error || null },
      });
      return result;
    });
  };

  // WS-C: `tellClient` (option, or in the patch) — a due date moved later tells the client (decisions.js).
  const editTask = (aiProjectId, taskId, patch = {}, { userId = null, tellClient } = {}) =>
    withLock(aiProjectId, async () => {
      const { tellClient: inPatch, ...fields } = patch || {};
      const before = fields.dueDate !== undefined ? await prisma.aiPmTask.findUnique({ where: { id: taskId } }) : null;
      const result = await planStore.applyEdit(aiProjectId, { taskId, patch: fields }, { userId });
      await manualLog(aiProjectId, { userId, action: "edit_task", change: { entity: "task", id: taskId, set: fields } });
      const clientNotice = before ? await decisions.notifyDateMoved(aiProjectId, { entity: "task", before, tellClient: tellClient ?? inPatch, userId }) : null;
      return clientNotice ? { ...result, clientNotice } : result;
    });

  const editPhase = (aiProjectId, phaseId, patch = {}, { userId = null, tellClient } = {}) =>
    withLock(aiProjectId, async () => {
      const { tellClient: inPatch, ...fields } = patch || {};
      const before = fields.dueDate !== undefined ? await prisma.aiPmPhase.findUnique({ where: { id: phaseId } }) : null;
      const result = await planStore.applyEdit(aiProjectId, { phaseId, patch: fields }, { userId });
      await manualLog(aiProjectId, { userId, action: "edit_phase", change: { entity: "phase", id: phaseId, set: fields } });
      const clientNotice = before ? await decisions.notifyDateMoved(aiProjectId, { entity: "phase", before, tellClient: tellClient ?? inPatch, userId }) : null;
      return clientNotice ? { ...result, clientNotice } : result;
    });

  const addTask = (aiProjectId, phaseId, fields = {}, { userId = null } = {}) =>
    withLock(aiProjectId, async () => {
      const result = await planStore.addTask(aiProjectId, phaseId, fields);
      await manualLog(aiProjectId, { userId, action: "add_task", change: { entity: "task", id: result?.id || null, phaseId, created: true, title: fields.title || null } });
      return result;
    });

  /** WS-B1: the PM switches a client change between "uses a change round" and "rework (no round used)". */
  const setChangeTaskRound = async (aiProjectId, taskId, { countsAsRound } = {}, { userId = null } = {}) => {
    if (typeof countsAsRound !== "boolean") throw httpError("countsAsRound must be true or false", 400);
    const maxRounds = (await getRules()).maxRevisionRounds;
    return withLock(aiProjectId, async () => {
      const result = await applyChangeRoundSwitch({ prisma, aiProjectId, taskId, countsAsRound, maxRounds, userId, now: new Date(nowFn()) });
      if (!result.unchanged) await manualLog(aiProjectId, { userId, action: "change_round", change: result.change });
      return result;
    });
  };

  // ---------------- public: record ----------------
  const CLIENT_TASK_WORDS = {
    TODO: "Not started",
    IN_PROGRESS: "In progress",
    CLAIMED_DONE: "Being checked",
    VERIFIED: "Ready for your review",
    APPROVED: "Approved",
    COMPLETED: "Done",
    BLOCKED: "On hold",
  };
  const CLIENT_PHASE_WORDS = {
    PENDING: "Not started",
    IN_PROGRESS: "In progress",
    AWAITING_APPROVAL: "Waiting for your approval",
    APPROVED: "Approved",
    AWAITING_PAYMENT: "Starts after the next payment",
  };
  const CLIENT_PROJECT_WORDS = { ACTIVE: "Active", PAUSED: "On hold", DELIVERED: "Delivered", STOPPED: "Stopped" };

  const getRecord = async (aiProjectId, { audience = "PM" } = {}) => {
    const aiProject = await prisma.aiPmProject.findUnique({ where: { id: aiProjectId } });
    if (!aiProject) throw httpError("AI project not found", 404);
    const project = await prisma.project.findUnique({ where: { id: aiProject.projectId }, select: { id: true, title: true } });
    const phases = sortPhases(await prisma.aiPmPhase.findMany({ where: { aiProjectId } }));
    const tasks = sortTasks(await prisma.aiPmTask.findMany({ where: { aiProjectId } }), phases);
    const live = tasks.filter((task) => task.status !== TASK_STATUS.CANCELLED);

    if (audience === "CLIENT") {
      // Round 5 (P1): with one approval per part (Rules → Client approves) a checked task is not approved on its own.
      const onePerPart = rulesOf(await readBrain()).clientApproves !== "per_task";
      const pendingApprovals = [];
      for (const phase of phases) {
        if (phase.status === PHASE_STATUS.AWAITING_APPROVAL) {
          const links = live.filter((task) => task.phaseId === phase.id).map((task) => task.workLink).filter(Boolean);
          pendingApprovals.push({ kind: "phase", id: phase.id, name: phase.name, links });
        }
      }
      for (const task of live) {
        const phase = phases.find((item) => item.id === task.phaseId);
        if (!onePerPart && task.status === TASK_STATUS.VERIFIED && phase?.status !== PHASE_STATUS.AWAITING_APPROVAL) {
          pendingApprovals.push({ kind: "work", id: task.id, name: task.title, links: task.workLink ? [task.workLink] : [] });
        }
      }
      return {
        audience: "CLIENT",
        project: { id: project?.id || aiProject.projectId, title: project?.title || "" },
        status: CLIENT_PROJECT_WORDS[aiProject.status] || "Active",
        phases: phases.map((phase) => ({
          id: phase.id,
          name: phase.name,
          status: CLIENT_PHASE_WORDS[phase.status] || "In progress",
          tasks: live
            .filter((task) => task.phaseId === phase.id)
            .map((task) => ({
              id: task.id,
              title: task.title,
              status: onePerPart && task.status === TASK_STATUS.VERIFIED ? "Finished, you check it with the whole part" : CLIENT_TASK_WORDS[task.status] || "In progress",
              done: COMPLETED_TASK_STATUSES.includes(task.status),
              link: [TASK_STATUS.VERIFIED, TASK_STATUS.APPROVED, TASK_STATUS.COMPLETED].includes(task.status) ? task.workLink || null : null,
            })),
        })),
        pendingApprovals,
      };
    }

    const [escalations, outbox, runLogs, tags, freelancer, client, pm] = await Promise.all([
      prisma.aiPmEscalation.findMany({ where: { aiProjectId }, orderBy: { createdAt: "desc" } }),
      prisma.aiPmOutbox.findMany({ where: { aiProjectId }, orderBy: { createdAt: "desc" }, take: 200 }),
      prisma.aiPmRunLog.findMany({ where: { aiProjectId }, orderBy: { startedAt: "desc" }, take: 30 }),
      prisma.aiPmMessageTag.findMany({ where: { aiProjectId }, orderBy: { messageAt: "desc" }, take: 100 }),
      prisma.user.findUnique({ where: { id: aiProject.freelancerId || "" }, select: { id: true, fullName: true } }),
      prisma.user.findUnique({ where: { id: aiProject.clientId || "" }, select: { id: true, fullName: true } }),
      prisma.user.findUnique({ where: { id: aiProject.humanPmId || "" }, select: { id: true, fullName: true } }),
    ]);
    const completed = live.filter((task) => COMPLETED_TASK_STATUSES.includes(task.status));
    const pending = live.filter((task) => !COMPLETED_TASK_STATUSES.includes(task.status));
    const waitingOn = {};
    for (const task of pending) waitingOn[task.waitingOn] = (waitingOn[task.waitingOn] || 0) + 1;
    return {
      audience: "PM",
      aiProject,
      project: { id: project?.id || aiProject.projectId, title: project?.title || "" },
      people: { freelancer, client, pm },
      phases: phases.map((phase) => ({
        ...phase,
        tasks: tasks.filter((task) => task.phaseId === phase.id).map((task) => ({ ...task, bucket: COMPLETED_TASK_STATUSES.includes(task.status) ? "Completed" : task.status === TASK_STATUS.CANCELLED ? "Cancelled" : "Pending" })),
      })),
      summary: {
        completed: completed.length,
        pending: pending.length,
        waitingOn,
        openEscalations: (escalations || []).filter((item) => item.status === ESCALATION_STATUS.OPEN).length,
        drafts: (outbox || []).filter((item) => item.status === "DRAFT").length,
      },
      escalations: escalations || [],
      outbox: outbox || [],
      runLogs: runLogs || [],
      tags: tags || [],
      // The live Rules limit (AI PM Control → Rules → "Change rounds included in each part"), for "Changes used x of y".
      changeRoundsIncluded: await (async () => {
        try {
          return rulesOf(await readBrain()).maxRevisionRounds;
        } catch {
          return null;
        }
      })(),
    };
  };

  // WS-E: kickoff at payment and the expert joining or changing (expert-flow.js), with this engine's internals.
  const expertFlow = createExpertFlow({
    prisma,
    logger,
    nowFn,
    withLock,
    loadContext,
    runWithLog,
    logChange,
    sendMessage,
    compose,
    raiseEscalation,
    tasksOfPhase,
    readBrain,
    rulesOf,
    startProjectWith,
    isTestProject: deps.isTestProject,
    moveChat: deps.moveChat,
    forExpert, // round 5 (P4): the expert's welcome lists only the expert's own tasks
    frontendUrl: deps.frontendUrl, // round 5 (P3): the client's proposal page link in the welcome
  });

  // round 5 (P3): the offer of a new expert when the expert is silent (Rules switch, off by default).
  const expertReplacement = createExpertReplacement({
    prisma,
    logger,
    nowFn,
    withLock,
    loadContext,
    runWithLog,
    logChange,
    sendMessage,
    raiseEscalation,
    attachExpert: expertFlow.attachExpert,
    changeExpert: typeof deps.changeExpertForClient === "function" ? deps.changeExpertForClient : null,
    findCandidates: typeof deps.findExpertCandidates === "function" ? deps.findExpertCandidates : null,
  });

  // ---------------- decisions (WS-C): buttons, bulk close, timing checks (decisions.js) ----------------
  const decisions = createDecisions({
    prisma,
    messenger,
    logger,
    nowFn,
    notifyUser: typeof deps.notifyUser === "function" ? deps.notifyUser : null,
    emitChat: typeof deps.emitChat === "function" ? deps.emitChat : null,
    withLock,
    loadContext,
    runWithLog,
    logChange,
    sendMessage,
    raiseEscalation,
    updateTask,
    updatePhase,
    assertHumanPm,
    takeOver,
    resolveEscalation,
    readBrain,
    channelsFor,
    languageFor,
    workHoursOf,
    sendPaymentLink: (ctx, options) => paymentPoints.sendLinkNow(ctx, options), // WS-D: "Remind the client" on a payment decision
    isExpertTask: forExpert, // Round 3: the silent expert counts only the expert's own tasks
    eventGate, // Round 5 (P2): Rules → Who handles each event (firm reminder note, quiet decisions)
    expertReplacement, // round 5 (P3): the offer of a new expert; round 8 (P1): it replaces the takeover while it is open
  });

  return {
    startProject,
    startAtPayment: expertFlow.startAtPayment, // WS-E
    // Round 4 (C2): resolves once the project's current run (e.g. the start at payment and its welcome) is
    // over, so the WhatsApp Sales Bot shows the experts after the AI PM's intro. Never rejects.
    whenIdle: (projectId) => (locks.get(`project:${projectId}`) || Promise.resolve()).then(
      () => undefined,
      () => undefined
    ),
    retryStartAtPayment: expertFlow.retryStartAtPayment, // WS-E
    attachExpert: expertFlow.attachExpert, // WS-E
    listStartable,
    autoStart,
    runDaily,
    runFollowUp,
    handleEvent,
    sweep,
    runDailyAll,
    runFollowUpAll,
    pause,
    resume,
    takeOver,
    handBack,
    setModes,
    resolveEscalation,
    confirmPhasePayment,
    checkPayments, // WS-D
    sendPaymentLink, // WS-D
    runExtras, // round 5 (P5): paid extra work
    runBilling, // round 4 (F)
    sendBillingLink, // round 4 (F)
    runMonthlyBillingAll, // round 4 (F)
    getRecord,
    sendDraft,
    discardDraft,
    editTask,
    editPhase,
    addTask,
    setChangeTaskRound, // WS-B1
    getRules,
    messenger,
    // WS-C
    escalationAction: decisions.runAction,
    bulkResolveEscalations: decisions.bulkResolve,
    decisionActions: decisions.catalog,
    setEndDate: decisions.setEndDate, // bulk "Set new end date" (ops-router.js)
    // round 5 (P3): a WhatsApp reply to the offer of a new expert (whatsapp-agent/index.js, before the bridge).
    handleExpertOfferReply: expertReplacement.handleReply,
  };
};
