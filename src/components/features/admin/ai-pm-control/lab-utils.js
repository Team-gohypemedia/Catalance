// Shared words, colours and helpers for the AI PM Test lab (ScenarioLab.jsx and the Lab* files).
// The lab replays a script on a sample project in memory on the server (POST /simulate): nothing is
// sent to anyone. See backend/src/modules/ai-pm/brain/README.md, "Test lab".

import { createContext, useContext } from "react";
import { AlarmClock, CheckCheck, CreditCard, Moon, Rocket, Sunrise, UserPlus, UserRound, Wrench } from "lucide-react";

export const CLIENT_NAME = "Priya";
export const EXPERT_NAME = "Arjun";
export const MAX_STEPS = 40;
export const MAX_TEXT = 1500;
const SCRIPT_KEY = "catalance.aiPmLab.script.v1";

// ------------------------------------------------------------------ shared by the result views

/**
 * { openTab(tabId, hint?), messageInfo(key) → { label, group } | null, prefixes: [string],
 *   confidence: number (the "how sure the AI must be" setting, 0..1) }
 * Provided by ScenarioLab so the result views can open other tabs and explain what they show.
 */
export const LabContext = createContext({ openTab: () => {}, messageInfo: () => null, prefixes: [], confidence: 0.5 });
export const useLab = () => useContext(LabContext);

// ------------------------------------------------------------------ steps of a script

/** Every kind of step an admin can add. `api` is what the server receives. */
export const STEP_KINDS = Object.freeze({
  start: { label: "Start the AI", hint: "First messages to the expert and the client", icon: Rocket, api: { action: "start" } },
  client: { label: `${CLIENT_NAME} (client) says…`, short: "Client says…", hint: "A chat message, read right away", icon: UserRound, chat: true },
  expert: { label: `${EXPERT_NAME} (expert) says…`, short: "Expert says…", hint: "A chat message, read right away", icon: Wrench, chat: true },
  daily: { label: "Next working morning", hint: "Tasks to the expert, update to the client", icon: Sunrise, api: { action: "daily" } },
  followup: { label: "Afternoon reminder", hint: "Reminder to an expert who has not replied", icon: AlarmClock, api: { action: "followup" } },
  // WS-C: the evening check (Rules) where the same evening alert about a silent expert comes from.
  evening: { label: "Evening check", hint: "Alerts the project manager about an expert who has not replied", icon: Moon, api: { action: "evening" } },
  approve: { label: "Client approves", hint: "Approves the part waiting for approval", icon: CheckCheck, api: { action: "approve" } },
  // "pay": as the first step the client pays the first 20% before an expert is hired (WS-E); later the client
  // pays the open payment link (WS-D, a made-up Razorpay in the lab).
  // round 6 (R2): the first payment also shows the Sales Bot's expert cards and "Let us choose for you".
  pay: { label: "Client pays", hint: "First step: the 20% before an expert is hired, then the WhatsApp expert cards. Later: the open payment link (no real money)", icon: CreditCard, api: { action: "pay" } },
  hire: { label: `${EXPERT_NAME} (expert) accepts and joins the chat`, short: "Expert accepts", hint: "The first expert to accept joins the same chat with the brief", icon: UserPlus, api: { action: "hire" } },
});

export const ADD_STEP_ORDER = ["client", "expert", "daily", "followup", "evening", "approve", "pay", "hire"];

/** Quick ideas under an empty chat step. */
export const CHAT_IDEAS = Object.freeze({
  client: [
    "Looks great, approved!",
    "Can you make the logo bigger and change the header colour to green?",
    "When will the home page be ready?",
    "Can I get a refund for this part?",
    "Can you also add an online shop?",
  ],
  expert: [
    "Home page design is done: https://example.com/preview/home",
    "Done with the menu page, will share the link tomorrow.",
    "I am stuck: the client has not sent the logo yet.",
    "Partly done, the contact form needs one more day.",
  ],
});

const newId = () =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export const newStep = (kind, text = "") => (STEP_KINDS[kind]?.chat ? { id: newId(), kind, text } : { id: newId(), kind });

