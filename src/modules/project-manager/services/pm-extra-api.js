// API calls the human PM portal pages need beyond pm-api.js (Chat list, Appointments actions,
// Disputes, spreadsheet downloads).
// Errors carry .status and .payload, so a page can read a 409's conflicts and suggested slots,
// or fall back when an endpoint answers 404 because it is not live yet.

import { readDownloadFilename, reportFallbackFilename } from "../lib/pm-reports.js";

const asQuery = (params = {}) => {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") return;
    search.set(key, String(value));
  });
  const query = search.toString();
  return query ? `?${query}` : "";
};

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
  return payload;
};

export const isNotFoundError = (error) => Number(error?.status) === 404;
export const isConflictError = (error) => Number(error?.status) === 409;

export const pmExtraApi = {
  /**
   * GET /pm/conversations?filter=active|all&q=&limit=
   * → [{ projectId, title, status, client, freelancer, lastMessage, unreadCount, updatedAt }]
   */
  async listConversations(authFetch, { filter = "active", q = "", limit = 100 } = {}) {
    const payload = await send(
      authFetch,
      `/pm/conversations${asQuery({ filter, q: String(q || "").trim(), limit })}`
    );
    if (Array.isArray(payload?.data)) return payload.data;
    return Array.isArray(payload) ? payload : [];
  },

  /**
   * POST /pm/meetings with { projectId, title, participantScope, platform, notes, startsAt, endsAt,
   * meetingLink?, force? } → { meeting, notified: { client, freelancer } | null }.
   * A clash answers 409 { error, conflicts, suggestedSlots }.
   */
  async scheduleMeeting(authFetch, body) {
    const payload = await send(authFetch, "/pm/meetings", { method: "POST", body });
    return { meeting: payload?.data ?? null, notified: payload?.notified ?? null };
  },

  /**
   * PATCH /pm/meetings/:id/reschedule with { startsAt, endsAt, force? } → { meeting, notified | null }.
   * A clash answers 409 { error, conflicts, suggestedSlots }.
   */
  async rescheduleMeeting(authFetch, meetingId, { startsAt, endsAt, force = false }) {
    const payload = await send(authFetch, `/pm/meetings/${encodeURIComponent(meetingId)}/reschedule`, {
      method: "PATCH",
      body: { startsAt, endsAt, ...(force ? { force: true } : {}) },
    });
    return { meeting: payload?.data ?? null, notified: payload?.notified ?? null };
  },

  /** POST /pm/meetings/conflicts with { startsAt, endsAt } → { hasConflict, conflicts, suggestedSlots }. */
  async checkMeetingConflicts(authFetch, { startsAt, endsAt }) {
    const payload = await send(authFetch, "/pm/meetings/conflicts", {
      method: "POST",
      body: { startsAt, endsAt },
    });
    return payload?.data ?? payload ?? null;
  },

  /** GET /appointments: for a PM, every appointment where they are the manager, with bookedBy. */
  async listManagerAppointments(authFetch) {
    const payload = await send(authFetch, "/appointments");
    return Array.isArray(payload?.data) ? payload.data : [];
  },

  /**
   * PATCH /appointments/:id/status with { status: APPROVED | REJECTED | CANCELLED, meetingLink? }.
   * Only the appointment's own manager may call it.
   */
  async setAppointmentStatus(authFetch, appointmentId, { status, meetingLink } = {}) {
    const link = String(meetingLink || "").trim();
    const payload = await send(authFetch, `/appointments/${encodeURIComponent(appointmentId)}/status`, {
      method: "PATCH",
      body: { status, ...(link ? { meetingLink: link } : {}) },
    });
    return payload?.data ?? null;
  },

  /**
   * GET /disputes: for a PM, only disputes assigned to them or raised on a project they manage.
   * → [{ id, description, status: OPEN | IN_PROGRESS | RESOLVED, resolutionNotes, meetingLink,
   *      meetingDate, projectId, project: { title, owner, manager, proposals: [{ freelancer }] },
   *      raisedBy: { id, fullName, role }, manager, createdAt, updatedAt }]
   */
  async listDisputes(authFetch) {
    const payload = await send(authFetch, "/disputes");
    if (Array.isArray(payload?.data)) return payload.data;
    return Array.isArray(payload) ? payload : [];
  },

  /** GET /disputes/:id → the dispute with project, raisedBy and manager. 403 when out of the PM's scope. */
  async getDispute(authFetch, disputeId) {
    const payload = await send(authFetch, `/disputes/${encodeURIComponent(disputeId)}`);
    return payload?.data ?? null;
  },

  /**
   * PATCH /disputes/:id. A PM may send status (OPEN | IN_PROGRESS | RESOLVED) and resolutionNotes
   * (it replaces the stored notes). Only defined fields are sent. → the updated dispute row.
   */
  async updateDispute(authFetch, disputeId, { status, resolutionNotes } = {}) {
    const body = {};
    if (status !== undefined) body.status = status;
    if (resolutionNotes !== undefined) body.resolutionNotes = resolutionNotes;
    const payload = await send(authFetch, `/disputes/${encodeURIComponent(disputeId)}`, {
      method: "PATCH",
      body,
    });
    return payload?.data ?? null;
  },

  /**
   * GET /pm/reports/export?type=projects|payments|meetings&from=YYYY-MM-DD&to=YYYY-MM-DD → text/csv.
   * Fetched with authFetch (a plain link would not carry the login token), then saved as a file named
   * by Content-Disposition, else catalance-<type>-<date>.csv. Errors carry .status (404: not live yet).
   * `save(blob, filename)` is for tests; the browser default clicks a temporary download link.
   */
  async downloadReport(authFetch, { type, from, to } = {}, { save = saveBlobAsFile, now = Date.now() } = {}) {
    const response = await authFetch(`/pm/reports/export${asQuery({ type, from, to })}`, {
      headers: { Accept: "text/csv" },
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      const message =
        (typeof payload?.message === "string" && payload.message) ||
        (typeof payload?.error === "string" && payload.error) ||
        "Request failed";
      const error = new Error(message);
      error.status = response.status;
      error.payload = payload;
      throw error;
    }
    const blob = await response.blob();
    const filename = readDownloadFilename(
      response.headers?.get?.("Content-Disposition"),
      reportFallbackFilename(type, now)
    );
    save(blob, filename);
    return { filename, size: Number(blob?.size) || 0 };
  },
};

function saveBlobAsFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Some browsers start the download after click returns, so the URL is freed a moment later.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
