// WS-B1: replies to the client while a person decides, client changes and rework (27 Dec fix plan).
//
// Pure helpers the engine uses (engine.js handleMessage / handleQuestion / handleChangeRequest /
// addChangeTask / handleQuality / pendingFromClient):
//
//   holdingReply({ kind, project, rules, brain, language })      → composed { subject, body, language, polished, trace }
//     kind: "money" | "new_request" | "maybe_new" | "unknown" | "refund" | "over_limit"
//   holdingLine(kind, { rules, brain, language, max })           → the sentence only (added to an answer)
//   changeConfirm({ project, round, max, words, rework, brain, language })   → composed (CHANGE_CONFIRM)
//   changeForExpert({ project, freelancer, round, max, words, about, rework, number, extra, brain, language })
//   changeTaskTitle({ summary, content, kind })                  → the expert's task title with the client's words
//   splitMessageParts(text)                                      → ["part one?", "part two."] (greeting removed)
//   ruleAnswerFor(part, { deliverables, language })              → a safe fixed answer or null
//   change holds: changeLinkOf, isOpenChange, changeHoldsTask, changeHoldsPhase, linkedOriginalsOf
//   facts: carryFacts(ctx) / takeCarriedFacts(settings)          (facts of event runs reach the next daily update)
//   applyChangeRoundSwitch({ prisma, aiProjectId, taskId, countsAsRound, userId, now })  ("new round" ↔ "rework")
//
// Texts: AI PM Control → Messages (brain/messages.js groups "holding" and "changes"). English comes from
// the catalog (the team's wording when they changed it); Hindi and Hinglish use the built-in versions
// below unless the team reworded that text. The AI never writes these: they are fixed texts.

import { ESCALATION_TYPE, OPEN_TASK_STATUSES, RUN_KIND, TASK_STATUS } from "./constants.js";
import { createAiPmTexts, hasOverride } from "./brain/messages.js";
import { safeQuote } from "./escalations.js";
import { checkOutgoing } from "./guard.js";
import { looksLikeRequest } from "./chat-reader.js";
import { hasChangeLimit, withoutRoundCount } from "./change-limit.js"; // round 4 (C2): "No limit" on change rounds

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const stripEnd = (text) => clean(text).replace(/[\s.,;:!]+$/, "");
const firstName = (person) => clean(typeof person === "string" ? person : person?.fullName || person?.name || "").split(" ")[0] || "there";
const projectTitle = (project) => clean(project?.title) || "your project";
const theProject = (project) => {
  const title = clean(project?.title) || "project";
  return /^(the|my|our|your|a|an)\s/i.test(title) ? title : `the ${title}`;
};
const asBrain = (brain) => (brain && typeof brain === "object" && !Array.isArray(brain) ? brain : null);
const normalizeLanguage = (value) => (["hi", "hinglish"].includes(value) ? value : "en");
const fill = (text, vars) => String(text).replace(/\{([a-z]+)\}/gi, (match, name) => (vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : match));

// ------------------------------------------------------------------ built-in Hindi / Hinglish

