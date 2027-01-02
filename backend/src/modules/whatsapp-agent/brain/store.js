// Versions of the bot's training (table whatsapp_bot_brain_versions, Prisma WhatsAppBotBrain).
//
//   status "draft"      at most one row: what admins are editing (not seen by customers)
//   status "published"  the live version (highest version number wins)
//   status "archived"   earlier published versions, kept for roll back
//
// Publishing always creates a new numbered version, so roll back is "publish an old version's
// content again" and the history stays a straight line. The bot reads the live version through
// getLive(), cached for 30 s; a publish clears this instance's cache, other instances follow
// within 30 s. Without the table (migration not applied) getLive() returns null and the bot runs
// exactly as it did before training existed.

import { clamp, emptyContent, validateContent, validateTests } from "./content.js";
import { datesAfterSave } from "./message-dates.js"; // round 8 (B3)

const MISSING_TABLE_CODES = new Set(["P2021", "P2022"]);

export const isMissingTableError = (error) =>
  MISSING_TABLE_CODES.has(error?.code) || /whatsapp_bot_brain_versions|does not exist/i.test(String(error?.message || ""));

const httpError = (statusCode, message, extra = {}) => Object.assign(new Error(message), { statusCode, ...extra });

export const unavailableError = () =>
  httpError(
    503,
    "Bot training is not set up on this server yet: the database table is missing. Apply the migration 20261225120000_add_whatsapp_bot_brain (npx prisma migrate deploy).",
    { code: "TRAINING_UNAVAILABLE" }
  );

