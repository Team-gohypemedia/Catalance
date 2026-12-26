// AI project manager engine (CONTRACTS.md section D). Runs the daily loop, the follow-up, chat events
// and the 15-minute sweep for each project, one project at a time, each with its own context.
// A human project manager stays in charge: the AI never approves phases, never marks payment steps,
// never changes scope / price / deadline / freelancer, and never answers money questions.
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
import { createAiPmTexts } from "./brain/messages.js";
import { serviceNotesFor } from "./brain/runtime.js";
import { resolveAiPmSettings } from "./brain/settings.js";
import { detectLanguage } from "./composer.js";
import {
  blockerEscalation,
  couldNotOpenEscalation,
  evaluateEscalations,
  fourthRevisionEscalation,
  moneyEscalation,
  overdueAnswerEscalation,
  parseInstruction,
  phaseReadyEscalation,
  qualityEscalation,
  safeQuote,
  scopeEscalation,
  unclearEscalation,
} from "./escalations.js";
import { checkOutgoing } from "./guard.js";
import { applyProgressToPlan, progressFromProject } from "./plan-builder.js";
import { getSopFromTitle } from "../../../../src/shared/data/sopTemplates.js";
import { resolveProjectPaymentPlan } from "../projects/project-payment-plan.js";
import { buildPhaseOrderMap, isTaskPhaseLockedByPayment } from "../../../../src/shared/lib/project-verification-gates.js";

