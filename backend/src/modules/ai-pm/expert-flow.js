// The AI project manager's side of "kickoff at payment" and "the expert joins or changes" (WS-E).
// Built by the engine (engine.js createAiPmEngine) with its own internals, so every run here has the same
// lock, run log, safety check and message rules as the engine's other runs.
//
//   startAtPayment(projectId, { source, paidAt, installment })
//       The client paid the first payment: the AI starts within minutes (Rules startAtPayment, on by default).
//       With an expert hired: the normal start. Without one (WhatsApp 20% paid before the hire): "waiting for
//       expert" mode (plan from the SOP, client welcome, no expert messages or checks). Never for test projects,
//       never a second time (a paused or stopped AI project stays as it is), never for later installments.
//   retryStartAtPayment()  starts that failed are tried again every 15 minutes, at most 6 times (in memory).
//   attachExpert(projectId, freelancerId, { mode: "hire"|"change", userId, reason, trigger })
//       The expert joins the AI project: same project chat (re-keyed, history kept), welcome with the brief and
//       the files already shared, due dates moved from the hire date (hire), expert checks reset (change), and a
//       short note to the client in the chat.
//   checkWaitingForExpert(ctx)  (engine runStateEscalations, waiting mode only) after Rules noExpertRefundHours
//       (48 by default) with no expert: the fixed client text expert.none_48h and a REFUND_REQUEST decision for
//       the project manager. The refund itself is done by people.
//   addWaitingLine(ctx, composed)  async: the line added to the client welcome while no expert is hired. Round 5
//       (P3): how the client chooses (WhatsApp cards and "Let us choose", or the website link); "we are confirming
//       your expert" once requests went out. attachExpert also tells the expert (and the PM) about files the client
//       sent on WhatsApp before the hire.
//
// The AI never decides money or refunds, and changes the expert only after the client says yes and only when the
// team switched that on (round 5, expert-replacement.js); the texts here are fixed (AI PM Control →
// Messages → Waiting for the expert and expert changes).

import { CHANNEL, COMPLETED_TASK_STATUSES, ESCALATION_STATUS, OUTBOX_KIND, PHASE_STATUS, PROJECT_STATUS, RUN_KIND, SENDER_ROLE, TASK_STATUS } from "./constants.js";
import { addWorkingDays, workingDaysBetween } from "./clock.js";
import {
  briefLinesFor,
  clientLabelKey,
  expertJoinBlock,
  firstNameOf,
  isWaitingForExpert,
  listSharedFiles,
  noExpertEscalation,
  theProjectName,
} from "./expert-handoff.js";
import { isTestProject as defaultIsTestProject } from "./test-projects.js";
import { moveProjectChat } from "../../lib/project-chat-rekey.js";

const EXPERT_NOTICE = OUTBOX_KIND.EXPERT_NOTICE || "EXPERT_NOTICE";
const START_RETRY_MS = 15 * 60 * 1000;
const START_MAX_TRIES = 6;
const HOUR_MS = 60 * 60 * 1000;
// Open decisions about the previous expert's silence end when the expert is changed.
const EXPERT_SILENCE_TYPES = ["FREELANCER_SILENT", "EXPERT_TAKEOVER"];
const ENDED_STATUSES = [PROJECT_STATUS.STOPPED, PROJECT_STATUS.DELIVERED];

const clone = (value) => JSON.parse(JSON.stringify(value && typeof value === "object" ? value : {}));
const clip = (value, max = 300) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

