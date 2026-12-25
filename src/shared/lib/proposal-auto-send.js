/**
 * Sends a saved proposal to the top matched experts (max 5, chosen by the
 * backend ranking). There is no manual "pick freelancers" step for clients.
 *
 * Calls for the same project share one in-flight request, so double clicks
 * or effects that run twice never trigger two sends.
 */

const inFlightAutoSends = new Map();

export const resolveProposalProjectId = (proposal = {}) => {
  const candidates = [
    proposal?.syncedProjectId,
    proposal?.projectId,
    proposal?.project?.id,
    String(proposal?.id || "").startsWith("draft-project:")
      ? String(proposal.id).replace(/^draft-project:/, "")
      : null,
  ];

  for (const candidate of candidates) {
    const normalized = String(candidate || "").trim();
    if (normalized) return normalized;
  }

  return null;
};

export const autoSendProposalToTopMatches = async ({ authFetch, projectId }) => {
  if (typeof authFetch !== "function") {
    throw new Error("authFetch is required to send the proposal.");
  }

  const normalizedProjectId = String(projectId || "").trim();
  if (!normalizedProjectId) {
    throw new Error("Save the proposal before finding an expert.");
  }

  if (inFlightAutoSends.has(normalizedProjectId)) {
    return inFlightAutoSends.get(normalizedProjectId);
  }

  const request = (async () => {
    const response = await authFetch(
      `/projects/${encodeURIComponent(normalizedProjectId)}/auto-send`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
        suppressToast: true,
      },
    );
    const payload = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(payload?.message || "Unable to send your proposal right now.");
    }

    return payload?.data || payload || {};
  })();

  inFlightAutoSends.set(normalizedProjectId, request);

  try {
    return await request;
  } finally {
    inFlightAutoSends.delete(normalizedProjectId);
  }
};

export const describeAutoSendResult = (result = {}) => {
  const sentCount = Array.isArray(result?.sentFreelancerIds)
    ? result.sentFreelancerIds.length
    : 0;
  const invitedCount = Number(result?.invitedCount) || 0;

  if (result?.alreadyHired) {
    return "You already hired an expert for this project.";
  }

  if (sentCount > 0) {
    return `Your proposal was sent to ${sentCount} top ${sentCount === 1 ? "expert" : "experts"}. We'll let you know when an expert accepts.`;
  }

  if (invitedCount > 0) {
    return "Your proposal is with our top experts. We'll let you know when an expert accepts.";
  }

  return "We are finding the right experts for you. We'll let you know when an expert accepts.";
};
