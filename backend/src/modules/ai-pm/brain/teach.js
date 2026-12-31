// "Tell the AI PM what to do differently": an admin writes a request in plain words ("keep the morning
// list to 3 tasks", "add an FAQ: experts can share Canva links") and the AI turns it into operations on
// the training. Operations, not a whole new document, so text the request does not name is never
// lost. Nothing is saved here: the admin reviews the result in the editor, then saves and publishes.
//
//   teachAiPm({ llm, request, content, model?, services?, timeoutMs? })
//     → { content, changes, summary, errors }   (throws 400/502/503 errors with a plain message)
//
// changes: [{ type: "instructions"|"faq"|"note"|"service"|"message"|"setting",
//             action: "add"|"update"|"remove"|"reset", key?, label, before?, after? }]
//   before/after are display strings (settings shown as "10:00", "On", "Project chat, Email"...).
//
// The locked rules stay in code: a reworded message that fails the safety check, an FAQ, note, style
// or service note that talks about money, payments or logins, and settings outside their range or
// that do not fit together are dropped and explained in `errors`.

import { checkOutgoing } from "../guard.js";
import { clamp, clean, newId, sameText, validateContent } from "./content.js";
import { AI_PM_MESSAGE_GROUPS, aiPmMessageCatalog, defaultText, getMessageEntry, validateMessages } from "./messages.js";
import { AI_PM_SETTINGS_FIELDS, DEFAULT_AI_PM_SETTINGS, resolveAiPmSettings, validateAiPmSettings } from "./settings.js";

const httpError = (statusCode, message, extra = {}) => Object.assign(new Error(message), { statusCode, ...extra });

const MAX_REQUEST = 4000;
const MAX_OPERATIONS = 60;
const MAX_MESSAGE_EDITS = 40; // per request, so the answer fits in time; the admin can ask again
const FAQ_PAYLOAD_BUDGET = 60000; // characters of FAQs sent in full; beyond it answers are shortened
const NOTE_PREVIEW = 300;
const SHOWN_TEXT = 1000; // before/after of a note in the change list

