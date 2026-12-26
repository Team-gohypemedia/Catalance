// Every fixed sentence the AI project manager sends (composer.js and the progress facts and task
// notes from engine.js), with its built-in English text. Admins reword them in Admin → AI PM Control
// → Messages; only the changed ones are stored (content.messages = { key: text }), so a built-in text
// improved in code still reaches every message the team has not touched.
//
//   createAiPmTexts(overrides) → t(key, vars)   the text to send, {placeholders} filled in
//   hasOverride(overrides, key)                 true when the team reworded this message
//   validateMessages(input) → { value, errors }
//   aiPmMessageCatalog()                        the list the admin page shows
//
// Language: the built-in Hindi and Hinglish versions stay in composer.js. A message the team reworded
// is written in their words; when the person writes Hindi or Hinglish the AI wording step rewrites it
// in that language (and when the AI is off, their words are sent as they are).
//
// Safety: a reworded text is checked with the same safety check as every outgoing message (guard.js)
// using sample values, so money, prices, payment details, passwords or "a new expert" can never be put
// into a fixed message through training.

import { checkOutgoing } from "../guard.js";

/** Characters allowed per kind of text. Messages go to the project chat, WhatsApp and email. */
export const KIND_LIMITS = Object.freeze({
  text: 1200, // a paragraph
  line: 400, // a sentence the AI puts together with other text
  prefix: 40, // put before a task title ("Carried over:")
  subject: 150, // email subject
  label: 60, // a few words used inside other sentences
});

export const KIND_NAMES = Object.freeze({
  text: "Paragraph",
  line: "Sentence",
  prefix: "Before a task title",
  subject: "Email subject",
  label: "Words",
});

export const AI_PM_MESSAGE_GROUPS = Object.freeze([
  { id: "start", title: "First messages", description: "Sent once when the AI starts a new project: one to the expert, one to the client." },
  { id: "join", title: "Joining a running project", description: "Sent instead of the first messages when the AI takes over a project that was already going." },
  { id: "daily", title: "Daily tasks to the expert", description: "The morning task list (10:00), the afternoon reminder and the request for a work link." },
  { id: "tasks", title: "Task lines", description: "Words put before and after a task in the numbered list." },
  { id: "updates", title: "Daily update to the client", description: "The client's daily update and the facts it lists." },
  { id: "approval", title: "Asking the client to approve", description: "Sent when a part of the work is ready for the client to check." },
  { id: "answers", title: "Answers to questions", description: "How an answer to a client's or expert's question starts. The answer itself comes from the project details and your knowledge." },
  { id: "subjects", title: "Email subjects", description: "The subject line of each email. {title} is the project title." },
  { id: "labels", title: "How the project is named to the client", description: "Used in client messages, for example \"today's update on your website\"." },
]);

const m = (key, group, kind, label, text, options = {}) => ({
  key,
  group,
  kind,
  label,
  text,
  role: options.role || "ANY", // who reads it: FREELANCER (the expert), CLIENT or ANY
  vars: options.vars || [],
  hint: options.hint || "",
});

const HOW_IT_WORKS =
  "Every morning (Monday to Saturday) I'll send you the day's tasks here and check the work links you share. A Catalance project manager also checks everything.";
const WHEN_READY =
  "When a part is ready, I'll ask you to look at it and approve it or tell us what to change. A Catalance project manager also checks everything.";
const PROJECT_HINT = "{project} reads like \"the Bloom Bakery website\".";
const LABEL_HINT = "{label} reads like \"your website\" (see How the project is named to the client).";
const TASKS_AFTER = "The tasks follow on the next lines, one numbered line each.";
const E = { role: "FREELANCER" };
const C = { role: "CLIENT" };

