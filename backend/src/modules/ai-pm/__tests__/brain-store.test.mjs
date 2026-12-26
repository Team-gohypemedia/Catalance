// AI PM training versions (brain/store.js) on an in-memory stand-in for prisma.aiPmBrain and
// prisma.user. No database, network or .env.
// Run from backend/: node --test src/modules/ai-pm/__tests__/brain-store.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { createAiPmBrainStore, isMissingTableError } from "../brain/store.js";

const quiet = { info() {}, warn() {}, error() {} };

/** In-memory prisma.aiPmBrain + prisma.user (only what store.js uses). */
const createFakeBrainPrisma = ({ missingTable = false, users = [{ id: "admin1", fullName: "Asha Admin" }, { id: "admin2", fullName: "Ravi Admin" }] } = {}) => {
  const rows = [];
  let nextId = 0;
  let clock = Date.parse("2026-12-26T10:00:00Z");
  const tick = () => new Date((clock += 1000));
  const calls = { findFirst: 0 };
  const missing = () => Object.assign(new Error("The table `public.ai_pm_brain_versions` does not exist in the current database."), { code: "P2021" });
  const matches = (row, where = {}) =>
    Object.entries(where).every(([key, condition]) => {
      if (condition && typeof condition === "object" && !(condition instanceof Date)) {
        if ("in" in condition) return condition.in.includes(row[key]);
        if ("not" in condition) return row[key] !== condition.not;
      }
      return row[key] === condition;
    });
  const sorted = (list, orderBy) => {
    if (!orderBy) return list;
    const [[key, dir]] = Object.entries(orderBy);
    return [...list].sort((a, b) => ((a[key] ?? -Infinity) > (b[key] ?? -Infinity) ? 1 : -1) * (dir === "desc" ? -1 : 1));
  };
  const pick = (row, select) => (row && select ? Object.fromEntries(Object.keys(select).map((key) => [key, row[key]])) : row ? { ...row } : null);
  const guard = (fn) => async (args = {}) => {
    if (missingTable) throw missing();
    return fn(args);
  };
  return {
    rows,
    calls,
    aiPmBrain: {
      findFirst: guard(({ where, orderBy, select }) => {
        calls.findFirst += 1;
        return pick(sorted(rows.filter((r) => matches(r, where)), orderBy)[0] || null, select);
      }),
      findMany: guard(({ where, orderBy, take, select }) => sorted(rows.filter((r) => matches(r, where)), orderBy).slice(0, take).map((r) => pick(r, select))),
      findUnique: guard(({ where }) => pick(rows.find((r) => matches(r, where)) || null)),
      create: guard(({ data }) => {
        if (data.version != null && rows.some((r) => r.version === data.version)) throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
        const row = { id: `row_${(nextId += 1)}`, version: null, note: null, createdById: null, publishedAt: null, ...data, createdAt: tick(), updatedAt: tick() };
        rows.push(row);
        return { ...row };
      }),
      update: guard(({ where, data }) => {
        const row = rows.find((r) => r.id === where.id);
        Object.assign(row, data, { updatedAt: tick() });
        return { ...row };
      }),
      updateMany: guard(({ where, data }) => {
        const hit = rows.filter((r) => matches(r, where));
        hit.forEach((r) => Object.assign(r, data, { updatedAt: tick() }));
        return { count: hit.length };
      }),
      deleteMany: guard(({ where }) => {
        const before = rows.length;
        for (let i = rows.length - 1; i >= 0; i -= 1) if (matches(rows[i], where)) rows.splice(i, 1);
        return { count: before - rows.length };
      }),
    },
    user: {
      findMany: async ({ where }) => users.filter((user) => where.id.in.includes(user.id)).map(({ id, fullName }) => ({ id, fullName })),
    },
  };
};

const STYLE = "- Short, friendly sentences.";
const FAQ = { question: "Expert: how do I share a link?", answer: "Paste the full link in your reply." };

test("store: saves one draft, refuses invalid content and a stale save (409)", async () => {
  const prisma = createFakeBrainPrisma();
  const store = createAiPmBrainStore({ prisma, logger: quiet });

  const first = await store.saveDraft({ content: { instructions: STYLE }, userId: "admin1" });
  assert.equal(first.status, "draft");
  assert.equal(first.content.instructions, STYLE);
  assert.equal(first.createdByName, "Asha Admin");

  const second = await store.saveDraft({ content: { instructions: STYLE, faqs: [FAQ] }, userId: "admin2", expectedUpdatedAt: first.updatedAt });
  assert.equal(second.id, first.id, "the same draft row is updated");
  assert.equal(second.createdByName, "Ravi Admin");
  assert.equal(prisma.rows.filter((row) => row.status === "draft").length, 1);

  await assert.rejects(
    store.saveDraft({ content: {}, userId: "admin1", expectedUpdatedAt: first.updatedAt }),
    (error) => error.statusCode === 409 && error.code === "DRAFT_CONFLICT"
  );
  await assert.rejects(
    store.saveDraft({ content: { faqs: [{ question: "Only a question" }] }, userId: "admin1" }),
    (error) => error.statusCode === 400 && error.errors.some((message) => /answer is empty/.test(message))
  );
  await assert.rejects(
    store.saveDraft({ content: { messages: { "daily.intro": "Hi {name}, your payment of Rs 500 is due." } } }),
    (error) => error.statusCode === 400 && error.errors.some((message) => /never sends that/.test(message)),
    "a reworded message that fails the safety check cannot be saved"
  );

  assert.deepEqual(await store.discardDraft(), { removed: 1 });
  assert.equal(prisma.rows.filter((row) => row.status === "draft").length, 0, "discard removes the draft");
  assert.deepEqual(await store.discardDraft(), { removed: 0 }, "discarding twice is fine");
});

