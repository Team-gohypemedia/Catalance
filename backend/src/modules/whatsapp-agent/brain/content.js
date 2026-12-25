// What admins teach the WhatsApp bot (Admin → WhatsApp bot training):
//
//   { instructions: string,                       how the bot talks and behaves, in plain words
//     faqs:  [{ id, question, answer }],          facts customers ask about
//     notes: [{ id, title, text }] }              longer knowledge: policies, service details…
//
// validateContent never throws: it trims, drops empty rows, gives every row a stable id and lists
// what is wrong in plain words. applyTeachOperations applies the edits the AI helper proposes
// (teach.js) so a request only ever changes what it names.

import crypto from "crypto";

export const LIMITS = Object.freeze({
  instructions: 8000,
  faqs: 300,
  question: 500,
  answer: 3000,
  notes: 50,
  noteTitle: 120,
  noteText: 30000,
});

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

export const emptyContent = () => ({ instructions: "", faqs: [], notes: [] });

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

  return { ok: errors.length === 0, value: { instructions, faqs, notes }, errors };
};

export const contentStats = (content) => {
  const value = content || emptyContent();
  return {
    instructionsChars: String(value.instructions || "").length,
    faqs: (value.faqs || []).length,
    notes: (value.notes || []).length,
  };
};

export const isEmptyContent = (content) => {
  const stats = contentStats(content);
  return !stats.instructionsChars && !stats.faqs && !stats.notes;
};

const sameText = (a, b) => clean(a).toLowerCase() === clean(b).toLowerCase();

/**
 * Applies the AI helper's edits. Unknown ids are ignored; an added FAQ whose question already
 * exists updates that FAQ instead of adding a duplicate. → { content, changes: [plain sentences] }
 */
export const applyTeachOperations = (content, operations = {}) => {
  const next = cloneContent(content);
  next.faqs = Array.isArray(next.faqs) ? next.faqs : [];
  next.notes = Array.isArray(next.notes) ? next.notes : [];
  const ops = operations && typeof operations === "object" ? operations : {};
  const list = (value) => (Array.isArray(value) ? value : []);
  const changes = [];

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

  return { content: next, changes };
};
