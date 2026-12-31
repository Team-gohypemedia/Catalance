import { prisma } from "../lib/prisma.js";
import { asyncHandler } from "../utils/async-handler.js";
// Rows saved with cost 0 are shown with a cost recalculated from their stored tokens and the per-model
// rates (Admin → AI Usage → Cost and budget); the database is not changed.
import { currentAiCostSettings } from "../modules/admin-ops/ai-cost/ai-cost.js";
import {
  EXPORT_MAX_ROWS,
  buildAiUsageBreakdown,
  buildAiUsageOptions,
  buildAiUsageRecords,
  buildAiUsageSummary,
  exportAiUsageCsv,
  readAiUsageFilters,
} from "../modules/admin-ops/ai-cost/ai-usage-analytics.js";

export const getAiUsageSummary = asyncHandler(async (req, res) => {
  const limit = Math.min(20, Math.max(3, Number.parseInt(req.query.limit, 10) || 5));
  const data = await buildAiUsageSummary(prisma, await currentAiCostSettings(), readAiUsageFilters(req.query), { limit });
  res.json({ data });
});

export const getAiUsageRecords = asyncHandler(async (req, res) => {
  const { page, limit } = req.query;
  const data = await buildAiUsageRecords(prisma, await currentAiCostSettings(), readAiUsageFilters(req.query), { page, limit });
  res.json({ data });
});

export const getAiUsageBreakdown = asyncHandler(async (req, res) => {
  const { by, page, limit } = req.query;
  const data = await buildAiUsageBreakdown(prisma, await currentAiCostSettings(), readAiUsageFilters(req.query), { by, page, limit });
  res.json({ data });
});

export const getAiUsageOptions = asyncHandler(async (req, res) => {
  res.json({ data: await buildAiUsageOptions(prisma, readAiUsageFilters(req.query)) });
});

/** Every filtered call as CSV, streamed in batches. */
export const exportAiUsage = asyncHandler(async (req, res) => {
  const settings = await currentAiCostSettings();
  const filters = readAiUsageFilters(req.query);
  res.status(200);
  res.set("Content-Type", "text/csv; charset=utf-8");
  res.set("Content-Disposition", `attachment; filename="ai-usage-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.set("X-Export-Max-Rows", String(EXPORT_MAX_ROWS));
  try {
    await exportAiUsageCsv(prisma, settings, filters, (chunk) => res.write(chunk));
    res.end();
  } catch (error) {
    // The headers are sent: break the download so a half file is not taken as complete.
    console.error("[AIUsage] CSV export failed:", error?.message || error);
    res.destroy(error);
  }
});
