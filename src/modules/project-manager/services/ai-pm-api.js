// API calls for the AI project manager (/api/ai-pm). Same pattern as pm-api.js: pass authFetch.

const readJson = async (response) => {
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(payload?.message || "Request failed");
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload?.data ?? null;
};

const request = async (authFetch, path, options = {}) => readJson(await authFetch(path, options));

const json = (method, body) => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body ?? {}),
});

const id = (value) => encodeURIComponent(String(value ?? ""));

export const aiPmApi = {
  getStatus: (authFetch) => request(authFetch, "/ai-pm/status"),
  sendTestMessage: (authFetch) => request(authFetch, "/ai-pm/test-message", json("POST", {})),
  listProjects: (authFetch) => request(authFetch, "/ai-pm/projects"),
  listEscalations: (authFetch, status = "OPEN") =>
    request(authFetch, `/ai-pm/escalations?status=${encodeURIComponent(status)}`),
  getRecord: (authFetch, projectId) => request(authFetch, `/ai-pm/projects/${id(projectId)}/record`),
  start: (authFetch, projectId, { clientMessageMode = "DRAFT" } = {}) =>
    request(authFetch, `/ai-pm/projects/${id(projectId)}/start`, json("POST", { clientMessageMode })),
  // Paid projects with a hired expert where the AI is not running yet: { autoStart, projects: [...] }
  listStartable: (authFetch) => request(authFetch, "/ai-pm/startable"),
  // Starts the AI on all of them in the background: { waiting, starting }
  startAll: (authFetch, { clientMessageMode = "DRAFT" } = {}) =>
    request(authFetch, "/ai-pm/start-all", json("POST", { clientMessageMode })),
  control: (authFetch, projectId, action) =>
    request(authFetch, `/ai-pm/projects/${id(projectId)}/${action}`, json("POST", {})),
  setModes: (authFetch, projectId, modes) =>
    request(authFetch, `/ai-pm/projects/${id(projectId)}/modes`, json("PATCH", modes)),
  editTask: (authFetch, projectId, taskId, patch) =>
    request(authFetch, `/ai-pm/projects/${id(projectId)}/tasks/${id(taskId)}`, json("PATCH", patch)),
  editPhase: (authFetch, projectId, phaseId, patch) =>
    request(authFetch, `/ai-pm/projects/${id(projectId)}/phases/${id(phaseId)}`, json("PATCH", patch)),
  addTask: (authFetch, projectId, fields) =>
    request(authFetch, `/ai-pm/projects/${id(projectId)}/tasks`, json("POST", fields)),
  runNow: (authFetch, projectId, kind) =>
    request(authFetch, `/ai-pm/projects/${id(projectId)}/run`, json("POST", { kind })),
  sendDraft: (authFetch, outboxId, body) =>
    request(authFetch, `/ai-pm/outbox/${id(outboxId)}/send`, json("POST", body ? { body } : {})),
  discardDraft: (authFetch, outboxId) => request(authFetch, `/ai-pm/outbox/${id(outboxId)}/discard`, json("POST", {})),
  resolveEscalation: (authFetch, escalationId, { decision, instruction }) =>
    request(
      authFetch,
      `/ai-pm/escalations/${id(escalationId)}/resolve`,
      json("POST", instruction ? { decision, instruction } : { decision })
    ),
  confirmPhasePayment: (authFetch, phaseId) =>
    request(authFetch, `/ai-pm/phases/${id(phaseId)}/confirm-payment`, json("POST", {})),

  // Admin SOP library
  listSops: (authFetch) => request(authFetch, "/ai-pm/sops"),
  saveSop: (authFetch, serviceKey, sop) => request(authFetch, `/ai-pm/sops/${id(serviceKey)}`, json("PUT", sop)),
  deleteSop: (authFetch, serviceKey) => request(authFetch, `/ai-pm/sops/${id(serviceKey)}`, { method: "DELETE" }),
  seedSops: (authFetch, overwrite = false) => request(authFetch, "/ai-pm/sops/seed", json("POST", { overwrite })),

  // Client (project owner)
  getClientProgress: (authFetch, projectId) => request(authFetch, `/ai-pm/client/projects/${id(projectId)}`),
  clientApprove: (authFetch, projectId, target) =>
    request(authFetch, `/ai-pm/client/projects/${id(projectId)}/approve`, json("POST", target)),
};

