// Shared constants for the AI project manager (see CONTRACTS.md). Values come from the build spec.

export const TIMEZONE = "Asia/Kolkata"; // IST, UTC+05:30, no daylight saving
export const IST_OFFSET_MINUTES = 330;

// Working days Monday to Saturday (0 = Sunday), 9 am to 9 pm IST.
export const WORKING_DAYS = Object.freeze([1, 2, 3, 4, 5, 6]);
export const WORK_START_HOUR = 9;
export const WORK_END_HOUR = 21;

// Daily schedule (IST). The daily task message goes out at 10 am; one follow-up later in the day.
export const DAILY_RUN_HOUR = 10;
export const FOLLOWUP_HOUR = 17;

// Policies from the spec.
export const MAX_REVISION_ROUNDS = 3; // the 4th request escalates and creates no task
export const ANSWER_SLA_WORKING_HOURS = 2;
export const CLIENT_SILENT_FIRST_ESCALATION_WORKING_DAYS = 2;
export const CLIENT_SILENT_SECOND_ESCALATION_DAYS = 5; // calendar days
export const FREELANCER_SILENT_WORKING_DAYS = 1; // after a reminder
export const TASK_LATE_ESCALATION_DAYS = 2;
export const MAX_DAILY_TASKS = 5;

export const AI_PM_SENDER_NAME = "Catalance AI PM";

export const PROJECT_STATUS = Object.freeze({ ACTIVE: "ACTIVE", PAUSED: "PAUSED", DELIVERED: "DELIVERED", STOPPED: "STOPPED" });
export const MESSAGE_MODE = Object.freeze({ DRAFT: "DRAFT", AUTO: "AUTO" });

export const PHASE_STATUS = Object.freeze({
  PENDING: "PENDING",
  IN_PROGRESS: "IN_PROGRESS",
  AWAITING_APPROVAL: "AWAITING_APPROVAL",
  APPROVED: "APPROVED",
});

export const PAYMENT_STEP = Object.freeze({ NONE: "NONE", READY_FOR_PM: "READY_FOR_PM", CONFIRMED: "CONFIRMED" });

export const TASK_STATUS = Object.freeze({
  TODO: "TODO",
  IN_PROGRESS: "IN_PROGRESS",
  CLAIMED_DONE: "CLAIMED_DONE", // freelancer says done, not verified yet (no link, or link not checked)
  VERIFIED: "VERIFIED", // AI opened the link and saw the work; still Pending until the client approves
  APPROVED: "APPROVED", // client approved, but not yet live/delivered: still Pending
  COMPLETED: "COMPLETED", // verified + client approved (+ delivered)
  BLOCKED: "BLOCKED",
  CANCELLED: "CANCELLED",
});

/** Statuses that count as "Completed" on the record. Everything else not cancelled is "Pending". */
export const COMPLETED_TASK_STATUSES = Object.freeze([TASK_STATUS.COMPLETED]);
export const OPEN_TASK_STATUSES = Object.freeze([
  TASK_STATUS.TODO,
  TASK_STATUS.IN_PROGRESS,
  TASK_STATUS.CLAIMED_DONE,
  TASK_STATUS.BLOCKED,
]);

export const WAITING_ON = Object.freeze({ FREELANCER: "FREELANCER", CLIENT: "CLIENT", CATALANCE: "CATALANCE", NONE: "NONE" });

export const STATUS_REPLY = Object.freeze({ DONE: "DONE", PARTLY_DONE: "PARTLY_DONE", NOT_DONE: "NOT_DONE" });

export const VERIFICATION = Object.freeze({ VERIFIED: "VERIFIED", NOT_VERIFIED: "NOT_VERIFIED", COULD_NOT_OPEN: "COULD_NOT_OPEN" });

