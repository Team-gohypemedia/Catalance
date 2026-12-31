// Round 5 (P4): the expert's project page shows which SOP steps wait for the client.
// The AI project manager answers GET /api/ai-pm/expert/projects/:projectId/client-waits with
// { items: [{ key, state, label, dueDate }] } (key = the step's "<phaseId>-<taskId>", like the page's uniqueKey):
//   "waiting":  the step waits for the client (on hold until the client sends it)
//   "client":   a step the client provides (never the expert's work), not asked yet
//   "received": a step the client provided, done when it arrived
//
//   clientWaitsByKey(payload)        → Map(key → item), only well formed items
//   clientWaitBadge(item, { now })   → { text, title, tone } | null
//
// Pure: no React, no fetch.

const STATES = new Set(["waiting", "client", "received"]);

const clean = (value, max = 120) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
};

/** The items of the route's answer ({ data: { items } }, { items } or a list), keyed by step. */
export const clientWaitsByKey = (payload) => {
  const items = Array.isArray(payload) ? payload : Array.isArray(payload?.items) ? payload.items : Array.isArray(payload?.data?.items) ? payload.data.items : [];
  const map = new Map();
  for (const item of items) {
    const key = clean(item?.key, 200);
    if (!key || !STATES.has(item?.state) || map.has(key)) continue;
    map.set(key, { key, state: item.state, label: clean(item.label) || "Files from the client", dueDate: item.dueDate || null });
  }
  return map;
};

const dayLabel = (value, now) => {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  const options = { day: "numeric", month: "short", timeZone: "Asia/Kolkata" };
  const sameYear = new Date(now).getUTCFullYear() === date.getUTCFullYear();
  return date.toLocaleDateString("en-IN", sameYear ? options : { ...options, year: "numeric" });
};

/** The badge for one step, or null when the step does not wait for the client. */
export const clientWaitBadge = (item, { now = Date.now() } = {}) => {
  if (!item || !STATES.has(item.state)) return null;
  const label = clean(item.label) || "Files from the client";
  if (item.state === "waiting") {
    const due = dayLabel(item.dueDate, now);
    return {
      text: "Waiting for the client",
      title: `Waiting for the client: ${label}${due ? `, asked for by ${due}` : ""}. You get this step once the client sends it.`,
      tone: "waiting",
    };
  }
  if (item.state === "client") {
    return { text: "Client's step", title: `The client sends this: ${label}. There is no work for you in this step.`, tone: "client" };
  }
  return { text: "Sent by the client", title: `The client sent this: ${label}. Find it in the project chat or files.`, tone: "received" };
};
