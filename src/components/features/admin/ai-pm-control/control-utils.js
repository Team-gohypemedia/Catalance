// Helpers for Admin → AI PM Control (src/components/features/admin/AdminAiPmControl.jsx).
// Server side: backend/src/modules/ai-pm/brain/{content,messages,settings}.js. The checks here mirror
// the server's so problems show while typing; the server stays the judge (PUT /draft, POST /check).

export const TRAINING_API = "/ai-pm/training";

export const TAB_IDS = Object.freeze(["overview", "teach", "knowledge", "messages", "rules", "lab", "history"]);

export const DEFAULT_LIMITS = Object.freeze({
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

export const ROLE_LABELS = Object.freeze({ FREELANCER: "Expert", CLIENT: "Client", ANY: "Both", PM: "Team" });

export const TEACH_EXAMPLES = Object.freeze([
  "Be warmer with clients and use their first name",
  "Send at most 3 tasks a day",
  "Explain to clients how change rounds work",
  "Write to Hinglish clients in Hinglish",
  "Send the afternoon reminder at 16:00",
  "Keep the morning task list short: one line per task",
]);

const ID_RE = /^[a-z0-9_-]{1,40}$/i;
const PLACEHOLDER_RE = /\{([^{}\s]{1,40})\}/g;
const ONE_LINE_KINDS = new Set(["prefix", "subject", "label", "line"]);
const KIND_FALLBACK_MAX = { text: 1200, line: 400, prefix: 40, subject: 150, label: 60 };

const has = (object, key) => Boolean(object) && Object.prototype.hasOwnProperty.call(object, key);

export const isMap = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

export const plural = (count, word, many = `${word}s`) => `${count} ${count === 1 ? word : many}`;

export const newId = (prefix) => `${prefix}_${Math.random().toString(36).slice(2, 12)}`;

/** The server's clean(): one kind of line break, no spaces before a line break, trimmed. */
export const clean = (value) =>
  String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();

const cleanMessage = (value) => clean(value).replace(/\n{3,}/g, "\n\n");
const lower = (value) => clean(value).toLowerCase();

// ---------------------------------------------------------------- content

export const emptyContent = () => ({ instructions: "", faqs: [], notes: [], services: {}, messages: {}, messageLocks: {}, settings: {} });

const textMap = (value) =>
  Object.fromEntries(
    Object.entries(isMap(value) ? value : {})
      .filter(([, text]) => typeof text === "string" || typeof text === "number")
      .map(([key, text]) => [key, String(text)]),
  );

/** Round 5 (P1): Messages → Lock: { key: true | false } (only booleans). */
const lockMap = (value) => Object.fromEntries(Object.entries(isMap(value) ? value : {}).filter(([, locked]) => typeof locked === "boolean"));

/** The editor's shape: every list and map present, ids valid and unique (the server keeps them). */
export const normalizeContent = (content) => {
  const source = isMap(content) ? content : {};
  const seen = new Set();
  const idFor = (raw, prefix) => {
    let id = String(raw ?? "");
    if (!ID_RE.test(id) || seen.has(id)) id = newId(prefix);
    seen.add(id);
    return id;
  };
  return {
    instructions: typeof source.instructions === "string" ? source.instructions : "",
    faqs: (Array.isArray(source.faqs) ? source.faqs : [])
      .filter(isMap)
      .map((faq) => ({ id: idFor(faq.id, "faq"), question: String(faq.question ?? ""), answer: String(faq.answer ?? "") })),
    notes: (Array.isArray(source.notes) ? source.notes : [])
      .filter(isMap)
      .map((note) => ({ id: idFor(note.id, "note"), title: String(note.title ?? ""), text: String(note.text ?? "") })),
    services: textMap(source.services),
    messages: textMap(source.messages),
    messageLocks: lockMap(source.messageLocks),
    settings: isMap(source.settings) ? JSON.parse(JSON.stringify(source.settings)) : {},
  };
};

export const filledFaqs = (faqs) => (faqs || []).filter((faq) => clean(faq.question) || clean(faq.answer));
export const filledNotes = (notes) => (notes || []).filter((note) => clean(note.title) || clean(note.text));
export const filledServices = (services) => Object.entries(services || {}).filter(([, text]) => clean(text));

/** Counts like the server's contentStats, on what the server would keep. */
export const localStats = (content, catalog = []) => ({
  instructionsChars: clean(content?.instructions).length,
  faqs: filledFaqs(content?.faqs).length,
  notes: filledNotes(content?.notes).length,
  services: filledServices(content?.services).length,
  messages: Object.keys(effectiveMessages(content?.messages, catalog)).length,
  settings: Object.keys(content?.settings || {}).length,
});

// ---------------------------------------------------------------- messages

export const messageMax = (entry) => entry?.max || KIND_FALLBACK_MAX[entry?.kind] || 1200;
export const isMultiLine = (entry) => !ONE_LINE_KINDS.has(entry?.kind);

/** What the editor shows for a message: the team's text while they edit it, else the built-in one. */
export const currentText = (entry, messages) => (has(messages, entry.key) ? messages[entry.key] : entry.text);

/** True when the team's text would be stored (not empty, not the built-in text). */
export const isReworded = (entry, messages) => {
  if (!has(messages, entry.key)) return false;
  const text = cleanMessage(messages[entry.key]);
  return Boolean(text) && text !== entry.text;
};

/** The reworded messages the server would keep: { key: text }. */
export const effectiveMessages = (messages, catalog = []) => {
  const kept = {};
  for (const entry of catalog) {
    if (!has(messages, entry.key)) continue;
    const text = cleanMessage(messages[entry.key]);
    if (text && text !== entry.text) kept[entry.key] = text;
  }
  return kept;
};

/** Round 5 (P1): is the message locked (sent exactly as written, never reworded by the AI)? */
export const isLocked = (entry, locks) => (has(locks, entry?.key) && typeof locks[entry.key] === "boolean" ? locks[entry.key] : entry?.locked === true);

/** The locks the server would keep: { key: true | false }, only where they differ from the built-in lock. */
export const effectiveLocks = (locks, catalog = []) => {
  const kept = {};
  for (const entry of catalog) {
    if (entry.kind === "subject" || !has(locks, entry.key) || typeof locks[entry.key] !== "boolean") continue;
    if (locks[entry.key] !== (entry.locked === true)) kept[entry.key] = locks[entry.key];
  }
  return kept;
};

export const placeholdersIn = (text) => [...new Set([...String(text ?? "").matchAll(PLACEHOLDER_RE)].map((match) => match[1]))];

/** Problems the server would refuse (except the safety check, which only the server runs). */
export const messageProblems = (entry, value) => {
  const text = cleanMessage(value);
  if (!text || text === entry.text) return [];
  const problems = [];
  const vars = entry.vars || [];
  const max = messageMax(entry);
  if (!isMultiLine(entry) && text.includes("\n")) problems.push("Must be one line.");
  if (text.length > max) problems.push(`${text.length} characters; the limit here is ${max}.`);
  const used = placeholdersIn(text);
  const unknown = used.filter((name) => !vars.includes(name));
  if (unknown.length) {
    problems.push(
      `${unknown.map((name) => `{${name}}`).join(", ")} ${unknown.length === 1 ? "is" : "are"} not filled in here. ${
        vars.length ? `You can use ${vars.map((name) => `{${name}}`).join(", ")}.` : "This text has no placeholders."
      }`,
    );
  }
  if (vars.includes("link") && !used.includes("link")) problems.push("Keep {link} in the text, or the person cannot open the work.");
  if (/\bfreelanc/i.test(text)) problems.push('Please say "expert" instead of "freelancer".');
  return problems;
};

/** The preview: text split into plain parts and filled-in placeholders. */
export const previewParts = (text, samples = {}, vars = []) => {
  const parts = [];
  const source = String(text ?? "");
  let last = 0;
  for (const match of source.matchAll(PLACEHOLDER_RE)) {
    if (match.index > last) parts.push({ text: source.slice(last, match.index) });
    const name = match[1];
    const known = vars.includes(name) && has(samples, name);
    parts.push({ text: known ? String(samples[name]) : match[0], placeholder: name, unknown: !known });
    last = match.index + match[0].length;
  }
  if (last < source.length) parts.push({ text: source.slice(last) });
  return parts;
};

// ---------------------------------------------------------------- settings

export const sameValue = (a, b) =>
  Array.isArray(a) || Array.isArray(b) ? JSON.stringify([...(a || [])].sort()) === JSON.stringify([...(b || [])].sort()) : a === b;

export const settingDefault = (field, defaults) => (has(defaults, field.key) ? defaults[field.key] : field.default);

export const settingValue = (settings, field, defaults) => (has(settings, field.key) ? settings[field.key] : settingDefault(field, defaults));

/** content.settings keeps only values that differ from the defaults. */
export const withSetting = (settings, field, value, defaults) => {
  const next = { ...(settings || {}) };
  if (sameValue(value, settingDefault(field, defaults))) delete next[field.key];
  else next[field.key] = value;
  return next;
};

export const resolveSettings = (settings, fields = [], defaults = {}) =>
  Object.fromEntries(fields.map((field) => [field.key, settingValue(settings, field, defaults)]));

export const changedSettingFields = (settings, fields = [], defaults = {}) =>
  fields.filter((field) => !sameValue(settingValue(settings, field, defaults), settingDefault(field, defaults)));

export const hourLabel = (hour) => `${String(hour).padStart(2, "0")}:00`;

export const formatSettingValue = (field, value) => {
  if (!field) return String(value ?? "");
  switch (field.type) {
    case "hour":
      return hourLabel(value);
    case "boolean":
      return value ? "On" : "Off";
    case "number":
      return field.format === "percent" ? `${Math.round(Number(value) * 100)}%` : String(value);
    case "integer":
      return field.zeroLabel && Number(value) === 0 ? field.zeroLabel : String(value ?? ""); // round 4: "No limit"
    case "choice":
      return field.options?.find((option) => option.value === value)?.label || String(value ?? "");
    case "channels":
      return (Array.isArray(value) ? value : [])
        .map((item) => field.options?.find((option) => option.value === item)?.label || item)
        .join(", ") || "None";
    // WS-A: alert contacts and the AI model (numbers shown masked outside the editor).
    case "user":
      return value ? field.options?.find((option) => option.value === value)?.label || "A person who is no longer in the list" : "Nobody";
    case "phones":
      return (Array.isArray(value) ? value : []).map((item) => maskDigits(item)).join(", ") || "None";
    case "emails":
      return (Array.isArray(value) ? value : []).join(", ") || "None";
    case "model":
      return field.options?.find((option) => option.value === (value ?? ""))?.label || String(value || "Server default");
    default:
      return String(value ?? "");
  }
};

/** WS-A: 918882858703 → 91******8703. */
export const maskDigits = (value) => {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length < 6) return digits ? "******" : "";
  return `${digits.slice(0, 2)}${"*".repeat(Math.max(2, digits.length - 6))}${digits.slice(-4)}`;
};

/** The rules that tie settings together (the server refuses the same). */
export const settingsProblems = (resolved) => {
  const problems = [];
  const s = resolved || {};
  if ([s.workStartHour, s.dailyRunHour, s.followupHour, s.workEndHour].every((value) => typeof value === "number")) {
    if (!(s.workStartHour <= s.dailyRunHour && s.dailyRunHour < s.followupHour && s.followupHour < s.workEndHour)) {
      problems.push(
        `The times do not fit together: messages may go out from ${hourLabel(s.workStartHour)}, the morning tasks at ${hourLabel(s.dailyRunHour)}, ` +
          `the reminder at ${hourLabel(s.followupHour)} and messages until ${hourLabel(s.workEndHour)}. Each must come after the one before.`,
      );
    }
  }
  if (typeof s.clientSilentSecondDays === "number" && typeof s.clientSilentWorkingDays === "number" && s.clientSilentSecondDays <= s.clientSilentWorkingDays) {
    problems.push("The second alert about a silent client must come later than the first one.");
  }
  return problems;
};

// ---------------------------------------------------------------- comparing

const byKey = ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0);

