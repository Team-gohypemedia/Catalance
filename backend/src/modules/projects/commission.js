// Catalance commission: the part of the project price Catalance keeps. The expert earns the rest.
// One admin setting (commission-setting.js, Admin → Payout Requests → Commission), 50% by default.
//
// Every project keeps the commission it was made with: the percent is copied onto the project when it
// is made (Project.paymentPlan.commissionPercent, next to the payment plan copied from its service),
// so a later change of the setting only applies to new projects. A project without a copy (made before
// this setting existed) is always 50%, exactly as before.
//
//   DEFAULT_COMMISSION_PERCENT            50
//   normalizeCommissionPercent(value)     → whole number 1..90, or null when not valid
//   readProjectCommissionPercent(project) → the project's percent (50 when it has no copy)
//   expertShareRatio(projectOrPercent)    → 0.5 at 50%: the expert's part of the client price
//   withCommissionSnapshot(plan, percent) → the payment plan copy with the percent added
//
// Pure: no database, safe to import anywhere (tests too).

export const DEFAULT_COMMISSION_PERCENT = 50;
export const MIN_COMMISSION_PERCENT = 1;
export const MAX_COMMISSION_PERCENT = 90;
export const COMMISSION_SNAPSHOT_KEY = "commissionPercent";

/** A valid commission percent (whole number from 1 to 90), else null. */
export const normalizeCommissionPercent = (value) => {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const numeric = typeof value === "number" ? value : Number(String(value).replace(/%/g, "").trim());
  if (!Number.isFinite(numeric) || !Number.isInteger(numeric)) return null;
  if (numeric < MIN_COMMISSION_PERCENT || numeric > MAX_COMMISSION_PERCENT) return null;
  return numeric;
};

const parseJson = (value) => {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

/**
 * The commission percent a project was made with. Reads the copy on the project (raw row:
 * paymentPlan.commissionPercent; API payload: commissionPercent / paymentPlanSnapshot /
 * paymentPlan.commissionPercent). A project without a valid copy is 50%.
 */
export const readProjectCommissionPercent = (project = null) => {
  if (!project || typeof project !== "object") return DEFAULT_COMMISSION_PERCENT;
  const plan = parseJson(project.paymentPlan);
  const candidates = [
    project.commissionPercent,
    project.paymentPlanSnapshot?.[COMMISSION_SNAPSHOT_KEY],
    plan?.[COMMISSION_SNAPSHOT_KEY],
    plan?.servicePlan?.[COMMISSION_SNAPSHOT_KEY],
  ];
  for (const candidate of candidates) {
    const percent = normalizeCommissionPercent(candidate);
    if (percent !== null) return percent;
  }
  return DEFAULT_COMMISSION_PERCENT;
};

/**
 * Was the project made with a commission copy (this release on)? Projects made before it have none: they
 * keep the old payout rule (project-payout-plan.js).
 */
export const hasCommissionSnapshot = (project = null) => {
  if (!project || typeof project !== "object") return false;
  const plan = parseJson(project.paymentPlan);
  return [project.paymentPlanSnapshot?.[COMMISSION_SNAPSHOT_KEY], plan?.[COMMISSION_SNAPSHOT_KEY], plan?.servicePlan?.[COMMISSION_SNAPSHOT_KEY]].some(
    (candidate) => normalizeCommissionPercent(candidate) !== null
  );
};

/** The expert's part of the client price (0.5 at 50%). Accepts a project or a percent. */
export const expertShareRatio = (projectOrPercent = null) => {
  const percent =
    typeof projectOrPercent === "number" || typeof projectOrPercent === "string"
      ? normalizeCommissionPercent(projectOrPercent) ?? DEFAULT_COMMISSION_PERCENT
      : readProjectCommissionPercent(projectOrPercent);
  return (100 - percent) / 100;
};

/** The commission percent from a project or a percent (50 when neither is valid). */
export const commissionPercentOf = (projectOrPercent = null) =>
  typeof projectOrPercent === "number" || typeof projectOrPercent === "string"
    ? normalizeCommissionPercent(projectOrPercent) ?? DEFAULT_COMMISSION_PERCENT
    : readProjectCommissionPercent(projectOrPercent);

/**
 * The payment plan copy (service-plan-lookup.js paymentPlanSnapshotFor) with the commission percent
 * added, for Project.paymentPlan on a NEW project. Returns the plan unchanged when it is missing (a
 * project without a plan copy is 50%) or the percent is not valid.
 */
export const withCommissionSnapshot = (planSnapshot, percent) => {
  if (!planSnapshot || typeof planSnapshot !== "object" || Array.isArray(planSnapshot)) return planSnapshot;
  const valid = normalizeCommissionPercent(percent);
  if (valid === null) return planSnapshot;
  return { ...planSnapshot, [COMMISSION_SNAPSHOT_KEY]: valid };
};

/** The commission copy of an existing project's plan, carried over when its plan copy is replaced. */
export const keepCommissionSnapshot = (nextPlanSnapshot, existingProject) => {
  const plan = parseJson(existingProject?.paymentPlan);
  const existing = normalizeCommissionPercent(plan?.[COMMISSION_SNAPSHOT_KEY]);
  return existing === null ? nextPlanSnapshot : withCommissionSnapshot(nextPlanSnapshot, existing);
};