const TEACH_SYSTEM = [
  'You maintain the training of the Catalance AI project manager ("the AI PM"). Catalance (catalance.in) connects clients with experts for websites, apps, SEO, social media, ads and more.',
  "On each project the AI PM sends the expert the day's tasks, checks the work links the expert shares, sends the client short updates, asks the client to approve each part of the work, and handles each event (a silent expert, late files and so on) as Rules, Who handles each event, say: alone, alone while telling a Catalance project manager, or by calling a project manager (a person). Refunds, disputes and requests for a person always reach a Catalance project manager.",
  "An admin asks, in plain words, for the AI PM to do something differently. Turn the request into operations on the training.",
  "",
  "The training (current_training) has:",
  '- instructions: the style, how the AI PM writes (tone, length, habits). Short lines, each starting with "- ".',
  "- faqs: answers the AI PM may give clients and experts. The question as the person would ask it; the answer as the AI PM would say it.",
  "- notes: longer knowledge (process, how Catalance works). You see only the start of each note.",
  "- services: extra guidance for one kind of project, by service key (only keys from services_list).",
  "- messages: the fixed sentences the AI PM sends, by key (only keys from messages), each with its current text, max characters and placeholders.",
  "- settings: rules and timings, by key (only keys from settings), each with its range or options and current value.",
  "",
  "Locked rules (in code; the training can never change them):",
  "- The AI PM never talks about money in its own words: no prices, amounts, budgets, fees, payments, refunds, invoices or payouts. Payment answers and prices for extra work use only the fixed texts in messages, with amounts filled in by code from the payment plan and the price table. Discounts and refunds always go to the Catalance team.",
  "- It never approves a part of the work or releases a payment, never changes the scope, the price, a deadline or the expert, and never promises any of these. The only exceptions are switches in Rules (off unless the team turns them on): offering the client the next matched expert, or a quote for extra work from the price table, and acting only after the client taps yes.",
  "- It never asks for or shares passwords or login details.",
  "- Every message passes a safety check. Messages to clients start as drafts unless the admin changed that rule. Working days (Monday to Saturday), the time zone (India time) and messages to the Catalance team are fixed.",
  'If the request asks for any of these (for example "tell clients the price", "let the AI approve phases", "promise delivery by Friday", "change the expert without asking the client", "skip the safety check"), make NO operations and explain in summary, kindly and plainly, that this is locked and handled by the Catalance team.',
  'Never write words about money, payments, prices, refunds, passwords or replacing the expert anywhere in the training, not even as "never talk about payments": those rules are built in, and such text is rejected.',
  "",
  'Reply with JSON only: {"summary": "...", "operations": [ ... ]}',
  "Operations (use only these):",
  '{"op": "setInstructions", "text": "..."}   the COMPLETE new style: keep every existing line the request does not change',
  '{"op": "appendInstructions", "text": "..."}   lines added at the end of the style',
  '{"op": "addFaq", "question": "...", "answer": "..."}',
  '{"op": "updateFaq", "id": "<faq id>", "question": "...", "answer": "..."}   full new text; leave a field out to keep it',
  '{"op": "removeFaq", "id": "<faq id>"}',
  '{"op": "addNote", "title": "...", "text": "..."}',
  '{"op": "updateNote", "id": "<note id>", "title": "...", "text": "..."}   text = the COMPLETE new text; only when the admin gives it (you see only the start of each note)',
  '{"op": "removeNote", "id": "<note id>"}',
  '{"op": "setServiceNote", "serviceKey": "<key>", "text": "..."}   the COMPLETE new notes for that service; an empty text removes them',
  '{"op": "setMessage", "key": "<message key>", "text": "..."}',
  '{"op": "resetMessage", "key": "<message key>"}   back to the built-in text',
  '{"op": "setSetting", "key": "<setting key>", "value": ...}',
  '{"op": "resetSetting", "key": "<setting key>"}   back to the default',
  "",
  "Rules:",
  "- Change only what the admin asks for, with the fewest operations. Everything else stays exactly as it is.",
  "- How the AI PM writes (tone, length, habits) → instructions. A fact or an answer → an FAQ. Long reference text the admin pastes → a note. Guidance for one kind of project → setServiceNote. The exact words of a fixed message → setMessage. Times, channels, limits and on/off switches → setSetting.",
  "- Messages: keep every {placeholder} the current text has and use only the placeholders listed for that message; stay within max characters; kinds line, prefix, label and subject are one line.",
  "- Settings: a value within min and max (hours are whole hours, India time) or one of the options; channels is a list of option values. The times must stay in order: messages from ≤ morning tasks < reminder < messages until.",
  '- Simple everyday English, short sentences. Say "expert", never "freelancer". No emojis.',
  "- Never invent facts (numbers, dates, guarantees) the admin did not give. If a fact is missing, leave it out and say in summary what the admin should add.",
  "- To change an existing FAQ use updateFaq with its id; never add a duplicate question.",
  `- At most ${MAX_MESSAGE_EDITS} message changes per request; if more are needed, say in summary that the admin can ask again for the rest.`,
  "- If the request is unclear or not about the AI PM, make no operations and say so in summary.",
  '- summary: one or two plain sentences for the admin, e.g. "Added an FAQ about Canva links and moved the reminder to 16:00."',
].join("\n");

const isMap = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const hourText = (hour) => `${String(hour).padStart(2, "0")}:00`;
const blocked = (text) => Boolean(clean(text)) && !checkOutgoing(String(text), { role: "CLIENT" }).ok;
const groupTitle = (id) => AI_PM_MESSAGE_GROUPS.find((group) => group.id === id)?.title || id;
const messageLabel = (entry) => `${groupTitle(entry.group)}: ${entry.label}`;
// WS-A: the alert contacts (people, phone numbers, emails) are never sent to the AI helper, nor changed by it.
const HELPER_FIELDS = AI_PM_SETTINGS_FIELDS.filter((field) => !["user", "phones", "emails"].includes(field.type));
const FIELDS = new Map(HELPER_FIELDS.map((field) => [field.key, field]));