const comparableSettings = (settings, fields, defaults) =>
  changedSettingFields(settings, fields, defaults)
    .map((field) => {
      const value = settingValue(settings, field, defaults);
      return [field.key, Array.isArray(value) ? [...value].sort() : value];
    })
    .sort(byKey);

/** What the server would keep, as one string: equal strings mean "nothing to save or publish". */
export const comparableContent = (content, { catalog = [], fields = [], defaults = {} } = {}) =>
  JSON.stringify({
    i: clean(content?.instructions),
    f: filledFaqs(content?.faqs).map((faq) => [clean(faq.question), clean(faq.answer)]),
    n: filledNotes(content?.notes).map((note) => [clean(note.title), clean(note.text)]),
    s: filledServices(content?.services)
      .map(([key, text]) => [key, clean(text)])
      .sort(byKey),
    m: Object.entries(effectiveMessages(content?.messages, catalog)).sort(byKey),
    l: Object.entries(effectiveLocks(content?.messageLocks, catalog)).sort(byKey),
    r: fields.length ? comparableSettings(content?.settings, fields, defaults) : Object.entries(content?.settings || {}).sort(byKey),
  });

const diffList = (before, after, textOf, same) => {
  const added = [];
  const removed = [];
  const changed = [];
  const beforeById = new Map(before.map((item) => [item.id, item]));
  const beforeByText = new Map(before.map((item) => [lower(textOf(item)), item]));
  const matched = new Set();
  for (const item of after) {
    let previous = beforeById.get(item.id);
    if (!previous || matched.has(previous.id)) {
      const candidate = beforeByText.get(lower(textOf(item)));
      previous = candidate && !matched.has(candidate.id) ? candidate : null;
    }
    if (!previous) {
      added.push(item);
      continue;
    }
    matched.add(previous.id);
    if (!same(previous, item)) changed.push({ before: previous, after: item });
  }
  for (const item of before) if (!matched.has(item.id)) removed.push(item);
  return { added, removed, changed };
};

