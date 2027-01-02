// Round 7 (lead): which projects a project manager may see in the AI PM pages. The same rule as every other PM page
// (the project page, Home, chats, Projects): the project's manager (Project.managerId). The AI PM's own humanPmId
// counts only while the project has no manager, so a PM moved off a project does not keep seeing it on the AI page
// until the next ops check copies the new manager over. Admins see everything (callers check isAdmin first).

/** true when this PM manages the project: its manager, or the AI PM's PM while the project has no manager. */
export const pmManagesProject = (actorId, { managerId = null, humanPmId = null } = {}) => {
  const id = String(actorId || "");
  if (!id) return false;
  if (managerId) return String(managerId) === id;
  return String(humanPmId || "") === id;
};

/** Prisma where-clause on AiPmProject for the same rule. */
export const pmVisibleAiProjectsWhere = (actorId) => ({
  OR: [{ project: { managerId: String(actorId) } }, { AND: [{ humanPmId: String(actorId) }, { project: { managerId: null } }] }],
});
