// Round 5 (P2): "Who handles each event" (Admin → AI PM Control → Rules → Who handles each event).
//
// Every time the AI PM used to call a person it raised a decision (AiPmEscalation row) and sent the
// project manager a WhatsApp and email alert. Now each kind of event has one setting:
//
//   "ai"       AI only: the row is still written (so dedupe, history and the Test lab see it) but closed at
//              once as handled by the AI (status RESOLVED, pmDecision "ai_handled"). Nobody is alerted.
//              The AI's own follow ups to the client and the expert carry on as before.
//   "ai_tell"  AI and tell the manager: the row stays OPEN in the manager's dashboard (and in the 09:00
//              morning summary counts) and the manager gets one in-app (bell) notice. No WhatsApp, no email.
//   "manager"  The manager: today's behaviour (OPEN row + WhatsApp and email alert).
//
// Safety floor: a client who was told "a person will reply" (a holding reply, or a fixed text that
// promises a call) is never left without one: "ai" then works like "ai_tell" for that row.
// Applies to every project from deploy; decisions that are already open are never closed by this.
//
// Round 8 (P1, senior's 4.1, user's decision): "AI only" means the AI handles it and it is only logged
// (the "Handled by the AI alone" row). The one exception that still reaches a person is the floor above:
// the client was told a person will reply. No caller may lift "AI only" on its own any more (the round 5
// rule that made the 72 hour takeover "AI and tell the manager" until the client said yes to a new expert
// is gone; decisions.js). The Test lab shows these rows as "Handled by the AI", not "Asked a person".
// A policy breach (policy-breach.js: pay or talk outside Catalance) always reaches the manager.
//
// API (stable, used by engine.js, ops-alerts.js, decisions.js and the P3 / P5 packages):
//   HANDLING                         { AI: "ai", AI_TELL: "ai_tell", MANAGER: "manager" }
//   EVENT_KEYS                       array of the event keys, with named entries too (EVENT_KEYS.REFUND)
//   EVENT                            { EXPERT_QUIET: "expert_quiet", ... } (same named entries)
//   EVENT_LABELS                     { expert_quiet: "Expert has not replied to the day's tasks", ... }
//   DEFAULT_HANDLING                 { expert_quiet: "ai", refund: "manager", ... }
//   settingKeyFor(eventKey)          "handleExpertQuiet" (the Rules setting key)
//   handlingFor(rules, eventKey)     → "ai" | "ai_tell" | "manager" (unknown key → "manager")
//   eventKeyForType(type, context)   → event key | null (context: { dedupeKey, eventKey })
//   decideHandling(rules, spec)      → { eventKey, handling, floored } the gate for one decision spec
//                                    spec.eventKey picks the event; spec.handling forces a mode (for a
//                                    caller that knows the AI cannot act, e.g. no price row fits)
//   handledByAiData(now, gate)       the row fields of an "AI only" decision
//   isHandledByAi(row) / handlingOfRow(rules, row)
//   everyEventTo(mode)               { handleExpertQuiet: mode, ... } (tests and "Reset")
//   eventHandlingFields()            the Rules fields (brain/settings.js)
//   createEventGate({ prisma, notifyUser, logger })  → { tellManager(...) } the in-app notice of "ai_tell"
//
// Not in the table (always as before): PHASE_READY (Rules → Project manager confirms each approval
// decides), DRAFTS_WAITING (drafts need a person to press Send) and ALERT_FAILED (no message anyway).

import { ESCALATION_STATUS, ESCALATION_TYPE } from "./constants.js";
import { resolvePmPerson } from "./contacts.js";

export const HANDLING = Object.freeze({ AI: "ai", AI_TELL: "ai_tell", MANAGER: "manager" });
const MODES = new Set(Object.values(HANDLING));