export const TAG_TYPE = Object.freeze({
  APPROVAL: "APPROVAL",
  CHANGE_REQUEST: "CHANGE_REQUEST",
  QUESTION: "QUESTION",
  BLOCKER: "BLOCKER",
  STATUS_REPLY: "STATUS_REPLY",
  MONEY: "MONEY", // payment, refund, price, cancelling: always escalate, never answer
  SCOPE_CHANGE: "SCOPE_CHANGE", // asks for something outside the approved proposal
  QUALITY: "QUALITY", // quality complaint / rejection
  OTHER: "OTHER",
});

export const SENDER_ROLE = Object.freeze({ CLIENT: "CLIENT", FREELANCER: "FREELANCER", CATALANCE: "CATALANCE", AI: "AI" });

export const CHANNEL = Object.freeze({ CHAT: "CHAT", WHATSAPP: "WHATSAPP", EMAIL: "EMAIL" });

export const OUTBOX_KIND = Object.freeze({
  KICKOFF: "KICKOFF",
  DAILY_TASKS: "DAILY_TASKS",
  REMINDER: "REMINDER",
  PROGRESS: "PROGRESS",
  APPROVAL_REQUEST: "APPROVAL_REQUEST",
  ESCALATION: "ESCALATION",
  ANSWER: "ANSWER",
  ASK_LINK: "ASK_LINK",
  NOTE: "NOTE",
});

export const OUTBOX_STATUS = Object.freeze({
  DRAFT: "DRAFT",
  QUEUED: "QUEUED",
  SENT: "SENT",
  PARTIAL: "PARTIAL",
  FAILED: "FAILED",
  DISCARDED: "DISCARDED",
  BLOCKED: "BLOCKED", // the safety guard refused it (budget/payout/margin/replacement/secrets)
});

export const ESCALATION_TYPE = Object.freeze({
  FREELANCER_SILENT: "FREELANCER_SILENT",
  WORK_SLIPPING: "WORK_SLIPPING",
  CLIENT_SILENT: "CLIENT_SILENT",
  SCOPE_CHANGE: "SCOPE_CHANGE",
  QUALITY: "QUALITY",
  MONEY: "MONEY",
  UNCLEAR: "UNCLEAR",
  FOURTH_REVISION: "FOURTH_REVISION",
  PHASE_READY: "PHASE_READY", // client approved a phase: human PM confirms it (payment step) in Catalance
  OTHER: "OTHER",
});

export const ESCALATION_STATUS = Object.freeze({ OPEN: "OPEN", APPROVED: "APPROVED", REJECTED: "REJECTED", RESOLVED: "RESOLVED" });

export const RUN_KIND = Object.freeze({
  START: "START",
  DAILY: "DAILY",
  FOLLOWUP: "FOLLOWUP",
  EVENT: "EVENT",
  PHASE: "PHASE",
  MANUAL: "MANUAL",
  SWEEP: "SWEEP",
});

export const isAiPmEnabled = (source = process.env) => String(source.AI_PM_ENABLED || "").trim().toLowerCase() === "true";

// Auto-start: the AI starts by itself on every paid project in progress with a hired expert (old ones
// included) when AI_PM_AUTO_START=true (and AI_PM_ENABLED=true). At most AUTO_START_BATCH projects
// start per 15-minute tick, so experts are not all messaged in the same minute.
export const AUTO_START_BATCH = 5;
export const isAiPmAutoStartEnabled = (source = process.env) =>
  isAiPmEnabled(source) && String(source.AI_PM_AUTO_START || "").trim().toLowerCase() === "true";
/** Client messages of auto-started projects: DRAFT (a person presses send) unless AI_PM_AUTO_START_CLIENT_MODE=AUTO. */
export const aiPmAutoStartClientMode = (source = process.env) =>
  String(source.AI_PM_AUTO_START_CLIENT_MODE || "").trim().toUpperCase() === MESSAGE_MODE.AUTO ? MESSAGE_MODE.AUTO : MESSAGE_MODE.DRAFT;