/** Everything that differs between two trainings, section by section. */
export const diffContent = (beforeRaw, afterRaw, { catalog = [], groups = [], fields = [], defaults = {} } = {}) => {
  const before = normalizeContent(beforeRaw);
  const after = normalizeContent(afterRaw);
  const groupTitle = (id) => groups.find((group) => group.id === id)?.title || id;

  const instructions = clean(before.instructions) !== clean(after.instructions) ? { before: clean(before.instructions), after: clean(after.instructions) } : null;
  const faqs = diffList(
    filledFaqs(before.faqs),
    filledFaqs(after.faqs),
    (faq) => faq.question,
    (a, b) => clean(a.question) === clean(b.question) && clean(a.answer) === clean(b.answer),
  );
  const notes = diffList(
    filledNotes(before.notes),
    filledNotes(after.notes),
    (note) => note.title,
    (a, b) => clean(a.title) === clean(b.title) && clean(a.text) === clean(b.text),
  );

  const beforeServices = Object.fromEntries(filledServices(before.services).map(([key, text]) => [key, clean(text)]));
  const afterServices = Object.fromEntries(filledServices(after.services).map(([key, text]) => [key, clean(text)]));
  const services = { added: [], removed: [], changed: [] };
  for (const [key, text] of Object.entries(afterServices)) {
    if (!has(beforeServices, key)) services.added.push({ key, after: text });
    else if (beforeServices[key] !== text) services.changed.push({ key, before: beforeServices[key], after: text });
  }
  for (const [key, text] of Object.entries(beforeServices)) if (!has(afterServices, key)) services.removed.push({ key, before: text });

  const beforeMessages = effectiveMessages(before.messages, catalog);
  const afterMessages = effectiveMessages(after.messages, catalog);
  const messages = { added: [], removed: [], changed: [] };
  for (const entry of catalog) {
    const was = beforeMessages[entry.key];
    const now = afterMessages[entry.key];
    if (was === now) continue;
    const item = { key: entry.key, label: entry.label, group: groupTitle(entry.group), builtIn: entry.text, before: was ?? null, after: now ?? null };
    if (was === undefined) messages.added.push(item);
    else if (now === undefined) messages.removed.push(item);
    else messages.changed.push(item);
  }

  // Round 5 (P1): messages locked or unlocked.
  const locks = [];
  for (const entry of catalog) {
    if (entry.kind === "subject") continue;
    const was = isLocked(entry, before.messageLocks);
    const now = isLocked(entry, after.messageLocks);
    if (was !== now) locks.push({ key: entry.key, label: entry.label, group: groupTitle(entry.group), locked: now });
  }

  const settings = fields
    .filter((field) => !sameValue(settingValue(before.settings, field, defaults), settingValue(after.settings, field, defaults)))
    .map((field) => ({ field, before: settingValue(before.settings, field, defaults), after: settingValue(after.settings, field, defaults) }));

  const count = (section) => section.added.length + section.removed.length + section.changed.length;
  const total = (instructions ? 1 : 0) + count(faqs) + count(notes) + count(services) + count(messages) + locks.length + settings.length;
  return { instructions, faqs, notes, services, messages, locks, settings, total };
};