test("store: publish numbers versions, archives the old live one and clears the draft; roll back republishes", async () => {
  const prisma = createFakeBrainPrisma();
  const store = createAiPmBrainStore({ prisma, logger: quiet });

  await assert.rejects(store.publish({ userId: "admin1" }), (error) => error.statusCode === 400, "nothing to publish yet");

  await store.saveDraft({ content: { instructions: STYLE }, userId: "admin1" });
  const v1 = await store.publish({ note: "First", userId: "admin1" });
  assert.equal(v1.version, 1);
  assert.equal(v1.status, "published");
  assert.equal(v1.note, "First");
  assert.equal(v1.createdByName, "Asha Admin");
  assert.equal(prisma.rows.filter((row) => row.status === "draft").length, 0, "the draft is cleared");

  const v2 = await store.publish({ content: { instructions: "- v2", faqs: [FAQ] }, userId: "admin2" });
  assert.equal(v2.version, 2);
  assert.deepEqual(
    prisma.rows.map((row) => [row.version, row.status]),
    [
      [1, "archived"],
      [2, "published"],
    ]
  );

  const v3 = await store.rollback({ version: 1, userId: "admin2" });
  assert.equal(v3.version, 3);
  assert.equal(v3.content.instructions, STYLE);
  assert.match(v3.note, /Rolled back to version 1/);

  await assert.rejects(store.rollback({ version: 9 }), (error) => error.statusCode === 404);
  await assert.rejects(store.rollback({ version: "x" }), (error) => error.statusCode === 400);

  const state = await store.getState();
  assert.equal(state.live.version, 3);
  assert.equal(state.draft, null);
  assert.deepEqual(state.versions.map((entry) => entry.version), [3, 2, 1]);
  assert.deepEqual(state.versions.map((entry) => entry.createdByName), ["Ravi Admin", "Ravi Admin", "Asha Admin"]);

  const old = await store.getVersion(2);
  assert.equal(old.content.faqs[0].question, FAQ.question);
  await assert.rejects(store.getVersion(42), (error) => error.statusCode === 404);
});

test("store: getLive is cached for 30 s, publishing clears the cache, a missing table gives null", async () => {
  let now = Date.parse("2026-12-26T10:00:00Z");
  const prisma = createFakeBrainPrisma();
  const store = createAiPmBrainStore({ prisma, logger: quiet, now: () => now });

  assert.equal(await store.getLive(), null, "nothing published");
  await store.publish({ content: { instructions: STYLE }, userId: "admin1" });
  assert.equal((await store.getLive()).instructions, STYLE, "publish cleared the cache");

  const reads = prisma.calls.findFirst;
  prisma.rows.find((row) => row.status === "published").content = { instructions: "- changed behind the store's back" };
  assert.equal((await store.getLive()).instructions, STYLE, "served from the cache");
  assert.equal(prisma.calls.findFirst, reads, "no database read inside 30 s");
  now += 31000;
  assert.equal((await store.getLive()).instructions, "- changed behind the store's back", "read again after 30 s");

  let warned = 0;
  const missing = createAiPmBrainStore({ prisma: createFakeBrainPrisma({ missingTable: true }), logger: { warn: () => (warned += 1) } });
  assert.equal(await missing.getLive(), null);
  assert.equal(await missing.getLive(), null);
  assert.equal(warned, 1, "warned once");
  await assert.rejects(missing.getState(), (error) => error.statusCode === 503 && error.code === "TRAINING_UNAVAILABLE");
  await assert.rejects(missing.saveDraft({ content: {} }), (error) => error.code === "TRAINING_UNAVAILABLE");
  assert.equal(isMissingTableError({ code: "P2021" }), true);

  const noTable = createAiPmBrainStore({ prisma: {}, logger: quiet });
  assert.equal(await noTable.getLive(), null, "a Prisma client without the model (not generated yet)");
  await assert.rejects(noTable.getState(), (error) => error.code === "TRAINING_UNAVAILABLE");
});

test("store: names stay null when users cannot be read", async () => {
  const prisma = createFakeBrainPrisma();
  prisma.user.findMany = async () => {
    throw new Error("users table unavailable");
  };
  const store = createAiPmBrainStore({ prisma, logger: quiet });
  const draft = await store.saveDraft({ content: { instructions: STYLE }, userId: "admin1" });
  assert.equal(draft.createdById, "admin1");
  assert.equal(draft.createdByName, null);
});