// prettier-ignore
const CATALOG = [
  // ------------------------------------------------------------ first messages
  m("kickoff.expert.intro", "start", "line", "Expert: hello", "Hi {name}, I'm the Catalance AI project manager for {project}.", { ...E, vars: ["name", "project"], hint: PROJECT_HINT }),
  m("kickoff.expert.how", "start", "text", "Expert: how it works", HOW_IT_WORKS, E),
  m("kickoff.expert.parts", "start", "line", "Expert: the parts of the work", "The work has {count} parts: {phases}.", { ...E, vars: ["count", "phases"], hint: "Left out when the plan has no parts." }),
  m("kickoff.expert.tasks", "start", "line", "Expert: before the first tasks", "To start:", { ...E, hint: TASKS_AFTER }),
  m("kickoff.expert.help", "start", "line", "Expert: closing line", "If anything stops you, just reply here.", E),
  m("kickoff.client.intro", "start", "text", "Client: hello", "Hi {name}, I'm the Catalance AI project manager for {label}. I'll keep the work on track and send you short updates here.", { ...C, vars: ["name", "label"], hint: LABEL_HINT }),
  m("kickoff.client.parts", "start", "line", "Client: the parts of the work", "The work has {count} parts: {phases}.", { ...C, vars: ["count", "phases"], hint: "Left out when the plan has no parts." }),
  m("kickoff.client.approvals", "start", "text", "Client: how approvals work", WHEN_READY, C),

  // ------------------------------------------------------------ joining a running project
  m("join.expert.intro", "join", "line", "Expert: hello", "Hi {name}, I'm the Catalance AI project manager. From today I'm helping with {project}.", { ...E, vars: ["name", "project"], hint: PROJECT_HINT }),
  m("join.expert.how", "join", "text", "Expert: how it works", HOW_IT_WORKS, E),
  m("join.expert.current", "join", "line", "Expert: where the work is", "We are now on part {order} of {count}: {phase}.", { ...E, vars: ["order", "count", "phase"] }),
  m("join.expert.done_before", "join", "line", "Expert: earlier work", "The work already approved in Catalance is marked as done.", { ...E, hint: "Only when some work was approved before the AI joined." }),
  m("join.expert.tasks", "join", "line", "Expert: before the next tasks", "Next up:", { ...E, hint: TASKS_AFTER }),
  m("join.expert.help", "join", "line", "Expert: closing line", "If anything stops you, just reply here.", E),
  m("join.client.intro", "join", "text", "Client: hello", "Hi {name}, I'm the Catalance AI project manager. From today I'm helping keep {label} on track, and I'll send you short updates here.", { ...C, vars: ["name", "label"], hint: LABEL_HINT }),
  m("join.client.current", "join", "line", "Client: where the work is", "We are now on part {order} of {count}: {phase}.", { ...C, vars: ["order", "count", "phase"] }),
  m("join.client.approvals", "join", "text", "Client: how approvals work", WHEN_READY, C),

  // ------------------------------------------------------------ daily tasks
  m("daily.intro", "daily", "line", "Morning tasks: first line", "Hi {name}, here are today's priority tasks for {project}.", { ...E, vars: ["name", "project"], hint: `${TASKS_AFTER} ${PROJECT_HINT}` }),
  m("daily.ask", "daily", "text", "Morning tasks: what to reply", "Before you finish for the day, reply here for each task: done, partly done or not done (with the reason), and the link to the work.", E),
  m("reminder.intro", "daily", "line", "Afternoon reminder: first line", "Hi {name}, a quick reminder about today's tasks for {project}.", { ...E, vars: ["name", "project"], hint: `Sent at 17:00 when the expert has not replied. ${TASKS_AFTER}` }),
  m("reminder.ask", "daily", "text", "Afternoon reminder: what to reply", "Please reply for each task: done, partly done or not done (with the reason), and the link to the work.", E),
  m("asklink.body", "daily", "text", "Asking for the work link", "Hi {name}, thanks for the update on \"{task}\" for {project}. Please share the link to the work so I can check it. Until I can see the work, this task stays open.", { ...E, vars: ["name", "task", "project"], hint: "Sent when the expert says a task is done but shares no link." }),

  // ------------------------------------------------------------ task lines
  m("task.prefix.carried", "tasks", "prefix", "Before a task left from yesterday", "Carried over:", E),
  m("task.prefix.change", "tasks", "prefix", "Before a change the client asked for", "Client change:", E),
  m("task.prefix.late", "tasks", "prefix", "Before a late task", "Overdue:", E),
  m("task.reason.link", "tasks", "label", "Note: the link is missing", "please share the link to the work", { ...E, hint: "Added after the task title: \"1. Home page design, please share the link to the work.\"" }),
  m("task.reason.change", "tasks", "label", "Note: asked by the client", "change asked by the client", E),
  m("task.reason.carried", "tasks", "label", "Note: left from yesterday", "carried over from yesterday", E),
  m("task.reason.behind", "tasks", "label", "Note: behind schedule", "this one is behind, please finish it first", E),

  // ------------------------------------------------------------ daily update to the client
  m("progress.intro", "updates", "line", "Daily update: first line", "Hi {name}, today's update on {label}:", { ...C, vars: ["name", "label"], hint: "The facts of the day follow it." }),
  m("progress.none", "updates", "line", "Daily update: nothing new", "Work is going on as planned.", { ...C, hint: "Used when nothing changed that day." }),
  m("progress.review_link", "updates", "line", "Daily update: please check (with a link)", "Please look at {item} here and tell us if it is approved or what you would like changed: {link}", { ...C, vars: ["item", "link"], hint: "{item} reads like \"the home page (please check the menu)\". Keep {link}." }),
  m("progress.review_nolink", "updates", "line", "Daily update: we need something from you", "We need this from you: {item}.", { ...C, vars: ["item"] }),
  m("fact.task_approved", "updates", "line", "Fact: a task is approved", "\"{task}\" is approved and done.", { ...C, vars: ["task"] }),
  m("fact.phase_approved", "updates", "line", "Fact: a part is approved", "\"{phase}\" is approved.", { ...C, vars: ["phase"] }),
  m("fact.task_ready", "updates", "line", "Fact: ready for review", "\"{task}\" is ready for your review.", { ...C, vars: ["task"] }),
  m("fact.change_added", "updates", "line", "Fact: a change was added", "Your change request was added for the expert (change round {round} of {max}).", { ...C, vars: ["round", "max"], hint: "{max} is the number of change rounds included (Rules)." }),
  m("fact.phase_ongoing", "updates", "line", "Fact: work is going on", "Work on \"{phase}\" is going on.", { ...C, vars: ["phase"] }),

  // ------------------------------------------------------------ asking the client to approve
  m("approval.ready", "approval", "line", "First line", "Hi {name}, {item} for {label} is ready.", { ...C, vars: ["name", "item", "label"], hint: "{item} reads like \"the home page design\"." }),
  m("approval.check", "approval", "line", "What to check", "Please check {check}.", { ...C, vars: ["check"], hint: "Left out when there is nothing specific to check." }),
  m("approval.look_link", "approval", "line", "Please look (with a link)", "Please look at it here and tell us if it is approved or what you would like changed: {link}", { ...C, vars: ["link"], hint: "Keep {link}." }),
  m("approval.look", "approval", "line", "Please look (no link)", "Please look at it and tell us if it is approved or what you would like changed.", C),
  m("approval.next_part", "approval", "label", "Name used when the part has no name", "the next part", C),

  // ------------------------------------------------------------ answers
  m("answer.greeting", "answers", "label", "Start of an answer", "Hi {name},", { vars: ["name"], hint: "The answer follows after a space." }),

  // ------------------------------------------------------------ email subjects
  m("subject.kickoff", "subjects", "subject", "First message", "{title}: let's get started", { vars: ["title"] }),
  m("subject.join", "subjects", "subject", "Joining a running project", "{title}: your AI project manager", { vars: ["title"] }),
  m("subject.daily", "subjects", "subject", "Morning tasks", "{title}: today's tasks", { ...E, vars: ["title"] }),
  m("subject.reminder", "subjects", "subject", "Afternoon reminder", "{title}: reminder about today's tasks", { ...E, vars: ["title"] }),
  m("subject.asklink", "subjects", "subject", "Asking for the work link", "{title}: please share the link", { ...E, vars: ["title"] }),
  m("subject.progress", "subjects", "subject", "Daily update", "{title}: today's update", { ...C, vars: ["title"] }),
  m("subject.approval", "subjects", "subject", "Asking to approve", "{title}: please take a look", { ...C, vars: ["title"] }),
  m("subject.answer", "subjects", "subject", "Answer to a question", "{title}: answer to your question", { vars: ["title"] }),

  // ------------------------------------------------------------ client labels
  m("label.website", "labels", "label", "Website projects", "your website", C),
  m("label.seo", "labels", "label", "SEO projects", "your SEO work", C),
  m("label.social", "labels", "label", "Social media projects", "your social media", C),
  m("label.ads", "labels", "label", "Ads and marketing projects", "your ads", C),
  m("label.app", "labels", "label", "App projects", "your app", C),
  m("label.other", "labels", "label", "Any other project", "your project", C),
];

