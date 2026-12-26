// Versions of the AI project manager's training (table ai_pm_brain_versions, Prisma AiPmBrain).
//
//   status "draft"      at most one row: what admins are editing (the AI PM does not use it)
//   status "published"  the live version (highest version number wins)
//   status "archived"   earlier published versions, kept for roll back
//
// Publishing always creates a new numbered version, so roll back is "publish an old version's
// content again" and the history stays a straight line. Every version records who made it; the
// admin page shows their names. The engine reads the live version through getLive(), cached for
// 30 s. Without the table (migration not applied) getLive() returns null and the AI PM runs exactly
// as it did before training existed.

import { clamp, emptyContent, validateContent } from "./content.js";

const MISSING_TABLE_CODES = new Set(["P2021", "P2022"]);

export const isMissingTableError = (error) =>
  MISSING_TABLE_CODES.has(error?.code) || /ai_pm_brain_versions|does not exist/i.test(String(error?.message || ""));

const httpError = (statusCode, message, extra = {}) => Object.assign(new Error(message), { statusCode, ...extra });

export const unavailableError = () =>
  httpError(
    503,
    "AI PM training is not set up on this server yet: the database table is missing. Apply the migration 20261227120000_add_ai_pm_brain (npx prisma migrate deploy).",
    { code: "TRAINING_UNAVAILABLE" }
  );

const toVersion = (row, names = new Map()) =>
  row
    ? {
        id: row.id,
        version: row.version ?? null,
        status: row.status,
        note: row.note || null,
        createdById: row.createdById || null,
        createdByName: row.createdById ? names.get(row.createdById) || null : null,
        publishedAt: row.publishedAt || null,
        updatedAt: row.updatedAt || null,
        content: validateContent(row.content).value,
      }
    : null;

const sameInstant = (a, b) => {
  const left = new Date(a).getTime();
  const right = new Date(b).getTime();
  return Number.isFinite(left) && Number.isFinite(right) && left === right;
};

