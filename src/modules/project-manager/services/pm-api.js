const asQuery = (params = {}) => {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") return;
    search.set(key, String(value));
  });
  const query = search.toString();
  return query ? `?${query}` : "";
};

const readPayload = async (response) => {
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(payload?.message || payload?.error || "Request failed");
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
};

const readJson = async (response) => {
  const payload = await readPayload(response);
  return payload?.data ?? payload ?? null;
};

const request = async (authFetch, path, options = {}) => {
  const response = await authFetch(path, options);
  return readJson(response);
};

// Same as request, but resolves with the whole JSON body ({ data, message, ... }).
const requestPayload = async (authFetch, path, options = {}) => {
  const response = await authFetch(path, options);
  return (await readPayload(response)) || {};
};

export const pmApi = {
  async getDashboard(authFetch) {
    return await request(authFetch, "/pm/dashboard/summary");
  },

  getUpcomingMeetings(authFetch) {
    return request(authFetch, "/pm/dashboard/upcoming-meetings");
  },

  getProjects(authFetch) {
    return request(authFetch, "/pm/projects");
  },

  getProjectDetails(authFetch, projectId) {
    return request(authFetch, `/pm/projects/${projectId}/details`);
  },

  getProjectMessages(authFetch, projectId) {
    return request(authFetch, `/pm/projects/${projectId}/messages`);
  },

  // `scope`: "CLIENT", "FREELANCER" or "BOTH" (the server's default).
  sendProjectMessage(authFetch, projectId, content, scope) {
    return request(authFetch, `/pm/projects/${projectId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(scope ? { content, scope } : { content }),
    });
  },

  getProjectMilestones(authFetch, projectId) {
    return request(authFetch, `/pm/projects/${projectId}/milestones`);
  },

  updateProjectSop(authFetch, projectId, payload) {
    return request(authFetch, `/pm/projects/${projectId}/sop`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  approveSop(authFetch, projectId) {
    return request(authFetch, `/pm/projects/${projectId}/approve-sop`, {
      method: "POST",
    });
  },

  holdSop(authFetch, projectId) {
    return request(authFetch, `/pm/projects/${projectId}/hold-sop`, {
      method: "POST",
    });
  },

  holdTask(authFetch, projectId, { taskId, phaseId, isHeld }) {
    return request(authFetch, `/pm/projects/${projectId}/tasks/hold`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskId, phaseId, isHeld }),
    });
  },

  approveTask(authFetch, projectId, { taskId, phaseId }) {
    return request(authFetch, `/pm/projects/${projectId}/tasks/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskId, phaseId }),
    });
  },

  generateProjectSop(authFetch, payload) {
    return request(authFetch, "/ai/sop", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  approveMilestone(authFetch, projectId, phase, pmNote) {
    return request(authFetch, `/pm/projects/${projectId}/milestone-approval`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phase, pmNote }),
    });
  },

  escalateProject(authFetch, projectId, reason, description) {
    return request(authFetch, `/pm/projects/${projectId}/escalate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason, description }),
    });
  },

  // Resolves with { data: project, completed, alreadyCompleted?, missing: [keys], message, warnings? }.
  // A blocked closure rejects (400) with the reasons in error.message and error.payload.details.blockers.
  finalizeHandover(authFetch, projectId, checklist) {
    return requestPayload(authFetch, `/pm/projects/${projectId}/finalize-handover`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        handoverConfirmed: Boolean(checklist.sourceCodeTransferred),
        deliverablesConfirmed: Boolean(checklist.documentationFinalized),
        finalFilesDelivered: Boolean(checklist.finalFilesDelivered),
        receiptConfirmed: Boolean(checklist.credentialsShared),
        noIssuesConfirmed: Boolean(checklist.noPendingIssues),
      }),
    });
  },

  getMeetings(authFetch, params = {}) {
    return request(authFetch, `/pm/meetings${asQuery(params)}`);
  },

  getManagerAvailability(authFetch, managerId, params = {}) {
    return request(
      authFetch,
      `/appointments/availability${asQuery({ managerId, ...params })}`
    );
  },

  setManagerAvailability(authFetch, payload) {
    return request(authFetch, "/appointments/availability", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  detectMeetingConflicts(authFetch, payload) {
    return request(authFetch, "/pm/meetings/conflicts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  // Resolves with the meeting. When the server says who was told about it, that is added as
  // meeting.notified ({ client, freelancer, email: { client, freelancer }, chatMessage }).
  // A slot conflict rejects with status 409 and error.payload = { error, conflicts, suggestedSlots }.
  async createMeeting(authFetch, payload) {
    const body = await requestPayload(authFetch, "/pm/meetings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const meeting = body?.data ?? null;
    if (body?.notified && typeof body.notified === "object") {
      return { ...(meeting || {}), notified: body.notified };
    }
    return meeting;
  },

  rescheduleMeeting(authFetch, meetingId, payload) {
    return request(authFetch, `/pm/meetings/${meetingId}/reschedule`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  searchFreelancers(authFetch, params = {}) {
    return request(authFetch, `/pm/freelancers${asQuery(params)}`);
  },

  getFreelancerDetails(authFetch, freelancerId) {
    return request(authFetch, `/pm/freelancers/${freelancerId}`);
  },

  inviteFreelancer(authFetch, freelancerId, payload) {
    return request(authFetch, `/pm/freelancers/${freelancerId}/invite`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  replaceFreelancer(authFetch, projectId, freelancerId) {
    return request(authFetch, `/pm/projects/${projectId}/replace-freelancer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ freelancerId }),
    });
  },

  addInternalReview(authFetch, freelancerId, payload) {
    return request(authFetch, `/pm/freelancers/${freelancerId}/internal-review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  getProfile(authFetch) {
    return request(authFetch, "/pm/profile");
  },

  submitProfileEdit(authFetch, payload) {
    return request(authFetch, "/pm/profile-update-request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  getActiveProfileRequest(authFetch) {
    return request(authFetch, "/pm/profile-update-request/active");
  },

  async listReports(authFetch) {
    return await request(authFetch, "/pm/reports");
  },

  createReport(authFetch, payload) {
    return request(authFetch, "/pm/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  getReport(authFetch, reportId) {
    return request(authFetch, `/pm/reports/${reportId}`);
  },

  createProjectSetup(authFetch, payload) {
    return request(authFetch, "/pm/projects/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  getNotifications(authFetch) {
    return request(authFetch, "/pm/notifications");
  },

  // The raw project (GET /projects/:id: its manager, an admin or a subadmin may read it). Gives what
  // the details call does not: the status enum (PAUSED, COMPLETED...), timeline, spent,
  // closureVerifiedAt, disputes ({ id, status }), manager and the computed paymentPlan.
  getProjectRecord(authFetch, projectId) {
    return request(authFetch, `/projects/${encodeURIComponent(projectId)}`);
  },

  // Resolves with { data: project, message, aiPm: { present, paused, status }, notified }.
  // 400 already paused / completed, 403, 409 when the status changed meanwhile.
  pauseProject(authFetch, projectId, { reason = "" } = {}) {
    const text = String(reason || "").trim();
    return requestPayload(authFetch, `/projects/${encodeURIComponent(projectId)}/pause`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(text ? { reason: text } : {}),
    });
  },

  // Resolves with { data, message, status: { from, to, source }, aiPm: { present, resumed, status }, notified }.
  resumeProject(authFetch, projectId, { reason = "" } = {}) {
    const text = String(reason || "").trim();
    return requestPayload(authFetch, `/projects/${encodeURIComponent(projectId)}/resume`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(text ? { reason: text } : {}),
    });
  },

  // payload: { title?, description?, timeline?, budget?, reason? } (reason is required with a budget).
  // Resolves with { data, changes: [{ field, from, to }], paymentPlan, cancelledLinks, expertShare, message }.
  editProject(authFetch, projectId, payload) {
    return requestPayload(authFetch, `/pm/projects/${encodeURIComponent(projectId)}/edit`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload || {}),
    });
  },

  // What a new price would do, saving nothing. Resolves with { data, preview: true, changes,
  // paymentPlan, paymentPlanBefore, cancelledLinks (status WILL_CANCEL) | null, linksUnknown?,
  // expertShare, message }.
  previewProjectEdit(authFetch, projectId, budget) {
    return requestPayload(
      authFetch,
      `/pm/projects/${encodeURIComponent(projectId)}/edit-preview${asQuery({ budget })}`
    );
  },
};
