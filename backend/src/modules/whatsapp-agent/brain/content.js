// What admins set for the WhatsApp bot (Admin → WhatsApp Bot Control):
//
//   { instructions: string,                       how the bot talks and behaves, in plain words
//     faqs:  [{ id, question, answer }],          facts customers ask about
//     notes: [{ id, title, text }],               longer knowledge: policies, service details…
//     messages: { key: text },                    fixed messages and buttons they changed (messages.js)
//     messageDates?: { key: ISO time },           round 8 (B3): when each of those texts last changed
//                                                 (message-dates.js; kept only when there is one)
//     settings: { section: value },               behaviour they changed (settings.js)
//     interview: { guide: string,                  how the AI asks the project questions (interview.js)
//                  services: { serviceId: text } } notes on asking about one service
//     tests: [{ id, name, serviceId, persona,      saved test chats for the preview (test-chats.js):
//               steps: [{ type, text?, button? }],  scripted client messages and taps, then the
//               reply?, businessName?,             runner answers on its own up to the proposal
//               budget?, language? }]
//
// validateContent never throws: it trims, drops empty rows, gives every row a stable id and lists
// what is wrong in plain words. applyTeachOperations applies the edits the AI helper proposes
// (teach.js) so a request only ever changes what it names.

import crypto from "crypto";
import { getMessageEntry, validateMessages } from "./messages.js";
import { validateMessageDates } from "./message-dates.js"; // round 8 (B3)
import { SETTING_SECTIONS, changedSections, resolveBotSettings, validateBotSettings } from "./settings.js";

// Settings the AI helper ("Tell the bot what to change") never touches: only an admin changes them.
const HAND_ONLY_SETTINGS = new Set(["rollout", "engine", "ai"]);

export const LIMITS = Object.freeze({
  instructions: 8000,
  faqs: 300,
  question: 500,
  answer: 3000,
  notes: 50,
  noteTitle: 120,
  noteText: 30000,
  interviewGuide: 6000,
  serviceNotes: 3000,
  serviceNotesCount: 100,
  tests: 50,
  testName: 80,
  testSteps: 12,
  testText: 500,
  testReply: 300,
});

const SERVICE_ID_RE = /^[a-z0-9_-]{1,80}$/i;

const ID_RE = /^[a-z0-9_-]{1,40}$/i;

export const newId = (prefix) => `${prefix}_${crypto.randomBytes(5).toString("hex")}`;

export const clean = (value) =>
  String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();

