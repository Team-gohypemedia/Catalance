// The PM Home filters live in the URL query, so a reload keeps them:
//   ?status=STUCK|LATE|ON_TRACK|WAITING_FOR_ME&clientId=&expertId=&managerId=&managedBy=AI|<pmId>&q=&project=<id>
// round 7 (S1): managedBy ("Managed by": AI, or a project manager who runs the project by hand) is filtered
// by the server like the client and expert filters, so the counts at the top follow it.
// `project` keeps the side panel open. Pure, so node:test covers it
// (src/shared/lib/__tests__/pm-home-filters.test.mjs).

export const HOME_STATUS_FILTERS = ["STUCK", "LATE", "ON_TRACK", "WAITING_FOR_ME"];
export const HOME_FILTER_KEYS = ["status", "clientId", "expertId", "managerId", "managedBy", "q"];
export const SEARCH_DEBOUNCE_MS = 300;

export const HOME_STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "STUCK", label: "Stuck" },
  { value: "LATE", label: "Late" },
  { value: "ON_TRACK", label: "On track" },
  { value: "WAITING_FOR_ME", label: "Waiting for a decision" },
];

const readParam = (params, key) => {
  const value = params && typeof params.get === "function" ? params.get(key) : null;
  return String(value ?? "").trim();
};

/** { status, clientId, expertId, managerId, managedBy, q, project } from the URL; an unknown status reads as "". */
export const readHomeFilters = (params) => {
  const status = readParam(params, "status").toUpperCase();
  return {
    status: HOME_STATUS_FILTERS.includes(status) ? status : "",
    clientId: readParam(params, "clientId"),
    expertId: readParam(params, "expertId"),
    managerId: readParam(params, "managerId"),
    managedBy: readParam(params, "managedBy"),
    q: readParam(params, "q"),
    project: readParam(params, "project"),
  };
};

/** A copy of the query with `patch` applied: an empty value (or "ALL") removes the key. Other keys stay. */
export const withHomeParams = (params, patch = {}) => {
  const next = new URLSearchParams(params ? params.toString() : "");
  Object.entries(patch).forEach(([key, value]) => {
    const text = String(value ?? "").trim();
    if (!text || text.toUpperCase() === "ALL") next.delete(key);
    else next.set(key, text);
  });
  return next;
};

/** Drops every filter (status, client, expert, PM, managed by, search) and keeps the rest, such as the open panel. */
export const clearHomeFilters = (params) =>
  withHomeParams(params, Object.fromEntries(HOME_FILTER_KEYS.map((key) => [key, ""])));

/** True when a filter other than the status count is on (they decide the "No projects match" message). */
export const hasOtherHomeFilters = (filters) =>
  Boolean(filters?.clientId || filters?.expertId || filters?.managerId || filters?.managedBy || filters?.q);

/** True when any filter is on, so "Clear filters" shows. */
export const hasHomeFilters = (filters) => Boolean(filters?.status) || hasOtherHomeFilters(filters);

/**
 * The query for GET /pm/home. The health statuses are filtered on the page (no reload on a click),
 * so only WAITING_FOR_ME goes to the server, which knows whose decisions wait.
 */
export const homeApiParams = (filters) => {
  const source = filters || {};
  const params = {};
  if (source.status === "WAITING_FOR_ME") params.status = "WAITING_FOR_ME";
  ["clientId", "expertId", "managerId", "managedBy", "q"].forEach((key) => {
    const value = String(source[key] ?? "").trim();
    if (value) params[key] = value;
  });
  return params;
};

/**
 * round 7 (S1): the "Managed by" choices from the API's filters.managedBy ([{ id: "AI", name: "AI" }, PMs]):
 * "Anyone" first, then AI, then the project managers by name. A server without the list still offers AI.
 */
export const managedByOptions = (entries) => {
  const people = (Array.isArray(entries) ? entries : []).filter((entry) => String(entry?.id ?? "").trim().toUpperCase() !== "AI");
  return [{ value: "", label: "Anyone" }, { value: "AI", label: "AI" }, ...toFilterOptions(people, "").slice(1)];
};

/** [{ value, label }] for a select, from the API's [{ id, name }], with the "any" option first. */
export const toFilterOptions = (entries, anyLabel) => {
  const seen = new Set();
  const options = [];
  (Array.isArray(entries) ? entries : []).forEach((entry) => {
    const value = String(entry?.id ?? "").trim();
    if (!value || seen.has(value)) return;
    seen.add(value);
    options.push({ value, label: String(entry?.name || "").trim() || "No name" });
  });
  options.sort((left, right) => left.label.localeCompare(right.label));
  return [{ value: "", label: anyLabel }, ...options];
};
