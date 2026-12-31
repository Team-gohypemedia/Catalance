// Round 5 (P2): the client or the expert asks for a person ("talk to a person", "call me", "manager se
// baat karni hai", "kisi insaan se baat"). Until now such a message became an "unclear" decision or was
// dropped. Now (engine.js handleMessage, before anything else):
//   1. the person gets a short fixed reply (Messages → When someone asks for a person), sent even when
//      client messages wait for a person's check (kind HOLDING), at most once per role within Rules
//      holdingReplyGapMinutes;
//   2. one PERSON_REQUEST decision (event asks_for_person, Rules → Who handles each event, "The manager" by
//      default) with a WhatsApp and email alert to the chosen manager (outbox kind PERSON_ALERT), in this
//      order: the manager set for the project's service (Admin → Project Managers → Per service), the
//      project's own manager, the AI's project manager, Rules → Alert contacts → Default project manager,
//      an admin. One open request per role: a second "call me" while the first is open is not alerted again.
//   3. when the message is only the request, nothing else happens; when it also approves, asks for a
//      change or the like, the AI still handles that part (without a second holding reply).
// The manager can take over the project from its page and hand it back (AiPmProjectPage).
//
//   asksForPerson(text, { role })                       → true | false (pure)
//   routePersonRequest({ prisma, aiProject, project, rules, findMapped }) → { user, source, serviceId }
//   personReply({ role, project, rules, brain, language }) → composed (fixed text)
//   personRequestEscalation({ projectTitle, message, routed }) → decision spec
//   createPersonRequests(deps) → { handle(ctx, message, tag) → null | { row, routed, stop, replied } }

import { ESCALATION_STATUS, OUTBOX_KIND, SENDER_ROLE, TAG_TYPE } from "./constants.js";
import { ALERT_USER_SELECT, PM_SOURCE_LABELS, resolvePmPerson } from "./contacts.js";
import { createAiPmTexts, hasOverride } from "./brain/messages.js";
import { safeQuote } from "./escalations.js";
import { hoursText } from "./client-replies.js";
import { EVENT, PERSON_REQUEST_TYPE } from "./event-handling.js";
import { findMappedManagerId } from "../projects/pm-per-service.js";

export const PERSON_SOURCE = Object.freeze({ SERVICE_MANAGER: "service_manager" });
const SOURCE_WORDS = Object.freeze({ service_manager: "the manager set for the project's service", ...PM_SOURCE_LABELS });

// ------------------------------------------------------------------ detection

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// "I'll talk to my team", "let me speak to the manager": the writer will do it, nobody is asked for.
const NOT_ME = String.raw`(?<!\b(?:i'?ll|i will|we'?ll|we will|let me|let us|i am going to|i'?m going to|gonna|will)\s+)`;
const WHO = String.raw`(?:(?:a|an|some|any|your|the)\s+)?(?:real\s+|actual\s+|live\s+)?(?:person|human(?:\s+being)?|someone|somebody|anyone|manager|project\s+manager|pm|support|executive|representative|agent|admin|supervisor|senior|catalance(?:\s+team)?|(?:your|the|catalance|support)\s+team)`;

// Asking for a person, from the client or the expert (never "talk to the expert" or "the client").
const ASK_RES = [
  new RegExp(String.raw`${NOT_ME}\b(?:talk|speak|chat|connect)\s+(?:to|with)\s+${WHO}\b`, "i"),
  /\bconnect me\b(?!\s+(?:to|with)\s+(?:the\s+|my\s+)?(?:expert|client|developer|designer|freelancer))/i,
  /\b(?:i|we)\s+(?:want|need|would like|wanna)\s+(?:to\s+(?:talk|speak)\s+(?:to|with)\s+)?(?:a\s+|an\s+|some\s+)?(?:real\s+|actual\s+)?(?:person|human|manager|project manager)\b/i,
  /\b(?:human|person|manager)\s+(?:please|pls|plz)\b/i,
  /\b(?:please|pls|plz|kindly)\s+escalate\b|\bescalate\s+(?:this|it|the issue|my issue)\b/i,
  /\b(?:call|contact|reach|get)\b[^.?!]{0,30}\b(?:your|the)\s+(?:manager|senior|supervisor|boss)\b/i,
  /\b(?:can|could|would|will)\s+(?:someone|somebody|anyone|a person|a manager|the manager|your manager|the team|your team|catalance)\s+(?:please\s+)?(?:call|contact|reach|ring|phone)\b/i,
  /\b(?:someone|somebody|a person|a manager|the manager)\s+(?:please\s+)?(?:call|contact)\s+me\b/i,
  // Hinglish
  /\b(?:manager|insaan|insan|kisi|koi|human|aadmi|admi|banda|bande|person|support|catalance)\s+(?:se|sey|say)\s+(?:baat|bat|baath)\b/i,
  /\b(?:manager|insaan|insan|kisi)\s+ko\s+(?:bulao|bulaiye|bhejo|bhejiye)\b/i,
  // Hindi
  /इंसान से बात|किसी से बात|मैनेजर से बात|किसी इंसान|असली इंसान|मैनेजर को बुला/,
];