// Money words the guard always stops in Hindi (पैसे, भुगतान) are not used: "पेमेंट" instead.
const LOCAL = {
  "hold.money": {
    hinglish: "Achha sawal hai. Payment ke baare mein hamari team jaldi reply karegi ({hours}).",
    hi: "अच्छा सवाल है। पेमेंट के बारे में हमारी टीम जल्द जवाब देगी ({hours})।",
  },
  "hold.new_request": {
    hinglish: "Achha idea hai. Ye aapke current plan mein nahi hai. Hamari team jaldi iska price share karegi.",
    hi: "अच्छा आइडिया है। यह आपके मौजूदा प्लान में नहीं है। हमारी टीम जल्द इसकी कीमत बताएगी।",
  },
  "hold.maybe_new": {
    hinglish: "Achha idea hai. Hamari team check karegi ki ye aapke current plan mein hai ya nahi, aur jaldi reply karegi.",
    hi: "अच्छा आइडिया है। हमारी टीम देखेगी कि यह आपके मौजूदा प्लान में है या नहीं, और जल्द जवाब देगी।",
  },
  "hold.unknown": {
    hinglish: "Main team se check karke aaj hi aapko bataunga.",
    hi: "मैं टीम से पूछकर आज ही आपको बताऊँगा।",
  },
  "hold.refund": {
    hinglish: "Noted. Maine ye aapke Catalance project manager ko bhej diya hai, wo jaldi aapko reply karenge ({hours}).",
    hi: "ठीक है। मैंने यह आपके Catalance प्रोजेक्ट मैनेजर को भेज दिया है, वे जल्द आपको जवाब देंगे ({hours})।",
  },
  "change.over_limit": {
    hinglish: "Noted. Is part ke {max} included change rounds use ho chuke hain, isliye hamari team ye change check karke jaldi reply karegi ({hours}).",
    hi: "ठीक है। इस हिस्से के {max} शामिल बदलाव राउंड पूरे हो चुके हैं, इसलिए हमारी टीम यह बदलाव देखकर जल्द जवाब देगी ({hours})।",
  },
  // Round 4 (C2): no round numbers ("No limit" on change rounds is the default).
  "change.confirm": {
    hinglish: "Noted. Aapka change expert ko bhej diya hai: \"{change}\". Naya version ready hote hi main aapko dikhaunga.",
    hi: "ठीक है। आपका बदलाव एक्सपर्ट को भेज दिया गया है: \"{change}\"। नया वर्ज़न तैयार होते ही मैं आपको दिखाऊँगा।",
  },
  "change.rework_confirm": {
    hinglish: "Noted. Expert aapke feedback ke hisaab se ise dobara theek karenge: \"{change}\". Ye ek fix hai, naya change nahi.",
    hi: "ठीक है। एक्सपर्ट आपके फ़ीडबैक के हिसाब से इसे फिर से ठीक करेंगे: \"{change}\"। यह एक सुधार है, नया बदलाव नहीं।",
  },
  "change.expert_round": {
    hinglish: "Hi {name}, client ne {project} par ek change maanga hai. Please ise pehle karein.",
    hi: "नमस्ते {name}, क्लाइंट ने {project} पर एक बदलाव माँगा है। कृपया इसे पहले करें।",
  },
  "change.expert_extra": {
    hinglish: "Hi {name}, Catalance ne {project} par client ka ek extra change approve kiya hai. Please ise pehle karein.",
    hi: "नमस्ते {name}, Catalance ने {project} पर क्लाइंट का एक अतिरिक्त बदलाव मंज़ूर किया है। कृपया इसे पहले करें।",
  },
  "change.expert_rework": {
    hinglish: "Hi {name}, client ke hisaab se ye abhi brief ya unke feedback se match nahi karta, please {project} par ise rework karein. Ye rework hai, naya change round nahi.",
    hi: "नमस्ते {name}, क्लाइंट के अनुसार यह अभी ब्रीफ़ या उनके फ़ीडबैक से मेल नहीं खाता, कृपया {project} पर इसे फिर से ठीक करें। यह रीवर्क है, नया बदलाव राउंड नहीं।",
  },
  "change.expert_words": { hinglish: "Client ke words: \"{change}\"", hi: "क्लाइंट के शब्द: \"{change}\"" },
  "change.expert_about": { hinglish: "Ye is kaam ke baare mein hai: {task}.", hi: "यह इस काम के बारे में है: {task}।" },
  "change.expert_reply": {
    hinglish: "Ready hone par yahan \"{number} done\" aur naye version ka link bhejein.",
    hi: "तैयार होने पर यहाँ \"{number} done\" और नए वर्ज़न का लिंक भेजें।",
  },
  "change.expert_reply_plain": {
    hinglish: "Ready hone par yahan done aur naye version ka link bhejein.",
    hi: "तैयार होने पर यहाँ 'हो गया' और नए वर्ज़न का लिंक भेजें।",
  },
};

/** The text of one key in `language`: the catalog (English or the team's wording) or the built-in local text. */
const writer = (brain, language) => {
  const overrides = asBrain(brain)?.messages;
  const t = createAiPmTexts(overrides);
  const used = new Set();
  const line = (key, vars = {}) => {
    const own = hasOverride(overrides, key);
    if (own) used.add(key);
    if (language === "en" || own || !LOCAL[key]?.[language]) return t(key, vars);
    return fill(vars && vars.max === "" ? withoutRoundCount(LOCAL[key][language]) : LOCAL[key][language], vars);
  };
  return { line, t, used };
};

