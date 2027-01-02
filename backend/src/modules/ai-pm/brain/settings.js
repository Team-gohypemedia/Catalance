// Rules and timings admins can change for the AI project manager (Admin → AI PM Control → Rules).
// Stored in the training as content.settings, only the values that differ from the defaults, so a
// default improved in code reaches everyone who did not change it.
//
//   AI_PM_SETTINGS_FIELDS          what the admin page shows: group, type, label, help, range
//   DEFAULT_AI_PM_SETTINGS         the built-in values (the same numbers as constants.js)
//   resolveAiPmSettings(stored)    → every setting, defaults filled in (what the engine reads)
//   validateAiPmSettings(input)    → { stored, errors } (stored = only the changed, valid values)
//
// Locked (code only, never a setting): working days (Monday to Saturday), the time zone, messages to
// the Catalance team, and every money, scope, deadline and expert rule. Amounts always come from the
// project's payment plan (code); Rules only choose whether a person confirms approvals and how many
// payment reminders go out (WS-D).

import {
  ANSWER_SLA_WORKING_HOURS,
  CLIENT_SILENT_FIRST_ESCALATION_WORKING_DAYS,
  CLIENT_SILENT_SECOND_ESCALATION_DAYS,
  DAILY_RUN_HOUR,
  EXPERT_FIRM_REMINDER_HOURS,
  EXPERT_TAKEOVER_HOURS,
  FOLLOWUP_HOUR,
  MAX_DAILY_TASKS,
  MAX_REVISION_ROUNDS,
  SILENT_ESCALATION_HOUR,
  TASK_LATE_ESCALATION_DAYS,
  WORK_END_HOUR,
  WORK_START_HOUR,
} from "../constants.js";
// WS-A: alert contacts and the AI writing model (validation helpers are pure).
import { checkEmailList, checkPhoneList, checkUserId } from "../contacts.js";
import { aiModelOptions } from "../model-picker.js";
import { NO_CHANGE_LIMIT } from "../change-limit.js";
import { eventHandlingFields } from "../event-handling.js"; // round 5 (P2): Who handles each event

export const AI_PM_SETTINGS_GROUPS = Object.freeze([
  { id: "schedule", title: "Working hours and daily rhythm", description: "When the AI sends the morning tasks and the reminder, and the hours messages may go out (India time, Monday to Saturday)." },
  { id: "messages", title: "Messages and language", description: "How and where the AI writes to clients and experts." },
  { id: "ai", title: "How the AI thinks", description: "How much the AI decides on its own and when it asks a person instead." },
  { id: "escalations", title: "When to call a person", description: "When each event happens. Whether a person hears about it is set in Who handles each event, just below." },
  // round 5 (P2)
  { id: "who", title: "Who handles each event", description: "For each event: \"AI only\" (the AI handles it alone and only logs it as Handled by the AI in the project's decisions: nobody is alerted and nothing waits in Problems; only when the client was told a person will reply does a person still see it), \"AI and tell the manager\" (the AI handles it, and the manager sees it in the dashboard and gets a notice in the app, no WhatsApp) or \"The manager\" (a decision with a WhatsApp and email alert, as before). Applies to every project, running ones too. Decisions that are already open stay open." },
  // WS-A
  { id: "alerts", title: "Alert contacts", description: "Who gets the AI's alerts and decisions on WhatsApp and email. Each project's own project manager always comes first." },
  // WS-E
  { id: "start", title: "Starting a project", description: "When the AI starts on a paid project, and what happens while the client waits for an expert." },
  // WS-C
  { id: "decisions", title: "Decision buttons", description: "Which buttons the project manager sees on a decision. The other buttons of each decision are always shown." },
  // WS-B2
  { id: "inputs", title: "Files and access from the client", description: "How the AI reminds the client about the logo, photos, page text or access a step needs (SOP steps marked \"Needs the client\")." },
  // WS-D
  { id: "payments", title: "Approvals and payments", description: "What happens when the client approves a part, and the payment link the client gets at each payment point (amounts come from the project's payment plan, never from the AI)." },
]);

const CHANNELS = Object.freeze([
  { value: "CHAT", label: "Project chat" },
  { value: "WHATSAPP", label: "WhatsApp" },
  { value: "EMAIL", label: "Email" },
]);

