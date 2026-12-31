// AI cost per feature and month, the month's spend against the budget, and the budget alerts (round 4, E2).
// Old rows saved with cost 0 count with a cost recalculated from their tokens (the database is not changed).

import { AI_BUDGET_ALERTS_KEY, estimateCostInr, monthKeyIst, monthStartIst, thresholdsToAlert } from "./ai-cost.js";

const sumOf = (group, field) => Number(group?._sum?.[field] || 0);
const countOf = (group) => Number(group?._count?._all ?? group?._count ?? 0);
const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;

/** Month starts (IST) from the oldest to the current one. */
export const recentMonths = (count, now = new Date()) => {
  const list = [];
  let start = monthStartIst(now);
  for (let index = 0; index < count; index += 1) {
    list.unshift({ key: monthKeyIst(start), start });
    start = monthStartIst(new Date(start.getTime() - 24 * 3600 * 1000));
  }
  return list.map((month, index) => ({ ...month, end: list[index + 1]?.start || null }));
};

/** Per feature (and model) totals for one window: stored cost + recalculated cost of rows saved with 0. */
export const featureTotals = async (db, settings, where) => {
  const by = ["featureKey", "model"];
  const sums = { promptTokens: true, completionTokens: true, totalTokens: true, costInRupees: true };
  const [priced, unpriced] = await Promise.all([
    db.aIUsage.groupBy({ by, where: { ...where, costInRupees: { gt: 0 } }, _count: { _all: true }, _sum: sums }),
    db.aIUsage.groupBy({ by, where: { ...where, costInRupees: { lte: 0 } }, _count: { _all: true }, _sum: sums }),
  ]);
  const features = new Map();
  const entry = (key) => {
    const name = key || "unknown";
    if (!features.has(name)) features.set(name, { featureKey: name, calls: 0, tokens: 0, storedCost: 0, recalculatedCost: 0, recalculatedCalls: 0 });
    return features.get(name);
  };
  for (const group of priced || []) {
    const item = entry(group.featureKey);
    item.calls += countOf(group);
    item.tokens += sumOf(group, "totalTokens");
    item.storedCost += sumOf(group, "costInRupees");
  }
  for (const group of unpriced || []) {
    const item = entry(group.featureKey);
    item.calls += countOf(group);
    item.tokens += sumOf(group, "totalTokens");
    const recalculated = estimateCostInr({ model: group.model, promptTokens: sumOf(group, "promptTokens"), completionTokens: sumOf(group, "completionTokens"), settings });
    item.recalculatedCost += recalculated;
    if (recalculated > 0) item.recalculatedCalls += countOf(group);
  }
  return [...features.values()]
    .map((item) => ({ ...item, storedCost: round2(item.storedCost), recalculatedCost: round2(item.recalculatedCost), cost: round2(item.storedCost + item.recalculatedCost) }))
    .sort((a, b) => b.cost - a.cost || b.calls - a.calls);
};

/** The month's spend so far (rupees), stored + recalculated. */
export const monthSpend = async (db, settings, now = new Date()) => {
  const start = monthStartIst(now);
  const rows = await featureTotals(db, settings, { createdAt: { gte: start } });
  return round2(rows.reduce((total, row) => total + row.cost, 0));
};

/** → { months: [{ key, total, features: [...] }], features: [names], budget: { ... } } */
export const buildCostReport = async (db, settings, { months = 6, now = new Date() } = {}) => {
  const list = recentMonths(Math.min(Math.max(Number(months) || 6, 1), 12), now);
  // The months are read side by side.
  const out = await Promise.all(list.map(async (month) => {
    const where = { createdAt: { gte: month.start, ...(month.end ? { lt: month.end } : {}) } };
    const features = await featureTotals(db, settings, where);
    return { key: month.key, total: round2(features.reduce((total, row) => total + row.cost, 0)), calls: features.reduce((total, row) => total + row.calls, 0), features };
  }));
  const current = out[out.length - 1];
  const budget = settings.monthlyBudgetInr || 0;
  return {
    months: out,
    features: [...new Set(out.flatMap((month) => month.features.map((row) => row.featureKey)))],
    budget: {
      monthlyBudgetInr: budget,
      month: current?.key || monthKeyIst(now),
      spentInr: current?.total || 0,
      percent: budget > 0 ? Math.round(((current?.total || 0) / budget) * 1000) / 10 : null,
      alertAt: settings.alertAt,
    },
    usdToInr: settings.usdToInr,
  };
};

