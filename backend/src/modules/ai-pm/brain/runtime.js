// Turns the AI PM training (content.js shape) into what the composer and the verifier use. Pure: no
// database, no LLM, no clock.
//
//   pickKnowledge(content, question, { serviceKey, limit })  FAQs, note parts and service notes that fit a question
//   bestFaqAnswer(content, question)                          an FAQ answer for a near-identical question, or null
//   styleFor(content)                                         the team's style notes for the AI wording step
//   serviceNotesFor(content, serviceKey)                      the team's notes for one kind of project
//
// The AI PM never repeats money, payment or login talk (guard.js): any FAQ answer, note part or service
// note part that fails the safety check is skipped, so it never reaches a prompt or a message.
//
// Content objects are treated as read-only: prepared knowledge is cached per content object.

import { checkOutgoing } from "../guard.js";

export const NOTE_CHUNK_CHARS = 700;
export const STYLE_MAX_CHARS = 2000;
const MAX_LIMIT = 20;
const MAX_CHUNKS_PER_NOTE = 2;

const isMap = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = (value) =>
  String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();

// ------------------------------------------------------------------ words

// Short words that say nothing about the topic: English, Hinglish fillers and Hindi particles.
const STOPWORDS = new Set(
  [
    // English
    "a an the and or but if then so to of in on at by for with from as is are was were be been being am",
    "do does did done doing have has had having i me my mine we us our you your yours he him his she her",
    "it its they them their this that these those what which who whom whose when where why how can could",
    "will would shall should may might must not no yes ok okay please pls plz hi hello hey dear thanks",
    "thank thx also just about into than too very there here any some all get got let much",
    "sir madam maam",
    // Hinglish fillers
    "hai hain ho hoga hogi hoge hota hoti tha thi the kya kyu kyun kaise kab kaha kahan nahi nahin nhi",
    "na haan han ha ji kar karo karna karenge karunga karungi kiya kiye kardo kr krna krdo diya de do",
    "dena dijiye aaj kal abhi baad pehle phir bhi toh to mein mai main mujhe mera meri mere aap aapka",
    "aapki aapke apna tum bhai bhaiya didi yaar accha acha theek thik sahi bahut thoda zyada raha rahi",
    "rahe rha rhi gaya gayi chahiye wala wali wale ke ki ka se par aur lekin matlab bata batao batayein",
    "hu hoon hun ye yeh wo woh koi kuch",
    // Hindi
    "है हैं था थी थे हो का की के को में से और या पर यह वह ये वो क्या कब कैसे क्यों मैं हम आप",
    "तुम तो भी ही नहीं ना जी कर करें करना किया हुआ गया कृपया एक इस उस कोई कुछ",
  ]
    .join(" ")
    .split(/\s+/)
    .filter(Boolean)
);