// round 5 (P3): what an expert card shows on WhatsApp (the name is always shown).
export const EXPERT_CARD_FIELD_OPTIONS = Object.freeze([
  { value: "PHOTO", label: "Photo" },
  { value: "HEADLINE", label: "Headline" },
  { value: "RATING", label: "Rating and reviews" },
  { value: "PROJECTS", label: "Projects done" },
  { value: "PAST_WORK", label: "Past work links" },
  { value: "DELIVERY", label: "Delivery time" },
]);
export const EXPERT_CARD_FIELDS = Object.freeze(EXPERT_CARD_FIELD_OPTIONS.map((option) => option.value));

const f = (key, group, type, label, help, extra = {}) => ({ key, group, type, label, help, ...extra });

// prettier-ignore
export const AI_PM_SETTINGS_FIELDS = Object.freeze([
  // ------------------------------------------------------------ schedule
  f("dailyRunHour", "schedule", "hour", "Morning tasks are sent at", "The AI reads the chats, checks the work and sends each expert the day's tasks and each client the daily update.", { default: DAILY_RUN_HOUR, min: 7, max: 14 }),
  f("followupHour", "schedule", "hour", "Afternoon reminder at", "Experts who have not replied about today's tasks get one reminder.", { default: FOLLOWUP_HOUR, min: 12, max: 20 }),
  f("workStartHour", "schedule", "hour", "Messages may go out from", "Messages to clients and experts written outside these hours wait until the next working morning. Messages to the Catalance team are never held.", { default: WORK_START_HOUR, min: 6, max: 12 }),
  f("workEndHour", "schedule", "hour", "Messages may go out until", "", { default: WORK_END_HOUR, min: 17, max: 23 }),
  f("maxDailyTasks", "schedule", "integer", "Most tasks in one morning list", "The AI picks the most important ones: client changes first, then tasks left from yesterday, then late tasks, then the next steps.", { default: MAX_DAILY_TASKS, min: 1, max: 10 }),

  // ------------------------------------------------------------ messages
  f("language", "messages", "choice", "Language of the messages", "\"Each person's language\" writes in English, Hindi or Hinglish, matching how the person writes in the chat.", { default: "en", options: [{ value: "en", label: "Always English" }, { value: "auto", label: "Each person's language" }] }),
  f("progressWhenNoNews", "messages", "boolean", "Send the client a daily update even when nothing changed", "When off, the client hears from the AI only when something moved or when they need to look at something.", { default: true }),
  f("newProjectClientMode", "messages", "choice", "Client messages on new projects", "\"A person checks first\" keeps every client message as a draft until a Catalance project manager sends it. Projects already running keep their own setting.", { default: "DRAFT", options: [{ value: "DRAFT", label: "A person checks first" }, { value: "AUTO", label: "Send automatically" }] }),
  f("expertChannels", "messages", "channels", "Where experts get messages", "At least one. The project chat keeps the full history.", { default: ["CHAT", "WHATSAPP", "EMAIL"], options: CHANNELS }),
  f("clientChannels", "messages", "channels", "Where clients get messages", "At least one.", { default: ["CHAT", "WHATSAPP", "EMAIL"], options: CHANNELS }),
  // WS-F3: project chat privacy (read by backend/src/lib/chat-contact-privacy.js, not by the engine).
  f("hideChatContacts", "messages", "boolean", "Hide contact details in the project chat", "Phone numbers, emails, UPI ids, WhatsApp or Telegram links and outside payment links that a client or an expert types in the project chat show as [hidden] to the client and the expert, so the work stays on Catalance. The Catalance team still sees the full message. Messages from the team and the AI are never hidden, and saved messages are never changed.", { default: true }),

  // ------------------------------------------------------------ ai
  f("aiWriting", "ai", "boolean", "Let the AI improve the wording", "The AI rewrites the fixed messages in your style (Teach → Style) and in the person's language. Its version is used only when it keeps every task, link and number and passes the safety check; otherwise the fixed message is sent.", { default: true }),
  f("answerQuestions", "ai", "boolean", "Let the AI answer questions", "The AI answers only from the project details and your knowledge (FAQs, notes). When it cannot, or when this is off, the question goes to a person.", { default: true }),
  f("confidence", "ai", "number", "How sure the AI must be before it acts on a message", "Below this, the message goes to a person instead. Higher means the AI asks more often.", { default: 0.5, min: 0.3, max: 0.9, step: 0.05, format: "percent" }),

  // ------------------------------------------------------------ escalations
  // Round 4: "No limit" (0) is the default and is on for every project, running ones too. The key is new
  // (it was maxRevisionRounds), so a number saved before is not used any more; the engine still reads
  // rules.maxRevisionRounds (resolveAiPmSettings copies it). See change-limit.js.
  f("changeRoundsLimit", "escalations", "integer", "Change rounds included in each part", "\"No limit\": the client can ask for changes until they approve the part, and no message mentions a number of rounds. With a number, one more change request than this goes to a person, who decides about an extra round. Rework never counts.", { default: NO_CHANGE_LIMIT, min: 0, max: 10, zeroLabel: "No limit", suggested: MAX_REVISION_ROUNDS }),
  f("clientSilentWorkingDays", "escalations", "integer", "Client has not looked at the work after (working days)", "First alert to the project manager.", { default: CLIENT_SILENT_FIRST_ESCALATION_WORKING_DAYS, min: 1, max: 10 }),
  f("clientSilentSecondDays", "escalations", "integer", "Second alert after (calendar days)", "Must be later than the first alert.", { default: CLIENT_SILENT_SECOND_ESCALATION_DAYS, min: 2, max: 30 }),
  f("taskLateDays", "escalations", "integer", "A task is late enough to report after (working days)", "All late tasks of a project are shown in one decision, which closes by itself when nothing is late any more. Who hears about it: Who handles each event, Work is running late.", { default: TASK_LATE_ESCALATION_DAYS, min: 1, max: 14 }),
  f("answerSlaWorkingHours", "escalations", "integer", "A question nobody answered goes to a person after (working hours)", "", { default: ANSWER_SLA_WORKING_HOURS, min: 1, max: 12 }),

  // ------------------------------------------------------------ WS-A: alerts, operations, AI model
  f("alertDefaultPmId", "alerts", "user", "Default project manager", "Gets the alerts of projects that have no project manager assigned. A project's own project manager always gets its alerts first. To let a project manager open a project's page too, assign them in Admin → Projects (Change Project Manager).", { default: "" }),
  f("alertTeamPhones", "alerts", "phones", "Team WhatsApp numbers", "Alerts go here when the project manager has no WhatsApp number or the message to them fails. Up to 5 numbers with the country code (a 10-digit Indian number gets 91 in front).", { default: [], max: 5 }),
  f("alertTeamEmails", "alerts", "emails", "Team emails", "Alerts go here when the project manager has no email address. Up to 5.", { default: [], max: 5 }),
  f("alertCopyTeam", "alerts", "boolean", "Also send every alert to the team", "When on, the team numbers and emails above get a copy of every alert, not only when the project manager cannot be reached.", { default: false }),
  f("draftAlertHours", "escalations", "integer", "Tell the project manager when a client draft waits longer than (hours)", "Once a day per project, during working hours, with how many drafts wait and the oldest one's age.", { default: 2, min: 1, max: 24 }),
  f("pastDueAlerts", "escalations", "boolean", "Tell the project manager every day when a project is past its end date", "While the AI still runs a project whose planned end date (or last part's due date) has passed.", { default: true }),
  f("aiModel", "ai", "model", "AI writing model", "The AI model that reads the chats, writes the messages and checks the work. The Test lab uses the model of the training it runs, so you can compare the draft with the live one before you publish.", { default: "", options: aiModelOptions() }),
  // ------------------------------------------------------------ WS-B1: client replies and changes
  f("holdingReplies", "messages", "boolean", "Reply to the client while a person decides", "When a Catalance person must decide (money, something new, a question the AI cannot answer, a refund), the client gets a short holding reply within minutes. The texts are in Messages → Replies while a person decides.", { default: true }),
  f("holdingReplyGapMinutes", "messages", "integer", "Same kind of holding reply at most once in (minutes)", "When the client sends several messages in a row, one holding reply covers them.", { default: 60, min: 10, max: 480 }),
  f("sendChangesRightAway", "messages", "boolean", "Send a client's change to the expert right away", "In working hours the expert gets the change at once (outside them at the next opening), and it is also first in the next morning's list. When off, it waits for the morning list.", { default: true }),
  f("reworkRoundsBeforeAlert", "escalations", "integer", "Rework rounds before a person is asked", "Rework (the work did not match the brief or earlier feedback) never uses the client's change rounds. When the same feedback comes back this many times, or after this many rework rounds in one part, the project manager gets a Quality decision.", { default: 3, min: 1, max: 10 }),
  // ------------------------------------------------------------ start (WS-E)
  f("startAtPayment", "start", "boolean", "Start the AI as soon as the client pays the first 20%", "Within minutes of the first payment, on the website or on WhatsApp. If no expert is hired yet, the AI sends the client the welcome and waits for the expert: no tasks and no expert checks until the hire. Test projects, later payments and projects where the AI was paused or stopped are never started.", { default: true }),
  f("noExpertRefundHours", "start", "integer", "No expert yet after (hours from the payment)", "The client gets the fixed message \"Waiting for the expert: no expert in time\" (they can ask for the 20% back or wait) and the project manager gets a refund decision. The refund itself is always done by a person.", { default: 48, min: 12, max: 168 }),
  // WS-C: silent expert ladder, client told when a date moves, decision buttons
  f("silentEscalationHour", "escalations", "hour", "Expert has not replied to the day's tasks by", "Checked the same evening. Who hears about it: Who handles each event, Expert has not replied to the day's tasks. Must be after the afternoon reminder.", { default: SILENT_ESCALATION_HOUR, min: 13, max: 23 }),
  f("expertFirmReminderHours", "escalations", "integer", "Firm reminder to a silent expert after (hours)", "Counted from the first task message the expert did not answer, Sundays not counted. Whether the project manager is told: Who handles each event, Firm reminder sent to a silent expert.", { default: EXPERT_FIRM_REMINDER_HOURS, min: 12, max: 120 }),
  f("expertTakeoverHours", "escalations", "integer", "Takeover of a silent expert after (hours)", "The client is told the project is being looked after (no blame). Who handles the takeover: Who handles each event, Expert silent for days (AI only: it is only logged). With The AI offers the client a new expert on, the client gets that offer first. Must be later than the firm reminder.", { default: EXPERT_TAKEOVER_HOURS, min: 24, max: 240 }),
  f("tellClientWhenDateMoves", "escalations", "boolean", "Tell the client when a part's date moves later", "When a project manager moves the due date of a part to a later day, the client gets a short note with the new date.", { default: true }),
  f("showCallExpert", "decisions", "boolean", "Show \"Call the expert\"", "Shows the expert's phone number to the project manager so they can call. Every call press is logged.", { default: true }),
  f("showReplaceExpert", "decisions", "boolean", "Show \"Replace the expert\"", "Opens the change expert window on the project page.", { default: true }),
  f("showRefund", "decisions", "boolean", "Show \"Refund\"", "On money and refund decisions: opens the refund window on the project page. People decide every refund.", { default: true }),
  // ------------------------------------------------------------ WS-B2: files and access from the client
  f("inputChaseWorkingDays", "inputs", "integer", "Remind the client after (working days)", "Counted from the last time the client was asked. The reminder goes out with the morning run.", { default: 1, min: 1, max: 5 }),
  f("inputMaxChases", "inputs", "integer", "Reminders before a person is asked", "After this many reminders, and once the date the client was given has passed, a decision follows Who handles each event, Client has not sent files or access. Meanwhile the expert's dates move by the days lost.", { default: 2, min: 0, max: 5 }),
  f("expertDueDates", "messages", "boolean", "Show due dates to the expert", "Each task in the morning list, the reminder and the first message shows when it is due, in plain words (\"by 6pm today\", \"by Thursday\"). Only the task's own date is shown; the AI never makes up a date.", { default: true }),
  // ------------------------------------------------------------ payments (WS-D)
  f("pmConfirmsApproval", "payments", "boolean", "Project manager confirms each approval", "Off: the client's approval completes the part in Catalance at once and the next payment becomes due. On: a Catalance project manager must press Confirm first (Decisions).", { default: false }),
  f("paymentReminderDays", "payments", "integer", "Payment reminders before a person is told (days)", "After the payment link, the client gets one reminder each working morning, up to this many. Then the project manager gets a \"Payment not made\" decision.", { default: 5, min: 1, max: 14 }),
  // round 5 (P1): one approval per part, one morning message, the handover offer
  f("clientApproves", "payments", "choice", "Client approves", "\"Once for each part\": when every task of a part is checked, the client gets one message with all its links and one approval that completes the whole part (and sends the payment link or the handover when one is due). An approval before the part is ready gets a short reply and changes nothing. \"Each task\": the client is asked to approve every task as soon as it is checked. Applies to running projects too.", { default: "per_phase", options: [{ value: "per_phase", label: "Once for each part" }, { value: "per_task", label: "Each task" }] }),
  f("morningIncludes", "messages", "channels", "What the morning message includes", "The client gets one message each working morning with the ticked parts, built from where the project stands at that moment. The payment part always comes first and is never shortened or reworded, and it goes out even when client messages wait for a person's check (then the work update stays a draft on its own). Anything not ticked goes as its own message, as before.", { default: ["INPUTS", "PAYMENT", "PROGRESS"], options: [{ value: "INPUTS", label: "Files needed" }, { value: "PAYMENT", label: "Payment due" }, { value: "PROGRESS", label: "Work update" }], minOneMessage: "Keep at least one part in the morning message." }),
  f("handoverOffer", "payments", "boolean", "Offer another service at handover", "When on, the handover message ends with one offer for the next service (Messages → Handover). When off, the handover has the final links, the short guide, where the logins are, and the review link only.", { default: false }),
  // round 5 (P2): Who handles each event, one choice per event (event-handling.js; keys handleExpertQuiet, ...)
  ...eventHandlingFields("who"),
  // round 5 (P3): the expert cards after the first payment, "Let us choose", and the AI's offer of a new expert
  f("expertCardFields", "start", "channels", "What an expert card shows", "The expert cards the client gets on WhatsApp right after the first payment, and the card of a new expert the AI offers. The name is always shown. How many cards: Admin, Expert rules, Matching rules, How many experts to show.", { default: [...EXPERT_CARD_FIELDS], options: EXPERT_CARD_FIELD_OPTIONS, minOneMessage: "Keep at least one detail on the card." }),
  f("autoChooseHours", "start", "integer", "The AI sends the requests itself when the client has not chosen after (hours)", "Right after the first payment the client gets the top expert cards and a \"Let us choose\" button. When they tap it, or have sent no request after these hours, the AI sends the requests to the best matches itself. Never between 9pm and 9am, and never when the team has taken the chat over, the client sent STOP or an expert is already hired. The button texts are in Bot Control, Messages, Experts after payment.", { default: 12, min: 0, max: 48, zeroLabel: "Only when the client taps" }),
  f("aiOffersNewExpert", "escalations", "boolean", "The AI offers the client a new expert when the expert is silent", "Off by default. When on, after the hours below the AI shows the client one matched expert with three buttons: Switch, Keep waiting, Talk to a person. Nothing changes until the client taps Switch and that expert accepts. Then the new expert joins the same project chat with the brief and the files, and gets only the share of the parts not approved yet. Money already paid out is never touched. Only silences that start after this is switched on count. When on, this offer replaces the takeover: no takeover while the offer waits for its hours, is with the client, or the client said yes. The takeover follows Who handles each event (Expert silent for days) only when the client does not switch: Keep waiting, Talk to a person, no answer in time, or no matched expert free.", { default: false }),
  f("newExpertOfferHours", "escalations", "integer", "Offer a new expert after (hours of silence)", "Counted from the first task message the expert did not answer, Sundays not counted. The takeover waits for this offer, so keep it at or before the takeover hours.", { default: 72, min: 24, max: 240 }),
  f("newExpertAcceptHours", "escalations", "integer", "The client and the new expert must answer within (hours)", "When the client has not tapped a button, or no new expert has accepted, within these hours, the offer ends and the takeover follows Who handles each event (Expert silent for days).", { default: 24, min: 4, max: 72 }),
  // round 8 (P1, senior's 4.3): attempts to take payment or contact off Catalance (policy-breach.js)
  f("policyBreachCheck", "escalations", "boolean", "Catch attempts to pay or talk outside Catalance", "On by default. When the client or the expert asks to pay directly (UPI, bank transfer, cash, a discount to skip Catalance) or to talk outside the chat (a phone number, WhatsApp, email), the AI does not treat it as a money question. It warns that person in the project chat (Messages, Pay or talk outside Catalance) and the manager gets a Policy breach decision (Who handles each event). The project chat is shared, so the client and the expert both see the warning. It never repeats a number or an email. When off, such messages are handled as before.", { default: true }),
  // round 5 (P5): payment questions answered from the project's plan, and paid extra work from the price table
  f("moneyAnswers", "payments", "boolean", "The AI answers payment questions", "When on, the AI answers what is paid, what is due next and when, the amount with GST, the open payment link and where to download invoices, with fixed texts (Messages, Payment answers) filled from the project's own payment plan. It goes out even when client messages wait for a person's check, like the payment reminders. The AI never answers a discount, a refund or cancelling: those follow Who handles each event (Money question the AI cannot answer, Client asks for a refund or to cancel). When off, every payment question goes there as before.", { default: true }),
  f("extrasEnabled", "payments", "boolean", "The AI prices extra work", "Off by default. When on and a client asks for work outside the plan, the AI matches it to a row of the price table (Bot Control, Price table) and quotes that row's Recommended price plus 18% GST. A client who asks for a smaller or a bigger version gets the row's Basic or Premium price. Nothing changes until the client replies YES and pays the link: then the tasks are added and the expert is told. When no row fits, a person decides.", { default: false }),
  f("extrasQuoteDays", "payments", "integer", "A quote for extra work is valid for (days)", "After this many days without a YES, the quote ends and the client must ask again.", { default: 7, min: 1, max: 30 }),
  // round 5 (P4): the plan fits the time we sold (plan-fit.js, plan-builder.js fittedTimeline)
  f("planFitSoldTime", "start", "boolean", "Fit the plan to the proposal's time", "When on, the due dates of a new plan are spread over the time the client was sold: the upper end of the price table row (a website within 3 weeks, a logo within 7 days). A longer timeline from the client does not stretch the plan; a shorter one shortens it when the row's fastest time allows. Monthly services always run in cycles of 30 days. When nothing was sold with a time, the plan uses the time of the service's price table row. Running projects are never re-dated. When off, a new plan follows the proposal's timeline as before.", { default: true }),
]);

