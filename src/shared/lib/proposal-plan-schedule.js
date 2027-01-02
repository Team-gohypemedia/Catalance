/**
 * Round 4 (B2, senior's doc 2.3): the payment plan schedule a client sees on the proposal page before hiring,
 * from the plan copied onto the project from its service (Admin → Services → Payment plan;
 * Project.paymentPlan = { parts }), the API's computed installments, or, for an older project without a plan
 * copy, the plan it was always billed by (20% to start, 40% after phase 2, 40% at handover). A "v2" project
 * (no advance) has no schedule to show. Amounts: each part's share of the price, rounded, the remainder on the
 * last part (as the backend bills it), plus 18% GST on each part.
 *
 *   carryProposalPlan(project)            → { paymentPlanSnapshot?, paymentPlanVersion? } to keep on a mapped proposal
 *   resolvePlanSchedule(clientPrice, source) → [{ sequence, percentage, label, base, gst, total }]
 *   resolvePlanFirstPayment(clientPrice, source) → the first part before GST (0 when there is no plan)
 */

import { readProjectGstRate } from "./project-gst.js"; // round 8 (B4): a project billed without GST (export of services)

export const PLAN_GST_RATE = 0.18;

const LEGACY_PARTS = Object.freeze([
  Object.freeze({ percentage: 20, label: "to start" }),
  Object.freeze({ percentage: 40, label: "after phase 2 (the first half of the work) is approved" }),
  Object.freeze({ percentage: 40, label: "when phase 4 is done and everything is handed over" }),
]);

const toAmount = (value) => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(0, Math.round(numeric)) : 0;
};
const words = (label) => (typeof label === "string" ? label : label?.en || "");
const parseJson = (value) => {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};
const validParts = (parts) =>
  Array.isArray(parts) && parts.length > 0 && parts.every((part) => Number(part?.percentage) > 0) ? parts : null;

/** The plan parts a project (or a mapped proposal) carries, or null. */
const partsOf = (source) => {
  if (!source || typeof source !== "object") return null;
  const candidates = [source.paymentPlanSnapshot, source.servicePlan, source.paymentPlan, source.paymentPlan?.servicePlan].map(parseJson);
  for (const candidate of candidates) {
    const parts = validParts(candidate?.parts);
    if (parts) return parts.map((part) => ({ percentage: Number(part.percentage), label: words(part.label) }));
  }
  const installments = Array.isArray(source.paymentPlan?.installments) ? source.paymentPlan.installments : null;
  if (installments?.length && installments.every((entry) => Number(entry?.percentage) > 0)) {
    return [...installments]
      .sort((a, b) => Number(a?.sequence || 0) - Number(b?.sequence || 0))
      .map((entry) => ({ percentage: Number(entry.percentage), label: words(entry.whenDue) || entry.label || "" }));
  }
  return null;
};

/** What a mapped proposal keeps of its project's plan (the proposals API sends the whole project). */
export const carryProposalPlan = (project = null) => {
  if (!project || typeof project !== "object") return {};
  const raw = [project.paymentPlanSnapshot, project.paymentPlan].map(parseJson).find((candidate) => validParts(candidate?.parts));
  // round 8 (B4): the export decision (no GST) rides along with the parts.
  const gst = [project.paymentPlanSnapshot, project.paymentPlan].map(parseJson).map((candidate) => candidate?.gst).find((value) => value && typeof value === "object");
  return {
    ...(raw ? { paymentPlanSnapshot: { parts: raw.parts, ...(raw.billing?.mode === "monthly" ? { billing: { mode: "monthly" } } : {}), ...(gst ? { gst } : {}) } } : {}),
    ...(project.paymentPlanVersion ? { paymentPlanVersion: String(project.paymentPlanVersion) } : {}),
  };
};

/** True when the plan source bills monthly (its parts are month 1; round 4, F). */
export const isMonthlyPlan = (source = null) =>
  [source?.paymentPlanSnapshot, source?.paymentPlan, source?.project?.paymentPlanSnapshot, source?.project?.paymentPlan]
    .map(parseJson)
    .some((candidate) => candidate?.billing?.mode === "monthly");

/** round 8 (B4): the GST rate of a plan source (0 for a project billed without GST, else 18%). */
export const planGstRate = (source = null) => {
  if (!source || typeof source !== "object") return PLAN_GST_RATE;
  const own = readProjectGstRate(source);
  return own === 0 ? 0 : source.project && typeof source.project === "object" ? readProjectGstRate(source.project) : own;
};

/** The schedule of a price for a plan source (a project, a mapped proposal, or a proposal with .project). */
export const resolvePlanSchedule = (clientPrice, source = null) => {
  const price = toAmount(clientPrice);
  if (price <= 0) return [];
  let parts = partsOf(source) || partsOf(source?.project);
  if (!parts) {
    const version = String(source?.paymentPlanVersion || source?.project?.paymentPlanVersion || "").toLowerCase();
    if (version === "v2") return [];
    parts = LEGACY_PARTS.map((part) => ({ ...part }));
  }
  const bases = parts.map((part) => Math.round((price * part.percentage) / 100));
  const others = bases.slice(0, -1).reduce((sum, amount) => sum + amount, 0);
  bases[bases.length - 1] = Math.max(0, price - others);
  const rate = planGstRate(source); // round 8 (B4)
  return parts.map((part, index) => {
    const base = bases[index];
    const gst = Math.round(base * rate);
    return { sequence: index + 1, percentage: part.percentage, label: part.label, base, gst, total: base + gst };
  });
};

/** The first payment (before GST) of the plan; 0 when there is no plan to show. */
export const resolvePlanFirstPayment = (clientPrice, source = null) => resolvePlanSchedule(clientPrice, source)[0]?.base || 0;