/**
 * The hourly budget check: one alert per threshold per month (email to the budget's list + the team alert).
 * deps: { db, settings, sendEmail, teamAlert, now, logger } → { month, spentInr, percent, alerted: [levels] }
 */
export const checkAiBudget = async ({ db, settings, sendEmail = null, teamAlert = null, now = new Date(), logger = console } = {}) => {
  const budget = settings?.monthlyBudgetInr || 0;
  if (!(budget > 0)) return { skipped: "no_budget", alerted: [] };
  const month = monthKeyIst(now);
  const spentInr = await monthSpend(db, settings, now);
  const row = await db.whatsAppBotSetting.findUnique({ where: { key: AI_BUDGET_ALERTS_KEY } }).catch(() => null);
  const state = row?.value && row.value.month === month ? row.value : { month, sent: [] };
  const levels = thresholdsToAlert({ spentInr, budgetInr: budget, alertAt: settings.alertAt, alreadySent: state.sent });
  const percent = Math.round((spentInr / budget) * 1000) / 10;
  if (!levels.length) return { month, spentInr, percent, alerted: [] };

  const top = levels[levels.length - 1];
  const title = top >= 100 ? `AI budget reached: ${percent}% of the month's budget` : `AI cost at ${percent}% of the month's budget`;
  const message = `AI cost this month (${month}): Rs ${Math.round(spentInr).toLocaleString("en-IN")} of the Rs ${budget.toLocaleString("en-IN")} budget (${percent}%). See Admin → AI Usage → Cost and budget.`;
  if (typeof sendEmail === "function" && settings.alertEmails?.length) {
    try {
      await sendEmail({ to: settings.alertEmails, subject: title, title, text: message, emailKey: "team.ai_budget" });
    } catch (error) {
      logger?.warn?.("[ai-cost] budget email failed:", error?.message || error);
    }
  }
  if (settings.teamAlert !== false && typeof teamAlert === "function") {
    try {
      await teamAlert({ title, message, link: "/admin/ai-usage" });
    } catch (error) {
      logger?.warn?.("[ai-cost] budget team alert failed:", error?.message || error);
    }
  }
  const value = { month, sent: [...new Set([...(state.sent || []), ...levels])], updatedAt: new Date(now).toISOString() };
  await db.whatsAppBotSetting
    .upsert({ where: { key: AI_BUDGET_ALERTS_KEY }, create: { key: AI_BUDGET_ALERTS_KEY, value }, update: { value } })
    .catch((error) => logger?.warn?.("[ai-cost] alert state not saved:", error?.message || error));
  return { month, spentInr, percent, alerted: levels };
};

/** The hourly cron's call with the real parts. Never throws. */
export const runAiBudgetCheck = async () => {
  try {
    const [{ prisma }, { sendEmail }, { sendTeamAlert }, { currentAiCostSettings }] = await Promise.all([
      import("../../../lib/prisma.js"),
      import("../../../lib/email-service.js"),
      import("../team-alert.js"),
      import("./ai-cost.js"),
    ]);
    return await checkAiBudget({ db: prisma, settings: await currentAiCostSettings(), sendEmail, teamAlert: sendTeamAlert });
  } catch (error) {
    console.warn("[ai-cost] budget check failed:", error?.message || error);
    return null;
  }
};