const BY_KEY = new Map(AI_PM_SETTINGS_FIELDS.map((field) => [field.key, field]));

export const DEFAULT_AI_PM_SETTINGS = Object.freeze(
  Object.fromEntries(AI_PM_SETTINGS_FIELDS.map((field) => [field.key, Array.isArray(field.default) ? Object.freeze([...field.default]) : field.default]))
);

const isMap = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const sameValue = (a, b) => (Array.isArray(a) || Array.isArray(b) ? JSON.stringify([...(a || [])].sort()) === JSON.stringify([...(b || [])].sort()) : a === b);
const hourText = (hour) => `${String(hour).padStart(2, "0")}:00`;

/** One value → { ok, value, error }. */
const checkField = (field, raw) => {
  const name = `"${field.label}"`;
  switch (field.type) {
    case "boolean":
      if (typeof raw === "boolean") return { ok: true, value: raw };
      if (raw === "true" || raw === "false") return { ok: true, value: raw === "true" };
      return { ok: false, error: `${name} must be on or off.` };
    case "choice": {
      const allowed = field.options.map((option) => option.value);
      return allowed.includes(raw) ? { ok: true, value: raw } : { ok: false, error: `${name} must be one of: ${field.options.map((option) => option.label).join(", ")}.` };
    }
    case "channels": {
      const allowed = field.options.map((option) => option.value);
      const list = Array.isArray(raw) ? [...new Set(raw.map((item) => String(item).toUpperCase()))] : [];
      if (!list.length) return { ok: false, error: `${name}: choose at least one.` };
      if (list.some((item) => !allowed.includes(item))) return { ok: false, error: `${name}: choose from ${field.options.map((option) => option.label).join(", ")}.` };
      return { ok: true, value: allowed.filter((item) => list.includes(item)) };
    }
    case "hour":
    case "integer":
    case "number": {
      const number = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
      if (typeof number !== "number" || !Number.isFinite(number)) return { ok: false, error: `${name} must be a number.` };
      if (field.type !== "number" && !Number.isInteger(number)) return { ok: false, error: `${name} must be a whole number.` };
      if (number < field.min || number > field.max) {
        const shown = field.type === "hour" ? [hourText(field.min), hourText(field.max)] : field.format === "percent" ? [`${field.min * 100}%`, `${field.max * 100}%`] : [field.min, field.max];
        return { ok: false, error: `${name} must be between ${shown[0]} and ${shown[1]}.` };
      }
      return { ok: true, value: field.type === "number" ? Math.round(number * 100) / 100 : number };
    }
    // WS-A: new control types (SettingControl.jsx renders them).
    case "user":
      return checkUserId(raw, field.label);
    case "phones":
      return checkPhoneList(raw, field.label);
    case "emails":
      return checkEmailList(raw, field.label);
    case "model": {
      const allowed = field.options.map((option) => option.value);
      const value = raw === null || raw === undefined ? "" : String(raw).trim();
      return allowed.includes(value) ? { ok: true, value } : { ok: false, error: `${name} must be one of: ${field.options.map((option) => option.label).join(", ")}.` };
    }
    default:
      return { ok: false, error: `${name} cannot be set.` };
  }
};

