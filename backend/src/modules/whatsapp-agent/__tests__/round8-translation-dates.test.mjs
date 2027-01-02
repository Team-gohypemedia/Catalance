// Round 8 (B3, senior's "Catalance launch: final fix list", 2 Jan 2027, 3.7 and section 7): Hinglish and Hindi
// bot texts that are older than their English text. When each text was last changed is kept in the training
// content itself (content.messageDates, no new table); the server stamps the dates when the training is saved
// or published, and Admin → WhatsApp Bot Control → Messages shows "Translations to update (N)".
// Fakes only: no database. Run from backend/: node --test src/modules/whatsapp-agent/__tests__/round8-translation-dates.test.mjs

import test from "node:test";
import assert from "node:assert/strict";

import { createBrainStore } from "../brain/store.js";
import { validateContent } from "../brain/content.js";
import { datesAfterSave, translationsToUpdateIn, validateMessageDates } from "../brain/message-dates.js";

const quiet = { info() {}, warn() {}, error() {} };
const KEY = "sales.followup_1"; // has built-in Hinglish and Hindi texts
const BUTTON = "menu.btn_new";
const iso = (ms) => new Date(ms).toISOString();

/** In-memory stand-in for prisma.whatsAppBotBrain (only what store.js uses). */
const createFakePrisma = () => {
  const rows = [];
  let nextId = 0;
  let clock = Date.parse("2027-01-02T10:00:00Z");
  const tick = () => new Date((clock += 1000));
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
  const pick = (row, select) => (row && select ? Object.fromEntries(Object.keys(select).map((key) => [key, row[key]])) : row ? structuredClone(row) : null);
  return {
    rows,
    whatsAppBotBrain: {
      findFirst: async ({ where, orderBy, select } = {}) => pick(sorted(rows.filter((r) => matches(r, where)), orderBy)[0] || null, select),
      findMany: async ({ where, orderBy, take, select } = {}) => sorted(rows.filter((r) => matches(r, where)), orderBy).slice(0, take).map((r) => pick(r, select)),
      findUnique: async ({ where }) => pick(rows.find((r) => matches(r, where)) || null),
      create: async ({ data }) => {
        const row = { id: `row_${(nextId += 1)}`, version: null, note: null, createdById: null, publishedAt: null, ...structuredClone(data), createdAt: tick(), updatedAt: tick() };
        rows.push(row);
        return structuredClone(row);
      },
      update: async ({ where, data }) => {
        const row = rows.find((r) => r.id === where.id);
        Object.assign(row, structuredClone(data), { updatedAt: tick() });
        return structuredClone(row);
      },
      updateMany: async ({ where, data }) => {
        const hit = rows.filter((r) => matches(r, where));
        hit.forEach((r) => Object.assign(r, data, { updatedAt: tick() }));
        return { count: hit.length };
      },
      deleteMany: async ({ where }) => {
        const before = rows.length;
        for (let i = rows.length - 1; i >= 0; i -= 1) if (matches(rows[i], where)) rows.splice(i, 1);
        return { count: before - rows.length };
      },
    },
  };
};

const draftOf = (prisma) => prisma.rows.find((row) => row.status === "draft")?.content || null;
const liveOf = (prisma) => [...prisma.rows].filter((row) => row.status === "published").sort((a, b) => b.version - a.version)[0]?.content || null;

// ------------------------------------------------------------------ pure
test("dates: only known texts (English, Hinglish, Hindi keys) with valid times are kept in the content", () => {
  assert.deepEqual(
    validateMessageDates({ [KEY]: "2027-01-01T00:00:00Z", [`hinglish:${KEY}`]: "2027-01-01T01:00:00Z", "nope.key": "2027-01-01T00:00:00Z", [`hi:${KEY}`]: "not a date", [`fr:${KEY}`]: "2027-01-01T00:00:00Z" }),
    { [KEY]: "2027-01-01T00:00:00.000Z", [`hinglish:${KEY}`]: "2027-01-01T01:00:00.000Z" },
  );
  const checked = validateContent({ messages: { [KEY]: "Hello! Your {service} plan is ready." }, messageDates: { [KEY]: "2027-01-01T00:00:00Z", "nope.key": "2027-01-01T00:00:00Z" } });
  assert.equal(checked.ok, true);
  assert.deepEqual(checked.value.messageDates, { [KEY]: "2027-01-01T00:00:00.000Z" });
  assert.equal("messageDates" in validateContent({ messages: {} }).value, false, "no dates: nothing added (older content stays as it was)");
});

test("datesAfterSave: a changed text is dated now; a newer 'Still right' counts only for Hinglish / Hindi, never after now", () => {
  const now = Date.parse("2027-01-02T12:00:00Z");
  const previous = { messages: { [KEY]: "Old English {service}" }, messageDates: { [KEY]: "2027-01-01T00:00:00Z" } };
  const next = {
    messages: { [KEY]: "New English {service}", [`hi:${BUTTON}`]: "नया प्रोजेक्ट" },
    messageDates: {
      [KEY]: "2026-01-01T00:00:00Z", // the editor cannot move an English date
      [`hinglish:${KEY}`]: "2027-01-02T11:00:00Z", // "Still right"
      [`hi:${KEY}`]: "2030-01-01T00:00:00Z", // a clock ahead: never after now
      [BUTTON]: "2027-01-02T11:00:00Z", // English: ignored
    },
  };
  assert.deepEqual(datesAfterSave({ previous, next, now }), {
    [KEY]: iso(now),
    [`hi:${BUTTON}`]: iso(now),
    [`hinglish:${KEY}`]: "2027-01-02T11:00:00.000Z",
    [`hi:${KEY}`]: iso(now),
  });
  assert.deepEqual(datesAfterSave({ previous: null, next: { messages: {} }, now }), {}, "the first save of nothing: no dates");
  // A text set back to the built-in one is a change too (its date moves).
  assert.deepEqual(datesAfterSave({ previous, next: { messages: {} }, now }), { [KEY]: iso(now) });
});

