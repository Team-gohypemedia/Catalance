// API calls for the PM Home page. Same pattern as pm-api.js: pass authFetch.
// Errors carry .status and .payload, so the page can fall back to the old list on a 404
// (a backend without /pm/home).

const asQuery = (params = {}) => {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") return;
    search.set(key, String(value));
  });
  const query = search.toString();
  return query ? `?${query}` : "";
};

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

export const isNotFound = (error) => Number(error?.status) === 404;

export const pmHomeApi = {
  /**
   * GET /pm/home?status=WAITING_FOR_ME&clientId=&expertId=&managerId=&q=
   * → { counts: { stuck, late, onTrack, waitingForMe, total }, rows, filters, viewer: { isLead } }
   */
  async getHome(authFetch, params = {}) {
    const payload = await send(authFetch, `/pm/home${asQuery(params)}`);
    const data = payload?.data ?? {};
    return {
      counts: data.counts || {},
      rows: Array.isArray(data.rows) ? data.rows : [],
      filters: data.filters || { clients: [], experts: [], managers: [] },
      viewer: data.viewer || { isLead: false },
    };
  },

  /**
   * GET /pm/projects/:id/health
   * → { health, problem, decisions, recentMessages, client, expert, manager }
   */
  async getProjectHealth(authFetch, projectId) {
    const payload = await send(authFetch, `/pm/projects/${id(projectId)}/health`);
    return payload?.data ?? null;
  },

  /** POST /ai-pm/projects/:projectId/takeover → the whole answer ({ data, message? }). */
  takeOver(authFetch, projectId) {
    return send(authFetch, `/ai-pm/projects/${id(projectId)}/takeover`, { method: "POST", body: {} });
  },
};