/** pmDecision of a decision the AI handled alone (status RESOLVED). */
export const HANDLED_BY_AI = "ai_handled";
/** Type of the in-app notice of "AI and tell the manager". */
export const INFO_NOTICE_TYPE = "ai_pm_info";
/** Decision type of "the client or expert asks for a person" (person-request.js). */
export const PERSON_REQUEST_TYPE = "PERSON_REQUEST";
/** Decision type of a dispute (not raised by the AI PM today; kept for when it is). */
export const DISPUTE_TYPE = "DISPUTE";
/** Round 8 (P1): decision type of an attempt to pay or talk outside Catalance (policy-breach.js). */
export const POLICY_BREACH_TYPE = "POLICY_BREACH";

const ALL = Object.freeze([HANDLING.AI, HANDLING.AI_TELL, HANDLING.MANAGER]);
const TOLD = Object.freeze([HANDLING.AI_TELL, HANDLING.MANAGER]); // events a person must always see
const OPTION_LABELS = Object.freeze({ ai: "AI only", ai_tell: "AI and tell the manager", manager: "The manager" });

// One row per event, in the order the Rules table shows them. `modes`: the choices offered.
// `promisesPerson`: the client's fixed text promises a person (the floor makes "ai" work like "ai_tell").
// prettier-ignore
const EVENTS = Object.freeze([
  { key: "expert_quiet", label: "Expert has not replied to the day's tasks", default: HANDLING.AI, help: "The same evening (Rules: Expert has not replied to the day's tasks by), and when an expert has written nothing for 2 days. AI only: the AI keeps chasing the expert and only logs it." },
  { key: "firm_reminder", label: "Firm reminder sent to a silent expert", default: HANDLING.AI, help: "The AI always sends the expert the firm reminder (Rules: Firm reminder to a silent expert after). This only chooses whether the manager hears about it." },
  { key: "expert_silent", label: "Expert silent for days (takeover)", default: HANDLING.AI, help: "After the takeover hours (Sundays not counted). The AI keeps chasing the expert and tells the client the project is being looked after, without blaming anyone. AI only: it is only logged. With The AI offers the client a new expert on, the client gets that offer first and this follows only when the client does not switch." },
  { key: "client_files_late", label: "Client has not sent files or access", default: HANDLING.AI, help: "After the reminders (Rules: Files and access from the client). The AI keeps reminding the client in the daily update and moves the expert's dates by the days lost. AI only: it is only logged." },
  { key: "client_silent", label: "Client has not replied about the work", default: HANDLING.AI, help: "Work or an approval waits for the client with no reply (Rules: Client has not looked at the work after), and a client who has written nothing for 7 days." },
  { key: "work_slipping", label: "Work is running late", default: HANDLING.AI, help: "Tasks late by the working days in Rules (A task is late enough to report after). The AI keeps them first in the expert's morning list. AI only: it is only logged." },
  { key: "past_end_date", label: "Project is past its end date", default: HANDLING.AI, help: "Checked once a day while the AI still runs the project. The AI keeps sending the daily tasks and updates." },
  { key: "payment_overdue", label: "Payment not made after the reminders", default: HANDLING.AI, help: "After the daily payment reminders (Rules: Payment reminders before a person is told), and a next month that is not paid. The reminders themselves always go out." },
  { key: "no_expert", label: "No expert joined in time", default: HANDLING.AI_TELL, modes: TOLD, promisesPerson: true, help: "The client is told our team will call them today, so a person always sees this one." },
  { key: "money_question", label: "Money question the AI cannot answer", default: HANDLING.AI, help: "A question about payments the AI could not answer from the project's own payment plan. When the client was told a person will reply, the manager always sees it in the dashboard." },
  { key: "outside_plan", label: "Client asks for work outside the plan", default: HANDLING.AI, help: "Something new that is not in the approved proposal, or one more change round than the limit. When the client was told our team will reply, the manager always sees it in the dashboard." },
  { key: "quality", label: "Client unhappy with the quality", default: HANDLING.AI, help: "The client rejects the same work again, or after the rework rounds in Rules. The AI keeps sending the rework to the expert." },
  { key: "refund", label: "Client asks for a refund or to cancel", default: HANDLING.MANAGER, modes: TOLD, promisesPerson: true, help: "The AI never refunds or cancels: a person always decides." },
  { key: "dispute", label: "Dispute about the project", default: HANDLING.MANAGER, modes: TOLD, promisesPerson: true, help: "A person always handles a dispute. The AI does not raise disputes today; this row is ready for when it does." },
  { key: "asks_for_person", label: "Client or expert asks for a person", default: HANDLING.MANAGER, modes: TOLD, promisesPerson: true, help: "Goes to the manager set for the project's service (Admin, Project Managers, Per service), else the project's own manager, else the default project manager in Alert contacts, else an admin. The person gets a short fixed reply." },
  // round 8 (P1, senior's 4.3): never "AI only": a person always sees an attempt to take payment or contact off Catalance.
  { key: "policy_breach", label: "Someone tries to pay or talk outside Catalance", default: HANDLING.MANAGER, modes: TOLD, help: "The client or the expert asks to pay directly (UPI, bank, cash, a discount to skip Catalance) or to talk outside the chat (a phone number, WhatsApp, email). The AI warns that person in the project chat (Messages, Pay or talk outside Catalance) and a person always sees it. Rules: Catch attempts to pay or talk outside Catalance." },
  { key: "blocker", label: "Expert says the work is blocked", default: HANDLING.AI_TELL, help: "Something only Catalance can sort out (things the client must send are asked from the client by the AI first)." },
  { key: "unclear", label: "A message the AI is not sure about", default: HANDLING.AI_TELL, help: "A message it could not place, a question it could not answer, an approval it cannot match, a work link it could not open, or a question still unanswered after the working hours in Rules." },
  { key: "handling_error", label: "The AI hit an error on a message", default: HANDLING.AI_TELL, help: "The AI could not finish handling a message because of an error." },
  { key: "safety_block", label: "A message stopped by the safety check", default: HANDLING.AI_TELL, help: "A message to the client or the expert was not sent because the safety check refused it. It waits in the outbox." },
  { key: "other", label: "Anything else the AI cannot finish", default: HANDLING.AI_TELL, help: "For example tasks to tick in Catalance by hand, or every part approved while the payment plan shows nothing due." },
]);

