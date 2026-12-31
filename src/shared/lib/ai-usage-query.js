// Admin → AI Usage: the filters and the query string they become.

export const DEFAULT_AI_USAGE_FILTERS = Object.freeze({
  days: "30",
  from: "",
  to: "",
  visitorType: "ALL",
  featureKey: "ALL",
  model: "ALL",
  status: "ALL",
  mode: "ALL",
  projectId: "ALL",
  userId: "ALL",
  guestSessionId: "",
  pagePath: "",
});

export const buildAiUsageQuery = (filters = {}, extra = {}) => {
  const query = new URLSearchParams();
  Object.entries({ ...filters, ...extra }).forEach(([key, raw]) => {
    const value = String(raw ?? "").trim();
    if (value && value !== "ALL") query.set(key, value);
  });
  // Picked dates replace the "last N days" preset.
  if (query.has("from")) query.delete("days");
  return query.toString();
};

const VISITOR_LABELS = { authenticated: "Signed in", guest: "Guest", system: "System" };
const STATUS_LABELS = { ok: "Answered", error: "Errors" };
const MODE_LABELS = { live: "Live only", test: "Tests only" };

/** Short chips that say what is being shown. options: { features, models, projects, users } */
export const describeAiUsageFilters = (filters = {}, options = {}) => {
  const labelOf = (list, value) => (list || []).find((item) => item.value === value)?.label || value;
  const set = (value) => Boolean(value) && value !== "ALL";
  const badges = [];
  if (filters.from || filters.to) badges.push(`${filters.from || "Start"} to ${filters.to || "today"}`);
  else badges.push(`Last ${filters.days || "30"} days`);
  if (set(filters.visitorType)) badges.push(VISITOR_LABELS[filters.visitorType] || filters.visitorType);
  if (set(filters.featureKey)) badges.push(`Feature: ${labelOf(options.features, filters.featureKey)}`);
  if (set(filters.model)) badges.push(`Model: ${filters.model}`);
  if (set(filters.status)) badges.push(STATUS_LABELS[filters.status] || filters.status);
  if (set(filters.mode)) badges.push(MODE_LABELS[filters.mode] || filters.mode);
  if (set(filters.projectId)) badges.push(`Project: ${labelOf(options.projects, filters.projectId)}`);
  if (set(filters.userId)) badges.push(`User: ${labelOf(options.users, filters.userId)}`);
  if (filters.guestSessionId) badges.push(`Guest: ${filters.guestSessionId}`);
  if (filters.pagePath) badges.push(`Page: ${filters.pagePath}`);
  return badges;
};

/** The filter a click on a breakdown row sets, or null when the row cannot be filtered. */
export const filterForBreakdownRow = (dimension, key) => {
  const field = { feature: "featureKey", model: "model", project: "projectId", user: "userId", guest: "guestSessionId" }[dimension];
  return field && key ? { [field]: key } : null;
};