const BY_KEY = new Map(CATALOG.map((entry) => [entry.key, entry]));

/** Clearly made-up values, used to check a reworded text and to show a preview on the admin page. */
export const SAMPLE_VARS = Object.freeze({
  name: "Priya",
  project: "the Bloom Bakery website",
  title: "Bloom Bakery website",
  label: "your website",
  count: "3",
  phases: "Design, Build, Launch",
  order: "2",
  phase: "Build",
  task: "Home page design",
  item: "the home page design",
  check: "the menu and the photos on mobile",
  link: "https://example.com/preview/home",
  round: "1",
  max: "3",
});

export const getMessageEntry = (key) => BY_KEY.get(key) || null;
export const defaultText = (key) => BY_KEY.get(key)?.text ?? "";

/** The catalog for the admin page: every message with its built-in text, limit and placeholders. */
export const aiPmMessageCatalog = () =>
  CATALOG.map((entry) => ({ ...entry, vars: [...entry.vars], max: KIND_LIMITS[entry.kind], kindName: KIND_NAMES[entry.kind] }));

const PLACEHOLDER_RE = /\{([^{}\s]{1,40})\}/g;

/** Fills {name} placeholders. Unknown ones stay as written (validation stops them being saved). */
export const fillPlaceholders = (template, vars = {}) =>
  String(template ?? "").replace(PLACEHOLDER_RE, (match, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) && vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : match
  );

