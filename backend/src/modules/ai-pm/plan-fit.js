// Round 5 (P4): the plan fits the time we sold (AI PM Control → Rules → "Fit the plan to the proposal's time",
// on by default, NEW plans only: a plan that is already running is never re-dated).
//
// When the AI starts on a paid project, planFitFor works out what buildPlan({ fit }) needs:
//   - soldTime: the price row's usual time kept with the proposal (projects/sold-time.js), the upper end of a
//     range is used ("2 to 3 weeks" → within 3 weeks, "3 to 7 days" → within 7 days);
//   - monthly: the project is billed by the month (Project.paymentPlan.billing, round 4). Read here and kept
//     as a yes/no only, so no money reaches the plan. Monthly work always runs 30-day cycles;
//   - fallbackTime: only when nothing else gives a length (no sold time, no timeline that reads as a length):
//     the service's price row time instead of the 6-week default.
// The engine keeps a short record on the AI project (settings.planFit) so the team can see why the plan has
// its length.
//
//   planFitFor({ prisma, project, sop, rules, getPriceTable, logger }) → { on, soldTime, monthly, fallbackTime }
//   priceRowTime(table, project)  → { text, rowId, unit, from } | null
//   planFitRecord(fit, plan)      → the record for settings.planFit
//
// Never throws: a problem reading something means that part is left out.

import { parseSoldTimeline, MONTHLY_SERVICE_KEYS } from "./plan-builder.js";
import { soldTimeFromRow, soldTimeOf } from "../projects/sold-time.js";
import { isMonthlyBillingProject } from "../projects/monthly-billing/billing-periods.js";
import { DEFAULT_PRICE_TABLE, priceFor } from "../whatsapp-agent/pricing-answers.js";

export { soldTimeOf };

const isTable = (table) => Boolean(table) && (Array.isArray(table) || Array.isArray(table.rows));

/** The project's own timeline reads as a length (the plan then uses it, so no price row is needed). */
const hasOwnLength = (project) => {
  const proposal = project?.proposalJson && typeof project.proposalJson === "object" ? project.proposalJson : null;
  return [project?.timeline, project?.duration, proposal?.timeline, proposal?.duration].some((value) => Boolean(parseSoldTimeline(value)));
};

/** The price row of the project's service, picked from its words like the WhatsApp bot does (pricing-answers.js). */
export const priceRowTime = (table, project = {}) => {
  const rows = isTable(table) ? table : DEFAULT_PRICE_TABLE;
  const text = [project?.title, project?.serviceType, project?.description].filter(Boolean).join("\n");
  try {
    const price = priceFor(rows, { serviceId: project?.serviceKey || null, text }) || (project?.serviceKey ? priceFor(rows, { serviceId: null, text }) : null);
    return price?.row ? soldTimeFromRow(price.row) : null;
  } catch {
    return null;
  }
};

const readMonthly = async (prisma, projectId, logger) => {
  if (!projectId || typeof prisma?.project?.findUnique !== "function") return false;
  try {
    const row = await prisma.project.findUnique({ where: { id: projectId }, select: { paymentPlan: true, paymentPlanVersion: true } });
    return row ? isMonthlyBillingProject(row) : false;
  } catch (error) {
    logger?.warn?.("[AI PM] could not read whether the project is billed by the month:", error?.message || error);
    return false;
  }
};

/**
 * What buildPlan({ fit }) needs for a new plan. rules = the AI PM Rules (planFitSoldTime, on by default).
 * getPriceTable: () => the admin's price table (production); missing (tests) → the built-in table.
 */
export const planFitFor = async ({ prisma = null, project = {}, sop = null, rules = {}, getPriceTable = null, logger = console } = {}) => {
  if (rules?.planFitSoldTime === false) return { on: false };
  const soldTime = soldTimeOf(project);
  const monthly = await readMonthly(prisma, project?.id, logger);
  let fallbackTime = null;
  const monthlyService = MONTHLY_SERVICE_KEYS.has(String(sop?.serviceKey || "")) || soldTime?.unit === "month";
  if (!soldTime && !monthly && !monthlyService && !hasOwnLength(project)) {
    let table = null;
    if (typeof getPriceTable === "function") {
      try {
        table = await getPriceTable();
      } catch (error) {
        logger?.warn?.("[AI PM] could not read the price table for the plan length:", error?.message || error);
      }
    }
    fallbackTime = priceRowTime(table, project);
  }
  return { on: true, soldTime, monthly, fallbackTime };
};

/** A short, money-free record of how the plan got its length (AiPmProject.settings.planFit). */
export const planFitRecord = (fit, plan) => {
  if (!fit) return null;
  const timeline = plan?.timeline || {};
  return {
    on: fit.on === true,
    ...(fit.soldTime?.text ? { soldTime: fit.soldTime.text } : {}),
    ...(fit.monthly ? { monthly: true } : {}),
    ...(fit.fallbackTime?.text ? { fallbackTime: fit.fallbackTime.text } : {}),
    days: Number(timeline.days) || null,
    source: timeline.source || null,
  };
};