const BY_EVENT = new Map(EVENTS.map((event) => [event.key, event]));
const upperName = (key) => key.toUpperCase();

/** Named event keys: EVENT.REFUND === "refund". */
export const EVENT = Object.freeze(Object.fromEntries(EVENTS.map((event) => [upperName(event.key), event.key])));
/** The event keys in table order; also has the named entries (EVENT_KEYS.REFUND), so both uses work. */
export const EVENT_KEYS = Object.freeze(Object.assign(EVENTS.map((event) => event.key), EVENT));
export const EVENT_LABELS = Object.freeze(Object.fromEntries(EVENTS.map((event) => [event.key, event.label])));
export const DEFAULT_HANDLING = Object.freeze(Object.fromEntries(EVENTS.map((event) => [event.key, event.default])));

/** "asks_for_person" → "handleAsksForPerson" (the Rules setting key). */
export const settingKeyFor = (eventKey) =>
  `handle${String(eventKey || "")
    .split("_")
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join("")}`;

const modesOf = (event) => event?.modes || ALL;

/**
 * How this event is handled now: the Rules value (resolved settings or the stored ones), else the
 * default. An unknown event keeps today's behaviour ("manager").
 */
export const handlingFor = (rules, eventKey) => {
  const event = BY_EVENT.get(eventKey);
  if (!event) return HANDLING.MANAGER;
  const value = rules && typeof rules === "object" ? rules[settingKeyFor(eventKey)] : undefined;
  return MODES.has(value) && modesOf(event).includes(value) ? value : event.default;
};

// ------------------------------------------------------------------ which event a decision is

const startsWith = (key, prefix) => String(key || "").startsWith(prefix);

/**
 * The event of a decision: from its type and, where one type covers several events, its dedupeKey
 * (context.dedupeKey). context.eventKey wins when it names a known event. null = not in the table.
 */