/** Every setting with defaults filled in. Unknown or invalid stored values fall back to the default. */
export const resolveAiPmSettings = (stored) => {
  const source = isMap(stored) ? stored : {};
  const resolved = {};
  for (const field of AI_PM_SETTINGS_FIELDS) {
    const fallback = DEFAULT_AI_PM_SETTINGS[field.key];
    if (!Object.prototype.hasOwnProperty.call(source, field.key)) {
      resolved[field.key] = Array.isArray(fallback) ? [...fallback] : fallback;
      continue;
    }
    const checked = checkField(field, source[field.key]);
    resolved[field.key] = checked.ok ? checked.value : Array.isArray(fallback) ? [...fallback] : fallback;
  }
  // Round 4: the engine and the WhatsApp bot read the change limit as maxRevisionRounds (0 = no limit).
  resolved.maxRevisionRounds = resolved.changeRoundsLimit;
  // Times that do not fit together fall back to the defaults as a group, so the day always works.
  if (!timesFit(resolved)) {
    for (const key of ["dailyRunHour", "followupHour", "workStartHour", "workEndHour"]) resolved[key] = DEFAULT_AI_PM_SETTINGS[key];
  }
  if (resolved.clientSilentSecondDays <= resolved.clientSilentWorkingDays) {
    resolved.clientSilentWorkingDays = DEFAULT_AI_PM_SETTINGS.clientSilentWorkingDays;
    resolved.clientSilentSecondDays = DEFAULT_AI_PM_SETTINGS.clientSilentSecondDays;
  }
  // WS-C: the evening alert comes after the afternoon reminder; the takeover after the firm reminder.
  if (resolved.silentEscalationHour <= resolved.followupHour) {
    resolved.silentEscalationHour = Math.min(23, Math.max(DEFAULT_AI_PM_SETTINGS.silentEscalationHour, resolved.followupHour + 1));
  }
  if (resolved.expertTakeoverHours <= resolved.expertFirmReminderHours) {
    resolved.expertFirmReminderHours = DEFAULT_AI_PM_SETTINGS.expertFirmReminderHours;
    resolved.expertTakeoverHours = DEFAULT_AI_PM_SETTINGS.expertTakeoverHours;
  }
  return resolved;
};

