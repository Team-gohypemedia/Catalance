// round 8 (P3): WhatsApp spend (Admin → WhatsApp Analytics → Analytics and spend).
//
// What Meta charges for: template messages only (marketing, utility, authentication). Cata's replies inside the
// 24 hour window (session messages: text, buttons, lists, images) are free, and since July 2025 a utility
// template sent while the chat is open (the person wrote in the last 24 hours) is free too. So the spend is:
//   every template send, grouped by template name and category, per day (India time), priced with the rate of
//   its category. Rates are admin-editable (Save, History, Restore).
//
// The category of a template: Meta's own category when the approved template list can be read
// (WHATSAPP_WABA_ID + WHATSAPP_ACCESS_TOKEN, the round 2 template manager), else the admin's map, else
// "authentication" for the OTP template and "utility" for the rest. catalance_notification is Marketing (Meta
// moved it). When Meta sent its billing flag for a message (webhook statuses[].pricing, saved on the message),
// that flag wins: billable or not, and the category Meta billed.
//
// Older messages did not save their template name: OTP rows count as the OTP template, notification rows as the
// default notification template (marked "name not saved").
//
// Optional: Meta's own numbers (pricing_analytics of the WhatsApp Business Account), read on request; when Meta
// refuses, the page says why in plain words and the figures stay labelled "estimate from template sends".
// No token is ever printed or returned.

import { createVersionedSetting, realPrisma } from "../versioned-setting.js";

export const WHATSAPP_SPEND_SETTINGS_KEY = "whatsapp_spend_settings";
export const PAID_CATEGORIES = Object.freeze(["marketing", "utility", "authentication"]);
export const CATEGORY_LABELS = Object.freeze({
  marketing: "Marketing",
  utility: "Utility",
  authentication: "Authentication",
  service: "Replies in the 24 hour window (free)",
});
// Before round 8 the page used these per-message rates (₹); they stay the defaults until the admin edits them.
export const DEFAULT_SPEND_SETTINGS = Object.freeze({
  rates: Object.freeze({ marketing: 0.75, utility: 0.3, authentication: 0.15 }),
  templates: Object.freeze({ catalance_notification: "marketing" }),
  freeUtilityInWindow: true,
});
export const MAX_RATE_INR = 100;
const MAX_TEMPLATES = 200;
const DAY = 24 * 60 * 60 * 1000;
const IST_OFFSET_MS = 330 * 60 * 1000;

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;
const round4 = (value) => Math.round((Number(value) || 0) * 10000) / 10000;

export const cleanTemplateName = (value) => {
  const name = String(value ?? "").trim().toLowerCase();
  return /^[a-z0-9_]{1,120}$/.test(name) ? name : "";
};

const cleanCategory = (value) => {
  const category = String(value ?? "").trim().toLowerCase();
  return PAID_CATEGORIES.includes(category) ? category : "";
};

export const normalizeSpendSettings = (raw) => {
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const rawRates = value.rates && typeof value.rates === "object" && !Array.isArray(value.rates) ? value.rates : {};
  const rates = {};
  for (const category of PAID_CATEGORIES) {
    const rate = Number(rawRates[category]);
    rates[category] = Number.isFinite(rate) && rate >= 0 && rawRates[category] !== "" && rawRates[category] !== null ? Math.min(MAX_RATE_INR, round4(rate)) : DEFAULT_SPEND_SETTINGS.rates[category];
  }
  const source = value.templates && typeof value.templates === "object" && !Array.isArray(value.templates) ? value.templates : DEFAULT_SPEND_SETTINGS.templates;
  const templates = {};
  for (const [rawName, rawCategory] of Object.entries(source)) {
    if (Object.keys(templates).length >= MAX_TEMPLATES) break;
    const name = cleanTemplateName(rawName);
    const category = cleanCategory(rawCategory);
    if (name && category) templates[name] = category;
  }
  return {
    rates,
    templates,
    freeUtilityInWindow: typeof value.freeUtilityInWindow === "boolean" ? value.freeUtilityInWindow : DEFAULT_SPEND_SETTINGS.freeUtilityInWindow,
  };
};

