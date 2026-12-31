// The two-line summary at the top of a project chat, for the project's PM (GET /api/pm/projects/:id/chat-summary).
// Never sent to the client or the expert.
//
// Line 1 is facts only (project-health.js): status, who the project waits on and for how long, late tasks
//   and open issues. Worked out again on every read, so it is never stale.
// Line 2 is one plain sentence (at most 160 characters) written by the AI PM's model from the last ~30
//   messages and those facts, saying where the problem is. checkSummaryLine rejects it when it names a
//   number, a date or a name that is not in the facts or the messages, makes a promise or talks about
//   money. On a rejection, an AI failure or no AI key, line 2 is a rule-made sentence from the facts.
// Cache: the AI sentence is kept per project until a new message arrives or 6 hours pass, so the AI is
//   never called on every page load (a failed try is remembered the same way).

import { checkOutgoing } from "../ai-pm/guard.js";

export const SUMMARY_TTL_MS = 6 * 60 * 60 * 1000;
export const SUMMARY_LINE_MAX = 160;
export const SUMMARY_MESSAGE_COUNT = 30;
const MESSAGE_TEXT_MAX = 300;
const MAX_CACHED_PROJECTS = 2000;

const STATUS_WORDS = Object.freeze({
  STUCK: "Stuck",
  LATE: "Late",
  ON_TRACK: "On track",
  PAUSED: "Paused",
  FINISHED: "Finished",
});
const PARTY_WORDS = Object.freeze({ CLIENT: "the client", EXPERT: "the expert", PM: "the project manager" });

const upper = (value) => String(value || "").trim().toUpperCase();
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const count = (value) => Math.max(0, Math.floor(Number(value) || 0));
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A sentence cut to `max` characters at a word, ending with a full stop. */
const fitSentence = (text, max = SUMMARY_LINE_MAX) => {
  let line = clean(text);
  if (!line) return "";
  if (line.length > max) {
    const cut = line.slice(0, max - 1);
    line = `${cut.slice(0, Math.max(cut.lastIndexOf(" "), Math.floor(max / 2))).replace(/[\s,;:.-]+$/, "")}.`;
  }
  return /[.!?]$/.test(line) ? line : `${line}.`;
};

/** Line 1, facts only: "Stuck: waiting on the client for 3 days, 2 late tasks, 1 open issue." */
export const buildFactsLine = (health = {}) => {
  const status = STATUS_WORDS[upper(health?.status)] || "Status not known";
  const party = PARTY_WORDS[upper(health?.waitingOn)];
  const days = count(health?.daysWaiting);
  const late = count(health?.tasks?.late ?? (Array.isArray(health?.lateTasks) ? health.lateTasks.length : 0));
  const issues = count(health?.openIssues?.total);
  const parts = [
    party ? `waiting on ${party} ${days >= 1 ? `for ${plural(days, "day")}` : "since today"}` : "not waiting on anyone",
    late ? plural(late, "late task") : "no late tasks",
    issues ? plural(issues, "open issue") : "no open issues",
  ];
  return `${status}: ${parts.join(", ")}.`;
};

/** Line 2 when the AI is not used: the most pressing problem in the facts, in one sentence. */
export const buildFactsProblemLine = (health = {}) => {
  const silent = health?.silent;
  if (silent?.flagged && PARTY_WORDS[upper(silent.party)]) {
    const who = PARTY_WORDS[upper(silent.party)];
    return fitSentence(`${who.charAt(0).toUpperCase()}${who.slice(1)} has gone silent: no activity for ${plural(count(silent.days), "day")}`);
  }
  const lateTask = Array.isArray(health?.lateTasks) ? health.lateTasks.find((task) => clean(task?.title)) : null;
  if (lateTask) {
    const who = PARTY_WORDS[upper(lateTask.role)];
    return fitSentence(`"${clean(lateTask.title).slice(0, 80)}" is past its due date${who ? ` and waits on ${who}` : ""}`);
  }
  if (count(health?.openIssues?.disputes)) return "A dispute is open and needs to be settled.";
  if (count(health?.openIssues?.decisions) || count(health?.decisionsWaiting)) return "An AI decision is waiting for the project manager.";
  const party = PARTY_WORDS[upper(health?.waitingOn)];
  const days = count(health?.daysWaiting);
  if (party && days >= 2) return fitSentence(`The project has been waiting on ${party} for ${plural(days, "day")}`);
  if (clean(health?.reason)) return fitSentence(health.reason);
  if (upper(health?.status) === "PAUSED") return "The project is paused.";
  if (upper(health?.status) === "FINISHED") return "The project is finished.";
  return "Nothing is blocking the work right now.";
};

// ------------------------------------------------------------------ the AI sentence guard

