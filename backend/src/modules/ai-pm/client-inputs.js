// WS-B2: files and access the client must send (logo, photos, page text, website or page access).
//
// An SOP step marked "Needs the client" (sop-library.js needsClientInput) becomes a task waiting on the
// client: status BLOCKED, waitingOn CLIENT, with the date the client was given as its due date. The
// client is asked directly (in the first message, or with a separate INPUT_REQUEST), reminded with
// INPUT_CHASE after Rules inputChaseWorkingDays (at most Rules inputMaxChases times), and after that,
// once the date has passed, the human PM gets a CLIENT_INPUT_LATE decision. While the client is late the
// expert's next dates in that part move by the working days lost (logged, the expert is told).
// A client reply with a file, or "sent / shared / uploaded", marks it received: the task goes back to
// the expert at once and the expert is told. When the expert says they are waiting for the client, the
// client is asked directly with a date; a person is asked only when it does not come by then.
//
// Round 5 (P4): two kinds of steps need the client. A "collection" step IS getting something from the client
// (SOP clientProvides: "Collect / Request / Gather / Obtain …", "Get … from the client", or ticked in the SOP
// editor): it goes only to the client (task-roles.js: the client leads it), the expert never gets it and
// sees "waiting for the client" until it arrives, and it is DONE (COMPLETED) when the client sends it. A work
// step that needs an input (clientProvides off) waits for the input and then goes back to the expert, as
// before. One thing is asked for once: a second step that needs the same thing rides on the first request
// (sameAs) and the reminders follow that one record; a thing the client already sent is never asked again.
// A running project's collection step the client sent earlier (given back to the expert before round 5) is
// closed by the next morning run; no date is changed.
//
// Round 3: a step the client leads (SOP assignedRole CLIENT, or a part given to the client in
// src/shared/lib/sop-task-roles.js; see task-roles.js, helpers.leadOf) is asked the same way ("your input on <step>"). When the client says it
// is sent, that step waits for the project manager to check it in Catalance (CLAIMED_DONE, waitingOn
// CATALANCE), not for the expert. Steps the project manager leads are never asked from the client.
//
// State lives in the project settings (saved with them at the end of every run):
//   settings.clientInputs = { [id]: { id, source: "sop"|"lead"|"blocker", taskId, sopTaskKey, label, ask,
//     status: OPEN|RECEIVED|CLOSED, createdAt, dueAt, firstDueAt, planDueAt, via, askedAt, lastAskedAt,
//     chases, attempts, escalatedAt, receivedAt, closedWhy,
//     sameAs?, closedTask?, retoldAt? } }   (id "t:<taskId>", or "b:<messageId>"; round 5: sameAs = the request
//     this one rides on, closedTask = the collection step was done on receipt, retoldAt = the expert was told
//     the client already sent it)
//   settings.inputShifts = { [phaseId]: working days the part's dates were moved }
//
// createClientInputs(helpers) is called inside createAiPmEngine with the engine's own helpers, so every
// change goes through the same writes, messages, run log and escalations as the rest of the engine.

import {
  ESCALATION_TYPE,
  MESSAGE_MODE,
  OUTBOX_KIND,
  OUTBOX_STATUS,
  PHASE_STATUS,
  SENDER_ROLE,
  TASK_STATUS,
  WAITING_ON,
} from "./constants.js";
import { addWorkingDays, atIst, istDateKey, isWorkingDay } from "./clock.js";
import { checkOutgoing } from "./guard.js";

export const DUE_HOUR = 18; // the client is given a working day until 6 pm India time
const DAY_MS = 24 * 60 * 60 * 1000;
const META_CACHE_MS = 10 * 60 * 1000;
const DONE_STATUSES = [TASK_STATUS.VERIFIED, TASK_STATUS.APPROVED, TASK_STATUS.COMPLETED, TASK_STATUS.CANCELLED];

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const iso = (value) => (value ? new Date(value).toISOString() : null);
const toDate = (value) => (value ? new Date(value) : null);
const later = (a, b) => (!a ? b : !b ? a : new Date(a) > new Date(b) ? new Date(a) : new Date(b));
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const DAY_TEXT = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" });
/** "Mon, 4 Jan" (India time), for the project manager. */
const dayText = (value) => (value ? DAY_TEXT.format(new Date(value)) : "");
const firstName = (person) => clean(typeof person === "string" ? person : person?.fullName || person?.name || "").split(" ")[0] || "";

/** Working days after `from`'s IST day up to and including `to`'s IST day (by date, not by hour). */
export const workingDayGap = (from, to) => {
  if (!from || !to) return 0;
  const end = istDateKey(to);
  let cursor = atIst(istDateKey(from), 12);
  let count = 0;
  for (let i = 0; i < 400; i += 1) {
    cursor = new Date(cursor.getTime() + DAY_MS);
    if (istDateKey(cursor) > end) break;
    if (isWorkingDay(cursor)) count += 1;
  }
  return count;
};

/** 6 pm on the working day `days` working days after `now` (India time). */
export const inputDueDate = (now, days) => addWorkingDays(atIst(now, DUE_HOUR), Math.max(1, Number(days) || 1));

// ------------------------------------------------------------------ reading messages

// The client says it was sent ("sent", "shared the photos", "uploaded", "bhej diya").
const SENT_RE =
  /\b(?:sent|shared|uploaded|attached|emailed|mailed|forwarded|here (?:is|are)|please find|bhej(?:a|e|i)?\s+(?:diya|diye|di|dia|hai|hain)|bhej\s+rahi|share\s+(?:kar\s+)?(?:diya|diye|di|kiya|kar diya)|upload\s+(?:kar\s+)?(?:diya|diye|di|kiya|kar diya)|de\s+(?:diya|diye|di))\b/i;
