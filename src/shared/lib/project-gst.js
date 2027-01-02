// round 8 (B4): the GST a project is billed with. Pure, no imports: the backend
// (projects/project-payment-plan.js, the WhatsApp bot, the receipt, AI PM payment links) and the website
// use the same rules.
//
// A project made for a client outside India while Admin → WhatsApp Sales Bot → International clients →
// "No GST for clients outside India" is on carries the decision on its plan copy, next to the commission:
//
//   Project.paymentPlan.gst = { rate: 0, reason: "export", decidedAt }
//
// Every payment of that project (the first WhatsApp link, each installment, AI PM links, extra work,
// monthly fees) then uses rate 0. A project without it (every project made before, every Indian
// client) is billed 18%, exactly as before. The decision is written once, while nothing is paid.
//
//   DEFAULT_GST_RATE                         0.18
//   readProjectGstSnapshot(project)          → { rate, reason } | null
//   readProjectGstRate(project)              → 0 for an export project, else 0.18
//   isProjectGstExempt(project)              → true for an export project
//   gstRateOf(rateOrProject)                 → a valid rate (0..1), a project's rate, else 0.18
//   gstAmountFor(base, rateOrProject?)       → GST in whole rupees (same rounding as every payment)
//   withGstSnapshot(plan, decision)          → the plan copy with (or without) the export decision
//   rowGstRate(row)                          → 0 for a stored payment row made without GST, else undefined

export const DEFAULT_GST_RATE = 0.18;
export const GST_SNAPSHOT_KEY = "gst";
export const GST_EXPORT_REASON = "export";

const parseJson = (value) => {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** A rate between 0 and 1, else null. */
const validRate = (value) => (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null);

/**
 * The GST copy a project carries, or null (billed 18%). Reads the raw row (paymentPlan.gst), the API
 * payload (paymentPlanSnapshot.gst, paymentPlan.servicePlan.gst) and the computed plan
 * (paymentPlan.gstExempt, attachProjectPaymentPlan).
 */
export const readProjectGstSnapshot = (project = null) => {
  if (!isObject(project)) return null;
  const plan = parseJson(project.paymentPlan);
  const candidates = [plan?.[GST_SNAPSHOT_KEY], parseJson(project.paymentPlanSnapshot)?.[GST_SNAPSHOT_KEY], plan?.servicePlan?.[GST_SNAPSHOT_KEY]];
  for (const candidate of candidates) {
    if (isObject(candidate) && validRate(candidate.rate) !== null) {
      return { rate: candidate.rate, reason: typeof candidate.reason === "string" ? candidate.reason : null };
    }
  }
  if (isObject(plan) && plan.gstExempt === true) return { rate: 0, reason: typeof plan.gstReason === "string" ? plan.gstReason : GST_EXPORT_REASON };
  return null;
};

/** The GST rate of a project: 0 for an export project, else 18%. */
export const readProjectGstRate = (project = null) => readProjectGstSnapshot(project)?.rate ?? DEFAULT_GST_RATE;

/** True for a project billed without GST (export of services). */
export const isProjectGstExempt = (project = null) => readProjectGstRate(project) === 0;

/** A rate (0..1) as given, a project's rate, or 18% for anything else (undefined, null, a bad number). */
export const gstRateOf = (rateOrProject = undefined) => {
  if (typeof rateOrProject === "number") return validRate(rateOrProject) ?? DEFAULT_GST_RATE;
  if (isObject(rateOrProject)) return readProjectGstRate(rateOrProject);
  return DEFAULT_GST_RATE;
};

/** GST in whole rupees on a base amount, rounded the way every payment step rounds it. */
export const gstAmountFor = (baseAmount, rateOrProject = undefined) => Math.round((Number(baseAmount) || 0) * gstRateOf(rateOrProject));

/**
 * The plan copy for Project.paymentPlan with the export decision: { exempt: true, at? } adds
 * gst: { rate: 0, reason: "export", decidedAt }; anything else removes it (billed 18%). A missing or
 * non-object plan is returned unchanged.
 */
export const withGstSnapshot = (planSnapshot, decision = null) => {
  if (!isObject(planSnapshot)) return planSnapshot;
  const rest = { ...planSnapshot };
  delete rest[GST_SNAPSHOT_KEY];
  if (!decision?.exempt) return rest;
  const decidedAt = decision.at ? new Date(decision.at) : null;
  return {
    ...rest,
    [GST_SNAPSHOT_KEY]: {
      rate: 0,
      reason: typeof decision.reason === "string" && decision.reason ? decision.reason : GST_EXPORT_REASON,
      ...(decidedAt && Number.isFinite(decidedAt.getTime()) ? { decidedAt: decidedAt.toISOString() } : {}),
    },
  };
};

/**
 * A stored payment row (a link or a month: baseAmount/amount + gstAmount) made without GST → 0, so a
 * later check of that row expects no GST. Anything else → undefined (the usual 18%).
 */
export const rowGstRate = (row = null) => {
  if (!isObject(row)) return undefined;
  const base = Number(row.baseAmount ?? row.amount);
  const gst = row.gstAmount;
  return base > 0 && gst !== null && gst !== undefined && Number(gst) === 0 ? 0 : undefined;
};
