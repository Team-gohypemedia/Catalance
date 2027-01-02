// Decisions the human project manager works through (AiPmEscalation rows), WS-C:
//
//   DECISION_ACTIONS / ACTIONS_BY_TYPE   the buttons each kind of decision offers (one map, in code;
//                                        Rules → Decision buttons hide the optional ones)
//   createDecisions(deps)                built by engine.js with the engine's own helpers:
//     checkTiming(ctx)                   from every daily run, afternoon run and sweep: one late work
//                                        decision per project (closes itself), the silent expert ladder
//                                        (same evening alert, firm reminder, takeover) and tidying
//     runAction(id, input, actor)        POST /escalations/:id/action
//     bulkResolve(ids, { note, userId }) POST /escalations/bulk-resolve
//     notifyDateMoved(...)               a date moved later: a short note to the client (Rules)
//     catalog()                          GET /decision-actions (labels, previews of the fixed texts)
//
// People decide; the AI never does. Buttons send fixed texts (AI PM Control → Messages, delay.*) or the
// project manager's own words, which are checked for contact details, secrets and internal money words.
// Every action is written to the project's run log and kept on the decision (pmDecision = the action).

import {
  ESCALATION_STATUS,
  ESCALATION_TYPE,
  OPEN_TASK_STATUSES,
  OUTBOX_KIND,
  OUTBOX_STATUS,
  PHASE_STATUS,
  RUN_KIND,
  SENDER_ROLE,
  TASK_STATUS,
  WAITING_ON,
} from "./constants.js";
import { istDateKey, istParts, workingDaysBetween } from "./clock.js";
import {
  expertSilence,
  expertTakeoverEscalation,
  firmReminderNote,
  freelancerSilentEscalation,
  lateSignalKey,
  lateWorkEscalation,
  lateWorkSignals,
  openLateWork, // round 7 (S2)
  pastDueTasks, // round 7 (S2)
  shortDateTime,
  trackExpertSilence,
} from "./escalations.js";
import { checkOutgoing } from "./guard.js";
import { resolveProjectConversation, serializeChatMessage, whatsappNumber } from "./messenger.js";
import { parseDueDate } from "./plan-builder.js";
import { createAiPmTexts, fillPlaceholders, hasOverride } from "./brain/messages.js";
import { resolveAiPmSettings } from "./brain/settings.js";
import { EVENT, HANDLING, PERSON_REQUEST_TYPE, POLICY_BREACH_TYPE, decideHandling, handledByAiData, handlingFor } from "./event-handling.js"; // round 5 (P2); round 8 (P1): POLICY_BREACH_TYPE

const { OPEN, APPROVED, REJECTED, RESOLVED } = ESCALATION_STATUS;
const ACTIVE_PHASES = [PHASE_STATUS.IN_PROGRESS, PHASE_STATUS.AWAITING_APPROVAL];
const WORKABLE = [TASK_STATUS.TODO, TASK_STATUS.IN_PROGRESS, TASK_STATUS.CLAIMED_DONE];
const SILENT_TYPES = [ESCALATION_TYPE.FREELANCER_SILENT, ESCALATION_TYPE.EXPERT_TAKEOVER];
const MAX_COVERED_SIGNALS = 300;
const MAX_BULK = 500;
const MAX_TEXT = 2000;

const httpError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode, status: statusCode });
const toTime = (value) => (value ? new Date(value).getTime() : null);
const clip = (value, max) => {
  const text = String(value ?? "");
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};
const cleanInput = (value) =>
  String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

// ---------------------------------------------------------------------------------------------
// The buttons
// ---------------------------------------------------------------------------------------------

/**
 * Every button. input: what the dialog asks for (none | note | date | text | send | call | link).
 * closes: closes the decision by default (the dialog shows "Close this decision" for the ones with
 * `canKeepOpen`). outcome: the status when it closes. to: who gets a message. rule: the Rules switch
 * that shows it (AI PM Control → Rules → Decision buttons).
 */
export const DECISION_ACTIONS = Object.freeze({
  confirm: { label: "Confirm the part", input: "note", closes: true, outcome: APPROVED, tone: "primary", help: "Confirms the part in Catalance (the payment step), like the Confirm button on the project page." },
  move_date: { label: "Move the date", input: "date", closes: true, canKeepOpen: true, outcome: RESOLVED, tone: "primary", help: "Moves the late tasks (and their part, when needed) to the day you pick." },
  tell_client: { label: "Tell the client", input: "send", to: "CLIENT", message: "delay.handling", closes: false, canKeepOpen: true, outcome: RESOLVED, help: "Sends the client a short note that the project is being looked after (no blame)." },
  message_expert: { label: "Message the expert", input: "send", to: "FREELANCER", message: "delay.expert_firm", closes: false, canKeepOpen: true, outcome: RESOLVED, help: "Sends the expert a firm reminder to reply today." },
  call_expert: { label: "Call the expert", input: "call", closes: false, rule: "showCallExpert", help: "Shows the expert's phone number. Every press is logged." },
  replace_expert: { label: "Replace the expert", input: "link", link: "changeExpert", closes: false, rule: "showReplaceExpert", help: "Opens the change expert window on the project page." },
  take_over: { label: "Take over", input: "note", closes: true, canKeepOpen: true, outcome: RESOLVED, help: "The AI stops writing to the client and the expert on this project until you hand it back." },
  approve_round: { label: "Approve an extra round", input: "note", closes: true, outcome: APPROVED, tone: "primary", help: "The AI adds the change as a task for the expert." },
  say_no: { label: "Say no to the client", input: "text", to: "CLIENT", closes: true, outcome: REJECTED, help: "Your own words go to the client. No task is added." },
  quote: { label: "Send a quote", input: "text", to: "CLIENT", closes: true, outcome: RESOLVED, tone: "primary", help: "Your own words, with the price you decided, go to the client. The AI never prices work." },
  not_possible: { label: "Not possible", input: "text", to: "CLIENT", closes: true, outcome: REJECTED, help: "Tell the client in your own words why this cannot be done." },
  reply_client: { label: "Reply to the client", input: "text", to: "CLIENT", closes: true, canKeepOpen: true, outcome: RESOLVED, tone: "primary", help: "Your own words go to the client (chat, WhatsApp and email, as set in Rules)." },
  reply_expert: { label: "Reply to the expert", input: "text", to: "FREELANCER", closes: true, canKeepOpen: true, outcome: RESOLVED, help: "Your own words go to the expert." },
  refund: { label: "Refund", input: "link", link: "refund", closes: false, rule: "showRefund", help: "Opens the refund window on the project page. People decide every refund." },
  remind_client: { label: "Remind the client", input: "send", to: "CLIENT", closes: false, canKeepOpen: true, outcome: RESOLVED, help: "Sends the client a short, friendly reminder." },
  close: { label: "Close", input: "note", closes: true, outcome: RESOLVED, help: "Closes the decision. Add a note if you like." },
});

const LATE_ACTIONS = ["move_date", "tell_client", "message_expert", "call_expert", "replace_expert", "take_over", "close"];
const CLIENT_WAIT_ACTIONS = ["remind_client", "reply_client", "close"];

/** The buttons of each kind of decision, in order. Kinds not listed get "Close" only. */
export const ACTIONS_BY_TYPE = Object.freeze({
  WORK_SLIPPING: LATE_ACTIONS,
  FREELANCER_SILENT: LATE_ACTIONS,
  EXPERT_TAKEOVER: ["take_over", "call_expert", "replace_expert", "move_date", "tell_client", "message_expert", "close"],
  FOURTH_REVISION: ["approve_round", "say_no", "close"],
  SCOPE_CHANGE: ["quote", "not_possible", "close"],
  MONEY: ["reply_client", "refund", "close"],
  REFUND_REQUEST: ["reply_client", "refund", "close"],
  CLIENT_SILENT: CLIENT_WAIT_ACTIONS,
  CLIENT_INPUT_LATE: CLIENT_WAIT_ACTIONS,
  PAYMENT_OVERDUE: CLIENT_WAIT_ACTIONS,
  UNCLEAR: ["reply_client", "reply_expert", "close"],
  QUALITY: ["reply_client", "reply_expert", "close"],
  OTHER: ["reply_client", "reply_expert", "close"],
  PROJECT_PAST_DUE: ["move_date", "tell_client", "close"],
  DRAFTS_WAITING: ["close"],
  ALERT_FAILED: ["close"],
  PHASE_READY: ["confirm", "close"],
  [PERSON_REQUEST_TYPE]: ["take_over", "reply_client", "reply_expert", "close"], // round 5 (P2): someone asks for a person
  [POLICY_BREACH_TYPE]: ["reply_expert", "reply_client", "replace_expert", "take_over", "close"], // round 8 (P1): pay or talk outside Catalance
});