test("translationsToUpdateIn: a team translation older than its English text, and a built-in one next to a changed English text", () => {
  const content = {
    messages: { [KEY]: "New English {service}", [`hinglish:${KEY}`]: "Purana Hinglish {service}", [BUTTON]: "Begin" },
    messageDates: { [KEY]: "2027-01-02T12:00:00Z", [`hinglish:${KEY}`]: "2027-01-01T12:00:00Z", [BUTTON]: "2027-01-02T12:00:00Z" },
  };
  const flagged = translationsToUpdateIn(content);
  const byKey = Object.fromEntries(flagged.map((item) => [item.key, item.langs]));
  assert.deepEqual(byKey[KEY], { hinglish: "older", hi: "old_builtin" });
  assert.deepEqual(byKey[BUTTON], { hinglish: "old_builtin", hi: "old_builtin" });
  assert.equal(translationsToUpdateIn({ messages: {} }).length, 0, "nothing changed: nothing to update");
});

// ------------------------------------------------------------------ the store (save, publish)
test("store: saving dates the changed texts; a later 'Still right' is kept; publishing the saved draft keeps its dates", async () => {
  const prisma = createFakePrisma();
  let time = Date.parse("2027-01-02T10:00:00Z");
  const store = createBrainStore({ prisma, now: () => time, logger: quiet });

  await store.saveDraft({ content: { messages: { [KEY]: "New English {service}" } } });
  assert.deepEqual(draftOf(prisma).messageDates, { [KEY]: iso(time) });
  assert.deepEqual(translationsToUpdateIn(draftOf(prisma)).find((item) => item.key === KEY)?.langs, { hinglish: "old_builtin", hi: "old_builtin" });

  // An hour later the team checks the Hinglish text ("Still right") and saves: only that date moves.
  const checkedAt = time + 30 * 60 * 1000;
  time += 60 * 60 * 1000;
  await store.saveDraft({ content: { ...draftOf(prisma), messageDates: { ...draftOf(prisma).messageDates, [`hinglish:${KEY}`]: iso(checkedAt) } } });
  assert.deepEqual(draftOf(prisma).messageDates, { [KEY]: "2027-01-02T10:00:00.000Z", [`hinglish:${KEY}`]: iso(checkedAt) });
  assert.deepEqual(translationsToUpdateIn(draftOf(prisma)).find((item) => item.key === KEY)?.langs, { hinglish: null, hi: "old_builtin" });

  // Publishing the saved draft as it is: the dates it got when saved.
  time += 60 * 60 * 1000;
  await store.publish({});
  assert.deepEqual(liveOf(prisma).messageDates, { [KEY]: "2027-01-02T10:00:00.000Z", [`hinglish:${KEY}`]: iso(checkedAt) });
});

test("store: publishing content straight from the editor dates what changed since the live version", async () => {
  const prisma = createFakePrisma();
  let time = Date.parse("2027-01-02T10:00:00Z");
  const store = createBrainStore({ prisma, now: () => time, logger: quiet });
  await store.publish({ content: { messages: { [KEY]: "First English {service}", [`hi:${KEY}`]: "पहला हिंदी {service}" } } });
  const first = liveOf(prisma).messageDates;
  assert.deepEqual(first, { [KEY]: iso(time), [`hi:${KEY}`]: iso(time) });

  time += 24 * 60 * 60 * 1000;
  await store.publish({ content: { ...liveOf(prisma), messages: { ...liveOf(prisma).messages, [KEY]: "Second English {service}" } } });
  assert.deepEqual(liveOf(prisma).messageDates, { [KEY]: iso(time), [`hi:${KEY}`]: first[`hi:${KEY}`] }, "the Hindi text keeps its older date");
  assert.deepEqual(translationsToUpdateIn(liveOf(prisma)).find((item) => item.key === KEY)?.langs, { hinglish: "old_builtin", hi: "older" });
});

test("store: texts changed before dates were kept have no date; the rule is conservative ('please check')", async () => {
  // A live version from before round 8: English and Hindi both changed, no dates.
  const older = { messages: { [KEY]: "Team English {service}", [`hi:${KEY}`]: "टीम हिंदी {service}", [BUTTON]: "Begin" } };
  const flagged = Object.fromEntries(translationsToUpdateIn(older).map((item) => [item.key, item.langs]));
  assert.deepEqual(flagged[KEY], { hinglish: "old_builtin", hi: "no_date" });
  assert.deepEqual(flagged[BUTTON], { hinglish: "old_builtin", hi: "old_builtin" });
});
