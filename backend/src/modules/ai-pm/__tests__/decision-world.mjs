// Test helper (not a test file): the REAL AI PM engine, messenger, plan store, chat reader and composer on
// the Test lab's in-memory world (brain/sandbox-world.js). No database, no network, nothing really sent:
// WhatsApp, email, notifications and chat broadcasts are captured. Used by decisions.test.mjs.
import { createAiPmEngine } from "../engine.js";
import { createComposer } from "../composer.js";
import { createChatReader } from "../chat-reader.js";
import { createMessenger } from "../messenger.js";
import { buildPlan, createPlanStore } from "../plan-builder.js";
import { createSopLibrary, getDefaultSops } from "../sop-library.js";
import { atIst } from "../clock.js";
import { createSandboxPrisma, seedSandboxProject } from "../brain/sandbox-world.js";
import { everyEventTo } from "../event-handling.js";

// Round 5 (P2): these tests are about the project manager's decisions and buttons, so by default every
// event of Rules → Who handles each event goes to the manager (the built-in table gives most events to the
// AI alone; event-handling.test.mjs covers that). `handling: null` keeps the built-in table.
const withHandling = (brain, mode) => (mode ? { ...(brain || {}), settings: { ...everyEventTo(mode), ...((brain && brain.settings) || {}) } } : brain);

export const quiet = { log() {}, info() {}, warn() {}, error() {}, debug() {} };

export const MON = "2027-01-04"; // a Monday
export const at = (key, hour = 10, minute = 0) => atIst(key, hour, minute);
const FAR = at("2027-03-31", 18);

// Round 3: tasks go to their lead role (the SOP's assignedRole, else the shared default: the expert). These
// tests are about decisions on the expert's work, so by default every step is marked as the expert's;
// `roles: false` keeps the steps without a role; `roles: "byPart"` gives part 1 to the client and part 4 to
// the project manager, as a project manager can in the SOP editor (parts 2 and 3 keep no role).
const roleOfPart = (roles, index) => (roles === "byPart" ? (index === 0 ? "CLIENT" : index === 3 ? "PROJECT_MANAGER" : null) : roles ? "FREELANCER" : null);
const customSopFrom = (sop, { roles = true } = {}) => {
  const phases = [...sop.phases].sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
  const phaseId = (phase, index) => String(phase.id ?? index + 1);
  return {
    phases: phases.map((phase, index) => ({ id: phaseId(phase, index), name: String(phase.name || `Part ${index + 1}`) })),
    tasks: phases.flatMap((phase, index) =>
      (phase.steps || []).map((step, stepIndex) => ({
        id: String(step.id ?? `${index + 1}_${stepIndex + 1}`),
        title: String(step.title || "Task"),
        phase: phaseId(phase, index),
        ...(roleOfPart(roles, index) ? { assignedRole: roleOfPart(roles, index) } : {}),
      }))
    ),
  };
};

/**
 * → { world, engine, people, captured, setTime, now, brain (settable), start(), aiProjectId, phases(),
 *     tasks(), activeTasks(), escalations(type?), outbox(filter?), chatMessages(), runLogs() }
 */
