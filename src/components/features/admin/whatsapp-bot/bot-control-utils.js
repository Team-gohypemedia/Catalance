// Helpers shared by the WhatsApp Bot Control page and its editors.
// Server side: backend/src/modules/whatsapp-agent/brain/{messages,settings,content}.js

export const MULTI_LINE_KINDS = new Set(["text", "body", "line"]);
const PLACEHOLDER_RE = /\{([^{}\s]{1,40})\}/g;

// ---------------------------------------------------------------- messages

// A text in another language is stored under "hinglish:<key>" / "hi:<key>" (backend brain/messages.js):
// the team's own Hinglish (or Hindi) text of that message. Without one, the built-in translation is sent.
export const MESSAGE_LANGUAGES = [
  { id: "en", label: "English" },
  { id: "hinglish", label: "Hinglish" },
  { id: "hi", label: "Hindi" },
];
const LANGUAGE_KEY_RE = /^(hinglish|hi):(.+)$/;

/** "hinglish:menu.btn_new" → { lang: "hinglish", key: "menu.btn_new" }; a plain key → { lang: "en", key }. */
export const splitLanguageKey = (raw) => {
  const match = LANGUAGE_KEY_RE.exec(String(raw ?? ""));
  return match ? { lang: match[1], key: match[2] } : { lang: "en", key: String(raw ?? "") };
};

/**
 * A catalog entry as edited in a language: English is the entry itself; Hinglish / Hindi use the key
 * "<lang>:<key>" and the built-in translation as their text (the English text when there is none).
 */
export const entryInLanguage = (entry, lang = "en") => {
  if (lang === "en" || !entry) return entry;
  const translated = String(entry[lang] || "");
  return { ...entry, key: `${lang}:${entry.key}`, baseKey: entry.key, text: translated || entry.text, translated: Boolean(translated), lang };
};

/** The text the bot sends for a catalog entry: the admin's change, else the built-in text. */
export const currentText = (entry, messages) =>
  Object.prototype.hasOwnProperty.call(messages || {}, entry.key) ? messages[entry.key] : entry.text;

/** Problems the server would refuse, shown while typing. */
export const messageProblems = (entry, value) => {
  const problems = [];
  const text = String(value ?? "");
  if (text.trim().length > entry.max) problems.push(`${text.trim().length} characters; WhatsApp allows ${entry.max} here.`);
  if (!MULTI_LINE_KINDS.has(entry.kind) && text.includes("\n")) problems.push("Must be one line.");
  const vars = entry.vars || [];
  const unknown = [...new Set([...text.matchAll(PLACEHOLDER_RE)].map((m) => m[1]).filter((name) => !vars.includes(name)))];
  if (unknown.length) {
    problems.push(
      `${unknown.map((n) => `{${n}}`).join(", ")} ${unknown.length === 1 ? "is" : "are"} not filled in here.${
        vars.length ? ` You can use ${vars.map((n) => `{${n}}`).join(", ")}.` : ""
      }`,
    );
  }
  return problems;
};

/**
 * The changes the server would keep: known keys whose text differs from the built-in one.
 * An empty text means "built-in" unless the text is optional (then it hides that part).
 */
export const effectiveMessages = (messages, catalog = []) => {
  const byKey = new Map(catalog.map((entry) => [entry.key, entry]));
  const kept = {};
  for (const [key, raw] of Object.entries(messages || {})) {
    const { lang, key: baseKey } = splitLanguageKey(key);
    const entry = byKey.get(baseKey);
    if (!entry || typeof raw !== "string") continue;
    const text = raw.trim();
    // A Hinglish / Hindi text equal to the built-in translation is no change (as on the server).
    const builtIn = lang === "en" ? entry.text : entry[lang] || "";
    if (text === String(builtIn || "").trim()) continue;
    if (!text && !entry.optional) continue;
    kept[key] = text;
  }
  return kept;
};

/** Changed messages that the server would refuse. */
export const messagesWithProblems = (messages, catalog = []) => {
  const byKey = new Map(catalog.map((entry) => [entry.key, entry]));
  return Object.entries(messages || {}).filter(([key, value]) => {
    const entry = byKey.get(splitLanguageKey(key).key);
    return entry && messageProblems(entry, value).length > 0;
  }).length;
};

// ---------------------------------------------------------------- settings

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// ---------------------------------------------------------------- "Start a project runs on"

export const ENGINE_MODES = ["bot_control", "test_numbers", "sales_bot"];

/**
 * A test number as the server keeps it (brain/settings.js normalizeTestNumber): digits with the
 * country code; an Indian 10-digit mobile number gets 91 in front. "" when it is not a phone number.
 */
export const normalizeTestNumber = (raw) => {
  let digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) return /^[6-9]/.test(digits) ? `91${digits}` : "";
  return digits.length >= 11 && digits.length <= 15 ? digits : "";
};

/** The engine setting as { mode, numbers }, also from an old plain value ("sales_bot"). */
export const engineSetting = (value) => {
  const mode = String(isPlainObject(value) ? value.mode : value ?? "").trim();
  return {
    mode: ENGINE_MODES.includes(mode) ? mode : "bot_control",
    numbers: isPlainObject(value) && Array.isArray(value.numbers) ? value.numbers.map((n) => String(n ?? "")) : [],
  };
};

