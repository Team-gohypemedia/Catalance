// Admin → Projects → project: "Project timeline" (round 4, E2). Everything that happened on the project,
// newest first: chat messages, proposals and hire, payments / payouts / refunds, PM and expert changes,
// and for AI PM projects also the AI's messages, decisions, approvals and changes. Works for every
// project (with or without the AI PM). Reuses the PM portal's timeline view with the admin route
// GET /admin/projects/:projectId/timeline?types=&limit= (backend/src/routes/admin-ops.routes.js).

import React, { useCallback } from "react";
import { useAuth } from "@/shared/context/AuthContext";
import { AiPmTimeline } from "@/modules/project-manager/components/AiPmTimeline";
import { requestJson } from "./admin-ops/admin-ops-api";

const AdminProjectTimeline = ({ projectId, refreshKey = null }) => {
  const { authFetch } = useAuth();
  const loadTimeline = useCallback(
    ({ types, limit } = {}) => {
      const params = new URLSearchParams();
      if (types) params.set("types", types);
      if (limit) params.set("limit", String(limit));
      const query = params.toString();
      return requestJson(authFetch, `/admin/projects/${encodeURIComponent(String(projectId || ""))}/timeline${query ? `?${query}` : ""}`);
    },
    [authFetch, projectId]
  );

  if (!projectId) return null;
  return <AiPmTimeline authFetch={authFetch} projectId={projectId} refreshKey={refreshKey} loadTimeline={loadTimeline} />;
};

export default AdminProjectTimeline;