const composed = ({ subject, body, language, w }) => ({
  subject,
  body,
  language,
  polished: false,
  trace: { template: body, overrides: [...w.used], style: false, polish: "template", polishRejected: null, knowledge: [] },
});

// ------------------------------------------------------------------ hours ("Mon to Sat, 9am to 9pm")

const hourWord = (hour) => {
  const h = Number(hour);
  if (!Number.isInteger(h)) return "";
  if (h === 0) return "12am";
  if (h === 12) return "12pm";
  return h < 12 ? `${h}am` : `${h - 12}pm`;
};

/** The team's working hours from Rules, in the person's language. */
export const hoursText = (rules = {}, language = "en") => {
  const from = Number.isInteger(rules?.workStartHour) ? rules.workStartHour : 9;
  const to = Number.isInteger(rules?.workEndHour) ? rules.workEndHour : 21;
  if (language === "hinglish") return `Mon se Sat, ${hourWord(from)} se ${hourWord(to)}`;
  if (language === "hi") return `सोम से शनि, ${hourWord(from)} से ${hourWord(to)}`;
  return `Mon to Sat, ${hourWord(from)} to ${hourWord(to)}`;
};

// ------------------------------------------------------------------ holding replies

export const HOLD = Object.freeze({
  MONEY: "money",
  NEW_REQUEST: "new_request",
  MAYBE_NEW: "maybe_new", // "something new" that nobody could check against the proposal yet
  UNKNOWN: "unknown",
  REFUND: "refund",
  OVER_LIMIT: "over_limit",
});
const HOLD_KEY = {
  money: "hold.money",
  new_request: "hold.new_request",
  maybe_new: "hold.maybe_new",
  unknown: "hold.unknown",
  refund: "hold.refund",
  over_limit: "change.over_limit",
};

/** The holding sentence alone (also added at the end of an answer when one part could not be answered). */
export const holdingLine = (kind, { rules, brain, language, max } = {}) => {
  const lang = normalizeLanguage(language);
  const w = writer(brain, lang);
  const key = HOLD_KEY[kind] || HOLD_KEY.unknown;
  return { text: w.line(key, { hours: hoursText(rules, lang), max: String(max ?? rules?.maxRevisionRounds ?? "") }), w };
};

export const holdingReply = ({ kind, project, rules, brain, language, max } = {}) => {
  const lang = normalizeLanguage(language);
  const { text, w } = holdingLine(kind, { rules, brain, language: lang, max });
  return composed({ subject: w.t("subject.hold", { title: projectTitle(project) }), body: text, language: lang, w });
};

/** "Tried so far" of a decision when the client already got a holding reply. */
export const HELD_TRIED = "Sent the client a short holding reply (a person will reply). The AI did not answer it and promised nothing.";
const HELD_PREFIX = "Sent the client a short holding reply (a person will reply).";
/** The decision's "tried so far" says the client already got a holding reply (when `sent` is a real send). */
// Round 5 (lead): needsPerson keeps "Who handles each event" = AI only from closing a client message the AI
// did not answer (event-handling.js decideHandling: it works as "AI and tell the manager" then).
export const withHeld = (spec, sent) =>
  sent && !sent.skipped ? { ...spec, needsPerson: true, triedSoFar: `${HELD_PREFIX} ${spec.triedSoFar || ""}`.trim() } : { ...spec, needsPerson: true };

/** A Refund request decision: the AI never refunds or cancels; a person decides and replies. */
export const refundEscalation = ({ projectTitle: title, message, held = false }) => ({
  type: ESCALATION_TYPE.REFUND_REQUEST,
  dedupeKey: `refund:${message.id}`,
  title: `Client asks for a refund or to cancel on ${title}`,
  whatHappened: `The client wrote: "${safeQuote(message.content)}"`,
  triedSoFar: held ? HELD_TRIED : "The AI did not reply about this and promised nothing.",
  decisionNeeded: "Please call or message the client today and decide. Refunds and cancellations are only decided and done by people.",
  sourceMessageId: message.id,
});

// ------------------------------------------------------------------ changes and rework