const NUMBER_RE = /\d+(?:[.,:/]\d+)*/g;
const WORD_RE = /[a-z\u00c0-\u024f][a-z\u00c0-\u024f'’-]*/gi;
// Month and weekday names ("may" is left out: it is mostly the verb, and "30 May" is caught by its number).
const DATE_WORD_RE =
  /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/gi;
const TIME_CLAIM_RE = /\b(?:tomorrow|tonight|next\s+(?:week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|end\s+of\s+(?:the\s+)?(?:day|week|month)|by\s+(?:today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/i;
const PROMISE_RE =
  /\b(?:will|won't|wont|shall|going\s+to|promise[sd]?|guarantee[sd]?|assure[sd]?|ensure[sd]?|commit(?:s|ted)?|definitely|surely|for\s+sure)\b|\b(?:i|we|you|they|he|she|it)['’]ll\b/i;
const MONEY_RE =
  /₹|\b(?:rs\.?|inr|usd|pay|pays|paid|paying|payment|payments|payout|price|prices|pricing|cost|costs|fee|fees|refund|refunds|invoice|invoices|money|budget|amount|rupees?|installments?|instalments?|charges?|discount|gst)\b/i;
// Capitalised words that are never a made-up name.
const ALLOWED_WORDS = new Set(
  (
    "ai pm catalance client clients expert experts project projects manager managers team i the a an no nothing " +
    "this that these those it its there here work task tasks waiting both everyone everything someone one two " +
    "three status stuck late paused finished on track ok sop plan design website app approval approvals review " +
    "reviews feedback files file access reply replies message messages chat issue issues dispute disputes " +
    "decision decisions progress delivery handover phase phases since after before"
  ).split(/\s+/)
);

/** The words and number tokens of the facts and messages the AI may use. */
export const summarySources = (texts = []) => {
  const joined = (Array.isArray(texts) ? texts : [texts]).map((text) => String(text ?? "")).join("\n");
  return {
    words: new Set((joined.match(WORD_RE) || []).map((word) => word.toLowerCase().replace(/[’]/g, "'"))),
    numbers: new Set(joined.match(NUMBER_RE) || []),
  };
};

/**
 * Checks the AI's sentence. Returns { ok, reasons, text } (text cleaned: quotes and spaces trimmed).
 * `sources` is summarySources(...) of the facts and the messages given to the AI.
 */
export const checkSummaryLine = (raw, sources = summarySources([])) => {
  const reasons = [];
  const text = clean(raw).replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").trim();
  if (!text) reasons.push("empty");
  if (text.length > SUMMARY_LINE_MAX) reasons.push("too_long");
  if (/[.!?]\s+\S/.test(text) || /\n/.test(String(raw ?? "").trim())) reasons.push("more_than_one_sentence");

  for (const number of text.match(NUMBER_RE) || []) {
    if (!sources.numbers.has(number)) reasons.push("unknown_number");
  }
  for (const word of text.match(DATE_WORD_RE) || []) {
    if (!sources.words.has(word.toLowerCase())) reasons.push("unknown_date");
  }
  if (TIME_CLAIM_RE.test(text)) reasons.push("unknown_date");
  if (PROMISE_RE.test(text)) reasons.push("promise");
  if (MONEY_RE.test(text) || !checkOutgoing(text, { role: "CLIENT" }).ok) reasons.push("money_or_unsafe");

  // Every capitalised word must be in the facts or messages (or be an everyday word): no invented names.
  for (const word of text.match(/\b[A-Z][A-Za-z'’-]*/g) || []) {
    const key = word.toLowerCase().replace(/[’]/g, "'").replace(/'s$/, "");
    if (!ALLOWED_WORDS.has(key) && !sources.words.has(key) && !sources.words.has(word.toLowerCase())) reasons.push("unknown_name");
  }

  const unique = [...new Set(reasons)];
  return { ok: unique.length === 0, reasons: unique, text };
};

// ------------------------------------------------------------------ the AI prompt

const factsForPrompt = ({ health = {}, project = null, client = null, expert = null, factsLine = "" }) => {
  const lateTitles = (Array.isArray(health?.lateTasks) ? health.lateTasks : [])
    .map((task) => clean(task?.title).slice(0, 80))
    .filter(Boolean);
  return [
    project?.title ? `Project: ${clean(project.title).slice(0, 120)}` : null,
    `Summary: ${factsLine}`,
    clean(health?.reason) ? `Why: ${clean(health.reason)}` : null,
    lateTitles.length ? `Late tasks: ${lateTitles.map((title) => `"${title}"`).join(", ")}` : null,
    health?.silent?.flagged ? `Silent: ${PARTY_WORDS[upper(health.silent.party)] || "someone"} has had no activity for ${plural(count(health.silent.days), "day")}` : null,
    `Open issues: ${count(health?.openIssues?.disputes)} disputes, ${count(health?.openIssues?.decisions)} AI decisions waiting`,
    clean(client?.name || client?.fullName) ? `Client: ${clean(client?.name || client?.fullName)}` : null,
    clean(expert?.name || expert?.fullName) ? `Expert: ${clean(expert?.name || expert?.fullName)}` : null,
  ].filter(Boolean);
};

const SYSTEM_PROMPT = [
  "You help a Catalance project manager read a project chat quickly.",
  "Read the project facts and the last chat messages. Write ONE plain sentence of at most 160 characters that says where the problem is right now and who it waits on.",
  "Use only what the facts and the messages say. Do not add numbers, dates or names that are not written there.",
  "Do not promise anything, do not use the word 'will', and never mention money, prices, payments or refunds.",
  "If nothing is wrong, say what the project is waiting for. Reply with the sentence only.",
].join(" ");

export const buildSummaryPrompt = ({ facts = [], messages = [] }) => [
  { role: "system", content: SYSTEM_PROMPT },
  {
    role: "user",
    content: [
      "Facts:",
      ...facts.map((line) => `- ${line}`),
      "",
      `Last messages (oldest first):`,
      ...(messages.length ? messages.map((message) => `${message.senderLabel}: ${message.text}`) : ["(none)"]),
    ].join("\n"),
  },
];

// ------------------------------------------------------------------ the service

/** "[SCOPE:CLIENT] text" → "text", spaces collapsed, cut for the prompt. */
export const summaryMessageText = (content) => clean(String(content || "").replace(/^\[SCOPE:\w+\]\s*/i, "")).slice(0, MESSAGE_TEXT_MAX);

/**
 * deps:
 *   loadFacts(projectId, context)    → { project, client, expert, manager, health } | null (project-health.js)
 *   loadMessages(projectId, context) → the last messages, oldest first: [{ id, createdAt, senderLabel, text }]
 *   getLlm()                         → the AI PM's model client ({ complete }) or null without an AI key
 * getSummary(projectId, context) → { lines: [line1, line2], source: "AI" | "FACTS", generatedAt } or null (no facts).
 * `context` goes to the loaders as it is (the controller gives { project }).
 */
export const createChatSummaryService = ({
  loadFacts,
  loadMessages,
  getLlm = async () => null,
  now = () => new Date(),
  ttlMs = SUMMARY_TTL_MS,
  logger = console,
  maxEntries = MAX_CACHED_PROJECTS,
} = {}) => {
  const cache = new Map(); // projectId → { key, at, aiLine | null }
  const inflight = new Map(); // projectId → Promise of the AI line

  const remember = (projectId, entry) => {
    cache.delete(projectId);
    cache.set(projectId, entry);
    while (cache.size > maxEntries) cache.delete(cache.keys().next().value);
  };

  const askAi = async ({ facts, messages, sourcesText, projectId = null }) => {
    let llm = null;
    try {
      llm = await getLlm();
    } catch {
      llm = null;
    }
    if (!llm || typeof llm.complete !== "function" || !messages.length) return null;
    try {
      const reply = await llm.complete({ projectId, messages: buildSummaryPrompt({ facts, messages }), temperature: 0.2, maxTokens: 120, timeoutMs: 15000 });
      const content = typeof reply === "string" ? reply : reply?.content;
      const verdict = checkSummaryLine(Array.isArray(content) ? content.map((part) => part?.text || "").join(" ") : content, summarySources(sourcesText));
      if (!verdict.ok) {
        logger.info?.(`[PM chat summary] AI sentence not used (${verdict.reasons.join(", ")}).`);
        return null;
      }
      return verdict.text;
    } catch (error) {
      logger.warn?.("[PM chat summary] AI sentence failed:", error?.message || "error");
      return null;
    }
  };

  const getSummary = async (projectId, context = {}) => {
    const id = String(projectId || "");
    const [factsRow, rawMessages] = await Promise.all([loadFacts(id, context), loadMessages(id, context)]);
    if (!factsRow?.health) return null;
    const { health } = factsRow;
    const messages = (Array.isArray(rawMessages) ? rawMessages : []).slice(-SUMMARY_MESSAGE_COUNT);
    const line1 = buildFactsLine(health);
    const last = messages[messages.length - 1] || null;
    const key = last ? `${last.id}|${new Date(last.createdAt || 0).getTime()}` : "none";
    const nowDate = now();

    let entry = cache.get(id);
    const fresh = entry && entry.key === key && nowDate.getTime() - entry.at.getTime() < ttlMs;
    if (!fresh) {
      if (!inflight.has(id)) {
        const facts = factsForPrompt({ ...factsRow, factsLine: line1 });
        const sourcesText = [...facts, ...messages.map((message) => `${message.senderLabel} ${message.text}`)];
        inflight.set(
          id,
          askAi({ facts, messages, sourcesText, projectId: id })
            .then((aiLine) => {
              const made = { key, at: now(), aiLine };
              remember(id, made);
              return made;
            })
            .finally(() => inflight.delete(id))
        );
      }
      entry = await inflight.get(id);
    }

    if (entry?.aiLine) return { lines: [line1, entry.aiLine], source: "AI", generatedAt: entry.at.toISOString() };
    return { lines: [line1, buildFactsProblemLine(health)], source: "FACTS", generatedAt: nowDate.toISOString() };
  };

  return { getSummary, clear: () => cache.clear(), cacheSize: () => cache.size };
};