/** "2027-01-02" in India time. */
export const istDayKey = (value) => {
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return "";
  return new Date(time + IST_OFFSET_MS).toISOString().slice(0, 10);
};

const phoneOf = (value) => {
  const digits = String(value ?? "").replace(/\D/g, "").replace(/^0+/, "");
  return /^[6-9]\d{9}$/.test(digits) ? `91${digits}` : digits;
};

const payloadOf = (message) => (message?.rawPayload && typeof message.rawPayload === "object" && !Array.isArray(message.rawPayload) ? message.rawPayload : {});

/** A template message (the only kind Meta charges for)? */
export const isTemplateSend = (message) => {
  if (String(message?.direction || "").toUpperCase() !== "OUTBOUND") return false;
  const type = String(message?.messageType || "").toLowerCase();
  return type === "otp" || type === "notification" || type === "template" || Boolean(cleanTemplateName(payloadOf(message).template));
};

/** The template's name: saved on the message since round 8; older rows get the one they most likely used. */
export const templateNameOf = (message, { otpTemplateName = "", defaultNotificationTemplate = "" } = {}) => {
  const saved = cleanTemplateName(payloadOf(message).template);
  if (saved) return { name: saved, saved: true };
  if (String(message?.messageType || "").toLowerCase() === "otp") return { name: cleanTemplateName(otpTemplateName) || "otp_template", saved: false };
  return { name: cleanTemplateName(defaultNotificationTemplate) || "catalance_notification_v2", saved: false };
};

/** Meta's template list → Map(name → category). */
export const metaCategoryMap = (templates) => {
  if (!Array.isArray(templates)) return null;
  const map = new Map();
  for (const template of templates) {
    const name = cleanTemplateName(template?.name);
    const category = cleanCategory(template?.category);
    if (name && category && !map.has(name)) map.set(name, category);
  }
  return map;
};

/** The category of one template and where it came from: meta | admin | default. */
export const resolveTemplateCategory = ({ name, messageType = "notification", metaCategories = null, settings = DEFAULT_SPEND_SETTINGS } = {}) => {
  const clean = cleanTemplateName(name);
  if (clean && metaCategories?.get?.(clean)) return { category: metaCategories.get(clean), source: "meta" };
  if (clean && settings?.templates?.[clean]) return { category: settings.templates[clean], source: "admin" };
  return { category: String(messageType).toLowerCase() === "otp" ? "authentication" : "utility", source: "default" };
};

/** Meta's billing flag saved from the webhook (statuses[].pricing), or null. */
export const metaPricingOf = (message) => {
  const pricing = payloadOf(message).pricing;
  if (!pricing || typeof pricing !== "object" || typeof pricing.billable !== "boolean") return null;
  return { billable: pricing.billable, category: String(pricing.category || "").toLowerCase() || null };
};

const rateFor = (rates, category) => {
  const clean = String(category || "").toLowerCase();
  if (Number.isFinite(rates?.[clean])) return rates[clean];
  const base = clean.split("_")[0];
  return Number.isFinite(rates?.[base]) ? rates[base] : 0;
};

/** Sorted inbound times per phone, for "did the person write in the 24 hours before this send?". */
const inboundIndex = (messages) => {
  const index = new Map();
  for (const message of messages || []) {
    if (String(message?.direction || "").toUpperCase() !== "INBOUND") continue;
    const phone = phoneOf(message.fromPhone);
    const at = new Date(message.createdAt).getTime();
    if (!phone || !Number.isFinite(at)) continue;
    if (!index.has(phone)) index.set(phone, []);
    index.get(phone).push(at);
  }
  for (const list of index.values()) list.sort((a, b) => a - b);
  return index;
};

const wroteWithin24h = (index, phone, at) => {
  const list = index.get(phone);
  if (!list?.length) return false;
  let lo = 0;
  let hi = list.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid] < at) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best >= 0 && at - list[best] <= DAY;
};