/** Server step ({ action } or { actor, text }) to an editor step, or null when it is not one we know. */
export const fromApiStep = (step) => {
  if (!step || typeof step !== "object") return null;
  if (step.actor === "client" || step.actor === "expert") return newStep(step.actor, String(step.text ?? "").slice(0, MAX_TEXT));
  if (typeof step.action === "string" && STEP_KINDS[step.action]?.api) return newStep(step.action);
  return null;
};

export const fromApiSteps = (steps) => (Array.isArray(steps) ? steps.map(fromApiStep).filter(Boolean).slice(0, MAX_STEPS) : []);

/** Which kind of step a result step is: from its actor and label, else from the script step. */
export function stepKindOf(step, scriptStep) {
  if ((step.actor === "client" || step.actor === "expert") && step.text) return step.actor;
  const label = step.label.toLowerCase();
  if (/is hired|joins the project|joins the same chat/.test(label)) return "hire"; // WS-E, round 6 (R2)
  if (/\bpays\b|payment/.test(label)) return "pay"; // WS-E first 20%, WS-D payment link
  if (/approv/.test(label)) return "approve";
  if (/evening/.test(label)) return "evening"; // WS-C
  if (/remind|afternoon|17:00|follow/.test(label)) return "followup";
  if (/morning|daily/.test(label)) return "daily";
  if (/start|kick|first/.test(label)) return "start";
  if (scriptStep?.kind && STEP_KINDS[scriptStep.kind]) return scriptStep.kind;
  return step.actor === "client" || step.actor === "expert" ? step.actor : "daily";
}

export const toApiSteps = (steps) =>
  steps.map((step) => (STEP_KINDS[step.kind]?.chat ? { actor: step.kind, text: String(step.text || "").trim() } : { ...STEP_KINDS[step.kind].api }));

export const DEFAULT_STEPS = [
  { action: "start" },
  { action: "daily" },
  { actor: "expert", text: "Home page design is done: https://example.com/preview/home" },
  { actor: "client", text: "Looks nice! Can the menu text be a bit bigger?" },
  { action: "daily" },
];

// ------------------------------------------------------------------ remembered script

export const loadScript = () => {
  try {
    const raw = window.sessionStorage.getItem(SCRIPT_KEY);
    const saved = raw ? JSON.parse(raw) : null;
    if (!saved || typeof saved !== "object" || !Array.isArray(saved.steps)) return null;
    return {
      steps: fromApiSteps(saved.steps),
      serviceKey: typeof saved.serviceKey === "string" ? saved.serviceKey : "",
      projectTitle: typeof saved.projectTitle === "string" ? saved.projectTitle.slice(0, 120) : "",
      useAi: saved.useAi !== false,
      source: saved.source === "live" ? "live" : "draft",
    };
  } catch {
    return null;
  }
};

export const saveScript = (script) => {
  try {
    window.sessionStorage.setItem(
      SCRIPT_KEY,
      JSON.stringify({ steps: toApiSteps(script.steps), serviceKey: script.serviceKey, projectTitle: script.projectTitle, useAi: script.useAi, source: script.source })
    );
  } catch {
    // Private mode or a full storage: the script is simply not remembered.
  }
};

// ------------------------------------------------------------------ plain words