// Not a bot: counts unless it is a question about who is writing ("are you a real person?").
const PERSON_NOT_BOT_RES = [
  /\b(?:real|actual|live)\s+(?:person|human)\b/i,
  /\b(?:don'?t|do not|dont)\s+want\s+(?:to\s+(?:talk|chat|speak)\s+(?:to|with)\s+)?(?:a\s+|the\s+|this\s+|an\s+)?(?:bot|robot|ai|machine)\b/i,
  /\bno\s+(?:more\s+)?(?:bot|robot|ai)\b/i,
  /\bkisi\s+(?:insaan|insan|aadmi|person|human)\b|\b(?:asli|real)\s+(?:insaan|insan|aadmi)\b/i,
  /\bbot\s+(?:se\s+)?(?:nahi|nhi|nahin)\b/i,
];
const IDENTITY_QUESTION_RE = /\b(?:are you|r u|is this|kya (?:aap|tum|ye|yeh))\b/i;

// Only from the client: "call me" and the like (an expert writing "call me" usually means the client).
const CLIENT_CALL_RES = [
  /^\s*(?:please\s+|pls\s+|plz\s+|kindly\s+)?call\s+me(?:\s+(?:please|pls|plz|now|asap|back|today|urgently|once|sometime|when you can|when free))?[\s.!?]*$/i,
  /\b(?:please|pls|plz|kindly|can you|could you|can u|can someone|could someone)\s+(?:give me a\s+)?call\s+(?:me|back)\b/i,
  /\bgive me a (?:call|ring)\b/i,
  /\b(?:contact|call)\s+me\s+(?:asap|urgently|today|now|please)\b/i,
  /\b(?:mujhe|muje|mjhe|mereko|mujhko)\s+(?:call|phone|fone)\b/i,
  /\b(?:call|phone|fone)\s+(?:karo|kar do|krdo|kardo|kijiye|kariye|karein|kare|karna|karwao|karwa do)\b/i,
  /\bbaat\s+(?:karni hai|karna hai|karwao|karwa do|karwaiye|karao|kara do|karaiye)\b/i,
  /कॉल करो|कॉल कीजिए|कॉल करें|फ़ोन करो|फोन करो|फ़ोन कीजिए|फोन कीजिए|बात करनी है|बात करवाइए|बात कराइए/,
];

// "No need to call me", "call mat karo": not a request.
const NEGATIVE_RES = [
  /\b(?:no need to|don'?t|do not|dont|never|not)\s+(?:call|phone|contact)\b/i,
  /\b(?:call|phone|fone)\s+(?:mat|na|nahi|nhi|nahin)\b|\b(?:mat|na)\s+(?:call|phone|fone)\b/i,
  /\b(?:call|phone)\s+ki\s+(?:zarurat|jarurat|zaroorat|zarurat)\s+(?:nahi|nhi|nahin)\b/i,
  /कॉल मत|फोन मत|फ़ोन मत|कॉल की ज़रूरत नहीं/,
];

/** True when the message asks for a Catalance person. `role`: CLIENT (default) or FREELANCER. */
export const asksForPerson = (text, { role = SENDER_ROLE.CLIENT } = {}) => {
  const value = clean(text);
  if (!value || value.length > 1500) return false;
  if (NEGATIVE_RES.some((re) => re.test(value))) return false;
  if (ASK_RES.some((re) => re.test(value))) return true;
  if (!IDENTITY_QUESTION_RE.test(value) && PERSON_NOT_BOT_RES.some((re) => re.test(value))) return true;
  return role === SENDER_ROLE.CLIENT && CLIENT_CALL_RES.some((re) => re.test(value));
};

// ------------------------------------------------------------------ routing (decision 4)

const isActive = (user) => !user?.status || String(user.status).toUpperCase() === "ACTIVE";

const findUser = async (prisma, id) => {
  if (!id || typeof prisma?.user?.findUnique !== "function") return null;
  try {
    return await prisma.user.findUnique({ where: { id }, select: ALERT_USER_SELECT });
  } catch {
    return null;
  }
};

/**
 * Who gets a request for a person → { user, source, serviceId }. The manager set for the project's
 * service first, then contacts.js: the project's manager, the AI's PM, the Rules default PM, an admin.
 * Never throws; `user` is null only when there is nobody at all.
 */
export const routePersonRequest = async ({ prisma, aiProject, project = null, rules = null, findMapped = findMappedManagerId } = {}) => {
  try {
    const mapped =
      typeof findMapped === "function"
        ? await findMapped(prisma, {
            serviceId: project?.serviceId || null,
            serviceKey: project?.serviceKey || aiProject?.serviceKey || null,
            serviceType: project?.serviceType || null,
          })
        : null;
    if (mapped?.managerId) {
      const user = await findUser(prisma, mapped.managerId);
      if (user && isActive(user)) return { user, source: PERSON_SOURCE.SERVICE_MANAGER, serviceId: mapped.serviceId || null };
    }
  } catch {
    // no service map readable: the usual order
  }
  const resolved = await resolvePmPerson({ prisma, aiProject, rules });
  return { user: resolved?.user || null, source: resolved?.source || null, serviceId: null };
};

// ------------------------------------------------------------------ the fixed reply

const LOCAL = {
  "person.client": {
    hinglish: "Zaroor. Maine Catalance project manager ko bata diya hai, wo jaldi aapse yahan ya call par baat karenge ({hours}).",
    hi: "ज़रूर। मैंने Catalance प्रोजेक्ट मैनेजर को बता दिया है, वे जल्द आपसे यहाँ या कॉल पर बात करेंगे ({hours})।",
  },
  "person.expert": {
    hinglish: "Zaroor. Maine Catalance project manager ko bata diya hai, wo jaldi aapse baat karenge ({hours}).",
    hi: "ज़रूर। मैंने Catalance प्रोजेक्ट मैनेजर को बता दिया है, वे जल्द आपसे बात करेंगे ({hours})।",
  },
};

const fill = (text, vars) => String(text).replace(/\{([a-z]+)\}/gi, (match, name) => (vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : match));
const normalizeLanguage = (value) => (["hi", "hinglish"].includes(value) ? value : "en");

/** The fixed reply to a request for a person → composed { subject, body, language, polished, trace }. */
export const personReply = ({ role = SENDER_ROLE.CLIENT, project = null, rules = {}, brain = null, language = "en" } = {}) => {
  const lang = normalizeLanguage(language);
  const overrides = brain && typeof brain === "object" && !Array.isArray(brain) ? brain.messages : null;
  const t = createAiPmTexts(overrides);
  const key = role === SENDER_ROLE.FREELANCER ? "person.expert" : "person.client";
  const vars = { hours: hoursText(rules, lang) };
  const own = hasOverride(overrides, key);
  const body = lang === "en" || own || !LOCAL[key]?.[lang] ? t(key, vars) : fill(LOCAL[key][lang], vars);
  const title = clean(project?.title) || "your project";
  return {
    subject: t("subject.person", { title }),
    body,
    language: lang,
    polished: false,
    trace: { template: body, overrides: own ? [key] : [], style: false, polish: "template", polishRejected: null, knowledge: [] },
  };
};

// ------------------------------------------------------------------ the decision

const roleWord = (role) => (role === SENDER_ROLE.FREELANCER ? "The expert" : "The client");

export const personRequestEscalation = ({ projectTitle, message, routed = null }) => {
  const role = message?.senderRole === SENDER_ROLE.FREELANCER ? SENDER_ROLE.FREELANCER : SENDER_ROLE.CLIENT;
  const name = clean(routed?.user?.fullName);
  const to = routed?.user ? `${name || "The manager"} got this as ${SOURCE_WORDS[routed.source] || "the project's manager"}.` : "";
  return {
    type: PERSON_REQUEST_TYPE,
    eventKey: EVENT.ASKS_FOR_PERSON,
    dedupeKey: `person:${role}:${message?.id}`,
    title: `${roleWord(role)} asks to talk to a person on ${projectTitle || "a project"}`,
    whatHappened: `${roleWord(role)} wrote: "${safeQuote(message?.content)}"`,
    triedSoFar: `Sent the fixed reply that a Catalance project manager will get in touch. ${to}`.trim(),
    decisionNeeded: "Please get in touch today: reply in the project chat or call. You can take over the project from its page and hand it back to the AI when you are done.",
    sourceMessageId: message?.id || null,
    promisedPerson: true,
    alertUserId: routed?.user?.id || null,
  };
};

// ------------------------------------------------------------------ the engine's step

const MESSAGE_ONLY_TAGS = new Set([TAG_TYPE.OTHER, TAG_TYPE.QUESTION, TAG_TYPE.STATUS_REPLY]);

/**
 * deps (from engine.js): prisma, raiseEscalation, sendMessage, logChange, languageFor, logger,
 * findMapped (tests), stamp.
 */
export const createPersonRequests = ({ prisma, raiseEscalation, sendMessage, logChange = () => {}, languageFor = () => "en", logger = console, findMapped = findMappedManagerId }) => {
  const openRequestOf = async (ctx, role) => {
    try {
      const rows = await prisma.aiPmEscalation.findMany({ where: { aiProjectId: ctx.aiProject.id, type: PERSON_REQUEST_TYPE, status: ESCALATION_STATUS.OPEN } });
      return (rows || []).find((row) => String(row.dedupeKey || "").startsWith(`person:${role}:`)) || null;
    } catch {
      return null;
    }
  };

  const reply = async (ctx, message, role) => {
    if (ctx.silent) return { skipped: "takeover" }; // a person runs the project now: they answer
    const last = ctx.settings.personReplyAt?.[role];
    const gap = (Number(ctx.rules?.holdingReplyGapMinutes) || 60) * 60 * 1000;
    if (last && ctx.now - new Date(last) < gap) return { skipped: "replied_recently" };
    const toUserId = role === SENDER_ROLE.FREELANCER ? ctx.freelancer?.id || message.senderId || null : ctx.client?.id || message.senderId || null;
    const composed = personReply({ role, project: ctx.project, rules: ctx.rules, brain: ctx.brain, language: languageFor(ctx, role) });
    const result = await sendMessage(ctx, { kind: OUTBOX_KIND.HOLDING, toRole: role, toUserId, composed, dedupeKey: `person-reply:${message.id}` });
    if (result && !result.skipped) ctx.settings.personReplyAt = { ...(ctx.settings.personReplyAt || {}), [role]: ctx.now.toISOString() };
    return result || {};
  };

  /** null when the message does not ask for a person; else what was done. Never throws for the reply. */
  const handle = async (ctx, message, tag = null) => {
    const role = message?.senderRole;
    if (role !== SENDER_ROLE.CLIENT && role !== SENDER_ROLE.FREELANCER) return null;
    if (!asksForPerson(message.content, { role })) return null;
    const routed = await routePersonRequest({ prisma, aiProject: ctx.aiProject, project: ctx.project, rules: ctx.rules, findMapped });
    const open = await openRequestOf(ctx, role);
    let row = null;
    if (open) {
      logChange(ctx, { entity: "message", id: message.id, note: "asked for a person again while the first request is open: no second alert", escalationId: open.id });
    } else {
      row = await raiseEscalation(ctx, personRequestEscalation({ projectTitle: ctx.project?.title, message, routed }));
    }
    let replied = null;
    try {
      replied = await reply(ctx, message, role);
    } catch (error) {
      logger.warn?.("[AI PM] could not send the reply to a request for a person:", error?.message || error);
    }
    // The person already heard "a manager will get in touch": no second holding reply for this message.
    ctx.heldMessages = ctx.heldMessages || new Set();
    ctx.heldMessages.add(message.id);
    const lowConfidence = tag?.confidence !== null && tag?.confidence !== undefined && tag.confidence < (ctx.rules?.confidence ?? 0.5);
    const stop = !tag || MESSAGE_ONLY_TAGS.has(tag.type) || lowConfidence;
    return { row, routed: { userId: routed.user?.id || null, source: routed.source, serviceId: routed.serviceId }, stop, replied };
  };

  return { handle };
};
