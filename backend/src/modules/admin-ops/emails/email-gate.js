// The gate every automatic email with an emailKey goes through (round 4, E2; Admin → Emails):
//   1. off in Admin → Emails → not sent (reported as handled, so callers do not treat it as a failure);
//   2. the team's subject / text, with the placeholders, replace the code's words;
//   3. repeats are merged: the same email key + the same recipient (+ the same project or chat when there is
//      one) within the window (default 10 minutes, Admin → Emails → "Merge repeated emails within") →
//      the first goes at once, the next ones wait until the window ends and go as ONE email
//      ("3 new quotes received for ..."). Locked emails (codes, password links, receipts) are never
//      delayed, merged or switched off.
//
// The waiting emails are kept in memory and sent by the every-minute cron (cron.service.js →
// flushEmailGroups). A server restart drops the ones waiting at that moment (at most one window of
// repeats; the first of each group has already gone).
//
//   createEmailGate({ getSettings, send, now?, logger? })
//     .deliver(payload)   payload = sendEmail's input + emailKey, emailVars?, groupScope?  → boolean
//     .flushDue()         → number of emails sent
//     .pending()          → [{ key, to, count, until }]   (tests / admin)

import { emailCatalogEntry } from "./catalog.js";
import { isEmailEnabled } from "./email-settings.js";
import { clip, escapeHtml, htmlToText, renderPlaceholders, stripEmojis, textToHtml } from "./email-text.js";

const MINUTE = 60 * 1000;
const MAX_GROUP_ITEMS = 50;

const lower = (value) => String(value ?? "").trim().toLowerCase();

// round 6 (R3): a placeholder the email cannot do without (the reset or meeting link) is added at the end when
// the team's text leaves it out.
export const withRequired = (template, item) => {
  let text = String(template ?? "");
  for (const name of item?.required || []) if (!text.includes(`{${name}}`)) text = `${text.trimEnd()}\n\n{${name}}`;
  return text;
};
const toList = (to) => (Array.isArray(to) ? to.map(lower).sort().join(",") : lower(to));

export const groupKeyOf = ({ emailKey, to, groupScope = null }) => `${emailKey}|${toList(to)}|${groupScope ? String(groupScope) : ""}`;

