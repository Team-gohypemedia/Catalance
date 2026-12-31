// AI cost (round 4, E2; Admin → AI Usage → "Cost and budget").
//
// Every AI call is priced from its tokens with a per-model rate table the team edits (USD per 1M input /
// output tokens, plus the USD → INR rate), or from OpenRouter's own reported cost when the response has
// it. A monthly budget in rupees raises one alert at 80% and one at 100% each month (email to the budget's
// list + the team alert), checked by the hourly cron.
//
// Settings: whatsapp_bot_settings key "ai_cost_settings" (Save / History / Restore):
//   { usdToInr, defaultRate: { input, output }, rates: [{ model, input, output }], monthlyBudgetInr,
//     alertAt: [80, 100], alertEmails: [], teamAlert }
// The alerts already sent this month: key "ai_cost_budget_alerts" { month: "2026-12", sent: [80] }.
//
// Old rows saved with cost 0 are shown with a cost recalculated from their stored tokens (never written).

import { createVersionedSetting, realPrisma } from "../versioned-setting.js";

export const AI_COST_SETTINGS_KEY = "ai_cost_settings";
export const AI_BUDGET_ALERTS_KEY = "ai_cost_budget_alerts";
export const DEFAULT_USD_TO_INR = 85;
// The old flat guess (2.5 / 10 USD per 1M tokens) stays the default for models not in the table.
export const DEFAULT_RATE = Object.freeze({ input: 2.5, output: 10 });
export const DEFAULT_RATES = Object.freeze([
  { model: "openai/gpt-4o-mini", input: 0.15, output: 0.6 },
  { model: "openai/gpt-4o", input: 2.5, output: 10 },
  { model: "openai/gpt-4.1-nano", input: 0.1, output: 0.4 },
  { model: "openai/gpt-4.1-mini", input: 0.4, output: 1.6 },
  { model: "openai/gpt-4.1", input: 2, output: 8 },
  { model: "openai/gpt-5-mini", input: 0.25, output: 2 },
  { model: "openai/gpt-5", input: 1.25, output: 10 },
  { model: "openai/gpt-5.1", input: 1.25, output: 10 },
  { model: "google/gemini-2.5-flash", input: 0.3, output: 2.5 },
  { model: "meta-llama/llama-3.2-3b-instruct:free", input: 0, output: 0 },
]);
export const DEFAULT_ALERT_AT = Object.freeze([80, 100]);
const EMAIL_RE = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

const price = (value, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 10000 ? Math.round(number * 10000) / 10000 : fallback;
};
const cleanModel = (value) => String(value ?? "").trim().toLowerCase().slice(0, 120);

export const normalizeAiCostSettings = (raw) => {
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const rate = Number(value.usdToInr);
  const usdToInr = Number.isFinite(rate) && rate > 0 && rate < 1000 ? Math.round(rate * 100) / 100 : DEFAULT_USD_TO_INR;
  const defaultRate = {
    input: price(value.defaultRate?.input, DEFAULT_RATE.input),
    output: price(value.defaultRate?.output, DEFAULT_RATE.output),
  };
  const seen = new Set();
  const rates = [];
  for (const row of Array.isArray(value.rates) ? value.rates : DEFAULT_RATES) {
    const model = cleanModel(row?.model);
    if (!model || seen.has(model)) continue;
    seen.add(model);
    rates.push({ model, input: price(row?.input, defaultRate.input), output: price(row?.output, defaultRate.output) });
    if (rates.length >= 100) break;
  }
  const budget = Number(value.monthlyBudgetInr);
  const monthlyBudgetInr = Number.isFinite(budget) && budget > 0 ? Math.round(budget) : 0;
  const alertAt = [...new Set((Array.isArray(value.alertAt) ? value.alertAt : DEFAULT_ALERT_AT).map(Number).filter((n) => Number.isFinite(n) && n > 0 && n <= 200).map(Math.round))].sort((a, b) => a - b).slice(0, 5);
  const alertEmails = [...new Set((Array.isArray(value.alertEmails) ? value.alertEmails : []).map((e) => String(e || "").trim().toLowerCase()).filter((e) => EMAIL_RE.test(e)))].slice(0, 10);
  return { usdToInr, defaultRate, rates, monthlyBudgetInr, alertAt: alertAt.length ? alertAt : [...DEFAULT_ALERT_AT], alertEmails, teamAlert: value.teamAlert !== false };
};