/** Short phrases for a diff, e.g. ["Style changed", "2 FAQs added", "1 rule changed"]. */
export const diffPhrases = (diff) => {
  if (!diff) return [];
  const phrases = [];
  if (diff.instructions) phrases.push("Style changed");
  const section = (part, word, many) => {
    if (part.added.length) phrases.push(`${plural(part.added.length, word, many)} added`);
    if (part.changed.length) phrases.push(`${plural(part.changed.length, word, many)} changed`);
    if (part.removed.length) phrases.push(`${plural(part.removed.length, word, many)} removed`);
  };
  section(diff.faqs, "FAQ");
  section(diff.notes, "note");
  section(diff.services, "service note");
  if (diff.messages.added.length) phrases.push(`${plural(diff.messages.added.length, "message")} reworded`);
  if (diff.messages.changed.length) phrases.push(`${plural(diff.messages.changed.length, "rewording")} changed`);
  if (diff.messages.removed.length) phrases.push(`${plural(diff.messages.removed.length, "message")} back to built-in`);
  if (diff.locks?.length) phrases.push(`${plural(diff.locks.length, "message lock")} changed`);
  if (diff.settings.length) phrases.push(`${plural(diff.settings.length, "rule")} changed`);
  return phrases;
};

// ---------------------------------------------------------------- problems