/** The fixed text "Remind the client" sends, per kind of decision. */
const REMIND_TEXT = { CLIENT_SILENT: "delay.remind_approval", CLIENT_INPUT_LATE: "delay.remind_input" };
const remindKey = (type) => REMIND_TEXT[type] || "delay.remind_generic";

/** The buttons a decision of `type` shows with these Rules (optional ones can be switched off). */
export const actionsFor = (type, rules = {}) => {
  const list = ACTIONS_BY_TYPE[type] || ["close"];
  const shown = list.filter((name) => {
    const rule = DECISION_ACTIONS[name]?.rule;
    return !rule || rules?.[rule] !== false;
  });
  return shown.includes("close") ? shown : [...shown, "close"];
};

/** Page of the project where the change expert / refund window opens (WS-E, WS-F1). */
export const decisionLink = (kind, { projectId, isAdmin = false } = {}) => {
  const base = isAdmin ? `/admin/projects/${projectId}` : `/project-manager/projects/${projectId}`;
  return `${base}?${kind === "refund" ? "refund" : "changeExpert"}=1`;
};

// ---------------------------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------------------------

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "Friday 8 January" (IST), the way dates are written to clients and experts. */
export const longDate = (value) => {
  const { weekday, day, month } = istParts(value);
  return `${WEEKDAYS[weekday]} ${day} ${MONTHS[month - 1]}`;
};

/** "91******10": enough to recognise a number in a log, never the whole number. */
export const maskPhone = (digits) => {
  const value = String(digits || "").replace(/\D/g, "");
  if (value.length < 6) return "****";
  return `${value.slice(0, 2)}${"*".repeat(value.length - 4)}${value.slice(-2)}`;
};

const firstName = (person) => String(person?.fullName || person?.name || "").trim().split(/\s+/)[0] || "there";
const theProject = (project) => {
  const title = String(project?.title || "").trim() || "project";
  return /^(the|my|our|your|a|an)\s/i.test(title) ? title : `the ${title}`;
};
const LABEL_KEYS = [
  [/web|site|landing|shop|store|ecom/i, "label.website"],
  [/seo/i, "label.seo"],
  [/social|instagram|content/i, "label.social"],
  [/ads|ppc|marketing|campaign/i, "label.ads"],
  [/app|mobile/i, "label.app"],
];
const clientLabelKey = (ctx) => {
  const hint = `${ctx.aiProject?.serviceKey || ""} ${ctx.project?.serviceType || ""} ${ctx.project?.title || ""}`;
  return (LABEL_KEYS.find(([pattern]) => pattern.test(hint)) || [null, "label.other"])[1];
};

const quoteList = (names, { more = "more" } = {}) => {
  const quoted = names.map((name) => `"${name}"`);
  if (quoted.length <= 1) return quoted[0] || "";
  if (quoted.length === 2) return `${quoted[0]} and ${quoted[1]}`;
  if (quoted.length === 3) return `${quoted[0]}, ${quoted[1]} and ${quoted[2]}`;
  return `${quoted[0]}, ${quoted[1]} and ${quoted.length - 2} ${more}`;
};

// Built-in Hindi and Hinglish versions of the delay texts (used when Rules say "each person's language",
// the person writes that way and the team did not reword the text in Messages). Plain words, no dashes.
const TRANSLATIONS = Object.freeze({
  hinglish: {
    "delay.handling": "Hi {name}, hum is par kaam kar rahe hain. Aapke project ka dhyan rakha ja raha hai aur hum aapko jaldi update denge.",
    "delay.new_date": "Hi {name}, ek chhota update: {item} ab {date} tak ready ho jayega. Hum aapko update dete rahenge.",
    "delay.expert_firm": "Hi {name}, {project} ke baare mein {since} se aapka koi reply nahi aaya hai. Please aaj hi batayein ki har task kahan tak pahuncha hai, ya kya rukawat hai, taaki hum madad kar sakein.",
    "delay.remind_approval": "Hi {name}, ek chhota reminder: {item} aapke approval ka wait kar raha hai. Please dekh kar batayein ki yeh approved hai ya aap kya badlav chahte hain.",
    "delay.remind_input": "Hi {name}, ek chhota reminder: kaam aage badhane ke liye humein aapse {item} chahiye. Jab ho sake, please yahan share karein.",
    "delay.remind_generic": "Hi {name}, ek chhota reminder: hum aapke reply ka wait kar rahe hain. Jab ho sake, please yahan apne messages dekh lijiye.",
  },
  hi: {
    "delay.handling": "नमस्ते {name}, हम इस पर काम कर रहे हैं। आपके प्रोजेक्ट का ध्यान रखा जा रहा है और हम आपको जल्द ही अपडेट देंगे।",
    "delay.new_date": "नमस्ते {name}, एक छोटा अपडेट: {item} अब {date} तक तैयार हो जाएगा। हम आपको बताते रहेंगे।",
    "delay.expert_firm": "नमस्ते {name}, {project} के बारे में {since} से आपका कोई जवाब नहीं आया है। कृपया आज ही बताएं कि हर टास्क कहाँ तक पहुँचा है, या क्या रुकावट है, ताकि हम मदद कर सकें।",
    "delay.remind_approval": "नमस्ते {name}, एक छोटा रिमाइंडर: {item} आपकी मंज़ूरी का इंतज़ार कर रहा है। कृपया देखकर बताएं कि यह मंज़ूर है या आप क्या बदलाव चाहते हैं।",
    "delay.remind_input": "नमस्ते {name}, एक छोटा रिमाइंडर: काम आगे बढ़ाने के लिए हमें आपसे {item} चाहिए। जब हो सके, कृपया यहाँ भेजें।",
    "delay.remind_generic": "नमस्ते {name}, एक छोटा रिमाइंडर: हम आपके जवाब का इंतज़ार कर रहे हैं। जब हो सके, कृपया यहाँ अपने संदेश देख लें।",
  },
});

/** The text of `key` for this run: the team's wording, else the built-in one in the person's language. */
const fixedText = (ctx, key, vars, language = "en") => {
  const own = ctx.brain?.messages;
  const local = TRANSLATIONS[language]?.[key];
  if (local && !hasOverride(own, key)) return fillPlaceholders(local, vars);
  return ctx.t(key, vars);
};

// What the preview in the decision dialog shows for the placeholders.
const PREVIEW_VARS = Object.freeze({
  name: "[first name]",
  label: "your website",
  item: "[the part or task]",
  date: "[the new date]",
  project: "[the project]",
  since: "[the day of the tasks]",
  title: "[project title]",
});

// ---------------------------------------------------------------------------------------------
// A project manager's own words
// ---------------------------------------------------------------------------------------------

// People decide money, so a project manager may write about a price or a refund. Everything else the
// safety check stops (secrets, card or bank details, internal commission or payout words) stays stopped.
const PM_TEXT_ALLOWED = new Set(["currency_amount", "money", "budget", "replacement"]);
const PM_TEXT_WORDS = {
  secret: "passwords, keys or login details",
  payment_details: "card, UPI or bank details",
  margin: "margins",
  payout: "payouts or earnings",
  commission: "commission",
  empty: "no text",
};
// A phone number: 10 or more digits written together (spaces, dots, dashes and brackets allowed), so a
// date like 2027-01-08 or an amount is not taken for one.
const PHONE_RE = /\+?\d[\d\s().-]{8,}\d/g;
const hasPhone = (text) => (String(text).match(PHONE_RE) || []).some((match) => match.replace(/\D/g, "").length >= 10);
const EMAIL_RE = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/;
const CHAT_APP_RE = /\b(?:wa\.me|whatsapp\.com|t\.me|telegram\.me)\b/i;