/** A setting's value as the admin page shows it. */
export const settingText = (field, value) => {
  if (!field) return String(value ?? "");
  switch (field.type) {
    case "hour":
      return hourText(value);
    case "boolean":
      return value ? "On" : "Off";
    case "choice":
      return field.options.find((option) => option.value === value)?.label || String(value ?? "");
    case "channels":
      return (Array.isArray(value) ? value : []).map((item) => field.options.find((option) => option.value === item)?.label || item).join(", ");
    case "number":
      return field.format === "percent" ? `${Math.round(Number(value) * 100)}%` : String(value ?? "");
    default:
      return String(value ?? "");
  }
};

const extractJson = (text) => {
  const source = String(text || "").replace(/```(?:json)?/gi, "");
  const start = source.indexOf("{");
  const end = source.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(source.slice(start, end + 1));
  } catch {
    return null;
  }
};

const faqsForPayload = (faqs) => {
  const full = faqs.map(({ id, question, answer }) => ({ id, question, answer }));
  if (JSON.stringify(full).length <= FAQ_PAYLOAD_BUDGET) return full;
  return faqs.map(({ id, question, answer }) => ({ id, question, answer: clamp(answer, 160) }));
};

/** What the AI helper sees: the whole training (notes shortened), the catalog, the rules and services. */
const buildPayload = (current, services, request) => {
  const resolved = resolveAiPmSettings(current.settings);
  return {
    current_training: {
      instructions: current.instructions,
      faqs: faqsForPayload(current.faqs),
      notes: current.notes.map(({ id, title, text }) => ({ id, title, start: clamp(text, NOTE_PREVIEW) })),
      services: current.services,
      services_list: services.map((service) => ({ key: service.key, name: service.name })),
      messages: aiPmMessageCatalog().map((entry) => ({
        key: entry.key,
        where: messageLabel(entry),
        to: entry.role === "FREELANCER" ? "expert" : entry.role === "CLIENT" ? "client" : "client or expert",
        kind: entry.kind,
        text: Object.prototype.hasOwnProperty.call(current.messages, entry.key) ? current.messages[entry.key] : entry.text,
        max: entry.max,
        ...(entry.vars.length ? { placeholders: entry.vars.map((name) => `{${name}}`) } : {}),
        ...(entry.hint ? { hint: entry.hint } : {}),
      })),
      settings: HELPER_FIELDS.map((field) => ({
        key: field.key,
        label: field.label,
        ...(field.help ? { help: field.help } : {}),
        type: field.type,
        ...(field.min !== undefined ? { min: field.min, max: field.max } : {}),
        ...(field.step ? { step: field.step } : {}),
        ...(field.options ? { options: field.options.map((option) => option.value) } : {}),
        default: field.default,
        current: resolved[field.key],
      })),
    },
    admin_request: request,
  };
};

const opName = (raw) =>
  String(raw?.op ?? raw?.type ?? raw?.action ?? "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");

const textOf = (raw, ...keys) => {
  for (const key of keys) if (raw?.[key] !== undefined && raw?.[key] !== null) return clean(raw[key]);
  return null;
};

/**
 * Applies the AI helper's operations to a copy of `current` (validated content).
 * → { content, changes, errors }. Exported for tests.
 */
export const applyAiPmOperations = (current, operations, { services = [] } = {}) => {
  const next = {
    instructions: current.instructions,
    faqs: current.faqs.map((faq) => ({ ...faq })),
    notes: current.notes.map((note) => ({ ...note })),
    services: { ...current.services },
    messages: { ...current.messages },
    settings: { ...current.settings },
    // Round 5 (P1): the team's message locks are kept as they are (the helper never changes them).
    ...(current.messageLocks ? { messageLocks: { ...current.messageLocks } } : {}),
  };
  const changes = [];
  const errors = [];
  const serviceNames = new Map(services.map((service) => [service.key, service.name]));
  const list = Array.isArray(operations) ? operations.filter(isMap) : [];
  if (list.length > MAX_OPERATIONS) errors.push(`The AI helper proposed ${list.length} changes; only the first ${MAX_OPERATIONS} were used. Ask again for the rest.`);
  let messageEdits = 0;

  const findFaq = (raw) => next.faqs.find((faq) => faq.id === raw?.id) || (raw?.question && !raw?.id ? next.faqs.find((faq) => sameText(faq.question, raw.question)) : null);
  const findNote = (raw) => next.notes.find((note) => note.id === raw?.id) || (raw?.title && !raw?.id ? next.notes.find((note) => sameText(note.title, raw.title)) : null);
  const refuseMoney = (what) =>
    errors.push(`${what} talked about money, payments or login details, so it was left out. The AI project manager never talks about those; the Catalance team does.`);

  const setInstructions = (text) => {
    if (text === next.instructions) return;
    if (blocked(text) && !blocked(next.instructions)) return refuseMoney("The new style");
    changes.push({ type: "instructions", action: next.instructions ? "update" : "add", label: "Style", before: next.instructions, after: text });
    next.instructions = text;
  };

  for (const raw of list.slice(0, MAX_OPERATIONS)) {
    switch (opName(raw)) {
      case "setinstructions": {
        const text = textOf(raw, "text", "instructions", "value");
        if (text !== null) setInstructions(text);
        break;
      }
      case "appendinstructions": {
        const text = textOf(raw, "text", "instructions", "value");
        if (text) setInstructions(next.instructions ? `${next.instructions}\n${text}` : text);
        break;
      }
      case "addfaq": {
        const question = textOf(raw, "question");
        const answer = textOf(raw, "answer");
        if (!question || !answer) {
          errors.push("The AI helper proposed an FAQ without a question or an answer; it was left out.");
          break;
        }
        const existing = next.faqs.find((faq) => sameText(faq.question, question));
        if (blocked(answer) && !(existing && blocked(existing.answer))) {
          refuseMoney(`The answer to "${clamp(question, 80)}"`);
          break;
        }
        if (existing) {
          if (existing.answer === answer) break;
          changes.push({ type: "faq", action: "update", key: existing.id, label: existing.question, before: existing.answer, after: answer });
          existing.answer = answer;
          break;
        }
        const entry = { id: newId("faq"), question, answer };
        next.faqs.push(entry);
        changes.push({ type: "faq", action: "add", key: entry.id, label: question, after: answer });
        break;
      }
      case "updatefaq": {
        const faq = findFaq(raw);
        if (!faq) {
          errors.push("The AI helper wanted to change an FAQ that is not in the training; nothing was changed there.");
          break;
        }
        const question = textOf(raw, "question") || faq.question;
        const answer = textOf(raw, "answer") || faq.answer;
        if (question === faq.question && answer === faq.answer) break;
        if (blocked(answer) && !blocked(faq.answer)) {
          refuseMoney(`The new answer to "${clamp(question, 80)}"`);
          break;
        }
        changes.push({
          type: "faq",
          action: "update",
          key: faq.id,
          label: question === faq.question ? question : `${faq.question} → ${question}`,
          before: faq.answer,
          after: answer,
        });
        Object.assign(faq, { question, answer });
        break;
      }
      case "removefaq": {
        const faq = findFaq(raw);
        if (!faq) break;
        next.faqs = next.faqs.filter((entry) => entry !== faq);
        changes.push({ type: "faq", action: "remove", key: faq.id, label: faq.question, before: faq.answer });
        break;
      }
      case "addnote": {
        const title = textOf(raw, "title");
        const text = textOf(raw, "text");
        if (!title || !text) {
          errors.push("The AI helper proposed a note without a title or a text; it was left out.");
          break;
        }
        if (blocked(text)) {
          refuseMoney(`The note "${clamp(title, 80)}"`);
          break;
        }
        const existing = next.notes.find((note) => sameText(note.title, title));
        if (existing) {
          if (existing.text === text) break;
          changes.push({ type: "note", action: "update", key: existing.id, label: existing.title, before: clamp(existing.text, SHOWN_TEXT), after: clamp(text, SHOWN_TEXT) });
          existing.text = text;
          break;
        }
        const entry = { id: newId("note"), title, text };
        next.notes.push(entry);
        changes.push({ type: "note", action: "add", key: entry.id, label: title, after: clamp(text, SHOWN_TEXT) });
        break;
      }
      case "updatenote": {
        const note = findNote(raw);
        if (!note) {
          errors.push("The AI helper wanted to change a note that is not in the training; nothing was changed there.");
          break;
        }
        const title = textOf(raw, "title") || note.title;
        const text = textOf(raw, "text") || note.text;
        if (title === note.title && text === note.text) break;
        if (blocked(text) && !blocked(note.text)) {
          refuseMoney(`The new text of "${clamp(title, 80)}"`);
          break;
        }
        changes.push({
          type: "note",
          action: "update",
          key: note.id,
          label: title === note.title ? title : `${note.title} → ${title}`,
          before: clamp(note.text, SHOWN_TEXT),
          after: clamp(text, SHOWN_TEXT),
        });
        Object.assign(note, { title, text });
        break;
      }
      case "removenote": {
        const note = findNote(raw);
        if (!note) break;
        next.notes = next.notes.filter((entry) => entry !== note);
        changes.push({ type: "note", action: "remove", key: note.id, label: note.title, before: clamp(note.text, SHOWN_TEXT) });
        break;
      }
      case "setservicenote":
      case "setservicenotes":
      case "setservice": {
        const key = String(raw.serviceKey ?? raw.service ?? raw.key ?? "").trim();
        const text = textOf(raw, "text", "notes", "value") || "";
        if (!key || (serviceNames.size && !serviceNames.has(key))) {
          errors.push(`"${clamp(key || "?", 40)}" is not one of the services, so its notes were left out.`);
          break;
        }
        const before = next.services[key] || "";
        if (before === text) break;
        if (blocked(text) && !blocked(before)) {
          refuseMoney(`The notes for ${serviceNames.get(key) || key}`);
          break;
        }
        const label = serviceNames.get(key) || key;
        if (text) next.services[key] = text;
        else delete next.services[key];
        changes.push({ type: "service", action: !text ? "remove" : before ? "update" : "add", key, label, ...(before ? { before } : {}), ...(text ? { after: text } : {}) });
        break;
      }
      case "setmessage": {
        const key = String(raw.key ?? "").trim();
        const entry = getMessageEntry(key);
        if (!entry) {
          errors.push(`There is no fixed message "${clamp(key || "?", 60)}", so that change was left out.`);
          break;
        }
        if (messageEdits >= MAX_MESSAGE_EDITS) {
          errors.push(`Only ${MAX_MESSAGE_EDITS} messages can be changed at once; ask again for "${entry.label}".`);
          break;
        }
        const checked = validateMessages({ [key]: textOf(raw, "text", "value") ?? "" });
        if (checked.errors.length) {
          errors.push(...checked.errors.map((error) => `${error} (This change was left out.)`));
          break;
        }
        const before = Object.prototype.hasOwnProperty.call(next.messages, key) ? next.messages[key] : entry.text;
        const after = Object.prototype.hasOwnProperty.call(checked.value, key) ? checked.value[key] : entry.text;
        if (before === after) break;
        messageEdits += 1;
        if (after === entry.text) {
          delete next.messages[key];
          changes.push({ type: "message", action: "reset", key, label: messageLabel(entry), before, after });
        } else {
          next.messages[key] = after;
          changes.push({ type: "message", action: "update", key, label: messageLabel(entry), before, after });
        }
        break;
      }
      case "resetmessage": {
        const key = String(raw.key ?? "").trim();
        const entry = getMessageEntry(key);
        if (!entry || !Object.prototype.hasOwnProperty.call(next.messages, key)) break;
        const before = next.messages[key];
        delete next.messages[key];
        changes.push({ type: "message", action: "reset", key, label: messageLabel(entry), before, after: defaultText(key) });
        break;
      }
      case "setsetting": {
        const key = String(raw.key ?? "").trim();
        const field = FIELDS.get(key);
        if (!field) {
          errors.push(`"${clamp(key || "?", 40)}" is not a rule that can be changed here, so that change was left out.`);
          break;
        }
        // The field on its own (range, type, options); whether the times fit together is checked below.
        const single = validateAiPmSettings({ [key]: raw.value });
        const fieldErrors = single.errors.filter((error) => error.startsWith(`"${field.label}"`));
        if (fieldErrors.length || raw.value === undefined || raw.value === null) {
          errors.push(...(fieldErrors.length ? fieldErrors : [`"${field.label}" needs a value.`]).map((error) => `${error} (This change was left out.)`));
          break;
        }
        const resolvedBefore = resolveAiPmSettings(next.settings)[key];
        const value = Object.prototype.hasOwnProperty.call(single.stored, key) ? single.stored[key] : DEFAULT_AI_PM_SETTINGS[key];
        if (JSON.stringify(value) === JSON.stringify(resolvedBefore)) break;
        if (Object.prototype.hasOwnProperty.call(single.stored, key)) next.settings[key] = value;
        else delete next.settings[key];
        changes.push({ type: "setting", action: "update", key, label: field.label, before: settingText(field, resolvedBefore), after: settingText(field, value) });
        break;
      }
      case "resetsetting": {
        const key = String(raw.key ?? "").trim();
        const field = FIELDS.get(key);
        if (!field || !Object.prototype.hasOwnProperty.call(next.settings, key)) break;
        const before = resolveAiPmSettings(next.settings)[key];
        delete next.settings[key];
        changes.push({ type: "setting", action: "reset", key, label: field.label, before: settingText(field, before), after: settingText(field, DEFAULT_AI_PM_SETTINGS[key]) });
        break;
      }
      default:
        break;
    }
  }

  // Rules that do not fit together (times out of order...) are not made at all, so the day always works.
  const settingsCheck = validateAiPmSettings(next.settings);
  if (settingsCheck.errors.length && changes.some((change) => change.type === "setting")) {
    errors.push(...settingsCheck.errors, "So the rule changes were not made.");
    next.settings = { ...current.settings };
    return { content: next, changes: changes.filter((change) => change.type !== "setting"), errors };
  }
  return { content: next, changes, errors };
};

/**
 * The AI helper. `services`: [{ key, name }] (setServiceNote only for these when given).
 * → { content, changes, summary, errors }. The content is not saved.
 */
export const teachAiPm = async ({ llm, request, content, model = null, services = [], timeoutMs = 45000 } = {}) => {
  if (!llm) {
    throw httpError(503, "The AI helper needs an AI key (OPENROUTER_API_KEY) on this server. You can still edit the training by hand.", { code: "AI_UNAVAILABLE" });
  }
  const ask = clean(request);
  if (!ask) throw httpError(400, "Write what the AI project manager should do differently.");
  if (ask.length > MAX_REQUEST) throw httpError(400, `Keep the request under ${MAX_REQUEST} characters. Paste long text as a knowledge note instead.`);

  const knownServices = (Array.isArray(services) ? services : [])
    .filter((service) => service && service.key)
    .map((service) => ({ key: String(service.key), name: String(service.name || service.key) }));
  const current = validateContent(content).value;

  let message;
  try {
    message = await llm.complete({
      messages: [
        { role: "system", content: TEACH_SYSTEM },
        { role: "user", content: JSON.stringify(buildPayload(current, knownServices, ask)) },
      ],
      temperature: 0.2,
      maxTokens: 5000,
      responseFormat: { type: "json_object" },
      timeoutMs,
      ...(model ? { model } : {}),
    });
  } catch (error) {
    throw httpError(502, `The AI helper did not answer (${error?.message || "error"}). Try again in a moment.`);
  }

  const reply = extractJson(message?.content);
  if (!isMap(reply)) throw httpError(502, "The AI helper's answer could not be read. Try again, or say it in other words.");

  const applied = applyAiPmOperations(current, reply.operations, { services: knownServices });
  const checked = validateContent(applied.content);
  const summary = clamp(clean(reply.summary), 800);
  return {
    content: checked.value,
    changes: applied.changes,
    summary: summary || (applied.changes.length ? "" : "Nothing was changed."),
    errors: [...applied.errors, ...checked.errors],
  };
};