const CHANGE_QUOTE_CHARS = 160;
/** The client's words, short and safe (amounts, money words and secrets redacted) for a quote. */
export const quoteWords = (text, max = CHANGE_QUOTE_CHARS) =>
  stripEnd(safeQuote(String(text || "").replace(/^\s*\[via WhatsApp\]\s*/i, "").replace(/"/g, "'"), max));

// When the client's own words carry something the safety check stops (a price, a payment), the quote
// is replaced by a pointer to their message, so the confirmation still goes out.
const QUOTE_FALLBACK = {
  CLIENT: { en: "as written in your message", hinglish: "jaise aapke message mein likha hai", hi: "जैसा आपके संदेश में लिखा है" },
  FREELANCER: { en: "please see the client's message in the project chat", hinglish: "client ka message project chat mein dekhein", hi: "प्रोजेक्ट चैट में क्लाइंट का संदेश देखें" },
};
const MARK = "\u0001";
const withSafeQuote = (render, quote, role, language) => {
  const body = render(quote);
  if (checkOutgoing(body, { role }).ok) return body;
  return render(MARK).replace(new RegExp(`["“']?${MARK}["”']?`, "g"), QUOTE_FALLBACK[role][language] || QUOTE_FALLBACK[role].en);
};

export const changeConfirm = ({ project, round, max, words, rework = false, brain, language } = {}) => {
  const lang = normalizeLanguage(language);
  const w = writer(brain, lang);
  const body = withSafeQuote(
    (change) => (rework ? w.line("change.rework_confirm", { change }) : w.line("change.confirm", { round: String(round), max: String(max), change })),
    quoteWords(words),
    "CLIENT",
    lang
  );
  return composed({ subject: w.t("subject.change", { title: projectTitle(project) }), body, language: lang, w });
};

export const changeForExpert = ({ project, freelancer, round, max, words, about = null, rework = false, extra = false, number = null, brain, language } = {}) => {
  const lang = normalizeLanguage(language);
  const w = writer(brain, lang);
  const name = firstName(freelancer);
  const projectName = lang === "en" ? theProject(project) : projectTitle(project);
  const first = rework
    ? w.line("change.expert_rework", { name, project: projectName })
    : extra
      ? w.line("change.expert_extra", { name, project: projectName })
      : w.line("change.expert_round", { name, project: projectName, round: String(round), max: String(max) });
  const parts = [first, withSafeQuote((change) => w.line("change.expert_words", { change }), quoteWords(words, 600), "FREELANCER", lang)];
  if (clean(about)) parts.push(w.line("change.expert_about", { task: stripEnd(about) }));
  parts.push(number ? w.line("change.expert_reply", { number: String(number) }) : w.line("change.expert_reply_plain"));
  return composed({ subject: w.t("subject.change_expert", { title: projectTitle(project) }), body: parts.join("\n"), language: lang, w });
};

// Task titles. The composer drops "Change:" / "Extra change (...):" after its "Client change:" prefix.
export const CHANGE_TITLE_PREFIX = Object.freeze({
  ROUND: "Change: ",
  EXTRA: "Extra change (approved by Catalance): ",
  REWORK: "Fix to match the client's feedback: ",
});
const PREFIX_RE = /^\s*(?:change|extra change\s*\([^)]*\)|fix to match the client'?s feedback)\s*:\s*/i;
const TITLE_MAX = 300;

const words = (text) => clean(text).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
/** True when the (AI) summary says something shorter than the client's own words, not just the same text. */
const distinctSummary = (summary, content) => {
  const s = words(summary).join(" ");
  const c = words(content).join(" ");
  if (!s || !c) return false;
  if (s === c || c.includes(s.replace(/…$/, "")) || s.includes(c)) return false;
  return s.length < c.length * 0.8;
};

/**
 * The expert's task title keeps the client's exact words (redacted for money and secrets), at most
 * 300 characters: "Change: <their words>", or "Change: <short AI title>. Client's words: "<their words>""
 * when the AI's summary is really shorter than what they wrote.
 */
// Round 5 (P1): the AI's own retelling ("Client requests to ...") is never the task: the client's words are.
const NARRATION_RE = /^\s*(?:the\s+)?client\s+(?:requests?|requested|wants?|wanted|asks?|asked|would\s+like|needs?)\s+(?:(?:to|that|for)\s+)?/i;
export const changeTaskTitle = ({ summary, content, kind = "ROUND" } = {}) => {
  const prefix = CHANGE_TITLE_PREFIX[kind] || CHANGE_TITLE_PREFIX.ROUND;
  const own = clean(String(content || "").replace(/^\[via WhatsApp\]\s*/i, ""));
  // Only when the message has no words (a file alone) the reader's summary stands in, without its narration.
  const told = clean(String(summary || "").replace(NARRATION_RE, ""));
  const source = own || (told ? told.charAt(0).toUpperCase() + told.slice(1) : "") || "client change request";
  const title = `${prefix}${quoteWords(source, TITLE_MAX - prefix.length)}`;
  // The title goes to the expert in every task list: words the safety check stops (a price) would stop
  // the whole list, so such a title points to the client's message instead (the PM sees it in full).
  if (checkOutgoing(title, { role: "FREELANCER" }).ok) return title;
  return `${prefix}see the client's message in the project chat`;
};

/** Same title with another kind's prefix (when the PM switches a change between "new round" and "rework"). */
export const retitleChange = (title, kind) => {
  const rest = clean(title).replace(PREFIX_RE, "");
  return `${CHANGE_TITLE_PREFIX[kind] || CHANGE_TITLE_PREFIX.ROUND}${rest}`.slice(0, TITLE_MAX);
};

export const isExtraChangeTitle = (title) => /^\s*extra change\s*\(/i.test(String(title || ""));
/** A change task counts as one of the client's change rounds (a numbered round or a PM-approved extra round). */
export const countsAsRound = (task) => Boolean(task?.isChangeRequest) && (task.revisionRound != null || isExtraChangeTitle(task.title));

// ------------------------------------------------------------------ change holds ("never ask to approve an item with an open change")

/**
 * settings.changeTasks = { [changeTaskId]: { of: taskId|null, phaseId, wholePhase, kind, messageId, at } }.
 * Change tasks without an entry (made before this) hold their whole phase.
 */
export const changeLinkOf = (settings, task) => {
  const link = settings?.changeTasks?.[task?.id];
  if (link && typeof link === "object") return { of: link.of || null, phaseId: link.phaseId || task.phaseId, wholePhase: link.wholePhase !== false && !link.of };
  return { of: null, phaseId: task?.phaseId || null, wholePhase: true };
};

export const isOpenChange = (task) => Boolean(task?.isChangeRequest) && OPEN_TASK_STATUSES.includes(task.status);

/** Change tasks that keep `task` out of approval requests: open ones on it (or on its whole phase), or a checked one about it. */
export const changeHoldsTask = ({ tasks = [], settings = {} }, task) => {
  if (!task) return false;
  return tasks.some((other) => {
    if (!other?.isChangeRequest || other.id === task.id || other.status === TASK_STATUS.CANCELLED) return false;
    const link = changeLinkOf(settings, other);
    const aboutIt = link.of === task.id;
    if (isOpenChange(other)) return aboutIt || (link.wholePhase && !task.isChangeRequest && other.phaseId === task.phaseId);
    // The changed version is checked and waits for the client: they approve that one, not the old one.
    return aboutIt && other.status === TASK_STATUS.VERIFIED;
  });
};

/**
 * A phase with an open change is never put to the client for approval: a change task still being done,
 * or a change past the included rounds that waits for the project manager's decision.
 */
export const changeHoldsPhase = ({ tasks = [], settings = {} }, phase) => {
  if (!phase) return false;
  if (tasks.some((task) => task.phaseId === phase.id && isOpenChange(task))) return true;
  const pending = settings?.pendingChangeRequests;
  return Boolean(pending && typeof pending === "object" && Object.values(pending).some((item) => item?.phaseId === phase.id));
};

/** Original tasks a change task was about (to complete them when the client approves the change). */
export const linkedOriginalsOf = ({ tasks = [], settings = {} }, changeTask) => {
  if (!changeTask?.isChangeRequest) return [];
  const link = changeLinkOf(settings, changeTask);
  if (!link.of) return [];
  return tasks.filter((task) => task.id === link.of && [TASK_STATUS.VERIFIED, TASK_STATUS.APPROVED].includes(task.status));
};

/** Remembers which item a change is about (kept in the project settings, saved with the run). */
export const rememberChange = (settings, changeTask, { of = null, wholePhase = true, kind = "ROUND", messageId = null, at = null } = {}) => {
  if (!changeTask?.id) return;
  const all = { ...(settings.changeTasks || {}) };
  all[changeTask.id] = { of, phaseId: changeTask.phaseId || null, wholePhase: Boolean(wholePhase && !of), kind, messageId, at };
  // Keep the map small: the 60 newest entries.
  const keys = Object.keys(all);
  for (const key of keys.slice(0, Math.max(0, keys.length - 60))) delete all[key];
  settings.changeTasks = all;
};

// ------------------------------------------------------------------ the same feedback again ("brings in a person")

const FEEDBACK_LOG_MAX = 30;
const similarity = (a, b) => {
  const x = new Set(words(a).filter((word) => word.length > 2));
  const y = new Set(words(b).filter((word) => word.length > 2));
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const word of x) if (y.has(word)) both += 1;
  return both / Math.min(x.size, y.size);
};

/** How many times (this one included) the client gave the same feedback in this phase; the feedback is logged. */
export const countSameFeedback = (settings, { phaseId, taskId = null, content, at }) => {
  const log = Array.isArray(settings.feedbackLog) ? settings.feedbackLog : [];
  const same = log.filter((item) => item.phaseId === phaseId && ((taskId && item.taskId === taskId) || similarity(item.text, content) >= 0.6)).length;
  settings.feedbackLog = [...log, { phaseId, taskId, text: clean(content).slice(0, 300), at }].slice(-FEEDBACK_LOG_MAX);
  return same + 1;
};

// ------------------------------------------------------------------ multi-part messages

const GREETING_RE = /^\s*(?:hi+|hello|hey|hii+|namaste|namaskar|good (?:morning|afternoon|evening)|dear)\b[^,.!?\n]{0,25}[,.!]\s*/i;
const SMALL_PART_RE = /^(?:ok(?:ay)?|thanks?|thank you|thx|ty|please|pls|haan|ji|sure|noted|and|aur|also)[\s.!?]*$/i;
const MAX_PARTS = 5;

/** Splits a client message into its parts (sentences / lines), without the greeting. One part → [text]. */
export const splitMessageParts = (text) => {
  let value = String(text ?? "").replace(/\r/g, "").replace(/^\[via WhatsApp\]\s*/i, "").trim();
  value = value.replace(GREETING_RE, "");
  const pieces = value
    .split(/\n+|(?<=[?!।])\s+|(?<=\.)\s+(?=[A-Z0-9"'(])/)
    .map((piece) => piece.replace(/^\s*(?:[-*•]|\d{1,2}[.)])\s+/, "").trim())
    .filter((piece) => piece && !SMALL_PART_RE.test(piece) && piece.split(/\s+/).length >= 2);
  if (!pieces.length) return value ? [value] : [];
  return pieces.slice(0, MAX_PARTS);
};

const WISH_RE = /\b(?:i want|i'd like|i would like|we want|we'd like|let me know|tell me|dekhna hai|janna hai|chahiye|chahta|chahti|chahte|batana|bataiye|batayein)\b/i;
/** A part that expects a reply: a question, a request, a wish ("I want to see the design first"). */
export const wantsReply = (part) => {
  const text = clean(part);
  if (!text) return false;
  return looksLikeRequest(text) || WISH_RE.test(text) || PREVIEW_RE.test(text);
};

/** The parts of a message that expect a reply ([] when none, the whole text when it is one part). */
export const askableParts = (text) => splitMessageParts(text).filter(wantsReply);

// ------------------------------------------------------------------ fixed answers (no AI needed)

const SCOPE_QUESTION_RE =
  /\b(?:pages?|included|includes?|deliverables?|scope|what (?:do|will|all) (?:i|we) get|kya kya|kaun kaun|kon kon|kaun se|kon se|which (?:pages|sections|things|features|services))\b/i;
const NOT_SCOPE_RE = /\b(?:add|extra|another|new|more|also|aur ek|ek aur|bhi)\b/i;
const PREVIEW_RE =
  /\b(?:pehle|first|before)\b.{0,40}\b(?:dekh\w*|dikha\w*|see|check|review|preview|approve)\b|\b(?:dekh\w*|dikha\w*|see|check|review|preview|approve)\b.{0,40}\b(?:pehle|first|before)\b/i;
const PREVIEW_NOUNS = ["design", "logo", "sitemap", "home page", "homepage", "website", "content", "posts", "app", "ads"];

const listText = (items, language) => {
  const and = language === "hinglish" ? "aur" : language === "hi" ? "और" : "and";
  return items.length === 1 ? items[0] : `${items.slice(0, -1).join(", ")} ${and} ${items[items.length - 1]}`;
};
const deliverableNames = (deliverables) =>
  (Array.isArray(deliverables) ? deliverables : [])
    .map((item) => stripEnd(typeof item === "string" ? item : item?.title || item?.name || ""))
    .filter((item) => item && item.length <= 120)
    .slice(0, 12);

/**
 * A fixed answer from the project's own facts, for two common questions: what is included (the agreed
 * deliverables) and "can I see it first" (every part is shown for approval). Null for anything else.
 */
export const ruleAnswerFor = (part, { deliverables = [], language = "en" } = {}) => {
  const text = clean(part);
  if (!text) return null;
  const lang = normalizeLanguage(language);
  const items = deliverableNames(deliverables);
  if (SCOPE_QUESTION_RE.test(text) && !NOT_SCOPE_RE.test(text) && items.length) {
    const list = listText(items, lang);
    return { hi: `तय काम में ये शामिल है: ${list}।`, hinglish: `Tay kaam mein ye shaamil hai: ${list}.`, en: `The agreed work includes: ${list}.` }[lang];
  }
  if (PREVIEW_RE.test(text)) {
    const noun = PREVIEW_NOUNS.find((word) => new RegExp(`\\b${word}\\b`, "i").test(text));
    if (lang === "hinglish") return `Haan. ${noun ? `${noun.charAt(0).toUpperCase()}${noun.slice(1)}` : "Har part"} ready hote hi main pehle aapko yahan dikhaunga, aap check karke approve karein ya batayein kya change chahiye.`;
    if (lang === "hi") return `हाँ। ${noun || "हर हिस्सा"} तैयार होते ही मैं पहले आपको यहाँ दिखाऊँगा, आप देखकर मंज़ूर करें या बताएं क्या बदलना है।`;
    return `Yes. When ${noun ? `the ${noun}` : "each part"} is ready, I'll share it with you here first, so you can check it and approve it or tell us what to change.`;
  }
  return null;
};

// ------------------------------------------------------------------ facts of runs outside the daily update

const CARRIED_FACTS_MAX = 4;

/**
 * Facts of event runs, sweeps and follow-ups are kept for the next daily update (no duplicates).
 * `skip`: facts not worth repeating (for example "ready for your review": the update lists what waits
 * for the client anyway, and an approval request was already sent).
 */
export const carryFacts = (ctx, { skip = [] } = {}) => {
  if (!ctx || ctx.run?.kind === RUN_KIND.DAILY || !Array.isArray(ctx.moved) || !ctx.moved.length) return;
  const skipped = new Set(skip.map(clean));
  const facts = ctx.moved
    .map((fact) => clean(typeof fact === "string" ? fact : fact?.text || fact?.summary || ""))
    .filter((fact) => fact && !skipped.has(fact));
  ctx.moved = [];
  if (!facts.length) return;
  const all = [...(Array.isArray(ctx.settings.carriedFacts) ? ctx.settings.carriedFacts : []), ...facts];
  ctx.settings.carriedFacts = [...new Set(all)].slice(-CARRIED_FACTS_MAX);
  ctx.moved = [];
};

/** The kept facts, removed from the settings (they are saved with the daily run). */
export const takeCarriedFacts = (settings) => {
  const list = Array.isArray(settings?.carriedFacts) ? settings.carriedFacts.filter((fact) => typeof fact === "string" && fact.trim()) : [];
  if (settings && "carriedFacts" in settings) delete settings.carriedFacts;
  return list;
};

// ------------------------------------------------------------------ "new round" ↔ "rework" (the PM decides)

const ROUND_CEILING = 200; // the plan store's limit (plan-builder.js REVISION_ROUND_CEILING)
const httpError = (message, statusCode) => Object.assign(new Error(message), { statusCode, status: statusCode });

/**
 * The PM switches a change task between "uses one of the client's change rounds" and "rework, not a new
 * round" (rework on work that missed the brief or earlier feedback never uses a round and is never
 * charged). Keeps the phase's round count and the other round numbers right and renames the task's
 * label. Past the included rounds (`maxRounds`) it becomes an extra round. Called by the engine inside
 * the project's lock (the engine writes the run log).
 * → { task, phase, countsAsRound, unchanged?, change }
 */
export const applyChangeRoundSwitch = async ({ prisma, aiProjectId, taskId, countsAsRound: wanted, maxRounds = 2, userId = null, now = new Date() }) => {
  const task = await prisma.aiPmTask.findFirst({ where: { id: taskId, aiProjectId } });
  if (!task) throw httpError("Task not found.", 404);
  if (!task.isChangeRequest) throw httpError("Only a client change can be a change round or rework.", 400);
  const phase = await prisma.aiPmPhase.findFirst({ where: { id: task.phaseId, aiProjectId } });
  if (!phase) throw httpError("Phase not found.", 404);
  const wantRound = Boolean(wanted);
  if (countsAsRound(task) === wantRound) return { task, phase, countsAsRound: wantRound, unchanged: true };

  const rounds = Number(phase.revisionRounds) || 0;
  let taskData;
  let phaseRounds;
  const renumber = [];
  if (!wantRound) {
    phaseRounds = Math.max(0, rounds - 1);
    taskData = { revisionRound: null, title: retitleChange(task.title, "REWORK") };
    // Later round numbers in this phase move down by one, so the rounds stay 1, 2, ...
    if (task.revisionRound != null) {
      const others = await prisma.aiPmTask.findMany({ where: { aiProjectId, phaseId: phase.id, isChangeRequest: true } });
      for (const other of others || []) {
        if (other.id !== task.id && other.revisionRound != null && other.revisionRound > task.revisionRound) renumber.push(other);
      }
    }
  } else {
    phaseRounds = rounds + 1;
    if (phaseRounds > ROUND_CEILING) throw httpError(`A part can have at most ${ROUND_CEILING} change rounds.`, 400);
    // Round 4: with "No limit" (maxRounds 0) a change is never an extra round.
    const extra = hasChangeLimit(maxRounds) && phaseRounds > maxRounds;
    taskData = { revisionRound: extra ? null : phaseRounds, title: retitleChange(task.title, extra ? "EXTRA" : "ROUND") };
  }
  const updatedTask = await prisma.aiPmTask.update({ where: { id: task.id }, data: taskData });
  for (const other of renumber) await prisma.aiPmTask.update({ where: { id: other.id }, data: { revisionRound: other.revisionRound - 1 } });
  const updatedPhase = await prisma.aiPmPhase.update({ where: { id: phase.id }, data: { revisionRounds: phaseRounds } });

  const aiProject = await prisma.aiPmProject.findUnique({ where: { id: aiProjectId } });
  const settings = aiProject?.settings && typeof aiProject.settings === "object" && !Array.isArray(aiProject.settings) ? { ...aiProject.settings } : {};
  const links = { ...(settings.changeTasks || {}) };
  links[task.id] = {
    ...(links[task.id] || { of: null, phaseId: phase.id, wholePhase: true }),
    kind: wantRound ? "ROUND" : "REWORK",
    switchedBy: userId || null,
    switchedAt: new Date(now).toISOString(),
  };
  settings.changeTasks = links;
  // Rework rounds count towards "still unhappy after N rework rounds" (the Quality decision).
  const reworks = Number(settings.reworkRounds?.[phase.id]) || 0;
  settings.reworkRounds = { ...(settings.reworkRounds || {}), [phase.id]: Math.max(0, reworks + (wantRound ? -1 : 1)) };
  await prisma.aiPmProject.update({ where: { id: aiProjectId }, data: { settings } });

  const change = {
    entity: "task",
    id: task.id,
    title: updatedTask?.title || taskData.title,
    set: { countsAsRound: wantRound, revisionRound: taskData.revisionRound, phaseRevisionRounds: phaseRounds },
    why: wantRound ? "the project manager counted this change as a change round" : "the project manager marked this change as rework (no change round used)",
  };
  return { task: updatedTask || { ...task, ...taskData }, phase: updatedPhase || { ...phase, revisionRounds: phaseRounds }, countsAsRound: wantRound, change };
};

export const __testables = { distinctSummary, similarity, hourWord, writer };
