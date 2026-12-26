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
// the Catalance team, and every money, approval, scope, deadline and expert rule.

import {
  ANSWER_SLA_WORKING_HOURS,
  CLIENT_SILENT_FIRST_ESCALATION_WORKING_DAYS,
  CLIENT_SILENT_SECOND_ESCALATION_DAYS,
  DAILY_RUN_HOUR,
  FOLLOWUP_HOUR,
  FREELANCER_SILENT_WORKING_DAYS,
  MAX_DAILY_TASKS,
  MAX_REVISION_ROUNDS,
  TASK_LATE_ESCALATION_DAYS,
  WORK_END_HOUR,
  WORK_START_HOUR,
} from "../constants.js";

export const AI_PM_SETTINGS_GROUPS = Object.freeze([
  { id: "schedule", title: "Working hours and daily rhythm", description: "When the AI sends the morning tasks and the reminder, and the hours messages may go out (India time, Monday to Saturday)." },
  { id: "messages", title: "Messages and language", description: "How and where the AI writes to clients and experts." },
  { id: "ai", title: "How the AI thinks", description: "How much the AI decides on its own and when it asks a person instead." },
  { id: "escalations", title: "When to call a person", description: "When the AI stops and asks the Catalance project manager to step in." },
]);

const CHANNELS = Object.freeze([
  { value: "CHAT", label: "Project chat" },
  { value: "WHATSAPP", label: "WhatsApp" },
  { value: "EMAIL", label: "Email" },
]);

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

  // ------------------------------------------------------------ ai
  f("aiWriting", "ai", "boolean", "Let the AI improve the wording", "The AI rewrites the fixed messages in your style (Teach → Style) and in the person's language. Its version is used only when it keeps every task, link and number and passes the safety check; otherwise the fixed message is sent.", { default: true }),
  f("answerQuestions", "ai", "boolean", "Let the AI answer questions", "The AI answers only from the project details and your knowledge (FAQs, notes). When it cannot, or when this is off, the question goes to a person.", { default: true }),
  f("confidence", "ai", "number", "How sure the AI must be before it acts on a message", "Below this, the message goes to a person instead. Higher means the AI asks more often.", { default: 0.5, min: 0.3, max: 0.9, step: 0.05, format: "percent" }),

  // ------------------------------------------------------------ escalations
  f("maxRevisionRounds", "escalations", "integer", "Change rounds included in each part", "One more change request than this goes to a person, who decides about an extra round.", { default: MAX_REVISION_ROUNDS, min: 1, max: 10 }),
  f("clientSilentWorkingDays", "escalations", "integer", "Client has not looked at the work after (working days)", "First alert to the project manager.", { default: CLIENT_SILENT_FIRST_ESCALATION_WORKING_DAYS, min: 1, max: 10 }),
  f("clientSilentSecondDays", "escalations", "integer", "Second alert after (calendar days)", "Must be later than the first alert.", { default: CLIENT_SILENT_SECOND_ESCALATION_DAYS, min: 2, max: 30 }),
  f("expertSilentWorkingDays", "escalations", "integer", "Expert has not replied after the reminder for (working days)", "", { default: FREELANCER_SILENT_WORKING_DAYS, min: 1, max: 5 }),
  f("taskLateDays", "escalations", "integer", "A task is late enough to report after (days)", "", { default: TASK_LATE_ESCALATION_DAYS, min: 1, max: 14 }),
  f("answerSlaWorkingHours", "escalations", "integer", "A question nobody answered goes to a person after (working hours)", "", { default: ANSWER_SLA_WORKING_HOURS, min: 1, max: 12 }),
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
  // Times that do not fit together fall back to the defaults as a group, so the day always works.
  if (!timesFit(resolved)) {
    for (const key of ["dailyRunHour", "followupHour", "workStartHour", "workEndHour"]) resolved[key] = DEFAULT_AI_PM_SETTINGS[key];
  }
  if (resolved.clientSilentSecondDays <= resolved.clientSilentWorkingDays) {
    resolved.clientSilentWorkingDays = DEFAULT_AI_PM_SETTINGS.clientSilentWorkingDays;
    resolved.clientSilentSecondDays = DEFAULT_AI_PM_SETTINGS.clientSilentSecondDays;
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
  return { stored, errors };
};