/** The rate of a model: exact, then without a ":variant" / date suffix, then the longest table prefix; ":free" models cost 0. */
export const rateForModel = (model, settings = normalizeAiCostSettings(null)) => {
  const name = cleanModel(model);
  const rates = Array.isArray(settings?.rates) ? settings.rates : [];
  const byName = new Map(rates.map((row) => [row.model, row]));
  if (name && byName.has(name)) return { ...byName.get(name), matched: name };
  const base = name.replace(/:[a-z0-9_-]+$/, "").replace(/-\d{4}-\d{2}-\d{2}$/, "").replace(/-\d{8}$/, "");
  if (base && byName.has(base)) return { ...byName.get(base), matched: base };
  if (/:free$/.test(name)) return { model: name, input: 0, output: 0, matched: "free" };
  const prefix = rates.filter((row) => base.startsWith(row.model)).sort((a, b) => b.model.length - a.model.length)[0];
  if (prefix) return { ...prefix, matched: prefix.model };
  return { model: name || "unknown", ...(settings?.defaultRate || DEFAULT_RATE), matched: null };
};

const round6 = (value) => Number((Number(value) || 0).toFixed(6));

/** Rupees for a call from its tokens. */
export const estimateCostInr = ({ model = null, promptTokens = 0, completionTokens = 0, settings = normalizeAiCostSettings(null) } = {}) => {
  const rate = rateForModel(model, settings);
  const input = Math.max(0, Number(promptTokens) || 0);
  const output = Math.max(0, Number(completionTokens) || 0);
  const usd = (input * rate.input + output * rate.output) / 1_000_000;
  return round6(usd * (settings?.usdToInr || DEFAULT_USD_TO_INR));
};

/** OpenRouter's reported cost (USD) in a response's usage block, or null. */
export const providerCostUsd = (usage) => {
  if (!usage || typeof usage !== "object") return null;
  const candidates = [usage.cost, usage.total_cost, usage.cost_usd];
  for (const value of candidates) {
    if (value === null || value === undefined || value === "") continue;
    const number = Number(value);
    if (Number.isFinite(number) && number >= 0) return number;
  }
  return null;
};

/**
 * The cost to save for a call: the given rupees, else OpenRouter's cost, else the estimate from tokens.
 * → { costInRupees, source: "given" | "provider" | "estimate" }
 */
export const resolveCallCost = ({ costInRupees = null, usage = null, model = null, promptTokens = 0, completionTokens = 0, settings = normalizeAiCostSettings(null) } = {}) => {
  if (costInRupees !== null && costInRupees !== undefined && costInRupees !== "") {
    const given = Number(costInRupees);
    if (Number.isFinite(given) && given >= 0) return { costInRupees: round6(given), source: "given" };
  }
  const usd = providerCostUsd(usage);
  if (usd !== null) return { costInRupees: round6(usd * (settings?.usdToInr || DEFAULT_USD_TO_INR)), source: "provider" };
  return { costInRupees: estimateCostInr({ model, promptTokens, completionTokens, settings }), source: "estimate" };
};

/** Shown cost of a stored row: its saved cost, or (when 0 with tokens) the recalculated one. */
export const displayCostOfRow = (row, settings) => {
  const stored = Number(row?.costInRupees) || 0;
  if (stored > 0) return { cost: stored, recalculated: false };
  const prompt = Number(row?.promptTokens) || 0;
  const completion = Number(row?.completionTokens) || 0;
  if (prompt + completion <= 0) return { cost: 0, recalculated: false };
  return { cost: estimateCostInr({ model: row?.model, promptTokens: prompt, completionTokens: completion, settings }), recalculated: true };
};

// ---- the monthly budget --------------------------------------------------------------------------------

const IST_OFFSET_MS = 330 * 60 * 1000;
/** "2026-12" of a date in India time. */
export const monthKeyIst = (date = new Date()) => new Date(new Date(date).getTime() + IST_OFFSET_MS).toISOString().slice(0, 7);
/** The UTC instant the India-time month of `date` starts. */
export const monthStartIst = (date = new Date()) => {
  const key = monthKeyIst(date);
  return new Date(new Date(`${key}-01T00:00:00.000Z`).getTime() - IST_OFFSET_MS);
};

/** Thresholds reached and not yet alerted this month. Pure. */
export const thresholdsToAlert = ({ spentInr, budgetInr, alertAt = DEFAULT_ALERT_AT, alreadySent = [] }) => {
  if (!(budgetInr > 0)) return [];
  const percent = (Number(spentInr) || 0) / budgetInr * 100;
  const sent = new Set((alreadySent || []).map(Number));
  return [...alertAt].sort((a, b) => a - b).filter((level) => percent >= level && !sent.has(level));
};

let sharedSettings = null;
export const getAiCostSettingsStore = () => {
  if (!sharedSettings) sharedSettings = createVersionedSetting({ key: AI_COST_SETTINGS_KEY, normalize: normalizeAiCostSettings, getPrisma: realPrisma });
  return sharedSettings;
};
export const setAiCostSettingsStoreForTesting = (store) => {
  sharedSettings = store;
};

/** Current settings (never throws). */
export const currentAiCostSettings = async () => {
  try {
    return await getAiCostSettingsStore().current();
  } catch {
    return normalizeAiCostSettings(null);
  }
};