const timesFit = (s) => s.workStartHour <= s.dailyRunHour && s.dailyRunHour < s.followupHour && s.followupHour < s.workEndHour;

/** → { stored: only the valid values that differ from the defaults, errors: plain sentences }. */
export const validateAiPmSettings = (input) => {
  const source = isMap(input) ? input : {};
  const stored = {};
  const errors = [];
  const merged = { ...DEFAULT_AI_PM_SETTINGS };
  for (const [key, raw] of Object.entries(source)) {
    const field = BY_KEY.get(key);
    if (!field || raw === undefined || raw === null) continue;
    const checked = checkField(field, raw);
    if (!checked.ok) {
      errors.push(checked.error);
      continue;
    }
    merged[key] = checked.value;
    if (!sameValue(checked.value, DEFAULT_AI_PM_SETTINGS[key])) stored[key] = checked.value;
  }
  if (!timesFit(merged)) {
    errors.push(
      `The times do not fit together: messages may go out from ${hourText(merged.workStartHour)}, the morning tasks at ${hourText(merged.dailyRunHour)}, ` +
        `the reminder at ${hourText(merged.followupHour)} and messages until ${hourText(merged.workEndHour)}. Each must come after the one before.`
    );
  }
  if (merged.clientSilentSecondDays <= merged.clientSilentWorkingDays) {
    errors.push("The second alert about a silent client must come later than the first one.");
  }
  // WS-C
  if (merged.silentEscalationHour <= merged.followupHour) {
    errors.push(`The evening alert about a silent expert (${hourText(merged.silentEscalationHour)}) must come after the afternoon reminder (${hourText(merged.followupHour)}).`);
  }
  if (merged.expertTakeoverHours <= merged.expertFirmReminderHours) {
    errors.push("The project manager takes over a silent expert only after the firm reminder: make the takeover hours larger than the firm reminder hours.");
  }
  return { stored, errors };
};