export const eventKeyForType = (type, context = {}) => {
  if (context?.eventKey && BY_EVENT.has(context.eventKey)) return context.eventKey;
  const key = context?.dedupeKey || "";
  switch (String(type || "")) {
    case ESCALATION_TYPE.FREELANCER_SILENT:
      return EVENT.EXPERT_QUIET;
    case ESCALATION_TYPE.EXPERT_TAKEOVER:
      return EVENT.EXPERT_SILENT;
    case ESCALATION_TYPE.CLIENT_INPUT_LATE:
      return EVENT.CLIENT_FILES_LATE;
    case ESCALATION_TYPE.CLIENT_SILENT:
      return EVENT.CLIENT_SILENT;
    case ESCALATION_TYPE.WORK_SLIPPING:
      return EVENT.WORK_SLIPPING;
    case "PROJECT_PAST_DUE":
      return EVENT.PAST_END_DATE;
    case ESCALATION_TYPE.PAYMENT_OVERDUE:
      return EVENT.PAYMENT_OVERDUE;
    case ESCALATION_TYPE.MONEY:
      return EVENT.MONEY_QUESTION;
    case ESCALATION_TYPE.SCOPE_CHANGE:
    case ESCALATION_TYPE.FOURTH_REVISION:
      return EVENT.OUTSIDE_PLAN;
    case ESCALATION_TYPE.QUALITY:
      return EVENT.QUALITY;
    case ESCALATION_TYPE.REFUND_REQUEST:
      return startsWith(key, "no-expert") ? EVENT.NO_EXPERT : EVENT.REFUND;
    case DISPUTE_TYPE:
      return EVENT.DISPUTE;
    case PERSON_REQUEST_TYPE:
      return EVENT.ASKS_FOR_PERSON;
    case POLICY_BREACH_TYPE: // round 8 (P1)
      return EVENT.POLICY_BREACH;
    case ESCALATION_TYPE.UNCLEAR:
      return startsWith(key, "error:") ? EVENT.HANDLING_ERROR : EVENT.UNCLEAR;
    case ESCALATION_TYPE.OTHER:
      if (startsWith(key, "blocked:")) return EVENT.SAFETY_BLOCK;
      if (startsWith(key, "blocker:")) return EVENT.BLOCKER;
      if (startsWith(key, "month:overdue:")) return EVENT.PAYMENT_OVERDUE;
      return EVENT.OTHER;
    default:
      // PHASE_READY, DRAFTS_WAITING, ALERT_FAILED and anything new: not in the table, as before.
      return null;
  }
};

// The client already got "a person will reply" (client-replies.js withHeld / HELD_TRIED).
const HELD_RE = /^Sent the client a short holding reply \(a person will reply\)/;

/** True when the decision's client was promised a person (holding reply, or the event's fixed text). */
export const promisedPerson = (spec, eventKey = null) =>
  spec?.promisedPerson === true || HELD_RE.test(String(spec?.triedSoFar || "")) || Boolean(BY_EVENT.get(eventKey)?.promisesPerson);

// Round 5 (lead): a client message the AI handed to a person (client-replies withHeld: holding reply and a
// decision) was not answered by the AI, so "ai" can never close it, even when no holding reply went out
// (one was sent recently, or Rules holding replies are off). It still reaches the manager's dashboard.
const needsPerson = (spec) => spec?.needsPerson === true;

/**
 * The gate for one decision spec → { eventKey, handling, floored }.
 * spec.handling (a valid mode) is used as given; otherwise the Rules value of the spec's event. "ai" on a
 * decision whose client was promised a person becomes "ai_tell" (floored: true).
 */
