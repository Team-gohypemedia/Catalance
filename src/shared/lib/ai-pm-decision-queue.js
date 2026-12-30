// Pure helpers for the AI PM problems queue (src/modules/project-manager/components/AiPmDecisionQueue.jsx):
// filters, age words, groups of the same kind on one project and the body of a decision button.
// No React here, so node --test can check them (src/shared/lib/__tests__/ai-pm-decision-queue.test.mjs).

export const AGE_FILTERS = Object.freeze([
  { value: "any", label: "Any age", minHours: 0 },
  { value: "1d", label: "Older than 1 day", minHours: 24 },
  { value: "3d", label: "Older than 3 days", minHours: 72 },
  { value: "7d", label: "Older than 7 days", minHours: 168 },
]);

export const DEFAULT_QUEUE_FILTERS = Object.freeze({ type: "all", projectId: "all", ownerId: "all", age: "any" });

const HOUR_MS = 60 * 60 * 1000;

/** Hours since the decision was raised (the server's ageHours, else from createdAt). */
export const ageHoursOf = (row, now = Date.now()) => {
  if (Number.isFinite(Number(row?.ageHours)) && row?.ageHours !== null) return Number(row.ageHours);
  const created = row?.createdAt ? new Date(row.createdAt).getTime() : NaN;
  if (Number.isNaN(created)) return 0;
  return Math.max(0, Math.floor((now - created) / HOUR_MS));
};

/** "just now", "5 hours", "1 day", "3 days". */
export const ageLabel = (hours) => {
  const value = Math.max(0, Math.floor(Number(hours) || 0));
  if (value < 1) return "just now";
  if (value < 24) return `${value} hour${value === 1 ? "" : "s"}`;
  const days = Math.floor(value / 24);
  return `${days} day${days === 1 ? "" : "s"}`;
};

const ownerKey = (row) => row?.ownerId || "none";

/** The rows that match the filters ({ type, projectId, ownerId, age }; "all"/"any" match everything). */
export const filterDecisions = (rows, filters = DEFAULT_QUEUE_FILTERS, now = Date.now()) => {
  const list = Array.isArray(rows) ? rows : [];
  const minHours = AGE_FILTERS.find((item) => item.value === filters?.age)?.minHours || 0;
  return list.filter((row) => {
    if (filters?.type && filters.type !== "all" && row.type !== filters.type) return false;
    if (filters?.projectId && filters.projectId !== "all" && row.projectId !== filters.projectId) return false;
    if (filters?.ownerId && filters.ownerId !== "all" && ownerKey(row) !== filters.ownerId) return false;
    if (minHours && ageHoursOf(row, now) < minHours) return false;
    return true;
  });
};

/** Oldest first: the decision waiting longest is the one to look at first. */
export const sortDecisions = (rows) =>
  [...(Array.isArray(rows) ? rows : [])].sort((a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime());

/** The choices each filter offers, from the rows on the page: { types, projects, owners } (value, label, count). */
export const filterOptions = (rows, typeLabels = {}) => {
  const count = (keyOf, labelOf) => {
    const map = new Map();
    for (const row of Array.isArray(rows) ? rows : []) {
      const key = keyOf(row);
      if (!key) continue;
      const item = map.get(key) || { value: key, label: labelOf(row), count: 0 };
      item.count += 1;
      map.set(key, item);
    }
    return [...map.values()].sort((a, b) => b.count - a.count || String(a.label).localeCompare(String(b.label)));
  };
  return {
    types: count((row) => row.type, (row) => typeLabels[row.type] || row.type),
    projects: count((row) => row.projectId, (row) => row.projectTitle || "Untitled project"),
    owners: count(ownerKey, (row) => (row.ownerId ? row.ownerName || "Project manager" : "No project manager")),
  };
};

/** Open decisions of the same kind on the same project as `row` (for "Close all of this kind"). */
export const sameKindIds = (rows, row) =>
  (Array.isArray(rows) ? rows : [])
    .filter((item) => item.status === "OPEN" && item.type === row?.type && item.projectId && item.projectId === row?.projectId)
    .map((item) => item.id);

/** Kinds a bulk close never touches: a confirmed part needs the Confirm button. */
export const BULK_SKIP_TYPES = Object.freeze(["PHASE_READY"]);
export const bulkClosableIds = (rows, ids) => {
  const wanted = new Set(ids || []);
  return (Array.isArray(rows) ? rows : []).filter((row) => wanted.has(row.id) && row.status === "OPEN" && !BULK_SKIP_TYPES.includes(row.type)).map((row) => row.id);
};

/** yyyy-mm-dd of today in India time (the date picker's earliest day). */
export const todayInIndia = (now = Date.now()) => {
  const shifted = new Date(now + 330 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
};

/** Is "yyyy-mm-dd" a Sunday? (Due dates are working days: Monday to Saturday.) */
export const isSundayKey = (key) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(key || ""))) return false;
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 0;
};

/**
 * The request body of a decision button. `form` = { date, text, note, tellClient, close } from the dialog;
 * only what this kind of button uses is sent.
 */
export const actionBody = (name, def = {}, form = {}) => {
  const body = { action: name };
  const note = String(form.note || "").trim();
  if (def.input === "date") {
    body.date = String(form.date || "");
    if (typeof form.tellClient === "boolean") body.tellClient = form.tellClient;
  }
  if (def.input === "text") body.text = String(form.text || "").trim();
  if (note) body.note = note;
  if (def.canKeepOpen && typeof form.close === "boolean") body.close = form.close;
  return body;
};

/** What a button needs before it can be pressed: null when ready, else a short reason. */
export const actionProblem = (def = {}, form = {}, now = Date.now()) => {
  if (def.input === "date") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(form.date || ""))) return "Pick the new date.";
    if (form.date < todayInIndia(now)) return "Pick today or a later day.";
    if (isSundayKey(form.date)) return "Pick a working day (Monday to Saturday).";
  }
  if (def.input === "text") {
    const text = String(form.text || "").trim();
    if (!text) return "Write the message first.";
    if (text.length > 2000) return "Keep the message under 2000 characters.";
  }
  return null;
};