// ---- record helpers (the engine's getRecord shape, read defensively) ---------------------------------

const asArray = (value) => (Array.isArray(value) ? value : []);

/**
 * Normalises engine.getRecord output into
 * { ai, project, people, phases: [{ ...phase, tasks: [] }], escalations, outbox, runLogs }.
 * Tasks may arrive nested in phases or as a flat list with phaseId.
 */
export const normalizeAiPmRecord = (record) => {
  if (!record || typeof record !== "object") return null;
  const ai = record.aiProject || record.ai || record;
  const flatTasks = asArray(record.tasks);
  const phases = asArray(record.phases)
    .map((phase) => {
      const nested = asArray(phase.tasks);
      const tasks = (nested.length ? nested : flatTasks.filter((task) => task.phaseId === phase.id)).slice();
      tasks.sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0));
      return { ...phase, tasks };
    })
    .sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0));
  return {
    ai,
    project: record.project || {},
    people: record.people || {},
    phases,
    escalations: asArray(record.escalations),
    outbox: asArray(record.outbox),
    runLogs: asArray(record.runLogs || record.runs),
    summary: record.summary || null,
  };
};

export const TASK_STATUS_LABELS = {
  TODO: "To do",
  IN_PROGRESS: "In progress",
  CLAIMED_DONE: "Said done, no proof yet",
  VERIFIED: "Checked, waiting for client",
  APPROVED: "Client approved, not live yet",
  COMPLETED: "Completed",
  BLOCKED: "Stuck",
  CANCELLED: "Cancelled",
};

export const WAITING_ON_LABELS = {
  FREELANCER: "Waiting on freelancer",
  CLIENT: "Waiting on client",
  CATALANCE: "Waiting on Catalance",
  NONE: "",
};

export const PHASE_STATUS_LABELS = {
  PENDING: "Not started",
  IN_PROGRESS: "In progress",
  AWAITING_APPROVAL: "Waiting for client approval",
  APPROVED: "Client approved",
};

export const PROJECT_STATUS_LABELS = {
  ACTIVE: "Running",
  PAUSED: "Paused",
  DELIVERED: "Delivered",
  STOPPED: "Stopped",
};

export const VERIFICATION_LABELS = {
  VERIFIED: "Work checked",
  NOT_VERIFIED: "Work not found",
  COULD_NOT_OPEN: "Could not open link",
};

export const OUTBOX_STATUS_LABELS = {
  DRAFT: "Draft - waiting for you",
  QUEUED: "Will send in working hours",
  SENT: "Sent",
  PARTIAL: "Partly sent",
  FAILED: "Failed",
  DISCARDED: "Discarded",
  BLOCKED: "Blocked by safety check",
};

export const ESCALATION_TYPE_LABELS = {
  FREELANCER_SILENT: "Freelancer not replying",
  WORK_SLIPPING: "Work running late",
  CLIENT_SILENT: "Client not replying",
  SCOPE_CHANGE: "Asked for extra work",
  QUALITY: "Quality complaint",
  MONEY: "Money question",
  UNCLEAR: "Not clear",
  FOURTH_REVISION: "4th round of changes",
  PHASE_READY: "Phase approved - confirm in Catalance",
  OTHER: "Other",
};

export const OUTBOX_KIND_LABELS = {
  KICKOFF: "Kick-off",
  DAILY_TASKS: "Today's tasks",
  REMINDER: "Reminder",
  PROGRESS: "Progress update",
  APPROVAL_REQUEST: "Approval request",
  ESCALATION: "Escalation",
  ANSWER: "Answer",
  ASK_LINK: "Ask for link",
  NOTE: "Note",
};

export const TO_ROLE_LABELS = { FREELANCER: "Freelancer", CLIENT: "Client", PM: "You (PM)" };

export const formatDate = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};

export const formatDateTime = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
};

/** yyyy-mm-dd for <input type="date">. */
export const toDateInput = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};