export const decideHandling = (rules, spec = {}) => {
  const eventKey = eventKeyForType(spec?.type, { dedupeKey: spec?.dedupeKey, eventKey: spec?.eventKey });
  if (MODES.has(spec?.handling)) return { eventKey, handling: spec.handling, floored: false };
  if (!eventKey) return { eventKey: null, handling: HANDLING.MANAGER, floored: false };
  const handling = handlingFor(rules, eventKey);
  if (handling === HANDLING.AI && (promisedPerson(spec, eventKey) || needsPerson(spec))) return { eventKey, handling: HANDLING.AI_TELL, floored: true };
  return { eventKey, handling, floored: false };
};

/** The row fields of a decision the AI handles alone (closed at once, nobody alerted). */
export const handledByAiData = (now, gate = {}) => ({
  status: ESCALATION_STATUS.RESOLVED,
  pmDecision: HANDLED_BY_AI,
  pmInstruction: `Handled by the AI alone (Rules, Who handles each event: ${EVENT_LABELS[gate.eventKey] || "this event"} is set to AI only). Nobody was alerted.`,
  resolvedAt: now instanceof Date ? now : new Date(now || Date.now()),
});

export const isHandledByAi = (row) => row?.pmDecision === HANDLED_BY_AI;

/** How a stored decision is handled (for dashboards): "ai" for rows the AI closed, else the gate now. */
export const handlingOfRow = (rules, row) => {
  if (isHandledByAi(row)) return HANDLING.AI;
  return decideHandling(rules, { type: row?.type, dedupeKey: row?.dedupeKey, triedSoFar: row?.triedSoFar }).handling;
};

/** Every event set to one mode where it is offered ({ handleExpertQuiet: "manager", ... }). */
export const everyEventTo = (mode) =>
  Object.fromEntries(EVENTS.map((event) => [settingKeyFor(event.key), modesOf(event).includes(mode) ? mode : event.default]));

/** The Rules fields of the table (group "who"), one "choice" per event. */
export const eventHandlingFields = (group = "who") =>
  EVENTS.map((event) => ({
    key: settingKeyFor(event.key),
    group,
    type: "choice",
    label: event.label,
    help: event.help,
    default: event.default,
    options: modesOf(event).map((value) => ({ value, label: OPTION_LABELS[value] })),
    event: event.key,
  }));

// ------------------------------------------------------------------ "AI and tell the manager": the notice

const clip = (value, max) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

/**
 * deps: prisma (users, projects), notifyUser (in-app only: bell + socket; null = no notice), logger.
 * tellManager({ aiProject, project, rules, row, userId }) → { notified, userId }: one in-app notice to the
 * person a PM alert of this project goes to now (contacts.js), or to `userId` when given. Never throws.
 */
export const createEventGate = ({ prisma, notifyUser = null, logger = console } = {}) => {
  const tellManager = async ({ aiProject, project = null, rules = null, row, userId = null } = {}) => {
    if (typeof notifyUser !== "function" || !row) return { notified: false, userId: null };
    try {
      let personId = userId || null;
      if (!personId) personId = (await resolvePmPerson({ prisma, aiProject, rules }))?.user?.id || null;
      if (!personId) return { notified: false, userId: null };
      const projectId = project?.id || aiProject?.projectId || null;
      const eventKey = eventKeyForType(row.type, { dedupeKey: row.dedupeKey, eventKey: row.eventKey });
      await notifyUser(personId, {
        type: INFO_NOTICE_TYPE,
        title: clip(`For your information: ${row.title || "the AI handled an event"}`, 120),
        message: clip(`${project?.title ? `${project.title}: ` : ""}${row.whatHappened || ""} The AI keeps handling it; the decision is open in your dashboard if you want to step in.`, 300),
        data: {
          projectId,
          aiProjectId: aiProject?.id || row.aiProjectId || null,
          escalationId: row.id || null,
          event: eventKey,
          handling: HANDLING.AI_TELL,
          link: projectId ? `project-manager/projects/${projectId}` : "project-manager",
          inAppOnly: true,
        },
      });
      return { notified: true, userId: personId };
    } catch (error) {
      logger.warn?.("[AI PM] could not send the in-app notice:", error?.message || error);
      return { notified: false, userId: null };
    }
  };
  return { tellManager };
};
