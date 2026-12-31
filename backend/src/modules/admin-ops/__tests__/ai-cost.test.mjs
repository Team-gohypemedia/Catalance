import test from "node:test";
import assert from "node:assert/strict";

import { displayCostOfRow, estimateCostInr, monthKeyIst, normalizeAiCostSettings, rateForModel, resolveCallCost, thresholdsToAlert } from "../ai-cost/ai-cost.js";
import { checkAiBudget, featureTotals, recentMonths } from "../ai-cost/ai-cost-report.js";
import { createLlmClient } from "../../whatsapp-agent/llm.js";

const settings = normalizeAiCostSettings(null);

test("per-model rates: exact, variant and prefix matches, free models, the default", () => {
  assert.equal(rateForModel("openai/gpt-4o-mini", settings).input, 0.15);
  assert.equal(rateForModel("openai/gpt-4o-mini-2024-07-18", settings).matched, "openai/gpt-4o-mini");
  assert.equal(rateForModel("some/model:free", settings).input, 0);
  assert.deepEqual([rateForModel("unknown/model", settings).input, rateForModel("unknown/model", settings).output], [2.5, 10]);
  // 1M input + 1M output tokens of gpt-4o-mini = 0.75 USD = 63.75 INR at 85
  assert.equal(estimateCostInr({ model: "openai/gpt-4o-mini", promptTokens: 1_000_000, completionTokens: 1_000_000, settings }), 63.75);
});

test("a missing cost is estimated from tokens (never saved as 0); OpenRouter's cost wins; a given cost is kept", () => {
  const estimate = resolveCallCost({ costInRupees: null, model: "openai/gpt-4o", promptTokens: 1000, completionTokens: 500, settings });
  assert.equal(estimate.source, "estimate");
  assert.ok(estimate.costInRupees > 0);
  const provider = resolveCallCost({ costInRupees: undefined, usage: { cost: 0.002 }, model: "openai/gpt-4o", promptTokens: 1000, settings });
  assert.deepEqual(provider, { costInRupees: 0.17, source: "provider" });
  assert.deepEqual(resolveCallCost({ costInRupees: 1.5, settings }), { costInRupees: 1.5, source: "given" });
  assert.equal(resolveCallCost({ costInRupees: 0, promptTokens: 1000, settings }).costInRupees, 0, "an explicit 0 stays 0");
});

test("old rows saved with 0 show a recalculated cost from their tokens", () => {
  assert.deepEqual(displayCostOfRow({ costInRupees: 2, promptTokens: 10 }, settings), { cost: 2, recalculated: false });
  const shown = displayCostOfRow({ costInRupees: 0, model: "openai/gpt-4o-mini", promptTokens: 1_000_000, completionTokens: 0 }, settings);
  assert.deepEqual(shown, { cost: 12.75, recalculated: true });
  assert.deepEqual(displayCostOfRow({ costInRupees: 0 }, settings), { cost: 0, recalculated: false });
});

test("settings are cleaned: rate table, budget, thresholds, emails", () => {
  const clean = normalizeAiCostSettings({ usdToInr: "88", rates: [{ model: " OpenAI/GPT-4o ", input: 3, output: -1 }, { model: "openai/gpt-4o", input: 9 }], monthlyBudgetInr: "5000", alertAt: [100, 80, 80, 500], alertEmails: ["ops@example.com", "bad"] });
  assert.equal(clean.usdToInr, 88);
  assert.deepEqual(clean.rates, [{ model: "openai/gpt-4o", input: 3, output: 10 }]);
  assert.equal(clean.monthlyBudgetInr, 5000);
  assert.deepEqual(clean.alertAt, [80, 100]);
  assert.deepEqual(clean.alertEmails, ["ops@example.com"]);
});

test("budget thresholds: 80% and 100%, each once", () => {
  assert.deepEqual(thresholdsToAlert({ spentInr: 790, budgetInr: 1000 }), []);
  assert.deepEqual(thresholdsToAlert({ spentInr: 800, budgetInr: 1000 }), [80]);
  assert.deepEqual(thresholdsToAlert({ spentInr: 1200, budgetInr: 1000, alreadySent: [80] }), [100]);
  assert.deepEqual(thresholdsToAlert({ spentInr: 1200, budgetInr: 1000, alreadySent: [80, 100] }), []);
  assert.deepEqual(thresholdsToAlert({ spentInr: 1200, budgetInr: 0 }), []);
});

