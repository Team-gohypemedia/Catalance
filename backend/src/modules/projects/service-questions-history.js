// Undo for Service Questions (Admin → Service Questions → History). Kept next to the service
// payment plan code; used by admin.controller.js.
//
// Before each change to a service's questions (save, delete, reorder, import, restore) a copy of all
// its questions, in the export shape (what Copy JSON gives and import reads), is kept in
// whatsapp-agent/setting-versions.js under scope "service_questions:<service slug>" (newest 30).
// Restore rebuilds the questions from a copy the way import does: question ids (slugs) stay, row ids
// change. Rules inside logic ({ type: "show_when" | "prefill" }) and option examples are kept as
// stored. Questions are shared with the website's guest chat, so a restore changes it too.
// Keeping a copy never blocks the admin's change.
//
//   createServiceQuestionHistory({ prisma, versions: { save, list, get }, logger? })
//     → { scopeFor, exportQuestions, keepCopy, list, restore }

import { AppError } from "../../utils/app-error.js";

/** A ServiceQuestion row as the admin page, Copy JSON and import read it. */
export const toQuestionExport = (q) => ({
  id: q.slug,
  question: q.text,
  type: q.type,
  required: q.required,
  options: q.options || [],
  logic: q.logic || [],
  subtitle: q.subtitle || "",
  saveResponse: q.saveResponse || false,
  showRecommendationPopup: q.showRecommendationPopup || false,
  disableAutoRecommendationPopup: q.disableAutoRecommendationPopup || false,
  questionResponseMode: q.questionResponseMode || "",
  questionReplyLength: q.questionReplyLength || "",
  nextQuestionSlug: q.nextQuestionSlug || "",
});

export const serviceQuestionsScope = (serviceSlug) => `service_questions:${serviceSlug}`;

const formatUtc = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "an earlier time" : `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
};

export const createServiceQuestionHistory = ({ prisma, versions, logger = console } = {}) => {
  const exportQuestions = async (serviceRowId) =>
    (await prisma.serviceQuestion.findMany({ where: { serviceId: serviceRowId }, orderBy: { order: "asc" } })).map(toQuestionExport);

  /** Keeps a copy of the service's questions as they are now. → version id | null; never throws. */
  const keepCopy = async ({ service, note = null, userId = null, skipIfSame = true } = {}) => {
    try {
      const value = await exportQuestions(service.id);
      const scope = serviceQuestionsScope(service.slug);
      if (skipIfSame) {
        // The same questions as the newest copy (a save that changed nothing): no new copy.
        const [newest] = await versions.list(scope, { limit: 1 }).catch(() => []);
        if (newest?.id) {
          const stored = await versions.get(newest.id).catch(() => null);
          if (stored && JSON.stringify(stored.value) === JSON.stringify(value)) return newest.id;
        }
      }
      return (await versions.save({ scope, value, note, userId })) || null;
    } catch (error) {
      logger?.warn?.(`[service-questions] could not keep a copy before the change: ${error?.message || error}`);
      return null;
    }
  };

  /** The copies, newest first: [{ id, note, createdAt, createdById }]. Throws a 503 when not set up. */
  const list = async (service, { limit = 30 } = {}) => {
    try {
      return await versions.list(serviceQuestionsScope(service.slug), { limit });
    } catch (error) {
      throw new AppError(error?.message || "Version history is not available on this server yet.", 503);
    }
  };

  /**
   * Puts copy `versionId` back: the questions as they are now are kept as a copy first (so a restore
   * can be undone too), then they are rebuilt from the copy with `buildRows(questions, serviceRowId)`
   * (the import rules). → { restoredVersionId, backupVersionId, questionCount }
   */
  const restore = async ({ service, versionId, userId = null, buildRows }) => {
    let version;
    try {
      version = await versions.get(versionId);
    } catch (error) {
      throw new AppError(error?.message || "Version history is not available on this server yet.", 503);
    }
    if (!version || version.scope !== serviceQuestionsScope(service.slug)) {
      throw new AppError("That saved copy was not found for this service.", 404);
    }
    if (!Array.isArray(version.value)) {
      throw new AppError("That saved copy can't be restored: it has no list of questions.", 400);
    }

    // Checked before anything changes: a copy that no longer passes the rules changes nothing.
    const rows = buildRows(version.value, service.id);
    const backupVersionId = await keepCopy({
      service,
      note: `Before restoring the copy from ${formatUtc(version.createdAt)}`,
      userId,
      skipIfSame: false,
    });

    await prisma.$transaction(async (tx) => {
      await tx.serviceQuestion.deleteMany({ where: { serviceId: service.id } });
      if (rows.length) await tx.serviceQuestion.createMany({ data: rows });
    });

    return { restoredVersionId: version.id, backupVersionId, questionCount: rows.length };
  };

  return { scopeFor: serviceQuestionsScope, exportQuestions, keepCopy, list, restore };
};