const groupTitleOf = (groups, id) => groups.find((group) => group.id === id)?.title || id;
const messagePrefix = (entry, groups) => `"${entry.label}" (${groupTitleOf(groups, entry.group)})`;

/**
 * Problems found while typing: the ones that would make the server refuse the draft (the safety
 * check is server only). → [{ tab, text, target? }]
 */
export const localProblems = (content, { catalog = [], groups = [], fields = [], defaults = {}, limits = DEFAULT_LIMITS } = {}) => {
  const problems = [];
  const add = (tab, text, target = null) => problems.push({ tab, text, target });
  const instructions = clean(content.instructions);
  if (instructions.length > limits.instructions) add("teach", `The instructions are ${instructions.length} characters long; the limit is ${limits.instructions}.`);

  if (content.faqs.length > limits.faqs) add("knowledge", `There are ${content.faqs.length} FAQs; the limit is ${limits.faqs}.`);
  content.faqs.forEach((faq, index) => {
    const question = clean(faq.question);
    const answer = clean(faq.answer);
    if (!question && !answer) return;
    const target = { type: "faq", id: faq.id };
    if (!question) add("knowledge", `FAQ ${index + 1}: the question is empty.`, target);
    if (!answer) add("knowledge", `FAQ ${index + 1}: the answer is empty.`, target);
    if (question.length > limits.question) add("knowledge", `FAQ ${index + 1}: the question is longer than ${limits.question} characters.`, target);
    if (answer.length > limits.answer) add("knowledge", `FAQ ${index + 1}: the answer is longer than ${limits.answer} characters.`, target);
  });

  if (content.notes.length > limits.notes) add("knowledge", `There are ${content.notes.length} notes; the limit is ${limits.notes}.`);
  content.notes.forEach((note, index) => {
    const title = clean(note.title);
    const text = clean(note.text);
    if (!title && !text) return;
    const target = { type: "note", id: note.id };
    if (!title) add("knowledge", `Note ${index + 1}: the title is empty.`, target);
    if (!text) add("knowledge", `Note ${index + 1}: the text is empty.`, target);
    if (title.length > limits.noteTitle) add("knowledge", `Note ${index + 1}: the title is longer than ${limits.noteTitle} characters.`, target);
    if (text.length > limits.noteText) add("knowledge", `Note ${index + 1}: the text is longer than ${limits.noteText} characters.`, target);
  });

  for (const [key, text] of filledServices(content.services)) {
    if (clean(text).length > limits.serviceNotes) add("knowledge", `Service notes for ${key}: longer than ${limits.serviceNotes} characters.`, { type: "service", id: key });
  }

  for (const entry of catalog) {
    if (!has(content.messages, entry.key)) continue;
    for (const problem of messageProblems(entry, content.messages[entry.key])) {
      add("messages", `${messagePrefix(entry, groups)}: ${problem}`, { type: "message", id: entry.key });
    }
  }

  if (fields.length) for (const problem of settingsProblems(resolveSettings(content.settings, fields, defaults))) add("rules", problem);
  return problems;
};