/**
 * The cost of every outbound message and the spend tables.
 *   messages: the period's whatsapp_messages rows (both directions)
 *   earlierInbound: inbound rows of the 24 hours before the period (for the open-chat rule)
 * → { perMessage: Map(id → entry), totals, byTemplate, byCategory, byDay, rates, metaFlagged, unsavedNames }
 *   entry = { template, templateSaved, category, categorySource, paid, costInr, free: null | "session" | "open_chat" | "meta" }
 */
export const buildWhatsappSpend = ({
  messages = [],
  earlierInbound = [],
  settings: rawSettings = null,
  metaCategories = null,
  otpTemplateName = "",
  defaultNotificationTemplate = "",
} = {}) => {
  const settings = normalizeSpendSettings(rawSettings);
  const index = inboundIndex([...(earlierInbound || []), ...(messages || [])]);
  const perMessage = new Map();
  const templates = new Map();
  const categories = new Map(PAID_CATEGORIES.map((category) => [category, { category, label: CATEGORY_LABELS[category], rateInr: settings.rates[category], sends: 0, paid: 0, free: 0, costInr: 0 }]));
  const days = new Map();
  const totals = { templateSends: 0, paid: 0, free: 0, freeReplies: 0, costInr: 0 };
  let metaFlagged = 0;
  let unsavedNames = 0;

  for (const message of messages || []) {
    if (String(message?.direction || "").toUpperCase() !== "OUTBOUND") continue;
    if (!isTemplateSend(message)) {
      totals.freeReplies += 1;
      perMessage.set(message.id, { template: null, templateSaved: false, category: "service", categorySource: "session", paid: false, costInr: 0, free: "session" });
      continue;
    }
    const at = new Date(message.createdAt).getTime();
    const { name, saved } = templateNameOf(message, { otpTemplateName, defaultNotificationTemplate });
    if (!saved) unsavedNames += 1;
    const resolved = resolveTemplateCategory({ name, messageType: message.messageType, metaCategories, settings });
    const meta = metaPricingOf(message);
    let category = resolved.category;
    let categorySource = resolved.source;
    let paid;
    let free = null;
    if (meta) {
      metaFlagged += 1;
      if (meta.category && meta.category !== "service") {
        category = cleanCategory(meta.category) || meta.category;
        categorySource = "meta_billing";
      }
      paid = meta.billable;
      if (!paid) free = "meta";
    } else if (category === "utility" && settings.freeUtilityInWindow && wroteWithin24h(index, phoneOf(message.toPhone), at)) {
      paid = false;
      free = "open_chat";
    } else paid = true;
    const costInr = paid ? rateFor(settings.rates, category) : 0;
    perMessage.set(message.id, { template: name, templateSaved: saved, category, categorySource, paid, costInr, free });

    totals.templateSends += 1;
    if (paid) totals.paid += 1;
    else totals.free += 1;
    totals.costInr += costInr;

    const templateKey = `${name}|${category}`;
    if (!templates.has(templateKey)) templates.set(templateKey, { template: name, category, categorySource, nameSaved: saved, sends: 0, paid: 0, free: 0, costInr: 0 });
    const t = templates.get(templateKey);
    t.sends += 1;
    t.nameSaved = t.nameSaved || saved;
    if (paid) t.paid += 1;
    else t.free += 1;
    t.costInr += costInr;

    if (!categories.has(category)) categories.set(category, { category, label: CATEGORY_LABELS[category] || category, rateInr: rateFor(settings.rates, category), sends: 0, paid: 0, free: 0, costInr: 0 });
    const c = categories.get(category);
    c.sends += 1;
    if (paid) c.paid += 1;
    else c.free += 1;
    c.costInr += costInr;

    const day = istDayKey(message.createdAt);
    if (!days.has(day)) days.set(day, { date: day, sends: 0, paid: 0, costInr: 0, rows: new Map() });
    const d = days.get(day);
    d.sends += 1;
    if (paid) d.paid += 1;
    d.costInr += costInr;
    if (!d.rows.has(templateKey)) d.rows.set(templateKey, { template: name, category, sends: 0, paid: 0, free: 0, costInr: 0 });
    const row = d.rows.get(templateKey);
    row.sends += 1;
    if (paid) row.paid += 1;
    else row.free += 1;
    row.costInr += costInr;
  }

  const money = (entry) => ({ ...entry, costInr: round2(entry.costInr) });
  return {
    perMessage,
    rates: settings.rates,
    freeUtilityInWindow: settings.freeUtilityInWindow,
    totals: { ...totals, costInr: round2(totals.costInr) },
    byTemplate: [...templates.values()].map(money).sort((a, b) => b.costInr - a.costInr || b.sends - a.sends || a.template.localeCompare(b.template)),
    byCategory: [...categories.values()].map(money),
    byDay: [...days.values()]
      .sort((a, b) => b.date.localeCompare(a.date))
      .map((day) => ({ ...money(day), rows: [...day.rows.values()].map(money).sort((a, b) => b.costInr - a.costInr || a.template.localeCompare(b.template)) })),
    metaFlagged,
    unsavedNames,
  };
};