// round 5 (P3): `engineDeps` adds engine deps (for example the fake expert finder and expert change).
export const makeDecisionWorld = async ({ start = at(MON, 9, 55), brain = null, roles = true, composerLlm = null, handling = "manager", engineDeps = {} } = {}) => {
  let current = new Date(start);
  const now = () => new Date(current);
  const world = createSandboxPrisma({ now });
  const sops = getDefaultSops();
  const service = sops.find((sop) => sop.serviceKey === "website") || sops[0];
  const people = await seedSandboxProject(world, {
    title: "Bloom Bakery website",
    serviceKey: service.serviceKey,
    serviceName: service.name,
    description: "A sample website for Bloom Bakery: home, menu, gallery, contact.",
    deliverables: ["Home page", "Menu page", "Gallery", "Contact form"],
    customSop: customSopFrom(service, { roles }),
    hiredAt: at(MON, 9, 0),
  });
  await world.user.create({ data: { id: "other_pm", fullName: "Other PM", email: "other@example.com", role: "PROJECT_MANAGER", roles: ["PROJECT_MANAGER"] } });
  await world.user.create({ data: { id: "admin_1", fullName: "Admin", email: "admin@example.com", role: "ADMIN", roles: ["ADMIN"] } });

  const captured = { whatsapp: [], emails: [], notifications: [], chat: [] };
  const capture = {
    sendWhatsapp: async (...args) => {
      captured.whatsapp.push(args);
      return { ok: true, id: `wa_${captured.whatsapp.length}` };
    },
    sendWhatsappTemplate: async () => ({ delivered: true, messageId: "tpl" }),
    sendEmail: async (...args) => {
      captured.emails.push(args);
      return true;
    },
    notifyUser: async (...args) => {
      captured.notifications.push(args);
      return null;
    },
    emitChat: async (...args) => {
      captured.chat.push(args);
    },
  };
  const state = { brain };
  const engine = createAiPmEngine({
    prisma: world,
    llm: null,
    now,
    logger: quiet,
    sopLibrary: createSopLibrary({ prisma: { aiPmSop: { findMany: async () => [service] } }, logger: quiet }),
    buildPlan,
    planStore: createPlanStore({ prisma: world, now }),
    chatReader: createChatReader({ prisma: world, llm: null, logger: quiet }),
    verifier: { verify: async () => ({ result: "VERIFIED", note: "test", checkedAt: now() }) },
    composer: createComposer({ llm: composerLlm, logger: quiet }), // `composerLlm`: a fake AI for the wording only
    messenger: createMessenger({ prisma: world, now, logger: quiet, ...capture }),
    notifyUser: capture.notifyUser,
    emitChat: capture.emitChat,
    debounceMs: 0,
    getBrain: async () => withHandling(state.brain, handling),
    ...engineDeps,
  });

  const api = {
    world,
    engine,
    people,
    captured,
    state,
    now,
    aiProjectId: null,
    setTime: (value) => {
      current = new Date(value);
    },
    /** Starts the AI on the sample project and moves every date far ahead, so nothing is late by itself. */
    start: async ({ clientMessageMode = "AUTO" } = {}) => {
      const result = await engine.startProject(people.project.id, { userId: people.pm.id, clientMessageMode });
      api.aiProjectId = result.aiProjectId;
      for (const row of world.aiPmTask.rows) if (row.aiProjectId === api.aiProjectId) row.dueDate = FAR;
      for (const row of world.aiPmPhase.rows) if (row.aiProjectId === api.aiProjectId) row.dueDate = FAR;
      // WS-B2: steps that need the client start waiting on the client. These tests are about decisions,
      // so the client has sent everything already: those tasks are back with the expert.
      for (const row of world.aiPmTask.rows) {
        if (row.aiProjectId === api.aiProjectId && row.status === "BLOCKED" && row.waitingOn === "CLIENT") Object.assign(row, { status: "TODO", waitingOn: "FREELANCER" });
      }
      const ai = world.aiPmProject.rows.find((row) => row.id === api.aiProjectId);
      for (const entry of Object.values(ai?.settings?.clientInputs || {})) if (entry && typeof entry === "object") entry.status = "RECEIVED";
      return api.aiProjectId;
    },
    phases: () => world.aiPmPhase.rows.filter((row) => row.aiProjectId === api.aiProjectId).sort((a, b) => a.order - b.order),
    tasks: () => world.aiPmTask.rows.filter((row) => row.aiProjectId === api.aiProjectId).sort((a, b) => a.order - b.order),
    activePhase: () => api.phases().find((phase) => phase.status === "IN_PROGRESS"),
    activeTasks: () => {
      const phase = api.activePhase();
      return api.tasks().filter((task) => task.phaseId === phase?.id && ["TODO", "IN_PROGRESS", "CLAIMED_DONE"].includes(task.status));
    },
    escalations: (type) => world.aiPmEscalation.rows.filter((row) => row.aiProjectId === api.aiProjectId && (!type || row.type === type)),
    open: (type) => api.escalations(type).filter((row) => row.status === "OPEN"),
    outbox: (filter = {}) =>
      world.aiPmOutbox.rows.filter((row) => row.aiProjectId === api.aiProjectId && Object.entries(filter).every(([key, value]) => row[key] === value)),
    chatMessages: () => world.chatMessage.rows,
    runLogs: () => world.aiPmRunLog.rows.filter((row) => row.aiProjectId === api.aiProjectId),
    aiProject: () => world.aiPmProject.rows.find((row) => row.id === api.aiProjectId),
    /** A raw decision row, like the engine would write one. */
    addDecision: async (data) =>
      world.aiPmEscalation.create({
        data: {
          aiProjectId: api.aiProjectId,
          title: data.title || `${data.type} decision`,
          whatHappened: data.whatHappened || "Something happened.",
          decisionNeeded: data.decisionNeeded || "Decide.",
          status: "OPEN",
          dedupeKey: data.dedupeKey || `test:${data.type}:${Math.random().toString(36).slice(2)}`,
          ...data,
        },
      }),
  };
  return api;
};