export const createExpertFlow = (core = {}) => {
  const {
    prisma,
    logger = console,
    nowFn = () => new Date(),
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
  } = core;
  const isTest = typeof core.isTestProject === "function" ? core.isTestProject : defaultIsTestProject;
  const moveChat = typeof core.moveChat === "function" ? core.moveChat : moveProjectChat;
  const nowMs = () => new Date(nowFn()).getTime();

  // ---------------- start at payment ----------------
  // projectId -> { args, tries, lastTryAt, error }: starts that failed, tried again by retryStartAtPayment.
  const pendingStarts = new Map();

  const checkIsTest = async (projectId) => {
    try {
      return Boolean(await isTest({ prisma, projectId }));
    } catch (error) {
      logger.warn?.(`[AI PM] test project check failed for ${projectId}; treating it as a real project:`, error?.message || error);
      return false;
    }
  };

  const startAtPayment = async (projectId, { source = "payment", paidAt = null, installment = 1 } = {}) => {
    const id = String(projectId || "").trim();
    if (!id) return { skipped: "missing_project" };
    if (Number(installment || 1) > 1) return { skipped: "not_first_payment" };
    const brain = await readBrain();
    if (rulesOf(brain).startAtPayment === false) return { skipped: "off" };
    if (await checkIsTest(id)) return { skipped: "test_project" };

    const existing = await prisma.aiPmProject.findUnique({ where: { projectId: id } });
    if (existing) {
      pendingStarts.delete(id);
      // Never a restart. A waiting project whose expert is hired by now gets the expert (same as the hire hook).
      if (existing.status === PROJECT_STATUS.ACTIVE && isWaitingForExpert(existing)) {
        const proposal = await prisma.proposal.findFirst({ where: { projectId: id, status: "ACCEPTED" }, select: { freelancerId: true } });
        if (proposal?.freelancerId) return attachExpert(id, proposal.freelancerId, { mode: "hire", trigger: `payment:${source}` });
        return { skipped: "waiting_for_expert" };
      }
      return { skipped: "already_running", status: existing.status };
    }
    const project = await prisma.project.findUnique({ where: { id }, select: { id: true, status: true } });
    if (!project) return { skipped: "project_not_found" };
    if (String(project.status || "").toUpperCase() === "COMPLETED") return { skipped: "completed" };

    try {
      const result = await startProjectWith(
        id,
        { auto: true, allowNoExpert: true, startedBy: `payment:${source}`, paidAt: paidAt || new Date(nowFn()) },
        brain
      );
      pendingStarts.delete(id);
      return { started: true, ...(result || {}) };
    } catch (error) {
      if (error?.statusCode === 409 || error?.code === "P2002") {
        pendingStarts.delete(id);
        return { skipped: "already_running" };
      }
      const message = clip(error?.message || error, 300);
      const before = pendingStarts.get(id);
      pendingStarts.set(id, { args: { source, paidAt, installment }, tries: (before?.tries || 0) + 1, lastTryAt: nowMs(), error: message });
      logger.warn?.(`[AI PM] could not start the AI at payment on project ${id} (try ${(before?.tries || 0) + 1}):`, message);
      return { started: false, error: message };
    }
  };

  const retryStartAtPayment = async () => {
    const results = [];
    for (const [projectId, entry] of [...pendingStarts.entries()]) {
      if (entry.tries >= START_MAX_TRIES) {
        pendingStarts.delete(projectId);
        logger.error?.(`[AI PM] gave up starting the AI at payment on project ${projectId} after ${entry.tries} tries: ${entry.error}. Start it from the project page.`);
        continue;
      }
      if (nowMs() - entry.lastTryAt < START_RETRY_MS) continue;
      let result;
      try {
        result = await startAtPayment(projectId, entry.args);
      } catch (error) {
        result = { started: false, error: clip(error?.message || error, 300) };
      }
      results.push({ projectId, ...result });
    }
    return { tried: results.length, waiting: pendingStarts.size, results };
  };

  // round 5 (P3): the client chooses the expert now (WhatsApp: the top cards and "Let us choose"; website: the
  // proposal page), so the welcome says how instead of "we are confirming the right expert". Once requests
  // went out (WhatsApp lead past the cards, or invites open on the website) the old line stays. Never throws.
  const siteUrl = String(core.frontendUrl || "https://catalance.in").replace(/\/+$/, "");
  const CHOSEN_STAGES = new Set(["sent", "accepted", "hired"]);
  const chooseLineKey = async (projectId) => {
    try {
      const lead = typeof prisma.whatsAppLead?.findFirst === "function" ? await prisma.whatsAppLead.findFirst({ where: { projectId }, select: { stage: true } }) : null;
      if (lead) return CHOSEN_STAGES.has(String(lead.stage || "")) ? null : "expert.choose_whatsapp";
      if (typeof prisma.proposal?.count !== "function") return null;
      const invited = await prisma.proposal.count({ where: { projectId, status: { in: ["PENDING", "QUOTED"] } } });
      return invited ? null : "expert.choose_web";
    } catch (error) {
      logger.warn?.(`[AI PM] could not tell how the client of ${projectId} chooses the expert:`, error?.message || error);
      return null;
    }
  };

  /** The client welcome while no expert is hired: the kickoff plus how the expert is chosen (round 5). */
  const addWaitingLine = async (ctx, composed) => {
    if (!composed?.body) return composed;
    const label = ctx.t(clientLabelKey(ctx.project));
    const projectId = ctx.aiProject?.projectId || ctx.project?.id;
    const key = projectId ? await chooseLineKey(projectId) : null;
    const link = `${siteUrl}/client/proposal?projectId=${encodeURIComponent(String(projectId || ""))}&action=view`;
    const line = (key && ctx.t(key, { label, link })) || ctx.t("expert.waiting_client", { label });
    return line ? { ...composed, body: `${composed.body}\n\n${line}` } : composed;
  };

  // round 5 (P3): pictures and documents the client sent to the Catalance WhatsApp number before the hire are
  // stored only as Meta media ids (never in the project chat), so the new expert is told and the project
  // manager gets a note to add them. → the count. Never throws.
  const MEDIA_TYPES = ["image", "document", "video", "audio", "sticker"];
  const whatsappFilesOf = async (projectId, clientId) => {
    try {
      if (typeof prisma.whatsAppMessage?.count !== "function" || typeof prisma.whatsAppLead?.findFirst !== "function") return 0;
      const lead = await prisma.whatsAppLead.findFirst({ where: { projectId }, select: { phone: true, createdAt: true } });
      let phone = String(lead?.phone || "").replace(/\D/g, "");
      if (!phone && clientId) {
        const client = await prisma.user.findUnique({ where: { id: clientId }, select: { phoneNumber: true, phone: true } });
        phone = String(client?.phoneNumber || client?.phone || "").replace(/\D/g, "");
      }
      const last10 = phone.slice(-10);
      if (last10.length !== 10) return 0;
      return Number(
        await prisma.whatsAppMessage.count({
          where: {
            fromPhone: { in: [...new Set([phone, `91${last10}`, last10])] },
            direction: "INBOUND",
            messageType: { in: MEDIA_TYPES },
            ...(lead?.createdAt ? { createdAt: { gte: new Date(lead.createdAt) } } : {}),
          },
        })
      ) || 0;
    } catch (error) {
      logger.warn?.(`[AI PM] could not count the WhatsApp files of ${projectId}:`, error?.message || error);
      return 0;
    }
  };

  // ---------------- 48 hours with no expert ----------------
  const checkWaitingForExpert = async (ctx) => {
    if (ctx.settings.noExpertOfferAt) return null;
    const hours = Number(ctx.rules.noExpertRefundHours) || 48;
    const since = new Date(ctx.settings.paidAt || ctx.aiProject.startDate || ctx.now);
    if (!Number.isFinite(since.getTime()) || ctx.now.getTime() - since.getTime() < hours * HOUR_MS) return null;
    const label = ctx.t(clientLabelKey(ctx.project));
    const sent = await sendMessage(ctx, {
      kind: EXPERT_NOTICE,
      toRole: SENDER_ROLE.CLIENT,
      toUserId: ctx.client?.id,
      composed: {
        subject: ctx.t("subject.expert_none", { title: ctx.project.title }),
        body: ctx.t("expert.none_48h", { name: firstNameOf(ctx.client), label }),
      },
      dedupeKey: "expert-none-48h",
    });
    await raiseEscalation(ctx, noExpertEscalation({ projectTitle: ctx.project.title, hours }));
    ctx.settings.noExpertOfferAt = ctx.now.toISOString();
    logChange(ctx, { entity: "project", id: ctx.aiProject.id, set: { noExpertOfferAt: ctx.settings.noExpertOfferAt }, why: `no expert joined within ${hours} hours of the payment` });
    return sent;
  };

  // ---------------- the expert joins ----------------
  /** Hire after waiting: open due dates move by the working days between the start (payment) and the hire. */
  const reanchorDueDates = async (ctx, startedAt) => {
    const days = startedAt ? workingDaysBetween(new Date(startedAt), ctx.now) : 0;
    if (days <= 0) return 0;
    let moved = 0;
    for (const task of ctx.tasks) {
      if (!task.dueDate || COMPLETED_TASK_STATUSES.includes(task.status) || task.status === TASK_STATUS.CANCELLED) continue;
      const dueDate = addWorkingDays(task.dueDate, days);
      const updated = await prisma.aiPmTask.update({ where: { id: task.id }, data: { dueDate } });
      Object.assign(task, updated || { dueDate });
      moved += 1;
    }
    for (const phase of ctx.phases) {
      if (!phase.dueDate || phase.status === PHASE_STATUS.APPROVED) continue;
      const dueDate = addWorkingDays(phase.dueDate, days);
      const updated = await prisma.aiPmPhase.update({ where: { id: phase.id }, data: { dueDate } });
      Object.assign(phase, updated || { dueDate });
    }
    const set = { tasksMoved: moved, workingDays: days };
    if (ctx.aiProject.endDate) {
      const endDate = addWorkingDays(ctx.aiProject.endDate, days);
      await prisma.aiPmProject.update({ where: { id: ctx.aiProject.id }, data: { endDate } });
      ctx.aiProject.endDate = endDate;
      set.endDate = endDate.toISOString();
    }
    logChange(ctx, { entity: "plan", id: ctx.aiProject.id, set, why: `due dates now count from the hire: the expert joined ${days} working day(s) after the payment` });
    return moved;
  };

  const closeExpertSilence = async (ctx, userId) => {
    const result = await prisma.aiPmEscalation.updateMany({
      where: { aiProjectId: ctx.aiProject.id, status: ESCALATION_STATUS.OPEN, type: { in: EXPERT_SILENCE_TYPES } },
      data: { status: ESCALATION_STATUS.RESOLVED, pmDecision: "EXPERT_CHANGED", resolvedById: userId || null, resolvedAt: ctx.now },
    });
    const count = Number(result?.count || 0);
    if (count) logChange(ctx, { entity: "escalation", set: { status: ESCALATION_STATUS.RESOLVED, count }, why: "the expert was changed: decisions about the previous expert's silence are closed" });
    return count;
  };

  const sendExpertWelcome = async (ctx, { change }) => {
    const first = ctx.phases.find((phase) => phase.status !== PHASE_STATUS.APPROVED) || null;
    const doneTasks = ctx.tasks.filter((task) => COMPLETED_TASK_STATUSES.includes(task.status));
    // Round 5 (P4): never a step the client provides (or another role's step) as the expert's first task.
    const isExpertTask = typeof core.forExpert === "function" ? core.forExpert : () => true;
    const openTasks = first ? tasksOfPhase(ctx, first).filter((task) => !COMPLETED_TASK_STATUSES.includes(task.status) && isExpertTask(ctx, task)) : [];
    const firstTasks = openTasks.slice(0, ctx.rules.maxDailyTasks).map((task) => ({ id: task.id, title: task.title }));
    const joining = Boolean(change && (doneTasks.length || (first && ctx.phases.indexOf(first) > 0)));
    const files = await listSharedFiles({ prisma, projectId: ctx.aiProject.projectId, logger });
    const briefLines = briefLinesFor(ctx.project);
    const composed = await compose(
      ctx,
      "kickoff",
      {
        project: ctx.project,
        phases: ctx.phases.map((phase) => ({ name: phase.name, dueDate: phase.dueDate, order: phase.order })),
        firstTasks,
        person: ctx.freelancer,
        role: SENDER_ROLE.FREELANCER,
        joining,
        currentPhase: first ? { name: first.name, order: ctx.phases.indexOf(first) + 1 } : null,
        doneBefore: doneTasks.length > 0,
        // Hook for WS-B2 (inputs list): what the client already gave, so the welcome never asks for it again.
        receivedInputs: files,
      },
      SENDER_ROLE.FREELANCER
    );
    const block = expertJoinBlock({ t: ctx.t, project: ctx.project, briefLines, doneTitles: change ? doneTasks.map((task) => task.title) : [], files, change });
    const base = composed || {
      subject: ctx.t("subject.kickoff", { title: ctx.project.title }),
      body: ctx.t("kickoff.expert.intro", { name: firstNameOf(ctx.freelancer), project: theProjectName(ctx.project) }),
    };
    // round 5 (P3): files the client sent on WhatsApp before the hire.
    const whatsappFiles = await whatsappFilesOf(ctx.aiProject.projectId, ctx.aiProject.clientId);
    const filesLine = whatsappFiles > 0 ? ctx.t("expert.whatsapp_files", { count: String(whatsappFiles) }) : "";
    ctx.run.read.expertWelcome = { joining, files: files.length, briefLines: briefLines.length, done: doneTasks.length, whatsappFiles };
    const sent = await sendMessage(ctx, {
      kind: OUTBOX_KIND.KICKOFF,
      toRole: SENDER_ROLE.FREELANCER,
      toUserId: ctx.freelancer?.id,
      composed: { ...base, body: [base.body, block, filesLine].filter(Boolean).join("\n\n") },
      dedupeKey: `kickoff:freelancer:${ctx.freelancer?.id || "none"}`,
    });
    if (whatsappFiles > 0) {
      await sendMessage(ctx, {
        kind: OUTBOX_KIND.NOTE,
        toRole: "PM",
        toUserId: ctx.aiProject.humanPmId,
        composed: {
          subject: `[Catalance AI PM] Files from WhatsApp for ${ctx.project.title || "a project"}`,
          body: `The client of "${ctx.project.title || "this project"}" sent ${whatsappFiles} pictures or documents to the Catalance WhatsApp number before ${firstNameOf(ctx.freelancer)} joined. They are not in the project chat yet. Please add them to the project chat (or ask the client to share them there), so the expert has everything.`,
        },
        dedupeKey: `whatsapp-files:${ctx.freelancer?.id || "none"}`,
      });
    }
    return sent;
  };

  const sendClientNote = async (ctx, { change }) => {
    const label = ctx.t(clientLabelKey(ctx.project));
    return sendMessage(ctx, {
      kind: EXPERT_NOTICE,
      toRole: SENDER_ROLE.CLIENT,
      toUserId: ctx.client?.id,
      composed: {
        subject: ctx.t(change ? "subject.expert_changed" : "subject.expert_joined", { title: ctx.project.title }),
        body: ctx.t(change ? "expert.changed_client" : "expert.joined_client", { name: firstNameOf(ctx.client), expert: firstNameOf(ctx.freelancer), label }),
      },
      dedupeKey: `expert-joined:${ctx.freelancer?.id || "none"}`,
      // Only in the project chat: the hire and the change already notify the client by WhatsApp and email.
      channels: [CHANNEL.CHAT],
    });
  };

  const attachExpert = async (projectId, freelancerId, { mode = "hire", userId = null, reason = null, trigger = null } = {}) => {
    const pid = String(projectId || "").trim();
    const fid = String(freelancerId || "").trim();
    if (!pid || !fid) return { skipped: "missing_ids" };
    const row = await prisma.aiPmProject.findUnique({ where: { projectId: pid } });
    if (!row) return { skipped: "not_running" };
    return withLock(row.id, async () => {
      const aiProject = await prisma.aiPmProject.findUnique({ where: { id: row.id } });
      if (!aiProject) return { skipped: "not_running" };
      if (ENDED_STATUSES.includes(aiProject.status)) return { skipped: String(aiProject.status).toLowerCase() };
      if (aiProject.freelancerId === fid) return { skipped: "same_expert" };
      const waiting = isWaitingForExpert(aiProject);
      // A hire event on a project that already has its expert changes nothing (only "change" does).
      if (!waiting && mode !== "change") return { skipped: "has_expert" };
      const change = !waiting;
      const previous = aiProject.freelancerId || null;

      const project = await prisma.project.findUnique({ where: { id: pid }, select: { id: true, ownerId: true, managerId: true } });
      let chat;
      try {
        chat = await moveChat({ prisma, projectId: pid, ownerId: project?.ownerId || aiProject.clientId, fromFreelancerId: previous, toFreelancerId: fid });
      } catch (error) {
        chat = { moved: false, reason: "error", error: clip(error?.message || error, 200) };
        logger.warn?.(`[AI PM] could not move the project chat of ${pid}:`, error?.message || error);
      }
      const proposal = await prisma.proposal.findFirst({ where: { projectId: pid, status: "ACCEPTED", freelancerId: fid }, select: { id: true } });
      const at = new Date(nowFn()).toISOString();
      const settings = clone(aiProject.settings);
      const history = Array.isArray(settings.expertHistory) ? settings.expertHistory.slice(-9) : [];
      history.push({ freelancerId: fid, previousFreelancerId: previous, mode: change ? "change" : "hire", at, byId: userId || null, ...(reason ? { reason: clip(reason) } : {}) });
      const next = { ...settings, waitingForExpert: false, expertJoinedAt: at, expertHistory: history };
      if (change) {
        // The new expert starts fresh: no reminder or silence check carried over from the previous one.
        delete next.lastDailyTasks;
        delete next.lastReminderAt;
        delete next.lastStatusReplyAt;
        if (next.languages?.FREELANCER) {
          next.languages = { ...next.languages };
          delete next.languages.FREELANCER;
        }
      }
      const data = { freelancerId: fid, proposalRef: proposal?.id || aiProject.proposalRef || null, settings: next };
      // Started before a project manager was assigned (an admin stood in): the assigned one takes over now.
      if (settings.humanPmFallback && project?.managerId) {
        data.humanPmId = project.managerId;
        next.humanPmFallback = false;
      }
      await prisma.aiPmProject.update({ where: { id: aiProject.id }, data });

      const ctx = await loadContext(aiProject.id, {
        kind: RUN_KIND.MANUAL,
        trigger: trigger || (userId ? `user:${userId}` : change ? "expert_changed" : "expert_hired"),
      });
      return runWithLog(ctx, async () => {
        ctx.run.read.expert = { mode: change ? "change" : "hire", freelancerId: fid, previousFreelancerId: previous, chat };
        logChange(ctx, {
          entity: "project",
          id: aiProject.id,
          set: { freelancerId: fid, ...(data.humanPmId ? { humanPmId: data.humanPmId } : {}) },
          previousFreelancerId: previous,
          by: userId || null,
          why: change ? `the expert was changed${reason ? ` (${clip(reason, 200)})` : ""}` : "the expert was hired: the AI stops waiting for an expert",
        });
        if (chat?.moved) logChange(ctx, { entity: "chat", id: chat.conversationId || null, set: { service: chat.to }, from: chat.from, why: "the expert joins the same project chat, with its history" });
        const reanchored = change ? 0 : await reanchorDueDates(ctx, aiProject.startDate);
        const closedEscalations = change ? await closeExpertSilence(ctx, userId) : 0;
        await sendExpertWelcome(ctx, { change });
        await sendClientNote(ctx, { change });
        return { attached: true, mode: change ? "change" : "hire", freelancerId: fid, previousFreelancerId: previous, reanchored, closedEscalations, chatMoved: Boolean(chat?.moved) };
      });
    });
  };

  return { startAtPayment, retryStartAtPayment, attachExpert, checkWaitingForExpert, addWaitingLine, pendingStarts };
};