/** → { ok: true, text } or { ok: false, error } (a plain sentence for the project manager). */
export const checkPmText = (value, toRole = "CLIENT") => {
  const text = cleanInput(value);
  if (!text) return { ok: false, error: "Please write the message first." };
  if (text.length > MAX_TEXT) return { ok: false, error: `Please keep the message under ${MAX_TEXT} characters.` };
  const withoutLinks = text.replace(/\bhttps?:\/\/\S+/gi, " ");
  if (hasPhone(withoutLinks) || EMAIL_RE.test(withoutLinks) || CHAT_APP_RE.test(text)) {
    return { ok: false, error: "Please remove phone numbers, email addresses and chat app links. Everyone keeps talking through Catalance." };
  }
  const check = checkOutgoing(text, { role: toRole, allowMoney: true });
  const refused = (check.reasons || []).filter((reason) => !PM_TEXT_ALLOWED.has(reason));
  if (refused.length) {
    const words = [...new Set(refused.map((reason) => PM_TEXT_WORDS[reason] || "words the safety check stops"))].join(", ");
    return { ok: false, error: `This message has ${words}. Please take that out and try again.` };
  }
  return { ok: true, text };
};

// ---------------------------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------------------------

/**
 * deps (from engine.js): prisma, messenger, logger, nowFn, notifyUser, emitChat, withLock, loadContext,
 * runWithLog, logChange, sendMessage, raiseEscalation, updateTask, updatePhase, assertHumanPm, takeOver,
 * resolveEscalation, readBrain, channelsFor, languageFor, workHoursOf.
 */