const fakeDb = ({ priced = [], unpriced = [] } = {}) => {
  const store = new Map();
  return {
    store,
    aIUsage: {
      groupBy: async ({ where }) => (where.costInRupees?.gt === 0 ? priced : unpriced),
    },
    whatsAppBotSetting: {
      findUnique: async ({ where }) => (store.has(where.key) ? { key: where.key, value: store.get(where.key) } : null),
      upsert: async ({ where, create, update }) => {
        store.set(where.key, (store.has(where.key) ? update : create).value);
        return { key: where.key };
      },
    },
  };
};

test("cost per feature: stored + recalculated for rows saved with 0", async () => {
  const db = fakeDb({
    priced: [{ featureKey: "website_chat", model: "openai/gpt-4o-mini", _count: { _all: 2 }, _sum: { totalTokens: 100, costInRupees: 3 } }],
    unpriced: [{ featureKey: "whatsapp_bot", model: "openai/gpt-4o-mini", _count: { _all: 5 }, _sum: { promptTokens: 1_000_000, completionTokens: 0, totalTokens: 1_000_000, costInRupees: 0 } }],
  });
  const rows = await featureTotals(db, settings, {});
  assert.deepEqual(rows.map((row) => [row.featureKey, row.cost, row.recalculatedCost]), [
    ["whatsapp_bot", 12.75, 12.75],
    ["website_chat", 3, 0],
  ]);
  const months = recentMonths(3, new Date("2026-12-15T00:00:00Z"));
  assert.deepEqual(months.map((month) => month.key), ["2026-10", "2026-11", "2026-12"]);
  assert.equal(months[2].end, null);
});

test("the budget check alerts at 80% then at 100%, once per threshold per month", async () => {
  const now = new Date("2026-12-20T06:00:00Z");
  const conf = normalizeAiCostSettings({ monthlyBudgetInr: 100, alertEmails: ["ops@example.com"] });
  const emails = [];
  const alerts = [];
  const db = fakeDb({ priced: [{ featureKey: "ai_pm", model: "x", _count: { _all: 1 }, _sum: { costInRupees: 85 } }] });
  const deps = { db, settings: conf, now, sendEmail: async (mail) => emails.push(mail), teamAlert: async (alert) => alerts.push(alert), logger: { warn() {} } };
  const first = await checkAiBudget(deps);
  assert.deepEqual(first.alerted, [80]);
  assert.equal(emails.length, 1);
  assert.equal(emails[0].emailKey, "team.ai_budget");
  assert.equal(alerts.length, 1);
  assert.deepEqual((await checkAiBudget(deps)).alerted, [], "not twice");
  db.aIUsage.groupBy = async ({ where }) => (where.costInRupees?.gt === 0 ? [{ featureKey: "ai_pm", model: "x", _count: { _all: 1 }, _sum: { costInRupees: 130 } }] : []);
  assert.deepEqual((await checkAiBudget(deps)).alerted, [100]);
  assert.match(alerts[1].title, /reached/);
  assert.equal(db.store.get("ai_cost_budget_alerts").month, monthKeyIst(now));
  assert.equal((await checkAiBudget({ ...deps, settings: normalizeAiCostSettings({}) })).skipped, "no_budget");
});

test("the shared LLM client records each answered call with its feature, model and usage", async () => {
  const recorded = [];
  const fetchImpl = async () => ({ ok: true, json: async () => ({ model: "openai/gpt-4o-mini", usage: { prompt_tokens: 12, completion_tokens: 3, cost: 0.0001 }, choices: [{ message: { content: "hi" } }] }) });
  const client = createLlmClient({ apiKey: "test", model: "openai/gpt-4o-mini", fetchImpl, featureKey: "ai_pm", onUsage: async (entry) => recorded.push(entry), logger: { warn() {} } });
  await client.complete({ messages: [{ role: "user", content: "x" }] });
  await client.complete({ messages: [{ role: "user", content: "x" }], featureKey: "pm_summary", projectId: "p1" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(recorded.map((entry) => [entry.featureKey, entry.model, entry.usage.prompt_tokens, entry.projectId]), [
    ["ai_pm", "openai/gpt-4o-mini", 12, null],
    ["pm_summary", "openai/gpt-4o-mini", 12, "p1"],
  ]);
  // With a fake fetch and no onUsage nothing is recorded (tests never write to the database).
  const quiet = createLlmClient({ apiKey: "test", fetchImpl, logger: { warn() {} } });
  assert.equal((await quiet.complete({ messages: [] })).content, "hi");
});
