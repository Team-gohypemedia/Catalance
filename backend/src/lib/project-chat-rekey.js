// Keeps one project chat when the expert of a project is set or changed (WS-E).
//
// The website opens a project chat by its service key: CHAT:<projectId>:<ownerId>:<freelancerId> once an
// expert is hired (lib/chat-conversation.js buildProjectChatServiceKey, pm.module.controller
// getCanonicalProjectChatServiceKey), and project:<projectId> before that. When the expert is hired or
// changed, the canonical key changes, so the client and the expert would land in a new, empty chat.
//
// moveProjectChat moves the chat to the new key:
//   - no conversation has the new key yet: the old conversation gets the new key (nothing else changes:
//     same id, same messages, same attachments, same read marks);
//   - one already has it: the old conversation's messages are moved into it (their times are kept, so the
//     history reads in order). The emptied old conversation is left as it is.
// Only the conversations of this one project are touched. Needs prisma.chatConversation and
// prisma.chatMessage (real client or a fake with findMany/findFirst/update/updateMany).

const text = (value) => String(value ?? "").trim();

/** CHAT:<projectId>:<ownerId>:<freelancerId>, or project:<projectId> without an expert (same rule as the website). */
export const projectChatServiceKey = ({ projectId, ownerId, freelancerId } = {}) => {
  const p = text(projectId);
  const o = text(ownerId);
  const f = text(freelancerId);
  if (p && o && f) return `CHAT:${p}:${o}:${f}`;
  return p ? `project:${p}` : "";
};

/**
 * @param {object} options
 * @param {string} options.projectId
 * @param {string} options.ownerId the client (project owner)
 * @param {string|null} options.fromFreelancerId the previous expert, or null for the chat before any hire
 * @param {string} options.toFreelancerId the expert who joins
 * @returns {Promise<{ moved: boolean, reason?: string, from: string, to: string, conversationId?: string,
 *   rekeyed?: string|null, merged?: string[], messagesMoved?: number }>}
 */
export const moveProjectChat = async ({ prisma, projectId, ownerId, fromFreelancerId = null, toFreelancerId } = {}) => {
  const to = projectChatServiceKey({ projectId, ownerId, freelancerId: toFreelancerId });
  const from = projectChatServiceKey({ projectId, ownerId, freelancerId: fromFreelancerId });
  if (!to.startsWith("CHAT:") || !from) return { moved: false, reason: "missing_ids", from, to };
  if (from === to) return { moved: false, reason: "same_key", from, to };
  if (typeof prisma?.chatConversation?.findMany !== "function") return { moved: false, reason: "no_chat_model", from, to };

  const sources = (await prisma.chatConversation.findMany({ where: { service: from }, orderBy: { createdAt: "asc" } })) || [];
  if (!sources.length) return { moved: false, reason: "no_old_chat", from, to };

  let target = await prisma.chatConversation.findFirst({ where: { service: to }, orderBy: { updatedAt: "desc" } });
  const result = { moved: true, from, to, rekeyed: null, merged: [], messagesMoved: 0 };
  for (const source of sources) {
    if (!target) {
      target = await prisma.chatConversation.update({ where: { id: source.id }, data: { service: to } });
      result.rekeyed = source.id;
      continue;
    }
    if (source.id === target.id) continue;
    const moved = await prisma.chatMessage.updateMany({ where: { conversationId: source.id }, data: { conversationId: target.id } });
    result.messagesMoved += Number(moved?.count || 0);
    result.merged.push(source.id);
  }
  result.conversationId = target?.id || null;
  return result;
};