export const RECIPIENTS = Object.freeze({
  CLIENT: {
    role: "Client",
    name: CLIENT_NAME,
    initial: "P",
    avatar: "bg-sky-500 text-white",
    stripe: "border-l-sky-500",
    soft: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  FREELANCER: {
    role: "Expert",
    name: EXPERT_NAME,
    initial: "A",
    avatar: "bg-emerald-500 text-white",
    stripe: "border-l-emerald-500",
    soft: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  PM: {
    role: "Catalance team",
    name: "Project manager",
    initial: "C",
    avatar: "bg-violet-500 text-white",
    stripe: "border-l-violet-500",
    soft: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
  },
});

export const recipientOf = (to) => RECIPIENTS[String(to || "").toUpperCase()] || RECIPIENTS.PM;

export const MESSAGE_STATUS = Object.freeze({
  SENT: { label: "Sent", tone: "bg-emerald-500/10 text-emerald-700 ring-emerald-500/25 dark:text-emerald-300" },
  DRAFT: { label: "Draft — a person checks it first", tone: "bg-sky-500/10 text-sky-700 ring-sky-500/25 dark:text-sky-300" },
  QUEUED: { label: "Waits for working hours", tone: "bg-indigo-500/10 text-indigo-700 ring-indigo-500/25 dark:text-indigo-300" },
  BLOCKED: { label: "Stopped by the safety check", tone: "bg-rose-500/10 text-rose-700 ring-rose-500/25 dark:text-rose-300" },
  PARTIAL: { label: "Partly sent", tone: "bg-amber-500/10 text-amber-700 ring-amber-500/25 dark:text-amber-300" },
  FAILED: { label: "Could not be sent", tone: "bg-rose-500/10 text-rose-700 ring-rose-500/25 dark:text-rose-300" },
  DISCARDED: { label: "Thrown away", tone: "bg-muted text-muted-foreground ring-border" },
});

export const statusOf = (status) => MESSAGE_STATUS[String(status || "").toUpperCase()] || { label: String(status || "Unknown"), tone: "bg-muted text-muted-foreground ring-border" };

export const KIND_LABELS = Object.freeze({
  KICKOFF: "First message",
  DAILY_TASKS: "Morning tasks",
  REMINDER: "Afternoon reminder",
  PROGRESS: "Daily update",
  APPROVAL_REQUEST: "Please approve",
  ESCALATION: "Needs a person",
  ANSWER: "Answer",
  ASK_LINK: "Asks for the work link",
  NOTE: "Note",
  // WS-B1
  HOLDING: "Holding reply (a person will reply)",
  CHANGE_CONFIRM: "Change noted",
  CHANGE_TASK: "Change sent to the expert",
  INPUT_REQUEST: "Asks the client for files",
  INPUT_CHASE: "Reminds the client for files",
  PAYMENT_REQUEST: "Payment link",
  PAYMENT_REMINDER: "Payment reminder",
  HANDOVER: "Handover",
  THANKS: "Thank you",
  // round 6 (R2): the WhatsApp Sales Bot after the first payment, and the expert joining the chat
  SALES_PAID: "Payment received (Sales Bot)",
  EXPERT_CARD: "Expert card (Sales Bot)",
  EXPERT_CHOICE: "Choose experts or \"Let us choose for you\" (Sales Bot)",
  EXPERT_NOTICE: "Expert joined the chat",
});

export const kindLabel = (kind) => KIND_LABELS[String(kind || "").toUpperCase()] || humanize(kind);

export const READ_TYPES = Object.freeze({
  APPROVAL: { label: "Approval", tone: "bg-emerald-500/10 text-emerald-700 ring-emerald-500/25 dark:text-emerald-300" },
  CHANGE_REQUEST: { label: "Change request", tone: "bg-sky-500/10 text-sky-700 ring-sky-500/25 dark:text-sky-300" },
  QUESTION: { label: "Question", tone: "bg-indigo-500/10 text-indigo-700 ring-indigo-500/25 dark:text-indigo-300" },
  BLOCKER: { label: "Blocker", tone: "bg-orange-500/10 text-orange-700 ring-orange-500/25 dark:text-orange-300" },
  STATUS_REPLY: { label: "Status reply", tone: "bg-teal-500/10 text-teal-700 ring-teal-500/25 dark:text-teal-300" },
  MONEY: { label: "Money", tone: "bg-rose-500/10 text-rose-700 ring-rose-500/25 dark:text-rose-300" },
  SCOPE_CHANGE: { label: "Outside the plan", tone: "bg-amber-500/10 text-amber-700 ring-amber-500/25 dark:text-amber-300" },
  QUALITY: { label: "Quality", tone: "bg-fuchsia-500/10 text-fuchsia-700 ring-fuchsia-500/25 dark:text-fuchsia-300" },
  OTHER: { label: "Other", tone: "bg-muted text-muted-foreground ring-border" },
});

export const readTypeOf = (type) => READ_TYPES[String(type || "").toUpperCase()] || READ_TYPES.OTHER;

export const ESCALATION_LABELS = Object.freeze({
  FREELANCER_SILENT: "Expert has not replied",
  WORK_SLIPPING: "Work is slipping",
  CLIENT_SILENT: "Client has not replied",
  SCOPE_CHANGE: "Outside the plan",
  QUALITY: "Quality complaint",
  MONEY: "Money",
  UNCLEAR: "Unclear message",
  FOURTH_REVISION: "One change round too many",
  PHASE_READY: "Part approved: confirm it",
  REFUND_REQUEST: "Refund or cancel request", // WS-B1
  CLIENT_INPUT_LATE: "Client has not sent files",
  PAYMENT_OVERDUE: "Payment not made",
  OTHER: "Other",
  EXPERT_TAKEOVER: "Expert silent: take over", // WS-C
  PERSON_REQUEST: "Asked for a person", // round 8 (P1)
  POLICY_BREACH: "Pay or talk outside Catalance", // round 8 (P1)
});

// round 8 (P1): a decision the AI handled alone under "AI only" (Rules, Who handles each event). It is only
// logged: it never waits in Problems, so the Test lab shows it apart from the ones that asked a person.
export const handledByAi = (escalation) => escalation?.handledByAi === true || escalation?.handling === "ai";

export const LANGUAGE_LABELS = Object.freeze({ en: "English", hi: "Hindi", hinglish: "Hinglish" });
export const languageLabel = (code) => LANGUAGE_LABELS[String(code || "").toLowerCase()] || (code ? String(code) : "");

export const PHASE_STATUS = Object.freeze({
  PENDING: { label: "Not started", dot: "bg-muted-foreground/40" },
  IN_PROGRESS: { label: "In progress", dot: "bg-sky-500" },
  AWAITING_APPROVAL: { label: "Waiting for the client", dot: "bg-amber-500" },
  APPROVED: { label: "Approved", dot: "bg-emerald-500" },
  AWAITING_PAYMENT: { label: "Waiting for the payment", dot: "bg-violet-500" },
});

export const TASK_STATUS = Object.freeze({
  TODO: { label: "To do", done: false },
  IN_PROGRESS: { label: "In progress", done: false },
  CLAIMED_DONE: { label: "Expert says done", done: false },
  VERIFIED: { label: "Work checked", done: false },
  APPROVED: { label: "Client approved", done: true },
  COMPLETED: { label: "Done", done: true },
  BLOCKED: { label: "Blocked", done: false },
  CANCELLED: { label: "Cancelled", done: false },
});

export const KNOWLEDGE_LABELS = Object.freeze({ faq: "FAQ", note: "Note", service: "Service guidance" });

export function humanize(value) {
  const text = String(value || "").replace(/[_-]+/g, " ").trim().toLowerCase();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "";
}

/** "The AI's version was not used because " + reason: lower-cases a plain first word, drops the end dot. */
export const becauseText = (reason) => {
  const text = String(reason || "").trim().replace(/[.!]+$/, "");
  if (!text) return "";
  return /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
};

// ------------------------------------------------------------------ result

const list = (value) => (Array.isArray(value) ? value : []);
const str = (value) => (value === undefined || value === null ? "" : String(value));

/** Makes every optional part of a SimulationResult safe to render. */
export function normalizeResult(data) {
  const source = data && typeof data === "object" ? data : {};
  const project = source.project && typeof source.project === "object" ? source.project : {};
  const sold = source.soldTime && typeof source.soldTime === "object" ? source.soldTime : null;
  const plan = source.plan && typeof source.plan === "object" ? source.plan : null;
  return {
    project: {
      title: str(project.title),
      serviceKey: str(project.serviceKey),
      serviceName: str(project.serviceName),
      phases: list(project.phases).map((phase) => ({
        name: str(phase?.name),
        status: str(phase?.status).toUpperCase(),
        // round 6 (R2): the due date and "waiting for the client" were dropped here, so the plan card never showed them
        tasks: list(phase?.tasks).map((task) => ({ title: str(task?.title), status: str(task?.status).toUpperCase(), dueText: str(task?.dueText), waitingForClient: task?.waitingForClient === true })),
      })),
      // round 6 (R2): what the sample project was sold at (its price row) and the plan's first and last day
      soldTime: sold ? { text: str(sold.text), days: Number(sold.days) || 0, from: str(sold.from) } : null,
      plan: plan ? { startDate: str(plan.startDate), endDate: str(plan.endDate) } : null,
    },
    usedAi: Boolean(source.usedAi),
    // Set for a ready-made script run for one service ("Run all"): its pass / fail checks and its steps.
    checks: list(source.checks).map((check) => ({ id: str(check?.id), label: str(check?.label), passed: check?.passed === true, detail: str(check?.detail) })),
    script: list(source.script),
    warnings: list(source.warnings).map(str).filter(Boolean),
    steps: list(source.steps).map((step, position) => ({
      index: Number.isInteger(step?.index) ? step.index : position,
      label: str(step?.label),
      at: str(step?.at),
      actor: str(step?.actor || "system").toLowerCase(),
      text: str(step?.text),
      messages: list(step?.messages).map((message) => ({
        ...message,
        to: str(message?.to).toUpperCase(),
        subject: str(message?.subject),
        body: str(message?.body),
        channels: list(message?.channels).map((channel) => str(channel).toUpperCase()),
        buttons: list(message?.buttons).map(str).filter(Boolean), // round 6 (R2): WhatsApp buttons (Sales Bot)
        trace: message?.trace && typeof message.trace === "object" ? message.trace : null,
      })),
      escalations: list(step?.escalations).filter(Boolean),
      reads: list(step?.reads).filter(Boolean),
      changes: list(step?.changes).map(str).filter(Boolean),
    })),
  };
}

/** Steps grouped by the day in `at` ("Mon 10:00" → "Mon"), keeping their order. */
export function groupByDay(steps) {
  const groups = [];
  steps.forEach((step, position) => {
    const [day = "", ...rest] = step.at.split(/\s+/);
    const time = rest.join(" ");
    const last = groups[groups.length - 1];
    const entry = { step, position, time: time || (day.includes(":") ? day : ""), day: day.includes(":") ? "" : day };
    if (last && last.day === entry.day) last.items.push(entry);
    else groups.push({ day: entry.day, items: [entry] });
  });
  return groups;
}

const DAY_NAMES = { Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday", Sun: "Sunday" };
export const dayName = (day) => DAY_NAMES[day] || day;

export function runStats(result) {
  const stats = { messages: 0, CLIENT: 0, FREELANCER: 0, PM: 0, drafts: 0, blocked: 0, queued: 0, escalations: 0, handledByAi: 0, aiWritten: 0 };
  for (const step of result?.steps || []) {
    // round 8 (P1): "asked a person" counts only the decisions a person must look at
    for (const escalation of step.escalations) {
      if (handledByAi(escalation)) stats.handledByAi += 1;
      else stats.escalations += 1;
    }
    for (const message of step.messages) {
      stats.messages += 1;
      const to = RECIPIENTS[message.to] ? message.to : "PM";
      stats[to] += 1;
      const status = String(message.status || "").toUpperCase();
      if (status === "DRAFT") stats.drafts += 1;
      if (status === "BLOCKED") stats.blocked += 1;
      if (status === "QUEUED") stats.queued += 1;
      if (message.trace?.polish === "ai" || (message.polished && message.trace?.polish !== "template")) stats.aiWritten += 1;
    }
  }
  return stats;
}

// ------------------------------------------------------------------ draft vs live

const sameText = (a, b) => a.subject.trim() === b.subject.trim() && a.body.trim() === b.body.trim();

/**
 * Pairs the messages of two runs of the same script (same step, same recipient and kind, in order).
 * → { draft: Map, live: Map, changed } where a map key is "step:message" and a value is
 * { state: "changed", other } or { state: "only" }.
 */
export function compareRuns(draft, live) {
  const marks = { draft: new Map(), live: new Map(), changed: 0 };
  const count = Math.max(draft?.steps.length || 0, live?.steps.length || 0);
  for (let s = 0; s < count; s += 1) {
    const a = draft?.steps[s]?.messages || [];
    const b = live?.steps[s]?.messages || [];
    const used = new Set();
    a.forEach((message, i) => {
      const j = b.findIndex((other, k) => !used.has(k) && other.to === message.to && String(other.kind) === String(message.kind));
      if (j === -1) {
        marks.draft.set(`${s}:${i}`, { state: "only" });
        marks.changed += 1;
        return;
      }
      used.add(j);
      if (!sameText(message, b[j])) {
        marks.draft.set(`${s}:${i}`, { state: "changed", other: b[j] });
        marks.live.set(`${s}:${j}`, { state: "changed", other: message });
        marks.changed += 1;
      }
    });
    b.forEach((_message, j) => {
      if (!used.has(j)) {
        marks.live.set(`${s}:${j}`, { state: "only" });
        marks.changed += 1;
      }
    });
  }
  return marks;
}

// ------------------------------------------------------------------ text

const tokenize = (text) => String(text ?? "").split(/(\s+)/).filter((token) => token !== "");

/** Word diff (LCS). → [{ type: "same"|"add"|"del", text }], or null when the texts are too long. */
export function diffWords(before, after) {
  const a = tokenize(before);
  const b = tokenize(after);
  if (a.length * b.length > 250000) return null;
  const n = a.length;
  const m = b.length;
  const table = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  }
  const out = [];
  const push = (type, text) => {
    const last = out[out.length - 1];
    if (last && last.type === type) last.text += text;
    else out.push({ type, text });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push("same", a[i]);
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      push("del", a[i]);
      i += 1;
    } else {
      push("add", b[j]);
      j += 1;
    }
  }
  while (i < n) push("del", a[i++]);
  while (j < m) push("add", b[j++]);
  return out;
}

// Built-in task-line prefixes in every language (composer.js); the team's own come from the catalog.
const BUILT_IN_PREFIXES = ["Carried over:", "Client change:", "Overdue:", "पिछला बाकी काम:", "क्लाइंट का बदलाव:", "देर हो चुकी:", "Pichla pending:", "Client ka change:", "Late ho gaya:"];

/** Every task-line prefix to highlight: built-in ones plus the team's reworded ones. */
export function taskPrefixes(catalog, overrides) {
  const own = overrides && typeof overrides === "object" ? overrides : {};
  const found = new Set(BUILT_IN_PREFIXES);
  for (const entry of list(catalog)) {
    if (entry?.kind !== "prefix") continue;
    if (entry.text) found.add(String(entry.text).trim());
    if (typeof own[entry.key] === "string" && own[entry.key].trim()) found.add(own[entry.key].trim());
  }
  return [...found].sort((x, y) => y.length - x.length);
}

/** Body lines: numbered task lines are pulled out so they can be styled. */
export function parseBody(body, prefixes = []) {
  return String(body || "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => {
      const match = /^\s*(\d{1,2})[.)]\s+(.*)$/.exec(line);
      if (!match) return { type: line.trim() ? "text" : "blank", text: line };
      const rest = match[2];
      const prefix = prefixes.find((candidate) => candidate && rest.toLowerCase().startsWith(candidate.toLowerCase()));
      return { type: "task", num: match[1], prefix: prefix ? rest.slice(0, prefix.length) : "", text: prefix ? rest.slice(prefix.length).trimStart() : rest };
    });
}

export const URL_SPLIT = /(https?:\/\/[^\s)]+)/g;

// ------------------------------------------------------------------ server

/** POST {apiBase}/simulate → normalized SimulationResult. Throws an Error with .errors (strings). */
export async function requestSimulation({ authFetch, apiBase, body, signal }) {
  const response = await authFetch(`${apiBase}/simulate`, {
    method: "POST",
    body: JSON.stringify(body),
    signal,
    suppressAbortLog: true,
    suppressToast: true,
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  if (!response.ok) {
    const error = new Error(json?.message || `The test did not run (error ${response.status}).`);
    error.status = response.status;
    error.errors = list(json?.errors).map((entry) => (typeof entry === "string" ? entry : entry?.message || "")).filter(Boolean);
    throw error;
  }
  return normalizeResult(json?.data);
}