export const clamp = (value, max) => {
  const text = String(value ?? "");
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

export const emptyContent = () => ({ instructions: "", faqs: [], notes: [], messages: {}, settings: {}, interview: { guide: "", services: {} }, tests: [] });

const cloneContent = (content) => JSON.parse(JSON.stringify(content || emptyContent()));

/** → { ok, value, errors }. `value` is always usable (limits applied), even when errors are listed. */
export const validateContent = (input) => {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const errors = [];

  let instructions = clean(source.instructions);
  if (instructions.length > LIMITS.instructions) {
    errors.push(`The instructions are ${instructions.length} characters long; the limit is ${LIMITS.instructions}.`);
    instructions = instructions.slice(0, LIMITS.instructions);
  }

  const seen = new Set();
  const idFor = (raw, prefix) => {
    const id = String(raw ?? "");
    const value = ID_RE.test(id) && !seen.has(id) ? id : newId(prefix);
    seen.add(value);
    return value;
  };

  const rawFaqs = Array.isArray(source.faqs) ? source.faqs : [];
  if (rawFaqs.length > LIMITS.faqs) errors.push(`There are ${rawFaqs.length} FAQs; the limit is ${LIMITS.faqs}.`);
  const faqs = [];
  rawFaqs.slice(0, LIMITS.faqs).forEach((entry, index) => {
    const question = clean(entry?.question);
    const answer = clean(entry?.answer);
    if (!question && !answer) return; // an empty row the admin added and left
    const label = `FAQ ${index + 1}`;
    if (!question) errors.push(`${label}: the question is empty.`);
    if (!answer) errors.push(`${label}: the answer is empty.`);
    if (question.length > LIMITS.question) errors.push(`${label}: the question is longer than ${LIMITS.question} characters.`);
    if (answer.length > LIMITS.answer) errors.push(`${label}: the answer is longer than ${LIMITS.answer} characters.`);
    faqs.push({ id: idFor(entry?.id, "faq"), question: question.slice(0, LIMITS.question), answer: answer.slice(0, LIMITS.answer) });
  });

  const rawNotes = Array.isArray(source.notes) ? source.notes : [];
  if (rawNotes.length > LIMITS.notes) errors.push(`There are ${rawNotes.length} notes; the limit is ${LIMITS.notes}.`);
  const notes = [];
  rawNotes.slice(0, LIMITS.notes).forEach((entry, index) => {
    const title = clean(entry?.title);
    const text = clean(entry?.text);
    if (!title && !text) return;
    const label = `Note ${index + 1}${title ? ` ("${clamp(title, 40)}")` : ""}`;
    if (!title) errors.push(`${label}: the title is empty.`);
    if (!text) errors.push(`${label}: the text is empty.`);
    if (title.length > LIMITS.noteTitle) errors.push(`${label}: the title is longer than ${LIMITS.noteTitle} characters.`);
    if (text.length > LIMITS.noteText) errors.push(`${label}: the text is longer than ${LIMITS.noteText} characters.`);
    notes.push({ id: idFor(entry?.id, "note"), title: title.slice(0, LIMITS.noteTitle), text: text.slice(0, LIMITS.noteText) });
  });

  const messages = validateMessages(source.messages);
  errors.push(...messages.errors);
  const settings = validateBotSettings(source.settings);
  errors.push(...settings.errors);
  const interview = validateInterview(source.interview);
  errors.push(...interview.errors);
  const tests = validateTests(source.tests);
  errors.push(...tests.errors);
  // round 8 (B3, 3.7): when each text last changed (flags Hinglish / Hindi texts older than their English text).
  const messageDates = validateMessageDates(source.messageDates);

  return {
    ok: errors.length === 0,
    value: {
      instructions,
      faqs,
      notes,
      messages: messages.value,
      settings: settings.stored,
      interview: interview.value,
      tests: tests.value,
      ...(Object.keys(messageDates).length ? { messageDates } : {}),
    },
    errors,
  };
};

// round 8 (B1): client_live (a client with a project in progress) and expert_live (an expert hired on one), see preview.js.
export const TEST_PERSONAS = Object.freeze(["client", "new", "client_live", "expert_live"]);
// A test chat's optional language (the chat must stay in it): English, Hinglish, Hindi.
export const TEST_LANGUAGES = Object.freeze(["en", "hinglish", "hi"]);
// round 8 (lead): the extra checks a test can ask for (test-chats.js EXPECT_CHECKS), senior's 2 Jan list 3.10.
export const TEST_EXPECT_IDS = Object.freeze(["price_kept", "smaller_or_human", "budget_split", "within_budget", "abroad_answer"]);
export const TEST_STEP_TYPES = Object.freeze(["text", "tap"]);

/**
 * Saved test chats (Bot Control → preview → Saved tests). A step is { type: "text", text } (the
 * client types it) or { type: "tap", button: "first" | "<button id>" } (the first button or list
 * row of the bot's last message, or that button). → { value, errors }; value keeps what is usable.
 */
export const validateTests = (input) => {
  const errors = [];
  const raw = Array.isArray(input) ? input : [];
  if (raw.length > LIMITS.tests) errors.push(`There are ${raw.length} test chats; the limit is ${LIMITS.tests}.`);
  const seen = new Set();
  const value = [];
  raw.slice(0, LIMITS.tests).forEach((entry, index) => {
    if (!entry || typeof entry !== "object") return;
    const name = clean(entry.name).replace(/\s*\n\s*/g, " ");
    const serviceId = String(entry.serviceId ?? "").trim();
    const steps = [];
    (Array.isArray(entry.steps) ? entry.steps : []).forEach((step) => {
      if (!step || typeof step !== "object") return;
      if (step.type === "tap") {
        const button = String(step.button ?? "first").trim() || "first";
        steps.push({ type: "tap", button: button.slice(0, 256) });
        return;
      }
      const text = clean(step.text);
      if (text) steps.push({ type: "text", text: text.slice(0, LIMITS.testText) });
    });
    if (!name && !serviceId && !steps.length) return; // an empty test the admin added and left
    const label = `Test chat ${index + 1}${name ? ` ("${clamp(name, 40)}")` : ""}`;
    if (!name) errors.push(`${label}: give it a name.`);
    if (!SERVICE_ID_RE.test(serviceId)) errors.push(`${label}: choose its service.`);
    if (!steps.length) errors.push(`${label}: add at least one step (the client's first message).`);
    if (steps.length > LIMITS.testSteps) errors.push(`${label}: at most ${LIMITS.testSteps} steps.`);
    if (name.length > LIMITS.testName) errors.push(`${label}: the name is longer than ${LIMITS.testName} characters.`);
    const reply = clean(entry.reply).slice(0, LIMITS.testReply);
    const businessName = clean(entry.businessName).replace(/\s*\n\s*/g, " ").slice(0, 80);
    // Optional: the client's budget in rupees (the runner says it in the first message; checked by
    // "Never recommends above the client's budget") and the chat's language (checked by "One language
    // in the whole chat"; without it, the first message's language).
    const budgetText = String(entry.budget ?? "").replace(/[₹,\s]/g, "");
    const budget = budgetText ? Number(budgetText) : null;
    const budgetOk = budget === null || (Number.isFinite(budget) && budget > 0 && budget <= 100000000);
    if (!budgetOk) errors.push(`${label}: the budget must be an amount in rupees, or empty.`);
    const language = TEST_LANGUAGES.includes(entry.language) ? entry.language : null;
    // round 8 (lead): what the client types once the price card shows (instead of tapping Accept), and
    // the extra checks of the launch tests.
    const afterPrice = clean(entry.afterPrice).replace(/\s*\n\s*/g, " ").slice(0, LIMITS.testReply);
    const expect = Array.isArray(entry.expect) ? [...new Set(entry.expect.filter((key) => TEST_EXPECT_IDS.includes(key)))] : [];
    const id = ID_RE.test(String(entry.id ?? "")) && !seen.has(String(entry.id)) ? String(entry.id) : newId("test");
    seen.add(id);
    value.push({
      id,
      name: name.slice(0, LIMITS.testName),
      serviceId: SERVICE_ID_RE.test(serviceId) ? serviceId : "",
      persona: TEST_PERSONAS.includes(entry.persona) ? entry.persona : "client",
      steps: steps.slice(0, LIMITS.testSteps),
      ...(reply ? { reply } : {}),
      ...(businessName ? { businessName } : {}),
      ...(budget && budgetOk ? { budget: Math.round(budget) } : {}),
      ...(language ? { language } : {}),
      ...(afterPrice ? { afterPrice } : {}),
      ...(expect.length ? { expect } : {}),
    });
  });
  return { value, errors };
};

/** How the AI asks the project questions: a guide for every service plus notes per service. */
export const validateInterview = (input) => {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const errors = [];
  let guide = clean(source.guide);
  if (guide.length > LIMITS.interviewGuide) {
    errors.push(`How the AI asks questions is ${guide.length} characters long; the limit is ${LIMITS.interviewGuide}.`);
    guide = guide.slice(0, LIMITS.interviewGuide);
  }
  const services = {};
  const raw = source.services && typeof source.services === "object" && !Array.isArray(source.services) ? source.services : {};
  for (const [id, value] of Object.entries(raw)) {
    const text = clean(value);
    if (!text) continue; // notes left empty: nothing to keep
    if (!SERVICE_ID_RE.test(id)) {
      errors.push(`Question notes: "${clamp(id, 40)}" is not a service id.`);
      continue;
    }
    if (Object.keys(services).length >= LIMITS.serviceNotesCount) {
      errors.push(`Question notes can be kept for at most ${LIMITS.serviceNotesCount} services.`);
      break;
    }
    if (text.length > LIMITS.serviceNotes) errors.push(`Question notes for ${id}: longer than ${LIMITS.serviceNotes} characters.`);
    services[id] = text.slice(0, LIMITS.serviceNotes);
  }
  return { value: { guide, services }, errors };
};

export const contentStats = (content) => {
  const value = content || emptyContent();
  return {
    instructionsChars: String(value.instructions || "").length,
    faqs: (value.faqs || []).length,
    notes: (value.notes || []).length,
    messages: Object.keys(value.messages || {}).length,
    settings: Object.keys(value.settings || {}).length,
    interview: (String(value.interview?.guide || "").trim() ? 1 : 0) + Object.keys(value.interview?.services || {}).length,
    tests: Array.isArray(value.tests) ? value.tests.length : 0,
  };
};

export const isEmptyContent = (content) => {
  const stats = contentStats(content);
  return !stats.instructionsChars && !stats.faqs && !stats.notes && !stats.messages && !stats.settings && !stats.interview;
};

const sameText = (a, b) => clean(a).toLowerCase() === clean(b).toLowerCase();

/**
 * Applies the AI helper's edits. Unknown ids are ignored; an added FAQ whose question already
 * exists updates that FAQ instead of adding a duplicate. → { content, changes, skipped } (plain sentences)
 */
export const applyTeachOperations = (content, operations = {}) => {
  const next = cloneContent(content);
  next.faqs = Array.isArray(next.faqs) ? next.faqs : [];
  next.notes = Array.isArray(next.notes) ? next.notes : [];
  const isMap = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
  next.messages = isMap(next.messages) ? next.messages : {};
  next.settings = isMap(next.settings) ? next.settings : {};
  next.interview = isMap(next.interview) ? next.interview : {};
  next.interview.guide = String(next.interview.guide || "");
  next.interview.services = isMap(next.interview.services) ? next.interview.services : {};
  const ops = operations && typeof operations === "object" ? operations : {};
  const list = (value) => (Array.isArray(value) ? value : []);
  const changes = [];
  const skipped = []; // edits that could not be applied, in plain words

  if (typeof ops.instructions === "string" && clean(ops.instructions) && clean(ops.instructions) !== clean(next.instructions)) {
    next.instructions = clean(ops.instructions);
    changes.push("Updated the instructions");
  }

  const removeFaqs = new Set(list(ops.remove_faqs).map(String));
  if (removeFaqs.size) {
    next.faqs = next.faqs.filter((faq) => {
      if (!removeFaqs.has(faq.id)) return true;
      changes.push(`Removed FAQ: "${clamp(faq.question, 80)}"`);
      return false;
    });
  }

  const updateFaq = (faq, question, answer) => {
    const before = `${faq.question}\n${faq.answer}`;
    if (clean(question)) faq.question = clean(question);
    if (clean(answer)) faq.answer = clean(answer);
    if (`${faq.question}\n${faq.answer}` !== before) changes.push(`Changed FAQ: "${clamp(faq.question, 80)}"`);
  };

  for (const entry of list(ops.update_faqs)) {
    const faq = next.faqs.find((item) => item.id === String(entry?.id ?? ""));
    if (faq) updateFaq(faq, entry?.question, entry?.answer);
  }

  for (const entry of list(ops.add_faqs)) {
    const question = clean(entry?.question);
    const answer = clean(entry?.answer);
    if (!question || !answer) continue;
    const existing = next.faqs.find((item) => sameText(item.question, question));
    if (existing) {
      updateFaq(existing, question, answer);
      continue;
    }
    next.faqs.push({ id: newId("faq"), question, answer });
    changes.push(`Added FAQ: "${clamp(question, 80)}"`);
  }

  const removeNotes = new Set(list(ops.remove_notes).map(String));
  if (removeNotes.size) {
    next.notes = next.notes.filter((note) => {
      if (!removeNotes.has(note.id)) return true;
      changes.push(`Removed note: "${clamp(note.title, 80)}"`);
      return false;
    });
  }

  for (const entry of list(ops.add_notes)) {
    const title = clean(entry?.title);
    const text = clean(entry?.text);
    if (!title || !text) continue;
    next.notes.push({ id: newId("note"), title, text });
    changes.push(`Added note: "${clamp(title, 80)}"`);
  }

  // Fixed messages and buttons: only catalog keys; a reset brings the built-in text back.
  for (const key of list(ops.reset_messages).map(String)) {
    const entry = getMessageEntry(key);
    if (!entry || !Object.prototype.hasOwnProperty.call(next.messages, key)) continue;
    delete next.messages[key];
    changes.push(`Back to the built-in text: "${entry.label}"`);
  }
  for (const [key, raw] of Object.entries(isMap(ops.set_messages) ? ops.set_messages : {})) {
    const entry = getMessageEntry(key);
    if (!entry || typeof raw !== "string") continue;
    const text = clean(raw);
    const current = Object.prototype.hasOwnProperty.call(next.messages, key) ? next.messages[key] : entry.text;
    if ((!text && !entry.optional) || text === current) continue;
    if (text === entry.text) delete next.messages[key];
    else next.messages[key] = text;
    changes.push(`Changed message: "${entry.label}"`);
  }

  // Behaviour settings. Who gets the new bot, which flow runs "Start a project" and the AI switch and
  // model are changed by hand only.
  const patch = Object.fromEntries(
    Object.entries(isMap(ops.settings) ? ops.settings : {}).filter(
      ([key]) => !HAND_ONLY_SETTINGS.has(key) && Object.prototype.hasOwnProperty.call(SETTING_SECTIONS, key)
    )
  );
  if (Object.keys(patch).length) {
    const before = resolveBotSettings(next.settings);
    const merged = { ...before };
    for (const [key, value] of Object.entries(patch)) merged[key] = isMap(value) && isMap(before[key]) ? { ...before[key], ...value } : value;
    const checked = validateBotSettings(merged);
    if (checked.errors.length) {
      skipped.push(`Settings not changed: ${checked.errors[0]}`);
    } else {
      for (const key of changedSections(before, checked.value)) changes.push(`Changed setting: ${SETTING_SECTIONS[key]}`);
      next.settings = checked.stored;
    }
  }

  // How the AI asks the project questions. Like the instructions, the guide is the complete new
  // text; an empty one is ignored so a slip never wipes it.
  if (typeof ops.interview_guide === "string" && clean(ops.interview_guide) && clean(ops.interview_guide) !== clean(next.interview.guide)) {
    next.interview.guide = clean(ops.interview_guide);
    changes.push("Updated how the AI asks the project questions");
  }
  for (const [id, raw] of Object.entries(isMap(ops.interview_services) ? ops.interview_services : {})) {
    if (!SERVICE_ID_RE.test(id) || typeof raw !== "string") continue;
    const text = clean(raw);
    const current = String(next.interview.services[id] || "");
    if (text === clean(current)) continue;
    if (text) next.interview.services[id] = text;
    else delete next.interview.services[id];
    changes.push(text ? `${current ? "Changed" : "Added"} question notes for ${id}` : `Removed question notes for ${id}`);
  }

  return { content: next, changes, skipped };
};