const toVersion = (row) =>
  row
    ? {
        id: row.id,
        version: row.version ?? null,
        status: row.status,
        note: row.note || null,
        createdById: row.createdById || null,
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

export const createBrainStore = ({ prisma, now = () => Date.now(), cacheMs = 30000, logger = console } = {}) => {
  let cache = null; // { at, value }
  let warned = false;

  // round 8 (B3, 3.7): when each text last changed, kept in the content (content.messageDates): the texts that
  // changed since `previous` (the draft, else the live version) get the save time.
  const withDates = (value, previous) => {
    const rest = { ...value };
    delete rest.messageDates; // what the editor sent only counts through datesAfterSave
    const messageDates = datesAfterSave({ previous: previous || null, next: value, now: now() });
    return Object.keys(messageDates).length ? { ...rest, messageDates } : rest;
  };

  const table = () => {
    if (!prisma?.whatsAppBotBrain) throw unavailableError();
    return prisma.whatsAppBotBrain;
  };

  const guard = async (work) => {
    try {
      return await work();
    } catch (error) {
      if (!error?.statusCode && isMissingTableError(error)) throw unavailableError();
      throw error;
    }
  };

  /** The live training for the bot, or null. Never throws (a failed read keeps the last good value). */
  const getLive = async () => {
    if (cache && now() - cache.at < cacheMs) return cache.value;
    let value = cache?.value ?? null;
    try {
      const row = await table().findFirst({ where: { status: "published" }, orderBy: { version: "desc" } });
      value = row ? validateContent(row.content).value : null;
    } catch (error) {
      if (!warned) {
        warned = true;
        logger.warn?.("[WhatsApp Bot Training] Live training not loaded; the bot runs without it:", error?.message || error);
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
      return { draft: toVersion(draft), live: toVersion(live), versions };
    });

  /**
   * Saves the draft. expectedUpdatedAt (the draft's updatedAt the admin started from) turns a
   * save over someone else's newer draft into a 409 instead of silently replacing it.
   */
  // Saved test chats (content.tests) are edited in the preview, not on the rest of the page: a
  // save or publish whose content has no "tests" key keeps the tests of the draft, else the live
  // version's, so the page never drops them.
  const hasTests = (content) => Boolean(content) && typeof content === "object" && Object.prototype.hasOwnProperty.call(content, "tests");
  const liveContent = async () => (await table().findFirst({ where: { status: "published" }, orderBy: { version: "desc" } }))?.content || null;
  const withTests = async (content, draftRow) => {
    if (!content || typeof content !== "object" || hasTests(content)) return content;
    const from = hasTests(draftRow?.content) ? draftRow.content : await liveContent();
    return hasTests(from) ? { ...content, tests: from.tests } : content;
  };

  const saveDraft = ({ content, userId = null, expectedUpdatedAt = null }) =>
    guard(async () => {
      const existing = await table().findFirst({ where: { status: "draft" }, orderBy: { updatedAt: "desc" } });
      const checked = validateContent(await withTests(content, existing));
      if (!checked.ok) throw httpError(400, "Please fix the training before saving.", { errors: checked.errors });
      if (existing && expectedUpdatedAt && !sameInstant(existing.updatedAt, expectedUpdatedAt)) {
        throw httpError(409, "Someone else saved the draft after you opened it. Reload to see their changes.", { code: "DRAFT_CONFLICT" });
      }
      const value = withDates(checked.value, existing ? existing.content : await liveContent()); // round 8 (B3)
      const row = existing
        ? await table().update({ where: { id: existing.id }, data: { content: value, createdById: userId } })
        : await table().create({ data: { status: "draft", content: value, createdById: userId } });
      return toVersion(row);
    });

  /** Publishes `content` (or the saved draft) as the next version. The draft is then cleared. */
  const publish = ({ content = null, note = null, userId = null } = {}) =>
    guard(async () => {
      const draft = await table().findFirst({ where: { status: "draft" }, orderBy: { updatedAt: "desc" } });
      let source = content;
      if (!source) {
        if (!draft) throw httpError(400, "There is no draft to publish.");
        source = draft.content;
      }
      const checked = validateContent(await withTests(source, source === content ? draft : null));
      if (!checked.ok) throw httpError(400, "Please fix the training before publishing.", { errors: checked.errors });
      // round 8 (B3): a saved draft keeps the dates it got when saved; content sent now is dated against the draft, else the live version.
      const published = source === content ? withDates(checked.value, draft ? draft.content : await liveContent()) : checked.value;

      // The new version goes in first (its unique number stops two publishes racing), then the old
      // live one is archived: at every moment the bot can read a published version.
      let row = null;
      for (let attempt = 0; attempt < 3 && !row; attempt += 1) {
        const last = await table().findFirst({ where: { version: { not: null } }, orderBy: { version: "desc" }, select: { version: true } });
        try {
          row = await table().create({
            data: {
              version: (last?.version || 0) + 1,
              status: "published",
              content: published,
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
      return toVersion(row);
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

  /**
   * Saves the test chats into the draft (made from the live version when there is none). The
   * draft keeps its updatedAt, so an admin editing the rest of the page does not get a conflict.
   */
  const saveTests = ({ tests, userId = null }) =>
    guard(async () => {
      const checked = validateTests(tests);
      if (checked.errors.length) throw httpError(400, "Please fix the test chats before saving.", { errors: checked.errors });
      const existing = await table().findFirst({ where: { status: "draft" }, orderBy: { updatedAt: "desc" } });
      const base = existing ? existing.content : (await liveContent()) || emptyContent();
      const content = validateContent({ ...(base && typeof base === "object" ? base : {}), tests: checked.value }).value;
      const row = existing
        ? await table().update({ where: { id: existing.id }, data: { content, updatedAt: existing.updatedAt } })
        : await table().create({ data: { status: "draft", content, createdById: userId } });
      return { tests: content.tests, draft: toVersion(row) };
    });

  const clearCache = () => {
    cache = null;
  };

  return { getLive, getState, saveDraft, saveTests, publish, rollback, clearCache, emptyContent };
};

let shared = null;

/** Lazy singleton with the real Prisma client. */
export const getBrainStore = async () => {
  if (!shared) {
    const { prisma } = await import("../../../lib/prisma.js");
    shared = createBrainStore({ prisma });
  }
  return shared;
};

/** The live training, or null. Never throws: training must never break a customer's chat. */
export const getLiveBrain = async () => {
  try {
    return await (await getBrainStore()).getLive();
  } catch {
    return null;
  }
};