/** Which tab a server error belongs to (errors are plain sentences, see content.js). */
export const errorTab = (error, { catalog = [], groups = [], fields = [] } = {}) => {
  const text = String(error || "");
  if (/^(FAQ \d+|There are \d+ FAQs|Note \d+|There are \d+ notes|Service notes)/.test(text)) return "knowledge";
  if (/^The instructions/.test(text)) return "teach";
  if (catalog.some((entry) => text.startsWith(`${messagePrefix(entry, groups)}`))) return "messages";
  if (/^The times do not fit|second alert/i.test(text) || fields.some((field) => text.startsWith(`"${field.label}"`))) return "rules";
  return "overview";
};

const capitalize = (text) => (text ? text[0].toUpperCase() + text.slice(1) : text);

/** Server errors about one message, without the "label (group)" part. */
export const messageErrorsFor = (entry, groups, errors = []) => {
  const prefix = messagePrefix(entry, groups);
  return errors
    .filter((error) => String(error).startsWith(prefix))
    .map((error) => {
      const rest = String(error).slice(prefix.length);
      return rest.startsWith(":") ? capitalize(rest.slice(1).trim()) : `This text ${rest.trim()}`;
    });
};

/** Server errors about FAQ or note number `index` (0-based), without the "FAQ 3:" part. */
export const itemErrorsFor = (kind, index, errors = []) => {
  const re = kind === "faq" ? new RegExp(`^FAQ ${index + 1}:\\s*`) : new RegExp(`^Note ${index + 1}(?: \\(".*?"\\))?:\\s*`);
  return errors.filter((error) => re.test(String(error))).map((error) => capitalize(String(error).replace(re, "")));
};

// ---------------------------------------------------------------- AI helper changes

const findItem = (items, change, textOf) => {
  if (change?.key) {
    const byId = items.find((item) => item.id === change.key);
    if (byId) return byId;
  }
  const hints = [change?.label, change?.before, change?.after].map(lower).filter(Boolean);
  return (
    items.find((item) => {
      const text = lower(textOf(item));
      return text && hints.some((hint) => hint === text || (text.length >= 8 && hint.includes(text)));
    }) || null
  );
};

const applyListChange = (content, listKey, change, proposedList, textOf) => {
  const list = content[listKey];
  if (change.action === "remove") {
    const target = findItem(list, change, textOf);
    return target ? { ...content, [listKey]: list.filter((item) => item.id !== target.id) } : null;
  }
  const next = findItem(proposedList, change, textOf);
  if (!next) return null;
  const existing =
    list.find((item) => item.id === next.id) ||
    findItem(list, { label: textOf(next) }, textOf) ||
    (change.action === "update" && change.before ? findItem(list, { label: change.before }, textOf) : null);
  if (existing) return { ...content, [listKey]: list.map((item) => (item.id === existing.id ? { ...next, id: existing.id } : item)) };
  return { ...content, [listKey]: [...list, { ...next }] };
};

/**
 * Applies one change the AI helper proposed to the editor's content, taking the new value from the
 * AI's proposed content. → the new content, or null when the change cannot be found on its own.
 */