/** "pages" → "page", "deliveries" → "delivery" (plain English plurals only). */
const stem = (word) => {
  if (!/^[a-z]+$/.test(word) || word.length < 4) return word;
  if (word.endsWith("ies") && word.length > 4) return `${word.slice(0, -3)}y`;
  if (word.endsWith("s") && !/(?:ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
};

/** Meaningful words of a text: letters, marks and digits (Hindi kept), lowercased, without stopwords. */
export const tokenize = (text) => {
  const words = String(text ?? "").normalize("NFC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  const out = [];
  for (const raw of words) {
    if ([...raw].length < 2 || STOPWORDS.has(raw)) continue;
    const word = stem(raw);
    if (!STOPWORDS.has(word)) out.push(word);
  }
  return out;
};

const passesGuard = (text) => {
  const value = String(text ?? "").trim();
  return Boolean(value) && checkOutgoing(value, { role: "CLIENT" }).ok;
};

// ------------------------------------------------------------------ chunks

/** Splits a long piece of text at sentence ends, then at spaces, into parts of at most `max` chars. */
const splitLong = (text, max) => {
  const parts = [];
  let current = "";
  const push = () => {
    if (current) parts.push(current);
    current = "";
  };
  for (const sentence of text.split(/(?<=[.!?।])\s+/)) {
    const pieces = [];
    if (sentence.length <= max) pieces.push(sentence);
    else {
      let rest = sentence;
      while (rest.length > max) {
        const cut = rest.lastIndexOf(" ", max);
        const at = cut > max * 0.5 ? cut : max;
        pieces.push(rest.slice(0, at).trim());
        rest = rest.slice(at).trim();
      }
      if (rest) pieces.push(rest);
    }
    for (const piece of pieces) {
      if (current && current.length + 1 + piece.length > max) push();
      current = current ? `${current} ${piece}` : piece;
    }
  }
  push();
  return parts;
};

/**
 * Parts of a note of at most `max` chars. Paragraphs (or sentences of a long paragraph) that fail the
 * safety check are dropped; the remaining neighbours are joined back while they fit.
 */
export const chunkText = (text, max = NOTE_CHUNK_CHARS) => {
  const pieces = [];
  for (const paragraph of clean(text).split(/\n\s*\n+/)) {
    const value = paragraph.trim();
    if (!value) continue;
    for (const piece of value.length <= max ? [value] : splitLong(value, max)) pieces.push(piece);
  }
  const chunks = [];
  let joinable = false;
  for (const piece of pieces) {
    if (!passesGuard(piece)) {
      joinable = false; // a dropped part is a boundary: text on both sides is not glued together
      continue;
    }
    const last = chunks.length - 1;
    if (joinable && chunks[last].length + 2 + piece.length <= max) chunks[last] = `${chunks[last]}\n\n${piece}`;
    else chunks.push(piece);
    joinable = true;
  }
  return chunks;
};

// ------------------------------------------------------------------ service notes

const keyParts = (key) =>
  String(key ?? "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/**
 * The team's notes for a kind of project → { key, text } | null. Exact SOP serviceKey first; otherwise a
 * loose match ("social_media" ↔ "social-media" ↔ "Social media management", "paid_ads" ↔ "ads").
 */
export const findServiceNotes = (content, serviceKey) => {
  const services = isMap(content?.services) ? content.services : {};
  const wanted = String(serviceKey ?? "").trim();
  if (!wanted) return null;
  const own = (key) => Object.prototype.hasOwnProperty.call(services, key) && typeof services[key] === "string" && services[key].trim();
  if (own(wanted)) return { key: wanted, text: clean(services[wanted]) };
  const want = keyParts(wanted);
  if (!want.length) return null;
  const sameWord = (a, b) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)));
  let best = null;
  for (const key of Object.keys(services)) {
    if (!own(key)) continue;
    const parts = keyParts(key);
    if (!parts.length) continue;
    let score = 0;
    if (parts.join("_") === want.join("_")) score = 100;
    else {
      const shared = parts.filter((part) => want.some((word) => sameWord(part, word))).length;
      // Every word of one side is in the other: "seo" ↔ "local_seo", "social" ↔ "social_media".
      if (shared && (shared === parts.length || shared === want.length)) score = shared;
    }
    if (score > 0 && (!best || score > best.score)) best = { key, score };
  }
  return best ? { key: best.key, text: clean(services[best.key]) } : null;
};

/** The team's notes for one kind of project (SOP serviceKey), or "". */
export const serviceNotesFor = (content, serviceKey) => findServiceNotes(content, serviceKey)?.text || "";

// ------------------------------------------------------------------ knowledge

const prepared = new WeakMap();

/** FAQs and note parts, safety-checked and split into words once per content object. */
const preparedEntries = (content) => {
  const faqs = Array.isArray(content?.faqs) ? content.faqs : [];
  const notes = Array.isArray(content?.notes) ? content.notes : [];
  const cached = prepared.get(content);
  if (cached && cached.faqs === faqs && cached.notes === notes) return cached.entries;
  const entries = [];
  faqs.forEach((faq, index) => {
    const question = clean(faq?.question);
    const answer = clean(faq?.answer);
    if (!question || !answer || !passesGuard(answer)) return;
    entries.push({ type: "faq", id: String(faq?.id ?? `faq_${index + 1}`), title: question, text: answer, head: new Set(tokenize(question)), body: new Set(tokenize(answer)) });
  });
  notes.forEach((note, index) => {
    const rawTitle = clean(note?.title);
    // A title that trips the safety check is not repeated; the note's safe parts are still used.
    const title = rawTitle && passesGuard(rawTitle) ? rawTitle : "";
    const head = new Set(tokenize(title));
    for (const chunk of chunkText(note?.text)) {
      entries.push({ type: "note", id: String(note?.id ?? `note_${index + 1}`), title, text: chunk, head, body: new Set(tokenize(chunk)) });
    }
  });
  if (isMap(content)) prepared.set(content, { faqs, notes, entries });
  return entries;
};

/**
 * Knowledge that fits a question → [{ type: "faq"|"note"|"service", id, title, text }], best first.
 * Keyword overlap (rarer shared words count more; words in an FAQ question or note title count double).
 * The service notes for `serviceKey` are always included when the team wrote some.
 */
export const pickKnowledge = (content, question, { serviceKey, limit = 6 } = {}) => {
  if (!isMap(content)) return [];
  const max = Math.min(MAX_LIMIT, Math.max(1, Math.floor(Number(limit)) || 6));
  const service = findServiceNotes(content, serviceKey);
  const serviceEntries = service
    ? chunkText(service.text).map((chunk) => ({ type: "service", id: service.key, title: "Service notes", text: chunk, head: new Set(), body: new Set(tokenize(chunk)) }))
    : [];
  const pool = [...preparedEntries(content), ...serviceEntries];
  if (!pool.length) return [];

  const words = [...new Set(tokenize(question))];
  const frequency = new Map();
  for (const entry of pool) {
    for (const word of words) if (entry.head.has(word) || entry.body.has(word)) frequency.set(word, (frequency.get(word) || 0) + 1);
  }
  const weight = (word) => Math.log(1 + pool.length / (frequency.get(word) || 1));
  const scored = pool.map((entry, order) => {
    let score = 0;
    for (const word of words) {
      if (entry.head.has(word)) score += 2 * weight(word);
      else if (entry.body.has(word)) score += weight(word);
    }
    return { entry, order, score };
  });
  const ranked = scored.filter((item) => item.score > 0).sort((a, b) => b.score - a.score || a.order - b.order);

  const picked = [];
  const perNote = new Map();
  for (const item of ranked) {
    if (picked.length >= max) break;
    if (item.entry.type === "note") {
      const count = perNote.get(item.entry.id) || 0;
      if (count >= MAX_CHUNKS_PER_NOTE) continue;
      perNote.set(item.entry.id, count + 1);
    }
    picked.push(item);
  }
  if (serviceEntries.length && !picked.some((item) => item.entry.type === "service")) {
    const best = scored.filter((item) => item.entry.type === "service").sort((a, b) => b.score - a.score || a.order - b.order)[0];
    if (picked.length >= max) picked.pop();
    picked.push(best);
  }
  return picked.map(({ entry }) => ({ type: entry.type, id: entry.id, title: entry.title, text: entry.text }));
};

/**
 * An FAQ whose question is nearly the same as this one (most meaningful words on both sides match)
 * → { id, question, answer } | null. Its answer can be sent without the LLM.
 */
export const bestFaqAnswer = (content, question) => {
  if (!isMap(content) || !Array.isArray(content.faqs)) return null;
  const asked = new Set(tokenize(question));
  if (!asked.size) return null;
  let best = null;
  content.faqs.forEach((faq, index) => {
    const faqWords = new Set(tokenize(faq?.question));
    if (!faqWords.size) return;
    let matched = 0;
    for (const word of asked) if (faqWords.has(word)) matched += 1;
    if (!matched) return;
    const cover = matched / asked.size;
    const reverse = matched / faqWords.size;
    const close = cover >= 0.75 && reverse >= 0.6 && (matched >= 2 || (asked.size === 1 && faqWords.size === 1));
    if (!close) return;
    const answer = clean(faq?.answer);
    if (!passesGuard(answer)) return;
    const score = cover + reverse;
    if (!best || score > best.score) best = { score, id: String(faq?.id ?? `faq_${index + 1}`), question: clean(faq?.question), answer };
  });
  return best ? { id: best.id, question: best.question, answer: best.answer } : null;
};

/** The team's style notes (content.instructions), at most ~2000 characters, or "". */
export const styleFor = (content) => {
  const text = isMap(content) && typeof content.instructions === "string" ? clean(content.instructions) : "";
  if (text.length <= STYLE_MAX_CHARS) return text;
  const cut = text.slice(0, STYLE_MAX_CHARS);
  const at = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(" "));
  return `${(at > STYLE_MAX_CHARS * 0.6 ? cut.slice(0, at) : cut).trim()}…`;
};
