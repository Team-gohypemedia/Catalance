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

  // WS-C: decisions (buttons per kind, bulk close, the problems queue, the workload card)
  // body: { action, date?, text?, note?, tellClient?, close? } (see backend decisions.js)
  escalationAction: (authFetch, escalationId, body) =>
    request(authFetch, `/ai-pm/escalations/${id(escalationId)}/action`, json("POST", body)),
  bulkResolve: (authFetch, ids, note) =>
    request(authFetch, "/ai-pm/escalations/bulk-resolve", json("POST", note ? { ids, note } : { ids })),
  listDecisions: (authFetch, status = "OPEN") => request(authFetch, `/ai-pm/decisions?status=${encodeURIComponent(status)}`),
  getWorkload: (authFetch) => request(authFetch, "/ai-pm/workload"),
  getDecisionActions: (authFetch) => request(authFetch, "/ai-pm/decision-actions"),
  // Payment tracker (staff: admin or the project's PM). projectId is the Catalance project id.
  getPayments: (authFetch, projectId) => request(authFetch, `/ai-pm/projects/${id(projectId)}/payments`),
  sendPaymentLink: (authFetch, projectId, sequence) =>
    request(authFetch, `/ai-pm/projects/${id(projectId)}/payments/send`, json("POST", { sequence })),
  cancelPaymentLink: (authFetch, projectId, linkId) =>
    request(authFetch, `/ai-pm/projects/${id(projectId)}/payments/links/${id(linkId)}/cancel`, json("POST", {})),
  // Round 4 (F): Send / Resend the link of one month of a monthly service
  sendMonthLink: (authFetch, projectId, periodNumber) =>
    request(authFetch, `/ai-pm/projects/${id(projectId)}/payments/months/${id(periodNumber)}/send`, json("POST", {})),
  // Payment plan of a service (Services → plan), for the SOP editor
  getServicePaymentPlan: (authFetch, serviceKey) => request(authFetch, `/ai-pm/payments/plans/${id(serviceKey)}`),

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
    // The Rules limit of change rounds per part: 0 = no limit (round 4); null: not sent by an older server.
    changeRoundsIncluded:
      record.changeRoundsIncluded !== null && record.changeRoundsIncluded !== undefined && Number.isInteger(Number(record.changeRoundsIncluded)) && Number(record.changeRoundsIncluded) >= 0
        ? Number(record.changeRoundsIncluded)
        : null,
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
  AWAITING_PAYMENT: "Waiting for the client's payment",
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

// WS-C: plain labels for every kind of decision (the problems queue filters by these).
export const ESCALATION_TYPE_LABELS = {
  FREELANCER_SILENT: "Expert not replying",
  EXPERT_TAKEOVER: "Expert silent: take over",
  WORK_SLIPPING: "Work running late",
  CLIENT_SILENT: "Client not replying",
  CLIENT_INPUT_LATE: "Waiting for the client's files",
  SCOPE_CHANGE: "Asked for extra work",
  QUALITY: "Quality complaint",
  MONEY: "Money question",
  REFUND_REQUEST: "Refund or cancel request", // WS-B1 (refund or cancel)
  PAYMENT_OVERDUE: "Payment overdue",
  UNCLEAR: "Needs a person",
  FOURTH_REVISION: "Extra round of changes",
  PHASE_READY: "Part approved: confirm in Catalance",
  DRAFTS_WAITING: "Drafts waiting",
  PROJECT_PAST_DUE: "Project past its end date",
  ALERT_FAILED: "Alert could not be sent",
  OTHER: "Other",
};

/** What the decision card shows as the last step taken (pmDecision). */
export const DECISION_STEP_LABELS = {
  confirm: "Confirmed the part",
  move_date: "Moved the date",
  tell_client: "Told the client",
  message_expert: "Messaged the expert",
  call_expert: "Called the expert",
  replace_expert: "Opened change expert",
  take_over: "Took over",
  approve_round: "Approved an extra round",
  say_no: "Said no to the client",
  quote: "Sent a quote",
  not_possible: "Told the client it is not possible",
  reply_client: "Replied to the client",
  reply_expert: "Replied to the expert",
  refund: "Opened the refund window",
  remind_client: "Reminded the client",
  close: "Closed",
  bulk_close: "Closed with others",
  auto_closed: "Closed by itself",
  ai_handled: "Handled by the AI alone", // round 5 (P2): Rules, Who handles each event
  APPROVED: "Approved",
  REJECTED: "Rejected",
  RESOLVED: "Closed",
  CONFIRMED: "Confirmed",
};