const ownMap = (overrides) => (overrides && typeof overrides === "object" && !Array.isArray(overrides) ? overrides : {});

export const hasOverride = (overrides, key) => {
  const own = ownMap(overrides);
  return Object.prototype.hasOwnProperty.call(own, key) && typeof own[key] === "string" && own[key].trim() !== "" && BY_KEY.has(key);
};

/** t(key, vars): the team's wording when they changed it, otherwise the built-in English text. */
export const createAiPmTexts = (overrides = {}) => {
  const own = ownMap(overrides);
  return (key, vars = {}) => fillPlaceholders(hasOverride(own, key) ? own[key] : BY_KEY.has(key) ? BY_KEY.get(key).text : key, vars);
};

const cleanText = (value) =>
  String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const varList = (vars) => vars.map((name) => `{${name}}`).join(", ");
const ONE_LINE_KINDS = new Set(["prefix", "subject", "label", "line"]);
const REQUIRED_VARS = new Set(["link"]); // a request to look at the work is useless without its link

/** Plain words for what the safety check refused (guard.js reasons are codes). */
const SAFETY_WORDS = {
  currency_amount: "money amounts",
  budget: "budget",
  margin: "margins",
  money: "money, prices or payments",
  payout: "payouts or earnings",
  commission: "commission",
  secret: "passwords, keys or login details",
  payment_details: "card, UPI or bank details",
  replacement: "changing the expert",
};
const safetyText = (reasons) => {
  const words = [...new Set((reasons || []).map((reason) => SAFETY_WORDS[reason] || "words the safety check stops"))];
  return words.join(", ") || "words the safety check stops";
};

/**
 * Keeps only real changes: unknown keys are dropped, a text equal to the built-in one is not stored,
 * an empty text means "use the built-in one". → { value: { key: text }, errors: [plain sentences] }
 */
export const validateMessages = (input) => {
  const source = ownMap(input);
  const value = {};
  const errors = [];
  for (const [key, raw] of Object.entries(source)) {
    const entry = BY_KEY.get(key);
    if (!entry || (typeof raw !== "string" && typeof raw !== "number")) continue;
    let text = cleanText(raw);
    if (!text || text === entry.text) continue;
    const max = KIND_LIMITS[entry.kind];
    const name = `"${entry.label}" (${AI_PM_MESSAGE_GROUPS.find((group) => group.id === entry.group)?.title || entry.group})`;
    if (ONE_LINE_KINDS.has(entry.kind) && text.includes("\n")) {
      errors.push(`${name}: must be one line.`);
      text = text.replace(/\s*\n\s*/g, " ");
    }
    if (text.length > max) {
      errors.push(`${name} is ${text.length} characters; the limit here is ${max}.`);
      text = text.slice(0, max);
    }
    const used = [...new Set([...text.matchAll(PLACEHOLDER_RE)].map((match) => match[1]))];
    const unknown = used.filter((placeholder) => !entry.vars.includes(placeholder));
    if (unknown.length) {
      errors.push(
        `${name}: ${unknown.map((placeholder) => `{${placeholder}}`).join(", ")} ${unknown.length === 1 ? "is" : "are"} not filled in here. ${
          entry.vars.length ? `You can use ${varList(entry.vars)}.` : "This text has no placeholders."
        }`
      );
    }
    const missing = entry.vars.filter((placeholder) => REQUIRED_VARS.has(placeholder) && !used.includes(placeholder));
    if (missing.length) errors.push(`${name}: keep ${varList(missing)} in the text, or the person cannot open the work.`);
    const filled = fillPlaceholders(text, SAMPLE_VARS);
    const roles = entry.role === "ANY" ? ["CLIENT", "FREELANCER"] : [entry.role];
    for (const role of roles) {
      const check = checkOutgoing(filled, { role });
      if (!check.ok) {
        errors.push(`${name}: talks about ${safetyText(check.reasons)}. The AI project manager never sends that; only the Catalance team does.`);
        break;
      }
    }
    if (entry.role !== "PM" && /\bfreelanc/i.test(text)) errors.push(`${name}: please say "expert" instead of "freelancer".`);
    value[key] = text;
  }
  return { value, errors };
};
