// What admins train the AI project manager with (Admin → AI PM Control). Stored as JSON in
// ai_pm_brain_versions.content:
//
//   {
//     instructions: "",                         how the AI PM writes and behaves (tone, style, habits)
//     faqs:     [{ id, question, answer }],     answers to questions clients and experts ask it
//     notes:    [{ id, title, text }],          longer knowledge: process, policies, how Catalance works
//     services: { [serviceKey]: "" },           extra guidance for one kind of project (website, SEO...)
//     messages: { [key]: "" },                  the admin's wording of the fixed messages (catalog in messages.js)
//     settings: { ... },                        rules and timings, only what differs from the defaults (settings.js)
//     messageLocks: { [key]: true|false },      round 5: Lock per message, only what differs from the default (optional)
//   }
//
// Training never changes the locked rules (code only): the AI never approves a phase or releases a
// payment. It changes the expert or adds paid extra work only after the client says yes, and only when the
// team switched that on (round 5). It never changes scope, price or a deadline by itself, and never promises them.

import crypto from "crypto";
import { checkOutgoing } from "../guard.js";
import { validateMessageLocks, validateMessages } from "./messages.js";
import { validateAiPmSettings } from "./settings.js";

export const LIMITS = Object.freeze({
  instructions: 8000,
  faqs: 300,
  question: 500,
  answer: 3000,
  notes: 50,
  noteTitle: 120,
  noteText: 20000,
  serviceNotes: 3000,
  serviceNotesCount: 100,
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

export const emptyContent = () => ({ instructions: "", faqs: [], notes: [], services: {}, messages: {}, settings: {} });

const isMap = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** → { ok, value, errors }. `value` is always usable (limits applied), even when errors are listed. */
export const validateContent = (input) => {
  const source = isMap(input) ? input : {};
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

  const services = {};
  const rawServices = isMap(source.services) ? source.services : {};
  for (const [id, value] of Object.entries(rawServices)) {
    const text = clean(value);
    if (!text) continue;
    if (!SERVICE_ID_RE.test(id)) {
      errors.push(`Service notes: "${clamp(id, 40)}" is not a service id.`);
      continue;
    }
    if (Object.keys(services).length >= LIMITS.serviceNotesCount) {
      errors.push(`Service notes can be kept for at most ${LIMITS.serviceNotesCount} services.`);
      break;
    }
    if (text.length > LIMITS.serviceNotes) errors.push(`Service notes for ${id}: longer than ${LIMITS.serviceNotes} characters.`);
    services[id] = text.slice(0, LIMITS.serviceNotes);
  }

  const messages = validateMessages(source.messages);
  errors.push(...messages.errors);
  const settings = validateAiPmSettings(source.settings);
  errors.push(...settings.errors);
  // Round 5 (P1): Lock per message (Messages tab). Kept only when some lock differs from the default.
  const locks = validateMessageLocks(source.messageLocks).value;

  return {
    ok: errors.length === 0,
    value: { instructions, faqs, notes, services, messages: messages.value, settings: settings.stored, ...(Object.keys(locks).length ? { messageLocks: locks } : {}) },
    errors,
  };
};

export const contentStats = (content) => {
  const value = content || emptyContent();
  return {
    instructionsChars: String(value.instructions || "").length,
    faqs: (value.faqs || []).length,
    notes: (value.notes || []).length,
    services: Object.keys(value.services || {}).length,
    messages: Object.keys(value.messages || {}).length,
    settings: Object.keys(value.settings || {}).length,
  };
};

export const isEmptyContent = (content) => Object.values(contentStats(content)).every((count) => !count);

export const sameText = (a, b) => clean(a).toLowerCase() === clean(b).toLowerCase();

/**
 * Knowledge the AI PM will not use as written: an FAQ answer or note that talks about money, prices,
 * payment details, passwords or changing the expert. The AI PM never says those to clients or experts
 * (guard.js), so such an entry is skipped when answering. → [{ type, id, title, message }]
 */
export const contentWarnings = (content) => {
  const value = content || emptyContent();
  const warnings = [];
  const blocked = (text) => Boolean(String(text || '').trim()) && !checkOutgoing(String(text), { role: 'CLIENT' }).ok;
  for (const faq of value.faqs || []) {
    if (blocked(faq.answer)) {
      warnings.push({ type: 'faq', id: faq.id, title: clamp(faq.question, 80), message: 'This answer talks about money, payment or login details, so the AI project manager will not use it. Questions like this go to the Catalance team.' });
    }
  }
  for (const note of value.notes || []) {
    if (blocked(note.text)) {
      warnings.push({ type: 'note', id: note.id, title: clamp(note.title, 80), message: 'This note talks about money, payment or login details. The AI project manager skips those parts and never repeats them.' });
    }
  }
  for (const [serviceKey, text] of Object.entries(value.services || {})) {
    if (blocked(text)) warnings.push({ type: 'service', id: serviceKey, title: serviceKey, message: 'These notes talk about money, payment or login details; the AI project manager will not repeat that.' });
  }
  if (blocked(value.instructions)) {
    warnings.push({ type: 'instructions', id: 'instructions', title: 'Style', message: 'The style mentions money, payment or login details. The AI project manager never talks about those, whatever the style says.' });
  }
  return warnings;
};
