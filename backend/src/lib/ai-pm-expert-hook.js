// Tells the AI project manager that a project's expert was changed (WS-E), so it brings the new expert into
// the same project chat and welcomes them with the brief, the files and the work already done.
// Off unless AI_PM_ENABLED=true. Fire-and-forget: never throws and never delays the change; an AI project
// that does not exist (the AI does not run this project) is simply skipped by the engine.

export const notifyAiPmExpertChanged = ({ projectId = null, freelancerId = null, userId = null, reason = null } = {}) => {
  if (String(process.env.AI_PM_ENABLED || "").trim().toLowerCase() !== "true") return;
  if (!projectId || !freelancerId) return;
  import("../modules/ai-pm/index.js")
    .then((mod) =>
      mod?.getAiPm?.()?.attachExpert?.(String(projectId), String(freelancerId), {
        mode: "change",
        userId: userId || null,
        reason: reason || null,
        trigger: userId ? `user:${userId}` : "expert_changed",
      })
    )
    .catch((error) => console.warn("[AI PM] expert change not passed to the AI project manager:", error?.message || error));
};