/** The test numbers as the server keeps them: valid, one per number (the last 10 digits decide). */
const keptEngineNumbers = (numbers = []) => {
  const kept = [];
  for (const raw of numbers) {
    const number = normalizeTestNumber(raw);
    if (number && !kept.some((entry) => entry.slice(-10) === number.slice(-10))) kept.push(number);
  }
  return kept;
};

/** Complete settings: the defaults with the stored (changed) sections on top. */
export const completeSettings = (stored, defaults) => {
  const base = JSON.parse(JSON.stringify(defaults || {}));
  for (const [key, value] of Object.entries(stored || {})) {
    if (!(key in base)) continue;
    base[key] = isPlainObject(value) && isPlainObject(base[key]) ? { ...base[key], ...value } : value;
  }
  if ("engine" in base) base.engine = engineSetting(base.engine);
  return base;
};

/** Same value regardless of key order. */
export const stableJson = (value) => {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (isPlainObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
};

/** Settings in the shape the server keeps them (test numbers as digits, no empty lines). */
export const comparableSettings = (settings) => {
  if (!isPlainObject(settings)) return settings || {};
  const next = { ...settings };
  if (isPlainObject(settings.rollout)) {
    const numbers = (settings.rollout.numbers || []).map((n) => String(n ?? "").replace(/\D/g, "")).filter(Boolean);
    next.rollout = { ...settings.rollout, numbers };
  }
  if ("engine" in settings) {
    const engine = engineSetting(settings.engine);
    next.engine = { mode: engine.mode, numbers: keptEngineNumbers(engine.numbers) };
  }
  return next;
};

/** Setting sections that differ from the built-in behaviour. */
export const changedSettingSections = (settings, defaults) => {
  const current = comparableSettings(settings);
  return Object.keys(defaults || {}).filter((key) => stableJson(current?.[key]) !== stableJson(defaults[key]));
};

/** What the server's "as the server is set up" means right now, in plain words. */
export const serverRolloutText = (server) => {
  if (!server) return "";
  if (!server.agentEnabled) return "the new bot is off for everyone";
  if (server.allowlistSize) return `the new bot is on for ${server.allowlistSize} test number${server.allowlistSize === 1 ? "" : "s"}`;
  return "the new bot is on for everyone";
};

export const rolloutSummary = (settings, server) => {
  const rollout = settings?.rollout || { mode: "server", numbers: [] };
  const numbers = Array.isArray(rollout.numbers) ? rollout.numbers.filter((n) => String(n ?? "").trim()).length : 0;
  if (rollout.mode === "off") return "Everyone gets the old bot";
  if (rollout.mode === "everyone") return "Everyone gets the new bot";
  if (rollout.mode === "numbers") return `New bot for ${numbers} test number${numbers === 1 ? "" : "s"}`;
  const text = serverRolloutText(server);
  return text ? `Server setting: ${text}` : "Server setting";
};

// ---------------------------------------------------------------- preview

/** The visible parts of a WhatsApp message payload. */
export const partsOf = (message = {}) => {
  if (message?.type === "text") return { body: message.text?.body || "" };
  const interactive = message?.interactive || {};
  return {
    header: interactive.header?.text || "",
    body: interactive.body?.text || "",
    footer: interactive.footer?.text || "",
    buttons: (interactive.action?.buttons || []).map((button) => button.reply).filter(Boolean),
    list: interactive.type === "list" ? { button: interactive.action?.button || "Options", sections: interactive.action?.sections || [] } : null,
    cta: interactive.type === "cta_url" ? interactive.action?.parameters?.display_text || "Open" : null,
  };
};

const literalChunks = (template) =>
  String(template || "")
    .split(/\{[^{}\s]{1,40}\}/)
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk.length >= 3);

/**
 * Catalog keys whose text produced this message. Long texts match when every fixed part
 * (between placeholders) appears in the message; buttons, list items, headers and footers
 * match whole.
 */
export const matchMessageKeys = (message, catalog = [], messages = {}) => {
  const parts = partsOf(message);
  const whole = [parts.header, parts.body, parts.footer].filter(Boolean).join("\n");
  const pieces = [
    ...(parts.buttons || []).map((b) => b.title),
    parts.list?.button,
    parts.cta,
    parts.header,
    parts.body,
    parts.footer,
    ...(parts.list?.sections || []).flatMap((s) => [s.title, ...(s.rows || []).flatMap((r) => [r.title, r.description])]),
  ];
  const exact = new Set(pieces.filter(Boolean).map((value) => String(value).trim()));
  const keys = [];
  for (const entry of catalog) {
    const text = String(currentText(entry, messages) || "").trim();
    if (!text) continue;
    if (!text.includes("{")) {
      if (exact.has(text) || (text.length >= 12 && whole.includes(text))) keys.push(entry.key);
      continue;
    }
    const chunks = literalChunks(text);
    if (chunks.join("").length >= 8 && chunks.every((chunk) => whole.includes(chunk))) keys.push(entry.key);
  }
  return keys;
};