const DONE_TASK_STATUSES = [TASK_STATUS.VERIFIED, TASK_STATUS.APPROVED, TASK_STATUS.COMPLETED];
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
      moved: [],
      lazyLog,
      cursor: aiProject.chatCursorAt ? new Date(aiProject.chatCursorAt) : null,
      run: { kind, trigger, read: {}, changes: [], messages: [], escalations: [] },
      runLogId: null,
    };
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

  const sendMessage = async (ctx, { kind, toRole, toUserId, composed, dedupeKey, channels }) => {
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
    if (ctx.aiProject.takeoverById) {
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
        },
      });
    } catch (error) {
      if (isP2002(error)) return null;
      throw error;
    }
    ctx.run.escalations.push({ at: stamp(), id: row.id, type: row.type, title: row.title, dedupeKey: row.dedupeKey });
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
    await sendMessage(ctx, {
      kind: OUTBOX_KIND.ESCALATION,
      toRole: "PM",
      toUserId: ctx.aiProject.humanPmId,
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
    ctx.phases.find((phase) => phase.status === PHASE_STATUS.PENDING) ||
    null;

  const personFor = (ctx, role) => (role === SENDER_ROLE.CLIENT ? ctx.client : role === SENDER_ROLE.FREELANCER ? ctx.freelancer : ctx.pm);

  const approvalItemForPhase = (ctx, phase) => {
    const phaseTasks = tasksOfPhase(ctx, phase);
    const links = phaseTasks.map((task) => task.workLink).filter(Boolean);
    return {
      name: phase.name,
      link: links[links.length - 1] || null,
      links,
      whatToCheck: phaseTasks.map((task) => `${task.title}${task.workLink ? ` (${task.workLink})` : ""}`).join("; "),
    };
  };

  const pendingFromClient = (ctx) => {
    const items = [];
    for (const phase of ctx.phases) {
      if (phase.status === PHASE_STATUS.AWAITING_APPROVAL) items.push({ type: "phase", id: phase.id, ...approvalItemForPhase(ctx, phase) });
    }
    for (const task of ctx.tasks) {
      if (task.status === TASK_STATUS.VERIFIED && task.waitingOn === WAITING_ON.CLIENT) {
        const phase = phaseById(ctx, task.phaseId);
        if (phase?.status === PHASE_STATUS.AWAITING_APPROVAL) continue;
        items.push({ type: "task", id: task.id, name: task.title, link: task.workLink, whatToCheck: task.doneDefinition || task.description || task.title });
      }
      if (task.waitingOn === WAITING_ON.CLIENT && task.status === TASK_STATUS.BLOCKED) {
        items.push({ type: "input", id: task.id, name: task.title, link: null, whatToCheck: task.lastStatusNote || task.title });
      }
    }
    return items;
  };

  // ---------------- record updates ----------------
  const completeTask = async (ctx, task, why) => {
    await updateTask(
      ctx,
      task,
      { status: TASK_STATUS.COMPLETED, waitingOn: WAITING_ON.NONE, clientApprovedAt: ctx.now, completedAt: ctx.now },
      why
    );
    ctx.moved.push(ctx.t("fact.task_approved", { task: task.title }));
  };

  const approvePhase = async (ctx, phase, message) => {
    for (const task of tasksOfPhase(ctx, phase)) {
      if ([TASK_STATUS.VERIFIED, TASK_STATUS.APPROVED].includes(task.status)) await completeTask(ctx, task, "client approved the phase");
    }
    await updatePhase(
      ctx,
      phase,
      { status: PHASE_STATUS.APPROVED, clientApprovedAt: ctx.now, paymentStepStatus: PAYMENT_STEP.READY_FOR_PM },
      `client approved in chat (message ${message?.id || "-"})`
    );
    ctx.moved.push(ctx.t("fact.phase_approved", { phase: phase.name }));
    await raiseEscalation(ctx, phaseReadyEscalation({ projectTitle: ctx.project.title, phase }));
    const next = ctx.phases.find((item) => item.order > phase.order && item.status === PHASE_STATUS.PENDING);
    if (next) await updatePhase(ctx, next, { status: PHASE_STATUS.IN_PROGRESS }, "previous phase approved by the client");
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
      if (phase.status === PHASE_STATUS.AWAITING_APPROVAL && !phase.approvalRequestedAt && !ctx.silent) {
        const dedupeKey = `approval:phase:${phase.id}:r${phase.revisionRounds || 0}`;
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
      .filter((task) => OPEN_TASK_STATUSES.includes(task.status))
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
            task: { title: task.title, description: task.description, doneDefinition: task.doneDefinition },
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
          ctx.moved.push(ctx.t("fact.task_ready", { task: task.title }));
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
      }
    }

    // Ask the client to approve each newly checked item, unless its whole phase is now ready
    // (then one phase approval request goes out instead).
    if (ctx.silent) return;
    for (const task of verifiedNow) {
      const phase = phaseById(ctx, task.phaseId);
      const phaseTasks = phase ? tasksOfPhase(ctx, phase) : [];
      if (phaseTasks.length && phaseTasks.every((item) => DONE_TASK_STATUSES.includes(item.status))) continue;
      const composed = await compose(
        ctx,
        "approvalRequest",
        {
          project: ctx.project,
          client: ctx.client,
          item: { name: task.title, link: task.workLink, whatToCheck: task.doneDefinition || task.description || task.title },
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

  const handleApproval = async (ctx, message, tag) => {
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
    const verified = ctx.tasks.filter((task) => task.status === TASK_STATUS.VERIFIED && task.waitingOn === WAITING_ON.CLIENT);
    if (awaiting.length === 0 && verified.length === 1) return completeTask(ctx, verified[0], `client approved (message ${message.id})`);
    if (awaiting.length === 0 && verified.length === 0) return null; // a friendly "looks good" with nothing to approve
    return raiseEscalation(
      ctx,
      unclearEscalation({ projectTitle: ctx.project.title, message, reason: "It is an approval, but it is not clear which item it is for." })
    );
  };

  const addChangeTask = async (ctx, phase, { summary, content, messageId, round }) => {
    const extra = round > ctx.rules.maxRevisionRounds;
    // Client words go to the expert: amounts, money words and secrets are redacted first.
    const title = `${extra ? "Extra change (approved by Catalance)" : "Change"}: ${safeQuote(summary || content || "client change request", 140)}`;
    const fields = {
      title,
      description: safeQuote(content || summary || "", 1500) || null,
      isChangeRequest: true,
      // An extra round approved by the human PM is stored without a round number.
      revisionRound: extra ? null : round,
      sourceMessageId: messageId || null,
      status: TASK_STATUS.TODO,
      waitingOn: WAITING_ON.FREELANCER,
      order: 0,
      dueDate: addWorkingDays(ctx.now, 1),
    };
    const task = await planStore.addTask(ctx.aiProject.id, phase.id, fields);
    const row = task && task.id ? task : { id: null, aiProjectId: ctx.aiProject.id, phaseId: phase.id, ...fields };
    if (row.id) ctx.tasks.unshift(row);
    logChange(ctx, { entity: "task", id: row.id, title, created: true, why: `client change request, round ${round}` });
    return row;
  };

  const handleChangeRequest = async (ctx, message, tag) => {
    const linked = taskById(ctx, tag.linkedTaskId);
    let phase = linked ? phaseById(ctx, linked.phaseId) : null;
    if (!phase || phase.status === PHASE_STATUS.APPROVED) phase = currentPhase(ctx);
    if (!phase) {
      return raiseEscalation(ctx, unclearEscalation({ projectTitle: ctx.project.title, message, reason: "A change request, but no open phase." }));
    }
    if (linked) {
      await updateTask(ctx, linked, { rejectionCount: (linked.rejectionCount || 0) + 1 }, "client asked for changes");
      if (linked.rejectionCount >= 2) {
        await raiseEscalation(ctx, qualityEscalation({ projectTitle: ctx.project.title, message, task: linked, reason: "rejected_twice" }));
      }
    }
    const rounds = phase.revisionRounds || 0;
    const maxRounds = ctx.rules.maxRevisionRounds;
    if (rounds >= maxRounds) {
      const spec = fourthRevisionEscalation({ projectTitle: ctx.project.title, message, phase, summary: tag.summary, maxRounds });
      ctx.settings.pendingChangeRequests = {
        ...(ctx.settings.pendingChangeRequests || {}),
        [spec.dedupeKey]: { phaseId: phase.id, summary: tag.summary || null, content: String(message.content || "").slice(0, 1500), messageId: message.id },
      };
      return raiseEscalation(ctx, spec);
    }
    const round = rounds + 1;
    const patch = { revisionRounds: round };
    if (phase.status === PHASE_STATUS.AWAITING_APPROVAL) Object.assign(patch, { status: PHASE_STATUS.IN_PROGRESS, approvalRequestedAt: null });
    await updatePhase(ctx, phase, patch, `client change request (round ${round} of ${maxRounds})`);
    await addChangeTask(ctx, phase, { summary: tag.summary, content: message.content, messageId: message.id, round });
    ctx.moved.push(ctx.t("fact.change_added", { round, max: maxRounds }));
  };

  const handleQuality = async (ctx, message, tag) => {
    const linked = taskById(ctx, tag.linkedTaskId);
    if (linked) await updateTask(ctx, linked, { rejectionCount: (linked.rejectionCount || 0) + 1 }, "client quality complaint");
    await raiseEscalation(
      ctx,
      qualityEscalation({
        projectTitle: ctx.project.title,
        message,
        task: linked,
        reason: linked && linked.rejectionCount >= 2 ? "rejected_twice" : "complaint",
      })
    );
  };

  const PHASE_WORDS = { PENDING: "not started yet", IN_PROGRESS: "in progress", AWAITING_APPROVAL: "done and waiting for the client's approval", APPROVED: "approved by the client" };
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
    for (const task of ctx.tasks.filter((item) => item.status !== TASK_STATUS.CANCELLED).slice(0, 25)) {
      const waiting = task.status !== TASK_STATUS.COMPLETED && WAITING_WORDS[task.waitingOn] ? `, waiting on ${WAITING_WORDS[task.waitingOn]}` : "";
      facts.push(`Task "${task.title}": ${TASK_WORDS[task.status] || "in progress"}${waiting}.`);
    }
    return facts;
  };

  const handleQuestion = async (ctx, message, tagRow) => {
    if (ctx.silent) return; // a human has taken over: they answer
    const person = personFor(ctx, message.senderRole);
    const answer = await compose(
      ctx,
      "answer",
      {
        project: ctx.project,
        person,
        question: message.content,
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
        },
      },
      message.senderRole
    );
    // No answer (not in the sources, or Rules say the AI does not answer questions): a person replies.
    if (!answer) {
      return raiseEscalation(
        ctx,
        unclearEscalation({
          projectTitle: ctx.project.title,
          message,
          reason: "It is a question the AI cannot answer from the project details.",
          dedupeKey: `unclear:question:${message.id}`,
        })
      );
    }
    const result = await sendMessage(ctx, {
      kind: OUTBOX_KIND.ANSWER,
      toRole: message.senderRole,
      toUserId: person?.id || message.senderId,
      composed: answer,
      dedupeKey: `answer:${message.id}`,
    });
    if (!result?.skipped && tagRow?.id) {
      await prisma.aiPmMessageTag.update({ where: { id: tagRow.id }, data: { answeredAt: ctx.now } });
    }
  };

  const handleBlocker = async (ctx, message, tag) => {
    const linked = taskById(ctx, tag.linkedTaskId);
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
    };
  };

  const handleMessage = async (ctx, message, tag, tagRow) => {
    const role = message.senderRole;
    const at = new Date(message.createdAt).toISOString();
    if (role === SENDER_ROLE.FREELANCER) ctx.settings.freelancerLastMessageAt = at;
    if (role === SENDER_ROLE.CLIENT) ctx.settings.clientLastMessageAt = at;
    if (role !== SENDER_ROLE.CLIENT && role !== SENDER_ROLE.FREELANCER) return; // Catalance staff: record only

    if (tag.type === TAG_TYPE.MONEY) return raiseEscalation(ctx, moneyEscalation({ projectTitle: ctx.project.title, message }));

    const lowConfidence = tag.confidence !== null && tag.confidence < ctx.rules.confidence;
    if (lowConfidence && ![TAG_TYPE.OTHER, TAG_TYPE.STATUS_REPLY].includes(tag.type)) {
      return raiseEscalation(
        ctx,
        unclearEscalation({ projectTitle: ctx.project.title, message, reason: `The AI is not sure what this means (it looked like ${tag.type}).` })
      );
    }

    if (tag.type === TAG_TYPE.SCOPE_CHANGE || (tag.isOutsideScope && role === SENDER_ROLE.CLIENT)) {
      return raiseEscalation(ctx, scopeEscalation({ projectTitle: ctx.project.title, message, summary: tag.summary }));
    }
    // A request for something new ("also add a blog section") that nobody could check against the
    // proposal: the human PM decides; no task, no revision round.
    if (tag.type === TAG_TYPE.CHANGE_REQUEST && tag.isOutsideScope === null && role === SENDER_ROLE.CLIENT) {
      return raiseEscalation(ctx, scopeEscalation({ projectTitle: ctx.project.title, message, summary: tag.summary, unsure: true }));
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
  /** Step 5: change requests, carried over, past due, next SOP step. At most Rules maxDailyTasks (5). */
  const planToday = (ctx) => {
    const max = ctx.rules.maxDailyTasks;
    const dayStart = atIst(ctx.now, 0);
    const workable = (task) => [TASK_STATUS.TODO, TASK_STATUS.IN_PROGRESS, TASK_STATUS.CLAIMED_DONE].includes(task.status);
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

  const sendDailyTasks = async (ctx, picked) => {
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
      },
      SENDER_ROLE.FREELANCER
    );
    const result = await sendMessage(ctx, {
      kind: OUTBOX_KIND.DAILY_TASKS,
      toRole: SENDER_ROLE.FREELANCER,
      toUserId: ctx.freelancer?.id,
      composed,
      dedupeKey: `daily:${dateKey}`,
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

  const sendProgress = async (ctx) => {
    const pending = pendingFromClient(ctx);
    const moved = ctx.moved.slice(0, 6);
    if (!moved.length && !pending.length) {
      // Nothing moved and nothing waits for the client: Rules decide whether "work is going on" is sent.
      if (!ctx.rules.progressWhenNoNews) {
        ctx.run.messages.push({ at: stamp(), kind: OUTBOX_KIND.PROGRESS, toRole: SENDER_ROLE.CLIENT, toUserId: ctx.client?.id || null, skipped: "no_news" });
        return { skipped: "no_news" };
      }
      const inProgress = ctx.phases.find((phase) => phase.status === PHASE_STATUS.IN_PROGRESS);
      if (inProgress) moved.push(ctx.t("fact.phase_ongoing", { phase: inProgress.name }));
    }
    const composed = await compose(
      ctx,
      "progress",
      {
        project: ctx.project,
        client: ctx.client,
        moved,
        pendingFromClient: pending.map(({ name, link, whatToCheck, type }) => ({ name, link, whatToCheck, type })),
      },
      SENDER_ROLE.CLIENT
    );
    await sendMessage(ctx, {
      kind: OUTBOX_KIND.PROGRESS,
      toRole: SENDER_ROLE.CLIENT,
      toUserId: ctx.client?.id,
      composed,
      dedupeKey: `progress:${istDateKey(ctx.now)}`,
    });
  };

  const runStateEscalations = async (ctx) => {
    const specs = evaluateEscalations({
      aiProject: ctx.aiProject,
      project: ctx.project,
      phases: ctx.phases,
      tasks: ctx.tasks,
      settings: ctx.settings,
      now: ctx.now,
      rules: ctx.rules, // thresholds from AI PM Control → Rules
    });
    for (const spec of specs) await raiseEscalation(ctx, spec);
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
  const startProjectWith = async (projectId, { userId = null, clientMessageMode, auto = false } = {}, preloaded) => {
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
      if (!proposal?.freelancerId) throw httpError("This project has no accepted proposal (no expert) yet.", 400);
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
      const plan = applyProgressToPlan(buildPlan({ project: scope, sop, startDate: now, now, progress }), progress);
      const planTasks = (plan?.phases || []).flatMap((phase) => phase.tasks || []);
      const doneBefore = planTasks.filter((task) => task.status === TASK_STATUS.COMPLETED).length;
      const submittedBefore = planTasks.filter((task) => task.status === TASK_STATUS.CLAIMED_DONE).length;
      const hiredAt = proposal.updatedAt || proposal.createdAt || null;
      const joining =
        doneBefore + submittedBefore > 0 || (hiredAt != null && now.getTime() - new Date(hiredAt).getTime() > JOIN_AFTER_MS);

      const aiProject = await prisma.aiPmProject.create({
        data: {
          projectId,
          status: PROJECT_STATUS.ACTIVE,
          serviceKey: sop?.serviceKey || null,
          sopSource: sop?.source || null,
          proposalRef: proposal.id,
          freelancerId: proposal.freelancerId,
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
          auto: Boolean(auto),
          joining,
          doneBefore,
          submittedBefore,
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
        const openTasks = first ? tasksOfPhase(ctx, first).filter((task) => !COMPLETED_TASK_STATUSES.includes(task.status)) : [];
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
            },
            role
          );
          await sendMessage(ctx, {
            kind: OUTBOX_KIND.KICKOFF,
            toRole: role,
            toUserId: person?.id,
            composed,
            dedupeKey: `kickoff:${role.toLowerCase()}`,
          });
        }
        return { aiProjectId: aiProject.id, phases: ctx.phases.length, tasks: ctx.tasks.length, humanPmId, humanPmFallback, joining, doneBefore };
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
    const waiting = projects.filter(
      (project) => !runningIds.has(project.id) && hired.has(project.id) && !(Number(project.progress) >= 100)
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
          await processInbox(ctx); // 1–4
          await checkPhaseReadiness(ctx);
          const picked = planToday(ctx); // 5
          ctx.run.read.planned = picked.map(({ task, reason }) => ({ id: task.id, title: task.title, reason }));
          let sent = null;
          if (!ctx.silent && picked.length) sent = await sendDailyTasks(ctx, picked); // 6
          if (!ctx.silent) await sendProgress(ctx); // 7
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
        await processInbox(ctx);
        await checkPhaseReadiness(ctx);
        // Silence is judged against the previous reminder, before today's reminder goes out.
        await runStateEscalations(ctx);
        let reminded = false;
        const daily = ctx.settings.lastDailyTasks;
        if (!ctx.silent && daily?.dateKey === dateKey && !daily.remindedAt) {
          const replied = ctx.settings.lastStatusReplyAt && new Date(ctx.settings.lastStatusReplyAt) >= new Date(daily.sentAt);
          const openTasks = (daily.tasks || [])
            .map((item) => taskById(ctx, item.id))
            .filter((task) => task && OPEN_TASK_STATUSES.includes(task.status))
            .map((task) => ({ id: task.id, title: task.title }));
          if (!replied && openTasks.length) {
            const composed = await compose(ctx, "reminder", { project: ctx.project, freelancer: ctx.freelancer, openTasks }, SENDER_ROLE.FREELANCER);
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
        await processInbox(ctx);
        await checkOverdueAnswers(ctx);
        await checkPhaseReadiness(ctx);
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
    return withLock(phase.aiProjectId, () => confirmPhasePaymentUnlocked(phaseId, options));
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

  const editTask = (aiProjectId, taskId, patch = {}, { userId = null } = {}) =>
    withLock(aiProjectId, async () => {
      const result = await planStore.applyEdit(aiProjectId, { taskId, patch }, { userId });
      await manualLog(aiProjectId, { userId, action: "edit_task", change: { entity: "task", id: taskId, set: patch } });
      return result;
    });

  const editPhase = (aiProjectId, phaseId, patch = {}, { userId = null } = {}) =>
    withLock(aiProjectId, async () => {
      const result = await planStore.applyEdit(aiProjectId, { phaseId, patch }, { userId });
      await manualLog(aiProjectId, { userId, action: "edit_phase", change: { entity: "phase", id: phaseId, set: patch } });
      return result;
    });

  const addTask = (aiProjectId, phaseId, fields = {}, { userId = null } = {}) =>
    withLock(aiProjectId, async () => {
      const result = await planStore.addTask(aiProjectId, phaseId, fields);
      await manualLog(aiProjectId, { userId, action: "add_task", change: { entity: "task", id: result?.id || null, phaseId, created: true, title: fields.title || null } });
      return result;
    });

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
      const pendingApprovals = [];
      for (const phase of phases) {
        if (phase.status === PHASE_STATUS.AWAITING_APPROVAL) {
          const links = live.filter((task) => task.phaseId === phase.id).map((task) => task.workLink).filter(Boolean);
          pendingApprovals.push({ kind: "phase", id: phase.id, name: phase.name, links });
        }
      }
      for (const task of live) {
        const phase = phases.find((item) => item.id === task.phaseId);
        if (task.status === TASK_STATUS.VERIFIED && phase?.status !== PHASE_STATUS.AWAITING_APPROVAL) {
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
              status: CLIENT_TASK_WORDS[task.status] || "In progress",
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
    };
  };

  return {
    startProject,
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
    getRecord,
    sendDraft,
    discardDraft,
    editTask,
    editPhase,
    addTask,
    getRules,
    messenger,
  };
};