export const createAiPmBrainStore = ({ prisma, now = () => Date.now(), cacheMs = 30000, logger = console } = {}) => {
  let cache = null; // { at, value }
  let warned = false;

  const table = () => {
    if (!prisma?.aiPmBrain) throw unavailableError();
    return prisma.aiPmBrain;
  };

  const guard = async (work) => {
    try {
      return await work();
    } catch (error) {
      if (!error?.statusCode && isMissingTableError(error)) throw unavailableError();
      throw error;
    }
  };

  /** Names of the admins who made these versions (empty when users cannot be read). */
  const namesFor = async (ids) => {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length || !prisma?.user?.findMany) return new Map();
    try {
      const users = await prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, fullName: true } });
      return new Map(users.map((user) => [user.id, user.fullName || null]));
    } catch {
      return new Map();
    }
  };

  /** The live training for the AI PM, or null. Never throws (a failed read keeps the last good value). */
  const getLive = async () => {
    if (cache && now() - cache.at < cacheMs) return cache.value;
    let value = cache?.value ?? null;
    try {
      const row = await table().findFirst({ where: { status: "published" }, orderBy: { version: "desc" } });
      value = row ? validateContent(row.content).value : null;
    } catch (error) {
      if (!warned) {
        warned = true;
        logger.warn?.("[AI PM Training] Live training not loaded; the AI PM runs without it:", error?.message || error);
      }
    }
    cache = { at: now(), value };
    return value;
  };

  const getState = () =>
    guard(async () => {
      const [draft, live, versions] = await Promise.all([
        table().findFirst({ where: { status: "draft" }, orderBy: { updatedAt: "desc" } }),
        table().findFirst({ where: { status: "published" }, orderBy: { version: "desc" } }),
        table().findMany({
          where: { status: { in: ["published", "archived"] } },
          orderBy: { version: "desc" },
          take: 30,
          select: { id: true, version: true, status: true, note: true, createdById: true, publishedAt: true },
        }),
      ]);
      const names = await namesFor([draft?.createdById, live?.createdById, ...versions.map((entry) => entry.createdById)]);
      return {
        draft: toVersion(draft, names),
        live: toVersion(live, names),
        versions: versions.map((entry) => ({ ...entry, createdByName: entry.createdById ? names.get(entry.createdById) || null : null })),
      };
    });

  /**
   * Saves the draft. expectedUpdatedAt (the draft's updatedAt the admin started from) turns a
   * save over someone else's newer draft into a 409 instead of silently replacing it.
   */
  const saveDraft = ({ content, userId = null, expectedUpdatedAt = null }) =>
    guard(async () => {
      const checked = validateContent(content);
      if (!checked.ok) throw httpError(400, "Please fix the training before saving.", { errors: checked.errors });
      const existing = await table().findFirst({ where: { status: "draft" }, orderBy: { updatedAt: "desc" } });
      if (existing && expectedUpdatedAt && !sameInstant(existing.updatedAt, expectedUpdatedAt)) {
        throw httpError(409, "Someone else saved the draft after you opened it. Reload to see their changes.", { code: "DRAFT_CONFLICT" });
      }
      const row = existing
        ? await table().update({ where: { id: existing.id }, data: { content: checked.value, createdById: userId } })
        : await table().create({ data: { status: "draft", content: checked.value, createdById: userId } });
      return toVersion(row, await namesFor([userId]));
    });

  /** Publishes `content` (or the saved draft) as the next version. The draft is then cleared. */
  const publish = ({ content = null, note = null, userId = null } = {}) =>
    guard(async () => {
      let source = content;
      if (!source) {
        const draft = await table().findFirst({ where: { status: "draft" }, orderBy: { updatedAt: "desc" } });
        if (!draft) throw httpError(400, "There is no draft to publish.");
        source = draft.content;
      }
      const checked = validateContent(source);
      if (!checked.ok) throw httpError(400, "Please fix the training before publishing.", { errors: checked.errors });

      // The new version goes in first (its unique number stops two publishes racing), then the old
      // live one is archived: at every moment the engine can read a published version.
      let row = null;
      for (let attempt = 0; attempt < 3 && !row; attempt += 1) {
        const last = await table().findFirst({ where: { version: { not: null } }, orderBy: { version: "desc" }, select: { version: true } });
        try {
          row = await table().create({
            data: {
              version: (last?.version || 0) + 1,
              status: "published",
              content: checked.value,
              note: clamp(String(note || "").trim(), 200) || null,
              createdById: userId,
              publishedAt: new Date(now()),
            },
          });
        } catch (error) {
          if (error?.code !== "P2002" || attempt === 2) throw error;
        }
      }
      await table().updateMany({ where: { status: "published", id: { not: row.id } }, data: { status: "archived" } });
      await table().deleteMany({ where: { status: "draft" } });
      cache = null;
      return toVersion(row, await namesFor([userId]));
    });

  /** Publishes an earlier version's content again as a new version. */
  const rollback = ({ version, userId = null }) =>
    guard(async () => {
      const number = Number(version);
      if (!Number.isInteger(number) || number < 1) throw httpError(400, "Choose a version to roll back to.");
      const row = await table().findUnique({ where: { version: number } });
      if (!row || row.status === "draft") throw httpError(404, `Version ${number} was not found.`);
      return publish({ content: row.content, note: `Rolled back to version ${number}`, userId });
    });

  /** One version's full content (to compare or copy into the editor). */
  const getVersion = (version) =>
    guard(async () => {
      const row = await table().findUnique({ where: { version: Number(version) } });
      if (!row) throw httpError(404, `Version ${version} was not found.`);
      return toVersion(row, await namesFor([row.createdById]));
    });

  /** Throws the draft away: the editor goes back to the live version. */
  const discardDraft = () =>
    guard(async () => {
      const result = await table().deleteMany({ where: { status: "draft" } });
      return { removed: result?.count || 0 };
    });

  const clearCache = () => {
    cache = null;
  };

  return { getLive, getState, saveDraft, discardDraft, publish, rollback, getVersion, clearCache, emptyContent };
};

let shared = null;

/** Lazy singleton with the real Prisma client. */
export const getAiPmBrainStore = async () => {
  if (!shared) {
    const { prisma } = await import("../../../lib/prisma.js");
    shared = createAiPmBrainStore({ prisma });
  }
  return shared;
};

/** The live training, or null. Never throws: training must never break a project's run. */
export const getLiveAiPmBrain = async () => {
  try {
    return await (await getAiPmBrainStore()).getLive();
  } catch {
    return null;
  }
};
