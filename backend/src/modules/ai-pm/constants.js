// Shared constants for the AI project manager (see CONTRACTS.md). Values come from the build spec.

export const TIMEZONE = "Asia/Kolkata"; // IST, UTC+05:30, no daylight saving
export const IST_OFFSET_MINUTES = 330;

// Working days Monday to Saturday (0 = Sunday), 9 am to 9 pm IST.
export const WORKING_DAYS = Object.freeze([1, 2, 3, 4, 5, 6]);
export const WORK_START_HOUR = 9;
export const WORK_END_HOUR = 21;

// Daily schedule (IST). The daily task message goes out at 10 am; one follow-up later in the day.
export const DAILY_RUN_HOUR = 10;
export const FOLLOWUP_HOUR = 15; // WS-C: "reminder at 3pm" (was 17)

// Policies from the spec.
export const MAX_REVISION_ROUNDS = 2; // change rounds included per phase (27 Dec fix plan); one more escalates and creates no task
export const ANSWER_SLA_WORKING_HOURS = 2;
export const CLIENT_SILENT_FIRST_ESCALATION_WORKING_DAYS = 2;
export const CLIENT_SILENT_SECOND_ESCALATION_DAYS = 5; // calendar days
export const FREELANCER_SILENT_WORKING_DAYS = 1; // after a reminder
export const TASK_LATE_ESCALATION_DAYS = 2;
export const MAX_DAILY_TASKS = 5;
// WS-C: silent expert. Same evening alert at this hour; then hours of silence (Sundays not counted).
export const SILENT_ESCALATION_HOUR = 19;
export const EXPERT_FIRM_REMINDER_HOURS = 48;
export const EXPERT_TAKEOVER_HOURS = 72;

export const AI_PM_SENDER_NAME = "Catalance AI PM";

export const PROJECT_STATUS = Object.freeze({ ACTIVE: "ACTIVE", PAUSED: "PAUSED", DELIVERED: "DELIVERED", STOPPED: "STOPPED" });
export const MESSAGE_MODE = Object.freeze({ DRAFT: "DRAFT", AUTO: "AUTO" });

export const PHASE_STATUS = Object.freeze({
  PENDING: "PENDING",
  IN_PROGRESS: "IN_PROGRESS",
  AWAITING_APPROVAL: "AWAITING_APPROVAL",
  APPROVED: "APPROVED",
  AWAITING_PAYMENT: "AWAITING_PAYMENT", // WS-D: the next part waits for the client's installment; no tasks go out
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
  // WS-B1 (client-replies.js): replies while a person decides, and client changes.
  HOLDING: "HOLDING", // short fixed holding reply (money, something new, a question the AI cannot answer, refund)
  CHANGE_CONFIRM: "CHANGE_CONFIRM", // "Noted. Your change was sent to the expert (change round 1 of 2)."
  CHANGE_TASK: "CHANGE_TASK", // the client's change sent to the expert right away, not only in the next morning's list
  EXPERT_NOTICE: "EXPERT_NOTICE", // WS-E: fixed client texts about the expert (waiting, joined, changed, none in time)
  DELAY_NOTICE: "DELAY_NOTICE", // WS-C: fixed delay texts to the client (Messages delay.*)
  PM_REPLY: "PM_REPLY", // WS-C: a project manager's own words from a decision card (never AI)
  // WS-B2: fixed texts asking the client for logo, photos, page text, access and the like.
  INPUT_REQUEST: "INPUT_REQUEST",
  INPUT_CHASE: "INPUT_CHASE",
  // WS-D: payment points and the end of the project (fixed, admin-editable texts; amounts computed by code).
  PAYMENT_REQUEST: "PAYMENT_REQUEST",
  PAYMENT_REMINDER: "PAYMENT_REMINDER",
  THANKS: "THANKS",
  HANDOVER: "HANDOVER",
  // Round 5 (P2): a PM alert addressed to one chosen person (a request for a person goes to the manager
  // of the project's service first), sent at once and never grouped with the project's other alerts.
  PERSON_ALERT: "PERSON_ALERT",
  // Round 5 (P5): fixed texts with amounts filled by code: the answer to a payment question
  // (money-answers.js) and the quote, link and notes of paid extra work (extras.js).
  MONEY_ANSWER: "MONEY_ANSWER",
  EXTRA_WORK: "EXTRA_WORK",
  // Round 5 (P3): the offer of a new expert when the expert is silent (client card with buttons) and the
  // invite to the offered expert (expert-replacement.js). Fixed texts, WhatsApp only.
  EXPERT_OFFER: "EXPERT_OFFER",
  // Round 8 (P1): the fixed warning to a person who tried to pay or talk outside Catalance (policy-breach.js),
  // project chat only (the chat is shared, so the client and the expert both see it).
  POLICY_WARNING: "POLICY_WARNING",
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
  REFUND_REQUEST: "REFUND_REQUEST", // WS-B1: the client asks for a refund or to cancel; a person decides (the AI never refunds)
  CLIENT_INPUT_LATE: "CLIENT_INPUT_LATE", // WS-B2: client has not sent files/access after the chases
  PAYMENT_OVERDUE: "PAYMENT_OVERDUE", // WS-D: the client has not paid after the last reminder
  OTHER: "OTHER",
  EXPERT_TAKEOVER: "EXPERT_TAKEOVER", // WS-C: expert silent 72 hours: the human PM takes over or replaces the expert
  PERSON_REQUEST: "PERSON_REQUEST", // round 5 (P2): the client or the expert asks for a person (person-request.js)
  POLICY_BREACH: "POLICY_BREACH", // round 8 (P1): the client or the expert tries to pay or talk outside Catalance (policy-breach.js)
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