export const createDecisions = (deps) => {
  const {
    prisma,
    messenger,
    logger = console,
    nowFn = () => new Date(),
    notifyUser = null,
    emitChat = null,
    withLock,
    loadContext,
    runWithLog,
    logChange,
    sendMessage,
    raiseEscalation,
    updateTask,
    updatePhase,
    assertHumanPm,
    takeOver,
    resolveEscalation,
    readBrain,
    channelsFor,
    languageFor,
    workHoursOf,
    sendPaymentLink = null, // (ctx, { userId }) → the payments module resends the open link (pay.request_due)
    isExpertTask = null, // (ctx, task) → true when the expert leads the task (task-roles.js, from the SOP)
    eventGate = null, // round 5 (P2): event-handling.js createEventGate (the in-app notice of "AI and tell the manager")
    expertReplacement = null, // round 5 (P3): expert-replacement.js (the offer of a new expert, Rules switch, off by default)
  } = deps;
  const stamp = () => new Date(nowFn()).toISOString();
  const taskById = (ctx, id) => (id ? ctx.tasks.find((task) => task.id === id) || null : null);
  const phaseById = (ctx, id) => (id ? ctx.phases.find((phase) => phase.id === id) || null : null);

  /** Closes a decision the problem of which is gone (no person decided: pmDecision "auto_closed"). */
  const autoClose = async (ctx, row, why, closed) => {
    if (!row || closed.has(row.id)) return;
    await prisma.aiPmEscalation.update({
      where: { id: row.id },
      data: { status: RESOLVED, pmDecision: "auto_closed", pmInstruction: why, resolvedAt: ctx.now },
    });
    closed.add(row.id);
    logChange(ctx, { entity: "escalation", id: row.id, type: row.type, set: { status: RESOLVED, pmDecision: "auto_closed" }, why });
  };

  // ------------------------------------------------------------------ late work: one per project

  const LEGACY_LATE_RE = /^late:(?!project:)([^:@]+)/;
  const isLegacyLate = (row) =>
    row.type === ESCALATION_TYPE.WORK_SLIPPING && (LEGACY_LATE_RE.test(String(row.dedupeKey || "")) || String(row.dedupeKey || "").startsWith("pace:"));

  /** One-time tidy: the old one-per-task (and per-phase pace) decisions close or fold into the project's one. */
  const tidyOldLateDecisions = async (ctx, open, signals, closed) => {
    let folded = 0;
    const lateIds = new Set(signals.tasks.map((task) => task.id));
    for (const row of open) {
      if (!isLegacyLate(row) || closed.has(row.id)) continue;
      const match = LEGACY_LATE_RE.exec(String(row.dedupeKey || ""));
      if (match) {
        const task = taskById(ctx, row.relatedTaskId || match[1]);
        if (!task || !OPEN_TASK_STATUSES.includes(task.status)) {
          await autoClose(ctx, row, task?.status === TASK_STATUS.CANCELLED ? "The task was cancelled." : "The task is done.", closed);
          continue;
        }
        if (!lateIds.has(task.id)) {
          await autoClose(ctx, row, "The task is no longer late.", closed);
          continue;
        }
      }
      await autoClose(ctx, row, "Folded into one late work decision for the project.", closed);
      folded += 1;
    }
    return folded;
  };

  const freeLateKey = async (ctx, base) => {
    const dateKey = istDateKey(ctx.now);
    const candidates = [base, `${base}:${dateKey}`, ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${base}:${dateKey}:${n}`)];
    for (const key of candidates) {
      const existing = await prisma.aiPmEscalation.findFirst({ where: { aiProjectId: ctx.aiProject.id, dedupeKey: key } });
      if (!existing) return key;
    }
    return `${base}:${ctx.now.getTime()}`;
  };

  /** A decision created without an alert (the project manager was already told about these tasks). */
  const createQuietly = async (ctx, spec) => {
    // Round 5 (P2): with "AI only" for this event the row is written closed (handled by the AI).
    const gate = decideHandling(ctx.rules, spec);
    try {
      const row = await prisma.aiPmEscalation.create({
        data: {
          aiProjectId: ctx.aiProject.id,
          type: spec.type,
          title: spec.title,
          whatHappened: spec.whatHappened,
          triedSoFar: spec.triedSoFar || null,
          decisionNeeded: spec.decisionNeeded,
          relatedTaskId: spec.relatedTaskId || null,
          relatedPhaseId: spec.relatedPhaseId || null,
          status: OPEN,
          dedupeKey: spec.dedupeKey,
          ...(gate.handling === HANDLING.AI ? handledByAiData(ctx.now, gate) : {}),
        },
      });
      ctx.run.escalations.push({ at: stamp(), id: row.id, type: row.type, title: row.title, dedupeKey: row.dedupeKey, quiet: true, ...(gate.eventKey ? { event: gate.eventKey, handling: gate.handling } : {}) });
      return row;
    } catch (error) {
      if (error?.code === "P2002") return null;
      throw error;
    }
  };

  const lateWorkDecision = async (ctx, open, signals, closed, { quiet = false } = {}) => {
    const base = `late:project:${ctx.aiProject.id}`;
    const current = open
      .filter((row) => row.type === ESCALATION_TYPE.WORK_SLIPPING && String(row.dedupeKey || "").startsWith(base) && !closed.has(row.id))
      .sort((a, b) => toTime(b.createdAt) - toTime(a.createdAt));
    const covered = new Set(Array.isArray(ctx.settings.lateWorkCovered) ? ctx.settings.lateWorkCovered : []);
    // Round 7 (S2): an open decision lists, and stays open for, every task still late: the alert rule's tasks
    // plus any open task past its due date in a part the client has not approved (parts not started too), so
    // it closes only when each one is done or its date moved later. The alert rule alone opens a new one.
    const late = openLateWork({ signals, phases: ctx.phases, tasks: ctx.tasks, now: ctx.now });

    if (!late.keys.length) {
      for (const row of current) await autoClose(ctx, row, "Nothing is late any more.", closed);
      if (covered.size) ctx.settings.lateWorkCovered = [];
      return;
    }
    const remember = (listed = signals) => {
      ctx.settings.lateWorkCovered = [...new Set([...covered, ...listed.keys])].slice(-MAX_COVERED_SIGNALS);
    };
    if (current.length) {
      const [row, ...extra] = current;
      for (const old of extra) await autoClose(ctx, old, "Folded into one late work decision for the project.", closed);
      const spec = lateWorkEscalation({ projectTitle: ctx.project.title, signals: late, dedupeKey: row.dedupeKey });
      if (row.title !== spec.title || row.whatHappened !== spec.whatHappened) {
        await prisma.aiPmEscalation.update({
          where: { id: row.id },
          data: { title: spec.title, whatHappened: spec.whatHappened, relatedTaskId: spec.relatedTaskId, relatedPhaseId: spec.relatedPhaseId },
        });
        logChange(ctx, { entity: "escalation", id: row.id, type: row.type, why: "the list of late work changed", set: { title: spec.title } });
      }
      remember(late);
      return;
    }
    // Nothing open: a new decision only for lateness the project manager has not seen yet (the alert rule).
    if (!signals.keys.some((key) => !covered.has(key))) return;
    const spec = lateWorkEscalation({ projectTitle: ctx.project.title, signals, dedupeKey: await freeLateKey(ctx, base) });
    if (quiet) await createQuietly(ctx, spec);
    else await raiseEscalation(ctx, spec);
    remember();
  };

  // ------------------------------------------------------------------ silent expert ladder

  /**
   * The expert still has work from the last task list, and the AI is still sending lists. Only tasks the
   * expert leads and that wait on the expert count: a task the client or the project manager leads, or one
   * already done in Catalance (synced before the run), is not the expert's silence.
   */
  const stillOwesWork = (ctx) => {
    const daily = ctx.settings.lastDailyTasks;
    if (!daily?.sentAt) return false;
    if (workingDaysBetween(daily.sentAt, ctx.now) > 1) return false;
    return (daily.tasks || []).some((item) => {
      const task = taskById(ctx, item.id);
      return (
        Boolean(task) &&
        WORKABLE.includes(task.status) &&
        (task.waitingOn || WAITING_ON.FREELANCER) === WAITING_ON.FREELANCER &&
        (typeof isExpertTask !== "function" || isExpertTask(ctx, task))
      );
    });
  };

  const sendFirmReminder = async (ctx, silence) => {
    const language = languageFor(ctx, SENDER_ROLE.FREELANCER);
    const result = await sendMessage(ctx, {
      kind: OUTBOX_KIND.REMINDER,
      toRole: SENDER_ROLE.FREELANCER,
      toUserId: ctx.freelancer?.id,
      composed: {
        subject: ctx.t("delay.subject.expert", { title: ctx.project.title }),
        body: fixedText(ctx, "delay.expert_firm", { name: firstName(ctx.freelancer), project: theProject(ctx.project), since: longDate(silence.since) }, language),
      },
      dedupeKey: `expert-firm:${silence.sinceKey}`,
    });
    if (!result || result.duplicate || result.skipped) return;
    // Round 5 (P2): Rules → Who handles each event → "Firm reminder sent to a silent expert": "manager" =
    // the note on WhatsApp and email (as before), "ai_tell" = one in-app notice, "ai" = nobody is told.
    const note = firmReminderNote({ projectTitle: ctx.project.title, silence });
    const handling = handlingFor(ctx.rules, EVENT.FIRM_REMINDER);
    if (handling === HANDLING.MANAGER) {
      await sendMessage(ctx, {
        kind: OUTBOX_KIND.NOTE,
        toRole: "PM",
        toUserId: ctx.aiProject.humanPmId,
        composed: note,
        dedupeKey: `expert-firm-pm:${silence.sinceKey}`,
      });
    } else if (handling === HANDLING.AI_TELL && eventGate) {
      const told = await eventGate.tellManager({
        aiProject: ctx.aiProject,
        project: ctx.project,
        rules: ctx.rules,
        row: { id: null, aiProjectId: ctx.aiProject.id, eventKey: EVENT.FIRM_REMINDER, title: note.subject.replace(/^\[Catalance AI PM\]\s*/, ""), whatHappened: note.body.split("\n").slice(1, 3).join(" ") },
      });
      ctx.run.messages.push({ at: stamp(), kind: "INFO_NOTICE", toRole: "PM", toUserId: told.userId, inApp: true, event: EVENT.FIRM_REMINDER, ...(told.notified ? {} : { skipped: "no_in_app_notice" }) });
    } else {
      logChange(ctx, { entity: "project", id: ctx.aiProject.id, note: "firm reminder sent; the project manager is not told (Rules, Who handles each event: AI only)" });
    }
    const alert = await prisma.aiPmEscalation.findFirst({ where: { aiProjectId: ctx.aiProject.id, dedupeKey: `expert-silent:${silence.sinceKey}` } });
    if (alert && alert.status === OPEN) {
      await prisma.aiPmEscalation.update({
        where: { id: alert.id },
        data: { triedSoFar: `${alert.triedSoFar ? `${alert.triedSoFar} ` : ""}Sent a firm reminder on ${shortDateTime(ctx.now)}.` },
      });
    }
  };

  const expertSilenceLadder = async (ctx, open, closed) => {
    const tracked = trackExpertSilence(ctx.settings);
    ctx.settings.expertSilentSince = tracked.expertSilentSince;
    ctx.settings.expertTasksSent = tracked.expertTasksSent;

    // Alerts the expert has answered since they were raised close by themselves.
    const lastMessage = toTime(ctx.settings.freelancerLastMessageAt);
    const silentRows = open.filter((row) => row.type === ESCALATION_TYPE.FREELANCER_SILENT && !closed.has(row.id));
    for (const row of silentRows) {
      if (lastMessage && lastMessage >= toTime(row.createdAt)) await autoClose(ctx, row, "The expert replied.", closed);
    }
    // round 5 (P3): the offer of a new expert counts only silences that start after its switch was turned on.
    if (expertReplacement && !ctx.silent) expertReplacement.arm(ctx);
    if (ctx.silent || !tracked.expertSilentSince || !stillOwesWork(ctx)) {
      if (expertReplacement && !ctx.silent && !tracked.expertSilentSince) expertReplacement.settle(ctx); // the expert wrote again
      return;
    }
    const silence = expertSilence({ settings: ctx.settings, now: ctx.now, rules: ctx.rules });
    if (!silence) return;
    const projectTitle = ctx.project.title;
    const offer = expertReplacement ? await expertReplacement.step(ctx, silence) : { clientSaidYes: false, status: null, holdsTakeover: false };

    if (silence.alert && !silence.takeover) {
      const spec = freelancerSilentEscalation({ projectTitle, silence, reminded: Boolean(ctx.settings.lastDailyTasks?.remindedAt) });
      const row = await raiseEscalation(ctx, spec);
      // Round 5 (P2): an alert the AI handled alone (closed at once) never closes a decision that is still open.
      if (row && row.status === OPEN) {
        for (const old of silentRows) {
          if (old.dedupeKey !== spec.dedupeKey) await autoClose(ctx, old, "A newer alert about the silent expert replaced this one.", closed);
        }
      }
    }
    if (silence.firm) await sendFirmReminder(ctx, silence);
    if (silence.takeover) {
      // round 8 (P1, senior's 4.2): with "The AI offers the client a new expert" on, the offer replaces the
      // takeover. While the offer is not due yet, is with the client, or the client said yes (the change is under
      // way or done), no takeover is raised and the client gets no second note. The takeover follows only when
      // the offer ended without a yes (Keep waiting, Talk to a person, no answer in time, no matched expert free,
      // or it could not be sent). See expert-replacement.js step().
      if (offer.holdsTakeover) {
        if (ctx.settings.takeoverHeldFor !== silence.sinceKey) {
          ctx.settings.takeoverHeldFor = silence.sinceKey;
          logChange(ctx, { entity: "project", id: ctx.aiProject.id, note: "the expert is silent past the takeover hours: no takeover while the client has the offer of a new expert (Rules: The AI offers the client a new expert)" });
        }
        return;
      }
      const spec = expertTakeoverEscalation({ projectTitle, silence });
      // round 8 (P1, user's decision on 4.1): Rules, Who handles each event, "Expert silent for days" is followed
      // as set. "AI only" is handled by the AI and logged (the round 5 rule that made it "AI and tell the manager"
      // until the client said yes to a new expert is gone). The one exception: the client was promised a person.
      if (offer.promisedPerson) spec.promisedPerson = true;
      const row = await raiseEscalation(ctx, spec);
      if (!row) return;
      // Open alerts fold into the takeover only when the takeover goes to the manager, as before. A takeover
      // the AI handles (alone, or telling the manager) never closes a decision that was already open
      // ("New rules now, keep open ones").
      const toManager = decideHandling(ctx.rules, spec).handling === HANDLING.MANAGER;
      const stillOpen = row.status === OPEN && toManager ? await prisma.aiPmEscalation.findMany({ where: { aiProjectId: ctx.aiProject.id, status: OPEN } }) : [];
      for (const old of stillOpen || []) {
        if (old.type === ESCALATION_TYPE.FREELANCER_SILENT) await autoClose(ctx, old, "Moved into the takeover decision.", closed);
      }
      await sendMessage(ctx, {
        kind: OUTBOX_KIND.DELAY_NOTICE,
        toRole: SENDER_ROLE.CLIENT,
        toUserId: ctx.client?.id,
        composed: {
          subject: ctx.t("delay.subject.client", { title: projectTitle }),
          body: fixedText(ctx, "delay.handling", { name: firstName(ctx.client) }, languageFor(ctx, SENDER_ROLE.CLIENT)),
        },
        dedupeKey: `delay-handling:${silence.sinceKey}`,
      });
    }
  };

  // ------------------------------------------------------------------ client silence: close when answered

  const CLIENT_PHASE_RE = /^client-silent:phase:([^:]+):[^:]+:(.+)$/;
  const CLIENT_TASK_RE = /^client-silent:task:([^:]+):[^:]+:(.+)$/;
  const isoOf = (value) => (value ? new Date(value).toISOString() : "none");

  const clientSilentCleanup = async (ctx, open, closed) => {
    for (const row of open) {
      if (row.type !== ESCALATION_TYPE.CLIENT_SILENT || closed.has(row.id)) continue;
      const key = String(row.dedupeKey || "");
      const phaseMatch = CLIENT_PHASE_RE.exec(key);
      if (phaseMatch) {
        const phase = phaseById(ctx, row.relatedPhaseId || phaseMatch[1]);
        if (!phase || phase.status !== PHASE_STATUS.AWAITING_APPROVAL) await autoClose(ctx, row, "The part is no longer waiting for the client's approval.", closed);
        else if (isoOf(phase.approvalRequestedAt) !== phaseMatch[2]) await autoClose(ctx, row, "A newer approval request replaced this one.", closed);
        continue;
      }
      const taskMatch = CLIENT_TASK_RE.exec(key);
      if (taskMatch) {
        const task = taskById(ctx, row.relatedTaskId || taskMatch[1]);
        if (!task || task.status !== TASK_STATUS.VERIFIED || task.waitingOn !== WAITING_ON.CLIENT) {
          await autoClose(ctx, row, "The work is no longer waiting for the client.", closed);
        }
      }
    }
  };

  /**
   * Late work the project manager was already told about: the signals of the project's decision
   * (settings.lateWorkCovered) and the tasks of old one-per-task decisions still open. Such a task stays
   * late until it is done or its date moves (not when its part is approved or Rules taskLateDays change).
   */
  const toldLateKeys = (ctx, open) => {
    const keys = new Set(Array.isArray(ctx.settings.lateWorkCovered) ? ctx.settings.lateWorkCovered : []);
    for (const row of open) {
      if (!isLegacyLate(row)) continue;
      const match = LEGACY_LATE_RE.exec(String(row.dedupeKey || ""));
      const task = match ? taskById(ctx, row.relatedTaskId || match[1]) : null;
      if (task?.dueDate) keys.add(lateSignalKey("task", task.id, task.dueDate));
    }
    return keys;
  };

  /** Called from every daily run, afternoon run and sweep (engine runStateEscalations). */
  const checkTiming = async (ctx) => {
    const rows = await prisma.aiPmEscalation.findMany({ where: { aiProjectId: ctx.aiProject.id, status: OPEN } });
    const open = Array.isArray(rows) ? rows : [];
    const closed = new Set();
    const signals = lateWorkSignals({ aiProject: ctx.aiProject, phases: ctx.phases, tasks: ctx.tasks, now: ctx.now, rules: ctx.rules, keep: toldLateKeys(ctx, open) });
    const folded = await tidyOldLateDecisions(ctx, open, signals, closed);
    await lateWorkDecision(ctx, open, signals, closed, { quiet: folded > 0 });
    await expertSilenceLadder(ctx, open, closed);
    await clientSilentCleanup(ctx, open, closed);
  };

  // ------------------------------------------------------------------ sending for a project manager

  /** The project manager's message in the project chat, as them (when the AI may not write now). */
  const postAsPm = async (ctx, { body, userId, toUserId }) => {
    if (typeof prisma.chatMessage?.create !== "function") return { ok: false, error: "no_chat" };
    try {
      const conversation = await resolveProjectConversation({
        prisma,
        aiProject: ctx.aiProject,
        project: { id: ctx.project.id || ctx.aiProject.projectId, title: ctx.project.title, ownerId: ctx.project.ownerId || ctx.aiProject.clientId },
        createdById: userId,
      });
      if (!conversation) return { ok: false, error: "no_conversation" };
      const sender = userId ? await prisma.user.findUnique({ where: { id: userId }, select: { id: true, fullName: true } }) : null;
      const senderName = sender?.fullName || "Project Manager";
      const message = await prisma.chatMessage.create({
        data: { conversationId: conversation.id, senderId: userId || null, senderName, senderRole: "PROJECT_MANAGER", role: "user", content: body },
      });
      await Promise.resolve(prisma.chatConversation?.update?.({ where: { id: conversation.id }, data: { updatedAt: new Date(nowFn()) } })).catch(() => null);
      if (emitChat) await Promise.resolve(emitChat(conversation.id, serializeChatMessage(message))).catch(() => null);
      if (notifyUser && toUserId) {
        await Promise.resolve(
          notifyUser(toUserId, {
            type: "chat",
            title: "Project update",
            message: `${senderName}: ${clip(body, 900)}`,
            data: { projectId: ctx.aiProject.projectId, conversationId: conversation.id, inAppOnly: true, fromPerson: true },
          })
        ).catch(() => null);
      }
      return { ok: true, chatMessageId: message.id, conversationId: conversation.id };
    } catch (error) {
      logger.warn?.("[AI PM] could not post the project manager's message in the chat:", error?.message || error);
      return { ok: false, error: String(error?.message || error) };
    }
  };

  /**
   * A message a project manager asked for (a fixed text or their own words). It goes out like any AI PM
   * message (channels from Rules, working hours); a draft is sent at once because a person approved it.
   * When the AI may not write (paused, taken over) or, for their own words, the safety check of the
   * outbox stops a price or a refund, it is posted in the project chat as the project manager.
   */
  const deliverForPm = async (ctx, { kind, toRole, subject, body, dedupeKey, userId, ownWords = false }) => {
    const toUserId = toRole === SENDER_ROLE.CLIENT ? ctx.client?.id : ctx.freelancer?.id;
    const entry = { at: stamp(), kind, toRole, toUserId: toUserId || null, dedupeKey, by: userId || null };
    if (!toUserId) {
      ctx.run.messages.push({ ...entry, skipped: "no_recipient" });
      throw httpError(toRole === SENDER_ROLE.CLIENT ? "This project has no client to write to." : "This project has no expert to write to.", 409);
    }
    const channels = channelsFor(ctx, toRole);
    const raw = await messenger.enqueue(ctx.aiProject, {
      kind,
      toRole,
      toUserId,
      subject,
      body,
      ...(channels ? { channels } : {}),
      dedupeKey,
      workHours: workHoursOf(ctx.rules),
    });
    let status = raw?.status || raw?.outbox?.status || null;
    const outboxId = raw?.outbox?.id || raw?.id || null;
    if (raw?.duplicate) {
      ctx.run.messages.push({ ...entry, outboxId, status, duplicate: true });
      return { via: "outbox", status, outboxId, duplicate: true };
    }
    if (status === OUTBOX_STATUS.DRAFT && outboxId) {
      const sent = await messenger.sendDraft(outboxId, { userId });
      if (sent?.ok === false && sent.error === "blocked") status = OUTBOX_STATUS.BLOCKED;
      else status = sent?.status || sent?.outbox?.status || status;
    }
    const blocked = status === OUTBOX_STATUS.BLOCKED;
    if (blocked && outboxId) await Promise.resolve(messenger.discard?.(outboxId, { userId })).catch(() => null);
    const aiMayNotWrite = raw?.skipped === "takeover" || raw?.skipped === "paused";
    if (aiMayNotWrite || (blocked && ownWords)) {
      const posted = await postAsPm(ctx, { body, userId, toUserId });
      ctx.run.messages.push({ ...entry, via: "chat", reason: aiMayNotWrite ? raw.skipped : "blocked", ...(posted.ok ? { chatMessageId: posted.chatMessageId } : { error: posted.error }) });
      if (!posted.ok) throw httpError("The message could not be sent. Please write to them in the project chat.", 409);
      return { via: "chat", status: "SENT", chatMessageId: posted.chatMessageId };
    }
    if (blocked) {
      ctx.run.messages.push({ ...entry, outboxId, status, skipped: "blocked" });
      throw httpError("The safety check stopped this message. Please check its wording in AI PM Control → Messages.", 409);
    }
    ctx.run.messages.push({ ...entry, outboxId, status });
    return { via: "outbox", status, outboxId };
  };

  // ------------------------------------------------------------------ actions

  const ALLOWED_TO_KEEP_OPEN = (def) => Boolean(def.canKeepOpen);

  /** Saves the action on the decision: closed (status, note) or only remembered as the last step. */
  const finish = async (ctx, escalation, { action, close, status, note, userId }) => {
    const data = close
      ? { status, pmDecision: action, pmInstruction: note ? clip(note, MAX_TEXT) : null, resolvedById: userId || null, resolvedAt: ctx.now }
      : { pmDecision: action };
    const updated = await prisma.aiPmEscalation.update({ where: { id: escalation.id }, data });
    logChange(ctx, {
      entity: "escalation",
      id: escalation.id,
      type: escalation.type,
      action,
      by: userId || null,
      set: close ? { status, pmDecision: action } : { pmDecision: action },
      ...(note ? { note: clip(note, 500) } : {}),
    });
    return updated;
  };

  /** Runs `fn(ctx, escalation)` for one decision inside the project lock with a MANUAL run log. */
  const inRun = (aiProjectId, escalationId, action, fn) =>
    withLock(aiProjectId, async () => {
      const fresh = await prisma.aiPmEscalation.findUnique({ where: { id: escalationId } });
      if (!fresh || fresh.status !== OPEN) throw httpError("This decision is already closed.", 409);
      const ctx = await loadContext(aiProjectId, { kind: RUN_KIND.MANUAL, trigger: `decision:${action}:${escalationId}` });
      let out;
      await runWithLog(ctx, async () => {
        out = await fn(ctx, fresh);
      });
      return out;
    });

  /** The tasks (and parts) "Move the date" moves for this decision. */
  const moveTargets = (ctx, escalation, due) => {
    const active = new Set(ctx.phases.filter((phase) => ACTIVE_PHASES.includes(phase.status)).map((phase) => phase.id));
    const ids = new Set();
    for (const task of ctx.tasks) {
      if (OPEN_TASK_STATUSES.includes(task.status) && active.has(task.phaseId) && task.dueDate && new Date(task.dueDate) < ctx.now) ids.add(task.id);
    }
    const related = taskById(ctx, escalation.relatedTaskId);
    if (related && OPEN_TASK_STATUSES.includes(related.status)) ids.add(related.id);
    if (SILENT_TYPES.includes(escalation.type)) {
      for (const item of ctx.settings.lastDailyTasks?.tasks || []) {
        const task = taskById(ctx, item.id);
        if (task && OPEN_TASK_STATUSES.includes(task.status)) ids.add(task.id);
      }
    }
    // Round 7 (S2): every task a late work decision stays open for (openLateWork), also in parts not started.
    if (escalation.type === ESCALATION_TYPE.WORK_SLIPPING) {
      for (const task of pastDueTasks({ phases: ctx.phases, tasks: ctx.tasks, now: ctx.now })) ids.add(task.id);
    }
    const tasks = [...ids].map((id) => taskById(ctx, id)).filter((task) => task?.dueDate && new Date(task.dueDate) < due);
    const phaseIds = new Set(tasks.map((task) => task.phaseId));
    if (escalation.relatedPhaseId) phaseIds.add(escalation.relatedPhaseId);
    if (escalation.type === ESCALATION_TYPE.WORK_SLIPPING) {
      for (const phase of lateWorkSignals({ aiProject: ctx.aiProject, phases: ctx.phases, tasks: ctx.tasks, now: ctx.now, rules: ctx.rules }).phases) phaseIds.add(phase.id);
    }
    const phases = [...phaseIds]
      .map((id) => phaseById(ctx, id))
      .filter((phase) => phase && phase.status !== PHASE_STATUS.APPROVED && phase.dueDate && new Date(phase.dueDate) < due);
    return { tasks, phases };
  };

  const itemWords = ({ phases, tasks }) => {
    if (phases.length === 1) return `the "${phases[0].name}" part`;
    if (phases.length > 1) return `the ${quoteList(phases.map((phase) => phase.name), { more: "other parts" })} parts`;
    return quoteList(tasks.map((task) => task.title), { more: "more tasks" });
  };

  const parseDate = (value, now) => {
    const raw = String(value || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw httpError("Please pick the new date.", 400);
    let due;
    try {
      due = parseDueDate(raw);
    } catch (error) {
      throw httpError(error?.message === "dueDate must be a working day (Monday to Saturday)" ? "Please pick a working day (Monday to Saturday)." : "Please pick a valid date.", 400);
    }
    if (istDateKey(due) < istDateKey(now)) throw httpError("Please pick today or a later day.", 400);
    return due;
  };

  /** What "Remind the client" talks about. */
  const remindVars = (ctx, escalation) => {
    const phase = phaseById(ctx, escalation.relatedPhaseId);
    const task = taskById(ctx, escalation.relatedTaskId);
    const label = ctx.t(clientLabelKey(ctx));
    if (escalation.type === ESCALATION_TYPE.CLIENT_SILENT) {
      return { name: firstName(ctx.client), label, item: phase && !task ? `the "${phase.name}" part` : task ? `"${task.title}"` : "the work" };
    }
    if (escalation.type === "CLIENT_INPUT_LATE") {
      return { name: firstName(ctx.client), label, item: task ? `"${task.title}"` : "the details we asked for" };
    }
    return { name: firstName(ctx.client), label };
  };

  const SENT_WORDS = (result) =>
    result.via === "chat" ? "posted in the project chat" : result.status === OUTBOX_STATUS.QUEUED ? "will go out in working hours" : result.duplicate ? "was already sent" : "sent";

  const runAction = async (escalationId, input = {}, { userId = null, isAdmin = false } = {}) => {
    const action = String(input?.action || "").trim();
    const def = DECISION_ACTIONS[action];
    if (!def) throw httpError("This button is not known.", 400);
    const escalation = await prisma.aiPmEscalation.findUnique({ where: { id: escalationId } });
    if (!escalation) throw httpError("Decision not found", 404);
    if (escalation.status !== OPEN) throw httpError("This decision is already closed.", 409);
    const aiProject = await prisma.aiPmProject.findUnique({ where: { id: escalation.aiProjectId } });
    if (!aiProject) throw httpError("AI project not found", 404);
    await assertHumanPm(aiProject, userId);
    const brain = await readBrain();
    const rules = resolveAiPmSettings(brain?.settings);
    if (!actionsFor(escalation.type, rules).includes(action)) throw httpError(`"${def.label}" is not offered for this decision.`, 400);

    const note = cleanInput(input?.note) ? clip(cleanInput(input.note), MAX_TEXT) : null;
    const close = def.closes ? !(ALLOWED_TO_KEEP_OPEN(def) && input?.close === false) : ALLOWED_TO_KEEP_OPEN(def) && input?.close === true;
    const base = { action, escalationId };

    // Buttons whose work the existing escalation flow does (phase confirm, extra change round, close).
    if (action === "confirm" || action === "approve_round" || action === "close") {
      const result = await resolveEscalation(escalationId, { decision: def.outcome, instruction: note, userId });
      const updated = await prisma.aiPmEscalation.update({ where: { id: escalationId }, data: { pmDecision: action } });
      return { ...base, closed: true, escalation: updated, actions: result?.actions || [] };
    }

    if (action === "take_over") {
      if (!aiProject.takeoverById) await takeOver(aiProject.id, { userId });
      return inRun(aiProject.id, escalationId, action, async (ctx, fresh) => {
        const updated = await finish(ctx, fresh, { action, close, status: def.outcome, note, userId });
        return { ...base, closed: close, escalation: updated, takenOver: true };
      });
    }

    if (action === "call_expert") {
      const expert = aiProject.freelancerId
        ? await prisma.user.findUnique({ where: { id: aiProject.freelancerId }, select: { id: true, fullName: true, phoneNumber: true, phone: true } })
        : null;
      const digits = whatsappNumber(expert?.phoneNumber || expert?.phone);
      if (!digits) throw httpError("No phone number is saved for this expert.", 409);
      return inRun(aiProject.id, escalationId, action, async (ctx, fresh) => {
        const updated = await finish(ctx, fresh, { action, close: false, userId });
        logChange(ctx, { entity: "call", to: "FREELANCER", phone: maskPhone(digits), by: userId || null });
        return { ...base, closed: false, escalation: updated, phone: `+${digits}`, tel: `tel:+${digits}`, name: expert?.fullName || null };
      });
    }

    if (def.input === "link") {
      const link = decisionLink(def.link, { projectId: aiProject.projectId, isAdmin });
      return inRun(aiProject.id, escalationId, action, async (ctx, fresh) => {
        const updated = await finish(ctx, fresh, { action, close: false, userId });
        logChange(ctx, { entity: "link", opened: def.link, by: userId || null });
        return { ...base, closed: false, escalation: updated, link };
      });
    }

    if (action === "move_date") {
      const due = parseDate(input?.date, new Date(nowFn()));
      const tellClient = typeof input?.tellClient === "boolean" ? input.tellClient : rules.tellClientWhenDateMoves !== false;
      return inRun(aiProject.id, escalationId, action, async (ctx, fresh) => {
        const targets = moveTargets(ctx, fresh, due);
        if (!targets.tasks.length && !targets.phases.length) throw httpError("Nothing to move: no late task or part is due before that day.", 409);
        const why = `date moved to ${istDateKey(due)} by the project manager (decision)`;
        for (const task of targets.tasks) await updateTask(ctx, task, { dueDate: due }, why);
        for (const phase of targets.phases) await updatePhase(ctx, phase, { dueDate: due }, why);
        let clientNotice = null;
        if (tellClient) {
          const vars = { name: firstName(ctx.client), label: ctx.t(clientLabelKey(ctx)), item: itemWords(targets), date: longDate(due) };
          const sent = await deliverForPm(ctx, {
            kind: OUTBOX_KIND.DELAY_NOTICE,
            toRole: SENDER_ROLE.CLIENT,
            subject: ctx.t("delay.subject.client", { title: ctx.project.title }),
            body: fixedText(ctx, "delay.new_date", vars, languageFor(ctx, SENDER_ROLE.CLIENT)),
            dedupeKey: `delay-date:decision:${escalationId}:${istDateKey(due)}`,
            userId,
          });
          clientNotice = { ...sent, words: SENT_WORDS(sent) };
        }
        const moveNote = note || `Moved ${targets.tasks.length} task${targets.tasks.length === 1 ? "" : "s"}${targets.phases.length ? ` and ${targets.phases.length} part${targets.phases.length === 1 ? "" : "s"}` : ""} to ${longDate(due)}.`;
        const updated = await finish(ctx, fresh, { action, close, status: def.outcome, note: moveNote, userId });
        return {
          ...base,
          closed: close,
          escalation: updated,
          moved: { date: istDateKey(due), tasks: targets.tasks.map((task) => task.id), phases: targets.phases.map((phase) => phase.id) },
          clientNotice,
        };
      });
    }

    if (def.input === "send") {
      return inRun(aiProject.id, escalationId, action, async (ctx, fresh) => {
        const dateKey = istDateKey(ctx.now);
        // A payment that is still open: "Remind the client" resends the payment link (amount and link in
        // the fixed payment text), the same as "Resend link" on the Payments card.
        if (action === "remind_client" && fresh.type === "PAYMENT_OVERDUE" && typeof sendPaymentLink === "function") {
          let paid;
          try {
            paid = await sendPaymentLink(ctx, { userId });
          } catch (error) {
            throw httpError(error?.message || "The payment link could not be sent.", Number(error?.statusCode) || 409);
          }
          if (paid?.skipped && paid.skipped !== "blocked") throw httpError(`The payment link was not sent (${String(paid.skipped).replace(/_/g, " ")}).`, 409);
          const sent = { via: "outbox", status: paid?.status || null, duplicate: false };
          const updated = await finish(ctx, fresh, { action, close, status: def.outcome, note: note || "Sent the payment link again.", userId });
          return { ...base, closed: close, escalation: updated, message: { ...sent, words: SENT_WORDS(sent) } };
        }
        let message;
        if (action === "tell_client") {
          message = {
            kind: OUTBOX_KIND.DELAY_NOTICE,
            toRole: SENDER_ROLE.CLIENT,
            subject: ctx.t("delay.subject.client", { title: ctx.project.title }),
            body: fixedText(ctx, "delay.handling", { name: firstName(ctx.client) }, languageFor(ctx, SENDER_ROLE.CLIENT)),
          };
        } else if (action === "message_expert") {
          const since = ctx.settings.expertSilentSince || ctx.settings.lastDailyTasks?.sentAt || fresh.createdAt || ctx.now;
          message = {
            kind: OUTBOX_KIND.REMINDER,
            toRole: SENDER_ROLE.FREELANCER,
            subject: ctx.t("delay.subject.expert", { title: ctx.project.title }),
            body: fixedText(ctx, "delay.expert_firm", { name: firstName(ctx.freelancer), project: theProject(ctx.project), since: longDate(since) }, languageFor(ctx, SENDER_ROLE.FREELANCER)),
          };
        } else {
          message = {
            kind: OUTBOX_KIND.REMINDER,
            toRole: SENDER_ROLE.CLIENT,
            subject: ctx.t("delay.subject.client", { title: ctx.project.title }),
            body: fixedText(ctx, remindKey(fresh.type), remindVars(ctx, fresh), languageFor(ctx, SENDER_ROLE.CLIENT)),
          };
        }
        const sent = await deliverForPm(ctx, { ...message, dedupeKey: `decision:${escalationId}:${action}:${dateKey}`, userId });
        const updated = await finish(ctx, fresh, { action, close, status: def.outcome, note, userId });
        return { ...base, closed: close, escalation: updated, message: { ...sent, words: SENT_WORDS(sent) } };
      });
    }

    if (def.input === "text") {
      const toRole = def.to === "FREELANCER" ? SENDER_ROLE.FREELANCER : SENDER_ROLE.CLIENT;
      const checked = checkPmText(input?.text, toRole);
      if (!checked.ok) throw httpError(checked.error, 400);
      return inRun(aiProject.id, escalationId, action, async (ctx, fresh) => {
        const sent = await deliverForPm(ctx, {
          kind: OUTBOX_KIND.PM_REPLY,
          toRole,
          subject: ctx.t("delay.subject.reply", { title: ctx.project.title }),
          body: checked.text,
          dedupeKey: `decision:${escalationId}:${action}:${ctx.now.getTime()}`,
          userId,
          ownWords: true,
        });
        const who = toRole === SENDER_ROLE.CLIENT ? "client" : "expert";
        const saved = `${note ? `${note}\n` : ""}Sent to the ${who}: "${clip(checked.text, 1500)}"`;
        const updated = await finish(ctx, fresh, { action, close, status: def.outcome, note: saved, userId });
        return { ...base, closed: close, escalation: updated, message: { ...sent, words: SENT_WORDS(sent) } };
      });
    }

    throw httpError("This button is not known.", 400);
  };

  // ------------------------------------------------------------------ bulk close

  const bulkResolve = async (ids, { note = null, userId = null } = {}) => {
    const list = [...new Set((Array.isArray(ids) ? ids : []).map((id) => String(id || "").trim()).filter(Boolean))].slice(0, MAX_BULK);
    const text = cleanInput(note) ? clip(cleanInput(note), MAX_TEXT) : null;
    const closedIds = [];
    const skipped = [];
    const byProject = new Map();
    for (const id of list) {
      const row = await prisma.aiPmEscalation.findUnique({ where: { id } });
      if (!row) {
        skipped.push({ id, reason: "not_found" });
        continue;
      }
      if (!byProject.has(row.aiProjectId)) byProject.set(row.aiProjectId, []);
      byProject.get(row.aiProjectId).push(row);
    }
    for (const [aiProjectId, rows] of byProject) {
      const aiProject = await prisma.aiPmProject.findUnique({ where: { id: aiProjectId } });
      let allowed = Boolean(aiProject);
      if (allowed) {
        try {
          await assertHumanPm(aiProject, userId);
        } catch {
          allowed = false;
        }
      }
      if (!allowed) {
        for (const row of rows) skipped.push({ id: row.id, reason: "not_allowed" });
        continue;
      }
      await withLock(aiProjectId, async () => {
        const now = new Date(nowFn());
        const changes = [];
        for (const row of rows) {
          const fresh = await prisma.aiPmEscalation.findUnique({ where: { id: row.id } });
          if (!fresh || fresh.status !== OPEN) {
            skipped.push({ id: row.id, reason: "already_closed" });
            continue;
          }
          if (fresh.type === ESCALATION_TYPE.PHASE_READY) {
            skipped.push({ id: row.id, reason: "needs_confirm" });
            continue;
          }
          await prisma.aiPmEscalation.update({
            where: { id: fresh.id },
            data: { status: RESOLVED, pmDecision: "bulk_close", pmInstruction: text, resolvedById: userId, resolvedAt: now },
          });
          closedIds.push(fresh.id);
          changes.push({ at: now.toISOString(), entity: "escalation", id: fresh.id, type: fresh.type, set: { status: RESOLVED, pmDecision: "bulk_close" }, by: userId, ...(text ? { note: clip(text, 500) } : {}) });
        }
        if (changes.length) {
          await prisma.aiPmRunLog.create({
            data: { aiProjectId, kind: RUN_KIND.MANUAL, trigger: `bulk_close${userId ? `:${userId}` : ""}`, startedAt: now, finishedAt: now, changes, messages: [], escalations: [] },
          });
        }
      });
    }
    return { closed: closedIds, skipped };
  };

  // ------------------------------------------------------------------ a date moved later

  /**
   * After a project manager edits a due date (engine editTask / editPhase, already inside the project
   * lock): when it moved to a later day, the client gets delay.new_date. The project manager's tick
   * (tellClient true/false) decides; without one, parts follow Rules "Tell the client when a part's date
   * moves later" and tasks stay quiet. Never throws: a note that could not go out never undoes the edit.
   */
  const notifyDateMoved = async (aiProjectId, { entity, before, tellClient, userId = null }) => {
    try {
      if (!before?.dueDate) return null;
      const model = entity === "phase" ? prisma.aiPmPhase : prisma.aiPmTask;
      const after = await model.findUnique({ where: { id: before.id } });
      if (!after?.dueDate || istDateKey(after.dueDate) <= istDateKey(before.dueDate)) return null;
      if (entity === "phase" && after.status === PHASE_STATUS.APPROVED) return null;
      if (entity === "task" && !OPEN_TASK_STATUSES.includes(after.status)) return null;
      const brain = await readBrain();
      const rules = resolveAiPmSettings(brain?.settings);
      const wanted = typeof tellClient === "boolean" ? tellClient : entity === "phase" && rules.tellClientWhenDateMoves !== false;
      if (!wanted) return null;
      const ctx = await loadContext(aiProjectId, { kind: RUN_KIND.MANUAL, trigger: `date_moved:${entity}:${after.id}`, lazyLog: true, brain });
      let result = null;
      await runWithLog(ctx, async () => {
        const item = entity === "phase" ? `the "${after.name}" part` : `"${after.title}"`;
        const vars = { name: firstName(ctx.client), label: ctx.t(clientLabelKey(ctx)), item, date: longDate(after.dueDate) };
        const sent = await deliverForPm(ctx, {
          kind: OUTBOX_KIND.DELAY_NOTICE,
          toRole: SENDER_ROLE.CLIENT,
          subject: ctx.t("delay.subject.client", { title: ctx.project.title }),
          body: fixedText(ctx, "delay.new_date", vars, languageFor(ctx, SENDER_ROLE.CLIENT)),
          dedupeKey: `delay-date:${entity}:${after.id}:${istDateKey(after.dueDate)}`,
          userId,
        });
        logChange(ctx, { entity, id: after.id, action: "client_told_new_date", date: istDateKey(after.dueDate), by: userId });
        result = { ...sent, words: SENT_WORDS(sent) };
      });
      return result;
    } catch (error) {
      logger.warn?.("[AI PM] could not tell the client about the new date:", error?.message || error);
      return { error: String(error?.message || error) };
    }
  };

  // ------------------------------------------------------------------ a new end date for a project

  /**
   * Sets the project's planned end (bulk "Set new end date"). Run-logged. `tellClient` (off unless
   * ticked) sends delay.new_date to the client; a note that could not go out never undoes the date.
   * → { endDate, previous, unchanged?, laterPart?, clientNotice? }
   */
  const setEndDate = async (aiProjectId, { date, tellClient = false, userId = null } = {}) => {
    const due = parseDate(date, new Date(nowFn()));
    const day = istDateKey(due);
    return withLock(aiProjectId, async () => {
      const ctx = await loadContext(aiProjectId, { kind: RUN_KIND.MANUAL, trigger: `set_end_date${userId ? `:${userId}` : ""}` });
      const previous = ctx.aiProject.endDate ? istDateKey(ctx.aiProject.endDate) : null;
      // A part due after the new end still counts as the planned end (ops-alerts.js plannedEnd).
      const laterPart = ctx.phases.some((phase) => phase.status !== PHASE_STATUS.APPROVED && phase.dueDate && istDateKey(phase.dueDate) > day);
      if (previous === day) return { endDate: day, previous, unchanged: true, laterPart };
      let clientNotice = null;
      await runWithLog(ctx, async () => {
        await prisma.aiPmProject.update({ where: { id: aiProjectId }, data: { endDate: due } });
        logChange(ctx, { entity: "project", id: aiProjectId, action: "set_end_date", by: userId, set: { endDate: day, previousEndDate: previous } });
        if (!tellClient) return;
        try {
          const vars = { name: firstName(ctx.client), label: ctx.t(clientLabelKey(ctx)), item: "the whole project", date: longDate(due) };
          const sent = await deliverForPm(ctx, {
            kind: OUTBOX_KIND.DELAY_NOTICE,
            toRole: SENDER_ROLE.CLIENT,
            subject: ctx.t("delay.subject.client", { title: ctx.project.title }),
            body: fixedText(ctx, "delay.new_date", vars, languageFor(ctx, SENDER_ROLE.CLIENT)),
            dedupeKey: `delay-date:project:${aiProjectId}:${day}`,
            userId,
          });
          clientNotice = { ...sent, words: SENT_WORDS(sent) };
        } catch (error) {
          logger.warn?.("[AI PM] could not tell the client about the new end date:", error?.message || error);
          clientNotice = { error: String(error?.message || error) };
        }
      });
      return { endDate: day, previous, laterPart, ...(clientNotice ? { clientNotice } : {}) };
    });
  };

  // ------------------------------------------------------------------ catalog for the page

  const catalog = async () => {
    const brain = await readBrain();
    const rules = resolveAiPmSettings(brain?.settings);
    const t = createAiPmTexts(brain?.messages);
    const actions = {};
    for (const [name, def] of Object.entries(DECISION_ACTIONS)) {
      actions[name] = {
        name,
        label: def.label,
        help: def.help,
        input: def.input,
        closes: def.closes,
        canKeepOpen: Boolean(def.canKeepOpen),
        tone: def.tone || null,
        to: def.to || null,
        preview: def.message ? t(def.message, PREVIEW_VARS) : null,
      };
    }
    actions.remind_client.previews = Object.fromEntries(
      ["CLIENT_SILENT", "CLIENT_INPUT_LATE", "default"].map((type) => [type, t(remindKey(type), PREVIEW_VARS)])
    );
    actions.remind_client.previews.PAYMENT_OVERDUE = t("pay.request_due", { ...PREVIEW_VARS, next: "[the next part]", percent: "[percent]", amount: "[amount]", gst: "[GST]", total: "[total]", link: "[payment link]" });
    actions.move_date.preview = t("delay.new_date", PREVIEW_VARS);
    const types = new Set([...Object.keys(ACTIONS_BY_TYPE), ...Object.values(ESCALATION_TYPE)]);
    return {
      actions,
      byType: Object.fromEntries([...types].map((type) => [type, actionsFor(type, rules)])),
      fallback: actionsFor(null, rules),
      rules: { tellClientWhenDateMoves: rules.tellClientWhenDateMoves !== false },
    };
  };

  return { checkTiming, runAction, bulkResolve, notifyDateMoved, setEndDate, catalog };
};
