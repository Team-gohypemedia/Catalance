// Admin → Emails settings (round 4, E2): one row of whatsapp_bot_settings, key "email_settings", with
// Save / History / Restore (versioned-setting.js).
//
// value: {
//   groupWindowMinutes: 10,            // 0 = never merge; max 120
//   emails: { "<catalog key>": { enabled?, subject?, text?, group?, groupSubject? } }
// }
// Only catalog keys are kept. A field left out means "as the code sends it" (enabled = the catalog default).
// Locked emails (codes, password links, receipts) cannot be switched off; their words are kept only when the
// catalog marks them editable (round 6: the password reset email). Emails sent outside sendEmail keep no settings.
// Emojis are removed from every subject and text the team saves.

import { EMAIL_CATALOG, emailCatalogEntry } from "./catalog.js";
import { stripEmojis } from "./email-text.js";
import { createVersionedSetting, realPrisma } from "../versioned-setting.js";

export const EMAIL_SETTINGS_KEY = "email_settings";
export const DEFAULT_GROUP_WINDOW_MINUTES = 10;
export const MAX_GROUP_WINDOW_MINUTES = 120;
const MAX_SUBJECT = 200;
const MAX_TEXT = 5000;

const cleanLine = (value, max) => {
  if (typeof value !== "string") return undefined;
  const text = stripEmojis(value).replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : undefined;
};
const cleanText = (value, max) => {
  if (typeof value !== "string") return undefined;
  const text = stripEmojis(value).replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").trim();
  return text ? text.slice(0, max) : undefined;
};

export const normalizeEmailSettings = (raw) => {
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const minutes = Number(value.groupWindowMinutes);
  const groupWindowMinutes =
    Number.isFinite(minutes) && minutes >= 0 ? Math.min(MAX_GROUP_WINDOW_MINUTES, Math.round(minutes)) : DEFAULT_GROUP_WINDOW_MINUTES;
  const emails = {};
  const source = value.emails && typeof value.emails === "object" && !Array.isArray(value.emails) ? value.emails : {};
  for (const [key, conf] of Object.entries(source)) {
    const item = emailCatalogEntry(key);
    if (!item || !item.editable || !conf || typeof conf !== "object") continue; // round 6 (R3): editable, not "not locked"
    const next = {};
    if (typeof conf.enabled === "boolean" && !item.locked) next.enabled = conf.enabled;
    const subject = cleanLine(conf.subject, MAX_SUBJECT);
    if (subject) next.subject = subject;
    const text = cleanText(conf.text, MAX_TEXT);
    if (text) next.text = text;
    if (item.groupable && typeof conf.group === "boolean") next.group = conf.group;
    const groupSubject = item.groupable ? cleanLine(conf.groupSubject, MAX_SUBJECT) : undefined;
    if (groupSubject) next.groupSubject = groupSubject;
    if (Object.keys(next).length) emails[key] = next;
  }
  return { groupWindowMinutes, emails };
};

/** Is this email on (locked ones always are)? */
export const isEmailEnabled = (settings, key) => {
  const item = emailCatalogEntry(key);
  if (!item) return true;
  if (item.locked) return true;
  const conf = settings?.emails?.[key];
  return typeof conf?.enabled === "boolean" ? conf.enabled : item.defaultEnabled;
};

/** The admin screen's list: every catalog entry with its saved state. */
export const describeEmails = (settings) =>
  EMAIL_CATALOG.map((item) => {
    const conf = settings?.emails?.[item.key] || {};
    return {
      ...item,
      enabled: isEmailEnabled(settings, item.key),
      subject: conf.subject || "",
      text: conf.text || "",
      group: item.groupable ? conf.group !== false : false,
      groupSubject: conf.groupSubject || "",
    };
  });

let shared = null;
export const getEmailSettingsStore = () => {
  if (!shared) shared = createVersionedSetting({ key: EMAIL_SETTINGS_KEY, normalize: normalizeEmailSettings, getPrisma: realPrisma });
  return shared;
};
export const setEmailSettingsStoreForTesting = (store) => {
  shared = store;
};