// …but not "will send", "not sent yet", "I'll share tomorrow", "nahi bheja".
const NOT_YET_RE =
  /(?:\b(?:not|haven'?t|hasn'?t|didn'?t|won'?t|will|shall|going to|gonna|later|tomorrow|soon|nahi|nahin|nhi|baad mein)\b|'ll\b)/i;

const GENERIC_SENT_RE = /^\W*(?:sent|shared|uploaded|done)\W*$|\b(?:them|it|everything|all|files?|details|stuff|sab|saare|sabhi)\b/i;

/** True when a client message says the asked things were sent, or carries a file. */
export const saysSent = (message) => {
  if (message?.attachment) return true;
  const text = String(message?.content || "");
  return SENT_RE.test(text) && !NOT_YET_RE.test(text);
};

// What the expert is waiting for → plain words for the client (never money, never "password").
const ITEM_WORDS = [
  [/\blogos?\b/i, "your logo"],
  [/\b(?:photos?|images?|pics?|pictures?|imagery|photographs?)\b/i, "the photos"],
  [/\b(?:videos?|footage|clips?|raw files?)\b/i, "the videos"],
  [/\b(?:content|texts?|copy|copies|write[-\s]?ups?|descriptions?|captions?|wording)\b/i, "the page text"],
  [/\bmenu\b/i, "the menu"],
  [/\b(?:domain|hosting|cpanel|server|godaddy|hostinger)\b/i, "access to your hosting and domain"],
  [/\b(?:instagram|facebook|meta|social)\b/i, "access to your social media pages"],
  [/\b(?:ads? accounts?|ads manager|pixel)\b/i, "access to your ad accounts"],
  [/\b(?:brand(?:ing)?\s+(?:kit|guide|guidelines|colou?rs|fonts|files|assets)|colou?rs|fonts)\b/i, "your brand colours and fonts"],
  [/\b(?:access|login|log in|credentials?)\b/i, "the access we need"],
  [/\b(?:feedback|approval|confirmation|go[-\s]?ahead|answer|reply|response|decision)\b/i, "your feedback"],
  [/\b(?:details|info|information|documents?|docs?|files?|assets?|materials?|data)\b/i, "the files"],
];
const WAIT_WORDS_RE =
  /\b(?:waiting|wait(?:ing)?\s+(?:for|on)|still\s+need|need(?:s|ed)?|requires?|required|haven'?t\s+(?:got|received)|hasn'?t\s+(?:sent|shared|given)|has\s+not\s+(?:sent|shared|given)|not\s+(?:yet\s+)?(?:received|sent|shared|given)|pending|didn'?t\s+(?:get|receive|send)|yet\s+to\s+(?:receive|get|send|share)|stuck|blocked|can'?t\s+(?:start|continue|proceed)|cannot\s+(?:start|continue|proceed)|chahiye|intezaar|wait\s+kar)\b|\b(?:nahi|nahin|nhi)\s+(?:mila|mile|mili|aaya|aaye|aayi|bheja|bheje|bheji|diya|diye|di)\b/i;
// Plainly waiting for a thing (enough without naming the client when a thing is named).
const STRONG_WAIT_RE =
  /\b(?:waiting\s+(?:for|on)|still\s+(?:need|waiting)|not\s+(?:yet\s+)?received|haven'?t\s+received|yet\s+to\s+(?:receive|get)|didn'?t\s+(?:get|receive))\b|\b(?:nahi|nahin|nhi)\s+(?:mila|mile|mili|aaya|aaye|aayi)\b/i;
const OTHER_PARTY_RE = /\b(?:catalance|pm|project manager|manager|admin|support team)\b/i;
const MONEY_WAIT_RE = /\b(?:payments?|paid|pay|invoice|money|amount|advance|installment|instalment|salary|payout)\b/i;

/**
 * Is the expert waiting for something from the client? → { waiting, items: ["the photos", …] }.
 * Used when the reader gives no waitingOnClient / waitingFor (chat-reader, WS-B1).
 */
/** Does the message name the client ("client", "from her", "unka", the client's first name)? */
export const namesTheClient = (text, clientName = "") => {
  const name = clean(clientName);
  const clientRe = new RegExp(`\\b(?:client|customer|clients|customers|from (?:them|her|him)|unhone|unka|unki${name && name.length > 1 ? `|${escapeRegex(name)}` : ""})\\b`, "i");
  return clientRe.test(String(text || ""));
};

export const detectClientWait = (text, { clientName = "" } = {}) => {
  const value = String(text || "");
  const items = [...new Set(ITEM_WORDS.filter(([pattern]) => pattern.test(value)).map(([, words]) => words))];
  if (!value.trim() || MONEY_WAIT_RE.test(value)) return { waiting: false, items: [] };
  const namesClient = namesTheClient(value, clientName);
  const waits = WAIT_WORDS_RE.test(value);
  let waiting = false;
  if (namesClient && waits) waiting = true;
  else if (!OTHER_PARTY_RE.test(value) && items.length && STRONG_WAIT_RE.test(value)) waiting = true;
  // "the access we need" and "the files" are vague: drop them when something clearer was named.
  const clear = items.filter((item) => !["the access we need", "the files"].includes(item));
  return { waiting, items: waiting ? (clear.length ? clear : items) : [] };
};

const joinWords = (list) => (list.length <= 1 ? list[0] || "" : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);
const safeForClient = (text) => {
  const value = clean(text).replace(/[.;:!]+$/, "");
  const safe = (text) => checkOutgoing(text, { role: SENDER_ROLE.CLIENT }).ok;
  return value && value.length <= 120 && safe(value) && safe(`Please share ${value} by Wednesday.`) ? value : "";
};

// ------------------------------------------------------------------ the module

const CLIENT_TAIL_RE = /\s+(?:together\s+)?(?:with|for|from|by)\s+(?:the\s+)?client\s*[.!]?\s*$/i;
export const withoutClientTail = (title) => String(title || "").replace(CLIENT_TAIL_RE, "").trim();

export const createClientInputs = (helpers = {}) => {
  const {
    prisma,
    sopLibrary,
    logger = console,
    updateTask,
    updatePhase,
    sendMessage,
    compose,
    raiseEscalation,
    logChange,
    taskById,
    phaseById,
    tasksOfPhase,
    // (ctx, task) → "CLIENT" | "EXPERT" | "PM" | null: who leads the task (task-roles.js, from the SOP).
    leadOf = () => null,
  } = helpers;

  // Round 3: a task the client leads is asked from the client like a step that needs the client's files;
  // a task the project manager leads is never asked from the client or given to the expert.
  const leadRoleOf = (ctx, task) => {
    try {
      return task ? leadOf(ctx, task) || null : null;
    } catch {
      return null;
    }
  };
  const clientLeads = (ctx, task) => leadRoleOf(ctx, task) === "CLIENT";
  const pmLeads = (ctx, task) => leadRoleOf(ctx, task) === "PM";
  /** Asked from the client: a step that needs the client's files (not a project manager's step), or a client-led step. */
  const askable = (ctx, task) => Boolean((metaOf(ctx, task)?.needsClientInput && !pmLeads(ctx, task)) || clientLeads(ctx, task));
  /** Who a task waits on when it is not waiting for the client any more: its lead (the expert when unknown). */
  const backTo = (ctx, task) => {
    const role = leadRoleOf(ctx, task);
    return role === "CLIENT" ? WAITING_ON.CLIENT : role === "PM" ? WAITING_ON.CATALANCE : WAITING_ON.FREELANCER;
  };

  // ---------------- what each SOP step needs from the client (the live SOP library) ----------------
  const metaCache = new Map();

  /**
   * sopTaskKey → { needsClientInput, clientLabel, clientAsk, inputDueDays } for one project, from the
   * live SOP library (so an admin's change reaches running projects). Daily and start runs read it fresh,
   * other runs may use a copy up to 10 minutes old. Never throws: no meta means nothing is asked.
   */
  const loadMeta = async (aiProject, project, kind) => {
    const map = new Map();
    if (!project || typeof sopLibrary?.resolveForProject !== "function") return map;
    const cacheKey = aiProject?.id || project.id;
    const cached = metaCache.get(cacheKey);
    const fresh = kind === "DAILY" || kind === "START";
    if (!fresh && cached && Date.now() - cached.at < META_CACHE_MS) return cached.map;
    try {
      const sop = await sopLibrary.resolveForProject({
        id: project.id,
        title: project.title,
        serviceKey: project.serviceKey,
        serviceType: project.serviceType,
        customSop: project.customSop,
      });
      for (const phase of sop?.phases || []) {
        for (const step of phase?.steps || []) {
          if (!step?.sopTaskKey) continue;
          const days = Number(step.inputDueDays);
          map.set(String(step.sopTaskKey), {
            needsClientInput: step.needsClientInput === true,
            clientLabel: clean(step.clientLabel) || null,
            clientAsk: clean(step.clientAsk) || null,
            inputDueDays: Number.isInteger(days) && days >= 1 && days <= 10 ? days : 2,
            // Round 5 (P4): a collection step (the client provides it, no expert work): done on receipt.
            clientProvides: step.needsClientInput === true && step.clientProvides === true,
          });
        }
      }
    } catch (error) {
      logger.warn?.("[AI PM] could not read what the SOP steps need from the client:", error?.message || error);
    }
    if (metaCache.size > 500) metaCache.clear();
    metaCache.set(cacheKey, { at: Date.now(), map });
    return map;
  };

  const metaOf = (ctx, task) => (task?.sopTaskKey && ctx.stepMeta instanceof Map ? ctx.stepMeta.get(String(task.sopTaskKey)) || null : null);

  /**
   * Round 5 (P4): a collection step: the step IS getting something from the client (SOP clientProvides, e.g.
   * "Get the logo and photos from the client"). It goes only to the client and is done when the client sends
   * it; the expert never gets it. A work step that needs an input (clientProvides off) goes back to the expert.
   */
  const collects = (ctx, task) => Boolean(task && !task.isChangeRequest && metaOf(ctx, task)?.clientProvides === true && !pmLeads(ctx, task));

  /** The name a client reads for a task: the SOP step's client label, else its title. */
  // Without a client label, a step name written for the team ("Agree the sitemap with the client") loses its
  // "with the client" ending: the client reads "Agree the sitemap".
  const nameOf = (ctx, task) => clean(metaOf(ctx, task)?.clientLabel) || withoutClientTail(clean(task?.title)) || clean(task?.title) || "the work";

  // ---------------- state ----------------
  const entriesOf = (ctx) => {
    if (!ctx.settings.clientInputs || typeof ctx.settings.clientInputs !== "object" || Array.isArray(ctx.settings.clientInputs)) ctx.settings.clientInputs = {};
    return ctx.settings.clientInputs;
  };
  const openEntries = (ctx) => Object.values(entriesOf(ctx)).filter((entry) => entry && entry.status === "OPEN");
  const itemsOf = (entries) => entries.map((entry) => ({ ask: entry.ask, label: entry.label }));
  const isWaitingTask = (task) => task?.status === TASK_STATUS.BLOCKED && task?.waitingOn === WAITING_ON.CLIENT;

  const record = (ctx, entry, note) => logChange(ctx, { entity: "client_input", id: entry.id, taskId: entry.taskId || null, label: entry.label, status: entry.status, note });

  const newEntry = (ctx, { id, source, task = null, label, ask, dueAt }) => {
    const entry = {
      id,
      source,
      taskId: task?.id || null,
      sopTaskKey: task?.sopTaskKey || null,
      label,
      ask,
      status: "OPEN",
      createdAt: ctx.now.toISOString(),
      dueAt: iso(dueAt),
      firstDueAt: iso(dueAt),
      planDueAt: iso(task?.dueDate),
      via: null,
      askedAt: null,
      lastAskedAt: null,
      chases: 0,
      attempts: 0,
    };
    entriesOf(ctx)[id] = entry;
    return entry;
  };

  const entryForTask = (ctx, task, meta, dueAt, source = "sop") => {
    // A client-led step that is not about files ("Review the proposal and define the sitemap") asks for the
    // client's input on it: "please share your input on "Review the proposal and define the sitemap"".
    if (!meta?.needsClientInput && clientLeads(ctx, task)) {
      const label = clean(meta?.clientLabel) || nameOf(ctx, task);
      const ask = safeForClient(`your input on "${label}"`) || "your input on the next step";
      return newEntry(ctx, { id: `t:${task.id}`, source: "lead", task, label, ask, dueAt });
    }
    const label = clean(meta?.clientLabel) || clean(task.title);
    const ask = safeForClient(meta?.clientAsk) || safeForClient(label.charAt(0).toLowerCase() + label.slice(1)) || "the files we need";
    return newEntry(ctx, { id: `t:${task.id}`, source, task, label, ask, dueAt });
  };

  /** The task waits for the client: on hold, waiting on the client, due when the client was asked to send it. */
  const holdTask = async (ctx, task, entry, why) => {
    if (!task || DONE_STATUSES.includes(task.status)) return;
    const dueDate = later(task.dueDate, entry.dueAt);
    await updateTask(ctx, task, { status: TASK_STATUS.BLOCKED, waitingOn: WAITING_ON.CLIENT, dueDate }, why);
  };

  /** Gives a task back to its lead: the expert (received, or nobody could be asked), or the client's own to-do. */
  const releaseTask = async (ctx, entry, { dueDate, why }) => {
    const task = taskById(ctx, entry.taskId);
    if (!task || !isWaitingTask(task)) return;
    const status = task.lastAssignedAt ? TASK_STATUS.IN_PROGRESS : TASK_STATUS.TODO;
    await updateTask(ctx, task, { status, waitingOn: backTo(ctx, task), ...(dueDate ? { dueDate } : {}) }, why);
  };

  /** Round 5 (P4): a collection step the client provided is done (it was never the expert's work). */
  const completeCollected = async (ctx, task, why) => {
    if (!task || DONE_STATUSES.includes(task.status)) return;
    await updateTask(ctx, task, { status: TASK_STATUS.COMPLETED, waitingOn: WAITING_ON.NONE, completedAt: ctx.now }, `${why}: the client's part is done, nothing for the expert to do`);
  };

  /**
   * The client sent what was asked. Round 5: a collection step is done (closed). A step the expert leads
   * goes back to the expert; a step the client leads is the client's part done: the project manager checks
   * it and ticks it in Catalance (reported done, waiting on the project manager), and the AI picks that up
   * from Catalance.
   */
  const receivedTask = async (ctx, entry, { dueDate, why }) => {
    const task = taskById(ctx, entry.taskId);
    if (task && isWaitingTask(task) && collects(ctx, task)) {
      await completeCollected(ctx, task, why);
      entry.closedTask = true;
      return;
    }
    if (task && isWaitingTask(task) && clientLeads(ctx, task)) {
      await updateTask(ctx, task, { status: TASK_STATUS.CLAIMED_DONE, waitingOn: WAITING_ON.CATALANCE }, `${why}: the project manager checks it in Catalance`);
      return;
    }
    await releaseTask(ctx, entry, { dueDate, why });
  };

  const close = async (ctx, entry, why) => {
    entry.status = "CLOSED";
    entry.closedWhy = why;
    entry.closedAt = ctx.now.toISOString();
    await releaseTask(ctx, entry, { dueDate: entry.planDueAt ? new Date(entry.planDueAt) : null, why: `not waiting for the client any more: ${why}` });
    record(ctx, entry, why);
    // Round 5: the requests that rode on this one (the same thing for another step) end with it.
    for (const follower of followersOf(ctx, entry)) await close(ctx, follower, why);
  };

  // ---------------- one record for one thing (round 5, P4) ----------------
  // The same thing asked for by two steps (a collection step and a work step that needs it, or two steps
  // with the same words) is asked ONCE: the second step's request rides on the first one (sameAs) and is
  // never sent, reminded or reported on its own; it is received or closed with it. A thing the client
  // already sent is never asked for again.
  const itemKeyOf = (entry) =>
    clean(entry?.ask || entry?.label || "")
      .toLowerCase()
      .replace(/^(?:the|your)\s+/, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const followersOf = (ctx, entry) => Object.values(entriesOf(ctx)).filter((other) => other && other.sameAs === entry.id && other.status === "OPEN");
  const leadersOnly = (entries) => entries.filter((entry) => !entry.sameAs);

  /** → "ask" (a new request is needed), "linked" (rides on an open request), "received" (the client sent it). */
  const linkSameItem = (ctx, entry) => {
    const key = itemKeyOf(entry);
    if (!key) return "ask";
    const other = Object.values(entriesOf(ctx)).find(
      (item) => item && item.id !== entry.id && !item.sameAs && ["OPEN", "RECEIVED"].includes(item.status) && itemKeyOf(item) === key
    );
    if (!other) return "ask";
    entry.sameAs = other.id;
    if (other.status === "RECEIVED") {
      entry.status = "RECEIVED";
      entry.receivedAt = other.receivedAt || ctx.now.toISOString();
      record(ctx, entry, `the client already sent it with "${other.label}"`);
      return "received";
    }
    Object.assign(entry, { via: other.via, askedAt: other.askedAt, lastAskedAt: other.lastAskedAt, dueAt: other.dueAt || entry.dueAt, firstDueAt: other.firstDueAt || entry.firstDueAt });
    record(ctx, entry, `asked once together with "${other.label}"`);
    return "linked";
  };

  /** The date a step gets back once the client sent its input: its plan date (moved by the days lost), at least the next working day. */
  const releaseDue = (ctx, entry) => {
    const task = taskById(ctx, entry.taskId);
    const shift = task ? ctx.settings.inputShifts?.[task.phaseId] || 0 : 0;
    const planned = entry.planDueAt ? addWorkingDays(new Date(entry.planDueAt), shift) : null;
    return later(planned, addWorkingDays(atIst(ctx.now, DUE_HOUR), 1));
  };

  /** A riding request follows its leader: asked when it is asked, received or closed when it is. */
  const followLeaders = async (ctx) => {
    for (const entry of openEntries(ctx)) {
      if (!entry.sameAs) continue;
      const leader = entriesOf(ctx)[entry.sameAs];
      if (!leader || leader.status === "CLOSED") {
        await close(ctx, entry, leader ? leader.closedWhy || "the first request was closed" : "the first request is gone");
        continue;
      }
      Object.assign(entry, { via: leader.via, askedAt: leader.askedAt, lastAskedAt: leader.lastAskedAt, dueAt: leader.dueAt, firstDueAt: leader.firstDueAt || entry.firstDueAt });
      if (leader.status === "RECEIVED") {
        entry.status = "RECEIVED";
        entry.receivedAt = leader.receivedAt || ctx.now.toISOString();
        await receivedTask(ctx, entry, { dueDate: releaseDue(ctx, entry), why: `the client sent ${leader.label}` });
        record(ctx, entry, `received with "${leader.label}"`);
      }
    }
  };

  /** A new request for a task: held and asked, riding on an open one, or done at once when already sent. */
  const placeEntry = async (ctx, task, entry, why) => {
    const link = linkSameItem(ctx, entry);
    if (link === "received") {
      if (collects(ctx, task)) {
        await completeCollected(ctx, task, `the client already sent ${entry.label}`);
        entry.closedTask = true;
      }
      return link;
    }
    await holdTask(ctx, task, entry, why);
    return link;
  };

  // ---------------- messages ----------------
  const outboxStatus = (result) => (result?.skipped ? null : result?.outbox?.status || result?.status || null);
  const reached = (status) => status === OUTBOX_STATUS.SENT || status === OUTBOX_STATUS.PARTIAL;

  /**
   * One message to the client for `entries`. kind "request" | "chase" | "blocked".
   * Round 5 (P1): in the morning run the ask is one part of the client's single morning message (engine
   * sendMessage), so what depends on the written message (reached, the key confirmAsked follows) is kept when
   * that message goes out, and `then(outcome)` runs then. The return is that outcome, or { deferred: true }.
   */
  const askClient = async (ctx, entries, { kind, dueAt, dedupeKey, then = null }) => {
    const composed = await compose(
      ctx,
      "inputRequest",
      { project: ctx.project, client: ctx.client, expert: ctx.freelancer, items: itemsOf(entries), dueDate: dueAt, now: ctx.now, kind },
      SENDER_ROLE.CLIENT
    );
    // The first request (or the first ask for what the expert waits for) is the one confirmAsked follows.
    const followed = new Set(entries.filter((entry) => kind === "request" || (kind === "blocked" && !entry.askedAt)));
    for (const entry of entries) {
      entry.dueAt = iso(dueAt) || entry.dueAt;
      if (!followed.has(entry)) continue;
      entry.via = dedupeKey; // the expert's list of the same morning already counts it as asked
      entry.attempts = (entry.attempts || 0) + 1;
    }
    let outcome = null;
    const settle = async (result, { dedupeKey: usedKey = null } = {}) => {
      const status = outboxStatus(result);
      const sentAt = result?.outbox?.sentAt ? new Date(result.outbox.sentAt).toISOString() : ctx.now.toISOString();
      for (const entry of entries) {
        if (followed.has(entry)) {
          if (usedKey) entry.via = usedKey; // the one morning message has its own key
          if (reached(status)) entry.askedAt = entry.askedAt || sentAt;
        }
        if (reached(status) || (kind !== "request" && status)) entry.lastAskedAt = sentAt;
      }
      outcome = { result, status, skipped: result?.skipped || (!status ? "not_written" : null) };
      if (typeof then === "function") await then(outcome);
    };
    const result = await sendMessage(ctx, {
      kind: kind === "chase" ? OUTBOX_KIND.INPUT_CHASE : OUTBOX_KIND.INPUT_REQUEST,
      toRole: SENDER_ROLE.CLIENT,
      toUserId: ctx.client?.id,
      composed,
      dedupeKey,
      after: settle,
    });
    // A sender that does not run `after` (tests, older callers): the message is written now.
    if (!outcome && !result?.deferred) await settle(result || {}, { dedupeKey });
    return outcome || { result, status: null, skipped: null, deferred: true };
  };

  /**
   * The client said they sent what was asked: a short reply that the expert has it (fixed text, so it goes
   * out even when client messages are drafts). Not when a person has taken over: they answer.
   */
  const thankClient = async (ctx, entries, { dedupeKey }) => {
    if (ctx.silent || !ctx.client?.id || !entries.length) return null;
    const composed = await compose(
      ctx,
      "inputRequest",
      { project: ctx.project, client: ctx.client, expert: ctx.freelancer, items: itemsOf(entries), now: ctx.now, kind: "received" },
      SENDER_ROLE.CLIENT
    );
    return sendMessage(ctx, { kind: OUTBOX_KIND.THANKS, toRole: SENDER_ROLE.CLIENT, toUserId: ctx.client.id, composed, dedupeKey });
  };

  /** A short note to the expert. kind "asked" | "noted" | "received" | "moved". */
  const tellExpert = async (ctx, { kind, entries, dueAt = null, tasks = [], dedupeKey }) => {
    if (!ctx.freelancer?.id || !entries.length) return null;
    const composed = await compose(
      ctx,
      "inputUpdate",
      { project: ctx.project, freelancer: ctx.freelancer, client: ctx.client, items: itemsOf(entries), dueDate: dueAt, now: ctx.now, kind, tasks },
      SENDER_ROLE.FREELANCER
    );
    return sendMessage(ctx, { kind: OUTBOX_KIND.NOTE, toRole: SENDER_ROLE.FREELANCER, toUserId: ctx.freelancer.id, composed, dedupeKey });
  };

  // ---------------- the first message (startProject) ----------------

  /** Creates the entries for the first part's client-input steps (once per start). */
  const planKickoff = async (ctx, phase) => {
    if (ctx.kickoffInputs) return ctx.kickoffInputs;
    ctx.kickoffInputs = { entries: [], held: [], dueAt: null };
    if (!phase) return ctx.kickoffInputs;
    const tasks = tasksOfPhase(ctx, phase).filter(
      (task) => askable(ctx, task) && [TASK_STATUS.TODO, TASK_STATUS.IN_PROGRESS].includes(task.status) && !entriesOf(ctx)[`t:${task.id}`]
    );
    if (!tasks.length) return ctx.kickoffInputs;
    // One date for everything asked in one message: the soonest one.
    const dueAt = inputDueDate(ctx.now, Math.min(...tasks.map((task) => metaOf(ctx, task)?.inputDueDays || 2)));
    const entries = [];
    const held = []; // round 5: every task held for the client (also the ones riding on another request)
    for (const task of tasks) {
      const entry = entryForTask(ctx, task, metaOf(ctx, task), dueAt);
      const link = await placeEntry(ctx, task, entry, `waiting for the client: ${entry.label}`);
      if (link === "received") continue;
      held.push(entry);
      if (link === "linked") continue;
      record(ctx, entry, "asked in the first message");
      entries.push(entry);
    }
    ctx.kickoffInputs = { entries, held, dueAt };
    return ctx.kickoffInputs;
  };

  /**
   * Extra arguments for composer.kickoff (the one call in startProject). For the expert: the first tasks
   * without the ones waiting for the client, with their due dates, and what the client was asked for. For
   * the client: what to send first, in the welcome when client messages go out by themselves; when a
   * person checks client messages first (DRAFT), the welcome waits for them, so the request goes now as
   * its own fixed message (INPUT_REQUEST). Joining a running project: nothing is asked here (the daily
   * run asks). Never throws.
   */
  const kickoffArgs = async (ctx, { role, joining = false, firstTasks = [], phase = null } = {}) => {
    const base = { now: ctx.now };
    const withDue = (list) => (list || []).map((item) => ({ ...item, dueDate: taskById(ctx, item.id)?.dueDate || item.dueDate || null }));
    try {
      if (joining || !phase) return { ...base, firstTasks: withDue(firstTasks) };
      const { entries, held = entries, dueAt } = await planKickoff(ctx, phase);
      const asked = new Set(held.map((entry) => entry.taskId));
      if (role === SENDER_ROLE.FREELANCER) {
        return {
          ...base,
          firstTasks: withDue(firstTasks.filter((item) => !asked.has(item.id))),
          clientAsked: entries.length ? { client: ctx.client, items: itemsOf(entries), dueDate: dueAt } : null,
        };
      }
      if (role !== SENDER_ROLE.CLIENT || !entries.length) return base;
      if (ctx.aiProject.clientMessageMode === MESSAGE_MODE.AUTO) {
        for (const entry of entries) entry.via = `kickoff:${SENDER_ROLE.CLIENT.toLowerCase()}`;
        return { ...base, clientInputs: entries.map((entry) => ({ ask: entry.ask, label: entry.label, dueDate: dueAt })) };
      }
      await askClient(ctx, entries, { kind: "request", dueAt, dedupeKey: "input:kickoff" });
      return base;
    } catch (error) {
      logger.warn?.("[AI PM] could not prepare the client's first requests:", error?.message || error);
      return base;
    }
  };

  // ---------------- the daily run ----------------

  /** Entries whose task moved on without us (done, cancelled, edited by a person) are closed. */
  const sync = async (ctx) => {
    for (const entry of openEntries(ctx)) {
      if (!entry.taskId) continue;
      const task = taskById(ctx, entry.taskId);
      if (!task) await close(ctx, entry, "the task is gone");
      else if (DONE_STATUSES.includes(task.status)) await close(ctx, entry, "the task is done");
      else if (task.waitingOn !== WAITING_ON.CLIENT) {
        entry.status = "CLOSED";
        entry.closedWhy = "the task was given back to the expert";
        entry.closedAt = ctx.now.toISOString();
        record(ctx, entry, entry.closedWhy);
      }
    }
    // Round 5 (P4): a step the client provides that the client already sent (a running project from before round
    // 5 gave it back to the expert) is done: it was never the expert's work. Work the expert reported on it
    // (CLAIMED_DONE) stays for a person; no date changes.
    for (const entry of Object.values(entriesOf(ctx))) {
      if (!entry || entry.status !== "RECEIVED" || entry.closedTask || !entry.taskId) continue;
      const task = taskById(ctx, entry.taskId);
      if (!task || DONE_STATUSES.includes(task.status) || task.status === TASK_STATUS.CLAIMED_DONE || !collects(ctx, task)) continue;
      await completeCollected(ctx, task, `the client sent ${entry.label} earlier`);
      entry.closedTask = true;
      record(ctx, entry, "the step the client provides is done");
    }
  };

  /** Was the first request delivered? (A welcome or request may wait as a draft or in the queue.) */
  const confirmAsked = async (ctx) => {
    const again = [];
    for (const entry of leadersOnly(openEntries(ctx))) {
      if (entry.askedAt) continue;
      if (!entry.via) {
        again.push(entry);
        continue;
      }
      const row = await prisma.aiPmOutbox.findFirst({ where: { aiProjectId: ctx.aiProject.id, dedupeKey: entry.via } });
      const status = row?.status || null;
      if (reached(status)) {
        entry.askedAt = iso(row.sentAt) || ctx.now.toISOString();
        entry.lastAskedAt = entry.askedAt;
        record(ctx, entry, "the request reached the client");
      } else if (status === OUTBOX_STATUS.DRAFT || status === OUTBOX_STATUS.QUEUED) {
        continue; // a person sends it, or it goes out in the morning
      } else if (status === OUTBOX_STATUS.DISCARDED || status === OUTBOX_STATUS.BLOCKED) {
        await close(ctx, entry, status === OUTBOX_STATUS.DISCARDED ? "a person threw the request away" : "the safety check stopped the request");
      } else if ((entry.attempts || 0) >= 2) {
        await close(ctx, entry, "the request could not be sent");
      } else {
        again.push(entry); // never written (no client, the welcome was skipped) or failed: ask on its own
      }
    }
    return again;
  };

  /** Client-input steps of the parts in progress that were never asked for (running projects). */
  const newSteps = async (ctx) => {
    const created = [];
    const active = ctx.phases.filter((phase) => phase.status === PHASE_STATUS.IN_PROGRESS);
    for (const phase of active) {
      for (const task of tasksOfPhase(ctx, phase)) {
        const meta = metaOf(ctx, task);
        if (!askable(ctx, task) || entriesOf(ctx)[`t:${task.id}`]) continue;
        const open = [TASK_STATUS.TODO, TASK_STATUS.IN_PROGRESS].includes(task.status) || isWaitingTask(task);
        if (!open) continue;
        created.push({ task, meta });
      }
    }
    return created;
  };

  const requestMissing = async (ctx, again, fresh) => {
    if (!again.length && !fresh.length) return;
    const days = fresh.length ? Math.min(...fresh.map(({ meta }) => meta?.inputDueDays || 2)) : 2;
    const dueAt = inputDueDate(ctx.now, days);
    const created = [];
    for (const { task, meta } of fresh) {
      const entry = entryForTask(ctx, task, meta, dueAt);
      // Round 5: the same thing already asked (or sent) is not asked again.
      if ((await placeEntry(ctx, task, entry, `waiting for the client: ${entry.label}`)) !== "ask") continue;
      created.push(entry);
    }
    const entries = [...again, ...created];
    if (!entries.length) return;
    for (const entry of again) {
      if (!entry.dueAt || new Date(entry.dueAt) <= ctx.now) entry.dueAt = iso(dueAt);
      const task = taskById(ctx, entry.taskId);
      if (task && isWaitingTask(task) && new Date(entry.dueAt) > new Date(task.dueDate || 0)) await updateTask(ctx, task, { dueDate: new Date(entry.dueAt) }, "the client gets a new date");
    }
    const due = entries.map((entry) => new Date(entry.dueAt)).sort((a, b) => a - b)[0] || dueAt;
    const then = async ({ skipped }) => {
      if (skipped) {
        for (const entry of entries) await close(ctx, entry, `nobody could be asked (${skipped})`);
        return;
      }
      for (const entry of entries) record(ctx, entry, "asked the client");
      if (created.length) await tellExpert(ctx, { kind: "asked", entries: created, dueAt: due, dedupeKey: `input-asked:${istDateKey(ctx.now)}:${created[0].id}` });
    };
    await askClient(ctx, entries, { kind: "request", dueAt: due, dedupeKey: `input:${istDateKey(ctx.now)}:${entries[0].id}`, then });
  };

  /** Reminders after Rules inputChaseWorkingDays, at most Rules inputMaxChases times. */
  const chase = async (ctx) => {
    const days = Math.max(1, Number(ctx.rules?.inputChaseWorkingDays) || 1);
    const max = Math.max(0, Number(ctx.rules?.inputMaxChases ?? 2));
    const today = istDateKey(ctx.now);
    const due = leadersOnly(openEntries(ctx)).filter(
      (entry) => entry.askedAt && entry.lastAskedAt && istDateKey(entry.lastAskedAt) !== today && (entry.chases || 0) < max && workingDayGap(entry.lastAskedAt, ctx.now) >= days
    );
    if (!due.length) return;
    const future = due.map((entry) => toDate(entry.dueAt)).filter((date) => date && date > ctx.now).sort((a, b) => a - b)[0];
    const dueAt = future || inputDueDate(ctx.now, 1);
    const then = async ({ skipped }) => {
      if (skipped) return;
      for (const entry of due) {
        entry.chases = (entry.chases || 0) + 1;
        record(ctx, entry, `reminder ${entry.chases} of ${max}`);
      }
    };
    await askClient(ctx, due, { kind: "chase", dueAt, dedupeKey: `input-chase:${today}:${due[0].id}`, then });
  };

  /** After the reminders and the date: one decision for the human PM (each thing is reported once). */
  const escalateLate = async (ctx) => {
    const max = Math.max(0, Number(ctx.rules?.inputMaxChases ?? 2));
    const late = leadersOnly(openEntries(ctx)).filter(
      (entry) => !entry.escalatedAt && entry.askedAt && (entry.chases || 0) >= max && entry.dueAt && new Date(entry.dueAt) <= ctx.now
    );
    if (!late.length) return;
    const first = late[0];
    const task = taskById(ctx, first.taskId);
    const clientName = firstName(ctx.client) || "The client";
    const shift = task ? ctx.settings.inputShifts?.[task.phaseId] || 0 : 0;
    const names = joinWords(late.map((entry) => `"${entry.label}"`));
    await raiseEscalation(ctx, {
      type: ESCALATION_TYPE.CLIENT_INPUT_LATE,
      dedupeKey: `client-input-late:${first.id}`,
      title: `Client has not sent ${names} on ${ctx.project.title}`,
      whatHappened: `${clientName} was asked on ${dayText(first.askedAt)} to share ${names} by ${dayText(first.firstDueAt || first.dueAt)}, and has not sent ${late.length === 1 ? "it" : "them"} yet.`,
      triedSoFar: `Asked once and sent ${Math.max(...late.map((entry) => entry.chases || 0))} reminder(s).${shift ? ` The expert's dates in this part were moved by ${shift} working day(s).` : ""}`,
      decisionNeeded: "Please call the client, or tell the expert to go ahead without it.",
      relatedTaskId: first.taskId || null,
      relatedPhaseId: task?.phaseId || null,
    });
    for (const entry of late) {
      entry.escalatedAt = ctx.now.toISOString();
      record(ctx, entry, "the project manager was asked to decide");
    }
  };

  /** While the client is late, the expert's next dates in that part move by the working days lost. */
  const shiftDates = async (ctx) => {
    const late = openEntries(ctx).filter((entry) => entry.askedAt && entry.firstDueAt && istDateKey(entry.firstDueAt) < istDateKey(ctx.now));
    const byPhase = new Map();
    for (const entry of late) {
      const task = taskById(ctx, entry.taskId);
      if (!task) continue;
      const delay = workingDayGap(entry.firstDueAt, ctx.now);
      const current = byPhase.get(task.phaseId) || { delay: 0, entries: [], order: Infinity };
      current.delay = Math.max(current.delay, delay);
      current.entries.push(entry);
      current.order = Math.min(current.order, Number(task.order) || 0);
      byPhase.set(task.phaseId, current);
    }
    if (!ctx.settings.inputShifts || typeof ctx.settings.inputShifts !== "object") ctx.settings.inputShifts = {};
    for (const [phaseId, { delay, entries, order }] of byPhase) {
      const done = ctx.settings.inputShifts[phaseId] || 0;
      const add = delay - done;
      if (add <= 0) continue;
      const phase = phaseById(ctx, phaseId);
      const waitingIds = new Set(entries.map((entry) => entry.taskId));
      const moved = [];
      let latest = null;
      for (const task of phase ? tasksOfPhase(ctx, phase) : []) {
        if (!task.dueDate || DONE_STATUSES.includes(task.status)) continue;
        const isWaiting = waitingIds.has(task.id);
        if (!isWaiting && (Number(task.order) || 0) <= order) continue;
        if (!isWaiting && isWaitingTask(task)) continue;
        // Round 3: only the expert's dates move. A step the client or the project manager leads keeps its date,
        // also while it waits, so a late client step stays late (the client is told the work is behind).
        if (clientLeads(ctx, task) || pmLeads(ctx, task)) continue;
        const dueDate = addWorkingDays(task.dueDate, add);
        await updateTask(ctx, task, { dueDate }, `the client has not sent ${entries.map((entry) => entry.label).join(", ")}: date moved by ${add} working day(s)`);
        latest = later(latest, dueDate);
        if (!isWaiting) moved.push({ title: task.title, dueDate });
      }
      if (phase && latest && phase.dueDate && latest > new Date(phase.dueDate)) {
        await updatePhase(ctx, phase, { dueDate: latest }, "a task moved past the part's date while waiting for the client");
      }
      if (latest) ctx.settings.inputShifts[phaseId] = delay; // "the expert's dates were moved" only when some were
      if (moved.length) await tellExpert(ctx, { kind: "moved", entries, tasks: moved, dedupeKey: `input-moved:${phaseId}:${istDateKey(ctx.now)}` });
    }
  };

  /** The daily run (after the chat is read and before the day's tasks). Never throws. */
  const runDaily = async (ctx) => {
    try {
      await sync(ctx);
      await followLeaders(ctx); // round 5: requests riding on another one
      const again = await confirmAsked(ctx);
      const fresh = await newSteps(ctx);
      await requestMissing(ctx, again, fresh);
      await chase(ctx);
      await shiftDates(ctx);
      await escalateLate(ctx);
    } catch (error) {
      logger.error?.("[AI PM] client inputs step failed:", error?.message || error);
      logChange(ctx, { entity: "client_input", error: String(error?.message || error) });
    }
  };

  // ---------------- chat ----------------

  const wordsOf = (text) => new Set(String(text || "").toLowerCase().match(/[a-z]{4,}/g) || []);
  const STOP = new Set(["your", "with", "from", "have", "this", "that", "access", "share", "each", "page", "pages", "need", "please", "details", "files"]);
  const matches = (entry, text) => {
    const said = wordsOf(text);
    return [...wordsOf(`${entry.label} ${entry.ask}`)].some((word) => !STOP.has(word) && (said.has(word) || said.has(word.replace(/s$/, ""))));
  };

  /** A client message: a file, or "sent / shared / uploaded", marks what was asked as received. */
  /** → the entries marked received ([] when the message sent nothing that was asked for). */
  const onClientMessage = async (ctx, message) => {
    try {
      // Round 5: only the requests really asked; the ones riding on them follow (followLeaders).
      const open = leadersOnly(openEntries(ctx));
      if (!open.length || !saysSent(message)) return [];
      const named = open.filter((entry) => matches(entry, message.content));
      // Without a file or a named thing, only a plain "sent them" counts (not "I shared the link with my partner").
      if (!named.length && !message.attachment && !GENERIC_SENT_RE.test(String(message.content || ""))) return [];
      const received = named.length ? named : open;
      for (const entry of received) {
        entry.status = "RECEIVED";
        entry.receivedAt = ctx.now.toISOString();
        entry.receivedMessageId = message.id || null;
        await receivedTask(ctx, entry, { dueDate: releaseDue(ctx, entry), why: `the client sent ${entry.label}` });
        record(ctx, entry, message.attachment ? "the client sent a file" : "the client says it was sent");
      }
      await followLeaders(ctx);
      const note = await tellExpert(ctx, { kind: "received", entries: received, dedupeKey: `input-received:${message.id || istDateKey(ctx.now)}` });
      if (note && !note.skipped) await thankClient(ctx, received, { dedupeKey: `input-thanks:${message.id || istDateKey(ctx.now)}` });
      return received;
    } catch (error) {
      logger.error?.("[AI PM] could not mark the client's files as received:", error?.message || error);
      return [];
    }
  };

  /**
   * What the expert is waiting for: from the text first (its words name what was asked, like "the domain
   * login"), else from the reader's tag (WS-B1) when it says so.
   */
  const waitOf = (ctx, { tag, text }) => {
    const clientName = firstName(ctx.client);
    const detected = detectClientWait(text, { clientName });
    if (detected.waiting) return detected;
    const fromTag = tag?.waitingOnClient === true || (typeof tag?.waitingFor === "string" && tag.waitingFor.trim());
    if (fromTag) {
      const named = safeForClient(tag.waitingFor);
      return { waiting: true, items: named && named !== "client input" ? [named] : [] };
    }
    return detected;
  };

  /**
   * The expert says they are waiting for the client (a BLOCKER message or a "not done" status reply).
   * The client is asked directly with a date (or reminded, when it was asked already), the task waits on
   * the client, and the expert gets a short note. A person is asked only when it does not come by the
   * date (escalateLate). → true when handled (the caller then raises no blocker alert).
   */
  const onExpertWaiting = async (ctx, { task = null, text = "", tag = null, message = null } = {}) => {
    if (ctx.silent || message?.senderRole !== SENDER_ROLE.FREELANCER || !ctx.client?.id) return false;
    const wait = waitOf(ctx, { tag, text });
    if (!wait.waiting) return false;
    try {
      const open = leadersOnly(openEntries(ctx));
      const target = task && !DONE_STATUSES.includes(task.status) ? task : null;
      const own = target ? entriesOf(ctx)[`t:${target.id}`] : null;
      // Already asked for: the task's own request, else the open requests that name the same things
      // (all of them when the expert names nothing and no task). Otherwise a new request.
      let entries = [];
      if (own?.status === "OPEN") entries = [own.sameAs && entriesOf(ctx)[own.sameAs]?.status === "OPEN" ? entriesOf(ctx)[own.sameAs] : own];
      else {
        const named = wait.items.length ? open.filter((item) => wait.items.some((words) => matches(item, words))) : [];
        entries = named.length ? named : !target && !wait.items.length ? open : [];
      }
      const askWords = joinWords(wait.items);
      const today = istDateKey(ctx.now);
      const key = message?.id || today;
      // Round 5: what the client already sent is never asked for again. The expert is told it was shared (once);
      // when the expert still says it is missing, a person is asked (the caller raises the blocker).
      if (!entries.length) {
        const sent = Object.values(entriesOf(ctx)).filter(
          (item) => item && item.status === "RECEIVED" && !item.sameAs && (item === own || (wait.items.length && wait.items.some((words) => matches(item, words))))
        );
        if (sent.length) {
          if (sent.some((item) => item.retoldAt)) return false;
          for (const item of sent) {
            item.retoldAt = ctx.now.toISOString();
            record(ctx, item, "the expert asked for it again: told that the client already sent it");
          }
          await tellExpert(ctx, { kind: "received", entries: sent, dedupeKey: `input-received-again:${key}` });
          return true;
        }
      }
      if (entries.length) {
        for (const entry of entries) {
          if (entry.source === "blocker" && safeForClient(askWords)) entry.ask = safeForClient(askWords);
          const held = taskById(ctx, entry.taskId);
          if (held) await holdTask(ctx, held, entry, "the expert is waiting for the client");
        }
        // Asked on an earlier day: ask again now (counts as a reminder). Asked today or not sent yet: nothing more.
        const again = entries.filter((entry) => entry.askedAt && istDateKey(entry.lastAskedAt || entry.askedAt) !== today);
        if (again.length) {
          const future = again.map((entry) => toDate(entry.dueAt)).filter((date) => date && date > ctx.now).sort((a, b) => a - b)[0];
          const { skipped } = await askClient(ctx, again, { kind: "blocked", dueAt: future || inputDueDate(ctx.now, 1), dedupeKey: `input:blocked:${key}` });
          if (!skipped) for (const entry of again) entry.chases = (entry.chases || 0) + 1;
        }
        for (const entry of entries) record(ctx, entry, "the expert is waiting for it");
      } else {
        const dueAt = inputDueDate(ctx.now, 1);
        const plain = askWords.replace(/^(?:the|your)\s+/i, "");
        const label = plain ? plain.charAt(0).toUpperCase() + plain.slice(1) : nameOf(ctx, target);
        const ask = safeForClient(askWords) || safeForClient(metaOf(ctx, target)?.clientAsk) || "the files we need";
        const entry = newEntry(ctx, { id: target ? `t:${target.id}` : `b:${key}`, source: "blocker", task: target, label, ask, dueAt });
        if (target) {
          await holdTask(ctx, target, entry, "the expert is waiting for the client");
          if (text) await updateTask(ctx, target, { lastStatusNote: String(tag?.summary || text).slice(0, 1000) }, "what the expert wrote");
        }
        const { skipped } = await askClient(ctx, [entry], { kind: "blocked", dueAt, dedupeKey: `input:blocked:${key}` });
        if (skipped) {
          await close(ctx, entry, `the client could not be asked (${skipped})`);
          return false;
        }
        record(ctx, entry, "the expert is waiting for it: the client was asked");
        entries = [entry];
      }
      const soonest = entries.map((entry) => toDate(entry.dueAt)).filter(Boolean).sort((a, b) => a - b)[0] || null;
      await tellExpert(ctx, { kind: "noted", entries, dueAt: soonest, dedupeKey: `input-noted:${key}` });
      return true;
    } catch (error) {
      logger.error?.("[AI PM] could not ask the client for what the expert needs:", error?.message || error);
      return false;
    }
  };

  // ---------------- what other messages say ----------------

  /**
   * For the daily update: what the client still has to send, what is on hold, and whether the client was
   * already asked today (then the update is not needed for that alone).
   */
  const progressArgs = (ctx) => {
    const open = openEntries(ctx);
    const covered = new Set(open.map((entry) => entry.taskId).filter(Boolean));
    const waitingFor = itemsOf(leadersOnly(open)); // round 5: one line for one thing
    for (const task of ctx.tasks) {
      if (isWaitingTask(task) && !covered.has(task.id)) waitingFor.push({ ask: nameOf(ctx, task), label: nameOf(ctx, task) });
    }
    const onHold = ctx.tasks.filter((task) => task.status === TASK_STATUS.BLOCKED && task.waitingOn !== WAITING_ON.CLIENT).map((task) => nameOf(ctx, task));
    const askedToday = ctx.run.messages.some(
      (item) => [OUTBOX_KIND.INPUT_REQUEST, OUTBOX_KIND.INPUT_CHASE].includes(item.kind) && item.toRole === SENDER_ROLE.CLIENT && !item.skipped
    );
    return { waitingFor, onHold, blocked: waitingFor.length > 0 || onHold.length > 0, askedToday };
  };

  /** For the expert's morning list: what the client still has to send. */
  const waitingForExpert = (ctx) => {
    const open = leadersOnly(openEntries(ctx)).filter((entry) => entry.askedAt || entry.via);
    return open.length ? { client: ctx.client, items: itemsOf(open) } : null;
  };

  // Round 5 (P4): isCollection(ctx, task) → true for a step the client provides (the engine keeps it out of
  // every expert list).
  return { loadMeta, nameOf, kickoffArgs, runDaily, onClientMessage, onExpertWaiting, progressArgs, waitingForExpert, isCollection: collects };
};

// ------------------------------------------------------------------ the expert's project page (round 5, P4)

const WAIT_TASK_DONE = new Set([TASK_STATUS.VERIFIED, TASK_STATUS.APPROVED, TASK_STATUS.COMPLETED, TASK_STATUS.CANCELLED]);

/**
 * What the expert's project page shows next to the SOP steps (GET /api/ai-pm/expert/projects/:projectId/client-waits).
 * tasks: the AI PM's task rows; settings: AiPmProject.settings (clientInputs). Pure.
 *   state "waiting":  the step waits for the client (on hold until the client sends it)
 *   state "client":   a step the client provides, not asked yet (it is never the expert's work)
 *   state "received": a step the client provided, done when it arrived
 * → [{ key, state, label, dueDate }] in plan order (SOP steps only; never money, never a message text).
 */
export const clientWaitsForExpert = ({ tasks = [], settings = {} } = {}) => {
  const entries = settings && typeof settings.clientInputs === "object" && !Array.isArray(settings.clientInputs) ? settings.clientInputs : {};
  const out = [];
  const sorted = (Array.isArray(tasks) ? tasks : []).filter(Boolean).slice().sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
  for (const task of sorted) {
    const key = typeof task.sopTaskKey === "string" ? task.sopTaskKey.trim() : "";
    if (!key || task.isChangeRequest) continue;
    const entry = entries[`t:${task.id}`] || null;
    const leader = entry?.sameAs ? entries[entry.sameAs] || null : null;
    const label = clean(entry?.label || leader?.label) || withoutClientTail(clean(task.title)) || "Files from the client";
    if (task.status === TASK_STATUS.BLOCKED && task.waitingOn === WAITING_ON.CLIENT) {
      out.push({ key, state: "waiting", label, dueDate: iso(entry?.dueAt || leader?.dueAt || task.dueDate) });
    } else if (task.status === TASK_STATUS.COMPLETED && entry?.status === "RECEIVED" && entry.closedTask) {
      out.push({ key, state: "received", label, dueDate: null });
    } else if (!WAIT_TASK_DONE.has(task.status) && task.status !== TASK_STATUS.BLOCKED && task.waitingOn === WAITING_ON.CLIENT) {
      out.push({ key, state: "client", label, dueDate: null });
    }
  }
  return out;
};