export const applyChange = (content, change, proposedRaw) => {
  const proposed = normalizeContent(proposedRaw);
  const key = change?.key;
  switch (change?.type) {
    case "instructions":
      return { ...content, instructions: proposed.instructions };
    case "faq":
      return applyListChange(content, "faqs", change, proposed.faqs, (faq) => faq.question);
    case "note":
      return applyListChange(content, "notes", change, proposed.notes, (note) => note.title);
    case "service": {
      if (!key) return null;
      const services = { ...content.services };
      if (change.action === "remove" || !clean(proposed.services[key])) delete services[key];
      else services[key] = proposed.services[key];
      return { ...content, services };
    }
    case "message": {
      if (!key) return null;
      const messages = { ...content.messages };
      if (change.action === "remove" || change.action === "reset" || !clean(proposed.messages[key])) delete messages[key];
      else messages[key] = proposed.messages[key];
      return { ...content, messages };
    }
    case "setting": {
      if (!key) return null;
      const settings = { ...content.settings };
      if (change.action !== "reset" && has(proposed.settings, key)) settings[key] = proposed.settings[key];
      else delete settings[key];
      return { ...content, settings };
    }
    default:
      return null;
  }
};

/** Shows a change's before/after value in plain words. */
export const changeValueText = (change, value, fields = []) => {
  if (value === undefined || value === null || value === "") return "";
  if (change?.type === "setting" && typeof value !== "string") {
    // The server already sends settings as text ("10:00", "On"); raw values are formatted here.
    const field = fields.find((item) => item.key === change.key);
    if (field) return formatSettingValue(field, value);
  }
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.join(", ");
  if (isMap(value)) return Object.values(value).filter((item) => typeof item === "string").join("\n");
  return String(value);
};

/**
 * Word-level difference between two texts → [{ type: "same"|"add"|"del", text }]. Very long texts
 * come back as one removed and one added part.
 */
export const wordDiff = (beforeRaw, afterRaw) => {
  const before = String(beforeRaw ?? "");
  const after = String(afterRaw ?? "");
  if (before === after) return before ? [{ type: "same", text: before }] : [];
  const a = before.split(/(\s+)/).filter(Boolean);
  const b = after.split(/(\s+)/).filter(Boolean);
  if (a.length * b.length > 400000) {
    return [before && { type: "del", text: before }, after && { type: "add", text: after }].filter(Boolean);
  }
  const rows = a.length + 1;
  const cols = b.length + 1;
  const table = new Uint32Array(rows * cols);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i * cols + j] = a[i] === b[j] ? table[(i + 1) * cols + j + 1] + 1 : Math.max(table[(i + 1) * cols + j], table[i * cols + j + 1]);
    }
  }
  const parts = [];
  const push = (type, text) => {
    const last = parts[parts.length - 1];
    if (last && last.type === type) last.text += text;
    else parts.push({ type, text });
  };
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push("same", a[i]);
      i += 1;
      j += 1;
    } else if (table[(i + 1) * cols + j] >= table[i * cols + j + 1]) {
      push("del", a[i]);
      i += 1;
    } else {
      push("add", b[j]);
      j += 1;
    }
  }
  while (i < a.length) push("del", a[i++]);
  while (j < b.length) push("add", b[j++]);
  return parts;
};

// ---------------------------------------------------------------- checklist and dates

/** Used only when the server's checklist did not load. */
export const fallbackChecklist = (content, { live = null, labVisited = false, catalog = [] } = {}) => {
  const stats = localStats(content, catalog);
  return [
    { id: "style", label: "Describe how the AI PM should write", done: stats.instructionsChars >= 40, hint: "Tone, habits, how short to keep messages.", tab: "teach" },
    { id: "faqs", label: "Add the questions people ask (5 or more FAQs)", done: stats.faqs >= 5, hint: "Answers the AI PM may give clients and experts.", tab: "knowledge" },
    { id: "notes", label: "Explain how Catalance works in a note", done: stats.notes >= 1, hint: "Process, change rounds, what a project manager does.", tab: "knowledge" },
    { id: "services", label: "Add notes for at least one kind of project", done: stats.services >= 1, hint: "Website, SEO, social media…", tab: "knowledge" },
    { id: "lab", label: "Try your changes in the Test lab", done: labVisited, hint: "Runs the real AI PM on a sample project. Nothing is sent.", tab: "lab" },
    { id: "publish", label: "Publish your first version", done: Boolean(live), hint: "The AI PM uses it within 30 seconds.", tab: "overview" },
  ];
};

export const formatWhen = (value) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
};

export const formatAgo = (value, now = Date.now()) => {
  if (!value) return "";
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return "";
  const minutes = Math.round((now - time) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? "" : "s"} ago`;
  return formatWhen(value);
};