/** The public part of the spend for the page (no Map). */
export const spendView = (spend, { metaTemplates = { ok: false, error: null } } = {}) => ({
  label: spend.metaFlagged > 0 ? `Estimate from template sends (${spend.metaFlagged} of ${spend.totals.templateSends} use Meta's own billing flag)` : "Estimate from template sends",
  rates: spend.rates,
  freeUtilityInWindow: spend.freeUtilityInWindow,
  totals: spend.totals,
  byTemplate: spend.byTemplate,
  byCategory: spend.byCategory,
  byDay: spend.byDay,
  metaFlagged: spend.metaFlagged,
  unsavedNames: spend.unsavedNames,
  categoriesFromMeta: Boolean(metaTemplates?.ok),
  categoriesNote: metaTemplates?.ok ? "Template categories come from Meta." : `Template categories come from the list below${metaTemplates?.error ? ` (Meta's list could not be read: ${metaTemplates.error})` : ""}.`,
});

// ------------------------------------------------------------------ Meta's template categories (cached)

const CATEGORY_TTL_MS = 10 * 60 * 1000;
let categoryCache = { at: 0, value: null };

/** Meta's approved templates → { ok, map, templates, error }. Cached 10 minutes, never waits more than timeoutMs. */
export const loadMetaTemplateCategories = async ({ list, timeoutMs = 4000, now = () => Date.now(), force = false } = {}) => {
  if (!force && categoryCache.value && now() - categoryCache.at < CATEGORY_TTL_MS) return categoryCache.value;
  let value;
  try {
    const lister = list || (async () => (await import("../../../lib/whatsapp.js")).listApprovedTemplates({ maxPages: 3 }));
    const result = await Promise.race([
      Promise.resolve().then(() => lister()),
      new Promise((resolve) => {
        const timer = setTimeout(() => resolve({ ok: false, error: "Meta took too long to answer." }), timeoutMs);
        timer?.unref?.();
      }),
    ]);
    value = result?.ok
      ? { ok: true, map: metaCategoryMap(result.templates), templates: (result.templates || []).map((t) => ({ name: t.name, category: String(t.category || "").toLowerCase() })), error: null }
      : { ok: false, map: null, templates: [], error: result?.error || "Meta's template list could not be read." };
  } catch {
    value = { ok: false, map: null, templates: [], error: "Meta's template list could not be read." };
  }
  categoryCache = { at: now(), value };
  return value;
};
export const clearMetaCategoryCacheForTesting = () => {
  categoryCache = { at: 0, value: null };
};

// ------------------------------------------------------------------ Meta's own numbers (pricing analytics)

const plain = (reason, error) => ({ ok: false, reason, error });
const explainPricingError = (status, payload) => {
  const code = Number(payload?.error?.code);
  if (code === 190) return plain("bad_token", "The WhatsApp access token is not valid or has expired.");
  if ([10, 200, 3].includes(code) || status === 403) return plain("no_permission", "The WhatsApp access token can't read Meta's spend: it needs the whatsapp_business_management permission for this business account.");
  if (code === 100 || status === 404 || status === 400) return plain("not_available", "Meta did not give its spend numbers for this account (the account id or the request was not accepted).");
  return plain("meta_error", `Meta could not give its spend numbers (HTTP ${status || "error"}).`);
};

/**
 * GET /{WABA_ID}?fields=currency,pricing_analytics...(DAILY, by PRICING_CATEGORY and PRICING_TYPE).
 * → { ok: true, currency, days: [{ date, category, type, volume, cost }], byCategory, totalCost } or { ok: false, reason, error }.
 * Never throws; the token goes only in the Authorization header.
 */
export const fetchMetaPricing = async ({ wabaId, accessToken, graphVersion = "v21.0", startMs, endMs, fetchImpl = globalThis.fetch } = {}) => {
  const id = String(wabaId || "").trim();
  const token = String(accessToken || "").trim();
  if (!id) return plain("no_waba", "Set WHATSAPP_WABA_ID on the server to read Meta's own spend numbers.");
  if (!/^\d{5,25}$/.test(id)) return plain("bad_waba", "WHATSAPP_WABA_ID on the server doesn't look like a WhatsApp Business Account id.");
  if (!token) return plain("no_token", "Set WHATSAPP_ACCESS_TOKEN on the server to read Meta's own spend numbers.");
  if (typeof fetchImpl !== "function") return plain("no_fetch", "This server can't reach Meta.");
  const start = Math.floor(Number(startMs) / 1000);
  const end = Math.floor(Number(endMs) / 1000);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return plain("bad_range", "The date range is not valid.");
  const version = String(graphVersion || "v21.0").trim().replace(/^\/+|\/+$/g, "") || "v21.0";
  const fields = `currency,pricing_analytics.start(${start}).end(${end}).granularity(DAILY).dimensions(["PRICING_CATEGORY","PRICING_TYPE"])`;
  const url = `https://graph.facebook.com/${encodeURIComponent(version)}/${id}?${new URLSearchParams({ fields })}`;
  let response;
  let payload = null;
  try {
    response = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } });
    payload = await response.json().catch(() => null);
  } catch {
    return plain("network", "Could not reach Meta. Try again in a minute.");
  }
  if (!response?.ok) return explainPricingError(Number(response?.status) || 0, payload);
  const points = [];
  for (const block of Array.isArray(payload?.pricing_analytics?.data) ? payload.pricing_analytics.data : []) {
    for (const point of Array.isArray(block?.data_points) ? block.data_points : []) points.push(point);
  }
  const days = points
    .map((point) => ({
      date: istDayKey(Number(point?.start) * 1000),
      category: String(point?.pricing_category || "").toLowerCase() || "other",
      type: String(point?.pricing_type || "").toLowerCase() || "regular",
      volume: Number(point?.volume) || 0,
      cost: round2(point?.cost),
    }))
    .filter((point) => point.date)
    .sort((a, b) => b.date.localeCompare(a.date) || a.category.localeCompare(b.category));
  const byCategory = new Map();
  for (const point of days) {
    if (!byCategory.has(point.category)) byCategory.set(point.category, { category: point.category, volume: 0, cost: 0 });
    const entry = byCategory.get(point.category);
    entry.volume += point.volume;
    entry.cost = round2(entry.cost + point.cost);
  }
  return {
    ok: true,
    currency: String(payload?.currency || "").toUpperCase() || null,
    days,
    byCategory: [...byCategory.values()],
    totalCost: round2(days.reduce((sum, point) => sum + point.cost, 0)),
  };
};

// ------------------------------------------------------------------ the setting

let shared = null;
export const getWhatsappSpendSettingsStore = () => {
  if (!shared) shared = createVersionedSetting({ key: WHATSAPP_SPEND_SETTINGS_KEY, normalize: normalizeSpendSettings, getPrisma: realPrisma });
  return shared;
};
export const setWhatsappSpendSettingsStoreForTesting = (store) => {
  shared = store;
};