export const createEmailGate = ({ getSettings, send, now = () => Date.now(), logger = console } = {}) => {
  const groups = new Map(); // groupKey → { key, to, scope, until, items: [payload] }

  const settingsNow = async () => {
    try {
      return (await getSettings()) || {};
    } catch {
      return {};
    }
  };

  const varsOf = (payload) => {
    const message = payload.text ? String(payload.text) : htmlToText(payload.html || "");
    return {
      name: "there",
      project: "",
      ...(payload.emailVars || {}),
      subject: payload.subject || "",
      message,
    };
  };

  /** The team's words (subject / text) on one email. */
  const applyWords = (payload, item, conf) => {
    if (!item || !item.editable || !conf) return payload; // round 6 (R3): a locked email may be editable
    const vars = varsOf(payload);
    const next = { ...payload };
    if (conf.subject) next.subject = renderPlaceholders(conf.subject, vars);
    if (conf.text) {
      const text = renderPlaceholders(withRequired(conf.text, item), vars);
      next.text = text;
      next.html = textToHtml(text);
      next.rawHtml = false;
      next.title = next.subject;
    }
    return next;
  };

  const strip = (payload) => ({
    ...payload,
    subject: stripEmojis(payload.subject),
    ...(payload.title ? { title: stripEmojis(payload.title) } : {}),
    ...(payload.text ? { text: stripEmojis(payload.text) } : {}),
  });

  const sendSafe = async (payload) => {
    const rest = { ...payload };
    delete rest.emailKey;
    delete rest.emailVars;
    delete rest.groupScope;
    if (payload.emailKey) rest.logKey = payload.emailKey; // round 8 (P3): the email health log keeps the key
    try {
      return Boolean(await send(strip(rest)));
    } catch (error) {
      logger?.warn?.(`[emails] ${payload.emailKey || "email"} not sent:`, error?.message || error);
      return false;
    }
  };

  /** One merged email for a group. */
  const mergedEmail = (group, conf, item) => {
    const items = group.items;
    const first = items[0];
    const vars = { ...varsOf(first), count: items.length };
    const template = conf?.groupSubject || item?.groupSubject || "{count} updates: {subject}";
    const subject = renderPlaceholders(template, vars).replace(/\s+/g, " ").trim() || `${items.length} updates from Catalance`;
    const lines = items.map((entry) => clip(entry.text ? entry.text : htmlToText(entry.html || "") || entry.subject, 300));
    const intro = vars.name && vars.name !== "there" ? `Hi ${vars.name},` : "Hi,";
    const text = [intro, "", `Here are ${items.length} updates from the last few minutes:`, "", ...lines.map((line) => `- ${line}`)].join("\n");
    const html = `<p>${escapeHtml(intro)}</p><p>Here are ${items.length} updates from the last few minutes:</p><ul>${lines
      .map((line) => `<li>${escapeHtml(line)}</li>`)
      .join("")}</ul>`;
    return { to: first.to, replyTo: first.replyTo || null, subject, title: subject, text, html, emailKey: first.emailKey };
  };

  const deliver = async (payload = {}) => {
    const key = String(payload.emailKey || "").trim();
    const item = emailCatalogEntry(key);
    if (!key || !item) return sendSafe(payload);
    if (item.locked && !item.editable) return sendSafe(payload);

    const settings = await settingsNow();
    // round 6 (R3): locked but editable (password reset): the team's words, never off, never merged or delayed
    if (item.locked) return sendSafe(applyWords(payload, item, settings?.emails?.[key] || null));
    if (!isEmailEnabled(settings, key)) {
      logger?.info?.(`[emails] ${key} is switched off in Admin → Emails: not sent.`);
      return true;
    }
    const conf = settings?.emails?.[key] || null;
    const ready = applyWords(payload, item, conf);

    const windowMinutes = Number.isFinite(Number(settings?.groupWindowMinutes)) ? Number(settings.groupWindowMinutes) : 10;
    const canGroup = item.groupable && conf?.group !== false && windowMinutes > 0 && ready.to;
    if (!canGroup) return sendSafe(ready);

    const at = now();
    const groupKey = groupKeyOf({ emailKey: key, to: ready.to, groupScope: ready.groupScope });
    const open = groups.get(groupKey);
    if (open) {
      if (at < open.until) {
        if (open.items.length < MAX_GROUP_ITEMS) open.items.push(ready);
        return true;
      }
      // The window ended and the cron has not run yet: this one joins what waits, sent as one email now.
      if (open.items.length) {
        open.items.push(ready);
        await flushGroup(groupKey, open, settings);
        return true;
      }
      groups.delete(groupKey);
    }
    groups.set(groupKey, { key, to: ready.to, scope: ready.groupScope || null, until: at + windowMinutes * MINUTE, items: [] });
    return sendSafe(ready);
  };

  const flushGroup = async (groupKey, group, settings) => {
    const items = group.items;
    group.items = [];
    if (!items.length) {
      groups.delete(groupKey);
      return 0;
    }
    const item = emailCatalogEntry(group.key);
    const conf = settings?.emails?.[group.key] || null;
    // Still a stream: keep one window open so the next repeats are merged too.
    const windowMinutes = Number.isFinite(Number(settings?.groupWindowMinutes)) ? Number(settings.groupWindowMinutes) : 10;
    group.until = now() + Math.max(1, windowMinutes) * MINUTE;
    if (items.length === 1) {
      await sendSafe(items[0]);
      return 1;
    }
    await sendSafe(mergedEmail({ ...group, items }, conf, item));
    return 1;
  };

  const flushDue = async () => {
    const at = now();
    const due = [...groups.entries()].filter(([, group]) => group.until <= at);
    if (!due.length) return 0;
    const settings = await settingsNow();
    let sent = 0;
    for (const [groupKey, group] of due) {
      if (!groups.has(groupKey)) continue;
      sent += await flushGroup(groupKey, group, settings);
    }
    return sent;
  };

  const pending = () =>
    [...groups.values()].filter((group) => group.items.length).map((group) => ({ key: group.key, to: group.to, count: group.items.length, until: new Date(group.until).toISOString() }));

  return { deliver, flushDue, pending, _groups: groups };
};

// ---- the shared gate (real settings and the real sender) --------------------------------------------------

let shared = null;
export const getEmailGate = () => {
  if (!shared) {
    shared = createEmailGate({
      getSettings: async () => (await import("./email-settings.js")).getEmailSettingsStore().current(),
      send: async (payload) => (await import("../../../lib/email-service.js")).sendEmailNow(payload),
    });
  }
  return shared;
};
export const setEmailGateForTesting = (gate) => {
  shared = gate;
};

/** The every-minute cron: send the merged emails whose window ended. Never throws. */
export const flushEmailGroups = async () => {
  try {
    return await getEmailGate().flushDue();
  } catch (error) {
    console.warn("[emails] merged emails not sent:", error?.message || error);
    return 0;
  }
};