// The button catalog (GET /decision-actions) changes only when Rules or Messages change: kept for a minute.
let decisionCatalogCache = null;
export const loadDecisionCatalog = (authFetch, { fresh = false } = {}) => {
  const now = Date.now();
  if (!fresh && decisionCatalogCache && now - decisionCatalogCache.at < 60000) return decisionCatalogCache.promise;
  const promise = aiPmApi.getDecisionActions(authFetch).catch((error) => {
    decisionCatalogCache = null;
    throw error;
  });
  decisionCatalogCache = { at: now, promise };
  return promise;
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
  // WS-B1
  HOLDING: "Holding reply",
  CHANGE_CONFIRM: "Change noted",
  CHANGE_TASK: "Change for the freelancer",
  DELAY_NOTICE: "Update about a delay", // WS-C
  PM_REPLY: "Your reply",
  INPUT_REQUEST: "Ask client for files",
  INPUT_CHASE: "Remind client for files",
  PAYMENT_REQUEST: "Payment link",
  PAYMENT_REMINDER: "Payment reminder",
  HANDOVER: "Handover",
  THANKS: "Thank you",
};

export const PAYMENT_STATUS_LABELS = {
  UPCOMING: "Upcoming",
  DUE: "Due",
  LINK_SENT: "Link sent",
  PAID: "Paid",
  OVERDUE: "Overdue",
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

// ---- WS-A: alerts and operations (failed delivery log, retry, bulk settings, test projects, timeline) ----

const query = (params = {}) => {
  const entries = Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== "" && !(Array.isArray(value) && !value.length));
  if (!entries.length) return "";
  return `?${entries.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(Array.isArray(value) ? value.join(",") : String(value))}`).join("&")}`;
};

Object.assign(aiPmApi, {
  // { rows: [{ id, projectId, projectTitle, kind, toRole, toName, channels, status, subject, preview, createdAt, reasons, deliveries }], total, counts }
  listFailedDeliveries: (authFetch, { role, status, projectId, days, limit } = {}) =>
    request(authFetch, `/ai-pm/deliveries/failed${query({ role, status, projectId, days, limit })}`),
  // Sends a FAILED or PARTIAL message again (only the channels that failed): { ok, status, reasons, outbox }
  retryDelivery: (authFetch, outboxId) => request(authFetch, `/ai-pm/outbox/${id(outboxId)}/retry`, json("POST", {})),
  // { tried, fixed, stillFailing, results }
  retryAllDeliveries: (authFetch, { projectId, role } = {}) =>
    request(authFetch, "/ai-pm/deliveries/retry-all", json("POST", { ...(projectId ? { projectId } : {}), ...(role ? { role } : {}) })),
  // action: client_auto | client_draft | pause | resume | test_on | test_off → { action, results, counts }
  // extra: { endDate, tellClients } for "set_end_date".
  bulkProjects: (authFetch, projectIds, action, extra = {}) => request(authFetch, "/ai-pm/projects/bulk", json("POST", { projectIds, action, ...extra })),
  // { flags: { [aiProjectId]: { isTest, pastDue, failedAlerts } }, testProjectIds }
  getOpsFlags: (authFetch, { projectId } = {}) => request(authFetch, `/ai-pm/ops/flags${query({ projectId })}`),
  // [{ projectId, title, hasAi, aiStatus }]
  listTestProjects: (authFetch) => request(authFetch, "/ai-pm/test-projects"),
  // { events: [{ id, at, type, title, detail, status, statusText, channels, tone, actor }], counts, total }
  getTimeline: (authFetch, projectId, { types, limit } = {}) =>
    request(authFetch, `/ai-pm/projects/${id(projectId)}/timeline${query({ types, limit })}`),
});

Object.assign(ESCALATION_TYPE_LABELS, {
  DRAFTS_WAITING: "Client drafts waiting",
  PROJECT_PAST_DUE: "Past the end date",
  ALERT_FAILED: "Alerts not reaching anyone",
});

// round 8 (P1): a person asked for by the client, and an attempt to pay or talk outside Catalance
Object.assign(ESCALATION_TYPE_LABELS, {
  PERSON_REQUEST: "Asked for a person",
  POLICY_BREACH: "Pay or talk outside Catalance",
});

// A partly failed message did not reach everyone: it must not read as sent.
OUTBOX_STATUS_LABELS.PARTIAL = "Partly failed";

export const BULK_ACTION_LABELS = {
  client_auto: "Client messages: send automatically",
  client_draft: "Client messages: draft first",
  pause: "Pause the AI",
  resume: "Resume the AI",
  test_on: "Mark as test project",
  test_off: "Not a test project",
  set_end_date: "Set new end date",
};
// The fixed client texts (messenger FIXED_TEXT_KINDS), unless another part already named them.
for (const [kind, label] of Object.entries({
  HOLDING: "Holding reply",
  CHANGE_CONFIRM: "Change confirmed",
  INPUT_REQUEST: "Request for client input",
  INPUT_CHASE: "Reminder for client input",
  PAYMENT_REQUEST: "Payment link",
  PAYMENT_REMINDER: "Payment reminder",
  HANDOVER: "Handover",
  THANKS: "Thank you",
  DELAY_NOTICE: "Delay notice",
})) {
  if (!OUTBOX_KIND_LABELS[kind]) OUTBOX_KIND_LABELS[kind] = label;
}
