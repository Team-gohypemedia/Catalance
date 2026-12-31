// API calls for handing a project to a human PM and back to the AI. Same pattern as pm-api.js:
// pass authFetch. Errors carry .status and .payload (for example a 409 when the PM is full).

import { assignRequestBody, giveBackRequestBody } from "../lib/pm-assign.js";

const id = (value) => encodeURIComponent(String(value ?? ""));

const send = async (authFetch, path, { method = "GET", body } = {}) => {
  const response = await authFetch(path, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      (typeof payload?.message === "string" && payload.message) ||
      (typeof payload?.error === "string" && payload.error) ||
      "Request failed";
    const error = new Error(message);
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload || {};
};

export const pmAssignApi = {
  /** GET /pm/managers → [{ id, name, runningProjects, waitingDecisions, capacity, atCapacity, isYou }] */
  async listManagers(authFetch) {
    const payload = await send(authFetch, "/pm/managers");
    return Array.isArray(payload?.data) ? payload.data : [];
  },

  /**
   * POST /pm/projects/:id/assign-pm with { pmId, reason, force? } (force only for an admin)
   * → { data: { projectId, manager, mode }, history, notified: { newPm, client, expert }, message }
   */
  assignPm(authFetch, projectId, { pmId, reason, force = false } = {}) {
    return send(authFetch, `/pm/projects/${id(projectId)}/assign-pm`, {
      method: "POST",
      body: assignRequestBody({ pmId, reason, force }),
    });
  },

  /** POST /pm/projects/:id/give-back-to-ai with { note? } → { data: { projectId, mode }, history, message } */
  giveBackToAi(authFetch, projectId, { note } = {}) {
    return send(authFetch, `/pm/projects/${id(projectId)}/give-back-to-ai`, {
      method: "POST",
      body: giveBackRequestBody(note),
    });
  },

  /** GET /pm/projects/:id/manager-history → [{ at, kind, from, to, by, reason }], newest first. */
  async getManagerHistory(authFetch, projectId) {
    const payload = await send(authFetch, `/pm/projects/${id(projectId)}/manager-history`);
    return Array.isArray(payload?.data) ? payload.data : [];
  },
};
